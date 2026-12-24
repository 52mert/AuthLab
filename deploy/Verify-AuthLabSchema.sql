-- Read-only full AuthLab schema verification (Migrations 1..7, all 11 app tables, all 12 PKs,
-- all 11 secondary/unique indexes, key columns & UTC defaults, all 9 named CASCADE FKs,
-- and enabled dbo.TR_AuthLab_RoleChanges trigger).
-- Explicitly allows extra project-specific business tables (e.g. FavoriTakimlar) in the same DB.
-- Never selects user PII, emails, tokens, or password hashes.
SET NOCOUNT ON;

IF ISNULL(SCHEMA_NAME(), N'') <> N'dbo'
    THROW 51030, 'Default schema must be dbo.', 1;

IF OBJECT_ID(N'dbo.__EFMigrationsHistory', N'U') IS NULL
    THROW 51010, 'EF migration history table is missing.', 1;

-- 1. Verify exact set of 7 AuthLab EF Core migrations (no missing and no unexpected foreign IDs).
DECLARE @expectedMigrations TABLE (MigrationId nvarchar(150) NOT NULL PRIMARY KEY);
INSERT INTO @expectedMigrations (MigrationId) VALUES
    (N'20261219183824_InitialIdentity'),
    (N'20261221205731_Phase3Sessions'),
    (N'20261222150010_Phase4AdminAudit'),
    (N'20261223175751_RoleChangeAudit'),
    (N'20261223190910_SessionPresence'),
    (N'20261223201702_SessionRevokeReason'),
    (N'20261224142620_PasswordHistory');

IF EXISTS (
    SELECT 1 FROM @expectedMigrations e
    WHERE NOT EXISTS (SELECT 1 FROM dbo.__EFMigrationsHistory h WHERE h.MigrationId = e.MigrationId)
) OR EXISTS (
    SELECT 1 FROM dbo.__EFMigrationsHistory h
    WHERE NOT EXISTS (SELECT 1 FROM @expectedMigrations e WHERE e.MigrationId = h.MigrationId)
)
    THROW 51011, 'AuthLab EF migration history is incomplete or contains unexpected migrations.', 1;

-- 2. Verify all 11 required AuthLab application tables exist in dbo (extra project tables allowed).
IF (
    SELECT COUNT(*) FROM sys.tables
    WHERE schema_id = SCHEMA_ID(N'dbo')
      AND name IN (
          N'AspNetUsers', N'AspNetRoles', N'AspNetUserClaims', N'AspNetRoleClaims',
          N'AspNetUserLogins', N'AspNetUserRoles', N'AspNetUserTokens',
          N'AuthSessions', N'AdminEvents', N'SessionPresence', N'PasswordHistory'
      )
) <> 11
    THROW 51012, 'AuthLab tables are incomplete (expected 11 required application tables).', 1;

-- 3. Verify primary key constraints exist and are enabled on all 12 AuthLab tables (11 app + __EFMigrationsHistory).
IF (
    SELECT COUNT(*) FROM sys.key_constraints kc
    JOIN sys.indexes i ON i.object_id = kc.parent_object_id AND i.index_id = kc.unique_index_id
    WHERE kc.type = 'PK' AND i.is_disabled = 0
      AND kc.schema_id = SCHEMA_ID(N'dbo')
      AND kc.name IN (
          N'PK___EFMigrationsHistory',
          N'PK_AspNetUsers', N'PK_AspNetRoles', N'PK_AspNetUserClaims', N'PK_AspNetRoleClaims',
          N'PK_AspNetUserLogins', N'PK_AspNetUserRoles', N'PK_AspNetUserTokens',
          N'PK_AuthSessions', N'PK_AdminEvents', N'PK_SessionPresence', N'PK_PasswordHistory'
      )
) <> 12
    THROW 51043, 'One or more AuthLab primary key constraints are missing or disabled.', 1;

