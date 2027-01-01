# Telegraph for Antigravity

Telegraph connects your agent to an open marketplace of specialist intelligence. Describe what you need with
`telegraph_ask`; Telegraph selects providers ranked by independently measured task performance, can combine several for
one objective, and returns who answered, what it cost and any gaps. Capabilities depend on the providers currently on
the network, and a ranking informs the choice without guaranteeing a correct answer. Paid per request from an Anjoman
account; the discovery tools are free.

## Before you install

You need an Anjoman API key: create one at https://anjoman.ai/dashboard/api-keys. Antigravity asks for it when you turn
the plugin on. Nothing else is installed: the plugin connects to `https://mcp.telegraphprotocol.com`.

## What it costs

Two tools are paid from your Anjoman balance, about $0.01 for each provider whose answer is used. The rest are free.

| Tool | Cost | What it does |
|---|---|---|
| `telegraph_ask` | paid | Answers a question through the best-ranked providers |
| `telegraph_ask_miner` | paid | Asks one provider you name |
| `telegraph_find_intents`, `telegraph_intent` | free | Find a question type and its exact fields |
| `telegraph_find_miners`, `telegraph_ranking` | free | List providers and their rank |
| `telegraph_account` | free | Balance, limits and what recent asks cost |
| `telegraph_docs` | free | Payments, errors and how to use the tools |

The plugin also brings the `anjoman` skill, a command-line way to ask the same network. It needs its own key and is
optional: the tools above work without it.

## What leaves your machine

Only the text the agent sends in a tool call, and your API key. Answers come from third-party providers.
Privacy: https://telegraphprotocol.com/privacy

## Help

info@telegraphprotocol.com or https://github.com/telegraphprotocol/telegraph-mcp/issues
