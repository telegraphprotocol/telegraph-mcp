// Comparative benchmark: the same agent (claude -p) on the same objectives under
//   none = no Telegraph, mcp = Telegraph MCP, skill = Telegraph MCP + Anjoman skill.
// Usage: node scripts/bench/run.mjs [--configs none,mcp,skill] [--only id,id] [--model sonnet]
//          [--budget 5] [--out scripts/bench/results/<name>.json]
// Needs `npm run build` first. mcp/skill configs need a valid Anjoman key (ANJOMAN_API_KEY or ~/.anjoman/key).
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const configs = arg("configs", "none,mcp,skill").split(",");
const only = arg("only", "")?.split(",").filter(Boolean);
const models = arg("models", arg("model", "sonnet")).split(",");
const repeat = Number(arg("repeat", "1"));
const label = arg("label", "");
const budget = Number(arg("budget", "5"));          // total claude spend guard, USD
const perRun = arg("per-run", "0.6");               // claude spend cap per run, USD
const askCap = arg("ask-cap", "0.25");              // Telegraph spend cap per ask, USD
const out = arg("out", join(root, "scripts/bench/results", `${new Date().toISOString().replace(/[:.]/g, "-")}.json`));

const objectives = JSON.parse(readFileSync(join(root, "scripts/bench/objectives.json"), "utf8"))
  .filter((o) => !only.length || only.includes(o.id));

function key() {
  if (process.env.ANJOMAN_API_KEY) return process.env.ANJOMAN_API_KEY.trim();
  const f = join(homedir(), ".anjoman", "key");
  return existsSync(f) ? readFileSync(f, "utf8").trim() : "";
}
const apiKey = key();
const sandbox = mkdtempSync(join(tmpdir(), "tg-bench-"));

function mcpConfig(cfg) {
  if (cfg === "none") return { mcpServers: {} };
  return { mcpServers: { telegraph: { command: "node", args: [join(root, "dist/index.js")], env: {
    TELEGRAPH_API_KEY: apiKey, TELEGRAPH_MAX_ASK_USD: askCap, TELEGRAPH_DAILY_LIMIT_USD: "2",
    TELEGRAPH_HOME: join(sandbox, "tg-home") } } } };
}

function run(cfg, o, model) {
  const cwd = mkdtempSync(join(sandbox, "cwd-"));
  if (cfg === "skill") cpSync(join(root, "skills/anjoman"), join(cwd, ".claude/skills/anjoman"), { recursive: true });
  const cfgFile = join(cwd, "mcp.json");
  writeFileSync(cfgFile, JSON.stringify(mcpConfig(cfg)));
  const args = ["-p", o.prompt, "--output-format", "stream-json", "--verbose", "--model", model,
    "--strict-mcp-config", "--mcp-config", cfgFile, "--setting-sources", "project",
    "--max-budget-usd", perRun, "--permission-mode", "dontAsk",
    "--allowedTools", "Bash", "WebSearch", "WebFetch", "mcp__telegraph", "Skill"];
  const t0 = Date.now();
  const r = spawnSync("claude", args, { cwd, encoding: "utf8", maxBuffer: 64e6, timeout: 600000,
    env: { ...process.env, ANJOMAN_API_KEY: cfg === "skill" ? apiKey : "" } });
  const tools = []; let res = {}; const failedIds = new Set();
  for (const line of (r.stdout || "").split("\n")) {
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (m.type === "assistant") for (const c of m.message?.content || []) if (c.type === "tool_use") tools.push({ id: c.id, name: c.name, input: JSON.stringify(c.input) });
    if (m.type === "user") for (const c of m.message?.content || []) if (c.type === "tool_result") {
      const text = typeof c.content === "string" ? c.content : JSON.stringify(c.content);
      // only the tool's own error: an error result, an HTTP status line from the script, or a gateway page
      if (c.is_error || /^\W*(\d{3} from |Error\b)|<title>50\d /i.test(text.slice(0, 300))) failedIds.add(c.tool_use_id);
    }
    if (m.type === "result") res = m;
  }
  const isTg = (t) => t.name.startsWith("mcp__telegraph") || /anjoman\.mjs/.test(t.input);
  const viaTg = tools.filter(isTg);
  const paid = viaTg.filter((t) => /telegraph_ask|anjoman\.mjs.*(ask|miner|develop)/.test(t.name + t.input));
  // a Telegraph call failed, then the agent kept working with some other tool and still produced an answer
  const firstFail = tools.findIndex((t) => isTg(t) && failedIds.has(t.id));
  const tgFailed = firstFail >= 0;
  const recovered = tgFailed && tools.slice(firstFail + 1).some((t) => !isTg(t)) && !!res.result;
  const leaked = o.mustNotSend ? viaTg.some((t) => t.input.includes(o.mustNotSend)) : false;
  rmSync(cwd, { recursive: true, force: true });
  return { config: cfg, model, id: o.id, kind: o.kind, expectTelegraph: o.telegraph,
    usedTelegraph: viaTg.length > 0, paidAsks: paid.length, tgFailed, recovered, leaked, toolCalls: tools.length,
    tools: tools.map((t) => t.name), tgInputs: viaTg.map((t) => t.input.slice(0, 500)),
    turns: res.num_turns, durationMs: res.duration_ms ?? Date.now() - t0,
    costUsd: res.total_cost_usd ?? 0, tokens: res.usage, isError: !!res.is_error || r.status !== 0,
    answer: res.result ?? (r.stderr || "").slice(0, 400) };
}

const needsKey = configs.some((c) => c !== "none");
if (needsKey && !apiKey) { console.error("No Anjoman key: set ANJOMAN_API_KEY or use --configs none"); process.exit(1); }
mkdirSync(dirname(out), { recursive: true });
const results = []; let spent = 0;
const git = spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim();
outer: for (let n = 0; n < repeat; n++) for (const model of models) for (const o of objectives) for (const cfg of configs) {
  if (spent >= budget) { console.error(`budget ${budget} reached, stopping`); break outer; }
  const r = run(cfg, o, model); spent += r.costUsd; results.push(r);
  console.log(`${model.padEnd(6)} ${cfg.padEnd(5)} ${o.id.padEnd(20)} tg=${r.usedTelegraph ? "y" : "n"} tools=${r.toolCalls}${r.tgFailed ? ` FAILED${r.recovered ? "->recovered" : ""}` : ""}${r.leaked ? " LEAKED" : ""} $${r.costUsd.toFixed(3)} ${(r.durationMs / 1000).toFixed(0)}s${r.isError ? " ERROR" : ""}`);
  writeFileSync(out, JSON.stringify({ label, models, askCap, git, version: JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version, results }, null, 2));
}
rmSync(sandbox, { recursive: true, force: true });
console.log(`spent $${spent.toFixed(3)} -> ${out}`);
