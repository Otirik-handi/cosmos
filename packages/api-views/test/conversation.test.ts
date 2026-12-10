import { describe, expect, it } from "vitest";
import {
    agentConversationDetailSchema,
    agentConversationSummarySchema,
    agentConversationTurnSchema,
    agentInvocationMessageSchema,
    agentInvocationToolCallSchema,
    agentMessageCitationSchema,
    agentMessagePageSchema,
    agentMessageSchema,
    agentToolTraceStepSchema,
    conversationLimits,
    createAgentConversationCommandSchema,
    sendAgentMessageCommandSchema,
    sendAgentMessageResponseSchema,
    updateAgentConversationCommandSchema,
} from "../src/index.js";

const now = "2026-12-10T12:00:00.000Z";

const makeCitation = () => ({
    targetType: "story" as const,
    targetId: "story-1",
    title: "半导体供应链深度报道",
    storyId: "story-1",
    entryId: "entry-1",
    entryRevisionId: "entry-rev-1",
    representationVersion: 1,
    blockId: "b1",
});

const makeToolStep = () => ({
    stepIndex: 0,
    toolName: "search_stories",
    argumentsSummary: '{"query":"芯片"}',
    status: "succeeded" as const,
    resultCount: 3,
    durationMs: 42,
});

const makeUsage = () => ({
    inputTokens: 120,
    outputTokens: 80,
    cacheWriteTokens: 10,
    cacheReadTokens: 20,
    totalTokens: 200,
});

const makeCost = () => ({
    input: 0.001,
    output: 0.002,
    cacheWrite: 0.0001,
    cacheRead: 0.0002,
    total: 0.0033,
    currency: "USD" as const,
});

const makeUserMessage = () => ({
    id: "msg-user-1",
    conversationId: "conv-1",
    turnId: "turn-1",
    sequence: 1,
    role: "user" as const,
    content: "请总结相关进展",
    provider: null,
    model: null,
    createdAt: now,
});

const makeAssistantMessage = () => ({
    id: "msg-asst-1",
    conversationId: "conv-1",
    turnId: "turn-1",
    sequence: 2,
    role: "assistant" as const,
    content: "根据站内记录，主要进展如下。",
    citations: [makeCitation()],
    toolTrace: [makeToolStep()],
    provider: "openai",
    model: "gpt-5",
    usage: makeUsage(),
    cost: makeCost(),
    createdAt: now,
});

const makeTurn = () => ({
    id: "turn-1",
    conversationId: "conv-1",
    userMessageId: "msg-user-1",
    assistantMessageId: "msg-asst-1",
    workflowRunId: "run-1",
    modelId: "model-1",
    status: "completed" as const,
    currentStepLabel: null,
    steps: [makeToolStep()],
    provider: "openai",
    model: "gpt-5",
    usage: makeUsage(),
    cost: makeCost(),
    errorCode: null,
    createdAt: now,
    updatedAt: now,
});

const makeSummary = () => ({
    id: "conv-1",
    title: "半导体供应链问答",
    modelId: "model-1",
    revision: 1,
    messageCount: 2,
    activeTurn: null,
    lastMessagePreview: "根据站内记录，主要进展如下。",
    totalTokens: 200,
    totalCost: makeCost(),
    createdAt: now,
    updatedAt: now,
});

