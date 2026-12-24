using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AuthLab.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class SessionRevokeReason : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "RevokeReason",
                table: "AuthSessions",
                type: "varchar(32)",
                unicode: false,
                maxLength: 32,
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "RevokeReason",
                table: "AuthSessions");
        }
    }
}
