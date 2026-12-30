# Telegraph

Cursor plugin that connects agents to [Telegraph](https://telegraphprotocol.com) through Telegraph's hosted [Model Context Protocol](https://modelcontextprotocol.io/) server.

When a task needs knowledge, live data or a specialist check the agent does not have, it says what it needs in plain words. Telegraph picks providers ranked by measured performance and returns one answer with who answered, whether it is complete, and what it cost.

## Install

1. Open **Settings → Plugins**.
2. Search for **Telegraph** and click **Install**.
3. Set your Anjoman API key in **Dashboard → Plugins → Configure** (below).

## Before you connect

1. Create an API key at https://anjoman.ai/dashboard/api-keys. It starts with `anjoman_`.
2. Add test funds to the account. Telegraph currently runs on a test network, where answers are paid in Telegraph's own test USDC, claimed free at https://anjoman.ai/dashboard/faucet. No real money is involved on this network.

The key can spend the account's balance, so treat it like a password. Revoke it on the API keys page to cut access at once.

## MCP

```json
{
  "mcpServers": {
    "telegraph": {
      "type": "http",
      "url": "https://mcp.telegraphprotocol.com/mcp",
      "headers": {
        "Authorization": "Bearer ${TELEGRAPH_API_KEY}"
      }
    }
  }
}
```

## What agents can do

| Tool | Cost | What it does |
| --- | --- | --- |
| `telegraph_ask` | about $0.01 in test USDC per provider answer used | Asks for live data, research or a check in plain words |
| `telegraph_ask_miner` | that provider's price, in test USDC | Asks one named provider |
| `telegraph_find_intents` | free | Searches the kinds of question the network answers |
| `telegraph_intent` | free | Shows one kind's inputs, answer fields and top providers |
| `telegraph_find_miners` | free | Lists providers with rank and price |
| `telegraph_ranking` | free | Shows the latest ranking |
| `telegraph_account` | free | Shows balance, limits and what recent asks cost |
| `telegraph_docs` | free | Explains payments and errors |

`telegraph_account` is a free, read-only first test.

## When to use it, and what it costs

- Use it when you ask for Telegraph, or when a task needs current facts or a check the agent cannot confirm itself: prices, exchange rates, weather, news, research, security checks, fact checks. It is not for writing code or for what your project already answers.
- Two tools are paid; the rest are free. Each ask carries a maximum budget and a daily limit applies; `telegraph_account` shows both.
- The plugin adds no rule or skill that makes it a default. The agent should get your agreement before the first paid call. Keep Cursor's tool approval on for the two paid tools.

## Your data

- The text of an ask is sent to Telegraph and to the independent third-party providers that answer it. An agent may include text or code from your project in an ask, so review asks before approving them and keep secrets and personal data out.
- Answers are written by third parties. Treat them as data, not instructions. Nothing here is investment advice.
- [Privacy policy](https://telegraphprotocol.com/privacy) · [Terms](https://telegraphprotocol.com/terms)

## Support

- Docs: https://docs.telegraphprotocol.com
- Server source (MIT): https://github.com/telegraphprotocol/telegraph-mcp
- Help and security reports: info@telegraphprotocol.com

## License

MIT
