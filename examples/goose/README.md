# Goose + Telegraph MCP

1. Make an API key on the [API keys page](https://anjoman.ai/dashboard/api-keys) and deposit into your account there. No wallet is needed.
2. Add the `telegraph` entry from [`config.yaml`](./config.yaml) under `extensions:` in `~/.config/goose/config.yaml`, with your key in place of `anjoman_your_key_here`. Don't replace the file: it holds your other settings.
3. Start a new Goose session and ask: "What is the BTC price? Use Telegraph."

The key sits in the config like a password: keep that file private. To pay from your own wallet instead, leave the `envs:` block out and run `npx -y @telegraphprotocol/telegraph-protocol-mcp@latest setup` (see the main README).
