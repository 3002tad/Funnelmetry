# Funnelmetry Streaming Pipeline

[Tiếng Việt](README.md) · **English**

[MIT License](LICENSE)

Funnelmetry helps analysts understand how people shop in an online store. It collects interactions such as searches and product views, groups them into shopping journeys, and shows how many shoppers reach each step of a funnel. Analysts can use those counts to see where shoppers tend to stop.

[Install and run the full pipeline](INSTALL.md) · [Run the frontend separately](QUICKSTART.md#english) · [Technology stack](TECH_STACK.md#english) · [System documentation](docs/current/README.md)

![Funnelmetry overview dashboard showing activity trends, popular products, and a breakdown of events](docs/images/dashboard-overview.png)

## Who uses Funnelmetry?

- **Data analysts** use the dashboard to explore traffic sources, follow shopping journeys, and compare funnel steps. For example, they can see how many shoppers who viewed a product went on to add an item to their cart during a selected period.
- **Operators** use the admin dashboard to monitor the flow of events. When a metric looks unusual, they can check for processing delays or data quality issues.

## How does store activity reach the dashboard?

1. **Collection.** A browser SDK records shopper interactions. A separate change data capture (CDC) pipeline reads changes from the Medusa database to keep product, price, inventory, and order-state data up to date.
2. **Processing.** Workers read events from Kafka, standardize them, and aggregate shopping journey steps into metrics.
3. **Reporting.** The dashboard retrieves the results through the API. Analysts can check the health of the underlying data source when interpreting a funnel. Medusa order-state data serves as a reference. See [capabilities and limitations](docs/current/CAPABILITIES.md) for guidance on interpreting metrics.

This repository contains the pipeline, API, dashboard, and their operating guides. Architecture decisions are recorded in [System Backbone](https://github.com/3002tad/System_Backbone).

## Getting started

| Goal | Documentation |
|---|---|
| Explore the technologies and their roles | [Funnelmetry technology stack](TECH_STACK.md#english) |
| Understand the current system | [System documentation](docs/current/README.md) |
| Deploy and test on Docker Swarm | [Deployment](docs/current/DEPLOYMENT.md) and [operations](docs/current/OPERATIONS.md) |
| Check supported features and limitations | [Current capabilities](docs/current/CAPABILITIES.md) |
| Find technical guides and historical records | [Documentation index](docs/README.md) |
| Understand the current Medusa reference CDC pipeline | [Medusa CDC guide](docs/current/MEDUSA_REFERENCE_CDC_CURRENT.md) |
| Locate a module and understand its responsibilities | [Architecture and ownership](docs/current/SYSTEM.md) |

The pipeline runs on Docker Swarm using the [Swarm launcher](runtime/swarm.mjs), [stack definitions](infra/), and a local `runtime/deploy.env` created from the [example configuration](runtime/deploy.env.example). Medusa CDC has its own stack and launcher. Keep local data and credentials out of Git. Before starting, review the [deployment guide](docs/current/DEPLOYMENT.md) and choose the appropriate procedure for a fresh demo or a migration of authoritative state under [DEC-125](https://github.com/3002tad/System_Backbone/blob/main/docs/governance/PIPELINE_PARALLEL_DEMO_AND_MIGRATION_RULES_V1.md).

The [technical index](docs/README.md) links to component guides. Dated reports and files under `docs/archive/` document earlier milestones. Check the current runbooks and deployment evidence when assessing implementation status or production readiness.
