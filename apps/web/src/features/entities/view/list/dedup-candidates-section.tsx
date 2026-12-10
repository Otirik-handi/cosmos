"use client";

import { GitMerge } from "lucide-react";
import { useState } from "react";

import type { EntityDedupCandidateGroup } from "@cosmos/api-views";

import { entityTypeLabel } from "@/features/entities";
import { entityMergeCopy } from "@/shared/copy/areas/entities";
import { messages } from "@/shared/copy/messages";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";

type DedupCandidatesSectionProps = {
    groups: readonly EntityDedupCandidateGroup[];
    busyGroupKey: string | null;
    onOpenEntity: (entityId: string) => void;
    onMergeGroup: (group: EntityDedupCandidateGroup, canonicalEntityId: string) => Promise<void>;
};

export function DedupCandidatesSection({
    groups,
    busyGroupKey,
    onOpenEntity,
    onMergeGroup,
}: DedupCandidatesSectionProps) {
    const [selectedCanonicalByGroup, setSelectedCanonicalByGroup] = useState<Record<string, string>>({});

    if (groups.length === 0) {
        return null;
    }

    const resolveCanonicalId = (group: EntityDedupCandidateGroup): string => {
        const chosen = selectedCanonicalByGroup[group.groupKey];
        if (chosen && group.entities.some((item) => item.id === chosen)) {
            return chosen;
        }
        return group.entities[0]?.id ?? "";
    };

    return (
        <section
            aria-label={entityMergeCopy.dedup.sectionTitle}
            className="flex flex-col gap-3 rounded-[var(--radius-card)] border border-border bg-card/50 p-4"
        >
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h2 className="text-[14px] font-medium">{entityMergeCopy.dedup.sectionTitle}</h2>
                <span className="font-mono text-[12px] text-muted-foreground">
                    {entityMergeCopy.dedup.sectionCount(groups.length)}
                </span>
                <p className="w-full text-[12px] text-muted-foreground">
                    {entityMergeCopy.dedup.sectionHint}
                </p>
            </div>

            <div className="flex flex-col gap-3">
                {groups.map((group) => {
                    const canonicalId = resolveCanonicalId(group);
                    const isBusy = busyGroupKey === group.groupKey;
                    const anyBusy = busyGroupKey !== null;
                    const reasonLabel = group.matchReason === "normalized_name"
                        ? entityMergeCopy.dedup.reasonNormalizedName
                        : entityMergeCopy.dedup.reasonAliasOverlap;

                    return (
                        <div
                            className="flex flex-col gap-2 rounded-[var(--radius-control)] border border-border bg-background p-3"
                            key={group.groupKey}
                        >
                            <div className="flex flex-wrap items-center gap-2">
                                <Badge variant="secondary">{entityTypeLabel(group.type)}</Badge>
                                <Badge variant="outline">{reasonLabel}</Badge>
                                <Button
                                    className="ml-auto"
                                    disabled={anyBusy || canonicalId === ""}
                                    onClick={() => void onMergeGroup(group, canonicalId)}
                                    size="sm"
                                    variant="outline"
                                >
                                    <GitMerge data-icon="inline-start" />
                                    {isBusy
                                        ? entityMergeCopy.dedup.mergingGroup
                                        : entityMergeCopy.dedup.mergeGroupAction}
                                </Button>
                            </div>

                            <ul className="flex flex-col gap-1.5">
                                {group.entities.map((candidate) => {
                                    const selected = candidate.id === canonicalId;
                                    return (
                                        <li
                                            className="flex flex-wrap items-center gap-2 text-[13px]"
                                            key={candidate.id}
                                        >
                                            <label className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
                                                <input
                                                    checked={selected}
                                                    disabled={anyBusy}
                                                    name={`dedup-canonical-${group.groupKey}`}
                                                    onChange={() => setSelectedCanonicalByGroup((prev) => ({
                                                        ...prev,
                                                        [group.groupKey]: candidate.id,
                                                    }))}
                                                    type="radio"
                                                />
                                                <span>{entityMergeCopy.dedup.keepAsCanonical}</span>
                                            </label>
                                            <button
                                                className="text-left font-medium hover:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                                                onClick={() => onOpenEntity(candidate.id)}
                                                type="button"
                                            >
                                                {candidate.name}
                                            </button>
                                            {selected && (
                                                <Badge variant="default">
                                                    {entityMergeCopy.dedup.canonicalBadge}
                                                </Badge>
                                            )}
                                            <span className="ml-auto font-mono text-[12px] text-muted-foreground">
                                                {messages.common.storyCount(candidate.storyCount)} ·{" "}
                                                {messages.pages.entities.relationCount(candidate.relationCount)}
                                            </span>
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>
                    );
                })}
            </div>
        </section>
    );
}
