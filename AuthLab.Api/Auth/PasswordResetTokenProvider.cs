using AuthLab.Api.Models;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.Options;

namespace AuthLab.Api.Auth;

internal sealed class PasswordResetTokenOptions : DataProtectionTokenProviderOptions
{
    public PasswordResetTokenOptions()
    {
        Name = "AuthLab.PasswordReset.v1";
        TokenLifespan = TimeSpan.FromMinutes(10);
    }
}

internal sealed class PasswordResetTokenProvider(
    IDataProtectionProvider protection,
    IOptions<PasswordResetTokenOptions> options,
    ILogger<DataProtectorTokenProvider<ApplicationUser>> logger)
    : DataProtectorTokenProvider<ApplicationUser>(protection, options, logger)
{
    public const string ProviderName = "AuthLabPasswordReset";

    public override Task<string> GenerateAsync(string purpose, UserManager<ApplicationUser> manager, ApplicationUser user) =>
        base.GenerateAsync(purpose + ":" + (user.PasswordResetVersion ?? throw new InvalidOperationException("Missing reset version")), manager, user);

    public override Task<bool> ValidateAsync(string purpose, string token, UserManager<ApplicationUser> manager, ApplicationUser user) =>
        user.PasswordResetVersion is null
            ? Task.FromResult(false)
            : base.ValidateAsync(purpose + ":" + user.PasswordResetVersion, token, manager, user);
}
