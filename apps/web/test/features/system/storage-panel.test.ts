import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { HttpCosmosClient } from "@cosmos/api-views";

import { describeBackupKind, formatBackupDetails, formatStorageBytes } from "@/features/system/model/storage-backup";
import { StoragePanel } from "@/features/system/view/storage-panel";
import { systemCopy } from "@/shared/copy/areas/system";

describe("storage backup helpers", () => {
    it("formats byte sizes cleanly", () => {
        expect(formatStorageBytes(512)).toBe("512 B");
        expect(formatStorageBytes(1536)).toBe("1.5 KB");
        expect(formatStorageBytes(12 * 1024)).toBe("12 KB");
    });

    it("distinguishes full and database-only backup labels and restore hints", () => {
        expect(describeBackupKind({ includesBlobs: true })).toEqual({
            badgeLabel: systemCopy.backupTypeFull,
            badgeVariant: "secondary",
            restoreHint: systemCopy.restoreHintFull,
        });
        expect(describeBackupKind({ includesBlobs: false })).toEqual({
            badgeLabel: systemCopy.backupTypeDatabaseOnly,
            badgeVariant: "outline",
            restoreHint: systemCopy.restoreHintDatabaseOnly,
        });
    });

    it("formats database and blob summaries for backup rows", () => {
        expect(formatBackupDetails({
            databaseBytes: 2048,
            blobBytes: 3072,
            blobFileCount: 4,
        })).toEqual({
            databaseLabel: "数据库 2.0 KB",
            blobLabel: "Blob 3.0 KB（4 个文件）",
        });
    });
});

describe("StoragePanel", () => {
    it("renders loading status cleanly on initial server pass", () => {
        const client = {} as HttpCosmosClient;
        const html = renderToStaticMarkup(createElement(StoragePanel, { client }));
        expect(html).toContain("正在读取存储占用…");
    });
});
