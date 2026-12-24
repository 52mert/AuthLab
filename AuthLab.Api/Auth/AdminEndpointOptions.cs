namespace AuthLab.Api.Auth;

// Configures the loopback-only HTTPS port for the local admin API (default 7443; e.g. 7444 for Mackolik).
internal sealed class AdminEndpointOptions
{
    public const int DefaultPort = 7443;

    public int Port { get; }

    public AdminEndpointOptions(int? port)
    {
        var resolved = port ?? DefaultPort;
        if (resolved is < 1024 or > 65535)
            throw new InvalidOperationException("Admin:Port must be between 1024 and 65535.");
        Port = resolved;
    }
}
