import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFacts } from "./terms.js";
import { applyDecisions, decideInCode, FALLBACK } from "./gate.js";
import { policyApprovers, type Thresholds } from "./config.js";
import type { Deal, Line } from "./types.js";

const t: Thresholds = {
  lookbackDays: 7,
  repBandPct: 10,
  maxWithoutApprovalPct: 20,
  ceilingPct: 30,
  standardPaymentTerms: ["net 30"],
  standardBilling: ["annual upfront"],
};
const approvers = ["Sales manager", "Legal", "Controller", "VP Sales", "CFO"];

const line = (over: Partial<Line> = {}): Line => ({
  id: "l1",
  name: "Platform",
  productId: "p1",
  quantity: 1,
  unitPrice: 1000,
  listPrice: 1000,
  amount: 1000,
  discountFieldPct: 0,
  recurring: true,
  ...over,
});
const deal = (lines: Line[], over: Partial<Deal> = {}): Deal => ({
  id: "d1",
  name: "Acme",
  owner: "Rep",
  stage: "contractsent",
  closeDate: null,
  paymentTerms: "Net 30",
  billingFrequency: "Annual upfront",
  termMonths: 12,
  specialTerms: null,
  lines,
  ...over,
});

test("a deal at list on standard terms is clean and never reaches the model", () => {
  const f = buildFacts(deal([line()]), t);
  assert.deepEqual(f.flags, []);
  assert.equal(decideInCode(f, approvers)?.by, "clean");
});

test("a unit price typed under list is caught even when the discount field says 0%", () => {
  const f = buildFacts(deal([line({ unitPrice: 800, amount: 800 })]), t);
  assert.equal(Math.round(f.discountPct), 20);
  assert.ok(f.flags.some((fl) => fl.kind === "price_override"));
  assert.ok(f.flags.some((fl) => fl.kind === "discount"));
});

test("a waived one-time line is a services flag and does not inflate the subscription discount", () => {
  const f = buildFacts(deal([line(), line({ id: "l2", name: "Implementation", recurring: false, unitPrice: 9000, listPrice: 9000, amount: 0 })]), t);
  assert.equal(f.discountPct, 0);
  assert.ok(f.flags.some((fl) => fl.kind === "services_discount"));
});

test("terms are compared without caring about case or hyphens", () => {
  const f = buildFacts(deal([line()], { paymentTerms: "NET-30", billingFrequency: "annual_upfront" }), t);
  assert.deepEqual(f.flags, []);
});

test("over the ceiling goes to the most senior approver by rule", () => {
  const f = buildFacts(deal([line({ amount: 600 })]), t);
  const r = decideInCode(f, approvers);
  assert.equal(r?.by, "rule");
  assert.equal(r?.decision.approver, "CFO");
});

test("the gate holds a skipped deal, drops an unknown one and refuses an unknown approver", () => {
  const a = buildFacts(deal([line({ amount: 850 })]), t);
  const b = buildFacts(deal([line({ amount: 850 })], { id: "d2" }), t);
  const { reviewed, dropped } = applyDecisions(
    [a, b],
    {
      decisions: [
        { dealId: "d1", verdict: "needs_approval", approver: "The Board", reason: "r", ask: "a", counter: null },
        { dealId: "zzz", verdict: "within_policy", approver: null, reason: "r", ask: null, counter: null },
      ],
    },
    approvers,
    t,
  );
  assert.deepEqual(dropped, ["zzz"]);
  assert.equal(reviewed[0].decision.approver, FALLBACK);
  assert.equal(reviewed[1].by, "fallback");
  assert.equal(reviewed[1].decision.verdict, "needs_approval");
});

test("the gate refuses 'within policy' above what any exception allows", () => {
  const f = buildFacts(deal([line({ amount: 750 })]), t);
  const { reviewed } = applyDecisions(
    [f],
    { decisions: [{ dealId: "d1", verdict: "within_policy", approver: null, reason: "r", ask: null, counter: null }] },
    approvers,
    t,
  );
  assert.equal(reviewed[0].by, "override");
  assert.equal(reviewed[0].decision.verdict, "needs_approval");
});

test("the shipped policy names its approvers, least to most senior, CFO last", () => {
  const names = policyApprovers();
  assert.ok(names.length >= 3);
  assert.equal(names.at(-1), "CFO");
});
