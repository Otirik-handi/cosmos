import type {
    ConversationKnowledgeReaderPort,
} from "../ports/conversations-store.port.js";
import type { ContentQuery, PrismaSearchAdapter } from "../../content/index.js";
import type { PrismaEntitiesAdapter } from "../../entities/index.js";
import type { PrismaSavedViewsAdapter } from "../../organize/index.js";
import type { PrismaStoryReadAdapter } from "../../story/index.js";
import type { PrismaTopicsAdapter } from "../../topics/index.js";
import type { WorkspacesStorePort } from "../../workspaces/index.js";

const AGENT_STRUCTURED_CONTENT_AUTHORITY = {
    allowedProfiles: ["structured-content"] as const,
};

export interface ConversationKnowledgeReaderDeps {
    contentSearch: Pick<PrismaSearchAdapter, "search" | "feed" | "entry">;
    contentQuery: Pick<ContentQuery, "structuredContent">;
    stories: Pick<PrismaStoryReadAdapter, "story">;
    topics: Pick<PrismaTopicsAdapter, "listTopics" | "topic">;
    entities: Pick<PrismaEntitiesAdapter, "listEntities" | "entity">;
    savedViews: Pick<PrismaSavedViewsAdapter, "listSavedViews">;
    workspaces: Pick<WorkspacesStorePort, "listWorkspaces" | "getWorkspace">;
}

export function createConversationKnowledgeReader(
    deps: ConversationKnowledgeReaderDeps,
): ConversationKnowledgeReaderPort {
    return {
        listFeed: (input) => deps.contentSearch.feed(input),
        searchStories: (query) => deps.contentSearch.search(query),
        getStoryDetail: (storyId) => deps.stories.story(storyId),
        getEntryDetail: (entryId) => deps.contentSearch.entry(entryId),
        readEntryStructuredContent: (entryRevisionId) =>
            deps.contentQuery.structuredContent(
                { entryRevisionId },
                AGENT_STRUCTURED_CONTENT_AUTHORITY,
            ),
        listTopics: (limit) => deps.topics.listTopics({ limit }),
        getTopicDetail: (topicId) => deps.topics.topic(topicId),
        listWorkspaces: (limit) => deps.workspaces.listWorkspaces({ limit }),
        getWorkspaceDetail: async (workspaceId) => {
            try {
                return await deps.workspaces.getWorkspace(workspaceId);
            } catch (error) {
                if (error instanceof Error && "code" in error && error.code === "not_found") {
                    return null;
                }
                throw error;
            }
        },
        listEntities: (limit) => deps.entities.listEntities({ limit }),
        getEntityDetail: (entityId) => deps.entities.entity(entityId),
        listSavedViews: () => deps.savedViews.listSavedViews(),
    };
}
