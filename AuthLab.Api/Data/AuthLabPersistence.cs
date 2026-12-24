using System.Security.AccessControl;
using System.Security.Principal;
using System.Text.RegularExpressions;
using AuthLab.Api.Auth;
using AuthLab.Api.Models;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Identity;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;

namespace AuthLab.Api.Data;

internal static class AuthLabPersistence
{
    private const string KeyDirMarkerFile = ".authlab-keydir";
    private static readonly Regex KeyFilePattern = new(
        @"^key-[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.xml$",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    public static IServiceCollection AddAuthLabPersistence(
        this IServiceCollection services, IConfiguration configuration, string? contentRootPath = null)
    {
        var connection = ReadConnection(configuration.GetConnectionString("AuthLab"));
        ConfigureDataProtection(services, configuration, contentRootPath);
        services.Configure<DataProtectionTokenProviderOptions>(options => options.TokenLifespan = TimeSpan.FromHours(1));
        services.AddDbContext<ApplicationDbContext>(options => options.UseSqlServer(connection));
        services.AddIdentityCore<ApplicationUser>(options =>
            {
                options.User.RequireUniqueEmail = true;
                options.SignIn.RequireConfirmedEmail = true;
                options.Password.RequiredLength = 12;
                options.Lockout.AllowedForNewUsers = true;
                options.Lockout.MaxFailedAccessAttempts = 5;
                options.Lockout.DefaultLockoutTimeSpan = TimeSpan.FromMinutes(5);
                options.Tokens.PasswordResetTokenProvider = PasswordResetTokenProvider.ProviderName;
            })
            .AddRoles<IdentityRole>()
            .AddEntityFrameworkStores<ApplicationDbContext>()
            .AddSignInManager()
            .AddDefaultTokenProviders()
            .AddTokenProvider<PasswordResetTokenProvider>(PasswordResetTokenProvider.ProviderName);
        return services;
    }

    internal static void ConfigureDataProtection(
        IServiceCollection services, IConfiguration configuration, string? contentRootPath = null)
    {
        var rawAppName = configuration["DataProtection:ApplicationName"];
        var rawKeyDir = configuration["DataProtection:KeyDirectory"];
        var hasAppName = !string.IsNullOrWhiteSpace(rawAppName);
        var hasKeyDir = !string.IsNullOrWhiteSpace(rawKeyDir);

        // Preserve legacy default AuthLab Data Protection behavior (content-root discriminator + default key ring)
        // when no explicit project DataProtection configuration is supplied.
        if (!hasAppName && !hasKeyDir)
        {
            services.AddDataProtection();
            return;
        }

        if (hasKeyDir && !hasAppName)
            throw new InvalidOperationException(
                "DataProtection:ApplicationName is required when DataProtection:KeyDirectory is configured.");

        var appName = rawAppName!.Trim();
        if (!Regex.IsMatch(appName, "^[A-Za-z0-9._-]{2,64}$"))
            throw new InvalidOperationException("DataProtection:ApplicationName must be 2-64 safe ASCII characters.");

        var builder = services.AddDataProtection().SetApplicationName(appName);

        if (!hasKeyDir)
            return;

        var dirInfo = ValidateAndPrepareKeyDirectory(rawKeyDir!, contentRootPath);
        builder.PersistKeysToFileSystem(dirInfo);
        if (OperatingSystem.IsWindows())
            builder.ProtectKeysWithDpapi(protectToLocalMachine: false);
    }

    internal static DirectoryInfo ValidateAndPrepareKeyDirectory(string rawKeyDir, string? contentRootPath = null)
    {
        var trimmed = rawKeyDir.Trim();
        if (!Path.IsPathFullyQualified(trimmed) ||
            trimmed.StartsWith(@"\\", StringComparison.Ordinal) ||
            trimmed.StartsWith("//", StringComparison.Ordinal))
            throw new InvalidOperationException(
                "DataProtection:KeyDirectory must be a local, fully qualified path outside the repository.");

        var fullPath = NormalizePath(trimmed);
        var root = Path.GetPathRoot(fullPath);
        if (string.IsNullOrWhiteSpace(root) || PathsEqual(fullPath, NormalizePath(root)))
            throw new InvalidOperationException("DataProtection:KeyDirectory cannot be a filesystem root.");

        var forbiddenExact = CollectPaths(
            Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
            Path.GetTempPath(),
            Environment.GetFolderPath(Environment.SpecialFolder.Desktop),
            Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
            Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
            Environment.CurrentDirectory,
            AppContext.BaseDirectory,
            contentRootPath);

        foreach (var exact in forbiddenExact)
        {
            if (PathsEqual(fullPath, exact))
                throw new InvalidOperationException(
                    "DataProtection:KeyDirectory must be a dedicated subdirectory, not a shared root directory.");
        }

        var forbiddenTrees = CollectPaths(
            Environment.GetFolderPath(Environment.SpecialFolder.Windows),
            Environment.GetFolderPath(Environment.SpecialFolder.System),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
            Environment.GetFolderPath(Environment.SpecialFolder.Desktop),
            Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
            Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
            Environment.CurrentDirectory,
            AppContext.BaseDirectory,
            contentRootPath,
            FindRepoRoot(contentRootPath),
            FindRepoRoot(Environment.CurrentDirectory),
            FindRepoRoot(AppContext.BaseDirectory));

        foreach (var tree in forbiddenTrees)
        {
            if (IsSameOrSubPath(fullPath, tree))
                throw new InvalidOperationException(
                    "DataProtection:KeyDirectory cannot be inside a system, user-document, runtime, or repository directory.");
        }

        // Prevent ACL modification on any directory that is an ancestor of the app/repo.
        foreach (var anchor in CollectPaths(
            contentRootPath, Environment.CurrentDirectory, AppContext.BaseDirectory,
            FindRepoRoot(contentRootPath), FindRepoRoot(Environment.CurrentDirectory), FindRepoRoot(AppContext.BaseDirectory)))
        {
            if (IsSameOrSubPath(anchor, fullPath))
                throw new InvalidOperationException(
                    "DataProtection:KeyDirectory cannot be an ancestor of the application or repository directory.");
        }

        // Walk ancestors of fullPath itself to reject any arbitrary source repository or symlink/junction.
        for (var cursor = new DirectoryInfo(fullPath); cursor is not null; cursor = cursor.Parent)
        {
            if (!cursor.Exists)
                continue;

            if (PathsEqual(cursor.FullName, fullPath) &&
                (cursor.Attributes & FileAttributes.ReparsePoint) != 0)
                throw new InvalidOperationException("DataProtection:KeyDirectory cannot be a symlink or junction.");

            if (cursor.LinkTarget is not null)
                throw new InvalidOperationException("DataProtection:KeyDirectory path cannot traverse a symlink or junction.");

            if (HasRepositoryMarker(cursor.FullName))
                throw new InvalidOperationException("DataProtection:KeyDirectory cannot be inside a source repository.");
        }

        if (File.Exists(fullPath))
            throw new InvalidOperationException("DataProtection:KeyDirectory path points to an existing file.");

        // Protect unrelated existing directories: NEVER alter ACLs if non-key files or subdirectories exist.
        if (Directory.Exists(fullPath))
        {
            foreach (var entry in Directory.EnumerateFileSystemEntries(fullPath))
            {
                var attrs = File.GetAttributes(entry);
                if ((attrs & FileAttributes.Directory) != 0 || (attrs & FileAttributes.ReparsePoint) != 0)
                    throw new InvalidOperationException(
                        "DataProtection:KeyDirectory must not point to an existing directory containing subdirectories or links.");

                var name = Path.GetFileName(entry);
                if (!string.Equals(name, KeyDirMarkerFile, StringComparison.OrdinalIgnoreCase) &&
                    !KeyFilePattern.IsMatch(name))
                    throw new InvalidOperationException(
                        "DataProtection:KeyDirectory contains unrelated files; refusing to modify its permissions.");
            }
        }

        var dirInfo = Directory.CreateDirectory(fullPath);
        RestrictKeyDirectoryPermissions(dirInfo);

        var markerPath = Path.Combine(dirInfo.FullName, KeyDirMarkerFile);
        if (!File.Exists(markerPath))
            File.WriteAllText(markerPath, "AuthLab DataProtection KeyDirectory\n");

        return dirInfo;
    }

    internal static void RestrictKeyDirectoryPermissions(DirectoryInfo dirInfo)
    {
        if (OperatingSystem.IsWindows())
        {
            var currentUser = WindowsIdentity.GetCurrent().User
                ?? throw new InvalidOperationException("Unable to determine current Windows user for key directory ACL.");
            var security = new DirectorySecurity();
            security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
            var flags = InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit;
            security.AddAccessRule(new FileSystemAccessRule(
                currentUser, FileSystemRights.FullControl, flags, PropagationFlags.None, AccessControlType.Allow));
            security.AddAccessRule(new FileSystemAccessRule(
                new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null),
                FileSystemRights.FullControl, flags, PropagationFlags.None, AccessControlType.Allow));
            security.AddAccessRule(new FileSystemAccessRule(
                new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null),
                FileSystemRights.FullControl, flags, PropagationFlags.None, AccessControlType.Allow));
            dirInfo.SetAccessControl(security);
        }
        else if (OperatingSystem.IsLinux() || OperatingSystem.IsMacOS())
        {
            File.SetUnixFileMode(dirInfo.FullName, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        }
    }

