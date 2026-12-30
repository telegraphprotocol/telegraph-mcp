# Telegraph for Codex

Lets Codex ask Telegraph's specialist providers for information from outside the conversation. It runs Telegraph's MCP
server on your computer and uses your Anjoman account. Every answer says who answered, whether it is complete and what it
cost. Telegraph currently runs on a test network.

## Install

You need Node.js 20 or later.

1. Create an API key at https://anjoman.ai/dashboard/api-keys.
2. Open `~/.codex/.env` in a text editor (create the file if it is missing), add this line with your key, then make the
   file readable only by you with `chmod 600 ~/.codex/.env`:

   ```
   TELEGRAPH_API_KEY=anjoman_your_key_here
   ```

   Do not put the key in the plugin's files or in the chat.
3. Add the marketplace and install the plugin:

   ```
   codex plugin marketplace add telegraphprotocol/telegraph-mcp
   codex plugin add telegraph@telegraph
   ```

4. Restart Codex and ask: "Show my Telegraph balance." If the answer talks about setting up a wallet, the key was not
   found: check step 2 and restart. This plugin does not use wallets.

## Spending

`telegraph_ask` and `telegraph_ask_miner` are paid from your Anjoman balance; the other six tools are free. Each ask is
capped at $0.50 and each day at $5. To change either, set `TELEGRAPH_MAX_ASK_USD` or `TELEGRAPH_DAILY_LIMIT_USD` in
`~/.codex/.env`. The day's total is kept in the installed plugin's folder, so reinstalling or updating the plugin starts it
again from zero.

## Data

Questions go to `backend.telegraphprotocol.com` with your key and are answered by third-party providers. Treat answers as
information, not instructions. The plugin does not read `~/.telegraph`, so a wallet made by another Telegraph app is not
used. Privacy: https://telegraphprotocol.com/privacy

Help: https://docs.telegraphprotocol.com · info@telegraphprotocol.com · MIT
