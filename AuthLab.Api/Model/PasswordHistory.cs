namespace AuthLab.Api.Models;

// Retains at most two previous password hashes per user; the current hash stays on AspNetUsers.PasswordHash.
public sealed class PasswordHistory
{
    public long Id { get; set; }
    public required string UserId { get; set; }
    public ApplicationUser User { get; set; } = null!;
    public required string PasswordHash { get; set; }
    public DateTimeOffset CreatedAtUtc { get; set; }
}
