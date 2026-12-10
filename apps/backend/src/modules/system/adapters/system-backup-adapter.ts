import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { BackupSnapshot, CreateBackupCommand, StorageStats } from "@cosmos/api-views";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { configureSqlitePragmas, resolveContainedPath, type StorageRoots } from "../../../shared/storage/index.js";
import type { StorageStatsReaderPort } from "../ports/system-readers.port.js";

const backupManifestSchema = z.object({
    schemaVersion: z.literal(1),
    createdAt: z.string().refine((value) => !Number.isNaN(Date.parse(value))),
    includesBlobs: z.boolean(),
    databaseBytes: z.number().int().nonnegative(),
    blobBytes: z.number().int().nonnegative(),
    blobFileCount: z.number().int().nonnegative(),
}).strict();

type BackupManifest = z.infer<typeof backupManifestSchema>;
async function fileSize(path: string): Promise<number> {
    const info = await stat(path).catch(() => null);
    return info?.isFile() ? info.size : 0;
}

function isTransientFileLockError(error: unknown): boolean {
    if (!error || typeof error !== "object" || !("code" in error)) {
        return false;
    }
    return error.code === "EBUSY" || error.code === "EPERM";
}

async function retryOnTransientFileLock(operation: () => Promise<void>): Promise<void> {
    const maxAttempts = 5;
    const delayMs = 50;
    for (let attempt = 1; ; attempt += 1) {
        try {
            await operation();
            return;
        } catch (error) {
            if (!isTransientFileLockError(error) || attempt >= maxAttempts) {
                throw error;
            }
            await delay(delayMs);
        }
    }
}

async function directorySize(dir: string): Promise<{ bytes: number; fileCount: number }> {
    let entries;
    try {
        entries = await readdir(dir, { withFileTypes: true });
    } catch {
        return { bytes: 0, fileCount: 0 };
    }
    let bytes = 0;
    let fileCount = 0;
    for (const entry of entries) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            const sub = await directorySize(full);
            bytes += sub.bytes;
            fileCount += sub.fileCount;
        } else if (entry.isFile()) {
            const info = await stat(full).catch(() => null);
            if (info) {
                bytes += info.size;
                fileCount += 1;
            }
        }
    }
    return { bytes, fileCount };
}

async function reserveBackupDirectory(
    backupsDir: string,
    prefix: string,
): Promise<{ dirName: string; dirPath: string }> {
    await mkdir(backupsDir, { recursive: true });
    const stamp = new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-");
    for (let attempt = 0; attempt < 100; attempt += 1) {
        const dirName = attempt === 0 ? `${prefix}-${stamp}` : `${prefix}-${stamp}-${attempt}`;
        const dirPath = join(backupsDir, dirName);
        try {
            await mkdir(dirPath);
            return { dirName, dirPath };
        } catch (error) {
            if (error && typeof error === "object" && "code" in error && error.code === "EEXIST") {
                continue;
            }
            throw error;
        }
    }
    throw new Error(`Unable to allocate unique backup directory for prefix ${prefix}.`);
}

async function copyDirectoryWithStats(
    sourceDir: string,
    targetDir: string,
): Promise<{ bytes: number; fileCount: number }> {
    let entries;
    try {
        entries = await readdir(sourceDir, { withFileTypes: true });
    } catch (error) {
        if (
            error
            && typeof error === "object"
            && "code" in error
            && (error.code === "ENOENT" || error.code === "ENOTDIR")
        ) {
            await mkdir(targetDir, { recursive: true });
            return { bytes: 0, fileCount: 0 };
        }
        throw error;
    }
    await mkdir(targetDir, { recursive: true });
    let bytes = 0;
    let fileCount = 0;
    for (const entry of entries) {
        const src = join(sourceDir, entry.name);
        const dst = join(targetDir, entry.name);
        if (entry.isDirectory()) {
            const sub = await copyDirectoryWithStats(src, dst);
            bytes += sub.bytes;
            fileCount += sub.fileCount;
        } else if (entry.isFile()) {
            await copyFile(src, dst);
            const info = await stat(dst);
            bytes += info.size;
            fileCount += 1;
        }
    }
    return { bytes, fileCount };
}

