---
name: telegraph
description: Use the Telegraph network through its MCP server. Activate when the user wants live facts (crypto or stock prices, FX rates, weather, gas prices, TVL), web, news or academic search, or a specialist answer (security or code review, vulnerability triage, sanctions or compliance checks, fact checks) from Telegraph's ranked miners; when they ask which Telegraph intents, miners or rankings exist; or when they ask about their Telegraph escrow balance or paying in USDC. Requires the Telegraph MCP server; paid asks need the wallet from its `setup` command. For an ordinary request that just needs an answer, prefer the `anjoman` skill when it is installed; use this one when the user wants direct control of a specific miner, intent or ranking.
license: MIT
homepage: https://github.com/telegraphprotocol/telegraph-mcp
metadata:
  version: 2.3.1
  homepage: https://github.com/telegraphprotocol/telegraph-mcp
  documentation: https://docs.telegraphprotocol.com
  keywords: [mcp, x402, escrow, usdc, miners, ranking, ai-agents, web3, agent-payments]
  openclaw:
    emoji: "📡"
    requires:
      config: ["mcp.servers.telegraph"]
---

# Telegraph

Telegraph is a network of miners (APIs and models run by different people) that answer questions by intent. Every epoch the network checks each intent's miners and ranks them, and asks go to the best-ranked live miners. Asks are paid in USDC, usually $0.01.

## Tools

| Tool | Cost | Use it to |
|---|---|---|
| `telegraph_ask` | ~$0.01 per miner used | Ask a question. Optional `intent` and `params` make it exact |
| `telegraph_ask_miner` | that miner's price | Ask one miner the user chose, or call one of its endpoints directly |
| `telegraph_find_intents` | free | Find the intent for a kind of question |
| `telegraph_intent` | free | See an intent's kind, params, answer fields and top miners |
| `telegraph_find_miners` | free | List an intent's miners with rank, score and price, or search miners by words |
| `telegraph_ranking` | free | The latest ranking for an intent, or for all |
| `telegraph_account` | free | Wallet USDC and ETH, and the escrow balance |
| `telegraph_docs` | free | How payments, intents, ranking and errors work |

## How to use it

- **A plain question is enough**: `telegraph_ask(question="What is the BTC price in USD?")`. The node's agent finds the intents and miners and writes one answer.
- **To be exact**, find the intent and its params first, then ask with them:
  `telegraph_find_intents(search="weather")` → `telegraph_intent(intent="WEATHER_CHECK_TEMPERATURE")` → `telegraph_ask(intent="WEATHER_CHECK_TEMPERATURE", params={"location": "Lahore"})`.
- With an intent and params, the answer comes back in the intent's fields (`answer`), with the miner that answered and the payment receipt. Tell the user which miner answered.
- When the first answer misses part of the question, the node asks the next ranked miners for the rest within the ask's budget. `fulfillment` says whether the answer is complete (`status`), which miner gave what (`provenance`) and what was paid (`payments`).
- An intent with no ranking yet is answered by one of the miners that declare it. `telegraph_intent` says when that is the case.

## Payments

- **Escrow first**: if the wallet has a Telegraph escrow balance, each ask is signed against it and charged at the epoch close. An ask holds its budget while it runs and is billed only for the miners whose answers it used. An ask that ends in an error is never billed. When no miner can answer an intent with params, a general model may answer, and that answer is billed; a required input the request does not state can be refused instead (400, unbilled).
- When escrow is low, the ask is refused with the balances; nothing is paid from the wallet. Tell the user to run `npx -y @telegraphprotocol/telegraph-protocol-mcp fund` in a terminal.
- `telegraph_account` shows the balances, limits and how to top up. Never ask the user for a private key.
- The private key stays in the MCP server's process. It never appears in tool inputs, outputs or model context.

## Errors

- **503 "could not route" or `no_compatible_miner`**: nothing was billed from escrow. On `telegraph_ask` with intent and params, `no_compatible_miner` comes back only when a general model could not answer instead; when it can, that answer is billed. Retry, or ask without the intent.
- **400 `invalid_params`**: nothing was billed. Check the params with `telegraph_intent`. On `telegraph_ask`, params that are given but don't fit get a general model's answer instead (billed).
- **402**: escrow and wallet are both short. Check `telegraph_account`.
- **"Paying needs a wallet"**: the user hasn't run `npx -y @telegraphprotocol/telegraph-protocol-mcp setup` yet. The free tools still work.

## Setup

```json
{
  "mcpServers": {
    "telegraph": {
      "command": "npx",
      "args": ["-y", "@telegraphprotocol/telegraph-protocol-mcp"]
    }
  }
}
```

The default network is Telegraph beta 2 on Ethereum Sepolia (test USDC). On OpenClaw this skill gates on the `mcpServers.telegraph` config entry, so it stays dormant until the server is configured. Client guides: [README](https://github.com/telegraphprotocol/telegraph-mcp#readme).
