# Banking Apply browser-crash investigation and fix

Date: 2026-12-18
Repository: Sabab-tech/world-map-strategy-
Affected runtime: `omega_government_banking_runtime_v1.js`

## Finding

The banking loan-policy system was present; missing policy configuration was not the primary cause of the Apply freeze.

The institutional application path already checked the active player-country boundary, institution/programme, amount, term, grace period, funding/risk rate floor, debt and GDP comparability, data confidence, debt-to-GDP, inflation, sovereign risk, institution exposure and available facility. An application is not a disbursement: an approved offer remains pending until the player accepts it, at which point the Finance Treasury and national-debt authority are updated.

The browser failure was caused by unrelated, unbounded UI and reconciliation work being attached to single-country events:

1. Every banking form submit ended with a complete `refreshPanel()`. That method recalculated or copied the 197-country donor/stability ranking and rebuilt the national central-bank rows even while their directory was closed.
2. Every `OMEGA_FINANCE_STATE_UPDATED` event called `revalueOrReconcileAll()`, scanning all country profiles even though the Finance event contains the changed `countryCode`. Finance emits these events as country records advance, multiplying unnecessary scans.
3. These operations ran on the browser main thread immediately after Apply/accept/repayment actions, so a valid decision could be followed by a large render and appear unresponsive or crash.

## Fix applied

- Reconcile only the already-materialized account book for the country named in the Finance event. Do not create or traverse unrelated country account books.
- On committed turns, reconcile the active player's materialized account book; country-specific Finance events reconcile other affected books.
- Coalesce panel refreshes to one animation frame.
- Render donor/stability rankings only when their collapsed directory is opened, and keep a data-revision checkpoint so the same ranking is not rebuilt after unrelated Apply actions.
- Render central-bank, domestic-bank and economic-board rows only when their directories are open; skip rebuilding them while their data revision is unchanged.
- Skip player-panel refreshes for Finance changes belonging to unrelated NPC countries.
- Keep existing policy thresholds, application decision flow, request IDs, routing, ledgers, Treasury authority, bilateral-loan behaviour and saved banking state intact.

## Policy and eligibility: why an application may still be rejected

The policy system is not a single toggle. Country loan guidance derives from live/reference macro data, comparable debt/GDP evidence, risk score, inflation and available Treasury liquidity. The institutional credit gate rejects when GDP is unavailable, public debt and GDP cannot be compared on a valid basis, evidence is too weak, debt/inflation/risk exceeds a facility guardrail, or the requested amount exceeds the computed country, transaction, debt-headroom or institution-capacity limit. Incomplete evidence should produce a visible rejection reason, not a browser freeze.

Trade policy defaults in `government_banking_rules_v1.json` are separate from sovereign loan eligibility rules in `institutionAssessment()` and `getCountryLoanPolicy()`.

## Verification

Regression coverage added for country-scoped Finance-event reconciliation, lazy loading with data-revision checkpoints, and the shared browser performance contract that confirms banking settlement continues without a global reconciliation scan. The mine-to-Treasury browser test's intended 240-second runtime-readiness timeout is passed in Playwright's options position, avoiding an unintended 30-second default timeout. Run the Government Banking and Finance test suites in CI. Android tests are intentionally not part of this verification scope.
