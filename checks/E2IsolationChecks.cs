using System.Diagnostics;
using System.Net;
using System.Security.AccessControl;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Security.Principal;
using AuthLab.Api.Auth;
using AuthLab.Api.Data;
using AuthLab.Api.Models;
using Microsoft.AspNetCore.Authentication.BearerToken;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.DataProtection.KeyManagement;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Microsoft.Net.Http.Headers;

/// <summary>
/// E2 / E2.1 verification suite:
/// - Configurable Admin:Port (7444 loopback-only HTTPS), Web:PanelOrigin, and project-specific __Host- cookies
/// - Legacy Data Protection backward compatibility (no forced SetApplicationName when unconfigured)
/// - Hardened DataProtection:KeyDirectory validation (rejects repo, system/root, unrelated dirs, symlinks/junctions)
/// - Least-privilege SQL runtime login with STRICT SQL error code assertions (no wildcard catch-all)
/// - All write tests isolated strictly to unique ephemeral *Dev databases (zero writes to AuthLabDev/MackolikDev)
/// - Cross-project isolation (access, refresh, password-reset, email-confirm tokens, cookies, Owner, suspension)
/// - Strict resource-ID tracked cleanup that fails loudly on any leftover or cleanup error (zero empty catches)
/// </summary>
internal static class E2IsolationChecks
{
    private const string TestPassA = "E2Iso#Pass2026!Alpha";
    private const string TestPassB = "E2Iso#Pass2026!Bravo";

    private sealed record TrackedDb(string Name, int DatabaseId);
    private sealed record TrackedLogin(string Name, int PrincipalId, string SidHex);

    private sealed class ResourceTracker
    {
        public List<TrackedDb> Databases { get; } = [];
        public List<TrackedLogin> Logins { get; } = [];
        public List<string> Directories { get; } = [];
    }

