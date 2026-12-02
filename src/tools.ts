import { z } from "zod";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { sep } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { KEY_PAYMENTS, type Config, type KeyPayment } from "./config.js";
import { Payer, type PaidResponse } from "./pay.js";
import { Chain } from "./chain.js";
import { AnjomanApi, paymentFields, type EngineResult } from "./api.js";
import { cached, getJson } from "./http.js";
import { loadGuides, searchGuides } from "./docs.js";

type Text = { content: { type: "text"; text: string }[]; isError?: boolean };

const ok = (v: unknown): Text => ({
  content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }],
});
const fail = (msg: string): Text => ({ content: [{ type: "text", text: msg }], isError: true });

// Turns a thrown error into a tool error the model can read.
const guard =
  <A>(fn: (a: A) => Promise<Text>) =>
  async (a: A): Promise<Text> => {
    try {
      return await fn(a);
    } catch (e: any) {
      return fail(e?.message || String(e));
    }
  };

// How this copy is run: `npx` once published, this file's own node and path when
// run from a clone. Used for the MCP entry `install` writes into an agent's
// config, and for every command we tell the user to run, so a clone points at
// itself and not at the published package.
const ENTRY = fileURLToPath(new URL("index.js", import.meta.url));
export const SERVER = ENTRY.includes(`${sep}node_modules${sep}`)
  ? { command: "npx", args: ["-y", "@telegraphprotocol/telegraph-protocol-mcp"] }
  : { command: process.execPath, args: [ENTRY] };
export const RUN = `${SERVER.command} ${SERVER.args.join(" ")}`;

const NO_KEY =
  `Paying needs a Telegraph wallet, and this server has none yet. Ask the user to run \`${RUN} setup\` in a ` +
  "terminal (it creates or imports a wallet and funds it, with their approval at each step), then restart this " +
  "MCP server. The free tools (find intents, miners, ranking, docs) work without one.";

const trim = (s: unknown, n: number) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
};
const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;
const name = (s: string) => s.trim().toUpperCase();

// What to put in /engine/v1/ask/:miner. The question form takes a slug or an id, so a slug is sent whenever it is
// known (given, or listed for the id given). The direct form (endpoint, method, payload) finds a miner by id only
// on the node, so there a slug is turned into its id.
export function minerKey(given: string, listed: any[], direct: boolean): string {
  const bySlug = listed.find((m) => m.slug === given);
  if (direct) return String(bySlug?.id ?? given);
  if (bySlug) return given;
  const byId = listed.find((m) => String(m.id) === given);
  return byId?.slug ? String(byId.slug) : given;
}

