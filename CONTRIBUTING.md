# Contributing

Student contributors are welcome. Useful first projects include improving setup instructions, translating UI messages and adding browser tests for multi-project sessions.

1. Discuss larger changes in an issue. Use [private reporting](SECURITY.md) for security concerns.
2. Create a focused branch. Keep domain-specific features out of the identity core.
3. Add a regression test and document configuration or schema changes. Avoid real user data.
4. Explain what changed, which checks ran and what remains untested in your pull request.

## Checks

From the root in PowerShell with the .NET 10 SDK and Node.js 24:

```powershell
dotnet build checks -c Audit
dotnet run --project checks -c Audit --no-build
dotnet run --project checks -c Audit --no-build -- --verify-registration-offline
dotnet run --project checks -c Audit --no-build -- --verify-phase3-offline
dotnet run --project checks -c Audit --no-build -- --verify-phase4-offline
dotnet run --project checks -c Audit --no-build -- --verify-password-history-offline
npm.cmd ci --prefix frontend
npm.cmd run typecheck --prefix frontend
npm.cmd test --prefix frontend
npm.cmd run build --prefix frontend
```

SQL integration checks require a separate disposable environment. Never point them at shared data. Include only sanitized logs. Do not submit keys, credentials, generated builds or database files.
