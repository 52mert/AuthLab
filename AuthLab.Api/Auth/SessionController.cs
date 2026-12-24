using System.Security.Claims;
using AuthLab.Api.Models;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace AuthLab.Api.Auth;

[ApiController]
[Route("api/auth")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class SessionController(
    UserManager<ApplicationUser> users,
    SignInManager<ApplicationUser> signIn,
    SessionTokens tokens,
    IPasswordResetEmailSender sender,
    ILogger<SessionController> logger,
    PasswordHistoryService passwordHistory) : ControllerBase
{
    [EnableRateLimiting("login")]
    [HttpPost("login")]
    public Task<IActionResult> Login(LoginRequest request, CancellationToken ct) =>
        Authenticate(request, ct, false);

    private async Task<IActionResult> Authenticate(LoginRequest request, CancellationToken ct, bool panel)
    {
        var user = await users.FindByEmailAsync(request.Email.Trim());
        if (user is null) return InvalidLogin();
        var result = await signIn.CheckPasswordSignInAsync(user, request.Password, lockoutOnFailure: true);
        if (!result.Succeeded) return InvalidLogin();
        if (panel && HighestRole(await users.GetRolesAsync(user)) == "User")
            return StatusCode(403, new { error = "StaffRequired" });
        return Ok(await tokens.StartAsync(user, ct));
    }

    private WebCookieNames Cookies =>
        HttpContext.RequestServices.GetService<WebCookieNames>() ?? WebCookieNames.Default;

    private bool TrustedBrowser(out bool panel)
    {
        var origin = HttpContext.RequestServices.GetRequiredService<WebOrigin>();
        panel = origin.IsLocalPanel(Request);
        return panel || origin.Allows(Request);
    }

    [EnableRateLimiting("login")]
    [HttpPost("web/login")]
    public async Task<IActionResult> WebLogin(LoginRequest request, CancellationToken ct)
    {
        if (!TrustedBrowser(out var panel)) return Forbid();
        var result = await Authenticate(request, ct, panel);
        if (result is not OkObjectResult { Value: SessionTokenResponse pair })
            return result;
        var cookies = Cookies;
        if (Request.Cookies[cookies.For(panel)] is { Length: 43 } previousRaw)
            await tokens.RevokeReplacedCookieAsync(previousRaw, pair.SessionId, ct);
        return Ok(WebSession.Publish(Response, pair, panel, cookies));
    }

    [EnableRateLimiting("refresh")]
    [HttpPost("web/refresh")]
    public async Task<IActionResult> WebRefresh([FromQuery] Guid? expected, CancellationToken ct)
    {
        if (!TrustedBrowser(out var panel)) return Forbid();
        var cookies = Cookies;
        if (Request.Cookies[cookies.For(panel)] is not { Length: 43 } raw) return Unauthorized();
        var pair = await tokens.RefreshAsync(raw, ct, expected, panel);
        // A concurrent tab may have rotated the cookie. Never delete it on a stale response.
        if (pair is not null) return Ok(WebSession.Publish(Response, pair, panel, cookies));
        if (expected.HasValue)
        {
            var reason = await tokens.GetEndReasonAsync(raw, expected.Value, panel, ct);
            if (reason is not null) return Unauthorized(new { error = "SessionEnded", reason });
        }
        return Unauthorized();
    }

    [EnableRateLimiting("logout")]
    [HttpPost("web/logout")]
    public async Task<IActionResult> WebLogout([FromBody] BrowserLogout request, CancellationToken ct)
    {
        if (!TrustedBrowser(out var panel)) return Forbid();
        var cookieName = Cookies.For(panel);
        if (Request.Cookies[cookieName] is not { Length: 43 } raw ||
            await tokens.RevokeCookieAsync(raw, request.SessionId, ct) == 0) return Conflict();
        Response.Cookies.Delete(cookieName, WebSession.Options());
        return NoContent();
    }

    [EnableRateLimiting("refresh")]
    [HttpPost("refresh")]
    public async Task<IActionResult> Refresh(RefreshRequest request, CancellationToken ct)
    {
        var pair = await tokens.RefreshAsync(request.RefreshToken, ct);
        return pair is null ? Unauthorized(new { error = "InvalidRefreshToken" }) : Ok(pair);
    }

    [Authorize]
    [EnableRateLimiting("logout")]
    [HttpPost("logout")]
    public async Task<IActionResult> Logout(CancellationToken ct)
    {
        await tokens.RevokeAsync(Guid.Parse(User.FindFirstValue("sid")!), User.FindFirstValue(ClaimTypes.NameIdentifier)!, ct);
        return NoContent();
    }

    [EnableRateLimiting("session-status")]
    [HttpPost("web/status")]
    public async Task<IActionResult> WebStatus([FromBody] BrowserLogout request, CancellationToken ct)
    {
        if (!TrustedBrowser(out var panel)) return Forbid();
        if (Request.Cookies[Cookies.For(panel)] is not { Length: 43 } raw)
            return Unauthorized();
        var status = await tokens.CheckAndTouchAsync(raw, request.SessionId, panel, ct);
        if (!status.Active)
            return status.EndReason is not null
                ? Unauthorized(new { error = "SessionEnded", reason = status.EndReason })
                : Unauthorized();
        return NoContent();
    }

    [Authorize]
    [EnableRateLimiting("profile")]
    [HttpGet("me")]
    public async Task<IActionResult> Me()
    {
        var user = await users.GetUserAsync(User);
        if (user is null) return Unauthorized();
        var role = HighestRole(await users.GetRolesAsync(user));
        return Ok(new { user.Id, user.DisplayName, user.Email, user.EmailConfirmed,
            role, adminLimit = role == "Owner" ? (int?)AdminController.AdminLimit : null });
    }

    internal static string HighestRole(IEnumerable<string> roles)
    {
        var names = roles.ToHashSet(StringComparer.OrdinalIgnoreCase);
        return names.Contains("Owner") ? "Owner" : names.Contains("Admin") ? "Admin" :
            names.Contains("Moderator") ? "Moderator" : "User";
    }

    [EnableRateLimiting("registration")]
    [HttpPost("forgot-password")]
    public async Task<IActionResult> Forgot(EmailRequest request, CancellationToken ct)
    {
        var user = await users.FindByEmailAsync(request.Email.Trim());
        var now = DateTimeOffset.UtcNow;
        if (user is not null && user.EmailConfirmed &&
            (user.LastPasswordResetRequestUtc is null || now - user.LastPasswordResetRequestUtc >= TimeSpan.FromMinutes(1)))
        {
            user.PasswordResetVersion = Guid.NewGuid().ToString("N");
            user.LastPasswordResetRequestUtc = now;
            // UserManager's optimistic concurrency prevents parallel issuance from both succeeding.
            if ((await users.UpdateAsync(user)).Succeeded)
            {
                var token = await users.GeneratePasswordResetTokenAsync(user);
                try { await sender.SendResetAsync(user.Email!, EmailCode.Encode(token), ct); }
                catch (Exception ex) when (ex is HttpRequestException or System.Net.Mail.SmtpException or InvalidOperationException ||
                    ex is OperationCanceledException && !ct.IsCancellationRequested)
                {
                    logger.LogWarning("Password reset delivery failed ({ErrorType}, HTTP {StatusCode}).",
                        ex.GetType().Name, (ex as HttpRequestException)?.StatusCode);
                }
            }
        }
        return Accepted(new { message = "If eligible, password reset instructions will be sent." });
    }

    [EnableRateLimiting("registration")]
    [HttpPost("reset-password")]
    public async Task<IActionResult> Reset(ResetPasswordRequest request, CancellationToken ct = default)
    {
        string code;
        try { code = EmailCode.Decode(request.Code); }
        catch (FormatException) { return InvalidReset(); }

        // Token is verified before password history is consulted; successful reset rotates SecurityStamp
        // and updates PasswordHistory atomically inside one transaction.
        var outcome = await passwordHistory.ResetPasswordAsync(request.Email, code, request.NewPassword, ct);
        return outcome switch
        {
            PasswordUpdateOutcome.Succeeded => NoContent(),
            PasswordUpdateOutcome.PasswordReused => BadRequest(new { error = "PasswordReused" }),
            PasswordUpdateOutcome.ConflictBusy => Conflict(new { error = "PasswordChangeConflict" }),
            _ => InvalidReset()
        };
    }

    [Authorize]
    [EnableRateLimiting("registration")]
    [HttpPost("change-password")]
    public async Task<IActionResult> Change(ChangePasswordRequest request, CancellationToken ct = default)
    {
        var userId = User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (string.IsNullOrEmpty(userId)) return Unauthorized();

        var outcome = await passwordHistory.ChangePasswordAsync(userId, request.CurrentPassword, request.NewPassword, ct);
        return outcome switch
        {
            PasswordUpdateOutcome.Succeeded => NoContent(),
            PasswordUpdateOutcome.UserNotFound => Unauthorized(),
            PasswordUpdateOutcome.PasswordReused => BadRequest(new { error = "PasswordReused" }),
            PasswordUpdateOutcome.ConflictBusy => Conflict(new { error = "PasswordChangeConflict" }),
            _ => BadRequest(new { error = "InvalidPasswordChange" })
        };
    }

    private IActionResult InvalidLogin() => Unauthorized(new { error = "InvalidCredentialsOrAccountUnavailable" });
    private IActionResult InvalidReset() => BadRequest(new { error = "InvalidOrExpiredResetCodeOrPassword" });
}