export function registerTools(server: McpServer, cfg: Config): Payer | undefined {
  // With an API key, asks go through the user's Anjoman account, which pays for them: the wallet is not used.
  const api = cfg.apiKey ? new AnjomanApi(cfg.apiUrl, cfg.apiKey) : undefined;
  const payer = cfg.privateKey && !api ? new Payer(cfg, cfg.privateKey) : undefined;
  const chain = new Chain(cfg);
  const intents = cached(() => getJson(`${cfg.url}/engine/v1/intents`).then((d) => d.intents as any[]));
  const miners = cached(() => getJson(`${cfg.url}/engine/v1/miners`, 60_000).then((d) => d.miners as any[]));
  const guides = loadGuides();

  const askShape = {
    question: z.string().optional().describe("The question, in plain words."),
    intent: z
      .string()
      .optional()
      .describe("Optional exact intent, e.g. CRYPTO_PRICE_USD (see telegraph_find_intents). Only that intent's miners answer."),
    params: z
      .record(z.any())
      .optional()
      .describe('Optional params for the intent, as telegraph_intent lists them, e.g. {"location": "Lahore"}. Needs intent.'),
  };
  const askBody = (a: AskArgs) => {
    if (a.params && !a.intent) throw new Error("params need an intent.");
    if (!a.question && !a.params) throw new Error("Give a question, or an intent with params.");
    return {
      ...(a.question ? { query: a.question } : {}),
      ...(a.intent ? { intent: name(a.intent) } : {}),
      ...(a.params ? { params: a.params } : {}),
    };
  };
  // Key mode only: how the account pays for this ask. Without it, TELEGRAPH_KEY_PAYMENT (default escrow).
  const paymentSchema = z
    .enum(KEY_PAYMENTS)
    .optional()
    .describe(
      `How the Anjoman account pays: escrow (its escrow balance), solana (x402 from its Solana address, every ` +
        `account has one) or evm (x402 from its EVM address, wallet-connected accounts only). Default: ${cfg.keyPayment}.`,
    );
  const payShape: Record<string, typeof paymentSchema> = api ? { payment: paymentSchema } : {};
  const payBody = (a: { payment?: KeyPayment }) => paymentFields(a.payment ?? cfg.keyPayment);
  const paid = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
  const free = { readOnlyHint: true, openWorldHint: true };

  server.registerTool(
    "telegraph_ask",
    {
      title: "Ask Telegraph",
      description: api
        ? "Ask Telegraph for the intelligence the user needs: live prices, FX, weather, web and academic search, security, " +
          "code review, compliance and 100+ other intents. The request is sent exactly as given, so for something the " +
          "user states loosely, call telegraph_develop first, show them the developed request, and send the text they " +
          "approve here unchanged. The node routes it, and asks the next ranked miners for whatever the first answer " +
          "missed, within a budget that is held while it runs (up to $0.26); only the miners whose answers are used are " +
          "billed (about $0.01 each). Paid by the Anjoman account, from its escrow balance or with x402 on Solana (see " +
          "payment); an empty balance is refused with a message and nothing is charged. fulfillment says whether the " +
          "answer is complete: a reply alone does not mean the request was fulfilled. Repeating the same ask within a " +
          "minute is refused, not paid twice. A question can take up to a minute."
        : "Ask the Telegraph network a question: live prices, FX, weather, web and academic search, security, code " +
          "review, compliance and 100+ other intents. The node routes it to the best-ranked live miner and returns " +
          "its answer in the intent's fields. When that answer misses part of the question, the next ranked miners " +
          "are asked for the rest, within a budget (TELEGRAPH_MAX_BUDGET_USDC). Each miner whose answer is used " +
          "costs its price, about $0.01, paid automatically from the Telegraph escrow balance (a failed ask is never " +
          "billed; repeating the same ask within a minute is not paid twice). fulfillment says whether the answer " +
          "is complete, which miner gave each field, and the payments.",
      inputSchema: { ...askShape, ...payShape },
      annotations: paid,
    },
    guard(async (a: AskArgs & { payment?: KeyPayment }) => {
      if (api) {
        const body = askBody(a);
        // The ceiling is the configured budget. The key repeats for the same ask within a minute, so a retry is refused instead of paid again.
        const budget = routedAskBody(cfg, {}).max_budget_usdc;
        const key = `${createHash("sha256").update(JSON.stringify([body, a.payment ?? cfg.keyPayment])).digest("hex").slice(0, 32)}:${Math.floor(Date.now() / 60_000)}`;
        return keyEngineAnswer(await api.askAuto({ ...body, ...payBody(a), ...(budget ? { maxBudgetUsd: budget / 1e6 } : {}), idempotencyKey: key }));
      }
      return payer ? answer(await payer.post("/engine/v1/ask", routedAskBody(cfg, askBody(a)))) : fail(NO_KEY);
    }),
  );

  // Key mode: the request, developed for the user to approve before anything is spent.
  if (api) server.registerTool(
    "telegraph_develop",
    {
      title: "Develop a request",
      description:
        "Turn what the user wants to accomplish into the complete, precise request Telegraph will fulfil, including what " +
        "they may not know to ask for. Free: nothing is charged and nothing reaches the network. Show the returned " +
        "request to the user and get their approval, then send that exact text with telegraph_ask. If it comes back " +
        "as a question, ask the user and call this again with their answer. To change a developed request, pass it as " +
        "previous_request and the user's instruction as objective. Takes up to a minute.",
      inputSchema: {
        objective: z.string().min(1).max(4000).describe("What the user wants to accomplish, in their words."),
        context: z.string().max(12000).optional().describe("Facts the user gave and results already delivered that matter to this objective, for a follow-up."),
        previous_request: z.string().max(12000).optional().describe("A request developed earlier, when objective is the user's instruction for changing it."),
      },
      annotations: free,
    },
    guard(async (a: { objective: string; context?: string; previous_request?: string }) =>
      ok(await api.develop({ objective: a.objective, context: a.context, previousPrompt: a.previous_request })),
    ),
  );

  // Key mode's auto-routed ask: the node's own routing, without the agent. In wallet mode telegraph_ask is this already.
  if (api) server.registerTool(
    "telegraph_ask_auto",
    {
      title: "Auto-routed ask",
      description:
        "Ask the Telegraph node directly, without Anjoman's agent: the node routes the question (or an exact intent " +
        "with params) to the best-ranked live miner and returns its answer in the intent's fields. When that answer " +
        "misses part of the question, the next ranked miners are asked for the rest, within a budget of $0.26 per ask " +
        "that is held while it runs; only the miners whose answers are used are billed (about $0.01 each). Paid by " +
        "the Anjoman account, from its escrow balance or with x402 (see payment). Paid on Solana it goes without the " +
        "budget, so one miner answers and nothing is filled in from the next ones. fulfillment says whether the answer " +
        "is complete and which miner gave each field.",
      inputSchema: { ...askShape, ...payShape },
      annotations: paid,
    },
    guard(async (a: AskArgs & { payment?: KeyPayment }) => keyEngineAnswer(await api.askAuto({ ...askBody(a), ...payBody(a) }))),
  );

  server.registerTool(
    "telegraph_ask_miner",
    {
      title: "Miner call",
      description:
        "Ask one specific miner (by slug or id from telegraph_find_miners; the slug is the safer name) instead of letting the node pick. Send " +
        "a question (with intent when the miner serves several), or call one of its endpoints directly with " +
        "endpoint, method and payload (the raw answer comes back). No fallback miner is tried. Paid at that miner's " +
        (api ? "price, by the Anjoman account, from its escrow balance or with x402 (see payment)." : "price, like telegraph_ask."),
      inputSchema: {
        miner: z.string().describe("Miner slug (preferred) or id."),
        ...askShape,
        ...payShape,
        endpoint: z.string().optional().describe("Direct call: the miner's endpoint path, e.g. /query (telegraph_find_miners lists them)."),
        method: z.enum(["GET", "POST"]).optional().describe("Direct call: HTTP method (default GET)."),
        payload: z.record(z.any()).optional().describe("Direct call: the body or query fields the endpoint takes."),
      },
      annotations: paid,
    },
    guard(async (a) => {
      if (!api && !payer) return fail(NO_KEY);
      const body = a.endpoint ? { method: a.method || "GET", endpoint: a.endpoint, payload: a.payload || {} } : askBody(a);
      // The slug always names one miner; an id can be refused as ambiguous (409). Id only for the direct form, which takes no slug.
      const id = minerKey(a.miner, await miners().catch(() => [] as any[]), !!a.endpoint);
      if (api) return keyEngineAnswer(await api.askMiner(id, { ...body, ...payBody(a as { payment?: KeyPayment }) }));
      return answer(await payer!.post(`/engine/v1/ask/${encodeURIComponent(id)}`, body), true);
    }),
  );

  server.registerTool(
    "telegraph_find_intents",
    {
      title: "Find intents",
      description:
        "Search the intents (kinds of question) the network answers, with how many miners serve each. Free. " +
        "Without search, lists every intent name.",
      inputSchema: {
        search: z.string().optional().describe("Words to look for, e.g. 'weather', 'bitcoin price', 'code review'."),
        limit: z.number().int().min(1).max(200).optional().describe("Most results to return (default 10)."),
      },
      annotations: free,
    },
    guard(async ({ search, limit }) => {
      const all = await intents();
      if (!search) return ok({ count: all.length, intents: all.map((i) => `${i.intent_name} (${i.miner_count} miners)`) });
      const words = search.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
      const found = all
        .map((i) => {
          // A word scores 3 when it starts a part of the name, 1 when it starts a word of the description.
          const parts = String(i.intent_name).toLowerCase().split("_");
          const d = ` ${String(i.description || "").toLowerCase().replace(/[^a-z0-9]+/g, " ")}`;
          const score = words.reduce(
            (s, w) => s + (parts.some((p) => p.startsWith(w)) ? 3 : 0) + (d.includes(` ${w}`) ? 1 : 0),
            0,
          );
          return { i, score };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || b.i.miner_count - a.i.miner_count)
        .slice(0, limit ?? 10)
        .map(({ i }) => ({ intent: i.intent_name, miners: i.miner_count, description: trim(i.description, 240) }));
      return ok(found.length ? found : `No intent matches "${search}". Try other words, or call without search.`);
    }),
  );

  server.registerTool(
    "telegraph_intent",
    {
      title: "Intent details",
      description:
        "One intent: its kind (deterministic, hybrid or judgment), the params an ask can send, the fields the answer " +
        "comes back in, and its top-ranked miners. Free.",
      inputSchema: { intent: z.string().describe("Intent name, e.g. WEATHER_CHECK_TEMPERATURE.") },
      annotations: free,
    },
    guard(async ({ intent }) => {
      const id = name(intent);
      const [d, board, list] = await Promise.all([
        getJson(`${cfg.url}/engine/v1/intents/${encodeURIComponent(id)}`),
        getJson(`${cfg.url}/leaderboard/miners?intent=${encodeURIComponent(id)}&limit=5`).catch(() => undefined),
        intents().catch(() => [] as any[]),
      ]);
      const top = rankingRows(board, id);
      return ok({
        intent: d.intent_name,
        kind: d.class,
        description: list.find((i) => i.intent_name === id)?.description,
        miners: d.miner_count,
        params: (d.request?.params || []).map((p: any) => ({
          name: p.name, type: p.type, required: p.required, description: p.description, allowed: p.allowed,
        })),
        answer_fields: (d.response?.fields || []).map((f: any) => ({
          name: f.name, type: f.type, unit: f.unit, description: f.user_description || f.description,
        })),
        top_ranked: top.length ? top : "Not ranked yet: an ask goes to a miner the node's LLM picks.",
      });
    }),
  );

  server.registerTool(
    "telegraph_find_miners",
    {
      title: "Find miners",
      description:
        "Miners for an intent, best-ranked first, with status, price and rank; or miners whose name or description " +
        "match some words. Free.",
      inputSchema: {
        intent: z.string().optional().describe("Intent name; lists that intent's miners with their rank."),
        search: z.string().optional().describe("Words every listed miner must match (slug, name, description)."),
        limit: z.number().int().min(1).max(100).optional().describe("Most miners to return (default 20)."),
      },
      annotations: free,
    },
    guard(async ({ intent, search, limit }) => {
      const words = (search || "").toLowerCase().split(/\s+/).filter(Boolean);
      const hit = (m: any) => words.every((w) => `${m.slug} ${m.name} ${m.description}`.toLowerCase().includes(w));
      const n = limit ?? 20;
      if (intent) {
        const id = name(intent);
        const rows: any[] = await getJson(`${cfg.url}/api/miners?intent=${encodeURIComponent(id)}&limit=500`, 60_000);
        const out = rows
          .filter(hit)
          .map((m) => {
            const s = (m.scores || []).find((x: any) => x.intent_id === id);
            return {
              id: m.id, slug: m.slug, name: m.name, status: m.activation_status,
              price_usd: m.min_price_usdc != null ? m.min_price_usdc / 1e6 : undefined,
              rank: s?.rank, score: s ? round(s.score) : undefined, requests_served: m.total_requests_served,
              endpoints: (m.endpoints || []).slice(0, 8).map((e: any) => `${e.method} ${e.path}`),
              description: trim(m.description, 160),
            };
          })
          .sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || (b.requests_served ?? 0) - (a.requests_served ?? 0));
        return ok({ intent: id, count: out.length, miners: out.slice(0, n) });
      }
      if (!words.length) return fail("Give an intent, or words to search the miners for.");
      const out = (await miners()).filter(hit);
      return ok({
        count: out.length,
        miners: out.slice(0, n).map((m) => ({
          id: m.id, slug: m.slug, name: m.name, intents: m.capabilities, description: trim(m.description, 160),
        })),
      });
    }),
  );

  server.registerTool(
    "telegraph_ranking",
    {
      title: "Miner ranking",
      description:
        "The latest epoch's miner ranking (scores from the network's own checks), for one intent or the top few of " +
        "every intent. Asks go to the top live miner. Free.",
      inputSchema: {
        intent: z.string().optional().describe("Intent name. Empty: every ranked intent."),
        limit: z.number().int().min(1).max(50).optional().describe("Miners per intent (default 10 for one intent, 3 for all)."),
      },
      annotations: free,
    },
    guard(async ({ intent, limit }) => {
      const q = intent ? `intent=${encodeURIComponent(name(intent))}&limit=${limit ?? 10}` : `limit=${limit ?? 3}`;
      const [board, epoch] = await Promise.all([
        getJson(`${cfg.url}/leaderboard/miners?${q}`),
        getJson(`${cfg.url}/api/epoch`).catch(() => undefined),
      ]);
      const ranked = Object.fromEntries(Object.keys(board.intents || {}).map((k) => [k, rankingRows(board, k)]));
      return ok({
        epoch: board.epoch,
        next_ranking_in: epoch?.time_until_next_epoch,
        intents: Object.keys(ranked).length ? ranked : "Not ranked yet: an ask goes to a miner the node's LLM picks.",
      });
    }),
  );

  server.registerTool(
    "telegraph_account",
    {
      title: "Account",
      description:
        "This server's wallet (or any address): its address and network, wallet USDC and ETH, the Telegraph escrow " +
        "balance that pays for asks (spendable, deposited, not yet charged, pending withdrawal), the spending limits, " +
        "and how to top up. Free.",
      inputSchema: { address: z.string().optional().describe("Address to look up. Default: this server's wallet.") },
      annotations: free,
    },
    guard(async ({ address }) => {
      if (api && !address) return ok(await api.account());
      const who = address || payer?.account.address;
      if (!who) return fail(NO_KEY);
      if (!/^0x[0-9a-fA-F]{40}$/.test(who)) return fail(`Not an address: ${who}`);
      const acct = await chain.account(who as `0x${string}`);
      if (who !== payer?.account.address) return ok(acct);
      return ok({
        ...acct,
        payment_mode: cfg.payment,
        limits: {
          max_per_ask_usd: cfg.maxAskUsd, daily_usd: cfg.dailyLimitUsd, spent_today_usd: payer.spent.today(),
          ask_budget_usd: (routedAskBody(cfg, {}).max_budget_usdc ?? 0) / 1e6 || undefined,
        },
        top_up: `Asks are paid from escrow automatically. To add more, the user runs \`${RUN} fund\` in a terminal and confirms the amount.`,
      });
    }),
  );

  if (cfg.agentDeposit && !api) server.registerTool(
    "telegraph_deposit",
    {
      title: "Deposit to escrow",
      description:
        "Move USDC from this server's wallet into its Telegraph escrow balance (approve, then depositUSDC on chain; " +
        "needs a little ETH for gas). Escrow then pays for asks. Only offered when TELEGRAPH_ALLOW_AGENT_DEPOSIT is " +
        "set; confirm the amount with the user first. Withdrawing is explained in telegraph_docs topic payments.",
      inputSchema: { amount_usd: z.number().positive().max(10_000).describe("USDC to deposit, e.g. 1 or 5.") },
      annotations: paid,
    },
    guard(async ({ amount_usd }) => {
      if (!payer) return fail(NO_KEY);
      const result = await chain.deposit(payer.account, amount_usd);
      payer.escrowFunded();
      return ok(result);
    }),
  );

  const topics = guides.map((g) => g.name) as [string, ...string[]];
  server.registerTool(
    "telegraph_docs",
    {
      title: "Telegraph docs",
      description: "How Telegraph works: getting started, payments, intents and ranking, errors. Free.",
      inputSchema: {
        topic: z.enum(topics).optional().describe("A topic to read in full."),
        search: z.string().optional().describe("Words to look up across the docs."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    guard(async ({ topic, search }) => {
      if (topic) return ok(guides.find((g) => g.name === topic)!.text);
      if (search) return ok(searchGuides(guides, search) || `Nothing found for "${search}". Topics: ${topics.join(", ")}.`);
      return ok({ topics: guides.map((g) => ({ topic: g.name, title: g.title, about: g.summary })) });
    }),
  );

  for (const g of guides) {
    server.registerResource(
      g.name,
      `telegraph://docs/${g.name}`,
      { title: g.title, description: g.summary, mimeType: "text/markdown" },
      async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: g.text }] }),
    );
  }

  return payer;
}

