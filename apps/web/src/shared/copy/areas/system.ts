/**
 * 系统运维与存储备份文案（OPS-004）。
 */
export const systemCopy = {
    includeBlobsLabel: "包含媒体/原始证据（Blob）",
    backupTypeFull: "完整备份（含 Blob）",
    backupTypeDatabaseOnly: "仅数据库",
    backupCreatedFull: "已创建完整备份（含 Blob）。",
    backupDatabaseSize: (size: string) => `数据库 ${size}`,
    backupBlobSummary: (size: string, fileCount: number) => `Blob ${size}（${fileCount} 个文件）`,
    restoreHintFull: "恢复时将同时恢复数据库与 Blob，并先创建恢复前保护备份。",
    restoreHintDatabaseOnly: "恢复时仅恢复数据库，保留当前 Blob 不变，并先创建恢复前保护备份。",
} as const;
