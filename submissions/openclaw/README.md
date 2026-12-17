# OpenClaw: publishing the Anjoman skill

The skill in [`skills/anjoman`](../../skills/anjoman) is one file with no dependencies. It asks the Telegraph network
through the user's Anjoman account with an API key, and needs no MCP server and no wallet. That makes it simple to
publish and simple to argue for.

## Publish to ClawHub

ClawHub is OpenClaw's skill registry ([openclaw/clawhub](https://github.com/openclaw/clawhub)). Publishing needs a
GitHub account at least a week old, and releases pass a malware scan before they appear.

```bash
npm i -g clawhub
clawhub login

# Always dry-run first: it prints the exact plan without uploading.
clawhub skill publish skills/anjoman \
  --slug anjoman \
  --name "Anjoman" \
  --version 0.4.0 \
  --changelog "One ask path with a maximum budget per request" \
  --dry-run
```

Drop `--dry-run` to publish, then check it from a scratch folder:

```bash
clawhub install anjoman
node ~/.openclaw/skills/anjoman/scripts/anjoman.mjs balance   # needs ANJOMAN_API_KEY
```

The version comes from `metadata.version` in
[`skills/anjoman/SKILL.md`](../../skills/anjoman/SKILL.md). Bump it there first, and pass the same number to
`--version`. It is the skill's own version and has nothing to do with the MCP server's.

## What to say in a review

- **It needs nothing installed.** One file, no dependencies, Node 18 or later. No MCP server, no wallet, no binaries.
- **It cannot spend without a key.** With no `ANJOMAN_API_KEY` it does nothing and says so. The key is read from the
  environment or `~/.anjoman/key`, which only the user can read, and the script never prints it.
- **Spending is capped twice.** Every request carries a maximum budget, $0.26 by default, and the user's own limit in
  Anjoman always holds. The skill can lower that limit for one request but never raise it, and it can neither deposit
  nor withdraw.
- **The network is testnet.** Telegraph beta 2 runs on Ethereum Sepolia.
- **It stays out of the way.** Its description tells the agent to use it only for information from outside the project:
  live prices and market data, weather, news, web and academic research, security and compliance checks, address risk
  and fact checks. Editing code and files stays with the agent's own tools.

## Bundling with OpenClaw

Worth proposing only once ClawHub shows real installs. Open the PR against
[openclaw/openclaw](https://github.com/openclaw/openclaw), with the install count, the npm downloads of the MCP server
and the registry entry as evidence, and the points above as the safety argument. Confirm where bundled skills live at
the time: that path has moved before.
