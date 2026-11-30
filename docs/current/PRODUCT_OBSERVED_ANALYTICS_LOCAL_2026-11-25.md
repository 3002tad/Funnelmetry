# Observed product analytics — local change

The product page previously disabled its detail query and replaced the entire
price/interest panel with a static empty state for `observed`. The explorer also
returned variants only for synthetic datasets.

Observed variants now come from canonical product-view events in the selected
source/time window. Daily view counts retain the API's exact half-open window,
including partial UTC days. An optional bound `product_id` filter supports
interest for products whose events lack a variant ID. Refresh reloads both panels.

Current reference prices use the existing CDC price resolver, gated by
`DASHBOARD_ENABLE_CDC_REFERENCE_OFFER`. Both CDC quality leases and required
table coverage must pass; leases are rechecked after the snapshot closes.
Unsupported shapes, missing projections, deleted products/variants and changed
leases do not expose amounts. Amounts retain the resolver's major currency units.
Regions/currencies are displayed separately, without conversion or aggregation.

Current prices are not inserted into historical price series. Observed price
history remains unavailable; synthetic effective-dated history is unchanged.
No source contract, database migration, metadata publication or deployment change.

Validation: API suite 229 passed, 6 existing database-dependent skips; production
web build passed. Local Playwright with fixture API verified observed prices,
interest, revoked-price hiding, product interest without a variant, and desktop /
mobile layouts with no JavaScript errors. These checks do not verify live CDC
leases or live product availability. Evidence is in `D:/KLTN/.tooling/products-*`.

Local only. GitHub push and VPS deployment still require the user's approval.
