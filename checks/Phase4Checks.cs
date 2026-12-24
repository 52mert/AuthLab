using System.Net;
using System.Reflection;
using System.Security.Claims;
using AuthLab.Api.Auth;
using AuthLab.Api.Data;
using AuthLab.Api.Models;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ApplicationModels;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

internal static class Phase4Checks
{
    static void Check(bool ok, string name)
    {
        if (!ok) throw new InvalidOperationException(name);
        Console.WriteLine("OK: " + name);
    }
    static DefaultHttpContext Local()
    {
        var http = new DefaultHttpContext();
        http.Request.Scheme = "https";
        http.Connection.LocalIpAddress = http.Connection.RemoteIpAddress = IPAddress.Loopback;
        http.Connection.LocalPort = 7443;
        return http;
    }

    public static async Task Offline(IServiceProvider sp)
    {
        foreach (var admin in new[] { false, true })
        {
            var model = new ApplicationModel();
            foreach (var type in new[] { typeof(AuthController), typeof(SessionController), typeof(AdminController) })
                model.Controllers.Add(new ControllerModel(type.GetTypeInfo(), Array.Empty<object>()));
            new ControllerScope(admin).Apply(model);
            Check(model.Controllers.Count == (admin ? 1 : 2) &&
                model.Controllers.All(c => (c.ControllerType.AsType() == typeof(AdminController)) == admin), $"controller isolation admin={admin}");
        }
        var http = Local();
        Check(StaffHandler.Local(http), "local HTTPS admin port allowed");
        http.Connection.RemoteIpAddress = IPAddress.Parse("192.0.2.1");
        http.Request.Headers["X-Forwarded-For"] = "127.0.0.1";
        Check(!StaffHandler.Local(http), "remote rejected despite forwarded header");
        http = Local();
        http.Connection.LocalPort = 7285;
        Check(!StaffHandler.Local(http), "public port rejected");
        http = Local();
        http.Request.Scheme = "http";
        Check(!StaffHandler.Local(http), "plain HTTP rejected");
        var policies = sp.GetRequiredService<IOptions<AuthorizationOptions>>().Value;
        var owner = policies.GetPolicy("OwnerOnly")!;
        Check(owner.Requirements.OfType<ActiveSessionRequirement>().Any() &&
            owner.Requirements.OfType<StaffRequirement>().Single().OwnerOnly, "owner requires active session and owner role");
        foreach (var method in new[] { "Admins", "GrantAdmin", "RemoveAdmin" })
            Check(typeof(AdminController).GetMethod(method)!.GetCustomAttributes<AuthorizeAttribute>()
                .Any(a => a.Policy == "OwnerOnly"), method + " owner-only endpoint");
        var directoryDb = sp.GetRequiredService<ApplicationDbContext>();
        Check(AdminController.DirectoryQuery(directoryDb, 2, "test", true).ToQueryString().Contains("NormalizedEmail") &&
            !AdminController.DirectoryQuery(directoryDb, 1, "test", false).ToQueryString().Contains("NormalizedEmail"),
            "directory SQL translated, moderator email lookup disabled");
        foreach (var status in new[] { "with-session", "without-session", "suspended" })
        {
            var sql = AdminController.DirectoryQuery(directoryDb, 2, "test", true, true, status).ToQueryString();
            Check(sql.Contains("AuthSessions") && sql.Contains("RevokedAtUtc") && sql.Contains("OFFSET") &&
                sql.Contains("SecurityStamp") && sql.Contains("ExpiresAtUtc") && sql.Contains("SeenAtUtc"), $"directory SQL: {status}");
        }
        Check(AdminController.DirectoryQuery(directoryDb, 1, "", false, showSession: true).ToQueryString().Contains("AuthSessions") &&
            !AdminController.DirectoryQuery(directoryDb, 1, "test", false, showSession: true).ToQueryString().Contains("NormalizedEmail"),
            "moderator directory includes read-only sessions without email lookup");
        Check(AdminController.AuditQuery(directoryDb).ToQueryString().Contains("DisplayName"), "audit SQL resolves names");
        Check(SessionController.HighestRole([]) == "User" &&
            SessionController.HighestRole(["Moderator"]) == "Moderator" &&
            SessionController.HighestRole(["Moderator", "ADMIN"]) == "Admin" &&
            SessionController.HighestRole(["Admin", "Owner"]) == "Owner", "profile role priority");
        Check(AdminController.AdminLimit == 10, "ten delegated administrators");
        foreach (var name in new[] { "StaffRead", "AdminWrite" })
        {
            var policy = policies.GetPolicy(name)!;
            Check(policy.Requirements.OfType<ActiveSessionRequirement>().Any() &&
                policy.Requirements.OfType<StaffRequirement>().Single().AllowModerator == (name == "StaffRead"), name + " checks session and role");
        }
        using var counter = new LoginFailures();
        counter.Record("test@example.test", false);
        counter.Record("test@example.test", false);
        Check(!counter.Required("TEST@example.test"), "two failures below threshold");
        counter.Record("Test@example.test", false);
        Check(counter.Required("test@example.test"), "third failure requires challenge");
        counter.Record("test@example.test", true);
        Check(!counter.Required("test@example.test"), "success clears counter");
        var config = new ConfigurationBuilder().AddInMemoryCollection().Build();
        config["Captcha:Secret"] = "test-only";
        config["Captcha:Hostname"] = "localhost";
        using var client = new HttpClient(new MockHandler());
        var verifier = new Turnstile(client, config);
        Check(!await verifier.Verify("", "login", default), "missing token rejected");
        Check(await verifier.Verify("test", "login", default), "mock Turnstile accepted");
        Check(!await verifier.Verify("test", "register", default), "wrong action rejected");
        config["Captcha:Hostname"] = "example.test";
        Check(!await verifier.Verify("test", "login", default), "wrong hostname rejected");
    }

