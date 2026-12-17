# Telegraph MCP server

> **Just want your agent to use Anjoman for outside intelligence?** Install the [`anjoman` skill](skills/anjoman/SKILL.md) instead: `npx skills add telegraphprotocol/telegraph-mcp --skill anjoman`, then set `ANJOMAN_API_KEY`. No MCP server or wallet: it asks the Telegraph network with a maximum budget per call and reports the cost and receipt. This MCP server is for direct specialist access.

Gives any MCP agent (Claude Desktop, Claude Code, Cursor, Continue, Goose, OpenClaw, LangChain, ElizaOS, ...) the Telegraph network, on your own computer. Ask a question and the node's agent answers it from the best-ranked miners. Payment comes from your Telegraph escrow automatically: no keys, signatures or blockchain steps for you or your agent.

## Start in three steps

You need Node 20 or later.

**1. Set up once.** In a terminal:

```bash
npx -y @telegraphprotocol/telegraph-protocol-mcp setup
```

It checks the network and creates a wallet just for Telegraph. You can import a key instead. The wallet is saved to `~/.telegraph/wallet.json`, readable only by you. Setup then shows the address and balances, moves the USDC you choose into escrow after you confirm, and offers to add Telegraph to your agent app.

**2. Restart your agent app.**

**3. Ask it something:** "What is the BTC price? Use Telegraph." Every ask after that is paid from escrow on its own.

Top up any time with `npx -y @telegraphprotocol/telegraph-protocol-mcp fund`. Check balances with `... status`.
Take USDC back out with `... withdraw`: it requests the amount, and you run it again to collect once a ledger root covers the request.

Back up `~/.telegraph/wallet.json`. It is the only copy of the key, and the escrow balance goes with it.

## Adding it to an app by hand

No setting or key is needed: the server uses the wallet from setup. `setup` and `install <app>` write these for you where they can.

| App | How |
|---|---|
| Claude Code | `claude mcp add --scope user telegraph -- npx -y @telegraphprotocol/telegraph-protocol-mcp` |
| Claude Desktop, Cursor, any other MCP client | Add to `mcpServers`: `{"telegraph": {"command": "npx", "args": ["-y", "@telegraphprotocol/telegraph-protocol-mcp"]}}` |
| OpenClaw | `openclaw mcp add telegraph --command npx --arg=-y --arg @telegraphprotocol/telegraph-protocol-mcp` |
| Continue, Goose, LangChain, ElizaOS | Ready files in [examples/](examples/) |

## How paying works

