using AuthLab.Api.Models;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;

namespace AuthLab.Api.Auth;

[ApiController]
[Route("api/auth")]
[EnableRateLimiting("registration")]
public sealed class AuthController(
    UserManager<ApplicationUser> users,
    IVerificationEmailSender sender,
    ILogger<AuthController> logger) : ControllerBase
{
    [HttpPost("register")]
    public async Task<IActionResult> Register(RegisterRequest request, CancellationToken cancellationToken)
    {
        var email = request.Email.Trim();
        var name = request.DisplayName.Trim();
        if (name.Length == 0) return BadRequest(new { error = "DisplayNameRequired" });

        var user = new ApplicationUser { Email = email, UserName = email, DisplayName = name };
        IdentityResult result;
        try
        {
            result = await users.CreateAsync(user, request.Password);
        }
        catch (DbUpdateException ex) when (ex.InnerException is SqlException { Number: 2601 or 2627 })
        {
            // Unique database indexes are the final defense against concurrent duplicate registrations.
            return RegistrationResponse();
        }

        if (!result.Succeeded)
        {
            var errors = result.Errors.Select(e => e.Code).ToArray();
            if (errors.All(e => e is "DuplicateEmail" or "DuplicateUserName"))
                return RegistrationResponse();
            return BadRequest(new { errors = errors.Where(e => e is not ("DuplicateEmail" or "DuplicateUserName")) });
        }

        await TrySendAsync(user, cancellationToken);
        return RegistrationResponse();
    }

    [HttpPost("resend-confirmation")]
    public async Task<IActionResult> Resend(EmailRequest request, CancellationToken cancellationToken)
    {
        var user = await users.FindByEmailAsync(request.Email.Trim());
        if (user is not null && !await users.IsEmailConfirmedAsync(user))
            await TrySendAsync(user, cancellationToken);
        return RegistrationResponse();
    }

    [HttpPost("confirm-email")]
    public async Task<IActionResult> Confirm(ConfirmEmailRequest request)
    {
        var user = await users.FindByEmailAsync(request.Email.Trim());
        if (user is null) return InvalidCode();
        string token;
        try { token = EmailCode.Decode(request.Code); }
        catch (FormatException) { return InvalidCode(); }

        var result = await users.ConfirmEmailAsync(user, token);
        return result.Succeeded ? NoContent() : InvalidCode();
    }

    private async Task TrySendAsync(ApplicationUser user, CancellationToken cancellationToken)
    {
        try
        {
            var token = await users.GenerateEmailConfirmationTokenAsync(user);
            await sender.SendAsync(user.Email!, EmailCode.Encode(token), cancellationToken);
        }
        catch (Exception ex) when (ex is HttpRequestException or System.Net.Mail.SmtpException or InvalidOperationException
            || ex is OperationCanceledException && !cancellationToken.IsCancellationRequested)
        {
            // The account remains unconfirmed; user can retry via resend-confirmation.
            // Do not log email, token, provider response or secrets.
            logger.LogWarning("Verification email delivery failed ({ErrorType}, HTTP {StatusCode}).",
                ex.GetType().Name, (ex as HttpRequestException)?.StatusCode);
        }
    }

    private IActionResult RegistrationResponse() =>
        Accepted(new { message = "If eligible, a confirmation email will be sent. You can request another email." });

    private IActionResult InvalidCode() => BadRequest(new { error = "InvalidOrExpiredConfirmationCode" });
}
