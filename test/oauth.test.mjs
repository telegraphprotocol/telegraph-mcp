import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { loadConfig } from "../dist/config.js";
import { startHttp } from "../dist/http-server.js";

const KEY = "anjoman_" + "a".repeat(40); // someone still using an API key
const TOKEN = "t".repeat(43); // signed in as "owner"
const RENEWED = "r".repeat(43); // the same account, after its token was renewed
const OTHER = "o".repeat(43); // signed in as someone else
const SHORT = "s".repeat(43); // a token with seconds left
const ACCOUNTS = { [TOKEN]: "owner", [RENEWED]: "owner", [OTHER]: "other", [SHORT]: "owner" };
const SECRET = "x".repeat(32);
const asks = []; // Authorization header of every paid ask
const exchanges = []; // every token the account API was asked about
let fake, hosted, url, home, down = false, intentsWait = 0, forgotten = "";

before(async () => {
  fake = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/oauth/exchange") {
        if (down || req.headers["x-mcp-secret"] !== SECRET) return res.writeHead(down ? 500 : 401).end("{}");
        const { token } = JSON.parse(body);
        exchanges.push(token);
        const account = ACCOUNTS[token];
        return res.end(JSON.stringify(account ? { active: true, key: `anjoman_mcp_${token}`, expiresIn: token === SHORT ? 5 : 600, account } : { active: false }));
      }
      if (req.url === "/asks/summary") {
        const auth = req.headers.authorization;
        const live = auth !== forgotten && (auth === `Bearer ${KEY}` || auth.startsWith("Bearer anjoman_mcp_"));
        return res.writeHead(live ? 200 : 401).end("{}");
      }
      if (req.url === "/engine/v1/intents") return setTimeout(() => res.end(JSON.stringify({ intents: [{ intent_name: "WEATHER_CHECK_TEMPERATURE" }] })), intentsWait);
      if (req.url === "/engine/ask") {
        if (req.headers.authorization === forgotten) return res.writeHead(401).end(JSON.stringify({ message: "This API key is not recognised." }));
        asks.push(req.headers.authorization);
        return res.end(JSON.stringify({ result: { result: { price_usd: 1 }, cost_usd: 0.01, payments: [{}] }, receipt: {} }));
      }
      res.writeHead(404).end("{}");
    });
  });
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  const node = `http://127.0.0.1:${fake.address().port}`;
  home = mkdtempSync(join(tmpdir(), "tg-oauth-"));
  const env = { TELEGRAPH_HOME: home, TELEGRAPH_URL: node, TELEGRAPH_API_URL: node, TELEGRAPH_PUBLIC_URL: "https://mcp.test", TELEGRAPH_OAUTH_SECRET: SECRET };
  hosted = await startHttp(loadConfig(env), { port: 0, host: "127.0.0.1", log: () => {} });
  url = `http://127.0.0.1:${hosted.address().port}`;
});
after(() => {
  hosted?.close();
  fake?.close();
});

const post = (token, path = "/mcp") =>
  fetch(url + path, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(token && { Authorization: `Bearer ${token}` }) }, body: "{}" });
async function client(token) {
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return c;
}

test("a 401 names the metadata of the address that was called, and that names the address and the account API", async () => {
  for (const [path, suffix] of [["/mcp", "/mcp"], ["/", ""]]) {
    const r = await post(undefined, path);
    assert.equal(r.status, 401);
    const header = r.headers.get("www-authenticate");
    assert.ok(header.includes(`resource_metadata="https://mcp.test/.well-known/oauth-protected-resource${suffix}", scope="telegraph"`), header);
    const doc = await (await fetch(`${url}/.well-known/oauth-protected-resource${suffix}`)).json();
    assert.equal(doc.resource, `https://mcp.test${suffix}`);
    assert.deepEqual(doc.authorization_servers, [`http://127.0.0.1:${fake.address().port}`]);
    assert.deepEqual(doc.scopes_supported, ["telegraph"]);
  }
  assert.equal((await fetch(`${url}/.well-known/oauth-protected-resource/other`)).status, 404);
});

test("someone signed in asks with the key they were given, never with the token the app sent", async () => {
  const c = await client(TOKEN);
  const { tools } = await c.listTools();
  assert.equal(tools.length, 8);
  for (const t of tools) assert.deepEqual(t._meta.securitySchemes, [{ type: "oauth2", scopes: ["telegraph"] }], t.name);
  assert.equal(tools.find((t) => t.name === "telegraph_ask")._meta["anthropic/alwaysLoad"], true);
  await c.callTool({ name: "telegraph_ask", arguments: { question: "btc price in usd" } });
  assert.deepEqual(asks, [`Bearer anjoman_mcp_${TOKEN}`]);
  assert.equal(exchanges.filter((t) => t === TOKEN).length, 1, "the token is checked once, not on every request");
  await c.close();
});

