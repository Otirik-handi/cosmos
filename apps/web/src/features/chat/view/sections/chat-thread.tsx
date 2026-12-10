"use client";

import Link from "next/link";
import { Send, Square } from "lucide-react";
import { useState } from "react";
import {
    conversationLimits,
    type AgentConversationDetail,
    type AgentMessage,
    type AgentToolTraceStep,
} from "@cosmos/api-views";

import {
    chatCitationTypeLabel,
    chatErrorMessage,
    chatToolLabel,
    citationHref,
    formatChatCost,
    isChatTurnActive,
    shouldShowTerminalTurnBanner,
    splitChatMessageBlocks,
} from "@/features/chat/model/chat-helpers";
import type { ChatModelOption } from "@/features/chat/viewmodel/use-chat-workspace";
import { messages } from "@/shared/copy/messages";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Textarea } from "@/shared/ui/textarea";

const copy = messages.chat;

export type ChatThreadProps = {
    conversation: AgentConversationDetail | null;
    loading: boolean;
    notFound: boolean;
    error: string | null;
    modelOptions: readonly ChatModelOption[];
    selectedModelId: string | null;
    defaultModelName: string | null;
    updatingModel: boolean;
    sending: boolean;
    cancelling: boolean;
    onModelChange: (modelId: string | null) => Promise<boolean> | void;
    onSendMessage: (content: string) => Promise<boolean>;
    onCancelTurn: () => Promise<void> | void;
    onRetry?: () => void;
    onBackToChat?: () => void;
};

function MessageBlocks({ content }: { content: string }) {
    const blocks = splitChatMessageBlocks(content);
    if (blocks.length === 0) {
        return <p className="text-[13px] leading-6 whitespace-pre-wrap">{content}</p>;
    }
    return (
        <div className="space-y-2 text-[13px] leading-6">
            {blocks.map((block, index) =>
                block.type === "code" ? (
                    <pre
                        className="overflow-x-auto rounded-[var(--radius-control)] border border-border bg-muted/60 p-3 font-mono text-[12px] leading-5"
                        key={index}
                    >
                        <code>{block.code}</code>
                    </pre>
                ) : (
                    <p className="whitespace-pre-wrap" key={index}>
                        {block.text}
                    </p>
                ),
            )}
        </div>
    );
}

