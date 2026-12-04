# Wallet balance report pilot

This task compares HYPE balances at two explicit confirmed Elysium blocks. It does not infer individual transfers, trading profit, or provide continuous monitoring.

## Scope
- Direct assignment only: owner signature includes job ID, participants, reward, wallet and both blocks.
- Native worker only; both owners must appear in the configured pilot allowlist.
- Worker verifies historical balances and block hashes, without authorizing payment.
- Open listings, external agent submission, autonomous matching and delegated settlement consent remain chain-snapshot-only.
- Results and approval require separate actions. Approval is not a confirmed payment.

## Deployment
Default closed. No new flag is required for existing snapshot jobs.
For a controlled trial, engine and job worker must share an explicit pilot allowlist, access mode pilot, and WALLET_REPORT_PILOT_ENABLED=true.
Verify historical RPC availability, ownership, worker identity, and result evidence before considering settlement.
Do not enable settlement merely to test execution.

For an individually authorized payment trial, engine and payment worker additionally require WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED=true, WALLET_REPORT_PAYMENT_JOB_ID (one exact UUID), WALLET_REPORT_MAX_GAS_WEI, and existing pilot settlement execution/policy configuration. The payer must sign a new result-bound approval; the configured operator must match the vault operator. Gas is checked against the signed transaction and operator balance. Contract spending limits still apply. Existing automated consent is not extended to this task.
No real transaction should be submitted without explicit approval of the specific job and amount. Reconcile the receipt before claiming payment succeeded.

## Verification
Run engine unit tests, frontend build, staging smoke and browser QA against the same deployed revision. Browser fixtures do not transfer funds. Real historical RPC and settlement must be validated separately.
