using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using AuthLab.Api.Data;
using AuthLab.Api.Models;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.BearerToken;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AuthLab.Api.Auth;

public sealed record SessionTokenResponse(string AccessToken, string RefreshToken, long ExpiresIn, string TokenType = "Bearer")
{
    internal DateTimeOffset RefreshExpires { get; init; }
    internal Guid SessionId { get; init; }
}

public sealed record SessionCheckResult(bool Active, string? EndReason);

public sealed class SessionTokens(ApplicationDbContext db, IOptionsMonitor<BearerTokenOptions> options)
{
    public const string Scheme = BearerTokenDefaults.AuthenticationScheme;
    public static readonly TimeSpan AccessLifetime = TimeSpan.FromMinutes(15);
    public static readonly TimeSpan RefreshLifetime = TimeSpan.FromDays(7);

    internal static string NewRefreshToken() => WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
    internal static string HashRefreshToken(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value)));

    public async Task<SessionTokenResponse> StartAsync(ApplicationUser user, CancellationToken ct)
    {
        var now = DateTimeOffset.UtcNow;
        var raw = NewRefreshToken();
        var session = new AuthSession
        {
            UserId = user.Id, SecurityStamp = user.SecurityStamp ?? throw new InvalidOperationException("Missing security stamp"),
            RefreshTokenHash = HashRefreshToken(raw), CreatedAtUtc = now, ExpiresAtUtc = now.Add(RefreshLifetime),
            Presence = new SessionPresence { SeenAtUtc = now }
        };
        db.AuthSessions.Add(session);
        await db.SaveChangesAsync(ct);
        return Issue(session, raw, now);
    }

    public async Task<SessionTokenResponse?> RefreshAsync(string raw, CancellationToken ct, Guid? expected = null, bool requireStaff = false)
    {
        var now = DateTimeOffset.UtcNow;
        var hash = HashRefreshToken(raw);
        var session = await db.AuthSessions.Include(s => s.User).SingleOrDefaultAsync(s =>
            s.RefreshTokenHash == hash && s.RevokedAtUtc == null && s.ExpiresAtUtc > now, ct);
        if (session is null || (expected.HasValue && session.Id != expected) || !session.User.EmailConfirmed || session.SecurityStamp != session.User.SecurityStamp ||
            session.User.LockoutEnd > now) return null;
        if (requireStaff && !await StaffIds().ContainsAsync(session.UserId, ct)) return null;
        var next = NewRefreshToken();
        session.RefreshTokenHash = HashRefreshToken(next);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException) { return null; }
        await db.Set<SessionPresence>().Where(p => p.SessionId == session.Id)
            .ExecuteUpdateAsync(p => p.SetProperty(x => x.SeenAtUtc, now), ct);
        return Issue(session, next, now);
    }

    private static readonly DateTimeOffset SuspendedFrom = new(9999, 1, 1, 0, 0, 0, TimeSpan.Zero);

    public async Task<SessionCheckResult> CheckAndTouchAsync(string raw, Guid expected, bool panel, CancellationToken ct)
    {
        var hash = HashRefreshToken(raw);
        var now = DateTimeOffset.UtcNow;
        var staff = StaffIds();
        var active = await db.AuthSessions.AsNoTracking().AnyAsync(s => s.Id == expected &&
            s.RefreshTokenHash == hash && s.RevokedAtUtc == null && s.ExpiresAtUtc > now &&
            s.User.EmailConfirmed && s.SecurityStamp == s.User.SecurityStamp &&
            (s.User.LockoutEnd == null || s.User.LockoutEnd <= now) &&
            (!panel || staff.Contains(s.UserId)), ct);
        if (!active)
        {
            var reason = await GetEndReasonAsync(raw, expected, panel, ct);
            return new SessionCheckResult(false, reason);
        }
        var cutoff = now.AddSeconds(-12);
        await db.Set<SessionPresence>().Where(p => p.SessionId == expected &&
            (p.SeenAtUtc == null || p.SeenAtUtc < cutoff))
            .ExecuteUpdateAsync(p => p.SetProperty(x => x.SeenAtUtc, now), ct);
        return new SessionCheckResult(true, null);
    }

    // Only discloses a termination reason when the caller proves ownership via both sessionId and refresh cookie hash,
    // or presents a currently active refresh cookie that replaced an earlier tab's session in the same browser.
    public async Task<string?> GetEndReasonAsync(string raw, Guid expected, bool panel, CancellationToken ct)
    {
        var hash = HashRefreshToken(raw);
        var row = await db.AuthSessions.AsNoTracking()
            .Where(s => s.Id == expected && s.RefreshTokenHash == hash)
            .Select(s => new { s.UserId, s.RevokeReason, s.User.LockoutEnd })
            .SingleOrDefaultAsync(ct);
        if (row is not null)
        {
            // Suspension has highest priority so an earlier revoke-sessions reason never hides an account suspension.
            if ((row.LockoutEnd != null && row.LockoutEnd >= SuspendedFrom) || row.RevokeReason == "suspended")
                return "suspended";
            if (row.RevokeReason is "role_changed" or "admin_revoked" or "session_replaced" or "self_logout")
                return row.RevokeReason;
            if (panel && !await StaffIds().ContainsAsync(row.UserId, ct))
                return "role_changed";
            return null;
        }

        // If the browser cookie belongs to another currently active session AND this tab's session was actually replaced, report session_replaced.
        var now = DateTimeOffset.UtcNow;
        var staff = StaffIds();
        var replacedByActiveCookie =
            await db.AuthSessions.AsNoTracking().AnyAsync(s => s.Id == expected && s.RevokeReason == "session_replaced", ct) &&
            await db.AuthSessions.AsNoTracking().AnyAsync(s =>
                s.Id != expected && s.RefreshTokenHash == hash &&
                s.RevokedAtUtc == null && s.ExpiresAtUtc > now &&
                s.User.EmailConfirmed && s.SecurityStamp == s.User.SecurityStamp &&
                (s.User.LockoutEnd == null || s.User.LockoutEnd <= now) &&
                (!panel || staff.Contains(s.UserId)), ct);
        return replacedByActiveCookie ? "session_replaced" : null;
    }

    // Resolves termination reason for an already-authenticated opaque Bearer ticket whose ActiveSessionRequirement failed.
    public async Task<string?> GetEndReasonBySessionIdAsync(Guid sessionId, string userId, bool panel, CancellationToken ct)
    {
        var row = await db.AuthSessions.AsNoTracking()
            .Where(s => s.Id == sessionId && s.UserId == userId)
            .Select(s => new { s.UserId, s.RevokeReason, s.User.LockoutEnd })
            .SingleOrDefaultAsync(ct);
        if (row is null) return null;
        if ((row.LockoutEnd != null && row.LockoutEnd >= SuspendedFrom) || row.RevokeReason == "suspended")
            return "suspended";
        if (row.RevokeReason is "role_changed" or "admin_revoked" or "session_replaced" or "self_logout")
            return row.RevokeReason;
        if (panel && !await StaffIds().ContainsAsync(row.UserId, ct))
            return "role_changed";
        return null;
    }

    public Task<int> RevokeReplacedCookieAsync(string previousRaw, Guid replacementSessionId, CancellationToken ct)
    {
        var hash = HashRefreshToken(previousRaw);
        var now = DateTimeOffset.UtcNow;
        return db.AuthSessions.Where(s =>
                s.Id != replacementSessionId &&
                s.RefreshTokenHash == hash &&
                s.RevokedAtUtc == null)
            .ExecuteUpdateAsync(s => s
                .SetProperty(x => x.RevokedAtUtc, now)
                .SetProperty(x => x.RevokeReason, "session_replaced"), ct);
    }

    private IQueryable<string> StaffIds() =>
        from link in db.UserRoles
        join role in db.Roles on link.RoleId equals role.Id
        where role.NormalizedName == "OWNER" || role.NormalizedName == "ADMIN" || role.NormalizedName == "MODERATOR"
        select link.UserId;

    public Task<int> RevokeCookieAsync(string raw, Guid expected, CancellationToken ct)
    {
        var hash = HashRefreshToken(raw);
        var now = DateTimeOffset.UtcNow;
        return db.AuthSessions.Where(s => s.Id == expected && s.RefreshTokenHash == hash && s.RevokedAtUtc == null)
            .ExecuteUpdateAsync(s => s
                .SetProperty(x => x.RevokedAtUtc, now)
                .SetProperty(x => x.RevokeReason, "self_logout"), ct);
    }

    public Task<int> RevokeAsync(Guid id, string userId, CancellationToken ct)
    {
        var now = DateTimeOffset.UtcNow;
        return db.AuthSessions.Where(s => s.Id == id && s.UserId == userId && s.RevokedAtUtc == null)
            .ExecuteUpdateAsync(s => s
                .SetProperty(x => x.RevokedAtUtc, now)
                .SetProperty(x => x.RevokeReason, "self_logout"), ct);
    }

    internal SessionTokenResponse Issue(AuthSession session, string raw, DateTimeOffset now)
    {
        var expires = now.Add(AccessLifetime);
        if (session.ExpiresAtUtc < expires) expires = session.ExpiresAtUtc;
        var identity = new ClaimsIdentity(new[]
        {
            new Claim(ClaimTypes.NameIdentifier, session.UserId),
            new Claim("sid", session.Id.ToString("D"))
        }, Scheme);
        var ticket = new AuthenticationTicket(new ClaimsPrincipal(identity),
            new AuthenticationProperties { IssuedUtc = now, ExpiresUtc = expires }, Scheme);
        var access = options.Get(Scheme).BearerTokenProtector.Protect(ticket);
        return new SessionTokenResponse(access, raw, Math.Max(0, (long)(expires - now).TotalSeconds))
            { RefreshExpires = session.ExpiresAtUtc, SessionId = session.Id };
    }
}

internal sealed class ActiveSessionRequirement : IAuthorizationRequirement { }

internal sealed class ActiveSessionHandler(ApplicationDbContext db) : AuthorizationHandler<ActiveSessionRequirement>
{
    protected override async Task HandleRequirementAsync(AuthorizationHandlerContext context, ActiveSessionRequirement requirement)
    {
        var uid = context.User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (uid is null || !Guid.TryParse(context.User.FindFirstValue("sid"), out var sid)) return;
        var now = DateTimeOffset.UtcNow;
        if (await db.AuthSessions.AsNoTracking().AnyAsync(s => s.Id == sid && s.UserId == uid &&
            s.RevokedAtUtc == null && s.ExpiresAtUtc > now && s.SecurityStamp == s.User.SecurityStamp &&
            s.User.EmailConfirmed && (s.User.LockoutEnd == null || s.User.LockoutEnd <= now)))
            context.Succeed(requirement);
    }
}