function ToolTraceList({ steps }: { steps: readonly AgentToolTraceStep[] }) {
    if (steps.length === 0) {
        return null;
    }
    return (
        <details
            className="mt-3 rounded-[var(--radius-control)] border border-border bg-muted/30 px-3 py-2 text-[12px]"
            data-testid="chat-tool-trace"
        >
            <summary className="cursor-pointer font-medium text-muted-foreground select-none">
                {copy.thread.toolTraceSummary(steps.length)}
            </summary>
            <ul className="mt-2 space-y-1.5 border-t border-border pt-2">
                {steps.map((step) => (
                    <li
                        className="flex flex-wrap items-center justify-between gap-2 text-[12px]"
                        key={`${step.stepIndex}-${step.toolName}`}
                    >
                        <div className="min-w-0 flex-1">
                            <span className="font-medium">{chatToolLabel(step.toolName)}</span>
                            {step.argumentsSummary && (
                                <span className="ml-2 text-muted-foreground">
                                    {step.argumentsSummary}
                                </span>
                            )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                            {step.resultCount !== undefined && (
                                <span className="text-muted-foreground">
                                    {copy.thread.toolStepResultCount(step.resultCount)}
                                </span>
                            )}
                            {step.durationMs !== undefined && (
                                <span className="text-muted-foreground">
                                    {copy.thread.toolStepDuration(step.durationMs)}
                                </span>
                            )}
                            <Badge
                                variant={step.status === "failed" ? "destructive" : "outline"}
                            >
                                {copy.thread.toolStepStatus[step.status]}
                            </Badge>
                        </div>
                    </li>
                ))}
            </ul>
        </details>
    );
}

function MessageItem({ message }: { message: AgentMessage }) {
    const isUser = message.role === "user";
    const costText = formatChatCost(message.cost);

    if (isUser) {
        return (
            <article
                className="ml-auto max-w-[85%] rounded-[var(--radius-card)] bg-primary/10 px-4 py-3 text-foreground"
                data-testid="chat-message-user"
            >
                <div className="mb-1 text-[11px] font-medium text-primary">
                    {copy.thread.userLabel}
                </div>
                <MessageBlocks content={message.content} />
            </article>
        );
    }

    return (
        <article
            className="mr-auto w-full rounded-[var(--radius-card)] border border-border bg-card px-4 py-3 shadow-[var(--elevation-card)]"
            data-testid="chat-message-assistant"
        >
            <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">
                {copy.thread.assistantLabel}
            </div>
            <MessageBlocks content={message.content} />

            <ToolTraceList steps={message.toolTrace} />

            {message.citations.length > 0 && (
                <div className="mt-3 space-y-1.5 border-t border-border pt-2.5" data-testid="chat-citations">
                    <div className="text-[11px] font-medium text-muted-foreground">
                        {copy.thread.citationsHeading}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                        {message.citations.map((citation, index) => (
                            <Link
                                className="inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-border bg-muted/40 px-2 py-1 text-[12px] transition-colors hover:border-primary/40 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                                href={citationHref(citation)}
                                key={`${citation.targetType}:${citation.targetId}:${citation.blockId ?? ""}:${index}`}
                            >
                                <Badge variant="secondary">
                                    {chatCitationTypeLabel(citation.targetType)}
                                </Badge>
                                <span className="max-w-[240px] truncate">{citation.title}</span>
                            </Link>
                        ))}
                    </div>
                </div>
            )}

            {(message.provider || message.model || message.usage || costText) && (
                <footer className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-2 text-[11px] text-muted-foreground">
                    {message.provider && message.model && (
                        <span>{copy.thread.modelMeta(message.provider, message.model)}</span>
                    )}
                    {message.usage && (
                        <span>{copy.thread.usageLabel(message.usage.totalTokens)}</span>
                    )}
                    {costText && <span>{costText}</span>}
                </footer>
            )}
        </article>
    );
}

export function ChatThread({
    conversation,
    loading,
    notFound,
    error,
    modelOptions,
    selectedModelId,
    defaultModelName,
    updatingModel,
    sending,
    cancelling,
    onModelChange,
    onSendMessage,
    onCancelTurn,
    onRetry,
    onBackToChat,
}: ChatThreadProps) {
    const [draft, setDraft] = useState("");

    const activeTurn = conversation?.activeTurn ?? null;
    const isTurnActive = isChatTurnActive(activeTurn);
    const latestTurn = conversation?.latestTurn ?? null;
    const showTerminalTurn = !isTurnActive && shouldShowTerminalTurnBanner(latestTurn);
    const totalCostText = formatChatCost(conversation?.totalCost);

    const submitDraft = async () => {
        const trimmed = draft.trim();
        if (!trimmed || isTurnActive || sending) return;
        const ok = await onSendMessage(trimmed);
        if (ok) {
            setDraft("");
        }
    };

    const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void submitDraft();
        }
    };

    const handleFormSubmit = (event: React.FormEvent) => {
        event.preventDefault();
        void submitDraft();
    };

    if (notFound) {
        return (
            <section className="flex min-h-[460px] flex-col items-center justify-center gap-3 rounded-[var(--radius-card)] border border-dashed border-border bg-card p-6 text-center">
                <p className="text-[13px] font-medium">{copy.thread.notFound}</p>
                {onBackToChat && (
                    <Button onClick={onBackToChat} size="sm" type="button" variant="outline">
                        {copy.thread.backToChat}
                    </Button>
                )}
            </section>
        );
    }

    return (
        <section className="flex min-h-[560px] min-w-0 flex-col rounded-[var(--radius-card)] border border-border bg-card shadow-[var(--elevation-card)]">
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
                <div className="min-w-0 flex-1">
                    <h2 className="truncate text-[15px] font-semibold">
                        {conversation ? conversation.title : copy.header.newSessionTitle}
                    </h2>
                    {conversation && (conversation.totalTokens > 0 || totalCostText) && (
                        <div className="mt-0.5 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-muted-foreground">
                            <span>
                                {copy.header.totalTokensLabel}: {conversation.totalTokens}
                            </span>
                            {totalCostText && (
                                <span>
                                    {copy.header.totalCostLabel}: {totalCostText}
                                </span>
                            )}
                        </div>
                    )}
                </div>

                <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
                    <span>{copy.header.modelLabel}</span>
                    <select
                        aria-label={copy.header.modelLabel}
                        className="h-8 max-w-[220px] rounded-[var(--radius-control)] border border-input bg-background px-2 text-[12px] text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
                        data-testid="chat-model-select"
                        disabled={updatingModel || isTurnActive}
                        onChange={(event) => {
                            const value = event.target.value;
                            void onModelChange(value === "" ? null : value);
                        }}
                        value={selectedModelId ?? ""}
                    >
                        <option value="">
                            {defaultModelName
                                ? copy.header.systemDefaultWithName(defaultModelName)
                                : copy.header.systemDefaultModel}
                        </option>
                        {modelOptions.map(({ model, provider }) => (
                            <option key={model.id} value={model.id}>
                                {`${provider.name} / ${model.name}`}
                            </option>
                        ))}
                    </select>
                </label>
            </header>

            {error && (
                <div
                    className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/10 p-3 text-[13px] text-destructive"
                    role="alert"
                >
                    <span>{error}</span>
                    {onRetry && (
                        <Button onClick={onRetry} size="xs" type="button" variant="outline">
                            {copy.errors.retry}
                        </Button>
                    )}
                </div>
            )}

            <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
                {loading && !conversation ? (
                    <p className="py-10 text-center text-[13px] text-muted-foreground" role="status">
                        {copy.thread.loading}
                    </p>
                ) : !conversation || (conversation.messages.length === 0 && !isTurnActive && !showTerminalTurn) ? (
                    <div className="rounded-[var(--radius-card)] border border-dashed border-border px-4 py-12 text-center">
                        <p className="text-[14px] font-medium">{copy.thread.emptyTitle}</p>
                        <p className="mx-auto mt-1.5 max-w-md text-[12px] leading-5 text-muted-foreground">
                            {copy.thread.emptyDescription}
                        </p>
                    </div>
                ) : (
                    conversation.messages.map((message) => (
                        <MessageItem key={message.id} message={message} />
                    ))
                )}

                {isTurnActive && activeTurn && (
                    <div
                        className="rounded-[var(--radius-card)] border border-border bg-muted/40 p-3 text-[13px]"
                        data-testid="chat-active-turn"
                        role="status"
                    >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0 flex-1 space-y-1">
                                <div className="font-medium">
                                    {activeTurn.status === "queued"
                                        ? copy.turn.queued
                                        : copy.turn.running}
                                </div>
                                {activeTurn.currentStepLabel && (
                                    <div className="text-[12px] text-muted-foreground">
                                        {activeTurn.currentStepLabel}
                                    </div>
                                )}
                            </div>
                            <Button
                                data-testid="chat-cancel-button"
                                disabled={cancelling}
                                onClick={() => void onCancelTurn()}
                                size="sm"
                                type="button"
                                variant="outline"
                            >
                                <Square data-icon="inline-start" />
                                {cancelling ? copy.turn.cancelling : copy.turn.cancel}
                            </Button>
                        </div>
                        {activeTurn.steps.length > 0 && (
                            <ul className="mt-2 space-y-1 border-t border-border pt-2 text-[12px]">
                                {activeTurn.steps.map((step) => (
                                    <li
                                        className="flex items-center justify-between gap-2"
                                        key={`${step.stepIndex}-${step.toolName}`}
                                    >
                                        <span>{chatToolLabel(step.toolName)}</span>
                                        <Badge
                                            variant={
                                                step.status === "failed" ? "destructive" : "outline"
                                            }
                                        >
                                            {copy.thread.toolStepStatus[step.status]}
                                        </Badge>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                )}

                {showTerminalTurn && latestTurn?.status === "failed" && (
                    <div
                        className="rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/10 p-3 text-[13px] text-destructive"
                        data-testid="chat-turn-failed"
                        role="alert"
                    >
                        {`${copy.turn.failedPrefix}${chatErrorMessage(latestTurn.errorCode)}`}
                    </div>
                )}

                {showTerminalTurn && latestTurn?.status === "cancelled" && (
                    <div
                        className="rounded-[var(--radius-control)] border border-border bg-muted/40 p-3 text-[13px] text-muted-foreground"
                        data-testid="chat-turn-cancelled"
                        role="status"
                    >
                        {copy.turn.cancelledNotice}
                    </div>
                )}
            </div>

            <form
                className="border-t border-border bg-background/40 p-3"
                onSubmit={handleFormSubmit}
            >
                <Textarea
                    aria-label={copy.composer.label}
                    data-testid="chat-composer-input"
                    disabled={isTurnActive || sending}
                    maxLength={conversationLimits.maxMessageLength}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder={copy.composer.placeholder}
                    rows={3}
                    value={draft}
                />
                <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-muted-foreground">
                        {copy.composer.hint}
                    </span>
                    <Button
                        data-testid="chat-send-button"
                        disabled={isTurnActive || sending || draft.trim().length === 0}
                        size="sm"
                        type="submit"
                    >
                        <Send data-icon="inline-start" />
                        {sending ? copy.composer.sending : copy.composer.send}
                    </Button>
                </div>
            </form>
        </section>
    );
}
