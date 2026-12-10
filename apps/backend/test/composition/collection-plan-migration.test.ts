import { cp, mkdir, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { withRepository, withTestDatabase } from "../fixtures/storage-index.fixtures.js";

type ColumnInfo = { name: string; notnull: number | bigint };

describe("CollectionPlan expand 迁移 (ADR-0023 决策 2)", () => {
    it("建出计划表，WorkflowRun.planId 可空而 Checkpoint/TriggerBinding.planId 非空，且已移除旧 Run 表", async () => {
        await withRepository("collection-plan", async (repository) => {
            const planColumns = await repository.prisma.$queryRawUnsafe<ColumnInfo[]>(
                `PRAGMA table_info("CollectionPlan")`,
            );
            expect(planColumns.map((column) => column.name)).toEqual(expect.arrayContaining([
                "id",
                "name",
                "sourceId",
                "connectionId",
                "mediaPolicyJson",
                "knowledgePolicyJson",
                "overlapPolicy",
                "enabled",
                "revision",
                "createdAt",
                "updatedAt",
            ]));

            const knowledgePolicyCol = planColumns.find((column) => column.name === "knowledgePolicyJson");
            expect(knowledgePolicyCol, "CollectionPlan.knowledgePolicyJson 必须存在").toBeDefined();
            expect(Number(knowledgePolicyCol?.notnull), "CollectionPlan.knowledgePolicyJson 必须可空").toBe(0);

            const workflowRunColumns = await repository.prisma.$queryRawUnsafe<ColumnInfo[]>(
                `PRAGMA table_info("WorkflowRun")`,
            );
            const workflowPlanId = workflowRunColumns.find((column) => column.name === "planId");
            expect(workflowPlanId, "WorkflowRun.planId 必须存在").toBeDefined();
            expect(Number(workflowPlanId?.notnull), "WorkflowRun.planId 必须可空").toBe(0);

            for (const table of ["Checkpoint", "TriggerBinding"]) {
                const columns = await repository.prisma.$queryRawUnsafe<ColumnInfo[]>(
                    `PRAGMA table_info("${table}")`,
                );
                const planId = columns.find((column) => column.name === "planId");
                expect(planId, `${table}.planId 必须存在`).toBeDefined();
                expect(Number(planId?.notnull), `${table}.planId 必须非空`).toBe(1);
            }
            const legacyRunColumns = await repository.prisma.$queryRawUnsafe<ColumnInfo[]>(
                `PRAGMA table_info("Run")`,
            );
            expect(legacyRunColumns, "旧 Run 表已由第 50 号迁移移除").toEqual([]);
        });
    });

    it("计划与采集目标一对一：同一目标的第二个计划被数据库拒绝", async () => {
        await withRepository("collection-plan", async (repository) => {
            // 创建来源已经带出默认计划（切片 1c-1a），这里要证明的是第二个计划进不来，
            // 而不是靠调用方自觉维持一对一。
            const source = await repository.createSource({
                name: "Bilibili 动态",
                sourceDefinitionRef: "source.fixture-rss@1",
                operationId: "fetch",
                config: {},
            });

            await expect(repository.prisma.collectionPlan.create({
                data: { id: "plan-2", name: "同一目标的第二个计划", sourceId: source.id },
            })).rejects.toThrow(/Unique constraint/);
        });
    });

    it("第 54 号迁移从第 53 号旧库升级：回填 NULL planId、清理孤儿行并移除 4 个旧列", async () => {
        await withTestDatabase("collection-plan-step4-cleanup", async (database) => {
            const migrationsRoot = resolve(process.cwd(), "apps/backend/prisma/migrations");
            const entries = await readdir(migrationsRoot, { withFileTypes: true });
            const migrations = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
            const prevMigration = "20261210100000_entity_redirect";
            const cleanupMigration = "20261210110000_collection_plan_contract_cleanup";
            const prevIndex = migrations.indexOf(prevMigration);
            expect(prevIndex).toBeGreaterThanOrEqual(0);
            expect(migrations).toContain(cleanupMigration);

            const deploySubset = async (names: readonly string[]) => {
                const sourceRoot = resolve(process.cwd(), "apps/backend/prisma");
                const targetRoot = join(database.root, `prisma-${names.length}`);
                const targetMigrations = join(targetRoot, "migrations");
                await mkdir(targetMigrations, { recursive: true });
                await cp(join(sourceRoot, "schema.prisma"), join(targetRoot, "schema.prisma"));
                await cp(join(sourceRoot, "migrations", "migration_lock.toml"), join(targetMigrations, "migration_lock.toml"));
                await Promise.all(names.map((name) => cp(join(sourceRoot, "migrations", name), join(targetMigrations, name), { recursive: true })));
                database.deploy(join(targetRoot, "schema.prisma"));
            };

            await deploySubset(migrations.slice(0, prevIndex + 1));

            const legacy = database.openClient();
            await legacy.$executeRawUnsafe(`
                INSERT INTO "ConnectionInstance" ("id", "name", "connectorId", "status", "createdAt", "updatedAt")
                VALUES ('conn-1', '主账号', 'bilibili', 'active', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')
            `);
            await legacy.$executeRawUnsafe(`
                INSERT INTO "SourceInstance" ("id", "name", "kind", "sourceDefinitionRef", "operationId", "configJson", "enabled", "revision", "connectionId", "createdAt", "updatedAt")
                VALUES
                    ('source-with-plan', '有计划来源', 'rss', 'source.rss@1', 'fetch', '{}', 1, 2, 'conn-1', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
                    ('source-orphan', '孤儿来源', 'rss', 'source.rss@1', 'fetch', '{}', 0, 1, NULL, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')
            `);
            await legacy.$executeRawUnsafe(`
                INSERT INTO "CollectionPlan" ("id", "name", "sourceId", "connectionId", "overlapPolicy", "enabled", "revision", "createdAt", "updatedAt")
                VALUES ('plan:source-with-plan', '有计划来源', 'source-with-plan', 'conn-1', 'forbid', 1, 1, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')
            `);
            await legacy.$executeRawUnsafe(`
                INSERT INTO "TriggerBinding" ("id", "sourceId", "planId", "kind", "configJson", "enabled", "revision", "createdAt", "updatedAt")
                VALUES
                    ('trigger-backfill', 'source-with-plan', NULL, 'schedule', '{"intervalMs":60000}', 1, 1, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
                    ('trigger-orphan', 'source-orphan', NULL, 'schedule', '{"intervalMs":60000}', 1, 1, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')
            `);
            await legacy.$executeRawUnsafe(`
                INSERT INTO "Checkpoint" ("id", "sourceInstanceId", "planId", "cursor", "revision", "updatedAt")
                VALUES
                    ('cp-backfill', 'source-with-plan', NULL, 'cursor-1', 5, '2026-12-01T00:00:00.000Z'),
                    ('cp-orphan', 'source-orphan', NULL, 'cursor-orphan', 1, '2026-12-01T00:00:00.000Z')
            `);
            await legacy.$disconnect();

            await deploySubset(migrations);

            const migrated = database.openClient();
            const sourceCols = await migrated.$queryRawUnsafe<ColumnInfo[]>(`PRAGMA table_info("SourceInstance")`);
            const triggerCols = await migrated.$queryRawUnsafe<ColumnInfo[]>(`PRAGMA table_info("TriggerBinding")`);
            const checkpointCols = await migrated.$queryRawUnsafe<ColumnInfo[]>(`PRAGMA table_info("Checkpoint")`);

            expect(sourceCols.map((c) => c.name)).not.toContain("enabled");
            expect(sourceCols.map((c) => c.name)).not.toContain("connectionId");
            expect(triggerCols.map((c) => c.name)).not.toContain("sourceId");
            expect(Number(triggerCols.find((c) => c.name === "planId")?.notnull)).toBe(1);
            expect(checkpointCols.map((c) => c.name)).not.toContain("sourceInstanceId");
            expect(Number(checkpointCols.find((c) => c.name === "planId")?.notnull)).toBe(1);

            const bindings = await migrated.triggerBinding.findMany({ orderBy: { id: "asc" } });
            const checkpoints = await migrated.checkpoint.findMany({ orderBy: { id: "asc" } });
            const sources = await migrated.sourceInstance.findMany({ orderBy: { id: "asc" } });
            await migrated.$disconnect();

            expect(bindings).toEqual([
                expect.objectContaining({ id: "trigger-backfill", planId: "plan:source-with-plan", configJson: '{"intervalMs":60000}' }),
            ]);
            expect(checkpoints).toEqual([
                expect.objectContaining({ id: "cp-backfill", planId: "plan:source-with-plan", cursor: "cursor-1", revision: 5 }),
            ]);
            expect(sources.map((s) => s.id)).toEqual(["source-orphan", "source-with-plan"]);
        });
    });
});
