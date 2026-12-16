# The weekly e-mail "New this week"

Free, for anybody, with or without an account. Built 2026-12-15. **Off**: migration 067 is
not applied and the function is not deployed.

## What a person sees

1. One line on every public guide and listings page: "Get what's new each week", an address
   and a button. A state's page signs up for that state. The other pages sign up for every
   state, or the ones ticked.
2. One confirmation e-mail. Nothing else is sent until they press Confirm.
3. One e-mail on Monday morning (US Eastern): how many properties are new on TAXACQ, per
   state and county, the next sale dates, one tip with a link to a page of ours, and a
   button to the site.
4. An unsubscribe link in every e-mail, and the mail program's own one-click button.

The e-mails are in English. The form and its status pages are also in Spanish.

## Where the numbers come from

Two public files in the `public-listings` storage bucket, written by
`scripts/publish_public_listings.py`: `new-v1.json` (counts of what is new) and
`calendar-v1.json` (sale days). They hold counts, never a property.

| Case | What happens |
|---|---|
| `new-v1.json` is missing or older than 3 days | Nobody is e-mailed. The second run that Monday tries again. |
| Nothing new in a person's states | That person is skipped for the week. |
| Nothing new in one of several chosen states | One line says so. |
| `calendar-v1.json` is missing or old | One line says the calendar was not updated in time. |
| No sale in the next 30 days in the calendar | One line says so, and that it does not hold every sale. |
| Counties we do not name in public (`members_only`) | "And N more, shown inside a free account." |
| A county list that is new on TAXACQ (`added`) | "county added to TAXACQ this week". It is not new at the county. |

Each county links to its guide when our sitemap has one, otherwise to its state's listings page.

## Parts

| Part | File |
|---|---|
| Tables, limits, the switch | `scripts/migrations/067_weekly_report.sql` |
| Sign-up, texts, sending rules | `supabase/functions/_shared/weekly_report_core.js` |
| The function | `supabase/functions/weekly-report/index.ts` |
| Monday runs (12:23 and 15:37 UTC) | `.github/workflows/weekly-report.yml` |
| The form and the status pages | `weekly_form()` and `ALERT_PAGES` in `scripts/build_public_guides.py` |
| Tests | `tests/billing/weekly_report.test.mjs`, `tests/python/test_migration_067_weekly_report.py` |

## The switch

`public.app_settings`, key `weekly_report`. The database enforces it, for confirmations too.

| `value` | Who gets e-mail |
|---|---|
| `{"mode":"off"}`, no row, or anything else | Nobody. The form says the e-mail has not started and keeps no address. |
| `{"mode":"test"}` | Only the addresses administrators sign in with, on any day. The form tells everybody that it has not started; an administrator still gets the confirmation. |
| `{"mode":"on"}` | Everybody who confirmed, Monday 7 AM to Tuesday 9 PM Eastern. |

To change it, in the Supabase SQL editor:

```sql
update public.app_settings set value = '{"mode":"test"}', updated_at = now() where key = 'weekly_report';
```

## To switch it on, in this order

1. **Owner:** approves sending, and confirms the postal address printed in the e-mail
   (`GUIDE_NOTIFY.address` in `_shared/guide_notify_core.js`).
2. **Whoever runs migrations:** applies `067_weekly_report.sql`. The mode is off.
3. **Whoever deploys functions:** deploys `weekly-report` with JWT verification OFF, with
   `_shared/weekly_report_core.js`, `guide_notify_core.js`, `approval_notify_core.js` and
   `service_key.js`. `RESEND_API_KEY` is already set.
4. **Owner:** merges, after steps 2 and 3: the form goes live with the merge, and without the
   function it opens an error page. The change that writes `new-v1.json` and the page
   `/listings/new-this-week` must be merged too, because the e-mail links to that page.
   Check that a sign-up leads to "The weekly e-mail has not started yet".
5. Runs the "Weekly report" workflow by hand with "Count only" ticked: `"sending":"off"`,
   `"people":0`, `"counts_file":"ok"`.
6. Sets the mode to **test**. An administrator signs up on a listings page with the address
   they sign in with, confirms, then runs the workflow with the box cleared. Read the e-mail
   on a phone, follow the links, and unsubscribe. To get it again the same week, delete the
   row: `delete from public.weekly_report_sends;` (test mode only).
7. Checks the Resend plan's daily and monthly limits against the number of people expected.
8. Sets the mode to **on**.

To stop: set the mode to **off**. A call already under way finishes what it claimed (at most 25).

## Limits

- A confirmation to one address: at most every 10 minutes, and 3 without an answer, then a
  30-day pause. In all: 200 an hour.
- A request on an address that already gets the e-mail changes nothing until the link in the
  new confirmation is pressed.
- Requests nobody confirmed, and stopped addresses, are deleted after 30 days by the weekly run.
