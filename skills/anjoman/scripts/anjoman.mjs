#!/usr/bin/env node
// Anjoman skill client. One file, no dependencies, Node 18+.
//
// Asks the Telegraph network through the user's Anjoman account (POST /engine/ask) and prints the result for an AI agent
// to read: the answer's fields, what it cost, which miner answered and the payment receipt. Every ask carries a maximum
// budget; the account keeps the smaller of it and the user's own limit. Anjoman's agent and its conversations are not
// used: the network's own routing answers.
//
//   node anjoman.mjs ask "What is the BTC price?" [--intent X --params JSON] [--max-spend <usd>] [--pay <how>] [--json]
//   node anjoman.mjs miner <id|slug> ["question"] [--intent X --params JSON | --endpoint /p --method GET --payload JSON] [--pay <how>]
//                                              miner call: one named miner, no routing, at that miner's price
//   --pay escrow|solana|evm                    how the account pays (default escrow, or ANJOMAN_PAY)
//   node anjoman.mjs develop "<objective>" [--context <text>] [--previous <request>] [--json]
//                                              optional, not part of ask: turns an objective into a complete request, with a
//                                              cost estimate, for the user to review. Free: nothing is sent or charged.
//   node anjoman.mjs balance                  the account's balance, its limit and recent asks
//   node anjoman.mjs login                     save the API key (read from the terminal or standard input)
//   node anjoman.mjs rule                      print the short always-on rule for an agent's instruction file

import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const DEFAULT_URL = "https://backend.telegraphprotocol.com";
/** The Telegraph node, read only to match a miner's slug and id for a miner call. */
const DEFAULT_NODE_URL = "https://devnode.telegraphprotocol.com";
/** An ask or a miner call answers in one reply: the node's own deadline is 60 seconds, plus payment. */
const ENGINE_WAIT_MS = 120_000;
/** Developing a request is one model call that may take up to 90 seconds. */
const DEVELOP_WAIT_MS = 100_000;
/**
 * The most one ask may spend, sent as maxBudgetUsd. The account keeps the smaller of it and the limit the user set in
 * Anjoman, so this can lower that limit but never raise it. The network holds the budget while the ask runs and bills
 * only the miners whose answers are used. --max-spend or ANJOMAN_MAX_SPEND_USD sets another; "none" sends no budget and
 * the account's own default applies.
 */
const DEFAULT_MAX_BUDGET_USD = 0.26;
const EXIT = { error: 1, usage: 2 };

const env = process.env;
const apiUrl = () => (env.ANJOMAN_API_URL || env.TELEGRAPH_API_URL || DEFAULT_URL).replace(/\/$/, "");
const nodeUrl = () => (env.ANJOMAN_NODE_URL || env.TELEGRAPH_URL || DEFAULT_NODE_URL).replace(/\/$/, "");
const homeDir = () => env.ANJOMAN_HOME || join(homedir(), ".anjoman");
const keyFile = () => join(homeDir(), "key");

class Fail extends Error {
  constructor(message, code = EXIT.error) {
    super(message);
    this.code = code;
  }
}

// ─── The key ────────────────────────────────────────────────────────────────────────────────────

function readKey() {
  const fromEnv = (env.ANJOMAN_API_KEY || env.TELEGRAPH_API_KEY || "").trim();
  if (fromEnv) return fromEnv;
  try {
    if (existsSync(keyFile())) return readFileSync(keyFile(), "utf8").trim();
  } catch {
    // Unreadable: treated as no key, with the same instructions.
  }
  return "";
}

function requireKey() {
  const key = readKey();
  if (!key) {
    throw new Fail(
      "No Anjoman API key. Ask the user to create one at https://anjoman.ai/dashboard/api-keys, then either set ANJOMAN_API_KEY or run:\n" +
        "  node anjoman.mjs login\n" +
        "Never ask for the key in chat and never print it.",
    );
  }
  return key;
}

/** Reads the key without echoing it when typed, or from standard input when piped. */
async function readSecret() {
  if (!process.stdin.isTTY) {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    return Buffer.concat(chunks).toString("utf8").trim();
  }
  const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
  const write = rl._writeToOutput;
  rl._writeToOutput = (s) => (s.includes("\n") || s.includes("\r") ? write.call(rl, s) : undefined);
  process.stderr.write("Anjoman API key: ");
  const answer = await new Promise((resolve) => rl.question("", resolve));
  rl.close();
  process.stderr.write("\n");
  return String(answer).trim();
}

