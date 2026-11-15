# AI Support Ticket Analyzer

A small portfolio demo that triages customer support messages with an LLM. Paste a ticket and get:

- **Issue category** (Billing, Technical Issue, Account Access, Bug Report, …)
- **Urgency** (Low / Medium / High) with a one-line reason
- **Short summary** for the support agent
- **Suggested customer response** that you can edit, reset, and copy

Built with **Next.js (App Router)**, **TypeScript**, **Tailwind CSS v4**, **Zod**, and five interchangeable AI providers: **Groq** (free tier, the default), **OpenAI**, **Google Gemini**, **OpenRouter**, and **Anthropic Claude**.

## How it works

```
Browser (TicketAnalyzer.tsx)
   │  POST /api/analyze { message, userKey? }
   ▼
Next.js route handler (src/app/api/analyze/route.ts)  ← server keys live here only
   │  1. Validate the request body with Zod
   │  2. Pick the provider: visitor's own key → server key → demo mode
   │  3. Call the model with a strict JSON schema (structured output)
   │  4. Re-validate the model's JSON against the same Zod schema
   ▼
{ ok: true, analysis, source } | { ok: false, error }
```

- **Structured, validated output.** `src/lib/analysis.ts` defines the result schema once. Each provider is asked for JSON matching it (Claude via the Anthropic SDK's Zod output format, the others via strict `json_schema` mode), and the route re-validates every response before it reaches the UI. Category and urgency are enums, so the model can't invent new values.
- **Pluggable providers.** Groq, OpenAI, Gemini, and OpenRouter all speak the OpenAI Chat Completions format, so they share one client (`openai-compatible.ts`) where each provider is a config entry. Claude uses the official Anthropic SDK. Errors from every provider map to a common set (bad key, rate limit/quota, bad request, refusal, truncation, network).
- **Bring your own key.** Visitors can switch on "Use my own API key", pick any of the five providers, paste a key, and optionally choose a model. The key is checked right away with a free, read-only provider request (`/api/verify-key`, no model call), and the panel shows whether it's active or rejected; a rejected key blocks analysis instead of silently falling back. The key travels with that single request, is never stored or logged on the server, and is kept only in the visitor's browser tab (`sessionStorage`).
- **Graceful fallbacks.** With no server key (or `DEMO_MODE=true`), or when the server's free-tier quota is exhausted, the app returns keyword-based sample results from `src/lib/demo.ts` with a clear "Demo" banner instead of failing.
- **Secrets stay server-side.** Server keys are read from `process.env` in the route handler and never reach the browser.
- The results panel shows which provider and model produced each analysis.

## Setup

**Prerequisites:** Node.js 20.9+. For real AI analysis, get a free [Groq API key](https://console.groq.com/keys) or a key from any other supported provider (see below). Without a key, the app runs in demo mode.

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create your local env file and add your key:

   ```bash
   cp .env.example .env.local
   ```

3. Start the dev server:

   ```bash
   npm run dev
   ```

4. Open [http://localhost:3000](http://localhost:3000).

## Environment variables

| Variable             | Description |
| -------------------- | ----------- |
| `GROQ_API_KEY`       | Groq key (free tier available). |
| `OPENAI_API_KEY`     | OpenAI key. |
| `GEMINI_API_KEY`     | Google Gemini key (free tier available). |
| `OPENROUTER_API_KEY` | OpenRouter key (one key, many models). |
| `ANTHROPIC_API_KEY`  | Anthropic key. |
| `<PROVIDER>_MODEL`   | Optional model override per provider, e.g. `GROQ_MODEL`, `OPENAI_MODEL`. Defaults: Groq `openai/gpt-oss-120b`, OpenAI `gpt-6-luna`, Gemini `gemini-3.5-flash-lite`, OpenRouter `openai/gpt-oss-120b`, Claude `claude-opus-5-5`. |
| `LLM_PROVIDER`       | Which provider the server uses when several keys are set: `groq`, `openai`, `gemini`, `openrouter`, or `anthropic`. Defaults to the first with a key, in that order. |
| `DEMO_MODE`          | `true` forces demo results for server requests (no API calls or cost). Visitors' own keys still work. |

All variables are optional. Set at least one provider key for real AI analysis; with none, the app runs in demo mode.

**Deploying publicly:** a free Groq key has daily limits shared by all visitors (about 1,000 requests/day on the free tier at the time of writing; check your limits in the Groq console). When they run out, the app falls back to demo results. If you use a paid key, set a spending limit in the provider's console.

`.env.local` is git-ignored. Never prefix the key with `NEXT_PUBLIC_`, which would expose it to the browser.

## Deploy to Cloudflare Workers

The app runs on Cloudflare Workers via the [OpenNext adapter](https://opennext.js.org/cloudflare) (`@opennextjs/cloudflare`). The API routes run on the Worker, so no separate server is needed. Config lives in `wrangler.jsonc` and `open-next.config.ts`.

**Test the Workers build locally** (uses your `.env.local`):

```bash
npm run preview
```

This builds with OpenNext and serves the app in the real Workers runtime at [http://localhost:8787](http://localhost:8787).

**Deploy from GitHub (Workers Builds):**

1. In the Cloudflare dashboard: **Workers & Pages → Create → Import a repository**, and pick this repo.
2. Set the **project name** to `ai-support-ticket-analyzer`. It must match `name` in `wrangler.jsonc`.
3. Set the **build command** to `npx opennextjs-cloudflare build` and the **deploy command** to `npx opennextjs-cloudflare deploy`.
4. Leave build variables empty and deploy.
5. In the Worker's **Settings → Variables and Secrets**, add `GROQ_API_KEY` (and any other provider keys) as **Secrets**, then redeploy. Without a key, the deployed app runs in demo mode.

**Or deploy from your machine:** `npx wrangler login`, then `npm run deploy`.

## Scripts

| Command         | Description                 |
| --------------- | --------------------------- |
| `npm run dev`   | Start the dev server        |
| `npm run build` | Production build            |
| `npm start`     | Serve the production build  |
| `npm run lint`  | Run ESLint                  |
| `npm run preview` | Build for Cloudflare and preview in the Workers runtime |
| `npm run deploy`  | Build for Cloudflare and deploy (needs `wrangler login`) |

## Project structure

```
src/
├── app/
│   ├── api/analyze/route.ts   # Server route: validation, provider selection, fallbacks
│   ├── api/verify-key/route.ts # Checks a visitor's own key without running a model
│   ├── globals.css            # Theme tokens (light/dark) and component classes
│   ├── layout.tsx
│   └── page.tsx               # Page shell
├── components/
│   └── TicketAnalyzer.tsx     # Input, loading/empty/error states, results dashboard
└── lib/
    ├── analysis.ts            # Zod schemas and shared types
    ├── providers/
    │   ├── shared.ts          # Prompt, provider list and defaults, common error type
    │   ├── openai-compatible.ts  # Groq, OpenAI, Gemini, OpenRouter (one client, config per provider)
    │   └── anthropic.ts       # Claude via the Anthropic SDK
    └── demo.ts                # Keyword-based sample results for demo mode
```

## Scope

This is intentionally a small demo: no authentication, database, billing, or persistence. Tickets are sent to the selected AI provider for analysis and are not stored by this app. Free AI tiers may use submitted data under their own terms, so don't paste real customer data into a public demo.
