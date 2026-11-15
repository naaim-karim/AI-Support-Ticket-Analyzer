import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { TicketAnalysisSchema } from "@/lib/analysis";
import { INSTRUCTIONS, ProviderError, wrapTicket, type ProviderCall } from "./shared";

/** Checks a key with a free, read-only request. Returns true if Anthropic accepts it. */
export async function verifyAnthropicKey(apiKey: string) {
  const client = new Anthropic({ apiKey, maxRetries: 0, timeout: 10_000 });
  try {
    await client.models.list({ limit: 1 });
    return true;
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      return false;
    }
    if (error instanceof Anthropic.RateLimitError) {
      throw new ProviderError("rate_limit", "Anthropic rate limit reached.");
    }
    if (error instanceof Anthropic.APIConnectionError) {
      throw new ProviderError("connection", "Could not reach Anthropic.");
    }
    throw new ProviderError("upstream", "Anthropic error.");
  }
}

export const analyzeWithAnthropic: ProviderCall = async ({ message, apiKey, model }) => {
  const client = new Anthropic({ apiKey, maxRetries: 1 });

  try {
    const response = await client.beta.messages.parse({
      model,
      max_tokens: 4000,
      system: INSTRUCTIONS,
      // Triage is a simple classification + drafting task, so low effort keeps it fast.
      output_config: {
        effort: "low",
        format: betaZodOutputFormat(TicketAnalysisSchema),
      },
      // If a safety classifier declines, the API retries on a fallback model in the same call.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages: [{ role: "user", content: wrapTicket(message) }],
    });

    if (response.stop_reason === "refusal") {
      throw new ProviderError("refusal", "Model declined the request.");
    }
    if (response.stop_reason === "max_tokens") {
      throw new ProviderError("truncated", "Output hit max_tokens.");
    }
    return response.parsed_output;
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      throw new ProviderError("auth", "Anthropic rejected the API key.");
    }
    if (error instanceof Anthropic.RateLimitError) {
      throw new ProviderError("rate_limit", "Anthropic rate limit reached.");
    }
    if (error instanceof Anthropic.BadRequestError || error instanceof Anthropic.NotFoundError) {
      throw new ProviderError("bad_request", "Anthropic rejected the request.", error.message.slice(0, 200));
    }
    if (error instanceof Anthropic.APIConnectionError) {
      throw new ProviderError("connection", "Could not reach Anthropic.");
    }
    if (error instanceof Anthropic.APIError) {
      throw new ProviderError("upstream", `Anthropic error ${error.status}.`);
    }
    throw error;
  }
};
