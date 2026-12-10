import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
    agentConversationDetailSchema,
    configuredModelSnapshotSchema,
    modelProviderSnapshotSchema,
    type AgentConversationDetail,
} from "@cosmos/api-views";

import { ChatThread } from "@/features/chat/view/sections/chat-thread";
import type { ChatModelOption } from "@/features/chat/viewmodel/use-chat-workspace";
import { messages } from "@/shared/copy/messages";

const TS = "2026-12-10T00:00:00.000Z";

function makeModelOption(): ChatModelOption {
    const provider = modelProviderSnapshotSchema.parse({
        id: "prov-1",
        name: "OpenAI",
        api: "openai-responses",
        baseUrl: "https://api.openai.com/v1",
        version: 1,
        state: "active",
        credentialState: "configured",
        createdAt: TS,
        updatedAt: TS,
    });
    const model = configuredModelSnapshotSchema.parse({
        id: "mod-1",
        providerId: "prov-1",
        modelId: "gpt-4.1",
        name: "GPT-4.1",
        contextWindow: 128000,
        maxOutputTokens: 16384,
        currency: "USD",
        version: 1,
        createdAt: TS,
        updatedAt: TS,
    });
    return { provider, model };
}

function makeConversation(
    overrides: Partial<AgentConversationDetail> = {},
): AgentConversationDetail {
    return agentConversationDetailSchema.parse({
        id: "conv-1",
        title: "半导体供应链梳理",
        modelId: null,
        revision: 2,
        messageCount: 2,
        activeTurn: null,
        lastMessagePreview: "已完成整理",
        totalTokens: 1500,
        totalCost: {
            input: 0.001,
            output: 0.002,
            total: 0.003,
            currency: "USD",
        },
        createdAt: TS,
        updatedAt: TS,
        messages: [
            {
                id: "msg-1",
                conversationId: "conv-1",
                turnId: "turn-1",
                sequence: 1,
                role: "user",
                content: "帮我总结最近的晶圆厂动态",
                citations: [],
                toolTrace: [],
                provider: null,
                model: null,
                createdAt: TS,
            },
            {
                id: "msg-2",
                conversationId: "conv-1",
                turnId: "turn-1",
                sequence: 2,
                role: "assistant",
                content: "综合信息库记录如下。\n\n<script>alert(1)</script>",
                citations: [
                    {
                        targetType: "story",
                        targetId: "story-1",
                        title: "晶圆厂扩产跟踪",
                    },
                    {
                        targetType: "entry",
                        targetId: "entry-9",
                        storyId: "story-2",
                        title: "原报道摘录",
                    },
                ],
                toolTrace: [
                    {
                        stepIndex: 0,
                        toolName: "search_stories",
                        argumentsSummary: "query=晶圆厂",
                        status: "succeeded",
                        resultCount: 3,
                        durationMs: 42,
                    },
                ],
                provider: "openai",
                model: "gpt-4.1",
                usage: {
                    inputTokens: 1000,
                    outputTokens: 500,
                    totalTokens: 1500,
                },
                cost: {
                    input: 0.001,
                    output: 0.002,
                    total: 0.003,
                    currency: "USD",
                },
                createdAt: TS,
            },
        ],
        latestTurn: null,
        ...overrides,
    });
}

