# VS Code Continue + Telegraph MCP

1. Make an API key on the [API keys page](https://anjoman.ai/dashboard/api-keys) and deposit into your account there. No wallet is needed.
2. Copy [`telegraph.yaml`](./telegraph.yaml) to `.continue/mcpServers/telegraph.yaml` at the top of your workspace, with your key in place of `anjoman_your_key_here`. Keep that file out of version control.
3. Switch Continue to **Agent** mode (MCP tools only work there) and ask: "What is the BTC price? Use Telegraph."

To pay from your own wallet instead, leave the `env:` block out and run `npx -y @telegraphprotocol/telegraph-protocol-mcp@latest setup` (see the main README).
