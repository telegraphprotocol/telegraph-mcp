import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { mkdtempSync, symlinkSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";

const SCRIPT = new URL("../skills/anjoman/scripts/anjoman.mjs", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const DEVELOPED = "Assess the investment potential of X. Establish who owns it, what can be invested in, and the material risks, with each figure's date and source.";

// A stand-in for the backend: it records what it was sent and plays whatever scenario the test sets.
let server;
let base;
const seen = [];
let scenario = "complete";

before(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : undefined });
      // The node's public miner list, read without a key to match a slug and an id.
      if (req.url === "/engine/v1/miners") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ miners: [{ id: 377, slug: "crypto-kraken", name: "Kraken Spot Price" }] }));
      }
      if (req.headers.authorization !== "Bearer anjoman_test_key") {
        res.writeHead(401, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ message: "Invalid API key" }));
      }
      if (req.url === "/develop") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify(scenario === "clarify" ? { type: "clarification", question: "Which Mount Morgan do you mean?" } : { type: "prompt", prompt: DEVELOPED }));
      }
      if (req.url === "/engine/ask" || req.url.startsWith("/engine/ask/")) {
        if (scenario === "empty-balance") {
          res.writeHead(400, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ message: "Insufficient escrow balance: you have $0.00 effective, this call costs $0.26." }));
        }
        if (scenario === "duplicate") {
          res.writeHead(409, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ message: "This request was already submitted. Its result is in your history; send a new idempotencyKey to ask again." }));
        }
        const partial = scenario === "partial";
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(
          JSON.stringify({
            result: {
              result: { price_usd: 61744, symbol: "BTC" },
              intent: "CRYPTO_PRICE_USD",
              miner_id: "377",
              miner_name: "Kraken Spot Price",
              cost_usd: 0.01,
              ...(req.url === "/engine/ask" ? { fulfillment: { status: partial ? "partial" : "complete", missing_ids: partial ? ["volume_24h"] : undefined, payments: [{ amount_uusdc: 10000, receipt_hash: "0xfeed" }] } } : {}),
            },
            receipt: { receipt_hash: "0xfeed", rail: "escrow" },
          }),
        );
      }
      if (req.url.startsWith("/engine/escrow/balance")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ effectiveBalance: "4.25", escrowBalance: "5", agentDebt: "0" }));
      }
      if (req.url === "/agent/spend/limit") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ limitUsd: 0.5 }));
      }
      if (req.url === "/asks/summary") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ asks: 2, costUsd: 0.02, needAttention: 1, unpriced: 0 }));
      }
      if (req.url.startsWith("/asks")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ asks: [{ status: "ok", fulfillment: "complete", costUsd: 0.01, createdAt: "2026-11-19T10:00:00Z" }], hasMore: false }));
      }
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: "not found" }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

const home = () => mkdtempSync(join(tmpdir(), "anjoman-skill-"));

function run(args, env = {}, input, script = SCRIPT) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...args], { env: { ...process.env, ANJOMAN_API_URL: base, ANJOMAN_HOME: home(), ANJOMAN_API_KEY: "anjoman_test_key", ANJOMAN_MAX_SPEND_USD: "", ...env } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => (stdout += c));
    child.stderr.on("data", (c) => (stderr += c));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

const lastDevelop = () => seen.findLast((r) => r.url === "/develop");
const lastEngine = () => seen.findLast((r) => r.url === "/engine/ask" || r.url.startsWith("/engine/ask/"));
const engineCalls = () => seen.filter((r) => r.url === "/engine/ask" || r.url.startsWith("/engine/ask/")).length;