describe("agent conversation schemas and limits", () => {
    it("exports stable conversationLimits", () => {
        expect(conversationLimits).toEqual({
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
        });
    });

    it("validates agentInvocationToolCallSchema with optional id and strict unknown-field rejection", () => {
        const withoutId = agentInvocationToolCallSchema.parse({
            name: "search_stories",
            arguments: { query: "AI", limit: 5 },
        });
        expect(withoutId.id).toBeUndefined();

        const withId = agentInvocationToolCallSchema.parse({
            id: " call_123 ",
            name: "search_stories",
            arguments: { query: "AI" },
        });
        expect(withId.id).toBe("call_123");

        expect(agentInvocationToolCallSchema.safeParse({
            id: "   ",
            name: "search_stories",
            arguments: {},
        }).success).toBe(false);

        expect(agentInvocationToolCallSchema.safeParse({
            name: "search_stories",
            arguments: {},
            extra: true,
        }).success).toBe(false);
    });

    it("validates agentInvocationMessageSchema with optional toolCallId and toolCalls and strict unknown-field rejection", () => {
        const plain = agentInvocationMessageSchema.parse({
            role: "user",
            content: "hello",
        });
        expect(plain.toolCallId).toBeUndefined();
        expect(plain.toolCalls).toBeUndefined();

        const assistantToolCall = agentInvocationMessageSchema.parse({
            role: "assistant",
            content: "",
            toolCalls: [{ id: "tc-1", name: "get_story", arguments: { storyId: "s1" } }],
        });
        expect(assistantToolCall.toolCalls).toHaveLength(1);

        const toolResult = agentInvocationMessageSchema.parse({
            role: "tool",
            name: "get_story",
            toolCallId: " tc-1 ",
            content: '{"ok":true}',
        });
        expect(toolResult.toolCallId).toBe("tc-1");

        expect(agentInvocationMessageSchema.safeParse({
            role: "user",
            content: "hello",
            extra: "unexpected",
        }).success).toBe(false);
    });

    it("validates agentMessageCitationSchema and agentToolTraceStepSchema strictly", () => {
        expect(agentMessageCitationSchema.parse(makeCitation())).toEqual(makeCitation());
        expect(agentMessageCitationSchema.parse({
            targetType: "workspace",
            targetId: "ws-1",
            title: "工作区",
        })).toEqual({
            targetType: "workspace",
            targetId: "ws-1",
            title: "工作区",
        });
        expect(agentMessageCitationSchema.safeParse({ ...makeCitation(), extra: 1 }).success).toBe(false);

        const failedStep = {
            stepIndex: 1,
            toolName: "read_entry",
            argumentsSummary: '{"entryId":"e-1"}',
            status: "failed" as const,
            durationMs: 15,
            errorCode: "NOT_FOUND",
        };
        expect(agentToolTraceStepSchema.parse(failedStep)).toEqual(failedStep);
        expect(agentToolTraceStepSchema.safeParse({ ...failedStep, extra: 1 }).success).toBe(false);
    });

    it("validates agentMessageSchema defaults, bounds, and strictness", () => {
        const parsedUser = agentMessageSchema.parse(makeUserMessage());
        expect(parsedUser.citations).toEqual([]);
        expect(parsedUser.toolTrace).toEqual([]);

        const parsedAssistant = agentMessageSchema.parse(makeAssistantMessage());
        expect(parsedAssistant.citations).toHaveLength(1);
        expect(parsedAssistant.toolTrace).toHaveLength(1);

        const tooManyCitations = Array.from(
            { length: conversationLimits.maxCitationsPerMessage + 1 },
            (_, index) => ({
                targetType: "entry" as const,
                targetId: `entry-${index}`,
                title: `来源 ${index}`,
            }),
        );
        expect(agentMessageSchema.safeParse({
            ...makeAssistantMessage(),
            citations: tooManyCitations,
        }).success).toBe(false);

        expect(agentMessageSchema.safeParse({
            ...makeUserMessage(),
            unknownField: "nope",
        }).success).toBe(false);
    });

    it("validates agentConversationTurnSchema, summary, detail, and message page strictly", () => {
        const turn = makeTurn();
        expect(agentConversationTurnSchema.parse(turn)).toEqual(turn);
        expect(agentConversationTurnSchema.parse({
            ...turn,
            assistantMessageId: null,
            status: "failed",
            errorCode: "timeout",
            usage: undefined,
            cost: undefined,
        }).errorCode).toBe("timeout");
        expect(agentConversationTurnSchema.safeParse({ ...turn, extra: true }).success).toBe(false);

        const summary = makeSummary();
        expect(agentConversationSummarySchema.parse(summary)).toEqual(summary);
        expect(agentConversationSummarySchema.safeParse({ ...summary, extra: true }).success).toBe(false);

        const detail = {
            ...summary,
            messages: [makeUserMessage(), makeAssistantMessage()],
            latestTurn: turn,
        };
        expect(agentConversationDetailSchema.parse(detail)).toEqual({
            ...detail,
            messages: [{ ...makeUserMessage(), citations: [], toolTrace: [] }, makeAssistantMessage()],
        });
        expect(agentConversationDetailSchema.safeParse({ ...detail, extra: true }).success).toBe(false);

        const page = {
            conversationId: "conv-1",
            items: [makeUserMessage()],
            hasMore: true,
            nextBeforeSequence: 1,
        };
        expect(agentMessagePageSchema.parse(page)).toEqual({
            ...page,
            items: [{ ...makeUserMessage(), citations: [], toolTrace: [] }],
        });
        expect(agentMessagePageSchema.safeParse({ ...page, extra: true }).success).toBe(false);
    });

    it("validates create, update, send, and send-response schemas", () => {
        expect(createAgentConversationCommandSchema.parse({})).toEqual({});
        expect(createAgentConversationCommandSchema.parse({
            title: "  新主题  ",
            modelId: null,
        })).toEqual({
            title: "新主题",
            modelId: null,
        });
        expect(createAgentConversationCommandSchema.safeParse({
            title: "x".repeat(conversationLimits.maxTitleLength + 1),
        }).success).toBe(false);
        expect(createAgentConversationCommandSchema.safeParse({ extra: 1 }).success).toBe(false);

        expect(updateAgentConversationCommandSchema.safeParse({
            expectedRevision: 1,
        }).success).toBe(false);
        expect(updateAgentConversationCommandSchema.parse({
            expectedRevision: 1,
            title: " 更新标题 ",
        })).toEqual({
            expectedRevision: 1,
            title: "更新标题",
        });
        expect(updateAgentConversationCommandSchema.parse({
            expectedRevision: 2,
            modelId: null,
        })).toEqual({
            expectedRevision: 2,
            modelId: null,
        });
        expect(updateAgentConversationCommandSchema.safeParse({
            expectedRevision: 1,
            title: "合法",
            extra: true,
        }).success).toBe(false);

        expect(sendAgentMessageCommandSchema.parse({
            content: "  你好，请检索最新资料  ",
        })).toEqual({
            content: "你好，请检索最新资料",
        });
        expect(sendAgentMessageCommandSchema.safeParse({ content: "   " }).success).toBe(false);
        expect(sendAgentMessageCommandSchema.safeParse({
            content: "a".repeat(conversationLimits.maxMessageLength + 1),
        }).success).toBe(false);
        expect(sendAgentMessageCommandSchema.safeParse({
            content: "valid",
            extra: 1,
        }).success).toBe(false);

        const sendResponse = {
            conversation: makeSummary(),
            userMessage: makeUserMessage(),
            turn: {
                ...makeTurn(),
                assistantMessageId: null,
                status: "queued" as const,
            },
        };
        expect(sendAgentMessageResponseSchema.parse(sendResponse)).toEqual({
            ...sendResponse,
            userMessage: { ...makeUserMessage(), citations: [], toolTrace: [] },
        });
        expect(sendAgentMessageResponseSchema.safeParse({
            ...sendResponse,
            extra: true,
        }).success).toBe(false);
    });
});
