# U.S. tax-sale state framework: the 15 TAXACQ states

Reference date: **2026-12-28**. Research only. This is general education about how each state's tax-sale system works. It is **not legal advice** about any property, purchase or person. Statutes change, and counties add their own rules. Before acting, a buyer must read the official source and ask the office that runs the sale, or a licensed attorney in that state.

## How to read this document

Every legal statement carries one label and a source:

| Label | Meaning |
|---|---|
| **STATUTE** | Read in the state's statute, administrative code or federal code. The section and URL are given. |
| **COUNTY PROCEDURE (county)** | Read on a county or parish government page. It applies to that county only. |
| **AUCTION PLATFORM RULE** | Read on the website of a private auction vendor that runs sales for counties. |
| **GENERAL EDUCATION** | General background, or a state agency's plain-language page that is not the statute itself. |
| **UNVERIFIED** | Not read in a primary source for this document. Do not publish it as fact. |

**Verification dates.** There are two kinds:

- **"Re-read 2026-12-28"**: the official page was opened for this document on that date.
- **"Repo-verified (date)"**: the statement comes from TAXACQ's own verified record, `public/buyers-guide.json` (statewide `VERIFIED` answers, each with its source URL and the date TAXACQ read it). The page was **not** opened again on 2026-12-28. Re-check before relying on it. These answers were read between 2026-11-02 and 2026-12-08.

**What this builds on.** This document builds on `public/buyers-guide.json` (the main verified record), `data/state_rules.csv`, `data/state_ledgers.csv`, `docs/state-rules.md`, `docs/three-ledgers.md`, `docs/otc-inventory-model.md`, `docs/alabama.md`, `docs/arizona.md`, `docs/texas-acquisition.md`, `docs/florida-acquisition.md`, `docs/la-tx-acquisition-paths.md` and the page builder `scripts/build_public_guides.py` (`KIND_OF_SALE`, `LIEN_CERTIFICATE_STATES`). Corrections to those files are listed in the last section.

**A note on `docs/state-rules.md`.** That file (2026-10-10) says no statute outside Florida could be read from the sandbox. That is out of date. `buyers-guide.json` now holds statute-level `VERIFIED` answers for 13 of the 15 states. The exceptions are Alabama, where only Department of Revenue pages were read, and Tennessee, where the CTAS summary of T.C.A. was read. `data/state_rules.csv` still holds those states as `UNRESOLVED / NOT_VERIFIED`. The two records disagree, and `state_rules.csv` should be brought up to date from the guide record.

**Federal overlay for every state.** These rules apply in all 15 states:

- **26 U.S.C. §7425(b), (c)(1): STATUTE.** A nonjudicial sale that satisfies a senior lien discharges a federal tax lien only if the notice rule is met. The notice rule is met when the lien notice was filed 30 days or less before the sale, or when the IRS received written notice at least 25 days before the sale. Source: https://www.law.cornell.edu/uscode/text/26/7425. Re-read 2026-12-28 through the Cornell LII copy. The official host, uscode.house.gov, returned 404 from this environment, so re-check there.
- **26 U.S.C. §7425(d)(1): STATUTE.** After such a sale of real property, the United States may redeem within 120 days of the sale, or within the state-law redemption period if that is longer. Same source and date.
- **28 U.S.C. §2410(c): UNVERIFIED.** It is believed to give the United States one year to redeem after a judicial sale where it was a named party. This was not read.
- **Surplus proceeds, Tyler v. Hennepin County, 598 U.S. 631 (2023): UNVERIFIED as to each state's current statute.** The case held that a county may not keep the value of the property above the tax debt. Several states (MN, MI and others) changed their surplus laws after it. This document cites only the state surplus provisions that TAXACQ has read.

---

## Summary matrix

| State | System | Who runs the sale | Buyer at the main sale receives | Redemption after the sale | What happens to unsold property |
|---|---|---|---|---|---|
| FL | Lien certificate first, then a tax deed auction (hybrid) | Tax Collector (certificates); Clerk of Court (deeds) | Certificate (lien), or later a tax deed | Until the tax deed is issued and paid for | Struck to the county; then Lands Available for Taxes; escheat after 3 years |
| TX | Judicial foreclosure; the deed can still be redeemed | Sheriff or constable under a court judgment | Sheriff's or constable's deed, subject to redemption | 180 days; 2 years for homestead, agricultural land or mineral interests | Struck off to a taxing unit, which resells it |
| MI | Forfeiture, then judicial foreclosure, then a deed auction | County treasurer (the foreclosing governmental unit) | Deed (fee simple) | None. Redemption ends before the auction | State and local right of first refusal; leftover parcels go to the local unit or a land bank |
| AL | Tax sale certificate; State-held property sold by application (hybrid; counties may hold lien auctions) | County (revenue commissioner, UNVERIFIED); Department of Revenue for State-held land | Certificate of purchase (UNVERIFIED as to statute) | 3 years | Bid in to the State; sold by application |
| PA | Deed sale (upset sale, then judicial sale, then repository) | County Tax Claim Bureau | Bureau deed | None after the sale under the Real Estate Tax Sale Law | Repository for unsold properties |
| AZ | Lien certificate; later a treasurer's deed by court order; State-held deeded land sold by the board | County treasurer (liens); Board of Supervisors (State-held land) | Certificate of purchase | 3 years, then until the deed is delivered | Liens are assigned to the State and sold over the counter; deeded land is sold over the counter |
| LA | Since 2026-01-01: tax lien auction. Before that: tax sale and adjudication (hybrid during the transition) | Parish tax collector; the political subdivision for adjudicated property | Tax lien certificate (not the property) | Until 30 days after service in the holder's enforcement suit | The certificate goes to the political subdivision. Pre-2026 adjudicated property is sold by parishes |
| MO | Certificate of purchase, then a collector's deed (redeemable deed or certificate) | County collector | Certificate of purchase | 1 year, and until the deed is acquired. Third-offering sales differ | Reoffered every 30 days. Land banks in some cities |
| TN | Judicial sale; redeemable after confirmation | Court clerk, under a delinquent tax suit | Confirmation order or tax deed | 1 year, 180 days, 90 days or 30 days, depending on delinquency | Bid in to the county; county mayor sells by offer |
| SC | Redeemable tax sale | Delinquent tax collector | Receipt now; tax title after 12 months | 12 months | Bid in to the Forfeited Land Commission |
| CO | Lien certificate, then a treasurer's-deed public auction (2026 law) | County treasurer | Certificate of purchase | Until 7 days before the deed auction (2026 law) | County-held certificates are assigned |
| MN | Forfeiture to the State, then county sale of tax-forfeited land | County auditor | Conveyance (State deed form, UNVERIFIED) | Before forfeiture (3 years in general). None after the auction | Over-the-counter sale at the appraised value |
| OK | Annual resale (deed); an October certificate sale is UNVERIFIED | County treasurer | Resale deed | None after the resale starts, except for persons under disability | Bid off to the county, then commissioners' sales |
| WI | County takes title (tax deed or in rem), then the county sells | County (treasurer and clerk) | County deed or land contract | Before the county's title. Former-owner buyback for some property | County sells by offer |
| WY | Lien certificate; tax deed 4 to 6 years later | County treasurer | Certificate of purchase | Until a valid deed application is accepted | Bid in for the county; certificates are assignable |

---

## Florida (FL)

- **System.** STATUTE. Florida is a hybrid. The Tax Collector sells **tax certificates**: liens bid down from 18%. A certificate can later lead to a **tax deed auction** run by the Clerk.
- **Who administers.** STATUTE.
  - The county Tax Collector sells certificates (F.S. 197.432).
  - The Clerk of the Circuit Court runs deed sales (F.S. 197.542(1)).
  - Repo-verified 2026-12-07.
- **Pre-auction steps.** STATUTE.
  - A certificate holder may apply for a tax deed "after 2 years have elapsed since April 1 of the year of issuance of the tax certificate", and before the certificate is canceled.
  - F.S. 197.502(1): https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0100-0199/0197/Sections/0197.502.html. Re-read 2026-12-28.
- **Certificate sale.** STATUTE.
  - The certificate goes to the bidder who demands the lowest interest rate, bid in quarter-percent steps (F.S. 197.432).
  - The maximum rate is 18% per year (F.S. 197.172).
  - Unsold certificates are struck to the county at the maximum rate.
  - Repo-verified 2026-11-02.
