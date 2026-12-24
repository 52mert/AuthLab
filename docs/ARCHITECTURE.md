# Architecture and HTTP routes

Each installation has one SQL database. The public and management processes share that installation's database and Data Protection configuration. The management listener binds to loopback. Keep it off public proxies. The browser clients use relative API paths.

## Browser session

1. POST to /api/auth/register with email, displayName and password. Confirm through the email link.
2. POST email and password to /api/auth/web/login. The server returns a protected bearer token and session ID and sets a Secure, HttpOnly refresh cookie.
3. Send the access token in the Authorization header for GET /api/auth/me. Keep it in memory. The access token is opaque, not a JWT.
4. POST to /api/auth/web/refresh to rotate the refresh token. Coordinate refreshes across tabs. The access lifetime is at most 15 minutes within a seven-day session.
5. POST the sessionId to /api/auth/web/status or /api/auth/web/logout. The server checks active sessions and records recent presence. A closed tab can appear online until the recent-presence window and next panel refresh expire.

For browser calls use the configured origin, a same-origin proxy and the X-AuthLab-Web header set to 1. See [the reference client](../frontend/src/) for complete request and error handling. A valid session and recent online activity are separate states.

## Route groups

| Prefix | Operations |
| --- | --- |
| /api/auth | POST register, resend-confirmation, confirm-email, forgot-password, reset-password, change-password |
| /api/auth/web | POST login, refresh, logout, status |
| /api/auth | GET me and non-browser POST login, refresh, logout |
| /api/admin | GET users, admins and audit. Role and account mutations require additional authorization. |

See [session endpoints](../AuthLab.Api/Auth/SessionController.cs) and [administration endpoints](../AuthLab.Api/Auth/AdminController.cs) for the exact contracts. Development builds expose OpenAPI at /openapi/v1.json on the corresponding API.

## Data boundaries

EF Core migrations own the identity schema. Keep project-specific tables and their migration history separate from AuthLab's migration history. The installer validates known migration IDs. It permits additional application tables in a recognized schema. User records, roles, sessions and password history are local to each database.

Keep the key ring persistent. Separate cookie names prevent accidental overwrites on localhost but do not stop a browser from sending cookies to another port on the same host. Use distinct hosts and OS identities where stronger isolation is required.
