using System.Collections.Concurrent;
using System.Security.Claims;
using System.Text.Json;
using AuthLab.Api.Auth;
using AuthLab.Api.Data;
using AuthLab.Api.Models;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

internal static class PasswordHistoryChecks
{
    private const string PassA = "Alpha-History!2026";
    private const string PassB = "Bravo-History!2026";
    private const string PassC = "Charlie-History!2026";
    private const string PassD = "Delta-History!2026";
    private const string PassE = "Echo-History!2026";
    private const string WeakPass = "weak";

    public static async Task RunOfflineAsync()
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddDataProtection().UseEphemeralDataProtectionProvider();
        services.AddIdentityCore<ApplicationUser>(options =>
            {
                options.User.RequireUniqueEmail = true;
                options.SignIn.RequireConfirmedEmail = true;
                options.Password.RequiredLength = 12;
                options.Tokens.PasswordResetTokenProvider = PasswordResetTokenProvider.ProviderName;
            })
            .AddDefaultTokenProviders()
            .AddTokenProvider<PasswordResetTokenProvider>(PasswordResetTokenProvider.ProviderName);

        services.AddSingleton<MemoryUserStore>();
        services.AddScoped<IUserStore<ApplicationUser>>(sp => sp.GetRequiredService<MemoryUserStore>());
        services.AddSingleton<MemoryPasswordHistoryStore>();
        services.AddScoped<IPasswordHistoryStore>(sp => sp.GetRequiredService<MemoryPasswordHistoryStore>());
        services.AddScoped(sp => new PasswordHistoryService(
            sp.GetRequiredService<UserManager<ApplicationUser>>(),
            sp.GetRequiredService<IPasswordHistoryStore>()));

        await using var provider = services.BuildServiceProvider(validateScopes: true);
        await using var scope = provider.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        var users = sp.GetRequiredService<UserManager<ApplicationUser>>();
        var store = sp.GetRequiredService<MemoryPasswordHistoryStore>();
        var history = sp.GetRequiredService<PasswordHistoryService>();

        var user1 = await CreateConfirmedUserAsync(users, PassA);
        var user2 = await CreateConfirmedUserAsync(users, PassE);

        // 1. A -> A rejected; wrong current password rejected without querying PasswordHistory.
        store.ResetReadCounter();
        Require(await history.ChangePasswordAsync(user1.Id, "WrongCurrent!2026", PassA, default) == PasswordUpdateOutcome.InvalidCredentialsOrToken,
            "wrong current password rejected");
        Require(store.ReadCount == 0, "wrong current password does not query password history");
        Require(store.GetRows(user1.Id).Count == 0, "failed change leaves history empty");

        Require(await history.ChangePasswordAsync(user1.Id, PassA, PassA, default) == PasswordUpdateOutcome.PasswordReused,
            "A -> A rejected");
        Require(store.GetRows(user1.Id).Count == 0, "A -> A rejected without mutating history");

        // Weak password fails policy without mutating history.
        Require(await history.ChangePasswordAsync(user1.Id, PassA, WeakPass, default) == PasswordUpdateOutcome.InvalidPolicyOrFailed,
            "weak password rejected by Identity policy");
        Require(store.GetRows(user1.Id).Count == 0 && await users.CheckPasswordAsync(user1, PassA),
            "weak password failure preserves current password and history");

        // 2. A -> B succeeds; B -> A and B -> B rejected.
        Require(await history.ChangePasswordAsync(user1.Id, PassA, PassB, default) == PasswordUpdateOutcome.Succeeded,
            "A -> B accepted");
        Require(store.GetRows(user1.Id).Count == 1, "history holds 1 entry after A -> B");
        Require(await history.ChangePasswordAsync(user1.Id, PassB, PassA, default) == PasswordUpdateOutcome.PasswordReused,
            "A -> B -> A rejected");
        Require(await history.ChangePasswordAsync(user1.Id, PassB, PassB, default) == PasswordUpdateOutcome.PasswordReused,
            "B -> B rejected");

        // 3. B -> C via reset-password (shared history between change and reset).
        var resetTokenForC = await IssueResetTokenAsync(users, user1);

        // Invalid and expired reset tokens must NOT query PasswordHistory.
        store.ResetReadCounter();
        Require(await history.ResetPasswordAsync(user1.Email!, "invalid-token", PassA, default) == PasswordUpdateOutcome.InvalidCredentialsOrToken,
            "invalid reset token rejected");
        Require(store.ReadCount == 0, "invalid reset token does not query password history");

