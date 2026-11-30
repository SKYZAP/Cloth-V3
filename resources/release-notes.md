## Your settings in ~/.cloth
- Preferences, MCP servers, saved agents and global rules now live as plain files in **~/.cloth**, like ~/.claude and ~/.cursor: `settings.json` (only what you changed), `mcp.json` (the usual `mcpServers` shape), `agents/*.md` and `rules/`. Edit them by hand and Cloth picks up the change at once. A file that can't be read keeps its last good version, and Settings › Data & about says which one.
- **~/.cloth/AGENTS.md** holds your own instructions, added to every chat.
- Secrets never go in these files: `mcp.json` points to them, and they stay encrypted in Cloth's database.
- Skills move to **~/.agents/skills**, the folder the skills CLI and other tools share, so a skill added in any of them shows up in all.
- Your current settings, agents, rules and skills move over by themselves the first time this version starts, and the old copies are kept as a backup.

## MCP page
- Servers show as cards, in **Needs you**, **Ready** and **Off**, with a search that also finds servers by their tools, and filters with counts. Prefer rows? Switch to **List**.
- Click a server to see its details in a drawer beside the cards: its state, sign in or restart, Use in chats, whether its tools ask first, every tool, and Edit or Remove.
- **Add server** opens a dialog like Add skills:
  - **MCP registry** searches the official registry of MCP servers, shows how each one runs (on the web, or with npx, uvx, Docker or dnx) and asks only for what it needs.
  - **Import** brings over servers from Claude Code, Claude Desktop, Cursor, Codex and GitHub Copilot.
  - **Add new server** takes whatever a server's README says: a command, an address, a `claude mcp add` command or a config.
- **Use Cloth from other apps** is one line at the top that opens to the setup for each app. Tool calls have their own **Activity** tab.

## Code checks
- Built-in rule checks (ast-grep) look at each change a chat makes and report only problems the change brings in. They replace the Coding rules setting.

## Also
- Import MCP servers, skills and agents from GitHub Copilot.
- The model picker lists your favourites first, as many as you like, with full model names.
