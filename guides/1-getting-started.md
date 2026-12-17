# Getting started

Telegraph answers questions through a network of miners: APIs and models run by different people, each serving some intents (kinds of question). The network checks the miners every epoch and ranks them, and asks go to the best-ranked live miners for each intent.

## Setup

The free tools work with no setup at all. To ask questions, the user needs an Anjoman API key. No wallet is needed:

1. They create a key at <https://anjoman.ai/dashboard/api-keys> (it starts with `anjoman_`) and deposit into their account there.
2. They set it as `TELEGRAPH_API_KEY` in this MCP server's settings, in their agent app's config, and restart the app. The **Add Telegraph** button on <https://anjoman.ai/dashboard/integrations> does this in one click for Claude Desktop, Cursor, VS Code, Goose and Hermes. In a terminal with the key set, `npx -y @telegraphprotocol/telegraph-protocol-mcp@latest setup --client claude-desktop` (or `cursor`, or `claude-code`) does it too and writes the key into the app's config.

Paying from their own wallet is the other way: with no `TELEGRAPH_API_KEY` set, the user runs `npx -y @telegraphprotocol/telegraph-protocol-mcp@latest setup` once in a terminal. It creates (or imports) a wallet just for Telegraph, funds its escrow after they confirm, and adds the server to their agent app.

Optional settings:

- `TELEGRAPH_URL`: the node to use. Default: the Telegraph testnet, `https://devnode.telegraphprotocol.com`.
- `TELEGRAPH_PAYMENT`: wallet mode only: `escrow` (default), `auto` (escrow, then x402) or `x402`.
- `TELEGRAPH_MAX_ASK_USD`, `TELEGRAPH_DAILY_LIMIT_USD`: spending limits (default $0.50 per ask, $5 a day).
- `TELEGRAPH_MAX_BUDGET_USDC`: the `max_budget_usdc` each `telegraph_ask` sends, in μUSDC (default 260000, $0.26). `0` asks one miner only.
- `TELEGRAPH_RPC_URL`, `TELEGRAPH_DIAMOND`, `TELEGRAPH_CHAIN_ID`: the chain behind the node. The defaults match the testnet (diamond `0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b`).

## The network today

The testnet runs on Ethereum Sepolia, a test network, so it costs no real money. Its USDC is Telegraph's own test token at `0xcc194e1a843B658526D0D5C431f670028582Ae17`, not Circle's: escrow takes that one and no other, and `telegraph_account` names it.

Claim it at <https://anjoman.ai/dashboard/faucet> (sign in). With an API key, deposit it into your Anjoman account. In wallet mode, send it to your Telegraph wallet, or mint it directly (`mint(address,uint256)`, anyone can); the `fund` command points you there, and its transactions need a little Sepolia ETH for gas, which public Sepolia faucets give out. Balances in the previous diamond do not carry over.

## First steps

1. `telegraph_find_intents` with a few words, for example "weather" or "bitcoin price".
2. `telegraph_intent` on the one you want: the params it takes and the fields the answer has.
3. `telegraph_ask` with a question, or with the intent and its params.
4. `telegraph_account` shows the balances and how to top up. With an API key the user tops up on the Anjoman website; in wallet mode with `npx -y @telegraphprotocol/telegraph-protocol-mcp fund`.

## Tools

- `telegraph_ask`: ask a question, and the node's agent asks the best-ranked miners and writes one answer; or ask an intent with params, and its best-ranked miner answers, with the next ones asked for what it missed. Paid.
- `telegraph_ask_miner`: a miner call, to one miner you choose. Paid.
- `telegraph_find_intents`, `telegraph_intent`: what can be asked, and how. Free.
- `telegraph_find_miners`, `telegraph_ranking`: who answers, and how well they rank. Free.
- `telegraph_account`: balances, limits and how to top up. (`telegraph_deposit` only in wallet mode, with `TELEGRAPH_ALLOW_AGENT_DEPOSIT`.)
- `telegraph_docs`: these guides.
