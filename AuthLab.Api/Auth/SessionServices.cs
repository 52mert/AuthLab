using System.Security.Claims;
using AuthLab.Api.Models;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Authorization.Policy;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace AuthLab.Api.Auth;

internal static class SessionServices
{
    public static IServiceCollection AddAuthLabSessions(this IServiceCollection services)
    {
        services.TryAddSingleton(new AdminEndpointOptions(null));
        services.TryAddSingleton(WebCookieNames.Default);
        services.AddHttpContextAccessor();
        services.AddAuthentication(SessionTokens.Scheme).AddBearerToken(SessionTokens.Scheme);
        services.AddScoped<SessionTokens>();
        services.AddScoped<IPasswordHistoryStore, SqlPasswordHistoryStore>();
        services.AddScoped(sp => new PasswordHistoryService(
            sp.GetRequiredService<UserManager<ApplicationUser>>(),
            sp.GetRequiredService<IPasswordHistoryStore>()));
        services.AddScoped<IAuthorizationHandler, ActiveSessionHandler>();
        services.AddScoped<IAuthorizationHandler, StaffHandler>();
        services.AddSingleton<IAuthorizationMiddlewareResultHandler, SessionAuthorizationResultHandler>();
        services.AddAuthorization(options =>
        {
            options.DefaultPolicy = new AuthorizationPolicyBuilder(SessionTokens.Scheme)
                .RequireAuthenticatedUser().AddRequirements(new ActiveSessionRequirement()).Build();
            options.AddPolicy("OwnerOnly", policy => policy.Combine(options.DefaultPolicy)
                .AddRequirements(new StaffRequirement(false, true)));
            foreach (var name in new[] { "StaffRead", "AdminWrite" })
                options.AddPolicy(name, policy => policy.Combine(options.DefaultPolicy)
                    .AddRequirements(new StaffRequirement(name == "StaffRead")));
        });
        return services;
    }
}

/// <summary>
/// Converts a revoked/invalidated ActiveSessionRequirement failure on an authenticated Bearer ticket
/// from ASP.NET Core's default 403 Forbidden into 401 Unauthorized (with SessionEnded reason when available),
/// while keeping genuine role/permission denials as 403 Forbidden.
/// </summary>
internal sealed class SessionAuthorizationResultHandler : IAuthorizationMiddlewareResultHandler
{
    private readonly AuthorizationMiddlewareResultHandler fallback = new();

    public async Task HandleAsync(
        RequestDelegate next,
        HttpContext context,
        AuthorizationPolicy policy,
        PolicyAuthorizationResult authorizeResult)
    {
        if (authorizeResult.Forbidden &&
            authorizeResult.AuthorizationFailure?.FailedRequirements.OfType<ActiveSessionRequirement>().Any() == true)
        {
            var uid = context.User.FindFirstValue(ClaimTypes.NameIdentifier);
            var hasSid = Guid.TryParse(context.User.FindFirstValue("sid"), out var sid);
            string? reason = null;
            if (uid is not null && hasSid)
            {
                var tokens = context.RequestServices.GetRequiredService<SessionTokens>();
                var adminPort = context.RequestServices.GetService<AdminEndpointOptions>()?.Port ?? AdminEndpointOptions.DefaultPort;
                var isAdminPort = StaffHandler.Local(context, adminPort);
                reason = await tokens.GetEndReasonBySessionIdAsync(sid, uid, isAdminPort, context.RequestAborted);
            }

            context.Response.StatusCode = StatusCodes.Status401Unauthorized;
            context.Response.Headers.CacheControl = "no-store";
            if (reason is not null)
            {
                await context.Response.WriteAsJsonAsync(
                    new { error = "SessionEnded", reason },
                    context.RequestAborted);
            }
            return;
        }

        await fallback.HandleAsync(next, context, policy, authorizeResult);
    }
}