async function login() {
  const key = await readSecret();
  if (!key) throw new Fail("No key was given.", EXIT.usage);
  mkdirSync(homeDir(), { recursive: true, mode: 0o700 });
  writeFileSync(keyFile(), `${key}\n`, { mode: 0o600 });
  try {
    chmodSync(keyFile(), 0o600);
  } catch {
    // Windows has no file modes; the file is still in the user's own profile.
  }
  console.log(`Saved the key to ${keyFile()} (readable only by you).`);
}

// ─── Talking to the API ─────────────────────────────────────────────────────────────────────────

/** What the user should do about a refused request, in the words of the status. */
function hintFor(status) {
  if (status === 401) return "The API key was rejected: it may be wrong, expired or revoked. Ask the user to check or create a key at https://anjoman.ai/dashboard/api-keys.";
  if (status === 402) return "The account cannot pay for this. Ask the user to add funds in Anjoman (Deposit in the wallet menu).";
  if (status === 403) return "This key is not allowed to do that.";
  if (status === 429) return "Too many requests (a key makes up to 30 a minute). Wait a minute and try again.";
  return "";
}

async function failureOf(res, path) {
  const text = await res.text().catch(() => "");
  let message = "";
  try {
    const body = JSON.parse(text);
    message = Array.isArray(body.message) ? body.message.join(", ") : body.message || body.error || "";
  } catch {
    message = text.slice(0, 300);
  }
  const hint = hintFor(res.status);
  return new Fail(`${res.status} from ${path}: ${message || "no message"}${hint ? `\n${hint}` : ""}`);
}

