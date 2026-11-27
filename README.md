<h3 align="center">Deal Desk Reviewer</h3>
<p align="center">An AI deal desk for HubSpot: read every open deal touched this week, work out the real discount off list in code (including the price a rep typed over and the free months written into a note), and have Claude read each flagged deal against a pricing policy written in plain English, so only the few that need a human go to the one person who can approve them, with the reason already written.<br />Built on <a href="https://withone.ai">One</a>. Nothing is approved, edited, or sent in HubSpot; this only reads and reports.</p>

<p align="center">
  <a href="https://withone.ai"><strong>Website</strong></a>
  &nbsp;·&nbsp;
  <a href="https://withone.ai/docs"><strong>Docs</strong></a>
  &nbsp;·&nbsp;
  <a href="https://app.withone.ai"><strong>Dashboard</strong></a>
</p>

---

## Try it in 60 seconds, no keys

```bash
git clone https://github.com/withoneai/deal-desk-reviewer
cd deal-desk-reviewer
npm install
npm start
```

With nothing configured, the same pipeline runs against the recorded open deals of a fictional analytics company (14 deals, 29 line items) and replays the decisions Claude made on one real run over them. Add only `ANTHROPIC_API_KEY` to `.env` and Claude reviews those deals live. `npm test` runs the eight checks on the arithmetic and the gate.

## What it does

Every Friday someone on the deal desk opens the pipeline and reads every quote that has a discount or a strange term on it. Run this instead and it:

1. **Reads every open deal modified in the last 7 days from HubSpot**, with its line items, the product each line points at, and the owner.
2. **Does the arithmetic in code, never in the model**:
   - the subscription discount off the **catalog** price, not HubSpot's discount field, so a seat price typed in at $600 against a $720 list is caught even though the field says 0%;
   - any discount on a one-time services line, judged on its own so a waived implementation fee cannot push a 5% deal into a VP band;
   - payment terms other than Net 30, billing other than annual upfront;
   - anything written in the deal's special terms.
3. **Passes clean deals without asking anyone.** Within the rep's own band and on standard terms means no flag.
4. **Routes anything over the ceiling (30%) to the CFO by rule.** No note on the deal can talk the model out of that.
5. **Sends the rest to Claude in one call**, with each deal's lines, terms and flags, and your pricing policy from `config/pricing-policy.md`. Claude decides whether the policy as written already allows the deal, and if not, which one approver it needs, writes the reason for that approver with the numbers, and names what the rep could offer instead.
6. **Checks what comes back.** A flagged deal the model skipped goes to the deal desk, never through by default. An approver the policy does not name is replaced. "Within policy" is refused above 20%, the most any exception in the policy allows.
7. **Posts one brief to Slack**, grouped by approver, least to most senior.

## A real run

The recorded deals, run on 2026-11-26. Claude's part is one real call to `claude-opus-5-5` (5,034 input tokens, 2,328 output tokens, $0.067), saved in `fixtures/decisions.json` and replayed by `npm start`.

```
14 open deals touched since 2026-11-19

   Quarry Lane Logistics                            18% off  flagged
      · 18% off list on the subscription.
   Calder Freight                                   36% off  CFO (rule: over the ceiling)
      · 36% off list on the subscription, over the 30% ceiling.
   Wexford Labs                                      5% off  flagged
      · Implementation package: one-time services line waived entirely.
   Saltmarsh Media                                   0% off  flagged
      · Special terms written on the deal: "15-month term invoiced as 12 months: the first 3 months
        are free while they migrate off their old tool."
   Juniper Street Bakeries                         5.4% off  flagged
      · Analyst seat: unit price typed in at $600 against a list price of $720 (16.7% off, not in
        the discount field).
   ... 3 clean, 5 more flagged

── Saltmarsh Media  $40,800, 0% off
   needs Sales manager: 3 free months on a 15-month term is 3 / 15 = 20% off, routed as a 20%
   discount. The term is under 24 months, so no exception applies and it falls in the 10% to 20%
   Sales manager band.
   counter: One free month on the 15-month term (1 / 15 = 6.7%), which is within rep authority.
── Alder & Finch  $73,200, 0% off
   needs Controller: Quarterly billing on $73,200 ACV clears the $60,000 threshold, but the
   subscription lines are at list ($30,000 and $720 per seat) with no 3% uplift, so it needs the
   Controller.
   counter: Quarterly billing with a 3% uplift on every subscription line (Platform $30,900,
   Analyst seat $741.60), which is within policy, or stay on annual upfront billing.
── Quarry Lane Logistics  $48,216, 18% off
   within policy: 18% off list ($48,216 against $58,800) on a 24-month term billed annually
   upfront, which the policy allows up to 20% without approval.

Within policy: 6. Need approval: 8 (Sales manager 2, CFO 1, VP Customer Success 1, Controller 2,
Legal 1, VP Sales 1).
```

