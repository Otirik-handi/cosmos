import { z } from "zod";
import { agentInvocationOutputSchema, agentInvocationUsageSchema } from "./agent.js";
import { configuredModelSnapshotSchema } from "./provider-model.js";
import { deepReadErrorCodeSchema } from "./story-deep-read.js";

export const conversationLimits = {
    maxTitleLength: 160,
    maxMessageLength: 8_000,
    maxConversationsListed: 100,
    maxMessagesPageLimit: 100,
    defaultMessagesPageLimit: 50,
    maxContextMessages: 16,
    maxContextChars: 24_000,
    maxToolRounds: 6,
    maxToolCallsPerRound: 4,
    maxTotalToolCallsPerTurn: 12,
    maxToolOutputChars: 6_000,
    maxTotalToolContextChars: 48_000,
    maxCitationsPerMessage: 30,
    maxOutputTokens: 4_096,
} as const;

const idSchema = z.string().trim().min(1).max(200);
const isoDateSchema = z.string().datetime();
const positiveIntSchema = z.number().int().min(1).safe();
const nonNegativeIntSchema = z.number().int().min(0).safe();

const existingCost = agentInvocationOutputSchema.shape.cost.unwrap();
const conversationCostSchema = existingCost.extend({
    input: z.number().finite().nonnegative(),
    output: z.number().finite().nonnegative(),
    total: z.number().finite().nonnegative(),
    cacheWrite: z.number().finite().nonnegative().optional(),
    cacheRead: z.number().finite().nonnegative().optional(),
    currency: configuredModelSnapshotSchema.shape.currency.removeDefault(),
}).strict();

const conversationUsageSchema = agentInvocationUsageSchema.extend({
    inputTokens: nonNegativeIntSchema,
    outputTokens: nonNegativeIntSchema,
    totalTokens: nonNegativeIntSchema,
    cacheWriteTokens: nonNegativeIntSchema.optional(),
    cacheReadTokens: nonNegativeIntSchema.optional(),
}).strict();

export const agentCitationTargetTypeSchema = z.enum([
    "story",
    "entry",
    "topic",
    "workspace",
    "entity",
]);
export type AgentCitationTargetType = z.infer<typeof agentCitationTargetTypeSchema>;

export const agentMessageCitationSchema = z.object({
    targetType: agentCitationTargetTypeSchema,
    targetId: idSchema,
    title: z.string().trim().min(1).max(300),
    storyId: idSchema.optional(),
    entryId: idSchema.optional(),
    entryRevisionId: idSchema.optional(),
    representationVersion: positiveIntSchema.optional(),
    blockId: z.string().trim().min(1).max(200).optional(),
}).strict();
export type AgentMessageCitation = z.infer<typeof agentMessageCitationSchema>;

export const agentToolStepStatusSchema = z.enum(["running", "succeeded", "failed"]);
export type AgentToolStepStatus = z.infer<typeof agentToolStepStatusSchema>;

export const agentToolTraceStepSchema = z.object({
    stepIndex: nonNegativeIntSchema,
    toolName: z.string().trim().min(1).max(120),
    argumentsSummary: z.string().max(400),
    status: agentToolStepStatusSchema,
    resultCount: nonNegativeIntSchema.optional(),
    durationMs: nonNegativeIntSchema.optional(),
    errorCode: z.string().trim().min(1).max(120).optional(),
}).strict();
export type AgentToolTraceStep = z.infer<typeof agentToolTraceStepSchema>;

export const agentConversationTurnStatusSchema = z.enum([
    "queued",
    "running",
    "completed",
    "failed",
    "cancelled",
]);
export type AgentConversationTurnStatus = z.infer<typeof agentConversationTurnStatusSchema>;

export const agentMessageRoleSchema = z.enum(["user", "assistant"]);
export type AgentMessageRole = z.infer<typeof agentMessageRoleSchema>;

export const agentMessageSchema = z.object({
    id: idSchema,
    conversationId: idSchema,
    turnId: idSchema.nullable(),
    sequence: positiveIntSchema,
    role: agentMessageRoleSchema,
    content: z.string(),
    citations: z.array(agentMessageCitationSchema).max(conversationLimits.maxCitationsPerMessage).default([]),
    toolTrace: z.array(agentToolTraceStepSchema).default([]),
    provider: z.string().nullable(),
    model: z.string().nullable(),
    usage: conversationUsageSchema.optional(),
    cost: conversationCostSchema.optional(),
    createdAt: isoDateSchema,
}).strict();
export type AgentMessage = z.infer<typeof agentMessageSchema>;

