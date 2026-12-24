using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AuthLab.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class RoleChangeAudit : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // CREATE TRIGGER needs its own batch inside an idempotent script.
            migrationBuilder.Sql("""
                EXEC(N'CREATE TRIGGER [dbo].[TR_AuthLab_RoleChanges]
                ON [dbo].[AspNetUserRoles] AFTER INSERT, UPDATE, DELETE
                AS
                BEGIN
                    SET NOCOUNT ON;
                    INSERT INTO [dbo].[AdminEvents] ([ActorId], [TargetId], [Action], [CreatedUtc])
                    SELECT N''db-trigger'', COALESCE(i.UserId, d.UserId),
                        CASE WHEN i.UserId IS NULL THEN N''db-remove-'' ELSE N''db-add-'' END +
                        CASE r.NormalizedName
                            WHEN N''OWNER'' THEN N''owner''
                            WHEN N''ADMIN'' THEN N''admin''
                            WHEN N''MODERATOR'' THEN N''moderator''
                            ELSE N''other'' END,
                        TODATETIMEOFFSET(SYSUTCDATETIME(), ''+00:00'')
                    FROM inserted AS i
                    FULL OUTER JOIN deleted AS d ON i.UserId = d.UserId AND i.RoleId = d.RoleId
                    LEFT JOIN [dbo].[AspNetRoles] AS r ON r.Id = COALESCE(i.RoleId, d.RoleId)
                    WHERE i.UserId IS NULL OR d.UserId IS NULL;
                END');
                """);

        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TRIGGER IF EXISTS [dbo].[TR_AuthLab_RoleChanges];");

        }
    }
}
