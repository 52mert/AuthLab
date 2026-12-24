BEGIN TRANSACTION;
IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261223190910_SessionPresence'
)
BEGIN
    CREATE TABLE [SessionPresence] (
        [SessionId] uniqueidentifier NOT NULL,
        [SeenAtUtc] datetimeoffset NULL,
        CONSTRAINT [PK_SessionPresence] PRIMARY KEY ([SessionId]),
        CONSTRAINT [FK_SessionPresence_AuthSessions_SessionId] FOREIGN KEY ([SessionId]) REFERENCES [AuthSessions] ([Id]) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261223190910_SessionPresence'
)
BEGIN
    INSERT INTO [SessionPresence] ([SessionId]) SELECT [Id] FROM [AuthSessions] WHERE [RevokedAtUtc] IS NULL AND [ExpiresAtUtc] > SYSUTCDATETIME()
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261223190910_SessionPresence'
)
BEGIN
    INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion])
    VALUES (N'20261223190910_SessionPresence', N'10.0.16');
END;

COMMIT;
GO
