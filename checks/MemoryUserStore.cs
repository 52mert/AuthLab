using AuthLab.Api.Models;
using Microsoft.AspNetCore.Identity;

internal sealed class MemoryUserStore : IUserPasswordStore<ApplicationUser>,
    IUserEmailStore<ApplicationUser>, IUserSecurityStampStore<ApplicationUser>
{
    private readonly Dictionary<string, ApplicationUser> users = new();
    public int Count(string normalized) => users.Values.Count(u => u.NormalizedEmail == normalized);
    public Task<IdentityResult> CreateAsync(ApplicationUser user, CancellationToken ct)
    {
        users.Add(user.Id, user);
        return Task.FromResult(IdentityResult.Success);
    }
    public Task<IdentityResult> UpdateAsync(ApplicationUser user, CancellationToken ct)
    {
        users[user.Id] = user;
        return Task.FromResult(IdentityResult.Success);
    }
    public Task<IdentityResult> DeleteAsync(ApplicationUser user, CancellationToken ct)
    {
        users.Remove(user.Id);
        return Task.FromResult(IdentityResult.Success);
    }
    public Task<ApplicationUser?> FindByIdAsync(string id, CancellationToken ct) => Task.FromResult(users.GetValueOrDefault(id));
    public Task<ApplicationUser?> FindByNameAsync(string name, CancellationToken ct) => Task.FromResult(users.Values.SingleOrDefault(u => u.NormalizedUserName == name));
    public Task<ApplicationUser?> FindByEmailAsync(string email, CancellationToken ct) => Task.FromResult(users.Values.SingleOrDefault(u => u.NormalizedEmail == email));
    public Task<string> GetUserIdAsync(ApplicationUser user, CancellationToken ct) => Task.FromResult(user.Id);
    public Task<string?> GetUserNameAsync(ApplicationUser user, CancellationToken ct) => Task.FromResult(user.UserName);
    public Task SetUserNameAsync(ApplicationUser user, string? value, CancellationToken ct) { user.UserName = value; return Task.CompletedTask; }
    public Task<string?> GetNormalizedUserNameAsync(ApplicationUser user, CancellationToken ct) => Task.FromResult(user.NormalizedUserName);
    public Task SetNormalizedUserNameAsync(ApplicationUser user, string? value, CancellationToken ct) { user.NormalizedUserName = value; return Task.CompletedTask; }
    public Task SetPasswordHashAsync(ApplicationUser user, string? value, CancellationToken ct) { user.PasswordHash = value; return Task.CompletedTask; }
    public Task<string?> GetPasswordHashAsync(ApplicationUser user, CancellationToken ct) => Task.FromResult(user.PasswordHash);
    public Task<bool> HasPasswordAsync(ApplicationUser user, CancellationToken ct) => Task.FromResult(user.PasswordHash is not null);
    public Task SetEmailAsync(ApplicationUser user, string? value, CancellationToken ct) { user.Email = value; return Task.CompletedTask; }
    public Task<string?> GetEmailAsync(ApplicationUser user, CancellationToken ct) => Task.FromResult(user.Email);
    public Task<bool> GetEmailConfirmedAsync(ApplicationUser user, CancellationToken ct) => Task.FromResult(user.EmailConfirmed);
    public Task SetEmailConfirmedAsync(ApplicationUser user, bool value, CancellationToken ct) { user.EmailConfirmed = value; return Task.CompletedTask; }
    public Task<string?> GetNormalizedEmailAsync(ApplicationUser user, CancellationToken ct) => Task.FromResult(user.NormalizedEmail);
    public Task SetNormalizedEmailAsync(ApplicationUser user, string? value, CancellationToken ct) { user.NormalizedEmail = value; return Task.CompletedTask; }
    public Task SetSecurityStampAsync(ApplicationUser user, string value, CancellationToken ct) { user.SecurityStamp = value; return Task.CompletedTask; }
    public Task<string?> GetSecurityStampAsync(ApplicationUser user, CancellationToken ct) => Task.FromResult(user.SecurityStamp);
    public void Dispose() {}
}
