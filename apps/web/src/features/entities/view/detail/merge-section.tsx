"use client";

import { GitMerge } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import type { EntitySummary } from "@cosmos/api-views";

import { entityTypeLabel } from "@/features/entities";
import {
    filterMergeCandidates,
    resolveEntityMergePlan,
    type EntityMergeDirection,
    type EntityMergePlan,
} from "@/features/entities/model/entity-merge";
import { entityMergeCopy } from "@/shared/copy/areas/entities";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

import { DetailMessage, DetailSection } from "./detail-section";

type MergeSectionProps = {
    currentEntity: { id: string; name: string; type: string };
    candidates: readonly EntitySummary[];
    busy: boolean;
    onMerge: (plan: EntityMergePlan) => Promise<boolean>;
};

export function MergeSection({
    currentEntity,
    candidates,
    busy,
    onMerge,
}: MergeSectionProps) {
    const [query, setQuery] = useState("");
    const [selectedTargetId, setSelectedTargetId] = useState("");
    const [direction, setDirection] = useState<EntityMergeDirection>("into-current");

    const filteredCandidates = useMemo(
        () => filterMergeCandidates(candidates, currentEntity.id, query),
        [candidates, currentEntity.id, query],
    );

    const selectedTarget = useMemo(
        () => filteredCandidates.find((item) => item.id === selectedTargetId) ?? null,
        [filteredCandidates, selectedTargetId],
    );

    const plan = useMemo(
        () => (selectedTarget
            ? resolveEntityMergePlan({ currentEntity, targetEntity: selectedTarget, direction })
            : null),
        [currentEntity, direction, selectedTarget],
    );

    const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
        event.preventDefault();
        if (!plan || busy) {
            return;
        }
        if (await onMerge(plan)) {
            setQuery("");
            setSelectedTargetId("");
        }
    };

    return (
        <DetailSection count={null} title={entityMergeCopy.detailMerge.sectionTitle}>
            <p className="text-[12px] text-muted-foreground">
                {entityMergeCopy.detailMerge.sectionDescription}
            </p>

            {candidates.length === 0 ? (
                <DetailMessage>{entityMergeCopy.detailMerge.noCandidates}</DetailMessage>
            ) : (
                <form className="flex flex-col gap-3" onSubmit={(event) => void submit(event)}>
                    <div className="flex flex-wrap items-center gap-2">
                        <label className="text-[13px] text-muted-foreground" htmlFor="entity-merge-search">
                            {entityMergeCopy.detailMerge.searchLabel}
                        </label>
                        <Input
                            className="max-w-xs"
                            disabled={busy}
                            id="entity-merge-search"
                            onChange={(event) => setQuery(event.target.value)}
                            placeholder={entityMergeCopy.detailMerge.searchPlaceholder}
                            value={query}
                        />
                        <label className="text-[13px] text-muted-foreground" htmlFor="entity-merge-target">
                            {entityMergeCopy.detailMerge.targetLabel}
                        </label>
                        <select
                            className="h-8 rounded-[var(--radius-control)] border border-input bg-card px-2 text-[13px]"
                            disabled={busy || filteredCandidates.length === 0}
                            id="entity-merge-target"
                            onChange={(event) => setSelectedTargetId(event.target.value)}
                            value={selectedTarget ? selectedTarget.id : ""}
                        >
                            <option value="">
                                {filteredCandidates.length === 0
                                    ? entityMergeCopy.detailMerge.noSearchMatches
                                    : entityMergeCopy.detailMerge.targetPlaceholder}
                            </option>
                            {filteredCandidates.map((candidate) => (
                                <option key={candidate.id} value={candidate.id}>
                                    {`${candidate.name} (${entityTypeLabel(candidate.type)})`}
                                </option>
                            ))}
                        </select>
                    </div>

                    <fieldset className="flex flex-col gap-1.5 text-[13px]">
                        <legend className="mb-1 text-[12px] text-muted-foreground">
                            {entityMergeCopy.detailMerge.directionLabel}
                        </legend>
                        <label className="flex items-center gap-2">
                            <input
                                checked={direction === "into-current"}
                                disabled={busy}
                                name="entity-merge-direction"
                                onChange={() => setDirection("into-current")}
                                type="radio"
                            />
                            <span>{entityMergeCopy.detailMerge.directionIntoCurrent}</span>
                        </label>
                        <label className="flex items-center gap-2">
                            <input
                                checked={direction === "into-target"}
                                disabled={busy}
                                name="entity-merge-direction"
                                onChange={() => setDirection("into-target")}
                                type="radio"
                            />
                            <span>{entityMergeCopy.detailMerge.directionCurrentIntoTarget}</span>
                        </label>
                    </fieldset>

                    {plan?.isCrossType && (
                        <div className="rounded-[var(--radius-control)] border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[12px] text-foreground">
                            {entityMergeCopy.detailMerge.crossTypeWarning(
                                entityTypeLabel(plan.canonicalType),
                                entityTypeLabel(plan.obsoleteType),
                            )}
                        </div>
                    )}

                    <div>
                        <Button
                            disabled={busy || plan === null}
                            size="sm"
                            type="submit"
                            variant="outline"
                        >
                            <GitMerge data-icon="inline-start" />
                            {busy
                                ? entityMergeCopy.detailMerge.submittingAction
                                : entityMergeCopy.detailMerge.submitAction}
                        </Button>
                    </div>
                </form>
            )}
        </DetailSection>
    );
}