test("a renewed token is the same person: same daily count, a repeat is not paid again, and asks use the new key", async () => {
  const c = await client(RENEWED);
  const again = await c.callTool({ name: "telegraph_ask", arguments: { question: "btc price in usd" } });
  assert.match(again.content[0].text, /not paid again/);
  await c.callTool({ name: "telegraph_ask", arguments: { question: "eth price in usd" } });
  assert.deepEqual(asks.slice(1), [`Bearer anjoman_mcp_${RENEWED}`]);
  assert.equal(readdirSync(join(home, "keys")).length, 1, "one count for the account");
  await c.close();
});

test("another account shares nothing with the first", async () => {
  const c = await client(OTHER);
  const r = await c.callTool({ name: "telegraph_ask", arguments: { question: "btc price in usd" } });
  assert.doesNotMatch(r.content[0].text, /not paid again/);
  assert.equal(asks.at(-1), `Bearer anjoman_mcp_${OTHER}`);
  assert.equal(readdirSync(join(home, "keys")).length, 2);
  await c.close();
});

test("an ask that waits for the node still goes out with its own app's key when another app of the account calls meanwhile", async () => {
  const [first, second] = [await client(TOKEN), await client(RENEWED)];
  intentsWait = 200;
  const slow = first.callTool({ name: "telegraph_ask", arguments: { question: "is it raining in oslo", intent: "WEATHER_CHECK_TEMPERATURE" } });
  await new Promise((r) => setTimeout(r, 50));
  await second.listTools();
  await slow;
  intentsWait = 0;
  assert.equal(asks.at(-1), `Bearer anjoman_mcp_${TOKEN}`);
  await first.close();
  await second.close();
});

test("a key the account API no longer knows is dropped, so the next request gets a new one", async () => {
  const c = await client(TOKEN);
  const before = exchanges.length;
  forgotten = `Bearer anjoman_mcp_${TOKEN}`;
  assert.ok((await c.callTool({ name: "telegraph_ask", arguments: { question: "silver price in usd" } })).isError);
  forgotten = "";
  assert.ok(!(await c.callTool({ name: "telegraph_ask", arguments: { question: "silver price in usd" } })).isError);
  assert.equal(exchanges.length, before + 1);
  await c.close();
});

test("a disconnected app does not get another app's answer from the repeat guard", async () => {
  const [first, second] = [await client(TOKEN), await client(RENEWED)];
  const ask = { name: "telegraph_ask", arguments: { question: "platinum price in usd" } };
  await first.callTool(ask);
  const paid = asks.length;
  forgotten = `Bearer anjoman_mcp_${RENEWED}`;
  const r = await second.callTool(ask);
  forgotten = "";
  assert.ok(r.isError, r.content[0].text);
  assert.equal(asks.length, paid);
  await first.close();
  await second.close();
});

test("a token that is expired, revoked or for another server gets 401; one the account API cannot check gets 503", async () => {
  assert.equal((await post("z".repeat(43))).status, 401);
  assert.equal((await post("eyJ." + "j".repeat(400))).status, 401, "a token of another kind is not even sent on");
  assert.ok(!exchanges.some((t) => t.startsWith("eyJ")));
  down = true;
  assert.equal((await post("y".repeat(43))).status, 503);
  down = false;
});

test("a key that is about to end is not reused", async () => {
  await post(SHORT);
  await post(SHORT);
  assert.equal(exchanges.filter((t) => t === SHORT).length, 2);
});

test("an API key works as before", async () => {
  const c = await client(KEY);
  await c.callTool({ name: "telegraph_ask", arguments: { question: "gold price in usd" } });
  assert.equal(asks.at(-1), `Bearer ${KEY}`);
  assert.ok(!exchanges.includes(KEY));
  await c.close();
});

test("the two settings go together, and the address is checked", () => {
  assert.throws(() => loadConfig({ TELEGRAPH_PUBLIC_URL: "https://mcp.test" }), /set together/);
  assert.throws(() => loadConfig({ TELEGRAPH_PUBLIC_URL: "https://mcp.test/", TELEGRAPH_OAUTH_SECRET: SECRET }), /trailing slash/);
  assert.equal(loadConfig({}).oauth, undefined);
});

test("a refused token is remembered, and one address cannot send made-up tokens without end", async () => {
  const before = exchanges.length;
  for (let i = 0; i < 3; i++) assert.equal((await post("q".repeat(43))).status, 401);
  assert.equal(exchanges.length, before + 1);
  const statuses = [];
  for (let i = 0; i < 301; i++) statuses.push((await post(`junk-${String(i).padStart(40, "0")}`)).status);
  assert.equal(statuses.at(-1), 429);
  assert.ok(exchanges.length - before <= 300);
  assert.notEqual((await post(TOKEN)).status, 429, "someone signed in still gets through");
  assert.notEqual((await post(KEY)).status, 429, "and so does an API key");
});
