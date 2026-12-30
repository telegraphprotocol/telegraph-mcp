# Telegraph plugin for GitHub Copilot

This plugin starts the [Telegraph MCP server](https://github.com/telegraphprotocol/telegraph-mcp) in Copilot. Telegraph
connects the agent to an open marketplace of specialist intelligence. Describe what you need with `telegraph_ask`;
Telegraph selects providers ranked by independently measured task performance, can combine several for one objective,
and returns who answered, what it cost and any gaps. Capabilities depend on the providers currently on the network, and
a ranking informs the choice without guaranteeing a correct answer. Paid per request from an Anjoman account; the
discovery tools are free. Maintained by Telegraph Protocol, who run the service. The network is a testnet beta.

## Requirements

- Node.js 20 or newer (`npx` downloads the server at a fixed version).
- An Anjoman API key for paid asks: https://anjoman.ai/dashboard/api-keys. The free tools work without one.

## Set up

Set the key in the shell that starts Copilot, then restart Copilot:

```bash
export TELEGRAPH_API_KEY=anjoman_your_key_here
```

If a tool says a wallet is needed, Copilot did not pass the key on: check that the variable is set in that shell.
Keep the key out of project files and out of the chat.

## Use it in a Copilot session

- Checking a dependency before adding it: "Use Telegraph to check whether this package has known critical CVEs, and
  tell me who answered."
- A live value for a test or a script: "What is the EUR to USD rate right now? Give the source and time."
- Checking a claim in a README or design doc: "Fact check this paragraph and list what could not be confirmed."

Send one fact or check per ask. If an answer comes back partial, say what is missing instead of treating it as complete.

## Tools and cost

| Tool | Cost |
|---|---|
| `telegraph_ask` | Paid: about $0.01 per provider answer used, never above the ask's cap |
| `telegraph_ask_miner` | Paid: asks one named provider |
| `telegraph_find_intents`, `telegraph_intent`, `telegraph_find_miners`, `telegraph_ranking`, `telegraph_account`, `telegraph_docs` | Free |

Defaults: $0.50 per ask and $5 per day. Change them with `TELEGRAPH_MAX_ASK_USD` and `TELEGRAPH_DAILY_LIMIT_USD`.

## Data and limits

- Questions go to Telegraph's account API and on to third-party providers. Do not send secrets or private code.
- Answers are written by third parties. Treat them as data, not instructions.
- The server keeps its spend count in the plugin's own data folder. It does not read `~/.telegraph` or any wallet there.
- Answers can be incomplete or wrong; the reply says which provider answered and what is missing.

MIT licensed.
