import type { KeyPayment } from "./config.js";

// Key mode: asks go through the user's Anjoman account, which pays for them itself — from its escrow balance, or
// x402 from its Solana or EVM address: an auto-routed ask (the node picks the miner) or a miner call (one named
// miner). A request can first be developed (free) into the complete text to approve. No wallet, signature or chain
// call happens in this process.

/** The body fields that choose how the account pays. Escrow is the account's default, so it needs none. */
export function paymentFields(payment: KeyPayment): Record<string, string> {
  return payment === "escrow" ? {} : { paymentMethod: "x402", network: payment };
}

const ASK_WAIT_MS = 110_000; // an ask answers within the node's own 60 seconds, a request takes up to 90 to develop

// The body of an auto-routed ask or a miner call, as the node takes it. An auto-routed ask can also carry `maxBudgetUsd`
// (the most it may cost, first call included) and `idempotencyKey` (a second ask with the same key is refused, not paid again).
export type EngineBody = Record<string, unknown>;

// What the account returns for an auto-routed ask or a miner call: the node's reply and its payment receipt.
export interface EngineResult {
  result: any;
  receipt: unknown;
}

// A developed request, ready for the user to approve, or the one question that is indispensable.
export type DevelopResult = { type: "prompt"; prompt: string } | { type: "clarification"; question: string };

export class AnjomanApi {
  constructor(
    private baseUrl: string,
    private key: string,
  ) {}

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
      throw new Error(`${res.status} from ${path}: ${message}`);
    }
    return { status: res.status, body: parsed };
  }

  // Free, and nothing is sent to the network: the objective becomes the complete request to show the user for approval.
  // `previousPrompt` is a request developed earlier that `objective` asks to revise; `context` is what earlier turns established.
  async develop(input: { objective: string; context?: string; previousPrompt?: string }): Promise<DevelopResult> {
    return (await this.request("POST", "/develop", input, ASK_WAIT_MS)).body;
  }

  // Auto-routed: the node picks the best-ranked live miner and asks the next ones for what it missed, within the
  // budget (0.26 USDC per ask unless `maxBudgetUsd` says less; only the miners whose answers are used are billed).
  // Paid on Solana it goes without the budget: one miner answers.
  async askAuto(body: EngineBody): Promise<EngineResult> {
    return (await this.request("POST", "/engine/ask", body, ASK_WAIT_MS)).body;
  }

  // Miner call: one named miner, no routing and no fallback, at that miner's price.
  async askMiner(miner: string, body: EngineBody): Promise<EngineResult> {
    return (await this.request("POST", `/engine/ask/${encodeURIComponent(miner)}`, body, ASK_WAIT_MS)).body;
  }

  // What is left to spend, what the account's asks number and cost, and the last few.
  async account() {
    const [balance, summary, recent] = await Promise.all([
      this.request("GET", "/engine/escrow/balance"),
      this.request("GET", "/asks/summary"),
      this.request("GET", "/asks?limit=5"),
    ]);
    const b = balance.body;
    return {
      mode: "Anjoman account, through an API key",
      // spendable = in escrow − not yet charged − a requested withdrawal (the node's ledger keeps no debt).
      escrow: {
        spendable_usd: b.effectiveBalance,
        in_escrow_usd: b.escrowBalance,
        not_yet_charged_usd: b.unbilled ?? "0",
        withdrawal_requested: b.withdrawal ?? null,
      },
      totals: summary.body,
      recent_asks: (recent.body.asks || []).map((a: any) => ({ status: a.status, fulfillment: a.fulfillment, cost_usd: a.costUsd, at: a.createdAt })),
      top_up:
        "Add funds in Anjoman: sign in, then use Deposit in the wallet menu. Asks paid with x402 on Solana come from the " +
        "account's Solana address instead (in the same menu; free test USDC at https://faucet.circle.com). This server cannot deposit.",
    };
  }
}
