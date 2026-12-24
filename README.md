# AuthLab

Self-hosted account management for ASP.NET Core and SQL Server. AuthLab pairs a user API with a separate, loopback-only management API. Two React clients demonstrate the browser flows. The current UI is in Turkish.

**Development preview · v0.1.0-alpha** — built for local evaluation. This snapshot has not been audited for production use. Start with synthetic accounts and an isolated SQL Server instance.

[Local setup](docs/SETUP.md) · [Architecture and routes](docs/ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## What you can try

- Register, confirm an email through a link, sign in and reset a password using local email capture.
- Block reuse of the current password and two previous passwords.
- Rotate refresh tokens, revoke sessions and distinguish signed-in users from recently online users.
- Manage Owner, Admin and Moderator roles, suspend accounts and inspect role-change audit events.
- Run independent installations with separate databases, cookie names and Data Protection settings.

## Start without SQL Server

Run from the repository root with the .NET 10 SDK. These checks exercise configuration, the EF Core model and offline registration flows. They do not start a web server or validate a live SQL deployment.

```powershell
dotnet build checks -c Audit
dotnet run --project checks -c Audit --no-build
dotnet run --project checks -c Audit --no-build -- --verify-registration-offline
```

For a working browser demo, follow [the Windows setup guide](docs/SETUP.md). The database installer and account provisioning scripts target a local SQL Server default instance.

## Repository

| Directory | Contents |
| --- | --- |
| AuthLab.Api | ASP.NET Core Identity, EF Core migrations, sessions and management endpoints |
| frontend | React, TypeScript, Vite and Tailwind CSS reference clients |
| checks | Console-based checks with offline and SQL-backed modes |
| deploy | Local PowerShell tooling and migration SQL |
| docs | Setup, configuration and integration notes |

## Limits and next steps

SQL Server is the only supported database provider. The installer is Windows-oriented. There is no published SDK, hosted service or one-command integration. Planned work includes a reusable project launcher, browser integration tests across applications and an English UI. No provider secrets, private deployment profiles or user databases are distributed.

## License

[MIT](LICENSE)
