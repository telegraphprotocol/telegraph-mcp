import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { API_KEY_RE, type Config } from "./config.js";
import { challenge, isChecked, resourceMetadata, signedIn } from "./oauth.js";
import { createServer, INSTRUCTIONS, TITLE, VERSION, WEBSITE } from "./tools.js";

// Hosted: one process serves many users over Streamable HTTP. Each request carries the user's own Anjoman API key
// (Authorization: Bearer anjoman_…) and gets its own MCP server built for that key, so nothing one user does reaches
// another. With OAuth set up, the bearer may also be a token from signing in (src/oauth.ts).
// Key mode only: no wallet, no deposit tool, and never an operator key standing in for a missing one.

const MAX_BODY = 1_000_000; // bytes of one request
const keyId = (key: string) => createHash("sha256").update(key).digest("hex");

// A key that only looks right must not get through: the account API confirms it once (/asks/summary reads the
// account database only, so a node outage does not lock users out), and the answer is kept for a while (by key hash,
// never the key) so a busy user costs one check per window. Each check is counted against the caller's address before
// it is sent (and given back if the key works), so more than 20 unconfirmed keys a minute from one address get 429,
// at once or one by one. A request with no key, or a key already confirmed, costs the account API nothing and is never limited.
const VALID_MS = 10 * 60_000;
const INVALID_MS = 60_000;
const MAX_REFUSED_PER_MIN = 20;
// Tokens from signing in are counted apart and far higher: everyone using Claude or ChatGPT comes from a few of their
// addresses, and each sends an expired token about once an hour before it renews.
const MAX_REFUSED_TOKENS_PER_MIN = 300;
const checked = new Map<string, { ok: boolean; until: number; pending?: Promise<boolean> }>();
const refused = new Map<string, { n: number; since: number }>();

async function keyIsLive(apiUrl: string, key: string): Promise<boolean | "unreachable"> {
  const id = keyId(key);
  const hit = checked.get(id);
  if (hit?.pending) return hit.pending.catch(() => "unreachable" as const);
  if (hit && hit.until > Date.now()) return hit.ok;
  const pending = fetch(`${apiUrl}/asks/summary`, {
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  }).then(
    (r) => {
      // Only 401/403 mean the key is bad. Anything else (the account API's own rate limit, an outage) is not the key's fault.
      if (r.status === 401 || r.status === 403) return false;
      if (!r.ok) throw new Error(`status ${r.status}`);
      return true;
    },
  );
  checked.set(id, { ok: false, until: 0, pending });
  try {
    const ok = await pending;
    if (checked.size > 10_000) for (const [k, v] of checked) if (v.until < Date.now()) checked.delete(k);
    checked.set(id, { ok, until: Date.now() + (ok ? VALID_MS : INVALID_MS) });
    return ok;
  } catch {
    checked.delete(id); // not answered: ask again next time rather than remember a guess
    return "unreachable";
  }
}

function tooManyRefused(ip: string, max = MAX_REFUSED_PER_MIN): boolean {
  const r = refused.get(ip);
  return !!r && Date.now() - r.since < 60_000 && r.n >= max;
}
function noteRefused(ip: string) {
  const r = refused.get(ip);
  if (!r || Date.now() - r.since >= 60_000) {
    if (refused.size > 10_000) for (const [k, v] of refused) if (Date.now() - v.since >= 60_000) refused.delete(k);
    if (refused.size > 10_000) refused.clear(); // shortcut: memory cap when 10,000 callers are all active at once; a shared store if that ever happens
    refused.set(ip, { n: 1, since: Date.now() });
  } else r.n++;
}
function forgive(ip: string) {
  const r = refused.get(ip);
  if (r && r.n > 0) r.n--;
}
const knownGood = (key: string) => {
  const hit = checked.get(keyId(key));
  return !!hit && hit.ok && hit.until > Date.now();
};

