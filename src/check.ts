import { CRM_DEMO, MODEL_DEMO, dealProperties, policyApprovers, slackConfigured, thresholds } from "./config.js";
import { probeHubSpot } from "./hubspot.js";

/** Proves the run will work before you rely on it: the policy parses, and (live) HubSpot answers. */
let failed = false;
try {
  const approvers = policyApprovers();
  if (!approvers.length) throw new Error('config/pricing-policy.md has no "## Approvers" section with "- **Role**" lines.');
  console.log(`✓ config/pricing-policy.md names ${approvers.length} approvers: ${approvers.join(", ")}`);
  console.log(
    `✓ flags: over ${thresholds.repBandPct}% off list, any typed-over list price, any discount on a one-time line, ` +
      `payment terms other than ${thresholds.standardPaymentTerms.join("/")}, billing other than ${thresholds.standardBilling.join("/")}, any special terms. ` +
      `Over ${thresholds.ceilingPct}% goes straight to ${approvers.at(-1)}.`,
  );
  console.log(`· deal properties read for terms: ${Object.values(dealProperties).join(", ")}`);
  if (CRM_DEMO) console.log("· No HubSpot keys, so nothing was probed. `npm start` replays the recorded deals.");
  else console.log(`✓ HubSpot answers (${await probeHubSpot()} owners on the first page)`);
  console.log(MODEL_DEMO ? "· No ANTHROPIC_API_KEY: Claude's decisions will be the recorded ones" : "✓ ANTHROPIC_API_KEY set");
  if (!CRM_DEMO) console.log(slackConfigured() ? "✓ Slack brief configured" : "· Slack brief not configured (optional)");
} catch (err) {
  console.error(`✗ ${err instanceof Error ? err.message : err}`);
  failed = true;
}
process.exit(failed ? 1 : 0);
