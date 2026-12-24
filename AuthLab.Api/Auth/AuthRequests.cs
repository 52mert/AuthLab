using System.ComponentModel.DataAnnotations;

namespace AuthLab.Api.Auth;

public sealed class RegisterRequest
{
    [Required, StringLength(50, MinimumLength = 1)]
    public required string DisplayName { get; init; }

    [Required, EmailAddress, StringLength(256)]
    public required string Email { get; init; }

    [Required, StringLength(128, MinimumLength = 12)]
    public required string Password { get; init; }
}

public sealed class EmailRequest
{
    [Required, EmailAddress, StringLength(256)]
    public required string Email { get; init; }
}

public sealed class ConfirmEmailRequest
{
    [Required, EmailAddress, StringLength(256)]
    public required string Email { get; init; }

    [Required, StringLength(4096)]
    public required string Code { get; init; }
}
