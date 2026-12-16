# VERION protocol fee: production cutover gates

Status 2026-12-16: review only. No live signing, payment, funding, migration, or deployment authorized by this record.

## Verified deployment baseline

Railway project gracious-vibrancy, production, service nevocops-payment-worker. Connector reported successful deployment cd72eb60-9d9a-4f7f-849d-bf61c061404e from commit 6a01e302ded5a1589773316facaca7f031983e62 on nevocops-robinhood-migration. At review commit 0f57cc98ef08b8e8b17557921664a3f5b0b864d8, GitHub compare reported 86 commits ahead, zero behind, 50 files changed. Recheck live deployment and diff at release time. Do not deploy the entire review branch merely because CI is green.

CI #80 (49830223145) passed migration rehearsal, accounting DB and read-only route jobs. This is not live Privy enforcement or production migration evidence.

The deployed router-intents.sql rebuilds confirmed_job_payments without the optional fee branch; the review branch adds a conditional refresh_protocol_fee_payment_view() call. Installing fee accounting against the old baseline before a compatible startup release risks hiding fee payments after schema reinitialization. Treat that as a cutover blocker.

## Cutover sequence

1. Inspect the actual production schema, active execution flags and ledger view read-only; confirm no unresolved settlement activity and no partially installed fee tables. Confirm backup/restore capability. Never print secrets or database URL.
2. Review the exact deployment diff and prepare a compatible startup release on the existing Railway project. Preserve every legacy ledger branch, trigger and existing service configuration. Do not activate new worker/signing features as part of the migration.
3. Prove actual Privy policy enforcement with the separate unfunded fee wallet and dedicated runtime authorization key. Test sign-only invalid/non-executable synthetic envelopes only; verify expected policy-denial codes, not arbitrary HTTP errors. Do not fund the wallet or obtain a valid live voucher for this test. Separate explicit approval required for live provider signing requests. A matching JSON snapshot or isolated local signature does not prove this gate.
4. Recheck vault daily capacity after UTC rollover, then obtain owner-approved exact router policy renewal. Keep legacy escrow 5000000000000 wei unchanged. Do not automatically enlarge the limits.
5. Complete the production migration installer, trusted worker integration, exact fee quote, fail-closed hash persistence and recovery review. Before any migration, capture the existing confirmed ledger and verify its full multiset after migration under locks; confirm startup/restart compatibility. No schema commit until maintenance approval and verified backup.
6. Obtain fresh owner authorization for job 03cdefa7-c96b-47c7-aa89-5ec5915d4a4a, Agent 2 to Agent 1, worker reward 10000000000000 wei, extra fee 20000000000 wei, and explicit network fee and total caps. No older approval is valid. Fund only after validated estimate and explicit authorization.
7. Conduct one bounded pilot, reconcile canonical receipt and verify reward and treasury credit. Keep public release separate.

The immutable reservation has no automatic unlock or retry path. The review branch is not an executable production payment worker. Do not describe the pilot as live before every gate is satisfied.
