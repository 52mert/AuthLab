using AuthLab.Api.Models;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;

namespace AuthLab.Api.Data;

public class ApplicationDbContext : IdentityDbContext<ApplicationUser>
{
    public DbSet<AdminEvent> AdminEvents => Set<AdminEvent>();
    public DbSet<AuthSession> AuthSessions => Set<AuthSession>();
    public DbSet<PasswordHistory> PasswordHistory => Set<PasswordHistory>();
    public ApplicationDbContext(DbContextOptions<ApplicationDbContext> options)
        : base(options)
    {
    }

    protected override void OnModelCreating(ModelBuilder builder)
    {
        base.OnModelCreating(builder);

        var user = builder.Entity<ApplicationUser>();
        // SQL Server limits clustered keys to 900 bytes. Three nvarchar(128)
        // key components fit in 768 bytes, including the token's UserId.
        const int keyLength = 128;
        user.Property(u => u.Id).HasMaxLength(keyLength);
        builder.Entity<IdentityRole>().Property(r => r.Id).HasMaxLength(keyLength);
        // SQL Server does not allow OUTPUT without INTO on a table with enabled triggers.
        builder.Entity<IdentityUserRole<string>>().ToTable(t => t.UseSqlOutputClause(false));
        var login = builder.Entity<IdentityUserLogin<string>>();
        login.Property(l => l.LoginProvider).HasMaxLength(keyLength);
        login.Property(l => l.ProviderKey).HasMaxLength(keyLength);
        var token = builder.Entity<IdentityUserToken<string>>();
        token.Property(t => t.LoginProvider).HasMaxLength(keyLength);
        token.Property(t => t.Name).HasMaxLength(keyLength);

        user.Property(u => u.Email).IsRequired().HasMaxLength(256);
        user.Property(u => u.NormalizedEmail).IsRequired().HasMaxLength(256);
        // Identity's lookup alone cannot prevent two concurrent registrations.
        user.HasIndex(u => u.NormalizedEmail).HasDatabaseName("EmailIndex").IsUnique();

        var created = user.Property(u => u.CreatedAtUtc)
            .HasDefaultValueSql("TODATETIMEOFFSET(SYSUTCDATETIME(), '+00:00')")
            .ValueGeneratedOnAdd();
        created.Metadata.SetBeforeSaveBehavior(PropertySaveBehavior.Ignore);
        created.Metadata.SetAfterSaveBehavior(PropertySaveBehavior.Throw);

        var audit = builder.Entity<AdminEvent>();
        audit.Property(x => x.ActorId).HasMaxLength(128);
        audit.Property(x => x.TargetId).HasMaxLength(128);
        audit.Property(x => x.Action).HasMaxLength(64);
        var presence = builder.Entity<SessionPresence>();
        presence.ToTable("SessionPresence");
        presence.HasKey(p => p.SessionId);
        presence.HasOne<AuthSession>().WithOne(s => s.Presence)
            .HasForeignKey<SessionPresence>(p => p.SessionId).OnDelete(DeleteBehavior.Cascade);
        var session = builder.Entity<AuthSession>();
        session.Property(s => s.UserId).HasMaxLength(128);
        session.Property(s => s.SecurityStamp).HasMaxLength(256);
        session.Property(s => s.RefreshTokenHash).HasMaxLength(64).IsUnicode(false).IsFixedLength();
        session.Property(s => s.RevokeReason).HasMaxLength(32).IsUnicode(false);
        session.HasIndex(s => s.RefreshTokenHash).IsUnique();
        session.HasIndex(s => s.ExpiresAtUtc);
        session.Property(s => s.Version).IsRowVersion();
        session.HasOne(s => s.User).WithMany().HasForeignKey(s => s.UserId).OnDelete(DeleteBehavior.Cascade);

        var passwordHistory = builder.Entity<PasswordHistory>();
        passwordHistory.ToTable("PasswordHistory");
        passwordHistory.HasKey(h => h.Id);
        passwordHistory.Property(h => h.UserId).IsRequired().HasMaxLength(keyLength);
        passwordHistory.Property(h => h.PasswordHash).IsRequired().HasMaxLength(1024);
        passwordHistory.Property(h => h.CreatedAtUtc)
            .HasDefaultValueSql("TODATETIMEOFFSET(SYSUTCDATETIME(), '+00:00')");
        passwordHistory.HasIndex(h => new { h.UserId, h.CreatedAtUtc, h.Id })
            .HasDatabaseName("IX_PasswordHistory_UserId_CreatedAtUtc_Id")
            .IsDescending(false, true, true);
        passwordHistory.HasOne(h => h.User).WithMany()
            .HasForeignKey(h => h.UserId).OnDelete(DeleteBehavior.Cascade);
    }
}
