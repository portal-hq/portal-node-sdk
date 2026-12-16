---
'@portal-hq/server': patch
---

`getTokenDelegations` now requires `delegateAddress` when `chain` is an EVM chain, where the API rejects calls without it.
