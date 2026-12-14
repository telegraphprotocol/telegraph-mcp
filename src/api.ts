import { randomBytes } from "node:crypto";
import type { Config, KeyPayment } from "./config.js";
import { Dedupe, SpendLog, requestKey } from "./limits.js";

// Key mode: asks go through the user's Anjoman account, which pays for them itself — from its escrow balance, or
// x402 from its Solana or EVM address: the agent (agent chat), an auto-routed ask (the node's agent for a question
// alone, its top miner for an intent with params) or a miner call (one named miner). No wallet, signature or chain
// call happens in this process.

/** The body fields that choose how the account pays. Escrow is the account's default, so it needs none. */
export function paymentFields(payment: KeyPayment): Record<string, string> {
  return payment === "escrow" ? {} : { paymentMethod: "x402", network: payment };
}

const ASK_WAIT_MS = 110_000; // the API answers at once or hands back a job within about 80 seconds
const POLL_EVERY_MS = 3_000;
const POLL_FOR_MS = 5 * 60_000; // how long a job handed back is followed before giving up (it keeps running)
const DEDUPE_MS = 60_000; // an identical ask within this window gets that answer back instead of being paid again
// How long an ask that may have been charged keeps its key, so a retry cannot pay
// twice. The account forgets a key after ten minutes (ASK_IDEMPOTENCY_TTL_SECONDS),
// so a longer window here would send a key it no longer knows.
const RETRY_KEY_MS = 10 * 60_000;
const FLOOR_USD = 0.01; // the network's price for a single miner call

/** What the user allows this account to spend, per ask and in a day. */
export type KeyLimits = Pick<Config, "home" | "maxAskUsd" | "dailyLimitUsd" | "maxBudgetUsdc">;

/**
 * What to count for a reply. Anything that is not a number of 0 or more is
 * unknown and keeps the whole hold. A zero counts the floor price unless the
 * reply shows its payment rows and they are empty: a cost that has not settled
 * yet, or one a broken account reports as zero, must not cancel the hold and
 * leave the daily limit unguarded.
 */
export function costToCount(raw: unknown, rows?: unknown): number | undefined {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) return undefined;
  if (raw > 0) return raw;
  return Array.isArray(rows) && rows.length === 0 ? 0 : FLOOR_USD;
}

export interface AskArgs {
  message: string;
  intent?: string;
  params?: Record<string, unknown>;
  conversationId?: string;
  paymentMethod?: string;
  network?: string;
  maxSpendUsd?: number; // the most this message may spend on paid miner calls
}

// The body of an auto-routed ask or a miner call, as the node takes it (the account adds the budget itself).
export type EngineBody = Record<string, unknown>;

// What the account returns for an auto-routed ask or a miner call: the node's reply and its payment receipt.
export interface EngineResult {
  result: any;
  receipt: unknown;
  repeated?: boolean; // answered from an identical ask a moment ago: not paid again
}

