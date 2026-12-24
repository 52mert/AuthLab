using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.RateLimiting;
using System.Reflection;
using System.Security.Claims;
using AuthLab.Api.Auth;
using AuthLab.Api.Data;
using AuthLab.Api.Models;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.BearerToken;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Authorization.Policy;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

internal static class Phase3Checks
{
    private const string InitialPassword = "Test-Phase3!2026";
    private const string ChangedPassword = "Changed-Phase3!2026";
    private const string ResetPassword = "Reset-Phase3!2026";

    private static async Task CheckLimitsAsync()
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddRateLimiter(SessionLimits.Configure);
        await using var provider = services.BuildServiceProvider();
        var pipeline = new ApplicationBuilder(provider);
        pipeline.UseRateLimiter();
        pipeline.Run(ctx => { ctx.Response.StatusCode = 204; return Task.CompletedTask; });
        var run = pipeline.Build();

        async Task<int> Send(string action)
        {
            var ctx = new DefaultHttpContext { RequestServices = provider };
            var limit = typeof(SessionController).GetMethod(action)!.GetCustomAttribute<EnableRateLimitingAttribute>()!;
            ctx.SetEndpoint(new Endpoint(null, new EndpointMetadataCollection(limit), action));
            await run(ctx);
            if (ctx.Response.StatusCode == 429)
                Require(ctx.Response.Headers.RetryAfter.Count == 1, "rate limit returns retry delay");
            return ctx.Response.StatusCode;
        }

