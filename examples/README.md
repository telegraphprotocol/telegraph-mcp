# Telegraph MCP — Framework Examples

Setup for the nine integrations on the Anjoman Integrations page. Every one runs the server on your own computer over stdio: no server to host and no wallet. Each config carries your Anjoman API key in `TELEGRAPH_API_KEY`.

## The nine integrations

| Integration | Directory | How it was checked |
|-------------|-----------|--------------------|
| **Claude Desktop** | [`claude/`](./claude/) | Config from `install claude-desktop`, server started from it. Not opened in the app. |
| **Cursor** | [`cursor/`](./cursor/) | Config from `install cursor`, server started from it. Not opened in the app. |
| **Claude Code** | none: `claude mcp add --scope user telegraph -e TELEGRAPH_API_KEY=$TELEGRAPH_API_KEY -- npx -y @telegraphprotocol/telegraph-protocol-mcp@latest` | `claude mcp list` shows it connected. |
| **Continue** | [`vscode-continue/`](./vscode-continue/) | Passes Continue's own config schema, server started from it. Not opened in the app. |
| **Goose** | [`goose/`](./goose/) | Fields match Goose's config type, server started from it. Not opened in the app. |
| **OpenClaw** | [`openclaw/`](./openclaw/) | `openclaw mcp add` and `doctor --probe` pass, tools listed. |
| **LangChain** | [`langchain/`](./langchain/) | `agent.py` runs, free tools answer through `langchain-mcp-adapters`. |
| **ElizaOS** | [`elizaos-telegraph/`](./elizaos-telegraph/) | `character.ts` loaded by `@elizaos/plugin-mcp`, server connected, 8 tools. |
| **Any MCP client** | [`pure-mcp/`](./pure-mcp/) | `test_mcp.py` lists the tools and calls a free one. |

## Quick Start

1. **Make an API key** on the [API keys page](https://anjoman.ai/dashboard/api-keys) and deposit into your account there. Then put the key where each example below says (`TELEGRAPH_API_KEY`). To add the server to Claude Desktop or Cursor for you, with the key set in your terminal:
   ```bash
   npx -y @telegraphprotocol/telegraph-protocol-mcp@latest setup --client claude-desktop
   ```
   To pay from your own wallet instead, leave the key out and run `setup` with no `--client` (see the main README).

2. **Run the LangChain or Pure MCP test**:
   ```bash
   cd examples/langchain      # Python agent with memory
   # or
   cd examples/pure-mcp       # Raw MCP SDK validation
   ```

3. **For desktop apps** (Claude, Cursor, etc.), copy the config from the relevant folder into your app's MCP settings. See each folder's `README.md`.

## Architecture

All examples follow the same pattern:

```
AI Framework (LangChain / Claude / Cursor / etc.)
    │
    │ MCP protocol (stdio)
    │
    ▼
Telegraph MCP Server  ←  you run this alongside the framework
    │
    │ HTTPS, paid from your Anjoman balance
    │
    ▼
Anjoman backend  ←  backend.telegraphprotocol.com
```

The framework connects to the Telegraph MCP server as an **MCP client**. In key mode the server sends your API key with each ask and your Anjoman account pays: the model never sees the key. In wallet mode (no key set) the server signs every escrow payment itself, with a key that stays in `~/.telegraph/wallet.json`.
