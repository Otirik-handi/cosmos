import { useCallback, useEffect, useRef, useState } from "react";
import {
    CosmosTransportError,
    type AgentConversationDetail,
    type AgentConversationSummary,
    type ConfiguredModelSnapshot,
    type HttpCosmosClient,
    type ModelProviderSnapshot,
    type SystemConfigDto,
} from "@cosmos/api-views";

import { isChatTurnActive } from "@/features/chat/model/chat-helpers";
import { messages } from "@/shared/copy/messages";
import { useLiveTopic } from "@/shared/shell/live-provider";

const POLL_INTERVAL_MS = 1_500;

export type ChatModelOption = {
    model: ConfiguredModelSnapshot;
    provider: ModelProviderSnapshot;
};

export type ChatClient = Pick<
    HttpCosmosClient,
    | "listAgentConversations"
    | "createAgentConversation"
    | "getAgentConversation"
    | "updateAgentConversation"
    | "deleteAgentConversation"
    | "sendAgentMessage"
    | "cancelAgentConversation"
    | "listModelProviders"
    | "listConfiguredModels"
    | "getSystemConfig"
>;

function toSummary(detail: AgentConversationDetail): AgentConversationSummary {
    return {
        id: detail.id,
        title: detail.title,
        modelId: detail.modelId,
        revision: detail.revision,
        messageCount: detail.messageCount,
        activeTurn: detail.activeTurn,
        lastMessagePreview: detail.lastMessagePreview,
        totalTokens: detail.totalTokens,
        ...(detail.totalCost !== undefined ? { totalCost: detail.totalCost } : {}),
        createdAt: detail.createdAt,
        updatedAt: detail.updatedAt,
    };
}

function upsertSummary(
    list: readonly AgentConversationSummary[],
    next: AgentConversationSummary,
): AgentConversationSummary[] {
    const existingIndex = list.findIndex((item) => item.id === next.id);
    if (existingIndex === -1) {
        return [next, ...list];
    }
    return list.map((item, index) => (index === existingIndex ? next : item));
}

function nextIdempotencyKey(): string {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
    }
    return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

async function loadConfiguredModelOptions(
    api: ChatClient,
): Promise<{ systemConfig: SystemConfigDto | null; options: ChatModelOption[] }> {
    const [systemConfig, providers] = await Promise.all([
        api.getSystemConfig().catch(() => null),
        (async () => {
            const collected: ModelProviderSnapshot[] = [];
            let cursor: string | undefined;
            do {
                const page = await api.listModelProviders(cursor ? { cursor } : {});
                collected.push(...page.items);
                cursor = page.nextCursor ?? undefined;
            } while (cursor);
            return collected;
        })().catch(() => [] as ModelProviderSnapshot[]),
    ]);

    const activeProviders = providers.filter((provider) => provider.state === "active");
    const groups = await Promise.all(
        activeProviders.map(async (provider) => {
            try {
                const page = await api.listConfiguredModels(provider.id);
                return page.items.map((model) => ({ model, provider }));
            } catch {
                return [] as ChatModelOption[];
            }
        }),
    );

    return {
        systemConfig,
        options: groups.flat(),
    };
}