        // Valid reset token with reused password (A or B) rejected without consuming the token or altering history.
        Require(await history.ResetPasswordAsync(user1.Email!, resetTokenForC, PassA, default) == PasswordUpdateOutcome.PasswordReused,
            "reset-password enforces history from prior change-password (A rejected)");
        Require(await history.ResetPasswordAsync(user1.Email!, resetTokenForC, PassB, default) == PasswordUpdateOutcome.PasswordReused,
            "reset-password rejects current password (B rejected)");
        Require(store.GetRows(user1.Id).Count == 1, "rejected resets do not alter history");

        // Complete B -> C via reset-password.
        Require(await history.ResetPasswordAsync(user1.Email!, resetTokenForC, PassC, default) == PasswordUpdateOutcome.Succeeded,
            "B -> C accepted via reset-password");
        Require(store.GetRows(user1.Id).Count == 2, "history holds 2 entries [B, A] after B -> C");

        // Replaying the used reset token must fail without querying history.
        store.ResetReadCounter();
        Require(await history.ResetPasswordAsync(user1.Email!, resetTokenForC, PassD, default) == PasswordUpdateOutcome.InvalidCredentialsOrToken,
            "replayed reset token rejected");
        Require(store.ReadCount == 0, "replayed reset token does not query password history");

        // Expired reset token (>10 min) must fail without querying history.
        var expiringToken = await IssueResetTokenAsync(users, user1);
        var tokenOpts = sp.GetRequiredService<IOptions<PasswordResetTokenOptions>>().Value;
        tokenOpts.TokenLifespan = TimeSpan.FromSeconds(-1);
        store.ResetReadCounter();
        Require(await history.ResetPasswordAsync(user1.Email!, expiringToken, PassD, default) == PasswordUpdateOutcome.InvalidCredentialsOrToken,
            "expired reset token (>10 min) rejected");
        Require(store.ReadCount == 0, "expired reset token does not query password history");
        tokenOpts.TokenLifespan = TimeSpan.FromMinutes(10);

        // 4. With C current and history [B, A]: A, B, C all rejected.
        Require(await history.ChangePasswordAsync(user1.Id, PassC, PassA, default) == PasswordUpdateOutcome.PasswordReused,
            "A -> B -> C -> A rejected");
        Require(await history.ChangePasswordAsync(user1.Id, PassC, PassB, default) == PasswordUpdateOutcome.PasswordReused,
            "A -> B -> C -> B rejected");
        Require(await history.ChangePasswordAsync(user1.Id, PassC, PassC, default) == PasswordUpdateOutcome.PasswordReused,
            "A -> B -> C -> C rejected");

        // 5. User isolation: User 2 can freely use PassA, PassB, PassC without interference from User 1.
        Require(await history.ChangePasswordAsync(user2.Id, PassE, PassA, default) == PasswordUpdateOutcome.Succeeded,
            "different user is unaffected by User 1 history (User 2 sets A)");
        Require(store.GetRows(user2.Id).Count == 1 && store.GetRows(user1.Id).Count == 2,
            "per-user history counts remain isolated");

        // 6. C -> D succeeds; history pruned to max 2 [C, B]; A's old hash is deleted; B, C, D forbidden.
        Require(await history.ChangePasswordAsync(user1.Id, PassC, PassD, default) == PasswordUpdateOutcome.Succeeded,
            "A -> B -> C -> D accepted");
        var rowsAtD = store.GetRows(user1.Id);
        Require(rowsAtD.Count == 2, "history capped at maximum 2 rows after C -> D");
        Require(users.PasswordHasher.VerifyHashedPassword(user1, rowsAtD[0].PasswordHash, PassC) != PasswordVerificationResult.Failed &&
                users.PasswordHasher.VerifyHashedPassword(user1, rowsAtD[1].PasswordHash, PassB) != PasswordVerificationResult.Failed &&
                rowsAtD.All(r => users.PasswordHasher.VerifyHashedPassword(user1, r.PasswordHash, PassA) == PasswordVerificationResult.Failed),
            "at D, history is deterministically [C, B] and A hash is deleted");
        Require(await history.ChangePasswordAsync(user1.Id, PassD, PassB, default) == PasswordUpdateOutcome.PasswordReused &&
                await history.ChangePasswordAsync(user1.Id, PassD, PassC, default) == PasswordUpdateOutcome.PasswordReused &&
                await history.ChangePasswordAsync(user1.Id, PassD, PassD, default) == PasswordUpdateOutcome.PasswordReused,
            "while D is current, B, C and D are all rejected");