type AskArgs = { question?: string; intent?: string; params?: Record<string, unknown> };

// A routed ask is a budgeted multi-miner ask: max_budget_usdc (μUSDC, the first
// call included) lets the node ask the next ranked miners for what the first
// answer misses. Capped by TELEGRAPH_MAX_ASK_USD; 0, or less than one call
// ($0.01, the floor price), sends none (one miner).
export function routedAskBody<T extends object>(cfg: Pick<Config, "maxBudgetUsdc" | "maxAskUsd">, body: T): T & { max_budget_usdc?: number } {
  const cap = cfg.maxAskUsd > 0 ? Math.round(cfg.maxAskUsd * 1e6) : Infinity;
  const budget = Math.min(cfg.maxBudgetUsdc, cap);
  return budget >= 10_000 ? { ...body, max_budget_usdc: budget } : body;
}

function rankingRows(board: any, intent: string) {
  return ((board?.intents?.[intent] as any[]) || []).map((r) => ({
    rank: r.rank, miner: r.miner_slug, score: round(r.score), status: r.activation_status,
  }));
}

// A reply to an auto-routed ask or a miner call made through the Anjoman account: the node's reply, and the account's
// payment receipt. A refusal never gets here: the API's own reason is thrown and shown as the tool's error.
export function keyEngineAnswer(r: EngineResult): Text {
  const b = r?.result && typeof r.result === "object" ? r.result : { result: r?.result };
  return ok({
    answer: b.result,
    intent: b.intent,
    miner: b.miner_name ? `${b.miner_name} (id ${b.miner_id})` : b.miner_id,
    result_shape: b.result_shape,
    field_status: b.field_status,
    fulfillment: b.fulfillment,
    cost_usd: b.cost_usd,
    receipt: r?.receipt ?? undefined,
    warnings: b.warnings,
  });
}