describe("ChatThread", () => {
    it("renders empty state with system default model selector and composer", () => {
        const html = renderToStaticMarkup(
            createElement(ChatThread, {
                conversation: null,
                loading: false,
                notFound: false,
                error: null,
                modelOptions: [makeModelOption()],
                selectedModelId: null,
                defaultModelName: "GPT-4.1",
                updatingModel: false,
                sending: false,
                cancelling: false,
                onModelChange: vi.fn(),
                onSendMessage: vi.fn().mockResolvedValue(true),
                onCancelTurn: vi.fn(),
            }),
        );

        expect(html).toContain(messages.chat.thread.emptyTitle);
        expect(html).toContain(messages.chat.header.systemDefaultWithName("GPT-4.1"));
        expect(html).toContain("OpenAI / GPT-4.1");
        expect(html).toContain('data-testid="chat-composer-input"');
        expect(html).toContain('data-testid="chat-send-button"');
    });

    it("renders messages, collapsible tool trace, citation links, and safely escapes raw HTML text", () => {
        const conversation = makeConversation();
        const html = renderToStaticMarkup(
            createElement(ChatThread, {
                conversation,
                loading: false,
                notFound: false,
                error: null,
                modelOptions: [makeModelOption()],
                selectedModelId: null,
                defaultModelName: null,
                updatingModel: false,
                sending: false,
                cancelling: false,
                onModelChange: vi.fn(),
                onSendMessage: vi.fn().mockResolvedValue(true),
                onCancelTurn: vi.fn(),
            }),
        );

        expect(html).toContain('data-testid="chat-message-user"');
        expect(html).toContain('data-testid="chat-message-assistant"');
        expect(html).toContain('data-testid="chat-tool-trace"');
        expect(html).toContain(messages.chat.tools.search_stories);
        expect(html).toContain('data-testid="chat-citations"');
        expect(html).toContain('href="/stories/story-1"');
        expect(html).toContain('href="/stories/story-2"');
        expect(html).toContain("openai / gpt-4.1");
        expect(html).toContain("1500 tokens");
        expect(html).toContain("0.003 USD");
        expect(html).not.toContain("<script>alert(1)</script>");
        expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    });

    it("renders active turn progress with cancel button and terminal failed/cancelled banners", () => {
        const activeConv = makeConversation({
            activeTurn: {
                id: "turn-2",
                conversationId: "conv-1",
                userMessageId: "msg-1",
                assistantMessageId: null,
                workflowRunId: "run-2",
                modelId: null,
                status: "running",
                currentStepLabel: "正在检索 Story",
                steps: [
                    {
                        stepIndex: 0,
                        toolName: "list_topics",
                        argumentsSummary: "",
                        status: "running",
                    },
                ],
                provider: null,
                model: null,
                errorCode: null,
                createdAt: TS,
                updatedAt: TS,
            },
        });

        const activeHtml = renderToStaticMarkup(
            createElement(ChatThread, {
                conversation: activeConv,
                loading: false,
                notFound: false,
                error: null,
                modelOptions: [],
                selectedModelId: null,
                defaultModelName: null,
                updatingModel: false,
                sending: false,
                cancelling: false,
                onModelChange: vi.fn(),
                onSendMessage: vi.fn().mockResolvedValue(true),
                onCancelTurn: vi.fn(),
            }),
        );

        expect(activeHtml).toContain('data-testid="chat-active-turn"');
        expect(activeHtml).toContain('role="status"');
        expect(activeHtml).toContain('data-testid="chat-cancel-button"');
        expect(activeHtml).toContain(messages.chat.turn.cancel);
        expect(activeHtml).toContain("正在检索 Story");

        const failedConv = makeConversation({
            activeTurn: null,
            latestTurn: {
                id: "turn-2",
                conversationId: "conv-1",
                userMessageId: "msg-1",
                assistantMessageId: null,
                workflowRunId: "run-2",
                modelId: null,
                status: "failed",
                currentStepLabel: null,
                steps: [],
                provider: null,
                model: null,
                errorCode: "rate_limited",
                createdAt: TS,
                updatedAt: TS,
            },
        });

        const failedHtml = renderToStaticMarkup(
            createElement(ChatThread, {
                conversation: failedConv,
                loading: false,
                notFound: false,
                error: null,
                modelOptions: [],
                selectedModelId: null,
                defaultModelName: null,
                updatingModel: false,
                sending: false,
                cancelling: false,
                onModelChange: vi.fn(),
                onSendMessage: vi.fn().mockResolvedValue(true),
                onCancelTurn: vi.fn(),
            }),
        );

        expect(failedHtml).toContain('data-testid="chat-turn-failed"');
        expect(failedHtml).toContain('role="alert"');
        expect(failedHtml).toContain(messages.chat.errors.rate_limited);

        const cancelledConv = makeConversation({
            activeTurn: null,
            latestTurn: {
                id: "turn-2",
                conversationId: "conv-1",
                userMessageId: "msg-1",
                assistantMessageId: null,
                workflowRunId: "run-2",
                modelId: null,
                status: "cancelled",
                currentStepLabel: null,
                steps: [],
                provider: null,
                model: null,
                errorCode: null,
                createdAt: TS,
                updatedAt: TS,
            },
        });

        const cancelledHtml = renderToStaticMarkup(
            createElement(ChatThread, {
                conversation: cancelledConv,
                loading: false,
                notFound: false,
                error: null,
                modelOptions: [],
                selectedModelId: null,
                defaultModelName: null,
                updatingModel: false,
                sending: false,
                cancelling: false,
                onModelChange: vi.fn(),
                onSendMessage: vi.fn().mockResolvedValue(true),
                onCancelTurn: vi.fn(),
            }),
        );

        expect(cancelledHtml).toContain('data-testid="chat-turn-cancelled"');
        expect(cancelledHtml).toContain(messages.chat.turn.cancelledNotice);
    });
});
