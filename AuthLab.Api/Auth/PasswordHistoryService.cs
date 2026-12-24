using System.Data;
using AuthLab.Api.Data;
using AuthLab.Api.Models;
using Microsoft.AspNetCore.Identity;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace AuthLab.Api.Auth;

public enum PasswordUpdateOutcome
{
    Succeeded,
    UserNotFound,
    InvalidCredentialsOrToken,
    PasswordReused,
    InvalidPolicyOrFailed,
    ConflictBusy
}

internal interface IPasswordHistoryTransaction : IAsyncDisposable
{
    Task CommitAsync(CancellationToken ct);
    Task RollbackAsync(CancellationToken ct);
}

internal interface IPasswordHistoryStore
{
    Task<IPasswordHistoryTransaction> BeginUserTransactionAsync(string userId, CancellationToken ct);
    Task ReloadUserIfTrackedAsync(ApplicationUser user, CancellationToken ct);
    Task<IReadOnlyList<string>> GetRecentHashesAsync(string userId, int maxCount, CancellationToken ct);
    Task AppendAndPruneAsync(string userId, string previousPasswordHash, int maxRetained, CancellationToken ct);
}

internal sealed class PasswordHistoryLockBusyException(string message, Exception? inner = null)
    : Exception(message, inner);

internal sealed class SqlPasswordHistoryStore(ApplicationDbContext db) : IPasswordHistoryStore
{
    public async Task<IPasswordHistoryTransaction> BeginUserTransactionAsync(string userId, CancellationToken ct)
    {
        var existing = db.Database.CurrentTransaction;
        IDbContextTransaction? owned = null;
        string? savepoint = null;

        if (existing is null)
        {
            owned = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        }
        else
        {
            savepoint = "ph_" + Guid.NewGuid().ToString("N")[..12];
            await existing.CreateSavepointAsync(savepoint, ct);
        }

        try
        {
            var resource = new SqlParameter("@resource", SqlDbType.NVarChar, 255)
            {
                Value = $"AuthLab.Password.{userId}"
            };
            await db.Database.ExecuteSqlRawAsync("""
                DECLARE @result int;
                EXEC @result = sys.sp_getapplock
                    @Resource = @resource,
                    @LockMode = 'Exclusive',
                    @LockOwner = 'Transaction',
                    @LockTimeout = 5000;
                IF @result < 0 THROW 51001, 'Password operation busy', 1;
                """, [resource], ct);
        }
        catch (SqlException ex) when (ex.Number == 51001)
        {
            await AbortAsync(owned, existing, savepoint);
            throw new PasswordHistoryLockBusyException("Password operation busy.", ex);
        }
        catch
        {
            await AbortAsync(owned, existing, savepoint);
            throw;
        }

        return new SqlPasswordHistoryTransaction(db, owned, existing, savepoint);
    }

    public async Task ReloadUserIfTrackedAsync(ApplicationUser user, CancellationToken ct)
    {
        var entry = db.Entry(user);
        if (entry.State != EntityState.Detached)
            await entry.ReloadAsync(ct);
    }

    public async Task<IReadOnlyList<string>> GetRecentHashesAsync(string userId, int maxCount, CancellationToken ct) =>
        await db.PasswordHistory.AsNoTracking()
            .Where(h => h.UserId == userId)
            .OrderByDescending(h => h.CreatedAtUtc)
            .ThenByDescending(h => h.Id)
            .Take(maxCount)
            .Select(h => h.PasswordHash)
            .ToListAsync(ct);

    public async Task AppendAndPruneAsync(string userId, string previousPasswordHash, int maxRetained, CancellationToken ct)
    {
        db.PasswordHistory.Add(new PasswordHistory
        {
            UserId = userId,
            PasswordHash = previousPasswordHash,
            CreatedAtUtc = DateTimeOffset.UtcNow
        });
        await db.SaveChangesAsync(ct);

        var excess = await db.PasswordHistory
            .Where(h => h.UserId == userId)
            .OrderByDescending(h => h.CreatedAtUtc)
            .ThenByDescending(h => h.Id)
            .Skip(maxRetained)
            .ToListAsync(ct);

        if (excess.Count > 0)
        {
            db.PasswordHistory.RemoveRange(excess);
            await db.SaveChangesAsync(ct);
        }
    }

    private async Task AbortAsync(IDbContextTransaction? owned, IDbContextTransaction? existing, string? savepoint)
    {
        try
        {
            if (owned is not null)
            {
                await owned.RollbackAsync(CancellationToken.None);
                await owned.DisposeAsync();
            }
            else if (existing is not null && savepoint is not null)
            {
                await existing.RollbackToSavepointAsync(savepoint, CancellationToken.None);
            }
        }
        finally
        {
            db.ChangeTracker.Clear();
        }
    }

    private sealed class SqlPasswordHistoryTransaction(
        ApplicationDbContext db,
        IDbContextTransaction? owned,
        IDbContextTransaction? existing,
        string? savepoint) : IPasswordHistoryTransaction
    {
        private bool finished;

        public async Task CommitAsync(CancellationToken ct)
        {
            if (finished) return;
            finished = true;
            if (owned is not null)
                await owned.CommitAsync(ct);
        }

        public async Task RollbackAsync(CancellationToken ct)
        {
            if (finished) return;
            finished = true;
            try
            {
                if (owned is not null)
                    await owned.RollbackAsync(ct);
                else if (existing is not null && savepoint is not null)
                    await existing.RollbackToSavepointAsync(savepoint, ct);
            }
            finally
            {
                db.ChangeTracker.Clear();
            }
        }

        public async ValueTask DisposeAsync()
        {
            try
            {
                if (!finished)
                    await RollbackAsync(CancellationToken.None);
            }
            finally
            {
                if (owned is not null)
                    await owned.DisposeAsync();
            }
        }
    }
}

