import { NextResponse } from "next/server";
import {
  AnalyzeRequestSchema,
  TicketAnalysisSchema,
  type AnalysisSource,
  type AnalyzeResponse,
} from "@/lib/analysis";
import { demoAnalyze } from "@/lib/demo";
import { analyzeWithAnthropic } from "@/lib/providers/anthropic";
import { createCompatibleCaller } from "@/lib/providers/openai-compatible";
import {
  PROVIDERS,
  PROVIDER_INFO,
  ProviderError,
  type Provider,
  type ProviderCall,
} from "@/lib/providers/shared";

// Route handlers run on the server only; server API keys never reach the browser.

const CALLERS: Record<Provider, ProviderCall> = {
  groq: createCompatibleCaller("groq"),
  openai: createCompatibleCaller("openai"),
  gemini: createCompatibleCaller("gemini"),
  openrouter: createCompatibleCaller("openrouter"),
  anthropic: analyzeWithAnthropic,
};

/** Server key for a provider, from e.g. GROQ_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY. */
function serverKey(provider: Provider) {
  return process.env[`${provider.toUpperCase()}_API_KEY`] || undefined;
}

/** Server model for a provider, from e.g. GROQ_MODEL, falling back to the default. */
function serverModel(provider: Provider) {
  return process.env[`${provider.toUpperCase()}_MODEL`] || PROVIDER_INFO[provider].defaultModel;
}

function isProvider(value: string): value is Provider {
  return (PROVIDERS as readonly string[]).includes(value);
}

/** The provider the server uses by default: LLM_PROVIDER if set, else the first with a key. */
function serverProvider(): Provider | null {
  const preferred = process.env.LLM_PROVIDER ?? "";
  if (isProvider(preferred) && serverKey(preferred)) return preferred;
  return PROVIDERS.find((p) => serverKey(p)) ?? null;
}

function json(body: AnalyzeResponse, status = 200) {
  return NextResponse.json(body, { status });
}

async function demo(message: string, reason: Extract<AnalysisSource, { mode: "demo" }>["reason"]) {
  await new Promise((resolve) => setTimeout(resolve, 900)); // mimic model latency
  return json({ ok: true, analysis: demoAnalyze(message), source: { mode: "demo", reason } });
}

function errorMessage(error: ProviderError, provider: Provider, keySource: "server" | "user") {
  const name = PROVIDER_INFO[provider].label;
  switch (error.kind) {
    case "auth":
      return keySource === "user"
        ? `${name} rejected your API key. Check that it's correct and active.`
        : `The server's ${name} API key is invalid.`;
    case "rate_limit":
      return keySource === "user"
        ? `${name} says your key hit a rate limit or has no remaining credit.`
        : `${name} rate limit reached. Wait a moment and try again.`;
    case "bad_request":
      // Show the provider's reason (e.g. unknown model) only to the person who owns the key.
      return keySource === "user" && error.detail
        ? `${name} rejected the request: ${error.detail}`
        : `${name} rejected the request. Check the model name and try again.`;
    case "refusal":
      return "The model declined to analyze this message. Try rephrasing it.";
    case "truncated":
      return "The analysis was cut off. Please try again.";
    case "connection":
      return `Could not reach ${name}. Check your connection and try again.`;
    case "upstream":
      return `${name} returned an error. Please try again.`;
  }
}

const STATUS: Record<ProviderError["kind"], number> = {
  auth: 401,
  rate_limit: 429,
  bad_request: 400,
  refusal: 422,
  truncated: 502,
  connection: 503,
  upstream: 502,
};

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "Request body must be valid JSON." }, 400);
  }

  const input = AnalyzeRequestSchema.safeParse(body);
  if (!input.success) {
    return json({ ok: false, error: input.error.issues[0]?.message ?? "Invalid request." }, 400);
  }
  const { message, userKey } = input.data;

  // Pick who handles this request: the visitor's own key wins, then the server's key, then demo.
  let provider: Provider;
  let apiKey: string;
  let model: string;
  let keySource: "server" | "user";
  if (userKey) {
    if (!isProvider(userKey.provider)) {
      return json({ ok: false, error: "Unsupported AI provider." }, 400);
    }
    provider = userKey.provider;
    apiKey = userKey.apiKey;
    model = userKey.model || PROVIDER_INFO[provider].defaultModel;
    keySource = "user";
  } else {
    if (process.env.DEMO_MODE === "true") return demo(message, "forced");
    const p = serverProvider();
    if (!p) return demo(message, "no_key");
    provider = p;
    apiKey = serverKey(p)!;
    model = serverModel(p);
    keySource = "server";
  }

  try {
    const raw = await CALLERS[provider]({ message, apiKey, model });

    // Validate again rather than trusting the provider's output blindly.
    const analysis = TicketAnalysisSchema.safeParse(raw);
    if (!analysis.success) {
      console.error(`Invalid ${provider} output`, analysis.error.issues);
      return json(
        { ok: false, error: "The model returned an unexpected format. Please try again." },
        502,
      );
    }

    return json({
      ok: true,
      analysis: analysis.data,
      source: { mode: "live", provider, model, keySource },
    });
  } catch (error) {
    if (error instanceof ProviderError) {
      // The shared free-tier quota is used up: keep the app usable with demo results.
      if (error.kind === "rate_limit" && keySource === "server") {
        return demo(message, "quota");
      }
      // Never log the key itself; only the provider and error kind.
      console.error(`${provider} error (${keySource} key): ${error.kind}`);
      return json({ ok: false, error: errorMessage(error, provider, keySource) }, STATUS[error.kind]);
    }
    console.error("Unexpected error", error);
    return json({ ok: false, error: "Something went wrong. Please try again." }, 500);
  }
}
