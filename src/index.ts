import { CRM_DEMO, MODEL_DEMO, demoReason, policyApprovers, runDate, slackConfigured, thresholds } from "./config.js";
import { readDeals } from "./hubspot.js";
import { buildFacts, describeFlag, money, pct } from "./terms.js";
import { costOf, judgeDeals } from "./judge.js";
import { applyDecisions, decideInCode } from "./gate.js";
import { briefText, postBrief } from "./slack.js";
import type { DealFacts, Reviewed } from "./types.js";

const args = process.argv.slice(2);
if (args.includes("--help")) {
  console.log(
    [
      "Usage:",
      "  npm start                 review this week's open deals, post the brief to Slack if configured",
      "  npm start -- --dry-run    print the brief, post nothing",
      "  npm start -- --demo       replay the recorded deals and the recorded Claude call, no keys",
      "  npm start -- --record     (with ANTHROPIC_API_KEY) save Claude's output as the demo fixture",
    ].join("\n"),
  );
  process.exit(0);
}
const dryRun = args.includes("--dry-run");

const now = runDate();
const since = new Date(now.getTime() - thresholds.lookbackDays * 24 * 60 * 60 * 1000);
const today = now.toISOString().slice(0, 10);
const approvers = policyApprovers();

console.log(`── deal desk reviewer${CRM_DEMO ? ` (demo: ${demoReason()})` : ""}\n`);
if (CRM_DEMO) {
  console.log("   Replaying the recorded open deals of Fernhill Analytics, a fictional company.");
  console.log(
    MODEL_DEMO
      ? "   Claude's calls are the recorded output of one real run on these deals.\n"
      : "   Claude is reviewing them live with your ANTHROPIC_API_KEY.\n",
  );
}

const deals = await readDeals(since);
const facts = deals.map((d) => buildFacts(d, thresholds));
console.log(`${deals.length} open deals touched since ${since.toISOString().slice(0, 10)}\n`);

const reviewed: Reviewed[] = [];
const flagged: DealFacts[] = [];
for (const f of facts) {
  const tag = f.deal.name.padEnd(46);
  const off = `${pct(f.discountPct)} off`.padStart(10);
  const inCode = decideInCode(f, approvers);
  if (inCode?.by === "clean") console.log(`   ${tag}${off}  clean`);
  else if (inCode) console.log(`   ${tag}${off}  ${inCode.decision.approver} (rule: over the ceiling)`);
  else {
    console.log(`   ${tag}${off}  flagged`);
    flagged.push(f);
  }
  for (const fl of f.flags) console.log(`      · ${describeFlag(fl)}`);
  if (inCode) reviewed.push(inCode);
}

console.log(`\n${flagged.length} flagged deal(s) go to Claude with config/pricing-policy.md, in one call\n`);
const { output, usage } = await judgeDeals(flagged);
const { reviewed: judged, dropped } = applyDecisions(flagged, output, approvers, thresholds);
for (const r of judged) {
  const d = r.decision;
  const route = d.verdict === "within_policy" ? "within policy" : `needs ${d.approver}`;
  const note = r.by === "fallback" ? " (no decision returned)" : r.by === "override" ? " (gate: over the most any exception allows)" : "";
  console.log(`── ${r.facts.deal.name}  ${money(r.facts.net)}, ${pct(r.facts.discountPct)} off`);
  console.log(`   ${route}${note}: ${d.reason}`);
  if (d.ask) console.log(`   ${d.verdict === "within_policy" ? "fix" : "decide"}: ${d.ask}`);
  if (d.counter) console.log(`   counter: ${d.counter}`);
}
if (dropped.length) console.log(`\n   ignored ${dropped.length} decision(s) for deals that were never sent: ${dropped.join(", ")}`);
reviewed.push(...judged);

const order = new Map(facts.map((f, i) => [f.deal.id, i]));
reviewed.sort((a, b) => (order.get(a.facts.deal.id) ?? 0) - (order.get(b.facts.deal.id) ?? 0));
const need = reviewed.filter((r) => r.decision.verdict === "needs_approval");
const counts = [...new Set(need.map((r) => r.decision.approver))].map((a) => `${a} ${need.filter((r) => r.decision.approver === a).length}`);
console.log(`\nWithin policy: ${reviewed.length - need.length}. Need approval: ${need.length}${counts.length ? ` (${counts.join(", ")})` : ""}.`);
if (usage) {
  console.log(`Claude: ${usage.input_tokens} input tokens, ${usage.output_tokens} output tokens, about $${costOf(usage).toFixed(3)}`);
}

const brief = briefText(reviewed, today, approvers);
if (dryRun || CRM_DEMO || !slackConfigured()) {
  console.log("\nThe Slack brief this run would post:\n");
  console.log(brief.replace(/^/gm, "   "));
}
if (dryRun) console.log("\ndry run: nothing posted to Slack");
else if (CRM_DEMO) console.log("\ndemo: nothing posted, nothing approved, nothing changed in HubSpot");
else if (slackConfigured()) {
  await postBrief(brief);
  console.log("\nposted to Slack. Nothing was approved or changed in HubSpot.");
} else console.log("\nSlack not configured (optional). Nothing was approved or changed in HubSpot.");