public sealed class PasswordHistoryService
{
    public const int MaxPreviousHashes = 2;

    private readonly UserManager<ApplicationUser> users;
    private readonly IPasswordHistoryStore store;

    internal PasswordHistoryService(UserManager<ApplicationUser> users, IPasswordHistoryStore store)
    {
        this.users = users;
        this.store = store;
    }

    public async Task<PasswordUpdateOutcome> ChangePasswordAsync(
        string userId,
        string currentPassword,
        string newPassword,
        CancellationToken ct)
    {
        IPasswordHistoryTransaction tx;
        try
        {
            tx = await store.BeginUserTransactionAsync(userId, ct);
        }
        catch (PasswordHistoryLockBusyException)
        {
            return PasswordUpdateOutcome.ConflictBusy;
        }

        await using (tx)
        {
            var user = await users.FindByIdAsync(userId);
            if (user is null)
            {
                await tx.RollbackAsync(ct);
                return PasswordUpdateOutcome.UserNotFound;
            }

            await store.ReloadUserIfTrackedAsync(user, ct);

            // Verify current password BEFORE querying or disclosing anything about password history.
            var previousHash = user.PasswordHash;
            if (string.IsNullOrEmpty(previousHash) || !MatchesHash(user, previousHash, currentPassword))
            {
                await tx.RollbackAsync(ct);
                return PasswordUpdateOutcome.InvalidCredentialsOrToken;
            }

            if (await IsPasswordReusedAsync(user, previousHash, newPassword, ct))
            {
                await tx.RollbackAsync(ct);
                return PasswordUpdateOutcome.PasswordReused;
            }

            var result = await users.ChangePasswordAsync(user, currentPassword, newPassword);
            if (!result.Succeeded)
            {
                await tx.RollbackAsync(ct);
                return IsConcurrencyError(result)
                    ? PasswordUpdateOutcome.ConflictBusy
                    : PasswordUpdateOutcome.InvalidPolicyOrFailed;
            }

            await store.AppendAndPruneAsync(user.Id, previousHash, MaxPreviousHashes, ct);
            await tx.CommitAsync(ct);
            return PasswordUpdateOutcome.Succeeded;
        }
    }

    public async Task<PasswordUpdateOutcome> ResetPasswordAsync(
        string email,
        string rawResetCode,
        string newPassword,
        CancellationToken ct)
    {
        var candidate = await users.FindByEmailAsync(email.Trim());
        if (candidate is null || !candidate.EmailConfirmed)
            return PasswordUpdateOutcome.InvalidCredentialsOrToken;

        var userId = candidate.Id;
        IPasswordHistoryTransaction tx;
        try
        {
            tx = await store.BeginUserTransactionAsync(userId, ct);
        }
        catch (PasswordHistoryLockBusyException)
        {
            return PasswordUpdateOutcome.ConflictBusy;
        }

        await using (tx)
        {
            var user = await users.FindByIdAsync(userId);
            if (user is null || !user.EmailConfirmed)
            {
                await tx.RollbackAsync(ct);
                return PasswordUpdateOutcome.InvalidCredentialsOrToken;
            }

            await store.ReloadUserIfTrackedAsync(user, ct);

            // Cryptographically verify reset token BEFORE querying or disclosing anything about password history.
            var validToken = await users.VerifyUserTokenAsync(
                user,
                users.Options.Tokens.PasswordResetTokenProvider,
                UserManager<ApplicationUser>.ResetPasswordTokenPurpose,
                rawResetCode);
            if (!validToken)
            {
                await tx.RollbackAsync(ct);
                return PasswordUpdateOutcome.InvalidCredentialsOrToken;
            }

            var previousHash = user.PasswordHash;
            if (await IsPasswordReusedAsync(user, previousHash, newPassword, ct))
            {
                await tx.RollbackAsync(ct);
                return PasswordUpdateOutcome.PasswordReused;
            }

            var result = await users.ResetPasswordAsync(user, rawResetCode, newPassword);
            if (!result.Succeeded)
            {
                await tx.RollbackAsync(ct);
                return IsConcurrencyError(result)
                    ? PasswordUpdateOutcome.ConflictBusy
                    : PasswordUpdateOutcome.InvalidPolicyOrFailed;
            }

            if (!string.IsNullOrEmpty(previousHash))
                await store.AppendAndPruneAsync(user.Id, previousHash, MaxPreviousHashes, ct);

            await tx.CommitAsync(ct);
            return PasswordUpdateOutcome.Succeeded;
        }
    }

    private async Task<bool> IsPasswordReusedAsync(
        ApplicationUser user,
        string? currentHash,
        string candidatePassword,
        CancellationToken ct)
    {
        if (!string.IsNullOrEmpty(currentHash) && MatchesHash(user, currentHash, candidatePassword))
            return true;

        var previousHashes = await store.GetRecentHashesAsync(user.Id, MaxPreviousHashes, ct);
        foreach (var hash in previousHashes)
        {
            if (MatchesHash(user, hash, candidatePassword))
                return true;
        }

        return false;
    }

    private bool MatchesHash(ApplicationUser user, string storedHash, string candidatePassword) =>
        users.PasswordHasher.VerifyHashedPassword(user, storedHash, candidatePassword) is
            PasswordVerificationResult.Success or PasswordVerificationResult.SuccessRehashNeeded;

    private static bool IsConcurrencyError(IdentityResult result) =>
        result.Errors.Any(e => e.Code == nameof(IdentityErrorDescriber.ConcurrencyFailure));
}
