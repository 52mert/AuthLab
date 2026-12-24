-- Read-only schema inspection. No user records or credentials are selected.
SET NOCOUNT ON;
IF OBJECT_ID(N'dbo.__EFMigrationsHistory', N'U') IS NULL
    THROW 51010, 'EF migration history is missing.', 1;

IF NOT EXISTS (SELECT 1 FROM dbo.__EFMigrationsHistory
               WHERE MigrationId = N'20261219183824_InitialIdentity')
    THROW 51011, 'InitialIdentity was not applied.', 1;

IF (SELECT COUNT(*) FROM sys.tables WHERE schema_id = SCHEMA_ID(N'dbo')
    AND name IN (N'AspNetUsers', N'AspNetRoles', N'AspNetUserClaims',
                 N'AspNetRoleClaims', N'AspNetUserLogins', N'AspNetUserRoles',
                 N'AspNetUserTokens')) <> 7
    THROW 51012, 'Identity tables are incomplete.', 1;

DECLARE @users int = OBJECT_ID(N'dbo.AspNetUsers');
IF NOT EXISTS (
    SELECT 1 FROM sys.indexes i
    JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
    WHERE i.object_id = @users AND i.name = N'EmailIndex'
      AND i.is_unique = 1 AND i.is_disabled = 0 AND i.has_filter = 0
      AND ic.key_ordinal = 1 AND COL_NAME(ic.object_id, ic.column_id) = N'NormalizedEmail'
      AND NOT EXISTS (SELECT 1 FROM sys.index_columns k WHERE k.object_id = @users
                      AND k.index_id = i.index_id AND k.key_ordinal > 1))
    THROW 51013, 'Unique normalized email index is missing.', 1;

IF (SELECT COUNT(*) FROM sys.columns WHERE object_id = @users AND is_nullable = 0
    AND TYPE_NAME(user_type_id) = N'nvarchar'
    AND ((name = N'DisplayName' AND max_length = 100)
      OR (name IN (N'Email', N'NormalizedEmail') AND max_length = 512))) <> 3
    THROW 51014, 'User column requirements do not match the model.', 1;

IF NOT EXISTS (
    SELECT 1 FROM sys.columns c JOIN sys.default_constraints d ON d.object_id = c.default_object_id
    WHERE c.object_id = @users AND c.name = N'CreatedAtUtc' AND c.is_nullable = 0
      AND TYPE_NAME(c.user_type_id) = N'datetimeoffset'
      AND d.definition COLLATE Latin1_General_100_CI_AS LIKE N'%TODATETIMEOFFSET%SYSUTCDATETIME%+00:00%')
    THROW 51015, 'UTC timestamp default is missing.', 1;

IF EXISTS (
    SELECT i.object_id FROM sys.indexes i
    JOIN sys.index_columns k ON k.object_id = i.object_id AND k.index_id = i.index_id
    JOIN sys.columns c ON c.object_id = k.object_id AND c.column_id = k.column_id
    WHERE i.type = 1 AND k.key_ordinal > 0 AND OBJECT_SCHEMA_NAME(i.object_id) = N'dbo'
      AND OBJECT_NAME(i.object_id) LIKE N'AspNet%'
    GROUP BY i.object_id HAVING SUM(CONVERT(int, c.max_length)) > 900)
    THROW 51017, 'Clustered Identity key exceeds 900 bytes.', 1;

IF (SELECT COUNT(*) FROM sys.foreign_keys
    WHERE parent_object_id IN (OBJECT_ID(N'dbo.AspNetRoleClaims'), OBJECT_ID(N'dbo.AspNetUserClaims'),
        OBJECT_ID(N'dbo.AspNetUserLogins'), OBJECT_ID(N'dbo.AspNetUserRoles'), OBJECT_ID(N'dbo.AspNetUserTokens'))
      AND referenced_object_id IN (@users, OBJECT_ID(N'dbo.AspNetRoles'))
      AND is_disabled = 0 AND is_not_trusted = 0) <> 6
    THROW 51016, 'Identity foreign keys are incomplete or disabled.', 1;

SELECT DB_NAME() AS DatabaseName, MigrationId, ProductVersion
FROM dbo.__EFMigrationsHistory WHERE MigrationId = N'20261219183824_InitialIdentity';
SELECT name AS IdentityTable FROM sys.tables
WHERE schema_id = SCHEMA_ID(N'dbo') AND name LIKE N'AspNet%' ORDER BY name;
PRINT 'OK: Identity schema, email index, UTC default and foreign keys.';
GO
