"use client";

import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import type {
    EvidenceRefContract,
    WorkspaceCustomPage,
    WorkspaceCustomState,
    WorkspaceInteractionState,
    WorkspaceRevisionDetail,
} from "@cosmos/api-views";

import {
    buildCustomHtmlSrcDoc,
    CUSTOM_HTML_HEIGHT_DEFAULT,
    isValidCustomHtmlSandboxToken,
    parseCustomHtmlHeightMessage,
    type CustomHtmlAppearance,
} from "@/features/workspaces/model/custom-html-sandbox";
import {
    buildBridgeErrorResponse,
    buildBridgeStateSyncMessage,
    buildBridgeSuccessResponse,
    createBridgeWriteRateLimiter,
    parseCustomHtmlBridgeRequest,
    type CustomHtmlBridgeSnapshot,
    type CustomHtmlBridgeUiStatus,
    type CustomHtmlBridgeWriteResult,
} from "@/features/workspaces/model/custom-html-sandbox-bridge";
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
import { DialogTrigger } from "@/shared/ui/dialog";

const reportCopy = messages.workspaces.report;
const customCopy = messages.workspaces.customPage;

export type WorkspaceCustomHtmlViewProps = {
    revision: WorkspaceRevisionDetail;
    customPage: WorkspaceCustomPage;
    onEvidence: (evidence: EvidenceRefContract) => void;
    showHeadline?: boolean;
    readOnly?: boolean;
    interactionState?: WorkspaceInteractionState | null;
    hasCustomState?: boolean;
    onSaveCustomState?: (input: {
        expectedRevision: number;
        state: WorkspaceCustomState;
    }) => Promise<CustomHtmlBridgeWriteResult>;
    onResetCustomState?: () => Promise<boolean>;
    resettingCustomState?: boolean;
    bridgeUiStatus?: CustomHtmlBridgeUiStatus;
    onBridgeRateLimited?: () => void;
};

export type WorkspaceCustomHtmlContentProps = WorkspaceCustomHtmlViewProps & {
    srcDoc: string;
    height: number;
    iframeRef?: RefObject<HTMLIFrameElement | null>;
    resetOpen?: boolean;
    onResetOpenChange?: (open: boolean) => void;
    onConfirmReset?: () => void;
};

function isAlertBridgeStatus(status: CustomHtmlBridgeUiStatus): boolean {
    return status === "rate_limited" || status === "conflict" || status === "save_failed";
}

