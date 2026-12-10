import type { EntitySummary } from "@cosmos/api-views";

export type EntityMergeDirection = "into-current" | "into-target";

export interface EntityMergePlan {
    canonicalEntityId: string;
    obsoleteEntityIds: readonly [string];
    canonicalName: string;
    obsoleteName: string;
    canonicalType: string;
    obsoleteType: string;
    isCrossType: boolean;
    mergedIntoOther: boolean;
}

export function filterMergeCandidates(
    entities: readonly EntitySummary[],
    currentEntityId: string,
    query: string,
): EntitySummary[] {
    const normalized = query.trim().toLowerCase();
    return entities.filter((item) => {
        if (item.id === currentEntityId) {
            return false;
        }
        if (!normalized) {
            return true;
        }
        return (
            item.name.toLowerCase().includes(normalized)
            || item.type.toLowerCase().includes(normalized)
        );
    });
}

export function resolveEntityMergePlan(input: {
    currentEntity: { id: string; name: string; type: string };
    targetEntity: EntitySummary;
    direction: EntityMergeDirection;
}): EntityMergePlan {
    const { currentEntity, targetEntity, direction } = input;
    const mergedIntoOther = direction === "into-target";
    const canonical = mergedIntoOther ? targetEntity : currentEntity;
    const obsolete = mergedIntoOther ? currentEntity : targetEntity;
    return {
        canonicalEntityId: canonical.id,
        obsoleteEntityIds: [obsolete.id],
        canonicalName: canonical.name,
        obsoleteName: obsolete.name,
        canonicalType: canonical.type,
        obsoleteType: obsolete.type,
        isCrossType: canonical.type !== obsolete.type,
        mergedIntoOther,
    };
}
