using System.Net;
using System.Security.Claims;
using System.Text.Json.Serialization;
using AuthLab.Api.Data;
using AuthLab.Api.Models;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ApplicationModels;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace AuthLab.Api.Auth;

// Each process exposes exactly one controller set. No public admin routes.
internal sealed class ControllerScope(bool admin) : IApplicationModelConvention
{
    public void Apply(ApplicationModel model)
    {
        foreach (var controller in model.Controllers.ToArray())
            if ((controller.ControllerType.AsType() == typeof(AdminController)) != admin)
                model.Controllers.Remove(controller);
    }
}

internal sealed record StaffRequirement(bool AllowModerator, bool OwnerOnly = false) : IAuthorizationRequirement;

internal sealed class StaffHandler(UserManager<ApplicationUser> users, AdminEndpointOptions? endpoint = null) : AuthorizationHandler<StaffRequirement>
{
    public static bool Local(HttpContext http, int expectedPort = AdminEndpointOptions.DefaultPort) =>
        http.Request.IsHttps && http.Connection.LocalPort == expectedPort &&
        http.Connection.LocalIpAddress is { } local && IPAddress.IsLoopback(local) &&
        http.Connection.RemoteIpAddress is { } peer && IPAddress.IsLoopback(peer);

    protected override async Task HandleRequirementAsync(AuthorizationHandlerContext context, StaffRequirement requirement)
    {
        var port = endpoint?.Port ?? AdminEndpointOptions.DefaultPort;
        if (context.Resource is not HttpContext http || !Local(http, port)) return;
        var actor = await users.GetUserAsync(context.User);
        if (actor != null && (await users.IsInRoleAsync(actor, "Owner") ||
            !requirement.OwnerOnly && (await users.IsInRoleAsync(actor, "Admin") ||
            requirement.AllowModerator && await users.IsInRoleAsync(actor, "Moderator"))))
            context.Succeed(requirement);
    }
}