-- 4. Verify key AspNetUsers columns, UTC default, and Identity indexes.
DECLARE @users int = OBJECT_ID(N'dbo.AspNetUsers');
DECLARE @roles int = OBJECT_ID(N'dbo.AspNetRoles');

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes i
    JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
    WHERE i.object_id = @users AND i.name = N'EmailIndex'
      AND i.is_unique = 1 AND i.is_disabled = 0 AND i.has_filter = 0
      AND ic.key_ordinal = 1 AND COL_NAME(ic.object_id, ic.column_id) = N'NormalizedEmail'
      AND NOT EXISTS (
          SELECT 1 FROM sys.index_columns k
          WHERE k.object_id = @users AND k.index_id = i.index_id AND k.key_ordinal > 1
      )
)
    THROW 51013, 'Unique normalized EmailIndex is missing or invalid.', 1;

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes i
    JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
    WHERE i.object_id = @users AND i.name = N'UserNameIndex'
      AND i.is_unique = 1 AND i.is_disabled = 0 AND i.has_filter = 1
      AND ic.key_ordinal = 1 AND COL_NAME(ic.object_id, ic.column_id) = N'NormalizedUserName'
)
    THROW 51044, 'Filtered unique UserNameIndex is missing or invalid.', 1;

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes i
    JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
    WHERE i.object_id = @roles AND i.name = N'RoleNameIndex'
      AND i.is_unique = 1 AND i.is_disabled = 0 AND i.has_filter = 1
      AND ic.key_ordinal = 1 AND COL_NAME(ic.object_id, ic.column_id) = N'NormalizedName'
)
    THROW 51045, 'Filtered unique RoleNameIndex is missing or invalid.', 1;

IF (
    SELECT COUNT(*) FROM sys.indexes
    WHERE is_disabled = 0
      AND (
          (object_id = OBJECT_ID(N'dbo.AspNetRoleClaims') AND name = N'IX_AspNetRoleClaims_RoleId')
       OR (object_id = OBJECT_ID(N'dbo.AspNetUserClaims') AND name = N'IX_AspNetUserClaims_UserId')
       OR (object_id = OBJECT_ID(N'dbo.AspNetUserLogins') AND name = N'IX_AspNetUserLogins_UserId')
       OR (object_id = OBJECT_ID(N'dbo.AspNetUserRoles')  AND name = N'IX_AspNetUserRoles_RoleId')
      )
) <> 4
    THROW 51046, 'One or more Identity foreign-key indexes are missing or disabled.', 1;

IF (
    SELECT COUNT(*) FROM sys.columns
    WHERE object_id = @users AND is_nullable = 0 AND TYPE_NAME(user_type_id) = N'nvarchar'
      AND ((name = N'DisplayName' AND max_length = 100)
        OR (name IN (N'Email', N'NormalizedEmail') AND max_length = 512))
) <> 3
    THROW 51014, 'AspNetUsers required columns do not match model.', 1;

IF (
    SELECT COUNT(*) FROM sys.columns
    WHERE object_id = @users
      AND ((name = N'LastPasswordResetRequestUtc' AND TYPE_NAME(user_type_id) = N'datetimeoffset' AND is_nullable = 1)
        OR (name = N'PasswordResetVersion' AND TYPE_NAME(user_type_id) = N'nvarchar' AND max_length = 64 AND is_nullable = 1))
) <> 2
    THROW 51031, 'AspNetUsers Phase 3 password reset columns are missing.', 1;

IF NOT EXISTS (
    SELECT 1 FROM sys.columns c
    JOIN sys.default_constraints d ON d.object_id = c.default_object_id
    WHERE c.object_id = @users AND c.name = N'CreatedAtUtc' AND c.is_nullable = 0
      AND TYPE_NAME(c.user_type_id) = N'datetimeoffset'
      AND d.definition COLLATE Latin1_General_100_CI_AS LIKE N'%TODATETIMEOFFSET%SYSUTCDATETIME%+00:00%'
)
    THROW 51015, 'AspNetUsers UTC timestamp default is missing.', 1;

