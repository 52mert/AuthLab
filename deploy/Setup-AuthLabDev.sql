-- AuthLabDev only. Run this entire script, in a new SSMS query.
SET NOCOUNT ON;
IF @@TRANCOUNT > 0 OR (@@OPTIONS & 2) <> 0
    THROW 51020, 'Use a new session without an open transaction.', 1;
IF SERVERPROPERTY('InstanceName') IS NOT NULL
   OR ISNULL(CONVERT(nvarchar(128),SERVERPROPERTY('MachineName')),N'') <> HOST_NAME()
   OR NOT EXISTS (SELECT 1 FROM sys.dm_exec_connections
      WHERE session_id = @@SPID AND net_transport = N'TCP' AND encrypt_option = 'TRUE'
        AND auth_scheme IN ('KERBEROS','NTLM')
        AND (client_net_address = local_net_address OR client_net_address IN ('127.0.0.1','::1')))
    THROW 51021, 'Requires an encrypted local TCP connection using Windows authentication.', 1;

SET XACT_ABORT ON;
IF DB_ID(N'AuthLabDev') IS NULL
    EXEC(N'CREATE DATABASE [AuthLabDev]');
IF ISNULL(CONVERT(nvarchar(60),DATABASEPROPERTYEX(N'AuthLabDev',N'Status')),N'') <> N'ONLINE'
    THROW 51022, 'AuthLabDev is not online.', 1;
