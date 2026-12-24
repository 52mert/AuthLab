# Local development only. SSMS and this installer share one transactional SQL script.
$ErrorActionPreference = 'Stop'
$client = (Get-Command sqlcmd.exe -CommandType Application).Source
$setup = Join-Path $PSScriptRoot 'Setup-AuthLabDev.sql'
if (-not (Test-Path -LiteralPath $setup -PathType Leaf)) { throw 'Missing Setup-AuthLabDev.sql' }
& $client -S 'tcp:localhost,1433' -E -N -b -l 8 -t 90 -d master -i $setup
if ($LASTEXITCODE -ne 0) { throw 'AuthLabDev setup failed. Check the SQL Server error above.' }
