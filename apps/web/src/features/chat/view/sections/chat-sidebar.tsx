"use client";

import { MessageSquarePlus, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import {
    conversationLimits,
    type AgentConversationSummary,
} from "@cosmos/api-views";

import { isChatTurnActive } from "@/features/chat/model/chat-helpers";
import { messages } from "@/shared/copy/messages";
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/shared/ui/alert-dialog";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { cn } from "@/shared/utils/cn";

const copy = messages.chat;

export type ChatSidebarProps = {
    conversations: readonly AgentConversationSummary[];
    activeConversationId: string | null;
    loadingList: boolean;
    listError: string | null;
    creating: boolean;
    renamingId: string | null;
    deletingId: string | null;
    onCreateConversation: () => Promise<unknown> | void;
    onSelectConversation: (conversationId: string) => void;
    onRenameConversation: (conversationId: string, title: string) => Promise<boolean>;
    onDeleteConversation: (conversationId: string) => Promise<boolean>;
    onRetryList?: () => void;
};

export function ChatSidebar({
    conversations,
    activeConversationId,
    loadingList,
    listError,
    creating,
    renamingId,
    deletingId,
    onCreateConversation,
    onSelectConversation,
    onRenameConversation,
    onDeleteConversation,
    onRetryList,
}: ChatSidebarProps) {
    const [renameTarget, setRenameTarget] = useState<AgentConversationSummary | null>(null);
    const [renameTitle, setRenameTitle] = useState("");
    const [renameError, setRenameError] = useState<string | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<AgentConversationSummary | null>(null);

    const openRename = (item: AgentConversationSummary) => {
        setRenameTarget(item);
        setRenameTitle(item.title);
        setRenameError(null);
    };

    const handleRenameSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (!renameTarget) return;
        const trimmed = renameTitle.trim();
        if (!trimmed) {
            setRenameError(copy.dialogs.renameRequired);
            return;
        }
        setRenameError(null);
        const ok = await onRenameConversation(renameTarget.id, trimmed);
        if (ok) {
            setRenameTarget(null);
        }
    };

    const handleConfirmDelete = async () => {
        if (!deleteTarget) return;
        const ok = await onDeleteConversation(deleteTarget.id);
        if (ok) {
            setDeleteTarget(null);
        }
    };

    return (
        <aside
            aria-label={copy.sidebar.heading}
            className="flex min-w-0 flex-col gap-3 rounded-[var(--radius-card)] border border-border bg-card p-3 shadow-[var(--elevation-card)]"
        >
            <div className="flex items-center justify-between gap-2">
                <h2 className="text-[13px] font-medium text-muted-foreground">
                    {copy.sidebar.heading}
                </h2>
                <Button
                    data-testid="chat-new-button"
                    disabled={creating}
                    onClick={() => void onCreateConversation()}
                    size="sm"
                    type="button"
                >
                    <MessageSquarePlus data-icon="inline-start" />
                    {creating ? copy.sidebar.creating : copy.sidebar.newConversation}
                </Button>
            </div>

            {listError && (
                <div
                    className="flex items-center justify-between gap-2 rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/10 p-2 text-[12px] text-destructive"
                    role="alert"
                >
                    <span>{listError}</span>
                    {onRetryList && (
                        <Button
                            onClick={onRetryList}
                            size="xs"
                            type="button"
                            variant="outline"
                        >
                            {copy.errors.retry}
                        </Button>
                    )}
                </div>
            )}

            {loadingList && conversations.length === 0 ? (
                <p className="py-4 text-center text-[12px] text-muted-foreground" role="status">
                    {copy.thread.loading}
                </p>
            ) : conversations.length === 0 ? (
                <div className="rounded-[var(--radius-control)] border border-dashed border-border px-3 py-6 text-center">
                    <p className="text-[13px] font-medium">{copy.sidebar.emptyTitle}</p>
                    <p className="mt-1 text-[12px] leading-5 text-muted-foreground">
                        {copy.sidebar.emptyDescription}
                    </p>
                </div>
            ) : (
                <ul className="flex max-h-[560px] flex-col gap-1 overflow-y-auto pr-0.5">
                    {conversations.map((item) => {
                        const isActive = item.id === activeConversationId;
                        const turnRunning = isChatTurnActive(item.activeTurn);
                        return (
                            <li key={item.id}>
                                <div
                                    className={cn(
                                        "group flex items-start gap-1 rounded-[var(--radius-control)] border p-2 transition-colors",
                                        isActive
                                            ? "border-primary/40 bg-primary/10"
                                            : "border-transparent hover:border-border hover:bg-muted/40",
                                    )}
                                    data-active={isActive ? "true" : undefined}
                                >
                                    <button
                                        aria-current={isActive ? "page" : undefined}
                                        className="min-w-0 flex-1 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                                        data-testid="chat-sidebar-item"
                                        onClick={() => onSelectConversation(item.id)}
                                        type="button"
                                    >
                                        <div className="flex items-center gap-1.5">
                                            <span
                                                className={cn(
                                                    "truncate text-[13px]",
                                                    isActive ? "font-semibold text-primary" : "font-medium",
                                                )}
                                            >
                                                {item.title || copy.sidebar.unnamed}
                                            </span>
                                            {turnRunning && (
                                                <Badge className="shrink-0" variant="secondary">
                                                    {copy.sidebar.runningBadge}
                                                </Badge>
                                            )}
                                        </div>
                                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                                            {copy.sidebar.messageCount(item.messageCount)}
                                        </div>
                                    </button>

                                    <div className="flex shrink-0 items-center gap-0.5">
                                        <Button
                                            aria-label={copy.sidebar.rename}
                                            data-testid="chat-rename-button"
                                            disabled={renamingId === item.id}
                                            onClick={() => openRename(item)}
                                            size="icon-xs"
                                            type="button"
                                            variant="ghost"
                                        >
                                            <Pencil aria-hidden className="size-3.5" />
                                        </Button>
                                        <Button
                                            aria-label={copy.sidebar.delete}
                                            data-testid="chat-delete-button"
                                            disabled={deletingId === item.id}
                                            onClick={() => setDeleteTarget(item)}
                                            size="icon-xs"
                                            type="button"
                                            variant="ghost"
                                        >
                                            <Trash2 aria-hidden className="size-3.5" />
                                        </Button>
                                    </div>
                                </div>
                            </li>
                        );
                    })}
                </ul>
            )}

            <Dialog
                onOpenChange={(open) => {
                    if (!open) {
                        setRenameTarget(null);
                        setRenameError(null);
                    }
                }}
                open={renameTarget !== null}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{copy.dialogs.renameTitle}</DialogTitle>
                    </DialogHeader>
                    <form className="space-y-4" onSubmit={(event) => void handleRenameSubmit(event)}>
                        <div className="space-y-1.5">
                            <label className="block text-[13px] font-medium" htmlFor="chat-rename-input">
                                {copy.dialogs.renameLabel}
                            </label>
                            <Input
                                id="chat-rename-input"
                                maxLength={conversationLimits.maxTitleLength}
                                onChange={(event) => setRenameTitle(event.target.value)}
                                placeholder={copy.dialogs.renamePlaceholder}
                                value={renameTitle}
                            />
                            {renameError && (
                                <p className="text-[12px] text-destructive" role="alert">
                                    {renameError}
                                </p>
                            )}
                        </div>
                        <DialogFooter>
                            <Button
                                onClick={() => setRenameTarget(null)}
                                type="button"
                                variant="outline"
                            >
                                {copy.dialogs.cancel}
                            </Button>
                            <Button
                                disabled={renameTarget !== null && renamingId === renameTarget.id}
                                type="submit"
                            >
                                {renameTarget !== null && renamingId === renameTarget.id
                                    ? copy.dialogs.renameSaving
                                    : copy.dialogs.renameConfirm}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            <AlertDialog
                onOpenChange={(open) => {
                    if (!open) setDeleteTarget(null);
                }}
                open={deleteTarget !== null}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{copy.dialogs.deleteTitle}</AlertDialogTitle>
                        <AlertDialogDescription>
                            {deleteTarget
                                ? copy.dialogs.deleteDescription(
                                    deleteTarget.title || copy.sidebar.unnamed,
                                )
                                : ""}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{copy.dialogs.cancel}</AlertDialogCancel>
                        <AlertDialogAction
                            disabled={deleteTarget !== null && deletingId === deleteTarget.id}
                            onClick={() => void handleConfirmDelete()}
                        >
                            {deleteTarget !== null && deletingId === deleteTarget.id
                                ? copy.dialogs.deleting
                                : copy.dialogs.deleteConfirm}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </aside>
    );
}
