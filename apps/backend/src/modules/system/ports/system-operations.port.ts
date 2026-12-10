import type {
    BackupSnapshot,
    CreateBackupCommand,
    HealthResponse,
    StorageStats,
    UserDataExport,
} from "@cosmos/api-views";

export interface SystemOperationsPort {
    health(): Promise<HealthResponse>;
    getStorageStats(): Promise<StorageStats>;
    listBackups(): Promise<readonly BackupSnapshot[]>;
    createBackup(options?: CreateBackupCommand): Promise<BackupSnapshot>;
    restoreBackup(backupId: string): Promise<void>;
    exportUserData(): Promise<UserDataExport>;
}
