# Changelog

## 0.3.0 - 2026-12-14

- `tensorustApiTools` adds `routeModel` and `checkGrounding` (Spend Router, router.tensorust.com), product
  `router`, key `TENSORUST_ROUTER_API_KEY` (routing and grounding run as a demo without it).

## 0.2.0 - 2026-12-14

- Install from JSR (`npx jsr add @tensorust/ai-sdk`, https://jsr.io/@tensorust/ai-sdk) or GitHub
  (`npm install github:Mattbusel/tensorust-ai-sdk`).

- `tensorustApiTools()`: AI SDK tools for the Tensorust paid APIs: `screenRestrictedParty`,
  `screenRestrictedPartiesBatch`, `restrictedPartyExposure` (https://feed.tensorust.com), `llmPrice`,
  `llmPriceChanges` (https://prices.tensorust.com), `uasAirspaceCheck` (https://uas.tensorust.com),
  `sbomVerifyReceipt`, `budgetCheck`, `scoutBefore` (https://sbom.tensorust.com/openapi.json). Keys per product
  from `keys` or `TENSORUST_<PRODUCT>_API_KEY` / `TENSORUST_API_KEY`; a refused key returns `{ error, status, getKey }`.

## 0.1.0

- `restrictedPartyScreen`, `modelPrices`, `estimateCost`, `tensorustTools()`.
