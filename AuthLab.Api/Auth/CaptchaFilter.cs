using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.Extensions.Caching.Memory;

namespace AuthLab.Api.Auth;

internal sealed class LoginFailures : IDisposable
{
    private readonly MemoryCache counts = new(new MemoryCacheOptions { SizeLimit = 10000 });
    private readonly object gate = new();
    public bool Required(string email) => counts.Get<int>(Key(email)) >= 3;
    public void Record(string email, bool success)
    {
        var key = Key(email);
        lock (gate)
        {
            if (success) counts.Remove(key);
            else counts.Set(key, counts.Get<int>(key) + 1, new MemoryCacheEntryOptions
                { Size = 1, AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(10) });
        }
    }
    private static string Key(string email) => SessionTokens.HashRefreshToken(email.Trim().ToUpperInvariant());
    public void Dispose() => counts.Dispose();
}

internal sealed class Turnstile(HttpClient client, IConfiguration config)
{
    internal async Task<bool> Verify(string token, string action, CancellationToken ct)
    {
        var secret = config["Captcha:Secret"];
        var host = config["Captcha:Hostname"];
        if (string.IsNullOrWhiteSpace(secret) || string.IsNullOrWhiteSpace(host) ||
            string.IsNullOrWhiteSpace(token) || token.Length > 2048) return false;
        try
        {
            using var response = await client.PostAsJsonAsync("https://challenges.cloudflare.com/turnstile/v0/siteverify",
                new { secret, response = token }, ct);
            if (!response.IsSuccessStatusCode) return false;
            var result = await response.Content.ReadFromJsonAsync<Reply>(ct);
            return result is { Success: true } && result.Action == action &&
                string.Equals(result.Hostname, host, StringComparison.OrdinalIgnoreCase);
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or NotSupportedException ||
            ex is OperationCanceledException && !ct.IsCancellationRequested) { return false; }
    }
    private sealed record Reply(bool Success, string? Hostname, string? Action);
}

internal sealed class CaptchaFilter(LoginFailures failures, Turnstile verifier, IConfiguration config,
    IWebHostEnvironment env) : IAsyncActionFilter
{
    public async Task OnActionExecutionAsync(ActionExecutingContext ctx, ActionExecutionDelegate next)
    {
        if (env.IsDevelopment() && !config.GetValue<bool>("Captcha:Enabled")) { await next(); return; }
        var name = ctx.ActionDescriptor.RouteValues["action"];
        var login = ctx.ActionArguments.Values.OfType<LoginRequest>().FirstOrDefault();
        var action = name switch
        {
            "Register" => "register",
            "Forgot" => "forgot_password",
            "Resend" => "resend_confirmation",
            "Login" or "WebLogin" when login != null && failures.Required(login.Email) => "login",
            _ => null
        };
        if (action != null && !await verifier.Verify(ctx.HttpContext.Request.Headers["X-Turnstile-Token"].ToString(),
            action, ctx.HttpContext.RequestAborted))
        {
            ctx.Result = new ObjectResult(new { error = "CaptchaRequired", action }) { StatusCode = 403 };
            return;
        }
        var executed = await next();
        if (login != null && executed.Result is OkObjectResult or UnauthorizedObjectResult)
            failures.Record(login.Email, executed.Result is OkObjectResult);
    }
}
