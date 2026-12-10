import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { BadRequestException } from "@nestjs/common";
import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import { SystemOperationsController } from "../../src/modules/system/controller/system-operations.controller.js";
import type { SystemOperationsPort } from "../../src/modules/system/ports/system-operations.port.js";
import { withRepository } from "../fixtures/storage-index.fixtures.js";

function firstPragmaValue(rows: ReadonlyArray<Record<string, unknown>>): unknown {
    return Object.values(rows[0] ?? {})[0];
}

async function resolveDataRoot(prisma: PrismaClient): Promise<string> {
    const rows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>("PRAGMA database_list");
    const mainRow = rows.find((row) => row.name === "main") ?? rows[0];
    const dbFile = String(mainRow?.file ?? "");
    return dirname(dbFile);
}

describe("PrismaCosmosRepository storage ops (ADR-0019)", () => {
    it("reports storage occupancy with non-negative sizes and categories", async () => {
        await withRepository("storage-ops", async (repository) => {
            const stats = await repository.getStorageStats();
            expect(stats.databaseBytes).toBeGreaterThan(0);
            expect(stats.blobBytes).toBeGreaterThanOrEqual(0);
            expect(stats.cacheBytes).toBeGreaterThanOrEqual(0);
            expect(stats.categories.raw).toBeGreaterThanOrEqual(stats.databaseBytes);
            expect(stats.categories.user).toBe(stats.databaseBytes);
        });
    });

    it("configures SQLite WAL, busy_timeout, and foreign_keys on initialize", async () => {
        await withRepository("storage-ops-pragmas", async (_repository, prisma) => {
            const [journalRows, busyRows, fkRows] = await Promise.all([
                prisma.$queryRawUnsafe<Array<Record<string, unknown>>>("PRAGMA journal_mode"),
                prisma.$queryRawUnsafe<Array<Record<string, unknown>>>("PRAGMA busy_timeout"),
                prisma.$queryRawUnsafe<Array<Record<string, unknown>>>("PRAGMA foreign_keys"),
            ]);
            expect(String(firstPragmaValue(journalRows)).toLowerCase()).toBe("wal");
            expect(Number(firstPragmaValue(busyRows))).toBe(5000);
            expect(Number(firstPragmaValue(fkRows))).toBe(1);
        });
    });

    it("creates full and database-only backups and lists mixed directory and legacy .sqlite backups", async () => {
        await withRepository("storage-ops-mixed-backups", async (repository, prisma) => {
            const dataRoot = await resolveDataRoot(prisma);
            const blobSubdir = join(dataRoot, "blobs", "ab");
            await mkdir(blobSubdir, { recursive: true });
            await writeFile(join(blobSubdir, "blob-1.bin"), "hello-blob-1", "utf8");
            await writeFile(join(dataRoot, "blobs", "blob-2.txt"), "world", "utf8");

            const fullBackup = await repository.createBackup();
            expect(fullBackup.includesBlobs).toBe(true);
            expect(fullBackup.databaseBytes).toBeGreaterThan(0);
            expect(fullBackup.blobFileCount).toBe(2);
            expect(fullBackup.blobBytes).toBe(17);
            expect(fullBackup.byteSize).toBe(fullBackup.databaseBytes + 17);

            const dbOnlyBackup = await repository.createBackup({ includeBlobs: false });
            expect(dbOnlyBackup.includesBlobs).toBe(false);
            expect(dbOnlyBackup.databaseBytes).toBeGreaterThan(0);
            expect(dbOnlyBackup.blobFileCount).toBe(0);
            expect(dbOnlyBackup.blobBytes).toBe(0);
            expect(dbOnlyBackup.byteSize).toBe(dbOnlyBackup.databaseBytes);
            await expect(stat(join(dataRoot, "backups", dbOnlyBackup.id, "blobs"))).rejects.toThrow();

            const legacyName = "legacy-2026-01-01.sqlite";
            await copyFile(join(dataRoot, "cosmos.sqlite"), join(dataRoot, "backups", legacyName));

            // Corrupted directories without valid manifest/db must be skipped gracefully.
            const corruptedDir = join(dataRoot, "backups", "corrupted-backup");
            await mkdir(corruptedDir, { recursive: true });
            await writeFile(join(corruptedDir, "manifest.json"), "{broken", "utf8");

            const list = await repository.listBackups();
            expect(list).toHaveLength(3);
            expect(list.map((item) => item.id)).toContain(fullBackup.id);
            expect(list.map((item) => item.id)).toContain(dbOnlyBackup.id);
            expect(list.map((item) => item.id)).toContain(legacyName);
            expect(list.map((item) => item.id)).not.toContain("corrupted-backup");

            const listedFull = list.find((item) => item.id === fullBackup.id);
            expect(listedFull).toEqual(fullBackup);

            const listedLegacy = list.find((item) => item.id === legacyName);
            expect(listedLegacy?.includesBlobs).toBe(false);
            expect(listedLegacy?.blobBytes).toBe(0);
            expect(listedLegacy?.blobFileCount).toBe(0);
            expect(listedLegacy?.byteSize).toBe(listedLegacy?.databaseBytes);

            const timestamps = list.map((item) => item.createdAt);
            expect(timestamps).toEqual([...timestamps].sort((a, b) => a.localeCompare(b)));
        });
    });

    it("restores a full backup cleanly under WAL mode, restores blobs, and writes a pre-restore backup with blobs", async () => {
        await withRepository("storage-ops-restore-full", async (repository, prisma) => {
            const dataRoot = await resolveDataRoot(prisma);
            const blobRoot = join(dataRoot, "blobs");
            await mkdir(blobRoot, { recursive: true });
            await writeFile(join(blobRoot, "v1.bin"), "version-1", "utf8");

            await prisma.label.create({ data: { name: "种子标签" } });

            const backup = await repository.createBackup();
            expect(backup.includesBlobs).toBe(true);
            expect(backup.blobFileCount).toBe(1);

            // Write additional DB state into WAL and mutate blobs after backup.
            await prisma.label.create({ data: { name: "后续标签" } });
            await writeFile(join(blobRoot, "v1.bin"), "version-2", "utf8");
            await writeFile(join(blobRoot, "extra.bin"), "post-backup", "utf8");

            await repository.restoreBackup(backup.id);

            const restoredNames = (await prisma.label.findMany()).map((label) => label.name);
            expect(restoredNames).toContain("种子标签");
            expect(restoredNames).not.toContain("后续标签");
            expect(await readFile(join(blobRoot, "v1.bin"), "utf8")).toBe("version-1");
            await expect(stat(join(blobRoot, "extra.bin"))).rejects.toThrow();

            const rootEntries = await readdir(dataRoot);
            expect(rootEntries.some((name) => name.startsWith("blobs.staging-") || name.startsWith("blobs.old-"))).toBe(false);

            const after = await repository.listBackups();
            const preRestore = after.find((item) => item.id.startsWith("pre-restore-"));
            expect(preRestore).toBeDefined();
            expect(preRestore?.includesBlobs).toBe(true);
            expect(preRestore?.blobFileCount).toBe(2);
            expect(await readFile(join(dataRoot, "backups", preRestore!.id, "blobs", "extra.bin"), "utf8")).toBe("post-backup");

            const journalRows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>("PRAGMA journal_mode");
            expect(String(firstPragmaValue(journalRows)).toLowerCase()).toBe("wal");
        });
    });

    it("preserves existing blobs when restoring a legacy .sqlite backup or database-only backup", async () => {
        await withRepository("storage-ops-restore-db-only", async (repository, prisma) => {
            const dataRoot = await resolveDataRoot(prisma);
            const blobRoot = join(dataRoot, "blobs");
            await prisma.label.create({ data: { name: "原始标签" } });

            const backupsDir = join(dataRoot, "backups");
            await mkdir(backupsDir, { recursive: true });
            const legacyName = "legacy-snapshot.sqlite";
            await prisma.$executeRawUnsafe(
                `VACUUM INTO '${join(backupsDir, legacyName).replaceAll("\\", "/")}'`,
            );

            const dbOnlyBackup = await repository.createBackup({ includeBlobs: false });

            await prisma.label.create({ data: { name: "新增标签" } });
            await mkdir(blobRoot, { recursive: true });
            await writeFile(join(blobRoot, "keep-me.bin"), "keep-content", "utf8");

            await repository.restoreBackup(legacyName);
            expect((await prisma.label.findMany()).map((label) => label.name)).toEqual(["原始标签"]);
            expect(await readFile(join(blobRoot, "keep-me.bin"), "utf8")).toBe("keep-content");

            await prisma.label.create({ data: { name: "二次新增标签" } });
            await writeFile(join(blobRoot, "keep-me-2.bin"), "keep-content-2", "utf8");

            await repository.restoreBackup(dbOnlyBackup.id);
            expect((await prisma.label.findMany()).map((label) => label.name)).toEqual(["原始标签"]);
            expect(await readFile(join(blobRoot, "keep-me.bin"), "utf8")).toBe("keep-content");
            expect(await readFile(join(blobRoot, "keep-me-2.bin"), "utf8")).toBe("keep-content-2");
        });
    });

    it("rejects path traversal and missing or damaged backups in restoreBackup", async () => {
        await withRepository("storage-ops-traversal", async (repository, prisma) => {
            const dataRoot = await resolveDataRoot(prisma);
            const damagedDir = join(dataRoot, "backups", "damaged-backup");
            await mkdir(damagedDir, { recursive: true });
            await rm(join(damagedDir, "manifest.json"), { force: true });

            await expect(repository.restoreBackup("../cosmos.sqlite")).rejects.toThrow("Backup not found");
            await expect(repository.restoreBackup(".")).rejects.toThrow("Backup not found");
            await expect(repository.restoreBackup("nested/backup")).rejects.toThrow("Backup not found");
            await expect(repository.restoreBackup("damaged-backup")).rejects.toThrow("Backup not found");
            await expect(repository.restoreBackup("missing-backup")).rejects.toThrow("Backup not found");
        });
    });

    it("validates createBackup command body in SystemOperationsController", async () => {
        const createBackup = vi.fn<SystemOperationsPort["createBackup"]>(async (options) => ({
            id: "backup-1",
            name: "backup-1",
            byteSize: 100,
            databaseBytes: 100,
            blobBytes: 0,
            blobFileCount: 0,
            includesBlobs: options?.includeBlobs ?? true,
            createdAt: "2026-12-10T00:00:00.000Z",
        }));
        const operations: SystemOperationsPort = {
            health: vi.fn(),
            getStorageStats: vi.fn(),
            listBackups: vi.fn(),
            createBackup,
            restoreBackup: vi.fn(),
            exportUserData: vi.fn(),
        };
        const controller = new SystemOperationsController(operations);

        await controller.createBackup(undefined);
        expect(createBackup).toHaveBeenLastCalledWith({ includeBlobs: true });

        await controller.createBackup({});
        expect(createBackup).toHaveBeenLastCalledWith({ includeBlobs: true });

        await controller.createBackup({ includeBlobs: false });
        expect(createBackup).toHaveBeenLastCalledWith({ includeBlobs: false });

        await expect(controller.createBackup({ includeBlobs: "yes" })).rejects.toBeInstanceOf(BadRequestException);
    });
});
