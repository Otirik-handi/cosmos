export class EntityMergeConflictError extends Error {
    readonly code = "conflict" as const;

    constructor(message: string) {
        super(message);
        this.name = "EntityMergeConflictError";
    }
}
