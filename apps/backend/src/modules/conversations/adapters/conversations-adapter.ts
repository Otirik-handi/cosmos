import {
    agentConversationCommandAckSchema,
    agentConversationDetailSchema,
    agentConversationListSchema,
    agentMessagePageSchema,
    conversationLimits,
    type AgentConversationCommandAck,
    type AgentConversationDetail,
    type AgentConversationList,
    type AgentMessagePage,
    type CreateAgentConversationCommand,
    type ListAgentConversationsQuery,
    type ListAgentMessagesQuery,
    type UpdateAgentConversationCommand,
} from "@cosmos/api-views";
import type { PrismaClient } from "@prisma/client";
import { appendDomainEventRaw } from "../../workflow/index.js";
import {
    ConversationConflictError,
    ConversationNotFoundError,
    ConversationRevisionConflictError,
} from "../domain/conversation-errors.js";
import type { ConversationsStorePort } from "../ports/conversations-store.port.js";
import {
    computeConversationTotals,
    toAgentConversationSummary,
    toAgentMessage,
} from "./conversation-projection.js";
import {
    previewText,
    projectTurnWithRun,
    TERMINAL_RUN_STATUSES,
} from "./conversation-chat-adapter.js";

export class PrismaConversationsAdapter implements ConversationsStorePort {
    constructor(private readonly prisma: PrismaClient) {}

    async listConversations(query: ListAgentConversationsQuery = {}): Promise<AgentConversationList> {
        const limit = query.limit ?? conversationLimits.maxConversationsListed;
        const rows = await this.prisma.agentConversation.findMany({
            where: { deletedAt: null },
            orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
            take: limit,
            include: {
                activeRun: { select: { status: true } },
                messages: { orderBy: { sequence: "asc" } },
                turns: { orderBy: { createdAt: "desc" }, take: 1 },
            },
        });

        const items = await Promise.all(
            rows.map(async (row) => {
                const latestTurnRow = row.turns[0] ?? null;
                const latestTurn = latestTurnRow
                    ? await projectTurnWithRun(
                        this.prisma,
                        latestTurnRow,
                        row.activeRunId === latestTurnRow.workflowRunId ? (row.activeRun?.status ?? null) : undefined,
                    )
                    : null;
                const activeTurn =
                    latestTurn && (latestTurn.status === "queued" || latestTurn.status === "running")
                        ? latestTurn
                        : null;
                const lastMessage = row.messages.at(-1);
                const totals = computeConversationTotals(row.messages);
                return toAgentConversationSummary({
                    row,
                    messageCount: row.messages.length,
                    activeTurn,
                    lastMessagePreview: previewText(lastMessage?.content),
                    totalTokens: totals.totalTokens,
                    totalCost: totals.totalCost,
                });
            }),
        );

        return agentConversationListSchema.parse({ items });
    }

    async createConversation(
        input: CreateAgentConversationCommand = {},
    ): Promise<AgentConversationDetail> {
        const title = input.title?.trim() || "新对话";
        const modelId = input.modelId === undefined ? null : input.modelId;

        const created = await this.prisma.$transaction(async (tx) => {
            const conversation = await tx.agentConversation.create({
                data: {
                    title,
                    modelId,
                    revision: 1,
                },
            });
            await appendDomainEventRaw(tx, {
                type: "agent_conversation.created.v1",
                aggregateType: "AgentConversation",
                aggregateId: conversation.id,
                payload: { conversationId: conversation.id },
            });
            return conversation;
        });

        return this.getConversation(created.id);
    }