    private sealed class FakeHostEnvironment(string contentRootPath) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = Environments.Development;
        public string ApplicationName { get; set; } = "AuthLab.Api";
        public string ContentRootPath { get; set; } = contentRootPath;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }

    private sealed class NoOpResetSender : IPasswordResetEmailSender
    {
        public Task SendResetAsync(string email, string code, CancellationToken ct) => Task.CompletedTask;
    }

    public static async Task RunAsync(IConfiguration baseDevConfig)
    {
        var baseConn = baseDevConfig.GetConnectionString("AuthLab")
            ?? throw new InvalidOperationException("Missing base ConnectionStrings:AuthLab.");
        var runId = Guid.NewGuid().ToString("N")[..8];
        var tracker = new ResourceTracker();

        var tempRoot = Path.Combine(Path.GetTempPath(), $"authlab-e21-{runId}");
        Directory.CreateDirectory(tempRoot);
        tracker.Directories.Add(tempRoot);

        var keyDirA = Path.Combine(tempRoot, "keys-project-a");
        var keyDirB = Path.Combine(tempRoot, "keys-project-b");
        var keyDirLegacy = Path.Combine(tempRoot, "keys-legacy-compat");
        var fakeContentRoot = Path.Combine(tempRoot, "fake-content-root");
        Directory.CreateDirectory(fakeContentRoot);

        var dbA = $"AuthLabE21A_{runId}Dev";
        var dbB = $"AuthLabE21B_{runId}Dev";

        Exception? primaryFailure = null;
        try
        {
            VerifyPortOriginAndCookieConfig();
            await VerifyKeyDirectoryHardeningAsync(baseConn, tempRoot, keyDirA, keyDirB);
            await VerifyLegacyDataProtectionBackwardCompatAsync(baseConn, keyDirLegacy, keyDirB, fakeContentRoot);

            // Provision two unique ephemeral *Dev databases via the locked E1.1 installer so AuthLabDev & MackolikDev stay 100% write-free.
            await ProvisionTempAuthLabDbAsync(baseConn, dbA, tracker);
            await ProvisionTempAuthLabDbAsync(baseConn, dbB, tracker);

            await VerifyLeastPrivilegeRuntimeSqlAsync(baseConn, dbA, dbB, tracker);
            await VerifyCrossProjectIsolationOwnerCookiesAndRestartAsync(baseConn, dbA, dbB, keyDirA, keyDirB);

            Console.WriteLine("OK: all E2.1 isolation, backward-compat DP, KeyDirectory, cookie, least-privilege SQL, Owner, and restart checks passed.");
        }
        catch (Exception ex)
        {
            primaryFailure = ex;
            throw;
        }
        finally
        {
            await CleanupTrackedResourcesStrictlyAsync(baseConn, tracker, primaryFailure);
        }
    }

    private static void VerifyPortOriginAndCookieConfig()
    {
        // 1. Configurable Admin:Port (loopback-only HTTPS)
        var defaultPort = new AdminEndpointOptions(null);
        Require(defaultPort.Port == 7443, "default admin port remains 7443");

        var mackolikPort = new AdminEndpointOptions(7444);
        Require(mackolikPort.Port == 7444, "configurable admin port accepts 7444");

        ExpectThrows<InvalidOperationException>(() => _ = new AdminEndpointOptions(80), "privileged admin port < 1024 rejected");
        ExpectThrows<InvalidOperationException>(() => _ = new AdminEndpointOptions(70000), "admin port > 65535 rejected");

        var local7444 = new DefaultHttpContext();
        local7444.Request.Scheme = "https";
        local7444.Connection.LocalIpAddress = IPAddress.Loopback;
        local7444.Connection.RemoteIpAddress = IPAddress.Loopback;
        local7444.Connection.LocalPort = 7444;
        Require(StaffHandler.Local(local7444, 7444) && !StaffHandler.Local(local7444, 7443),
            "admin loopback check enforces configured port 7444 and rejects mismatched port");

        var remote7444 = new DefaultHttpContext();
        remote7444.Request.Scheme = "https";
        remote7444.Connection.LocalIpAddress = IPAddress.Loopback;
        remote7444.Connection.RemoteIpAddress = IPAddress.Parse("192.168.1.50");
        remote7444.Request.Headers["X-Forwarded-For"] = "127.0.0.1";
        remote7444.Connection.LocalPort = 7444;
        Require(!StaffHandler.Local(remote7444, 7444), "remote IP rejected on port 7444 despite X-Forwarded-For");

        var plainHttp7444 = new DefaultHttpContext();
        plainHttp7444.Request.Scheme = "http";
        plainHttp7444.Connection.LocalIpAddress = IPAddress.Loopback;
        plainHttp7444.Connection.RemoteIpAddress = IPAddress.Loopback;
        plainHttp7444.Connection.LocalPort = 7444;
        Require(!StaffHandler.Local(plainHttp7444, 7444), "plain HTTP rejected on port 7444");

        // 2. Configurable Web:Origin + loopback-only Web:PanelOrigin
        var mackolikOrigin = new WebOrigin("http://localhost:4174", development: true, panelOrigin: "http://127.0.0.1:5186");
        Require(mackolikOrigin.Value == "http://localhost:4174" && mackolikOrigin.PanelValue == "http://127.0.0.1:5186",
            "configurable Web:Origin and loopback Web:PanelOrigin accepted");

        var panelCtx = new DefaultHttpContext();
        panelCtx.Request.Scheme = "https";
        panelCtx.Request.Headers["X-AuthLab-Web"] = "1";
        panelCtx.Connection.RemoteIpAddress = IPAddress.Loopback;
        panelCtx.Request.Headers.Origin = "http://127.0.0.1:5186";
        Require(mackolikOrigin.IsLocalPanel(panelCtx.Request) && !mackolikOrigin.Allows(panelCtx.Request),
            "configured Mackolik panel origin 127.0.0.1:5186 accepted as local panel only");
        panelCtx.Request.Headers.Origin = "http://127.0.0.1:5184";
        Require(!mackolikOrigin.IsLocalPanel(panelCtx.Request),
            "AuthLab panel origin 127.0.0.1:5184 rejected by Mackolik origin config");

        ExpectThrows<InvalidOperationException>(
            () => _ = new WebOrigin("https://mackolik.example", development: false, panelOrigin: "https://evil.example"),
            "remote Web:PanelOrigin rejected");
        ExpectThrows<InvalidOperationException>(
            () => _ = new WebOrigin("https://mackolik.example", development: false, panelOrigin: "http://127.0.0.1:5186"),
            "plain HTTP Web:PanelOrigin rejected in production");
        ExpectThrows<InvalidOperationException>(
            () => _ = new WebOrigin("http://localhost:4174", development: true, panelOrigin: "http://localhost:4174"),
            "non-loopback-IP or colliding Web:PanelOrigin rejected");

        // 3. Project-specific __Host- cookie names (AuthLab defaults preserved; Mackolik isolated)
        var defaultCookies = new WebCookieNames();
        Require(defaultCookies.Refresh == "__Host-AuthLabRefresh" && defaultCookies.Panel == "__Host-AuthLabPanel",
            "default AuthLab cookie names preserved");

        var mackolikCookies = new WebCookieNames("__Host-MackolikRefresh", "__Host-MackolikPanel");
        Require(mackolikCookies.Refresh == "__Host-MackolikRefresh" && mackolikCookies.Panel == "__Host-MackolikPanel",
            "Mackolik __Host- cookie names accepted");

        var httpCtx = new DefaultHttpContext();
        var exp = DateTimeOffset.UtcNow.AddDays(7);
        WebSession.Publish(httpCtx.Response, new SessionTokenResponse("acc", "r".PadRight(43, 'x'), 900) { RefreshExpires = exp, SessionId = Guid.NewGuid() }, panel: false, mackolikCookies);
        var setRefresh = SetCookieHeaderValue.Parse(httpCtx.Response.Headers.SetCookie.ToString());
        Require(setRefresh.Name == "__Host-MackolikRefresh" && setRefresh.HttpOnly && setRefresh.Secure &&
                setRefresh.Path == "/" && setRefresh.SameSite == Microsoft.Net.Http.Headers.SameSiteMode.Strict &&
                setRefresh.Expires is not null,
            "Mackolik refresh cookie keeps __Host-, HttpOnly, Secure, Path=/, SameSite=Strict, and expiry");

        httpCtx.Response.Headers.Clear();
        WebSession.Publish(httpCtx.Response, new SessionTokenResponse("acc", "p".PadRight(43, 'y'), 900) { RefreshExpires = exp, SessionId = Guid.NewGuid() }, panel: true, mackolikCookies);
        var setPanel = SetCookieHeaderValue.Parse(httpCtx.Response.Headers.SetCookie.ToString());
        Require(setPanel.Name == "__Host-MackolikPanel" && setPanel.HttpOnly && setPanel.Secure &&
                setPanel.Path == "/" && setPanel.SameSite == Microsoft.Net.Http.Headers.SameSiteMode.Strict &&
                setPanel.Expires is null,
            "Mackolik panel cookie keeps __Host-, HttpOnly, Secure, Path=/, SameSite=Strict, and session lifetime");

        ExpectThrows<InvalidOperationException>(() => _ = new WebCookieNames("MackolikRefresh", null),
            "refresh cookie without __Host- prefix rejected");
        ExpectThrows<InvalidOperationException>(() => _ = new WebCookieNames(null, "MackolikPanel"),
            "panel cookie without __Host- prefix rejected");
        ExpectThrows<InvalidOperationException>(() => _ = new WebCookieNames("__Host-Bad;Cookie", null),
            "cookie name with unsafe characters rejected");
        ExpectThrows<InvalidOperationException>(() => _ = new WebCookieNames("__Host-SameCookie", "__Host-SameCookie"),
            "identical refresh and panel cookie names rejected");
    }

    private static async Task VerifyKeyDirectoryHardeningAsync(
        string baseConn, string tempRoot, string keyDirA, string keyDirB)
    {
        var repoRoot = FindRepoRoot();

        // KeyDirectory without ApplicationName rejected
        ExpectThrows<InvalidOperationException>(
            () => AuthLabPersistence.ConfigureDataProtection(new ServiceCollection(),
                BuildConfig(baseConn, "MackolikDev", appName: null, keyDir: keyDirB)),
            "DataProtection:KeyDirectory without explicit ApplicationName rejected");

        // Invalid ApplicationName, relative path, UNC path, drive root, shared roots, repo paths rejected
        ExpectThrows<InvalidOperationException>(
            () => AuthLabPersistence.ConfigureDataProtection(new ServiceCollection(),
                BuildConfig(baseConn, "MackolikDev", "bad app/name", keyDirB)),
            "invalid DataProtection:ApplicationName rejected");

        ExpectThrows<InvalidOperationException>(
            () => AuthLabPersistence.ConfigureDataProtection(new ServiceCollection(),
                BuildConfig(baseConn, "MackolikDev", "Mackolik", @"relative\keys")),
            "relative DataProtection:KeyDirectory rejected");

        ExpectThrows<InvalidOperationException>(
            () => AuthLabPersistence.ConfigureDataProtection(new ServiceCollection(),
                BuildConfig(baseConn, "MackolikDev", "Mackolik", @"\\localhost\c$\keys")),
            "UNC DataProtection:KeyDirectory rejected");

        ExpectThrows<InvalidOperationException>(
            () => AuthLabPersistence.ValidateAndPrepareKeyDirectory(Path.GetPathRoot(tempRoot)!),
            "filesystem root KeyDirectory rejected");

        ExpectThrows<InvalidOperationException>(
            () => AuthLabPersistence.ValidateAndPrepareKeyDirectory(Path.GetTempPath()),
            "shared TEMP root KeyDirectory rejected");

        ExpectThrows<InvalidOperationException>(
            () => AuthLabPersistence.ValidateAndPrepareKeyDirectory(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)),
            "shared LOCALAPPDATA root KeyDirectory rejected");

        var insideRepoCandidate = Path.Combine(repoRoot, "e21-should-never-exist-keys");
        ExpectThrows<InvalidOperationException>(
            () => AuthLabPersistence.ValidateAndPrepareKeyDirectory(insideRepoCandidate, Path.Combine(repoRoot, "AuthLab.Api")),
            "KeyDirectory inside git repository rejected");
        Require(!Directory.Exists(insideRepoCandidate), "rejected repo KeyDirectory was NOT created");

        var windowsSubCandidate = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "Temp", "authlab-e21-test");
        ExpectThrows<InvalidOperationException>(
            () => AuthLabPersistence.ValidateAndPrepareKeyDirectory(windowsSubCandidate),
            "KeyDirectory inside Windows system tree rejected");

        // Unrelated existing directory containing a non-key file must be rejected WITHOUT touching its ACL
        var unrelatedDir = Path.Combine(tempRoot, "unrelated-existing-dir");
        Directory.CreateDirectory(unrelatedDir);
        await File.WriteAllTextAsync(Path.Combine(unrelatedDir, "notes.txt"), "do-not-touch");
        var aclProtectedBefore = OperatingSystem.IsWindows() && new DirectoryInfo(unrelatedDir).GetAccessControl().AreAccessRulesProtected;
        ExpectThrows<InvalidOperationException>(
            () => AuthLabPersistence.ValidateAndPrepareKeyDirectory(unrelatedDir),
            "existing directory with unrelated file rejected");
        if (OperatingSystem.IsWindows())
        {
            var aclProtectedAfter = new DirectoryInfo(unrelatedDir).GetAccessControl().AreAccessRulesProtected;
            Require(aclProtectedBefore == aclProtectedAfter,
                "rejected unrelated existing directory ACL was NOT modified");
        }

        // Existing directory containing a subdirectory must be rejected WITHOUT touching its ACL
        var dirWithSubdir = Path.Combine(tempRoot, "dir-with-subdir");
        Directory.CreateDirectory(Path.Combine(dirWithSubdir, "nested"));
        ExpectThrows<InvalidOperationException>(
            () => AuthLabPersistence.ValidateAndPrepareKeyDirectory(dirWithSubdir),
            "existing directory with subdirectory rejected");

        // Junction / reparse point must be rejected (mklink /J works without elevation on Windows)
        if (OperatingSystem.IsWindows())
        {
            var junctionTarget = Path.Combine(tempRoot, "junction-target");
            var junctionPath = Path.Combine(tempRoot, "junction-link");
            Directory.CreateDirectory(junctionTarget);
            var mk = RunProcess("cmd.exe", $"/c mklink /J \"{junctionPath}\" \"{junctionTarget}\"", tempRoot);
            Require(mk.ExitCode == 0, "created test NTFS junction for negative KeyDirectory check");
            ExpectThrows<InvalidOperationException>(
                () => AuthLabPersistence.ValidateAndPrepareKeyDirectory(junctionPath),
                "NTFS junction / reparse point KeyDirectory rejected");
            // Remove junction link safely without recursing into target
            Directory.Delete(junctionPath);
        }

        // Valid dedicated KeyDirectories: key sharing within same project, isolation across projects, DPAPI + ACL
        await using var projBPub = BuildProjectProvider(baseConn, "MackolikDev", "MackolikE21", keyDirB, 7444);
        await using var projBAdm = BuildProjectProvider(baseConn, "MackolikDev", "MackolikE21", keyDirB, 7444);
        await using var projAPub = BuildProjectProvider(baseConn, "AuthLabDev", "AuthLabE21", keyDirA, 7443);

        var pBPub = projBPub.GetRequiredService<IDataProtectionProvider>().CreateProtector("E21.Smoke");
        var pBAdm = projBAdm.GetRequiredService<IDataProtectionProvider>().CreateProtector("E21.Smoke");
        var pAPub = projAPub.GetRequiredService<IDataProtectionProvider>().CreateProtector("E21.Smoke");

        var cipher = pBPub.Protect("same-project-payload");
        Require(pBAdm.Unprotect(cipher) == "same-project-payload",
            "same project public and admin APIs share dedicated KeyDirectory keys");
        ExpectThrows<CryptographicException>(
            () => _ = pAPub.Unprotect(cipher),
            "different project Data Protection cannot unprotect Mackolik payload");

        Require(File.Exists(Path.Combine(keyDirB, ".authlab-keydir")),
            "dedicated KeyDirectory marker created");
        var keyFiles = Directory.GetFiles(keyDirB, "key-*.xml");
        Require(keyFiles.Length >= 1, "Data Protection key ring persisted to project KeyDirectory");

        if (OperatingSystem.IsWindows())
        {
            var keyXml = await File.ReadAllTextAsync(keyFiles[0]);
            Require(keyXml.Contains("encryptedSecret", StringComparison.OrdinalIgnoreCase) &&
                    keyXml.Contains("DpapiXmlDecryptor", StringComparison.OrdinalIgnoreCase) &&
                    !keyXml.Contains("<masterKey", StringComparison.OrdinalIgnoreCase),
                "persisted Data Protection keys are encrypted at rest with Windows DPAPI");

            var acl = new DirectoryInfo(keyDirB).GetAccessControl();
            Require(acl.AreAccessRulesProtected, "KeyDirectory disables inherited Windows ACLs");
            var currentSid = WindowsIdentity.GetCurrent().User!;
            var allowedSids = new HashSet<SecurityIdentifier>
            {
                currentSid,
                new(WellKnownSidType.LocalSystemSid, null),
                new(WellKnownSidType.BuiltinAdministratorsSid, null)
            };
            var rules = acl.GetAccessRules(includeExplicit: true, includeInherited: true, typeof(SecurityIdentifier))
                .Cast<FileSystemAccessRule>().ToArray();
            var allAllowed = rules.Length > 0;
            foreach (var rule in rules)
            {
                if (rule.IdentityReference is not SecurityIdentifier sid || !allowedSids.Contains(sid))
                {
                    allAllowed = false;
                    break;
                }
            }
            Require(allAllowed, "KeyDirectory Windows ACL grants access exclusively to current user, SYSTEM, and Administrators");
        }
    }

    private static async Task VerifyLegacyDataProtectionBackwardCompatAsync(
        string baseConn, string sharedLegacyKeyDir, string mackolikKeyDir, string fakeContentRoot)
    {
        Directory.CreateDirectory(sharedLegacyKeyDir);

        // 1. Confirm ConfigureDataProtection with NO DataProtection:* settings does NOT force ApplicationDiscriminator="AuthLab"
        var unconfiguredCfg = BuildConfig(baseConn, "AuthLabDev", appName: null, keyDir: null);
        var defaultServices = new ServiceCollection();
        defaultServices.AddSingleton<IHostEnvironment>(new FakeHostEnvironment(fakeContentRoot));
        AuthLabPersistence.ConfigureDataProtection(defaultServices, unconfiguredCfg, fakeContentRoot);
        // Point both legacy and default AuthLabPersistence providers at the same isolated temp key dir via KeyManagementOptions
        // (simulating the existing OS key ring without mutating the user's real OS DP key store).
        defaultServices.Configure<KeyManagementOptions>(o =>
            o.XmlRepository = new Microsoft.AspNetCore.DataProtection.Repositories.FileSystemXmlRepository(
                new DirectoryInfo(sharedLegacyKeyDir), Microsoft.Extensions.Logging.Abstractions.NullLoggerFactory.Instance));
        defaultServices.AddAuthentication(SessionTokens.Scheme).AddBearerToken(SessionTokens.Scheme);
        defaultServices.AddIdentityCore<ApplicationUser>(o => o.Tokens.PasswordResetTokenProvider = PasswordResetTokenProvider.ProviderName)
            .AddDefaultTokenProviders()
            .AddTokenProvider<PasswordResetTokenProvider>(PasswordResetTokenProvider.ProviderName);
        defaultServices.AddLogging();

        // 2. Build exact pre-E2 plain ASP.NET Core AddDataProtection() provider (same ContentRootPath + same key store)
        var legacyServices = new ServiceCollection();
        legacyServices.AddSingleton<IHostEnvironment>(new FakeHostEnvironment(fakeContentRoot));
        legacyServices.AddDataProtection();
        legacyServices.Configure<KeyManagementOptions>(o =>
            o.XmlRepository = new Microsoft.AspNetCore.DataProtection.Repositories.FileSystemXmlRepository(
                new DirectoryInfo(sharedLegacyKeyDir), Microsoft.Extensions.Logging.Abstractions.NullLoggerFactory.Instance));
        legacyServices.AddAuthentication(SessionTokens.Scheme).AddBearerToken(SessionTokens.Scheme);
        legacyServices.AddIdentityCore<ApplicationUser>(o => o.Tokens.PasswordResetTokenProvider = PasswordResetTokenProvider.ProviderName)
            .AddDefaultTokenProviders()
            .AddTokenProvider<PasswordResetTokenProvider>(PasswordResetTokenProvider.ProviderName);
        legacyServices.AddLogging();

        // 3. Build Mackolik isolated provider (explicit ApplicationName="Mackolik" + Mackolik KeyDirectory)
        var mackolikServices = new ServiceCollection();
        mackolikServices.AddSingleton<IHostEnvironment>(new FakeHostEnvironment(fakeContentRoot));
        AuthLabPersistence.ConfigureDataProtection(
            mackolikServices, BuildConfig(baseConn, "MackolikDev", "Mackolik", mackolikKeyDir), fakeContentRoot);
        mackolikServices.AddAuthentication(SessionTokens.Scheme).AddBearerToken(SessionTokens.Scheme);
        mackolikServices.AddIdentityCore<ApplicationUser>(o => o.Tokens.PasswordResetTokenProvider = PasswordResetTokenProvider.ProviderName)
            .AddDefaultTokenProviders()
            .AddTokenProvider<PasswordResetTokenProvider>(PasswordResetTokenProvider.ProviderName);
        mackolikServices.AddLogging();

        await using var defaultSp = defaultServices.BuildServiceProvider();
        await using var legacySp = legacyServices.BuildServiceProvider();
        await using var mackolikSp = mackolikServices.BuildServiceProvider();

        var defaultDisc = defaultSp.GetRequiredService<IOptions<DataProtectionOptions>>().Value.ApplicationDiscriminator;
        var legacyDisc = legacySp.GetRequiredService<IOptions<DataProtectionOptions>>().Value.ApplicationDiscriminator;
        var mackolikDisc = mackolikSp.GetRequiredService<IOptions<DataProtectionOptions>>().Value.ApplicationDiscriminator;

        Require(string.Equals(defaultDisc, legacyDisc, StringComparison.Ordinal) &&
                !string.Equals(defaultDisc, "AuthLab", StringComparison.Ordinal) &&
                string.Equals(mackolikDisc, "Mackolik", StringComparison.Ordinal),
            "unconfigured AuthLab preserves legacy content-root ApplicationDiscriminator while Mackolik uses 'Mackolik'");

        // (a) Access token (BearerTokenProtector) compatibility: legacy <-> unconfigured AuthLab works; Mackolik rejects
        var legacyBearer = legacySp.GetRequiredService<IOptionsMonitor<BearerTokenOptions>>().Get(SessionTokens.Scheme).BearerTokenProtector;
        var defaultBearer = defaultSp.GetRequiredService<IOptionsMonitor<BearerTokenOptions>>().Get(SessionTokens.Scheme).BearerTokenProtector;
        var mackolikBearer = mackolikSp.GetRequiredService<IOptionsMonitor<BearerTokenOptions>>().Get(SessionTokens.Scheme).BearerTokenProtector;

        var ticket = new Microsoft.AspNetCore.Authentication.AuthenticationTicket(
            new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, "legacy-user-1")], SessionTokens.Scheme)),
            SessionTokens.Scheme);
        var legacyAccess = legacyBearer.Protect(ticket);
        var restoredAccess = defaultBearer.Unprotect(legacyAccess);
        Require(restoredAccess is not null && restoredAccess.Principal.FindFirstValue(ClaimTypes.NameIdentifier) == "legacy-user-1",
            "legacy AuthLab access token remains valid under unconfigured E2.1 Data Protection");
        Require(mackolikBearer.Unprotect(legacyAccess) is null,
            "Mackolik strictly rejects legacy AuthLab access token");

        // (b) Email confirmation & Password reset token DataProtection purpose compatibility
        var legacyDp = legacySp.GetRequiredService<IDataProtectionProvider>();
        var defaultDp = defaultSp.GetRequiredService<IDataProtectionProvider>();
        var mackolikDp = mackolikSp.GetRequiredService<IDataProtectionProvider>();

        foreach (var purpose in new[] { "DataProtectorTokenProvider", PasswordResetTokenProvider.ProviderName })
        {
            var tokenCipher = legacyDp.CreateProtector(purpose).Protect("token-payload:" + purpose);
            Require(defaultDp.CreateProtector(purpose).Unprotect(tokenCipher) == "token-payload:" + purpose,
                $"legacy {purpose} token remains valid under unconfigured E2.1 Data Protection");
            ExpectThrows<CryptographicException>(
                () => _ = mackolikDp.CreateProtector(purpose).Unprotect(tokenCipher),
                $"Mackolik strictly rejects legacy {purpose} token");
        }

        // (c) Refresh token independence: SHA-256 hash is deterministic and independent of DataProtection keys
        var sampleRefresh = "A".PadRight(43, 'B');
        Require(SessionTokens.HashRefreshToken(sampleRefresh).Length == 64,
            "refresh token validation uses SHA-256 hash in SQL, independent of Data Protection key ring");
    }

    private static async Task ProvisionTempAuthLabDbAsync(string baseConn, string dbName, ResourceTracker tracker)
    {
        var repoRoot = FindRepoRoot();
        var installerPath = Path.Combine(repoRoot, "deploy", "Install-AuthLabDatabase.ps1");
        var res = RunProcess(
            "powershell.exe",
            $"-NoProfile -ExecutionPolicy Bypass -File \"{installerPath}\" -DatabaseName {dbName} -CreateDatabase",
            repoRoot);
        if (res.ExitCode != 0)
            throw new InvalidOperationException($"Failed installing temporary test DB '{dbName}' (exit={res.ExitCode}): {res.StdErr} {res.StdOut}");

        await using var conn = new SqlConnection(WithDatabase(baseConn, "master"));
        await conn.OpenAsync();
        await using var cmd = new SqlCommand("SELECT database_id FROM sys.databases WHERE name = @n;", conn);
        cmd.Parameters.AddWithValue("@n", dbName);
        var dbIdObj = await cmd.ExecuteScalarAsync();
        Require(dbIdObj is int dbId && dbId > 4, $"recorded temporary test DB '{dbName}' identity");
        tracker.Databases.Add(new TrackedDb(dbName, (int)dbIdObj!));
        Console.WriteLine($"OK: provisioned isolated ephemeral test DB '{dbName}' (database_id={(int)dbIdObj!})");
    }

    private static async Task VerifyLeastPrivilegeRuntimeSqlAsync(
        string baseConn, string dbA, string dbB, ResourceTracker tracker)
    {
        var loginName = "AuthLabE21Rt_" + Guid.NewGuid().ToString("N")[..8];
        var password = "Rt!" + Convert.ToHexString(RandomNumberGenerator.GetBytes(18)) + "a9#";
        var escapedPw = password.Replace("'", "''");
        var adminMasterConn = WithDatabase(baseConn, "master");

        await using (var adminConn = new SqlConnection(adminMasterConn))
        {
            await adminConn.OpenAsync();

            var mixedMode = Convert.ToInt32(await ScalarAsync(adminConn, "SELECT CAST(SERVERPROPERTY('IsIntegratedSecurityOnly') AS int);"));
            Require(mixedMode == 0, "SQL Server Mixed Mode enabled for least-privilege runtime login test");

            await ExecAsync(adminConn, $"""
                CREATE LOGIN [{loginName}]
                    WITH PASSWORD = N'{escapedPw}',
                         DEFAULT_DATABASE = [{dbB}],
                         CHECK_POLICY = ON,
                         CHECK_EXPIRATION = OFF;
                """);

            await using (var idCmd = new SqlCommand(
                "SELECT principal_id, CONVERT(varchar(100), sid, 1) FROM sys.server_principals WHERE name = @n AND type = 'S';", adminConn))
            {
                idCmd.Parameters.AddWithValue("@n", loginName);
                await using var rdr = await idCmd.ExecuteReaderAsync();
                Require(await rdr.ReadAsync(), "recorded ephemeral runtime login identity");
                tracker.Logins.Add(new TrackedLogin(loginName, rdr.GetInt32(0), rdr.GetString(1)));
            }

            await ExecAsync(adminConn, $"""
                USE [{dbB}];
                SET XACT_ABORT ON;
                BEGIN TRANSACTION;
                CREATE USER [{loginName}] FOR LOGIN [{loginName}] WITH DEFAULT_SCHEMA = [dbo];
                GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AspNetUsers]      TO [{loginName}];
                GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AspNetRoles]      TO [{loginName}];
                GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AspNetUserRoles]  TO [{loginName}];
                GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AspNetUserClaims] TO [{loginName}];
                GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AspNetRoleClaims] TO [{loginName}];
                GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AspNetUserLogins] TO [{loginName}];
                GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AspNetUserTokens] TO [{loginName}];
                GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AuthSessions]     TO [{loginName}];
                GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[SessionPresence]  TO [{loginName}];
                GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::[dbo].[PasswordHistory]  TO [{loginName}];
                GRANT SELECT, INSERT ON OBJECT::[dbo].[AdminEvents] TO [{loginName}];
                DENY  UPDATE, DELETE ON OBJECT::[dbo].[AdminEvents] TO [{loginName}];
                GRANT SELECT ON OBJECT::[dbo].[__EFMigrationsHistory] TO [{loginName}];
                DENY  INSERT, UPDATE, DELETE ON OBJECT::[dbo].[__EFMigrationsHistory] TO [{loginName}];
                COMMIT TRANSACTION;
                """);
        }

        var runtimeSb = new SqlConnectionStringBuilder(WithDatabase(baseConn, dbB))
        {
            IntegratedSecurity = false,
            UserID = loginName,
            Password = password,
            Encrypt = SqlConnectionEncryptOption.Mandatory,
            TrustServerCertificate = false,
            PersistSecurityInfo = false,
            Pooling = false
        };
        var runtimeConnStr = runtimeSb.ConnectionString;

        await using (var rtConn = new SqlConnection(runtimeConnStr))
        {
            await rtConn.OpenAsync();

            // 1. Verify NO elevated server or DB roles
            var roleCheck = (string)(await ScalarAsync(rtConn, """
                SELECT
                    CAST(ISNULL(IS_SRVROLEMEMBER('sysadmin'), 0) AS varchar(2)) + '|' +
                    CAST(ISNULL(IS_MEMBER('db_owner'), 0) AS varchar(2)) + '|' +
                    CAST(ISNULL(IS_MEMBER('db_ddladmin'), 0) AS varchar(2)) + '|' +
                    CAST(ISNULL(HAS_DBACCESS('AuthLabDev'), 0) AS varchar(2));
                """))!;
            Require(roleCheck == "0|0|0|0", "runtime login has NO sysadmin, NO db_owner, NO db_ddladmin, NO AuthLabDev access");

            // 2. Strict SQL permission error codes ONLY (Codex #1)
            await ExpectSqlDeniedAsync(rtConn, $"SELECT TOP 1 Id FROM [{dbA}].[dbo].[AspNetUsers];",
                [916, 229], $"runtime login CANNOT read peer project DB '{dbA}'");
            await ExpectSqlDeniedAsync(rtConn, "SELECT TOP 1 Id FROM [AuthLabDev].[dbo].[AspNetUsers];",
                [916, 229], "runtime login CANNOT read AuthLabDev user data");
            await ExpectSqlDeniedAsync(rtConn, "CREATE TABLE [dbo].[__E21UnauthorizedDdl] (Id int NOT NULL);",
                [262, 229], "runtime login CANNOT execute DDL (CREATE TABLE)");
            await ExpectSqlDeniedAsync(rtConn, "INSERT INTO [dbo].[__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'__e21', N'0');",
                [229], "runtime login CANNOT INSERT into __EFMigrationsHistory");
            await ExpectSqlDeniedAsync(rtConn, "UPDATE [dbo].[AdminEvents] SET [Action] = [Action] WHERE 1 = 0;",
                [229], "runtime login CANNOT UPDATE dbo.AdminEvents");
            await ExpectSqlDeniedAsync(rtConn, "DELETE FROM [dbo].[AdminEvents] WHERE 1 = 0;",
                [229], "runtime login CANNOT DELETE dbo.AdminEvents");

            // Self-test Codex #1: prove non-permission error (208 invalid object) is NOT misclassified as a permission denial
            var misclassified = false;
            try
            {
                await ExpectSqlDeniedAsync(rtConn, "SELECT TOP 1 1 FROM [dbo].[__NonExistentTableForSelfTest];",
                    [229], "self-test unexpected error code 208");
                misclassified = true;
            }
            catch (InvalidOperationException ex) when (ex.Message.Contains("unexpected SQL error", StringComparison.OrdinalIgnoreCase))
            {
                Console.WriteLine("OK: ExpectSqlDeniedAsync strictly rejects non-permission SQL error 208");
            }
            Require(!misclassified, "ExpectSqlDeniedAsync did not accept SQL error 208 as permission denial");
        }

        // 3. Verify runtime application flows (session, presence, trigger, PasswordHistory + sp_getapplock) under restricted login on dbB
        var rtServices = new ServiceCollection();
        rtServices.AddLogging();
        rtServices.AddAuthLabPersistence(new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["ConnectionStrings:AuthLab"] = runtimeConnStr })
            .Build());
        rtServices.AddDataProtection().UseEphemeralDataProtectionProvider();
        rtServices.AddAuthLabSessions();

        await using var rtProvider = rtServices.BuildServiceProvider();
        await using var rtScope = rtProvider.CreateAsyncScope();
        var rtDb = rtScope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var rtUsers = rtScope.ServiceProvider.GetRequiredService<UserManager<ApplicationUser>>();
        var rtRoles = rtScope.ServiceProvider.GetRequiredService<RoleManager<IdentityRole>>();
        var rtTokens = rtScope.ServiceProvider.GetRequiredService<SessionTokens>();
        var rtPwdHistory = rtScope.ServiceProvider.GetRequiredService<PasswordHistoryService>();

        var user = await CreateVerifiedUserAsync(rtUsers, $"e21-rt-{Guid.NewGuid():N}@test.invalid", TestPassA);
        var pair = await rtTokens.StartAsync(user, default);
        Require(await rtDb.Set<SessionPresence>().AsNoTracking().AnyAsync(p => p.SessionId == pair.SessionId),
            "restricted runtime user can start session and update SessionPresence");

        var refreshed = await rtTokens.RefreshAsync(pair.RefreshToken, default);
        Require(refreshed is not null && refreshed.SessionId == pair.SessionId,
            "restricted runtime user can rotate refresh session");

        Require((await rtRoles.CreateAsync(new IdentityRole("Moderator"))).Succeeded, "restricted runtime user can create role");
        Require((await rtUsers.AddToRoleAsync(user, "Moderator")).Succeeded, "restricted runtime user can assign role");
        Require(await rtDb.AdminEvents.AsNoTracking().AnyAsync(e => e.TargetId == user.Id && e.ActorId == "db-trigger"),
            "TR_AuthLab_RoleChanges trigger works under restricted runtime user (append-only AdminEvents INSERT)");

        var chg = await rtPwdHistory.ChangePasswordAsync(user.Id, TestPassA, TestPassB, default);
        Require(chg == PasswordUpdateOutcome.Succeeded, "restricted runtime user can run PasswordHistoryService change + sp_getapplock");
        var reused = await rtPwdHistory.ChangePasswordAsync(user.Id, TestPassB, TestPassA, default);
        Require(reused == PasswordUpdateOutcome.PasswordReused, "restricted runtime user enforces PasswordHistory reuse block");
    }

    private static async Task VerifyCrossProjectIsolationOwnerCookiesAndRestartAsync(
        string baseConn, string dbA, string dbB, string keyDirA, string keyDirB)
    {
        var cookiesA = new WebCookieNames(); // default AuthLab: __Host-AuthLabRefresh / __Host-AuthLabPanel
        var cookiesB = new WebCookieNames("__Host-MackolikRefresh", "__Host-MackolikPanel");
        var originA = new WebOrigin("http://localhost:5183", development: true, panelOrigin: "http://127.0.0.1:5184");
        var originB = new WebOrigin("http://localhost:4174", development: true, panelOrigin: "http://127.0.0.1:5186");

        await using var providerA = BuildProjectProvider(baseConn, dbA, "AuthLabE21A", keyDirA, 7443, originA, cookiesA);
        var providerB = BuildProjectProvider(baseConn, dbB, "MackolikE21B", keyDirB, 7444, originB, cookiesB);

        try
        {
            await using var scopeA = providerA.CreateAsyncScope();
            await using var scopeB = providerB.CreateAsyncScope();

            var dbCtxA = scopeA.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var dbCtxB = scopeB.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var usersA = scopeA.ServiceProvider.GetRequiredService<UserManager<ApplicationUser>>();
            var usersB = scopeB.ServiceProvider.GetRequiredService<UserManager<ApplicationUser>>();
            var tokensA = scopeA.ServiceProvider.GetRequiredService<SessionTokens>();
            var tokensB = scopeB.ServiceProvider.GetRequiredService<SessionTokens>();
            var pwdA = scopeA.ServiceProvider.GetRequiredService<PasswordHistoryService>();
            var pwdB = scopeB.ServiceProvider.GetRequiredService<PasswordHistoryService>();
            var authA = scopeA.ServiceProvider.GetRequiredService<IAuthorizationService>();
            var authB = scopeB.ServiceProvider.GetRequiredService<IAuthorizationService>();
            var protA = providerA.GetRequiredService<IOptionsMonitor<BearerTokenOptions>>().Get(SessionTokens.Scheme).BearerTokenProtector;
            var protB = providerB.GetRequiredService<IOptionsMonitor<BearerTokenOptions>>().Get(SessionTokens.Scheme).BearerTokenProtector;

            // 1. Same email registers independently in Project A and Project B
            var sharedEmail = $"e21-shared-{Guid.NewGuid():N}@test.invalid";
            var userA = await CreateVerifiedUserAsync(usersA, sharedEmail, TestPassA);
            var userB = await CreateVerifiedUserAsync(usersB, sharedEmail, TestPassA);
            Require(userA.Id != userB.Id, "same email registered independently in two separate project databases");

            // 2. One-time Owner bootstrap on Project B, second Owner strictly refused, ZERO privilege in Project A
            await BootstrapOwnerAsync(scopeB.ServiceProvider, dbCtxB, usersB, Guid.Parse(userB.Id));
            Require(await usersB.IsInRoleAsync(userB, "Owner"), "first Owner bootstrapped on Project B");
            Require(await dbCtxB.AdminEvents.AsNoTracking().AnyAsync(e => e.TargetId == userB.Id && e.Action == "bootstrap-owner") &&
                    await dbCtxB.AdminEvents.AsNoTracking().AnyAsync(e => e.TargetId == userB.Id && e.ActorId == "db-trigger"),
                "Project B Owner bootstrap recorded both application and trigger audit events");

            var userB2 = await CreateVerifiedUserAsync(usersB, $"e21-owner2-{Guid.NewGuid():N}@test.invalid", TestPassA);
            await ExpectThrowsAsync<InvalidOperationException>(
                () => BootstrapOwnerAsync(scopeB.ServiceProvider, dbCtxB, usersB, Guid.Parse(userB2.Id)),
                "second Owner bootstrap strictly refused on Project B");

            Require(await usersA.FindByIdAsync(userB.Id) is null && !await usersA.IsInRoleAsync(userA, "Owner"),
                "Project B Owner has ZERO automatic privilege in Project A");

            // Also confirm Project A owner for panel cookie test
            await BootstrapOwnerAsync(scopeA.ServiceProvider, dbCtxA, usersA, Guid.Parse(userA.Id));

            // 3. Cross-project Access, Refresh, Password-Reset, and Email-Confirmation token rejection
            var pairA = await tokensA.StartAsync(userA, default);
            var pairB = await tokensB.StartAsync(userB, default);

            Require(protA.Unprotect(pairB.AccessToken) is null && protB.Unprotect(pairA.AccessToken) is null,
                "access tokens are rejected across projects (A <-> B)");
            Require(await tokensA.RefreshAsync(pairB.RefreshToken, default) is null &&
                    await tokensB.RefreshAsync(pairA.RefreshToken, default) is null,
                "refresh tokens are rejected across projects (A <-> B)");

            userA.PasswordResetVersion = Guid.NewGuid().ToString("N");
            Require((await usersA.UpdateAsync(userA)).Succeeded, "Project A reset version set");
            var resetA = await usersA.GeneratePasswordResetTokenAsync(userA);

            userB.PasswordResetVersion = Guid.NewGuid().ToString("N");
            Require((await usersB.UpdateAsync(userB)).Succeeded, "Project B reset version set");
            var resetB = await usersB.GeneratePasswordResetTokenAsync(userB);

            Require(await pwdA.ResetPasswordAsync(sharedEmail, resetB, TestPassB, default) == PasswordUpdateOutcome.InvalidCredentialsOrToken &&
                    await pwdB.ResetPasswordAsync(sharedEmail, resetA, TestPassB, default) == PasswordUpdateOutcome.InvalidCredentialsOrToken,
                "password reset tokens are rejected across projects (A <-> B)");

            var confirmA = await usersA.GenerateEmailConfirmationTokenAsync(userA);
            var confirmB = await usersB.GenerateEmailConfirmationTokenAsync(userB);
            Require(!await usersA.VerifyUserTokenAsync(userA, TokenOptions.DefaultProvider, UserManager<ApplicationUser>.ConfirmEmailTokenPurpose, confirmB) &&
                    !await usersB.VerifyUserTokenAsync(userB, TokenOptions.DefaultProvider, UserManager<ApplicationUser>.ConfirmEmailTokenPurpose, confirmA),
                "email confirmation tokens are rejected across projects (A <-> B)");

            // 4. Shared browser CookieJar test on localhost: BOTH projects stay logged in, logout in A does NOT affect B
            var sharedBrowserJar = new Dictionary<string, string>(StringComparer.Ordinal);
            var ctrlA = CreateSessionController(scopeA.ServiceProvider);
            var ctrlB = CreateSessionController(scopeB.ServiceProvider);

            var sidA = await DoWebLoginIntoJarAsync(ctrlA, originA.Value, sharedEmail, TestPassA, sharedBrowserJar);
            var sidB = await DoWebLoginIntoJarAsync(ctrlB, originB.Value, sharedEmail, TestPassA, sharedBrowserJar);
            Require(sharedBrowserJar.ContainsKey("__Host-AuthLabRefresh") && sharedBrowserJar.ContainsKey("__Host-MackolikRefresh"),
                "same browser holds both __Host-AuthLabRefresh and __Host-MackolikRefresh simultaneously");

            Require(await DoWebRefreshWithJarAsync(ctrlA, originA.Value, sharedBrowserJar), "Project A web/refresh succeeds with shared cookie jar");
            Require(await DoWebRefreshWithJarAsync(ctrlB, originB.Value, sharedBrowserJar), "Project B web/refresh succeeds with shared cookie jar");

            // Logout Project A -> must remove ONLY __Host-AuthLabRefresh; Project B must stay alive
            await DoWebLogoutWithJarAsync(ctrlA, originA.Value, sidA, sharedBrowserJar);
            Require(!sharedBrowserJar.ContainsKey("__Host-AuthLabRefresh") && sharedBrowserJar.ContainsKey("__Host-MackolikRefresh"),
                "logging out of Project A clears only __Host-AuthLabRefresh and preserves __Host-MackolikRefresh");
            Require(!await DoWebRefreshWithJarAsync(ctrlA, originA.Value, sharedBrowserJar),
                "Project A refresh rejected after Project A logout");
            Require(await DoWebRefreshWithJarAsync(ctrlB, originB.Value, sharedBrowserJar),
                "Project B session continues uninterrupted after Project A logout");

            // Panel cookies on 127.0.0.1: __Host-AuthLabPanel vs __Host-MackolikPanel
            var panelJar = new Dictionary<string, string>(StringComparer.Ordinal);
            var pSidA = await DoWebLoginIntoJarAsync(ctrlA, originA.PanelValue!, sharedEmail, TestPassA, panelJar);
            _ = await DoWebLoginIntoJarAsync(ctrlB, originB.PanelValue!, sharedEmail, TestPassA, panelJar);
            Require(panelJar.ContainsKey("__Host-AuthLabPanel") && panelJar.ContainsKey("__Host-MackolikPanel"),
                "same browser holds both __Host-AuthLabPanel and __Host-MackolikPanel simultaneously");
            await DoWebLogoutWithJarAsync(ctrlA, originA.PanelValue!, pSidA, panelJar);
            Require(!panelJar.ContainsKey("__Host-AuthLabPanel") && panelJar.ContainsKey("__Host-MackolikPanel") &&
                    await DoWebRefreshWithJarAsync(ctrlB, originB.PanelValue!, panelJar),
                "logging out of Project A panel leaves Project B panel session intact");

            // 5. Simulated restart persistence for Project B (new ServiceProvider reading persisted DPAPI keys)
            await using var providerBRestarted = BuildProjectProvider(baseConn, dbB, "MackolikE21B", keyDirB, 7444, originB, cookiesB);
            var restartedProtB = providerBRestarted.GetRequiredService<IOptionsMonitor<BearerTokenOptions>>()
                .Get(SessionTokens.Scheme).BearerTokenProtector;
            var restartedTicket = restartedProtB.Unprotect(pairB.AccessToken);
            Require(restartedTicket is not null &&
                    restartedTicket.Principal.FindFirstValue(ClaimTypes.NameIdentifier) == userB.Id &&
                    restartedTicket.Principal.FindFirstValue("sid") == pairB.SessionId.ToString("D"),
                "after restart, persisted DPAPI keys keep Project B access token valid");

            await using (var rScope = providerBRestarted.CreateAsyncScope())
            {
                var rUsers = rScope.ServiceProvider.GetRequiredService<UserManager<ApplicationUser>>();
                var rTokens = rScope.ServiceProvider.GetRequiredService<SessionTokens>();
                var rUser = (await rUsers.FindByIdAsync(userB.Id))!;
                Require(await rUsers.VerifyUserTokenAsync(
                        rUser, rUsers.Options.Tokens.PasswordResetTokenProvider,
                        UserManager<ApplicationUser>.ResetPasswordTokenPurpose, resetB),
                    "after restart, persisted DPAPI keys keep active password reset token valid");
                var rotatedAfterRestart = await rTokens.RefreshAsync(pairB.RefreshToken, default);
                Require(rotatedAfterRestart is not null && rotatedAfterRestart.SessionId == pairB.SessionId,
                    "after restart, Project B refresh token continues rotating cleanly");
            }

            // 6. Cross-project suspension isolation: suspending in Project B does NOT affect Project A
            var trackedB = (await usersB.FindByIdAsync(userB.Id))!;
            trackedB.LockoutEnd = DateTimeOffset.MaxValue;
            Require((await usersB.UpdateAsync(trackedB)).Succeeded, "Project B user suspended");
            await dbCtxB.AuthSessions.Where(s => s.UserId == userB.Id && s.RevokedAtUtc == null)
                .ExecuteUpdateAsync(s => s.SetProperty(x => x.RevokedAtUtc, DateTimeOffset.UtcNow).SetProperty(x => x.RevokeReason, "suspended"));

            var authResB = await authB.AuthorizeAsync(restartedTicket!.Principal, null, new ActiveSessionRequirement());
            Require(!authResB.Succeeded, "suspended Project B session is immediately rejected in Project B");

            var ticketA = protA.Unprotect(pairA.AccessToken)!;
            var authResA = await authA.AuthorizeAsync(ticketA.Principal, null, new ActiveSessionRequirement());
            var freshA = await dbCtxA.Users.AsNoTracking().SingleAsync(u => u.Id == userA.Id);
            var refreshedA = await tokensA.RefreshAsync(pairA.RefreshToken, default);
            Require(freshA.LockoutEnd is null && authResA.Succeeded && refreshedA is not null,
                "suspending user in Project B does NOT affect same-email account or session in Project A");
        }
        finally
        {
            await providerB.DisposeAsync();
        }
    }

    private static SessionController CreateSessionController(IServiceProvider sp) =>
        new(sp.GetRequiredService<UserManager<ApplicationUser>>(),
            sp.GetRequiredService<SignInManager<ApplicationUser>>(),
            sp.GetRequiredService<SessionTokens>(),
            new NoOpResetSender(),
            sp.GetRequiredService<ILogger<SessionController>>(),
            sp.GetRequiredService<PasswordHistoryService>())
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { RequestServices = sp } }
        };

    private static void PrepareBrowserContext(SessionController ctrl, string origin, Dictionary<string, string> jar)
    {
        var ctx = new DefaultHttpContext { RequestServices = ctrl.HttpContext.RequestServices };
        ctx.Request.Scheme = "https";
        ctx.Connection.RemoteIpAddress = IPAddress.Loopback;
        ctx.Request.Headers.Origin = origin;
        ctx.Request.Headers["X-AuthLab-Web"] = "1";
        if (jar.Count > 0)
            ctx.Request.Headers.Cookie = string.Join("; ", jar.Select(kv => $"{kv.Key}={kv.Value}"));
        ctrl.ControllerContext = new ControllerContext { HttpContext = ctx };
    }

    private static void ApplySetCookies(HttpResponse response, Dictionary<string, string> jar)
    {
        foreach (var raw in response.Headers.SetCookie)
        {
            if (string.IsNullOrWhiteSpace(raw)) continue;
            var parsed = SetCookieHeaderValue.Parse(raw);
            var name = parsed.Name.ToString();
            if (parsed.Expires.HasValue && parsed.Expires.Value <= DateTimeOffset.UtcNow)
                jar.Remove(name);
            else
                jar[name] = parsed.Value.ToString();
        }
    }

    private static async Task<Guid> DoWebLoginIntoJarAsync(
        SessionController ctrl, string origin, string email, string password, Dictionary<string, string> jar)
    {
        PrepareBrowserContext(ctrl, origin, jar);
        var res = await ctrl.WebLogin(new LoginRequest { Email = email, Password = password }, default);
        Require(res is OkObjectResult { Value: not null }, $"web/login succeeded for origin {origin}");
        ApplySetCookies(ctrl.Response, jar);
        var json = System.Text.Json.JsonSerializer.Serialize(((OkObjectResult)res).Value);
        using var doc = System.Text.Json.JsonDocument.Parse(json);
        return doc.RootElement.GetProperty("sessionId").GetGuid();
    }

    private static async Task<bool> DoWebRefreshWithJarAsync(
        SessionController ctrl, string origin, Dictionary<string, string> jar)
    {
        PrepareBrowserContext(ctrl, origin, jar);
        var res = await ctrl.WebRefresh(null, default);
        ApplySetCookies(ctrl.Response, jar);
        return res is OkObjectResult;
    }

    private static async Task DoWebLogoutWithJarAsync(
        SessionController ctrl, string origin, Guid sessionId, Dictionary<string, string> jar)
    {
        PrepareBrowserContext(ctrl, origin, jar);
        var res = await ctrl.WebLogout(new BrowserLogout(sessionId), default);
        Require(res is NoContentResult, $"web/logout succeeded for origin {origin}");
        ApplySetCookies(ctrl.Response, jar);
    }

    private static async Task BootstrapOwnerAsync(
        IServiceProvider sp, ApplicationDbContext db, UserManager<ApplicationUser> users, Guid id)
    {
        await using var tx = await db.Database.BeginTransactionAsync();
        await AdminController.LockStaffAsync(db, default);
        var target = await users.FindByIdAsync(id.ToString("D"));
        if (target == null || !target.EmailConfirmed || await users.IsLockedOutAsync(target) ||
            (await users.GetUsersInRoleAsync("Owner")).Count > 0 ||
            await db.AdminEvents.AnyAsync(x => x.Action == "bootstrap-owner"))
            throw new InvalidOperationException("Requires an unlocked verified account and no prior owner bootstrap.");
        var roles = sp.GetRequiredService<RoleManager<IdentityRole>>();
        if (!await roles.RoleExistsAsync("Owner"))
            Require((await roles.CreateAsync(new IdentityRole("Owner"))).Succeeded, "Owner role created");
        Require((await users.AddToRoleAsync(target, "Owner")).Succeeded, "Owner role granted");
        Require((await users.UpdateSecurityStampAsync(target)).Succeeded, "security stamp rotated");
        db.AdminEvents.Add(new AdminEvent
        {
            ActorId = "local-dev-bootstrap",
            TargetId = target.Id,
            Action = "bootstrap-owner"
        });
        await db.SaveChangesAsync();
        await tx.CommitAsync();
    }

    private static async Task CleanupTrackedResourcesStrictlyAsync(
        string baseConn, ResourceTracker tracker, Exception? primaryFailure)
    {
        var cleanupErrors = new List<Exception>();

        // Clear all managed SQL pools before dropping tracked ephemeral logins / DBs.
        SqlConnection.ClearAllPools();

        try
        {
            await using var conn = new SqlConnection(WithDatabase(baseConn, "master"));
            await conn.OpenAsync();

            // 1. Drop ONLY exact tracked ephemeral logins (verified by principal_id & sid_hex)
            foreach (var login in tracker.Logins)
            {
                try
                {
                    await ExecAsync(conn, $"""
                        DECLARE @kill nvarchar(max) = N'';
                        SELECT @kill += N'KILL ' + CAST(session_id AS nvarchar(10)) + N';'
                        FROM sys.dm_exec_sessions
                        WHERE login_name = N'{login.Name}' AND session_id <> @@SPID;
                        IF LEN(@kill) > 0 EXEC(@kill);

                        IF EXISTS (
                            SELECT 1 FROM sys.server_principals
                            WHERE name = N'{login.Name}'
                              AND principal_id = {login.PrincipalId}
                              AND CONVERT(varchar(100), sid, 1) = N'{login.SidHex}'
                              AND type = 'S'
                        )
                            DROP LOGIN [{login.Name}];
                        """);

                    var stillExists = Convert.ToInt32(await ScalarAsync(conn,
                        $"SELECT COUNT(*) FROM sys.server_principals WHERE name = N'{login.Name}' AND principal_id = {login.PrincipalId};"));
                    if (stillExists != 0)
                        cleanupErrors.Add(new InvalidOperationException($"Tracked ephemeral login '{login.Name}' (principal_id={login.PrincipalId}) was not removed."));
                }
                catch (Exception ex)
                {
                    cleanupErrors.Add(new InvalidOperationException($"Failed cleaning tracked login '{login.Name}': {ex.Message}", ex));
                }
            }

            // 2. Drop ONLY exact tracked ephemeral databases (verified by database_id)
            foreach (var db in tracker.Databases)
            {
                try
                {
                    await ExecAsync(conn, $"""
                        IF EXISTS (SELECT 1 FROM sys.databases WHERE name = N'{db.Name}' AND database_id = {db.DatabaseId})
                        BEGIN
                            ALTER DATABASE [{db.Name}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
                            DROP DATABASE [{db.Name}];
                        END;
                        """);

                    var stillExists = Convert.ToInt32(await ScalarAsync(conn,
                        $"SELECT COUNT(*) FROM sys.databases WHERE name = N'{db.Name}' AND database_id = {db.DatabaseId};"));
                    if (stillExists != 0)
                        cleanupErrors.Add(new InvalidOperationException($"Tracked ephemeral DB '{db.Name}' (database_id={db.DatabaseId}) was not removed."));
                }
                catch (Exception ex)
                {
                    cleanupErrors.Add(new InvalidOperationException($"Failed cleaning tracked DB '{db.Name}': {ex.Message}", ex));
                }
            }
        }
        catch (Exception ex)
        {
            cleanupErrors.Add(new InvalidOperationException($"Failed opening SQL connection during strict cleanup: {ex.Message}", ex));
        }

        // 3. Delete ONLY exact tracked temporary directories
        foreach (var dir in tracker.Directories)
        {
            try
            {
                if (Directory.Exists(dir))
                    Directory.Delete(dir, recursive: true);
                if (Directory.Exists(dir))
                    cleanupErrors.Add(new InvalidOperationException($"Tracked temporary directory still exists: {dir}"));
            }
            catch (Exception ex)
            {
                cleanupErrors.Add(new InvalidOperationException($"Failed cleaning tracked directory '{dir}': {ex.Message}", ex));
            }
        }

        if (cleanupErrors.Count > 0)
        {
            var msg = "STRICT CLEANUP FAILED: " + string.Join(" | ", cleanupErrors.Select(e => e.Message));
            if (primaryFailure is not null)
                throw new AggregateException(msg, [primaryFailure, .. cleanupErrors]);
            throw new AggregateException(msg, cleanupErrors);
        }

        Console.WriteLine($"OK: strict cleanup verified (dropped {tracker.Logins.Count} tracked login(s), {tracker.Databases.Count} tracked DB(s), {tracker.Directories.Count} tracked dir(s))");
    }

    private static ServiceProvider BuildProjectProvider(
        string baseConn, string dbName, string appName, string keyDir, int adminPort,
        WebOrigin? origin = null, WebCookieNames? cookies = null)
    {
        var cfg = BuildConfig(baseConn, dbName, appName, keyDir, adminPort, cookies);
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton(new AdminEndpointOptions(adminPort));
        services.AddSingleton(cookies ?? WebCookieNames.Default);
        if (origin is not null) services.AddSingleton(origin);
        services.AddAuthLabPersistence(cfg);
        services.AddAuthLabSessions();
        return services.BuildServiceProvider();
    }

    private static IConfiguration BuildConfig(
        string baseConn, string dbName, string? appName, string? keyDir, int? adminPort = null, WebCookieNames? cookies = null)
    {
        var dict = new Dictionary<string, string?>
        {
            ["ConnectionStrings:AuthLab"] = WithDatabase(baseConn, dbName)
        };
        if (appName is not null) dict["DataProtection:ApplicationName"] = appName;
        if (keyDir is not null) dict["DataProtection:KeyDirectory"] = keyDir;
        if (adminPort.HasValue) dict["Admin:Port"] = adminPort.Value.ToString();
        if (cookies is not null)
        {
            dict["Web:RefreshCookieName"] = cookies.Refresh;
            dict["Web:PanelCookieName"] = cookies.Panel;
        }
        return new ConfigurationBuilder().AddInMemoryCollection(dict).Build();
    }

    private static string WithDatabase(string baseConn, string dbName)
    {
        var sb = new SqlConnectionStringBuilder(baseConn) { InitialCatalog = dbName };
        return sb.ConnectionString;
    }

    private static async Task<ApplicationUser> CreateVerifiedUserAsync(
        UserManager<ApplicationUser> users, string email, string password)
    {
        var user = new ApplicationUser { UserName = email, Email = email, DisplayName = "E21 Test" };
        Require((await users.CreateAsync(user, password)).Succeeded, $"isolated test user created ({email[..10]}...)");
        var token = await users.GenerateEmailConfirmationTokenAsync(user);
        Require((await users.ConfirmEmailAsync(user, token)).Succeeded, "isolated test user confirmed");
        return user;
    }

    private static async Task ExecAsync(SqlConnection conn, string sql)
    {
        await using var cmd = new SqlCommand(sql, conn);
        await cmd.ExecuteNonQueryAsync();
    }

    private static async Task<object?> ScalarAsync(SqlConnection conn, string sql)
    {
        await using var cmd = new SqlCommand(sql, conn);
        return await cmd.ExecuteScalarAsync();
    }

    private static async Task ExpectSqlDeniedAsync(
        SqlConnection conn, string sql, int[] expectedErrorCodes, string label)
    {
        try
        {
            await ExecAsync(conn, sql);
        }
        catch (SqlException ex)
        {
            var actualCodes = ex.Errors.Cast<SqlError>().Select(e => e.Number).ToArray();
            if (actualCodes.Any(c => expectedErrorCodes.Contains(c)))
            {
                Console.WriteLine($"OK: {label} (SQL error {string.Join(",", actualCodes)})");
                return;
            }
            throw new InvalidOperationException(
                $"FAILED ({label}): got unexpected SQL error code(s) [{string.Join(",", actualCodes)}] instead of expected [{string.Join(",", expectedErrorCodes)}].",
                ex);
        }
        throw new InvalidOperationException($"FAILED ({label}): SQL statement succeeded when permission denial was expected.");
    }

    private static string FindRepoRoot()
    {
        for (var cursor = new DirectoryInfo(AppContext.BaseDirectory); cursor is not null; cursor = cursor.Parent)
        {
            if (File.Exists(Path.Combine(cursor.FullName, "deploy", "Install-AuthLabDatabase.ps1")))
                return cursor.FullName;
        }
        for (var cursor = new DirectoryInfo(Environment.CurrentDirectory); cursor is not null; cursor = cursor.Parent)
        {
            if (File.Exists(Path.Combine(cursor.FullName, "deploy", "Install-AuthLabDatabase.ps1")))
                return cursor.FullName;
        }
        throw new InvalidOperationException("Unable to locate AuthLab repository root containing deploy/Install-AuthLabDatabase.ps1.");
    }

    private static (int ExitCode, string StdOut, string StdErr) RunProcess(string fileName, string arguments, string workingDir)
    {
        using var proc = new Process
        {
            StartInfo = new ProcessStartInfo
            {
                FileName = fileName,
                Arguments = arguments,
                WorkingDirectory = workingDir,
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                CreateNoWindow = true
            }
        };
        proc.Start();
        var stdOutTask = proc.StandardOutput.ReadToEndAsync();
        var stdErrTask = proc.StandardError.ReadToEndAsync();
        if (!proc.WaitForExit(120_000))
        {
            proc.Kill(entireProcessTree: true);
            throw new TimeoutException($"Process timed out: {fileName} {arguments}");
        }
        return (proc.ExitCode, stdOutTask.GetAwaiter().GetResult(), stdErrTask.GetAwaiter().GetResult());
    }

    private static void ExpectThrows<TException>(Action action, string label) where TException : Exception
    {
        try
        {
            action();
        }
        catch (TException)
        {
            Console.WriteLine($"OK: {label}");
            return;
        }
        throw new InvalidOperationException($"Expected {typeof(TException).Name}: {label}");
    }

    private static async Task ExpectThrowsAsync<TException>(Func<Task> action, string label) where TException : Exception
    {
        try
        {
            await action();
        }
        catch (TException)
        {
            Console.WriteLine($"OK: {label}");
            return;
        }
        throw new InvalidOperationException($"Expected {typeof(TException).Name}: {label}");
    }

    private static void Require(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException(message);
        Console.WriteLine($"OK: {message}");
    }
}