- **Deed auction.** STATUTE. F.S. 197.542, repo-verified 2026-11-02.
  - The property sells at public auction to the highest bidder, on the date, time and place in the published notice. The sale may be electronic.
  - The high bidder posts a nonrefundable deposit of 5% of the bid or $200, whichever is greater.
  - The balance, documentary stamp tax and recording fees are due within 24 hours, excluding weekends and holidays.
  - Opening bid (F.S. 197.502(6)): all outstanding certificates, plus omitted, delinquent and current taxes, interest, costs and fees. For homestead property, add one-half of the latest assessed value.
- **Unsold property.** STATUTE. F.S. 197.502(7), (8). Re-read 2026-12-28.
  - If nobody bids, the land is struck off to the certificate holder.
  - If the holder does not pay within 30 days, the clerk lists the land on **Lands Available for Taxes**.
  - For the first 90 days, only the county may buy it.
  - After that, anyone may buy it from the clerk for the opening bid. Interest keeps accruing.
  - Three years after the land was offered for sale, unsold land escheats to the county "free and clear".
  - This is a statewide statutory over-the-counter channel. It is the only state of the 15 where "over the counter" is a single statewide statute.
- **Redemption.** STATUTE.
  - A certificate may be redeemed at any time until a tax deed is issued, unless the deed has been paid for in full, including stamps and recording fees (F.S. 197.472(1), repo-verified 2026-12-07).
  - The redeemer pays the face amount plus interest at the certificate's rate.
  - Statutory minimum-interest rules: UNVERIFIED. The 5% minimum in F.S. 197.472 was not re-read.
- **What the purchaser receives.** STATUTE.
  - A tax deed in the county's name, signed by the clerk. It is prima facie evidence of regular proceedings, and the grantee is entitled to immediate possession.
  - F.S. 197.552 and 197.562, repo-verified 2026-12-07.
- **Steps before clear title.**
  - STATUTE: A tax deed holder may bring a quiet title action (F.S. 65.081, repo-verified 2026-12-07).
  - COUNTY PROCEDURE (Duval Clerk; Charlotte Clerk): the clerk cannot guarantee clear title. Duval says a quiet title suit is needed for clear title (in `guides/fl/duval.html` and `guides/fl/charlotte.html`, read 2026-12-07).
  - GENERAL EDUCATION: title insurers often want a quiet title judgment or a waiting period. Practice varies and is UNVERIFIED.
- **Other obligations.**
  - STATUTE: Municipal, county, special-district and CDD liens of record that the sale does not satisfy **survive** the tax deed (F.S. 197.552, repo-verified 2026-12-07).
  - STATUTE: Delinquent taxes and certificates that arose after the deed application must be paid (F.S. 197.542, repo-verified 2026-10-05).
  - Federal: see the §7425 overlay.
- **Where inventory and dates are published.** COUNTY PROCEDURE.
  - Each Clerk posts deed sales. Most use the RealAuction `*.realtaxdeed.com` sites; Okaloosa uses Bid4Assets (`docs/three-ledgers.md`).
  - Tax Collectors post certificate sales. Many use LienHub.
  - Lands Available lists are posted by each Clerk.
- **Where to register and bid.** AUCTION PLATFORM RULE.
  - Registration and the deposit run on the county's vendor site (RealAuction, Bid4Assets or LienHub).
  - The statute lets the clerk require proof of ability to post the deposit (F.S. 197.542(2), repo-verified 2026-11-02).
- **County variation.**
  - Each county sets its sale calendar, vendor, deposit timing and extra fees.
  - 67 counties. TAXACQ has county guides for many of them.

## Texas (TX)

- **System.** STATUTE. Texas has **judicial foreclosure**. The property itself is sold under a court judgment, and the deed is subject to the owner's right of redemption. Texas has no lien-certificate sale. COUNTY PROCEDURE (Travis County Tax Office FAQ, repo-verified 2026-12-07): "Texas does not sell tax lien certificates."
- **Who administers.** STATUTE.
  - The sheriff or constable sells under the order of sale (Tex. Tax Code 34.01(a)).
  - The taxing units sue through their attorneys. Law firms such as LGBS, PBFCM and MVBA publish the lists. This is GENERAL EDUCATION from `docs/three-ledgers.md`.
- **Pre-auction steps.**
  - STATUTE: The commissioners court may require bidders to register with the assessor-collector.
  - STATUTE: The officer may not deliver a deed unless the buyer shows an unexpired written statement from the assessor-collector that the buyer owes no delinquent taxes (Tax Code 34.011(b), 34.015(b), repo-verified 2026-11-02).
- **The auction.** STATUTE.
  - In person between 10 a.m. and 4 p.m. on the first Tuesday of the month, or the first Wednesday if that Tuesday is January 1 or July 4.
  - Online auctions must end by 4 p.m. that day.
  - Sales are at the courthouse unless the commissioners court authorizes online sales.
  - Tax Code 34.01(a-1), (r), (r-1), (r-2), repo-verified 2026-11-02.
- **Unsold property.** STATUTE.
  - If no sufficient bid comes in, the property is bid off to the taxing unit that asked for the sale. That unit may resell it at any time, by public or private sale, subject to redemption.
  - Tax Code 34.01(j), 34.05, repo-verified 2026-12-07.
  - TAXACQ calls these "Struck-Off Property".
- **Redemption.** STATUTE. Tax Code 34.21: https://tcss.legis.texas.gov/resources/TX/htm/TX.34.htm. Re-read 2026-12-28.

  | Property | How long | Premium | Starts |
  |---|---|---|---|
  | Residence homestead, agricultural-use land or mineral interest | 2 years (34.21(a)) | 25% in year 1, 50% in year 2 | When the purchaser's deed is filed for record |
  | All other property | 180 days (34.21(e)) | Up to 25% | When the deed is recorded |

  - The former owner has no right to use or possess the property, or to collect rents, during redemption (34.21(h), repo-verified 2026-12-07).
  - This **corrects** `docs/state-rules.md`, which says the 34.21 summary was "open with counsel". The section text has now been read. Counsel review of how to *apply* it may still be pending.
- **What the purchaser receives.** STATUTE.
  - A sheriff's or constable's deed. It vests title to the defendant's interest, subject to redemption and to some recorded covenants.
  - It can be challenged only for fraud. An action to challenge the sale requires a deposit into the court registry.
  - Tax Code 34.01(m), (n), 34.08(a), repo-verified 2026-12-07.
