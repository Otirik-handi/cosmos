import {
    conversationLimits,
    deepReadErrorCodeSchema,
    sendAgentMessageResponseSchema,
    type AgentConversationDetail,
    type AgentConversationTurn,
    type AgentMessage,
    type SendAgentMessageResponse,
} from "@cosmos/api-views";
import type { Prisma, PrismaClient } from "@prisma/client";
import { isUniqueConstraintError } from "../../../shared/storage/index.js";
import {
    appendDomainEventRaw,
    assertWorkflowActionFence,
    cancelWorkflowRunInTransaction,
    createWorkflowEnvelopeInTransaction,
    WorkflowHostConflictError,
} from "../../workflow/index.js";
import { AGENT_CHAT_WORKFLOW_ERROR_MESSAGES } from "../application/conversation-chat-workflow.js";
import { ConversationChatError } from "../domain/conversation-errors.js";
import type {
    ConversationChatStorePort,
    ConversationPreparationRecord,
    EnqueueConversationTurnInput,
    FinalizeConversationTurnInput,
    RecordConversationStepInput,
} from "../ports/conversations-store.port.js";
import { toAgentConversationTurn, toAgentMessage } from "./conversation-projection.js";

export const TERMINAL_RUN_STATUSES = new Set(["completed", "failed", "cancelled"]);
const WORKFLOW_DEFINITION_KEY = "cosmos.agent-chat";

const PUBLIC_FAILURE_CODES: Record<string, true> = {
    timeout: true,
    authentication_required: true,
    rate_limited: true,
    budget_exhausted: true,
    invalid_configuration: true,
    dependency_unavailable: true,
    malformed_payload: true,
    generation_failed: true,
};

export function previewText(content: string | null | undefined): string | null {
    if (!content) return null;
    const normalized = content.replace(/\s+/g, " ").trim();
    if (!normalized) return null;
    return normalized.length > 140 ? `${normalized.slice(0, 139)}…` : normalized;
}

async function resolveFailureCode(
    prisma: PrismaClient,
    runId: string,
): Promise<AgentConversationTurn["errorCode"]> {
    const job = await prisma.job.findFirst({
        where: {
            workflowRunId: runId,
            kind: "workflow-activity",
            status: "failed_terminal",
            workflowRun: { definitionKey: WORKFLOW_DEFINITION_KEY },
        },
        select: { errorCode: true },
        orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
    });
    if (job?.errorCode && PUBLIC_FAILURE_CODES[job.errorCode]) {
        const parsed = deepReadErrorCodeSchema.safeParse(job.errorCode);
        if (parsed.success) return parsed.data;
    }
    const run = await prisma.workflowRun.findFirst({
        where: { id: runId, definitionKey: WORKFLOW_DEFINITION_KEY, status: "failed" },
        select: { errorMessage: true },
    });
    if (run?.errorMessage === AGENT_CHAT_WORKFLOW_ERROR_MESSAGES.budget_exhausted) {
        return "budget_exhausted";
    }
    if (run?.errorMessage === AGENT_CHAT_WORKFLOW_ERROR_MESSAGES.malformed_payload) {
        return "malformed_payload";
    }
    return "generation_failed";
}

export async function projectTurnWithRun(
    prisma: PrismaClient,
    turnRow: Prisma.AgentConversationTurnGetPayload<object>,
    runStatus?: string | null,
): Promise<AgentConversationTurn> {
    const effectiveRunStatus = runStatus !== undefined
        ? runStatus
        : (await prisma.workflowRun.findUnique({
            where: { id: turnRow.workflowRunId },
            select: { status: true },
        }))?.status ?? null;

    if (turnRow.status === "completed" || turnRow.status === "cancelled" || turnRow.status === "failed") {
        return toAgentConversationTurn(turnRow);
    }
    if (effectiveRunStatus === "failed") {
        const errorCode = await resolveFailureCode(prisma, turnRow.workflowRunId);
        return toAgentConversationTurn(turnRow, { status: "failed", errorCode });
    }
    if (effectiveRunStatus === "cancelled") {
        return toAgentConversationTurn(turnRow, { status: "cancelled", errorCode: null });
    }
    if (effectiveRunStatus === "completed" && !turnRow.assistantMessageId) {
        return toAgentConversationTurn(turnRow, { status: "failed", errorCode: "generation_failed" });
    }
    if (effectiveRunStatus === "running" || effectiveRunStatus === "waiting") {
        return toAgentConversationTurn(turnRow, { status: "running" });
    }
    return toAgentConversationTurn(turnRow);
}