        // 7. D -> A succeeds; history becomes [D, C] and B becomes reusable again.
        Require(await history.ChangePasswordAsync(user1.Id, PassD, PassA, default) == PasswordUpdateOutcome.Succeeded,
            "A -> B -> C -> D -> A accepted");
        var rowsAtA = store.GetRows(user1.Id);
        Require(rowsAtA.Count == 2 &&
                users.PasswordHasher.VerifyHashedPassword(user1, rowsAtA[0].PasswordHash, PassD) != PasswordVerificationResult.Failed &&
                users.PasswordHasher.VerifyHashedPassword(user1, rowsAtA[1].PasswordHash, PassC) != PasswordVerificationResult.Failed &&
                rowsAtA.All(r => users.PasswordHasher.VerifyHashedPassword(user1, r.PasswordHash, PassB) == PasswordVerificationResult.Failed),
            "after D -> A, history is [D, C] and B hash is deleted");
        Require(await history.ChangePasswordAsync(user1.Id, PassA, PassB, default) == PasswordUpdateOutcome.Succeeded,
            "after D -> A, B is reusable again");

        // 8. SuccessRehashNeeded is treated as a reuse match, and automatic hash rehash is NOT a history entry.
        await VerifySuccessRehashNeededOfflineAsync();

        // 9. Mid-transaction failure rolls back BOTH AspNetUsers.PasswordHash/SecurityStamp AND PasswordHistory.
        var rollbackUser = await CreateConfirmedUserAsync(users, PassA);
        var originalHash = rollbackUser.PasswordHash!;
        var originalStamp = rollbackUser.SecurityStamp!;
        store.FailNextAppend = true;
        var threw = false;
        try
        {
            await history.ChangePasswordAsync(rollbackUser.Id, PassA, PassB, default);
        }
        catch (InvalidOperationException)
        {
            threw = true;
        }
        Require(threw, "simulated mid-transaction failure surfaced");
        Require(rollbackUser.PasswordHash == originalHash &&
                rollbackUser.SecurityStamp == originalStamp &&
                store.GetRows(rollbackUser.Id).Count == 0,
            "mid-transaction rollback restores password hash, security stamp and empty history");

        // 10. Concurrency: two simultaneous change-password calls with same current password serialize cleanly.
        var raceUser = await CreateConfirmedUserAsync(users, PassA);
        store.LockHoldDelayMs = 40;
        var raceTasks = new[]
        {
            history.ChangePasswordAsync(raceUser.Id, PassA, PassB, default),
            history.ChangePasswordAsync(raceUser.Id, PassA, PassC, default)
        };
        var raceOutcomes = await Task.WhenAll(raceTasks);
        store.LockHoldDelayMs = 0;
        Require(raceOutcomes.Count(o => o == PasswordUpdateOutcome.Succeeded) == 1 &&
                raceOutcomes.Count(o => o == PasswordUpdateOutcome.InvalidCredentialsOrToken) == 1 &&
                store.GetRows(raceUser.Id).Count == 1,
            "concurrent change-password calls serialize: 1 succeeds, 1 fails, history has exactly 1 row");

        // 11. Concurrency: two simultaneous reset-password calls with same valid token serialize cleanly.
        var resetRaceUser = await CreateConfirmedUserAsync(users, PassA);
        var sharedToken = await IssueResetTokenAsync(users, resetRaceUser);
        store.LockHoldDelayMs = 40;
        var resetRaceOutcomes = await Task.WhenAll(
            history.ResetPasswordAsync(resetRaceUser.Email!, sharedToken, PassB, default),
            history.ResetPasswordAsync(resetRaceUser.Email!, sharedToken, PassC, default));
        store.LockHoldDelayMs = 0;
        Require(resetRaceOutcomes.Count(o => o == PasswordUpdateOutcome.Succeeded) == 1 &&
                resetRaceOutcomes.Count(o => o == PasswordUpdateOutcome.InvalidCredentialsOrToken) == 1 &&
                store.GetRows(resetRaceUser.Id).Count == 1,
            "concurrent reset-password calls serialize: 1 succeeds, 1 fails, history has exactly 1 row");

        // 12. Verify SessionController HTTP responses leak neither passwords nor hashes.
        await VerifyControllerResponsesOfflineAsync(sp, users, history, user1);

