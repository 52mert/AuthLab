<#
.SYNOPSIS
    Provisions a dedicated least-privilege SQL Server runtime login and database user for an
    independent AuthLab project *Dev database (e.g. MackolikDev, NakliyatDev).
.DESCRIPTION
    - Prompts interactively for a strong password via Read-Host -AsSecureString (or accepts an
      in-memory [SecureString] via -Password for automated verification). Never prints or logs
      passwords or connection strings.
    - Connects using encrypted local TCP Windows authentication (Encrypt=True;TrustServerCertificate=False).
    - Pre-flight BEFORE creating any login:
        * Verifies Mixed Mode authentication is enabled.
        * Verifies target database exists, is ONLINE, and passes full AuthLab schema verification
          (deploy/Verify-AuthLabSchema.sql).
        * REFUSES to reuse or modify any existing SQL Server login or existing target database user.
        * NEVER touches SQL Server system logins (##MS_*##, sa, NT AUTHORITY\*, etc.).
    - Creates the new server login, database user, and explicit least-privilege grants/denies inside
      ONE explicit SQL Server transaction (SET XACT_ABORT ON; atomic rollback on any pre-commit failure).
    - After COMMIT, connects as the newly created runtime login and verifies effective permissions BEFORE
      reporting success: no server/elevated DB roles, DDL denied (262/229), dbo.AdminEvents UPDATE/DELETE
      denied (229), dbo.__EFMigrationsHistory DML denied (229), and zero access to other user databases.
    - If post-commit verification fails, removes ONLY the exact committed login/user created by this run
      (verified by principal_id and SID) inside an atomic compensating rollback transaction and confirms
      zero leftover principals.
.EXAMPLE
    .\deploy\Provision-ProjectRuntimeLogin.ps1 -DatabaseName MackolikDev -LoginName MackolikDevRuntime
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$DatabaseName,

    [Parameter(Mandatory = $true)]
    [string]$LoginName,

    [string]$Server = 'tcp:localhost,1433',

    [SecureString]$Password,

    [switch]$AllowAuthLabDev
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ($DatabaseName -cnotmatch '^[A-Za-z][A-Za-z0-9_]{0,60}Dev$') {
    throw "Invalid DatabaseName '$DatabaseName'. Use a local 4-64 char ASCII *Dev name (e.g. MackolikDev)."
}
if ($DatabaseName.ToLowerInvariant() -in @('master', 'model', 'msdb', 'tempdb')) {
    throw "System database '$DatabaseName' is forbidden."
}
if ($DatabaseName.Equals('AuthLabDev', [System.StringComparison]::OrdinalIgnoreCase) -and -not $AllowAuthLabDev) {
    throw "AuthLabDev is protected. Pass -AllowAuthLabDev explicitly if intended."
}
if ($LoginName -cnotmatch '^[A-Za-z][A-Za-z0-9_]{2,63}$') {
    throw "Invalid LoginName '$LoginName'. Use 3-64 ASCII letters, digits or underscore (system/## names forbidden)."
}
if ($LoginName.ToLowerInvariant() -in @('sa', 'dbo', 'guest', 'public', 'sys', 'information_schema') -or
    $LoginName -like 'MS_*' -or $LoginName -like '##*') {
    throw "Reserved or system SQL principal name '$LoginName' is forbidden."
}

$verifySchemaScript = Join-Path $PSScriptRoot 'Verify-AuthLabSchema.sql'
if (-not (Test-Path -LiteralPath $verifySchemaScript -PathType Leaf)) {
    throw "Required schema verification script missing: $verifySchemaScript"
}

function Assert-SqlDeniedWithCode {
    param(
        [Parameter(Mandatory = $true)][System.Data.SqlClient.SqlConnection]$Connection,
        [Parameter(Mandatory = $true)][string]$Sql,
        [Parameter(Mandatory = $true)][int[]]$ExpectedErrorCodes,
        [Parameter(Mandatory = $true)][string]$Description
    )
    $cmd = $Connection.CreateCommand()
    $cmd.CommandText = $Sql
    try {
        $null = $cmd.ExecuteNonQuery()
        throw "Permission self-check FAILED: $Description unexpectedly succeeded."
    }
    catch [System.Data.SqlClient.SqlException] {
        $codes = @($_.Exception.Errors | ForEach-Object { [int]$_.Number })
        $matched = $false
        foreach ($c in $codes) {
            if ($ExpectedErrorCodes -contains $c) { $matched = $true; break }
        }
        if (-not $matched) {
            throw "Permission self-check FAILED ($Description): got unexpected SQL error code(s) [$($codes -join ',')] instead of [$($ExpectedErrorCodes -join ',')]."
        }
    }
    finally {
        $cmd.Dispose()
    }
}

$sec1 = $null
$sec2 = $null
if ($null -ne $Password) {
    $sec1 = $Password
    $sec2 = $Password
}
else {
    $sec1 = Read-Host "Enter strong SQL password for '$LoginName' (min 16 chars, upper/lower/digit/symbol)" -AsSecureString
    $sec2 = Read-Host "Confirm SQL password for '$LoginName'" -AsSecureString
}

$bstr1 = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec1)
$bstr2 = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec2)

