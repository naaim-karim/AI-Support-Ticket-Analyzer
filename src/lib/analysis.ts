import { z } from "zod";

export const CATEGORIES = [
  "Billing",
  "Technical Issue",
  "Account Access",
  "Bug Report",
  "Feature Request",
  "Shipping & Delivery",
  "Refund Request",
  "General Inquiry",
  "Other",
] as const;

export const URGENCY_LEVELS = ["Low", "Medium", "High"] as const;

export const MIN_TICKET_LENGTH = 10;
export const MAX_TICKET_LENGTH = 5000;

/** Request body accepted by POST /api/analyze. */
export const AnalyzeRequestSchema = z.object({
  message: z
    .string()
    .trim()
    .min(MIN_TICKET_LENGTH, `Message must be at least ${MIN_TICKET_LENGTH} characters.`)
    .max(MAX_TICKET_LENGTH, `Message must be at most ${MAX_TICKET_LENGTH} characters.`),
  /** Optional bring-your-own-key. Used for this request only; never stored or logged. */
  userKey: z
    .object({
      provider: z.string(), // checked against PROVIDERS in the route
      apiKey: z.string().trim().min(10, "That API key looks too short.").max(400),
      /** Optional model override; the provider's default is used when empty. */
      model: z
        .string()
        .trim()
        .max(120)
        .regex(/^[\w.:/@-]*$/, "That model name contains invalid characters.")
        .optional(),
    })
    .optional(),
});

/** Structured output the model must return. Also used to validate the response. */
export const TicketAnalysisSchema = z.object({
  category: z.enum(CATEGORIES),
  urgency: z.enum(URGENCY_LEVELS),
  urgencyReason: z.string().min(1),
  summary: z.string().min(1),
  suggestedResponse: z.string().min(1),
});

export type TicketAnalysis = z.infer<typeof TicketAnalysisSchema>;
export type Urgency = (typeof URGENCY_LEVELS)[number];

/** Where a result came from, so the UI can label it honestly. */
export type AnalysisSource =
  | { mode: "live"; provider: string; model: string; keySource: "server" | "user" }
  | { mode: "demo"; reason: "no_key" | "forced" | "quota" };

export type AnalyzeResponse =
  | { ok: true; analysis: TicketAnalysis; source: AnalysisSource }
  | { ok: false; error: string };