function answer(r: PaidResponse, oneMiner = false): Text {
  const b = r.body && typeof r.body === "object" ? r.body : { error: r.body };
  const payment = r.rail
    ? {
        rail: r.rail,
        billed_usd: r.billedUsd,
        authorized_usd: r.priceUsd,
        receipt: r.receipt,
        ...(r.escrowRefused ? { escrow: r.escrowRefused } : {}),
        ...(r.repeated ? { repeated: "Same ask as a moment ago: this is that answer, not paid again." } : {}),
      }
    : undefined;
  if (r.status >= 200 && r.status < 300) {
    return ok({
      answer: b.result,
      intent: b.intent,
      miner: b.miner_name ? `${b.miner_name} (id ${b.miner_id})` : b.miner_id,
      result_shape: b.result_shape,
      field_status: b.field_status,
      fulfillment: b.fulfillment,
      cost_usd: b.cost_usd,
      payment,
      warnings: b.warnings,
    });
  }
  return fail(
    JSON.stringify(
      { status: r.status, error: b.error, reason: b.reason, message: b.message, hint: hintFor(r.status, b, oneMiner), node_payment_notice: b.payment, payment },
      null,
      2,
    ),
  );
}

function hintFor(status: number, b: any, oneMiner: boolean): string | undefined {
  const err = String(b?.error || "");
  if (oneMiner && err === "no_compatible_miner") return "This miner can't take that request. Ask it with a question only, or use telegraph_ask.";
  if (err === "no_compatible_miner") return "No live miner serves that intent now. Ask without intent, or pick another (telegraph_find_intents).";
  if (err === "invalid_params") return "The params don't fit the intent. telegraph_intent lists the params it takes.";
  if (err === "no_input_schema") return "This intent takes no params. Send only a question.";
  if (/max_budget_usdc/.test(String(b?.message || ""))) {
    return "The node refused the ask's budget; nothing was charged. Set TELEGRAPH_MAX_BUDGET_USDC within the range the node names, or 0 to ask one miner.";
  }
  if (status === 429) return "Too many new questions this minute. Wait a minute, then retry.";
  if (status === 402) {
    // The node refuses for more than a short balance: an agent over its charge
    // limit for the block, for example. Pass its own words through instead of
    // guessing which it was.
    const why = String(b?.reason || b?.error || "").trim();
    return (
      `Payment from escrow refused${why ? ` (the node says: ${why})` : ""}, and nothing was charged. ` +
      (oneMiner ? "" : "An ask holds its whole budget (TELEGRAPH_MAX_BUDGET_USDC) while it runs. ") +
      `telegraph_account shows the balance; the user fixes it by running \`${RUN} fund\` in a terminal and confirming the amount.`
    );
  }
  if (status === 503) return "The node could not route this now. Nothing was charged; try again shortly.";
  if (status >= 500) return "The miner or node failed. Escrow never bills a failed ask; an x402 payment is credited to escrow.";
  return undefined;
}
