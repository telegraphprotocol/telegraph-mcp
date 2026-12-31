import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, existsSync, mkdtempSync, symlinkSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { pathToFileURL } from "node:url";

const SCRIPT = new URL("../skills/anjoman/scripts/anjoman.mjs", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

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
      const json = (status, value) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(value));
      };
      // The node's public miner list, read without a key to match a slug and an id.
      if (req.url === "/engine/v1/miners") return json(200, { miners: [{ id: 377, slug: "crypto-kraken", name: "Kraken Spot Price" }] });
      if (req.headers.authorization !== "Bearer anjoman_test_key") return json(401, { message: "Invalid API key" });
      if (req.url === "/engine/ask" || req.url.startsWith("/engine/ask/")) {
        if (scenario === "empty-balance") return json(400, { message: "Insufficient escrow balance: you have $0.00 effective, this call costs $0.26." });
        const partial = scenario === "partial";
        return json(200, {
          result: {
            result: { price_usd: 61744, symbol: "BTC" },
            intent: "CRYPTO_PRICE_USD",
            miner_id: "377",
            miner_name: "Kraken Spot Price",
            cost_usd: 0.01,
            ...(req.url === "/engine/ask" ? { fulfillment: { status: partial ? "partial" : "complete", missing_ids: partial ? ["volume_24h"] : undefined, payments: [{ amount_uusdc: 10000, receipt_hash: "0xfeed" }] } } : {}),
          },
          receipt: { receipt_hash: "0xfeed", rail: "escrow" },
        });
      }
      if (req.url === "/develop") {
        if (scenario === "clarify") return json(200, { type: "clarification", question: "Which city?" });
        return json(200, { type: "prompt", prompt: "Establish the current BTC price in US dollars from an authoritative market source, and state when it was observed.", complexity: "easy", estimatedCostUsd: { min: 0.01, max: 0.03 } });
      }
      if (req.url === "/engine/escrow/balance") return json(200, { effectiveBalance: "4.25", escrowBalance: "5", agentDebt: "0" });
      if (req.url === "/agent/spend/limit") return json(200, { limitUsd: 0.5 });
      if (req.url === "/asks/summary") return json(200, { asks: 3, costUsd: 0.03, needAttention: 0, unpriced: 0 });
      if (req.url.startsWith("/asks")) return json(200, { asks: [{ id: "a1", prompt: "private", status: "ok", costUsd: 0.01, createdAt: "2026-12-14T11:32:41Z" }], hasMore: false });
      json(404, { message: "not found" });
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

const lastEngine = () => seen.findLast((r) => r.url === "/engine/ask" || r.url.startsWith("/engine/ask/"));

test("ask goes to the network's own ask with the key and a max budget, and reports the fields, miner, cost and receipt", async () => {
  scenario = "complete";
  const r = await run(["ask", "What is the BTC price in USD?"]);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(lastEngine(), { method: "POST", url: "/engine/ask", auth: "Bearer anjoman_test_key", body: { query: "What is the BTC price in USD?", maxBudgetUsd: 0.26 } });
  assert.match(r.stdout, /price_usd: 61744/);
  assert.match(r.stdout, /— Anjoman · ask —/);
  assert.match(r.stdout, /Status: complete/);
  assert.match(r.stdout, /Miner: Kraken Spot Price \(id 377\)/);
  assert.match(r.stdout, /Cost: \$0\.01/);
  assert.match(r.stdout, /Receipt: 0xfeed/);
});

test("one path: ask never goes to Anjoman's agent, and the agent-only commands and options are gone", async () => {
  scenario = "complete";
  const before = seen.length;
  await run(["ask", "x"]);
  assert.equal(seen.slice(before).some((r) => r.url.startsWith("/agent/chat") || r.url.startsWith("/agent/jobs")), false);
  for (const args of [["auto", "x"], ["job", "j1"], ["cancel", "j1"]]) {
    const r = await run(args);
    assert.equal(r.code, 2, `${args[0]} should be unknown`);
    assert.match(r.stderr, /Unknown command/);
  }
  // An instruction file written from the old rule still sends --conversation: the ask runs, alone, and says so.
  const conv = await run(["ask", "and in euros?", "--conversation", "c1", "--wait", "2", "--quiet"]);
  assert.equal(conv.code, 0, conv.stderr);
  assert.match(conv.stderr, /follow-ups are no longer kept/);
  assert.equal("conversationId" in lastEngine().body, false, "nothing about a conversation is sent");
});

