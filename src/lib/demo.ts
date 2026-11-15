import type { TicketAnalysis } from "@/lib/analysis";

/**
 * Demo mode: a keyword-based stand-in for the LLM, used when no API key is set
 * (or DEMO_MODE=true). It lets anyone try the full UI without credentials.
 * The results are plausible but not real AI output.
 */

type Category = TicketAnalysis["category"];

const CATEGORY_RULES: { category: Category; keywords: RegExp }[] = [
  { category: "Refund Request", keywords: /\b(refund|money back|reimburse|charged twice|double charged)\b/i },
  { category: "Billing", keywords: /\b(bill|billing|invoice|charge|charged|card|payment|subscription|plan|upgrade|pricing|declined)\b/i },
  { category: "Account Access", keywords: /\b(log ?in|sign ?in|password|2fa|locked out|credentials|verification code|account access)\b/i },
  { category: "Shipping & Delivery", keywords: /\b(ship|shipping|deliver|delivery|package|tracking|courier|arrived)\b/i },
  { category: "Bug Report", keywords: /\b(bug|crash|crashes|error|broken|glitch|not working|doesn't work|stopped working)\b/i },
  { category: "Feature Request", keywords: /\b(feature|would be great|would love|could you add|suggestion|roadmap|wish)\b/i },
  { category: "Technical Issue", keywords: /\b(slow|loading|outage|down|sync|install|integration|api|timeout)\b/i },
  { category: "General Inquiry", keywords: /\b(how do i|how can i|question|wondering|is it possible|where can i)\b/i },
];

const HIGH_URGENCY = /\b(asap|urgent|immediately|emergency|right now|outage|down|data loss|lost (all )?(my )?data|hacked|security|fraud|lawyer|legal|deadline|in \d+ hours?|today)\b/i;
const MEDIUM_URGENCY = /\b(can't|cannot|unable|not working|doesn't work|stopped|broken|declined|error|still|again|frustrat)/i;

const RESPONSES: Record<Category, string> = {
  Billing:
    "I'm sorry for the trouble with your payment. I've flagged your account for our billing team so they can check what's blocking the charge on our side. In the meantime, could you confirm the last four digits of the card and the plan you're trying to purchase? Once we have that, we'll follow up as quickly as possible with next steps.",
  "Refund Request":
    "Thanks for letting us know, and I'm sorry about the unexpected charge. I've passed your request to our billing team to review. Could you share your [order number] or the date of the charge so we can locate it quickly? We'll update you as soon as the review is complete.",
  "Account Access":
    "I'm sorry you're having trouble signing in. For your security, I've started an account access review. Please check your spam folder for any verification emails, and reply with the email address on the account so we can confirm your identity and help you regain access.",
  "Shipping & Delivery":
    "Thanks for reaching out about your delivery. I'm checking on the shipment now. Could you share your [order number] so I can pull up the tracking details? I'll follow up with an update on where your package is and what we can do next.",
  "Bug Report":
    "Thanks for reporting this, and sorry for the disruption. I've logged the issue with our engineering team. To help them reproduce it, could you share the steps that lead to the problem, your device and browser (or app version), and a screenshot if possible?",
  "Feature Request":
    "Thank you for the thoughtful suggestion! I've shared it with our product team, who review customer feedback when planning the roadmap. I can't promise a timeline, but requests like yours directly shape what we build next.",
  "Technical Issue":
    "Sorry you're running into this. I'd like to help get it sorted quickly. Could you tell me when the issue started, what you see on screen (any error messages), and which device or browser you're using? With those details we can investigate and get back to you with next steps.",
  "General Inquiry":
    "Thanks for getting in touch! I'm happy to help with your question. I'm pulling together the details for you now and will follow up shortly. If there's anything else you'd like to add in the meantime, just reply to this message.",
  Other:
    "Thanks for reaching out. I've received your message and passed it to the right team. Could you share any additional details that might help us understand the situation? We'll follow up as soon as possible.",
};

/** The sentence that best explains the ticket: the first one matching the rule, else the first. */
function keySentence(text: string, pattern: RegExp | undefined, maxLength = 160): string {
  const sentences = text.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s/);
  const sentence = (pattern && sentences.find((s) => pattern.test(s))) || sentences[0] || "";
  return sentence.length > maxLength ? `${sentence.slice(0, maxLength - 1).trimEnd()}…` : sentence;
}

export function demoAnalyze(message: string): TicketAnalysis {
  const rule = CATEGORY_RULES.find((r) => r.keywords.test(message));
  const category = rule?.category ?? "Other";

  const urgency = HIGH_URGENCY.test(message)
    ? "High"
    : MEDIUM_URGENCY.test(message)
      ? "Medium"
      : "Low";

  const urgencyReason = {
    High: "The message signals a time-sensitive or severe problem.",
    Medium: "The customer is blocked or frustrated but no hard deadline is stated.",
    Low: "This is a question or feedback with no immediate impact.",
  }[urgency];

  return {
    category,
    urgency,
    urgencyReason,
    summary: `${category} ticket. Customer wrote: "${keySentence(message, rule?.keywords)}"`,
    suggestedResponse: `Hi there,\n\n${RESPONSES[category]}\n\nBest regards,\nThe Support Team`,
  };
}
