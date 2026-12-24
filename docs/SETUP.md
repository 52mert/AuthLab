# Local setup on Windows

Use an isolated development machine or VM. The SQL installer can create a database. Some integration checks create and remove temporary databases and logins. Do not run them on a shared or production instance.

## Prerequisites

- .NET 10 SDK, Node.js 24 with npm, PowerShell and sqlcmd.exe (ODBC).
- Local SQL Server default instance on TCP localhost port 1433, with Windows authentication for setup. SQL Server must present a trusted certificate valid for localhost. Use an account authorized to create the demo database and apply schema changes.
- Mailpit listening on 127.0.0.1 port 1025 for local SMTP capture. Start it separately.
- Trust the ASP.NET Core development certificate with `dotnet dev-certs https --trust`. This does not configure the SQL Server certificate.

## Prepare a fresh demo

Run these commands at the repository root. Inspect the scripts first. The special AuthLabDev override below is for a **fresh, disposable default demo**. Stop if that database already contains data you need. The API never applies migrations at startup.

```powershell
.\deploy\Install-AuthLabDatabase.ps1 -DatabaseName AuthLabDev -CreateDatabase -AllowAuthLabDev
.\deploy\Install-AuthLabDatabase.ps1 -DatabaseName AuthLabDev -VerifyOnly
dotnet run --project checks -c Audit -- --verify-dev
npm.cmd ci --prefix frontend
```

The checked-in development connection uses Windows integrated authentication. Run APIs under a dedicated, restricted Windows principal with the required database permissions. Do not use the installer account for the running API. Alternatively use a separate project database and the SQL runtime provisioning procedure below.

## Start the demo

Use four PowerShell terminals in the repository root. Keep both management services private.

**User API** — https://localhost:7285

```powershell
$env:Email__Provider = "Mailpit"
dotnet run --project AuthLab.Api --launch-profile https
```

**Management API** — https://localhost:7443

```powershell
dotnet run --project AuthLab.Api -c Release --launch-profile https -- --AdminOnly=true
```

**User site** — http://localhost:5183

```powershell
$env:NODE_OPTIONS = "--use-system-ca"
npm.cmd run dev:user --prefix frontend
```

**Management site** — http://127.0.0.1:5184

```powershell
$env:NODE_OPTIONS = "--use-system-ca"
npm.cmd run dev:admin --prefix frontend
```

Use the exact hosts above. Vite proxies browser requests to the local HTTPS APIs. If TLS validation fails, fix the certificate trust chain. Keep certificate checks enabled.

Register a synthetic account, open the confirmation link in Mailpit, then sign in. For a new demo only, look up the verified account's ID in dbo.AspNetUsers. To assign the first Owner, replace the placeholder below and run once from an authorized setup terminal. Sign in again after the role change.

```powershell
dotnet run --project checks -c Audit -- --db AuthLabDev --bootstrap-admin-dev <VERIFIED_USER_GUID>
```

## Configure another project

Use a fresh name ending in Dev. These examples create a database and SQL login. The latter requires SQL Server mixed authentication and prompts for the password. Do not reuse existing logins. Review the permissions before running.

```powershell
.\deploy\Install-AuthLabDatabase.ps1 -DatabaseName SampleDev -CreateDatabase
.\deploy\Provision-ProjectRuntimeLogin.ps1 -DatabaseName SampleDev -LoginName SampleDevRuntime
```

Supply the runtime connection separately through a local secret store or process environment. Both API processes need the same project settings. Never put secrets in frontend variables.

| Setting | Purpose |
| --- | --- |
| ConnectionStrings__AuthLab | Encrypted SQL connection to SampleDev using its restricted account |
| DataProtection__ApplicationName | Unique project name, e.g. Sample |
| DataProtection__KeyDirectory | Dedicated protected absolute directory outside the checkout |
| Web__RefreshCookieName | __Host-SampleRefresh |
| Web__PanelCookieName | __Host-SamplePanel |
| Web__Origin | Exact user frontend origin |
| Web__PanelOrigin | Distinct loopback management origin |
| Admin__Port | Management HTTPS port |
| ASPNETCORE_URLS | User API binding when running without launch profiles |

The reference Vite proxy targets are fixed for the default demo. Adjust them and frontend ports for parallel installations. Keep separate key directories and use separate hosts for stronger browser separation. Re-run schema verification after upgrades. Back up and test restoration before applying migrations to existing data.
