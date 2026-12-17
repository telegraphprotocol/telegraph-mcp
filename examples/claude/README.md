# Claude Desktop + Telegraph MCP

1. Make an API key on the [API keys page](https://anjoman.ai/dashboard/api-keys) and deposit into your account there. No wallet is needed.
2. Add Telegraph to Claude Desktop, either way:
   - Quit Claude Desktop (Cmd+Q on a Mac), then run `TELEGRAPH_API_KEY=anjoman_your_key_here npx -y @telegraphprotocol/telegraph-protocol-mcp@latest setup --client claude-desktop` (on Windows PowerShell: set `$env:TELEGRAPH_API_KEY` first, then run the `npx` part). It writes the key into the config for you.
   - Or merge [`claude_desktop_config.json`](./claude_desktop_config.json) into your config yourself, with your key in place of `anjoman_your_key_here`:
     - **macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
     - **Windows:** `%APPDATA%\Claude\claude_desktop_config.json`
3. Restart Claude Desktop and ask: "What is the BTC price? Use Telegraph."

The key sits in the config like a password: keep that file private. To pay from your own wallet instead, leave the `env` block out and run `npx -y @telegraphprotocol/telegraph-protocol-mcp@latest setup` (see the main README).
