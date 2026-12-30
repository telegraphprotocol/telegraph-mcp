import { createHash } from "node:crypto";
import type { Config } from "./config.js";

// Hosted mode only: people sign in with their Anjoman account (OAuth) instead of sending an API key. The account API is
// the authorization server; this server only points clients at it and has it check each token. The client's token is
// never used upstream: the account API gives back a short-lived key for the same account, and asks go out with that.

export const SCOPE = "telegraph";
const METADATA_PATH = "/.well-known/oauth-protected-resource";

/** The protected resource metadata (RFC 9728) served at `path`, or undefined if that is not one of its addresses. */
export function resourceMetadata(cfg: Config, path: string) {
  if (!cfg.oauth || (path !== METADATA_PATH && path !== `${METADATA_PATH}/mcp`)) return undefined;
  return {
    // Must be the address the user typed, character for character, so the /mcp address has its own document.
    resource: cfg.oauth.publicUrl + path.slice(METADATA_PATH.length),
    authorization_servers: [cfg.apiUrl],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "Telegraph",
    resource_documentation: "https://docs.telegraphprotocol.com",
  };
}

/** What a 401 adds so a client knows where to send the person to sign in. */
export const challenge = (cfg: Config, path: string) =>
  cfg.oauth ? `, resource_metadata="${cfg.oauth.publicUrl}${METADATA_PATH}${path === "/mcp" ? "/mcp" : ""}", scope="${SCOPE}"` : "";

export interface SignedIn {
  key: string; // the short-lived key asks are made with
  account: string; // the same for every token of one account, so its daily count and repeat guard survive a renewal
}
const checked = new Map<string, { found: SignedIn | false; until: number }>();
const INVALID_MS = 60_000; // how long a refused token is remembered
const MARGIN_MS = 30_000; // stop using a key this long before it ends, so a request never starts with one about to expire

/** Whether `signedIn` can answer for this token without asking the account API. */
export const isChecked = (token: string) => (checked.get(idOf(token))?.until ?? 0) > Date.now();
const idOf = (token: string) => createHash("sha256").update(token).digest("hex");

/** Drops a key the account API refused, so the next request with that person's token gets a new one. */
export function forgetKey(key: string) {
  for (const [id, { found }] of checked) if (found && found.key === key) checked.delete(id);
}

/** The account a token was issued to, or false if the account API does not accept it for this server. */
export async function signedIn(cfg: Config, token: string): Promise<SignedIn | false | "unreachable"> {
  if (!/^[\w-]{20,200}$/.test(token)) return false; // not the form the account API gives out
  const id = idOf(token);
  const hit = checked.get(id);
  if (hit && hit.until > Date.now()) return hit.found;
  try {
    const res = await fetch(`${cfg.apiUrl}/oauth/exchange`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", "X-MCP-Secret": cfg.oauth!.secret },
      body: JSON.stringify({ token }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return "unreachable"; // a wrong secret or an outage is not the token's fault
    const reply = (await res.json()) as { active: boolean; key: string; expiresIn: number; account: string };
    if (checked.size > 10_000) for (const [k, v] of checked) if (v.until < Date.now()) checked.delete(k);
    const found = reply.active && { key: reply.key, account: reply.account };
    checked.set(id, { found, until: Date.now() + (found ? reply.expiresIn * 1000 - MARGIN_MS : INVALID_MS) });
    return found;
  } catch {
    return "unreachable";
  }
}
