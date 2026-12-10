import { describe, expect, it, vi } from "vitest";
import "reflect-metadata";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import {
    EntityMergeConflictError,
    EntityNotFoundError,
    EntityRelationConflictError,
    EntityRevisionConflictError,
} from "@cosmos/backend";
import { EntitiesController } from "../../../src/modules/entities/index.js";
import { withPipes } from "../../fixtures/controller-pipe-invoker.js";

function entityDetailFixture() {
    return {
        entity: { id: "entity-a", revisionId: "rev-e-1", type: "person", name: "Jeff Dean" },
        aliases: ["Jeffrey Dean"],
        stories: [{
            storyId: "story-a", producer: "human", producerVersion: null,
            confidence: 1, evidence: null, actor: "user", reason: null,
        }],
        relations: [{
            fromEntityId: "entity-a", toEntityId: "entity-b", relationType: "founded",
            producer: "human", producerVersion: null, confidence: 0.9, evidence: null, actor: null, reason: null,
        }],
    };
}

function makeController(port: Record<string, unknown>) {
    return withPipes(new EntitiesController(port as never));
}

describe("EntitiesController orchestration", () => {
    it("creates an entity and links stories", async () => {
        const port = {
            createEntity: vi.fn().mockResolvedValue(entityDetailFixture()),
            linkStoryEntity: vi.fn().mockResolvedValue(entityDetailFixture()),
        };
        const ctrl = makeController(port);
        await expect(ctrl.createEntity({ name: "Jeff Dean", type: "person", alias: "Jeffrey Dean", actor: "user" } as never))
            .resolves.toMatchObject({ entity: { id: "entity-a" } });
        expect(port.createEntity).toHaveBeenCalledWith({
            name: "Jeff Dean", type: "person", alias: "Jeffrey Dean", actor: "user", reason: null,
        });

        await expect(ctrl.linkStoryEntity({ storyId: "story-a", entityId: "entity-a" } as never))
            .resolves.toMatchObject({ entity: { id: "entity-a" } });
        expect(port.linkStoryEntity).toHaveBeenCalledWith({
            storyId: "story-a", entityId: "entity-a",
            producer: null, producerVersion: null, confidence: null, evidence: null, actor: null, reason: null,
        });
    });

    it("maps missing entity to 404, conflicts to 409 and malformed commands to 400", async () => {
        await expect(makeController({ entity: vi.fn().mockResolvedValue(null) }).entity("entity-missing"))
            .rejects.toBeInstanceOf(NotFoundException);

        await expect(makeController({
            linkStoryEntity: vi.fn().mockRejectedValue(new EntityNotFoundError("entity-missing")),
        }).linkStoryEntity({ storyId: "story-a", entityId: "entity-missing" } as never))
            .rejects.toBeInstanceOf(NotFoundException);

        await expect(makeController({
            updateEntity: vi.fn().mockRejectedValue(new EntityRevisionConflictError("entity-a")),
        }).updateEntity("entity-a", { baseRevisionId: "rev-e-0", name: "Stale", type: "person" } as never))
            .rejects.toBeInstanceOf(ConflictException);

        await expect(makeController({
            createEntityRelation: vi.fn().mockRejectedValue(new EntityRelationConflictError("distinct")),
        }).createEntityRelation({ fromEntityId: "entity-a", toEntityId: "entity-a", relationType: "related_to" } as never))
            .rejects.toBeInstanceOf(ConflictException);

        await expect(makeController({ createEntity: vi.fn() }).createEntity({ name: "Jeff Dean", type: "superhero" } as never))
            .rejects.toBeInstanceOf(BadRequestException);
    });

    it("lists dedup candidates and merges entities with 409/404/400 mapping", async () => {
        const dedupList = {
            items: [{
                groupKey: "person:entity-a",
                type: "person",
                matchReason: "normalized_name",
                entities: [{
                    id: "entity-a",
                    revisionId: "rev-e-1",
                    type: "person",
                    name: "Jeff Dean",
                    storyCount: 2,
                    relationCount: 1,
                    updatedAt: "2026-12-10T00:00:00.000Z",
                }, {
                    id: "entity-b",
                    revisionId: "rev-e-2",
                    type: "person",
                    name: "jeff-dean",
                    storyCount: 0,
                    relationCount: 0,
                    updatedAt: "2026-12-09T00:00:00.000Z",
                }],
            }],
        };
        const port = {
            listDedupCandidates: vi.fn().mockResolvedValue(dedupList),
            mergeEntities: vi.fn().mockResolvedValue(entityDetailFixture()),
        };
        const ctrl = makeController(port);
        await expect(ctrl.listDedupCandidates()).resolves.toEqual(dedupList);
        await expect(ctrl.mergeEntities({
            canonicalEntityId: "entity-a",
            obsoleteEntityIds: ["entity-b"],
            actor: "user",
            reason: "duplicate",
        } as never)).resolves.toMatchObject({ entity: { id: "entity-a" } });
        expect(port.mergeEntities).toHaveBeenCalledWith({
            canonicalEntityId: "entity-a",
            obsoleteEntityIds: ["entity-b"],
            actor: "user",
            reason: "duplicate",
        });

        await expect(makeController({
            mergeEntities: vi.fn().mockRejectedValue(new EntityMergeConflictError("already merged")),
        }).mergeEntities({ canonicalEntityId: "entity-a", obsoleteEntityIds: ["entity-b"] } as never))
            .rejects.toBeInstanceOf(ConflictException);

        await expect(makeController({
            mergeEntities: vi.fn().mockRejectedValue(new EntityNotFoundError("entity-missing")),
        }).mergeEntities({ canonicalEntityId: "entity-a", obsoleteEntityIds: ["entity-missing"] } as never))
            .rejects.toBeInstanceOf(NotFoundException);

        await expect(makeController({ mergeEntities: vi.fn() }).mergeEntities({
            canonicalEntityId: "entity-a",
            obsoleteEntityIds: [],
        } as never)).rejects.toBeInstanceOf(BadRequestException);
    });

    it("registers static dedup-candidates and merges routes before entities/:entityId", () => {
        const proto = EntitiesController.prototype;
        const methods = Object.getOwnPropertyNames(proto).filter((name) => name !== "constructor");
        const paths = methods
            .map((name) => Reflect.getMetadata("path", proto[name as keyof typeof proto]) as string | undefined)
            .filter((p): p is string => typeof p === "string");
        expect(paths.indexOf("entities/dedup-candidates")).toBeGreaterThan(-1);
        expect(paths.indexOf("entities/merges")).toBeGreaterThan(-1);
        expect(paths.indexOf("entities/:entityId")).toBeGreaterThan(-1);
        expect(paths.indexOf("entities/dedup-candidates")).toBeLessThan(paths.indexOf("entities/:entityId"));
        expect(paths.indexOf("entities/merges")).toBeLessThan(paths.indexOf("entities/:entityId"));
    });
});