$loginCreatedByThisRun = $false
$createdPrincipalId = $null
$createdSidHex = $null

try {
    $pw1 = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr1)
    $pw2 = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr2)
    if ($pw1 -cne $pw2) { throw 'Passwords do not match.' }
    if ($pw1.Length -lt 16 -or $pw1 -cnotmatch '[A-Z]' -or $pw1 -cnotmatch '[a-z]' -or $pw1 -notmatch '[0-9]' -or $pw1 -notmatch '[^A-Za-z0-9]') {
        throw 'Password must be at least 16 characters with uppercase, lowercase, digit, and special character.'
    }

    $escapedPw = $pw1.Replace("'", "''")
    $adminConnStr = "Server=$Server;Database=master;Integrated Security=True;Encrypt=True;TrustServerCertificate=False;Persist Security Info=False;Application Name=AuthLab.ProvisionRuntime;Connect Timeout=10"
    $conn = New-Object System.Data.SqlClient.SqlConnection($adminConnStr)
    $conn.Open()

    try {
        # 1. Pre-flight checks BEFORE creating any login:
        #    - Mixed Mode enabled
        #    - Target DB exists and is ONLINE
        #    - Server login does NOT already exist (refuse to reuse/alter existing logins)
        #    - Target DB user does NOT already exist (refuse to reuse/alter existing users)
        $preCmd = $conn.CreateCommand()
        try {
            $preCmd.CommandText = @"
SET NOCOUNT ON;
IF CAST(SERVERPROPERTY('IsIntegratedSecurityOnly') AS int) = 1
    THROW 51050, 'SQL Server is in Windows Authentication only mode. Enable Mixed Mode before creating SQL runtime logins.', 1;
IF DB_ID(N'$DatabaseName') IS NULL
    THROW 51051, 'Target database does not exist. Run Install-AuthLabDatabase.ps1 first.', 1;
IF ISNULL(CONVERT(nvarchar(60), DATABASEPROPERTYEX(N'$DatabaseName', N'Status')), N'') <> N'ONLINE'
    THROW 51052, 'Target database is not ONLINE.', 1;
IF EXISTS (SELECT 1 FROM sys.server_principals WHERE name = N'$LoginName')
    THROW 51053, 'SQL Server login already exists. Refusing to modify or reuse an existing login; choose a new login name.', 1;
"@
            $null = $preCmd.ExecuteNonQuery()
        }
        finally {
            $preCmd.Dispose()
        }

        $preUserCmd = $conn.CreateCommand()
        try {
            $preUserCmd.CommandText = @"
USE [$DatabaseName];
IF EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'$LoginName')
    THROW 51054, 'Database user already exists in target database. Refusing to modify or reuse an existing user.', 1;
"@
            $null = $preUserCmd.ExecuteNonQuery()
        }
        finally {
            $preUserCmd.Dispose()
        }

        # 2. Full AuthLab schema verification on target database BEFORE creating any server login.
        $verifySql = Get-Content -LiteralPath $verifySchemaScript -Raw -Encoding UTF8
        $batches = [regex]::Split($verifySql, '(?im)^\s*GO\s*$') | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
        foreach ($batch in $batches) {
            $vCmd = $conn.CreateCommand()
            try {
                $vCmd.CommandText = "USE [$DatabaseName];`r`n" + $batch
                $null = $vCmd.ExecuteNonQuery()
            }
            finally {
                $vCmd.Dispose()
            }
        }

        # Collect other online user databases for cross-DB isolation verification later.
        $otherUserDbs = New-Object System.Collections.Generic.List[string]
        $listDbCmd = $conn.CreateCommand()
        try {
            $listDbCmd.CommandText = @"
USE [master];
SELECT name FROM sys.databases
WHERE state = 0
  AND name NOT IN (N'master', N'model', N'msdb', N'tempdb')
  AND name <> N'$DatabaseName'
ORDER BY name;
"@
            $rdr = $listDbCmd.ExecuteReader()
            try {
                while ($rdr.Read()) {
                    $otherUserDbs.Add($rdr.GetString(0)) | Out-Null
                }
            }
            finally {
                $rdr.Close()
            }
        }
        finally {
            $listDbCmd.Dispose()
        }

        # 3. Execute CREATE LOGIN, CREATE USER, and all least-privilege GRANT/DENY statements atomically
        #    within ONE explicit SQL Server transaction (CREATE LOGIN supports explicit transactions and
        #    rollback in SQL Server). Real runtime-login connection verification runs immediately after COMMIT.
        $provisionCmd = $conn.CreateCommand()
        try {
            $provisionCmd.CommandText = @"
SET NOCOUNT ON;
SET XACT_ABORT ON;
BEGIN TRY
    BEGIN TRANSACTION;

    USE [master];
    CREATE LOGIN [$LoginName]
        WITH PASSWORD = N'$escapedPw',
             DEFAULT_DATABASE = [$DatabaseName],
             CHECK_POLICY = ON,
             CHECK_EXPIRATION = OFF;

    DECLARE @createdPid int;
    DECLARE @createdSid varchar(100);
    SELECT @createdPid = principal_id, @createdSid = CONVERT(varchar(100), sid, 1)
    FROM sys.server_principals
    WHERE name = N'$LoginName' AND type = 'S';

    IF @createdPid IS NULL OR @createdSid IS NULL
        THROW 51055, 'Failed to record identity of newly created SQL login inside provisioning transaction.', 1;

    USE [$DatabaseName];
    CREATE USER [$LoginName] FOR LOGIN [$LoginName] WITH DEFAULT_SCHEMA = [dbo];

    -- Explicit least-privilege table grants (zero server roles, zero elevated DB roles, zero DDL, zero cross-DB access).
    GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AspNetUsers]      TO [$LoginName];
    GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AspNetRoles]      TO [$LoginName];
    GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AspNetUserRoles]  TO [$LoginName];
    GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AspNetUserClaims] TO [$LoginName];
    GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AspNetRoleClaims] TO [$LoginName];
    GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AspNetUserLogins] TO [$LoginName];
    GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AspNetUserTokens] TO [$LoginName];
    GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AuthSessions]     TO [$LoginName];
    GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[SessionPresence]  TO [$LoginName];
    GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[PasswordHistory]  TO [$LoginName];

    -- Append-only AdminEvents (also used by TR_AuthLab_RoleChanges trigger).
    GRANT SELECT, INSERT ON OBJECT::[dbo].[AdminEvents] TO [$LoginName];
    DENY  UPDATE, DELETE ON OBJECT::[dbo].[AdminEvents] TO [$LoginName];

    -- Read-only migration history.
    GRANT SELECT ON OBJECT::[dbo].[__EFMigrationsHistory] TO [$LoginName];
    DENY  INSERT, UPDATE, DELETE ON OBJECT::[dbo].[__EFMigrationsHistory] TO [$LoginName];

    COMMIT TRANSACTION;

    SELECT @createdPid AS principal_id, @createdSid AS sid_hex;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0
        ROLLBACK TRANSACTION;
    THROW;
