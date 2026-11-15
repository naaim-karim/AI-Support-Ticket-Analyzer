import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyAnthropicKey } from "@/lib/providers/anthropic";
import { verifyCompatibleKey } from "@/lib/providers/openai-compatible";
import { PROVIDERS, ProviderError } from "@/lib/providers/shared";

/**
 * Checks a visitor's own API key with a free, read-only provider request (no model call).
 * The key is used for this request only; it is never stored or logged.
 */

export type VerifyKeyResponse = { status: "valid" | "invalid" | "unverified" };

const BodySchema = z.object({
  provider: z.enum(PROVIDERS),
  apiKey: z.string().trim().min(10).max(400),
});

export async function POST(request: Request) {
  const body = BodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json<VerifyKeyResponse>({ status: "invalid" }, { status: 400 });
  }
  const { provider, apiKey } = body.data;

  try {
    const valid =
      provider === "anthropic"
        ? await verifyAnthropicKey(apiKey)
        : await verifyCompatibleKey(provider, apiKey);
    return NextResponse.json<VerifyKeyResponse>({ status: valid ? "valid" : "invalid" });
  } catch (error) {
    // Rate limits or outages: we couldn't tell either way.
    console.error(
      `${provider} key check failed: ${error instanceof ProviderError ? error.kind : error instanceof Error ? error.name : "unknown"}`,
    );
    return NextResponse.json<VerifyKeyResponse>({ status: "unverified" });
  }
}
