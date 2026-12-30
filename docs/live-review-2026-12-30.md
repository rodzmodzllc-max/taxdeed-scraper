# Live review, Dec 30, 2026 (taxacq.com, signed in as admin, Chrome)

Checked live in the browser, on desktop at 1440px and at phone width (390px).

## Fixed in this branch
1. **Research links on cards never showed.** Admin > Features said "On (everyone)", but the Merged cards (the look everyone uses) had no code for the links. Only the old Classic card did. The links now sit under the buttons on every Merged card.
2. **Classic look offered to customers.** On a phone the account menu offered "Look: Classic / Merged", and a `?look=classic` link switched customers to Classic. Customers now always get Merged; only the admin sees and keeps the Look choice.
3. **Saved > Research lists on a phone.** Before the first property there were 11 list names stacked one per line (about 1.5 screens), then a New list box, a Create list button, the state filter and six counter boxes. Each property took about 1.3 screens because of the large aerial picture. Now:
   - the lists are one "List" picker;
   - new list, rename and delete are folded under one line;
   - the six counts are one swipeable row;
   - each property is a compact row with a small picture on the left (about 4 per screen).
4. **Half-empty rows.** On Available, a county with 1 or 2 properties (Bay County) took half a row, and the rest of the row stayed empty because the next county was large. Smaller counties further down now fill that gap.

## Found, not changed yet (owner's call)
5. **Two save systems.** "Save" on a card adds to Saved > Properties (yours shows 0/50). Your 199 properties are in Saved > Research lists. A customer who presses Save and looks at Research lists finds nothing, and the reverse. Recommended: one Save that asks which list.
6. **Today's auction listed after it closed.** Highlands County's sale is shown as "Sale day is today" with 22 lots all evening. Florida online sales close in the morning. Professionals want "Sale today, may be over: check results" after the sale hour, plus the start time and the deposit rule.
7. **Auction lot tiles show only the opening bid.** A buyer compares the bid with the county value before opening anything. Recommended: add the county value line to each tile.
8. **Lot, house and ZIP value mixed on one page.** A 0.17-acre vacant lot shows a ZIP value of $210,098 (the area's typical home value) right under a $12,779 opening bid. A professional reads that as a misleading value comparison. Recommended: hide the ZIP value on vacant land, or label it "typical home in this ZIP, not this lot".
9. **"MRV ... median of 2".** A median of two figures is not a market reference. Recommended: hide MRV under 3 inputs.
10. **Escambia card "Parcel number not published".** The card has no address and no parcel, so it can't be acted on. Recommended: hide cards that have neither from customers.
11. **Liens open on $45 slivers (admin view).** Customers do not see small strips. The default sort (County, then newest tax year) still opens on the smallest certificates. Recommended: default to largest certificate amount first.
12. **Research lists: all 199 items are "Discovered"** and the notes are raw text ("LOOKS GOOD - Commercial Flood: ..."). That is your data, not a site bug.
