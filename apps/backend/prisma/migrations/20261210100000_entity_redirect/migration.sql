-- CreateTable
CREATE TABLE "EntityRedirect" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "canonicalEntityId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EntityRedirect_canonicalEntityId_fkey" FOREIGN KEY ("canonicalEntityId") REFERENCES "Entity" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "EntityRedirect_canonicalEntityId_idx" ON "EntityRedirect"("canonicalEntityId");
