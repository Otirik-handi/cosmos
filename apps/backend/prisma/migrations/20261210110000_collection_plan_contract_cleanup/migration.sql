-- Backfill any null planId rows from SourceInstance before enforcing NOT NULL
UPDATE "TriggerBinding"
SET "planId" = (
    SELECT "CollectionPlan"."id"
    FROM "CollectionPlan"
    WHERE "CollectionPlan"."sourceId" = "TriggerBinding"."sourceId"
    LIMIT 1
)
WHERE "planId" IS NULL;

DELETE FROM "TriggerBinding" WHERE "planId" IS NULL;

UPDATE "Checkpoint"
SET "planId" = (
    SELECT "CollectionPlan"."id"
    FROM "CollectionPlan"
    WHERE "CollectionPlan"."sourceId" = "Checkpoint"."sourceInstanceId"
    LIMIT 1
)
WHERE "planId" IS NULL;

DELETE FROM "Checkpoint" WHERE "planId" IS NULL;

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;

CREATE TABLE "new_SourceInstance" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sourceDefinitionRef" TEXT NOT NULL,
    "operationId" TEXT NOT NULL,
    "configJson" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "deletedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_SourceInstance" ("configJson", "createdAt", "deletedAt", "id", "kind", "name", "operationId", "revision", "sourceDefinitionRef", "updatedAt")
SELECT "configJson", "createdAt", "deletedAt", "id", "kind", "name", "operationId", "revision", "sourceDefinitionRef", "updatedAt" FROM "SourceInstance";
DROP TABLE "SourceInstance";
ALTER TABLE "new_SourceInstance" RENAME TO "SourceInstance";

CREATE TABLE "new_TriggerBinding" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "planId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'schedule',
    "configJson" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "webhookToken" TEXT,
    "secretRef" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "TriggerBinding_planId_fkey" FOREIGN KEY ("planId") REFERENCES "CollectionPlan" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_TriggerBinding" ("configJson", "createdAt", "enabled", "id", "kind", "planId", "revision", "secretRef", "updatedAt", "webhookToken")
SELECT "configJson", "createdAt", "enabled", "id", "kind", "planId", "revision", "secretRef", "updatedAt", "webhookToken" FROM "TriggerBinding";
DROP TABLE "TriggerBinding";
ALTER TABLE "new_TriggerBinding" RENAME TO "TriggerBinding";
CREATE UNIQUE INDEX "TriggerBinding_webhookToken_key" ON "TriggerBinding"("webhookToken");
CREATE UNIQUE INDEX "TriggerBinding_planId_kind_key" ON "TriggerBinding"("planId", "kind");

CREATE TABLE "new_Checkpoint" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "planId" TEXT NOT NULL,
    "cursor" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "workflowRunId" TEXT,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Checkpoint_planId_fkey" FOREIGN KEY ("planId") REFERENCES "CollectionPlan" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Checkpoint_workflowRunId_fkey" FOREIGN KEY ("workflowRunId") REFERENCES "WorkflowRun" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Checkpoint" ("cursor", "id", "planId", "revision", "updatedAt", "workflowRunId")
SELECT "cursor", "id", "planId", "revision", "updatedAt", "workflowRunId" FROM "Checkpoint";
DROP TABLE "Checkpoint";
ALTER TABLE "new_Checkpoint" RENAME TO "Checkpoint";
CREATE UNIQUE INDEX "Checkpoint_planId_key" ON "Checkpoint"("planId");

PRAGMA foreign_key_check;
PRAGMA foreign_keys=ON;
