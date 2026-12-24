using System.Net;
using System.Text.Json;
using AuthLab.Api.Auth;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;

internal static class EmailSenderChecks
{
    public static async Task RunAsync()
    {
        var handler = new RecordingHandler();
        using var client = new HttpClient(handler);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Email:Provider"] = "Resend",
            ["Email:From"] = "AuthLab <noreply@auth.example.test>",
            ["Email:ResendApiKey"] = "fake-test-key"
        }).Build();
        var sender = new VerificationEmailSender(client, new TestEnvironment(), config, new WebOrigin("https://auth.example.test", false));
        await sender.SendAsync("test+tag@example.test", "test-confirmation-code", default);
        Require(handler.Verified == 1, "Resend HTTP method, URL, authorization and JSON verified without network");
        await sender.SendResetAsync("test+tag@example.test", "test-confirmation-code", default);
        Require(handler.Verified == 2 && handler.Subject!.Contains("Parolamı yenile"), "password reset uses distinct email subject and same transport");
        handler.Status = HttpStatusCode.TooManyRequests;
        try
        {
            await sender.SendAsync("test+tag@example.test", "test-confirmation-code", default);
            throw new InvalidOperationException("Resend non-success was accepted");
        }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.TooManyRequests)
        {
            Console.WriteLine("OK: Resend rate-limit error propagated to caller");
        }
        config["Email:ResendApiKey"] = null;
        try
        {
            await sender.SendAsync("test+tag@example.test", "test-confirmation-code", default);
        }
        catch (InvalidOperationException)
        {
            Require(handler.Verified == 3, "missing Resend key rejected without outbound request");
            return;
        }
        throw new InvalidOperationException("Missing Resend key accepted");
    }

    private static void Require(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException(message);
        Console.WriteLine("OK: " + message);
    }

    private sealed class RecordingHandler : HttpMessageHandler
    {
        public int Verified { get; private set; }
        public string? Subject { get; private set; }
        public HttpStatusCode Status { get; set; } = HttpStatusCode.OK;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            using var json = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(cancellationToken));
            var body = json.RootElement;
            Subject = body.GetProperty("subject").GetString();
            if (request.Method != HttpMethod.Post ||
                request.RequestUri?.AbsoluteUri != "https://api.resend.com/emails" ||
                request.Headers.Authorization?.Scheme != "Bearer" ||
                request.Headers.Authorization?.Parameter != "fake-test-key" ||
                body.GetProperty("from").GetString() != "AuthLab <noreply@auth.example.test>" ||
                body.GetProperty("to")[0].GetString() != "test+tag@example.test" ||
                !body.GetProperty("text").GetString()!.Contains("test-confirmation-code"))
                throw new InvalidOperationException("Unexpected Resend request");
            var route = Verified == 1 ? "reset-password" : "confirm-email";
            var link = $"https://auth.example.test/{route}#email=test%2Btag%40example.test&code=test-confirmation-code";
            Require(body.GetProperty("text").GetString()!.Contains(link) &&
                WebUtility.HtmlDecode(body.GetProperty("html").GetString()!).Contains($"href=\"{link}\""), "correct encoded link and HTML button");
            Verified++;
            return new HttpResponseMessage(Status);
        }
    }

    private sealed class TestEnvironment : IWebHostEnvironment
    {
        public string ApplicationName { get; set; } = "AuthLab.Checks";
        public string EnvironmentName { get; set; } = "Development";
        public string ContentRootPath { get; set; } = AppContext.BaseDirectory;
        public string WebRootPath { get; set; } = AppContext.BaseDirectory;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
        public IFileProvider WebRootFileProvider { get; set; } = new NullFileProvider();
    }
}
