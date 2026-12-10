import { describe, expect, it, vi } from "vitest";
import type { AssistantMessage, Context } from "@mariozechner/pi-ai";
import { PiAiAgentInvocationV2Adapter } from "../../../src/modules/agent/index.js";

describe("PiAiAgentInvocationV2Adapter native toolCall/toolResult mapping", () => {
    const modelSnapshot = {
        id: "cfg-model-1",
        providerId: "synthetic",
        api: "openai-completions" as const,
        baseUrl: "https://example.invalid/v1",
        secretRef: "sec-1",
        modelId: "gpt-synthetic",
        modelName: "GPT Synthetic",
        contextWindow: 32_768,
        maxOutputTokens: 4_096,
        inputPricePerMillion: 1,
        outputPricePerMillion: 2,
        cacheReadPricePerMillion: 0,
        cacheWritePricePerMillion: 0,
        tieredPricingEnabled: false,
        tieredPricingThreshold: null,
        highInputPricePerMillion: null,
        highOutputPricePerMillion: null,
        highCacheReadPricePerMillion: null,
        highCacheWritePricePerMillion: null,
        currency: "USD" as const,
    };

    it("preserves toolCall id on output and maps assistant toolCalls + tool toolResult natively in Context", async () => {
        const capturedContexts: Context[] = [];
        const complete = vi.fn(async (_model, context: Context): Promise<AssistantMessage> => {
            capturedContexts.push(context);
            return {
                role: "assistant",
                api: "openai-completions",
                provider: "synthetic",
                model: "gpt-synthetic",
                stopReason: "toolUse",
                timestamp: Date.now(),
                usage: {
                    input: 10,
                    output: 5,
                    cacheRead: 0,
                    cacheWrite: 0,
                    totalTokens: 15,
                    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
                },
                content: [
                    { type: "text", text: "Let me search." },
                    { type: "toolCall", id: "call_abc_1", name: "search_stories", arguments: { query: "AI" } },
                ],
            };
        });

        const adapter = new PiAiAgentInvocationV2Adapter({
            models: { resolve: async () => modelSnapshot },
            secrets: { read: async () => "sk-test" },
            client: { complete },
        });

        const result = await adapter.invoke(
            {
                modelId: "cfg-model-1",
                messages: [
                    { role: "system", content: "System rules." },
                    { role: "user", content: "Find AI stories." },
                    {
                        role: "assistant",
                        content: "",
                        toolCalls: [{ id: "call_prev_1", name: "list_topics", arguments: { limit: 5 } }],
                    },
                    {
                        role: "tool",
                        name: "list_topics",
                        toolCallId: "call_prev_1",
                        content: JSON.stringify({ topics: [] }),
                    },
                ],
                tools: [
                    {
                        name: "search_stories",
                        description: "Search stories",
                        inputSchema: { type: "object", properties: { query: { type: "string" } } },
                    },
                ],
                budget: { maxDurationMs: 5_000, maxToolCalls: 4, maxOutputTokens: 1_024 },
                metadata: {},
            },
            { idempotencyKey: "k-1", signal: new AbortController().signal },
        );

        expect(result.finishReason).toBe("tool_call");
        expect(result.toolCalls).toEqual([
            { id: "call_abc_1", name: "search_stories", arguments: { query: "AI" } },
        ]);

        const ctx = capturedContexts[0]!;
        expect(ctx.systemPrompt).toBe("System rules.");
        expect(ctx.messages).toHaveLength(3);
        expect(ctx.messages[1]).toMatchObject({
            role: "assistant",
            stopReason: "toolUse",
            content: [{ type: "toolCall", id: "call_prev_1", name: "list_topics", arguments: { limit: 5 } }],
        });
        expect(ctx.messages[2]).toMatchObject({
            role: "toolResult",
            toolCallId: "call_prev_1",
            toolName: "list_topics",
            content: [{ type: "text", text: JSON.stringify({ topics: [] }) }],
            isError: false,
        });
    });
});
