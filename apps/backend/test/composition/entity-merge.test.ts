import { PrismaClient } from "@prisma/client";
import {
    EntityMergeConflictError,
    EntityNotFoundError,
    normalizeEntityName,
} from "@cosmos/backend";
import { describe, expect, it } from "vitest";

import { withRepository } from "../fixtures/storage-index.fixtures.js";

describe("Entity dedup & merge", () => {
    it("normalizes entity names and discovers same-type dedup candidates by normalized name and alias overlap", async () => {
        expect(normalizeEntityName("  Ｏｐｅｎ－ＡＩ  ")).toBe("openai");
        expect(normalizeEntityName("Anthropic, Inc.")).toBe("anthropic inc");

        await withRepository("entity-dedup", async (repository, prisma) => {
            await seedStories(prisma);
            const openAi = await repository.createEntity({ name: "OpenAI", type: "organization" });
            const openAiDup = await repository.createEntity({ name: "open-ai", type: "organization" });
            // Same name in different type MUST NOT be grouped as dedup candidate.
            await repository.createEntity({ name: "OpenAI", type: "product" });

            await repository.linkStoryEntity({ storyId: "story-a", entityId: openAiDup!.entity.id });
            await repository.linkStoryEntity({ storyId: "story-b", entityId: openAiDup!.entity.id });
            await repository.linkStoryEntity({ storyId: "story-c", entityId: openAi!.entity.id });

            const alphabet = await repository.createEntity({
                name: "Alphabet",
                type: "organization",
                alias: "Google",
            });
            const googleInc = await repository.createEntity({
                name: "Google Inc.",
                type: "organization",
                alias: "google",
            });

            const list = await repository.listEntityDedupCandidates();
            expect(list.items).toHaveLength(2);

            const nameGroup = list.items.find((g) => g.matchReason === "normalized_name")!;
            expect(nameGroup.type).toBe("organization");
            expect(nameGroup.entities.map((e) => e.id)).toEqual([
                openAiDup!.entity.id,
                openAi!.entity.id,
            ]);

            const aliasGroup = list.items.find((g) => g.matchReason === "alias_overlap")!;
            expect(aliasGroup.type).toBe("organization");
            expect(new Set(aliasGroup.entities.map((e) => e.id))).toEqual(
                new Set([alphabet!.entity.id, googleInc!.entity.id]),
            );
        });
    });

    it("merges entities across types, migrates stories/relations/aliases, flattens redirects, and guards old IDs", async () => {
        await withRepository("entity-merge", async (repository, prisma) => {
            await seedStories(prisma);
            const canonical = await repository.createEntity({
                name: "OpenAI",
                type: "organization",
                alias: "OpenAI Lab",
            });
            const obsoleteB = await repository.createEntity({
                name: "Open-AI",
                type: "product",
                alias: "OpenAI",
            });
            await repository.addEntityAlias({ entityId: obsoleteB!.entity.id, name: "ChatGPT Maker" });
            await repository.addEntityAlias({ entityId: obsoleteB!.entity.id, name: "OpenAI Lab" });

            const obsoleteC = await repository.createEntity({
                name: "OAI",
                type: "organization",
            });
            const third = await repository.createEntity({
                name: "Microsoft",
                type: "organization",
            });

            const idA = canonical!.entity.id;
            const idB = obsoleteB!.entity.id;
            const idC = obsoleteC!.entity.id;
            const idThird = third!.entity.id;

            // Story links: story-a on both (dedup), story-b only on B (move).
            await repository.linkStoryEntity({ storyId: "story-a", entityId: idA });
            await repository.linkStoryEntity({ storyId: "story-a", entityId: idB });
            await repository.linkStoryEntity({ storyId: "story-b", entityId: idB });

            // Relations:
            // - A -> third (related_to) AND B -> third (related_to) => collision deduplicated
            // - B -> third (acquired_by / works_at) => moved to A -> third
            // - B -> A (related_to) => self-loop dropped
            // - B -> C (related_to) => self-loop dropped when merging [B, C]
            await repository.createEntityRelation({ fromEntityId: idA, toEntityId: idThird, relationType: "related_to" });
            await repository.createEntityRelation({ fromEntityId: idB, toEntityId: idThird, relationType: "related_to" });
            await repository.createEntityRelation({ fromEntityId: idB, toEntityId: idThird, relationType: "works_at" });
            await repository.createEntityRelation({ fromEntityId: idB, toEntityId: idA, relationType: "related_to" });
            await repository.createEntityRelation({ fromEntityId: idB, toEntityId: idC, relationType: "related_to" });

            // First merge C into B, then merge B into A to verify redirect flattening.
            await repository.mergeEntities({
                canonicalEntityId: idB,
                obsoleteEntityIds: [idC],
                actor: "user",
                reason: "step1",
            });

            const merged = await repository.mergeEntities({
                canonicalEntityId: idA,
                obsoleteEntityIds: [idB],
                actor: "user",
                reason: "合并重复实体",
            });

            // Preserves canonical type & name.
            expect(merged.entity.id).toBe(idA);
            expect(merged.entity.type).toBe("organization");
            expect(merged.entity.name).toBe("OpenAI");

            // Aliases merged & deduplicated (canonical's own name excluded), obsolete aliases removed, revisions kept.
            expect(merged.aliases).toEqual(["ChatGPT Maker", "OAI", "Open-AI", "OpenAI Lab"]);
            expect(await prisma.entityAlias.findMany({ where: { entityId: idB } })).toHaveLength(0);
            expect(await prisma.entityAlias.findMany({ where: { entityId: idC } })).toHaveLength(0);
            expect((await prisma.entityRevision.findMany({ where: { entityId: idB } })).length).toBeGreaterThan(0);

            // Story links deduplicated & migrated.
            expect(merged.stories.map((s) => s.storyId).sort()).toEqual(["story-a", "story-b"]);

            // Relations rewritten/deduplicated/self-loops dropped.
            expect(merged.relations).toHaveLength(2);
            expect(merged.relations.map((r) => `${r.fromEntityId}->${r.toEntityId}:${r.relationType}`).sort()).toEqual([
                `${idA}->${idThird}:related_to`,
                `${idA}->${idThird}:works_at`,
            ]);

            // List excludes merged entities; reading old IDs redirects to canonical.
            const listed = await repository.listEntities({ limit: 50 });
            expect(listed.items.map((item) => item.id).sort()).toEqual([idA, idThird].sort());
            expect((await repository.entity(idB))?.entity.id).toBe(idA);
            expect((await repository.entity(idC))?.entity.id).toBe(idA);

            // Redirect chain flattened: C points directly to A.
            const redirectC = await prisma.entityRedirect.findUnique({ where: { id: idC } });
            expect(redirectC?.canonicalEntityId).toBe(idA);

            // Domain event entity.merged.v1 emitted.
            const events = await repository.events({ afterSequence: 0, limit: 50 });
            expect(events.some((event) => {
                if (event.type !== "entity.merged.v1") {
                    return false;
                }
                const payload = event.payload;
                return (
                    typeof payload === "object"
                    && payload !== null
                    && "canonicalEntityId" in payload
                    && payload.canonicalEntityId === idA
                );
            })).toBe(true);
            const persistedEvent = await prisma.domainEvent.findFirst({
                where: { type: "entity.merged.v1", aggregateId: idA },
            });
            expect(persistedEvent?.aggregateType).toBe("Entity");
            // Write protection on merged IDs (409 EntityMergeConflictError).
            await expect(repository.updateEntity({
                entityId: idB,
                baseRevisionId: obsoleteB!.entity.revisionId,
                name: "Mutated",
                type: "product",
            })).rejects.toBeInstanceOf(EntityMergeConflictError);
            await expect(repository.addEntityAlias({ entityId: idB, name: "NewAlias" }))
                .rejects.toBeInstanceOf(EntityMergeConflictError);
            await expect(repository.removeEntityAlias({ entityId: idB, name: "OldAlias" }))
                .rejects.toBeInstanceOf(EntityMergeConflictError);
            await expect(repository.linkStoryEntity({ storyId: "story-c", entityId: idB }))
                .rejects.toBeInstanceOf(EntityMergeConflictError);
            await expect(repository.unlinkStoryEntity({ storyId: "story-a", entityId: idB }))
                .rejects.toBeInstanceOf(EntityMergeConflictError);
            await expect(repository.createEntityRelation({
                fromEntityId: idB,
                toEntityId: idThird,
                relationType: "related_to",
            })).rejects.toBeInstanceOf(EntityMergeConflictError);
            await expect(repository.createEntityRelation({
                fromEntityId: idThird,
                toEntityId: idB,
                relationType: "related_to",
            })).rejects.toBeInstanceOf(EntityMergeConflictError);
            await expect(repository.removeEntityRelation({
                fromEntityId: idB,
                toEntityId: idThird,
                relationType: "related_to",
            })).rejects.toBeInstanceOf(EntityMergeConflictError);

            // Conflict / not-found validations on mergeEntities.
            await expect(repository.mergeEntities({
                canonicalEntityId: idA,
                obsoleteEntityIds: [idA],
            })).rejects.toBeInstanceOf(EntityMergeConflictError);
            await expect(repository.mergeEntities({
                canonicalEntityId: idA,
                obsoleteEntityIds: [idB],
            })).rejects.toBeInstanceOf(EntityMergeConflictError);
            await expect(repository.mergeEntities({
                canonicalEntityId: idB,
                obsoleteEntityIds: [idThird],
            })).rejects.toBeInstanceOf(EntityMergeConflictError);
            await expect(repository.mergeEntities({
                canonicalEntityId: idA,
                obsoleteEntityIds: ["entity-missing"],
            })).rejects.toBeInstanceOf(EntityNotFoundError);
            await expect(repository.mergeEntities({
                canonicalEntityId: "entity-missing",
                obsoleteEntityIds: [idThird],
            })).rejects.toBeInstanceOf(EntityNotFoundError);
        });
    });
});