test("the max budget can be lowered for one ask or every ask, or left to the account, and must be a positive amount", async () => {
  scenario = "complete";
  await run(["ask", "x", "--max-spend", "0.05"]);
  assert.equal(lastEngine().body.maxBudgetUsd, 0.05);
  await run(["ask", "x"], { ANJOMAN_MAX_SPEND_USD: "0.1" });
  assert.equal(lastEngine().body.maxBudgetUsd, 0.1);
  await run(["ask", "x", "--max-spend", "none"]);
  assert.equal("maxBudgetUsd" in lastEngine().body, false);
  for (const v of ["lots", "0", "0.005"]) {
    const bad = await run(["ask", "x", "--max-spend", v]);
    assert.equal(bad.code, 2, `--max-spend ${v} should be refused here, before any request`);
    assert.match(bad.stderr, /at least \$0\.01/);
  }
});

test("ask takes an exact intent with params, and flags a partial answer with what is missing", async () => {
  scenario = "partial";
  const r = await run(["ask", "--intent", "crypto_price_usd", "--params", '{"symbol":"BTC"}']);
  assert.deepEqual(lastEngine().body, { intent: "CRYPTO_PRICE_USD", params: { symbol: "BTC" }, maxBudgetUsd: 0.26 });
  assert.match(r.stdout, /Status: PARTIAL/);
  assert.match(r.stdout, /Missing: volume_24h/);
  assert.match(r.stdout, /Do not present the answer as complete/);
});

test("--json prints the whole result as one object", async () => {
  scenario = "complete";
  const r = await run(["ask", "x", "--json"]);
  const out = JSON.parse(r.stdout);
  assert.equal(out.kind, "ask");
  assert.equal(out.costUsd, 0.01);
  assert.equal(out.receipt, "0xfeed");
  assert.equal(r.stderr, "");
});

test("a rejected key, or an empty balance, says what to do and exits 1", async () => {
  scenario = "complete";
  const wrong = await run(["ask", "x"], { ANJOMAN_API_KEY: "anjoman_wrong" });
  assert.equal(wrong.code, 1);
  assert.match(wrong.stderr, /401 from \/engine\/ask: Invalid API key/);
  assert.match(wrong.stderr, /rejected/);
  scenario = "empty-balance";
  const poor = await run(["ask", "x"]);
  assert.equal(poor.code, 1);
  assert.match(poor.stderr, /400 from \/engine\/ask: Insufficient escrow balance/);
});

test("with no key it explains how to get one and never calls the API", async () => {
  const before = seen.length;
  const r = await run(["ask", "x"], { ANJOMAN_API_KEY: "", TELEGRAPH_API_KEY: "" });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /No Anjoman API key/);
  assert.match(r.stderr, /dashboard\/api-keys/);
  assert.equal(seen.length, before);
});

test("login stores the key privately and later requests use it; the key is never printed", async () => {
  const dir = home();
  const login = await run(["login"], { ANJOMAN_HOME: dir, ANJOMAN_API_KEY: "" }, "anjoman_test_key\n");
  assert.equal(login.code, 0);
  assert.equal(readFileSync(join(dir, "key"), "utf8").trim(), "anjoman_test_key");
  assert.doesNotMatch(login.stdout + login.stderr, /anjoman_test_key/);
  scenario = "complete";
  const r = await run(["ask", "x"], { ANJOMAN_HOME: dir, ANJOMAN_API_KEY: "" });
  assert.equal(r.code, 0);
  assert.doesNotMatch(r.stdout + r.stderr, /anjoman_test_key/);
});

test("balance shows what is spendable, the user's limit, and the asks from /asks without the question text", async () => {
  const b = await run(["balance"]);
  assert.match(b.stdout, /Spendable: \$4\.25/);
  assert.match(b.stdout, /Spend limit per message: \$0\.50 \(set by the user in Anjoman\)/);
  assert.match(b.stdout, /Asks so far: 3, \$0\.03 \(through the Telegraph ask API, from any app on this account\)/);
  assert.match(b.stdout, /2026-12-14T11:32:41Z ok \$0\.01/);
  assert.doesNotMatch(b.stdout, /private/);
});

test("miner sends the slug for a question and the id for the miner's own endpoint, with no budget", async () => {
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
  assert.deepEqual(lastEngine().body, { method: "GET", endpoint: "/price", payload: { s: "BTC" } });
});

