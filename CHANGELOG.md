# @portal-hq/server

## 0.1.1

### Patch Changes

- [#8](https://github.com/portal-hq/portal-node-sdk/pull/8) [`2119778`](https://github.com/portal-hq/portal-node-sdk/commit/2119778019c1bad95f937c080acb884d6cc95bb3) Thanks [@portal-release-bot](https://github.com/portal-release-bot)! - Custodian API: `getClient` and `listClients` responses now type the wallet's Bitcoin SegWit addresses at `metadata.namespaces.bip122.bitcoin.p2wpkh.mainnet` and `.testnet`.

- [#7](https://github.com/portal-hq/portal-node-sdk/pull/7) [`542a8d8`](https://github.com/portal-hq/portal-node-sdk/commit/542a8d84af7999a4cd70fae7a5514464eb372cc0) Thanks [@FelMat01](https://github.com/FelMat01)! - `getTokenDelegations` now requires `delegateAddress` when `chain` is an EVM chain, where the API rejects calls without it.

## 0.1.0

### Minor Changes

- [#1](https://github.com/portal-hq/portal-node-sdk/pull/1) [`1fe584e`](https://github.com/portal-hq/portal-node-sdk/commit/1fe584ea420d4e36d40d5c8b8e3c52551eaffdd2) Thanks [@FelMat01](https://github.com/FelMat01)! - First release: `@portal-hq/server/custodian-api` with `createCustodianApiClient` and every Custodian API operation with typed requests and responses, plus `PortalApiError`, retries for reads (`maxRetries`), per-attempt timeouts and a guard against running in a browser.
