import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { UuidIdGenerator } from "@notnotype/nb-workflow";
import {
    AGENT_CHAT_WORKFLOW_MANIFEST_HASH,
    PrismaConversationChatAdapter,
    PrismaConversationsAdapter,
    executeConversationReadOnlyTool,
    extractAndVerifyCitations,
    type ConversationKnowledgeReaderPort,
} from "../../../src/modules/conversations/index.js";
import {
    createLeaseFence,
    createWorkspaceTestHarness,
} from "../workspaces/workspaces.fixtures.js";

const harness = createWorkspaceTestHarness("conv-adapter-");
beforeAll(() => harness.setup());
afterAll(() => harness.teardown());

describe("PrismaConversationsAdapter & PrismaConversationChatAdapter", () => {
    it("supports conversation CRUD, CAS updates, active-turn conflict lock, idempotency replay, cancel, and deletion guard", async () => {
        await harness.database(async ({ prisma }) => {
            const store = new PrismaConversationsAdapter(prisma);
            const chat = new PrismaConversationChatAdapter(prisma, (id) => store.getConversation(id));

            const created = await store.createConversation({});
            expect(created.title).toBe("新对话");
            expect(created.revision).toBe(1);
            expect(created.messages).toEqual([]);
            expect(created.activeTurn).toBeNull();

            const renamed = await store.updateConversation(created.id, {
                expectedRevision: 1,
                title: "AI 动态追踪",
                modelId: "model-1",
            });
            expect(renamed.revision).toBe(2);
            expect(renamed.title).toBe("AI 动态追踪");
            expect(renamed.modelId).toBe("model-1");

            await expect(
                store.updateConversation(created.id, { expectedRevision: 1, title: "stale" }),
            ).rejects.toMatchObject({ code: "conflict" });
            const ids = new UuidIdGenerator();
            const turnInput = {
                conversationId: created.id,
                turnId: `turn_${randomUUID()}`,
                userMessageId: `msg_${randomUUID()}`,
                content: "帮我查一下最近的新闻",
                resolvedModelId: "model-1",
                requestHash: "hash-1",
                runId: ids.nextId("run"),
                idempotencyKey: "idem-turn-1",
                definition: {
                    key: "cosmos.agent-chat",
                    version: "1",
                    manifestHash: AGENT_CHAT_WORKFLOW_MANIFEST_HASH,
                },
                inputSnapshot: {
                    kind: "agent-chat",
                    conversationId: created.id,
                    turnId: "t",
                    userMessageId: "m",
                    resolvedModelId: "model-1",
                    messages: [{ role: "user", content: "hi" }],
                    budget: { maxDurationMs: 5000, maxToolCalls: 4, maxOutputTokens: 512 },
                },
            };

            const sent = await chat.enqueueTurn(turnInput);
            expect(sent.userMessage.role).toBe("user");
            expect(sent.userMessage.sequence).toBe(1);
            expect(sent.turn.status).toBe("queued");

            // Idempotent replay with same key & hash returns same turn
            const replayed = await chat.findTurnByIdempotencyKey("idem-turn-1");
            expect(replayed?.response.turn.id).toBe(sent.turn.id);

            // Second concurrent turn on same conversation is rejected with 409 conflict
            await expect(
                chat.enqueueTurn({
                    ...turnInput,
                    turnId: `turn_${randomUUID()}`,
                    userMessageId: `msg_${randomUUID()}`,
                    runId: ids.nextId("run"),
                    idempotencyKey: "idem-turn-2",
                }),
            ).rejects.toMatchObject({ code: "conflict" });

            // Deleting while active turn is running/queued is blocked with 409
            await expect(store.deleteConversation(created.id)).rejects.toMatchObject({ code: "conflict" });

            // Cancelling transitions turn to neutral cancelled and unlocks deletion
            const cancelled = await chat.cancelActiveTurn(created.id);
            expect(cancelled.status).toBe("cancelled");
            expect(cancelled.errorCode).toBeNull();
            const afterCancel = await store.getConversation(created.id);
            expect(afterCancel.activeTurn).toBeNull();
            expect(afterCancel.latestTurn?.status).toBe("cancelled");
            expect(afterCancel.messages).toHaveLength(1);

            // Enqueue another turn, record step progress and finalize under lease fence
            const run2Id = ids.nextId("run");
            const turn2Id = `turn_${randomUUID()}`;
            await chat.enqueueTurn({
                ...turnInput,
                turnId: turn2Id,
                userMessageId: `msg_${randomUUID()}`,
                runId: run2Id,
                idempotencyKey: "idem-turn-3",
                content: "总结最新进展",
            });
            const fence = await createLeaseFence(prisma, run2Id);
            await chat.recordStep({
                conversationId: created.id,
                turnId: turn2Id,
                currentStepLabel: "正在搜索本地信息库…",
                steps: [{ stepIndex: 0, toolName: "search_stories", argumentsSummary: "{}", status: "running" }],
                fence,
            });
            const assistantMsg = await chat.finalizeTurn({
                conversationId: created.id,
                turnId: turn2Id,
                content: "这是基于信息库的总结。",
                citations: [{ targetType: "story", targetId: "story-1", title: "Story 1", storyId: "story-1" }],
                toolTrace: [
                    {
                        stepIndex: 0,
                        toolName: "search_stories",
                        argumentsSummary: "{}",
                        status: "succeeded",
                        resultCount: 1,
                        durationMs: 12,
                    },
                ],
                provider: "synthetic",
                model: "m1",
                usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
                cost: { input: 0.001, output: 0.002, total: 0.003, currency: "USD" },
                fence,
            });
            expect(assistantMsg.sequence).toBe(3);
            expect(assistantMsg.citations).toHaveLength(1);

            // Message pagination
            const page1 = await store.listMessages(created.id, { limit: 2 });
            expect(page1.items.map((m) => m.sequence)).toEqual([2, 3]);
            expect(page1.hasMore).toBe(true);
            expect(page1.nextBeforeSequence).toBe(2);

            const page2 = await store.listMessages(created.id, { limit: 2, beforeSequence: 2 });
            expect(page2.items.map((m) => m.sequence)).toEqual([1]);
            expect(page2.hasMore).toBe(false);

            // Soft delete succeeds once no active turn
            await expect(store.deleteConversation(created.id)).resolves.toEqual({
                ok: true,
                conversationId: created.id,
            });
            await expect(store.getConversation(created.id)).rejects.toMatchObject({ code: "not_found" });
        });
    });

    it("verifies citations against tool allowlist, drops fabricated IDs, and bounds read-only tool outputs", async () => {
        const allowlist = new Map([
            ["story:s-1", { targetType: "story" as const, targetId: "s-1", title: "Verified Story", storyId: "s-1" }],
            ["topic:t-1", { targetType: "topic" as const, targetId: "t-1", title: "Verified Topic" }],
        ]);
        const verified = extractAndVerifyCitations(
            "根据 [cite:story:s-1] 和伪造的 [cite:story:fake-999] 可知进展。",
            allowlist,
            [],
        );
        expect(verified.content).toBe("根据 和伪造的 可知进展。");
        expect(verified.citations).toEqual([
            { targetType: "story", targetId: "s-1", title: "Verified Story", storyId: "s-1" },
        ]);

        const fakeReader: ConversationKnowledgeReaderPort = {
            listFeed: async () => ({ items: [], nextCursor: null } as never),
            searchStories: async () => ({ items: [], nextCursor: null, total: 0 } as never),
            getStoryDetail: async () => null,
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

        const unknown = await executeConversationReadOnlyTool(fakeReader, "delete_everything", {});
        expect(unknown.ok).toBe(false);
        expect(unknown.errorCode).toBe("unknown_tool");

        const badArgs = await executeConversationReadOnlyTool(fakeReader, "get_story_detail", { storyId: "" });
        expect(badArgs.ok).toBe(false);
        expect(badArgs.errorCode).toBe("invalid_arguments");
    });
});
