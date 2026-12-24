-- =============================================================================
-- AuthLab — Reference Least-Privilege Database Permissions (Deploy vs Runtime)
-- =============================================================================
-- IMPORTANT:
--   * Reference template ONLY. Do NOT commit real passwords, logins, or secrets.
--   * Replace <ProjectDb>, <ProjectDeployLogin>, and <ProjectRuntimeLogin>
--     outside Git (e.g. in SSMS during VDS / production provisioning).
--   * Each project (Mackolik, Nakliyat, AuthLab) MUST have its own isolated
--     database AND its own dedicated runtime login/user so one app can never
--     access another project's database.
-- =============================================================================

/*
-------------------------------------------------------------------------------
1) DEPLOY / MIGRATION PRINCIPAL (Offline installation & schema upgrades ONLY)
-------------------------------------------------------------------------------
Used ONLY when running AuthLab.Install.sql or EF Core migration SQL scripts.
NEVER configured in the running AuthLab.Api process connection string.

USE [<ProjectDb>];
GO
CREATE USER [<ProjectDeployUser>] FOR LOGIN [<ProjectDeployLogin>]
    WITH DEFAULT_SCHEMA = [dbo];
-- Option A (isolated dedicated project DB):
ALTER ROLE [db_owner] ADD MEMBER [<ProjectDeployUser>];
-- Option B (if DBA restricts db_owner):
--   ALTER ROLE [db_ddladmin]    ADD MEMBER [<ProjectDeployUser>];
--   ALTER ROLE [db_datareader]  ADD MEMBER [<ProjectDeployUser>];
--   ALTER ROLE [db_datawriter]  ADD MEMBER [<ProjectDeployUser>];
--   GRANT ALTER ON SCHEMA::[dbo] TO [<ProjectDeployUser>];
GO

-------------------------------------------------------------------------------
2) RUNTIME APPLICATION PRINCIPAL (Least Privilege for AuthLab.Api process)
-------------------------------------------------------------------------------
Used by BOTH the public AuthLab.Api (7285) and local admin AuthLab.Api (7443)
processes for that specific project database.

Allowed:
  - SELECT, INSERT, UPDATE, DELETE on Identity, Session, Presence, PasswordHistory tables.
  - SELECT, INSERT ONLY on dbo.AdminEvents (append-only audit log; no UPDATE/DELETE).
  - EXECUTE on sys.sp_getapplock (granted to public by default; required for
    AuthLab.Staff and AuthLab.Password.<userId> exclusive transaction locks).

Explicitly NOT granted:
  - NO db_owner, NO db_ddladmin, NO db_securityadmin, NO sysadmin, NO dbcreator.
  - NO CREATE/ALTER/DROP on tables, indexes, triggers, or __EFMigrationsHistory.
  - NO write access to dbo.__EFMigrationsHistory.
  - NO UPDATE or DELETE on dbo.AdminEvents.
  - NO access to AuthLabDev or any other project database on the same SQL Server.

USE [<ProjectDb>];
GO
CREATE USER [<ProjectRuntimeUser>] FOR LOGIN [<ProjectRuntimeLogin>]
    WITH DEFAULT_SCHEMA = [dbo];

-- Read/write on operational auth tables:
GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AspNetUsers]      TO [<ProjectRuntimeUser>];
GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AspNetRoles]      TO [<ProjectRuntimeUser>];
GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AspNetUserRoles]  TO [<ProjectRuntimeUser>];
GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AspNetUserClaims] TO [<ProjectRuntimeUser>];
GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AspNetRoleClaims] TO [<ProjectRuntimeUser>];
GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AspNetUserLogins] TO [<ProjectRuntimeUser>];
GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AspNetUserTokens] TO [<ProjectRuntimeUser>];
GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AuthSessions]     TO [<ProjectRuntimeUser>];
GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[SessionPresence]  TO [<ProjectRuntimeUser>];
GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[PasswordHistory]  TO [<ProjectRuntimeUser>];

-- Append-only audit log (note: TR_AuthLab_RoleChanges also inserts into AdminEvents
-- under the caller's execution context when AspNetUserRoles changes):
GRANT SELECT, INSERT ON OBJECT::[dbo].[AdminEvents] TO [<ProjectRuntimeUser>];

-- Read-only visibility on migration history if operational diagnostics need it:
GRANT SELECT ON OBJECT::[dbo].[__EFMigrationsHistory] TO [<ProjectRuntimeUser>];
GO
*/
