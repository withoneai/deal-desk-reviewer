import Anthropic from "@anthropic-ai/sdk";
import { writeFileSync } from "node:fs";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { CLAUDE_MODEL, MODEL_DEMO, RECORD, loadFixture, loadPolicy } from "./config.js";
import { describeFlag, lineGross, money, pct } from "./terms.js";
import type { DealFacts } from "./types.js";

export const DecisionsSchema = z.object({
  decisions: z.array(
    z.object({
      dealId: z.string(),
      verdict: z.enum(["within_policy", "needs_approval"]),
      approver: z.string().nullable(),
      reason: z.string(),
      ask: z.string().nullable(),
      counter: z.string().nullable(),
    }),
  ),
});
export type ModelDecisions = z.infer<typeof DecisionsSchema>;

function describeDeal(f: DealFacts): string {
  const d = f.deal;
  return [
    `### dealId: ${d.id}`,
    `Deal: ${d.name}. Owner: ${d.owner}. Stage: ${d.stage}. Close date: ${d.closeDate ?? "(none)"}.`,
    `Contract term: ${d.termMonths !== null ? `${d.termMonths} months` : "(not recorded)"}. Payment terms: ${d.paymentTerms ?? "(not recorded)"}. Billing: ${d.billingFrequency ?? "(not recorded)"}.`,
    `Lines (per billing period):`,
    ...d.lines.map(
      (l) =>
        `  - ${l.name}${l.recurring ? "" : " (one-time)"}: ${l.quantity} x ${money(l.unitPrice)}${l.listPrice !== null ? ` (list ${money(l.listPrice)})` : ""}${l.discountFieldPct ? `, discount field ${pct(l.discountFieldPct)}` : ""} = ${money(l.amount)} against ${money(lineGross(l))} at list`,
    ),
    `Total: ${money(f.net)} against ${money(f.gross)} at list. Subscription discount off list: ${pct(f.discountPct)}.`,
    `Special terms: ${d.specialTerms ?? "(none)"}`,
    `Flags raised in code:`,
    ...f.flags.map((fl) => `  - ${describeFlag(fl)}`),
  ].join("\n");
}

/** Kept separate from the call so the exact prompt can be read, tested and recorded. */
export function buildPrompt(flagged: DealFacts[]): string {
  return `You are the deal desk. Code has already read every open deal touched this week and flagged the ones below; every deal not listed here is within the rep's own authority and is not your concern. Every number and flag below was computed in code from the CRM. Do not re-derive them. Your job is the call on each deal: is it within our pricing policy as written, or does it need someone's approval before the quote goes out, and if so whose.

## Our pricing policy

${loadPolicy()}

## The flagged deals

${flagged.map(describeDeal).join("\n\n")}

## Instructions

- One decision per dealId above, with dealId copied exactly.
- verdict: "within_policy" only when the policy as written already allows every flagged term on the deal. Otherwise "needs_approval".
- approver: for needs_approval, exactly one approver role, spelled as it appears in the policy's Approvers section. When several terms need different approvers, pick the most senior one the policy requires. Null for within_policy.
- reason: written for the approver, one or two sentences, with the numbers that decide it. Read special terms for anything that changes the real price (free months, price locks, ramps) and count it the way the policy says.
- ask: for needs_approval, the one decision the approver is being asked to make. For within_policy, a fix the rep should make in the CRM, or null.
- counter: what the rep could offer instead that the policy already allows, if there is one. Otherwise null.
- Never invent a fact, a person, a competitor, a quote or a conversation that is not given above.
- No em dashes or en dashes anywhere. Use a comma, period, colon or parentheses.`;
}

export interface JudgeResult {
  output: ModelDecisions;
  usage: { input_tokens: number; output_tokens: number } | null;
}

/** $ per token for the cost line. Claude Opus 5.5: $4 in, $20 out per million. */
const PRICE = { input: 4 / 1_000_000, output: 20 / 1_000_000 };

export function costOf(usage: { input_tokens: number; output_tokens: number }): number {
  return usage.input_tokens * PRICE.input + usage.output_tokens * PRICE.output;
}

/**
 * One Claude call for the whole week: every flagged deal with its lines, its
 * terms and the flags code raised, against the pricing policy. Which deals
 * reach this function is decided in code (src/terms.ts); what comes back is
 * checked in code (src/gate.ts). Without an Anthropic key this returns the
 * output Claude actually produced for the recorded deals.
 */
export async function judgeDeals(flagged: DealFacts[]): Promise<JudgeResult> {
  if (flagged.length === 0) return { output: { decisions: [] }, usage: null };
  if (MODEL_DEMO) return { output: DecisionsSchema.parse(loadFixture("decisions.json")), usage: null };

  const client = new Anthropic();
  const response = await client.messages.parse({
    model: CLAUDE_MODEL,
    max_tokens: 16000,
    messages: [{ role: "user", content: buildPrompt(flagged) }],
    output_config: { effort: "high", format: zodOutputFormat(DecisionsSchema) },
  });
  if (response.stop_reason === "refusal") throw new Error("Claude declined to review these deals.");
  if (!response.parsed_output) throw new Error("Claude returned output that did not match the schema.");

  const usage = { input_tokens: response.usage.input_tokens, output_tokens: response.usage.output_tokens };
  if (RECORD) {
    writeFileSync(new URL("../fixtures/decisions.json", import.meta.url), JSON.stringify(response.parsed_output, null, 2) + "\n");
    writeFileSync(
      new URL("../fixtures/decisions.meta.json", import.meta.url),
      JSON.stringify(
        {
          model: response.model,
          recorded_at: new Date().toISOString().slice(0, 10),
          ...usage,
          cost_usd: Math.round(costOf(usage) * 10000) / 10000,
          note: "One real Claude call on the exact prompt src/judge.ts builds for the recorded deals. npm start replays it when no ANTHROPIC_API_KEY is set.",
        },
        null,
        2,
      ) + "\n",
    );
  }
  return { output: response.parsed_output, usage };
}
