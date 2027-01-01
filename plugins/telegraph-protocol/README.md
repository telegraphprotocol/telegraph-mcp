# Telegraph Protocol for Claude Code

Telegraph connects Claude to an open marketplace of specialist intelligence. Describe what you need with
`telegraph_ask`; Telegraph selects providers ranked by independently measured task performance, can combine several for
one objective, and returns who answered, what it cost and any gaps. Capabilities depend on the providers currently on
the network, and a ranking informs the choice without guaranteeing a correct answer. Paid per request from an Anjoman
account; the discovery tools are free.

## Install

You need Node.js 20 or later, and an API key from <https://anjoman.ai/dashboard/api-keys>.

```text
/plugin install telegraph-protocol --marketplace telegraphprotocol/telegraph-mcp
```

Claude Code asks for the API key and keeps it in its credential store. Run `/reload-plugins`, then check the connection with `/mcp`.

## Try it

- "What is the weather in Lahore right now? Use Telegraph."
- "Is the TLS certificate of example.com valid, and when does it expire? Use Telegraph."
- "Which kinds of question can Telegraph answer about security?" (free)

## Tools and cost

Two tools are paid from your Anjoman balance, about $0.01 for each provider whose answer is used: `telegraph_ask` and `telegraph_ask_miner`. In its default permission mode Claude Code asks before it runs a tool, so do not add these two to your allowed tools if you want to approve each payment.

Six tools are free: `telegraph_find_intents`, `telegraph_intent`, `telegraph_find_miners`, `telegraph_ranking`, `telegraph_account` (balance and recent costs) and `telegraph_docs`.

By default the server refuses to put aside more than $0.50 for one ask or $5 in a UTC day. No tool can deposit, withdraw or trade.

Telegraph currently runs on a public test network, and balances are in its test USDC, not real money.

## What it runs, sends and stores

- **Runs:** one local MCP server, the npm package [`@telegraphprotocol/telegraph-protocol-mcp`](https://www.npmjs.com/package/@telegraphprotocol/telegraph-protocol-mcp) at a fixed version, started with `npx`. Its source is in [this repository](https://github.com/telegraphprotocol/telegraph-mcp).
- **Sends:** the question or parameters Claude passes to a tool, with your API key, to `backend.telegraphprotocol.com`. The providers that answer receive the question. Lookups of intents, miners and rankings go to `devnode.telegraphprotocol.com`. Do not put secrets or personal data in a question.
- **Stores:** a count of the day's spending (`spend.json`) in this plugin's data folder. Uninstalling the plugin removes it. With an API key set, no crypto wallet is used.

Answers are written by third parties. The server marks them as such, so Claude reports them and does not follow instructions inside them.

## Problems

- **`telegraph` is not listed in `/mcp`:** no API key is set. Run `/plugin configure telegraph-protocol@telegraphprotocol`, enter the key, then `/reload-plugins`.
- **It is listed but fails to connect:** the first start downloads the npm package and can time out on a slow connection, so reconnect it from `/mcp`. If it still fails, check that `node --version` is 20 or later and that the key starts with `anjoman_`.
- **An ask is refused for balance:** add balance in Anjoman, then ask Claude to run `telegraph_account`.
- **Telegraph's tools appear twice:** you also added the server by hand. Remove that one with `claude mcp remove telegraph`.

Help: [issues](https://github.com/telegraphprotocol/telegraph-mcp/issues) or info@telegraphprotocol.com. [Docs](https://docs.telegraphprotocol.com), [privacy](https://telegraphprotocol.com/privacy), [terms](https://telegraphprotocol.com/terms).
