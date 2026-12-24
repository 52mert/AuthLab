BEGIN TRANSACTION;
IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261222150010_Phase4AdminAudit'
)
BEGIN
    CREATE TABLE [AdminEvents] (
        [Id] bigint NOT NULL IDENTITY,
        [ActorId] nvarchar(128) NOT NULL,
        [TargetId] nvarchar(128) NOT NULL,
        [Action] nvarchar(64) NOT NULL,
        [CreatedUtc] datetimeoffset NOT NULL,
        CONSTRAINT [PK_AdminEvents] PRIMARY KEY ([Id])
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261222150010_Phase4AdminAudit'
)
BEGIN
    INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion])
    VALUES (N'20261222150010_Phase4AdminAudit', N'10.0.16');
END;

COMMIT;
GO
