import {
    agentInvocationOutputSchema,
    conversationLimits,
    type AgentInvocationMessage,
    type AgentInvocationOutput,
    type AgentMessageCitation,
    type AgentToolTraceStep,
} from "@cosmos/api-views";
import type { JsonValue, WorkflowDefinition } from "@notnotype/nb-workflow";
import { ActionExecutionError } from "../../workflow/index.js";
import { executeConversationToolOutputSchema } from "./conversation-chat-actions.js";
import { agentChatWorkflowInputSchema } from "./conversation-preparation.js";
import { AGENT_CHAT_TOOLS } from "./conversation-tools.js";

export const AGENT_CHAT_WORKFLOW_MANIFEST_HASH = "builtin:cosmos.agent-chat@1";

export const AGENT_CHAT_WORKFLOW_ERROR_MESSAGES = {
    budget_exhausted: "Conversation output budget exhausted.",
    malformed_payload: "Conversation response data invalid.",
} as const;

const INLINE_CITATION_REGEX = /\[cite:(story|entry|topic|workspace|entity):([a-zA-Z0-9_.:-]+)\]/g;

const TOOL_PROGRESS_LABELS: Record<string, string> = {
    search_stories: "正在搜索本地信息库…",
    get_story_detail: "正在读取 Story 详情…",
    read_entry_content: "正在阅读来源正文…",
    list_topics: "正在查看话题列表…",
    get_topic_detail: "正在读取话题成员…",
    list_workspaces: "正在查看工作区列表…",
    get_workspace_detail: "正在读取工作区摘要…",
    list_entities: "正在查看 Entity 列表…",
    get_entity_detail: "正在读取 Entity 关系…",
    list_saved_views: "正在查看已保存视图…",
};

const DETAIL_TOOL_NAMES = new Set([
    "get_story_detail",
    "read_entry_content",
    "get_topic_detail",
    "get_workspace_detail",
    "get_entity_detail",
]);

function toJson(value: unknown): JsonValue {
    return JSON.parse(JSON.stringify(value)) as JsonValue;
}

function malformed(): ActionExecutionError {
    return new ActionExecutionError(
        "malformed_payload",
        AGENT_CHAT_WORKFLOW_ERROR_MESSAGES.malformed_payload,
        false,
    );
}

function citationKey(citation: Pick<AgentMessageCitation, "targetType" | "targetId">): string {
    return `${citation.targetType}:${citation.targetId}`;
}

export function extractAndVerifyCitations(
    rawContent: string,
    allowlist: ReadonlyMap<string, AgentMessageCitation>,
    preferredFallback: readonly AgentMessageCitation[],
): { content: string; citations: AgentMessageCitation[] } {
    const explicit: AgentMessageCitation[] = [];
    const seenExplicit = new Set<string>();

    const cleanedContent = rawContent
        .replace(INLINE_CITATION_REGEX, (_full, targetType: string, targetId: string) => {
            const key = `${targetType}:${targetId}`;
            const verified = allowlist.get(key);
            if (verified && !seenExplicit.has(key)) {
                seenExplicit.add(key);
                explicit.push(verified);
            }
            return "";
        })
        .replace(/[ \t]{2,}/g, " ")
        .replace(/\n{3,}/g, "\n\n")
        .trim();

    if (explicit.length > 0) {
        return {
            content: cleanedContent,
            citations: explicit.slice(0, conversationLimits.maxCitationsPerMessage),
        };
    }

    const fallback: AgentMessageCitation[] = [];
    const seenFallback = new Set<string>();
    for (const candidate of preferredFallback) {
        const key = citationKey(candidate);
        const verified = allowlist.get(key);
        if (!verified || seenFallback.has(key)) continue;
        seenFallback.add(key);
        fallback.push(verified);
        if (fallback.length >= conversationLimits.maxCitationsPerMessage) break;
    }

    return {
        content: cleanedContent,
        citations: fallback,
    };
}

function accumulateUsage(
    current: AgentInvocationOutput["usage"] | undefined,
    next: AgentInvocationOutput["usage"],
): AgentInvocationOutput["usage"] {
    if (!current) {
        return { ...next };
    }
    const cacheWriteTokens =
        current.cacheWriteTokens !== undefined || next.cacheWriteTokens !== undefined
            ? (current.cacheWriteTokens ?? 0) + (next.cacheWriteTokens ?? 0)
            : undefined;
    const cacheReadTokens =
        current.cacheReadTokens !== undefined || next.cacheReadTokens !== undefined
            ? (current.cacheReadTokens ?? 0) + (next.cacheReadTokens ?? 0)
            : undefined;
    return {
        inputTokens: current.inputTokens + next.inputTokens,
        outputTokens: current.outputTokens + next.outputTokens,
        ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }),
        ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
        totalTokens: current.totalTokens + next.totalTokens,
    };
}

