import { createHash, randomBytes } from "node:crypto";
import type { Config, KeyPayment } from "./config.js";
import { forgetKey } from "./oauth.js";
import { Dedupe, SpendLog, requestKey } from "./limits.js";

// Key mode: asks go through the user's Anjoman account, which pays for them itself — from its escrow balance, or
// x402 from its Solana or EVM address: the agent (agent chat), an auto-routed ask (the node's agent for a question
// alone, its top miner for an intent with params) or a miner call (one named miner). No wallet, signature or chain
// call happens in this process.

/** The body fields that choose how the account pays. Escrow is the account's default, so it needs none. */
export function paymentFields(payment: KeyPayment): Record<string, string> {
  return payment === "escrow" ? {} : { paymentMethod: "x402", network: payment };
}

const ASK_WAIT_MS = 110_000; // how long the account is given to answer one ask
const DEDUPE_MS = 60_000; // an identical ask within this window gets that answer back instead of being paid again
// How long an ask that may have been charged keeps its key, so a retry cannot pay
// twice. The account forgets a key after ten minutes (ASK_IDEMPOTENCY_TTL_SECONDS),
// so a longer window here would send a key it no longer knows.
const RETRY_KEY_MS = 10 * 60_000;
const FLOOR_USD = 0.01; // the network's price for a single miner call

/** What the user allows this account to spend, per ask and in a day. */
export type KeyLimits = Pick<Config, "home" | "maxAskUsd" | "dailyLimitUsd" | "maxBudgetUsdc" | "hosted" | "account">;

// One account object per key (and home folder), kept across requests: a hosted server builds a new MCP server for
// every request, and its repeat guard and retry keys must outlive that request without ever crossing to another key.
// Someone signed in gets a new key every few minutes, so their object is found by account. Several apps of one account
// share it, each through its own view with its own key: one app's ask must never go out with another's.
const accounts = new Map<string, AnjomanApi>();
const MAX_ACCOUNTS = 1_000;
export function accountFor(cfg: KeyLimits & Pick<Config, "apiUrl" | "apiKey" | "account">): AnjomanApi {
  const id = createHash("sha256").update(`${cfg.apiUrl}\n${cfg.account ?? cfg.apiKey}\n${cfg.home}`).digest("hex");
  let a = accounts.get(id);
  if (a) accounts.delete(id); // re-added below, so the Map's order is last use and the busiest keys stay
  else {
    if (accounts.size >= MAX_ACCOUNTS) accounts.delete(accounts.keys().next().value!); // least recently used
    a = new AnjomanApi(cfg.apiUrl, cfg.apiKey!, cfg);
  }
  accounts.set(id, a);
  return a.key === cfg.apiKey ? a : Object.create(a, { key: { value: cfg.apiKey } });
}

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

// The body of an auto-routed ask or a miner call, as the node takes it (the account adds the budget itself).
export type EngineBody = Record<string, unknown>;

// What the account returns for an auto-routed ask or a miner call: the node's reply and its payment receipt.
export interface EngineResult {
  result: any;
  receipt: unknown;
  repeated?: boolean; // answered from an identical ask a moment ago: not paid again
}

export class AnjomanApi {
  private spent?: SpendLog;
  private dedupe = new Dedupe<any>(DEDUPE_MS);
  // Per ask: the key of the last attempt that may already have been charged.
  private unfinished = new Map<string, { key: string; at: number }>();

