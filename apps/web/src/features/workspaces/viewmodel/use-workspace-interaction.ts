import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    CosmosTransportError,
    type HttpCosmosClient,
    type WorkspaceChecklistItem,
    type WorkspaceCustomState,
    type WorkspaceInteractionState,
} from "@cosmos/api-views";

import type {
    CustomHtmlBridgeUiStatus,
    CustomHtmlBridgeWriteResult,
} from "@/features/workspaces/model/custom-html-sandbox-bridge";

import {
    appendChecklistItem,
    checklistEqual,
    removeChecklistItem,
    toggleChecklistItem,
} from "@/features/workspaces/model/workspace-helpers";
import { messages } from "@/shared/copy/messages";

export type { CustomHtmlBridgeUiStatus };

export type WorkspaceInteractionClient = Pick<
    HttpCosmosClient,
    "updateWorkspaceInteractionState"
>;

export function useWorkspaceInteraction(options: {
    workspaceId: string;
    api: WorkspaceInteractionClient;
    committed: WorkspaceInteractionState | null;
    onSaved: (saved: WorkspaceInteractionState) => void;
    onConflictReload?: () => Promise<WorkspaceInteractionState | null>;
}) {
    const { workspaceId, api, committed, onSaved, onConflictReload } = options;

    const [checklistDraft, setChecklistDraft] = useState<WorkspaceChecklistItem[]>([]);
    const [notesDraft, setNotesDraft] = useState("");
    const [savingInteraction, setSavingInteraction] = useState(false);
    const [interactionStatus, setInteractionStatus] = useState<string | null>(null);
    const [interactionError, setInteractionError] = useState<string | null>(null);
    const [resettingCustomState, setResettingCustomState] = useState(false);
    const [bridgeUiStatus, setBridgeUiStatus] = useState<CustomHtmlBridgeUiStatus>("idle");
    const mounted = useRef(true);
    const committedRef = useRef<WorkspaceInteractionState | null>(committed);
    const customWriteInFlightRef = useRef(false);
    const lastWorkspaceIdRef = useRef(workspaceId);

    useEffect(() => {
        if (!committed) {
            committedRef.current = null;
            return;
        }
        if (
            !committedRef.current
            || committed.workspaceId !== committedRef.current.workspaceId
            || committed.revision >= committedRef.current.revision
        ) {
            committedRef.current = committed;
        }
    }, [committed]);

    const interactionDirty = useMemo(() => {
        if (!committed) return false;
        return notesDraft !== committed.notes
            || !checklistEqual(checklistDraft, committed.checklist);
    }, [checklistDraft, committed, notesDraft]);

    const syncInteractionDraft = useCallback((state: WorkspaceInteractionState) => {
        committedRef.current = state;
        if (state.workspaceId !== lastWorkspaceIdRef.current) {
            lastWorkspaceIdRef.current = state.workspaceId;
            setBridgeUiStatus("idle");
            customWriteInFlightRef.current = false;
        }
        setChecklistDraft(state.checklist);
        setNotesDraft(state.notes);
        setInteractionError(null);
    }, []);

    const addChecklist = useCallback((text: string) => {
        setInteractionStatus(null);
        setInteractionError(null);
        const id = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `chk-${Date.now()}-${Math.random().toString(16).slice(2)}`;
        const nowIso = new Date().toISOString();
        setChecklistDraft((prev) => appendChecklistItem(prev, text, id, nowIso));
    }, []);

    const toggleChecklist = useCallback((id: string) => {
        setInteractionStatus(null);
        setInteractionError(null);
        const nowIso = new Date().toISOString();
        setChecklistDraft((prev) => toggleChecklistItem(prev, id, nowIso));
    }, []);

    const removeChecklist = useCallback((id: string) => {
        setInteractionStatus(null);
        setInteractionError(null);
        setChecklistDraft((prev) => removeChecklistItem(prev, id));
    }, []);

    const updateNotes = useCallback((value: string) => {
        setInteractionStatus(null);
        setInteractionError(null);
        setNotesDraft(value);
    }, []);

    const saveInteractionState = useCallback(async (): Promise<boolean> => {
        const current = committedRef.current;
        if (!current) return false;
        setSavingInteraction(true);
        setInteractionError(null);
        setInteractionStatus(null);
        try {
            const saved = await api.updateWorkspaceInteractionState(workspaceId, {
                expectedRevision: current.revision,
                notes: notesDraft,
                checklist: checklistDraft,
            });
            committedRef.current = saved;
            if (!mounted.current) return true;
            onSaved(saved);
            setChecklistDraft(saved.checklist);
            setNotesDraft(saved.notes);
            setInteractionStatus(messages.workspaces.interaction.saved);
            return true;
        } catch (caught) {
            if (mounted.current) {
                setInteractionError(
                    caught instanceof CosmosTransportError && caught.status === 409
                        ? messages.workspaces.interaction.conflict
                        : messages.workspaces.interaction.saveFailed,
                );
            }
            return false;
        } finally {
            if (mounted.current) {
                setSavingInteraction(false);
            }
        }
    }, [api, checklistDraft, notesDraft, onSaved, workspaceId]);

    const saveCustomState = useCallback(async (input: {
        expectedRevision: number;
        state: WorkspaceCustomState;
    }): Promise<CustomHtmlBridgeWriteResult> => {
        const current = committedRef.current;
        if (!current) {
            if (mounted.current) {
                setBridgeUiStatus("save_failed");
            }
            return {
                ok: false,
                error: {
                    code: "save_failed",
                    message: "Workspace interaction state is not loaded.",
                },
            };
        }
        if (customWriteInFlightRef.current) {
            return {
                ok: false,
                error: {
                    code: "write_in_progress",
                    message: "Another page state save is already in progress.",
                },
            };
        }
        if (input.expectedRevision !== current.revision) {
            if (mounted.current) {
                setBridgeUiStatus("conflict");
            }
            return {
                ok: false,
                error: {
                    code: "conflict",
                    message: "Revision conflict.",
                    currentRevision: current.revision,
                    state: current.customState,
                },
            };
        }

        customWriteInFlightRef.current = true;
        if (mounted.current) {
            setBridgeUiStatus("saving");
        }
        try {
            const saved = await api.updateWorkspaceInteractionState(workspaceId, {
                expectedRevision: input.expectedRevision,
                notes: current.notes,
                checklist: current.checklist,
                customState: input.state,
            });
            committedRef.current = saved;
            if (mounted.current) {
                onSaved(saved);
                setBridgeUiStatus("saved");
            }
            return {
                ok: true,
                revision: saved.revision,
                readOnly: false,
                state: saved.customState,
            };
        } catch (caught) {
            if (caught instanceof CosmosTransportError && caught.status === 409) {
                const latest = onConflictReload ? await onConflictReload() : null;
                if (latest) {
                    committedRef.current = latest;
                }
                if (mounted.current) {
                    setBridgeUiStatus("conflict");
                }
                return {
                    ok: false,
                    error: {
                        code: "conflict",
                        message: "Revision conflict.",
                        ...(latest ? { currentRevision: latest.revision, state: latest.customState } : {}),
                    },
                };
            }
            if (caught instanceof CosmosTransportError && caught.status === 400) {
                if (mounted.current) {
                    setBridgeUiStatus("save_failed");
                }
                return {
                    ok: false,
                    error: {
                        code: "invalid_state",
                        message: "Custom state rejected by server validation.",
                    },
                };
            }
            if (mounted.current) {
                setBridgeUiStatus("save_failed");
            }
            return {
                ok: false,
                error: {
                    code: "save_failed",
                    message: "Failed to save custom page state.",
                },
            };
        } finally {
            customWriteInFlightRef.current = false;
        }
    }, [api, onConflictReload, onSaved, workspaceId]);

    const resetCustomState = useCallback(async (): Promise<boolean> => {
        const current = committedRef.current;
        if (!current || customWriteInFlightRef.current) {
            return false;
        }
        customWriteInFlightRef.current = true;
        if (mounted.current) {
            setResettingCustomState(true);
            setBridgeUiStatus("saving");
        }
        try {
            const saved = await api.updateWorkspaceInteractionState(workspaceId, {
                expectedRevision: current.revision,
                notes: current.notes,
                checklist: current.checklist,
                customState: {},
            });
            committedRef.current = saved;
            if (mounted.current) {
                onSaved(saved);
                setBridgeUiStatus("reset");
            }
            return true;
        } catch (caught) {
            if (caught instanceof CosmosTransportError && caught.status === 409) {
                const latest = onConflictReload ? await onConflictReload() : null;
                if (latest) {
                    committedRef.current = latest;
                }
                if (mounted.current) {
                    setBridgeUiStatus("conflict");
                }
                return false;
            }
            if (mounted.current) {
                setBridgeUiStatus("save_failed");
            }
            return false;
        } finally {
            customWriteInFlightRef.current = false;
            if (mounted.current) {
                setResettingCustomState(false);
            }
        }
    }, [api, onConflictReload, onSaved, workspaceId]);

    const hasCustomState = Object.keys(committed?.customState ?? {}).length > 0;

    return {
        checklistDraft,
        notesDraft,
        interactionDirty,
        savingInteraction,
        interactionStatus,
        interactionError,
        syncInteractionDraft,
        addChecklist,
        toggleChecklist,
        removeChecklist,
        updateNotes,
        saveInteractionState,
        saveCustomState,
        resetCustomState,
        resettingCustomState,
        bridgeUiStatus,
        setBridgeUiStatus,
        hasCustomState,
        setInteractionMounted: (value: boolean) => {
            mounted.current = value;
        },
    };
}