Run `npm start` for the full output and the Slack brief.

## Go live (about 5 minutes)

```bash
npm i -g @withone/cli
one init                 # create an account or log in
one add hubspot
one add slack            # optional, for the brief
cp .env.example .env
```

Fill in `ONE_SECRET`, `ANTHROPIC_API_KEY` and `ONE_CONNECTION_HUBSPOT` (from `one --agent connection list`). Add `ONE_CONNECTION_SLACK` and `SLACK_CHANNEL` to post the brief. Then:

```bash
npm run check            # policy parses, HubSpot answers
npm start -- --dry-run   # print the brief, post nothing
npm start                # post it
```

**Map your terms.** Payment terms, billing frequency, contract length and special terms are custom deal properties in most portals. Point `DEAL_PROP_PAYMENT_TERMS`, `DEAL_PROP_BILLING`, `DEAL_PROP_TERM_MONTHS` and `DEAL_PROP_SPECIAL_TERMS` at yours. A property your portal does not have reads as "not recorded" and raises no flag.

**Write your policy.** `config/pricing-policy.md` is the whole judgment configuration: the discount bands, the exceptions, how free months count, and the approvers, least to most senior. The numbers that decide what is flagged at all live in `.env` (`REP_DISCOUNT_PCT`, `MAX_WITHOUT_APPROVAL_PCT`, `DISCOUNT_CEILING_PCT`, `STANDARD_PAYMENT_TERMS`, `STANDARD_BILLING`, `LOOKBACK_DAYS`).

## What a run costs

One paged deal search, a batched association read, batched reads of line items and products (100 per call), one owners page, and one Claude call for all the flagged deals together. The recorded run cost $0.067 for ten flagged deals. Clean deals never reach the model, so the cost tracks how many unusual deals you have, not how big the pipeline is.

## What it does not do

- **It does not approve anything.** Approval stays in HubSpot, with whoever your policy names, where the audit trail is.
- **It does not read the quote PDF or the contract redlines.** It reads what is on the deal record. A liability change that lives only in a redlined Word file, and never made it into the special terms field, is invisible to it.
- **It does not know your deal history.** "This customer got 25% last year" is not something it can check.
- **Multi-currency is not handled.** Every amount is compared as a number; a portal quoting in two currencies needs a conversion step first.
- **Ramps and multi-year schedules are read from text.** HubSpot line items carry one price per period, so a seat ramp or a year-two price only exists if the rep wrote it into special terms.
- **It keeps no state.** A deal flagged this week is flagged again next week if it is still open and still touched.

## How it is wired

| File | What it does |
| --- | --- |
| `config/pricing-policy.md` | The pricing policy and approvers in plain English. Claude reads it verbatim |
| `src/hubspot.ts` | Reads deals, line items, products and owners via `@withone/sdk/hubspot` |
| `src/terms.ts` | Every flag, in code: discount off catalog, typed-over prices, services, terms |
| `src/gate.ts` | Clean deals pass, the ceiling routes by rule, and the model's output is checked |
| `src/judge.ts` | The prompt and the one Claude call; `--record` saves it as the demo fixture |
| `src/slack.ts` | The brief, grouped by approver, posted via `@withone/sdk/slack` |
| `src/index.ts` | The run: read, flag, gate, judge, brief |
| `fixtures/` | The recorded deals and Claude's recorded decisions |

## License

MIT
