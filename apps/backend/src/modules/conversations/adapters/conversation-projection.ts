import type {
    AgentConversation,
    AgentConversationTurn as PrismaTurn,
    AgentMessage as PrismaMessage,
} from "@prisma/client";
import {
    agentConversationSummarySchema,
    agentConversationTurnSchema,
    agentMessageSchema,
    deepReadErrorCodeSchema,
    type AgentConversationSummary,
    type AgentConversationTurn,
    type AgentMessage,
} from "@cosmos/api-views";

export function parseJsonSafe<T>(raw: string | null, fallback: T): T {
    if (!raw) return fallback;
    try {
        return JSON.parse(raw) as T;
    } catch {
        return fallback;
    }
}

export function toAgentMessage(row: PrismaMessage): AgentMessage {
    const usage = parseJsonSafe<AgentMessage["usage"] | undefined>(row.usageJson, undefined);
    const cost = parseJsonSafe<AgentMessage["cost"] | undefined>(row.costJson, undefined);
    return agentMessageSchema.parse({
        id: row.id,
        conversationId: row.conversationId,
        turnId: row.turnId,
        sequence: row.sequence,
        role: row.role,
        content: row.content,
        citations: parseJsonSafe(row.citationsJson, []),
        toolTrace: parseJsonSafe(row.toolTraceJson, []),
        provider: row.provider,
        model: row.model,
        ...(usage === undefined ? {} : { usage }),
        ...(cost === undefined ? {} : { cost }),
        createdAt: row.createdAt.toISOString(),
    });
}

export function toAgentConversationTurn(
    row: PrismaTurn,
    overrides?: {
        status?: AgentConversationTurn["status"];
        errorCode?: AgentConversationTurn["errorCode"];
    },
): AgentConversationTurn {
    const usage = parseJsonSafe<AgentConversationTurn["usage"] | undefined>(row.usageJson, undefined);
    const cost = parseJsonSafe<AgentConversationTurn["cost"] | undefined>(row.costJson, undefined);
    const rawError = overrides?.errorCode !== undefined ? overrides.errorCode : row.errorCode;
    const parsedError = rawError ? deepReadErrorCodeSchema.safeParse(rawError) : null;
    const errorCode = parsedError?.success ? parsedError.data : (rawError ? "generation_failed" : null);

    return agentConversationTurnSchema.parse({
        id: row.id,
        conversationId: row.conversationId,
        userMessageId: row.userMessageId,
        assistantMessageId: row.assistantMessageId,
        workflowRunId: row.workflowRunId,
        modelId: row.modelId,
        status: overrides?.status ?? row.status,
        currentStepLabel: row.currentStepLabel,
        steps: parseJsonSafe(row.stepsJson, []),
        provider: row.provider,
        model: row.model,
        ...(usage === undefined ? {} : { usage }),
        ...(cost === undefined ? {} : { cost }),
        errorCode,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    });
}

export function computeConversationTotals(messages: readonly PrismaMessage[]): {
    totalTokens: number;
    totalCost?: AgentConversationSummary["totalCost"];
} {
    let totalTokens = 0;
    let totalCost: AgentConversationSummary["totalCost"] | undefined;
    let costCompatible = true;
    let sawCost = false;

    for (const msg of messages) {
        const usage = parseJsonSafe<AgentMessage["usage"] | undefined>(msg.usageJson, undefined);
        if (usage && Number.isSafeInteger(usage.totalTokens)) {
            totalTokens += usage.totalTokens;
        }
        const cost = parseJsonSafe<AgentMessage["cost"] | undefined>(msg.costJson, undefined);
        if (!cost) continue;
        sawCost = true;
        if (!costCompatible) continue;
        if (!totalCost) {
            totalCost = { ...cost };
        } else if (totalCost.currency !== cost.currency) {
            costCompatible = false;
            totalCost = undefined;
        } else {
            const cacheWrite =
                totalCost.cacheWrite !== undefined || cost.cacheWrite !== undefined
                    ? (totalCost.cacheWrite ?? 0) + (cost.cacheWrite ?? 0)
                    : undefined;
            const cacheRead =
                totalCost.cacheRead !== undefined || cost.cacheRead !== undefined
                    ? (totalCost.cacheRead ?? 0) + (cost.cacheRead ?? 0)
                    : undefined;
            totalCost = {
                input: totalCost.input + cost.input,
                output: totalCost.output + cost.output,
                ...(cacheWrite === undefined ? {} : { cacheWrite }),
                ...(cacheRead === undefined ? {} : { cacheRead }),
                total: totalCost.total + cost.total,
                currency: totalCost.currency,
            };
        }
    }

    return {
        totalTokens,
        ...(sawCost && costCompatible && totalCost ? { totalCost } : {}),
    };
}

export function toAgentConversationSummary(input: {
    row: AgentConversation;
    messageCount: number;
    activeTurn: AgentConversationTurn | null;
    lastMessagePreview: string | null;
    totalTokens: number;
    totalCost?: AgentConversationSummary["totalCost"];
}): AgentConversationSummary {
    return agentConversationSummarySchema.parse({
        id: input.row.id,
        title: input.row.title,
        modelId: input.row.modelId,
        revision: input.row.revision,
        messageCount: input.messageCount,
        activeTurn: input.activeTurn,
        lastMessagePreview: input.lastMessagePreview,
        totalTokens: input.totalTokens,
        ...(input.totalCost === undefined ? {} : { totalCost: input.totalCost }),
        createdAt: input.row.createdAt.toISOString(),
        updatedAt: input.row.updatedAt.toISOString(),
    });
}
