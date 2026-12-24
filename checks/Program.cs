using System.Text.RegularExpressions;
using AuthLab.Api.Data;
using AuthLab.Api.Auth;
using AuthLab.Api.Models;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

// Keep installation out of the web application. Never consume production settings here.
var targetDb = "AuthLabDev";
var cmdArgs = args;
if (args.Length >= 2 && args[0] == "--db")
{
    targetDb = args[1];
    if (!Regex.IsMatch(targetDb, "^[A-Za-z][A-Za-z0-9_]{0,60}Dev$"))
    {
        Console.Error.WriteLine("Invalid --db value. Only local *Dev database names (e.g. AuthLabDev, MackolikDev, NakliyatDev) are allowed.");
        return 2;
    }
    cmdArgs = args[2..];
}

if (cmdArgs is not ([] or ["--install-dev"] or ["--verify-dev"] or ["--verify-registration"] or ["--verify-registration-offline"] or ["--verify-phase3-offline"] or ["--verify-phase3"] or ["--install-phase3-dev"] or ["--verify-phase4-offline"] or ["--verify-phase4"] or ["--install-phase4-dev"] or ["--install-role-audit-dev"] or ["--install-presence-dev"] or ["--install-revoke-reason-dev"] or ["--install-password-history-dev"] or ["--verify-password-history-offline"] or ["--verify-password-history"] or ["--verify-e2-isolation"] or ["--bootstrap-admin-dev", _]))
{
    Console.Error.WriteLine("Use [--db <Name>Dev] followed by --verify-e2-isolation, --install-password-history-dev, --verify-password-history-offline, --verify-password-history, --install-revoke-reason-dev, --install-presence-dev, --install-role-audit-dev, --verify-phase4-offline, --verify-phase4, --install-phase4-dev, --bootstrap-admin-dev ID, --verify-phase3-offline, --verify-phase3, --install-phase3-dev, --verify-registration-offline, --verify-registration, --verify-dev or --install-dev.");
    return 2;
}

if (cmdArgs.Length > 0 &&
    cmdArgs[0].StartsWith("--install-", StringComparison.Ordinal) &&
    !string.Equals(targetDb, "AuthLabDev", StringComparison.Ordinal))
{
    Console.Error.WriteLine($"Legacy '{cmdArgs[0]}' is restricted to AuthLabDev. Use .\\deploy\\Install-AuthLabDatabase.ps1 -DatabaseName {targetDb} instead.");
    return 2;
}

var baseConfig = new ConfigurationBuilder()
    .SetBasePath(AppContext.BaseDirectory)
    .AddJsonFile("appsettings.Development.json")
    .Build();
var effectiveConnection = new SqlConnectionStringBuilder(baseConfig.GetConnectionString("AuthLab") ?? "")
{
    InitialCatalog = targetDb
}.ConnectionString;
var config = new ConfigurationBuilder()
    .AddConfiguration(baseConfig)
    .AddInMemoryCollection(new Dictionary<string, string?> { ["ConnectionStrings:AuthLab"] = effectiveConnection })
    .Build();

// Only exercise configuration validation. Never open connections for negative cases.
foreach (var setting in new[] { null, "Encrypt=False", "TrustServerCertificate=True", "Persist Security Info=True" })
{
    var invalid = new ConfigurationBuilder().AddInMemoryCollection().Build();
    if (setting != null)
        invalid["ConnectionStrings:AuthLab"] = config.GetConnectionString("AuthLab") + ";" + setting;
    try
    {
        new ServiceCollection().AddAuthLabPersistence(invalid);
    }
    catch (InvalidOperationException)
    {
        continue;
    }
    throw new InvalidOperationException("Unsafe or missing configuration accepted.");
}
Console.WriteLine("OK: missing connection and three unsafe SQL settings rejected.");

var services = new ServiceCollection();
services.AddLogging();
services.AddAuthLabPersistence(config);
// Checks never read or write the running application's Data Protection key ring.
services.AddDataProtection().UseEphemeralDataProtectionProvider();
services.AddAuthLabSessions();
services.AddSingleton(new WebOrigin("http://localhost:5183", true));
await using var provider = services.BuildServiceProvider(validateScopes: true);
await using var scope = provider.CreateAsyncScope();
var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
var manager = scope.ServiceProvider.GetRequiredService<UserManager<ApplicationUser>>();
_ = scope.ServiceProvider.GetRequiredService<RoleManager<IdentityRole>>();
var cs = new SqlConnectionStringBuilder(db.Database.GetConnectionString());
if (cs.DataSource != "tcp:localhost,1433" || cs.InitialCatalog != targetDb ||
    !cs.IntegratedSecurity || cs.TrustServerCertificate || cs.PersistSecurityInfo ||
    cs.Encrypt.Equals(SqlConnectionEncryptOption.Optional) || cs.AttachDBFilename.Length > 0 ||
    cs.FailoverPartner.Length > 0 || cs.ServerCertificate.Length > 0 ||
    cs.HostNameInCertificate.Length > 0)
    throw new InvalidOperationException($"Expected secure local {targetDb} settings.");

if (db.Database.HasPendingModelChanges() || !manager.Options.User.RequireUniqueEmail ||
    !manager.Options.SignIn.RequireConfirmedEmail || !manager.SupportsUserEmail ||
    !manager.SupportsUserRole || !manager.SupportsUserPassword)
    throw new InvalidOperationException("Identity services or migration snapshot mismatch.");

