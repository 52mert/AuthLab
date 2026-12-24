namespace AuthLab.Api.Models;

public sealed class AuthSession
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public required string UserId { get; set; }
    public ApplicationUser User { get; set; } = null!;
    public required string SecurityStamp { get; set; }
    public required string RefreshTokenHash { get; set; }
    public DateTimeOffset CreatedAtUtc { get; set; }
    public DateTimeOffset ExpiresAtUtc { get; set; }
    public DateTimeOffset? RevokedAtUtc { get; set; }
    public string? RevokeReason { get; set; }
    public byte[] Version { get; set; } = null!;
    public SessionPresence Presence { get; set; } = new();
}

// Separate row so a heartbeat never invalidates a concurrent refresh via rowversion.
public sealed class SessionPresence
{
    public Guid SessionId { get; set; }
    public DateTimeOffset? SeenAtUtc { get; set; }
}
