# Publishing

How a release of `@telegraphprotocol/telegraph-protocol-mcp` is built, published and verified.

Releasing is automated. Merging a version bump to `main` runs
[`.github/workflows/release.yml`](.github/workflows/release.yml), which builds once and then publishes that same build
to three places:

| Channel | What goes there | When |
|---|---|---|
| **npm** | the package, with provenance | every release, on the `next` tag first |
| **GitHub release** | `telegraph.mcpb` for Claude Desktop, and `SHA256SUMS` | every release |
| **MCP Registry** (`io.github.telegraphprotocol/telegraph`) | the server entry | stable releases only |

Nothing is published from anyone's own computer, and no publish token is used.

---

## Make a release

1. Open a release PR from a branch:

   ```bash
   node scripts/version.mjs --set 2.5.0     # writes every release file
   npm install --package-lock-only          # only if dependencies changed
   git commit -am "Release 2.5.0"
   ```

   `scripts/version.mjs` keeps `package.json`, `package-lock.json`, `server.json` (two fields), `manifest.json`,
   `gemini-extension.json`, `.antigravity-plugin/plugin.json` and the Claude Code, Copilot and Codex
   plugins (`plugins/telegraph-protocol`, `plugins/telegraph`, `plugins/codex`: their version and the npm version they run) in step. CI fails if they ever disagree.

2. Get the PR reviewed and merge it. **The approved PR is the approval to publish.**

3. The release workflow starts on the merge. It:
   - checks the release files agree, runs `npm ci`, the full test suite, and the dependency audit;
   - packs the npm tarball, checks it carries `dist/`, `guides/` and `mcpName`;
   - installs that tarball in an empty folder, starts it as an MCP client would and checks it reports the right version
     and all 8 tools;
   - calls the free tools against the public node, and stops if one returns an error (so a node outage stops it too);
   - builds `telegraph.mcpb` from runtime dependencies only, and writes `SHA256SUMS`;
   - publishes **that exact build** to each channel.

4. Watch the run. Its summary has a row per channel. A failure also opens an issue named `Release v<version> failed`.

   The Claude Code, Copilot and Codex plugins read their npm version from `main`, so from the merge until npm has the version,
   a new or updated plugin cannot start. That is a few minutes on a good run. If the run stops before the npm publish,
   fix it and rerun at once, or revert the release PR.

### Prereleases

A version with a dash is a prerelease: `2.5.0-rc.1`. It is published to npm under the **`next`** tag, the GitHub release
is marked pre-release, and the MCP Registry is skipped. `latest` never moves. Use one to try a release end to end.

The plugins are the exception: they follow `main`, so merging a prerelease gives it to every plugin user who updates.

```bash
npx -y @telegraphprotocol/telegraph-protocol-mcp@next
```

### Semantic versioning

- **patch** (2.4.1 → 2.4.2): a fix, no change to tools, arguments or settings.
- **minor** (2.4.x → 2.5.0): a new tool, argument or setting, with everything existing still working.
- **major**: a tool, argument or setting removed or changed in a way that breaks an existing config.

Anything that changes what a tool returns to a model is at least a minor.

---

## Verify a release yourself

Everything below can be run by anyone, with no access to our accounts.

```bash
V=2.5.0
# npm: the right version, and provenance that ties it to this repo and workflow
npm view @telegraphprotocol/telegraph-protocol-mcp@$V version dist.integrity dist.attestations
npm audit signatures

# The bundle Claude Desktop installs, and its checksum
gh release download v$V -R telegraphprotocol/telegraph-mcp -p 'telegraph.mcpb' -p 'SHA256SUMS'
sha256sum -c SHA256SUMS
gh attestation verify telegraph.mcpb -R telegraphprotocol/telegraph-mcp

# The registry entry, and what it points at
curl -s "https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.telegraphprotocol/telegraph"

# A clean install, from npm only
npx -y @telegraphprotocol/telegraph-protocol-mcp@latest --help
```

