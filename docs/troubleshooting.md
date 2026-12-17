# Troubleshooting

## The client shows no Telegraph tools

Check the server starts: `npx -y @telegraphprotocol/telegraph-protocol-mcp` should print `[telegraph-mcp] v2... on <url>` to stderr and wait. A wrong `TELEGRAPH_API_KEY` (it must start with `anjoman_`), `TELEGRAPH_PRIVATE_KEY` (not 0x + 64 hex) or `TELEGRAPH_PAYMENT` stops it with a message.

## "Asking needs an Anjoman account" or "Paying needs a Telegraph wallet"

Create an API key at https://anjoman.ai/dashboard/api-keys, set it as `TELEGRAPH_API_KEY` in the server's settings (the client's MCP config), then restart the client. To pay from a wallet instead, run `npx -y @telegraphprotocol/telegraph-protocol-mcp@latest setup` in a terminal, then restart the client; a server or CI run can set `TELEGRAPH_PRIVATE_KEY`.

## Free tools fail with a network error

The node at `TELEGRAPH_URL` is unreachable from this machine. Try `curl $TELEGRAPH_URL/api/epoch`.

## `telegraph_account`, `fund` or `status` fails

In wallet mode they need the chain RPC (`TELEGRAPH_RPC_URL`). Public RPCs are sometimes down; set another Sepolia RPC. In key mode `telegraph_account` and `status` ask the Anjoman backend (`TELEGRAPH_API_URL`) instead, and `fund` does not apply.

## Ask errors

The tool result carries the node's `status`, `error`, `message` and a `hint`. The common ones are in [guides/4-troubleshooting.md](../guides/4-troubleshooting.md): 503 (no miner could take it; nothing billed from escrow), 400 `invalid_params`, 429, and 402 (escrow and wallet both short).
