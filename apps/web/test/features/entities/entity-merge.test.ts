import { describe, expect, it } from "vitest";

import {
    filterMergeCandidates,
    resolveEntityMergePlan,
} from "@/features/entities/model/entity-merge";
import { entityMergeCopy } from "@/shared/copy/areas/entities";
import { findBannedTerms } from "@/shared/copy/scan";

function summaryFixture(id: string, name: string, type: string) {
    return {
        id,
        revisionId: `rev-${id}`,
        name,
        type,
        storyCount: 1,
        relationCount: 0,
        updatedAt: "2026-12-10T00:00:00.000Z",
    };
}

describe("Entity merge frontend model & copy", () => {
    it("filters out current entity and matches name/type case-insensitively", () => {
        const items = [
            summaryFixture("e1", "OpenAI", "organization"),
            summaryFixture("e2", "Open-AI", "product"),
            summaryFixture("e3", "Anthropic", "organization"),
        ];
        expect(filterMergeCandidates(items, "e1", "").map((i) => i.id)).toEqual(["e2", "e3"]);
        expect(filterMergeCandidates(items, "e1", "open").map((i) => i.id)).toEqual(["e2"]);
        expect(filterMergeCandidates(items, "e1", "ORGANIZATION").map((i) => i.id)).toEqual(["e3"]);
    });

    it("plans merge direction and detects cross-type merges", () => {
        const current = { id: "e1", name: "OpenAI", type: "organization" };
        const target = summaryFixture("e2", "Open-AI", "product");

        const intoCurrent = resolveEntityMergePlan({
            currentEntity: current,
            targetEntity: target,
            direction: "into-current",
        });
        expect(intoCurrent).toEqual({
            canonicalEntityId: "e1",
            obsoleteEntityIds: ["e2"],
            canonicalName: "OpenAI",
            obsoleteName: "Open-AI",
            canonicalType: "organization",
            obsoleteType: "product",
            isCrossType: true,
            mergedIntoOther: false,
        });

        const intoTarget = resolveEntityMergePlan({
            currentEntity: current,
            targetEntity: target,
            direction: "into-target",
        });
        expect(intoTarget).toEqual({
            canonicalEntityId: "e2",
            obsoleteEntityIds: ["e1"],
            canonicalName: "Open-AI",
            obsoleteName: "OpenAI",
            canonicalType: "product",
            obsoleteType: "organization",
            isCrossType: true,
            mergedIntoOther: true,
        });
    });

    it("keeps entityMergeCopy free of banned UI terms", () => {
        const problems: string[] = [];
        const visit = (value: unknown, path: string): void => {
            if (typeof value === "string") {
                for (const term of findBannedTerms(value)) {
                    problems.push(`${path}: ${term}`);
                }
            } else if (typeof value === "function") {
                visit((value as (...args: unknown[]) => unknown)("示例", 2), path);
            } else if (value && typeof value === "object") {
                for (const [key, item] of Object.entries(value)) {
                    visit(item, `${path}.${key}`);
                }
            }
        };
        visit(entityMergeCopy, "entityMergeCopy");
        expect(problems).toEqual([]);
    });
});
