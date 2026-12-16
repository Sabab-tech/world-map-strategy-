# OMEGA Universal Country Banking — System Plan v3

**Scope:** exactly 197 playable country identities from `minister_country_roster_manifest_v1.json`  
**Canonical coordinators:** `OmegaGovernmentBanking`, `OmegaFinanceMinistry`, `OmegaForexMonetaryEngine`, and `OmegaWorldBankLending`  
**Primary UI:** Government → Treasury & Finance → International Banking  
**Simulation boundary:** this is an in-game financial model; it does not connect to real bank rails or move real money.

## 1. System map

There is one shared clearing and transaction coordinator, but it owns separate country-scoped books. This avoids 197 independent high-frequency schedulers.

For every playable country the system exposes:
- Its central-bank identity, home currency, exchange-rate regime, policy rate, reserves and macro indicators.
- A public commercial-bank network, a private commercial-bank network and a development-finance network. These are OMEGA bank counterparts, not invented claims about named real-world banks.
- Treasury-linked sovereign clearing accounts and one local-currency account catalogue.
- Separate balances, liabilities, assets, loans, reserve constraints, policies and audit history.

The country directory deliberately reports commercial-bank deposits, equity/capital, loan books and NPL ratios as unavailable until a game event or sourced observation establishes them. It does not seed fictional bank capital or citizen deposits.

**Ownership rules**
- Finance Ministry is the sole national Treasury, public-debt, borrowing and repayment authority.
- Government Banking is the sole cross-border clearing, country-to-country credit contract, institution routing and transaction audit coordinator.
- Forex Monetary Engine is the sole simulated exchange-rate, policy-rate, FX intervention and currency conversion authority.
- World Bank lending remains owned by its existing facility engine. No second World Bank contract ledger is created.
- Bilateral trade agreements control when non-USD currency settlement is permitted. USD remains the default international numeraire.

## 2. Domestic banking counterpart model

Each country receives the same small institution topology, not an independently scheduled AI actor:
1. National central bank / shared monetary authority where the country uses a currency union.
2. Public commercial banking network.
3. Private commercial banking network.
4. Development finance network.

Each profile reports its legal/currency identity, monetary-policy link, modeled deposit and lending rates, and balance-sheet evidence status. A country's central-bank policy is not duplicated for each commercial bank.

Modeled retail/SME spreads are calculated from the country's game policy rate and macro risk. They are not presented as observed market quotes. Actual retail accounts, corporate deposits, bank capital, NPL resolution and private-bank credit creation remain a separate implementation phase because the current simulation does not yet provide an authoritative household/company deposit ledger for every country.

## 3. Country-to-country sovereign lending lifecycle

### Borrower request

The borrower selects one lender country, amount and purpose. Requests are routed only to that lender's private inbox and expire after 30 turns. A request is not cash, debt or an accepted loan.

Purposes include balance-of-payments support, infrastructure, energy, food security, trade finance, emergency stabilisation and industrial development.

### Lender review

The lender must pass all of these checks:
- Borrower GDP and public debt are comparable live-game figures or explicitly comparable same-source/same-year observations.
- Credit evidence confidence is at least 45%, with at least two risk observations.
- Borrower debt/GDP is below the 220% game guardrail, inflation below 55%, and the combined sovereign-risk score below 82.
- Lender risk score is below 82; debt/GDP is below the 260% lender guardrail; inflation is below 60%.
- Lender Treasury cash remains above the greater of its recorded national reserve balance or 10% of cash after the proposed draw.
- Existing payment holds are subtracted from lendable cash.
- War, embargo or bilateral sanctions block the loan.
- The maximum is the lowest of the request, 1.5% of borrower GDP, remaining borrower debt headroom under 200% GDP, and 35% of lender lendable cash.

These are explicit OMEGA gameplay guardrails, not official sovereign-debt thresholds or a claim that real lenders use this exact formula.

### Pricing and terms

For bilateral country loans the starting rate is computed as:

`Rate = 2.50% + borrowerRisk × 0.055 + lenderRisk × 0.012 + debtPremium + inflationPremium + maturityPremium`

