FROM node:22-bookworm-slim
WORKDIR /workspace
COPY packages/reconciliation-contract ./packages/reconciliation-contract
COPY packages/canonical-contract ./packages/canonical-contract
COPY workers/shared/postgres-config.mjs ./workers/shared/
COPY workers/canonical-ledger-writer/src/medusa-payment-authorization.js ./workers/canonical-ledger-writer/src/
COPY workers/reconciliation-worker/ ./workers/reconciliation-worker/
WORKDIR /workspace/workers/reconciliation-worker
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
USER node
CMD ["node", "src/medusa-daily.js"]
