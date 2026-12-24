-- Reusable local *Dev database guard & creation step for independent AuthLab project databases
-- (e.g. MackolikDev, NakliyatDev).
-- Designed to run inside a SINGLE sqlcmd session (starting in master) so the exclusive
-- master-scoped Session applock covers CREATE DATABASE, safety checks, AuthLab.Install.sql,
-- and Verify-AuthLabSchema.sql atomically. On any failure or disconnect, SQL Server
-- automatically releases the Session applock.
--
-- Required sqlcmd variables:
--   TargetDatabase  : Local *Dev database name (e.g. MackolikDev)
--   AllowAuthLabDev : '1' to permit AuthLabDev, otherwise '0'
--   CreateDatabase  : '1' to explicitly allow CREATE DATABASE if missing, otherwise '0'
--   HoldSessionLock : '1' to keep the master Session applock held for subsequent batches in
--                     the same sqlcmd session (caller must release in master at session end);
--                     otherwise releases the lock at the end of this script.
SET NOCOUNT ON;

IF DB_NAME() <> N'master'
    THROW 51042, 'Ensure-AuthLabDatabase.sql must start in the master database context.', 1;

IF @@TRANCOUNT > 0 OR (@@OPTIONS & 2) <> 0
    THROW 51020, 'Use a new session without an open transaction.', 1;

IF SERVERPROPERTY('InstanceName') IS NOT NULL
   OR ISNULL(CONVERT(nvarchar(128), SERVERPROPERTY('MachineName')), N'') <> HOST_NAME()
   OR NOT EXISTS (
       SELECT 1 FROM sys.dm_exec_connections
       WHERE session_id = @@SPID
         AND net_transport = N'TCP'
         AND encrypt_option = 'TRUE'
         AND auth_scheme IN ('KERBEROS', 'NTLM')
         AND (client_net_address = local_net_address OR client_net_address IN ('127.0.0.1', '::1'))
   )
    THROW 51021, 'Requires an encrypted local TCP connection using Windows authentication.', 1;

DECLARE @targetDb sysname = N'$(TargetDatabase)';
DECLARE @allowAuthLabDev nvarchar(10) = N'$(AllowAuthLabDev)';
DECLARE @createDatabase nvarchar(10) = N'$(CreateDatabase)';
DECLARE @holdSessionLock nvarchar(10) = N'$(HoldSessionLock)';

-- Local development installer requires strict *Dev naming (4-64 ASCII chars, ending in exact 'Dev').
IF @targetDb IS NULL OR LEN(@targetDb) < 4 OR LEN(@targetDb) > 64
   OR @targetDb LIKE N'%[^A-Za-z0-9_]%'
   OR LEFT(@targetDb, 1) NOT LIKE N'[A-Za-z]'
   OR RIGHT(@targetDb, 3) COLLATE Latin1_General_100_BIN2 <> N'Dev'
    THROW 51027, 'Invalid TargetDatabase name. Local installer requires a 4-64 char ASCII *Dev name (e.g. MackolikDev).', 1;

IF LOWER(@targetDb) IN (N'master', N'model', N'msdb', N'tempdb')
    THROW 51028, 'System databases are forbidden as AuthLab targets.', 1;

IF LOWER(@targetDb) = N'authlabdev' AND @allowAuthLabDev <> N'1'
    THROW 51029, 'AuthLabDev is protected. Pass -AllowAuthLabDev explicitly if intended.', 1;

SET XACT_ABORT ON;

-- Acquire exclusive Session-owned applock in master BEFORE DB_ID / CREATE DATABASE so concurrent
-- installations for the same target database serialize across creation, migrations, and verification.
DECLARE @lockResource nvarchar(255) = N'AuthLab.Setup.' + LOWER(@targetDb);
DECLARE @lockResult int;
EXEC @lockResult = sys.sp_getapplock
    @Resource = @lockResource,
    @LockMode = 'Exclusive',
    @LockOwner = 'Session',
    @LockTimeout = 60000;

