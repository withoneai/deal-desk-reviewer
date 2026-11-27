/** A HubSpot CRM object as the v3 API returns it. */
export interface CrmObject {
  id: string;
  properties: Record<string, string | null | undefined>;
}

export interface Owner {
  id: string;
  name: string;
  email: string;
}

export interface Product {
  id: string;
  name: string;
  listPrice: number;
  recurring: boolean;
}

export interface Line {
  id: string;
  name: string;
  productId: string | null;
  quantity: number;
  /** The unit price on the line, which a rep can type over. */
  unitPrice: number;
  /** The product's catalog price, when the line is tied to a product. */
  listPrice: number | null;
  /** What the line actually charges per billing period, after any discount. */
  amount: number;
  /** HubSpot's own discount field on the line, in percent, if one was entered. */
  discountFieldPct: number;
  recurring: boolean;
}

export interface Deal {
  id: string;
  name: string;
  owner: string;
  stage: string;
  closeDate: string | null;
  paymentTerms: string | null;
  billingFrequency: string | null;
  termMonths: number | null;
  specialTerms: string | null;
  lines: Line[];
}

export type Flag =
  | { kind: "discount"; pct: number }
  | { kind: "over_ceiling"; pct: number; ceiling: number }
  | { kind: "price_override"; line: string; unitPrice: number; listPrice: number; pct: number }
  | { kind: "services_discount"; line: string; pct: number }
  | { kind: "payment_terms"; value: string }
  | { kind: "billing_frequency"; value: string }
  | { kind: "special_terms"; text: string };

export interface DealFacts {
  deal: Deal;
  /** List value of every line per billing period, before any discount. */
  gross: number;
  /** What the deal actually charges per billing period. */
  net: number;
  /** Discount off list on the subscription lines, percent, computed in code. */
  discountPct: number;
  flags: Flag[];
}

export interface Decision {
  dealId: string;
  verdict: "within_policy" | "needs_approval";
  approver: string | null;
  reason: string;
  ask: string | null;
  counter: string | null;
}

export interface Reviewed {
  facts: DealFacts;
  /** clean: no flags. rule: decided in code. model: Claude's call. fallback/override: the gate stepped in. */
  by: "clean" | "rule" | "model" | "fallback" | "override";
  decision: Decision;
}
