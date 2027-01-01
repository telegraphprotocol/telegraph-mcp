import { homedir } from "node:os";
import { join } from "node:path";
import { readWalletKey } from "./wallet.js";

// escrow: pay every ask from the Telegraph escrow balance, nothing else (default).
// x402: pay each ask from the wallet's USDC instead. auto: escrow, then x402.
export type PaymentMode = "auto" | "escrow" | "x402";

export interface Config {
  url: string; // the node's public base URL
  privateKey?: `0x${string}`;
  payment: PaymentMode;
  diamond: `0x${string}`;
  chainId: number;
  rpcUrl: string;
  home: string; // where the wallet and the spending record live
  maxAskUsd: number; // refuse to sign for one ask above this
  dailyLimitUsd: number; // refuse to sign once today's asks reach this
  maxBudgetUsdc: number; // max_budget_usdc sent with each routed ask, in μUSDC (0: none, a single-miner ask)
  agentDeposit: boolean; // also give the agent a telegraph_deposit tool
  apiKey?: string; // an Anjoman API key (anjoman_…): asks go through that account instead of this server's wallet
  apiUrl: string; // where the key is used
  keyPayment: KeyPayment; // how a key's asks are paid unless a call says otherwise
  hosted?: boolean; // served over HTTP to many users, each with their own key (src/http-server.ts)
  account?: string; // hosted, signed in with OAuth: whose key apiKey is, as that key is a short-lived one
  oauth?: { publicUrl: string; secret: string }; // hosted: people may also sign in with their Anjoman account (src/oauth.ts)
}

// An Anjoman API key. Keys made before the prefix changed start with tgk_ and still work.
export const API_KEY_RE = /^(anjoman|tgk)_[A-Za-z0-9_-]{20,}$/;

// How an ask made with an API key is paid: from the account's escrow balance, or x402 from its Solana or EVM address.
export const KEY_PAYMENTS = ["escrow", "solana", "evm"] as const;
export type KeyPayment = (typeof KEY_PAYMENTS)[number];

// The Telegraph testnet on Ethereum Sepolia: the default network, so the server
// works with no settings at all.
const DEFAULTS = {
  url: "https://devnode.telegraphprotocol.com",
  diamond: "0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b",
  chainId: 11155111,
  rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
  apiUrl: "https://backend.telegraphprotocol.com",
  // One call plus up to $0.25 of other miners: the most the testnet node takes.
  maxBudgetUsdc: 260_000,
};

const number = (raw: string | undefined, fallback: number, what: string) => {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${what} must be a number of 0 or more`);
  return n;
};

const wholeNumber = (raw: string | undefined, fallback: number, what: string) => {
  const n = number(raw, fallback, what);
  if (!Number.isSafeInteger(n)) throw new Error(`${what} must be a whole number`);
  return n;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const home = env.TELEGRAPH_HOME || join(homedir(), ".telegraph");
  // TELEGRAPH_EVM_PRIVATE_KEY is the v1 name, still accepted. Without either,
  // the wallet `setup` saved is used, so no client config ever holds a key.
  const key = (env.TELEGRAPH_PRIVATE_KEY || env.TELEGRAPH_EVM_PRIVATE_KEY || readWalletKey(home) || "").trim();
  if (key && !/^0x[0-9a-fA-F]{64}$/.test(key)) {
    throw new Error("TELEGRAPH_PRIVATE_KEY must be a 0x-prefixed 32-byte hex private key");
  }
  const payment = (env.TELEGRAPH_PAYMENT || "escrow").toLowerCase();
  if (payment !== "auto" && payment !== "escrow" && payment !== "x402") {
    throw new Error("TELEGRAPH_PAYMENT must be escrow, x402 or auto");
  }
  const apiKey = (env.TELEGRAPH_API_KEY || "").trim();
  if (apiKey && !API_KEY_RE.test(apiKey)) {
    throw new Error("TELEGRAPH_API_KEY must be an Anjoman API key, which starts with anjoman_ (create one on the API keys page)");
  }
  const keyPayment = (env.TELEGRAPH_KEY_PAYMENT || "escrow").trim().toLowerCase() as KeyPayment;
  if (!KEY_PAYMENTS.includes(keyPayment)) throw new Error("TELEGRAPH_KEY_PAYMENT must be escrow, solana or evm");
  const publicUrl = env.TELEGRAPH_PUBLIC_URL || "";
  const oauthSecret = env.TELEGRAPH_OAUTH_SECRET || "";
  if (publicUrl && !(URL.canParse(publicUrl) && new URL(publicUrl).origin === publicUrl)) {
    throw new Error("TELEGRAPH_PUBLIC_URL must be this server's address with no path or trailing slash, such as https://mcp.example.com");
  }
  if (!publicUrl !== !oauthSecret) throw new Error("TELEGRAPH_PUBLIC_URL and TELEGRAPH_OAUTH_SECRET must be set together");
  const diamond = env.TELEGRAPH_DIAMOND || DEFAULTS.diamond;
  if (!/^0x[0-9a-fA-F]{40}$/.test(diamond)) throw new Error("TELEGRAPH_DIAMOND must be an address");
  return {
    url: (env.TELEGRAPH_URL || DEFAULTS.url).replace(/\/+$/, ""),
    privateKey: key ? (key as `0x${string}`) : undefined,
    payment,
    diamond: diamond as `0x${string}`,
    chainId: wholeNumber(env.TELEGRAPH_CHAIN_ID, DEFAULTS.chainId, "TELEGRAPH_CHAIN_ID"),
    rpcUrl: env.TELEGRAPH_RPC_URL || DEFAULTS.rpcUrl,
    home,
    maxAskUsd: number(env.TELEGRAPH_MAX_ASK_USD, 0.5, "TELEGRAPH_MAX_ASK_USD"),
    dailyLimitUsd: number(env.TELEGRAPH_DAILY_LIMIT_USD, 5, "TELEGRAPH_DAILY_LIMIT_USD"),
    maxBudgetUsdc: wholeNumber(env.TELEGRAPH_MAX_BUDGET_USDC, DEFAULTS.maxBudgetUsdc, "TELEGRAPH_MAX_BUDGET_USDC"),
    agentDeposit: /^(1|true|yes)$/i.test(env.TELEGRAPH_ALLOW_AGENT_DEPOSIT || ""),
    apiKey: apiKey || undefined,
    apiUrl: (env.TELEGRAPH_API_URL || DEFAULTS.apiUrl).replace(/\/+$/, ""),
    keyPayment,
    oauth: publicUrl ? { publicUrl, secret: oauthSecret } : undefined,
  };
}
