import "dotenv/config";
import { readFileSync } from "node:fs";
import { One } from "@withone/sdk";

/**
 * Two switches, so a fresh clone runs with nothing configured and gets more
 * real as you add keys:
 *
 *  - CRM_DEMO: the HubSpot reads come from fixtures/ (a fictional analytics
 *    company's open deals) when the One keys are missing, or with --demo.
 *  - MODEL_DEMO: Claude's decisions are replayed from fixtures/decisions.json
 *    (one real recorded call) unless ANTHROPIC_API_KEY is set. Set only that
 *    key and Claude reviews the recorded deals live.
 */
const ONE_KEYS = Boolean(process.env.ONE_SECRET && process.env.ONE_CONNECTION_HUBSPOT);
const FORCE_DEMO = process.argv.includes("--demo");

export const CRM_DEMO = FORCE_DEMO || !ONE_KEYS;
export const MODEL_DEMO = FORCE_DEMO || !process.env.ANTHROPIC_API_KEY;
export const RECORD = process.argv.includes("--record");

export function demoReason(): string {
  if (FORCE_DEMO) return "--demo";
  if (!ONE_KEYS) return "no HubSpot keys in the environment";
  return "";
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing ${name}. Copy .env.example to .env and fill it in.`);
    console.error("Or run `npm start -- --demo` to replay the recorded deals, no keys needed.");
    process.exit(1);
  }
  return value;
}

let client: One | undefined;
export function oneClient(): One {
  client ??= new One(required("ONE_SECRET"));
  return client;
}

export const connections = {
  hubspot: () => required("ONE_CONNECTION_HUBSPOT"),
  slack: () => required("ONE_CONNECTION_SLACK"),
};

/** Slack is an optional output: configured means both env lines are set. */
export const slackConfigured = () => Boolean(process.env.ONE_CONNECTION_SLACK && process.env.SLACK_CHANNEL);
export const slackChannel = () => required("SLACK_CHANNEL");

export const CLAUDE_MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";

function numberEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    console.error(`${name} must be a number of 0 or more, not "${raw}".`);
    process.exit(1);
  }
  return value;
}

function listEnv(name: string, fallback: string[]): string[] {
  const raw = process.env[name];
  if (!raw) return fallback;
  return raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}

/**
 * The arithmetic that decides what gets flagged, and the one hard ceiling.
 * What a flag means, and who approves it, is in config/pricing-policy.md.
 */
export const thresholds = {
  lookbackDays: numberEnv("LOOKBACK_DAYS", 7),
  repBandPct: numberEnv("REP_DISCOUNT_PCT", 10),
  maxWithoutApprovalPct: numberEnv("MAX_WITHOUT_APPROVAL_PCT", 20),
  ceilingPct: numberEnv("DISCOUNT_CEILING_PCT", 30),
  standardPaymentTerms: listEnv("STANDARD_PAYMENT_TERMS", ["net 30"]),
  standardBilling: listEnv("STANDARD_BILLING", ["annual upfront"]),
};
export type Thresholds = typeof thresholds;

/**
 * Payment terms, billing frequency, contract length and special terms are
 * custom deal properties in most HubSpot portals. Map them to yours here.
 */
export const dealProperties = {
  paymentTerms: process.env.DEAL_PROP_PAYMENT_TERMS || "payment_terms",
  billingFrequency: process.env.DEAL_PROP_BILLING || "billing_frequency",
  termMonths: process.env.DEAL_PROP_TERM_MONTHS || "contract_term_months",
  specialTerms: process.env.DEAL_PROP_SPECIAL_TERMS || "special_terms",
};

export function loadFixture(relPath: string): unknown {
  const url = new URL(`../fixtures/${relPath}`, import.meta.url);
  try {
    return JSON.parse(readFileSync(url, "utf8"));
  } catch {
    throw new Error(`No fixture at fixtures/${relPath}.`);
  }
}

/** "Today" for the run: the clock live, pinned to the capture day for the recorded deals. */
export function runDate(): Date {
  if (CRM_DEMO) return new Date((loadFixture("meta.json") as { captured_at: string }).captured_at);
  return new Date();
}

export function loadPolicy(): string {
  return readFileSync(new URL("../config/pricing-policy.md", import.meta.url), "utf8");
}

/**
 * The approvers the policy names, read from its "## Approvers" section
 * ("- **Sales manager** (Renee Alvarez): ..."). The gate only accepts a route
 * to one of these, so the model cannot invent an approver.
 */
export function policyApprovers(policy = loadPolicy()): string[] {
  const section = policy.split(/^## /m).find((s) => s.toLowerCase().startsWith("approvers"));
  if (!section) return [];
  return [...section.matchAll(/^- \*\*(.+?)\*\*/gm)].map((m) => m[1].trim());
}