function accumulateCost(
    state: { cost?: AgentInvocationOutput["cost"]; compatible: boolean },
    next: AgentInvocationOutput["cost"] | undefined,
): void {
    if (!state.compatible) return;
    if (!next) {
        state.compatible = false;
        state.cost = undefined;
        return;
    }
    if (!state.cost) {
        state.cost = { ...next };
        return;
    }
    if (state.cost.currency !== next.currency) {
        state.compatible = false;
        state.cost = undefined;
        return;
    }
    const cacheWrite =
        state.cost.cacheWrite !== undefined || next.cacheWrite !== undefined
            ? (state.cost.cacheWrite ?? 0) + (next.cacheWrite ?? 0)
            : undefined;
    const cacheRead =
        state.cost.cacheRead !== undefined || next.cacheRead !== undefined
            ? (state.cost.cacheRead ?? 0) + (next.cacheRead ?? 0)
            : undefined;
    state.cost = {
        input: state.cost.input + next.input,
        output: state.cost.output + next.output,
        ...(cacheWrite === undefined ? {} : { cacheWrite }),
        ...(cacheRead === undefined ? {} : { cacheRead }),
        total: state.cost.total + next.total,
        currency: state.cost.currency,
    };
}

export function createAgentChatWorkflowDefinition(): WorkflowDefinition<JsonValue, JsonValue> & {
    inputSchema: typeof agentChatWorkflowInputSchema;
    requiredActionRefs: readonly string[];
    kind: "knowledge";
} {
    return {
        key: "cosmos.agent-chat",
        version: "1",
        manifestHash: AGENT_CHAT_WORKFLOW_MANIFEST_HASH,
        kind: "knowledge",
        requires: {
            durability: "durable",
            processRestart: true,
            concurrentExecution: true,
            multiWorker: true,
            leases: true,
            externalReceipts: true,
            valueReferences: true,
        },
        inputSchema: agentChatWorkflowInputSchema,
        requiredActionRefs: [
            "agent.invoke@2",
            "agent-chat.record-step@1",
            "agent-chat.execute-tool@1",
            "agent-chat.finalize-turn@1",
        ],
        run: (workflow, raw) =>
            runAgentChatWorkflow(raw, (ref, input, options) => workflow.callAction(ref, input, options)),
    };
}

