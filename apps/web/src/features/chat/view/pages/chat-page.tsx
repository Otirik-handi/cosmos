"use client";

import { useRouter } from "next/navigation";
import { useCallback } from "react";

import { ChatSidebar } from "@/features/chat/view/sections/chat-sidebar";
import { ChatThread } from "@/features/chat/view/sections/chat-thread";
import { useChatWorkspace } from "@/features/chat/viewmodel/use-chat-workspace";
import { messages } from "@/shared/copy/messages";
import { client } from "@/shared/model/client";

const copy = messages.chat;

export function ChatPage({ initialConversationId }: { initialConversationId?: string }) {
    const router = useRouter();
    const handleNavigate = useCallback(
        (path: string) => {
            router.push(path);
        },
        [router],
    );

    const workspace = useChatWorkspace(client, {
        initialConversationId,
        onNavigate: handleNavigate,
    });

    return (
        <div className="flex w-full flex-col gap-4">
            <header className="space-y-1">
                <h1 className="text-[16px] font-semibold">{copy.title}</h1>
                <p className="text-[13px] text-muted-foreground">{copy.description}</p>
            </header>

            <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
                <ChatSidebar
                    activeConversationId={workspace.selectedId}
                    conversations={workspace.conversations}
                    creating={workspace.creating}
                    deletingId={workspace.deletingId}
                    listError={workspace.listError}
                    loadingList={workspace.loadingList}
                    onCreateConversation={workspace.createConversation}
                    onDeleteConversation={workspace.deleteConversation}
                    onRenameConversation={workspace.renameConversation}
                    onRetryList={workspace.retryLoad}
                    onSelectConversation={workspace.selectConversation}
                    renamingId={workspace.renamingId}
                />

                <ChatThread
                    cancelling={workspace.cancelling}
                    conversation={workspace.activeConversation}
                    defaultModelName={workspace.defaultModelName}
                    error={workspace.error}
                    loading={workspace.loadingDetail}
                    modelOptions={workspace.modelOptions}
                    notFound={workspace.notFound}
                    onBackToChat={() => handleNavigate("/chat")}
                    onCancelTurn={workspace.cancelActiveTurn}
                    onModelChange={workspace.updateModel}
                    onRetry={workspace.retryLoad}
                    onSendMessage={workspace.sendMessage}
                    selectedModelId={workspace.selectedModelId}
                    sending={workspace.sending}
                    updatingModel={workspace.updatingModel}
                />
            </div>
        </div>
    );
}