-- 5. Verify Identity clustered keys stay within SQL Server 900-byte limit.
IF EXISTS (
    SELECT i.object_id FROM sys.indexes i
    JOIN sys.index_columns k ON k.object_id = i.object_id AND k.index_id = i.index_id
    JOIN sys.columns c ON c.object_id = k.object_id AND c.column_id = k.column_id
    WHERE i.type = 1 AND k.key_ordinal > 0 AND OBJECT_SCHEMA_NAME(i.object_id) = N'dbo'
      AND OBJECT_NAME(i.object_id) LIKE N'AspNet%'
    GROUP BY i.object_id HAVING SUM(CONVERT(int, c.max_length)) > 900
)
    THROW 51017, 'Clustered Identity key exceeds 900 bytes.', 1;

-- 6. Verify AuthSessions, SessionPresence, AdminEvents, and PasswordHistory columns & indexes.
DECLARE @sessions int = OBJECT_ID(N'dbo.AuthSessions');
IF (
    SELECT COUNT(*) FROM sys.columns
    WHERE object_id = @sessions
      AND ((name = N'Id' AND TYPE_NAME(user_type_id) = N'uniqueidentifier' AND is_nullable = 0)
        OR (name = N'UserId' AND TYPE_NAME(user_type_id) = N'nvarchar' AND max_length = 256 AND is_nullable = 0)
        OR (name = N'SecurityStamp' AND TYPE_NAME(user_type_id) = N'nvarchar' AND max_length = 512 AND is_nullable = 0)
        OR (name = N'RefreshTokenHash' AND TYPE_NAME(user_type_id) = N'char' AND max_length = 64 AND is_nullable = 0)
        OR (name = N'CreatedAtUtc' AND TYPE_NAME(user_type_id) = N'datetimeoffset' AND is_nullable = 0)
        OR (name = N'ExpiresAtUtc' AND TYPE_NAME(user_type_id) = N'datetimeoffset' AND is_nullable = 0)
        OR (name = N'RevokedAtUtc' AND TYPE_NAME(user_type_id) = N'datetimeoffset' AND is_nullable = 1)
        OR (name = N'RevokeReason' AND TYPE_NAME(user_type_id) = N'varchar' AND max_length = 32 AND is_nullable = 1)
        OR (name = N'Version' AND TYPE_NAME(user_type_id) = N'timestamp' AND is_nullable = 0))
) <> 9
    THROW 51032, 'AuthSessions columns do not match model.', 1;

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = @sessions AND name = N'IX_AuthSessions_RefreshTokenHash'
      AND is_unique = 1 AND is_disabled = 0
)
    THROW 51033, 'AuthSessions unique RefreshTokenHash index is missing.', 1;

IF (
    SELECT COUNT(*) FROM sys.indexes
    WHERE object_id = @sessions AND name IN (N'IX_AuthSessions_ExpiresAtUtc', N'IX_AuthSessions_UserId')
      AND is_disabled = 0
) <> 2
    THROW 51034, 'AuthSessions secondary indexes are incomplete.', 1;

DECLARE @presence int = OBJECT_ID(N'dbo.SessionPresence');
IF (
    SELECT COUNT(*) FROM sys.columns
    WHERE object_id = @presence
      AND ((name = N'SessionId' AND TYPE_NAME(user_type_id) = N'uniqueidentifier' AND is_nullable = 0)
        OR (name = N'SeenAtUtc' AND TYPE_NAME(user_type_id) = N'datetimeoffset' AND is_nullable = 1))
) <> 2
    THROW 51047, 'SessionPresence columns do not match model.', 1;

