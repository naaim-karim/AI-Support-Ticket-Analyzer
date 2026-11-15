import { CATEGORIES, URGENCY_LEVELS } from "@/lib/analysis";
import {
  INSTRUCTIONS,
  PROVIDER_INFO,
  ProviderError,
  wrapTicket,
  type Provider,
  type ProviderCall,
} from "./shared";

/**
 * One client for every provider that speaks the OpenAI Chat Completions format
 * (Groq, OpenAI, Gemini's compatibility endpoint, OpenRouter). Each provider is a config entry.
 */
type CompatibleProvider = Exclude<Provider, "anthropic">;

const CONFIG: Record<
  CompatibleProvider,
  {
    url: string;
    /** Cheap authenticated GET used to check a key without running a model. */
    verifyUrl: string;
    extraBody?: Record<string, unknown>;
    headers?: Record<string, string>;
  }
> = {
  groq: {
    url: "https://api.groq.com/openai/v1/chat/completions",
    verifyUrl: "https://api.groq.com/openai/v1/models",
    extraBody: { reasoning_effort: "low", include_reasoning: false, max_completion_tokens: 2000 },
  },
  openai: {
    url: "https://api.openai.com/v1/chat/completions",
    verifyUrl: "https://api.openai.com/v1/models",
  },
  gemini: {
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    verifyUrl: "https://generativelanguage.googleapis.com/v1beta/openai/models",
    extraBody: { reasoning_effort: "low" },
  },
  openrouter: {
    url: "https://openrouter.ai/api/v1/chat/completions",
    // OpenRouter's model list is public, so check the key's own info endpoint instead.
    verifyUrl: "https://openrouter.ai/api/v1/key",
    // Only route to upstream providers that support strict JSON schema output.
    extraBody: { provider: { require_parameters: true } },
    headers: { "X-OpenRouter-Title": "AI Support Ticket Analyzer" },
  },
};

// Strict JSON schema mirroring TicketAnalysisSchema (strict mode requires every property
// in `required` and additionalProperties: false). The route re-validates with Zod.
const RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    category: { type: "string", enum: [...CATEGORIES] },
    urgency: { type: "string", enum: [...URGENCY_LEVELS] },
    urgencyReason: { type: "string" },
    summary: { type: "string" },
    suggestedResponse: { type: "string" },
  },
  required: ["category", "urgency", "urgencyReason", "summary", "suggestedResponse"],
  additionalProperties: false,
};

type ChatResponse = {
  choices?: {
    finish_reason?: string;
    message?: { content?: string | null; refusal?: string | null };
  }[];
};

/** Pull a short, human-readable reason out of a provider error body. */
async function errorDetail(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.json()) as unknown;
    const first = Array.isArray(body) ? body[0] : body;
    const message = (first as { error?: { message?: unknown } })?.error?.message;
    return typeof message === "string" ? message.slice(0, 200) : undefined;
  } catch {
    return undefined;
  }
}

/** Checks a key with a free, read-only request. Returns true if the provider accepts it. */
export async function verifyCompatibleKey(provider: CompatibleProvider, apiKey: string) {
  const { verifyUrl, headers } = CONFIG[provider];
  const label = PROVIDER_INFO[provider].label;
  let res: Response;
  try {
    res = await fetch(verifyUrl, {
      headers: { Authorization: `Bearer ${apiKey}`, ...headers },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new ProviderError("connection", `Could not reach ${label}.`);
  }
  if (res.ok) return true;
  if (res.status === 401 || res.status === 403) return false;
  if (res.status === 400 && /api key/i.test((await errorDetail(res)) ?? "")) return false; // Gemini
  if (res.status === 429) throw new ProviderError("rate_limit", `${label} rate limit reached.`);
  throw new ProviderError("upstream", `${label} error ${res.status}.`);
}

export function createCompatibleCaller(provider: CompatibleProvider): ProviderCall {
  const { url, extraBody, headers } = CONFIG[provider];
  const label = PROVIDER_INFO[provider].label;

  return async ({ message, apiKey, model }) => {
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          ...headers,
        },
        body: JSON.stringify({
          model,
          // Instructions go in the user turn: it works across all providers, including
          // reasoning models that recommend avoiding system prompts.
          messages: [{ role: "user", content: `${INSTRUCTIONS}\n\n${wrapTicket(message)}` }],
          response_format: {
            type: "json_schema",
            json_schema: { name: "ticket_analysis", strict: true, schema: RESPONSE_SCHEMA },
          },
          ...extraBody,
        }),
        signal: AbortSignal.timeout(45_000),
      });
    } catch {
      throw new ProviderError("connection", `Could not reach ${label}.`);
    }

    if (res.status === 401 || res.status === 403) {
      throw new ProviderError("auth", `${label} rejected the API key.`);
    }
    if (res.status === 429) {
      throw new ProviderError("rate_limit", `${label} rate limit or quota reached.`);
    }
    if (res.status === 400 || res.status === 404 || res.status === 422) {
      const detail = await errorDetail(res);
      // Gemini reports an invalid key as a 400 rather than a 401.
      if (detail && /api key/i.test(detail)) {
        throw new ProviderError("auth", `${label} rejected the API key.`);
      }
      throw new ProviderError("bad_request", `${label} rejected the request.`, detail);
    }
    if (!res.ok) {
      throw new ProviderError("upstream", `${label} error ${res.status}.`);
    }

    const data = (await res.json()) as ChatResponse;
    const choice = data.choices?.[0];
    if (choice?.message?.refusal) {
      throw new ProviderError("refusal", `${label} declined the request.`);
    }
    if (choice?.finish_reason === "length") {
      throw new ProviderError("truncated", "Output hit the token limit.");
    }
    const content = choice?.message?.content;
    if (!content) return null;
    try {
      return JSON.parse(content) as unknown;
    } catch {
      return null; // The route reports this as an invalid format.
    }
  };
}