export function useChatWorkspace(
    api: ChatClient,
    options?: {
        initialConversationId?: string;
        onNavigate?: (path: string) => void;
    },
) {
    const initialConversationId = options?.initialConversationId ?? null;
    const onNavigate = options?.onNavigate;

    const [selectionOverride, setSelectionOverride] = useState<{
        base: string | null;
        value: string | null;
    } | null>(null);
    const selectedId =
        selectionOverride && selectionOverride.base === initialConversationId
            ? selectionOverride.value
            : initialConversationId;

    const [conversations, setConversations] = useState<AgentConversationSummary[]>([]);
    const [activeConversation, setActiveConversation] = useState<AgentConversationDetail | null>(null);
    const [draftModelId, setDraftModelId] = useState<string | null>(null);
    const [modelOptions, setModelOptions] = useState<ChatModelOption[]>([]);
    const [systemConfig, setSystemConfig] = useState<SystemConfigDto | null>(null);

    const [loadingList, setLoadingList] = useState(true);
    const [notFoundForId, setNotFoundForId] = useState<string | null>(null);
    const [detailErrorForId, setDetailErrorForId] = useState<string | null>(null);
    const [listError, setListError] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const [creating, setCreating] = useState(false);
    const [renamingId, setRenamingId] = useState<string | null>(null);
    const [deletingId, setDeletingId] = useState<string | null>(null);
    const [updatingModel, setUpdatingModel] = useState(false);
    const [sending, setSending] = useState(false);
    const [cancelling, setCancelling] = useState(false);

    const mountedRef = useRef(true);
    const selectedIdRef = useRef<string | null>(selectedId);
    const activeConversationRef = useRef<AgentConversationDetail | null>(null);
    const conversationsRef = useRef<AgentConversationSummary[]>([]);
    const detailSeqRef = useRef(0);
    const sendingRef = useRef(false);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    useEffect(() => {
        selectedIdRef.current = selectedId;
    }, [selectedId]);

    useEffect(() => {
        activeConversationRef.current =
            selectedId && activeConversation?.id === selectedId ? activeConversation : null;
    }, [activeConversation, selectedId]);

    useEffect(() => {
        conversationsRef.current = conversations;
    }, [conversations]);

    const applySelection = useCallback((nextId: string | null) => {
        selectedIdRef.current = nextId;
        setSelectionOverride({ base: initialConversationId, value: nextId });
    }, [initialConversationId]);

    const loadList = useCallback(async (showSpinner: boolean): Promise<void> => {
        if (showSpinner) {
            setLoadingList(true);
        }
        try {
            const data = await api.listAgentConversations();
            if (!mountedRef.current) return;
            setConversations(data.items);
            setListError(null);
        } catch {
            if (!mountedRef.current) return;
            if (showSpinner) {
                setListError(messages.chat.errors.loadListFailed);
            }
        } finally {
            if (mountedRef.current && showSpinner) {
                setLoadingList(false);
            }
        }
    }, [api]);

    const loadDetail = useCallback(async (
        conversationId: string,
        showSpinner: boolean,
    ): Promise<AgentConversationDetail | null> => {
        const seq = ++detailSeqRef.current;
        if (showSpinner) {
            setNotFoundForId(null);
            setDetailErrorForId(null);
            setError(null);
        }
        try {
            const detail = await api.getAgentConversation(conversationId);
            if (!mountedRef.current || seq !== detailSeqRef.current) return null;
            if (selectedIdRef.current !== conversationId) return null;
            setActiveConversation(detail);
            activeConversationRef.current = detail;
            setNotFoundForId(null);
            setDetailErrorForId(null);
            setError(null);
            setConversations((prev) => upsertSummary(prev, toSummary(detail)));
            return detail;
        } catch (caught) {
            if (!mountedRef.current || seq !== detailSeqRef.current) return null;
            if (selectedIdRef.current !== conversationId) return null;
            if (caught instanceof CosmosTransportError && caught.status === 404) {
                setNotFoundForId(conversationId);
                setDetailErrorForId(null);
                setActiveConversation(null);
                activeConversationRef.current = null;
                setError(null);
                return null;
            }
            setDetailErrorForId(conversationId);
            setError(messages.chat.errors.loadDetailFailed);
            return null;
        }
    }, [api]);

    useEffect(() => {
        let active = true;
        void api.listAgentConversations().then(
            (data) => {
                if (!active || !mountedRef.current) return;
                setConversations(data.items);
                setListError(null);
                setLoadingList(false);
            },
            () => {
                if (!active || !mountedRef.current) return;
                setListError(messages.chat.errors.loadListFailed);
                setLoadingList(false);
            },
        );
        void loadConfiguredModelOptions(api).then((result) => {
            if (!active || !mountedRef.current) return;
            setSystemConfig(result.systemConfig);
            setModelOptions(result.options);
        });
        return () => {
            active = false;
        };
    }, [api]);

    useEffect(() => {
        if (!selectedId) {
            return;
        }
        let active = true;
        const seq = ++detailSeqRef.current;
        void api.getAgentConversation(selectedId).then(
            (detail) => {
                if (!active || !mountedRef.current || seq !== detailSeqRef.current) return;
                if (selectedIdRef.current !== selectedId) return;
                setActiveConversation(detail);
                activeConversationRef.current = detail;
                setNotFoundForId(null);
                setDetailErrorForId(null);
                setError(null);
                setConversations((prev) => upsertSummary(prev, toSummary(detail)));
            },
            (caught) => {
                if (!active || !mountedRef.current || seq !== detailSeqRef.current) return;
                if (selectedIdRef.current !== selectedId) return;
                if (caught instanceof CosmosTransportError && caught.status === 404) {
                    setNotFoundForId(selectedId);
                    setDetailErrorForId(null);
                    setActiveConversation(null);
                    activeConversationRef.current = null;
                    setError(null);
                    return;
                }
                setDetailErrorForId(selectedId);
                setError(messages.chat.errors.loadDetailFailed);
            },
        );
        return () => {
            active = false;
        };
    }, [api, selectedId]);

    const refreshSilently = useCallback(async (): Promise<void> => {
        const targetId = selectedIdRef.current;
        await Promise.all([
            loadList(false),
            targetId ? loadDetail(targetId, false) : Promise.resolve(null),
        ]);
    }, [loadDetail, loadList]);

    useLiveTopic("conversations", () => {
        void refreshSilently();
    });

    const currentConversation =
        selectedId && activeConversation?.id === selectedId ? activeConversation : null;
    const activeTurnStatus = currentConversation?.activeTurn?.status ?? null;
    const activeTurnConvId = currentConversation?.id ?? null;

    useEffect(() => {
        if (
            !activeTurnConvId
            || (activeTurnStatus !== "queued" && activeTurnStatus !== "running")
        ) {
            return;
        }
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout>;

        const poll = async () => {
            try {
                const detail = await api.getAgentConversation(activeTurnConvId);
                if (cancelled || !mountedRef.current) return;
                if (selectedIdRef.current !== activeTurnConvId) return;
                setActiveConversation(detail);
                activeConversationRef.current = detail;
                setConversations((prev) => upsertSummary(prev, toSummary(detail)));
                if (isChatTurnActive(detail.activeTurn)) {
                    timer = setTimeout(() => void poll(), POLL_INTERVAL_MS);
                } else {
                    void loadList(false);
                }
            } catch {
                if (!cancelled && mountedRef.current && selectedIdRef.current === activeTurnConvId) {
                    timer = setTimeout(() => void poll(), POLL_INTERVAL_MS);
                }
            }
        };

        timer = setTimeout(() => void poll(), POLL_INTERVAL_MS);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [activeTurnConvId, activeTurnStatus, api, loadList]);

    const selectConversation = useCallback((conversationId: string): void => {
        if (conversationId === selectedIdRef.current) {
            return;
        }
        applySelection(conversationId);
        onNavigate?.(`/chat/${encodeURIComponent(conversationId)}`);
    }, [applySelection, onNavigate]);

    const createConversation = useCallback(async (): Promise<AgentConversationDetail | null> => {
        if (creating) return null;
        setCreating(true);
        setError(null);
        try {
            const created = await api.createAgentConversation(
                draftModelId ? { modelId: draftModelId } : {},
            );
            if (!mountedRef.current) return null;
            detailSeqRef.current += 1;
            applySelection(created.id);
            setActiveConversation(created);
            activeConversationRef.current = created;
            setNotFoundForId(null);
            setDetailErrorForId(null);
            setConversations((prev) => upsertSummary(prev, toSummary(created)));
            onNavigate?.(`/chat/${encodeURIComponent(created.id)}`);
            return created;
        } catch {
            if (mountedRef.current) {
                setError(messages.chat.errors.createFailed);
            }
            return null;
        } finally {
            if (mountedRef.current) {
                setCreating(false);
            }
        }
    }, [api, applySelection, creating, draftModelId, onNavigate]);

    const renameConversation = useCallback(async (
        conversationId: string,
        rawTitle: string,
    ): Promise<boolean> => {
        const title = rawTitle.trim();
        if (!title) return false;

        const currentActive = activeConversationRef.current;
        const summary = conversationsRef.current.find((item) => item.id === conversationId);
        const expectedRevision = currentActive?.id === conversationId
            ? currentActive.revision
            : summary?.revision;
        if (!expectedRevision) return false;

        setRenamingId(conversationId);
        setError(null);
        try {
            const updated = await api.updateAgentConversation(conversationId, {
                expectedRevision,
                title,
            });
            if (!mountedRef.current) return false;
            setConversations((prev) => upsertSummary(prev, toSummary(updated)));
            if (selectedIdRef.current === conversationId) {
                detailSeqRef.current += 1;
                setActiveConversation(updated);
                activeConversationRef.current = updated;
            }
            return true;
        } catch (caught) {
            if (!mountedRef.current) return false;
            if (caught instanceof CosmosTransportError && caught.status === 409) {
                setError(messages.chat.errors.conflict);
                void refreshSilently();
            } else {
                setError(messages.chat.errors.updateFailed);
            }
            return false;
        } finally {
            if (mountedRef.current) {
                setRenamingId(null);
            }
        }
    }, [api, refreshSilently]);

    const updateModel = useCallback(async (modelId: string | null): Promise<boolean> => {
        const current = activeConversationRef.current;
        if (!current) {
            setDraftModelId(modelId);
            return true;
        }
        if (current.modelId === modelId) {
            return true;
        }
        setUpdatingModel(true);
        setError(null);
        try {
            const updated = await api.updateAgentConversation(current.id, {
                expectedRevision: current.revision,
                modelId,
            });
            if (!mountedRef.current) return false;
            detailSeqRef.current += 1;
            setActiveConversation(updated);
            activeConversationRef.current = updated;
            setConversations((prev) => upsertSummary(prev, toSummary(updated)));
            return true;
        } catch (caught) {
            if (!mountedRef.current) return false;
            if (caught instanceof CosmosTransportError && caught.status === 409) {
                setError(messages.chat.errors.conflict);
                void refreshSilently();
            } else {
                setError(messages.chat.errors.updateFailed);
            }
            return false;
        } finally {
            if (mountedRef.current) {
                setUpdatingModel(false);
            }
        }
    }, [api, refreshSilently]);

    const deleteConversation = useCallback(async (conversationId: string): Promise<boolean> => {
        setDeletingId(conversationId);
        setError(null);
        try {
            await api.deleteAgentConversation(conversationId);
            if (!mountedRef.current) return false;
            setConversations((prev) => prev.filter((item) => item.id !== conversationId));
            if (selectedIdRef.current === conversationId) {
                detailSeqRef.current += 1;
                applySelection(null);
                setActiveConversation(null);
                activeConversationRef.current = null;
                onNavigate?.("/chat");
            }
            return true;
        } catch {
            if (mountedRef.current) {
                setError(messages.chat.errors.deleteFailed);
            }
            return false;
        } finally {
            if (mountedRef.current) {
                setDeletingId(null);
            }
        }
    }, [api, applySelection, onNavigate]);

    const sendMessage = useCallback(async (rawContent: string): Promise<boolean> => {
        const content = rawContent.trim();
        if (!content || sendingRef.current) {
            return false;
        }
        if (isChatTurnActive(activeConversationRef.current?.activeTurn)) {
            return false;
        }

        sendingRef.current = true;
        setSending(true);
        setError(null);
        const idempotencyKey = nextIdempotencyKey();
        let targetId = selectedIdRef.current;
        let createdNew = false;

        try {
            if (!targetId) {
                const created = await api.createAgentConversation(
                    draftModelId ? { modelId: draftModelId } : {},
                );
                if (!mountedRef.current) return false;
                targetId = created.id;
                createdNew = true;
                detailSeqRef.current += 1;
                applySelection(targetId);
                setActiveConversation(created);
                activeConversationRef.current = created;
                setNotFoundForId(null);
                setDetailErrorForId(null);
                setConversations((prev) => upsertSummary(prev, toSummary(created)));
            }

            const response = await api.sendAgentMessage(
                targetId,
                { content },
                idempotencyKey,
            );
            if (!mountedRef.current) return false;

            detailSeqRef.current += 1;
            setConversations((prev) => upsertSummary(prev, response.conversation));
            setActiveConversation((prev) => {
                const previousMessages = prev && prev.id === targetId ? prev.messages : [];
                const mergedMessages = previousMessages.some((m) => m.id === response.userMessage.id)
                    ? previousMessages
                    : [...previousMessages, response.userMessage];
                const nextDetail: AgentConversationDetail = {
                    ...response.conversation,
                    messages: mergedMessages,
                    latestTurn: response.turn,
                };
                activeConversationRef.current = nextDetail;
                return nextDetail;
            });

            if (createdNew) {
                onNavigate?.(`/chat/${encodeURIComponent(targetId)}`);
            }
            return true;
        } catch (caught) {
            if (!mountedRef.current) return false;
            if (caught instanceof CosmosTransportError && caught.status === 409) {
                setError(messages.chat.errors.turnActiveConflict);
                void refreshSilently();
            } else {
                setError(messages.chat.errors.sendFailed);
            }
            if (createdNew && targetId) {
                onNavigate?.(`/chat/${encodeURIComponent(targetId)}`);
            }
            return false;
        } finally {
            sendingRef.current = false;
            if (mountedRef.current) {
                setSending(false);
            }
        }
    }, [api, applySelection, draftModelId, onNavigate, refreshSilently]);

    const cancelActiveTurn = useCallback(async (): Promise<void> => {
        const current = activeConversationRef.current;
        if (!current || !isChatTurnActive(current.activeTurn) || cancelling) {
            return;
        }
        setCancelling(true);
        setError(null);
        try {
            const turn = await api.cancelAgentConversation(current.id);
            if (!mountedRef.current) return;
            setActiveConversation((prev) => {
                if (!prev || prev.id !== current.id) return prev;
                const updated: AgentConversationDetail = {
                    ...prev,
                    activeTurn: isChatTurnActive(turn) ? turn : null,
                    latestTurn: turn,
                };
                activeConversationRef.current = updated;
                return updated;
            });
            void refreshSilently();
        } catch {
            if (mountedRef.current) {
                setError(messages.chat.errors.cancelFailed);
            }
        } finally {
            if (mountedRef.current) {
                setCancelling(false);
            }
        }
    }, [api, cancelling, refreshSilently]);

    const retryLoad = useCallback(() => {
        void loadList(true);
        if (selectedIdRef.current) {
            void loadDetail(selectedIdRef.current, true);
        }
    }, [loadDetail, loadList]);

    const notFound = selectedId !== null && notFoundForId === selectedId;
    const loadingDetail =
        selectedId !== null
        && currentConversation === null
        && !notFound
        && detailErrorForId !== selectedId;

    const selectedModelId = currentConversation
        ? currentConversation.modelId
        : draftModelId;

    return {
        selectedId,
        conversations,
        activeConversation: currentConversation,
        modelOptions,
        selectedModelId,
        defaultModelName: systemConfig?.defaultModel?.name ?? null,
        loadingList,
        loadingDetail,
        notFound,
        listError,
        error,
        creating,
        renamingId,
        deletingId,
        updatingModel,
        sending,
        cancelling,
        selectConversation,
        createConversation,
        renameConversation,
        updateModel,
        deleteConversation,
        sendMessage,
        cancelActiveTurn,
        retryLoad,
    };
}