export function WorkspaceCustomHtmlContent({
    revision,
    customPage,
    srcDoc,
    height,
    iframeRef,
    onEvidence,
    showHeadline = true,
    readOnly = false,
    hasCustomState = false,
    onResetCustomState,
    resettingCustomState = false,
    bridgeUiStatus = "idle",
    resetOpen = false,
    onResetOpenChange,
    onConfirmReset,
}: WorkspaceCustomHtmlContentProps) {
    const showResetButton = !readOnly && hasCustomState && Boolean(onResetCustomState);
    const statusText = bridgeUiStatus === "idle" ? null : customCopy.bridgeStatus[bridgeUiStatus];
    const statusIsAlert = isAlertBridgeStatus(bridgeUiStatus);

    return (
        <div className="space-y-4" data-workspace-render-mode="custom_html">
            <div className="space-y-3 rounded-[var(--radius-card)] border border-border bg-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline">{customCopy.isolatedBadge}</Badge>
                        <span className="text-[12px] font-medium text-muted-foreground">
                            {customCopy.summaryLabel}
                        </span>
                        <span className="text-[12px] text-muted-foreground">
                            {readOnly ? customCopy.readOnlyHint : customCopy.isolatedHint}
                        </span>
                    </div>
                    {showResetButton && (
                        <Button
                            disabled={resettingCustomState}
                            onClick={() => onResetOpenChange?.(true)}
                            size="sm"
                            type="button"
                            variant="outline"
                        >
                            {resettingCustomState
                                ? customCopy.resettingState
                                : customCopy.resetState}
                        </Button>
                    )}
                </div>

                {statusText && (
                    <p
                        className={
                            statusIsAlert
                                ? "text-[12px] text-destructive"
                                : "text-[12px] text-muted-foreground"
                        }
                        role={statusIsAlert ? "alert" : "status"}
                    >
                        {statusText}
                    </p>
                )}

                {showHeadline && (
                    <h4 className="font-semibold text-[15px]">{revision.headline}</h4>
                )}

                <p className="text-[13px] leading-6 text-foreground">{customPage.summary}</p>

                {customPage.evidence.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                        {customPage.evidence.map((ev, index) => (
                            <DialogTrigger
                                key={`${ev.entryRevisionId}:${ev.representationVersion}:${ev.blockId ?? ""}:${index}`}
                                onClick={() => onEvidence(ev)}
                                render={<Button size="sm" variant="outline" />}
                            >
                                {reportCopy.evidenceLabel(index + 1)}
                            </DialogTrigger>
                        ))}
                    </div>
                )}
            </div>

            {showResetButton && (
                <AlertDialog onOpenChange={onResetOpenChange} open={resetOpen}>
                    <AlertDialogContent>
                        <AlertDialogHeader>
                            <AlertDialogTitle>{customCopy.resetDialogTitle}</AlertDialogTitle>
                            <AlertDialogDescription>
                                {customCopy.resetDialogDescription}
                            </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                            <AlertDialogCancel>{messages.workspaces.form.cancel}</AlertDialogCancel>
                            <AlertDialogAction onClick={onConfirmReset}>
                                {customCopy.resetDialogConfirm}
                            </AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                </AlertDialog>
            )}

            <iframe
                ref={iframeRef}
                title={revision.headline}
                sandbox="allow-scripts"
                referrerPolicy="no-referrer"
                srcDoc={srcDoc}
                style={{ height: `${height}px` }}
                className="w-full rounded-md border border-border bg-background"
                data-testid="workspace-custom-html-iframe"
            />
        </div>
    );
}

function readDocumentAppearance(): CustomHtmlAppearance {
    if (typeof document === "undefined") {
        return "light";
    }
    return document.documentElement.getAttribute("data-cosmos-appearance") === "dark"
        ? "dark"
        : "light";
}

function subscribeDocumentAppearance(onStoreChange: () => void): () => void {
    if (typeof MutationObserver === "undefined" || typeof document === "undefined") {
        return () => {};
    }
    const observer = new MutationObserver(onStoreChange);
    observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-cosmos-appearance"],
    });
    return () => observer.disconnect();
}

function buildSandboxToken(reactId: string, revisionId: string): string {
    const safeReact = reactId.replace(/[^a-zA-Z0-9_-]/g, "") || "frame";
    const safeRev = revisionId.replace(/[^a-zA-Z0-9_-]/g, "") || "rev";
    const candidate = `sb_${safeReact}_${safeRev}`.slice(0, 64);
    return isValidCustomHtmlSandboxToken(candidate) ? candidate : "sb_default_frame";
}

function generateSandboxToken(reactId: string, revisionId: string): string {
    if (
        typeof globalThis !== "undefined"
        && globalThis.crypto
        && typeof globalThis.crypto.getRandomValues === "function"
    ) {
        const bytes = new Uint8Array(16);
        globalThis.crypto.getRandomValues(bytes);
        let hex = "";
        for (const byte of bytes) {
            hex += byte.toString(16).padStart(2, "0");
        }
        return `sb_${hex}`;
    }
    return buildSandboxToken(reactId, revisionId);
}

