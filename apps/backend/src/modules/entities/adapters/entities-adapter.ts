import type { EntityDedupCandidateList, EntityDetail, EntityPage, EntitySummary } from "@cosmos/api-views";
import type { Prisma, PrismaClient } from "@prisma/client";
import {
    EntityNotFoundError,
    EntityRevisionConflictError,
    entityTypes,
    type EntityType,
} from "../../../shared/primitives/index.js";
import { parseJson, requirePrismaTx, type UnitOfWork } from "../../../shared/storage/index.js";
import { appendDomainEventRaw, type DomainEventWriterPort } from "../../workflow/index.js";
import { buildEntityDedupCandidateList } from "../domain/entity-dedup.js";
import { EntityMergeConflictError } from "../domain/entity-errors.js";
import { fingerprintEntityRevision } from "../domain/entity-fingerprint.js";

export class PrismaEntitiesAdapter {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly uow: UnitOfWork,
        private readonly domainEvents: DomainEventWriterPort,
    ) {}

    async resolveCanonicalEntityId(
        db: PrismaClient | Prisma.TransactionClient,
        entityId: string,
    ): Promise<string | null> {
        const visited = new Set<string>();
        let currentId = entityId;
        while (!visited.has(currentId)) {
            visited.add(currentId);
            const redirect = await db.entityRedirect.findUnique({
                where: { id: currentId },
                select: { canonicalEntityId: true },
            });
            if (!redirect) {
                const entity = await db.entity.findUnique({
                    where: { id: currentId },
                    select: { id: true },
                });
                return entity?.id ?? null;
            }
            currentId = redirect.canonicalEntityId;
        }
        return null;
    }

    async assertNotMerged(
        entityId: string,
        db: PrismaClient | Prisma.TransactionClient = this.prisma,
    ): Promise<void> {
        const redirect = await db.entityRedirect.findUnique({
            where: { id: entityId },
            select: { canonicalEntityId: true },
        });
        if (redirect) {
            throw new EntityMergeConflictError(
                `Entity is already merged: ${entityId}`,
            );
        }
    }

    async entity(entityId: string): Promise<EntityDetail | null> {
        const canonicalId = await this.resolveCanonicalEntityId(this.prisma, entityId);
        if (!canonicalId) {
            return null;
        }
        return this.toEntityDetail(canonicalId);
    }
    async toEntityDetail(entityId: string): Promise<EntityDetail | null> {
        const entity = await this.prisma.entity.findUnique({
            where: { id: entityId },
            include: {
                currentRevision: true,
                aliases: {
                    orderBy: { name: "asc" },
                },
                storyLinks: true,
                fromRelations: true,
                toRelations: true,
            },
        });
        if (!entity || !entity.currentRevision) {
            return null;
        }
        const relations = [
            ...entity.fromRelations.map((relation) => ({
                fromEntityId: relation.fromEntityId,
                relationType: relation.relationType,
                toEntityId: relation.toEntityId,
                producer: relation.producer,
                producerVersion: relation.producerVersion,
                confidence: relation.confidence,
                evidence: relation.evidence,
                actor: relation.actorJson == null ? null : parseJson<string>(relation.actorJson),
                reason: relation.reason,
            })),
            ...entity.toRelations.map((relation) => ({
                fromEntityId: relation.fromEntityId,
                relationType: relation.relationType,
                toEntityId: relation.toEntityId,
                producer: relation.producer,
                producerVersion: relation.producerVersion,
                confidence: relation.confidence,
                evidence: relation.evidence,
                actor: relation.actorJson == null ? null : parseJson<string>(relation.actorJson),
                reason: relation.reason,
            })),
        ];
        // 批量取关联 Story 的当前标题：Entity 页要列出「这个实体出现在哪些内容里」，
        // 逐个查询会变成 N+1。
        const linkedStoryIds = entity.storyLinks.map((link) => link.storyId);
        const linkedStories = linkedStoryIds.length === 0
            ? []
            : await this.prisma.story.findMany({
                where: { id: { in: linkedStoryIds } },
                select: { id: true, currentRevision: { select: { title: true } } },
            });
        const titleByStoryId = new Map(
            linkedStories.map((story) => [story.id, story.currentRevision?.title ?? null]),
        );
        return {
            entity: {
                id: entity.id,
                revisionId: entity.currentRevision.id,
                type: entity.currentRevision.type,
                name: entity.currentRevision.name,
            },
            aliases: entity.aliases.map((alias) => alias.name),
            stories: entity.storyLinks.map((link) => ({
                storyId: link.storyId,
                producer: link.producer,
                producerVersion: link.producerVersion,
                confidence: link.confidence,
                evidence: link.evidence,
                actor: link.actorJson == null ? null : parseJson<string>(link.actorJson),
                reason: link.reason,
                title: titleByStoryId.get(link.storyId) ?? null,
            })),
            relations,
        };
    }



    async createEntity(input: {
        name: string;
        type: EntityType;
        alias?: string | null;
        actor?: string | null;
        reason?: string | null;
    }): Promise<EntityDetail | null> {
        if (!(entityTypes as readonly string[]).includes(input.type)) {
            throw new EntityRevisionConflictError(`Unknown entity type: ${input.type}`);
        }
        const aliasName = input.alias?.trim() || null;
        const fingerprint = fingerprintEntityRevision({
            name: input.name,
            type: input.type,
        });
        const entityId = await this.prisma.$transaction(async (tx) => {
            const entity = await tx.entity.create({ data: { type: input.type } });
            const revision = await tx.entityRevision.create({
                data: {
                    entityId: entity.id,
                    revision: 1,
                    fingerprint,
                    actorJson: input.actor == null ? null : JSON.stringify(input.actor),
                    reason: input.reason ?? null,
                    name: input.name,
                    type: input.type,
                },
            });
            await tx.entity.update({
                where: { id: entity.id },
                data: { currentRevisionId: revision.id },
            });
            if (aliasName) {
                await tx.entityAlias.create({
                    data: { entityId: entity.id, name: aliasName },
                });
            }
            await appendDomainEventRaw(tx, {
                type: "entity.created.v1",
                aggregateType: "Entity",
                aggregateId: entity.id,
                payload: {
                    entityId: entity.id,
                    name: input.name,
                    type: input.type,
                    alias: aliasName,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                },
            });
            return entity.id;
        });
        return this.toEntityDetail(entityId);
    }

    async updateEntity(input: {
        entityId: string;
        baseRevisionId: string;
        name: string;
        type: EntityType;
        actor?: string | null;
        reason?: string | null;
    }): Promise<EntityDetail | null> {
        await this.assertNotMerged(input.entityId);
        const entity = await this.prisma.entity.findUnique({
            where: { id: input.entityId },
            include: { currentRevision: true },
        });
        if (!entity) {
            throw new EntityNotFoundError(input.entityId);
        }
        if (!entity.currentRevision || entity.currentRevision.id !== input.baseRevisionId) {
            throw new EntityRevisionConflictError(input.entityId);
        }
        const fingerprint = fingerprintEntityRevision({
            name: input.name,
            type: input.type,
        });
        if (entity.currentRevision.fingerprint === fingerprint) {
            return this.toEntityDetail(input.entityId);
        }
        await this.prisma.$transaction(async (tx) => {
            const latest = await tx.entityRevision.findFirst({
                where: { entityId: input.entityId },
                orderBy: { revision: "desc" },
                select: { revision: true },
            });
            const created = await tx.entityRevision.create({
                data: {
                    entityId: input.entityId,
                    revision: (latest?.revision ?? 0) + 1,
                    fingerprint,
                    actorJson: input.actor == null ? null : JSON.stringify(input.actor),
                    reason: input.reason ?? null,
                    name: input.name,
                    type: input.type,
                },
            });
            await tx.entity.update({
                where: { id: input.entityId },
                data: { currentRevisionId: created.id },
            });
            await appendDomainEventRaw(tx, {
                type: "entity.revision_created.v1",
                aggregateType: "Entity",
                aggregateId: input.entityId,
                payload: {
                    entityId: input.entityId,
                    baseRevisionId: input.baseRevisionId,
                    revision: created.revision,
                    name: input.name,
                    type: input.type,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                },
            });
        });
        return this.toEntityDetail(input.entityId);
    }

    async addEntityAlias(input: {
        entityId: string;
        name: string;
        actor?: string | null;
        reason?: string | null;
    }): Promise<EntityDetail | null> {
        await this.assertNotMerged(input.entityId);
        const entity = await this.prisma.entity.findUnique({
            where: { id: input.entityId },
            select: { id: true },
        });
        if (!entity) {
            throw new EntityNotFoundError(input.entityId);
        }
        await this.prisma.$transaction(async (tx) => {
            const existing = await tx.entityAlias.findUnique({
                where: { entityId_name: { entityId: input.entityId, name: input.name } },
                select: { id: true },
            });
            if (existing) {
                return;
            }
            await tx.entityAlias.create({
                data: { entityId: input.entityId, name: input.name },
            });
            await appendDomainEventRaw(tx, {
                type: "entity.alias_added.v1",
                aggregateType: "Entity",
                aggregateId: input.entityId,
                payload: {
                    entityId: input.entityId,
                    name: input.name,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                },
            });
        });
        return this.toEntityDetail(input.entityId);
    }

    async removeEntityAlias(input: {
        entityId: string;
        name: string;
        actor?: string | null;
        reason?: string | null;
    }): Promise<EntityDetail | null> {
        await this.assertNotMerged(input.entityId);
        const entity = await this.prisma.entity.findUnique({
            where: { id: input.entityId },
            select: { id: true },
        });
        if (!entity) {
            throw new EntityNotFoundError(input.entityId);
        }
        await this.prisma.$transaction(async (tx) => {
            const existing = await tx.entityAlias.findUnique({
                where: { entityId_name: { entityId: input.entityId, name: input.name } },
                select: { id: true },
            });
            if (!existing) {
                return;
            }
            await tx.entityAlias.delete({
                where: { id: existing.id },
            });
            await appendDomainEventRaw(tx, {
                type: "entity.alias_removed.v1",
                aggregateType: "Entity",
                aggregateId: input.entityId,
                payload: {
                    entityId: input.entityId,
                    name: input.name,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                },
            });
        });
        return this.toEntityDetail(input.entityId);
    }

    async listEntities(input: {
        cursor?: string;
        limit: number;
    }): Promise<EntityPage> {
        const parsed = input.cursor ? Number.parseInt(input.cursor, 10) : 0;
        const offset = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
        const redirects = await this.prisma.entityRedirect.findMany({
            select: { id: true },
        });
        const redirectedIds = redirects.map((redirect) => redirect.id);
        const entities = await this.prisma.entity.findMany({
            where: redirectedIds.length === 0 ? undefined : { id: { notIn: redirectedIds } },
            orderBy: { updatedAt: "desc" },
            skip: offset,
            take: input.limit + 1,
            include: {
                currentRevision: true,
                storyLinks: { select: { id: true } },
                fromRelations: { select: { id: true } },
                toRelations: { select: { id: true } },
            },
        });
        const hasNext = entities.length > input.limit;
        const page = hasNext ? entities.slice(0, input.limit) : entities;
        const items: EntityPage["items"] = page.map((entity) => ({
            id: entity.id,
            revisionId: entity.currentRevision?.id ?? "",
            type: entity.currentRevision?.type ?? "",
            name: entity.currentRevision?.name ?? "",
            storyCount: entity.storyLinks.length,
            relationCount: entity.fromRelations.length + entity.toRelations.length,
            updatedAt: entity.updatedAt.toISOString(),
        }));
        return {
            items,
            nextCursor: hasNext ? String(offset + input.limit) : null,
        };
    }

    async listDedupCandidates(): Promise<EntityDedupCandidateList> {
        const redirects = await this.prisma.entityRedirect.findMany({
            select: { id: true },
        });
        const redirectedIds = redirects.map((redirect) => redirect.id);
        const entities = await this.prisma.entity.findMany({
            where: redirectedIds.length === 0 ? undefined : { id: { notIn: redirectedIds } },
            include: {
                currentRevision: true,
                aliases: { select: { name: true } },
                storyLinks: { select: { id: true } },
                fromRelations: { select: { id: true } },
                toRelations: { select: { id: true } },
            },
        });
        const items = entities
            .filter((entity) => entity.currentRevision !== null)
            .map((entity) => {
                const summary: EntitySummary = {
                    id: entity.id,
                    revisionId: entity.currentRevision!.id,
                    type: entity.currentRevision!.type,
                    name: entity.currentRevision!.name,
                    storyCount: entity.storyLinks.length,
                    relationCount: entity.fromRelations.length + entity.toRelations.length,
                    updatedAt: entity.updatedAt.toISOString(),
                };
                return {
                    summary,
                    aliases: entity.aliases.map((alias) => alias.name),
                    updatedAtMs: entity.updatedAt.getTime(),
                };
            });
        return buildEntityDedupCandidateList(items);
    }

    async mergeEntities(input: {
        canonicalEntityId: string;
        obsoleteEntityIds: readonly string[];
        actor?: string | null;
        reason?: string | null;
    }): Promise<EntityDetail> {
        const obsoleteEntityIds = [...new Set(input.obsoleteEntityIds)];
        if (obsoleteEntityIds.length === 0) {
            throw new EntityMergeConflictError("At least one obsoleteEntityId is required.");
        }
        if (obsoleteEntityIds.includes(input.canonicalEntityId)) {
            throw new EntityMergeConflictError(`Cannot merge Entity into itself: ${input.canonicalEntityId}`);
        }

        await this.uow.run(async (txCtx) => {
            const tx = requirePrismaTx(txCtx);
            await this.assertNotMerged(input.canonicalEntityId, tx);
            const canonicalEntity = await tx.entity.findUnique({
                where: { id: input.canonicalEntityId },
                include: {
                    currentRevision: true,
                    aliases: { select: { name: true } },
                },
            });
            if (!canonicalEntity || !canonicalEntity.currentRevision) {
                throw new EntityNotFoundError(input.canonicalEntityId);
            }
            const canonicalName = canonicalEntity.currentRevision.name;
            const canonicalAliasSet = new Set(canonicalEntity.aliases.map((alias) => alias.name));

            for (const obsoleteId of obsoleteEntityIds) {
                await this.assertNotMerged(obsoleteId, tx);
                const obsoleteEntity = await tx.entity.findUnique({
                    where: { id: obsoleteId },
                    include: {
                        currentRevision: true,
                        aliases: { select: { name: true } },
                    },
                });
                if (!obsoleteEntity) {
                    throw new EntityNotFoundError(obsoleteId);
                }

                await this.migrateObsoleteStoryLinks(tx, obsoleteId, input.canonicalEntityId);
                await this.migrateObsoleteRelations(tx, obsoleteId, input.canonicalEntityId);
                await this.mergeObsoleteAliases(
                    tx,
                    obsoleteId,
                    obsoleteEntity.currentRevision?.name ?? null,
                    obsoleteEntity.aliases.map((alias) => alias.name),
                    input.canonicalEntityId,
                    canonicalName,
                    canonicalAliasSet,
                );
                await tx.entityRedirect.updateMany({
                    where: { canonicalEntityId: obsoleteId },
                    data: { canonicalEntityId: input.canonicalEntityId },
                });
                await tx.entityRedirect.create({
                    data: { id: obsoleteId, canonicalEntityId: input.canonicalEntityId },
                });
            }

            await this.domainEvents.append(txCtx, {
                type: "entity.merged.v1",
                aggregateType: "Entity",
                aggregateId: input.canonicalEntityId,
                payload: {
                    canonicalEntityId: input.canonicalEntityId,
                    obsoleteEntityIds,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                },
            });
        });

        const detail = await this.toEntityDetail(input.canonicalEntityId);
        if (!detail) {
            throw new EntityNotFoundError(input.canonicalEntityId);
        }
        return detail;
    }

    private async migrateObsoleteStoryLinks(
        tx: Prisma.TransactionClient,
        obsoleteId: string,
        canonicalEntityId: string,
    ): Promise<void> {
        const obsoleteStoryLinks = await tx.storyEntity.findMany({
            where: { entityId: obsoleteId },
        });
        for (const link of obsoleteStoryLinks) {
            const existing = await tx.storyEntity.findUnique({
                where: {
                    storyId_entityId: {
                        storyId: link.storyId,
                        entityId: canonicalEntityId,
                    },
                },
                select: { id: true },
            });
            if (!existing) {
                await tx.storyEntity.update({
                    where: { id: link.id },
                    data: { entityId: canonicalEntityId },
                });
            } else {
                await tx.storyEntity.delete({
                    where: { id: link.id },
                });
            }
        }
    }

    private async migrateObsoleteRelations(
        tx: Prisma.TransactionClient,
        obsoleteId: string,
        canonicalEntityId: string,
    ): Promise<void> {
        const relations = await tx.entityRelation.findMany({
            where: {
                OR: [
                    { fromEntityId: obsoleteId },
                    { toEntityId: obsoleteId },
                ],
            },
        });
        for (const relation of relations) {
            const newFrom = relation.fromEntityId === obsoleteId ? canonicalEntityId : relation.fromEntityId;
            const newTo = relation.toEntityId === obsoleteId ? canonicalEntityId : relation.toEntityId;
            if (newFrom === newTo) {
                await tx.entityRelation.delete({ where: { id: relation.id } });
                continue;
            }
            const existing = await tx.entityRelation.findUnique({
                where: {
                    fromEntityId_toEntityId_relationType: {
                        fromEntityId: newFrom,
                        toEntityId: newTo,
                        relationType: relation.relationType,
                    },
                },
                select: { id: true },
            });
            if (existing) {
                await tx.entityRelation.delete({ where: { id: relation.id } });
            } else {
                await tx.entityRelation.update({
                    where: { id: relation.id },
                    data: { fromEntityId: newFrom, toEntityId: newTo },
                });
            }
        }
    }

    private async mergeObsoleteAliases(
        tx: Prisma.TransactionClient,
        obsoleteId: string,
        obsoleteName: string | null,
        obsoleteAliasNames: readonly string[],
        canonicalEntityId: string,
        canonicalName: string,
        canonicalAliasSet: Set<string>,
    ): Promise<void> {
        const candidates: string[] = [];
        if (obsoleteName && obsoleteName !== canonicalName) {
            candidates.push(obsoleteName);
        }
        for (const aliasName of obsoleteAliasNames) {
            if (aliasName !== canonicalName) {
                candidates.push(aliasName);
            }
        }
        for (const candidate of candidates) {
            if (canonicalAliasSet.has(candidate)) {
                continue;
            }
            await tx.entityAlias.create({
                data: { entityId: canonicalEntityId, name: candidate },
            });
            canonicalAliasSet.add(candidate);
        }
        await tx.entityAlias.deleteMany({
            where: { entityId: obsoleteId },
        });
    }

}