export async function runAgentChatWorkflow(
    raw: unknown,
    callAction: (ref: string, input: JsonValue, options: { key: string }) => Promise<JsonValue>,
): Promise<JsonValue> {
    const snapshot = agentChatWorkflowInputSchema.parse(raw);
    const messages: AgentInvocationMessage[] = snapshot.messages.map((message) => ({ ...message }));
    const steps: AgentToolTraceStep[] = [];
    const allowlist = new Map<string, AgentMessageCitation>();
    const detailCitations: AgentMessageCitation[] = [];
    const listCitations: AgentMessageCitation[] = [];

    let totalToolCalls = 0;
    let totalToolContextChars = 0;
    let totalUsage: AgentInvocationOutput["usage"] | undefined;
    const costState: { cost?: AgentInvocationOutput["cost"]; compatible: boolean } = { compatible: true };
    let lastProvider = "";
    let lastModel = "";
    let stepRecordSeq = 0;

    const recordProgress = async (currentStepLabel: string | null) => {
        stepRecordSeq += 1;
        await callAction(
            "agent-chat.record-step@1",
            toJson({
                conversationId: snapshot.conversationId,
                turnId: snapshot.turnId,
                currentStepLabel,
                steps,
            }),
            { key: `agent.chat.step.${stepRecordSeq}` },
        );
    };

    const invokeModel = async (roundKey: string, allowTools: boolean): Promise<AgentInvocationOutput> => {
        const rawOutput = await callAction(
            "agent.invoke@2",
            toJson({
                modelId: snapshot.resolvedModelId,
                messages,
                budget: {
                    ...snapshot.budget,
                    maxToolCalls: allowTools ? conversationLimits.maxToolCallsPerRound : 0,
                },
                tools: allowTools ? AGENT_CHAT_TOOLS : [],
            }),
            { key: roundKey },
        );
        const parsed = agentInvocationOutputSchema.safeParse(rawOutput);
        if (!parsed.success) {
            throw malformed();
        }
        const output = parsed.data;
        totalUsage = accumulateUsage(totalUsage, output.usage);
        accumulateCost(costState, output.cost);
        lastProvider = output.provider;
        lastModel = output.model;
        return output;
    };

    let finalRawContent: string | null = null;

    for (let round = 0; round < conversationLimits.maxToolRounds; round += 1) {
        const canUseTools =
            totalToolCalls < conversationLimits.maxTotalToolCallsPerTurn
            && totalToolContextChars < conversationLimits.maxTotalToolContextChars;

        await recordProgress(round === 0 ? "正在理解问题并规划检索…" : "正在综合检索结果…");
        const output = await invokeModel(`agent.chat.invoke.${round + 1}`, canUseTools);

        if (output.finishReason === "cancelled") {
            throw new ActionExecutionError("cancelled", "Conversation turn was cancelled.", false);
        }

        if (output.finishReason === "tool_call" && output.toolCalls.length > 0 && canUseTools) {
            const remainingBudget = conversationLimits.maxTotalToolCallsPerTurn - totalToolCalls;
            const selectedCalls = output.toolCalls
                .slice(0, Math.min(conversationLimits.maxToolCallsPerRound, remainingBudget))
                .map((call, idx) => ({
                    ...call,
                    id: call.id ?? `call_r${round + 1}_${idx + 1}`,
                }));

            messages.push({
                role: "assistant",
                content: output.content,
                toolCalls: selectedCalls,
            });

            for (const call of selectedCalls) {
                totalToolCalls += 1;
                const stepIndex = steps.length;
                const label = TOOL_PROGRESS_LABELS[call.name] ?? `正在执行检索工具 ${call.name}…`;
                const stepEntry: AgentToolTraceStep = {
                    stepIndex,
                    toolName: call.name,
                    argumentsSummary: JSON.stringify(call.arguments ?? {}).slice(0, 360),
                    status: "running",
                };
                steps.push(stepEntry);
                await recordProgress(label);

                const rawToolOutput = await callAction(
                    "agent-chat.execute-tool@1",
                    toJson({
                        toolName: call.name,
                        arguments: call.arguments,
                    }),
                    { key: `agent.chat.tool.${totalToolCalls}` },
                );
                const toolResult = executeConversationToolOutputSchema.parse(rawToolOutput);

                steps[stepIndex] = {
                    stepIndex,
                    toolName: call.name,
                    argumentsSummary: toolResult.argumentsSummary,
                    status: toolResult.ok ? "succeeded" : "failed",
                    resultCount: toolResult.resultCount,
                    durationMs: toolResult.durationMs,
                    ...(toolResult.errorCode ? { errorCode: toolResult.errorCode } : {}),
                };

                for (const citation of toolResult.citations) {
                    const key = citationKey(citation);
                    const existing = allowlist.get(key);
                    // Prefer richer citation metadata (e.g., entryRevisionId / blockId) if fetched later.
                    if (!existing || (!existing.blockId && citation.blockId)) {
                        allowlist.set(key, citation);
                    }
                    if (DETAIL_TOOL_NAMES.has(call.name)) {
                        detailCitations.push(citation);
                    } else {
                        listCitations.push(citation);
                    }
                }

                await recordProgress(`已完成 ${call.name}（命中 ${toolResult.resultCount} 条）`);

                const remainingChars = Math.max(0, conversationLimits.maxTotalToolContextChars - totalToolContextChars);
                const boundedContent = remainingChars > 0
                    ? toolResult.content.slice(0, remainingChars)
                    : JSON.stringify({ truncated: true, reason: "turn_tool_context_budget_reached" });
                totalToolContextChars += boundedContent.length;

                messages.push({
                    role: "tool",
                    name: call.name,
                    toolCallId: call.id,
                    content: boundedContent,
                });
            }
            continue;
        }

        if (output.finishReason === "length" && output.content.trim().length === 0) {
            throw new ActionExecutionError(
                "budget_exhausted",
                AGENT_CHAT_WORKFLOW_ERROR_MESSAGES.budget_exhausted,
                false,
            );
        }

        finalRawContent = output.content;
        break;
    }

    if (finalRawContent === null) {
        await recordProgress("已达检索步数上限，正在整理最终回答…");
        messages.push({
            role: "user",
            content: "Tool call budget reached. Provide your best concise final answer using only the evidence already gathered above.",
        });
        const finalOutput = await invokeModel("agent.chat.invoke.final", false);
        if (finalOutput.finishReason === "cancelled") {
            throw new ActionExecutionError("cancelled", "Conversation turn was cancelled.", false);
        }
        if (finalOutput.finishReason === "length" && finalOutput.content.trim().length === 0) {
            throw new ActionExecutionError(
                "budget_exhausted",
                AGENT_CHAT_WORKFLOW_ERROR_MESSAGES.budget_exhausted,
                false,
            );
        }
        finalRawContent = finalOutput.content;
    }

    const { content, citations } = extractAndVerifyCitations(
        finalRawContent,
        allowlist,
        [...detailCitations, ...listCitations],
    );

    if (content.length === 0) {
        throw malformed();
    }

    return callAction(
        "agent-chat.finalize-turn@1",
        toJson({
            conversationId: snapshot.conversationId,
            turnId: snapshot.turnId,
            content,
            citations,
            toolTrace: steps,
            provider: lastProvider,
            model: lastModel,
            ...(totalUsage ? { usage: totalUsage } : {}),
            ...(costState.cost ? { cost: costState.cost } : {}),
        }),
        { key: "agent.chat.finalize" },
    );
}