        for (var i = 0; i < 10; i++) await Send(nameof(SessionController.WebLogin));
        Require(await Send(nameof(SessionController.Login)) == 429, "login quota shared across clients");
        for (var i = 0; i < 30; i++) await Send(nameof(SessionController.WebRefresh));
        Require(await Send(nameof(SessionController.WebRefresh)) == 429, "refresh quota enforced");
        for (var i = 0; i < 60; i++) await Send(nameof(SessionController.Me));
        Require(await Send(nameof(SessionController.Me)) == 429, "profile quota enforced");
        Require(await Send(nameof(SessionController.WebLogout)) == 204, "logout still available after all three quotas exhausted");
    }

    public static async Task OfflineAsync(IServiceProvider app)
    {
        await CheckLimitsAsync();
        var origin = app.GetRequiredService<WebOrigin>();
        var web = new DefaultHttpContext();
        web.Request.Scheme = "https";
        web.Request.Headers.Origin = origin.Value;
        Require(!origin.Allows(web.Request), "missing CSRF header rejected");
        web.Request.Headers["X-AuthLab-Web"] = "1";
        Require(origin.Allows(web.Request), "configured browser accepted");
        web.Request.Headers.Origin = "http://localhost:5184";
        Require(!origin.Allows(web.Request), "other origin rejected");
        web.Request.Headers.Origin = "http://127.0.0.1:5184";
        web.Connection.RemoteIpAddress = System.Net.IPAddress.Loopback;
        Require(origin.IsLocalPanel(web.Request) && !origin.Allows(web.Request), "isolated panel origin");
        WebSession.Publish(web.Response, new SessionTokenResponse("access", "test", 60), panel: true);
        var panelCookie = Microsoft.Net.Http.Headers.SetCookieHeaderValue.Parse(web.Response.Headers.SetCookie.ToString());
        Require(panelCookie.Name == WebSession.PanelCookie && panelCookie.HttpOnly && panelCookie.Secure &&
            panelCookie.Expires is null && panelCookie.SameSite == Microsoft.Net.Http.Headers.SameSiteMode.Strict,
            "separate nonpersistent panel cookie");
        web.Response.Headers.Clear();
        web.Connection.RemoteIpAddress = System.Net.IPAddress.Parse("192.0.2.1");
        Require(!origin.IsLocalPanel(web.Request), "remote panel origin rejected");
        web.Request.Headers.Origin = origin.Value;
        web.Request.Headers["Sec-Fetch-Site"] = "cross-site";
        Require(!origin.Allows(web.Request), "cross-site rejected");
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddDataProtection().UseEphemeralDataProtectionProvider();
        services.AddIdentityCore<ApplicationUser>(o =>
        {
            o.User.RequireUniqueEmail = true;
            o.Password.RequiredLength = 12;
            o.Tokens.PasswordResetTokenProvider = PasswordResetTokenProvider.ProviderName;
        }).AddDefaultTokenProviders().AddTokenProvider<PasswordResetTokenProvider>(PasswordResetTokenProvider.ProviderName);
        services.AddScoped<IUserStore<ApplicationUser>, MemoryUserStore>();
        await using var provider = services.BuildServiceProvider();
        await using var scope = provider.CreateAsyncScope();
        var users = scope.ServiceProvider.GetRequiredService<UserManager<ApplicationUser>>();
        var user = await CreateAsync(users);
        var oldStamp = user.SecurityStamp;
        user.PasswordResetVersion = Guid.NewGuid().ToString("N");
        var earlier = await users.GeneratePasswordResetTokenAsync(user);
        user.PasswordResetVersion = Guid.NewGuid().ToString("N");
        var first = await users.GeneratePasswordResetTokenAsync(user);
        user.PasswordResetVersion = Guid.NewGuid().ToString("N");
        var second = await users.GeneratePasswordResetTokenAsync(user);
        Require(new[] { earlier, first, second }.Select(EmailCode.Encode).Distinct().Count() == 3,
            "three complete encoded reset codes differ");
        Require(!(await users.ResetPasswordAsync(user, first, ResetPassword)).Succeeded, "superseded reset code rejected");
        var otherUser = await CreateAsync(users);
        otherUser.PasswordResetVersion = user.PasswordResetVersion;
        Require(!(await users.ResetPasswordAsync(otherUser, second, ResetPassword)).Succeeded, "reset code bound to user");
        var opts = scope.ServiceProvider.GetRequiredService<IOptions<PasswordResetTokenOptions>>().Value;
        Require(opts.TokenLifespan == TimeSpan.FromMinutes(10), "separate ten-minute password reset lifetime");
        opts.TokenLifespan = TimeSpan.FromSeconds(-1);
        Require(!(await users.ResetPasswordAsync(user, second, ResetPassword)).Succeeded, "expired reset code rejected");
        opts.TokenLifespan = TimeSpan.FromMinutes(10);
        Require((await users.ResetPasswordAsync(user, second, ResetPassword)).Succeeded, "latest reset code succeeds");
        Require(user.SecurityStamp != oldStamp, "reset rotates security stamp");
        Require(!(await users.ResetPasswordAsync(user, second, ChangedPassword)).Succeeded, "reset replay rejected");
        Require(!await users.CheckPasswordAsync(user, InitialPassword) && await users.CheckPasswordAsync(user, ResetPassword), "old password invalid and new password works");

        var now = DateTimeOffset.FromUnixTimeSeconds(DateTimeOffset.UtcNow.ToUnixTimeSeconds());
        var raw = SessionTokens.NewRefreshToken();
        Require(raw.Length == 43 && SessionTokens.HashRefreshToken(raw).Length == 64 && raw != SessionTokens.NewRefreshToken(), "random refresh and fixed hash length");
        var s = new AuthSession { UserId = user.Id, SecurityStamp = user.SecurityStamp!, RefreshTokenHash = SessionTokens.HashRefreshToken(raw), CreatedAtUtc = now, ExpiresAtUtc = now.AddDays(7) };
        var pair = app.GetRequiredService<SessionTokens>().Issue(s, raw, now);
        var dto = WebSession.Publish(web.Response, pair);
        var cookie = Microsoft.Net.Http.Headers.SetCookieHeaderValue.Parse(web.Response.Headers.SetCookie.ToString());
        Require(cookie.HttpOnly && cookie.Secure && cookie.Path == "/" && !cookie.Domain.HasValue &&
            cookie.SameSite == Microsoft.Net.Http.Headers.SameSiteMode.Strict && cookie.Expires == s.ExpiresAtUtc &&
            cookie.Value == raw && !System.Text.Json.JsonSerializer.Serialize(dto).Contains(raw), "host-only strict secure cookie, fixed expiry, no refresh in JSON");
        var protector = app.GetRequiredService<IOptionsMonitor<BearerTokenOptions>>().Get(SessionTokens.Scheme).BearerTokenProtector;
        var ticket = protector.Unprotect(pair.AccessToken);
        Require(ticket?.Principal.FindFirstValue(ClaimTypes.NameIdentifier) == user.Id &&
            ticket.Principal.FindFirstValue("sid") == s.Id.ToString("D") && ticket.Properties.ExpiresUtc == now.AddMinutes(15), "protected access ticket binds session, user and expiry");
        var altered = (pair.AccessToken[0] == 'A' ? 'B' : 'A') + pair.AccessToken[1..];
        Require(protector.Unprotect(altered) is null, "tampered access ticket rejected");
        var context = new DefaultHttpContext { RequestServices = app };
        context.Request.Headers.Authorization = "Bearer " + pair.AccessToken;
        var authenticated = await context.AuthenticateAsync(SessionTokens.Scheme);
        Require(authenticated.Succeeded && authenticated.Principal?.FindFirstValue(ClaimTypes.NameIdentifier) == user.Id,
            "ASP.NET Core bearer authentication accepts protected ticket");
        Console.WriteLine("OK: phase 3 offline checks passed.");
    }

    public static async Task SqlAsync(IServiceProvider sp, ApplicationDbContext db, UserManager<ApplicationUser> users)
    {
        await using var tx = await db.Database.BeginTransactionAsync();
        var user = await CreateAsync(users);
        var email = user.Email!;
        var login = sp.GetRequiredService<SignInManager<ApplicationUser>>();
        var sessions = sp.GetRequiredService<SessionTokens>();
        var context = new DefaultHttpContext { RequestServices = sp };
        login.Context = context;
        var sender = new ResetCapture();
        var controller = new SessionController(users, login, sessions, sender, sp.GetRequiredService<ILogger<SessionController>>(), sp.GetRequiredService<PasswordHistoryService>())
        { ControllerContext = new ControllerContext { HttpContext = context } };
        var loginRequest = new LoginRequest { Email = email, Password = InitialPassword };
        Require(await controller.Login(loginRequest, default) is UnauthorizedObjectResult, "unconfirmed login rejected");
        Require((await users.ConfirmEmailAsync(user, await users.GenerateEmailConfirmationTokenAsync(user))).Succeeded, "SQL test email confirmed");
        Require(await controller.Login(new LoginRequest { Email = email, Password = "WrongPass!2026" }, default) is UnauthorizedObjectResult, "wrong password rejected");
        var pair = Pair(await controller.Login(loginRequest, default));
        var protector = sp.GetRequiredService<IOptionsMonitor<BearerTokenOptions>>().Get(SessionTokens.Scheme).BearerTokenProtector;
        var principal = protector.Unprotect(pair.AccessToken)!.Principal;
        var auth = sp.GetRequiredService<IAuthorizationService>();
        var requirement = new ActiveSessionRequirement();
        Require((await auth.AuthorizeAsync(principal, null, requirement)).Succeeded, "active SQL session authorized");
        Require(await db.Set<SessionPresence>().AsNoTracking().AnyAsync(p => p.SessionId == pair.SessionId && p.SeenAtUtc != null), "new session immediately sets online presence");
        Require(await db.AuthSessions.AsNoTracking().AnyAsync(s => s.UserId == user.Id && s.RefreshTokenHash == SessionTokens.HashRefreshToken(pair.RefreshToken)), "only hash stored in SQL");
        var updated = Pair(await controller.Refresh(new RefreshRequest { RefreshToken = pair.RefreshToken }, default));
        Require(updated.RefreshToken != pair.RefreshToken && await controller.Refresh(new RefreshRequest { RefreshToken = pair.RefreshToken }, default) is UnauthorizedObjectResult, "rotation rejects previous refresh token");
        context.User = protector.Unprotect(updated.AccessToken)!.Principal;
        Require(await controller.Logout(default) is NoContentResult && !(await auth.AuthorizeAsync(context.User, null, requirement)).Succeeded, "logout revokes active access");
        Require(await controller.Refresh(new RefreshRequest { RefreshToken = updated.RefreshToken }, default) is UnauthorizedObjectResult, "logout revokes refresh");
        context.Request.Scheme = "https";
        context.Connection.RemoteIpAddress = System.Net.IPAddress.Loopback;
        context.Request.Headers["X-AuthLab-Web"] = "1";
        context.Request.Headers.Origin = "http://127.0.0.1:5184";
        Require(await controller.WebLogin(loginRequest, default) is ObjectResult { StatusCode: 403 } &&
            !context.Response.Headers.ContainsKey("Set-Cookie"), "ordinary user denied before panel session");
        context.Request.Headers.Origin = sp.GetRequiredService<WebOrigin>().Value;
        context.Request.Headers["X-AuthLab-Web"] = "1";
        Require(await controller.WebLogin(loginRequest, default) is OkObjectResult, "web login");
        var firstCookie = Microsoft.Net.Http.Headers.SetCookieHeaderValue.Parse(context.Response.Headers.SetCookie.ToString());
        context.Response.Headers.Clear();
        context.Request.Headers.Cookie = $"{WebSession.Cookie}={firstCookie.Value}";
        Require(await controller.WebRefresh(null, default) is OkObjectResult, "F5 restores session");
        var rotated = Microsoft.Net.Http.Headers.SetCookieHeaderValue.Parse(context.Response.Headers.SetCookie.ToString());
        Require(rotated.Value != firstCookie.Value && rotated.Expires == firstCookie.Expires, "cookie rotated without extending session");
        Require(await controller.WebRefresh(null, default) is UnauthorizedResult, "old cookie rejected");
        context.Request.Headers.Cookie = $"{WebSession.Cookie}={rotated.Value}";
        context.Response.Headers.Clear();
        var webHash = SessionTokens.HashRefreshToken(rotated.Value.ToString());
        var webSid = await db.AuthSessions.Where(x => x.RefreshTokenHash == webHash).Select(x => x.Id).SingleAsync();
        Require(await controller.WebRefresh(Guid.NewGuid(), default) is UnauthorizedResult, "mismatched tab rejected");
        Require(await controller.WebStatus(new BrowserLogout(webSid), default) is NoContentResult &&
            await controller.WebStatus(new BrowserLogout(Guid.NewGuid()), default) is UnauthorizedResult, "status bound to cookie and session");
        Require(await controller.WebLogout(new BrowserLogout(webSid), default) is NoContentResult &&
            context.Response.Headers.SetCookie.ToString().Contains("1970"), "web logout expires cookie");
        var revokedStatus = await controller.WebStatus(new BrowserLogout(webSid), default);
        Require(revokedStatus is UnauthorizedObjectResult { Value: not null } &&
            System.Text.Json.JsonSerializer.Serialize(revokedStatus is UnauthorizedObjectResult u ? u.Value : null).Contains("self_logout"),
            "status returns self_logout reason for revoked cookie");
        var loggedOutRefresh = await controller.WebRefresh(null, default);
        Require(loggedOutRefresh is UnauthorizedResult, "logged out cookie rejected");
        // Same-browser second account login revokes the replaced cookie session (no ghost session) and notifies old tab.
        var secondUser = await CreateAsync(users);
        Require((await users.ConfirmEmailAsync(secondUser, await users.GenerateEmailConfirmationTokenAsync(secondUser))).Succeeded, "second SQL test user confirmed");
        context.Response.Headers.Clear();
        context.Request.Headers.Remove("Cookie");
        Require(await controller.WebLogin(loginRequest, default) is OkObjectResult, "user 1 web login");
        var user1Cookie = Microsoft.Net.Http.Headers.SetCookieHeaderValue.Parse(context.Response.Headers.SetCookie.ToString()).Value.ToString();
        var user1Sid = await db.AuthSessions.Where(x => x.RefreshTokenHash == SessionTokens.HashRefreshToken(user1Cookie)).Select(x => x.Id).SingleAsync();
        context.Response.Headers.Clear();
        context.Request.Headers.Cookie = $"{WebSession.Cookie}={user1Cookie}";
        Require(await controller.WebLogin(new LoginRequest { Email = secondUser.Email!, Password = "WrongPass!2026" }, default) is UnauthorizedObjectResult, "failed second login rejected");
        Require(await db.AuthSessions.AsNoTracking().AnyAsync(x => x.Id == user1Sid && x.RevokedAtUtc == null), "failed login preserves prior browser session");
        Require(await controller.WebLogin(new LoginRequest { Email = secondUser.Email!, Password = InitialPassword }, default) is OkObjectResult, "user 2 web login on same browser");
        var user2Cookie = Microsoft.Net.Http.Headers.SetCookieHeaderValue.Parse(context.Response.Headers.SetCookie.ToString()).Value.ToString();
        Require(await db.AuthSessions.AsNoTracking().AnyAsync(x => x.Id == user1Sid && x.RevokedAtUtc != null && x.RevokeReason == "session_replaced"), "prior browser cookie session revoked cleanly without ghost session");
        context.Request.Headers.Cookie = $"{WebSession.Cookie}={user2Cookie}";
        var replacedStatus = await controller.WebStatus(new BrowserLogout(user1Sid), default);
        Require(replacedStatus is UnauthorizedObjectResult { Value: not null } &&
            System.Text.Json.JsonSerializer.Serialize(replacedStatus is UnauthorizedObjectResult r ? r.Value : null).Contains("session_replaced"),
            "old tab status receives session_replaced reason");
        context.Response.Headers.Clear();
        context.Request.Headers.Remove("Cookie");
        var fresh = Pair(await controller.Login(loginRequest, default));
        Require(await controller.Forgot(new EmailRequest { Email = email }, default) is AcceptedResult && sender.Count == 1, "password reset sent to fake provider");
        Require(await controller.Forgot(new EmailRequest { Email = email }, default) is AcceptedResult && sender.Count == 1, "account cooldown enforced");
        Require(await controller.Reset(new ResetPasswordRequest { Email = email, Code = sender.Code!, NewPassword = ResetPassword }) is NoContentResult, "reset succeeds");
        Require(await controller.Reset(new ResetPasswordRequest { Email = email, Code = sender.Code!, NewPassword = ChangedPassword }) is BadRequestObjectResult, "reset cannot be reused");
        Require(await controller.Refresh(new RefreshRequest { RefreshToken = fresh.RefreshToken }, default) is UnauthorizedObjectResult, "password reset invalidates prior refresh");
        var newPair = Pair(await controller.Login(new LoginRequest { Email = email, Password = ResetPassword }, default));
        context.User = protector.Unprotect(newPair.AccessToken)!.Principal;
        Require(await controller.Change(new ChangePasswordRequest { CurrentPassword = InitialPassword, NewPassword = ChangedPassword }) is BadRequestObjectResult, "wrong current password rejected");
        Require(await controller.Change(new ChangePasswordRequest { CurrentPassword = ResetPassword, NewPassword = ChangedPassword }) is NoContentResult, "authenticated change succeeds");
        Require(!(await auth.AuthorizeAsync(context.User, null, requirement)).Succeeded, "password change invalidates existing access");
        // Verify revoked ActiveSessionRequirement returns 401 SessionEnded with reason, while StaffRequirement remains 403.
        var rolePair = Pair(await controller.Login(new LoginRequest { Email = email, Password = ChangedPassword }, default));
        var rolePrincipal = protector.Unprotect(rolePair.AccessToken)!.Principal;
        var resultHandler = sp.GetRequiredService<IAuthorizationMiddlewareResultHandler>();
        var staffPolicy = new AuthorizationPolicyBuilder(SessionTokens.Scheme)
            .RequireAuthenticatedUser().AddRequirements(requirement, new StaffRequirement(true)).Build();
        var staffDenyCtx = new DefaultHttpContext { RequestServices = sp, User = rolePrincipal };
        await resultHandler.HandleAsync(_ => Task.CompletedTask, staffDenyCtx, staffPolicy,
            PolicyAuthorizationResult.Forbid(AuthorizationFailure.Failed(new IAuthorizationRequirement[] { new StaffRequirement(true) })));
        Require(staffDenyCtx.Response.StatusCode == StatusCodes.Status403Forbidden, "genuine staff role denial stays 403 Forbidden");
        await db.AuthSessions.Where(x => x.Id == rolePair.SessionId)
            .ExecuteUpdateAsync(x => x.SetProperty(s => s.RevokedAtUtc, DateTimeOffset.UtcNow).SetProperty(s => s.RevokeReason, "role_changed"));
        var revokedCtx = new DefaultHttpContext { RequestServices = sp, User = rolePrincipal };
        revokedCtx.Response.Body = new MemoryStream();
        await resultHandler.HandleAsync(_ => Task.CompletedTask, revokedCtx, staffPolicy,
            PolicyAuthorizationResult.Forbid(AuthorizationFailure.Failed(new IAuthorizationRequirement[] { requirement })));
        revokedCtx.Response.Body.Position = 0;
        var revokedBody = await new StreamReader(revokedCtx.Response.Body).ReadToEndAsync();
        Require(revokedCtx.Response.StatusCode == StatusCodes.Status401Unauthorized &&
            revokedCtx.Response.Headers.CacheControl.ToString().Contains("no-store") &&
            revokedBody.Contains("SessionEnded") && revokedBody.Contains("role_changed"),
            "revoked active session returns 401 SessionEnded with role_changed reason");
        var id = user.Id;
        await tx.RollbackAsync();
        db.ChangeTracker.Clear();
        Require(!await db.Users.AnyAsync(u => u.Id == id) && !await db.AuthSessions.AnyAsync(s => s.UserId == id), "SQL phase 3 test records rolled back");
        Console.WriteLine("OK: phase 3 SQL checks passed.");
    }

    private static SessionTokenResponse Pair(IActionResult result) =>
        result is OkObjectResult { Value: SessionTokenResponse pair } ? pair : throw new InvalidOperationException("Expected token pair");
    private static async Task<ApplicationUser> CreateAsync(UserManager<ApplicationUser> users)
    {
        var email = $"phase3-{Guid.NewGuid():N}@example.test";
        var user = new ApplicationUser { DisplayName = "Phase 3 test", Email = email, UserName = email };
        Require((await users.CreateAsync(user, InitialPassword)).Succeeded, "test user created");
        return user;
    }
    private static void Require(bool result, string text)
    {
        if (!result) throw new InvalidOperationException(text);
        Console.WriteLine("OK: " + text);
    }
    internal sealed class ResetCapture : IPasswordResetEmailSender
    {
        public int Count { get; private set; }
        public string? Code { get; private set; }
        public Task SendResetAsync(string email, string code, CancellationToken cancellationToken)
        { Count++; Code = code; return Task.CompletedTask; }
    }
}
