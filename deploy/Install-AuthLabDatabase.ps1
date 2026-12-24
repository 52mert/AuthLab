<#
.SYNOPSIS
    Repeatable, concurrency-safe, idempotent local SQL Server installer and verifier for independent
    AuthLab *Dev project databases (e.g. MackolikDev, NakliyatDev).
.DESCRIPTION
    - Enforces local *Dev database naming (4-64 ASCII chars ending in 'Dev').
    - Enforces encrypted local TCP Windows authentication (-E -N -I -b).
    - Protects system databases and AuthLabDev by default unless -AllowAuthLabDev is passed explicitly.
    - Requires -CreateDatabase explicitly before creating a new database (prevents silent DB creation on typos).
    - Runs database ensure/creation, safety guard, deploy/AuthLab.Install.sql, and deploy/Verify-AuthLabSchema.sql
      inside ONE single sqlcmd session under one master-scoped exclusive Session applock (AuthLab.Setup.<db>).
      SQL Server automatically releases the Session applock on error, abort, or disconnect.
    - Preserves project-specific business tables (e.g. FavoriTakimlar) alongside a valid AuthLab schema.
.EXAMPLE
    .\deploy\Install-AuthLabDatabase.ps1 -DatabaseName MackolikDev -CreateDatabase
.EXAMPLE
    .\deploy\Install-AuthLabDatabase.ps1 -DatabaseName MackolikDev
.EXAMPLE
    .\deploy\Install-AuthLabDatabase.ps1 -DatabaseName NakliyatDev -CreateDatabase
.EXAMPLE
    .\deploy\Install-AuthLabDatabase.ps1 -DatabaseName MackolikDev -VerifyOnly
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$DatabaseName,

    [string]$Server = 'tcp:localhost,1433',

    [switch]$CreateDatabase,

    [switch]$AllowAuthLabDev,

    [switch]$VerifyOnly
)

$ErrorActionPreference = 'Stop'

# Strict case-sensitive *Dev naming rule (4-64 ASCII chars, starts with letter, ends with 'Dev').
if ($DatabaseName -cnotmatch '^[A-Za-z][A-Za-z0-9_]{0,60}Dev$') {
    throw "Invalid DatabaseName '$DatabaseName'. Local installer requires a 4-64 char ASCII *Dev name (e.g. MackolikDev, NakliyatDev)."
}

if ($DatabaseName.ToLowerInvariant() -in @('master', 'model', 'msdb', 'tempdb')) {
    throw "System database '$DatabaseName' cannot be used as an AuthLab target."
}

if ($DatabaseName.Equals('AuthLabDev', [System.StringComparison]::OrdinalIgnoreCase) -and -not $AllowAuthLabDev -and -not $VerifyOnly) {
    throw "AuthLabDev is protected from project installer runs. Pass -AllowAuthLabDev explicitly if intended."
}

$sqlcmd = (Get-Command sqlcmd.exe -CommandType Application -ErrorAction Stop).Source
$ensureScript = Join-Path $PSScriptRoot 'Ensure-AuthLabDatabase.sql'
$installScript = Join-Path $PSScriptRoot 'AuthLab.Install.sql'
$verifyScript = Join-Path $PSScriptRoot 'Verify-AuthLabSchema.sql'

foreach ($file in @($ensureScript, $installScript, $verifyScript)) {
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
        throw "Required deploy script is missing: $file"
    }
}

if ($VerifyOnly) {
    Write-Host "[VerifyOnly] Verifying full AuthLab schema on '$DatabaseName'..."
    & $sqlcmd -S $Server -E -N -I -b -l 8 -t 90 -d $DatabaseName -i $verifyScript
    if ($LASTEXITCODE -ne 0) {
        throw "Schema verification failed on '$DatabaseName'."
    }
    Write-Host "OK: '$DatabaseName' read-only AuthLab schema verification completed."
    exit 0
}

$allowFlag = if ($AllowAuthLabDev) { '1' } else { '0' }
$createFlag = if ($CreateDatabase) { '1' } else { '0' }
$lowerDb = $DatabaseName.ToLowerInvariant()

# Compose ONE single-session sqlcmd wrapper script so the exclusive master Session applock
# stays held continuously across CREATE DATABASE, guard, all 7 migrations, and final verification.
$tempWrapper = Join-Path ([System.IO.Path]::GetTempPath()) ("authlab-install-" + [Guid]::NewGuid().ToString('N') + '.sql')
try {
    $wrapperSql = @"
-- Auto-generated single-session AuthLab installer wrapper (deleted immediately on exit).
:r "$ensureScript"
GO
USE [$DatabaseName];
GO
:r "$installScript"
GO
:r "$verifyScript"
GO
USE [master];
DECLARE @releaseRes nvarchar(255) = N'AuthLab.Setup.$lowerDb';
IF APPLOCK_MODE('public', @releaseRes, 'Session') <> 'NoLock'
    EXEC sys.sp_releaseapplock @Resource = @releaseRes, @LockOwner = 'Session';
GO
"@
    [System.IO.File]::WriteAllText($tempWrapper, $wrapperSql, (New-Object System.Text.UTF8Encoding($false)))

    Write-Host "[Single-Session Locked Setup] Ensuring, migrating, and verifying '$DatabaseName'..."
    & $sqlcmd -S $Server -E -N -I -b -l 8 -t 90 -d master `
        -v TargetDatabase="$DatabaseName" AllowAuthLabDev="$allowFlag" CreateDatabase="$createFlag" HoldSessionLock="1" `
        -i $tempWrapper
    if ($LASTEXITCODE -ne 0) {
        throw "AuthLab locked installation failed for '$DatabaseName'."
    }
}
finally {
    if (Test-Path -LiteralPath $tempWrapper) {
        Remove-Item -LiteralPath $tempWrapper -Force -ErrorAction SilentlyContinue
    }
}

Write-Host "OK: '$DatabaseName' locked installation and full AuthLab verification completed."