test("ask develops the request, sends nothing to the network, and stops for the user's approval", async () => {
  scenario = "complete";
  const asked = engineCalls();
  const r = await run(["ask", "I want to know whether to invest in X"]);
  assert.equal(r.code, 3);
  assert.match(r.stdout, /^Assess the investment potential of X\./);
  assert.match(r.stdout, /Status: NOT SENT\. Nothing was charged\./);
  assert.match(r.stdout, /ask --approved/);
  assert.match(r.stdout, /Never send it, or a changed version, without the user's approval/);
  assert.deepEqual(lastDevelop().body, { objective: "I want to know whether to invest in X" });
  assert.equal(lastDevelop().auth, "Bearer anjoman_test_key");
  // Developing is free and reaches no paid endpoint.
  assert.equal(engineCalls(), asked);
});

test("a follow-up carries its context, and a revision carries the request it revises", async () => {
  scenario = "complete";
  await run(["ask", "and for Saudi Arabia only?", "--context", "Asked about the UAE; delivered 2026-12-01."]);
  assert.deepEqual(lastDevelop().body, { objective: "and for Saudi Arabia only?", context: "Asked about the UAE; delivered 2026-12-01." });
  await run(["ask", "only look at 2025 onward", "--previous", DEVELOPED]);
  assert.deepEqual(lastDevelop().body, { objective: "only look at 2025 onward", previousPrompt: DEVELOPED });
});

test("when a question is indispensable it is put to the user, and nothing is sent", async () => {
  scenario = "clarify";
  const r = await run(["ask", "invest in Mount Morgan"]);
  assert.equal(r.code, 3);
  assert.match(r.stdout, /^Which Mount Morgan do you mean\?/);
  assert.match(r.stdout, /one question/);
  assert.match(r.stdout, /Nothing was sent and nothing was charged/);
});

test("--json prints the developed request as one object", async () => {
  scenario = "complete";
  const r = await run(["ask", "x", "--json"]);
  assert.equal(r.code, 3);
  assert.deepEqual(JSON.parse(r.stdout), { status: "needs_approval", request: DEVELOPED });
  scenario = "clarify";
  assert.deepEqual(JSON.parse((await run(["ask", "x", "--json"])).stdout), { status: "needs_answer", question: "Which Mount Morgan do you mean?" });
});

test("an approved request is sent exactly as given, with a key that stops a repeat from being paid twice, and its result reported", async () => {
  scenario = "complete";
  const r = await run(["ask", "--approved", DEVELOPED]);
  assert.equal(r.code, 0, r.stderr);
  const { idempotencyKey, ...body } = lastEngine().body;
  assert.deepEqual(body, { query: DEVELOPED });
  assert.match(idempotencyKey, /^[0-9a-f]{32}:\d+$/);
  assert.equal(lastEngine().url, "/engine/ask");
  assert.equal(lastEngine().auth, "Bearer anjoman_test_key");
  assert.match(r.stdout, /price_usd: 61744/);
  assert.match(r.stdout, /— Anjoman · approved request —/);
  assert.match(r.stdout, /Status: complete/);
  assert.match(r.stdout, /Cost: \$0\.01/);
  assert.match(r.stdout, /Receipt: 0xfeed/);
});

test("the ceiling can be lowered or left to the default, and how the account pays can be chosen", async () => {
  scenario = "complete";
  // No ceiling of its own unless asked: the account's default ($0.26) and its limit apply.
  await run(["ask", "--approved", "x request"]);
  assert.equal("maxBudgetUsd" in lastEngine().body, false);
  await run(["ask", "--approved", "x request", "--max-spend", "0.1"]);
  assert.equal(lastEngine().body.maxBudgetUsd, 0.1);
  await run(["ask", "--approved", "x request"], { ANJOMAN_MAX_SPEND_USD: "0.05" });
  assert.equal(lastEngine().body.maxBudgetUsd, 0.05);
  await run(["ask", "--approved", "x request", "--max-spend", "none"], { ANJOMAN_MAX_SPEND_USD: "0.05" });
  assert.equal("maxBudgetUsd" in lastEngine().body, false);
  const bad = await run(["ask", "--approved", "x request", "--max-spend", "lots"]);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /positive number/);
  await run(["ask", "--approved", "x request", "--pay", "solana"]);
  assert.equal(lastEngine().body.paymentMethod, "x402");
  assert.equal(lastEngine().body.network, "solana");
});

test("a partial answer is flagged with what is missing, and --json carries the whole result", async () => {
  scenario = "partial";
  const r = await run(["ask", "--approved", "BTC price and its 24h volume"]);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /Status: PARTIAL/);
  assert.match(r.stdout, /Missing: volume_24h/);
  assert.match(r.stdout, /Do not present the answer as complete/);
  const j = JSON.parse((await run(["ask", "--approved", "x", "--json"])).stdout);
  assert.equal(j.status, "partial");
  assert.equal(j.costUsd, 0.01);
  assert.equal(j.receipt, "0xfeed");
});

test("a repeat of a request that was already sent is refused, and the agent is told not to send it again", async () => {
  scenario = "duplicate";
  const r = await run(["ask", "--approved", "x request"]);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /409 from \/engine\/ask: This request was already submitted/);
  assert.match(r.stderr, /do not send it again unless the user asks/);
});

