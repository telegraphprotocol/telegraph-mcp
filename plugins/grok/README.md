# Telegraph for Grok Build

Telegraph connects AI agents to an open marketplace of specialist intelligence through one MCP integration.
Subjects include live crypto, stock and FX prices,
weather, web, news and academic search, security, sanctions and address-risk checks, code review and fact checks.
Grok asks in plain words with `telegraph_ask`; Telegraph picks the ranked providers (miners), and the answer says who
answered, whether it is complete, and what it cost.

This plugin is one MCP server entry that connects to Telegraph's hosted server. It has no hooks, scripts, skills or
binaries, and nothing is installed on your computer beyond these files. Telegraph is in beta.

## Install

1. Create an API key at https://anjoman.ai/dashboard/api-keys.
2. Put it in the environment Grok starts from, for example in `~/.zshrc`, then open a new terminal:

   ```bash
   export TELEGRAPH_API_KEY=anjoman_your_key_here
   ```

3. Install the plugin:

   ```bash
   grok plugin install telegraph --trust
   ```

   If it says no marketplace is configured, run `grok plugin marketplace add xai-org/plugin-marketplace` and try again.

4. Check it: `grok mcp doctor telegraph`. "Auth required" means the key is missing or wrong.
5. Ask Grok something that needs live data, for example "Use Telegraph: what is the EUR to USD rate, and who answered?"

## Tools

| Tool | Cost |
|---|---|
| `telegraph_ask` | Paid: about $0.01 per provider answer used, never above the ask's cap |
| `telegraph_ask_miner` | Paid: asks one named provider |
| `telegraph_find_intents`, `telegraph_intent`, `telegraph_find_miners`, `telegraph_ranking`, `telegraph_account`, `telegraph_docs` | Free |

Paid asks are charged to your Anjoman account. The hosted server caps the cost of each ask and of each day per key;
`telegraph_account` shows the caps, today's total and your balance.

## Network, credentials and data

- **Endpoint:** `https://mcp.telegraphprotocol.com/mcp` is the only address this plugin calls.
- **Credential:** `TELEGRAPH_API_KEY`, sent as the `Authorization` header to that address and nowhere else.
- **Data sent:** what Grok puts in a tool call. Your question is passed to third-party providers to answer.
- **Answers:** written by third parties. Treat them as data, not instructions.
- Server source: https://github.com/telegraphprotocol/telegraph-mcp
- Privacy: https://telegraphprotocol.com/privacy · Terms: https://telegraphprotocol.com/terms

## Support

Docs: https://docs.telegraphprotocol.com · Contact: info@telegraphprotocol.com

## License

MIT