IF @lockResult < 0
    THROW 51024, 'Could not acquire exclusive AuthLab setup lock (another setup is active or timed out).', 1;

BEGIN TRY
    DECLARE @quotedDb nvarchar(300) = QUOTENAME(@targetDb);
    DECLARE @created bit = 0;

    IF DB_ID(@targetDb) IS NULL
    BEGIN
        IF @createDatabase <> N'1'
            THROW 51039, 'Target database does not exist. Pass -CreateDatabase explicitly to create a new database.', 1;

        DECLARE @createSql nvarchar(400) = N'CREATE DATABASE ' + @quotedDb + N';';
        EXEC (@createSql);
        SET @created = 1;
    END;

    IF ISNULL(CONVERT(nvarchar(60), DATABASEPROPERTYEX(@targetDb, N'Status')), N'') <> N'ONLINE'
        THROW 51022, 'Target database is not ONLINE.', 1;

    -- Target database safety guard:
    -- 1) Rejects unrecognized existing databases without AuthLab migration history.
    -- 2) Rejects foreign/unknown migrations, skipped/out-of-order migration histories,
    --    and forged migration rows whose core AuthLab objects do not actually exist.
    -- 3) Explicitly ALLOWS project-specific business tables (e.g. FavoriTakimlar) alongside
    --    a valid AuthLab schema without modifying or deleting them.
    DECLARE @guardSql nvarchar(max) = N'
