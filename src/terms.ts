import type { Thresholds } from "./config.js";
import type { Deal, DealFacts, Flag, Line } from "./types.js";

export const money = (n: number) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
export const pct = (n: number) => `${Math.round(n * 10) / 10}%`;

/** List value of a line per billing period: the catalog price when there is one, else the line's own price. */
export const lineGross = (l: Line) => (l.listPrice ?? l.unitPrice) * l.quantity;

const pctOff = (gross: number, net: number) => (gross > 0 ? ((gross - net) / gross) * 100 : 0);
const normal = (s: string) => s.trim().toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ");

/**
 * Everything that can be established with arithmetic, in code, before any
 * model sees the deal. The discount is measured against the product catalog,
 * not HubSpot's discount field: a rep who types a lower unit price over the
 * list price leaves that field at 0%, and that discount is just as real.
 */
export function buildFacts(deal: Deal, t: Thresholds): DealFacts {
  const gross = deal.lines.reduce((s, l) => s + lineGross(l), 0);
  const net = deal.lines.reduce((s, l) => s + l.amount, 0);
  // The discount that routes a deal is the subscription's. One-time services
  // are judged on their own (the services_discount flag below), so a waived
  // implementation fee cannot push a 5% subscription discount into a VP band.
  const subs = deal.lines.filter((l) => l.recurring);
  const discountPct = pctOff(
    subs.reduce((s, l) => s + lineGross(l), 0),
    subs.reduce((s, l) => s + l.amount, 0),
  );
  const flags: Flag[] = [];

  if (discountPct > t.ceilingPct) flags.push({ kind: "over_ceiling", pct: discountPct, ceiling: t.ceilingPct });
  else if (discountPct > t.repBandPct) flags.push({ kind: "discount", pct: discountPct });

  for (const l of deal.lines) {
    if (l.listPrice !== null && l.unitPrice < l.listPrice - 0.005) {
      flags.push({ kind: "price_override", line: l.name, unitPrice: l.unitPrice, listPrice: l.listPrice, pct: pctOff(l.listPrice, l.unitPrice) });
    }
    if (!l.recurring) {
      const off = pctOff(lineGross(l), l.amount);
      if (off > 0.05) flags.push({ kind: "services_discount", line: l.name, pct: off });
    }
  }
  if (deal.paymentTerms && !t.standardPaymentTerms.includes(normal(deal.paymentTerms))) {
    flags.push({ kind: "payment_terms", value: deal.paymentTerms });
  }
  if (deal.billingFrequency && !t.standardBilling.includes(normal(deal.billingFrequency))) {
    flags.push({ kind: "billing_frequency", value: deal.billingFrequency });
  }
  if (deal.specialTerms) flags.push({ kind: "special_terms", text: deal.specialTerms });

  return { deal, gross, net, discountPct, flags };
}

export function describeFlag(f: Flag): string {
  switch (f.kind) {
    case "over_ceiling":
      return `${pct(f.pct)} off list on the subscription, over the ${pct(f.ceiling)} ceiling.`;
    case "discount":
      return `${pct(f.pct)} off list on the subscription.`;
    case "price_override":
      return `${f.line}: unit price typed in at ${money(f.unitPrice)} against a list price of ${money(f.listPrice)} (${pct(f.pct)} off, not in the discount field).`;
    case "services_discount":
      return `${f.line}: one-time services line ${f.pct >= 99.95 ? "waived entirely" : `discounted ${pct(f.pct)}`}.`;
    case "payment_terms":
      return `Payment terms: ${f.value}.`;
    case "billing_frequency":
      return `Billing: ${f.value}.`;
    case "special_terms":
      return `Special terms written on the deal: "${f.text}"`;
  }
}
