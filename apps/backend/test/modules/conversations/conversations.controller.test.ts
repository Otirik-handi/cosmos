import { describe, expect, it, vi } from "vitest";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import {
    ConversationChatError,
    ConversationConflictError,
    ConversationNotFoundError,
    ConversationsController,
    type ConversationsHttpPort,
} from "../../../src/modules/conversations/index.js";
import { withPipes } from "../../fixtures/controller-pipe-invoker.js";

const now = "2026-12-10T00:00:00.000Z";

function makeDetail(id = "conv-1") {
    return {
        id,
        title: "新对话",
        modelId: null,
        revision: 1,
        messageCount: 0,
        activeTurn: null,
        lastMessagePreview: null,
        totalTokens: 0,
        createdAt: now,
        updatedAt: now,
        messages: [],
        latestTurn: null,
    };
}

function makePort(overrides: Partial<ConversationsHttpPort> = {}): ConversationsHttpPort {
    const detail = makeDetail();
    const turn = {
        id: "turn-1",
        conversationId: "conv-1",
        userMessageId: "msg-1",
        assistantMessageId: null,
        workflowRunId: "run-1",
        modelId: "model-1",
        status: "queued" as const,
        currentStepLabel: "已入队",
        steps: [],
        provider: null,
        model: null,
        errorCode: null,
        createdAt: now,
        updatedAt: now,
    };
    const userMessage = {
        id: "msg-1",
        conversationId: "conv-1",
        turnId: "turn-1",
        sequence: 1,
        role: "user" as const,
        content: "你好",
        citations: [],
        toolTrace: [],
        provider: null,
        model: null,
        createdAt: now,
    };
    return {
        listConversations: vi.fn(async () => ({ items: [] })),
        createConversation: vi.fn(async () => detail),
        getConversation: vi.fn(async () => detail),
        updateConversation: vi.fn(async () => detail),
        deleteConversation: vi.fn(async () => ({ ok: true as const, conversationId: "conv-1" })),
        listMessages: vi.fn(async () => ({
            conversationId: "conv-1",
            items: [userMessage],
            hasMore: false,
            nextBeforeSequence: null,
        })),
        sendMessage: vi.fn(async () => ({
            conversation: {
                id: detail.id,
                title: detail.title,
                modelId: detail.modelId,
                revision: detail.revision,
                messageCount: 1,
                activeTurn: turn,
                lastMessagePreview: "你好",
                totalTokens: 0,
                createdAt: now,
                updatedAt: now,
            },
            userMessage,
            turn,
        })),
        cancelActiveTurn: vi.fn(async () => ({ ...turn, status: "cancelled" as const })),
        ...overrides,
    };
}

describe("ConversationsController", () => {
    it("handles all 8 routes with SchemaPipe validation and delegation", async () => {
        const port = makePort();
        const controller = withPipes(new ConversationsController(port));

        await expect(controller.listConversations({ limit: "20" } as never)).resolves.toEqual({ items: [] });
        expect(port.listConversations).toHaveBeenCalledWith({ limit: 20 });

        await expect(controller.createConversation({})).resolves.toMatchObject({ id: "conv-1" });
        await expect(controller.getConversation("conv-1")).resolves.toMatchObject({ id: "conv-1" });
        await expect(controller.updateConversation("conv-1", { expectedRevision: 1, title: "改名" })).resolves.toMatchObject({ id: "conv-1" });
        await expect(controller.deleteConversation("conv-1")).resolves.toEqual({ ok: true, conversationId: "conv-1" });
        await expect(controller.listMessages("conv-1", { limit: "10" } as never)).resolves.toMatchObject({ conversationId: "conv-1" });
        await expect(controller.sendMessage("conv-1", { content: "查询" }, "idem-1")).resolves.toMatchObject({
            turn: { status: "queued" },
        });
        expect(port.sendMessage).toHaveBeenCalledWith("conv-1", { content: "查询" }, "idem-1");
        await expect(controller.cancelActiveTurn("conv-1")).resolves.toMatchObject({ status: "cancelled" });
    });

    it("maps domain errors to appropriate HTTP exceptions", async () => {
        const port = makePort({
            getConversation: vi.fn(async () => {
                throw new ConversationNotFoundError("missing");
            }),
            deleteConversation: vi.fn(async () => {
                throw new ConversationConflictError("active turn");
            }),
            sendMessage: vi.fn(async () => {
                throw new ConversationChatError("invalid_configuration", "no default model");
            }),
        });
        const controller = withPipes(new ConversationsController(port));

        await expect(controller.getConversation("missing")).rejects.toBeInstanceOf(NotFoundException);
        await expect(controller.deleteConversation("conv-1")).rejects.toBeInstanceOf(ConflictException);
        await expect(controller.sendMessage("conv-1", { content: "hi" }, "idem-2")).rejects.toBeInstanceOf(
            BadRequestException,
        );
    });
});
