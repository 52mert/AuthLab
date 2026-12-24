using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AuthLab.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class SessionPresence : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "SessionPresence",
                columns: table => new
                {
                    SessionId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    SeenAtUtc = table.Column<DateTimeOffset>(type: "datetimeoffset", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_SessionPresence", x => x.SessionId);
                    table.ForeignKey(
                        name: "FK_SessionPresence_AuthSessions_SessionId",
                        column: x => x.SessionId,
                        principalTable: "AuthSessions",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });
            migrationBuilder.Sql("INSERT INTO [SessionPresence] ([SessionId]) SELECT [Id] FROM [AuthSessions] WHERE [RevokedAtUtc] IS NULL AND [ExpiresAtUtc] > SYSUTCDATETIME()");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "SessionPresence");
        }
    }
}