    private static string NormalizePath(string path) =>
        Path.TrimEndingDirectorySeparator(Path.GetFullPath(path));

    private static bool PathsEqual(string a, string b) =>
        string.Equals(NormalizePath(a), NormalizePath(b),
            OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal);

    private static bool IsSameOrSubPath(string candidate, string parent)
    {
        var c = NormalizePath(candidate);
        var p = NormalizePath(parent);
        var cmp = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
        if (string.Equals(c, p, cmp)) return true;
        return c.StartsWith(p + Path.DirectorySeparatorChar, cmp);
    }

    private static List<string> CollectPaths(params string?[] candidates)
    {
        var list = new List<string>(candidates.Length);
        foreach (var c in candidates)
        {
            if (string.IsNullOrWhiteSpace(c)) continue;
            try { list.Add(NormalizePath(c)); }
            catch (Exception ex) when (ex is ArgumentException or NotSupportedException or PathTooLongException) { }
        }
        return list;
    }

    private static string? FindRepoRoot(string? startPath)
    {
        if (string.IsNullOrWhiteSpace(startPath)) return null;
        try
        {
            for (var cursor = new DirectoryInfo(Path.GetFullPath(startPath)); cursor is not null; cursor = cursor.Parent)
            {
                if (cursor.Exists && HasRepositoryMarker(cursor.FullName))
                    return NormalizePath(cursor.FullName);
            }
        }
        catch (Exception ex) when (ex is ArgumentException or NotSupportedException or PathTooLongException or IOException) { }
        return null;
    }

