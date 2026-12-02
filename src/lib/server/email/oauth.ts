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