        Console.WriteLine("OK: offline password history checks passed.");
    }

    public static async Task RunSqlAsync(IServiceProvider sp, ApplicationDbContext db, UserManager<ApplicationUser> users)
    {
        // Part A: Full sliding window, shared reset+change, invalid/expired token, isolation & savepoint rollback inside one transaction.
        await using (var tx = await db.Database.BeginTransactionAsync())
        {
            var history = sp.GetRequiredService<PasswordHistoryService>();
            var user1 = await CreateConfirmedUserAsync(users, PassA);
            var user2 = await CreateConfirmedUserAsync(users, PassE);

            Require(await history.ChangePasswordAsync(user1.Id, "WrongCurrent!2026", PassB, default) == PasswordUpdateOutcome.InvalidCredentialsOrToken,
                "SQL wrong current password rejected");
            Require(await history.ChangePasswordAsync(user1.Id, PassA, PassA, default) == PasswordUpdateOutcome.PasswordReused,
                "SQL A -> A rejected");
            Require(await history.ChangePasswordAsync(user1.Id, PassA, PassB, default) == PasswordUpdateOutcome.Succeeded,
                "SQL A -> B accepted");
            Require(await history.ChangePasswordAsync(user1.Id, PassB, PassA, default) == PasswordUpdateOutcome.PasswordReused,
                "SQL A -> B -> A rejected");

            // Rollbacks clear tracking. Use this context's current instance, not the original fixture.
            user1 = await db.Users.AsTracking().SingleAsync(u => u.Id == user1.Id);
            Require(users.PasswordHasher.VerifyHashedPassword(user1, user1.PasswordHash!, PassB)
                    != PasswordVerificationResult.Failed, "SQL reset uses the current user after rollback");
            var resetCode = await IssueResetTokenAsync(users, user1);
            Require(await history.ResetPasswordAsync(user1.Email!, "bad-token", PassA, default) == PasswordUpdateOutcome.InvalidCredentialsOrToken,
                "SQL invalid reset token rejected");
            Require(await history.ResetPasswordAsync(user1.Email!, resetCode, PassA, default) == PasswordUpdateOutcome.PasswordReused,
                "SQL reset rejects prior password A");
            Require(await history.ResetPasswordAsync(user1.Email!, resetCode, PassC, default) == PasswordUpdateOutcome.Succeeded,
                "SQL B -> C accepted via reset-password");
            Require(await history.ChangePasswordAsync(user1.Id, PassC, PassA, default) == PasswordUpdateOutcome.PasswordReused,
                "SQL A -> B -> C -> A rejected");

            // Different user unaffected
            Require(await history.ChangePasswordAsync(user2.Id, PassE, PassA, default) == PasswordUpdateOutcome.Succeeded,
                "SQL different user unaffected by User 1 history");

            // C -> D prunes A
            Require(await history.ChangePasswordAsync(user1.Id, PassC, PassD, default) == PasswordUpdateOutcome.Succeeded,
                "SQL A -> B -> C -> D accepted");
            var sqlRowsAtD = await db.PasswordHistory.AsNoTracking()
                .Where(h => h.UserId == user1.Id)
                .OrderByDescending(h => h.CreatedAtUtc)
                .ThenByDescending(h => h.Id)
                .ToListAsync();
            Require(sqlRowsAtD.Count == 2 &&
                    users.PasswordHasher.VerifyHashedPassword(user1, sqlRowsAtD[0].PasswordHash, PassC) != PasswordVerificationResult.Failed &&
                    users.PasswordHasher.VerifyHashedPassword(user1, sqlRowsAtD[1].PasswordHash, PassB) != PasswordVerificationResult.Failed,
                "SQL history at D has max 2 deterministic rows [C, B] and A deleted");
            Require(await history.ChangePasswordAsync(user1.Id, PassD, PassB, default) == PasswordUpdateOutcome.PasswordReused &&
                    await history.ChangePasswordAsync(user1.Id, PassD, PassC, default) == PasswordUpdateOutcome.PasswordReused &&
                    await history.ChangePasswordAsync(user1.Id, PassD, PassD, default) == PasswordUpdateOutcome.PasswordReused,
                "SQL while D current, B/C/D rejected");

            // D -> A accepted; history becomes [D, C]; B reusable
            Require(await history.ChangePasswordAsync(user1.Id, PassD, PassA, default) == PasswordUpdateOutcome.Succeeded,
                "SQL A -> B -> C -> D -> A accepted");
            var sqlRowsAtA = await db.PasswordHistory.AsNoTracking()
                .Where(h => h.UserId == user1.Id)
                .OrderByDescending(h => h.CreatedAtUtc)
                .ThenByDescending(h => h.Id)
                .ToListAsync();
            Require(sqlRowsAtA.Count == 2 &&
                    users.PasswordHasher.VerifyHashedPassword(user1, sqlRowsAtA[0].PasswordHash, PassD) != PasswordVerificationResult.Failed &&
                    users.PasswordHasher.VerifyHashedPassword(user1, sqlRowsAtA[1].PasswordHash, PassC) != PasswordVerificationResult.Failed,
                "SQL history after D -> A is [D, C]");
            Require(await history.ChangePasswordAsync(user1.Id, PassA, PassB, default) == PasswordUpdateOutcome.Succeeded,
                "SQL B reusable after D -> A");

            // Mid-transaction SQL rollback check (fault injected after ChangePasswordAsync, before commit)
            var beforeRollback = await db.Users.AsNoTracking().SingleAsync(u => u.Id == user1.Id);
            var beforeHistoryIds = await db.PasswordHistory.AsNoTracking()
                .Where(h => h.UserId == user1.Id).Select(h => h.Id).OrderBy(x => x).ToListAsync();
            var failingService = new PasswordHistoryService(users, new FailingAppendSqlStore(new SqlPasswordHistoryStore(db)));
            var sqlThrew = false;
            try
            {
                await failingService.ChangePasswordAsync(user1.Id, PassB, PassE, default);
            }
            catch (InvalidOperationException)
            {
                sqlThrew = true;
            }
            Require(sqlThrew, "SQL injected mid-transaction failure surfaced");
            var afterRollback = await db.Users.AsNoTracking().SingleAsync(u => u.Id == user1.Id);
            var afterHistoryIds = await db.PasswordHistory.AsNoTracking()
                .Where(h => h.UserId == user1.Id).Select(h => h.Id).OrderBy(x => x).ToListAsync();
            Require(afterRollback.PasswordHash == beforeRollback.PasswordHash &&
                    afterRollback.SecurityStamp == beforeRollback.SecurityStamp &&
                    afterHistoryIds.SequenceEqual(beforeHistoryIds),
                "SQL savepoint rollback restores AspNetUsers and PasswordHistory atomically");

            // Cascade delete check
            var user1Id = user1.Id;
            var user2Id = user2.Id;
            await db.Users.Where(u => u.Id == user1Id).ExecuteDeleteAsync();
            Require(!await db.PasswordHistory.AsNoTracking().AnyAsync(h => h.UserId == user1Id),
                "SQL FK cascade delete removes PasswordHistory rows with user");

            await tx.RollbackAsync();
            db.ChangeTracker.Clear();
            Require(!await db.Users.AnyAsync(u => u.Id == user1Id || u.Id == user2Id) &&
                    !await db.PasswordHistory.AnyAsync(h => h.UserId == user1Id || h.UserId == user2Id),
                "SQL password history test records rolled back cleanly");
        }

        // Part B: Real 2-connection SQL sp_getapplock concurrency check (creates isolated temp user and deletes it in finally).
        var rootSp = sp.GetRequiredService<IServiceScopeFactory>();
        string? raceUserId = null;
        try
        {
            await using (var setupScope = rootSp.CreateAsyncScope())
            {
                var setupUsers = setupScope.ServiceProvider.GetRequiredService<UserManager<ApplicationUser>>();
                var temp = await CreateConfirmedUserAsync(setupUsers, PassA);
                raceUserId = temp.Id;
            }

            async Task<PasswordUpdateOutcome> RunInScope(string nextPass)
            {
                await using var callScope = rootSp.CreateAsyncScope();
                var svc = callScope.ServiceProvider.GetRequiredService<PasswordHistoryService>();
                return await svc.ChangePasswordAsync(raceUserId!, PassA, nextPass, default);
            }

            var outcomes = await Task.WhenAll(RunInScope(PassB), RunInScope(PassC));
            Require(outcomes.Count(o => o == PasswordUpdateOutcome.Succeeded) == 1 &&
                    outcomes.Count(o => o is PasswordUpdateOutcome.InvalidCredentialsOrToken or PasswordUpdateOutcome.ConflictBusy) == 1,
                "SQL 2-connection sp_getapplock serializes concurrent password changes (1 succeeds, 1 rejected)");

            await using var verifyScope = rootSp.CreateAsyncScope();
            var verifyDb = verifyScope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var histCount = await verifyDb.PasswordHistory.AsNoTracking().CountAsync(h => h.UserId == raceUserId);
            Require(histCount == 1, "SQL concurrent change leaves exactly 1 PasswordHistory entry");
        }
        finally
        {
            if (raceUserId is not null)
            {
                await using var cleanScope = rootSp.CreateAsyncScope();
                var cleanDb = cleanScope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
                await cleanDb.Users.Where(u => u.Id == raceUserId).ExecuteDeleteAsync();
                Require(!await cleanDb.Users.AsNoTracking().AnyAsync(u => u.Id == raceUserId) &&
                        !await cleanDb.PasswordHistory.AsNoTracking().AnyAsync(h => h.UserId == raceUserId),
                    "SQL concurrency temp test user cleaned up");
            }
        }

        Console.WriteLine("OK: SQL password history checks passed.");
    }

    private static async Task VerifySuccessRehashNeededOfflineAsync()
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddDataProtection().UseEphemeralDataProtectionProvider();
        services.AddSingleton<IPasswordHasher<ApplicationUser>, LegacyRehashPasswordHasher>();
        services.AddIdentityCore<ApplicationUser>(options =>
            {
                options.User.RequireUniqueEmail = true;
                options.SignIn.RequireConfirmedEmail = true;
                options.Password.RequiredLength = 12;
            })
            .AddDefaultTokenProviders();
        services.AddSingleton<MemoryUserStore>();
        services.AddScoped<IUserStore<ApplicationUser>>(sp => sp.GetRequiredService<MemoryUserStore>());
        services.AddSingleton<MemoryPasswordHistoryStore>();
        services.AddScoped<IPasswordHistoryStore>(sp => sp.GetRequiredService<MemoryPasswordHistoryStore>());
        services.AddScoped(sp => new PasswordHistoryService(
            sp.GetRequiredService<UserManager<ApplicationUser>>(),
            sp.GetRequiredService<IPasswordHistoryStore>()));

        await using var provider = services.BuildServiceProvider(validateScopes: true);
        await using var scope = provider.CreateAsyncScope();
        var users = scope.ServiceProvider.GetRequiredService<UserManager<ApplicationUser>>();
        var store = scope.ServiceProvider.GetRequiredService<MemoryPasswordHistoryStore>();
        var history = scope.ServiceProvider.GetRequiredService<PasswordHistoryService>();
        var hasher = (LegacyRehashPasswordHasher)users.PasswordHasher;

        var user = await CreateConfirmedUserAsync(users, PassA);
        // Simulate a legacy hash that yields PasswordVerificationResult.SuccessRehashNeeded.
        user.PasswordHash = hasher.HashLegacy(user, PassA);
        await users.UpdateAsync(user);

        Require(users.PasswordHasher.VerifyHashedPassword(user, user.PasswordHash!, PassA) == PasswordVerificationResult.SuccessRehashNeeded,
            "legacy hash yields SuccessRehashNeeded");
        // 1) A -> A must still be rejected when current hash yields SuccessRehashNeeded.
        Require(await history.ChangePasswordAsync(user.Id, PassA, PassA, default) == PasswordUpdateOutcome.PasswordReused,
            "SuccessRehashNeeded on current hash still blocks A -> A reuse");
        // 2) Automatic Identity rehash (e.g. on sign-in) must NOT create a PasswordHistory entry.
        user.PasswordHash = users.PasswordHasher.HashPassword(user, PassA);
        await users.UpdateAsync(user);
        Require(store.GetRows(user.Id).Count == 0,
            "automatic Identity hash upgrade does not count as a password change in history");
        // 3) Legacy hash stored inside PasswordHistory yielding SuccessRehashNeeded must also block reuse.
        user.PasswordHash = hasher.HashLegacy(user, PassA);
        await users.UpdateAsync(user);
        Require(await history.ChangePasswordAsync(user.Id, PassA, PassB, default) == PasswordUpdateOutcome.Succeeded,
            "A (legacy) -> B succeeds and archives legacy hash");
        Require(await history.ChangePasswordAsync(user.Id, PassB, PassA, default) == PasswordUpdateOutcome.PasswordReused,
            "SuccessRehashNeeded on archived PasswordHistory hash blocks B -> A reuse");
    }

    private static async Task VerifyControllerResponsesOfflineAsync(
        IServiceProvider sp,
        UserManager<ApplicationUser> users,
        PasswordHistoryService history,
        ApplicationUser user)
    {
        // Note: At this point user's current password is PassB, history is [PassA, PassD].
        var http = new DefaultHttpContext
        {
            RequestServices = sp,
            User = new ClaimsPrincipal(new ClaimsIdentity(new[]
            {
                new Claim(ClaimTypes.NameIdentifier, user.Id)
            }, SessionTokens.Scheme))
        };
        var controller = new SessionController(
            users,
            null!,
            null!,
            new Phase3Checks.ResetCapture(),
            sp.GetRequiredService<ILogger<SessionController>>(),
            history)
        {
            ControllerContext = new ControllerContext { HttpContext = http }
        };

        var reusedChange = await controller.Change(new ChangePasswordRequest
        {
            CurrentPassword = PassB,
            NewPassword = PassA
        }, default);
        var reusedJson = JsonSerializer.Serialize((reusedChange as BadRequestObjectResult)?.Value);
        Require(reusedChange is BadRequestObjectResult &&
                reusedJson.Contains("PasswordReused") &&
                !reusedJson.Contains(PassA) &&
                !reusedJson.Contains(user.PasswordHash ?? "NONE"),
            "change-password returns 400 PasswordReused without leaking password or hash");

        var resetCode = EmailCode.Encode(await IssueResetTokenAsync(users, user));
        var reusedReset = await controller.Reset(new ResetPasswordRequest
        {
            Email = user.Email!,
            Code = resetCode,
            NewPassword = PassA
        }, default);
        var reusedResetJson = JsonSerializer.Serialize((reusedReset as BadRequestObjectResult)?.Value);
        Require(reusedReset is BadRequestObjectResult &&
                reusedResetJson.Contains("PasswordReused") &&
                !reusedResetJson.Contains(PassA) &&
                !reusedResetJson.Contains(user.PasswordHash ?? "NONE"),
            "reset-password returns 400 PasswordReused without leaking password or hash");
    }

    private static async Task<ApplicationUser> CreateConfirmedUserAsync(UserManager<ApplicationUser> users, string password)
    {
        var email = $"ph-{Guid.NewGuid():N}@example.test";
        var user = new ApplicationUser { DisplayName = "History Test", Email = email, UserName = email };
        Require((await users.CreateAsync(user, password)).Succeeded, "isolated password history test user created");
        var confirmToken = await users.GenerateEmailConfirmationTokenAsync(user);
        Require((await users.ConfirmEmailAsync(user, confirmToken)).Succeeded, "isolated test user email confirmed");
        return user;
    }

    private static async Task<string> IssueResetTokenAsync(UserManager<ApplicationUser> users, ApplicationUser user)
    {
        user.PasswordResetVersion = Guid.NewGuid().ToString("N");
        Require((await users.UpdateAsync(user)).Succeeded, "reset version updated");
        return await users.GeneratePasswordResetTokenAsync(user);
    }

    private static void Require(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException(message);
        Console.WriteLine("OK: " + message);
    }

    private sealed class LegacyRehashPasswordHasher : IPasswordHasher<ApplicationUser>
    {
        private const string LegacyPrefix = "LEGACY::";
        private readonly PasswordHasher<ApplicationUser> inner = new();

        public string HashLegacy(ApplicationUser user, string password) =>
            LegacyPrefix + inner.HashPassword(user, password);

        public string HashPassword(ApplicationUser user, string password) =>
            inner.HashPassword(user, password);

        public PasswordVerificationResult VerifyHashedPassword(ApplicationUser user, string hashedPassword, string providedPassword)
        {
            if (hashedPassword.StartsWith(LegacyPrefix, StringComparison.Ordinal))
            {
                var result = inner.VerifyHashedPassword(user, hashedPassword[LegacyPrefix.Length..], providedPassword);
                return result == PasswordVerificationResult.Failed
                    ? PasswordVerificationResult.Failed
                    : PasswordVerificationResult.SuccessRehashNeeded;
            }
            return inner.VerifyHashedPassword(user, hashedPassword, providedPassword);
        }
    }

    private sealed class FailingAppendSqlStore(IPasswordHistoryStore inner) : IPasswordHistoryStore
    {
        public Task<IPasswordHistoryTransaction> BeginUserTransactionAsync(string userId, CancellationToken ct) =>
            inner.BeginUserTransactionAsync(userId, ct);
        public Task ReloadUserIfTrackedAsync(ApplicationUser user, CancellationToken ct) =>
            inner.ReloadUserIfTrackedAsync(user, ct);
        public Task<IReadOnlyList<string>> GetRecentHashesAsync(string userId, int maxCount, CancellationToken ct) =>
            inner.GetRecentHashesAsync(userId, maxCount, ct);
        public Task AppendAndPruneAsync(string userId, string previousPasswordHash, int maxRetained, CancellationToken ct) =>
            throw new InvalidOperationException("Simulated SQL append failure for rollback verification.");
    }

    internal sealed class MemoryPasswordHistoryStore(MemoryUserStore userStore) : IPasswordHistoryStore
    {
        private long nextId;
        private readonly ConcurrentDictionary<string, SemaphoreSlim> userLocks = new();
        private readonly Dictionary<string, List<PasswordHistory>> rowsByUser = new();
        private readonly object sync = new();

        public int ReadCount { get; private set; }
        public bool FailNextAppend { get; set; }
        public int LockHoldDelayMs { get; set; }

        public void ResetReadCounter() => ReadCount = 0;

        public IReadOnlyList<PasswordHistory> GetRows(string userId)
        {
            lock (sync)
            {
                if (!rowsByUser.TryGetValue(userId, out var list)) return Array.Empty<PasswordHistory>();
                return list.OrderByDescending(x => x.CreatedAtUtc).ThenByDescending(x => x.Id).ToList();
            }
        }

        public async Task<IPasswordHistoryTransaction> BeginUserTransactionAsync(string userId, CancellationToken ct)
        {
            var gate = userLocks.GetOrAdd(userId, _ => new SemaphoreSlim(1, 1));
            await gate.WaitAsync(ct);
            if (LockHoldDelayMs > 0)
                await Task.Delay(LockHoldDelayMs, ct);

            var user = await userStore.FindByIdAsync(userId, ct);
            (ApplicationUser User, string? Hash, string? Stamp, string? Concurrency, string? ResetVersion)? userSnapshot =
                user is null
                    ? null
                    : (user, user.PasswordHash, user.SecurityStamp, user.ConcurrencyStamp, user.PasswordResetVersion);

            List<PasswordHistory> historySnapshot;
            lock (sync)
            {
                historySnapshot = rowsByUser.TryGetValue(userId, out var existing)
                    ? existing.Select(x => new PasswordHistory
                    {
                        Id = x.Id,
                        UserId = x.UserId,
                        PasswordHash = x.PasswordHash,
                        CreatedAtUtc = x.CreatedAtUtc
                    }).ToList()
                    : [];
            }

            return new MemoryTx(this, userId, gate, userSnapshot, historySnapshot);
        }

        public Task ReloadUserIfTrackedAsync(ApplicationUser user, CancellationToken ct) => Task.CompletedTask;

        public Task<IReadOnlyList<string>> GetRecentHashesAsync(string userId, int maxCount, CancellationToken ct)
        {
            ReadCount++;
            IReadOnlyList<string> result = GetRows(userId).Take(maxCount).Select(x => x.PasswordHash).ToList();
            return Task.FromResult(result);
        }

        public Task AppendAndPruneAsync(string userId, string previousPasswordHash, int maxRetained, CancellationToken ct)
        {
            if (FailNextAppend)
            {
                FailNextAppend = false;
                throw new InvalidOperationException("Simulated offline append failure for rollback test.");
            }

            lock (sync)
            {
                if (!rowsByUser.TryGetValue(userId, out var list))
                {
                    list = [];
                    rowsByUser[userId] = list;
                }
                list.Add(new PasswordHistory
                {
                    Id = Interlocked.Increment(ref nextId),
                    UserId = userId,
                    PasswordHash = previousPasswordHash,
                    CreatedAtUtc = DateTimeOffset.UtcNow
                });
                var keep = list.OrderByDescending(x => x.CreatedAtUtc).ThenByDescending(x => x.Id).Take(maxRetained).ToList();
                list.Clear();
                list.AddRange(keep);
            }

            return Task.CompletedTask;
        }

        private void RestoreSnapshot(
            string userId,
            (ApplicationUser User, string? Hash, string? Stamp, string? Concurrency, string? ResetVersion)? userSnapshot,
            List<PasswordHistory> historySnapshot)
        {
            if (userSnapshot is { } s)
            {
                s.User.PasswordHash = s.Hash;
                s.User.SecurityStamp = s.Stamp;
                s.User.ConcurrencyStamp = s.Concurrency;
                s.User.PasswordResetVersion = s.ResetVersion;
            }
            lock (sync)
            {
                rowsByUser[userId] = historySnapshot;
            }
        }

        private sealed class MemoryTx(
            MemoryPasswordHistoryStore owner,
            string userId,
            SemaphoreSlim gate,
            (ApplicationUser User, string? Hash, string? Stamp, string? Concurrency, string? ResetVersion)? userSnapshot,
            List<PasswordHistory> historySnapshot) : IPasswordHistoryTransaction
        {
            private bool finished;
            private bool released;

            public Task CommitAsync(CancellationToken ct)
            {
                finished = true;
                return Task.CompletedTask;
            }

            public Task RollbackAsync(CancellationToken ct)
            {
                if (!finished)
                {
                    finished = true;
                    owner.RestoreSnapshot(userId, userSnapshot, historySnapshot);
                }
                return Task.CompletedTask;
            }

            public ValueTask DisposeAsync()
            {
                try
                {
                    if (!finished)
                    {
                        finished = true;
                        owner.RestoreSnapshot(userId, userSnapshot, historySnapshot);
                    }
                }
                finally
                {
                    if (!released)
                    {
                        released = true;
                        gate.Release();
                    }
                }
                return ValueTask.CompletedTask;
            }
        }
    }
}