    sealed class MockHandler : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            { Content = new StringContent("""{"success":true,"hostname":"localhost","action":"login"}""", System.Text.Encoding.UTF8, "application/json") });
    }

    public static async Task Bootstrap(IServiceProvider sp, ApplicationDbContext db, UserManager<ApplicationUser> users, Guid id)
    {
        await using var tx = await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable);
        await AdminController.LockStaffAsync(db, default);
        var target = await users.FindByIdAsync(id.ToString("D"));
        if (target == null || !target.EmailConfirmed || await users.IsLockedOutAsync(target) ||
            (await users.GetUsersInRoleAsync("Owner")).Count > 0 ||
            await db.AdminEvents.AnyAsync(x => x.Action == "bootstrap-owner"))
            throw new InvalidOperationException("Requires an unlocked verified account and no prior owner bootstrap.");
        var existing = await users.GetUsersInRoleAsync("Admin");
        if (existing.Count > 0 && (existing.Count != 1 || existing[0].Id != target.Id))
            throw new InvalidOperationException("Only the existing single legacy admin can become owner.");
        if (existing.Count == 1) Check((await users.RemoveFromRoleAsync(target, "Admin")).Succeeded, "legacy role removed");
        await Grant(sp, users, target, "Owner");
        Check((await users.UpdateSecurityStampAsync(target)).Succeeded, "existing sessions invalidated");
        db.AdminEvents.Add(new AdminEvent { ActorId = "local-dev-bootstrap", TargetId = target.Id, Action = "bootstrap-owner" });
        await db.SaveChangesAsync();
        await tx.CommitAsync();
    }

    static async Task Grant(IServiceProvider sp, UserManager<ApplicationUser> users, ApplicationUser user, string name)
    {
        var roles = sp.GetRequiredService<RoleManager<IdentityRole>>();
        if (!await roles.RoleExistsAsync(name)) Check((await roles.CreateAsync(new IdentityRole(name))).Succeeded, "role created");
        Check((await users.AddToRoleAsync(user, name)).Succeeded, "granted " + name);
    }

    public static async Task Sql(IServiceProvider sp, ApplicationDbContext db, UserManager<ApplicationUser> users)
    {
        await using var tx = await db.Database.BeginTransactionAsync();
        await AdminController.LockStaffAsync(db, default);
        async Task<ApplicationUser> Create()
        {
            var email = $"phase4-{Guid.NewGuid():N}@example.test";
            var u = new ApplicationUser { UserName = email, Email = email, EmailConfirmed = true, DisplayName = "Phase4" };
            Check((await users.CreateAsync(u)).Succeeded, "temporary account created");
            return u;
        }
        var actor = await Create();
        var target = await Create();
        var http = Local();
        http.RequestServices = sp;
        var session = new AuthSession { UserId = actor.Id, SecurityStamp = actor.SecurityStamp!,
            RefreshTokenHash = SessionTokens.HashRefreshToken(SessionTokens.NewRefreshToken()),
            CreatedAtUtc = DateTimeOffset.UtcNow, ExpiresAtUtc = DateTimeOffset.UtcNow.AddHours(1) };
        db.AuthSessions.Add(session);
        await db.SaveChangesAsync();
        http.User = new ClaimsPrincipal(new ClaimsIdentity(new[] { new Claim(ClaimTypes.NameIdentifier, actor.Id),
            new Claim("sid", session.Id.ToString()) }, SessionTokens.Scheme));
        var auth = sp.GetRequiredService<IAuthorizationService>();
        async Task<bool> Allowed(string policy) => (await auth.AuthorizeAsync(http.User, http, policy)).Succeeded;
        var profile = new SessionController(users, sp.GetRequiredService<SignInManager<ApplicationUser>>(),
            sp.GetRequiredService<SessionTokens>(), new Phase3Checks.ResetCapture(),
            Microsoft.Extensions.Logging.Abstractions.NullLogger<SessionController>.Instance,
            sp.GetRequiredService<PasswordHistoryService>())
            { ControllerContext = new ControllerContext { HttpContext = http } };
        async Task CheckProfile(string expected)
        {
            var response = await profile.Me() as OkObjectResult;
            var json = System.Text.Json.JsonSerializer.SerializeToElement(response?.Value,
                System.Text.Json.JsonSerializerOptions.Web);
            Check(json.GetProperty("role").GetString() == expected &&
                (expected == "Owner" ? json.GetProperty("adminLimit").GetInt32() == AdminController.AdminLimit :
                 json.GetProperty("adminLimit").ValueKind == System.Text.Json.JsonValueKind.Null),
                "GET /me role and limit: " + expected);
        }
        await CheckProfile("User");
        Check(!await Allowed("StaffRead") && !await Allowed("AdminWrite"), "normal user denied");
        await Grant(sp, users, actor, "Moderator");
        await CheckProfile("Moderator");
        Check(await Allowed("StaffRead") && !await Allowed("AdminWrite"), "moderator read only");
        await Grant(sp, users, actor, "Admin");
        await CheckProfile("Admin");
        Check(await Allowed("AdminWrite"), "local admin authorized");
        var controller = new AdminController(db, users, sp.GetRequiredService<RoleManager<IdentityRole>>())
            { ControllerContext = new ControllerContext { HttpContext = http } };
        var match = (await AdminController.DirectoryQuery(db, 1, actor.Email!.ToUpperInvariant(), true).ToListAsync()).Single();
        Check(match.Id == actor.Id && match.Role == "Admin", "email search and highest role");
        Check(!(await AdminController.DirectoryQuery(db, 1, actor.Email!, false).AnyAsync()), "moderator cannot search email");
        Check(await controller.Manage(Guid.Parse(actor.Id), "suspend", default) is ConflictResult, "self suspension rejected");
        foreach (var op in new[] { "grant-moderator", "remove-moderator", "suspend", "restore", "revoke-sessions" })
        {
            var targetRaw = SessionTokens.NewRefreshToken();
            var targetSession = new AuthSession
            {
                UserId = target.Id, SecurityStamp = target.SecurityStamp!,
                RefreshTokenHash = SessionTokens.HashRefreshToken(targetRaw),
                CreatedAtUtc = DateTimeOffset.UtcNow, ExpiresAtUtc = DateTimeOffset.UtcNow.AddHours(1)
            };
            db.AuthSessions.Add(targetSession);
            await db.SaveChangesAsync();
            Check(await controller.Manage(Guid.Parse(target.Id), op, default) is NoContentResult, op);
            Check(await db.AdminEvents.AnyAsync(x => x.ActorId == actor.Id && x.TargetId == target.Id && x.Action == op), "audit persisted");
            if (op is "suspend" or "restore") Check(await users.IsLockedOutAsync(target) == (op == "suspend"), "lock state");
            var expectedReason = op switch
            {
                "suspend" => "suspended",
                "grant-moderator" or "remove-moderator" => "role_changed",
                "revoke-sessions" => "admin_revoked",
                _ => (string?)null
            };
            var actualReason = await sp.GetRequiredService<SessionTokens>().GetEndReasonAsync(targetRaw, targetSession.Id, false, default);
            Check(actualReason == expectedReason, $"revoke reason for {op}: {expectedReason ?? "null"}");
        }
        foreach (var action in new[] { "db-add-moderator", "db-remove-moderator" })
            Check(await db.AdminEvents.CountAsync(e => e.TargetId == target.Id && e.ActorId == "db-trigger" && e.Action == action) == 1, action);
        Check(!await Allowed("OwnerOnly") && await controller.GrantAdmin(Guid.Parse(target.Id), default) is ForbidResult,
            "delegated admin cannot appoint admins");
        Check(await controller.Manage(Guid.Parse(target.Id), "grant-admin", default) is NotFoundResult,
            "ordinary management path cannot appoint admins");
        Check((await users.RemoveFromRoleAsync(actor, "Admin")).Succeeded, "temporary admin removed");
        await Grant(sp, users, actor, "Owner");
        await CheckProfile("Owner");
        Check(await Allowed("OwnerOnly"), "temporary owner authorized");
        Check(await controller.RemoveAdmin(Guid.Parse(actor.Id), default) is ConflictResult, "owner cannot remove self");
        var free = AdminController.AdminLimit - (await users.GetUsersInRoleAsync("Admin")).Count;
        ApplicationUser? first = null;
        for (var i = 0; i < free; i++)
        {
            var candidate = await Create();
            first ??= candidate;
            Check(await controller.GrantAdmin(Guid.Parse(candidate.Id), default) is NoContentResult, "delegated admin added");
        }
        Check(await controller.GrantAdmin(Guid.Parse(target.Id), default) is ConflictObjectResult, "eleventh admin refused");
        if (first != null)
        {
            Check(await controller.RemoveAdmin(Guid.Parse(first.Id), default) is NoContentResult &&
                !await users.IsInRoleAsync(first, "Admin") && await db.Users.AnyAsync(u => u.Id == first.Id), "remove role preserves user");
            Check(await controller.GrantAdmin(Guid.Parse(target.Id), default) is NoContentResult, "freed slot reusable");
        }
        session.RevokedAtUtc = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync();
        Check(!await Allowed("AdminWrite"), "revoked admin denied");
        await tx.RollbackAsync();
        db.ChangeTracker.Clear();
        Check(!await db.AdminEvents.AnyAsync(e => e.ActorId == actor.Id || e.TargetId == target.Id) && !await db.Users.AnyAsync(u => u.Id == actor.Id || u.Id == target.Id), "phase 4 SQL rollback");
    }
}