- **The MCP server is your wallet.** It runs on your machine, loads the key from `~/.telegraph/wallet.json` (or `TELEGRAPH_PRIVATE_KEY`), and calls the node's `/engine/v1/ask` itself. When the node asks for payment, the server signs the escrow authorization with that key and sends the ask again. The agent never sees the key or the signature.
- **Escrow, always, by default.** You deposit USDC once. The escrow signature proves you asked, but it can't move funds. Asks are charged in the epoch's ledger root, and **an ask that ends in an error is never billed**. When no miner can answer an intent with params, a general model may answer, and that answer is billed; a required input the request does not state can be refused instead (400, unbilled).
- **Multi-miner asks.** `telegraph_ask` sends `max_budget_usdc` (default 260000 μUSDC, $0.26; the testnet node takes up to 5000000, $5). A question goes to the node's agent, which asks the best-ranked miners it needs within that budget and writes one answer. With an intent and params, when the first miner's answer misses part of the question, the node asks the next ranked miners for the rest within that budget. Escrow holds the budget while the ask runs; only the miners whose answers are used are billed, and the rest is released. The reply's `fulfillment` says whether the answer is complete, which miners were used, and the payments.
- **When escrow runs low,** the ask is refused with a message saying how much is left and how to top up. Nothing is charged, and the wallet is never paid from silently.
- **No double charges.** Repeating the same ask within a minute, or while it's still running, returns that answer, not a second charge.
- **Limits.** The server won't pay more than $0.50 for one ask or $5 a day. Change them with the settings below.
- **x402** (paying each ask straight from the wallet's USDC) is still there, but only if you turn it on: `TELEGRAPH_PAYMENT=auto` for escrow then x402, or `x402` for x402 only.

Details and withdrawing: [guides/2-payments.md](guides/2-payments.md).

## Settings

All optional.

| Variable | Default | What it is |
|---|---|---|
| `TELEGRAPH_PAYMENT` | `escrow` | `escrow`; `auto` (escrow, then x402); `x402` |
| `TELEGRAPH_MAX_ASK_USD` | `0.5` | The most one ask may cost. `0` means no limit. In key mode it caps what one ask may put aside, since the account sets the price |
| `TELEGRAPH_DAILY_LIMIT_USD` | `5` | The most all asks may cost in a UTC day, in both modes. `0` means no limit |
| `TELEGRAPH_MAX_BUDGET_USDC` | `260000` | `max_budget_usdc` for each `telegraph_ask`, in μUSDC, the first call included (never above `TELEGRAPH_MAX_ASK_USD`). `0` sends none: one miner, nothing recovered |
| `TELEGRAPH_HOME` | `~/.telegraph` | Where the wallet and the day's spending are kept |
| `TELEGRAPH_PRIVATE_KEY` | none | Use this key instead of the wallet file. For servers and CI. (`TELEGRAPH_EVM_PRIVATE_KEY`, the v1 name, also works.) |
| `TELEGRAPH_API_KEY` | none | An Anjoman API key (`anjoman_…`). Switches to [key mode](#using-an-api-key-instead-of-a-wallet): no wallet is used |
| `TELEGRAPH_API_URL` | `https://backend.telegraphprotocol.com` | Where the API key is used |
| `TELEGRAPH_KEY_PAYMENT` | `escrow` | Key mode, advanced (no tool input offers it): how the account pays. `escrow`; `solana` (x402 from the account's Solana address); `evm` (x402 from its EVM address, wallet-connected accounts only) |
| `TELEGRAPH_ALLOW_AGENT_DEPOSIT` | off | Also give the agent a `telegraph_deposit` tool |
| `TELEGRAPH_URL` | `https://devnode.telegraphprotocol.com` | The node (the Telegraph testnet) |
| `TELEGRAPH_RPC_URL`, `TELEGRAPH_DIAMOND`, `TELEGRAPH_CHAIN_ID` | the testnet's (diamond `0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b`) | The chain and the contract that holds escrow |

## Using an API key instead of a wallet

If you have an Anjoman account, you can skip the wallet. Create a key on the **API keys** page (`https://anjoman.ai/dashboard/api-keys`), deposit into your account there, and set it in your agent's settings:

```json
{"mcpServers": {"telegraph": {"command": "npx", "args": ["-y", "@telegraphprotocol/telegraph-protocol-mcp"], "env": {"TELEGRAPH_API_KEY": "anjoman_your_key_here"}}}}
```

No `setup` is needed. In key mode:

- `telegraph_ask` asks the node exactly as wallet mode does: a question alone goes to the node's agent, which asks the
  best-ranked live miners it needs; an intent with params goes to that intent's top live miner, and the next ones are
  asked for what it missed. Your account pays, and the ask holds its budget while it runs. A question can take up to a
  minute. (Multi-turn conversations are not available through the MCP; the Anjoman skill keeps them.)
- Every ask carries a maximum budget of its own, from `TELEGRAPH_MAX_BUDGET_USDC` capped by `TELEGRAPH_MAX_ASK_USD`
  ($0.26 by default), the same figure wallet mode sends the node, as `maxBudgetUsd`. The account keeps to the smaller
  of that and its own per-message limit, so a call can lower the cap but never raise it. Below one miner's price
  ($0.01) no budget is sent and one miner answers. A miner call takes no budget: it is one miner at one price.
- `telegraph_ask_miner` is a miner call: one miner you choose, with a question or one of its endpoints, at that miner's price.
- Both are paid by the account's balance. An unknown intent name is refused with a pointer to `telegraph_find_intents`.
- The day's spending is counted against `TELEGRAPH_DAILY_LIMIT_USD` here too: each ask puts aside what it may cost, the
  real cost replaces it when the answer arrives, and an ask that would pass the limit is refused before it is sent. An
  ask whose answer never arrived, or whose cost the account has not settled, keeps its whole hold, because the account
  may have been billed for it. `telegraph_account` shows the count under `limits`; it resets at midnight UTC.
  The count is kept by this server in `TELEGRAPH_HOME/spend.json`. Every app pointed at the same home folder (the
  default) shares it, so the limit holds per home folder; apps given different `TELEGRAPH_HOME` values each keep their
  own. Reading the count, checking it against the limit and writing it back happen under a lock file, so apps sharing a
  home folder can neither both pass the limit nor lose each other's spending. The Anjoman account itself has no daily cap.
- An identical ask within a minute gets that answer back instead of being paid for again. `telegraph_ask` also carries
  an idempotency key, so a retry of an ask that may already have been charged is refused by the account rather than
  paid twice. A miner call takes no such key, so a repeat of one whose answer never arrived is refused here instead,
  for ten minutes: use `telegraph_ask` to have it answered, or `telegraph_account` to see what the last asks cost.
- Answers, sources and warnings are written by third-party miners: each reply says so and long text is cut, so one
  answer cannot fill the model's context.
- `telegraph_account` shows the account's balance, its spending limit, today's count against the daily limit and what its last asks cost. Top up in Anjoman: this server cannot deposit.
- `telegraph_deposit` is not offered: a key cannot move funds.
- The free tools (`telegraph_find_intents`, `telegraph_intent`, `telegraph_find_miners`, `telegraph_ranking`, `telegraph_docs`) work as before.
- The wallet and `TELEGRAPH_PAYMENT` do not apply. The per-ask budget and the daily limit do, as above, and so do the account's balance and the key's own limits (30 requests a minute, an optional expiry). Revoke the key in Anjoman to cut off an agent at once.

Treat the key like a password: it can spend your balance. Keep it in an agent's settings, not in a repository.

## Tools

| Tool | Cost | What it does |
|---|---|---|
| `telegraph_ask` | ~$0.01 per miner used | Ask a question: the node's agent asks the top live miners and writes one answer. With an exact intent and params: that intent's top live miner answers, and the next ones are asked for what it missed |
| `telegraph_ask_miner` | the miner's price | Miner call: ask one miner you choose, or call one of its endpoints directly |
| `telegraph_find_intents` | free | Search the 130+ intents (kinds of question) |
| `telegraph_intent` | free | One intent's kind, params, answer fields and top miners |
| `telegraph_find_miners` | free | An intent's miners with rank, score, price and endpoints, or a word search over all miners |
| `telegraph_ranking` | free | The latest epoch's ranking, per intent |
| `telegraph_account` | free | Address, network, wallet and escrow balances, limits, spending today, and how to top up |
| `telegraph_docs` | free | Built-in guides, also served as MCP resources (`telegraph://docs/...`) |
| `telegraph_deposit` | gas | Only with `TELEGRAPH_ALLOW_AGENT_DEPOSIT`: move wallet USDC into escrow |

## Hosted (Streamable HTTP)

The same server can run for many users at once. Each request carries the user's own Anjoman API key; there is no wallet and no deposit tool, and the server never uses a key of its own.

```bash
TELEGRAPH_MCP_TRANSPORT=http PORT=3000 npx -y @telegraphprotocol/telegraph-protocol-mcp   # or: ... serve
docker build -t telegraph-mcp . && docker run -p 3000:3000 -v telegraph-data:/home/node/.telegraph telegraph-mcp serve
```

Clients connect to `POST /mcp` (or the bare host URL) with the header `Authorization: Bearer anjoman_…`, for example:

```bash
claude mcp add --transport http telegraph https://<your-host>/mcp --header "Authorization: Bearer $TELEGRAPH_API_KEY"
```

- The image speaks stdio unless started with `serve`. `GET /health` answers `{ ok, version }` (use it as the platform's health check); `GET /.well-known/mcp/server-card.json` describes the server.
- No key, or one that is not an Anjoman key: `401` with a `WWW-Authenticate` header. More than 20 new keys to check in a minute from one caller: `429`. Anjoman not answering (or rate-limiting): `503`. Bodies over 1 MB: `413`.
- Each key gets its own repeat guard, retry keys and daily count (`TELEGRAPH_DAILY_LIMIT_USD`, kept under `TELEGRAPH_HOME/keys/`), so one user never sees or pays for another's ask. Logs show a short hash of the key, never the key.
- Run one copy behind TLS, with a proxy read timeout of at least 120 seconds and no buffering of `text/event-stream`. Keys are sent on every request, so plain HTTP must never face the internet.
- On a server, put a TLS proxy in front. With Caddy the whole site file is `mcp.example.com { reverse_proxy 127.0.0.1:3000 { flush_interval -1 } }` (Caddy gets the certificate itself), and the container runs with `-p 127.0.0.1:3000:3000 -e TELEGRAPH_TRUST_PROXY=1` so only the proxy can reach it and refused keys are counted per caller (from `X-Forwarded-For`), not for the proxy as a whole. `X-Forwarded-For` is only read from loopback or private addresses (where the proxy or Docker's port mapping connects from), so a caller reaching an open port cannot pick its own address.
- When the address is fixed, add it to `server.json` as a `remotes` entry (`streamable-http`, header `Authorization`, secret) so the MCP Registry lists the hosted server next to the npm package.
- Clients that cannot set a header (claude.ai on the web, ChatGPT) need OAuth, which is not offered yet.

## Make it your agent's default

Telegraph's tools say what they are for, and `telegraph_ask` asks Claude Code to keep it loaded instead of behind tool search. Whether an agent reaches for it first is your call: add a line like this to your own `CLAUDE.md` or `AGENTS.md`:

```text
For live prices, FX, weather, web search, security checks or code review, use the Telegraph MCP tool telegraph_ask.
```

## Test funds (testnet)

The testnet runs on Ethereum Sepolia, so there's no real money. Its USDC (`0xcc194e1a843B658526D0D5C431f670028582Ae17`) is Telegraph's own test token, not Circle's: the escrow takes that one and no other, and `telegraph_account` names it. Claim it at [anjoman.ai/dashboard/faucet](https://anjoman.ai/dashboard/faucet) (sign in) and send it to your Telegraph wallet, or mint it directly (`mint(address,uint256)`, anyone can). `fund` points you there. Gas needs a little Sepolia ETH from a public faucet. Balances in the previous diamond (`0x3624…b99b`) do not carry over.

## Security

- The key lives in `~/.telegraph/wallet.json` (mode 0600), or in `TELEGRAPH_PRIVATE_KEY` if you set one. It's never in an agent's config, a tool result or a log, so the agent and its model never see it through MCP.
- Use a wallet made for this, holding only what you plan to spend. The limits cap what the agent can spend.
- By default the agent gets no tool that moves funds: deposits and withdrawals happen in your terminal, after you confirm.
- That holds for the tools. An agent that can also run shell commands (Claude Code, Cursor, Goose) can read the wallet file or run `fund` itself, so the real protection is the dedicated wallet and the limits, not the tool list.
- Run locally, the server talks over stdio and opens no port. Hosted, see [Hosted](#hosted-streamable-http).
- `fund` and `withdraw` with `--yes` need the amount spelled out. Don't give an agent `--yes`: it confirms money moves for you.

## Development

```bash
npm install && npm run build && npm test
node scripts/smoke.mjs                                       # free tools against the node
node scripts/smoke.mjs paid                                  # plus three asks (~$0.03), using the setup wallet
node scripts/smoke.mjs call telegraph_intent '{"intent":"CRYPTO_PRICE_USD"}'
npx @modelcontextprotocol/inspector dist/index.js            # browse the tools
```

Architecture: [docs/architecture.md](docs/architecture.md). Problems: [docs/troubleshooting.md](docs/troubleshooting.md).