The Claude Desktop card on Anjoman downloads
`https://github.com/telegraphprotocol/telegraph-mcp/releases/latest/download/telegraph.mcpb`. A stable release checks
that link serves the bundle it just built.

---

## One-time setup

Done once per repository. Both parts need an account we do not control day to day, so ask the owner.

### npm Trusted Publishing (npm org owner)

Signed in as the npm account that owns the package, open the package page → **Settings** → **Trusted publishing** →
**GitHub Actions**, and enter, case for case:

| Field | Value |
|---|---|
| Organization or user | `telegraphprotocol` |
| Repository | `telegraph-mcp` |
| Workflow filename | `release.yml` |
| Environment | `release` |

Then:

- tick **npm publish**. New configurations allow only staged publishing by default, and the release job publishes
  directly;
- tick **npm dist-tag**, which the job needs to move `latest`. Publish permission does not include it;
- **run a release within 2 days.** A new configuration that never publishes expires, and a run that finds the version
  already on npm publishes nothing;
- once a release has worked, turn on **Require two-factor authentication and disallow tokens** and delete any publish
  token that still exists.

A configuration cannot be edited. To change a field, delete it and make it again.

### GitHub (repository admin)

- An environment named **`release`**, limited to the `main` branch, with a required reviewer if you want a second pair of
  eyes before anything is published. The npm and registry jobs both run in it.
- A tag ruleset matching `v*` that restricts updating and deleting those tags, so a release tag cannot be moved by hand.
  Leave **Restrict creations** off: the release job creates the tag, and that rule would block it.
- Immutable releases, secret scanning with push protection, and Dependabot alerts.
- A repository description, topics and homepage. Several directories rank on them.

### Permissions each job holds

| Job | Permissions | Why |
|---|---|---|
| `build` | `contents: read` | it only reads and builds; it cannot publish anything |
| `npm` | `id-token: write` | OIDC for Trusted Publishing, so no token is stored |
| `github_release` | `contents: write`, `attestations: write`, `id-token: write` | create the release, and sign the attestation for the bundle |
| `registry` | `id-token: write` | `mcp-publisher login github-oidc` |
| `report` | `issues: write` | open the failure issue |

---

## Recovery

The workflow is safe to run again. Every channel asks first whether it already has this version:

- **npm:** if the version is published, it is left alone. A published version is never overwritten or unpublished.
- **GitHub release:** if the release already carries `telegraph.mcpb`, nothing is replaced.
- **MCP Registry:** if the version is there, it is left alone.

So after a partial failure, fix the cause and rerun the workflow from the Actions tab. Channels already done report
`skipped`, and only what failed is retried.

### If a release is bad

1. **Move `latest` back.** Run the **Release** workflow by hand on `main` with **rollback_to** set to the last good
   version. It publishes and deletes nothing; it only moves the tag. It is part of `release.yml` because npm Trusted
   Publishing trusts that one file. Users installing with `@latest` get the good version again. Until the corrected
   version is merged, do not start the workflow with **rollback_to** empty: it moves `latest` forward to the bad version.
2. **Move the Claude Desktop download back.** Its link serves the latest GitHub release:

   ```bash
   gh release edit v<good version> --latest -R telegraphprotocol/telegraph-mcp
   ```

3. **Mark the registry version deprecated**, signed in as the `telegraphprotocol` GitHub account:

   ```bash
   mcp-publisher login github
   mcp-publisher status --status deprecated io.github.telegraphprotocol/telegraph <bad version>
   ```

4. **Publish a corrective version.** Fix the problem, then release the next patch version as usual. The Claude Code,
   Copilot and Codex plugins pin the version on `main`, so steps 1 and 2 do not reach them and only this step does. If the fix takes
   time, revert the bad change and release that as the patch at once.
5. **Never unpublish.** It breaks everyone who pinned that version. A version that must not be used gets
   `npm deprecate` with the reason.

