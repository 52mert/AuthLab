# Security policy

AuthLab is a development preview. No release is certified for production. Only the current development snapshot is reviewed.

Please report sensitive issues privately through the repository's **Security → Report a vulnerability** feature if enabled. If unavailable, ask the maintainer to enable a private channel without posting technical details publicly. Include the affected revision, impact and a minimal reproduction using synthetic accounts. Remove credentials, tokens, personal data and connection strings.

## Local safety

- Keep management routes on loopback. Do not expose SQL Server or development servers to the internet.
- Separate database setup privileges from runtime permissions. Never run the API as sysadmin.
- Keep keys, passwords, mail credentials and database backups out of Git. Rotate credentials if exposed.
- Use disposable SQL instances for privileged integration tests. Review creation and cleanup code before running. Never delete principals by a broad name filter.
- Use a unique key directory and application name per installation. Sharing an OS account is not a process security boundary.
- Verify TLS, proxy trust, origin checks, rate limits, CAPTCHA, cookie behavior and backup restoration before any external deployment.
