BEGIN TRANSACTION;
IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261223201702_SessionRevokeReason'
)
BEGIN
    ALTER TABLE [AuthSessions] ADD [RevokeReason] varchar(32) NULL;
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261223201702_SessionRevokeReason'
)
BEGIN
    INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion])
    VALUES (N'20261223201702_SessionRevokeReason', N'10.0.16');
END;

COMMIT;
GO
