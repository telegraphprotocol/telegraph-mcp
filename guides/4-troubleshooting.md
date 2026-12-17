# Errors and fixes

## 503 could not route this question now

A miner call (`telegraph_ask_miner`) could not be routed at that moment. It was refused before payment: nothing was charged. Retry, or use `telegraph_ask`.

## 503 no_compatible_miner

No live miner can take that intent now. On `telegraph_ask_miner` it is refused before payment: nothing was charged. On `telegraph_ask` the check comes after payment and a general model answers instead (billed); this error comes back only when that model cannot answer either, and escrow bills nothing. Ask without the intent, or pick another with `telegraph_find_intents`.

## 400 invalid_params

The params don't fit the intent's schema: missing, wrong type, or not allowed. Nothing was billed. On `telegraph_ask_miner` it is refused before payment. On `telegraph_ask` it comes back for a required input the request does not state, or when the node's agent refuses a question for its inputs; params that are given but don't fit get a general model's answer instead, which is billed. `telegraph_intent` lists the params and types.

## 400 no_input_schema

That intent takes no params. Send a question only.

## 429 too many requests

Too many new questions in one minute. Wait a minute.

## 402 escrow balance too low

The escrow can't cover the ask. A `telegraph_ask` holds its whole budget (`TELEGRAPH_MAX_BUDGET_USDC`, default $0.26) while it runs, so the balance must cover that. Nothing was charged. With an API key, the user tops up their Anjoman account on the website; in wallet mode they run `npx -y @telegraphprotocol/telegraph-protocol-mcp fund` in a terminal. Then they ask again, or lower `TELEGRAPH_MAX_BUDGET_USDC`. (Only with `TELEGRAPH_PAYMENT=auto` would the server pay from the wallet by x402 instead.)

## 400 invalid request body: max_budget_usdc

The node takes a budget from one call up to the most it allows, and says the range. Nothing was charged. Set `TELEGRAPH_MAX_BUDGET_USDC` in that range, or `0` to ask one miner only.

## Over a spending limit

The ask would cost more than `TELEGRAPH_MAX_ASK_USD`, or today's asks would pass `TELEGRAPH_DAILY_LIMIT_USD`. Nothing was signed or paid. Raise the limit in the server's settings, or wait for the next UTC day.

## 402 after paying by x402 (x402 turned on)

The wallet may lack USDC, or the payment was refused. `telegraph_account` shows the wallet balance.

## 500 or 502 after payment

The miner failed. On escrow nothing is billed. An x402 payment is credited to your escrow, so it stays yours.

## Asking needs an Anjoman account (or a wallet)

The server found neither an API key nor a wallet. The user creates a key at <https://anjoman.ai/dashboard/api-keys>, sets it as `TELEGRAPH_API_KEY` in this MCP server's settings and restarts the agent app. Or, to pay from a wallet, they run `npx -y @telegraphprotocol/telegraph-protocol-mcp@latest setup` instead.