where:
- `debtPremium = max(0, debtToGDP − 45) × 0.012` percentage points;
- `inflationPremium = max(0, inflation − 3) × 0.035` percentage points;
- `maturityPremium = max(0, termYears − 5) × 0.10` percentage points;
- final game quote is bounded to 2.00%–18.00% and rounded to 0.01%.

NPC terms use three, five or eight years according to borrower risk; terms may include a zero or one-year grace period. A player lender can counter-offer amount, interest, maturity and grace period. A rejected request changes no balance.

### Acceptance and settlement

The borrower must explicitly accept a lender offer. The Finance posting performs one atomic, idempotent two-country posting:
- Lender Treasury decreases by principal; lender sovereign-loan assets increase.
- Borrower Treasury increases by principal; borrower public debt and borrowing flows increase.
- Both country Finance ledgers receive the same contract ID and transaction ID.
- The Government Banking contract is created only after Finance confirms the posting.

Interest accrues against the same contract. Repayment posts borrower cash outflow and lender cash inflow together, reducing public debt by the full paid principal-plus-interest amount and reducing the lender receivable by principal. A duplicate transaction ID cannot move money twice. The contract records principal and interest separately.

NPC decisions run in bounded batches (maximum 12 requests per five-turn decision cycle). Loan servicing processes at most 32 contracts per committed turn. The active player country is never silently auto-borrowed or auto-lent by NPC policy. NPC borrowers can accept or reject offers using their need and affordability rules.

### Arrears and default

After the grace period, the contract calculates scheduled amortisation from the remaining term. NPC borrower payments are auto-debited only above their protected reserve. Player-country payments are visible and require player action. Unpaid amounts accrue arrears; 180 overdue in-game days changes the contract to DEFAULTED. A failed Finance posting leaves the contract in RECONCILIATION_REQUIRED instead of pretending that cash moved.

## 4. International institutions and pricing

Institution desks are programme definitions inside the shared network, not separate bank actors. Application approval, borrower acceptance, disbursement, interest accrual and debt service remain separate states.

Rates are not one fixed percentage for every country:
- **IMF GRA:** reference rate changes with the SDR interest rate plus the IMF Executive Board margin. On 16 December 2026, IMF's published SDR rate was 3.292% and the basic rate of charge was 3.892% (SDR rate + 60 bps); the GRA service charge is 0.5% per drawing. Surcharges can apply when quota/time thresholds are crossed.
- **IMF PRGT:** concessional tiers can be 0%, 40% or 70% of the SDR interest rate depending on income and market-access/debt-vulnerability criteria. The new tiering applies to arrangements approved from 1 May 2025. The game uses the available per-capita and sovereign-risk evidence for a simplified eligibility tier; missing data fails closed.
- **World Bank IBRD:** keep the existing World Bank engine. Pricing varies with funding reference, pricing group and average maturity; it is not replaced with a hard-coded universal rate.
- **ADB OCR:** the published USD pool-based lending rate for 1 July–31 December 2026 is 6.40%; the flexible loan product has a separate contractual spread, funding-cost margin and maturity premium. The game uses 6.40% as a reference base before modeled country-risk and maturity overlays, not as a permanent rate.
- **EU MFA, EIB, AfDB, IDB, EBRD, IsDB, AIIB, NDB and CDB:** their pricing is represented as programme funding-cost estimates plus country-risk and maturity overlays. The EU is a regional macro-financial assistance programme, not a commercial bank. The game must not claim these modeled rates are official live quotes.

An application cannot choose a rate below the calculated programme funding/risk floor. The offer displays its rate basis and the evidence used. Facility ceilings, eligibility, terms and fees remain programme-specific.

## 5. Currency and settlement

- Every country's currency is resolved by the existing Forex registry.
- FX conversions use simulation rates; official/reference rates are read-only comparisons.
- Missing simulation FX rejects a settlement rather than guessing a conversion.
- USD is the ordinary cross-border settlement currency.
- A mutually accepted bilateral currency agreement is required before a trade or loan uses an alternative local-currency settlement route.
- No local currency is minted by a bank account conversion. Existing Treasury cash must fund transfers.
- Sanctions, transfer holds, correspondent limits, FX fees and audit records remain in the Government Banking clearing path.

