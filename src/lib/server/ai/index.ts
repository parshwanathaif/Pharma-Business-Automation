import "server-only";
import { AiNotConfiguredError, type AiProvider } from "./provider";
import { ClaudeProvider } from "./claude";

let provider: AiProvider | null = null;

export function aiConfigured(): boolean {
  return !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

/** Throws AiNotConfiguredError when no credential is configured - never fakes output. */
export function ai(): AiProvider {
  if (!aiConfigured()) throw new AiNotConfiguredError();
  provider ??= new ClaudeProvider();
  return provider;
}

export { AiNotConfiguredError };
