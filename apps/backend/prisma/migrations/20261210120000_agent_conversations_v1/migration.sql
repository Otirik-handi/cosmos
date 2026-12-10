-- CreateTable
CREATE TABLE "AgentConversation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL DEFAULT '新对话',
    "modelId" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "activeRunId" TEXT,
    "activeTurnId" TEXT,
    "activeStartedAt" DATETIME,
    "deletedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AgentConversation_activeRunId_fkey" FOREIGN KEY ("activeRunId") REFERENCES "WorkflowRun" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AgentMessage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "conversationId" TEXT NOT NULL,
    "turnId" TEXT,
    "sequence" INTEGER NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "citationsJson" TEXT,
    "toolTraceJson" TEXT,
    "provider" TEXT,
    "model" TEXT,
    "usageJson" TEXT,
    "costJson" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AgentMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "AgentConversation" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AgentConversationTurn" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "conversationId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "userMessageId" TEXT NOT NULL,
    "assistantMessageId" TEXT,
    "workflowRunId" TEXT NOT NULL,
    "modelId" TEXT,
    "status" TEXT NOT NULL,
    "currentStepLabel" TEXT,
    "stepsJson" TEXT NOT NULL DEFAULT '[]',
    "provider" TEXT,
    "model" TEXT,
    "usageJson" TEXT,
    "costJson" TEXT,
    "errorCode" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AgentConversationTurn_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "AgentConversation" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AgentConversationTurn_workflowRunId_fkey" FOREIGN KEY ("workflowRunId") REFERENCES "WorkflowRun" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "AgentConversation_activeRunId_idx" ON "AgentConversation"("activeRunId");

-- CreateIndex
CREATE INDEX "AgentConversation_deletedAt_updatedAt_idx" ON "AgentConversation"("deletedAt", "updatedAt");

-- CreateIndex
CREATE INDEX "AgentMessage_conversationId_createdAt_idx" ON "AgentMessage"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "AgentMessage_turnId_idx" ON "AgentMessage"("turnId");

-- CreateIndex
CREATE UNIQUE INDEX "AgentMessage_conversationId_sequence_key" ON "AgentMessage"("conversationId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "AgentConversationTurn_idempotencyKey_key" ON "AgentConversationTurn"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "AgentConversationTurn_userMessageId_key" ON "AgentConversationTurn"("userMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "AgentConversationTurn_assistantMessageId_key" ON "AgentConversationTurn"("assistantMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "AgentConversationTurn_workflowRunId_key" ON "AgentConversationTurn"("workflowRunId");

-- CreateIndex
CREATE INDEX "AgentConversationTurn_conversationId_createdAt_idx" ON "AgentConversationTurn"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "AgentConversationTurn_status_updatedAt_idx" ON "AgentConversationTurn"("status", "updatedAt");