test("develop is optional: it sends the objective to /develop, shows the request and estimate, sends nothing to the network, and ask never calls it", async () => {
  scenario = "complete";
  let before = seen.length;
  const r = await run(["develop", "What is the BTC price?", "--context", "The user holds BTC.", "--previous", "An older request."]);
  assert.equal(r.code, 0, r.stderr);
  const sent = seen.slice(before);
  assert.deepEqual(sent, [{ method: "POST", url: "/develop", auth: "Bearer anjoman_test_key", body: { objective: "What is the BTC price?", context: "The user holds BTC.", previousPrompt: "An older request." } }]);
  assert.match(r.stdout, /Establish the current BTC price/);
  assert.match(r.stdout, /— Anjoman · develop —/);
  assert.match(r.stdout, /Nothing was sent or charged/);
  assert.match(r.stdout, /Complexity: easy/);
  assert.match(r.stdout, /Estimated cost: \$0\.01 to \$0\.03/);
  assert.match(r.stdout, /node anjoman\.mjs ask/);

  // Without the optional flags only the objective is sent.
  before = seen.length;
  await run(["develop", "What is the BTC price?"]);
  assert.deepEqual(seen.slice(before)[0].body, { objective: "What is the BTC price?" });

  // A plain ask does not develop first.
  before = seen.length;
  await run(["ask", "What is the BTC price?"]);
  assert.equal(seen.slice(before).some((q) => q.url === "/develop"), false);

  const json = await run(["develop", "What is the BTC price?", "--json"]);
  assert.equal(JSON.parse(json.stdout).type, "prompt");
});

test("develop prints the one clarifying question and how to answer it, and needs an objective", async () => {
  scenario = "clarify";
  const r = await run(["develop", "Find me a flight"]);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Question: Which city\?/);
  assert.match(r.stdout, /Answer to "Which city\?": <the user's answer>/);
  assert.match(r.stdout, /Nothing was sent or charged/);
  scenario = "complete";
  assert.equal((await run(["develop"])).code, 2);
  const bad = await run(["develop", "x"], { ANJOMAN_API_KEY: "anjoman_wrong_key" });
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /401 from \/develop/);
});

test("ask and miner need a question or an intent with params, and miner needs a miner", async () => {
  assert.equal((await run(["ask"])).code, 2);
  assert.equal((await run(["ask", "--params", '{"a":1}'])).code, 2);
  assert.equal((await run(["miner"])).code, 2);
  assert.equal((await run(["ask", "--params", "not json", "--intent", "X"])).code, 2);
});

test("there is one skill: the telegraph skill is gone, and the copy under .agents/skills is identical to skills/", () => {
  for (const dir of ["skills/telegraph", ".agents/skills/telegraph"]) {
    assert.equal(existsSync(new URL(`../${dir}`, import.meta.url)), false, `${dir} should not exist`);
  }
  for (const file of ["SKILL.md", "scripts/anjoman.mjs"]) {
    const a = readFileSync(new URL(`../skills/anjoman/${file}`, import.meta.url), "utf8");
    const b = readFileSync(new URL(`../.agents/skills/anjoman/${file}`, import.meta.url), "utf8");
    assert.equal(b, a, `${file} differs between skills/anjoman and .agents/skills/anjoman`);
  }
  const listing = JSON.parse(readFileSync(new URL("../skills.sh.json", import.meta.url), "utf8"));
  assert.deepEqual(listing.groupings.flatMap((g) => g.skills), ["anjoman"]);
});

test("the always-on rule is marked so it can be found and removed, and the skill file is well formed", async () => {
  const r = await run(["rule"]);
  assert.match(r.stdout, /<!-- anjoman:start -->[\s\S]*<!-- anjoman:end -->/);
  assert.match(r.stdout, /Requests are paid/, "the rule counts as a yes to paid requests, so it says they are paid");
  assert.doesNotMatch(r.stdout, /conversation id/);
  // A Windows checkout may have CRLF line endings; the file in git is LF.
  const skill = readFileSync(new URL("../skills/anjoman/SKILL.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const front = /^---\n([\s\S]*?)\n---/.exec(skill)?.[1] ?? "";
  assert.match(front, /^name: anjoman$/m);
  const description = /^description: (.+)$/m.exec(front)?.[1] ?? "";
  assert.ok(description.length > 100 && description.length <= 1024, `description is ${description.length} characters`);
  // skills.sh's Snyk audit rated the skill Critical for sending paid requests nobody asked for, which blocks installs.
  assert.match(description, /paid .*get the user's agreement/);
  assert.doesNotMatch(description, /even when the user never mentions/);
  assert.doesNotMatch(skill, /--conversation|anjoman\.mjs (auto|job|cancel)\b/, "the skill text names no removed command");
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
  assert.equal(ask.code, 0);
  assert.equal(JSON.parse(ask.stdout).receipt, "0xfeed");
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