    async getConversation(conversationId: string): Promise<AgentConversationDetail> {
        const row = await this.prisma.agentConversation.findFirst({
            where: { id: conversationId, deletedAt: null },
            include: {
                activeRun: { select: { status: true } },
                messages: { orderBy: { sequence: "asc" } },
                turns: { orderBy: { createdAt: "desc" }, take: 1 },
            },
        });
        if (!row) {
            throw new ConversationNotFoundError(conversationId);
        }

        const latestTurnRow = row.turns[0] ?? null;
        const latestTurn = latestTurnRow
            ? await projectTurnWithRun(
                this.prisma,
                latestTurnRow,
                row.activeRunId === latestTurnRow.workflowRunId ? (row.activeRun?.status ?? null) : undefined,
            )
            : null;
        const activeTurn =
            latestTurn && (latestTurn.status === "queued" || latestTurn.status === "running")
                ? latestTurn
                : null;
        const totals = computeConversationTotals(row.messages);
        const recentMessages = row.messages.slice(-conversationLimits.defaultMessagesPageLimit);
        const summary = toAgentConversationSummary({
            row,
            messageCount: row.messages.length,
            activeTurn,
            lastMessagePreview: previewText(row.messages.at(-1)?.content),
            totalTokens: totals.totalTokens,
            totalCost: totals.totalCost,
        });

        return agentConversationDetailSchema.parse({
            ...summary,
            messages: recentMessages.map(toAgentMessage),
            latestTurn,
        });
    }

    async updateConversation(
        conversationId: string,
        input: UpdateAgentConversationCommand,
    ): Promise<AgentConversationDetail> {
        await this.prisma.$transaction(async (tx) => {
            const updated = await tx.agentConversation.updateMany({
                where: { id: conversationId, deletedAt: null, revision: input.expectedRevision },
                data: {
                    revision: { increment: 1 },
                    ...(input.title === undefined ? {} : { title: input.title.trim() }),
                    ...(input.modelId === undefined ? {} : { modelId: input.modelId }),
                },
            });
            if (updated.count === 0) {
                const existing = await tx.agentConversation.findFirst({
                    where: { id: conversationId, deletedAt: null },
                    select: { id: true },
                });
                if (!existing) {
                    throw new ConversationNotFoundError(conversationId);
                }
                throw new ConversationRevisionConflictError(conversationId);
            }
            await appendDomainEventRaw(tx, {
                type: "agent_conversation.updated.v1",
                aggregateType: "AgentConversation",
                aggregateId: conversationId,
                payload: { conversationId },
            });
        });

        return this.getConversation(conversationId);
    }

    async deleteConversation(conversationId: string): Promise<AgentConversationCommandAck> {
        await this.prisma.$transaction(async (tx) => {
            const existing = await tx.agentConversation.findFirst({
                where: { id: conversationId, deletedAt: null },
                include: { activeRun: { select: { status: true } } },
            });
            if (!existing) {
                throw new ConversationNotFoundError(conversationId);
            }
            if (existing.activeRunId && existing.activeRun && !TERMINAL_RUN_STATUSES.has(existing.activeRun.status)) {
                throw new ConversationConflictError("该对话有正在执行的回答，请先停止生成后再删除。");
            }
            await tx.agentConversation.update({
                where: { id: conversationId },
                data: {
                    deletedAt: new Date(),
                    activeRunId: null,
                    activeTurnId: null,
                    activeStartedAt: null,
                },
            });
            await appendDomainEventRaw(tx, {
                type: "agent_conversation.deleted.v1",
                aggregateType: "AgentConversation",
                aggregateId: conversationId,
                payload: { conversationId },
            });
        });

        return agentConversationCommandAckSchema.parse({ ok: true, conversationId });
    }

    async listMessages(
        conversationId: string,
        query: ListAgentMessagesQuery = {},
    ): Promise<AgentMessagePage> {
        const exists = await this.prisma.agentConversation.findFirst({
            where: { id: conversationId, deletedAt: null },
            select: { id: true },
        });
        if (!exists) {
            throw new ConversationNotFoundError(conversationId);
        }

        const limit = query.limit ?? conversationLimits.defaultMessagesPageLimit;
        const rows = await this.prisma.agentMessage.findMany({
            where: {
                conversationId,
                ...(query.beforeSequence === undefined ? {} : { sequence: { lt: query.beforeSequence } }),
            },
            orderBy: { sequence: "desc" },
            take: limit + 1,
        });
        const hasMore = rows.length > limit;
        const pageRows = rows.slice(0, limit).reverse();
        const nextBeforeSequence = hasMore && pageRows[0] ? pageRows[0].sequence : null;

        return agentMessagePageSchema.parse({
            conversationId,
            items: pageRows.map(toAgentMessage),
            hasMore,
            nextBeforeSequence,
        });
    }
}
