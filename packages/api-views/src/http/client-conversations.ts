import {
    agentConversationCommandAckSchema,
    agentConversationDetailSchema,
    agentConversationListSchema,
    agentConversationTurnSchema,
    agentMessagePageSchema,
    createAgentConversationCommandSchema,
    listAgentConversationsQuerySchema,
    listAgentMessagesQuerySchema,
    sendAgentMessageCommandSchema,
    sendAgentMessageResponseSchema,
    updateAgentConversationCommandSchema,
    type AgentConversationCommandAck,
    type AgentConversationDetail,
    type AgentConversationList,
    type AgentConversationTurn,
    type AgentMessagePage,
    type CreateAgentConversationCommand,
    type ListAgentConversationsQuery,
    type ListAgentMessagesQuery,
    type SendAgentMessageCommand,
    type SendAgentMessageResponse,
    type UpdateAgentConversationCommand,
} from "../index.js";
import { WorkspacesClient } from "./client-workspaces.js";

/**
 * 知识助手多轮会话客户端：会话 CRUD、消息分页、提问入队与取消。
 */
export class ConversationsClient extends WorkspacesClient {
    async listAgentConversations(
        query: ListAgentConversationsQuery = {},
    ): Promise<AgentConversationList> {
        const parsed = listAgentConversationsQuerySchema.parse(query);
        const params = new URLSearchParams();
        if (parsed.limit !== undefined) {
            params.set("limit", String(parsed.limit));
        }
        const suffix = params.size ? `?${params.toString()}` : "";
        return this.request(`/api/v1/agent-conversations${suffix}`, {
            schema: agentConversationListSchema,
        });
    }

    async createAgentConversation(
        input: CreateAgentConversationCommand = {},
    ): Promise<AgentConversationDetail> {
        const payload = createAgentConversationCommandSchema.parse(input);
        return this.request("/api/v1/agent-conversations", {
            method: "POST",
            body: payload,
            schema: agentConversationDetailSchema,
        });
    }

    async getAgentConversation(conversationId: string): Promise<AgentConversationDetail> {
        return this.request(`/api/v1/agent-conversations/${encodeURIComponent(conversationId)}`, {
            schema: agentConversationDetailSchema,
        });
    }

    async updateAgentConversation(
        conversationId: string,
        input: UpdateAgentConversationCommand,
    ): Promise<AgentConversationDetail> {
        const payload = updateAgentConversationCommandSchema.parse(input);
        return this.request(`/api/v1/agent-conversations/${encodeURIComponent(conversationId)}`, {
            method: "PATCH",
            body: payload,
            schema: agentConversationDetailSchema,
        });
    }

    async deleteAgentConversation(conversationId: string): Promise<AgentConversationCommandAck> {
        return this.request(`/api/v1/agent-conversations/${encodeURIComponent(conversationId)}/removals`, {
            method: "POST",
            schema: agentConversationCommandAckSchema,
        });
    }

    async listAgentMessages(
        conversationId: string,
        query: ListAgentMessagesQuery = {},
    ): Promise<AgentMessagePage> {
        const parsed = listAgentMessagesQuerySchema.parse(query);
        const params = new URLSearchParams();
        if (parsed.limit !== undefined) {
            params.set("limit", String(parsed.limit));
        }
        if (parsed.beforeSequence !== undefined) {
            params.set("beforeSequence", String(parsed.beforeSequence));
        }
        const suffix = params.size ? `?${params.toString()}` : "";
        return this.request(
            `/api/v1/agent-conversations/${encodeURIComponent(conversationId)}/messages${suffix}`,
            { schema: agentMessagePageSchema },
        );
    }

    async sendAgentMessage(
        conversationId: string,
        input: SendAgentMessageCommand,
        idempotencyKey?: string,
    ): Promise<SendAgentMessageResponse> {
        const payload = sendAgentMessageCommandSchema.parse(input);
        return this.request(
            `/api/v1/agent-conversations/${encodeURIComponent(conversationId)}/messages`,
            {
                method: "POST",
                headers: idempotencyKey ? { "idempotency-key": idempotencyKey } : undefined,
                body: payload,
                schema: sendAgentMessageResponseSchema,
            },
        );
    }

    async cancelAgentConversation(conversationId: string): Promise<AgentConversationTurn> {
        return this.request(
            `/api/v1/agent-conversations/${encodeURIComponent(conversationId)}/cancellations`,
            {
                method: "POST",
                schema: agentConversationTurnSchema,
            },
        );
    }
}
