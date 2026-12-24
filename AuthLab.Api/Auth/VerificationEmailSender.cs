using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Net.Mail;
using System.Text;
using Microsoft.AspNetCore.WebUtilities;

namespace AuthLab.Api.Auth;

public interface IVerificationEmailSender
{
    Task SendAsync(string email, string code, CancellationToken cancellationToken);
}
public interface IPasswordResetEmailSender
{
    Task SendResetAsync(string email, string code, CancellationToken cancellationToken);
}

internal sealed class VerificationEmailSender(
    HttpClient client, IWebHostEnvironment environment, IConfiguration config, WebOrigin origin)
    : IVerificationEmailSender, IPasswordResetEmailSender
{
    public Task SendAsync(string email, string code, CancellationToken cancellationToken) =>
        SendCoreAsync(email, code, false, cancellationToken);

    public Task SendResetAsync(string email, string code, CancellationToken cancellationToken) =>
        SendCoreAsync(email, code, true, cancellationToken);

    private async Task SendCoreAsync(string email, string code, bool reset, CancellationToken cancellationToken)
    {
        var route = reset ? "reset-password" : "confirm-email";
        var url = $"{origin.Value}/{route}#email={Uri.EscapeDataString(email)}&code={Uri.EscapeDataString(code)}";
        var action = reset ? "Parolamı yenile" : "E-postamı doğrula";
        var lifetime = reset ? "10 dakika" : "1 saat";
        var instruction = reset ? "Yeni parolanı belirlemek için bağlantıyı aç. Yalnızca son isteğin geçerlidir."
            : "Kaydını tamamlamak için bağlantıyı aç ve e-posta adresini onayla.";
        var subject = $"AuthLab · {action} · {DateTimeOffset.UtcNow:dd.MM.yyyy HH:mm:ss} UTC";
        var note = $"Bağlantı {lifetime} geçerlidir. Kimseyle paylaşma. Bu isteği sen yapmadıysan e-postayı yok say.";
        var body = $"{instruction}\n\n{action}: {url}\n\n{note}";
        var html = $"""
            <div lang="tr" style="font:16px/1.6 Arial,sans-serif;color:#15243a;max-width:520px;margin:24px auto;padding:24px">
              <strong style="color:#087766">AuthLab</strong>
              <h2>{action}</h2><p>{instruction}</p>
              <a href="{System.Net.WebUtility.HtmlEncode(url)}" style="display:inline-block;padding:12px 22px;background:#087766;color:white;border-radius:8px;text-decoration:none">{action}</a>
              <p style="font-size:14px;color:#475569">{note}</p>
            </div>
            """;
        // Never log message contents, recipient or provider credentials.
        var provider = config["Email:Provider"];
        if (string.Equals(provider, "Mailpit", StringComparison.OrdinalIgnoreCase) && environment.IsDevelopment())
        {
            using var smtp = new SmtpClient("127.0.0.1", 1025);
            using var message = new MailMessage("authlab@example.test", email, subject, body);
            message.AlternateViews.Add(AlternateView.CreateAlternateViewFromString(html, Encoding.UTF8, "text/html"));
            await smtp.SendMailAsync(message, cancellationToken);
            return;
        }

        if (!string.Equals(provider, "Resend", StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Verification email provider not configured.");

        var key = config["Email:ResendApiKey"];
        var from = config["Email:From"];
        if (string.IsNullOrWhiteSpace(key) || string.IsNullOrWhiteSpace(from))
            throw new InvalidOperationException("Resend email settings missing.");

        using var request = new HttpRequestMessage(HttpMethod.Post, "https://api.resend.com/emails");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
        request.Content = JsonContent.Create(new { from, to = new[] { email }, subject, text = body, html });
        using var response = await client.SendAsync(request, cancellationToken);
        response.EnsureSuccessStatusCode();
    }
}

internal static class EmailCode
{
    public static string Encode(string token) => WebEncoders.Base64UrlEncode(Encoding.UTF8.GetBytes(token));
    public static string Decode(string code) => Encoding.UTF8.GetString(WebEncoders.Base64UrlDecode(code));
}