var schema = db.Database.GenerateCreateScript();
foreach (var entity in db.Model.GetEntityTypes())
{
    var columns = entity.FindPrimaryKey()!.Properties;
    if (columns.All(p => p.ClrType == typeof(string)) &&
        (columns.Count > 3 || columns.Any(p => p.GetColumnType() != "nvarchar(128)")))
        throw new InvalidOperationException($"Unexpected key size: {entity.GetTableName()}");
}
if (!schema.Contains("CREATE UNIQUE INDEX [EmailIndex]") ||
    !schema.Contains("TODATETIMEOFFSET(SYSUTCDATETIME(), '+00:00')") ||
    !schema.Contains("[DisplayName] nvarchar(50) NOT NULL") ||
    !schema.Contains("CREATE TABLE [PasswordHistory]") ||
    !schema.Contains("[IX_PasswordHistory_UserId_CreatedAtUtc_Id]") ||
    !schema.Contains("[FK_PasswordHistory_AspNetUsers_UserId]"))
    throw new InvalidOperationException("Unexpected Identity or PasswordHistory mapping.");
Console.WriteLine("OK: runtime Identity stores, SQL Server model, migration snapshot, local TLS settings.");
if (cmdArgs.Length == 0) return 0;
if (cmdArgs[0] == "--verify-registration-offline")
{
    await RegistrationChecks.RunOfflineAsync();
    await EmailSenderChecks.RunAsync();
    return 0;
}
if (cmdArgs[0] == "--verify-phase4-offline") { await Phase4Checks.Offline(scope.ServiceProvider); return 0; }
if (cmdArgs[0] == "--verify-phase3-offline")
{
    await Phase3Checks.OfflineAsync(scope.ServiceProvider);
    return 0;
}
if (cmdArgs[0] == "--verify-password-history-offline")
{
    await PasswordHistoryChecks.RunOfflineAsync();
    return 0;
}
if (cmdArgs[0] == "--verify-e2-isolation")
{
    await E2IsolationChecks.RunAsync(baseConfig);
    return 0;
}

try
{
    if (cmdArgs[0] == "--install-dev")
    {
        cs.InitialCatalog = "master";
        await using var connection = new SqlConnection(cs.ConnectionString);
        await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        command.CommandText = await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, "Setup-AuthLabDev.sql"));
        command.CommandTimeout = 90;
        await command.ExecuteNonQueryAsync();
        Console.WriteLine("OK: committed AuthLabDev setup and verified schema.");
    }
    await db.Database.OpenConnectionAsync();

    if (cmdArgs[0] is "--install-phase3-dev" or "--install-phase4-dev" or "--install-role-audit-dev" or "--install-presence-dev" or "--install-revoke-reason-dev" or "--install-password-history-dev")
    {
        var applied = (await db.Database.GetAppliedMigrationsAsync()).ToArray();
        var target = cmdArgs[0] switch
        {
            "--install-phase3-dev" => "Phase3Sessions",
            "--install-phase4-dev" => "Phase4AdminAudit",
            "--install-role-audit-dev" => "RoleChangeAudit",
            "--install-presence-dev" => "SessionPresence",
            "--install-revoke-reason-dev" => "SessionRevokeReason",
            _ => "PasswordHistory"
        };
        var known = db.Database.GetMigrations().ToArray();
        if (known.Length != 7 || !known.Any(m => m.EndsWith("_" + target)) || !known.Take(applied.Length).SequenceEqual(applied) || applied.Length < Array.FindIndex(known, m => m.EndsWith("_" + target)))
            throw new InvalidOperationException("Unexpected migration history. Check previous installation first.");
        if (!applied.Any(m => m.EndsWith("_" + target))) await db.Database.MigrateAsync(target);
        Console.WriteLine("OK: " + target + " installed or already present.");
        return 0;
    }
    if ((await db.Database.GetPendingMigrationsAsync()).Any())
        throw new InvalidOperationException($"Missing migration in {targetDb}.");
    // Translate and execute the real model without retrieving account records.
    await db.Users.AsNoTracking().Where(_ => false).ToListAsync();
    await db.Roles.AsNoTracking().Where(_ => false).ToListAsync();
    await db.PasswordHistory.AsNoTracking().Where(_ => false).ToListAsync();
    Console.WriteLine($"OK: {targetDb} EF Core user/role/password-history queries and migration history.");
    if (cmdArgs[0] == "--verify-phase4") await Phase4Checks.Sql(scope.ServiceProvider, db, manager);
    if (cmdArgs[0] == "--bootstrap-admin-dev") await Phase4Checks.Bootstrap(scope.ServiceProvider, db, manager, Guid.Parse(cmdArgs[1]));
    if (cmdArgs[0] == "--verify-registration") await RegistrationChecks.RunAsync(scope.ServiceProvider, db, manager);
    if (cmdArgs[0] == "--verify-phase3") await Phase3Checks.SqlAsync(scope.ServiceProvider, db, manager);
    if (cmdArgs[0] == "--verify-password-history") await PasswordHistoryChecks.RunSqlAsync(scope.ServiceProvider, db, manager);
    return 0;
}
catch (SqlException ex)
{
    Console.Error.WriteLine($"SQL Server ({ex.Number}): {ex.Message}");
    return 1;
}
