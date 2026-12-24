using Microsoft.AspNetCore.Identity;
using System.ComponentModel.DataAnnotations;

namespace AuthLab.Api.Models;

public class ApplicationUser : IdentityUser
{
    [MaxLength(50)]
    [Required]
    public required string DisplayName { get; set; }

    public DateTimeOffset CreatedAtUtc { get; private set; }
    [MaxLength(32)]
    public string? PasswordResetVersion { get; set; }
    public DateTimeOffset? LastPasswordResetRequestUtc { get; set; }
}