function toSummaryFromDetail(detail: AgentConversationDetail) {
    return {
        id: detail.id,
        title: detail.title,
        modelId: detail.modelId,
        revision: detail.revision,
        messageCount: detail.messageCount,
        activeTurn: detail.activeTurn,
        lastMessagePreview: detail.lastMessagePreview,
        totalTokens: detail.totalTokens,
        ...(detail.totalCost === undefined ? {} : { totalCost: detail.totalCost }),
        createdAt: detail.createdAt,
        updatedAt: detail.updatedAt,
    };
}

export class PrismaConversationChatAdapter implements ConversationChatStorePort {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly readDetail: (conversationId: string) => Promise<AgentConversationDetail>,
    ) {}

    async readConversationForTurn(conversationId: string): Promise<ConversationPreparationRecord | null> {
        const row = await this.prisma.agentConversation.findFirst({
            where: { id: conversationId, deletedAt: null },
            include: {
                messages: {
                    orderBy: { sequence: "desc" },
                    take: conversationLimits.maxContextMessages,
                },
            },
        });
        if (!row) {
            return null;
        }
        return {
            id: row.id,
            title: row.title,
            modelId: row.modelId,
            recentMessages: row.messages.reverse().map((msg) => ({
                role: msg.role as "user" | "assistant",
                content: msg.content,
                sequence: msg.sequence,
            })),
        };
    }

    async findTurnByIdempotencyKey(idempotencyKey: string): Promise<{
        conversationId: string;
        requestHash: string;
        response: SendAgentMessageResponse;
    } | null> {
        const turn = await this.prisma.agentConversationTurn.findUnique({
            where: { idempotencyKey },
        });
        if (!turn) {
            return null;
        }
        const [detail, userMsg] = await Promise.all([
            this.readDetail(turn.conversationId),
            this.prisma.agentMessage.findUnique({ where: { id: turn.userMessageId } }),
        ]);
        if (!userMsg) {
            throw new ConversationChatError("conflict", "Replayed turn is missing its user message.");
        }
        const projectedTurn = await projectTurnWithRun(this.prisma, turn);
        return {
            conversationId: turn.conversationId,
            requestHash: turn.requestHash,
            response: sendAgentMessageResponseSchema.parse({
                conversation: toSummaryFromDetail(detail),
                userMessage: toAgentMessage(userMsg),
                turn: projectedTurn,
            }),
        };
    }

    async enqueueTurn(input: EnqueueConversationTurnInput): Promise<SendAgentMessageResponse> {
        try {
            const result = await this.prisma.$transaction(async (tx) => {
                const replay = await tx.agentConversationTurn.findUnique({
                    where: { idempotencyKey: input.idempotencyKey },
                });
                if (replay) {
                    if (replay.conversationId !== input.conversationId || replay.requestHash !== input.requestHash) {
                        throw new ConversationChatError("conflict", "Idempotency key reused with different request.");
                    }
                    return { turnId: replay.id, userMessageId: replay.userMessageId };
                }

                const conversation = await tx.agentConversation.findFirst({
                    where: { id: input.conversationId, deletedAt: null },
                });
                if (!conversation) {
                    throw new ConversationChatError("not_found", `Conversation not found: ${input.conversationId}`);
                }

                if (conversation.activeRunId) {
                    const activeRun = await tx.workflowRun.findUnique({
                        where: { id: conversation.activeRunId },
                        select: { status: true },
                    });
                    if (activeRun && !TERMINAL_RUN_STATUSES.has(activeRun.status)) {
                        throw new ConversationChatError("conflict", "该对话已有正在进行的回答，请等待完成或先停止生成。");
                    }
                    await tx.agentConversation.updateMany({
                        where: { id: conversation.id, activeRunId: conversation.activeRunId },
                        data: { activeRunId: null, activeTurnId: null, activeStartedAt: null },
                    });
                }

                const lastMsg = await tx.agentMessage.findFirst({
                    where: { conversationId: conversation.id },
                    orderBy: { sequence: "desc" },
                    select: { sequence: true },
                });
                const nextSeq = (lastMsg?.sequence ?? 0) + 1;

                const run = await createWorkflowEnvelopeInTransaction(tx, {
                    runId: input.runId,
                    idempotencyKey: input.idempotencyKey,
                    definition: input.definition,
                    inputSnapshot: input.inputSnapshot,
                    productRun: {
                        conversationId: conversation.id,
                        turnId: input.turnId,
                        status: "queued",
                    },
                });

                await tx.agentMessage.create({
                    data: {
                        id: input.userMessageId,
                        conversationId: conversation.id,
                        turnId: input.turnId,
                        sequence: nextSeq,
                        role: "user",
                        content: input.content,
                    },
                });

                await tx.agentConversationTurn.create({
                    data: {
                        id: input.turnId,
                        conversationId: conversation.id,
                        idempotencyKey: input.idempotencyKey,
                        requestHash: input.requestHash,
                        userMessageId: input.userMessageId,
                        workflowRunId: run.runId,
                        modelId: input.resolvedModelId,
                        status: "queued",
                        currentStepLabel: "已入队，等待开始…",
                        stepsJson: "[]",
                    },
                });

                const claimed = await tx.agentConversation.updateMany({
                    where: { id: conversation.id, deletedAt: null, activeRunId: null },
                    data: {
                        activeRunId: run.runId,
                        activeTurnId: input.turnId,
                        activeStartedAt: new Date(run.createdAt),
                        ...(input.autoTitle ? { title: input.autoTitle } : {}),
                    },
                });
                if (claimed.count !== 1) {
                    throw new ConversationChatError("conflict", "该对话已有正在进行的回答，请等待完成或先停止生成。");
                }

                await appendDomainEventRaw(tx, {
                    type: "agent_conversation.turn_updated.v1",
                    aggregateType: "AgentConversation",
                    aggregateId: conversation.id,
                    workflowRunId: run.runId,
                    payload: {
                        conversationId: conversation.id,
                        turnId: input.turnId,
                        status: "queued",
                    },
                });

                return { turnId: input.turnId, userMessageId: input.userMessageId };
            });

            const [detail, userMsg, turnRow] = await Promise.all([
                this.readDetail(input.conversationId),
                this.prisma.agentMessage.findUniqueOrThrow({ where: { id: result.userMessageId } }),
                this.prisma.agentConversationTurn.findUniqueOrThrow({ where: { id: result.turnId } }),
            ]);
            const projectedTurn = await projectTurnWithRun(this.prisma, turnRow);

            return sendAgentMessageResponseSchema.parse({
                conversation: toSummaryFromDetail(detail),
                userMessage: toAgentMessage(userMsg),
                turn: projectedTurn,
            });
        } catch (error) {
            if (isUniqueConstraintError(error)) {
                const replay = await this.findTurnByIdempotencyKey(input.idempotencyKey);
                if (replay && replay.conversationId === input.conversationId && replay.requestHash === input.requestHash) {
                    return replay.response;
                }
                throw new ConversationChatError("conflict", "Conversation turn conflict.");
            }
            if (error instanceof WorkflowHostConflictError) {
                throw new ConversationChatError("conflict", error.message);
            }
            throw error;
        }
    }

    async cancelActiveTurn(conversationId: string): Promise<AgentConversationTurn> {
        const updatedTurnId = await this.prisma.$transaction(async (tx) => {
            const conversation = await tx.agentConversation.findFirst({
                where: { id: conversationId, deletedAt: null },
            });
            if (!conversation) {
                throw new ConversationChatError("not_found", `Conversation not found: ${conversationId}`);
            }

            if (!conversation.activeRunId || !conversation.activeTurnId) {
                const latest = await tx.agentConversationTurn.findFirst({
                    where: { conversationId },
                    orderBy: { createdAt: "desc" },
                });
                if (latest && latest.status === "cancelled") {
                    return latest.id;
                }
                throw new ConversationChatError("conflict", "当前没有正在进行的回答。");
            }

            const turn = await tx.agentConversationTurn.findUnique({
                where: { id: conversation.activeTurnId },
            });
            if (!turn) {
                throw new ConversationChatError("conflict", "当前没有正在进行的回答。");
            }
            if (turn.status === "cancelled") {
                return turn.id;
            }
            if (turn.status === "completed" || turn.status === "failed") {
                await tx.agentConversation.updateMany({
                    where: { id: conversationId, activeRunId: conversation.activeRunId },
                    data: { activeRunId: null, activeTurnId: null, activeStartedAt: null },
                });
                throw new ConversationChatError("conflict", "当前回答已结束，无法取消。");
            }

            try {
                await cancelWorkflowRunInTransaction(tx, {
                    runId: conversation.activeRunId,
                    reason: "用户停止生成",
                });
            } catch (error) {
                if (!(error instanceof WorkflowHostConflictError)) {
                    throw error;
                }
            }

            await tx.agentConversationTurn.update({
                where: { id: turn.id },
                data: {
                    status: "cancelled",
                    currentStepLabel: null,
                    errorCode: null,
                },
            });

            await tx.agentConversation.updateMany({
                where: { id: conversationId, activeRunId: conversation.activeRunId },
                data: { activeRunId: null, activeTurnId: null, activeStartedAt: null },
            });

            await appendDomainEventRaw(tx, {
                type: "agent_conversation.turn_updated.v1",
                aggregateType: "AgentConversation",
                aggregateId: conversationId,
                workflowRunId: conversation.activeRunId,
                payload: {
                    conversationId,
                    turnId: turn.id,
                    status: "cancelled",
                },
            });

            return turn.id;
        });

        const row = await this.prisma.agentConversationTurn.findUniqueOrThrow({
            where: { id: updatedTurnId },
        });
        return toAgentConversationTurn(row);
    }

    async recordStep(input: RecordConversationStepInput): Promise<{ ok: true }> {
        await this.prisma.$transaction(async (tx) => {
            try {
                await assertWorkflowActionFence(tx, input.fence, input.fence.workflowRunId);
            } catch (error) {
                throw new ConversationChatError(
                    "conflict",
                    error instanceof Error ? error.message : "Lease fence rejected.",
                );
            }

            const turn = await tx.agentConversationTurn.findUnique({
                where: { id: input.turnId },
            });
            if (
                !turn
                || turn.conversationId !== input.conversationId
                || turn.workflowRunId !== input.fence.workflowRunId
            ) {
                throw new ConversationChatError("conflict", "Conversation turn does not match fenced run.");
            }
            if (turn.status === "completed" || turn.status === "failed" || turn.status === "cancelled") {
                throw new ConversationChatError("conflict", "Conversation turn is already terminal.");
            }

            await tx.agentConversationTurn.update({
                where: { id: turn.id },
                data: {
                    status: "running",
                    currentStepLabel: input.currentStepLabel,
                    stepsJson: JSON.stringify(input.steps),
                },
            });

            await appendDomainEventRaw(tx, {
                type: "agent_conversation.turn_updated.v1",
                aggregateType: "AgentConversation",
                aggregateId: input.conversationId,
                workflowRunId: input.fence.workflowRunId,
                payload: {
                    conversationId: input.conversationId,
                    turnId: turn.id,
                    status: "running",
                },
            });
        });

        return { ok: true };
    }

    async finalizeTurn(input: FinalizeConversationTurnInput): Promise<AgentMessage> {
        const messageRow = await this.prisma.$transaction(async (tx) => {
            try {
                await assertWorkflowActionFence(tx, input.fence, input.fence.workflowRunId);
            } catch (error) {
                throw new ConversationChatError(
                    "conflict",
                    error instanceof Error ? error.message : "Lease fence rejected.",
                );
            }

            const turn = await tx.agentConversationTurn.findUnique({
                where: { id: input.turnId },
            });
            if (
                !turn
                || turn.conversationId !== input.conversationId
                || turn.workflowRunId !== input.fence.workflowRunId
            ) {
                throw new ConversationChatError("conflict", "Conversation turn does not match fenced run.");
            }

            if (turn.assistantMessageId) {
                return tx.agentMessage.findUniqueOrThrow({ where: { id: turn.assistantMessageId } });
            }
            if (turn.status === "cancelled" || turn.status === "failed") {
                throw new ConversationChatError("conflict", "Conversation turn was already terminated.");
            }

            const lastMsg = await tx.agentMessage.findFirst({
                where: { conversationId: input.conversationId },
                orderBy: { sequence: "desc" },
                select: { sequence: true },
            });
            const nextSeq = (lastMsg?.sequence ?? 0) + 1;

            const usageJson = input.usage ? JSON.stringify(input.usage) : null;
            const costJson = input.cost ? JSON.stringify(input.cost) : null;

            const createdMsg = await tx.agentMessage.create({
                data: {
                    conversationId: input.conversationId,
                    turnId: turn.id,
                    sequence: nextSeq,
                    role: "assistant",
                    content: input.content,
                    citationsJson: JSON.stringify(input.citations),
                    toolTraceJson: JSON.stringify(input.toolTrace),
                    provider: input.provider,
                    model: input.model,
                    usageJson,
                    costJson,
                },
            });

            await tx.agentConversationTurn.update({
                where: { id: turn.id },
                data: {
                    status: "completed",
                    assistantMessageId: createdMsg.id,
                    currentStepLabel: null,
                    stepsJson: JSON.stringify(input.toolTrace),
                    provider: input.provider,
                    model: input.model,
                    usageJson,
                    costJson,
                    errorCode: null,
                },
            });

            await tx.agentConversation.updateMany({
                where: { id: input.conversationId, activeRunId: input.fence.workflowRunId },
                data: { activeRunId: null, activeTurnId: null, activeStartedAt: null },
            });

            await appendDomainEventRaw(tx, {
                type: "agent_conversation.turn_updated.v1",
                aggregateType: "AgentConversation",
                aggregateId: input.conversationId,
                workflowRunId: input.fence.workflowRunId,
                payload: {
                    conversationId: input.conversationId,
                    turnId: turn.id,
                    status: "completed",
                },
            });

            return createdMsg;
        });

        return toAgentMessage(messageRow);
    }
}
