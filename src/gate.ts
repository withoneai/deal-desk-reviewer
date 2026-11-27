import type { Thresholds } from "./config.js";
import { pct } from "./terms.js";
import type { DealFacts, Decision, Reviewed } from "./types.js";
import type { ModelDecisions } from "./judge.js";

/** Who gets a deal the review could not settle. */
export const FALLBACK = "Deal desk";

/**
 * Deals code can settle without a model: no flags means within the rep's own
 * authority; a discount over the hard ceiling goes to the policy's top
 * approver, always. No wording in a deal note should be able to talk a model
 * out of that.
 */
export function decideInCode(f: DealFacts, approvers: string[]): Reviewed | null {
  if (f.flags.length === 0) {
    return {
      facts: f,
      by: "clean",
      decision: { dealId: f.deal.id, verdict: "within_policy", approver: null, reason: "No flags.", ask: null, counter: null },
    };
  }
  const over = f.flags.find((fl) => fl.kind === "over_ceiling");
  if (over && over.kind === "over_ceiling") {
    const top = approvers.at(-1) ?? FALLBACK;
    return {
      facts: f,
      by: "rule",
      decision: {
        dealId: f.deal.id,
        verdict: "needs_approval",
        approver: top,
        reason: `${pct(over.pct)} off list is over the ${pct(over.ceiling)} ceiling, which only the ${top} can approve.`,
        ask: `Approve ${pct(over.pct)} on ${f.deal.name}, or send it back to ${f.deal.owner} to restructure.`,
        counter: null,
      },
    };
  }
  return null;
}

/**
 * Keeps only what can be trusted from the model:
 *  - a decision for a deal that was never sent is dropped;
 *  - a flagged deal the model skipped needs approval, never passes by default;
 *  - an approver the policy does not name becomes the deal desk;
 *  - "within policy" is refused for a deal whose arithmetic discount is over
 *    the most any policy exception allows.
 */
export function applyDecisions(
  flagged: DealFacts[],
  output: ModelDecisions,
  approvers: string[],
  t: Thresholds,
): { reviewed: Reviewed[]; dropped: string[] } {
  const sent = new Map(flagged.map((f) => [f.deal.id, f]));
  const dropped = output.decisions.filter((d) => !sent.has(d.dealId)).map((d) => d.dealId);
  const byId = new Map(output.decisions.filter((d) => sent.has(d.dealId)).map((d) => [d.dealId, d]));
  const known = (a: string | null) => approvers.find((x) => a !== null && x.toLowerCase() === a.trim().toLowerCase()) ?? null;

  const reviewed = flagged.map((f): Reviewed => {
    const d = byId.get(f.deal.id);
    if (!d) {
      return {
        facts: f,
        by: "fallback",
        decision: {
          dealId: f.deal.id,
          verdict: "needs_approval",
          approver: FALLBACK,
          reason: "The review returned no decision for this flagged deal, so it goes to the deal desk.",
          ask: "Review the flags on this deal by hand.",
          counter: null,
        },
      };
    }
    if (d.verdict === "within_policy" && f.discountPct > t.maxWithoutApprovalPct) {
      return {
        facts: f,
        by: "override",
        decision: {
          ...d,
          verdict: "needs_approval",
          approver: known(d.approver) ?? FALLBACK,
          reason: `${pct(f.discountPct)} off list is over the ${pct(t.maxWithoutApprovalPct)} that any exception allows without approval. The review said: ${d.reason}`,
        },
      };
    }
    const decision: Decision =
      d.verdict === "within_policy" ? { ...d, approver: null } : { ...d, approver: known(d.approver) ?? FALLBACK };
    return { facts: f, by: "model", decision };
  });
  return { reviewed, dropped };
}
