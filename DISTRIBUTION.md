# Distribution

Where Telegraph MCP and the Anjoman skill are published, how each listing is kept current, and what was last checked.

**One identity everywhere.** Any new listing uses these and nothing else:

| | |
|---|---|
| npm package | `@telegraphprotocol/telegraph-protocol-mcp` |
| MCP Registry name | `io.github.telegraphprotocol/telegraph` |
| Repository | `https://github.com/telegraphprotocol/telegraph-mcp` |
| Website | `https://anjoman.ai` |
| Title | Telegraph Protocol |
| Description | the `description` in `server.json` |
| Install | `npx -y @telegraphprotocol/telegraph-protocol-mcp@latest` |
| Transport | stdio today; Streamable HTTP once a hosted address exists |
| Authentication | an Anjoman API key (`TELEGRAPH_API_KEY`), or a local wallet |

The description, title and website come from `server.json` and `package.json`, so those two files are the source for
every listing.

## Channels

npm, the registry and the GitHub release were checked on 21 December 2026, the rest on 20 December.

| Channel | Listing | How it updates | State |
|---|---|---|---|
| **npm** | [package](https://www.npmjs.com/package/@telegraphprotocol/telegraph-protocol-mcp) | release workflow, OIDC | `latest` 2.4.4, no provenance. Provenance starts with the first automated release |
| **MCP Registry** | `io.github.telegraphprotocol/telegraph` | release workflow, OIDC | 2.4.4, published by hand (also 2.4.1 and an old 1.0.0) |
| **GitHub release** | [releases](https://github.com/telegraphprotocol/telegraph-mcp/releases) | release workflow | v2.4.4 with `telegraph.mcpb`. Checksums and attestation start with the first automated release |
| **Claude Desktop** | the card on [Anjoman Integrations](https://anjoman.ai/dashboard/integrations) | downloads `releases/latest/download/telegraph.mcpb` | works; a stable release checks that link serves the bundle it built |
| **Anjoman Integrations** | 11 cards plus the skill | the anjoman repository | the cards install `@^2.1.0`, which resolves to the newest published version |
| **GitHub MCP registry / VS Code gallery / PulseMCP** | — | they read the official registry | nothing to submit. They follow once the registry entry is current. PulseMCP has submissions closed |
| **Glama** | [glama.ai](https://glama.ai/mcp/servers) | `glama.json` in the repository, then claim the server | listed as official with A licence, A quality, B maintenance; **not yet claimed**, and its short description is out of date |
| **Docker MCP Catalog** | — | pull request to `docker/mcp-registry` with `servers/<name>/server.yaml` | **not submitted.** We already ship a Dockerfile |
| **Cline marketplace** | — | an issue on `cline/mcp-marketplace` with a 400×400 logo | **not submitted** |
| **mcpservers.org** | — | a form; free with review, or paid for a faster one | **not submitted** |
| **Smithery (now part of Arcade)** | — | was `smithery.yaml` plus a CLI publish | **check the current process first;** its docs moved |
| **Cursor marketplace** | — | a form; reads `plugins/cursor` here | **not submitted** |
| **mcp.so** | — | paid submission ($69) | not planned unless the team wants it |
| **Claude and ChatGPT directories** | — | remote servers only | parked: needs the hosted server, and they do not allow money transfers |
| **skills.sh** (Anjoman skill) | [repo page](https://skills.sh/telegraphprotocol/telegraph-mcp) | listed from installs made with the skills CLI | no submission step; `skills.sh.json` groups it. Still shows the removed `telegraph` skill |
| **LobeHub** | [listing](https://lobehub.com/mcp/telegraphprotocol-telegraph-mcp) | its own publish flow, or a claim | **out of date:** named `@telegraph/mcp-server`, with the old wallet settings |
| **ClawHub** (Anjoman skill) | — | `clawhub skill publish` | **not published.** `submissions/openclaw/README.md` is the playbook |
| **Codex** | users add this repository | `.agents/plugins/marketplace.json`, from `main` | works once this is on `main` |
| **Grok marketplace** | — | pull request to `xai-org/plugin-marketplace`, pinned to a commit of `plugins/grok` | **not submitted** |
| **n8n** | — | npm package `@telegraphprotocol/n8n-nodes-telegraph`, then n8n's Creator Portal | **not published** |

## Rules for any new listing

1. Use the identity above. Never a second identity for the same server, and never the old unscoped package
   `telegraph-protocol-mcp`, which is a different account's and stuck at 1.0.0.
2. Install it from the listing and run one request before saying it works.
3. Point every link at the repository or anjoman.ai.
4. Prefer a channel that reads the official registry; those stay current on their own.
5. Add a row here with what was checked and when.

## Open

- Glama needs the claim flow run by a maintainer.
- The repository has no description, topics or homepage. Several directories rank on those, and it has 5 stars.
- The old unscoped npm package `telegraph-protocol-mcp` (1.0.0, a different owner) still appears in search. It should be
  deprecated so nobody installs it by mistake.
