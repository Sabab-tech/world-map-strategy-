# OMEGA International Banking — System and UI Plan v2

**Status:** Architecture plan and gap register  
**Canonical country scope:** Exactly 197 gameplay countries from `minister_country_roster_manifest_v1.json`  
**Primary UI entry:** Government → Treasury & Finance → International Banking  
**Primary runtime authorities:** `OmegaFinanceMinistry`, `OmegaGovernmentBanking`, and the existing `OmegaWorldBankLending` facility engine

## 1. What the audit found

The previous implementation contains substantial pieces, but they were not assembled into one coherent player workflow:

- The International Banking tab in the Finance dashboard rendered separate World Bank and FX hosts. It did not mount the full Government Banking institutional workspace.
- The full institution/ranking/loan workspace was mounted from a separate Central Bank ministry tab, splitting the intended entry point and making Finance navigation confusing. This duplicate mount has been removed in the current correction; Central Bank now remains monetary-only and routes players to Finance.
- UI v2 rendered Treasury & Finance as a generic ministry record, while the real Finance dashboard still depended on a legacy modal host.
- The banking runtime routes private financing-request notices to country inbox data, but the receiving-country inbox has no complete player decision interface or country-to-country offer/accept/disburse lifecycle.
- The full 21-type factory catalogue rendered correctly after its UI refactor, but an obsolete delegated “Show more” handler and paging state remained. Resource Gameplay caught the stale path; that dead handler and state have now been removed without changing factory construction or production logic.

## 2. Non-negotiable architecture

### One banking coordinator, not 197 bank actors

`OmegaGovernmentBanking` remains the single international clearing, payment, FX-settlement, country-account and banking-network coordinator. Each of the 197 countries has a central-bank identity/account record, but those records are data owned by the coordinator—not independently scheduled bank actors.

`OmegaFinanceMinistry` remains the authority for each country's national Treasury, fiscal cash, borrowing, public debt, interest and Finance ledger. A loan must not be shown as disbursed until Finance confirms the cash and debt posting.

`OmegaWorldBankLending` remains the existing World Bank-specific credit, facility-liquidity and contract engine. It must be embedded into the unified workspace and post principal/interest through Finance; it must not create a second Treasury or duplicate the World Bank loan engine.

IMF, EU, ADB, EIB, AfDB, IDB, EBRD, IsDB, AIIB, NDB and Caribbean Development Bank programme desks are institution definitions and financing workflows inside this unified coordinator—not separate high-frequency game actors. The EU institution is `EU`; `EU_MFA` is a compatibility alias and must not appear as a duplicate institution card.

## 3. Finance Ministry and Central Bank responsibilities

### Finance Ministry — canonical international-finance workspace

The only primary player entry for sovereign financing is:

**Government → Treasury & Finance → International Banking**

Finance Ministry is responsible for:
- National cash and available Treasury balance.
- Existing sovereign debt plus linked institutional and bilateral loan liabilities.
- Institutional applications, offer review, acceptance, disbursement and repayments.
- Country-to-country borrowing/lending offers and their settlement outcomes.
- Unified audit and debt-service history.

### Central Bank — national monetary authority

The Central Bank ministry remains a country-specific monetary-authority view:
- Central bank identity, currency, FX regime/rate, reserves and inflation observations.
- Monetary policy and reserve interventions supported by the existing runtime.
- A shortcut back to the canonical Finance → International Banking workspace, not a second International Banking dashboard or ledger.

## 4. International Banking workspace layout

1. **Country and account header.** Show selected country, national currency, Treasury cash, funds on hold, available balance, total public debt, outstanding institutional/bilateral liabilities and data quality. Player actions are disabled for non-player country profiles.
2. **Action panel.** Clear primary actions: Apply to an institution, Request a bilateral country loan, Review incoming requests, Review received offers, Open World Bank loan desk, and inspect repayments/contracts. Every action opens a real form with validation and a result state.
3. **Institution financing.** Institution/programme selector, requested USD amount, purpose, interest, term and grace period. Show eligibility reasons, evidence used and offer expiry. Application approval is not disbursement; the player explicitly accepts before Finance posts funds.
4. **Bilateral country finance.** Separate Sent Requests, Incoming Requests, Offers Received and Active Country Loans. Incoming notices must have actual Approve/Reject or Counter/Offer actions—not merely an inbox count. The borrower must explicitly accept a lender's offer before settlement.
5. **World Bank desk.** Embed the existing World Bank lending renderer inside the same workspace. Its contracts remain owned by the existing World Bank facility engine.
6. **197-country economic board.** Country flags, name/code, GDP in current USD, inflation, GDP growth, public debt/debt-to-GDP, FX reserves, fiscal balance, exports/imports, current account, FDI, external debt, debt service, tax revenue, manufacturing, savings, currency and FX observations. Each field retains source, observation year and confidence.
7. **Global ranking board.** Estimated donor potential and economic stability are explicitly labelled as OMEGA model outputs—not official lender commitments or actual external balances.
8. **Audit ledger.** Every application, offer, acceptance, disbursement, FX settlement, accrual and repayment must show status, transaction/contract ID, country, currency, USD equivalent, turn/date and source.

