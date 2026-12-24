BEGIN TRANSACTION;
IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261224142620_PasswordHistory'
)
BEGIN
    CREATE TABLE [PasswordHistory] (
        [Id] bigint NOT NULL IDENTITY,
        [UserId] nvarchar(128) NOT NULL,
        [PasswordHash] nvarchar(1024) NOT NULL,
        [CreatedAtUtc] datetimeoffset NOT NULL DEFAULT (TODATETIMEOFFSET(SYSUTCDATETIME(), '+00:00')),
        CONSTRAINT [PK_PasswordHistory] PRIMARY KEY ([Id]),
        CONSTRAINT [FK_PasswordHistory_AspNetUsers_UserId] FOREIGN KEY ([UserId]) REFERENCES [AspNetUsers] ([Id]) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261224142620_PasswordHistory'
)
BEGIN
    CREATE INDEX [IX_PasswordHistory_UserId_CreatedAtUtc_Id] ON [PasswordHistory] ([UserId], [CreatedAtUtc] DESC, [Id] DESC);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261224142620_PasswordHistory'
)
BEGIN
    INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion])
    VALUES (N'20261224142620_PasswordHistory', N'10.0.16');
END;

COMMIT;
GO
