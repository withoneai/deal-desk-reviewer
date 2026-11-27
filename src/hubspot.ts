import {
  batchReadAssociationsBetweenObjectTypes,
  batchReadCrmObjectsIdOrUniqueProperty,
  listCrmOwnersPaginated,
  searchCrmObjectsObjectType,
} from "@withone/sdk/hubspot";
import { CRM_DEMO, connections, dealProperties, loadFixture, oneClient } from "./config.js";
import type { CrmObject, Deal, Line, Owner, Product } from "./types.js";

/**
 * Every call here is a typed read from the One SDK's HubSpot module. This
 * agent never writes to the CRM: approving a discount is still a person's
 * job, in HubSpot, where the audit trail lives.
 */

const DEAL_PROPERTIES = [
  "dealname",
  "dealstage",
  "closedate",
  "hubspot_owner_id",
  "hs_lastmodifieddate",
  dealProperties.paymentTerms,
  dealProperties.billingFrequency,
  dealProperties.termMonths,
  dealProperties.specialTerms,
];
const LINE_PROPERTIES = [
  "name",
  "hs_product_id",
  "quantity",
  "price",
  "amount",
  "hs_discount_percentage",
  "recurringbillingfrequency",
];
const PRODUCT_PROPERTIES = ["name", "price", "recurringbillingfrequency"];
const BATCH = 100;

const crm = () => oneClient().connection(connections.hubspot());

function results<T>(data: unknown): T[] {
  const list = (data as { results?: unknown })?.results;
  return Array.isArray(list) ? (list as T[]) : [];
}

const str = (v: string | null | undefined) => (v ?? "").trim();
const num = (v: string | null | undefined) => {
  const n = Number(v);
  return v !== null && v !== undefined && v !== "" && Number.isFinite(n) ? n : null;
};
const chunks = <T>(xs: T[]) => Array.from({ length: Math.ceil(xs.length / BATCH) }, (_, i) => xs.slice(i * BATCH, (i + 1) * BATCH));

interface Raw {
  deals: CrmObject[];
  lineIdsByDeal: Record<string, string[]>;
  lines: CrmObject[];
  products: CrmObject[];
  owners: Array<Record<string, string>>;
}

/** Open deals touched in the window, with every line item, its product and the owner's name. */
export async function readDeals(since: Date): Promise<Deal[]> {
  return assemble(CRM_DEMO ? readFixtures() : await readLive(since));
}

function readFixtures(): Raw {
  return {
    deals: (loadFixture("hubspot/deals.json") as { results: CrmObject[] }).results,
    lineIdsByDeal: loadFixture("hubspot/associations.json") as Record<string, string[]>,
    lines: (loadFixture("hubspot/line-items.json") as { results: CrmObject[] }).results,
    products: (loadFixture("hubspot/products.json") as { results: CrmObject[] }).results,
    owners: (loadFixture("hubspot/owners.json") as { results: Array<Record<string, string>> }).results,
  };
}

async function readLive(since: Date): Promise<Raw> {
  const deals: CrmObject[] = [];
  let after = "0";
  for (;;) {
    const res = await crm().run(
      searchCrmObjectsObjectType({
        path: { objectType: "deals" },
        body: {
          filterGroups: [
            {
              filters: [
                { propertyName: "hs_lastmodifieddate", operator: "GTE", value: String(since.getTime()) },
                { propertyName: "hs_is_closed", operator: "EQ", value: "false" },
              ],
            },
          ],
          properties: DEAL_PROPERTIES,
          sorts: ["hs_lastmodifieddate"],
          limit: 100,
          after,
        },
      }),
    );
    deals.push(...results<CrmObject>(res.data));
    const next = (res.data as { paging?: { next?: { after?: string } } })?.paging?.next?.after;
    if (!next) break;
    after = next;
  }

  const lineIdsByDeal: Record<string, string[]> = {};
  for (const batch of chunks(deals.map((d) => d.id))) {
    const res = await crm().run(
      batchReadAssociationsBetweenObjectTypes({
        path: { fromObjectType: "deals", toObjectType: "line_items" },
        body: { inputs: batch.map((id) => ({ id })) },
      }),
    );
    // HubSpot has returned the target as `toObjectId` and as `id` at different times.
    for (const row of results<{ from?: { id?: string }; to?: Array<{ toObjectId?: string | number; id?: string | number }> }>(res.data)) {
      if (!row.from?.id) continue;
      lineIdsByDeal[row.from.id] = (row.to ?? []).map((t) => String(t.toObjectId ?? t.id)).filter((id) => id !== "undefined");
    }
  }

  const lines = await batchRead("line_items", Object.values(lineIdsByDeal).flat(), LINE_PROPERTIES);
  const productIds = [...new Set(lines.map((l) => str(l.properties.hs_product_id)).filter(Boolean))];
  const products = await batchRead("products", productIds, PRODUCT_PROPERTIES);
  const owners = results<Record<string, string>>((await crm().run(listCrmOwnersPaginated({ query: { limit: 100 } }))).data);
  return { deals, lineIdsByDeal, lines, products, owners };
}

