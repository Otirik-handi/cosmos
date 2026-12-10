import "reflect-metadata";
import { Module, type DynamicModule } from "@nestjs/common";
import type { AgentChatWorkflowControl } from "./application/conversation-chat-workflow-control.js";
import { ConversationsController } from "./controller/conversations.controller.js";
import {
    CONVERSATIONS_HTTP_PORT,
    type ConversationsHttpPort,
    type ConversationsStorePort,
} from "./ports/conversations-store.port.js";

export function createConversationsHttpPort(
    store: ConversationsStorePort,
    control: Pick<AgentChatWorkflowControl, "sendMessage" | "cancelActiveTurn">,
): ConversationsHttpPort {
    return {
        listConversations: (query) => store.listConversations(query),
        createConversation: (input) => store.createConversation(input),
        getConversation: (conversationId) => store.getConversation(conversationId),
        updateConversation: (conversationId, input) => store.updateConversation(conversationId, input),
        deleteConversation: (conversationId) => store.deleteConversation(conversationId),
        listMessages: (conversationId, query) => store.listMessages(conversationId, query),
        sendMessage: (conversationId, command, idempotencyKey) =>
            control.sendMessage({ conversationId, command, idempotencyKey }),
        cancelActiveTurn: (conversationId) => control.cancelActiveTurn(conversationId),
    };
}

@Module({})
export class ConversationsModule {
    static register(port: ConversationsHttpPort): DynamicModule {
        return {
            module: ConversationsModule,
            controllers: [ConversationsController],
            providers: [{ provide: CONVERSATIONS_HTTP_PORT, useValue: port }],
        };
    }
}
