import { z } from "zod";
import {
    agentInvocationOutputSchema,
    agentMessageCitationSchema,
    agentMessageSchema,
    agentToolTraceStepSchema,
    conversationLimits,
    type ActionDefinition,
} from "@cosmos/api-views";
import { ActionExecutionError, type HostActionExecutionContext, type RegisteredAction } from "../../workflow/index.js";
import type {
    ConversationChatStorePort,
    ConversationKnowledgeReaderPort,
} from "../ports/conversations-store.port.js";
import { executeConversationReadOnlyTool } from "./conversation-tools.js";

export const recordConversationStepInputSchema = z.object({
    conversationId: z.string().trim().min(1).max(200),
    turnId: z.string().trim().min(1).max(200),
    currentStepLabel: z.string().max(200).nullable(),
    steps: z.array(agentToolTraceStepSchema),
}).strict();

export const recordConversationStepOutputSchema = z.object({
    ok: z.literal(true),
}).strict();

export const executeConversationToolInputSchema = z.object({
    toolName: z.string().trim().min(1).max(120),
    arguments: z.unknown(),
}).strict();

export const executeConversationToolOutputSchema = z.object({
    ok: z.boolean(),
    content: z.string(),
    argumentsSummary: z.string().max(400),
    resultCount: z.number().int().nonnegative(),
    citations: z.array(agentMessageCitationSchema),
    durationMs: z.number().int().nonnegative(),
    errorCode: z.string().trim().min(1).max(120).optional(),
}).strict();

export const finalizeConversationTurnInputSchema = z.object({
    conversationId: z.string().trim().min(1).max(200),
    turnId: z.string().trim().min(1).max(200),
    content: z.string(),
    citations: z.array(agentMessageCitationSchema).max(conversationLimits.maxCitationsPerMessage),
    toolTrace: z.array(agentToolTraceStepSchema),
    provider: z.string().trim().min(1).max(200),
    model: z.string().trim().min(1).max(200),
    usage: agentInvocationOutputSchema.shape.usage.optional(),
    cost: agentInvocationOutputSchema.shape.cost,
}).strict();

function toActionError(error: unknown, fallbackMessage: string): ActionExecutionError {
    if (error instanceof ActionExecutionError) {
        return error;
    }
    if (error instanceof Error && "code" in error) {
        const code = String(error.code);
        if (code === "conflict") {
            return new ActionExecutionError("cancelled", error.message, false);
        }
        if (code === "not_found" || code === "malformed_payload") {
            return new ActionExecutionError("malformed_payload", error.message, false);
        }
        if (code === "dependency_unavailable") {
            const retryable = "retryable" in error && error.retryable === true;
            return new ActionExecutionError("dependency_unavailable", error.message, retryable);
        }
    }
    return new ActionExecutionError("dependency_unavailable", fallbackMessage, true);
}

export function createAgentChatActions(options: {
    store: Pick<ConversationChatStorePort, "recordStep" | "finalizeTurn">;
    knowledge: ConversationKnowledgeReaderPort;
}): RegisteredAction[] {
    const recordStepDef: ActionDefinition = {
        ref: "agent-chat.record-step@1",
        manifestHash: "builtin:agent-chat.record-step@1",
        kind: "agent",
        description: "Persist live step progress for an active agent conversation turn under host lease fence.",
        capabilities: ["library:write"],
        executionPlacement: "host",
        inputSchema: recordConversationStepInputSchema,
        outputSchema: recordConversationStepOutputSchema,
        execution: {
            idempotent: true,
            supportsCancellation: true,
            timeoutMs: null,
            retryPolicy: { maxAttempts: 1, backoffMs: 0 },
        },
    };

    const executeToolDef: ActionDefinition = {
        ref: "agent-chat.execute-tool@1",
        manifestHash: "builtin:agent-chat.execute-tool@1",
        kind: "query",
        description: "Execute one whitelisted read-only Cosmos library tool for agent conversation.",
        capabilities: ["library:read"],
        executionPlacement: "trusted_worker",
        inputSchema: executeConversationToolInputSchema,
        outputSchema: executeConversationToolOutputSchema,
        execution: {
            idempotent: true,
            supportsCancellation: true,
            timeoutMs: 30_000,
            retryPolicy: { maxAttempts: 1, backoffMs: 0 },
        },
    };

    const finalizeTurnDef: ActionDefinition = {
        ref: "agent-chat.finalize-turn@1",
        manifestHash: "builtin:agent-chat.finalize-turn@1",
        kind: "agent",
        description: "Finalize an agent conversation turn and persist the assistant message under host lease fence.",
        capabilities: ["library:write"],
        executionPlacement: "host",
        inputSchema: finalizeConversationTurnInputSchema,
        outputSchema: agentMessageSchema,
        execution: {
            idempotent: true,
            supportsCancellation: true,
            timeoutMs: null,
            retryPolicy: { maxAttempts: 1, backoffMs: 0 },
        },
    };

    return [
        {
            definition: recordStepDef,
            handler: async (raw: unknown, context: HostActionExecutionContext) => {
                if (context.signal.aborted) {
                    throw new ActionExecutionError("cancelled", "Conversation turn cancelled.", false);
                }
                const parsed = recordConversationStepInputSchema.safeParse(raw);
                if (!parsed.success) {
                    throw new ActionExecutionError("malformed_payload", "Invalid step progress payload.", false);
                }
                try {
                    return await options.store.recordStep({
                        ...parsed.data,
                        fence: context.fence,
                    });
                } catch (error) {
                    throw toActionError(error, "Failed to record conversation step progress.");
                }
            },
        },
        {
            definition: executeToolDef,
            handler: async (raw: unknown, context: HostActionExecutionContext) => {
                if (context.signal.aborted) {
                    throw new ActionExecutionError("cancelled", "Conversation tool execution cancelled.", false);
                }
                const parsed = executeConversationToolInputSchema.safeParse(raw);
                if (!parsed.success) {
                    throw new ActionExecutionError("malformed_payload", "Invalid tool call payload.", false);
                }
                const startedAt = Date.now();
                const result = await executeConversationReadOnlyTool(
                    options.knowledge,
                    parsed.data.toolName,
                    parsed.data.arguments,
                );
                if (context.signal.aborted) {
                    throw new ActionExecutionError("cancelled", "Conversation tool execution cancelled.", false);
                }
                const durationMs = Math.max(0, Date.now() - startedAt);
                return executeConversationToolOutputSchema.parse({
                    ok: result.ok,
                    content: result.content,
                    argumentsSummary: result.argumentsSummary,
                    resultCount: result.resultCount,
                    citations: result.citations,
                    durationMs,
                    ...(result.errorCode ? { errorCode: result.errorCode } : {}),
                });
            },
        },
        {
            definition: finalizeTurnDef,
            handler: async (raw: unknown, context: HostActionExecutionContext) => {
                if (context.signal.aborted) {
                    throw new ActionExecutionError("cancelled", "Conversation turn finalization cancelled.", false);
                }
                const parsed = finalizeConversationTurnInputSchema.safeParse(raw);
                if (!parsed.success) {
                    throw new ActionExecutionError("malformed_payload", "Invalid turn finalization payload.", false);
                }
                try {
                    return await options.store.finalizeTurn({
                        ...parsed.data,
                        fence: context.fence,
                    });
                } catch (error) {
                    throw toActionError(error, "Failed to finalize conversation turn.");
                }
            },
        },
    ];
}
