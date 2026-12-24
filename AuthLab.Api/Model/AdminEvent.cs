namespace AuthLab.Api.Models;

public sealed class AdminEvent
{
    public long Id { get; set; }
    public required string ActorId { get; set; }
    public required string TargetId { get; set; }
    public required string Action { get; set; }
    public DateTimeOffset CreatedUtc { get; set; } = DateTimeOffset.UtcNow;
}