export function WorkspaceCustomHtmlView({
    revision,
    customPage,
    onEvidence,
    showHeadline = true,
    readOnly = false,
    interactionState = null,
    hasCustomState = false,
    onSaveCustomState,
    onResetCustomState,
    resettingCustomState = false,
    bridgeUiStatus = "idle",
    onBridgeRateLimited,
}: WorkspaceCustomHtmlViewProps) {
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const reactId = useId();
    const [token] = useState(() => generateSandboxToken(reactId, revision.id));
    const [resetOpen, setResetOpen] = useState(false);
    const [measuredHeights, setMeasuredHeights] = useState<Record<string, number>>({});
    const height = measuredHeights[revision.id] ?? CUSTOM_HTML_HEIGHT_DEFAULT;
    const appearance = useSyncExternalStore(
        subscribeDocumentAppearance,
        readDocumentAppearance,
        (): CustomHtmlAppearance => "light",
    );

    const effectiveReadOnly = readOnly || !onSaveCustomState || !interactionState;
    const interactionRef = useRef<WorkspaceInteractionState | null>(interactionState);
    const readOnlyRef = useRef(readOnly);
    const saveCustomStateRef = useRef(onSaveCustomState);
    const rateLimitedCbRef = useRef(onBridgeRateLimited);
    const rateLimiterRef = useRef(createBridgeWriteRateLimiter());
    const localInFlightRef = useRef(false);
    const lastSyncedRef = useRef<{ revision: number; readOnly: boolean } | null>(null);

    useEffect(() => {
        if (!interactionState) {
            interactionRef.current = null;
            return;
        }
        if (
            !interactionRef.current
            || interactionState.workspaceId !== interactionRef.current.workspaceId
            || interactionState.revision >= interactionRef.current.revision
        ) {
            interactionRef.current = interactionState;
        }
    }, [interactionState]);

    useEffect(() => {
        readOnlyRef.current = readOnly;
    }, [readOnly]);

    useEffect(() => {
        saveCustomStateRef.current = onSaveCustomState;
    }, [onSaveCustomState]);

    useEffect(() => {
        rateLimitedCbRef.current = onBridgeRateLimited;
    }, [onBridgeRateLimited]);

    useEffect(() => {
        if (typeof window === "undefined") {
            return;
        }
        let cancelled = false;

        const postToFrame = (payload: unknown) => {
            iframeRef.current?.contentWindow?.postMessage(payload, "*");
        };

        const currentSnapshot = (): CustomHtmlBridgeSnapshot => {
            const current = interactionRef.current;
            if (!current) {
                return { revision: 0, readOnly: true, state: {} };
            }
            return {
                revision: current.revision,
                readOnly: readOnlyRef.current || !saveCustomStateRef.current,
                state: current.customState,
            };
        };

        const handleMessage = (event: MessageEvent) => {
            const frameWindow = iframeRef.current?.contentWindow ?? null;
            const nextHeight = parseCustomHtmlHeightMessage(event, frameWindow, token);
            if (nextHeight !== null) {
                setMeasuredHeights((prev) =>
                    prev[revision.id] === nextHeight
                        ? prev
                        : { ...prev, [revision.id]: nextHeight },
                );
                return;
            }

            const request = parseCustomHtmlBridgeRequest(event, frameWindow, token);
            if (!request) {
                return;
            }

            const snap = currentSnapshot();
            if (request.kind === "get_state") {
                lastSyncedRef.current = { revision: snap.revision, readOnly: snap.readOnly };
                postToFrame(buildBridgeSuccessResponse(token, request.requestId, snap));
                return;
            }

            if (readOnlyRef.current || !saveCustomStateRef.current || !interactionRef.current) {
                postToFrame(
                    buildBridgeErrorResponse(token, request.requestId, {
                        code: "read_only",
                        message: "Custom page state is read-only.",
                    }),
                );
                return;
            }

            if (request.kind === "invalid_set_state") {
                postToFrame(
                    buildBridgeErrorResponse(token, request.requestId, {
                        code: "invalid_state",
                        message: request.message,
                    }),
                );
                return;
            }

            if (localInFlightRef.current) {
                postToFrame(
                    buildBridgeErrorResponse(token, request.requestId, {
                        code: "write_in_progress",
                        message: "Another page state save is already in progress.",
                    }),
                );
                return;
            }

            if (request.expectedRevision !== snap.revision) {
                postToFrame(
                    buildBridgeErrorResponse(token, request.requestId, {
                        code: "conflict",
                        message: "Revision conflict.",
                        currentRevision: snap.revision,
                        state: snap.state,
                    }),
                );
                return;
            }

            if (!rateLimiterRef.current.tryConsume()) {
                rateLimitedCbRef.current?.();
                postToFrame(
                    buildBridgeErrorResponse(token, request.requestId, {
                        code: "rate_limited",
                        message: "Too many state updates; please slow down.",
                    }),
                );
                return;
            }

            localInFlightRef.current = true;
            const saveHandler = saveCustomStateRef.current;
            void saveHandler({
                expectedRevision: request.expectedRevision,
                state: request.state,
            })
                .then((result) => {
                    if (cancelled) {
                        return;
                    }
                    if (result.ok) {
                        if (interactionRef.current) {
                            interactionRef.current = {
                                ...interactionRef.current,
                                revision: result.revision,
                                customState: result.state,
                            };
                        }
                        const nextReadOnly = readOnlyRef.current;
                        lastSyncedRef.current = {
                            revision: result.revision,
                            readOnly: nextReadOnly,
                        };
                        postToFrame(
                            buildBridgeSuccessResponse(token, request.requestId, {
                                revision: result.revision,
                                readOnly: nextReadOnly,
                                state: result.state,
                            }),
                        );
                        return;
                    }

                    if (
                        result.error.code === "conflict"
                        && result.error.currentRevision !== undefined
                        && result.error.state !== undefined
                        && interactionRef.current
                    ) {
                        interactionRef.current = {
                            ...interactionRef.current,
                            revision: result.error.currentRevision,
                            customState: result.error.state,
                        };
                    }
                    postToFrame(buildBridgeErrorResponse(token, request.requestId, result.error));
                })
                .finally(() => {
                    localInFlightRef.current = false;
                });
        };

        window.addEventListener("message", handleMessage);
        return () => {
            cancelled = true;
            window.removeEventListener("message", handleMessage);
        };
    }, [revision.id, token]);

    useEffect(() => {
        if (!interactionState || !lastSyncedRef.current || localInFlightRef.current) {
            return;
        }
        if (
            lastSyncedRef.current.revision === interactionState.revision
            && lastSyncedRef.current.readOnly === effectiveReadOnly
        ) {
            return;
        }
        lastSyncedRef.current = {
            revision: interactionState.revision,
            readOnly: effectiveReadOnly,
        };
        iframeRef.current?.contentWindow?.postMessage(
            buildBridgeStateSyncMessage(token, {
                revision: interactionState.revision,
                readOnly: effectiveReadOnly,
                state: interactionState.customState,
            }),
            "*",
        );
    }, [interactionState, effectiveReadOnly, token]);

    const srcDoc = useMemo(
        () =>
            buildCustomHtmlSrcDoc({
                html: customPage.html,
                token,
                appearance,
            }),
        [customPage.html, token, appearance],
    );

    const handleConfirmReset = () => {
        setResetOpen(false);
        if (onResetCustomState) {
            void onResetCustomState();
        }
    };

    return (
        <WorkspaceCustomHtmlContent
            bridgeUiStatus={bridgeUiStatus}
            customPage={customPage}
            hasCustomState={hasCustomState}
            height={height}
            iframeRef={iframeRef}
            interactionState={interactionState}
            onConfirmReset={handleConfirmReset}
            onEvidence={onEvidence}
            onResetCustomState={onResetCustomState}
            onResetOpenChange={setResetOpen}
            readOnly={readOnly}
            resetOpen={resetOpen}
            resettingCustomState={resettingCustomState}
            revision={revision}
            showHeadline={showHeadline}
            srcDoc={srcDoc}
        />
    );
}
