import type { BackupSnapshot } from "@cosmos/api-views";

import { systemCopy } from "@/shared/copy/areas/system";

export function formatStorageBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    const units = ["KB", "MB", "GB"] as const;
    let value = bytes;
    let unit = "B";
    for (const next of units) {
        if (value < 1024) break;
        value /= 1024;
        unit = next;
    }
    return `${value.toFixed(value >= 10 || unit === "B" ? 0 : 1)} ${unit}`;
}

export function describeBackupKind(backup: Pick<BackupSnapshot, "includesBlobs">): {
    badgeLabel: string;
    badgeVariant: "secondary" | "outline";
    restoreHint: string;
} {
    if (backup.includesBlobs) {
        return {
            badgeLabel: systemCopy.backupTypeFull,
            badgeVariant: "secondary",
            restoreHint: systemCopy.restoreHintFull,
        };
    }
    return {
        badgeLabel: systemCopy.backupTypeDatabaseOnly,
        badgeVariant: "outline",
        restoreHint: systemCopy.restoreHintDatabaseOnly,
    };
}

export function formatBackupDetails(
    backup: Pick<BackupSnapshot, "databaseBytes" | "blobBytes" | "blobFileCount">,
): {
    databaseLabel: string;
    blobLabel: string;
} {
    return {
        databaseLabel: systemCopy.backupDatabaseSize(formatStorageBytes(backup.databaseBytes)),
        blobLabel: systemCopy.backupBlobSummary(formatStorageBytes(backup.blobBytes), backup.blobFileCount),
    };
}