  constructor(
    private baseUrl: string,
    readonly key: string,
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
  budgetUsd(capUsd?: number): number | undefined {
    const { maxAskUsd, maxBudgetUsdc } = this.limits;
    const cap = maxAskUsd > 0 ? Math.round(maxAskUsd * 1e6) : Infinity;
    const agentCap = capUsd === undefined ? Infinity : Math.round(capUsd * 1e6); // the agent's cap for one ask
    const uusdc = Math.min(maxBudgetUsdc, cap, agentCap);
    return uusdc >= 10_000 ? uusdc / 1e6 : undefined;
  }

  // What to put aside before an ask: the budget the account is held to, or one
  // miner's price when no budget is sent. The reply's real cost replaces it.
  hold(capUsd?: number): number {
    return this.budgetUsd(capUsd) ?? FLOOR_USD;
  }

  // What this server has counted today, and the limit it counts against.
  private spendToday() {
    return {
      spent_today_usd: this.spent!.today(),
      daily_limit_usd: this.limits.dailyLimitUsd > 0 ? this.limits.dailyLimitUsd : "none",
      ask_budget_usd: this.budgetUsd() ?? "none (one miner answers)",
      counted_by: (this.limits.hosted
        ? "this hosted server, per account for people who signed in and per API key otherwise. The account itself has no daily limit. "
        : "this MCP server (TELEGRAPH_DAILY_LIMIT_USD), in TELEGRAPH_HOME/spend.json. Every app pointed at the " +
          "same home folder shares this count; apps given different home folders each keep their own, and the account " +
          "itself has no daily limit. ") +
        "An ask whose answer never arrived keeps its whole hold, because the account may " +
        "have been billed for it. The count resets at midnight UTC.",
    };
  }

  /**
   * Every paid ask goes through here: an identical one in the last minute gets that
   * answer back, the cost counts against the daily limit, and a retry of an ask that
   * may already have been charged carries its first key.
   */
  private async paid<T extends object>(
    path: string,
    body: unknown,
    costOf: (v: T) => number | undefined,
    run: (idempotencyKey: string) => Promise<T>,
    // False where the route takes no idempotency key, so only this process knows
    // an earlier attempt may already have been charged.
    accountDedupes = true,
    capUsd?: number,
  ): Promise<T> {
    const ask = requestKey(path, body);
    // A reply that arrived is an answer: the engine throws on anything it refused.
    const { value, repeated } = await this.dedupe.run(ask, () => true, () => this.count(ask, costOf, run, accountDedupes, capUsd));
    // The repeat guard is shared by every app of a signed-in account, and this app may have been disconnected since its
    // key was given. A repeat never reaches the account API by itself, so the key is checked first: a dead one throws.
    if (repeated && this.limits.account) await this.request("GET", "/asks/summary");
    return repeated ? { ...value, repeated: true } : value;
  }

  private async count<T extends object>(ask: string, costOf: (v: T) => number | undefined, run: (idempotencyKey: string) => Promise<T>, accountDedupes: boolean, capUsd?: number): Promise<T> {
    const prior = this.unfinished.get(ask);
    // A routed ask carries its first key, so the account refuses the duplicate itself. A miner
    // call cannot, so retrying it here would pay a second time: it is refused instead.
    if (!accountDedupes && prior && Date.now() - prior.at < RETRY_KEY_MS) {
      throw new Error(
        "This exact miner call was already sent and its answer never arrived, so the account may have been " +
          "billed for it. A miner call takes no idempotency key, so asking again would pay a second time and it " +
          "was not sent. Check telegraph_account for what the last asks cost. To have it answered, use " +
          "telegraph_ask, which the account can refuse as a duplicate, or wait ten minutes and ask this miner again.",
      );
    }
    const idempotencyKey = this.askKey(ask);
    const l = this.limits;
    const hold = this.hold(capUsd);
    // Checked and put aside in one step, so two servers sharing a home folder cannot both pass the day's limit.
    const { ok, today } = this.spent!.reserve(hold, l.dailyLimitUsd);
    if (!ok) {
      throw new Error(
        `Today's asks have cost $${today}; this one (up to $${hold}) would pass the $${l.dailyLimitUsd} daily limit ` +
          (l.hosted ? "(this hosted server's limit per signed-in account or API key). " : "(TELEGRAPH_DAILY_LIMIT_USD). ") +
          "Nothing was asked and nothing was paid. An ask whose answer never arrived " +
          "keeps its whole hold, since the account may have been billed for it. telegraph_account shows the count, " +
          "which resets at midnight UTC.",
      );
    }
    let cost: number | undefined;
    try {
      const value = await this.attempt(ask, idempotencyKey, run);
      cost = costOf(value);
      return value;
    } catch (e) {
      // The account answered and billed nothing, so the hold goes back. Left standing, a
      // typo'd miner id or an empty balance would eat the day's limit without spending a cent.
      // A call that never left this machine reached no account either.
      const status = (e as { status?: number }).status;
      if ((status !== undefined && status < 500) || neverSent(e)) cost = 0;
      throw e;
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
      // Only a failure that may have been charged is worth remembering: the account
      // refusing with a 4xx (no balance, a revoked key, an unknown miner) answered and
      // billed nothing, and a call that never left this machine reached no account at
      // all. Either is free to be sent again at once.
      const status = (e as { status?: number }).status;
      if (!neverSent(e) && (status === undefined || status >= 500)) this.unfinished.set(ask, { key: idempotencyKey, at: Date.now() });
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
    if (res.status === 401) forgetKey(this.key);
    if (!res.ok) {
      const message = Array.isArray(parsed.message) ? parsed.message.join(", ") : parsed.message || parsed.error || `status ${res.status}`;
      // Capped: the API passes the node's and the miners' own words on. The status is kept
      // on the error, since it says whether the account got far enough to charge anything.
      // The account answers 400 with this text when its paid call to the node dropped after the payment was
      // signed (x402-payment.service.ts), so the miner may have been paid: counted as a 5xx, not a refusal.
      const paidThenDropped = res.status === 400 && String(message).startsWith("Payment or engine call failed");
      throw Object.assign(new Error(`${res.status} from ${path}: ${String(message).slice(0, 1_000)}`), { status: paidThenDropped ? 502 : res.status });
    }
    return { status: res.status, body: parsed };
  }

  // Auto-routed: a question alone goes to the node's own agent; an intent with params to its best-ranked live miner,
  // with the next ones asked for what it missed. Within the account's budget of 0.26 USDC per ask (only the miners
  // whose answers are used are billed). Paid on Solana it goes without the budget: one miner answers.
  async askAuto(body: EngineBody, capUsd?: number): Promise<EngineResult> {
    const budget = this.budgetUsd(capUsd);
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
          // The status stays on it: this repeat paid nothing, so its hold goes back.
          throw Object.assign(
            new Error(
              "The account refused this as a repeat of an ask it may already have charged, so nothing extra was paid. " +
                "Do not send it again: telegraph_account shows what the last asks cost. The same ask can be made again " +
                "in about ten minutes, or worded differently now.",
            ),
            { status: 409 },
          );
        }
        throw e;
      }
    }, true, capUsd);
  }

  // Miner call: one named miner, no routing and no fallback, at that miner's price.
  async askMiner(miner: string, body: EngineBody): Promise<EngineResult> {
    // The miner route refuses both an idempotencyKey and a maxBudgetUsd field, so
    // this ask has the local guards only. One miner, one price, nothing to budget.
    const path = `/engine/ask/${encodeURIComponent(miner)}`;
    return this.paid<EngineResult>(path, body, (r) => costToCount(r?.result?.cost_usd, r?.result?.payments), async () => (await this.request("POST", path, body, ASK_WAIT_MS)).body, false);
  }

  // What is left to spend, the limit the user set, and what the last few asks cost.
  async account() {
    // /asks lists the account's asks through /engine/ask, from any app on the account
    // (this server's included). /agent/spend lists only agent-chat jobs, which this
    // server no longer makes, so it would show none of them.
    const [balance, asks, summary, limit] = await Promise.all([
      this.request("GET", "/engine/escrow/balance"),
      this.request("GET", "/asks?limit=5"),
      this.request("GET", "/asks/summary"),
      this.request("GET", "/agent/spend/limit").then((r) => r.body, () => undefined), // an older backend has none
    ]);
    const s = summary.body;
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
      totals: { asks: s.asks, cost_usd: s.costUsd, not_yet_priced: s.unpriced, need_attention: s.needAttention },
      totals_cover: "Asks through the Telegraph ask API from any app on this account. Chats in the Anjoman app are not counted here; the balance above includes them.",
      limits: this.spendToday(),
      // The question text stays out: it is the user's, not something an agent needs here.
      recent_asks: (asks.body.asks || []).map((a: any) => ({ status: a.status, cost_usd: a.costUsd, at: a.createdAt })),
      top_up: "Add funds at https://anjoman.ai (sign in, then Deposit). This server cannot add funds.",
    };
  }
}

// The call failed before it reached the account: no name lookup, or nothing listening.
function neverSent(e: unknown): boolean {
  const code = (e as { cause?: { code?: string } }).cause?.code;
  return code === "ENOTFOUND" || code === "ECONNREFUSED" || code === "EAI_AGAIN";
}