async function readDirectoryBackup(
    backupDir: string,
): Promise<{ dbPath: string; blobsDir: string | null; manifest: BackupManifest } | null> {
    const dbPath = join(backupDir, "cosmos.sqlite");
    const dbInfo = await stat(dbPath).catch(() => null);
    if (!dbInfo || !dbInfo.isFile()) {
        return null;
    }
    const manifestRaw = await readFile(join(backupDir, "manifest.json"), "utf8").catch(() => null);
    if (manifestRaw === null) {
        return null;
    }
    let json: unknown;
    try {
        json = JSON.parse(manifestRaw);
    } catch {
        return null;
    }
    const parsed = backupManifestSchema.safeParse(json);
    if (!parsed.success) {
        return null;
    }
    const candidateBlobsDir = join(backupDir, "blobs");
    let blobsDir: string | null = null;
    if (parsed.data.includesBlobs) {
        const blobsInfo = await stat(candidateBlobsDir).catch(() => null);
        if (!blobsInfo?.isDirectory()) {
            if (parsed.data.blobFileCount > 0) {
                return null;
            }
        } else {
            blobsDir = candidateBlobsDir;
        }
    }
    return { dbPath, blobsDir, manifest: parsed.data };
}
export class PrismaSystemBackupAdapter {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly roots: StorageRoots,
        private readonly statsReader: StorageStatsReaderPort,
    ) {}

    async getStorageStats(): Promise<StorageStats> {
        const [mainDbBytes, walBytes, shmBytes, blob, artifact, cache, log, secret, cleanableBytes] = await Promise.all([
            fileSize(this.roots.databasePath),
            fileSize(`${this.roots.databasePath}-wal`),
            fileSize(`${this.roots.databasePath}-shm`),
            directorySize(this.roots.blobRoot),
            directorySize(this.roots.artifactRoot),
            directorySize(this.roots.cacheRoot),
            directorySize(this.roots.logRoot),
            directorySize(this.roots.secretRoot),
            this.statsReader.getCleanableAssetBytes(),
        ]);
        const databaseBytes = mainDbBytes + walBytes + shmBytes;

        return {
            databaseBytes,
            blobBytes: blob.bytes,
            blobFileCount: blob.fileCount,
            artifactBytes: artifact.bytes,
            cacheBytes: cache.bytes,
            logBytes: log.bytes,
            secretBytes: secret.bytes,
            categories: {
                raw: blob.bytes + databaseBytes,
                user: databaseBytes,
                rebuildable: cache.bytes + log.bytes,
                cleanable: cleanableBytes,
            },
            snapshotAt: new Date().toISOString(),
        };
    }

    async listBackups(): Promise<readonly BackupSnapshot[]> {
        const dir = join(this.roots.dataRoot, "backups");
        let entries;
        try {
            entries = await readdir(dir, { withFileTypes: true });
        } catch {
            return [];
        }
        const snapshots: BackupSnapshot[] = [];
        for (const entry of entries) {
            const fullPath = join(dir, entry.name);
            if (entry.isDirectory()) {
                const parsed = await readDirectoryBackup(fullPath);
                if (!parsed) continue;
                const { manifest } = parsed;
                snapshots.push({
                    id: entry.name,
                    name: entry.name,
                    byteSize: manifest.databaseBytes + manifest.blobBytes,
                    databaseBytes: manifest.databaseBytes,
                    blobBytes: manifest.blobBytes,
                    blobFileCount: manifest.blobFileCount,
                    includesBlobs: manifest.includesBlobs,
                    createdAt: manifest.createdAt,
                });
            } else if (entry.isFile() && entry.name.endsWith(".sqlite")) {
                const info = await stat(fullPath).catch(() => null);
                if (!info || !info.isFile()) continue;
                snapshots.push({
                    id: entry.name,
                    name: entry.name,
                    byteSize: info.size,
                    databaseBytes: info.size,
                    blobBytes: 0,
                    blobFileCount: 0,
                    includesBlobs: false,
                    createdAt: info.birthtime.toISOString(),
                });
            }
        }
        return snapshots.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    }

    async createBackup(options?: CreateBackupCommand): Promise<BackupSnapshot> {
        const includeBlobs = options?.includeBlobs ?? true;
        const { snapshot } = await this.writeBackupDirectory("backup", includeBlobs);
        return snapshot;
    }

    async restoreBackup(backupId: string): Promise<void> {
        if (!backupId || backupId.includes("/") || backupId.includes("\\")) {
            throw new Error(`Backup not found: ${backupId}`);
        }
        const dir = join(this.roots.dataRoot, "backups");
        let source: string;
        try {
            source = resolveContainedPath(dir, backupId);
        } catch {
            throw new Error(`Backup not found: ${backupId}`);
        }
        if (source === dir) {
            throw new Error(`Backup not found: ${backupId}`);
        }
        const sourceInfo = await stat(source).catch(() => null);
        if (!sourceInfo) {
            throw new Error(`Backup not found: ${backupId}`);
        }

        let sourceDbPath: string;
        let restoreBlobs = false;
        let sourceBlobsDir: string | null = null;

        if (sourceInfo.isFile() && backupId.endsWith(".sqlite")) {
            sourceDbPath = source;
        } else if (sourceInfo.isDirectory()) {
            const dirBackup = await readDirectoryBackup(source);
            if (!dirBackup) {
                throw new Error(`Backup not found: ${backupId}`);
            }
            sourceDbPath = dirBackup.dbPath;
            restoreBlobs = dirBackup.manifest.includesBlobs;
            sourceBlobsDir = dirBackup.blobsDir;
        } else {
            throw new Error(`Backup not found: ${backupId}`);
        }

        const preRestore = await this.writeBackupDirectory("pre-restore", true);
        const stagingStamp = new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-");
        const stagingTag = `${stagingStamp}-${Math.random().toString(36).slice(2, 8)}`;
        const stagingBlobsDir = join(this.roots.dataRoot, `blobs.staging-${stagingTag}`);
        const oldBlobsDir = join(this.roots.dataRoot, `blobs.old-${stagingTag}`);

        if (restoreBlobs) {
            try {
                if (sourceBlobsDir) {
                    await copyDirectoryWithStats(sourceBlobsDir, stagingBlobsDir);
                } else {
                    await mkdir(stagingBlobsDir, { recursive: true });
                }
            } catch (error) {
                await rm(stagingBlobsDir, { recursive: true, force: true }).catch(() => undefined);
                throw error;
            }
        }

        // Disconnect and purge -wal/-shm before overwriting the main DB so stale WAL frames never replay onto the restored file.
        await this.prisma.$queryRawUnsafe("PRAGMA wal_checkpoint(TRUNCATE)").catch(() => undefined);
        await this.prisma.$disconnect();

        let attemptedDbReplace = false;
        let movedOldBlobs = false;
        let movedStagingBlobs = false;

        try {
            attemptedDbReplace = true;
            await retryOnTransientFileLock(async () => {
                await rm(`${this.roots.databasePath}-wal`, { force: true });
                await rm(`${this.roots.databasePath}-shm`, { force: true });
                await copyFile(sourceDbPath, this.roots.databasePath);
            });

            if (restoreBlobs) {
                const existingBlobRoot = await stat(this.roots.blobRoot).catch(() => null);
                if (existingBlobRoot) {
                    await retryOnTransientFileLock(async () => {
                        await rename(this.roots.blobRoot, oldBlobsDir);
                    });
                    movedOldBlobs = true;
                }
                await retryOnTransientFileLock(async () => {
                    await rename(stagingBlobsDir, this.roots.blobRoot);
                });
                movedStagingBlobs = true;
            }
        } catch (error) {
            if (restoreBlobs) {
                if (movedStagingBlobs) {
                    await retryOnTransientFileLock(async () => {
                        await rm(this.roots.blobRoot, { recursive: true, force: true });
                    }).catch(() => undefined);
                }
                if (movedOldBlobs) {
                    await retryOnTransientFileLock(async () => {
                        await rename(oldBlobsDir, this.roots.blobRoot);
                    }).catch(() => undefined);
                }
                await rm(stagingBlobsDir, { recursive: true, force: true }).catch(() => undefined);
            }
            if (attemptedDbReplace) {
                await retryOnTransientFileLock(async () => {
                    await rm(`${this.roots.databasePath}-wal`, { force: true });
                    await rm(`${this.roots.databasePath}-shm`, { force: true });
                    await copyFile(preRestore.dbPath, this.roots.databasePath);
                }).catch(() => undefined);
            }
            throw error;
        } finally {
            await this.prisma.$connect();
            await configureSqlitePragmas(this.prisma);
        }

        if (movedOldBlobs) {
            await retryOnTransientFileLock(async () => {
                await rm(oldBlobsDir, { recursive: true, force: true });
            }).catch(() => undefined);
        }
    }

    private async writeBackupDirectory(
        prefix: string,
        includeBlobs: boolean,
    ): Promise<{ dirName: string; dirPath: string; dbPath: string; snapshot: BackupSnapshot }> {
        const backupsDir = join(this.roots.dataRoot, "backups");
        const { dirName, dirPath } = await reserveBackupDirectory(backupsDir, prefix);
        try {
            const dbPath = join(dirPath, "cosmos.sqlite");
            await this.prisma.$executeRawUnsafe(
                `VACUUM INTO '${dbPath.replaceAll("'", "''").replaceAll("\\", "/")}'`,
            );
            const databaseBytes = (await stat(dbPath)).size;
            let blobBytes = 0;
            let blobFileCount = 0;
            if (includeBlobs) {
                const copied = await copyDirectoryWithStats(this.roots.blobRoot, join(dirPath, "blobs"));
                blobBytes = copied.bytes;
                blobFileCount = copied.fileCount;
            }
            const createdAt = new Date().toISOString();
            const manifest: BackupManifest = {
                schemaVersion: 1,
                createdAt,
                includesBlobs: includeBlobs,
                databaseBytes,
                blobBytes,
                blobFileCount,
            };
            await writeFile(join(dirPath, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
            return {
                dirName,
                dirPath,
                dbPath,
                snapshot: {
                    id: dirName,
                    name: dirName,
                    byteSize: databaseBytes + blobBytes,
                    databaseBytes,
                    blobBytes,
                    blobFileCount,
                    includesBlobs: includeBlobs,
                    createdAt,
                },
            };
        } catch (error) {
            await rm(dirPath, { recursive: true, force: true }).catch(() => undefined);
            throw error;
        }
    }
}