DECLARE @audit int = OBJECT_ID(N'dbo.AdminEvents');
IF (
    SELECT COUNT(*) FROM sys.columns
    WHERE object_id = @audit
      AND ((name = N'Id' AND TYPE_NAME(user_type_id) = N'bigint' AND is_identity = 1 AND is_nullable = 0)
        OR (name = N'ActorId' AND TYPE_NAME(user_type_id) = N'nvarchar' AND max_length = 256 AND is_nullable = 0)
        OR (name = N'TargetId' AND TYPE_NAME(user_type_id) = N'nvarchar' AND max_length = 256 AND is_nullable = 0)
        OR (name = N'Action' AND TYPE_NAME(user_type_id) = N'nvarchar' AND max_length = 128 AND is_nullable = 0)
        OR (name = N'CreatedUtc' AND TYPE_NAME(user_type_id) = N'datetimeoffset' AND is_nullable = 0))
) <> 5
    THROW 51048, 'AdminEvents columns do not match model.', 1;

DECLARE @pwdHist int = OBJECT_ID(N'dbo.PasswordHistory');
IF (
    SELECT COUNT(*) FROM sys.columns
    WHERE object_id = @pwdHist
      AND ((name = N'Id' AND TYPE_NAME(user_type_id) = N'bigint' AND is_identity = 1 AND is_nullable = 0)
        OR (name = N'UserId' AND TYPE_NAME(user_type_id) = N'nvarchar' AND max_length = 256 AND is_nullable = 0)
        OR (name = N'PasswordHash' AND TYPE_NAME(user_type_id) = N'nvarchar' AND max_length = 2048 AND is_nullable = 0)
        OR (name = N'CreatedAtUtc' AND TYPE_NAME(user_type_id) = N'datetimeoffset' AND is_nullable = 0))
) <> 4
    THROW 51035, 'PasswordHistory columns do not match model.', 1;

IF NOT EXISTS (
    SELECT 1 FROM sys.columns c
    JOIN sys.default_constraints d ON d.object_id = c.default_object_id
    WHERE c.object_id = @pwdHist AND c.name = N'CreatedAtUtc'
      AND d.definition COLLATE Latin1_General_100_CI_AS LIKE N'%TODATETIMEOFFSET%SYSUTCDATETIME%+00:00%'
)
    THROW 51036, 'PasswordHistory UTC default constraint is missing.', 1;

IF (
    SELECT COUNT(*) FROM sys.indexes i
    JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
    WHERE i.object_id = @pwdHist AND i.name = N'IX_PasswordHistory_UserId_CreatedAtUtc_Id' AND i.is_disabled = 0
      AND ((ic.key_ordinal = 1 AND COL_NAME(ic.object_id, ic.column_id) = N'UserId' AND ic.is_descending_key = 0)
        OR (ic.key_ordinal = 2 AND COL_NAME(ic.object_id, ic.column_id) = N'CreatedAtUtc' AND ic.is_descending_key = 1)
        OR (ic.key_ordinal = 3 AND COL_NAME(ic.object_id, ic.column_id) = N'Id' AND ic.is_descending_key = 1))
) <> 3
    THROW 51037, 'PasswordHistory deterministic composite index is missing or misordered.', 1;

-- 7. Verify all 9 named CASCADE foreign keys are enabled, trusted, and point to exact parent/target tables.
IF (
    SELECT COUNT(*) FROM sys.foreign_keys
    WHERE schema_id = SCHEMA_ID(N'dbo')
      AND is_disabled = 0 AND is_not_trusted = 0 AND delete_referential_action = 1
      AND (
          (name = N'FK_AspNetRoleClaims_AspNetRoles_RoleId'     AND parent_object_id = OBJECT_ID(N'dbo.AspNetRoleClaims') AND referenced_object_id = @roles)
       OR (name = N'FK_AspNetUserClaims_AspNetUsers_UserId'     AND parent_object_id = OBJECT_ID(N'dbo.AspNetUserClaims') AND referenced_object_id = @users)
       OR (name = N'FK_AspNetUserLogins_AspNetUsers_UserId'     AND parent_object_id = OBJECT_ID(N'dbo.AspNetUserLogins') AND referenced_object_id = @users)
       OR (name = N'FK_AspNetUserRoles_AspNetRoles_RoleId'      AND parent_object_id = OBJECT_ID(N'dbo.AspNetUserRoles')  AND referenced_object_id = @roles)
       OR (name = N'FK_AspNetUserRoles_AspNetUsers_UserId'      AND parent_object_id = OBJECT_ID(N'dbo.AspNetUserRoles')  AND referenced_object_id = @users)
       OR (name = N'FK_AspNetUserTokens_AspNetUsers_UserId'     AND parent_object_id = OBJECT_ID(N'dbo.AspNetUserTokens') AND referenced_object_id = @users)
       OR (name = N'FK_AuthSessions_AspNetUsers_UserId'         AND parent_object_id = @sessions                          AND referenced_object_id = @users)
       OR (name = N'FK_SessionPresence_AuthSessions_SessionId'  AND parent_object_id = @presence                          AND referenced_object_id = @sessions)
       OR (name = N'FK_PasswordHistory_AspNetUsers_UserId'      AND parent_object_id = @pwdHist                           AND referenced_object_id = @users)
      )
) <> 9
    THROW 51016, 'One or more required AuthLab CASCADE foreign keys are missing, disabled, or untrusted.', 1;

