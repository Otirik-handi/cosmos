export class ConversationNotFoundError extends Error {
    readonly code = "not_found" as const;

    constructor(conversationId: string) {
        super(`Conversation not found: ${conversationId}`);
        this.name = "ConversationNotFoundError";
    }
}

export class ConversationConflictError extends Error {
    readonly code = "conflict" as const;

    constructor(message: string) {
        super(message);
        this.name = "ConversationConflictError";
    }
}

export class ConversationRevisionConflictError extends Error {
    readonly code = "conflict" as const;

    constructor(conversationId: string) {
        super(`Conversation revision conflict: ${conversationId}`);
        this.name = "ConversationRevisionConflictError";
    }
}

export type ConversationChatErrorCode =
    | "not_found"
    | "conflict"
    | "invalid_configuration"
    | "malformed_payload"
    | "dependency_unavailable";

export class ConversationChatError extends Error {
    constructor(
        readonly code: ConversationChatErrorCode,
        message?: string,
        readonly retryable = false,
    ) {
        super(message ?? code);
        this.name = "ConversationChatError";
    }
}
