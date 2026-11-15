import TicketAnalyzer from "@/components/TicketAnalyzer";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-4 py-8 sm:px-6 sm:py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
          AI Support Ticket Analyzer
        </h1>
        <p className="max-w-2xl text-sm text-muted sm:text-base">
          Triage customer messages in seconds: get the issue category, urgency, a short summary,
          and an editable draft reply.
        </p>
      </header>

      <TicketAnalyzer />

      <footer className="mt-auto pt-4 text-xs text-muted">
        AI-generated analysis can be wrong. Review replies before sending them to customers.
      </footer>
    </main>
  );
}
