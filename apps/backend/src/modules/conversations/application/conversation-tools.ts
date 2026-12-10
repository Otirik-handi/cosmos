import { z } from "zod";
import {
    conversationLimits,
    readStatusFilterSchema,
    type AgentInvocationTool,
    type AgentMessageCitation,
    type ContentBlockContract,
} from "@cosmos/api-views";
import type { ConversationKnowledgeReaderPort } from "../ports/conversations-store.port.js";

export const AGENT_CHAT_TOOL_NAMES = [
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

export type AgentChatToolName = (typeof AGENT_CHAT_TOOL_NAMES)[number];

export const AGENT_CHAT_TOOLS: readonly AgentInvocationTool[] = [
    {
        name: "search_stories",
        description: "Search local Cosmos stories by keyword and optional topicId, labelId, or readStatus filter (max 10 results).",
        inputSchema: {
            type: "object",
            properties: {
                query: { type: "string", description: "Search keywords" },
                topicId: { type: "string", description: "Optional topic ID filter" },
                labelId: { type: "string", description: "Optional label ID filter" },
                readStatus: { type: "string", enum: ["unread", "updated", "read", "unread_or_updated"] },
                limit: { type: "integer", minimum: 1, maximum: 10 },
            },
            additionalProperties: false,
        },
    },
    {
        name: "get_story_detail",
        description: "Get full details of a local Story by storyId, including summary, key facts, linked entities, and source entry IDs.",
        inputSchema: {
            type: "object",
            properties: { storyId: { type: "string" } },
            required: ["storyId"],
            additionalProperties: false,
        },
    },
    {
        name: "read_entry_content",
        description: "Read normalized text blocks of a local Entry by entryId (max 6000 chars).",
        inputSchema: {
            type: "object",
            properties: {
                entryId: { type: "string" },
                maxChars: { type: "integer", minimum: 200, maximum: 6000 },
            },
            required: ["entryId"],
            additionalProperties: false,
        },
    },
    {
        name: "list_topics",
        description: "List local Topics with titles, purposes, and member counts (max 20).",
        inputSchema: {
            type: "object",
            properties: { limit: { type: "integer", minimum: 1, maximum: 20 } },
            additionalProperties: false,
        },
    },
    {
        name: "get_topic_detail",
        description: "Get details and member stories of a Topic by topicId.",
        inputSchema: {
            type: "object",
            properties: { topicId: { type: "string" } },
            required: ["topicId"],
            additionalProperties: false,
        },
    },
    {
        name: "list_workspaces",
        description: "List local Workspaces with titles, kinds, freshness, and latest revision headlines (max 20).",
        inputSchema: {
            type: "object",
            properties: { limit: { type: "integer", minimum: 1, maximum: 20 } },
            additionalProperties: false,
        },
    },
    {
        name: "get_workspace_detail",
        description: "Get a Workspace's metadata, bindings, and latest report/custom summary (raw HTML scripts excluded).",
        inputSchema: {
            type: "object",
            properties: { workspaceId: { type: "string" } },
            required: ["workspaceId"],
            additionalProperties: false,
        },
    },
    {
        name: "list_entities",
        description: "List local Entities with names, types, and counts (max 20).",
        inputSchema: {
            type: "object",
            properties: { limit: { type: "integer", minimum: 1, maximum: 20 } },
            additionalProperties: false,
        },
    },
    {
        name: "get_entity_detail",
        description: "Get an Entity's aliases, relations, and linked stories by entityId.",
        inputSchema: {
            type: "object",
            properties: { entityId: { type: "string" } },
            required: ["entityId"],
            additionalProperties: false,
        },
    },
    {
        name: "list_saved_views",
        description: "List user's saved library search views and filter criteria (max 20).",
        inputSchema: {
            type: "object",
            properties: {},
            additionalProperties: false,
        },
    },
];

const searchStoriesArgsSchema = z.object({
    query: z.string().trim().max(300).optional(),
    topicId: z.string().trim().min(1).max(200).optional(),
    labelId: z.string().trim().min(1).max(200).optional(),
    readStatus: readStatusFilterSchema.optional(),
    limit: z.number().int().min(1).max(10).optional(),
}).strict();

const storyIdArgsSchema = z.object({ storyId: z.string().trim().min(1).max(200) }).strict();
const entryContentArgsSchema = z.object({
    entryId: z.string().trim().min(1).max(200),
    maxChars: z.number().int().min(200).max(conversationLimits.maxToolOutputChars).optional(),
}).strict();
const listLimitArgsSchema = z.object({
    limit: z.number().int().min(1).max(20).optional(),
}).strict();
const topicIdArgsSchema = z.object({ topicId: z.string().trim().min(1).max(200) }).strict();
const workspaceIdArgsSchema = z.object({ workspaceId: z.string().trim().min(1).max(200) }).strict();
const entityIdArgsSchema = z.object({ entityId: z.string().trim().min(1).max(200) }).strict();
const emptyArgsSchema = z.object({}).strict();

export interface ExecutedConversationToolResult {
    ok: boolean;
    content: string;
    argumentsSummary: string;
    resultCount: number;
    citations: AgentMessageCitation[];
    errorCode?: string;
}

function invalidArgsResult(toolName: string, argumentsSummary: string): ExecutedConversationToolResult {
    return {
        ok: false,
        content: JSON.stringify({ error: `Invalid ${toolName} arguments.` }),
        argumentsSummary,
        resultCount: 0,
        citations: [],
        errorCode: "invalid_arguments",
    };
}

function summarizeArgs(raw: unknown): string {
    try {
        const text = JSON.stringify(raw ?? {});
        if (!text) return "{}";
        return text.length > 360 ? `${text.slice(0, 357)}...` : text;
    } catch {
        return "{}";
    }
}

function truncateJsonPayload(payload: unknown, limit: number = conversationLimits.maxToolOutputChars): string {
    const text = JSON.stringify(payload);
    if (text.length <= limit) {
        return text;
    }
    return JSON.stringify({
        truncated: true,
        preview: text.slice(0, Math.max(200, limit - 80)),
    });
}

type ContentInline = Extract<ContentBlockContract, { type: "paragraph" }>["data"]["inlines"][number];

function extractInlineText(inline: ContentInline): string {
    return "text" in inline ? inline.text : inline.inlines.map(extractInlineText).join("");
}

function extractBlockText(block: ContentBlockContract): string {
    if (block.type === "paragraph" || block.type === "heading") {
        return block.data.inlines.map(extractInlineText).join("");
    }
    if (block.type === "code" || block.type === "unknown") {
        return block.data.text ?? "";
    }
    if (block.type === "quote") {
        return block.data.blocks.map(extractBlockText).join(" ");
    }
    if (block.type === "list") {
        return block.data.items
            .map((item) => [
                item.inlines.map(extractInlineText).join(""),
                (item.blocks ?? []).map(extractBlockText).join(" "),
            ].join(" "))
            .join("\n");
    }
    if (block.type === "table") {
        return [...block.data.columns, ...block.data.rows.flat()].join(" ");
    }
    return "";
}

function extractReportBlockText(block: { type: string; data: unknown }): string {
    if (block.type === "paragraph") {
        const data = block.data as { inlines: readonly ContentInline[] };
        return data.inlines.map(extractInlineText).join("");
    }
    if (block.type === "code") {
        const data = block.data as { text?: string };
        return data.text ?? "";
    }
    if (block.type === "quote") {
        const data = block.data as { blocks: readonly { type: string; data: unknown }[] };
        return data.blocks.map(extractReportBlockText).join(" ");
    }
    if (block.type === "list") {
        const data = block.data as {
            items: readonly { inlines: readonly ContentInline[]; blocks?: readonly { type: string; data: unknown }[] }[];
        };
        return data.items
            .map((item) => [
                item.inlines.map(extractInlineText).join(""),
                (item.blocks ?? []).map(extractReportBlockText).join(" "),
            ].join(" "))
            .join("\n");
    }
    return "";
}

export async function executeConversationReadOnlyTool(
    reader: ConversationKnowledgeReaderPort,
    toolName: string,
    rawArgs: unknown,
): Promise<ExecutedConversationToolResult> {
    const argsObject = typeof rawArgs === "object" && rawArgs !== null && !Array.isArray(rawArgs) ? rawArgs : {};
    const argumentsSummary = summarizeArgs(argsObject);

    switch (toolName) {
        case "search_stories": {
            const parsed = searchStoriesArgsSchema.safeParse(argsObject);
            if (!parsed.success) return invalidArgsResult(toolName, argumentsSummary);
            const limit = parsed.data.limit ?? 10;
            const queryText = parsed.data.query?.trim() || undefined;
            const page = await reader.searchStories({
                text: queryText,
                topicIds: parsed.data.topicId,
                labelIds: parsed.data.labelId,
                readStatus: parsed.data.readStatus,
                limit,
            });
            const combined: Array<{
                storyId: string;
                entryId: string;
                title: string;
                summary: string | null;
                storyKind: string;
                publishedAt: string | null;
                readState?: { status: string } | null;
            }> = [...page.items];
            if (queryText && !parsed.data.topicId && !parsed.data.labelId && combined.length < limit) {
                const feedPage = await reader.listFeed({
                    limit: 50,
                    readStatus: parsed.data.readStatus,
                });
                const needle = queryText.toLowerCase();
                const seenStoryIds = new Set(combined.map((item) => item.storyId));
                for (const item of feedPage.items) {
                    if (seenStoryIds.has(item.storyId)) continue;
                    const haystack = `${item.title} ${item.summary ?? ""}`.toLowerCase();
                    if (haystack.includes(needle)) {
                        combined.push(item);
                        seenStoryIds.add(item.storyId);
                        if (combined.length >= limit) break;
                    }
                }
            }
            const items = combined.slice(0, limit).map((item) => ({
                storyId: item.storyId,
                entryId: item.entryId,
                title: item.title,
                summary: item.summary,
                kind: item.storyKind,
                publishedAt: item.publishedAt,
                readStatus: item.readState?.status ?? null,
            }));
            return {
                ok: true,
                content: truncateJsonPayload({ totalReturned: items.length, stories: items }),
                argumentsSummary,
                resultCount: items.length,
                citations: items.map((item) => ({
                    targetType: "story",
                    targetId: item.storyId,
                    title: item.title.slice(0, 300),
                    storyId: item.storyId,
                })),
            };
        }

        case "get_story_detail": {
            const parsed = storyIdArgsSchema.safeParse(argsObject);
            if (!parsed.success) return invalidArgsResult(toolName, argumentsSummary);
            const detail = await reader.getStoryDetail(parsed.data.storyId);
            if (!detail) {
                return {
                    ok: true,
                    content: JSON.stringify({ found: false, storyId: parsed.data.storyId }),
                    argumentsSummary,
                    resultCount: 0,
                    citations: [],
                };
            }
            const { story } = detail;
            const entries = detail.entries.slice(0, 10).map((entry) => {
                const rev = entry.revisions.find((r) => r.id === entry.currentRevisionId) ?? entry.revisions[0];
                return {
                    entryId: entry.id,
                    title: rev?.title ?? entry.id,
                    sourceName: entry.sourceName,
                    publishedAt: rev?.publishedAt ?? null,
                    entryRevisionId: entry.currentRevisionId,
                };
            });
            const payload = {
                found: true,
                storyId: story.id,
                title: story.title,
                summary: story.summary,
                kind: story.kind,
                subtype: story.subtype,
                status: story.status,
                keyFacts: (story.keyFacts ?? []).slice(0, 10),
                entities: detail.entities.slice(0, 15).map((item) => ({
                    entityId: item.entityId,
                    name: item.name,
                    type: item.type,
                })),
                entries,
            };
            const citations: AgentMessageCitation[] = [
                { targetType: "story", targetId: story.id, title: story.title.slice(0, 300), storyId: story.id },
                ...detail.entities.slice(0, 10).map((entity) => ({
                    targetType: "entity" as const,
                    targetId: entity.entityId,
                    title: entity.name.slice(0, 300),
                })),
                ...entries.map((entry) => ({
                    targetType: "entry" as const,
                    targetId: entry.entryId,
                    title: entry.title.slice(0, 300),
                    storyId: story.id,
                    entryId: entry.entryId,
                    entryRevisionId: entry.entryRevisionId,
                })),
            ];
            return {
                ok: true,
                content: truncateJsonPayload(payload),
                argumentsSummary,
                resultCount: 1,
                citations,
            };
        }

        case "read_entry_content": {
            const parsed = entryContentArgsSchema.safeParse(argsObject);
            if (!parsed.success) return invalidArgsResult(toolName, argumentsSummary);
            const entry = await reader.getEntryDetail(parsed.data.entryId);
            if (!entry || !entry.currentRevisionId) {
                return {
                    ok: true,
                    content: JSON.stringify({ found: false, entryId: parsed.data.entryId }),
                    argumentsSummary,
                    resultCount: 0,
                    citations: [],
                };
            }
            const rev = entry.revisions.find((r) => r.id === entry.currentRevisionId) ?? entry.revisions[0];
            const entryTitle = (rev?.title ?? entry.id).slice(0, 300);
            const primaryStoryId = entry.relatedStories[0]?.storyId;
            const maxChars = parsed.data.maxChars ?? conversationLimits.maxToolOutputChars;
            const structured = await reader.readEntryStructuredContent(entry.currentRevisionId);
            const blocks: Array<{ blockId: string; text: string }> = [];
            let charCount = 0;
            if (structured?.representation) {
                for (const block of structured.representation.blocks) {
                    const text = extractBlockText(block).trim();
                    if (!text) continue;
                    const remaining = maxChars - charCount;
                    if (remaining <= 0) break;
                    const sliced = text.slice(0, remaining);
                    blocks.push({ blockId: block.id, text: sliced });
                    charCount += sliced.length;
                }
            } else if (structured?.contentText) {
                blocks.push({ blockId: "legacy-text", text: structured.contentText.slice(0, maxChars) });
            }
            const firstBlock = blocks[0];
            const citations: AgentMessageCitation[] = [
                {
                    targetType: "entry",
                    targetId: entry.id,
                    title: entryTitle,
                    ...(primaryStoryId ? { storyId: primaryStoryId } : {}),
                    entryId: entry.id,
                    entryRevisionId: entry.currentRevisionId,
                    ...(structured?.representation?.representationVersion
                        ? { representationVersion: structured.representation.representationVersion }
                        : {}),
                    ...(firstBlock && firstBlock.blockId !== "legacy-text" ? { blockId: firstBlock.blockId } : {}),
                },
                ...(primaryStoryId
                    ? [{ targetType: "story" as const, targetId: primaryStoryId, title: entryTitle, storyId: primaryStoryId }]
                    : []),
            ];
            return {
                ok: true,
                content: truncateJsonPayload(
                    {
                        found: true,
                        entryId: entry.id,
                        storyId: primaryStoryId ?? null,
                        title: entryTitle,
                        entryRevisionId: entry.currentRevisionId,
                        representationVersion: structured?.representation?.representationVersion ?? null,
                        blocks,
                    },
                    maxChars,
                ),
                argumentsSummary,
                resultCount: blocks.length,
                citations,
            };
        }

        case "list_topics": {
            const parsed = listLimitArgsSchema.safeParse(argsObject);
            if (!parsed.success) return invalidArgsResult(toolName, argumentsSummary);
            const limit = parsed.data.limit ?? 20;
            const page = await reader.listTopics(limit);
            const items = page.items.slice(0, limit).map((item) => ({
                topicId: item.id,
                title: item.title,
                purpose: item.purpose,
                scope: item.scope,
                storyCount: item.memberCount,
                updatedAt: item.updatedAt,
            }));
            return {
                ok: true,
                content: truncateJsonPayload({ totalReturned: items.length, topics: items }),
                argumentsSummary,
                resultCount: items.length,
                citations: items.map((item) => ({
                    targetType: "topic",
                    targetId: item.topicId,
                    title: item.title.slice(0, 300),
                })),
            };
        }

        case "get_topic_detail": {
            const parsed = topicIdArgsSchema.safeParse(argsObject);
            if (!parsed.success) return invalidArgsResult(toolName, argumentsSummary);
            const detail = await reader.getTopicDetail(parsed.data.topicId);
            if (!detail) {
                return {
                    ok: true,
                    content: JSON.stringify({ found: false, topicId: parsed.data.topicId }),
                    argumentsSummary,
                    resultCount: 0,
                    citations: [],
                };
            }
            const members = detail.members.slice(0, 20).map((member) => ({
                storyId: member.storyId,
                title: member.title ?? member.storyId,
                role: member.role,
            }));
            return {
                ok: true,
                content: truncateJsonPayload({
                    found: true,
                    topicId: detail.topic.id,
                    title: detail.topic.title,
                    purpose: detail.topic.purpose,
                    scope: detail.topic.scope,
                    members,
                }),
                argumentsSummary,
                resultCount: members.length,
                citations: [
                    { targetType: "topic", targetId: detail.topic.id, title: detail.topic.title.slice(0, 300) },
                    ...members.map((member) => ({
                        targetType: "story" as const,
                        targetId: member.storyId,
                        title: member.title.slice(0, 300),
                        storyId: member.storyId,
                    })),
                ],
            };
        }

        case "list_workspaces": {
            const parsed = listLimitArgsSchema.safeParse(argsObject);
            if (!parsed.success) return invalidArgsResult(toolName, argumentsSummary);
            const limit = parsed.data.limit ?? 20;
            const list = await reader.listWorkspaces(limit);
            const items = list.items.slice(0, limit).map((item) => ({
                workspaceId: item.id,
                title: item.title,
                description: item.description,
                kind: item.kind,
                freshness: item.freshness,
                latestHeadline: item.latestRevision?.headline ?? null,
                updatedAt: item.updatedAt,
            }));
            return {
                ok: true,
                content: truncateJsonPayload({ totalReturned: items.length, workspaces: items }),
                argumentsSummary,
                resultCount: items.length,
                citations: items.map((item) => ({
                    targetType: "workspace",
                    targetId: item.workspaceId,
                    title: item.title.slice(0, 300),
                })),
            };
        }

        case "get_workspace_detail": {
            const parsed = workspaceIdArgsSchema.safeParse(argsObject);
            if (!parsed.success) return invalidArgsResult(toolName, argumentsSummary);
            const detail = await reader.getWorkspaceDetail(parsed.data.workspaceId);
            if (!detail) {
                return {
                    ok: true,
                    content: JSON.stringify({ found: false, workspaceId: parsed.data.workspaceId }),
                    argumentsSummary,
                    resultCount: 0,
                    citations: [],
                };
            }
            const currentRevision = detail.currentRevision
                ? {
                    revision: detail.currentRevision.revision,
                    renderMode: detail.currentRevision.renderMode,
                    headline: detail.currentRevision.headline,
                    // Exclude raw custom HTML/scripts from LLM context to prevent script/prompt bloat.
                    customSummary: detail.currentRevision.customPage?.summary ?? null,
                    sections: detail.currentRevision.sections.slice(0, 8).map((section) => ({
                        heading: section.heading,
                        kind: section.kind,
                        text: section.blocks.map((block) => extractReportBlockText(block)).join("\n").slice(0, 800),
                    })),
                }
                : null;
            return {
                ok: true,
                content: truncateJsonPayload({
                    found: true,
                    workspaceId: detail.id,
                    title: detail.title,
                    description: detail.description,
                    kind: detail.kind,
                    freshness: detail.freshness,
                    bindings: detail.bindings.slice(0, 20).map((b) => ({
                        targetType: b.targetType,
                        targetId: b.targetId,
                        title: b.targetTitle,
                    })),
                    currentRevision,
                }),
                argumentsSummary,
                resultCount: 1,
                citations: [{ targetType: "workspace", targetId: detail.id, title: detail.title.slice(0, 300) }],
            };
        }

        case "list_entities": {
            const parsed = listLimitArgsSchema.safeParse(argsObject);
            if (!parsed.success) return invalidArgsResult(toolName, argumentsSummary);
            const limit = parsed.data.limit ?? 20;
            const page = await reader.listEntities(limit);
            const items = page.items.slice(0, limit).map((item) => ({
                entityId: item.id,
                name: item.name,
                type: item.type,
                storyCount: item.storyCount,
                relationCount: item.relationCount,
            }));
            return {
                ok: true,
                content: truncateJsonPayload({ totalReturned: items.length, entities: items }),
                argumentsSummary,
                resultCount: items.length,
                citations: items.map((item) => ({
                    targetType: "entity",
                    targetId: item.entityId,
                    title: item.name.slice(0, 300),
                })),
            };
        }

        case "get_entity_detail": {
            const parsed = entityIdArgsSchema.safeParse(argsObject);
            if (!parsed.success) return invalidArgsResult(toolName, argumentsSummary);
            const detail = await reader.getEntityDetail(parsed.data.entityId);
            if (!detail) {
                return {
                    ok: true,
                    content: JSON.stringify({ found: false, entityId: parsed.data.entityId }),
                    argumentsSummary,
                    resultCount: 0,
                    citations: [],
                };
            }
            const linkedStories = detail.stories.slice(0, 20).map((s) => ({
                storyId: s.storyId,
                title: s.title ?? s.storyId,
            }));
            return {
                ok: true,
                content: truncateJsonPayload({
                    found: true,
                    entityId: detail.entity.id,
                    name: detail.entity.name,
                    type: detail.entity.type,
                    aliases: detail.aliases.slice(0, 20),
                    stories: linkedStories,
                    relations: detail.relations.slice(0, 20).map((rel) => ({
                        fromEntityId: rel.fromEntityId,
                        toEntityId: rel.toEntityId,
                        relationType: rel.relationType,
                    })),
                }),
                argumentsSummary,
                resultCount: 1,
                citations: [{ targetType: "entity", targetId: detail.entity.id, title: detail.entity.name.slice(0, 300) }],
            };
        }

        case "list_saved_views": {
            const parsed = emptyArgsSchema.safeParse(argsObject);
            if (!parsed.success) return invalidArgsResult(toolName, argumentsSummary);
            const list = await reader.listSavedViews();
            const items = list.items.slice(0, 20).map((view) => ({
                id: view.id,
                name: view.name,
                text: view.text,
                sourceId: view.sourceId,
                labelIds: view.labelIds,
                topicIds: view.topicIds,
                readStatus: view.readStatus ?? null,
            }));
            return {
                ok: true,
                content: truncateJsonPayload({ totalReturned: items.length, savedViews: items }),
                argumentsSummary,
                resultCount: items.length,
                citations: [],
            };
        }

        default:
            return {
                ok: false,
                content: JSON.stringify({ error: `Unknown read-only tool: ${toolName}` }),
                argumentsSummary,
                resultCount: 0,
                citations: [],
                errorCode: "unknown_tool",
            };
    }
}