[ApiController, Route("api/admin"), Authorize(Policy = "StaffRead")]
[EnableRateLimiting("admin-write"), ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class AdminController(ApplicationDbContext db, UserManager<ApplicationUser> users,
    RoleManager<IdentityRole> roles) : ControllerBase
{
    internal const int AdminLimit = 10;

    // AdminController.Manage("suspend") writes DateTimeOffset.MaxValue.
    private static readonly DateTimeOffset SuspendedFrom =
        new(9999, 1, 1, 0, 0, 0, TimeSpan.Zero);

    // One lock per SQL database, shared by bootstrap and all staff mutations.
    internal static Task LockStaffAsync(ApplicationDbContext db, CancellationToken ct) =>
        db.Database.ExecuteSqlRawAsync("""
            DECLARE @result int;
            EXEC @result = sys.sp_getapplock @Resource = N'AuthLab.Staff',
                @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 5000;
            IF @result < 0 THROW 51001, 'Staff operation busy', 1;
            """, ct);

    [EnableRateLimiting("admin-read")]
    [HttpGet("admins"), Authorize(Policy = "OwnerOnly")]
    public async Task<IActionResult> Admins() => Ok((await users.GetUsersInRoleAsync("Admin"))
        .Select(u => new { u.Id, u.DisplayName, u.Email }).ToArray());

    [HttpPost("admins/{id:guid}"), Authorize(Policy = "OwnerOnly")]
    public Task<IActionResult> GrantAdmin(Guid id, CancellationToken ct) => Apply(id, "grant-admin", ct);

    [HttpDelete("admins/{id:guid}"), Authorize(Policy = "OwnerOnly")]
    public Task<IActionResult> RemoveAdmin(Guid id, CancellationToken ct) => Apply(id, "remove-admin", ct);

    [EnableRateLimiting("admin-read")]
    [HttpGet("users")]
    public async Task<IActionResult> List(int page = 1, string? q = null, CancellationToken ct = default, string? status = null)
    {
        if (page is < 1 or > 10000 || q?.Length > 256) return BadRequest();
        var actor = await users.GetUserAsync(User);
        if (actor is null) return Forbid();
        var showEmail = await users.IsInRoleAsync(actor, "Owner") || await users.IsInRoleAsync(actor, "Admin");
        var filter = status?.Trim().ToLowerInvariant();
        if (string.IsNullOrEmpty(filter) || filter == "all") filter = null;
        else if (filter is not ("suspended" or "with-session" or "without-session")) return BadRequest();
        // Owner, Admin and Moderator can view high-level session/online flags; email stays restricted to Owner/Admin.
        return Ok(await DirectoryQuery(db, page, q?.Trim() ?? "", showEmail, showSession: true, filter).ToListAsync(ct));
    }

    internal static IQueryable<StaffRow> DirectoryQuery(ApplicationDbContext db, int page, string term, bool showEmail,
        bool showSession = false, string? status = null)
    {
        var now = DateTimeOffset.UtcNow;
        var activeSessions = db.AuthSessions.Where(s => s.RevokedAtUtc == null && s.ExpiresAtUtc > now &&
            s.SecurityStamp == s.User.SecurityStamp && s.User.EmailConfirmed &&
            (s.User.LockoutEnd == null || s.User.LockoutEnd <= now));
        var activeUsers = activeSessions.Select(s => s.UserId);
        var recent = now.AddSeconds(-30);
        var onlineUsers = activeSessions.Where(s => s.Presence.SeenAtUtc >= recent).Select(s => s.UserId);
        var query = db.Users.AsNoTracking();
        if (term.Length > 0)
        {
            var normalized = term.ToUpperInvariant();
            query = query.Where(u => u.DisplayName.Contains(term) || u.Id == term ||
                (showEmail && u.NormalizedEmail != null && u.NormalizedEmail.Contains(normalized)));
        }
        if (status == "suspended")
            query = query.Where(u => u.LockoutEnd != null && u.LockoutEnd >= SuspendedFrom);
        else if (status is "with-session" or "without-session")
        {
            if (!showSession) throw new InvalidOperationException("Session filters require session visibility.");
            var withSession = status == "with-session";
            query = query.Where(u => activeUsers.Contains(u.Id) == withSession);
        }
        var assignments = from link in db.UserRoles
                          join role in db.Roles on link.RoleId equals role.Id
                          select new { link.UserId, role.NormalizedName };
        var pageQuery = query.OrderBy(u => u.DisplayName).ThenBy(u => u.Id).Skip((page - 1) * 25).Take(25);
        return pageQuery.Select(u => new StaffRow(u.Id, u.DisplayName, showEmail ? u.Email : null, u.EmailConfirmed, u.LockoutEnd,
            assignments.Any(r => r.UserId == u.Id && r.NormalizedName == "OWNER") ? "Owner" :
            assignments.Any(r => r.UserId == u.Id && r.NormalizedName == "ADMIN") ? "Admin" :
            assignments.Any(r => r.UserId == u.Id && r.NormalizedName == "MODERATOR") ? "Moderator" : "User",
            showSession ? activeUsers.Contains(u.Id) : (bool?)null,
            showSession ? onlineUsers.Contains(u.Id) : (bool?)null));
    }

    internal sealed record StaffRow(string Id, string DisplayName, string? Email, bool EmailConfirmed,
        DateTimeOffset? LockoutEnd, string Role,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? HasActiveSession = null,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? IsOnline = null);

    [EnableRateLimiting("admin-read")]
    [HttpGet("audit"), Authorize(Policy = "AdminWrite")]
    public async Task<IActionResult> Audit(CancellationToken ct = default) =>
        Ok(await AuditQuery(db).ToListAsync(ct));

    internal static IQueryable<object> AuditQuery(ApplicationDbContext db) =>
        db.AdminEvents.AsNoTracking().OrderByDescending(e => e.Id).Take(100)
            .Select(e => new {
                e.Id, e.ActorId, e.TargetId, e.Action, e.CreatedUtc,
                ActorName = db.Users.Where(u => u.Id == e.ActorId).Select(u => u.DisplayName).FirstOrDefault(),
                TargetName = db.Users.Where(u => u.Id == e.TargetId).Select(u => u.DisplayName).FirstOrDefault()
            });

    [HttpPost("users/{id:guid}/{operation}"), Authorize(Policy = "AdminWrite")]
    public async Task<IActionResult> Manage(Guid id, string operation, CancellationToken ct)
    {
        if (operation is not ("suspend" or "restore" or "revoke-sessions" or "grant-moderator" or "remove-moderator"))
            return NotFound();
        return await Apply(id, operation, ct);
    }

    private async Task<IActionResult> Apply(Guid id, string operation, CancellationToken ct)
    {
        var actor = User.FindFirstValue(ClaimTypes.NameIdentifier)!;
        if (Guid.TryParse(actor, out var current) && current == id) return Conflict();
        await using var tx = db.Database.CurrentTransaction == null ? await db.Database.BeginTransactionAsync(ct) : null;
        await LockStaffAsync(db, ct);
        var ownerAction = operation is "grant-admin" or "remove-admin";
        var caller = await users.FindByIdAsync(actor);
        if (caller == null || (!await users.IsInRoleAsync(caller, "Owner") &&
            (ownerAction || !await users.IsInRoleAsync(caller, "Admin")))) return Forbid();
        var target = await users.FindByIdAsync(id.ToString("D"));
        if (target is null) return NotFound();
        if (await users.IsInRoleAsync(target, "Owner")) return Forbid();
        var isAdmin = await users.IsInRoleAsync(target, "Admin");
        if (!ownerAction && isAdmin) return Forbid();

        IdentityResult result;
        switch (operation)
        {
            case "grant-admin":
                if (isAdmin || !target.EmailConfirmed || target.LockoutEnd > DateTimeOffset.UtcNow) return Conflict();
                if ((await users.GetUsersInRoleAsync("Admin")).Count >= AdminLimit)
                    return Conflict(new { error = "AdminLimitReached", limit = AdminLimit });
                if (!await roles.RoleExistsAsync("Admin") &&
                    !(await roles.CreateAsync(new IdentityRole("Admin"))).Succeeded) return Conflict();
                if (await users.IsInRoleAsync(target, "Moderator") &&
                    !(await users.RemoveFromRoleAsync(target, "Moderator")).Succeeded) return Conflict();
                if (!(await users.AddToRoleAsync(target, "Admin")).Succeeded) return Conflict();
                break;
            case "remove-admin":
                if (!isAdmin || !(await users.RemoveFromRoleAsync(target, "Admin")).Succeeded) return Conflict();
                if (await users.IsInRoleAsync(target, "Moderator") &&
                    !(await users.RemoveFromRoleAsync(target, "Moderator")).Succeeded) return Conflict();
                break;
            case "suspend":
                target.LockoutEnabled = true;
                target.LockoutEnd = DateTimeOffset.MaxValue;
                break;
            case "restore":
                if (target.LockoutEnd != DateTimeOffset.MaxValue) return Conflict();
                target.LockoutEnd = null;
                target.AccessFailedCount = 0;
                break;
            case "grant-moderator":
                if (!target.EmailConfirmed || target.LockoutEnd > DateTimeOffset.UtcNow) return Conflict();
                if (!await roles.RoleExistsAsync("Moderator") &&
                    !(await roles.CreateAsync(new IdentityRole("Moderator"))).Succeeded) return Conflict();
                result = await users.AddToRoleAsync(target, "Moderator");
                if (!result.Succeeded) return Conflict();
                break;
            case "remove-moderator":
                if (!await users.IsInRoleAsync(target, "Moderator")) return Conflict();
                result = await users.RemoveFromRoleAsync(target, "Moderator");
                if (!result.Succeeded) return Conflict();
                break;
        }
        if (!(await users.UpdateSecurityStampAsync(target)).Succeeded) return Conflict();
        var now = DateTimeOffset.UtcNow;
        var revokeReason = operation switch
        {
            "suspend" => "suspended",
            "grant-admin" or "remove-admin" or "grant-moderator" or "remove-moderator" => "role_changed",
            "revoke-sessions" => "admin_revoked",
            _ => (string?)null
        };
        await db.AuthSessions.Where(s => s.UserId == target.Id && s.RevokedAtUtc == null)
            .ExecuteUpdateAsync(s => s
                .SetProperty(x => x.RevokedAtUtc, now)
                .SetProperty(x => x.RevokeReason, revokeReason), ct);
        db.AdminEvents.Add(new AdminEvent { ActorId = actor, TargetId = target.Id, Action = operation });
        await db.SaveChangesAsync(ct);
        if (tx != null) await tx.CommitAsync(ct);
        return NoContent();
    }
}
