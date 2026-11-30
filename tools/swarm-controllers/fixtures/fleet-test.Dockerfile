FROM node:22-bookworm-slim
WORKDIR /workspace
COPY packages packages
COPY integrations integrations
COPY workers workers
COPY infra/postgres/v2 infra/postgres/v2
COPY infra/postgres/traffic infra/postgres/traffic
COPY tools/autoscaler tools/autoscaler
COPY tools/swarm-controllers tools/swarm-controllers
RUN set -eu; for worker in canonical-normalizer canonical-ledger-writer ingress-telemetry-writer traffic-source-writer journey-processor funnel-processor kpi-projector source-connector; do \
    cd /workspace/workers/$worker; npm ci --ignore-scripts --no-audit --no-fund; \
    done; npm cache clean --force
USER node
CMD ["node", "--test", "tools/swarm-controllers/fleet.test.mjs"]