USE ' + @quotedDb + N';
IF DB_NAME() <> @expectedDb OR ISNULL(SCHEMA_NAME(), N'''') <> N''dbo''
    THROW 51023, ''Unexpected database or default schema (dbo required).'', 1;

DECLARE @hasOtherUserObjects bit = CASE
    WHEN EXISTS (
        SELECT 1 FROM sys.objects
        WHERE is_ms_shipped = 0
          AND type IN (''U'', ''V'', ''P'', ''PC'', ''FN'', ''IF'', ''TF'', ''FS'', ''FT'', ''SN'', ''SO'')
          AND NOT (schema_id = SCHEMA_ID(N''dbo'') AND name = N''__EFMigrationsHistory'' AND type = ''U'')
    )
    THEN 1 ELSE 0 END;
DECLARE @hasHistoryTable bit = CASE
    WHEN OBJECT_ID(N''dbo.__EFMigrationsHistory'', N''U'') IS NOT NULL
    THEN 1 ELSE 0 END;

IF @hasOtherUserObjects = 1 AND @hasHistoryTable = 0
    THROW 51025, ''Unrecognized database with existing user objects and no __EFMigrationsHistory. Aborting.'', 1;

IF @hasHistoryTable = 1
BEGIN
    DECLARE @known TABLE (Seq int NOT NULL PRIMARY KEY, MigrationId nvarchar(150) NOT NULL UNIQUE);
    INSERT INTO @known (Seq, MigrationId) VALUES
        (1, N''20261219183824_InitialIdentity''),
        (2, N''20261221205731_Phase3Sessions''),
        (3, N''20261222150010_Phase4AdminAudit''),
        (4, N''20261223175751_RoleChangeAudit''),
        (5, N''20261223190910_SessionPresence''),
        (6, N''20261223201702_SessionRevokeReason''),
        (7, N''20261224142620_PasswordHistory'');

    DECLARE @appliedCount int = (SELECT COUNT(*) FROM dbo.__EFMigrationsHistory);

    IF @appliedCount = 0 AND @hasOtherUserObjects = 1
        THROW 51025, ''Unrecognized database with existing user objects and empty __EFMigrationsHistory. Aborting.'', 1;

    IF @appliedCount > 0
    BEGIN
        -- Reject any foreign/unknown migration IDs.
        IF EXISTS (
            SELECT 1 FROM dbo.__EFMigrationsHistory h
            WHERE NOT EXISTS (SELECT 1 FROM @known k WHERE k.MigrationId = h.MigrationId)
        )
            THROW 51026, ''Incompatible or unknown migration ID found in __EFMigrationsHistory. Aborting.'', 1;

        -- Require a valid contiguous prefix starting from InitialIdentity (1..N, no skipped migrations).
        DECLARE @maxSeq int = (
            SELECT MAX(k.Seq)
            FROM dbo.__EFMigrationsHistory h
            JOIN @known k ON k.MigrationId = h.MigrationId
        );
        IF @maxSeq IS NULL OR @appliedCount <> @maxSeq
            THROW 51040, ''Corrupted or non-contiguous AuthLab migration history detected. Aborting.'', 1;

        -- Anti-forgery check: verify that core AuthLab objects actually exist for every recorded migration.
        -- Extra project-specific business tables (e.g. FavoriTakimlar) are intentionally permitted.
        IF @maxSeq >= 1 AND (
            SELECT COUNT(*) FROM sys.tables
            WHERE schema_id = SCHEMA_ID(N''dbo'')
              AND name IN (
                  N''AspNetUsers'', N''AspNetRoles'', N''AspNetUserClaims'', N''AspNetRoleClaims'',
                  N''AspNetUserLogins'', N''AspNetUserRoles'', N''AspNetUserTokens''
              )
        ) <> 7
            THROW 51041, ''Forged or inconsistent migration history: InitialIdentity tables are missing.'', 1;

        IF @maxSeq >= 2 AND OBJECT_ID(N''dbo.AuthSessions'', N''U'') IS NULL
            THROW 51041, ''Forged or inconsistent migration history: AuthSessions table is missing.'', 1;

        IF @maxSeq >= 3 AND OBJECT_ID(N''dbo.AdminEvents'', N''U'') IS NULL
            THROW 51041, ''Forged or inconsistent migration history: AdminEvents table is missing.'', 1;

        IF @maxSeq >= 4 AND NOT EXISTS (
            SELECT 1 FROM sys.triggers
            WHERE object_id = OBJECT_ID(N''dbo.TR_AuthLab_RoleChanges'', N''TR'')
              AND parent_id = OBJECT_ID(N''dbo.AspNetUserRoles'')
        )
            THROW 51041, ''Forged or inconsistent migration history: TR_AuthLab_RoleChanges trigger is missing.'', 1;

        IF @maxSeq >= 5 AND OBJECT_ID(N''dbo.SessionPresence'', N''U'') IS NULL
            THROW 51041, ''Forged or inconsistent migration history: SessionPresence table is missing.'', 1;

        IF @maxSeq >= 6 AND COL_LENGTH(N''dbo.AuthSessions'', N''RevokeReason'') IS NULL
            THROW 51041, ''Forged or inconsistent migration history: AuthSessions.RevokeReason column is missing.'', 1;

        IF @maxSeq >= 7 AND OBJECT_ID(N''dbo.PasswordHistory'', N''U'') IS NULL
            THROW 51041, ''Forged or inconsistent migration history: PasswordHistory table is missing.'', 1;
    END;
END;
';

    EXEC sp_executesql @guardSql, N'@expectedDb sysname', @expectedDb = @targetDb;

    SELECT @targetDb AS TargetDatabase,
           CASE WHEN @created = 1 THEN N'CREATED' ELSE N'EXISTING_VERIFIED' END AS DatabaseState;

    IF @holdSessionLock <> N'1'
    BEGIN
        EXEC sys.sp_releaseapplock @Resource = @lockResource, @LockOwner = 'Session';
    END;
END TRY
BEGIN CATCH
    -- Explicitly release the master Session applock before rethrowing (connection close also releases it).
    IF DB_NAME() = N'master' AND APPLOCK_MODE('public', @lockResource, 'Session') <> 'NoLock'
        EXEC sys.sp_releaseapplock @Resource = @lockResource, @LockOwner = 'Session';
    THROW;
END CATCH;
GO
