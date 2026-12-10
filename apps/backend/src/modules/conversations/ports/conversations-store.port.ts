import type {
    AgentConversationCommandAck,
    AgentConversationDetail,
    AgentConversationList,
    AgentConversationTurn,
    AgentInvocationOutput,
    AgentMessage,
    AgentMessageCitation,
    AgentMessagePage,
    AgentToolTraceStep,
    CreateAgentConversationCommand,
    EntityDetail,
    EntityPage,
    FeedPage,
    ReadStatusFilter,
    EntryDetail,
    ListAgentConversationsQuery,
    ListAgentMessagesQuery,
    SavedViewList,
    SearchPage,
    SearchQuery,
    SendAgentMessageCommand,
    SendAgentMessageResponse,
    StoryDetail,
    TopicDetail,
    TopicPage,
    UpdateAgentConversationCommand,
    WorkspaceDetail,
    WorkspaceList,
} from "@cosmos/api-views";
import type { JsonValue } from "@notnotype/nb-workflow";
import type { StructuredContentView } from "../../content/index.js";
import type { HostActionExecutionFence } from "../../workflow/index.js";

export const CONVERSATIONS_HTTP_PORT = Symbol("CONVERSATIONS_HTTP_PORT");

export interface ConversationsHttpPort {
    listConversations(query?: ListAgentConversationsQuery): Promise<AgentConversationList>;
    createConversation(input?: CreateAgentConversationCommand): Promise<AgentConversationDetail>;
    getConversation(conversationId: string): Promise<AgentConversationDetail>;
    updateConversation(
        conversationId: string,
        input: UpdateAgentConversationCommand,
    ): Promise<AgentConversationDetail>;
    deleteConversation(conversationId: string): Promise<AgentConversationCommandAck>;
    listMessages(
        conversationId: string,
        query?: ListAgentMessagesQuery,
    ): Promise<AgentMessagePage>;
    sendMessage(
        conversationId: string,
        input: SendAgentMessageCommand,
        idempotencyKey: string,
    ): Promise<SendAgentMessageResponse>;
    cancelActiveTurn(conversationId: string): Promise<AgentConversationTurn>;
}

export interface ConversationsStorePort {
    listConversations(query?: ListAgentConversationsQuery): Promise<AgentConversationList>;
    createConversation(input?: CreateAgentConversationCommand): Promise<AgentConversationDetail>;
    getConversation(conversationId: string): Promise<AgentConversationDetail>;
    updateConversation(
        conversationId: string,
        input: UpdateAgentConversationCommand,
    ): Promise<AgentConversationDetail>;
    deleteConversation(conversationId: string): Promise<AgentConversationCommandAck>;
    listMessages(
        conversationId: string,
        query?: ListAgentMessagesQuery,
    ): Promise<AgentMessagePage>;
}

export interface ConversationPreparationRecord {
    id: string;
    title: string;
    modelId: string | null;
    recentMessages: readonly Pick<AgentMessage, "role" | "content" | "sequence">[];
}

export interface EnqueueConversationTurnInput {
    conversationId: string;
    turnId: string;
    userMessageId: string;
    content: string;
    autoTitle?: string;
    resolvedModelId: string;
    requestHash: string;
    runId: string;
    idempotencyKey: string;
    definition: {
        key: string;
        version: string;
        manifestHash: string;
    };
    inputSnapshot: JsonValue;
}

export interface RecordConversationStepInput {
    conversationId: string;
    turnId: string;
    currentStepLabel: string | null;
    steps: readonly AgentToolTraceStep[];
    fence: HostActionExecutionFence;
}

export interface FinalizeConversationTurnInput {
    conversationId: string;
    turnId: string;
    content: string;
    citations: readonly AgentMessageCitation[];
    toolTrace: readonly AgentToolTraceStep[];
    provider: string;
    model: string;
    usage?: AgentInvocationOutput["usage"];
    cost?: AgentInvocationOutput["cost"];
    fence: HostActionExecutionFence;
}

export interface ConversationChatStorePort {
    readConversationForTurn(conversationId: string): Promise<ConversationPreparationRecord | null>;
    findTurnByIdempotencyKey(idempotencyKey: string): Promise<{
        conversationId: string;
        requestHash: string;
        response: SendAgentMessageResponse;
    } | null>;
    enqueueTurn(input: EnqueueConversationTurnInput): Promise<SendAgentMessageResponse>;
    cancelActiveTurn(conversationId: string): Promise<AgentConversationTurn>;
    recordStep(input: RecordConversationStepInput): Promise<{ ok: true }>;
    finalizeTurn(input: FinalizeConversationTurnInput): Promise<AgentMessage>;
}

export interface ConversationKnowledgeReaderPort {
    listFeed(input: { limit: number; readStatus?: ReadStatusFilter }): Promise<FeedPage>;
    searchStories(query: SearchQuery): Promise<SearchPage>;
    getStoryDetail(storyId: string): Promise<StoryDetail | null>;
    getEntryDetail(entryId: string): Promise<EntryDetail | null>;
    readEntryStructuredContent(entryRevisionId: string): Promise<StructuredContentView | null>;
    listTopics(limit: number): Promise<TopicPage>;
    getTopicDetail(topicId: string): Promise<TopicDetail | null>;
    listWorkspaces(limit: number): Promise<WorkspaceList>;
    getWorkspaceDetail(workspaceId: string): Promise<WorkspaceDetail | null>;
    listEntities(limit: number): Promise<EntityPage>;
    getEntityDetail(entityId: string): Promise<EntityDetail | null>;
    listSavedViews(): Promise<SavedViewList>;
}
