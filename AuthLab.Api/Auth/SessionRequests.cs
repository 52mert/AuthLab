using System.ComponentModel.DataAnnotations;

namespace AuthLab.Api.Auth;

public sealed class LoginRequest
{
    [Required, EmailAddress, StringLength(256)] public required string Email { get; init; }
    [Required, StringLength(128)] public required string Password { get; init; }
}
public sealed class RefreshRequest
{
    [Required, StringLength(43, MinimumLength = 43)] public required string RefreshToken { get; init; }
}
public sealed class ResetPasswordRequest
{
    [Required, EmailAddress, StringLength(256)] public required string Email { get; init; }
    [Required, StringLength(4096)] public required string Code { get; init; }
    [Required, StringLength(128, MinimumLength = 12)] public required string NewPassword { get; init; }
}
public sealed class ChangePasswordRequest
{
    [Required, StringLength(128)] public required string CurrentPassword { get; init; }
    [Required, StringLength(128, MinimumLength = 12)] public required string NewPassword { get; init; }
}

public sealed record BrowserLogout(Guid SessionId);
