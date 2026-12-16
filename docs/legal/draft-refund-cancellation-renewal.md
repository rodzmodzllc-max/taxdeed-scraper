# DRAFT FOR THE OWNER'S LAWYER - refunds, cancellation and automatic renewal

**Status: draft for the owner's lawyer. Not published, not in force, not linked from the site.** Billing is off and
nothing is on sale. Do not copy any of this to a public page until a lawyer has reviewed it and the company exists.
Square brackets mark what is not decided. Nothing in them is a promise.

## What must be filled in first

| Item | Value |
|---|---|
| Operator (legal name and address) | [company name], [address] |
| Governing law | [state] |
| Plan name, price, billing period | [plan], [$ amount] per [month / year] |
| Free trial, if any | [none / number of days, and what happens when it ends] |
| Refund window, if any | [none / number of days] |
| Grace period after a failed payment | [number of days] |
| Contact for billing | info@taxacq.com |

## 1. Text at checkout, above the pay button (automatic renewal disclosure)

> **[Plan name]: [$ amount] every [month / year].** Your plan renews automatically and your card is charged [$ amount]
> every [month / year] until you cancel. Cancel any time in Profile & settings, under Plan & billing. If you cancel, you
> keep access until the end of the period you paid for. [Free trial: your card is charged on [date] unless you cancel
> before then.]
>
> [ ] I agree to the automatic renewal and to the Terms of Service.

Counsel to confirm: the box is separate from the Terms, unticked by default, and shown next to the price. The federal
rules and each state's automatic-renewal law can differ on wording, placement and consent.

## 2. Confirmation e-mail after the purchase

> You bought [plan name] for [$ amount] every [month / year]. It renews automatically on [date]. To cancel, open
> Profile & settings, then Plan & billing: [link]. Keep this e-mail for your records.

Counsel to confirm: what the receipt must contain, and whether a reminder is required before a renewal, before a trial
ends, or each year. [Reminder e-mail: [number] days before [renewal / trial end].]

## 3. Cancellation

- You can cancel online at any time, in the same place where you manage the plan. No call or letter is needed.
- The cancellation takes effect at the end of the period you paid for. You keep access until then and you are not
  charged again.
- If you cannot sign in, write to info@taxacq.com from the address of your account. We confirm the cancellation by e-mail.
- Deleting your account also ends the plan. [Confirm that the deletion flow really cancels the Stripe subscription
  before this line is published.]

## 4. Refunds

Option A (no refunds for the current period):
> Payments already made are not refunded for a period that has started, except where the law requires it, where you were
> charged by mistake, or where we could not give you the service you paid for.

Option B (a short refund window):
> If you are not satisfied, write to info@taxacq.com within [number] days of your first payment and we refund that
> payment in full. After that, payments are not refunded for a period that has started, except where the law requires it.

For both: a duplicate or mistaken charge is refunded to the same card. We answer a refund request within [number]
business days.

## 5. Price changes

> We tell you by e-mail at least [number] days before a new price applies to your plan. You can cancel before it does.

## 6. Failed payments

> If a payment fails, we try again. Paid access continues for [number] days. After that it stops until the payment is made.

## 7. Paid classes, if they are sold separately

> A class is a one-time purchase of [$ amount] and does not renew. It is general education, not advice, and it does not
> promise any result or income. You can ask for a refund within [number] days if you have opened no more than [number]
> lessons.

## Questions for the lawyer

1. Which state automatic-renewal and online-cancellation laws apply, and is the checkout text above enough for all of them?
2. Is the federal "negative option" rule in force at launch, and in which form?
3. Which refund option fits, and may "no refund for a started period" be used for consumers in every state?
4. Does the limit of liability in `public/terms.html` section 10 still work once customers pay?
5. Sales tax on subscriptions and on education in each customer's state.

## Where it would go when approved

- `public/terms.html` sections 3 and 4 already hold hidden paid-plan wording (`data-legal-billing="on"`). Replace it with the
  approved text in the same change that turns billing on.
- A new `refunds.html`, with the same shell as the other legal pages, linked from the footers and the sitemap.
