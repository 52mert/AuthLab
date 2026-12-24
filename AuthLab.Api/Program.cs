using System.Threading.RateLimiting;
using AuthLab.Api.Auth;
using AuthLab.Api.Data;
using Microsoft.AspNetCore.RateLimiting;

var builder = WebApplication.CreateBuilder(args);
var admin = builder.Configuration.GetValue<bool>("AdminOnly");
var adminEndpoint = new AdminEndpointOptions(builder.Configuration.GetValue<int?>("Admin:Port"));
builder.Services.AddSingleton(adminEndpoint);
builder.Services.AddSingleton(new WebCookieNames(
    builder.Configuration["Web:RefreshCookieName"],
    builder.Configuration["Web:PanelCookieName"]));
if (!admin) builder.Services.AddSingleton(new WebOrigin(
    builder.Configuration["Web:Origin"] ?? (builder.Environment.IsDevelopment() ? "http://localhost:5183" : null),
    builder.Environment.IsDevelopment(),
    builder.Configuration["Web:PanelOrigin"]));
builder.Services.AddAuthLabPersistence(builder.Configuration, builder.Environment.ContentRootPath);
if (admin) builder.WebHost.ConfigureKestrel(k => k.ListenLocalhost(adminEndpoint.Port, endpoint => endpoint.UseHttps()));
else if (!builder.Environment.IsDevelopment() || builder.Configuration.GetValue<bool>("Captcha:Enabled"))
{
    if (string.IsNullOrWhiteSpace(builder.Configuration["Captcha:Secret"]) ||
        string.IsNullOrWhiteSpace(builder.Configuration["Captcha:Hostname"]))
        throw new InvalidOperationException("Captcha secret and hostname are required.");
}
builder.Services.AddSingleton<LoginFailures>();
builder.Services.AddHttpClient<Turnstile>(c => c.Timeout = TimeSpan.FromSeconds(5)).RemoveAllLoggers();
builder.Services.AddControllers(o =>
{
    o.Conventions.Add(new ControllerScope(admin));
    if (!admin) o.Filters.Add<CaptchaFilter>();
});
builder.Services.AddOpenApi();
if (!admin)
{
    builder.Services.AddHttpClient<IVerificationEmailSender, VerificationEmailSender>(client =>
        client.Timeout = TimeSpan.FromSeconds(10)).RemoveAllLoggers();
    builder.Services.AddHttpClient<IPasswordResetEmailSender, VerificationEmailSender>(client =>
        client.Timeout = TimeSpan.FromSeconds(10)).RemoveAllLoggers();
}
builder.Services.AddAuthLabSessions();
builder.Services.AddRateLimiter(SessionLimits.Configure);

var app = builder.Build();
if (app.Environment.IsDevelopment()) app.MapOpenApi();
else app.UseHsts();

if (admin) app.Use(async (http, next) =>
{
    if (!StaffHandler.Local(http, adminEndpoint.Port)) { http.Response.StatusCode = 404; return; }
    await next();
});
app.UseHttpsRedirection();
app.UseRouting();
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();
app.MapControllers();
app.Run();