## 6. Scenario used for deterministic regression

The country-to-country regression fixture has three test profiles, not real-world country balance sheets: Bangladesh Treasury USD 1,000; Nigeria Treasury USD 500; a test request for USD 100. The fixture makes Nigeria the lender and Bangladesh the borrower.

Expected exact test sequence:
1. Bangladesh submits a USD 100 infrastructure request to Nigeria. Neither Treasury changes.
2. Nigeria issues a 5.00% five-year offer. Neither Treasury changes.
3. Bangladesh explicitly accepts. Nigeria Treasury becomes USD 400; Bangladesh Treasury becomes USD 1,100; Bangladesh public debt increases by USD 100.
4. The same request cannot be accepted a second time.

These are intentionally small deterministic test amounts. They demonstrate ledger direction and idempotency; they are **not** a live game scenario, current country GDP figures, or a forecast.

## 7. Validation gates and remaining work

Required checks:
- Exactly 197 canonical central-bank and domestic-bank country identities; no extra territory actors.
- No invented opening commercial-bank balance sheets.
- Finance two-sided posting, reserve floor, request/offer/acceptance and repayment.
- Same request/transaction IDs do not post twice.
- Interest, grace period, arrears, default and reconciliation failure paths.
- Player borrower/lender requires explicit action; NPC batches stay bounded.
- Finance Runtime, Government Banking, Finance UI and browser navigation checks.
- Browser E2E and daily clock remain required non-Android checks.

**Implemented in this increment:** bilateral sovereign request/inbox/offer/reject/counter/accept/disbursement/repayment path; two-country Finance posting with idempotency; contract interest accrual and bounded NPC review/servicing; modeled domestic bank counterpart directory for all 197 countries; risk-based bilateral pricing and programme-specific institution pricing overlays.

**Not complete and not to be labelled complete:** commercial banks' actual deposit books, citizen and company retail accounts, bank capital adequacy, NPL resolution, interbank money market, payment-system liquidity beyond existing sovereign/cross-border clearing, and domestic commercial loan origination/repayment. These require an authoritative household/company cash and deposit ownership model, which is not presently established. The new directory leaves those balances unavailable instead of fabricating them.

## 10. Country lending education and player-only negotiation

The International Banking workspace exposes a country policy profile for each country in the canonical roster. It displays sourced or live-game evidence for GDP, public debt, debt-to-GDP, inflation, growth, reserves, fiscal/trade position, currency and confidence. Missing or non-comparable values remain unavailable. Each profile explains when to borrow, when to avoid new debt, when a country can safely lend, when it should protect liquidity, its modeled borrowing/lending ceilings, a suggested maturity and indicative rate guidance.

Bilateral loan assessment continues to use the shared Government Banking and Finance authorities. It does not invent opening commercial-bank deposits, capital, non-performing loans or outstanding loan books. Those values remain unavailable until an authoritative game event establishes them.

Domestic bank guidance displays the modeled policy, deposit, prime, SME and household lending rates, plus a target modeled net-interest spread of 3–5 percentage points. This is an OMEGA gameplay calibration target, not a universal real-world banking rule or live bank quote. A thin spread warns about insufficient margin; an excessively wide spread warns about borrower affordability, credit demand and default risk.

NPC-country bilateral quotes are deterministic and bounded to 3–7% annually. NPC counterparties do not enter player-style multi-round negotiations: an NPC borrower accepts or rejects a valid player-country lender offer; an NPC lender may accept or counter a player-country borrower proposal. Only the active player country can submit a counter-offer. Player proposals can use 2–18%, but an NPC lender can only accept or counter within its own 3–7% band. Amount, maturity, grace period, liquidity and credit checks are revalidated before Finance posting. A counter-offer never moves Treasury cash or public debt; the borrower must explicitly accept the final terms.

The Finance workspace places visible shortcuts to the country-loan and institutional application forms, refreshes the incoming/offers/contracts lists after submissions, and includes a country-selectable policy adviser. These controls use the existing bilateral Finance posting and idempotency path; no parallel bank or Treasury ledger is introduced.
