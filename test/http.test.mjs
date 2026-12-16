import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { loadConfig } from "../dist/config.js";
import { startHttp } from "../dist/http-server.js";

// A fake node and account API in one, and the hosted server in front of it.
const A = "anjoman_" + "a".repeat(40);
const B = "anjoman_" + "b".repeat(40);
const asks = []; // Authorization header of every paid ask the account received
const checks = []; // Authorization header of every key check
const other = []; // every other path the fake was asked for (node reads)
let fake, hosted, url, home;
const logs = [];

before(async () => {
  fake = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/asks/summary") {
        checks.push(req.headers.authorization);
        const ok = [`Bearer ${A}`, `Bearer ${B}`].includes(req.headers.authorization);
        res.statusCode = ok ? 200 : 401;
        return res.end(JSON.stringify(ok ? { effectiveBalance: "1" } : { message: "This API key is not recognised." }));
      }
      if (req.url === "/engine/ask") {
        asks.push(req.headers.authorization);
        return res.end(JSON.stringify({ result: { result: { price_usd: 1 }, cost_usd: 0.01, payments: [{}] }, receipt: { id: asks.length } }));
      }
      other.push(req.url);
      res.statusCode = 404;
      res.end("{}");
    });
  });
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  const node = `http://127.0.0.1:${fake.address().port}`;
  home = mkdtempSync(join(tmpdir(), "tg-http-"));
  // An operator key in the base config must never stand in for a user's missing one.
  const base = loadConfig({ TELEGRAPH_HOME: home, TELEGRAPH_URL: node, TELEGRAPH_API_URL: node, TELEGRAPH_API_KEY: "anjoman_" + "o".repeat(40) });
  hosted = await startHttp(base, { port: 0, host: "127.0.0.1", log: (l) => logs.push(l) });
  url = `http://127.0.0.1:${hosted.address().port}`;
});

after(() => {
  hosted?.close();
  fake?.close();
});

const post = (headers, body = "{}") => fetch(`${url}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers }, body });

async function client(key) {
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
  return c;
}

test("no key, a malformed key, and an operator key without a header are all refused with 401", async () => {
  for (const headers of [{}, { Authorization: "Bearer nope" }, { Authorization: "Basic abc" }]) {
    const r = await post(headers);
    assert.equal(r.status, 401);
    assert.match(r.headers.get("www-authenticate") || "", /Bearer/);
    assert.match((await r.json()).error.message, /anjoman\.ai\/dashboard\/api-keys/);
  }
  assert.equal(asks.length, 0);
});

test("health, server card, wrong method, unknown path and an oversized body", async () => {
  assert.equal((await (await fetch(`${url}/health`)).json()).ok, true);
  assert.equal((await (await fetch(`${url}/.well-known/mcp/server-card.json`)).json()).transport.path, "/mcp");
  const get = await fetch(`${url}/mcp`);
  assert.equal(get.status, 405);
  assert.equal(get.headers.get("allow"), "POST");
  assert.equal((await fetch(`${url}/nope`)).status, 404);
  assert.equal((await fetch(url + "/", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 401, "root path is the MCP endpoint too");
  assert.equal((await post({ Authorization: `Bearer ${A}` }, "x".repeat(1_100_000))).status, 413);
});

test("a user sees the 8 key-mode tools, no deposit, and telegraph_ask loads up front", async () => {
  const c = await client(A);
  const { tools } = await c.listTools();
  assert.equal(tools.length, 8);
  assert.ok(!tools.some((t) => t.name === "telegraph_deposit"));
  assert.deepEqual(tools.find((t) => t.name === "telegraph_ask")._meta, { "anthropic/alwaysLoad": true });
  await c.close();
});

test("each user pays with their own key, a repeat is not paid again, and daily counts are kept apart", async () => {
  const before = asks.length;
  const a = await client(A);
  const b = await client(B);
  const ask = { name: "telegraph_ask", arguments: { question: "btc price in usd" } };
  const ra = await a.callTool(ask);
  const rb = await b.callTool(ask);
  assert.ok(!ra.isError && !rb.isError, ra.content?.[0]?.text);
  assert.deepEqual(asks.slice(before), [`Bearer ${A}`, `Bearer ${B}`], "B is never handed A's answer");
  const again = await a.callTool(ask);
  assert.match(again.content[0].text, /not paid again/);
  assert.equal(asks.length, before + 2, "A's repeat made no new paid ask");
  for (const k of [A, B]) {
    const dir = createHash("sha256").update(k).digest("hex").slice(0, 32);
    assert.ok(existsSync(join(home, "keys", dir, "spend.json")), "each key has its own daily count");
  }
  await a.close();
  await b.close();
});

test("logs never hold a key", () => {
  const all = logs.join("\n");
  assert.ok(logs.length > 0);
  for (const k of [A, B, "anjoman_" + "o".repeat(40)]) assert.ok(!all.includes(k));
  assert.match(all, /key#[0-9a-f]{8}/);
});

test("a key that only looks right is refused, and nothing reaches the node", async () => {
  const before = other.length;
  const fake = "anjoman_" + "z".repeat(40);
  const r = await post({ Authorization: `Bearer ${fake}` }, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "telegraph_ranking", arguments: {} } }));
  assert.equal(r.status, 401);
  assert.equal(other.length, before, "no node read for an unknown key");
  assert.ok(checks.includes(`Bearer ${fake}`), "the account API was asked");
});

test("a good key is checked once, not on every request", () => {
  assert.equal(checks.filter((h) => h === `Bearer ${A}`).length, 1);
});

// Last: it trips the limit for this address.
test("too many refused keys from one address get 429", async () => {
  let last;
  for (let i = 0; i < 25; i++) last = await post({ Authorization: `Bearer anjoman_${String(i).padStart(30, "q")}` });
  assert.equal(last.status, 429);
});