BEGIN TRY
    BEGIN TRANSACTION;
    EXEC(N'USE [AuthLabDev];
IF DB_NAME() <> N''AuthLabDev'' OR ISNULL(SCHEMA_NAME(),N'''') <> N''dbo''
    THROW 51023, ''Unexpected database or schema.'', 1;
DECLARE @lock int;
EXEC @lock = sys.sp_getapplock @Resource = N''AuthLabDev.InitialIdentity'',
     @LockMode = ''Exclusive'', @LockOwner = ''Transaction'', @LockTimeout = 5000;
IF @lock < 0 THROW 51024, ''Another setup is active.'', 1;
IF EXISTS (SELECT 1 FROM sys.tables WHERE is_ms_shipped = 0)
BEGIN
    IF OBJECT_ID(N''dbo.__EFMigrationsHistory'', N''U'') IS NULL
        THROW 51025, ''Unrecognized database. No schema changes made.'', 1;
    EXEC(N''IF NOT EXISTS (SELECT 1 FROM dbo.__EFMigrationsHistory
            WHERE MigrationId = N''''20261219183824_InitialIdentity'''')
           THROW 51026, ''''Unknown migration history.'''', 1;'');
END;');
    EXEC(N'USE [AuthLabDev];
IF OBJECT_ID(N''[__EFMigrationsHistory]'') IS NULL
BEGIN
    CREATE TABLE [__EFMigrationsHistory] (
        [MigrationId] nvarchar(150) NOT NULL,
        [ProductVersion] nvarchar(32) NOT NULL,
        CONSTRAINT [PK___EFMigrationsHistory] PRIMARY KEY ([MigrationId])
    );
END;');
    EXEC(N'USE [AuthLabDev];
BEGIN TRANSACTION;
IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N''20261219183824_InitialIdentity''
)
BEGIN
    CREATE TABLE [AspNetRoles] (
        [Id] nvarchar(128) NOT NULL,
        [Name] nvarchar(256) NULL,
        [NormalizedName] nvarchar(256) NULL,
        [ConcurrencyStamp] nvarchar(max) NULL,
        CONSTRAINT [PK_AspNetRoles] PRIMARY KEY ([Id])
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N''20261219183824_InitialIdentity''
)
BEGIN
    CREATE TABLE [AspNetUsers] (
        [Id] nvarchar(128) NOT NULL,
        [DisplayName] nvarchar(50) NOT NULL,
        [CreatedAtUtc] datetimeoffset NOT NULL DEFAULT (TODATETIMEOFFSET(SYSUTCDATETIME(), ''+00:00'')),
        [UserName] nvarchar(256) NULL,
        [NormalizedUserName] nvarchar(256) NULL,
        [Email] nvarchar(256) NOT NULL,
        [NormalizedEmail] nvarchar(256) NOT NULL,
        [EmailConfirmed] bit NOT NULL,
        [PasswordHash] nvarchar(max) NULL,
        [SecurityStamp] nvarchar(max) NULL,
        [ConcurrencyStamp] nvarchar(max) NULL,
        [PhoneNumber] nvarchar(max) NULL,
        [PhoneNumberConfirmed] bit NOT NULL,
        [TwoFactorEnabled] bit NOT NULL,
        [LockoutEnd] datetimeoffset NULL,
        [LockoutEnabled] bit NOT NULL,
        [AccessFailedCount] int NOT NULL,
        CONSTRAINT [PK_AspNetUsers] PRIMARY KEY ([Id])
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N''20261219183824_InitialIdentity''
)
BEGIN
    CREATE TABLE [AspNetRoleClaims] (
        [Id] int NOT NULL IDENTITY,
        [RoleId] nvarchar(128) NOT NULL,
        [ClaimType] nvarchar(max) NULL,
        [ClaimValue] nvarchar(max) NULL,
        CONSTRAINT [PK_AspNetRoleClaims] PRIMARY KEY ([Id]),
        CONSTRAINT [FK_AspNetRoleClaims_AspNetRoles_RoleId] FOREIGN KEY ([RoleId]) REFERENCES [AspNetRoles] ([Id]) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N''20261219183824_InitialIdentity''
)
BEGIN
    CREATE TABLE [AspNetUserClaims] (
        [Id] int NOT NULL IDENTITY,
        [UserId] nvarchar(128) NOT NULL,
        [ClaimType] nvarchar(max) NULL,
        [ClaimValue] nvarchar(max) NULL,
        CONSTRAINT [PK_AspNetUserClaims] PRIMARY KEY ([Id]),
        CONSTRAINT [FK_AspNetUserClaims_AspNetUsers_UserId] FOREIGN KEY ([UserId]) REFERENCES [AspNetUsers] ([Id]) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N''20261219183824_InitialIdentity''
)
BEGIN
    CREATE TABLE [AspNetUserLogins] (
        [LoginProvider] nvarchar(128) NOT NULL,
        [ProviderKey] nvarchar(128) NOT NULL,
        [ProviderDisplayName] nvarchar(max) NULL,
        [UserId] nvarchar(128) NOT NULL,
        CONSTRAINT [PK_AspNetUserLogins] PRIMARY KEY ([LoginProvider], [ProviderKey]),
        CONSTRAINT [FK_AspNetUserLogins_AspNetUsers_UserId] FOREIGN KEY ([UserId]) REFERENCES [AspNetUsers] ([Id]) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N''20261219183824_InitialIdentity''
)
BEGIN
    CREATE TABLE [AspNetUserRoles] (
        [UserId] nvarchar(128) NOT NULL,
        [RoleId] nvarchar(128) NOT NULL,
        CONSTRAINT [PK_AspNetUserRoles] PRIMARY KEY ([UserId], [RoleId]),
        CONSTRAINT [FK_AspNetUserRoles_AspNetRoles_RoleId] FOREIGN KEY ([RoleId]) REFERENCES [AspNetRoles] ([Id]) ON DELETE CASCADE,
        CONSTRAINT [FK_AspNetUserRoles_AspNetUsers_UserId] FOREIGN KEY ([UserId]) REFERENCES [AspNetUsers] ([Id]) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N''20261219183824_InitialIdentity''
)
BEGIN
    CREATE TABLE [AspNetUserTokens] (
        [UserId] nvarchar(128) NOT NULL,
        [LoginProvider] nvarchar(128) NOT NULL,
        [Name] nvarchar(128) NOT NULL,
        [Value] nvarchar(max) NULL,
        CONSTRAINT [PK_AspNetUserTokens] PRIMARY KEY ([UserId], [LoginProvider], [Name]),
        CONSTRAINT [FK_AspNetUserTokens_AspNetUsers_UserId] FOREIGN KEY ([UserId]) REFERENCES [AspNetUsers] ([Id]) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N''20261219183824_InitialIdentity''
)
BEGIN
    CREATE INDEX [IX_AspNetRoleClaims_RoleId] ON [AspNetRoleClaims] ([RoleId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N''20261219183824_InitialIdentity''
)
BEGIN
    EXEC(N''CREATE UNIQUE INDEX [RoleNameIndex] ON [AspNetRoles] ([NormalizedName]) WHERE [NormalizedName] IS NOT NULL'');
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N''20261219183824_InitialIdentity''
)
BEGIN
    CREATE INDEX [IX_AspNetUserClaims_UserId] ON [AspNetUserClaims] ([UserId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N''20261219183824_InitialIdentity''
)
BEGIN
    CREATE INDEX [IX_AspNetUserLogins_UserId] ON [AspNetUserLogins] ([UserId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N''20261219183824_InitialIdentity''
)
BEGIN
    CREATE INDEX [IX_AspNetUserRoles_RoleId] ON [AspNetUserRoles] ([RoleId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N''20261219183824_InitialIdentity''
)
BEGIN
    CREATE UNIQUE INDEX [EmailIndex] ON [AspNetUsers] ([NormalizedEmail]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N''20261219183824_InitialIdentity''
)
BEGIN
    EXEC(N''CREATE UNIQUE INDEX [UserNameIndex] ON [AspNetUsers] ([NormalizedUserName]) WHERE [NormalizedUserName] IS NOT NULL'');
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N''20261219183824_InitialIdentity''
)
BEGIN
    INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion])
    VALUES (N''20261219183824_InitialIdentity'', N''10.0.16'');
END;

COMMIT;');
    EXEC(N'USE [AuthLabDev];
-- Read-only schema inspection. No user records or credentials are selected.
SET NOCOUNT ON;
IF OBJECT_ID(N''dbo.__EFMigrationsHistory'', N''U'') IS NULL
    THROW 51010, ''EF migration history is missing.'', 1;

IF NOT EXISTS (SELECT 1 FROM dbo.__EFMigrationsHistory
               WHERE MigrationId = N''20261219183824_InitialIdentity'')
    THROW 51011, ''InitialIdentity was not applied.'', 1;

IF (SELECT COUNT(*) FROM sys.tables WHERE schema_id = SCHEMA_ID(N''dbo'')
    AND name IN (N''AspNetUsers'', N''AspNetRoles'', N''AspNetUserClaims'',
                 N''AspNetRoleClaims'', N''AspNetUserLogins'', N''AspNetUserRoles'',
                 N''AspNetUserTokens'')) <> 7
    THROW 51012, ''Identity tables are incomplete.'', 1;

DECLARE @users int = OBJECT_ID(N''dbo.AspNetUsers'');
IF NOT EXISTS (
    SELECT 1 FROM sys.indexes i
    JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
    WHERE i.object_id = @users AND i.name = N''EmailIndex''
      AND i.is_unique = 1 AND i.is_disabled = 0 AND i.has_filter = 0
      AND ic.key_ordinal = 1 AND COL_NAME(ic.object_id, ic.column_id) = N''NormalizedEmail''
      AND NOT EXISTS (SELECT 1 FROM sys.index_columns k WHERE k.object_id = @users
                      AND k.index_id = i.index_id AND k.key_ordinal > 1))
    THROW 51013, ''Unique normalized email index is missing.'', 1;

IF (SELECT COUNT(*) FROM sys.columns WHERE object_id = @users AND is_nullable = 0
    AND TYPE_NAME(user_type_id) = N''nvarchar''
    AND ((name = N''DisplayName'' AND max_length = 100)
      OR (name IN (N''Email'', N''NormalizedEmail'') AND max_length = 512))) <> 3
    THROW 51014, ''User column requirements do not match the model.'', 1;

IF NOT EXISTS (
    SELECT 1 FROM sys.columns c JOIN sys.default_constraints d ON d.object_id = c.default_object_id
    WHERE c.object_id = @users AND c.name = N''CreatedAtUtc'' AND c.is_nullable = 0
      AND TYPE_NAME(c.user_type_id) = N''datetimeoffset''
      AND d.definition COLLATE Latin1_General_100_CI_AS LIKE N''%TODATETIMEOFFSET%SYSUTCDATETIME%+00:00%'')
    THROW 51015, ''UTC timestamp default is missing.'', 1;

IF EXISTS (
    SELECT i.object_id FROM sys.indexes i
    JOIN sys.index_columns k ON k.object_id = i.object_id AND k.index_id = i.index_id
    JOIN sys.columns c ON c.object_id = k.object_id AND c.column_id = k.column_id
    WHERE i.type = 1 AND k.key_ordinal > 0 AND OBJECT_SCHEMA_NAME(i.object_id) = N''dbo''
      AND OBJECT_NAME(i.object_id) LIKE N''AspNet%''
    GROUP BY i.object_id HAVING SUM(CONVERT(int, c.max_length)) > 900)
    THROW 51017, ''Clustered Identity key exceeds 900 bytes.'', 1;

IF (SELECT COUNT(*) FROM sys.foreign_keys
    WHERE parent_object_id IN (OBJECT_ID(N''dbo.AspNetRoleClaims''), OBJECT_ID(N''dbo.AspNetUserClaims''),
        OBJECT_ID(N''dbo.AspNetUserLogins''), OBJECT_ID(N''dbo.AspNetUserRoles''), OBJECT_ID(N''dbo.AspNetUserTokens''))
      AND referenced_object_id IN (@users, OBJECT_ID(N''dbo.AspNetRoles''))
      AND is_disabled = 0 AND is_not_trusted = 0) <> 6
    THROW 51016, ''Identity foreign keys are incomplete or disabled.'', 1;

SELECT DB_NAME() AS DatabaseName, MigrationId, ProductVersion
FROM dbo.__EFMigrationsHistory WHERE MigrationId = N''20261219183824_InitialIdentity'';
SELECT name AS IdentityTable FROM sys.tables
WHERE schema_id = SCHEMA_ID(N''dbo'') AND name LIKE N''AspNet%'' ORDER BY name;
PRINT ''OK: Identity schema, email index, UTC default and foreign keys.'';');
    COMMIT TRANSACTION;
    SELECT N'AuthLabDev' AS [Target], N'OK' AS [Committed],
           N'7 Identity tables, 6 foreign keys, email index, UTC default' AS [Verified];
END TRY
BEGIN CATCH
    IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