The interface should use compact typography, dense but readable responsive tables, consistent buttons, a visible result area and native forms. Do not add decorative SVG artwork, giant headings, or controls that do not invoke a real runtime action.

## 5. Loan and country-to-country workflow

Institution and bilateral lending are distinct paths and must not be conflated.

### Institution path

`DRAFT → SUBMITTED → CREDIT_REVIEW → APPROVED_PENDING_ACCEPTANCE / REJECTED → DISBURSED → ACTIVE → REPAID / DEFAULTED / RESTRUCTURED`

The institution engine evaluates its programme rules and comparable country evidence. Acceptance is player-authorized. Disbursement posts once to the borrower's Finance Treasury and public debt; future interest and repayments reconcile to the same contract and Finance ledger.

### Bilateral country path

`REQUESTED → DELIVERED_TO_LENDER_INBOX → OFFERED / REJECTED / COUNTERED → BORROWER_ACCEPTED → DISBURSED → ACTIVE → REPAID / DEFAULTED / RESTRUCTURED / EXPIRED`

The lender country must decide using its own available Treasury, FX reserves, liquidity floor, GDP, public debt, fiscal balance, inflation, data confidence, bilateral relationship and risk policy. A lender offer records rate, maturity, grace period, currency/settlement terms, expiry and any conditions. A borrower acceptance is required before settlement.

A player-country inbox must expose actionable incoming requests and offers. NPC lender decisions must be deterministic, bounded and idempotent. The player country must never be silently auto-approved, auto-borrowed or auto-lent by an NPC routine.

## 6. Currency and settlement

- USD is the default international settlement currency for ordinary international trade and institutional facilities.
- A bilateral trade or loan may use the countries' own currencies only where the required bilateral agreement and matching FX terms are active and accepted by both sides.
- FX rates must come from the existing simulation/reference authority and be labelled by source; missing rates reject the transaction rather than being guessed.
- Black Market remains available as a separate high-risk gameplay system; its availability/risk logic must not be silently folded into the formal banking ledger.
- Clearing and debt posting use stable idempotency keys. Replayed turns, clicks or events cannot debit/credit twice.

## 7. Country data and performance rules

- The banking registry must be exactly 197 approved country identities, sourced from the canonical manifest. Territories/extra aliases cannot become gameplay bank actors.
- Country-specific central-bank identity and economic observations remain scoped to the selected country.
- Live simulation data takes priority; sourced reference observations are labelled with year/source/confidence. Missing values render as **তথ্য অনুপস্থিত** and must never be filled with a guessed zero or generic country baseline.
- Economic ranking tables are lazy/expandable and search-filtered. Heavy country scans must not run on every map frame or every hidden panel repaint.
- NPC inbox scanning and lender decision batches must be bounded and event/turn-driven (not one separate actor per country). Use one batched notification event for fan-out and cache only by the data revision/turn that invalidates it.

## 8. Required regression and release gates

- Exact 197-country register and ISO-2 flag coverage; no extra gameplay identities.
- Finance UI v2 route mounts the authoritative Finance renderer inside the selected-country ministry shell.
- Finance → International Banking mounts the shared Government Banking workspace exactly once; no parallel legacy World Bank/FX hosts.
- Central Bank remains a country-specific monetary view and cannot create a second International Banking runtime/ledger.
- Institution application, review, acceptance, one-time disbursement, turn accrual and principal/interest repayment update Finance Treasury/debt exactly once.
- Bilateral incoming-request UI supports lender decision, offer/counter/reject, borrower acceptance, expiry, settlement, repayment and audit history.
- Lender liquidity floors and borrower debt/credit checks are enforced; invalid/stale/mixed-year evidence cannot create a fabricated loan ceiling.
- NPC borrower/lender scans remain bounded and exclude the player from autonomous NPC actions; the player can still review eligible offers/incoming requests that are addressed to them.
- Real browser test covers Government → Treasury & Finance → International Banking, form submit, visible result, embedded World Bank tab, country switch and returning to map without hidden repaint work.
- Finance Runtime, Ministry Runtime, UI Visual/Trade UI, Resource Gameplay and required E2E checks must pass before merge. Android tests remain skipped where the repository's current CI policy disables them.

## 9. Current implementation status at this audit

**Already present:** canonical 197-country banking register; central-bank identity records; sourced economic indicators and ranking board; institution catalogue and programme forms; institution applications/offer acceptance/repayment; Finance debt/Treasury posting and idempotency; existing World Bank facility engine; private country inbox storage and batch routing.

**Implemented in the current PR (merge remains gated on required CI):** canonical Finance Ministry entry point in UI v2; embedded Finance dashboard host; one shared International Banking renderer mounted from the Finance Banking tab; Central Bank restricted to monetary operations with a shortcut to Finance; compact workspace styles; removal of the stale factory pagination handler; regression tests for single-workspace mounting and navigation.

**Still incomplete and must not be represented as finished:** an actionable bilateral country-loan decision/offer workflow. Existing private inbox routing is data delivery only. The lender's approve/reject/counter interface, borrower-offer acceptance, bilateral contract/settlement/repayment lifecycle and associated tests must be implemented before bilateral country lending is release-ready.
