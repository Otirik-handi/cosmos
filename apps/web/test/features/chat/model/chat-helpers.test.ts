import { describe, expect, it } from "vitest";

import {
    chatCitationTypeLabel,
    chatErrorMessage,
    chatToolLabel,
    citationHref,
    formatChatCost,
    isChatTurnActive,
    shouldShowTerminalTurnBanner,
    splitChatMessageBlocks,
} from "@/features/chat/model/chat-helpers";
import { messages } from "@/shared/copy/messages";

describe("chat-helpers", () => {
    it("maps all citation target types to their canonical product routes", () => {
        expect(citationHref({ targetType: "story", targetId: "story-1" })).toBe("/stories/story-1");
        expect(citationHref({ targetType: "entry", targetId: "entry-1", storyId: "story-2" })).toBe(
            "/stories/story-2",
        );
        expect(citationHref({ targetType: "entry", targetId: "entry-1" })).toBe("/library");
        expect(citationHref({ targetType: "topic", targetId: "topic-1" })).toBe("/topics/topic-1");
        expect(citationHref({ targetType: "workspace", targetId: "ws-1" })).toBe("/workspaces/ws-1");
        expect(citationHref({ targetType: "entity", targetId: "entity-1" })).toBe("/entities/entity-1");
        expect(citationHref({ targetType: "story", targetId: "story a/b" })).toBe("/stories/story%20a%2Fb");
    });

    it("formats costs cleanly without trailing zeros and handles tiny amounts", () => {
        expect(formatChatCost(undefined)).toBeNull();
        expect(formatChatCost(null)).toBeNull();
        expect(
            formatChatCost({
                input: 0.001,
                output: 0.002,
                total: 0.003,
                currency: "USD",
            }),
        ).toBe("0.003 USD");
        expect(
            formatChatCost({
                input: 0,
                output: 0,
                total: 0.000000001,
                currency: "USD",
            }),
        ).toBe("<0.00000001 USD");
        expect(
            formatChatCost({
                input: 0,
                output: 0,
                total: 0,
                currency: "CNY",
            }),
        ).toBe("0 CNY");
    });

    it("maps read-only tool names and citation types to user-facing labels", () => {
        const expectedTools = [
            "search_stories",
            "get_story_detail",
            "read_entry_content",
            "list_topics",
            "get_topic_detail",
            "list_workspaces",
            "get_workspace_detail",
            "list_entities",
            "get_entity_detail",
            "list_saved_views",
        ] as const;

        for (const tool of expectedTools) {
            expect(chatToolLabel(tool)).toBe(messages.chat.tools[tool]);
        }
        expect(chatToolLabel("custom_unknown_tool")).toBe("custom_unknown_tool");
        expect(chatCitationTypeLabel("entry")).toBe(messages.chat.thread.citationTypes.entry);
    });

    it("maps all DeepReadErrorCode values and falls back on unknown codes", () => {
        const codes = [
            "timeout",
            "authentication_required",
            "rate_limited",
            "budget_exhausted",
            "invalid_configuration",
            "dependency_unavailable",
            "malformed_payload",
            "generation_failed",
        ] as const;

        for (const code of codes) {
            expect(chatErrorMessage(code)).toBe(messages.chat.errors[code]);
        }
        expect(chatErrorMessage(null)).toBe(messages.chat.errors.generation_failed);
        expect(chatErrorMessage("unexpected_code")).toBe(messages.chat.errors.generation_failed);
    });

    it("detects active and terminal banner turns accurately", () => {
        const baseTurn = {
            id: "turn-1",
            conversationId: "conv-1",
            userMessageId: "msg-1",
            assistantMessageId: null,
            workflowRunId: "run-1",
            modelId: null,
            currentStepLabel: null,
            steps: [],
            provider: null,
            model: null,
            errorCode: null,
            createdAt: "2026-12-10T00:00:00.000Z",
            updatedAt: "2026-12-10T00:00:00.000Z",
        };

        expect(isChatTurnActive({ ...baseTurn, status: "queued" })).toBe(true);
        expect(isChatTurnActive({ ...baseTurn, status: "running" })).toBe(true);
        expect(isChatTurnActive({ ...baseTurn, status: "completed" })).toBe(false);
        expect(shouldShowTerminalTurnBanner({ ...baseTurn, status: "failed" })).toBe(true);
        expect(shouldShowTerminalTurnBanner({ ...baseTurn, status: "cancelled" })).toBe(true);
        expect(
            shouldShowTerminalTurnBanner({
                ...baseTurn,
                status: "failed",
                assistantMessageId: "msg-2",
            }),
        ).toBe(false);
        expect(shouldShowTerminalTurnBanner({ ...baseTurn, status: "completed" })).toBe(false);
    });

    it("splits plain-text paragraphs and fenced code blocks without HTML parsing", () => {
        expect(splitChatMessageBlocks("   \n  ")).toEqual([]);

        const blocks = splitChatMessageBlocks(
            "第一段内容\n第二行仍在同一段\n\n```ts\nconst x = 1;\n```\n\n收尾段落",
        );
        expect(blocks).toEqual([
            { type: "paragraph", text: "第一段内容\n第二行仍在同一段" },
            { type: "code", language: "ts", code: "const x = 1;" },
            { type: "paragraph", text: "收尾段落" },
        ]);

        const unclosed = splitChatMessageBlocks("前导\r\n```\nline1");
        expect(unclosed).toEqual([
            { type: "paragraph", text: "前导" },
            { type: "code", language: null, code: "line1" },
        ]);
    });
});
