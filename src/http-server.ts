import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { API_KEY_RE, type Config } from "./config.js";
import { createServer, INSTRUCTIONS, TITLE, VERSION, WEBSITE } from "./tools.js";

// Hosted: one process serves many users over Streamable HTTP. Each request carries the user's own Anjoman API key
// (Authorization: Bearer anjoman_…) and gets its own MCP server built for that key, so nothing one user does reaches
// another. Key mode only: no wallet, no deposit tool, and never an operator key standing in for a missing one.

const MAX_BODY = 1_000_000; // bytes of one request
const keyId = (key: string) => createHash("sha256").update(key).digest("hex");

// A key that only looks right must not get through: the account API confirms it once (/asks/summary reads the
// account database only, so a node outage does not lock users out), and the answer is kept for a while (by key hash,
// never the key) so a busy user costs one check per window. Too many refused keys from one address
// in a minute get 429, so random keys cannot be tried at speed.
const VALID_MS = 10 * 60_000;
const INVALID_MS = 60_000;
const MAX_REFUSED_PER_MIN = 20;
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
      if (r.status >= 500) throw new Error(`status ${r.status}`);
      return r.ok;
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

function tooManyRefused(ip: string): boolean {
  const r = refused.get(ip);
  return !!r && Date.now() - r.since < 60_000 && r.n >= MAX_REFUSED_PER_MIN;
}
function noteRefused(ip: string) {
  const r = refused.get(ip);
  if (!r || Date.now() - r.since >= 60_000) {
    if (refused.size > 10_000) refused.clear();
    refused.set(ip, { n: 1, since: Date.now() });
  } else r.n++;
}

export interface HttpOptions {
  port: number;
  host: string;
  log?: (line: string) => void;
}

export function startHttp(base: Config, opts: HttpOptions): Promise<Server> {
  const log = opts.log ?? ((l: string) => console.error(l));
  const http = createHttpServer((req, res) => {
    const started = Date.now();
    let who = "-";
    res.on("finish", () => log(`[telegraph-mcp] ${req.method} ${req.url?.split("?")[0]} ${res.statusCode} ${Date.now() - started}ms key#${who}`));
    handle(base, req, res, (k) => (who = keyId(k).slice(0, 8))).catch((e) => {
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

async function handle(base: Config, req: IncomingMessage, res: ServerResponse, seen: (key: string) => void) {
  const path = (req.url || "/").split("?")[0];
  if (req.method === "GET" && path === "/health") return send(res, 200, { ok: true, version: VERSION });
  if (req.method === "GET" && path === "/.well-known/mcp/server-card.json") return send(res, 200, serverCard());
  // The MCP endpoint answers at /mcp and at the root, so a bare host URL works too.
  if (path !== "/mcp" && path !== "/") return send(res, 404, { error: "Not found. MCP clients connect to POST /mcp with an Anjoman API key." });
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return send(res, 405, rpcError(-32000, "Method not allowed: this server takes POST /mcp only (no sessions)."));
  }

  const ip = req.socket.remoteAddress || "?";
  if (tooManyRefused(ip)) return send(res, 429, rpcError(-32002, "Too many refused keys from this address. Wait a minute."));
  const key = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || "")?.[1];
  const live = key && API_KEY_RE.test(key) ? await keyIsLive(base.apiUrl, key) : false;
  if (live === "unreachable") return send(res, 503, rpcError(-32003, "Could not confirm the API key with Anjoman just now. Try again shortly."));
  if (!key || !live) {
    noteRefused(ip);
    res.setHeader(
      "WWW-Authenticate",
      'Bearer realm="telegraph", error="invalid_token", error_description="An Anjoman API key is needed: create one at https://anjoman.ai/dashboard/api-keys"',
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

  // This user's own config: their key, a home folder of their own for the daily count, no wallet of any kind.
  const cfg: Config = {
    ...base,
    apiKey: key,
    hosted: true,
    agentDeposit: false,
    privateKey: undefined,
    home: join(base.home, "keys", keyId(key).slice(0, 32)),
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