async function api(method, path, body, { signal } = {}) {
  const key = requireKey();
  let res;
  try {
    res = await fetch(`${apiUrl()}${path}`, {
      method,
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal ?? AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw new Fail(`Could not reach Anjoman at ${apiUrl()}: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!res.ok) throw await failureOf(res, path);
  const text = await res.text();
  return text ? JSON.parse(text) : {};
}

// ─── ask ────────────────────────────────────────────────────────────────────────────────────────

function parseFlags(args, spec) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith("--")) {
      rest.push(a);
      continue;
    }
    const name = a.slice(2);
    if (!(name in spec)) throw new Fail(`Unknown option --${name}.`, EXIT.usage);
    if (spec[name] === "boolean") flags[name] = true;
    else {
      const value = args[++i];
      if (value === undefined) throw new Fail(`--${name} needs a value.`, EXIT.usage);
      flags[name] = value;
    }
  }
  return { flags, rest };
}

const PAYMENTS = ["escrow", "solana", "evm"];

/**
 * The body fields that choose how the account pays: escrow (its escrow balance, the default, so no fields), or x402 from
 * its Solana address (every account has one) or its EVM address (wallet-connected accounts only).
 */
function paymentFields(flag) {
  const pay = String(flag ?? env.ANJOMAN_PAY ?? "escrow").trim().toLowerCase();
  if (!PAYMENTS.includes(pay)) throw new Fail(`--pay must be escrow, solana or evm: got "${pay}".`, EXIT.usage);
  return pay === "escrow" ? {} : { paymentMethod: "x402", network: pay };
}

function spendCap(flag) {
  const raw = flag ?? env.ANJOMAN_MAX_SPEND_USD;
  if (raw === undefined || raw === "") return DEFAULT_MAX_BUDGET_USD;
  if (raw === "none" || raw === "off") return undefined;
  const n = Number(raw);
  // Below one miner's price nothing can be paid, so the node would refuse it; 0 is not "spend nothing" either.
  if (!Number.isFinite(n) || n < 0.01) throw new Fail(`The spend cap must be at least $0.01 (one miner's price), or "none": got "${raw}".`, EXIT.usage);
  return Math.round(n * 1e6) / 1e6;
}

/** Dollars to the cent, with more digits only where a small amount needs them: $0.50, $0.0123. */
const usd = (n) => (typeof n === "number" ? `$${n.toFixed(4).replace(/(\.\d{2}\d*?)0+$/, "$1")}` : "unknown");

async function readMessage(words) {
  if (words.length === 1 && words[0] === "-") {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    return Buffer.concat(chunks).toString("utf8").trim();
  }
  return words.join(" ").trim();
}

async function ask(args) {
  // conversation, wait and quiet belonged to Anjoman's agent. An agent instruction file written from the old rule still
  // sends them, so they are accepted and ignored rather than failing the ask.
  const { flags, rest } = parseFlags(args, { intent: "value", params: "value", "max-spend": "value", pay: "value", json: "boolean", conversation: "value", wait: "value", quiet: "boolean" });
  if (flags.conversation) process.stderr.write("… follow-ups are no longer kept: this ask stands alone, so restate what it is about.\n");
  const maxBudgetUsd = spendCap(flags["max-spend"]);
  const body = { ...canonicalBody(await readMessage(rest), flags), ...paymentFields(flags.pay), ...(maxBudgetUsd !== undefined && { maxBudgetUsd }) };
  printEngine(await api("POST", "/engine/ask", body, { signal: AbortSignal.timeout(ENGINE_WAIT_MS) }), "ask", flags.json);
}

// ─── miner ──────────────────────────────────────────────────────────────────────────────────────
// One named miner, no routing and no fallback, at that miner's price. The route takes no budget (one miner, one price).

function jsonObject(name, raw) {
  try {
    const value = JSON.parse(raw);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {
    // Reported below.
  }
  throw new Fail(`--${name} must be a JSON object, e.g. '{"symbol":"BTC"}'.`, EXIT.usage);
}

/** A question, an exact intent with its params, or both (the node reads the missing params from the question). */
function canonicalBody(question, flags) {
  const params = flags.params !== undefined ? jsonObject("params", flags.params) : undefined;
  const intent = flags.intent ? flags.intent.trim().toUpperCase() : undefined;
  if (params && !intent) throw new Fail("--params need --intent.", EXIT.usage);
  if (!question && !params) throw new Fail('Give a question, or --intent with --params, e.g. node anjoman.mjs ask "BTC price in USD"', EXIT.usage);
  return { ...(question && { query: question }), ...(intent && { intent }), ...(params && { params }) };
}

/** The question form takes a slug or an id, so a slug is sent whenever it is known (given, or listed for the id given), since an id can be refused as ambiguous (409). The endpoint form finds a miner by id only, so there a slug is turned into its id. Unknown or unreachable, it is sent as given. */
async function minerKey(miner, direct) {
  const numeric = /^\d+$/.test(miner);
  if (numeric && direct) return miner;
  try {
    const res = await fetch(`${nodeUrl()}/engine/v1/miners`, { signal: AbortSignal.timeout(15_000) });
    const listed = (await res.json()).miners || [];
    const bySlug = listed.find((m) => m.slug === miner);
    if (direct) return bySlug ? String(bySlug.id) : miner;
    if (bySlug || !numeric) return miner;
    const byId = listed.find((m) => String(m.id) === miner);
    return byId?.slug ? String(byId.slug) : miner;
  } catch {
    return miner;
  }
}

async function miner(args) {
  const { flags, rest } = parseFlags(args, { intent: "value", params: "value", endpoint: "value", method: "value", payload: "value", pay: "value", json: "boolean" });
  const [who, ...words] = rest;
  if (!who) throw new Fail('Give the miner, e.g. node anjoman.mjs miner crypto-kraken "BTC price"', EXIT.usage);
  const question = words.join(" ").trim();
  let body;
  if (flags.endpoint) {
    if (question || flags.intent || flags.params) throw new Fail("Send either a question (with --intent and --params), or --endpoint with --method and --payload, not both.", EXIT.usage);
    body = { method: (flags.method || "GET").toUpperCase(), endpoint: flags.endpoint, payload: flags.payload ? jsonObject("payload", flags.payload) : {} };
  } else {
    body = canonicalBody(question, flags);
  }
  const id = await minerKey(who, !!flags.endpoint);
  body = { ...body, ...paymentFields(flags.pay) };
  printEngine(await api("POST", `/engine/ask/${encodeURIComponent(id)}`, body, { signal: AbortSignal.timeout(ENGINE_WAIT_MS) }), "miner call", flags.json);
}

function fieldLines(answer) {
  if (answer && typeof answer === "object" && !Array.isArray(answer)) {
    return Object.entries(answer).map(([k, v]) => `${k}: ${v !== null && typeof v === "object" ? JSON.stringify(v) : v}`);
  }
  return [typeof answer === "string" ? answer : JSON.stringify(answer)];
}

/** The node's reply, as the account hands it back: `result` is the node's body and `receipt` the payment's. */
function printEngine(r, kind, asJson) {
  const b = r?.result && typeof r.result === "object" ? r.result : { result: r?.result };
  const f = b.fulfillment;
  const receipt = r?.receipt?.receipt_hash ?? r?.receipt?.receiptHash ?? f?.payments?.[0]?.receipt_hash;
  const out = {
    kind,
    answer: b.result,
    status: f?.status ?? "answered",
    intent: b.intent,
    miner: b.miner_name ? `${b.miner_name} (id ${b.miner_id})` : b.miner_id,
    costUsd: b.cost_usd ?? null,
    receipt,
    missing: f?.missing_ids,
    resultShape: b.result_shape,
    fieldStatus: b.field_status,
    payments: f?.payments,
    warnings: b.warnings,
  };
  if (asJson) return console.log(JSON.stringify(out, null, 2));
  const label = { complete: "complete", partial: "PARTIAL — only part of the request was answered", unverifiable: "UNVERIFIABLE — an answer exists but could not be checked", unavailable: "UNAVAILABLE — nothing usable came back" }[out.status] ?? out.status;
  const lines = [...fieldLines(out.answer), "", `— Anjoman · ${kind} —`, `Status: ${label}`];
  if (out.intent) lines.push(`Intent: ${out.intent}`);
  if (out.miner) lines.push(`Miner: ${out.miner}`);
  lines.push(`Cost: ${usd(out.costUsd)}`);
  if (out.receipt) lines.push(`Receipt: ${out.receipt}`);
  if (out.missing?.length) lines.push(`Missing: ${out.missing.join(", ")}`);
  if (out.warnings?.length) lines.push(`Warnings: ${out.warnings.join("; ")}`);
  if (out.status === "partial") lines.push("", "Tell the user which fields are missing. Do not present the answer as complete.");
  console.log(lines.join("\n"));
}

// ─── develop ────────────────────────────────────────────────────────────────────────────────────
// Optional, and not part of ask. The Anjoman app develops what the user types into a complete request, shows it with a cost
// estimate, and sends it only once they approve. This does the first part (POST /develop): one free model call, nothing is
// sent to the network and nothing is charged. Sending the approved request is still a plain `ask`.

async function develop(args) {
  const { flags, rest } = parseFlags(args, { context: "value", previous: "value", json: "boolean" });
  const objective = await readMessage(rest);
  if (!objective) throw new Fail('Give the objective, e.g. node anjoman.mjs develop "Is a used 2019 Honda Civic at $18,000 a fair price?"', EXIT.usage);
  if (flags.previous && !flags.previous.trim()) throw new Fail("--previous needs the request to revise.", EXIT.usage);
  const body = { objective, ...(flags.context && { context: flags.context }), ...(flags.previous && { previousPrompt: flags.previous }) };
  printDevelop(await api("POST", "/develop", body, { signal: AbortSignal.timeout(DEVELOP_WAIT_MS) }), flags.json);
}

function printDevelop(r, asJson) {
  if (asJson) return console.log(JSON.stringify(r, null, 2));
  if (r?.type === "clarification" && r.question) {
    console.log(
      [
        `Question: ${r.question}`,
        "",
        "— Anjoman · develop —",
        "Nothing was sent or charged.",
        "Ask the user this one question. Then run develop again with the objective, a blank line, and the answer in this form:",
        `  Answer to "${r.question}": <the user's answer>`,
      ].join("\n"),
    );
    return;
  }
  if (r?.type !== "prompt" || !r.prompt) throw new Fail(`Unexpected reply from /develop: ${JSON.stringify(r).slice(0, 300)}`);
  const est = r.estimatedCostUsd;
  const lines = [r.prompt, "", "— Anjoman · develop —", "Nothing was sent or charged.", `Complexity: ${r.complexity}`];
  if (est) lines.push(`Estimated cost: ${usd(est.min)} to ${usd(est.max)} (an estimate, not a price)`);
  lines.push(
    "",
    "Show the request and the estimate to the user. If they approve it, send it unchanged with: node anjoman.mjs ask \"<the request>\"",
    "To change it, run develop again with the change as the objective and the request as --previous.",
  );
  console.log(lines.join("\n"));
}

// ─── balance ────────────────────────────────────────────────────────────────────────────────────

async function balance() {
  // The per-message limit is read too, so an agent can tell what holds. An older backend without it just shows none.
  // Asks are read from /asks: /engine/ask records them there, from any app on the account.
  const [bal, asks, summary, limit] = await Promise.all([
    api("GET", "/engine/escrow/balance"),
    api("GET", "/asks?limit=5"),
    api("GET", "/asks/summary"),
    api("GET", "/agent/spend/limit").catch(() => ({})),
  ]);
  console.log(
    [
      "— Anjoman account —",
      `Spendable: ${usd(Number(bal.effectiveBalance))}`,
      `Spend limit per message: ${typeof limit.limitUsd === "number" ? usd(limit.limitUsd) : "none"} (set by the user in Anjoman)`,
      `In escrow: ${usd(Number(bal.escrowBalance))} (as of the last ledger root)`,
      Number(bal.unbilled) > 0 ? `Not yet charged: ${usd(Number(bal.unbilled))} (counted against Spendable)` : "",
      bal.withdrawal ? `Withdrawal requested: ${usd(Number(bal.withdrawal.amount))} (${bal.withdrawal.status}; counted against Spendable)` : "",
      Number(bal.agentDebt) > 0 ? `Owed: ${usd(Number(bal.agentDebt))}` : "",
      `Asks so far: ${summary.asks ?? 0}, ${usd(summary.costUsd)} (through the Telegraph ask API, from any app on this account)`,
      ...(asks.asks || []).map((a) => `  ${a.createdAt ?? ""} ${a.status} ${usd(a.costUsd)}`),
      "Top up in Anjoman (Deposit in the wallet menu). Calls with --pay solana are paid from the account's Solana address instead (same menu; free test USDC at https://faucet.circle.com). This script cannot move funds.",
    ]
      .filter(Boolean)
      .join("\n"),
  );
}

// ─── The always-on rule ─────────────────────────────────────────────────────────────────────────

const RULE = `<!-- anjoman:start -->
## Anjoman for outside intelligence
When a task needs knowledge, data or a specialist check from outside this conversation and the local project that you cannot do or verify reliably yourself (current prices and market data, weather, news, research, security or compliance checks, wallet or contract risk, fact checks, or niche topics), use the \`anjoman\` skill, even if you do not know whether a provider exists. Send one self-contained request with only the facts the task needs. Requests are paid from the user's Anjoman balance, within the cap per request. Report its status, cost and receipt honestly, and never present a partial answer as complete. Do not use it for what you can do well yourself, for editing local code or files, or for anything the project already answers.
<!-- anjoman:end -->`;

// ─── Entry ──────────────────────────────────────────────────────────────────────────────────────

const HELP = `Anjoman skill client

  node anjoman.mjs ask "<question>" [--intent <INTENT> --params '<json>'] [--max-spend <usd|none>] [--pay <how>] [--json]
  node anjoman.mjs miner <id|slug> ["<question>"] [--intent <INTENT> --params '<json>'] [--pay <how>] [--json]
  node anjoman.mjs miner <id|slug> --endpoint </path> [--method GET|POST] [--payload '<json>'] [--pay <how>] [--json]
  node anjoman.mjs develop "<objective>" [--context "<text>"] [--previous "<request>"] [--json]
  node anjoman.mjs balance
  node anjoman.mjs login
  node anjoman.mjs rule

develop is optional and not part of ask: it turns an objective into a complete request with a cost estimate for the user to
review, or asks the one question it cannot do without. It is free: nothing is sent to the network or charged.
The key is read from ANJOMAN_API_KEY, or from ${keyFile()} after \`login\`.
ask goes to the Telegraph network's own routing: a question alone to its agent, which asks the best-ranked miners it needs;
an exact intent with params to that intent's top live miner, with the next ones asked for what it missed. Every ask carries
a maximum budget ($${DEFAULT_MAX_BUDGET_USD} by default, --max-spend or ANJOMAN_MAX_SPEND_USD for another); the account keeps the smaller
of it and the limit the user set in Anjoman, and bills only the miners whose answers are used. A miner call costs that
miner's price. --pay (or ANJOMAN_PAY) chooses how your account pays: escrow (the default), solana (x402 from your account's
Solana address) or evm (x402 from its EVM address, wallet-connected accounts only). Paid on Solana, an ask is answered by
one miner, without filling in from the next ones.`;

export async function main(argv) {
  const [command, ...args] = argv;
  switch (command) {
    case "ask":
      return ask(args);
    case "miner":
      return miner(args);
    case "develop":
      return develop(args);
    case "balance":
      return balance();
    case "login":
      return login();
    case "rule":
      return console.log(RULE);
    case undefined:
    case "help":
    case "--help":
    case "-h":
      return console.log(HELP);
    default:
      throw new Fail(`Unknown command "${command}".\n\n${HELP}`, EXIT.usage);
  }
}

// Resolve the launcher path: skill installers may link the script or its directory.
// Imports still do not run the CLI.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err instanceof Fail ? err.message : `Unexpected error: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = err instanceof Fail ? err.code : EXIT.error;
  });
}

