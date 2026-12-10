import { ChatPage } from "@/features/chat";

export default async function Page({
    params,
}: {
    params: Promise<{ id: string }>;
}) {
    const { id } = await params;

    return <ChatPage initialConversationId={decodeURIComponent(id)} />;
}