    private static bool HasRepositoryMarker(string directory) =>
        Directory.Exists(Path.Combine(directory, ".git")) ||
        File.Exists(Path.Combine(directory, ".git")) ||
        File.Exists(Path.Combine(directory, "AuthLab.sln")) ||
        File.Exists(Path.Combine(directory, "AuthLab.Api.csproj"));

    private static string ReadConnection(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
            throw new InvalidOperationException("ConnectionStrings__AuthLab is required.");

        SqlConnectionStringBuilder sql;
        try
        {
            sql = new SqlConnectionStringBuilder(value);
        }
        catch (Exception ex) when (ex is ArgumentException or FormatException or OverflowException)
        {
            // Never include raw connection settings in startup errors.
            throw new InvalidOperationException("Invalid AuthLab SQL Server configuration.");
        }

        if (string.IsNullOrWhiteSpace(sql.DataSource) || string.IsNullOrWhiteSpace(sql.InitialCatalog))
            throw new InvalidOperationException("AuthLab requires an explicit SQL Server and database.");
        if (sql.Encrypt.Equals(SqlConnectionEncryptOption.Optional) ||
            sql.TrustServerCertificate || sql.PersistSecurityInfo)
            throw new InvalidOperationException(
                "AuthLab requires encrypted SQL, certificate validation and Persist Security Info=False.");

        return sql.ConnectionString;
    }
}
