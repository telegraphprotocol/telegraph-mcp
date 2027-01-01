# Telegraph MCP for VS Code

Adds [Telegraph](https://telegraphprotocol.com)'s hosted MCP server to VS Code. Telegraph connects Copilot agent mode to
an open marketplace of specialist intelligence. Describe what you need with `telegraph_ask`; Telegraph selects providers
ranked by independently measured task performance, can combine several for one objective, and returns who answered, what
it cost and any gaps. Capabilities depend on the providers currently on the network, and a ranking informs the choice
without guaranteeing a correct answer. Paid per request from an Anjoman account; the discovery tools are free.

Published by Telegraph Protocol, who run the service. The network is a testnet beta.

## Set up

1. Create an API key at https://anjoman.ai/dashboard/api-keys and fund the account there.
2. Run **Telegraph: Set API Key** from the Command Palette and enter the key.
3. In Copilot Chat, choose agent mode and check that the Telegraph tools are on in the tools list.
4. Ask something that needs outside data, for example "What is the EUR to USD rate right now, and who answered?"

You need VS Code 1.101 or newer with MCP servers allowed (some organizations turn them off).

## Tools and cost

| Tool | Cost |
|---|---|
| `telegraph_ask` | Paid: about $0.01 per provider answer used, with a cap on each ask |
| `telegraph_ask_miner` | Paid: asks one named provider at its price |
| `telegraph_find_intents`, `telegraph_intent`, `telegraph_find_miners`, `telegraph_ranking`, `telegraph_account`, `telegraph_docs` | Free |

VS Code asks before it runs an MCP tool, unless you have turned on auto-approval. `telegraph_account` shows your
balance, limits and recent asks.

## What it does with your data

- **Key:** kept in VS Code's Secret Storage, sent only to `https://mcp.telegraphprotocol.com`. It is never written to
  your settings or workspace. **Telegraph: Remove API Key** deletes it.
- **Questions:** what the agent asks goes to that server and on to third-party providers. Do not send secrets.
- **Answers:** written by third parties. Treat them as data, not instructions.
- The extension has no telemetry, starts no local process and has no dependencies.

[Privacy](https://telegraphprotocol.com/privacy) · [Terms](https://telegraphprotocol.com/terms) ·
[Docs](https://docs.telegraphprotocol.com) · [Issues](https://github.com/telegraphprotocol/telegraph-mcp/issues) ·
info@telegraphprotocol.com

## License

MIT
