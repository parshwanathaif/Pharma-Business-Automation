import "server-only";
import { decrypt, encrypt } from "../crypto";

export interface TokenBundle {
  access_token: string;
  refresh_token?: string | null;
  expiry_date?: number | null; // ms epoch
  scope?: string;
  token_type?: string;
}

export const sealTokens = (t: TokenBundle) => encrypt(JSON.stringify(t));
export const openTokens = (s: string): TokenBundle => JSON.parse(decrypt(s));

export function baseUrl() {
  return (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

export function providerConfigured(p: "GMAIL" | "YAHOO") {
  if (p === "GMAIL") return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
  return !!(process.env.YAHOO_CLIENT_ID && process.env.YAHOO_CLIENT_SECRET);
}

export const REDIRECT = {
  GMAIL: () => `${baseUrl()}/api/email/oauth/gmail/callback`,
  YAHOO: () => `${baseUrl()}/api/email/oauth/yahoo/callback`,
};

/** When ALLOWED_MAILBOXES is set, only those addresses may be connected. */
export function assertMailboxAllowed(email: string) {
  const allowed = (process.env.ALLOWED_MAILBOXES ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (allowed.length && !allowed.includes(email.toLowerCase())) {
    throw new Error(`Mailbox ${email} is not in the allowed list (ALLOWED_MAILBOXES). Sign in with an authorised company mailbox.`);
  }
}