async function seedStories(prisma: PrismaClient): Promise<void> {
    for (const id of ["source-a", "source-b"]) {
        await prisma.sourceInstance.create({
            data: {
                id,
                name: id,
                kind: "rss",
                sourceDefinitionRef: "source.rss@1",
                operationId: "fetch",
                configJson: "{}",
            },
        });
    }
    for (const [id, sourceId] of [
        ["entry-a", "source-a"],
        ["entry-b", "source-b"],
        ["entry-c", "source-b"],
    ] as const) {
        await prisma.entry.create({
            data: {
                id,
                sourceInstanceId: sourceId,
                canonicalExternalId: `external:${id}`,
            },
        });
        await prisma.entryRevision.create({
            data: {
                id: `er-${id}-1`,
                entryId: id,
                revision: 1,
                title: id,
                contentText: `${id} body`,
                contentFingerprint: `fp-${id}`,
            },
        });
        await prisma.story.create({ data: { id: `story-${id.at(-1)}`, kind: "document" } });
        await prisma.storyRevision.create({
            data: {
                id: `rev-${id.at(-1)}-1`,
                storyId: `story-${id.at(-1)}`,
                revision: 1,
                fingerprint: `fp-story-${id.at(-1)}`,
                title: `Story ${id.at(-1)}`,
                summary: null,
            },
        });
        await prisma.story.update({
            where: { id: `story-${id.at(-1)}` },
            data: { currentRevisionId: `rev-${id.at(-1)}-1` },
        });
        await prisma.entry.update({
            where: { id },
            data: { storyId: `story-${id.at(-1)}`, currentRevisionId: `er-${id}-1` },
        });
    }
}
