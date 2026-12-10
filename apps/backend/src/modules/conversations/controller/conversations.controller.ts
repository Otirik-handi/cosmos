import "reflect-metadata";
import {
    BadRequestException,
    Body,
    Controller,
    Get,
    Headers,
    HttpCode,
    HttpException,
    Inject,
    Param,
    Patch,
    Post,
    Query,
} from "@nestjs/common";
import type {
    CreateAgentConversationCommand,
    ListAgentConversationsQuery,
    ListAgentMessagesQuery,
    SendAgentMessageCommand,
    UpdateAgentConversationCommand,
} from "@cosmos/api-views";
import { mapDomainCommandError, requireIdempotencyKey } from "../../../shared/http/index.js";
import {
    createAgentConversationPipe,
    listAgentConversationsQueryPipe,
    listAgentMessagesQueryPipe,
    sendAgentMessagePipe,
    updateAgentConversationPipe,
} from "../dto/conversations.dto.js";
import {
    CONVERSATIONS_HTTP_PORT,
    type ConversationsHttpPort,
} from "../ports/conversations-store.port.js";

function mapConversationError(error: unknown): never {
    if (error instanceof HttpException) {
        throw error;
    }
    if (error instanceof Error && "code" in error) {
        if (error.code === "invalid_configuration" || error.code === "malformed_payload") {
            throw new BadRequestException({
                code: error.code,
                message: error.message,
                retryable: false,
            });
        }
        if (error.code === "dependency_unavailable") {
            const retryable = "retryable" in error && error.retryable === true;
            throw new HttpException(
                { code: "dependency_unavailable", message: error.message, retryable },
                retryable ? 503 : 500,
            );
        }
    }
    mapDomainCommandError(error);
}

@Controller("agent-conversations")
export class ConversationsController {
    constructor(
        @Inject(CONVERSATIONS_HTTP_PORT)
        private readonly conversations: ConversationsHttpPort,
    ) {}

    @Get()
    async listConversations(
        @Query(listAgentConversationsQueryPipe) query: ListAgentConversationsQuery,
    ) {
        try {
            return await this.conversations.listConversations(query);
        } catch (error) {
            mapConversationError(error);
        }
    }

    @Post()
    @HttpCode(201)
    async createConversation(
        @Body(createAgentConversationPipe) body: CreateAgentConversationCommand,
    ) {
        try {
            return await this.conversations.createConversation(body);
        } catch (error) {
            mapConversationError(error);
        }
    }

    @Get(":conversationId")
    async getConversation(@Param("conversationId") conversationId: string) {
        try {
            return await this.conversations.getConversation(conversationId);
        } catch (error) {
            mapConversationError(error);
        }
    }

    @Patch(":conversationId")
    async updateConversation(
        @Param("conversationId") conversationId: string,
        @Body(updateAgentConversationPipe) body: UpdateAgentConversationCommand,
    ) {
        try {
            return await this.conversations.updateConversation(conversationId, body);
        } catch (error) {
            mapConversationError(error);
        }
    }

    @Post(":conversationId/removals")
    @HttpCode(200)
    async deleteConversation(@Param("conversationId") conversationId: string) {
        try {
            return await this.conversations.deleteConversation(conversationId);
        } catch (error) {
            mapConversationError(error);
        }
    }

    @Get(":conversationId/messages")
    async listMessages(
        @Param("conversationId") conversationId: string,
        @Query(listAgentMessagesQueryPipe) query: ListAgentMessagesQuery,
    ) {
        try {
            return await this.conversations.listMessages(conversationId, query);
        } catch (error) {
            mapConversationError(error);
        }
    }

    @Post(":conversationId/messages")
    @HttpCode(202)
    async sendMessage(
        @Param("conversationId") conversationId: string,
        @Body(sendAgentMessagePipe) body: SendAgentMessageCommand,
        @Headers("idempotency-key") idempotencyKey?: string,
    ) {
        try {
            return await this.conversations.sendMessage(
                conversationId,
                body,
                requireIdempotencyKey(idempotencyKey),
            );
        } catch (error) {
            mapConversationError(error);
        }
    }

    @Post(":conversationId/cancellations")
    @HttpCode(200)
    async cancelActiveTurn(@Param("conversationId") conversationId: string) {
        try {
            return await this.conversations.cancelActiveTurn(conversationId);
        } catch (error) {
            mapConversationError(error);
        }
    }
}
