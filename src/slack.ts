import * as slack from "@withone/sdk/slack";
import { connections, oneClient, slackChannel } from "./config.js";
import { money, pct } from "./terms.js";
import type { Reviewed } from "./types.js";

const label = (r: Reviewed) => `${r.facts.deal.name} (${r.facts.deal.owner})`;

export function briefText(reviewed: Reviewed[], runDay: string, approvers: string[] = []): string {
  const need = reviewed.filter((r) => r.decision.verdict === "needs_approval");
  const ok = reviewed.filter((r) => r.decision.verdict === "within_policy");
  const lines = [
    `*Deal desk, week to ${runDay}*`,
    "",
    `${reviewed.length} open deals touched this week. Within policy: ${ok.length}. Need approval before the quote goes out: ${need.length}.`,
  ];

  const byApprover = new Map<string, Reviewed[]>();
  for (const r of need) {
    const key = r.decision.approver ?? "Deal desk";
    byApprover.set(key, [...(byApprover.get(key) ?? []), r]);
  }
  const rank = (a: string) => (approvers.indexOf(a) + approvers.length + 1) % (approvers.length + 1);
  for (const [approver, rs] of [...byApprover].sort(([a], [b]) => rank(a) - rank(b))) {
    lines.push("", `*For ${approver}:*`);
    for (const r of rs) {
      lines.push(
        `:raised_hand: *${label(r)}*, ${money(r.facts.net)} against ${money(r.facts.gross)} at list, subscription ${pct(r.facts.discountPct)} off`,
        `    ${r.decision.reason}`,
      );
      if (r.decision.ask) lines.push(`    _Decide:_ ${r.decision.ask}`);
      if (r.decision.counter) lines.push(`    _Or the rep offers:_ ${r.decision.counter}`);
    }
  }

  const cleared = ok.filter((r) => r.by === "model");
  if (cleared.length) {
    lines.push("", "*Flagged, then found within policy:*");
    for (const r of cleared) {
      lines.push(`    ${label(r)}: ${r.decision.reason}${r.decision.ask ? ` _Fix:_ ${r.decision.ask}` : ""}`);
    }
  }
  const clean = ok.filter((r) => r.by === "clean");
  if (clean.length) lines.push("", `No flags: ${clean.map((r) => r.facts.deal.name).join(", ")}.`);
  lines.push("", "_Nothing was approved or changed in HubSpot. Approve in HubSpot as usual._");
  return lines.join("\n");
}

export async function postBrief(text: string): Promise<void> {
  const res = await oneClient()
    .connection(connections.slack())
    .run(slack.sendMessageChannelChatPostmessage({ body: { channel: slackChannel(), text } }));
  const data = res.data as { ok?: boolean; error?: string };
  if (data?.ok === false) throw new Error(`Slack rejected the message: ${data.error}`);
}
