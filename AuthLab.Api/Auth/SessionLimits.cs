using Microsoft.AspNetCore.RateLimiting;
using System.Threading.RateLimiting;

namespace AuthLab.Api.Auth;

internal static class SessionLimits
{
    internal static void Configure(RateLimiterOptions options)
    {
        options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
        options.OnRejected = (context, _) =>
        {
            if (context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var delay))
                context.HttpContext.Response.Headers.RetryAfter =
                    Math.Ceiling(delay.TotalSeconds).ToString(System.Globalization.CultureInfo.InvariantCulture);
            return ValueTask.CompletedTask;
        };
        // Browser and native routes share the same quota for each operation.
        Add("registration", 10);
        Add("admin-read", 90);
        Add("admin-write", 10);
        Add("login", 10);
        Add("refresh", 30);
        Add("profile", 60);
        Add("session-status", 180);
        Add("logout", 10);

        void Add(string policy, int limit) => options.AddPolicy(policy, context =>
            RateLimitPartition.GetFixedWindowLimiter(context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
                _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = limit, Window = TimeSpan.FromMinutes(1), QueueLimit = 0
                }));
    }
}