// Behind a proxy every request comes from the proxy, so the caller is the address the proxy added: the last entry of
// X-Forwarded-For (earlier entries are whatever the caller sent). Only trusted when the operator says a proxy is in front,
// and only from a loopback or private address (where a proxy, or Docker's port mapping, connects from): a caller reaching
// an open port from the internet cannot pick its own address.
const PRIVATE = /^(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|^(::1$|f[cd])/i;
export function callerAddress(req: Pick<IncomingMessage, "headers" | "socket">, trustProxy?: boolean): string {
  const socket = req.socket.remoteAddress || "?";
  const forwarded = trustProxy && PRIVATE.test(socket) ? String(req.headers["x-forwarded-for"] || "").split(",").pop()?.trim() : "";
  return forwarded || socket;
}

export interface HttpOptions {
  port: number;
  host: string;
  trustProxy?: boolean; // a proxy in front sets X-Forwarded-For (TELEGRAPH_TRUST_PROXY=1)
  log?: (line: string) => void;
}

export function startHttp(base: Config, opts: HttpOptions): Promise<Server> {
  const log = opts.log ?? ((l: string) => console.error(l));
  const http = createHttpServer((req, res) => {
    const started = Date.now();
    let who = "-";
    res.on("finish", () => log(`[telegraph-mcp] ${req.method} ${req.url?.split("?")[0]} ${res.statusCode} ${Date.now() - started}ms key#${who}`));
    handle(base, req, res, opts.trustProxy, (k) => (who = keyId(k).slice(0, 8))).catch((e) => {
      log(`[telegraph-mcp] error: ${e?.message || e}`);
      if (!res.headersSent) send(res, 500, rpcError(-32603, "Internal error."));
      else res.end();
    });
  });
  return new Promise((resolve) => {
    http.listen(opts.port, opts.host, () => {
      const a = http.address();
      log(`[telegraph-mcp] v${VERSION} hosted on ${typeof a === "object" && a ? `${a.address}:${a.port}` : opts.port}; node ${base.url}; account API ${base.apiUrl}`);
      resolve(http);
    });
  });
}

async function handle(base: Config, req: IncomingMessage, res: ServerResponse, trustProxy: boolean | undefined, seen: (key: string) => void) {
  const path = (req.url || "/").split("?")[0];
  if (req.method === "GET" && path === "/health") return send(res, 200, { ok: true, version: VERSION });
  if (req.method === "GET" && path === "/.well-known/mcp/server-card.json") return send(res, 200, serverCard());
  const metadata = req.method === "GET" && resourceMetadata(base, path);
  if (metadata) return send(res, 200, metadata);
  // The MCP endpoint answers at /mcp and at the root, so a bare host URL works too.
  if (path !== "/mcp" && path !== "/") return send(res, 404, { error: "Not found. MCP clients connect to POST /mcp with an Anjoman API key." });
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return send(res, 405, rpcError(-32000, "Method not allowed: this server takes POST /mcp only (no sessions)."));
  }

  const key = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || "")?.[1];
  let live: boolean | "unreachable" = false;
  let account: string | undefined; // set when the person signed in rather than sent a key
  let apiKey = key;
  if (key && API_KEY_RE.test(key)) {
    if (knownGood(key)) live = true;
    else {
      const ip = callerAddress(req, trustProxy);
      if (tooManyRefused(ip)) return send(res, 429, rpcError(-32002, "Too many new API keys to check from this address. Wait a minute."));
      noteRefused(ip); // before the check, so many new keys sent at once are counted too
      live = await keyIsLive(base.apiUrl, key);
      if (live !== false) forgive(ip);
    }
  } else if (key && base.oauth) {
    const from = `token:${callerAddress(req, trustProxy)}`;
    const known = isChecked(key);
    if (!known) {
      if (tooManyRefused(from, MAX_REFUSED_TOKENS_PER_MIN)) return send(res, 429, rpcError(-32002, "Too many new sign-ins to check from this address. Wait a minute."));
      noteRefused(from); // before the check, as above
    }
    const found = await signedIn(base, key);
    if (!known && found !== false) forgive(from);
    if (typeof found === "object") {
      ({ account, key: apiKey } = found);
      live = true;
    } else live = found;
  }
  if (live === "unreachable") return send(res, 503, rpcError(-32003, "Could not confirm the sign-in with Anjoman just now. Try again shortly."));
  if (!key || !live) {
    res.setHeader(
      "WWW-Authenticate",
      'Bearer realm="telegraph", error="invalid_token", error_description="An Anjoman API key is needed: create one at https://anjoman.ai/dashboard/api-keys"' +
        challenge(base, path),
    );
    return send(
      res,
      401,
      rpcError(
        -32001,
        "An Anjoman API key that works is needed: send it as the header Authorization: Bearer anjoman_… " +
          "(create one at https://anjoman.ai/dashboard/api-keys; a revoked or expired key is refused).",
      ),
    );
  }
  seen(key);

  if (Number(req.headers["content-length"]) > MAX_BODY) return send(res, 413, rpcError(-32600, `Request too large (over ${MAX_BODY} bytes).`));
  const body = await readBody(req);
  if (body === TOO_BIG) return send(res, 413, rpcError(-32600, `Request too large (over ${MAX_BODY} bytes).`));
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return send(res, 400, rpcError(-32700, "Parse error: the body is not JSON."));
  }

  // This user's own config: their key (or the one their sign-in was given), a home folder of their own for the daily
  // count, no wallet of any kind.
  const cfg: Config = {
    ...base,
    apiKey,
    account,
    hosted: true,
    agentDeposit: false,
    privateKey: undefined,
    home: join(base.home, "keys", keyId(account ? `account:${account}` : key).slice(0, 32)),
  };
  const { server } = createServer(cfg);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, parsed);
}

const TOO_BIG = Symbol("too big");
function readBody(req: IncomingMessage): Promise<string | typeof TOO_BIG> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let n = 0;
    // Past the limit the rest is read and dropped, so the 413 still reaches the client.
    req.on("data", (c: Buffer) => {
      n += c.length;
      if (n <= MAX_BODY) chunks.push(c);
    });
    req.on("end", () => resolve(n > MAX_BODY ? TOO_BIG : Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

const rpcError = (code: number, message: string) => ({ jsonrpc: "2.0", error: { code, message }, id: null });

function serverCard() {
  return {
    name: "io.github.telegraphprotocol/telegraph",
    title: TITLE,
    websiteUrl: WEBSITE,
    version: VERSION,
    description: INSTRUCTIONS.split(". ")[0] + ".",
    transport: { type: "streamable-http", path: "/mcp" },
    authentication: { type: "bearer", header: "Authorization", format: "Bearer anjoman_…", get: "https://anjoman.ai/dashboard/api-keys" },
    repository: "https://github.com/telegraphprotocol/telegraph-mcp",
  };
}