-- 8. Verify TR_AuthLab_RoleChanges trigger exists, is enabled, fires on INSERT/UPDATE/DELETE, and audits to AdminEvents.
DECLARE @triggerId int = OBJECT_ID(N'dbo.TR_AuthLab_RoleChanges', N'TR');
DECLARE @triggerDef nvarchar(max) = OBJECT_DEFINITION(@triggerId);
IF @triggerId IS NULL
   OR NOT EXISTS (
       SELECT 1 FROM sys.triggers
       WHERE object_id = @triggerId
         AND parent_id = OBJECT_ID(N'dbo.AspNetUserRoles')
         AND is_disabled = 0
         AND is_instead_of_trigger = 0
   )
   OR (
       SELECT COUNT(*) FROM sys.trigger_events
       WHERE object_id = @triggerId AND type_desc IN (N'INSERT', N'UPDATE', N'DELETE')
   ) <> 3
   OR @triggerDef IS NULL
   OR @triggerDef NOT LIKE N'%AdminEvents%'
   OR @triggerDef NOT LIKE N'%db-trigger%'
    THROW 51038, 'TR_AuthLab_RoleChanges trigger is missing, disabled, or altered.', 1;

SELECT DB_NAME() AS DatabaseName, COUNT(*) AS AppliedMigrations FROM dbo.__EFMigrationsHistory;
SELECT MigrationId, ProductVersion FROM dbo.__EFMigrationsHistory ORDER BY MigrationId;
SELECT name AS AuthLabTable FROM sys.tables
WHERE schema_id = SCHEMA_ID(N'dbo')
  AND name IN (
      N'__EFMigrationsHistory',
      N'AspNetUsers', N'AspNetRoles', N'AspNetUserClaims', N'AspNetRoleClaims',
      N'AspNetUserLogins', N'AspNetUserRoles', N'AspNetUserTokens',
      N'AuthSessions', N'AdminEvents', N'SessionPresence', N'PasswordHistory'
  )
ORDER BY name;
SELECT name AS ProjectExtraTable FROM sys.tables
WHERE schema_id = SCHEMA_ID(N'dbo') AND is_ms_shipped = 0
  AND name NOT IN (
      N'__EFMigrationsHistory',
      N'AspNetUsers', N'AspNetRoles', N'AspNetUserClaims', N'AspNetRoleClaims',
      N'AspNetUserLogins', N'AspNetUserRoles', N'AspNetUserTokens',
      N'AuthSessions', N'AdminEvents', N'SessionPresence', N'PasswordHistory'
  )
ORDER BY name;
SELECT t.name AS TriggerName, OBJECT_NAME(t.parent_id) AS ParentTable,
       CASE WHEN t.is_disabled = 0 THEN N'ENABLED' ELSE N'DISABLED' END AS TriggerState
FROM sys.triggers t WHERE t.object_id = @triggerId;

PRINT 'OK: Full AuthLab schema verified (7 migrations, 11 app tables, 12 PKs, 11 indexes, 9 CASCADE FKs, enabled role audit trigger).';
GO
