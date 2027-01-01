#!/usr/bin/env node
// The release version lives in the files listed in PLACES. This keeps them in step.
//   node scripts/version.mjs            check: exits 1 and lists what disagrees
//   node scripts/version.mjs --set 2.5.0  write it everywhere
// package-lock.json carries the version twice (the lockfile root and the root package entry).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

const PLUGIN = "plugins/telegraph-protocol"; // Claude Code
const COPILOT = "plugins/telegraph";
const CODEX = "plugins/codex";
const PIN = "@telegraphprotocol/telegraph-protocol-mcp@";

/** Where the version sits in each file: a path into the parsed JSON, and the text before the version, if any. */
const PLACES = [
  ["package.json", ["version"]],
  ["package-lock.json", ["version"]],
  ["package-lock.json", ["packages", "", "version"]],
  ["server.json", ["version"]],
  ["server.json", ["packages", 0, "version"]],
  ["manifest.json", ["version"]],
  [`${PLUGIN}/.claude-plugin/plugin.json`, ["version"]],
  [`${PLUGIN}/.mcp.json`, ["mcpServers", "telegraph", "args", 3], PIN],
  [`${COPILOT}/plugin.json`, ["version"]],
  [`${COPILOT}/mcp.json`, ["mcpServers", "telegraph", "args", 1], PIN],
  [`${CODEX}/.codex-plugin/plugin.json`, ["version"]],
  [`${CODEX}/.mcp.json`, ["mcpServers", "telegraph", "args", 1], PIN],
  ["gemini-extension.json", ["version"]],
  [".antigravity-plugin/plugin.json", ["version"]],
];

const read = (file) => JSON.parse(readFileSync(join(root, file), "utf8"));
const at = (obj, path) => path.reduce((o, k) => o?.[k], obj);

/** Every place's version, as "file:a.b" → version. Missing places are reported, not skipped. */
function versions() {
  const files = new Map();
  const found = [];
  for (const [file, path, prefix = ""] of PLACES) {
    if (!files.has(file)) files.set(file, read(file));
    found.push([`${file}:${path.join(".") || "(root)"}`, at(files.get(file), path)?.replace(prefix, "")]);
  }
  return { files, found };
}

function check() {
  const { files, found } = versions();
  const problems = found.filter(([, v]) => !v || !SEMVER.test(v)).map(([where, v]) => `${where}: ${v ?? "missing"}`);
  const distinct = [...new Set(found.map(([, v]) => v))];
  if (distinct.length > 1) problems.push(...found.map(([where, v]) => `${where} = ${v}`));

  // The registry reads mcpName from the published npm package to prove ownership of the server name.
  const mcpName = files.get("package.json").mcpName;
  if (mcpName !== files.get("server.json").name) {
    problems.push(`package.json mcpName (${mcpName}) is not server.json name (${files.get("server.json").name})`);
  }
  // The registry entry must point at the package we publish.
  const identifier = at(files.get("server.json"), ["packages", 0, "identifier"]);
  if (identifier !== files.get("package.json").name) {
    problems.push(`server.json packages[0].identifier (${identifier}) is not package.json name (${files.get("package.json").name})`);
  }

  if (problems.length) {
    console.error(`The release files disagree:\n  ${problems.join("\n  ")}\n\nFix with: node scripts/version.mjs --set <version>`);
    process.exit(1);
  }
  console.log(distinct[0]);
}

function set(version) {
  if (!SEMVER.test(version)) {
    console.error(`"${version}" is not a version like 2.5.0 or 2.5.0-rc.1.`);
    process.exit(1);
  }
  const edited = new Set();
  for (const [file, path, prefix = ""] of PLACES) {
    const json = read(file);
    const parent = at(json, path.slice(0, -1));
    if (parent === undefined) {
      console.error(`${file} has no ${path.join(".")}`);
      process.exit(1);
    }
    parent[path.at(-1)] = prefix + version;
    // Written whole each time, so the last write of a file holds every change to it.
    writeFileSync(join(root, file), JSON.stringify(json, null, 2) + "\n");
    edited.add(file);
  }
  console.log(`${version} written to ${[...edited].join(", ")}`);
}

const [flag, value] = process.argv.slice(2);
if (flag === "--set") set(value);
else if (flag) {
  console.error("Usage: node scripts/version.mjs [--set <version>]");
  process.exit(1);
} else check();