END CATCH;
"@
            $rdr = $provisionCmd.ExecuteReader()
            try {
                if (-not $rdr.Read()) {
                    throw "Provisioning transaction did not return created login identity for '$LoginName'."
                }
                $createdPrincipalId = [int]$rdr.GetInt32(0)
                $createdSidHex = $rdr.GetString(1)
                $loginCreatedByThisRun = $true
            }
            finally {
                $rdr.Close()
            }
        }
        finally {
            $provisionCmd.Dispose()
        }

        # 4. Post-commit self-verification: connect AS the newly committed runtime login and verify
        #    effective permissions BEFORE reporting success. Any failure triggers compensating cleanup.
        $rtConnStr = $null
        $rtConn = $null
        try {
            $rtSb = New-Object System.Data.SqlClient.SqlConnectionStringBuilder
            $rtSb['Server'] = $Server
            $rtSb['Database'] = $DatabaseName
            $rtSb['User ID'] = $LoginName
            $rtSb['Password'] = $pw1
            $rtSb['Encrypt'] = $true
            $rtSb['TrustServerCertificate'] = $false
            $rtSb['Persist Security Info'] = $false
            $rtSb['Pooling'] = $false
            $rtSb['Application Name'] = 'AuthLab.ProvisionRuntime.Verify'
            $rtSb['Connect Timeout'] = 10
            $rtConnStr = $rtSb.ConnectionString

            $rtConn = New-Object System.Data.SqlClient.SqlConnection($rtConnStr)
            $rtConn.Open()

            $roleCmd = $rtConn.CreateCommand()
            try {
                $roleCmd.CommandText = @"
SET NOCOUNT ON;
SELECT
    DB_NAME(),
    ORIGINAL_LOGIN(),
    ISNULL(IS_SRVROLEMEMBER('sysadmin'), 0) +
    ISNULL(IS_SRVROLEMEMBER('securityadmin'), 0) +
    ISNULL(IS_SRVROLEMEMBER('serveradmin'), 0) +
    ISNULL(IS_SRVROLEMEMBER('setupadmin'), 0) +
    ISNULL(IS_SRVROLEMEMBER('processadmin'), 0) +
    ISNULL(IS_SRVROLEMEMBER('diskadmin'), 0) +
    ISNULL(IS_SRVROLEMEMBER('dbcreator'), 0) +
    ISNULL(IS_SRVROLEMEMBER('bulkadmin'), 0) AS elevated_server_roles,
    ISNULL(IS_MEMBER('db_owner'), 0) +
    ISNULL(IS_MEMBER('db_ddladmin'), 0) +
    ISNULL(IS_MEMBER('db_securityadmin'), 0) +
    ISNULL(IS_MEMBER('db_accessadmin'), 0) +
    ISNULL(IS_MEMBER('db_backupoperator'), 0) AS elevated_db_roles;
"@
                $rdr = $roleCmd.ExecuteReader()
                try {
                    if (-not $rdr.Read()) { throw 'Runtime permission role verification returned no row.' }
                    $actualDb = $rdr.GetString(0)
                    $actualLogin = $rdr.GetString(1)
                    $elevSrv = [int]$rdr.GetInt32(2)
                    $elevDb = [int]$rdr.GetInt32(3)
                    if (-not $actualDb.Equals($DatabaseName, [System.StringComparison]::OrdinalIgnoreCase)) {
                        throw "Runtime login connected to unexpected database '$actualDb' instead of '$DatabaseName'."
                    }
                    if (-not $actualLogin.Equals($LoginName, [System.StringComparison]::OrdinalIgnoreCase)) {
                        throw "Runtime session authenticated as unexpected login '$actualLogin'."
                    }
                    if ($elevSrv -ne 0 -or $elevDb -ne 0) {
                        throw "Runtime login '$LoginName' holds elevated roles (server=$elevSrv, db=$elevDb)."
                    }
                }
                finally {
                    $rdr.Close()
                }
            }
            finally {
                $roleCmd.Dispose()
            }

            # Verify expected read access works on target database
            $readCmd = $rtConn.CreateCommand()
            try {
                $readCmd.CommandText = "SELECT TOP 1 1 FROM [dbo].[AspNetUsers]; SELECT TOP 1 1 FROM [dbo].[__EFMigrationsHistory];"
                $null = $readCmd.ExecuteScalar()
            }
            finally {
                $readCmd.Dispose()
            }

            # Verify DDL, AdminEvents mutation, and __EFMigrationsHistory mutation are strictly denied
            Assert-SqlDeniedWithCode -Connection $rtConn -Sql "CREATE TABLE [dbo].[__AuthLabRuntimeDdlCheck] (Id int NOT NULL);" -ExpectedErrorCodes @(262, 229) -Description 'DDL CREATE TABLE'
            Assert-SqlDeniedWithCode -Connection $rtConn -Sql "UPDATE [dbo].[AdminEvents] SET [Action] = [Action] WHERE 1 = 0;" -ExpectedErrorCodes @(229) -Description 'UPDATE dbo.AdminEvents'
            Assert-SqlDeniedWithCode -Connection $rtConn -Sql "DELETE FROM [dbo].[AdminEvents] WHERE 1 = 0;" -ExpectedErrorCodes @(229) -Description 'DELETE dbo.AdminEvents'
            Assert-SqlDeniedWithCode -Connection $rtConn -Sql "INSERT INTO [dbo].[__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'__perm_check', N'0');" -ExpectedErrorCodes @(229) -Description 'INSERT dbo.__EFMigrationsHistory'
            Assert-SqlDeniedWithCode -Connection $rtConn -Sql "UPDATE [dbo].[__EFMigrationsHistory] SET [ProductVersion] = [ProductVersion] WHERE 1 = 0;" -ExpectedErrorCodes @(229) -Description 'UPDATE dbo.__EFMigrationsHistory'
            Assert-SqlDeniedWithCode -Connection $rtConn -Sql "DELETE FROM [dbo].[__EFMigrationsHistory] WHERE 1 = 0;" -ExpectedErrorCodes @(229) -Description 'DELETE dbo.__EFMigrationsHistory'

            # Verify ZERO access to every other user database (especially AuthLabDev / other projects)
            foreach ($otherDb in $otherUserDbs) {
                $accCmd = $rtConn.CreateCommand()
                try {
                    $accCmd.CommandText = "SELECT ISNULL(HAS_DBACCESS(@db), 0);"
                    $null = $accCmd.Parameters.AddWithValue('@db', $otherDb)
                    $hasAccess = [int]$accCmd.ExecuteScalar()
                    if ($hasAccess -eq 1) {
                        throw "Cross-database isolation check FAILED: runtime login '$LoginName' has HAS_DBACCESS=1 on '$otherDb'."
                    }
                }
                finally {
                    $accCmd.Dispose()
                }
            }
            if ($otherUserDbs -contains 'AuthLabDev') {
                Assert-SqlDeniedWithCode -Connection $rtConn -Sql "SELECT TOP 1 1 FROM [AuthLabDev].[dbo].[AspNetUsers];" -ExpectedErrorCodes @(916, 229) -Description 'cross-DB SELECT AuthLabDev.dbo.AspNetUsers'
            }

            $rtConn.Close()
            $rtConn.Dispose()
            $rtConn = $null
        }
        catch {
            $primaryError = $_
            if ($null -ne $rtConn) {
                try { $rtConn.Close() } finally { $rtConn.Dispose(); $rtConn = $null }
            }

            # Post-commit compensating rollback: remove ONLY the exact committed user & login created by
            # this run (verified by principal_id & SID) inside one transaction and verify zero leftovers.
            if ($loginCreatedByThisRun) {
                $cleanupErrors = New-Object System.Collections.Generic.List[string]
                try {
                    $rollbackCmd = $conn.CreateCommand()
                    try {
                        $rollbackCmd.CommandText = @"
SET NOCOUNT ON;
SET XACT_ABORT ON;
BEGIN TRY
    BEGIN TRANSACTION;

    USE [$DatabaseName];
    IF EXISTS (
        SELECT 1 FROM sys.database_principals
        WHERE name = N'$LoginName' AND CONVERT(varchar(100), sid, 1) = N'$createdSidHex'
    )
        DROP USER [$LoginName];

    USE [master];
    IF EXISTS (
        SELECT 1 FROM sys.server_principals
        WHERE name = N'$LoginName'
          AND principal_id = $createdPrincipalId
          AND CONVERT(varchar(100), sid, 1) = N'$createdSidHex'
          AND type = 'S'
    )
        DROP LOGIN [$LoginName];

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0
        ROLLBACK TRANSACTION;
    THROW;
END CATCH;

DECLARE @remLogin int = (SELECT COUNT(*) FROM sys.server_principals WHERE name = N'$LoginName' AND principal_id = $createdPrincipalId);
USE [$DatabaseName];
DECLARE @remUser int = (SELECT COUNT(*) FROM sys.database_principals WHERE name = N'$LoginName');
SELECT @remLogin + @remUser;
"@
                        $remaining = [int]$rollbackCmd.ExecuteScalar()
                        if ($remaining -ne 0) {
                            $cleanupErrors.Add("Compensating rollback left $remaining principal(s) for '$LoginName'.") | Out-Null
                        }
                    }
                    finally {
                        $rollbackCmd.Dispose()
                    }
                }
                catch {
                    $cleanupErrors.Add("Compensating rollback failed for '$LoginName': $($_.Exception.Message)") | Out-Null
                }

                if ($cleanupErrors.Count -gt 0) {
                    throw "Provisioning failed ($($primaryError.Exception.Message)) AND rollback cleanup reported errors: $($cleanupErrors -join ' | ')"
                }
            }
            throw
        }
    }
    finally {
        $conn.Dispose()
    }
}
finally {
    $pw1 = $null; $pw2 = $null; $escapedPw = $null; $rtConnStr = $null
    if ($bstr1 -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr1) }
    if ($bstr2 -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr2) }
}

Write-Host "OK: Least-privilege runtime login '$LoginName' (principal_id=$createdPrincipalId) provisioned and self-verified for '$DatabaseName'."
Write-Host "    - Verified: no sysadmin/server roles, no db_owner/db_ddladmin, DDL denied, zero cross-database access."
Write-Host "    - Verified: dbo.AdminEvents is append-only (UPDATE/DELETE denied) and dbo.__EFMigrationsHistory is read-only."
Write-Host "Use Start-MackolikApi.ps1 (interactive password prompt) or set MACKOLIK_SQL_CONNECTION in your local session only (never commit passwords to Git)."
