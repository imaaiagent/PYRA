# Archived settlement investigation and release boundary

This diagnostic is not a payment release. Keep settlement paused and both browser intake and generation worker disabled.

1. Create or reuse a Robinhood Chain MAINNET Alchemy application with archive access (chain ID 4663). Official reference: https://docs.robinhood.com/chain/connecting/
2. Set `VERION_ARCHIVE_RPC_URL` only on the existing payment worker, as a secret; do not send its value in chat, commits, logs or screenshots. Keep `ROBINHOOD_RPC_URL` unchanged.
3. Set `VERION_GENERATION_INCIDENT_ENABLED=true` and keep `VERION_GENERATION_WORKER_ENABLED=false`, `VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED=false`, `SETTLEMENT_PAUSED=true`, `PAYMENT_EXECUTION_ENABLED=false`, `SETTLEMENT_EXECUTION_ENABLED=false`. Optional `VERION_ARCHIVE_INCIDENT_BLOCK=140289894` pins the previously observed voucher issuance block; timestamp and successor block are checked.
4. Deploy only after the branch CI succeeds. Check the sanitized incident log: canonical chain and hash agreement, no attempts/hashes, expired voucher, historical reader archive, state identity, voucher simulation and both gas estimates. No raw key, signature, calldata or provider error body should appear.
5. An archive result is historical evidence only. Do not turn on native-estimate release, fresh intake or worker execution on the strength of this diagnostic.

The old pilot remains fenced. Production schema currently permits a single Generation 2 authorization, so another signature cannot be recorded safely without a new reviewed lifecycle migration. Do not delete the existing proposal, authorization or voucher, reset a nonce, or bypass the fence. Before a general release, replace per-job single-successor storage with append-only versioned authorizations, a database-enforced current-version fence, immutable attempts, and exactly-once receipt accounting. Require a fresh canonical no-attempt/no-hash/zero-nonce observation and fresh owner proof for a new authorization; any observed attempt or uncertain dispatch routes to reconciliation instead. Never issue an executable voucher before owner approval merely to obtain a gas estimate.