export interface AskResult {
  status: string;
  answer?: string;
  sources?: unknown;
  costUsd?: number | null;
  conversationId?: string;
  jobId?: string;
  // Set when the job was still running when polling stopped: where to read it from later.
  note?: string;
  repeated?: boolean; // answered from an identical ask a moment ago: not paid again
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class AnjomanApi {
  private spent?: SpendLog;
  private dedupe = new Dedupe<any>(DEDUPE_MS);
  // Per ask: the key of the last attempt that may already have been charged.
  private unfinished = new Map<string, { key: string; at: number }>();

  constructor(
    private baseUrl: string,
    private key: string,
    private limits: KeyLimits,
  ) {
    this.spent = new SpendLog(limits.home);
  }

  /**
   * The most one ask may spend, from the user's own settings: the same figure
   * wallet mode sends the node. Sent with every ask so the account keeps to it
   * instead of its own default; it keeps the smaller of this and the account's
   * limit. Below one miner's price there is no budget to send, and the account
   * asks a single miner.
   */
  budgetUsd(): number | undefined {
    const { maxAskUsd, maxBudgetUsdc } = this.limits;
    const cap = maxAskUsd > 0 ? Math.round(maxAskUsd * 1e6) : Infinity;
    const uusdc = Math.min(maxBudgetUsdc, cap);
    return uusdc >= 10_000 ? uusdc / 1e6 : undefined;
  }

  // What to put aside before an ask: the budget the account is held to, or one
  // miner's price when no budget is sent. The reply's real cost replaces it.
  hold(): number {
    return this.budgetUsd() ?? FLOOR_USD;
  }

  // What this server has counted today, and the limit it counts against.
  private spendToday() {
    return {
      spent_today_usd: this.spent!.today(),
      daily_limit_usd: this.limits.dailyLimitUsd > 0 ? this.limits.dailyLimitUsd : "none",
      ask_budget_usd: this.budgetUsd() ?? "none (one miner answers)",
      counted_by: "this MCP server (TELEGRAPH_DAILY_LIMIT_USD), in TELEGRAPH_HOME/spend.json. Every app pointed at the " +
        "same home folder shares this count; apps given different home folders each keep their own, and the account " +
        "itself has no daily limit. An ask whose answer never arrived keeps its whole hold, because the account may " +
        "have been billed for it. The count resets at midnight UTC.",
    };
  }

  /**
   * Every paid ask goes through here: an identical one in the last minute gets that
   * answer back, the cost counts against the daily limit, and a retry of an ask that
   * may already have been charged carries its first key.
   */
  private async paid<T extends object>(path: string, body: unknown, costOf: (v: T) => number | undefined, run: (idempotencyKey: string) => Promise<T>): Promise<T> {
    const ask = requestKey(path, body);
    // An ask the account refused (it answers 200 with status "failed", for an empty
    // balance) is not held: topping up and asking again must reach the account.
    const keep = (v: T) => (v as any)?.status !== "failed";
    const { value, repeated } = await this.dedupe.run(ask, keep, () => this.count(ask, costOf, run));
    return repeated ? { ...value, repeated: true } : value;
  }

  private async count<T extends object>(ask: string, costOf: (v: T) => number | undefined, run: (idempotencyKey: string) => Promise<T>): Promise<T> {
    const idempotencyKey = this.askKey(ask);
    const l = this.limits;
    const hold = this.hold();
    const today = this.spent!.today();
    if (l.dailyLimitUsd > 0 && today + hold > l.dailyLimitUsd) {
      throw new Error(
        `Today's asks have cost $${today}; this one (up to $${hold}) would pass the $${l.dailyLimitUsd} daily limit ` +
          "(TELEGRAPH_DAILY_LIMIT_USD). Nothing was asked and nothing was paid. An ask whose answer never arrived " +
          "keeps its whole hold, since the account may have been billed for it. telegraph_account shows the count, " +
          "which resets at midnight UTC.",
      );
    }
    this.spent!.add(hold);
    let cost: number | undefined;
    try {
      const value = await this.attempt(ask, idempotencyKey, run);
      cost = costOf(value);
      return value;
    } finally {
      // Only a reply says what was charged: a thrown error leaves the hold counted,
      // because the account may have been billed for an ask whose answer never arrived.
      if (cost !== undefined) this.spent!.add(cost - hold);
    }
  }

  private async attempt<T>(ask: string, idempotencyKey: string, run: (k: string) => Promise<T>): Promise<T> {
    try {
      const value = await run(idempotencyKey);
      this.unfinished.delete(ask);
      return value;
    } catch (e) {
      this.unfinished.set(ask, { key: idempotencyKey, at: Date.now() });
      throw e;
    }
  }

  // A retry of an ask that failed after it may have been charged sends that ask's
  // first key, so the account refuses it instead of paying again (it frees the key
  // itself when it refused before paying). A fresh ask always gets a new key.
  private askKey(ask: string): string {
    const prior = this.unfinished.get(ask);
    if (prior && Date.now() - prior.at < RETRY_KEY_MS) return prior.key;
    for (const [k, v] of this.unfinished) if (Date.now() - v.at >= RETRY_KEY_MS) this.unfinished.delete(k);
    return randomBytes(12).toString("hex"); // 24 characters; the account takes 8 to 100
  }

  // The API's own message is passed on, since it says what is wrong (revoked key, empty balance, rate limit).
  private async request(method: "GET" | "POST", path: string, body?: unknown, timeoutMs = 30_000): Promise<{ status: number; body: any }> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.key}`, Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let parsed: any;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { message: text.slice(0, 300) };
    }
    if (!res.ok) {
      const message = Array.isArray(parsed.message) ? parsed.message.join(", ") : parsed.message || parsed.error || `status ${res.status}`;
      // Capped: the API passes the node's and the miners' own words on.
      throw new Error(`${res.status} from ${path}: ${String(message).slice(0, 1_000)}`);
    }
    return { status: res.status, body: parsed };
  }

  // Agent chat takes no idempotency key (its API refuses the field), so a retry is
  // held off by the local window alone.
  async ask(args: AskArgs): Promise<AskResult> {
    const budget = this.budgetUsd();
    const full: AskArgs = { ...args, ...(budget === undefined ? {} : { maxSpendUsd: budget }) };
    return this.paid<AskResult>("/agent/chat", full, (r) => costToCount(r.costUsd), async () => {
      const { status, body } = await this.request("POST", "/agent/chat", { ...full, stream: false }, ASK_WAIT_MS);
      if (status !== 202) return this.result(body);
      return this.follow(body.jobId, body.conversationId);
    });
  }

  // Auto-routed: a question alone goes to the node's own agent; an intent with params to its best-ranked live miner,
  // with the next ones asked for what it missed. Within the account's budget of 0.26 USDC per ask (only the miners
  // whose answers are used are billed). Paid on Solana it goes without the budget: one miner answers.
  async askAuto(body: EngineBody): Promise<EngineResult> {
    const budget = this.budgetUsd();
    const full: EngineBody = { ...body, ...(budget === undefined ? {} : { maxBudgetUsd: budget }) };
    // The one route that takes a key: the account refuses a repeat of an ask it may
    // already have charged, instead of paying for it twice.
    return this.paid<EngineResult>("/engine/ask", full, (r) => costToCount(r?.result?.cost_usd, r?.result?.payments), async (idempotencyKey) => {
      try {
        return (await this.request("POST", "/engine/ask", { ...full, idempotencyKey }, ASK_WAIT_MS)).body;
      } catch (e: any) {
        // The account knows this key: it refused a repeat of an ask it may already
        // have charged. Its own words tell the agent to send a new key, which no
        // tool input offers, so say what can actually be done instead.
        if (String(e?.message).startsWith("409 ")) {
          throw new Error(
            "The account refused this as a repeat of an ask it may already have charged, so nothing extra was paid. " +
              "Do not send it again: telegraph_account shows what the last asks cost. The same ask can be made again " +
              "in about ten minutes, or worded differently now.",
          );
        }
        throw e;
      }
    });
  }

  // Miner call: one named miner, no routing and no fallback, at that miner's price.
  async askMiner(miner: string, body: EngineBody): Promise<EngineResult> {
    // The miner route refuses both an idempotencyKey and a maxBudgetUsd field, so
    // this ask has the local guards only. One miner, one price, nothing to budget.
    const path = `/engine/ask/${encodeURIComponent(miner)}`;
    return this.paid<EngineResult>(path, body, (r) => costToCount(r?.result?.cost_usd, r?.result?.payments), async () => (await this.request("POST", path, body, ASK_WAIT_MS)).body);
  }

  // The turn outlived the wait: read its job until it ends.
  private async follow(jobId: string, conversationId?: string): Promise<AskResult> {
    const until = Date.now() + POLL_FOR_MS;
    while (Date.now() < until) {
      await sleep(POLL_EVERY_MS);
      const { body } = await this.request("GET", `/agent/jobs/${encodeURIComponent(jobId)}`);
      if (body.status !== "running") return this.result({ ...body, jobId, conversationId });
    }
    return {
      status: "running",
      jobId,
      conversationId,
      note: `Still running after ${POLL_FOR_MS / 60_000} minutes. It keeps going and is paid for only if it answers; read it later with GET /agent/jobs/${jobId}.`,
    };
  }

  private result(b: any): AskResult {
    return {
      status: b.status,
      answer: b.answer,
      sources: b.sources,
      costUsd: b.costUsd ?? null,
      conversationId: b.conversationId,
      jobId: b.jobId ?? b.id,
    };
  }

  // What is left to spend, the limit the user set, and what the last few jobs cost.
  async account() {
    const [balance, spend, limit] = await Promise.all([
      this.request("GET", "/engine/escrow/balance"),
      this.request("GET", "/agent/spend?limit=5"),
      this.request("GET", "/agent/spend/limit").then((r) => r.body, () => undefined), // an older backend has none
    ]);
    const b = balance.body;
    return {
      mode: "Anjoman account, through an API key",
      // spendable = balance - not yet charged - a requested withdrawal.
      balance: {
        spendable_usd: b.effectiveBalance,
        total_usd: b.escrowBalance,
        not_yet_charged_usd: b.unbilled ?? "0",
        withdrawal_requested: b.withdrawal ?? null,
      },
      // Not read (older backend or an error) is "unknown", never "none": an agent must not assume it may spend freely.
      spend_limit_per_message_usd: !limit ? "unknown" : typeof limit.limitUsd === "number" ? limit.limitUsd : "none (the balance is the limit)",
      totals: spend.body.totals,
      limits: this.spendToday(),
      recent_jobs: (spend.body.jobs || []).map((j: any) => ({ status: j.status, cost_usd: j.costUsd, at: j.startedAt })),
      top_up: "Add funds at https://anjoman.ai (sign in, then Deposit). This server cannot add funds.",
    };
  }
}
