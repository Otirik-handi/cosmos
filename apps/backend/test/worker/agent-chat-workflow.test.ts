import { afterEach, describe, expect, it } from "vitest";
import type { AgentInvocationOutput, AgentInvocationV2Input } from "@cosmos/api-views";
import { createAgentInvocationV2Action, type AgentInvocationV2Port } from "../../src/modules/agent/index.js";
import {
    AgentChatWorkflowControl,
    PrismaConversationChatAdapter,
    PrismaConversationsAdapter,
    createAgentChatActions,
    createAgentChatWorkflowDefinition,
    type ConversationKnowledgeReaderPort,
} from "../../src/modules/conversations/index.js";
import { createWorkflowHost } from "../../src/worker/workflow-host.js";
import { cleanupTemporaryRoots, drainWorkflow, withRepository } from "./workflow-ingest.fixtures.js";

afterEach(cleanupTemporaryRoots);

describe("cosmos.agent-chat@1 durable workflow", () => {
    it("executes multi-step read-only tool loop, persists steps/citations/usage, and drops hallucinated citations", async () => {
        await withRepository("agent-chat-wf", async (repository) => {
            const prisma = repository.prisma;
            const provider = await prisma.modelProvider.create({
                data: {
                    name: "Synthetic Provider",
                    api: "openai-completions",
                    baseUrl: "https://example.invalid/v1",
                    secretRef: "sec-chat-1",
                    state: "active",
                },
            });
            const model = await prisma.configuredModel.create({
                data: {
                    providerId: provider.id,
                    modelId: "synthetic-chat",
                    name: "Synthetic Chat",
                    contextWindow: 32_768,
                    maxOutputTokens: 4_096,
                    inputPricePerMillion: 1,
                    outputPricePerMillion: 2,
                    currency: "USD",
                },
            });
            await prisma.systemConfig.upsert({
                where: { id: "default" },
                create: { id: "default", defaultModelId: model.id, storyAgentTimeoutSeconds: 120 },
                update: { defaultModelId: model.id, storyAgentTimeoutSeconds: 120 },
            });

            const store = new PrismaConversationsAdapter(prisma);
            const chatStore = new PrismaConversationChatAdapter(prisma, (id) => store.getConversation(id));

            const knowledge: ConversationKnowledgeReaderPort = {
                searchStories: async () => ({
                    items: [
                        {
                            storyId: "story-ai-1",
                            entryId: "entry-ai-1",
                            title: "Cosmos Phase 3 发布",
                            summary: "支持多轮对话与只读工具。",
                            storyKind: "news",
                            publishedAt: "2026-12-10T00:00:00.000Z",
                            readState: null,
                        },
                    ],
                    nextCursor: null,
                } as never),
                listFeed: async () => ({ items: [], nextCursor: null } as never),
                getStoryDetail: async (storyId) =>
                    storyId === "story-ai-1"
                        ? ({
                            id: "story-ai-1",
                            title: "Cosmos Phase 3 发布",
                            summary: "支持多轮对话与只读工具。",
                            kind: "news",
                            subtype: null,
                            status: "active",
                            keyFacts: [],
                            entities: [],
                            entries: [
                                {
                                    id: "entry-ai-1",
                                    title: "Cosmos Phase 3 公告",
                                    sourceName: "RSS",
                                    publishedAt: "2026-12-10T00:00:00.000Z",
                                    currentRevision: { id: "entry-rev-1" },
                                },
                            ],
                        } as never)
                        : null,
                getEntryDetail: async () => null,
                readEntryStructuredContent: async () => null,
                listTopics: async () => ({ items: [], nextCursor: null } as never),
                getTopicDetail: async () => null,
                listWorkspaces: async () => ({ items: [] }),
                getWorkspaceDetail: async () => null,
                listEntities: async () => ({ items: [], nextCursor: null } as never),
                getEntityDetail: async () => null,
                listSavedViews: async () => ({ items: [] }),
            };

            let invokeCalls = 0;
            const agentPort: AgentInvocationV2Port = {
                invoke: async (input: AgentInvocationV2Input): Promise<AgentInvocationOutput> => {
                    invokeCalls += 1;
                    if (invokeCalls === 1) {
                        expect(input.tools.length).toBeGreaterThanOrEqual(10);
                        return {
                            content: "",
                            toolCalls: [
                                { id: "call-1", name: "search_stories", arguments: { query: "Phase 3" } },
                            ],
                            usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 },
                            cost: { input: 0.001, output: 0.002, total: 0.003, currency: "USD" },
                            provider: "synthetic",
                            model: "synthetic-chat",
                            finishReason: "tool_call",
                            metadata: {},
                        };
                    }
                    // Second round must receive assistant toolCalls + tool message with toolCallId
                    expect(input.messages.some((m) => m.role === "tool" && m.toolCallId === "call-1")).toBe(true);
                    return {
                        content: "本地信息库显示 Cosmos Phase 3 已发布，支持多轮对话与只读工具。[cite:story:story-ai-1] [cite:story:fake-id]",
                        toolCalls: [],
                        usage: { inputTokens: 150, outputTokens: 40, totalTokens: 190 },
                        cost: { input: 0.0015, output: 0.003, total: 0.0045, currency: "USD" },
                        provider: "synthetic",
                        model: "synthetic-chat",
                        finishReason: "stop",
                        metadata: {},
                    };
                },
            };

            const host = createWorkflowHost({
                prisma,
                blobs: repository.blobs,
                definitions: [createAgentChatWorkflowDefinition()],
                actions: [
                    createAgentInvocationV2Action(agentPort),
                    ...createAgentChatActions({ store: chatStore, knowledge }),
                ],
                owner: "test-worker",
                workerId: "worker-1",
                leaseMs: 30_000,
            });

            const control = new AgentChatWorkflowControl({
                store: chatStore,
                systemConfig: {
                    getDefaultModelId: async () => model.id,
                    getModelSelection: async () => ({
                        model: {
                            id: model.id,
                            providerId: provider.id,
                            modelId: model.modelId,
                            name: model.name,
                            contextWindow: model.contextWindow,
                            maxOutputTokens: model.maxOutputTokens,
                            inputPricePerMillion: 1,
                            outputPricePerMillion: 2,
                            cacheReadPricePerMillion: null,
                            cacheWritePricePerMillion: null,
                            tieredPricingEnabled: false,
                            tieredPricingThreshold: null,
                            highInputPricePerMillion: null,
                            highOutputPricePerMillion: null,
                            highCacheReadPricePerMillion: null,
                            highCacheWritePricePerMillion: null,
                            currency: "USD",
                        },
                        providerState: "active",
                    } as never),
                    getStoryAgentTimeoutSeconds: async () => 120,
                },
            });

            const conv = await store.createConversation({});
            const enqueued = await control.sendMessage({
                conversationId: conv.id,
                command: { content: "Cosmos Phase 3 有什么新进展？" },
                idempotencyKey: "chat-wf-1",
            });
            expect(enqueued.conversation.title).toBe("Cosmos Phase 3 有什么新进展？");

            await drainWorkflow(host, enqueued.turn.workflowRunId);

            const detail = await store.getConversation(conv.id);
            expect(detail.activeTurn).toBeNull();
            expect(detail.latestTurn?.status).toBe("completed");
            expect(detail.messages).toHaveLength(2);
            const assistant = detail.messages[1]!;
            expect(assistant.role).toBe("assistant");
            expect(assistant.content).toBe("本地信息库显示 Cosmos Phase 3 已发布，支持多轮对话与只读工具。");
            // Verified citation kept, hallucinated fake-id dropped
            expect(assistant.citations).toEqual([
                { targetType: "story", targetId: "story-ai-1", title: "Cosmos Phase 3 发布", storyId: "story-ai-1" },
            ]);
            expect(assistant.toolTrace).toHaveLength(1);
            expect(assistant.toolTrace[0]).toMatchObject({
                toolName: "search_stories",
                status: "succeeded",
                resultCount: 1,
            });
            expect(assistant.usage?.totalTokens).toBe(310);
            expect(detail.totalTokens).toBe(310);
            expect(detail.totalCost?.total).toBeCloseTo(0.0075, 6);
        });
    });
});
