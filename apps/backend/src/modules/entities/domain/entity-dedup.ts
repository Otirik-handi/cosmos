import type {
    EntityDedupCandidateGroup,
    EntityDedupCandidateList,
    EntityDedupMatchReason,
    EntitySummary,
} from "@cosmos/api-views";
import { normalizeEntityName } from "./entity-name-normalization.js";

export interface EntityDedupInputItem {
    summary: EntitySummary;
    aliases: readonly string[];
    updatedAtMs: number;
}

interface IndexedDedupItem {
    summary: EntitySummary;
    updatedAtMs: number;
    normalizedPrimary: string;
    normalizedKeys: string[];
}

class UnionFind {
    private readonly parent: number[];

    constructor(size: number) {
        this.parent = Array.from({ length: size }, (_, index) => index);
    }

    find(index: number): number {
        let root = index;
        while (this.parent[root] !== root) {
            root = this.parent[root]!;
        }
        let cursor = index;
        while (cursor !== root) {
            const next = this.parent[cursor]!;
            this.parent[cursor] = root;
            cursor = next;
        }
        return root;
    }

    union(a: number, b: number): void {
        const rootA = this.find(a);
        const rootB = this.find(b);
        if (rootA !== rootB) {
            this.parent[rootB] = rootA;
        }
    }
}

function buildGroupsForType(
    type: string,
    bucket: readonly EntityDedupInputItem[],
): { group: EntityDedupCandidateGroup; topUpdatedAtMs: number }[] {
    const indexed: IndexedDedupItem[] = bucket.map((item) => {
        const normalizedPrimary = normalizeEntityName(item.summary.name);
        const keySet = new Set<string>();
        if (normalizedPrimary) {
            keySet.add(normalizedPrimary);
        }
        for (const alias of item.aliases) {
            const normalizedAlias = normalizeEntityName(alias);
            if (normalizedAlias) {
                keySet.add(normalizedAlias);
            }
        }
        return {
            summary: item.summary,
            updatedAtMs: item.updatedAtMs,
            normalizedPrimary,
            normalizedKeys: [...keySet],
        };
    });

    const uf = new UnionFind(indexed.length);
    const ownerByKey = new Map<string, number>();
    for (let index = 0; index < indexed.length; index += 1) {
        for (const key of indexed[index]!.normalizedKeys) {
            const owner = ownerByKey.get(key);
            if (owner === undefined) {
                ownerByKey.set(key, index);
            } else {
                uf.union(owner, index);
            }
        }
    }

    const components = new Map<number, IndexedDedupItem[]>();
    for (let index = 0; index < indexed.length; index += 1) {
        const root = uf.find(index);
        const list = components.get(root);
        if (list) {
            list.push(indexed[index]!);
        } else {
            components.set(root, [indexed[index]!]);
        }
    }

    const result: { group: EntityDedupCandidateGroup; topUpdatedAtMs: number }[] = [];
    for (const members of components.values()) {
        if (members.length < 2) {
            continue;
        }
        const primaryCounts = new Map<string, number>();
        for (const member of members) {
            if (member.normalizedPrimary) {
                primaryCounts.set(
                    member.normalizedPrimary,
                    (primaryCounts.get(member.normalizedPrimary) ?? 0) + 1,
                );
            }
        }
        const hasNormalizedNameMatch = [...primaryCounts.values()].some((count) => count >= 2);
        const matchReason: EntityDedupMatchReason = hasNormalizedNameMatch
            ? "normalized_name"
            : "alias_overlap";

        const sorted = [...members].sort((a, b) => {
            if (b.summary.storyCount !== a.summary.storyCount) {
                return b.summary.storyCount - a.summary.storyCount;
            }
            if (b.updatedAtMs !== a.updatedAtMs) {
                return b.updatedAtMs - a.updatedAtMs;
            }
            return a.summary.id.localeCompare(b.summary.id);
        });

        result.push({
            group: {
                groupKey: `${type}:${sorted[0]!.summary.id}`,
                type,
                matchReason,
                entities: sorted.map((entry) => entry.summary),
            },
            topUpdatedAtMs: sorted[0]!.updatedAtMs,
        });
    }
    return result;
}

/**
 * 仅在同一 Entity 类型内基于归一化名称/别名聚组发现重复候选。
 */
export function buildEntityDedupCandidateList(
    items: readonly EntityDedupInputItem[],
): EntityDedupCandidateList {
    const byType = new Map<string, EntityDedupInputItem[]>();
    for (const item of items) {
        const list = byType.get(item.summary.type);
        if (list) {
            list.push(item);
        } else {
            byType.set(item.summary.type, [item]);
        }
    }

    const groups: { group: EntityDedupCandidateGroup; topUpdatedAtMs: number }[] = [];
    for (const [type, bucket] of byType) {
        groups.push(...buildGroupsForType(type, bucket));
    }

    groups.sort((a, b) => {
        const topA = a.group.entities[0]!;
        const topB = b.group.entities[0]!;
        if (topB.storyCount !== topA.storyCount) {
            return topB.storyCount - topA.storyCount;
        }
        if (b.topUpdatedAtMs !== a.topUpdatedAtMs) {
            return b.topUpdatedAtMs - a.topUpdatedAtMs;
        }
        return a.group.groupKey.localeCompare(b.group.groupKey);
    });

    return { items: groups.map((entry) => entry.group) };
}