async function batchRead(objectType: string, ids: string[], properties: string[]): Promise<CrmObject[]> {
  const out: CrmObject[] = [];
  for (const batch of chunks([...new Set(ids)])) {
    const res = await crm().run(
      batchReadCrmObjectsIdOrUniqueProperty({
        path: { objectType },
        body: { properties, propertiesWithHistory: [], inputs: batch.map((id) => ({ id })) },
      }),
    );
    out.push(...results<CrmObject>(res.data));
  }
  return out;
}

export function toProduct(p: CrmObject): Product {
  return {
    id: p.id,
    name: str(p.properties.name),
    listPrice: num(p.properties.price) ?? 0,
    recurring: Boolean(str(p.properties.recurringbillingfrequency)),
  };
}

export function toLine(l: CrmObject, products: Map<string, Product>): Line {
  const p = l.properties;
  const productId = str(p.hs_product_id) || null;
  const product = productId ? products.get(productId) : undefined;
  const quantity = num(p.quantity) ?? 1;
  const unitPrice = num(p.price) ?? 0;
  return {
    id: l.id,
    name: str(p.name) || product?.name || "(unnamed line)",
    productId,
    quantity,
    unitPrice,
    listPrice: product ? product.listPrice : null,
    amount: num(p.amount) ?? quantity * unitPrice,
    discountFieldPct: num(p.hs_discount_percentage) ?? 0,
    recurring: product ? product.recurring : Boolean(str(p.recurringbillingfrequency)),
  };
}

function assemble(raw: Raw): Deal[] {
  const products = new Map(raw.products.map((p) => [p.id, toProduct(p)]));
  const lines = new Map(raw.lines.map((l) => [l.id, toLine(l, products)]));
  const owners = new Map<string, Owner>(
    raw.owners.map((o) => [
      String(o.id),
      { id: String(o.id), name: `${o.firstName ?? ""} ${o.lastName ?? ""}`.trim() || o.email || String(o.id), email: o.email ?? "" },
    ]),
  );
  return raw.deals.map((d): Deal => {
    const p = d.properties;
    const ownerId = str(p.hubspot_owner_id);
    return {
      id: d.id,
      name: str(p.dealname),
      owner: owners.get(ownerId)?.name ?? (ownerId ? `owner ${ownerId}` : "(no owner)"),
      stage: str(p.dealstage),
      closeDate: str(p.closedate).slice(0, 10) || null,
      paymentTerms: str(p[dealProperties.paymentTerms]) || null,
      billingFrequency: str(p[dealProperties.billingFrequency]) || null,
      termMonths: num(p[dealProperties.termMonths]),
      specialTerms: str(p[dealProperties.specialTerms]) || null,
      lines: (raw.lineIdsByDeal[d.id] ?? []).map((id) => lines.get(id)).filter((l): l is Line => l !== undefined),
    };
  });
}

/** A cheap liveness probe for `npm run check`: one owners page. */
export async function probeHubSpot(): Promise<number> {
  const res = await crm().run(listCrmOwnersPaginated({ query: { limit: 10 } }));
  return results(res.data).length;
}
