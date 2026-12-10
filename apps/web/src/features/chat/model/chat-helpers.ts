import {
    type AgentCitationTargetType,
    type AgentConversationTurn,
    type AgentMessage,
    type DeepReadErrorCode,
} from "@cosmos/api-views";

import { messages } from "@/shared/copy/messages";

export type ChatContentBlock =
    | { type: "paragraph"; text: string }
    | { type: "code"; language: string | null; code: string };

const TOOL_LABELS: Readonly<Record<string, string>> = messages.chat.tools;

const ERROR_MESSAGES: Readonly<Record<DeepReadErrorCode, string>> = {
    timeout: messages.chat.errors.timeout,
    authentication_required: messages.chat.errors.authentication_required,
    rate_limited: messages.chat.errors.rate_limited,
    budget_exhausted: messages.chat.errors.budget_exhausted,
    invalid_configuration: messages.chat.errors.invalid_configuration,
    dependency_unavailable: messages.chat.errors.dependency_unavailable,
    malformed_payload: messages.chat.errors.malformed_payload,
    generation_failed: messages.chat.errors.generation_failed,
};

export function citationHref(citation: {
    targetType: AgentCitationTargetType;
    targetId: string;
    storyId?: string;
}): string {
    const encodedId = encodeURIComponent(citation.targetId);
    switch (citation.targetType) {
        case "story":
            return `/stories/${encodedId}`;
        case "entry":
            return citation.storyId
                ? `/stories/${encodeURIComponent(citation.storyId)}`
                : "/library";
        case "topic":
            return `/topics/${encodedId}`;
        case "workspace":
            return `/workspaces/${encodedId}`;
        case "entity":
            return `/entities/${encodedId}`;
    }
}

export function formatChatCostAmount(value: number): string {
    if (value > 0 && value < 0.00000001) {
        return "<0.00000001";
    }
    return value.toFixed(8).replace(/\.?0+$/, "") || "0";
}

export function formatChatCost(
    cost: AgentMessage["cost"] | null | undefined,
): string | null {
    if (!cost) {
        return null;
    }
    return `${formatChatCostAmount(cost.total)} ${cost.currency}`;
}

export function chatToolLabel(toolName: string): string {
    return TOOL_LABELS[toolName] ?? toolName;
}

export function chatCitationTypeLabel(targetType: AgentCitationTargetType): string {
    return messages.chat.thread.citationTypes[targetType];
}

export function chatErrorMessage(
    errorCode: DeepReadErrorCode | string | null | undefined,
): string {
    if (!errorCode) {
        return messages.chat.errors.generation_failed;
    }
    if (errorCode in ERROR_MESSAGES) {
        return ERROR_MESSAGES[errorCode as DeepReadErrorCode];
    }
    return messages.chat.errors.generation_failed;
}

export function isChatTurnActive(
    turn: AgentConversationTurn | null | undefined,
): boolean {
    return turn?.status === "queued" || turn?.status === "running";
}

export function shouldShowTerminalTurnBanner(
    turn: AgentConversationTurn | null | undefined,
): boolean {
    if (!turn) {
        return false;
    }
    return (turn.status === "failed" || turn.status === "cancelled")
        && turn.assistantMessageId === null;
}

function pushParagraphs(blocks: ChatContentBlock[], text: string): void {
    const chunks = text.split(/\n{2,}/u);
    for (const chunk of chunks) {
        const trimmed = chunk.trim();
        if (trimmed.length > 0) {
            blocks.push({ type: "paragraph", text: trimmed });
        }
    }
}

export function splitChatMessageBlocks(content: string): ChatContentBlock[] {
    const normalized = content.replace(/\r\n/g, "\n");
    if (normalized.trim().length === 0) {
        return [];
    }

    const lines = normalized.split("\n");
    const blocks: ChatContentBlock[] = [];
    let textBuffer: string[] = [];
    let codeBuffer: string[] = [];
    let codeLanguage: string | null = null;
    let inCodeBlock = false;

    for (const line of lines) {
        const fenceMatch = /^```([^\s`]*)\s*$/u.exec(line.trimEnd());
        if (fenceMatch) {
            if (!inCodeBlock) {
                if (textBuffer.length > 0) {
                    pushParagraphs(blocks, textBuffer.join("\n"));
                    textBuffer = [];
                }
                inCodeBlock = true;
                codeLanguage = fenceMatch[1] ? fenceMatch[1] : null;
                codeBuffer = [];
            } else {
                blocks.push({
                    type: "code",
                    language: codeLanguage,
                    code: codeBuffer.join("\n"),
                });
                inCodeBlock = false;
                codeLanguage = null;
                codeBuffer = [];
            }
            continue;
        }

        if (inCodeBlock) {
            codeBuffer.push(line);
        } else {
            textBuffer.push(line);
        }
    }

    if (inCodeBlock) {
        blocks.push({
            type: "code",
            language: codeLanguage,
            code: codeBuffer.join("\n"),
        });
    } else if (textBuffer.length > 0) {
        pushParagraphs(blocks, textBuffer.join("\n"));
    }

    return blocks;
}
