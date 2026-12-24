using System.Net;
using System.Text.RegularExpressions;

namespace AuthLab.Api.Auth;

// This origin comes from deployment configuration, never Host / forwarded headers.
internal sealed class WebOrigin
{
    public const string DefaultDevPanelOrigin = "http://127.0.0.1:5184";

    public string Value { get; }
    public string? PanelValue { get; }

    public WebOrigin(string? origin, bool development, string? panelOrigin = null)
    {
        if (!Uri.TryCreate(origin, UriKind.Absolute, out var uri) ||
            uri.AbsolutePath != "/" || uri.UserInfo != "" || uri.Query != "" || uri.Fragment != "" ||
            (uri.Scheme != "https" && !(development && uri.Scheme == "http" && uri.Host == "localhost")))
            throw new InvalidOperationException("Configure Web:Origin with the trusted HTTPS frontend origin.");

        Value = uri.GetLeftPart(UriPartial.Authority);

        var rawPanel = string.IsNullOrWhiteSpace(panelOrigin)
            ? (development ? DefaultDevPanelOrigin : null)
            : panelOrigin.Trim();

        if (rawPanel is not null)
        {
            if (!Uri.TryCreate(rawPanel, UriKind.Absolute, out var panelUri) ||
                panelUri.AbsolutePath != "/" || panelUri.UserInfo != "" || panelUri.Query != "" || panelUri.Fragment != "" ||
                !IPAddress.TryParse(panelUri.Host, out var panelIp) || !IPAddress.IsLoopback(panelIp) ||
                (panelUri.Scheme != "https" && !(development && panelUri.Scheme == "http")))
                throw new InvalidOperationException("Configure Web:PanelOrigin with a loopback origin (127.0.0.1 or ::1).");

            var normalizedPanel = panelUri.GetLeftPart(UriPartial.Authority);
            if (string.Equals(normalizedPanel, Value, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("Web:PanelOrigin must be distinct from Web:Origin.");

            PanelValue = normalizedPanel;
        }
    }

    public bool Allows(HttpRequest request) =>
        request.Headers.Origin.ToString() == Value && ValidHeaders(request);

    public bool IsLocalPanel(HttpRequest request) =>
        PanelValue is not null &&
        request.Headers.Origin.ToString() == PanelValue &&
        request.HttpContext.Connection.RemoteIpAddress is { } peer &&
        IPAddress.IsLoopback(peer) && ValidHeaders(request);

    private static bool ValidHeaders(HttpRequest request) =>
        request.IsHttps &&
        request.Headers["X-AuthLab-Web"].ToString() == "1" &&
        request.Headers["Sec-Fetch-Site"].ToString() is "" or "same-origin";
}

internal sealed class WebCookieNames
{
    private static readonly Regex HostCookiePattern = new(
        "^__Host-[A-Za-z0-9._-]{3,56}$",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    public static readonly WebCookieNames Default = new();

    public string Refresh { get; }
    public string Panel { get; }

    public WebCookieNames(string? refreshCookie = null, string? panelCookie = null)
    {
        Refresh = Validate(refreshCookie, WebSession.Cookie, "Web:RefreshCookieName");
        Panel = Validate(panelCookie, WebSession.PanelCookie, "Web:PanelCookieName");
        if (string.Equals(Refresh, Panel, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Web:RefreshCookieName and Web:PanelCookieName must be distinct.");
    }

    public string For(bool panel) => panel ? Panel : Refresh;

    private static string Validate(string? configured, string fallback, string settingName)
    {
        var value = string.IsNullOrWhiteSpace(configured) ? fallback : configured.Trim();
        if (!HostCookiePattern.IsMatch(value))
            throw new InvalidOperationException(
                $"{settingName} must start with '__Host-' and contain only 3-56 safe ASCII cookie-name characters.");
        return value;
    }
}

internal static class WebSession
{
    internal const string PanelCookie = "__Host-AuthLabPanel";
    internal const string Cookie = "__Host-AuthLabRefresh";
    internal static CookieOptions Options(DateTimeOffset? expires = null) => new()
    {
        Path = "/", HttpOnly = true, Secure = true, SameSite = SameSiteMode.Strict,
        IsEssential = true, Expires = expires
    };

    internal static object Publish(
        HttpResponse response, SessionTokenResponse pair, bool panel = false, WebCookieNames? cookies = null)
    {
        var name = (cookies ?? WebCookieNames.Default).For(panel);
        response.Cookies.Append(name, pair.RefreshToken, Options(panel ? null : pair.RefreshExpires));
        return new { pair.AccessToken, pair.ExpiresIn, pair.TokenType, sessionId = pair.SessionId };
    }
}
