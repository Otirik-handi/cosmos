import { createHash, randomUUID } from "node:crypto";
import { canonicalJson, UuidIdGenerator, type JsonValue } from "@notnotype/nb-workflow";
import { z } from "zod";
import {
    agentConversationRequestHashInputSchema,
    conversationLimits,
    sendAgentMessageCommandSchema,
    type AgentConversationTurn,
    type SendAgentMessageCommand,
    type SendAgentMessageResponse,
} from "@cosmos/api-views";
import type { SystemConfigRepository } from "../../agent/index.js";
import { ConversationChatError } from "../domain/conversation-errors.js";
import type { ConversationChatStorePort } from "../ports/conversations-store.port.js";
import { AGENT_CHAT_WORKFLOW_MANIFEST_HASH } from "./conversation-chat-workflow.js";
import {
    agentChatWorkflowInputSchema,
    buildConversationPromptMessages,
    deriveAutoConversationTitle,
} from "./conversation-preparation.js";

const idSchema = z.string().trim().min(1).max(200);

function toJson(value: unknown): JsonValue {
    return JSON.parse(JSON.stringify(value)) as JsonValue;
}

export function conversationMessageRequestHash(
    conversationId: string,
    content: string,
    modelId: string | null,
): string {
    return createHash("sha256")
        .update(
            canonicalJson(
                agentConversationRequestHashInputSchema.parse({
                    conversationId,
                    content,
                    modelId,
                }),
            ),
        )
        .digest("hex");
}

export interface AgentChatWorkflowControlOptions {
    store: ConversationChatStorePort;
    systemConfig: Pick<
        SystemConfigRepository,
        "getDefaultModelId" | "getModelSelection" | "getStoryAgentTimeoutSeconds"
    >;
}

export class AgentChatWorkflowControl {
    constructor(private readonly options: AgentChatWorkflowControlOptions) {}

    async sendMessage(input: {
        conversationId: string;
        command: SendAgentMessageCommand;
        idempotencyKey: string;
    }): Promise<SendAgentMessageResponse> {
        const conversationId = idSchema.parse(input.conversationId);
        const key = idSchema.parse(input.idempotencyKey);
        const command = sendAgentMessageCommandSchema.parse(input.command);

        const requestHash = conversationMessageRequestHash(
            conversationId,
            command.content,
            command.modelId ?? null,
        );

        const existing = await this.options.store.findTurnByIdempotencyKey(key);
        if (existing) {
            if (existing.conversationId !== conversationId || existing.requestHash !== requestHash) {
                throw new ConversationChatError("conflict", "Idempotency key reused with different request.");
            }
            return existing.response;
        }

        const prepared = await this.options.store.readConversationForTurn(conversationId);
        if (!prepared) {
            throw new ConversationChatError("not_found", `Conversation not found: ${conversationId}`);
        }

        const resolvedModelId =
            command.modelId
            ?? prepared.modelId
            ?? (await this.options.systemConfig.getDefaultModelId());
        const selection = resolvedModelId
            ? await this.options.systemConfig.getModelSelection(resolvedModelId)
            : null;
        if (
            !resolvedModelId
            || !selection
            || selection.model.id !== resolvedModelId
            || selection.providerState !== "active"
        ) {
            throw new ConversationChatError(
                "invalid_configuration",
                "invalid_configuration: 请先在模型配置中启用默认模型",
            );
        }

        const timeoutSeconds = await this.options.systemConfig.getStoryAgentTimeoutSeconds();
        const ids = new UuidIdGenerator();
        const turnId = `turn_${randomUUID()}`;
        const userMessageId = `msg_${randomUUID()}`;
        const runId = ids.nextId("run");

        const messages = buildConversationPromptMessages(
            prepared.recentMessages.map((item) => ({
                role: item.role,
                content: item.content,
            })),
            command.content,
        );

        const snapshot = agentChatWorkflowInputSchema.parse({
            kind: "agent-chat",
            conversationId,
            turnId,
            userMessageId,
            resolvedModelId,
            messages,
            budget: {
                maxDurationMs: timeoutSeconds * 1000,
                maxToolCalls: conversationLimits.maxToolCallsPerRound,
                maxOutputTokens: Math.min(conversationLimits.maxOutputTokens, selection.model.maxOutputTokens),
            },
        });

        const autoTitle =
            prepared.recentMessages.length === 0 && prepared.title === "新对话"
                ? deriveAutoConversationTitle(command.content)
                : undefined;

        return this.options.store.enqueueTurn({
            conversationId,
            turnId,
            userMessageId,
            content: command.content,
            autoTitle,
            resolvedModelId,
            requestHash,
            runId,
            idempotencyKey: key,
            definition: {
                key: "cosmos.agent-chat",
                version: "1",
                manifestHash: AGENT_CHAT_WORKFLOW_MANIFEST_HASH,
            },
            inputSnapshot: toJson(snapshot),
        });
    }

    async cancelActiveTurn(conversationId: string): Promise<AgentConversationTurn> {
        const validId = idSchema.parse(conversationId);
        return this.options.store.cancelActiveTurn(validId);
    }
}
