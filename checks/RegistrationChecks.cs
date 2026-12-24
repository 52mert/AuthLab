using AuthLab.Api.Auth;
using AuthLab.Api.Data;
using AuthLab.Api.Models;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using System.ComponentModel.DataAnnotations;

internal static class RegistrationChecks
{
    public static async Task RunAsync(IServiceProvider services, ApplicationDbContext db, UserManager<ApplicationUser> users)
    {
        await using var transaction = await db.Database.BeginTransactionAsync();
        var email = await ExerciseAsync(services, users, async normalized => await db.Users.CountAsync(u => u.NormalizedEmail == normalized));
        db.ChangeTracker.Clear();
        Require(await db.Users.AsNoTracking().AnyAsync(u => u.Email == email && u.EmailConfirmed),
            "confirmed state persisted in SQL");
        await transaction.RollbackAsync();
        db.ChangeTracker.Clear();
        Require(!await db.Users.AsNoTracking().AnyAsync(u => u.Email == email), "test account removed by rollback");
        Console.WriteLine("OK: SQL registration checks passed; transaction rolled back.");
    }
    public static async Task RunOfflineAsync()
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddDataProtection().UseEphemeralDataProtectionProvider();
        services.Configure<DataProtectionTokenProviderOptions>(options => options.TokenLifespan = TimeSpan.FromHours(1));
        services.AddIdentityCore<ApplicationUser>(options =>
        {
            options.User.RequireUniqueEmail = true;
            options.SignIn.RequireConfirmedEmail = true;
            options.Password.RequiredLength = 12;
        }).AddDefaultTokenProviders();
        services.AddScoped<MemoryUserStore>();
        services.AddScoped<IUserStore<ApplicationUser>>(sp => sp.GetRequiredService<MemoryUserStore>());
        await using var provider = services.BuildServiceProvider();
        await using var scope = provider.CreateAsyncScope();
        var store = scope.ServiceProvider.GetRequiredService<MemoryUserStore>();
        await ExerciseAsync(scope.ServiceProvider, scope.ServiceProvider.GetRequiredService<UserManager<ApplicationUser>>(),
            normalized => Task.FromResult(store.Count(normalized)));
        Console.WriteLine("OK: offline registration checks passed.");
    }

    private static async Task<string> ExerciseAsync(IServiceProvider services, UserManager<ApplicationUser> users, Func<string, Task<int>> count)
    {
        var sender = new CaptureSender();
        var controller = new AuthController(users, sender, services.GetRequiredService<ILogger<AuthController>>());
        var email = $"test-{Guid.NewGuid():N}@example.test";
        var request = new RegisterRequest { DisplayName = "Registration check", Email = email, Password = "TestPass!3064" };
        var invalid = new RegisterRequest { DisplayName = "", Email = "not-an-email", Password = "short" };
        Require(!Validator.TryValidateObject(invalid, new ValidationContext(invalid), null, true), "DTO rejects invalid input");
        Require(await controller.Register(request, default) is AcceptedResult, "register accepted");
        var user = await users.FindByEmailAsync(email) ?? throw new Exception("User not saved");
        Require(!user.EmailConfirmed && user.PasswordHash != request.Password && await users.CheckPasswordAsync(user, request.Password), "unconfirmed, hashed password saved");
        Require(sender.Code is not null && sender.Count == 1, "confirmation delivered to fake sender");
        Require(await controller.Register(request, default) is AcceptedResult && sender.Count == 1, "duplicate generic response");
        Require(await controller.Register(new RegisterRequest { DisplayName = "Duplicate", Email = email.ToUpperInvariant(), Password = request.Password }, default) is AcceptedResult && sender.Count == 1, "case-insensitive duplicate rejected");
        Require(await count(user.NormalizedEmail!) == 1, "only one user");
        Require(await controller.Register(new RegisterRequest { DisplayName = "Weak password", Email = $"weak-{Guid.NewGuid():N}@example.test", Password = "aaaaaaaaaaaa" }, default) is BadRequestObjectResult, "weak password rejected by Identity");
        Require(await controller.Confirm(new ConfirmEmailRequest { Email = email, Code = "invalid!" }) is BadRequestObjectResult, "invalid confirmation rejected");
        Require(await controller.Confirm(new ConfirmEmailRequest { Email = $"missing-{Guid.NewGuid():N}@example.test", Code = sender.Code! }) is BadRequestObjectResult, "unknown user cannot confirm");
        Require(await controller.Resend(new EmailRequest { Email = $"missing-{Guid.NewGuid():N}@example.test" }, default) is AcceptedResult && sender.Count == 1, "unknown user resend generic response");
        var lifetime = services.GetRequiredService<IOptions<DataProtectionTokenProviderOptions>>().Value;
        Require(lifetime.TokenLifespan == TimeSpan.FromHours(1), "confirmation token lifetime is one hour");
        var originalLifetime = lifetime.TokenLifespan;
        try
        {
            // Simulate elapsed lifetime without delaying the test for an hour.
            lifetime.TokenLifespan = TimeSpan.FromSeconds(-1);
            Require(await controller.Confirm(new ConfirmEmailRequest { Email = email, Code = sender.Code! }) is BadRequestObjectResult, "expired confirmation rejected");
        }
        finally { lifetime.TokenLifespan = originalLifetime; }
        sender.Fail = true;
        Require(await controller.Resend(new EmailRequest { Email = email }, default) is AcceptedResult && !await users.IsEmailConfirmedAsync(user), "delivery failure preserves unconfirmed account");
        sender.Fail = false;
        Require(await controller.Resend(new EmailRequest { Email = email }, default) is AcceptedResult && sender.Count == 2, "resend works");
        Require(await controller.Confirm(new ConfirmEmailRequest { Email = email, Code = sender.Code! }) is NoContentResult, "valid confirmation accepted");
        Require(await users.IsEmailConfirmedAsync(user), "email marked confirmed");
        var originalHash = user.PasswordHash;
        var duplicate = new RegisterRequest
        {
            DisplayName = "Different name", Email = email.ToUpperInvariant(), Password = "DifferentPass!456"
        };
        Require(await controller.Register(duplicate, default) is AcceptedResult && sender.Count == 2,
            "confirmed duplicate receives generic response without sending mail");
        var unchanged = await users.FindByEmailAsync(email);
        Require(unchanged != null && unchanged.Id == user.Id && unchanged.EmailConfirmed &&
            unchanged.DisplayName == request.DisplayName && unchanged.PasswordHash == originalHash &&
            await users.CheckPasswordAsync(unchanged, request.Password) &&
            !await users.CheckPasswordAsync(unchanged, duplicate.Password) &&
            await count(unchanged.NormalizedEmail!) == 1, "duplicate preserves one confirmed account, name and password");
        Require(await controller.Resend(new EmailRequest { Email = email }, default) is AcceptedResult && sender.Count == 2, "confirmed account does not resend");
        return email;
    }

    private static void Require(bool value, string message)
    {
        if (!value) throw new InvalidOperationException(message);
        Console.WriteLine("OK: " + message);
    }

    private sealed class CaptureSender : IVerificationEmailSender
    {
        public string? Code { get; private set; }
        public int Count { get; private set; }
        public bool Fail { get; set; }
        public Task SendAsync(string email, string code, CancellationToken cancellationToken)
        {
            if (Fail) throw new HttpRequestException("Simulated provider failure");
            Code = code;
            Count++;
            return Task.CompletedTask;
        }
    }
}
