import { describe, expect, it } from "vitest";
import { HttpCosmosClient } from "../../src/index.js";

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
    });
}

const now = "2026-12-10T12:00:00.000Z";

const userMessage = {
    id: "msg-1",
    conversationId: "conv/1",
    turnId: "turn-1",
    sequence: 1,
    role: "user" as const,
    content: "请整理最新进展",
    citations: [],
    toolTrace: [],
    provider: null,
    model: null,
    createdAt: now,
};

const turn = {
    id: "turn-1",
    conversationId: "conv/1",
    userMessageId: "msg-1",
    assistantMessageId: null,
    workflowRunId: "run-1",
    modelId: "model-1",
    status: "queued" as const,
    currentStepLabel: null,
    steps: [],
    provider: null,
    model: null,
    errorCode: null,
    createdAt: now,
    updatedAt: now,
};

const conversationSummary = {
    id: "conv/1",
    title: "新对话",
    modelId: "model-1",
    revision: 1,
    messageCount: 1,
    activeTurn: turn,
    lastMessagePreview: "请整理最新进展",
    totalTokens: 0,
    createdAt: now,
    updatedAt: now,
};

const conversationDetail = {
    ...conversationSummary,
    messages: [userMessage],
    latestTurn: turn,
};

describe("HttpCosmosClient Conversations", () => {
    it("covers all 8 conversation methods, ID encoding, query params, idempotency header, and strict parsing", async () => {
        const calls: Array<{ url: string; method: string; headers?: HeadersInit; body?: unknown }> = [];
        const client = new HttpCosmosClient({
            baseUrl: "http://localhost:4310",
            fetch: async (input, init) => {
                const url = String(input);
                const method = init?.method ?? "GET";
                const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
                calls.push({ url, method, headers: init?.headers, body: parsedBody });

                if (url.endsWith("/agent-conversations?limit=25") && method === "GET") {
                    return jsonResponse({ items: [conversationSummary] });
                }
                if (url.endsWith("/agent-conversations") && method === "POST") {
                    return jsonResponse(conversationDetail, 201);
                }
                if (url.endsWith("/agent-conversations/conv%2F1") && method === "GET") {
                    return jsonResponse(conversationDetail);
                }
                if (url.endsWith("/agent-conversations/conv%2F1") && method === "PATCH") {
                    return jsonResponse({ ...conversationDetail, title: "重命名会话", revision: 2 });
                }
                if (url.endsWith("/agent-conversations/conv%2F1/removals") && method === "POST") {
                    return jsonResponse({ ok: true, conversationId: "conv/1" });
                }
                if (url.endsWith("/agent-conversations/conv%2F1/messages?limit=20&beforeSequence=15") && method === "GET") {
                    return jsonResponse({
                        conversationId: "conv/1",
                        items: [userMessage],
                        hasMore: false,
                        nextBeforeSequence: null,
                    });
                }
                if (url.endsWith("/agent-conversations/conv%2F1/messages") && method === "POST") {
                    return jsonResponse({
                        conversation: conversationSummary,
                        userMessage,
                        turn,
                    }, 202);
                }
                if (url.endsWith("/agent-conversations/conv%2F1/cancellations") && method === "POST") {
                    return jsonResponse({ ...turn, status: "cancelled" });
                }
                throw new Error(`Unexpected request: ${method} ${url}`);
            },
        });

        const listed = await client.listAgentConversations({ limit: 25 });
        expect(listed.items).toHaveLength(1);

        const created = await client.createAgentConversation({ title: "新对话", modelId: "model-1" });
        expect(created.id).toBe("conv/1");

        const fetched = await client.getAgentConversation("conv/1");
        expect(fetched.messages).toHaveLength(1);

        const updated = await client.updateAgentConversation("conv/1", {
            expectedRevision: 1,
            title: "重命名会话",
        });
        expect(updated.revision).toBe(2);

        const page = await client.listAgentMessages("conv/1", { limit: 20, beforeSequence: 15 });
        expect(page.items).toHaveLength(1);
        expect(page.hasMore).toBe(false);

        const sent = await client.sendAgentMessage("conv/1", {
            content: "  请整理最新进展  ",
            modelId: "model-1",
        }, "idem-conv-1");
        expect(sent.turn.status).toBe("queued");

        const cancelled = await client.cancelAgentConversation("conv/1");
        expect(cancelled.status).toBe("cancelled");

        const deleted = await client.deleteAgentConversation("conv/1");
        expect(deleted).toEqual({ ok: true, conversationId: "conv/1" });

        expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
            "GET http://localhost:4310/api/v1/agent-conversations?limit=25",
            "POST http://localhost:4310/api/v1/agent-conversations",
            "GET http://localhost:4310/api/v1/agent-conversations/conv%2F1",
            "PATCH http://localhost:4310/api/v1/agent-conversations/conv%2F1",
            "GET http://localhost:4310/api/v1/agent-conversations/conv%2F1/messages?limit=20&beforeSequence=15",
            "POST http://localhost:4310/api/v1/agent-conversations/conv%2F1/messages",
            "POST http://localhost:4310/api/v1/agent-conversations/conv%2F1/cancellations",
            "POST http://localhost:4310/api/v1/agent-conversations/conv%2F1/removals",
        ]);
        expect(calls[5]?.headers).toMatchObject({ "idempotency-key": "idem-conv-1" });
        expect(calls[5]?.body).toEqual({ content: "请整理最新进展", modelId: "model-1" });
    });

    it("rejects invalid responses with strict schema parsing and validates inputs before fetch", async () => {
        let called = false;
        const client = new HttpCosmosClient({
            baseUrl: "http://localhost:4310",
            fetch: async () => {
                called = true;
                return jsonResponse({ ...conversationDetail, unexpectedField: "boom" });
            },
        });

        await expect(client.updateAgentConversation("conv-1", { expectedRevision: 1 })).rejects.toThrow();
        await expect(client.sendAgentMessage("conv-1", { content: "   " })).rejects.toThrow();
        expect(called).toBe(false);

        await expect(client.getAgentConversation("conv-1")).rejects.toThrow();
        expect(called).toBe(true);
    });

    it("omits optional query parameters and idempotency-key header when not provided", async () => {
        const calls: Array<{ url: string; method: string; headers?: HeadersInit; body?: unknown }> = [];
        const client = new HttpCosmosClient({
            baseUrl: "http://localhost:4310/",
            fetch: async (input, init) => {
                const url = String(input);
                const method = init?.method ?? "GET";
                calls.push({
                    url,
                    method,
                    headers: init?.headers,
                    body: init?.body ? JSON.parse(String(init.body)) : undefined,
                });
                if (url.endsWith("/agent-conversations") && method === "GET") {
                    return jsonResponse({ items: [] });
                }
                if (url.endsWith("/agent-conversations") && method === "POST") {
                    return jsonResponse(conversationDetail, 201);
                }
                if (url.endsWith("/agent-conversations/conv-2/messages") && method === "GET") {
                    return jsonResponse({
                        conversationId: "conv-2",
                        items: [],
                        hasMore: false,
                        nextBeforeSequence: null,
                    });
                }
                if (url.endsWith("/agent-conversations/conv-2/messages") && method === "POST") {
                    return jsonResponse({
                        conversation: conversationSummary,
                        userMessage,
                        turn,
                    }, 202);
                }
                throw new Error(`Unexpected request: ${method} ${url}`);
            },
        });

        await client.listAgentConversations();
        await client.createAgentConversation();
        await client.listAgentMessages("conv-2");
        await client.sendAgentMessage("conv-2", { content: "hello" });

        expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
            "GET http://localhost:4310/api/v1/agent-conversations",
            "POST http://localhost:4310/api/v1/agent-conversations",
            "GET http://localhost:4310/api/v1/agent-conversations/conv-2/messages",
            "POST http://localhost:4310/api/v1/agent-conversations/conv-2/messages",
        ]);
        expect(calls[1]?.body).toEqual({});
        expect((calls[3]?.headers as Record<string, string>)["idempotency-key"]).toBeUndefined();
    });
});