### Common failures

| What you see | What it means | What to do |
|---|---|---|
| npm job: `Unable to authenticate` or a 404 on publish | the trusted publisher config does not match: the workflow filename, repository, or environment is different | re-make the configuration exactly as above and rerun |
| npm job: publish works but `no provenance attestation` | the publish did not come from this workflow | check `id-token: write` is on the job and the runner is GitHub-hosted |
| npm job: `latest did not move` | the **npm dist-tag** permission is not ticked | tick it and rerun; the publish itself is already done and will be skipped |
| registry job: `You do not have permission to publish this server` | the OIDC namespace does not match the server name | the repository owner must be `telegraphprotocol`, which gives `io.github.telegraphprotocol/*` |
| registry job: the entry never shows the version | npm was not serving the package yet when the registry checked | rerun; npm is already published and will be skipped |
| the audit step fails | a **critical** advisory in a shipped dependency | `npm audit fix`, or raise it with the dependency; see the note below |

**Your own registry login does not work.** `telegraphprotocol` is a GitHub user account, not an organisation, so
`mcp-publisher login github` gives the `io.github.telegraphprotocol/*` namespace only to that account; anyone else gets a
403. Publishing is done by the workflow with `login github-oidc`. For a one-off from a terminal, whoever holds the
`telegraphprotocol` account signs in with it.

### Dependency advisories

The build fails on a **critical** advisory in the shipped dependencies. High and moderate ones are printed on the run
summary instead of stopping the release, because one high advisory is open and cannot be fixed here:

- **`zod` below 4.6.6** (memory exhaustion on oversized collections). The fix is `zod@4`, a breaking change, and the MCP
  SDK and the `@x402` packages are still on `zod@3`. It moves when they do.

Everything else is kept clear; Dependabot opens the weekly bumps.

---

## The Anjoman skill

The skill in [`skills/anjoman`](./skills/anjoman) is not part of the MCP release. It needs no MCP server and no wallet,
and it is distributed on its own.

**skills.sh** lists it from the installs people make with the skills CLI; there is no submission step.
[`skills.sh.json`](./skills.sh.json) controls how the repo page groups it.

```bash
npx skills add telegraphprotocol/telegraph-mcp --skill anjoman
```

**ClawHub** (OpenClaw's registry) takes a publish from the CLI. See
[`submissions/openclaw/README.md`](./submissions/openclaw/README.md).

---

## The n8n node

[`n8n-nodes-telegraph`](./n8n-nodes-telegraph) is its own npm package, `@telegraphprotocol/n8n-nodes-telegraph`, with its own
version. The MCP release does not touch it.

1. Raise `version` in `n8n-nodes-telegraph/package.json` and its lock file in a PR, and merge it once approved.
2. In GitHub, open **Actions**, **Publish the n8n node**, **Run workflow**, on `main`. It publishes with provenance, which
   n8n requires.

npm sets up Trusted Publishing only for a package that exists. So for the first release only, add a short-lived npm token
as the secret `N8N_NPM_TOKEN` in the `release` environment. Then add this repository and `n8n-publish.yml` as the package's
trusted publisher, delete the secret and revoke the token.

## Store plugins

| Folder | Store | How an update reaches it |
|---|---|---|
| `plugins/codex`, listed in `.agents/plugins/marketplace.json` | users add this repository in Codex | from `main` |
| `plugins/cursor`, listed in `.cursor-plugin/marketplace.json` | the form at cursor.com/marketplace/publish | from this repository, after Cursor's review |
| `plugins/grok` | a PR to `xai-org/plugin-marketplace` with `"path": "plugins/grok"` | the catalog pins a commit: send a new PR to move it |

Cursor and Grok use the hosted server, so they pin no npm version.

---

## Where else it is listed

[`DISTRIBUTION.md`](./DISTRIBUTION.md) records every channel, how each one updates, and what was last verified.
