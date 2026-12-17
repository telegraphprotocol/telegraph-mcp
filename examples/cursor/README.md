# Cursor + Telegraph MCP

1. Make an API key on the [API keys page](https://anjoman.ai/dashboard/api-keys) and deposit into your account there. No wallet is needed.
2. Add Telegraph to Cursor, either way:
   - Run `TELEGRAPH_API_KEY=anjoman_your_key_here npx -y @telegraphprotocol/telegraph-protocol-mcp@latest setup --client cursor` (on Windows PowerShell: set `$env:TELEGRAPH_API_KEY` first, then run the `npx` part). It writes the key into `~/.cursor/mcp.json` for you.
   - Or merge [`cursor_mcp_config.json`](./cursor_mcp_config.json) into `~/.cursor/mcp.json` yourself, with your key in place of `anjoman_your_key_here`.
3. Ask Cursor's agent: "What is the BTC price? Use Telegraph." Cursor picks the config up in a few seconds, with no restart.

The key sits in the config like a password: keep that file private. To pay from your own wallet instead, leave the `env` block out and run `npx -y @telegraphprotocol/telegraph-protocol-mcp@latest setup` (see the main README).