test("a rejected key, or an empty balance, says what to do and exits 1", async () => {
  scenario = "complete";
  const wrong = await run(["ask", "x"], { ANJOMAN_API_KEY: "anjoman_wrong" });
  assert.equal(wrong.code, 1);
  assert.match(wrong.stderr, /401 from \/develop: Invalid API key/);
  assert.match(wrong.stderr, /rejected/);
  scenario = "empty-balance";
  const poor = await run(["ask", "--approved", "x request"]);
  assert.equal(poor.code, 1);
  assert.match(poor.stderr, /\$0\.00/);
  assert.match(poor.stderr, /Insufficient escrow balance/);
});

test("with no key it explains how to get one and never calls the API", async () => {
  const before = seen.length;
  const r = await run(["ask", "x"], { ANJOMAN_API_KEY: "", TELEGRAPH_API_KEY: "" });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /No Anjoman API key/);
  assert.match(r.stderr, /dashboard\/api-keys/);
  assert.equal(seen.length, before);
});

test("ask needs a request, and an approved one needs its text", async () => {
  assert.equal((await run(["ask"])).code, 2);
  assert.equal((await run(["ask", "--approved"])).code, 2);
});

test("login stores the key privately and later requests use it; the key is never printed", async () => {
  const dir = home();
  const login = await run(["login"], { ANJOMAN_HOME: dir, ANJOMAN_API_KEY: "" }, "anjoman_test_key\n");
  assert.equal(login.code, 0);
  assert.equal(readFileSync(join(dir, "key"), "utf8").trim(), "anjoman_test_key");
  assert.doesNotMatch(login.stdout + login.stderr, /anjoman_test_key/);
  scenario = "complete";
  const r = await run(["ask", "x"], { ANJOMAN_HOME: dir, ANJOMAN_API_KEY: "" });
  assert.equal(r.code, 3);
  assert.equal(lastDevelop().auth, "Bearer anjoman_test_key");
  assert.doesNotMatch(r.stdout + r.stderr, /anjoman_test_key/);
});

test("balance shows what is spendable, what the requests cost and the last few", async () => {
  const b = await run(["balance"]);
  assert.match(b.stdout, /Spendable: \$4\.25/);
  assert.match(b.stdout, /Spend limit per message: \$0\.50 \(set by the user in Anjoman\)/);
  assert.match(b.stdout, /Spent so far: \$0\.02 on 2 requests \(1 did not end well\)/);
  assert.match(b.stdout, /2026-11-19T10:00:00Z ok \(complete\) \$0\.01/);
});

test("auto sends an auto-routed ask with the key and no budget of its own, and reports the fields, miner, cost and receipt", async () => {
  scenario = "complete";
  const r = await run(["auto", "What is the BTC price in USD?"]);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(lastEngine(), { method: "POST", url: "/engine/ask", auth: "Bearer anjoman_test_key", body: { query: "What is the BTC price in USD?" } });
  assert.match(r.stdout, /price_usd: 61744/);
  assert.match(r.stdout, /— Anjoman · auto-routed ask —/);
  assert.match(r.stdout, /Status: complete/);
  assert.match(r.stdout, /Miner: Kraken Spot Price \(id 377\)/);
  assert.match(r.stdout, /Cost: \$0\.01/);
  assert.match(r.stdout, /Receipt: 0xfeed/);
});

test("auto takes an exact intent with params, and flags a partial answer with what is missing", async () => {
  scenario = "partial";
  const r = await run(["auto", "--intent", "crypto_price_usd", "--params", '{"symbol":"BTC"}']);
  assert.deepEqual(lastEngine().body, { intent: "CRYPTO_PRICE_USD", params: { symbol: "BTC" } });
  assert.match(r.stdout, /Status: PARTIAL/);
  assert.match(r.stdout, /Missing: volume_24h/);
});

test("miner sends the slug for a question and the id for the miner's own endpoint, looking up whichever is missing", async () => {
  scenario = "complete";
  const q = await run(["miner", "crypto-kraken", "BTC price"], { ANJOMAN_NODE_URL: base });
  assert.equal(q.code, 0, q.stderr);
  assert.deepEqual(lastEngine(), { method: "POST", url: "/engine/ask/crypto-kraken", auth: "Bearer anjoman_test_key", body: { query: "BTC price" } });
  assert.match(q.stdout, /— Anjoman · miner call —/);
  assert.match(q.stdout, /Miner: Kraken Spot Price \(id 377\)/);
  await run(["miner", "377", "BTC price"], { ANJOMAN_NODE_URL: base });
  assert.equal(lastEngine().url, "/engine/ask/crypto-kraken");
  await run(["miner", "crypto-kraken", "--endpoint", "/price"], { ANJOMAN_NODE_URL: base });
  assert.equal(lastEngine().url, "/engine/ask/377");
  await run(["miner", "377", "--endpoint", "/price", "--method", "GET", "--payload", '{"s":"BTC"}'], { ANJOMAN_NODE_URL: base });
  assert.equal(lastEngine().url, "/engine/ask/377");
  assert.deepEqual(lastEngine().body, { method: "GET", endpoint: "/price", payload: { s: "BTC" } });
});