- **Steps before clear title.**
  - Wait out the redemption period.
  - Insurability after a tax deed: UNVERIFIED (GENERAL EDUCATION: often handled through a quiet title suit or a title company's own requirements).
- **Other obligations.**
  - STATUTE: The sale extinguishes the liens for the taxes in the judgment. It does **not** extinguish restrictive covenants recorded before January 1 of the tax year, or liens under those covenants (34.01(n), (q), repo-verified 2026-12-07).
  - Taxing units that were not parties to the judgment, and other lienholders who were not named: UNVERIFIED.
  - Federal: see the §7425 overlay, and the §2410 overlay where the United States was named.
- **Where inventory and dates are published.** COUNTY PROCEDURE.
  - County sheriff and constable pages.
  - The taxing units' law firms (LGBS, PBFCM, MVBA) and RealAuction `*.realforeclose`-style sites for online counties (`docs/texas-acquisition.md`, `docs/three-ledgers.md`).
- **Where to register and bid.**
  - The county assessor-collector issues the statement (STATUTE above).
  - Online counties use the vendor site (AUCTION PLATFORM RULE).
- **County variation.**
  - 254 counties.
  - Each decides whether to sell online, and how struck-off property is resold (sheriff resale or private sale under 34.05).

## Michigan (MI)

- **System.** STATUTE. Michigan uses **forfeiture, then judicial foreclosure, then a deed auction**. No liens are sold. AUCTION PLATFORM RULE (Tax-Sale.info FAQ, repo-verified 2026-12-07): Michigan "do[es] not sell tax liens".
- **Who administers.** STATUTE. The foreclosing governmental unit sells: the county treasurer, or the State in counties that opted out (MCL 211.78m(2)). Re-read 2026-12-28 at https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-211-78m.
- **Pre-auction steps.** STATUTE.
  - All redemption rights expire on the March 31 after the foreclosure judgment, or 21 days after the judgment in a contested case (MCL 211.78k(5), repo-verified 2026-12-07).
  - Before the auction, the **State** has a right of first refusal, which it must exercise by the first Tuesday in July.
  - If the State passes, the city, village, township or a city authority may buy. They pay the greater of the minimum bid or fair market value when a claimant has filed for remaining proceeds, and the minimum bid otherwise (MCL 211.78m(1), re-read 2026-12-28).
- **The auction.** STATUTE. MCL 211.78m(2), re-read 2026-12-28.
  - Sales run between the third Tuesday in July and the following first Tuesday in November. Notice is published at least 30 days before.
  - Sales may be online.
  - The minimum bid includes all delinquent taxes, interest, penalties and fees.
  - Payment is due at the close of the day's bidding or within 21 days (repo-verified 2026-11-02).
- **Unsold property.** STATUTE. MCL 211.78m(6), (7), re-read 2026-12-28.
  - A list of unsold parcels goes to the local clerk by December 1.
  - The parcels transfer to the city, village or township by December 30, unless it objected.
  - Parcels the local unit refuses stay with the foreclosing unit, often a county land bank (MCL 124.757 for land banks, repo-verified 2026-12-07).
- **Redemption.** STATUTE. None remains at the auction. It ended at foreclosure (MCL 211.78k(5)).
- **What the purchaser receives.** STATUTE.
  - A deed that "must vest fee simple title", unless a defect in the foreclosure is found or the sale is canceled (MCL 211.78m(2), re-read 2026-12-28).
  - AUCTION PLATFORM RULE (Tax-Sale.info): the deed is a quitclaim. Repo-verified 2026-12-07.
- **Steps before clear title.**
  - STATUTE: The foreclosure judgment extinguishes recorded and unrecorded interests. Exceptions include visible or recorded easements, private deed restrictions and recorded oil or gas leases (MCL 211.78k(5)(e), repo-verified 2026-12-07).
  - AUCTION PLATFORM RULE: Insuring tax-reverted land "is often more complicated" (Tax-Sale.info FAQ).
- **Other obligations.**
  - STATUTE: The buyer must prove payment of property taxes owed to the local unit at the time of sale before the conveyance (MCL 211.78m(10), repo-verified 2026-11-02).
  - AUCTION PLATFORM RULE: Occupants must be removed through District Court eviction (Tax-Sale.info FAQ).
  - COUNTY PROCEDURE (Eaton County): 10% buyer's premium plus $59 per parcel. This is in the course content `C:\AI\taxacq-courses\content\lessons.json`, read from the county page by TAXACQ. Not re-read.
  - Remaining-proceeds claims (MCL 211.78t, after Rafaeli and Tyler): UNVERIFIED.
- **Where inventory and dates are published.**
  - County treasurer pages.
  - The vendor sites Tax-Sale.info and others (AUCTION PLATFORM RULE).
  - Land bank inventories (Detroit Land Bank Authority, Oceana) per `docs/state-rules.md`.
- **Where to register and bid.** AUCTION PLATFORM RULE.
  - Tax-Sale.info requires a free account, an ID check and a $1,000 credit-card pre-authorization (repo-verified 2026-11-02).
- **County variation.**
  - 83 counties.
  - Some counties opted for State foreclosure.
  - Land bank programs and side-lot rules vary by county.

## Alabama (AL)

- **System.** Hybrid. A county tax sale sells a **certificate of purchase**, with 3 years to redeem. Property bid in to the State is later sold by **application** to the Department of Revenue (ADOR). A county may also hold a "tax lien auction", per ADOR Admin. Code ch. 810-4-6, whose title reads "Clarification of Procedures for Tax Lien Auction and Tax Lien Sale". Which counties do so is UNVERIFIED.
  - Statute text, Ala. Code Title 40, Ch. 10 (40-10-1 et seq.; lien auctions 40-10-180 et seq.): **UNVERIFIED**. The Legislature's code site (alison/alaleg) was not read. The statements below rest on ADOR pages.
- **Who administers.**
  - The county sale: county revenue commissioner, tax collector or judge of probate. UNVERIFIED by county.
  - State-held land: GENERAL EDUCATION (state agency page). ADOR Property Tax Division, Montgomery, 334-242-1525 (repo-verified 2026-12-07).
- **The auction.** GENERAL EDUCATION (ADOR FAQ, https://www.revenue.alabama.gov/faqs/at-what-point-will-my-tax-delinquent-property-be-sold-for-taxes/, repo-verified 2026-12-07).
  - A public tax auction is held every year, usually the first Monday in May. Property is "auctioned to the highest bidder".
  - Whether bidding is a premium bid or an interest bid-down by county: UNVERIFIED. Vendor material says lien auctions bid down from 12%. That is not a primary source.
- **Unsold property.** GENERAL EDUCATION (ADOR, https://www.revenue.alabama.gov/property-tax/tax-delinquent-property-and-land-sales/, repo-verified 2026-12-07).
  - The State holds it. ADOR publishes a weekly county-by-county list with no street addresses.
  - A buyer applies electronically for a price quote, then pays within 10 calendar days.
- **Redemption.**
  - GENERAL EDUCATION (ADOR FAQ, https://www.revenue.alabama.gov/faqs/do-i-have-the-option-to-redeem-my-tax-delinquent-property/, re-read 2026-12-28): the owner may redeem "within 3 years of sale". The FAQ says interest runs at **12% per annum**.
  - STATUTE (administrative code): **ADOR Rule 810-4-6-.02**, https://admincode.alaleg.gov/api/rule/810-4-6-.02, re-read 2026-12-28. "If property is sold in a tax sale occurring after January 1, 2020, an eight percent interest rate must be used to calculate the redemption." The 12% figure applies only until the tax sale. The rule cites Ala. Code 40-10-121 and -122 and has been effective since 2020-01-13.
  - **Conflict:** ADOR's FAQ (12%) and ADOR's rule (8% for sales after 2020-01-01) disagree. The rule is the higher authority. TAXACQ's `guides/redemption.html` quotes the FAQ's 12% (see the checks section).
- **What the purchaser receives.** GENERAL EDUCATION (ADOR list page, repo-verified 2026-12-07).
  - From the State: an assignment of the tax sale certificate if the State has held it less than 3 years, or a tax deed if it has held it more than 3 years.
  - "Neither one gives clear title."
- **Steps before clear title.**
  - GENERAL EDUCATION (ADOR transcript instructions PDF, repo-verified 2026-12-07): ADOR calls turning a tax title into merchantable title "a very complex process". It gives deeds without warranty.
  - The statutory quiet title routes (Ala. Code 40-10-82, 40-10-83; the three-year possession rule): UNVERIFIED.
- **Other obligations.**
  - GENERAL EDUCATION (ADOR): the State does not say which liens survive. That is left to the buyer.
  - No refunds, except where the State had no interest to sell, and then only within 2 years.
  - STATUTE (Rule 810-4-6-.02(3)): Where the property had a residential structure or lies in an urban renewal area, a redeemer must also reimburse the purchaser's allowable costs under Ala. Code 40-10-122(b) to (e).
- **Where inventory and dates are published.**
  - County sales: each county's notice. UNVERIFIED by county.
  - State-held land: the ADOR weekly list.
- **Where to register and bid.**
  - County sales: in person or on a vendor such as GovEase (UNVERIFIED by county).
  - State land: ADOR's online application.
- **County variation.** 67 counties. Sale format (lien auction or tax sale) and vendor vary. UNVERIFIED.

## Pennsylvania (PA)

- **System.** STATUTE. Pennsylvania sells **deeds** under the Real Estate Tax Sale Law (RETSL, Act of 1947, P.L. 1368, No. 542, 72 P.S. §5860.101 et seq.).
  - First comes an **upset sale**, subject to unpaid liens.
  - If nobody bids the upset price, the bureau may ask the court for a **judicial sale**, which is free and clear.
  - Unsold parcels then go to the **repository**.
  - Source: https://www.palegis.us/statutes/unconsolidated/law-information/view-statute?txtType=PDF&SessYr=1947&ActNum=0542.&SessInd=0. Repo-verified 2026-12-07.
  - Philadelphia and Pittsburgh largely use other laws (the Municipal Claims and Tax Liens Act and sheriff's sales). UNVERIFIED.
- **Who administers.** STATUTE. The county Tax Claim Bureau.
- **Pre-auction steps.** Notice and posting rules (RETSL §602): UNVERIFIED. Not read for this document.
- **The auction.**
  - STATUTE: At an upset sale, the sale is confirmed by the court. Owners and lien creditors have 30 days after the first confirmation to object (§§607(c), 608, 612(a), repo-verified 2026-12-07).
- **Unsold property.**
  - STATUTE: Parcels go to the "repository for unsold properties". The bureau may accept an offer at a minimum price set with the written consent of all taxing districts. A taxing district may require the buyer to appear (§§626, 627, repo-verified 2026-12-07).
  - COUNTY PROCEDURE (Monroe; Fayette): repository bid sales. Fayette's procedure was verified per `docs/state-rules.md`.
- **Redemption.** STATUTE. **None after the actual sale** under RETSL (§§501(c), 607, repo-verified 2026-12-07). Objections may still be filed before the court confirms the sale absolutely.
- **What the purchaser receives.** STATUTE. A bureau deed in fee simple, made as trustee grantor (§608).
- **Steps before clear title.** STATUTE.
  - A confirmed upset sale passes "a good and valid title" except for the liens the law saves. Later challenges are limited to notice and timing (§607(g)).
  - Judicial and repository sales convey free and clear of tax and municipal claims, mortgages and liens, except separately taxed ground rents (§§612, 627(b), repo-verified 2026-12-07).
- **Other obligations.**
  - STATUTE: An **upset sale** conveys subject to every recorded lien, mortgage, ground rent and Commonwealth tax lien not included in the upset price (§609).
  - STATUTE: The buyer's affidavit under §502-A must state that the buyer is not tax-delinquent anywhere in PA.
  - STATUTE: Optional county fee of up to $250 for a demolition fund (§631(b)).
  - Municipal code-violation purchaser bars: UNVERIFIED.
- **Where inventory and dates are published.** COUNTY PROCEDURE. Each Tax Claim Bureau's upset sale notice, judicial sale notice and repository list.
- **Where to register and bid.** COUNTY PROCEDURE. Some counties use vendors such as Bid4Assets (UNVERIFIED by county).
- **County variation.**
  - 67 counties.
  - The repository process, the court-approval steps and the extra affidavits vary by county.

## Arizona (AZ)

- **System.** STATUTE. Arizona sells **lien certificates** at a February sale. If the lien is not redeemed, the holder forecloses in court for a treasurer's deed. Land deeded to the State is sold separately by the Board of Supervisors.
  - The sale is held in February: "The tax lien sale shall be held in February." A.R.S. 42-18112, https://www.azleg.gov/ars/42/18112.htm. Re-read 2026-12-28.
- **Who administers.** STATUTE. The county treasurer runs the liens. The county board of supervisors sells State-held tax-deeded land (A.R.S. 42-18303, repo-verified 2026-12-07).
- **The auction.** STATUTE. A.R.S. 42-18114, https://www.azleg.gov/ars/42/18114.htm. Re-read 2026-12-28.
  - The lien goes to the bidder who pays the whole amount due and accepts "the lowest rate of interest".
  - The rate may not exceed the rate under 42-18053.
  - A.R.S. 42-18053 (https://www.azleg.gov/ars/42/18053.htm, re-read 2026-12-28) sets delinquent-tax interest at **16% per year**, simple.
  - So the bid ceiling is 16%. COUNTY PROCEDURE (Maricopa Treasurer, `docs/arizona.md`): "The interest earned on an assignment is the 16% statutory maximum".
- **Unsold property.** STATUTE.
  - An unsold lien is reoffered the next day. If it is still unsold, it is assigned to the State (A.R.S. 42-18113, re-read 2026-12-28).
  - The treasurer then sells and assigns State-held certificates to anyone who pays the full amount (A.R.S. 42-18122, repo-verified 2026-12-07). That is Maricopa's "State CP" list.
  - Deeded land that did not sell at the board's auction may be sold over the counter (A.R.S. 42-18303(I), repo-verified 2026-12-07).
- **Redemption.** STATUTE.
  - Within 3 years after the lien sale, and after that until a treasurer's deed is delivered (A.R.S. 42-18152(A), repo-verified 2026-12-07).
  - The redeemer pays at the certificate's stated rate, including on later taxes the holder paid (A.R.S. 42-18153, re-read 2026-12-28).
- **What the purchaser receives.** STATUTE.
  - A certificate of purchase.
  - If the lien is unredeemed, the holder sues to foreclose the right to redeem. The court directs the treasurer to deliver a deed (A.R.S. 42-18204(A)).
  - A certificate expires if no foreclosure is started within 10 years (A.R.S. 42-18127(A)).
  - Repo-verified 2026-12-07.
- **Steps before clear title.**
  - STATUTE: The judicial foreclosure is itself required.
  - STATUTE: A quiet title action is available (A.R.S. 12-1101).
  - Whether the title is insurable without one: UNVERIFIED.
- **Other obligations.** STATUTE.
  - The treasurer's deed does not extinguish easements (A.R.S. 42-18267(C)).
  - Other surviving interests: UNVERIFIED.
- **Where inventory and dates are published.**
  - COUNTY PROCEDURE: The February sales of Maricopa, Pima and Cochise run on RealAuction (`*.arizonataxsale.com`), per `docs/arizona.md`.
  - The State CP lists are on each Treasurer's site.
- **Where to register and bid.**
  - AUCTION PLATFORM RULE: RealAuction registration and deposit.
  - COUNTY PROCEDURE (Maricopa): State CP assignments by mail, using the Assignments Purchase Form.
- **County variation.**
  - 15 counties.
  - The State-land auctions and over-the-counter procedures vary by Board of Supervisors (Navajo County's auction is tracked).

## Louisiana (LA)

- **System.** STATUTE. Louisiana is changing systems.
  - **Since 2026-01-01**, the annual sale is a **tax lien auction**. The buyer receives a **tax lien certificate**, not the property. The owner keeps ownership until a court judgment is executed.
  - Acts 2024, No. 774 and Acts 2025, No. 411 made the change. The constitution was amended by Acts 2024, No. 409.
  - Sales before 2026-01-01 follow the law in effect on 2025-12-31 (R.S. 47:2241.1, repo-verified 2026-12-07).
  - **Adjudicated property** is property a political subdivision acquired under R.S. 47:2196 **before 2026-01-01**. It is a separate, older inventory that parishes sell (R.S. 47:2122, repo-verified 2026-12-07).
- **Who administers.**
  - The parish tax collector runs the lien auction (the sheriff in most parishes; Orleans differs, UNVERIFIED).
  - The political subdivision (parish or city) sells adjudicated property (R.S. 47:2201 et seq.).
- **The auction.** STATUTE. La. R.S. 47:2154, https://legis.la.gov/Legis/Law.aspx?d=631549. Re-read 2026-12-28.
  - It is advertised by May 1 of the year after assessment.
  - Bidding runs on weekdays, 8 a.m. to 8 p.m., and may be online over several days.
  - The price is the certificate's face value. Bidders compete on the **monthly interest rate**: at most 1% per month, never below 0.7%. The lowest rate wins, and a tie goes to the first bid.
  - Interest does not compound.
  - The certificate is issued and recorded within 30 days.
  - A deposit of up to $1,000 is allowed (R.S. 47:2153, repo-verified 2026-11-02).
- **Unsold liens.** STATUTE. If nobody bids, the certificate is issued to the political subdivision at 1% per month (R.S. 47:2154, re-read 2026-12-28).
- **Redemption (termination).** STATUTE.
  - Anyone may pay the termination price until 30 days after the last party is served in the holder's enforcement suit (R.S. 47:2155 and 47:2266.1, repo-verified 2026-12-07).
  - The enforcement suit may be filed after the later of 3 years from recording, or 6 months after the post-auction notices.
  - The lien is extinguished if no suit is brought within **7 years** of recording.
- **What the purchaser receives.** STATUTE.
  - A recorded tax lien certificate.
  - Title comes only through a judgment, which is executed by a **judicial sale** under a writ of fieri facias (R.S. 47:2267).
  - The certificate holder may not evict or collect rent during the termination period (notice in R.S. 47:2153(A), repo-verified 2026-12-07).
- **Adjudicated property (TAXACQ's Louisiana inventory).** STATUTE, repo-verified 2026-11-02 and 2026-12-07.
  - Any person may start a public sale by a written request and a deposit for costs (R.S. 47:2203).
  - There may be no minimum bid (R.S. 47:2202).
  - The sale is **without warranty**, even as to return of the price (R.S. 47:2207).
  - Filing the R.S. 47:2208 affidavit cancels listed impositions, governmental liens and recorded encumbrances (R.S. 47:2208(B)).
  - Notice and quiet-title steps after the sale (R.S. 47:2206 and 47:2266): UNVERIFIED in this document.
  - COUNTY PROCEDURE (East Baton Rouge Parish Attorney's Adjudicated Property page; Caddo sealed-bid sales) per `docs/la-tx-acquisition-paths.md`. EBR sells through dated ordinance lists, not "available now".
- **Steps before clear title.** STATUTE. For a lien, title comes only through the court process and judicial sale. That sale ends all interests except some prior recorded instruments (R.S. 47:2268, repo-verified 2026-12-07).
- **Where inventory and dates are published.**
  - Lien auctions: each parish collector, many on vendor sites. UNVERIFIED by parish.
  - Adjudicated lists: parish attorney or city pages (EBR open data; NORA in New Orleans).
- **County (parish) variation.**
  - 64 parishes.
  - Adjudicated-property sale methods differ (sealed bid, ordinance auction, application).

## Missouri (MO)

- **System.** STATUTE. Under the general county law (RSMo ch. 140), the buyer gets a **certificate of purchase** at the August sale. The **collector's deed** comes after the redemption period and the notices. Cities and counties under the Land Tax Collection Law (ch. 141; Jackson County and Kansas City) and St. Louis City (ch. 92) use different, judicial procedures. Those are UNVERIFIED in this document.
- **Who administers.** STATUTE. The county collector (RSMo 140.150, 140.170, repo-verified 2026-12-07).
- **The auction.** STATUTE. RSMo 140.150, 140.170, 140.190, 140.240, 140.280, repo-verified 2026-11-02.
  - The fourth Monday in August, from 10 a.m., at or near the courthouse. It may also run electronically.
  - A buyer must sign a non-delinquency affidavit. A nonresident consents to the county court's jurisdiction.
  - Payment is immediate. Failing to pay forfeits 25%.
- **Unsold property.** STATUTE.
  - Land is offered at three annual offerings. After the third offering it is advertised every 30 days (RSMo 140.250).
  - Land bank agencies in some cities sell their inventory (RSMo 141.980 to 141.985, repo-verified 2026-12-07).
- **Redemption.** STATUTE. RSMo 140.340, https://revisor.mo.gov/main/OneSection.aspx?section=140.340. Re-read 2026-12-28.
  - An "absolute right to redeem" for **1 year**, and the right stays open until the buyer acquires the deed.
  - Interest at the rate in the certificate, "not to exceed ten percent annually".
  - Later taxes the holder paid earn 8% per year.
  - Third-offering sales have different rules (RSMo 140.250, repo-verified 2026-12-07).
- **What the purchaser receives.** STATUTE. A certificate of purchase, then a collector's deed vesting fee simple, subject to unpaid-tax claims (RSMo 140.420).
- **Steps before clear title.** STATUTE.
  - The buyer must get a title search from a licensed attorney or title company (RSMo 140.405).
  - The buyer must send the required notices.
  - The deed must be executed and recorded within **18 months** of the sale, or the lien is lost (RSMo 140.410).
  - A quiet title suit is available (RSMo 140.330).
  - Repo-verified 2026-12-07.
- **Other obligations.** STATUTE.
  - Possession is allowed after 1 year, except for homesteads (RSMo 140.310).
  - The deed remains subject to unpaid-tax claims (RSMo 140.420).
- **Where inventory and dates are published.** COUNTY PROCEDURE. County collector notices. Land bank lists from St. Louis LRA and the Kansas City Land Bank.
- **County variation.**
  - 114 counties plus St. Louis City.
  - The ch. 141 and ch. 92 jurisdictions differ substantially.

## Tennessee (TN)

- **System.** STATUTE (as summarized). Tennessee sells the property through a **judicial sale** after a delinquent tax suit. The sale is subject to redemption after the court confirms it. No lien certificates are sold: `docs/state-rules.md` records this as not verified, and nothing read shows a certificate sale.
- **Source used.** All Tennessee items below come from CTAS, "Collection of Delinquent Real Property Taxes" (University of Tennessee County Technical Assistance Service), https://www.ctas.tennessee.edu/eli/collection-delinquent-real-property-taxes (PDF print), **re-read 2026-12-28**.
  - CTAS quotes and cites T.C.A. directly, but it is a secondary source. Its own cover says T.C.A. "should always be consulted".
  - Label: STATUTE (as summarized by CTAS). The T.C.A. text on the official site (via Lexis) was not opened.
- **Who administers.**
  - The trustee's delinquent tax attorney files suit after February 1 and before April 1.
  - The court clerk (Clerk and Master) runs the sale (T.C.A. 67-5-2404, 67-5-2405).
- **Pre-auction steps.**
  - Notice by certified mail to the owner and to anyone with an interest who can be found after reasonable search (T.C.A. 67-5-2502).
  - Published sale notice (T.C.A. 67-5-2502).
- **The auction.**
  - A public sale for cash, at the place and time in the notice (T.C.A. 67-5-2501, 67-5-2502).
  - The clerk bids the amount due if no one else does (T.C.A. 67-5-2506).
- **Redemption.** T.C.A. 67-5-2701.
  - The period runs from the order confirming the sale:

    | Years of delinquency | Redemption period |
    |---|---|
    | 5 years or less | 1 year |
    | More than 5, less than 8 | 180 days |
    | 8 or more | 90 days |
    | Vacant or abandoned property (on a showing) | 30 days |

  - The redeemer files a motion and pays the taxes and costs, plus **12% per annum** on the purchase price.
- **What the purchaser receives.**
  - An order confirming the sale, and a tax deed, which may be issued before or after redemption ends.
  - The confirmation order gives the right to possession.
  - The deed or order is "an assurance of perfect title", subject to statutory challenges (T.C.A. 67-5-2503, 67-5-2504(b)).
- **Steps before clear title.**
  - A suit to invalidate must be brought within 1 year of confirmation. The outside limit is 3 years.
  - The purchaser may sue to quiet title after confirmation (T.C.A. 67-5-2504(d)).
- **Other obligations.**
  - Risk of loss passes on confirmation. Insurance should be obtained right away (CTAS-1601).
  - The county's tax lien yields to **prefiled federal tax liens** (CTAS-1588, citing United States v. Dyna-Tex).
- **Unsold and county-held property.**
  - The county mayor sells it on written offer, with a 10-day upset period, then an auction, or by internet sale.
  - It is conveyed **without warranty**, and stays subject to any redemption still running (T.C.A. 67-5-2507 as rewritten by Pub. Ch. 967, effective 2024-09-01).
  - The county must list the parcels it owns (T.C.A. 67-5-2511).
- **County variation.**
  - 95 counties.
  - Shelby County, through its Land Bank, and others set their own rules under 67-5-2507(a)(1).

## South Carolina (SC)

- **System.** STATUTE. A **redeemable tax sale** of the property. The tax title is delivered only after 12 months without redemption.
- **Who administers.** STATUTE. The official charged with collecting delinquent taxes (S.C. Code 12-51-50).
- **Pre-auction steps.** STATUTE.
  - The sale is advertised once a week for 3 weeks (12-51-40(d)).
  - Mortgagees on the county's list get notice at least 45 days before the sale (12-49-1120 and following).
  - Repo-verified 2026-12-07.
- **The auction.** STATUTE. Repo-verified 2026-11-02.
  - A public auction at the courthouse or at an advertised place.
  - The opening bid is made for the Forfeited Land Commission (FLC) at the full amount due (12-51-55).
  - Full payment is due on sale day (12-51-60).
- **Unsold property.** STATUTE.
  - It goes to the **Forfeited Land Commission**, which sells on its own terms or assigns its bids (12-59-40, 12-59-80).
  - An assignment may not be for less than the taxes, penalties and costs.
  - Repo-verified 2026-12-07.
- **Redemption.** STATUTE. S.C. Code 12-51-90, https://www.scstatehouse.gov/code/t12c051.php. Re-read 2026-12-28.
  - Who: the defaulting taxpayer, any grantee, or any mortgage or judgment creditor.
  - How long: **12 months** from the sale.
  - Interest is a lump sum on the **whole bid amount**, by the quarter in which the property is redeemed:

    | Months after the sale | Interest on the bid |
    |---|---|
    | 1 to 3 | 3% |
    | 4 to 6 | 6% |
    | 7 to 9 | 9% |
    | Last 3 | 12% |

  - The interest may **not exceed the FLC's bid**, which is the amount due.
  - On redemption, the buyer is refunded the bid plus interest (12-51-100).
- **What the purchaser receives.** STATUTE.
  - A tax title, after the redemption period. The buyer pays the deed preparation, stamps and recording (12-51-130).
  - It is prima facie evidence of good title, and **incontestable** 12 months after that (12-51-90(C), re-read 2026-12-28; 12-51-160).
- **Steps before clear title.** STATUTE.
  - An action to bar claims is available (12-61-10, repo-verified 2026-12-07).
  - Title insurers' practice: UNVERIFIED.
- **Other obligations.** STATUTE.
  - A listed mortgagee not given the 45-day notice keeps its rights (12-49-1180).
  - Overage goes first to municipal tax liens, then to the owner of record (12-51-130).
- **Where inventory and dates are published.** COUNTY PROCEDURE. Each county's delinquent tax collector. Georgetown and Horry pages are verified per `docs/state-rules.md`.
- **County variation.** 46 counties. Fees vary: COUNTY PROCEDURE (Horry) charges $450 for title search and deed preparation, per course content.

## Colorado (CO)

- **System.** STATUTE. Colorado sells **lien certificates** in an annual sale where bidders bid a premium. **2026 law (SB26-144)** replaced the old treasurer's-deed application with a **public auction**. The winner receives a **certificate of option**, and title vests after a repurchase period. Source: https://leg.colorado.gov/laws/session-laws/SB26-144/135/download. Repo-verified 2026-11-02 and 2026-12-07.
- **Who administers.** STATUTE. The county treasurer.
- **The lien sale.** STATUTE.
  - Liens go to bidders who pay the taxes, interest and fees, or who pay the largest premium. The premium goes to the county general fund (C.R.S. 39-11-115).
  - Interest is the Federal Reserve discount rate plus 9 points (39-12-103(3)).
  - Repo-verified 2026-11-02.
- **Unsold liens.** STATUTE. The county holds the certificates and may assign them on terms its commissioners set (39-11-122).
- **Path to a deed (2026 law).** STATUTE.
  - After August 1 of the third year after the sale, the holder may apply.
  - The treasurer holds a public auction 30 to 60 days after notice.
  - The holder must bid at least the total debt. A certificate of option is recorded within 3 business days.
  - The treasurer's deed follows once title vests (39-11.5-102, -107, -109, -401, -501).
- **Redemption.** STATUTE. The owner must file an intent to redeem at least 7 days before the auction (39-11.5-106).
- **What the purchaser receives.** STATUTE.
  - A treasurer's deed. It gives title free of liens junior to the certificate, subject to junior lienors' overbid claims and to easements (39-11.5-501).
  - Omitted parties may be cut off by a civil action (39-11.5-505).
- **Lien life.** STATUTE. 7 years for certificates issued from 2026-01-01, and 15 years for earlier ones (39-11-148).
- **Where inventory and dates are published.** COUNTY PROCEDURE. Each treasurer, and many vendor sites. Douglas, Saguache and Morgan are tracked.
- **County variation.**
  - 64 counties.
  - Each sets its own sale method (premium bidding or a random draw), the date in the fall, and its assignment terms.

## Minnesota (MN)

- **System.** STATUTE. **Forfeiture.** The county does not sell liens to the public. The land forfeits to the State after the redemption period. The county then sells it as **tax-forfeited land**.
- **Redemption (before forfeiture).** STATUTE. Minn. Stat. 281.17, https://www.revisor.mn.gov/statutes/cite/281.17. Re-read 2026-12-28.
  - In general, **3 years** from the date of sale to the State.
  - **1 year** for non-homesteaded land in targeted communities, and for qualified solid-waste facilities.
- **Who administers.** STATUTE. The county auditor (Minn. Stat. 282.005, repo-verified 2026-12-07).
- **The auction.** STATUTE. Minn. Stat. 282.005, https://www.revisor.mn.gov/statutes/cite/282/full. Repo-verified 2026-11-02 and 2026-12-07.
  - Held within 6 months of the forfeiture certificate, or of the date the property is vacated, whichever is later. Notice is given at least 30 days ahead. The sale may be online.
  - The opening price is the **estimated market value** for 30 days. After that, the minimum bid is the delinquent taxes, assessments, penalties, interest and costs.
- **Unsold property.** STATUTE.
  - If unsold, the State is deemed to have bought it (282.005 subd. 4(b)).
  - Leftover parcels are sold over the counter to anyone who pays the **appraised value** (282.01 subd. 7).
  - Sales on terms are allowed if the county board approves (282.01 subd. 4).
- **Redemption after the auction.** STATUTE. None. Interested parties may only repurchase **before** the public sale (282.005 subd. 3).
- **What the purchaser receives.** STATUTE.
  - A conveyance after full payment, plus a $25 fee.
  - Minerals are reserved to the State (282.014, 282.12).
- **Steps before clear title.** STATUTE. Claims against the forfeited title must be brought within 1 year of the forfeiture certificate, with exceptions (284.28; 284.11).
- **Other obligations.**
  - STATUTE: Forfeiture extinguishes liens, **except** federal redemption rights, some easements and recorded covenants (282.005 subd. 10).
  - STATUTE: The lien for public improvements made after forfeiture survives until paid (282.01 subd. 3(d)).
  - STATUTE: Surplus goes to interested parties, who claim it within 6 months of notice (282.005 subd. 5, 6).
- **County variation.**
  - 87 counties.
  - Each has its own list, online auction vendor and fees. COUNTY PROCEDURE (Ramsey): a 3% fee and deed tax, per course content.

## Oklahoma (OK)

- **System.** STATUTE. Property delinquent 3 years or more is sold at the **June resale**, and the buyer gets a deed (68 O.S. 3105(A); 68 O.S. 3125). Source: https://www.oklegislature.gov/OK_Statutes/CompleteTitles/os68.rtf. Repo-verified 2026-12-07 and 2026-12-08.
  - An **October tax sale of certificates** (68 O.S. 3107 to 3118) is believed to issue certificates to the county or to individual buyers at a statutory interest rate (8% on State Auditor forms). This is **UNVERIFIED**. The full Title 68 file was too large to read, and the forms are secondary.
  - HB1663 (2025-26) proposed changes to §§3113, 3125, 3127 and 3129. Whether it was enacted, and what it changed: UNVERIFIED.
- **Who administers.** STATUTE. The county treasurer.
- **The resale.** STATUTE. Repo-verified 2026-11-02 and 2026-12-08.
  - The second Monday of June. It may be online (3125, 3129(B)).
  - The minimum is two-thirds of assessed value or the total due, whichever is less (3129(C)).
  - Payment is in cash or certified funds.
  - The treasurer collects listing and advertising costs on top of the bid (3131(B)).
- **Unsold property.** STATUTE.
  - Bid off to the county, or to a city on request (3129(C)).
  - Later sold by the treasurer after published notice, at a price the commissioners approve. A bidder deposits the advertising costs (3135, 3136).
- **Redemption.** STATUTE. Only **before** the resale starts. Minors and incapacitated persons have 1 year after the disability ends (3113).
- **What the purchaser receives.** STATUTE.
  - A resale deed within 30 days. It vests "absolute and perfect title" in fee simple, subject to the State's claims (3131(A)).
  - No action to set it aside may start more than 12 months after recording (3131(A), 3141).
- **Other obligations.** STATUTE.
  - The resale deed does **not** extinguish the mortgage of a mortgagee who got no notice (3127).
  - Oklahoma Health Care Authority liens are listed for buyers (3129(D)).
- **County variation.** 77 counties. Oklahoma County's procedure is verified per `docs/state-rules.md`.

## Wisconsin (WI)

- **System.** STATUTE. **The county takes title, then sells.** Delinquent tax certificates issue to the **county**, not to private bidders (Wis. Stat. 74.57). The county then takes a **tax deed** or forecloses **in rem**, and sells the land by bid or offer (75.69, 75.35).
  - The 74.57 text was not read, because the request returned HTTP 429 on 2026-12-28. The county-held certificate is supported by 75.14 and 75.19 below.
- **Who administers.** STATUTE. The county treasurer handles redemption. The county clerk issues deeds, on a county board resolution (75.14(1), https://docs.legis.wisconsin.gov/document/statutes/75.14, re-read 2026-12-28).
- **Redemption.** STATUTE. Wis. Stat. 75.01, https://docs.legis.wisconsin.gov/document/statutes/75.01. Re-read 2026-12-28.
  - "Any person" may redeem **"prior to the recording of a tax deed"**.
  - Interest is **1% per month**. Counties may add a penalty of up to 0.5% per month (74.47(1), (2), re-read 2026-12-28).
  - The county may foreclose a certificate in rem "at any time after 2 years from the date of the certificate" (75.19, re-read 2026-12-28 through the 75.14 page summary).
  - The redemption length "prescribed by law" (75.14(1)), commonly described as 2 years, is in 74.57. That section was not read: UNVERIFIED.
- **The county sale.** STATUTE.
  - Advertised with its appraised value. At the first attempt, the county must reject bids below the appraised value (75.69(1), repo-verified 2026-12-07).
  - The county must offer owner-occupied single-family property back to the former owner before selling it (75.35(3)).
- **What the purchaser receives.** STATUTE. A deed or land contract signed by the county clerk. The type of deed is not specified (75.35(2)).
- **Title.** STATUTE.
  - An in rem judgment bars former owners and quiets the county's title. It is subject to later taxes and recorded restrictions (75.521(8), repo-verified 2026-12-07).
  - Title on land the county took by tax deed: UNVERIFIED.
- **County variation.** 72 counties. Sale methods vary by county: sealed bid (Green), offers (Dane).

## Wyoming (WY)

- **System.** STATUTE. Wyoming sells **lien certificates**: a certificate of purchase, then a tax deed **4 to 6 years** after the sale. W.S. 39-13-108, 39-13-109, https://wyoleg.gov/statutes/compress/title39.pdf. Repo-verified 2026-11-02 and 2026-12-07.
- **Who administers.** STATUTE. The county treasurer.
- **The sale.** STATUTE.
  - Advertised for 3 weeks, before the first week of September.
  - Held 9 a.m. to 5 p.m. at the courthouse.
  - The purchaser pays the taxes, interest, penalties and costs immediately (39-13-108(e)(ii), (iii)).
  - The statute does not describe premium or rate bidding.
  - COUNTY PROCEDURE (Albany County): buyer numbers are drawn at random. From course content and `docs/state-rules.md`.
- **Unsold property.** STATUTE.
  - Bid in for the county. The commissioners may assign the county's certificates.
  - The county may take a deed after 4 years (39-13-108(e)(iii)(D), (iv)).
- **Redemption.** STATUTE.
  - Until a valid deed application is accepted (39-13-109(e)(i)).
  - The redeemer pays the sale amount **plus 3%, plus 15% per year**. Later taxes the holder paid also earn 15% (39-13-109(e)(iv)(A)).
- **What the purchaser receives.** STATUTE.
  - A certificate. Then a tax deed is applied for 4 to 6 years after the sale, after notice served at least 3 months before on occupants and the taxed owner.
  - The deed is prima facie evidence of title, subject to special assessments (39-13-108(e)(v), (vii)).
  - The lien may be enforced by action 4 to 10 years after the sale (39-13-110(c)).
- **Other obligations.** STATUTE. Special assessments for local improvements survive. The holder's lien is senior to all other liens except junior tax sales and later taxes (39-13-108(d)(ii), (e)(iii)(E)).
- **County variation.** 23 counties. Each sets its own bidder process. **There is no `tax-sale-calendar/wy.html` page**, although the WY Auctions ledger is tracked.

---

## Accuracy rules for the website

TAXACQ pages, listings, emails, videos and social posts must never state or imply any of the following.

1. **That every lien leads to ownership.** Most certificates are redeemed. A holder gets property only after the statutory steps: a deed application (FL, WY), a court foreclosure (AZ, LA), or a deed auction where someone else may win (FL, CO). Certificates also expire: FL after 7 years (F.S. 197.482), AZ after 10 years (A.R.S. 42-18127), LA after 7 years (R.S. 47:2155), CO after 7 or 15 years (39-11-148).
2. **That every auction listing is still available.** Owners redeem and properties are withdrawn up to sale day. A listing is a copy of what the source published at the time TAXACQ read it. Show the "as of" date. Never say "available now". The EBR adjudicated lists are dated ordinance lists (`docs/la-tx-acquisition-paths.md`).
3. **That unsold property always becomes over-the-counter.** It differs by state:
   - FL has a statutory Lands Available list.
   - In TX it is struck off to a taxing unit, which resells by its own choice.
   - In MI it goes to the local unit or a land bank.
   - In SC it goes to the Forfeited Land Commission.
   - In OK it is bid off to the county.
   - In MN it is sold at appraised value.
   - In AZ, State liens are sold by assignment.
   - In LA (2026+), the certificate goes to the political subdivision.
   - In PA, parcels go to the repository after the judicial sale only.
4. **That a tax deed guarantees clear or insurable title.**
   - ADOR says Alabama's deeds and assignments do not give clear title.
   - Florida clerks say they cannot guarantee clear title, and municipal and CDD liens can survive (F.S. 197.552).
   - In TX the owner can still redeem.
   - A PA upset sale conveys subject to recorded liens (§609).
   - Federal tax liens can survive, or carry a 120-day redemption right (26 U.S.C. §7425).
5. **That redemption is the same across states.** It ranges from none (PA after the sale; MI and MN after foreclosure or forfeiture; OK after the resale starts) to 180 days or 2 years (TX), 12 months (SC), up to 1 year (TN), 1 year and until the deed (MO), 3 years (AL; AZ before foreclosure), until a deed application (WY), or until the deed issues (FL). Rates differ too: FL up to 18% per year; AZ up to 16%; SC 3% to 12% of the bid, as a lump sum; TN 12% per year; WY 3% plus 15% per year; MO up to 10%; LA 0.7% to 1% per month; AL 8% (per ADOR Rule 810-4-6-.02, but the FAQ says 12%).
6. **That assessed value equals market value.**
   - Assessment ratios differ. Louisiana assesses at a fraction of value, per TAXACQ's internal note in `marc-list`.
   - Oklahoma's resale floor is based on assessed value (68 O.S. 3129(C)).
   - Minnesota's "estimated market value" is an assessor figure, not an appraisal of the buyer's deal.
7. **That an estimated value means the deal is profitable.** Opening bids leave out surviving liens, quiet-title costs, redemption risk, repairs, premiums and buyer fees. Examples: a 10% buyer's premium in Eaton County, MI; a $450 deed fee in Horry County, SC; a 3% fee in Ramsey County, MN. Some parcels are easements, slivers or landlocked land (Alachua County, FL guide).
8. **That a listing on TAXACQ means the county has confirmed it is available.** TAXACQ is not the county, the auction operator or the seller. Every purchase happens through the official office or its vendor. A record's presence reflects TAXACQ's last read of a published source. It is not a confirmation, reservation or offer.
9. **(Added) That a lien certificate is property.** It is not. Possession, rent and eviction rights do not come with it. In LA it is expressly unlawful to evict or collect rent during the termination period (R.S. 47:2153(A) notice).
10. **(Added) That an older Louisiana tax sale and the 2026 lien auction are the same.** Pre-2026 tax sale titles and adjudications follow the law in effect on 2025-12-31 (R.S. 47:2241.1).

---

## Checks against the current site

Files read on 2026-12-28:

- the generated pages in `guides/`, `tax-sale-calendar/` and `learn/`;
- the builder `scripts/build_public_guides.py`;
- `public/learn.json`;
- the course file `C:\AI\taxacq-courses\content\lessons.json`.

The course lessons sampled (LA, TX, CO, WY) agree with the findings above, and `public/learn.json` makes no state-specific legal claim. The conflicts found:

| # | File (generated from) | Current wording | Problem | Corrected wording |
|---|---|---|---|---|
| 1 | `tax-sale-calendar/la.html`, `guides/start.html` (from `KIND_OF_SALE["LA"]` in `scripts/build_public_guides.py`, line 887) | "Kind of sale: Tax lien certificates." | The wording is right for the annual sale **since 2026-01-01** (R.S. 47:2153, 2154). It is **misleading** next to TAXACQ's Louisiana inventory, which is adjudicated property that parishes sell as land with no warranty (R.S. 47:2122, 2202 to 2207). It gives no date, so readers will think the listed properties are liens. | "Kind of sale: Since January 1, 2026, tax lien auctions: the buyer gets a tax lien certificate, not the property. Separately, parishes sell adjudicated property they acquired before 2026; that is what TAXACQ lists for Louisiana." |
| 2 | `public/buyers-guide.json` → `states.LA.ledgers.AUCTIONS.summary` (shown on `guides/la/index.html`) | "A sealed-bid sale of the tax title the parish holds on adjudicated property (Caddo Parish): no minimum bid, sold to the highest bidder." | The same ledger's statewide answers describe the 2026 **tax lien auction**. The summary describes a Caddo adjudicated-property sale. Two different products sit under one heading. | Split it. AUCTIONS: "The parish's yearly tax lien auction (since 2026): a lien certificate, not the property." Move the Caddo sealed-bid adjudicated sale to the county row or to AVAILABLE ("Adjudicated property sale (Caddo Parish): sealed bid, no minimum, no warranty"). |
| 3 | `guides/lien-states.html` ("Not verified yet" for Louisiana; from `data/state_ledgers.csv` eligibility) | "Whether lien certificates are sold in Louisiana is not verified yet in TAXACQ's state record." | It contradicts the calendar page (row 1) and the LA guide, which both rest on verified R.S. 47:2153 and 2154. | "Sold statewide since January 1, 2026 (La. R.S. 47:2153, 47:2154): bidders lower the monthly interest rate from 1% to no lower than 0.7%." Set LA `LIENS_CERTIFICATES` eligibility to OFFERED, with that evidence. |
| 4 | `guides/lien-states.html` (Arizona, Colorado and Wyoming are under "Depends on the county") | "Arizona: Depends on the county" (and the same for CO and WY) | The statutes make the lien sale **statewide**: AZ 42-18112 ("shall be held in February") and 42-18114; CO 39-11-115; WY 39-13-108. Only the format and the county-held lists vary. | Move AZ, CO and WY to "Sold statewide", with the note "Each county runs its own sale". Also add AZ, and LA (2026+), to `LIEN_CERTIFICATE_STATES` in `build_public_guides.py` (line 692, now `{"FL","CO","WY"}`). |
| 5 | `guides/lien-states.html` (Texas and Michigan under "Not verified yet") | "Whether lien certificates are sold in Texas is not verified yet…" (the same page then quotes Travis County: "Texas does not sell tax lien certificates") | The page contradicts itself. Tex. Tax Code 34.01 and MCL 211.78m both provide for a sale of the **property**. | TX: "Not sold. Texas sells the property itself at a tax foreclosure sale (Tex. Tax Code 34.01); the owner can redeem afterward (34.21)." MI: "Not sold. Michigan sells tax-foreclosed property by deed (MCL 211.78m)." Mark these as counsel-review items before setting NOT_OFFERED, per the repo's rule in `docs/state-rules.md`. |
| 6 | `guides/redemption.html` (Alabama; from the ADOR FAQ) | "…within 3 years of sale by paying all taxes, interest, fees, and penalties at the rate of 12% per annum." | ADOR's own **Rule 810-4-6-.02** says redemptions from tax sales on or after 2020-01-01 are calculated at **8%**. The 12% applies only before the sale. | "The owner may redeem within 3 years of the sale (ADOR). For sales on or after January 1, 2020, ADOR's rule 810-4-6-.02 sets the redemption interest at 8%; ADOR's FAQ still says 12%. Ask the county which rate it applies." |
| 7 | `guides/sc/york.html` (York County fact sheet) | "…refunded the bid amount plus interest at 12% pro-rated quarterly." | It reads like 12% per year. The statute is a lump sum of 3%, 6%, 9% or 12% **of the bid**, by the quarter of redemption, **capped at the FLC bid (the amount due)** (S.C. Code 12-51-90). | Keep the county quote, and add the statewide line: "By statute: 3%, 6%, 9% or 12% of the bid, depending on the quarter of the 12-month period in which the owner redeems, never more than the amount of taxes, penalties and costs the property was sold for (S.C. Code 12-51-90)." |
| 8 | `docs/state-rules.md` and `data/state_rules.csv` (internal; feed `state-rules.json` / `#/rules`) | Every non-FL state reads "law unresolved / not verified". TX reads "34.21 open with counsel". | This is out of date. `buyers-guide.json` holds statute-level VERIFIED answers for 13 states, and 34.21 was re-read 2026-12-28. The customer `#/rules` page therefore shows less than the public guides. | Regenerate `state_rules.csv` LAW rows from the VERIFIED answers in `buyers-guide.json`. Keep TX "counsel review of application" as a separate open item. |
| 9 | `tax-sale-calendar/` (no `wy.html`; WY is missing from `tax-sale-calendar/index.html`) | n/a | The WY Auctions ledger is tracked, and the WY guide has a VERIFIED schedule (39-13-108). The calendar leaves it out. This is a coverage gap, not a wrong statement. | Add `tax-sale-calendar/wy`, with "Kind of sale: Tax liens: a certificate of purchase first, a deed 4 to 6 years later." |
| 10 | `tax-sale-calendar/pa.html`, `guides/start.html` (`KIND_OF_SALE["PA"]`) | "Tax deed sales under the Real Estate Tax Sale Law: an upset sale, then a judicial sale." | It is correct in law. But the PA Auctions ledger TAXACQ tracks is **Monroe County repository** bid sales (§§626, 627), which convey free and clear. Upset sales convey subject to liens (§609). The label does not tell a buyer which one a listing is. | "Tax deed sales under the Real Estate Tax Sale Law: an upset sale (liens can survive), a judicial sale (free and clear), then the repository of unsold property, which TAXACQ lists for Monroe County." |
| 11 | `tax-sale-calendar/ok.html`, `guides/start.html` (`KIND_OF_SALE["OK"]`) | "Tax deed auctions (the annual resale)." | It is correct for the June resale. It leaves out the October certificate sale, which is UNVERIFIED here. | No change until 68 O.S. 3107 to 3118 are read. Then add: "…; an October tax sale issues certificates first." |

Not conflicts (checked): the TN, TX, MO, SC, MI, MN, WI, AZ, CO, FL and AL "Kind of sale" labels; the LA course lesson "Louisiana: a lien, not the property"; the TX course lesson "Wait out the redemption period" (matches 34.21); the WY course figures (3% plus 15%, years 4 to 6).

## Open items for a later read (UNVERIFIED)

1. 28 U.S.C. §2410(c): the federal 1-year redemption right after a judicial sale.
2. Tyler v. Hennepin County surplus rules, state by state (MI 211.78t; MN after 2024).
3. Ala. Code Title 40, Ch. 10, on the Legislature's site: county lien auctions (40-10-180 et seq.), bidding, and quiet title (40-10-82, -83).
4. Alabama county sale format and vendor, by county.
5. Florida minimum-interest rule in F.S. 197.472.
6. Texas: whether non-party lienholders and taxing units survive; insurability after redemption ends.
7. Michigan remaining-proceeds procedure (MCL 211.78t).
8. Pennsylvania RETSL §602 notice rules.
9. Pennsylvania: Philadelphia and Pittsburgh procedures.
10. Pennsylvania purchaser bars for code violators.
11. Arizona: insurability without a quiet title action.
12. Louisiana: the tax collector by parish (Orleans).
13. Louisiana: notice and quiet title for adjudicated sales (R.S. 47:2206, 2266).
14. Louisiana: lien-auction vendors by parish.
15. Missouri ch. 141 (Land Tax Collection Law) and ch. 92 (St. Louis City) procedures.
16. Tennessee: T.C.A. text on the official host (only the CTAS summary was read).
17. South Carolina: title insurers' practice.
18. Oklahoma: the October certificate sale and its interest rate (68 O.S. 3107 to 3118).
19. Oklahoma: whether HB1663 was enacted.
20. Wisconsin 74.57: the length of the redemption period.
21. Wisconsin: title on land the county took by tax deed.
22. Federal overlay: re-read 26 U.S.C. §7425 on the official host (uscode.house.gov).