export const agentConversationTurnSchema = z.object({
    id: idSchema,
    conversationId: idSchema,
    userMessageId: idSchema,
    assistantMessageId: idSchema.nullable(),
    workflowRunId: idSchema,
    modelId: idSchema.nullable(),
    status: agentConversationTurnStatusSchema,
    currentStepLabel: z.string().nullable(),
    steps: z.array(agentToolTraceStepSchema),
    provider: z.string().nullable(),
    model: z.string().nullable(),
    usage: conversationUsageSchema.optional(),
    cost: conversationCostSchema.optional(),
    errorCode: deepReadErrorCodeSchema.nullable(),
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
}).strict();
export type AgentConversationTurn = z.infer<typeof agentConversationTurnSchema>;

export const agentConversationSummarySchema = z.object({
    id: idSchema,
    title: z.string().min(1),
    modelId: idSchema.nullable(),
    revision: positiveIntSchema,
    messageCount: nonNegativeIntSchema,
    activeTurn: agentConversationTurnSchema.nullable(),
    lastMessagePreview: z.string().nullable(),
    totalTokens: nonNegativeIntSchema,
    totalCost: conversationCostSchema.optional(),
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
}).strict();
export type AgentConversationSummary = z.infer<typeof agentConversationSummarySchema>;

export const agentConversationDetailSchema = agentConversationSummarySchema.extend({
    messages: z.array(agentMessageSchema),
    latestTurn: agentConversationTurnSchema.nullable(),
}).strict();
export type AgentConversationDetail = z.infer<typeof agentConversationDetailSchema>;

export const agentConversationListSchema = z.object({
    items: z.array(agentConversationSummarySchema),
}).strict();
export type AgentConversationList = z.infer<typeof agentConversationListSchema>;

export const listAgentConversationsQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(conversationLimits.maxConversationsListed).optional(),
}).strict();
export type ListAgentConversationsQuery = z.infer<typeof listAgentConversationsQuerySchema>;

export const listAgentMessagesQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(conversationLimits.maxMessagesPageLimit).optional(),
    beforeSequence: z.coerce.number().int().min(1).safe().optional(),
}).strict();
export type ListAgentMessagesQuery = z.infer<typeof listAgentMessagesQuerySchema>;

export const agentMessagePageSchema = z.object({
    conversationId: idSchema,
    items: z.array(agentMessageSchema),
    hasMore: z.boolean(),
    nextBeforeSequence: positiveIntSchema.nullable(),
}).strict();
export type AgentMessagePage = z.infer<typeof agentMessagePageSchema>;

export const createAgentConversationCommandSchema = z.object({
    title: z.string().trim().min(1).max(conversationLimits.maxTitleLength).optional(),
    modelId: idSchema.nullable().optional(),
}).strict();
export type CreateAgentConversationCommand = z.infer<typeof createAgentConversationCommandSchema>;

export const updateAgentConversationCommandSchema = z.object({
    expectedRevision: positiveIntSchema,
    title: z.string().trim().min(1).max(conversationLimits.maxTitleLength).optional(),
    modelId: idSchema.nullable().optional(),
}).strict().superRefine((value, context) => {
    if (value.title === undefined && value.modelId === undefined) {
        context.addIssue({
            code: "custom",
            message: "At least one field (title or modelId) must be provided.",
        });
    }
});
export type UpdateAgentConversationCommand = z.infer<typeof updateAgentConversationCommandSchema>;

export const sendAgentMessageCommandSchema = z.object({
    content: z.string().trim().min(1).max(conversationLimits.maxMessageLength),
    modelId: idSchema.optional(),
}).strict();
export type SendAgentMessageCommand = z.infer<typeof sendAgentMessageCommandSchema>;

export const sendAgentMessageResponseSchema = z.object({
    conversation: agentConversationSummarySchema,
    userMessage: agentMessageSchema,
    turn: agentConversationTurnSchema,
}).strict();
export type SendAgentMessageResponse = z.infer<typeof sendAgentMessageResponseSchema>;

export const agentConversationCommandAckSchema = z.object({
    ok: z.literal(true),
    conversationId: idSchema,
}).strict();
export type AgentConversationCommandAck = z.infer<typeof agentConversationCommandAckSchema>;

export const agentConversationRequestHashInputSchema = z.object({
    conversationId: idSchema,
    content: z.string().min(1),
    modelId: idSchema.nullable(),
}).strict();
export type AgentConversationRequestHashInput = z.infer<typeof agentConversationRequestHashInputSchema>;