test("auto and miner pass the API's reason on and exit 1 when the account cannot pay", async () => {
  scenario = "empty-balance";
  const r = await run(["auto", "BTC price"]);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /400 from \/engine\/ask: Insufficient escrow balance/);
});

test("auto and miner need a question or an intent with params, and miner needs a miner", async () => {
  assert.equal((await run(["auto"])).code, 2);
  assert.equal((await run(["auto", "--params", '{"a":1}'])).code, 2);
  assert.equal((await run(["miner"])).code, 2);
  assert.equal((await run(["auto", "--params", "not json", "--intent", "X"])).code, 2);
});

test("the copy under .agents/skills is identical to skills/, so the two cannot drift", () => {
  for (const file of ["SKILL.md", "scripts/anjoman.mjs"]) {
    const a = readFileSync(new URL(`../skills/anjoman/${file}`, import.meta.url), "utf8");
    const b = readFileSync(new URL(`../.agents/skills/anjoman/${file}`, import.meta.url), "utf8");
    assert.equal(b, a, `${file} differs between skills/anjoman and .agents/skills/anjoman`);
  }
});

test("the always-on rule is marked so it can be found and removed, and says to get the user's approval before sending", async () => {
  const r = await run(["rule"]);
  assert.match(r.stdout, /<!-- anjoman:start -->[\s\S]*<!-- anjoman:end -->/);
  assert.match(r.stdout, /only once they approve that exact text/);
  // A Windows checkout may have CRLF line endings; the file in git is LF.
  const skill = readFileSync(new URL("../skills/anjoman/SKILL.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const front = /^---\n([\s\S]*?)\n---/.exec(skill)?.[1] ?? "";
  assert.match(front, /^name: anjoman$/m);
  const description = /^description: (.+)$/m.exec(front)?.[1] ?? "";
  assert.ok(description.length > 100 && description.length <= 1024, `description is ${description.length} characters`);
});

test("a symlinked skill directory runs help, login, balance and ask", async () => {
  const dir = home();
  const linked = join(dir, "linked skill scripts");
  symlinkSync(dirname(SCRIPT), linked, "dir");
  const script = join(linked, "anjoman.mjs");
  const help = await run(["help"], {}, undefined, script);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /Anjoman skill client/);
  const auth = home();
  const env = { ANJOMAN_HOME: auth, ANJOMAN_API_KEY: "", TELEGRAPH_API_KEY: "" };
  const login = await run(["login"], env, "anjoman_test_key\n", script);
  assert.equal(login.code, 0);
  assert.equal(readFileSync(join(auth, "key"), "utf8").trim(), "anjoman_test_key");
  assert.equal(statSync(join(auth, "key")).mode & 0o777, 0o600);
  assert.doesNotMatch(login.stdout + login.stderr, /anjoman_test_key/);
  const balance = await run(["balance"], env, undefined, script);
  assert.match(balance.stdout, /Spendable: \$4\.25/);
  scenario = "complete";
  const ask = await run(["ask", "BTC price", "--json"], env, undefined, script);
  assert.equal(ask.code, 3);
  assert.equal(JSON.parse(ask.stdout).status, "needs_approval");
  const sent = await run(["ask", "--approved", "BTC price", "--json"], env, undefined, script);
  assert.equal(sent.code, 0);
  assert.equal(JSON.parse(sent.stdout).receipt, "0xfeed");
});

test("importing the symlinked helper does not execute its CLI", async () => {
  const linked = join(home(), "linked-helper.mjs");
  symlinkSync(SCRIPT, linked);
  const result = await new Promise((resolve) => {
    execFile(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(pathToFileURL(linked).href)})`],
      (error, stdout, stderr) => resolve({ error, stdout, stderr }));
  });
  assert.equal(result.error, null);
  assert.equal(result.stdout + result.stderr, "");
});
