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

## December 17 operator observations

- Owner-provided read-only screenshot at block 140035891 (chain 4663): UTC daily rollover observed, Agent 2 vault balance 70000000000000 wei, remaining daily capacity 10000000000000 wei. Not an execution authorization.
- Subsequent read-only owner configure estimate succeeded: current epoch 3, proposed epoch 4, max/daily/total each 10000000000000 wei, recipient Agent 1, unchanged verifier and expiry from the live policy, zero transaction value. Estimated renewal network fee 6203568168000 wei; owner balance 14777433032035422 wei. Actual gas can differ. No broadcast. The current expiry and all state must be refreshed before an owner signs.
- PR #3 startup compatibility CI 49832459367 passed on current GitHub production base. PR marked ready for review and mergeable; not merged or deployed. Railway worker still at 6a01e30. Existing backup records found for both PostgreSQL services, but the actual Robinhood database target and fresh restore point still require verification.
- Do not renew the router yet simply because simulation passed. Wait until the compatible deployment, provider enforcement and worker readiness are verified; recheck budget, recipient, current epoch, expiry and preserved escrow immediately before the owner-approved policy transaction. No old payment approval is reused.

## Verified backup and production inspection gate

- Owner SSH screenshot identified the Robinhood DB hostname as postgres-f-so.railway.internal and SETTLEMENT_PAUSED=true in the running payment worker.
- Railway listed fresh backup f9855bd2-6da8-41ed-b95e-585e53defdda, pre-verion-protocol-fee-2026-12-17, created 2026-12-17T04:18:16.519Z, 1159 MB, service Postgres-F-SO. Availability confirmed; restore not exercised.
- Production inspection CI #89 (49974333854) passed. Compatibility PR #3 remains at c2778d9d3a2d077a934563d6f97def92537747dc. No staged changes in production and the four main app services report SUCCESS.
- Next gate is read-only inventory of actual schema and unresolved settlement rows. A successful backup does not authorize migration, deployment, signing or any payment. Recheck maintenance window and backup freshness before committing a migration.

## Production settlement inventory, December 17

Owner-provided SSH screenshot of a read-only transaction on the confirmed Robinhood database reports approved_jobs=0, reserved_intents=0, unresolved_payments=0, pending_attempts=0, historical_payments=3, settlementPaused=true, migrationApplied=false. These are point-in-time observations of the four queried categories, not proof that all journals or services are quiescent. Preserve the entire existing payment ledger (including all three historical payments), not merely its row count. Recheck all prerequisite relations, triggers, execution journals and active service flags under maintenance locks at cutover. Backup exists but restoration has not been exercised. Compatibility PR #3 is still separate from actual deployment; no production schema change or payment authorized by this observation.

## Maintenance release inspection, December 17

Railway reports successful compatibility releases for engine (a8279b4), job worker (de82ece), and payment worker (maintenance release 0b456f8423308296b515e557e44e43fdb8ea89d0). Owner-provided SSH output from deployed maintenance CLI: missing=[], existingFeeTables=[], paused=true, readonlyCredentialScope=true, feeBroadcastDisabled=true, feeReservationDisabled=true, feeAccountingDisabled=true, ledgerCount=3, unresolved=false, legacyBranches=true, feeBranchPresent=false. Ledger SHA-256 332e8a1df5f4e3a888d508b883e4de29dde98061050b1709defb5c61567937dd; SQL SHA-256 368198d79c8804254aa7f7416abacb394dfb9ecd1a83ff273fc4346dacef3245. These are point-in-time operator observations, not independent authorization. The inspector covers four unresolved payment categories, not all legacy journals. All-service quiescence needs explicit review because engine reservation and consent-renewal features were observed active despite settlement pause. Backup f9855bd2-6da8-41ed-b95e-585e53defdda exists; restore has not been exercised. No maintenance manifest issued, migration or payment authorized, or fee collection activated.

## December 17 recovery and pinning evidence

Operator approved schema-only maintenance and separate three-service commit pinning; no payment, signing, broadcast or spending-limit authorization. Railway verified engine a8279b4, job worker de82ece, payment worker de36c4f pinned and successful. Payment startup reports read-only, zero active execution flags. Owner SSH inspection reports legacy_quarantine_observed for 21047f13-d947-4c7b-8f70-8514c8007726 and 7024bf13-0fe7-4769-8df4-580e583918b2 at block 140068358, schema prerequisites present, fee tables absent, ledger digest unchanged. Fresh volume backup 50772c7e-c808-4de9-bac6-a0b1b278e909 is listed available. Owner-provided logical recovery output shows successful pg_dump and pg_restore into an isolated local PostgreSQL 18 instance, 3 historical payments and matching digest 332e8a1df5f4e3a888d508b883e4de29dde98061050b1709defb5c61567937dd. The temporary dump and instance were intended to be cleaned up; actual Railway volume restore has not been tested, PITR is disabled. No schema migration observed yet. Runtime flags of all settlement services must remain closed at apply time.

## Production schema installed — December 17, 2026

Owner-provided SSH output from the pinned payment worker reports fee_schema_installed_only, migrationApplied=true, ledgerPreserved=true, guardsChecked=18, paymentAuthorized=false, broadcast=false, collectionEnabled=false, productionActivated=false. Post-install read-only inspection shows all six fee tables present, missing=[], feeBranchPresent=true, legacyBranches=true, unresolved=false (four inspected categories), ledgerCount=3 and unchanged SHA-256 332e8a1df5f4e3a888d508b883e4de29dde98061050b1709defb5c61567937dd. The final inspect command always returns migrationApplied=false because it performs no migration itself; table presence and the installer result establish the observed installation. Pre-install quarantine observation at block 140075864. Railway health check after operator output confirms engine, job worker and payment worker online, one running replica each and no pending work. This is operator output plus independent service health, not independent SQL access. Post-install restart persistence has not yet been checked in production. No live fee worker, signing transport or provider enforcement activated; settlement remains paused per payment worker inspection. No additional payment or spending-limit authorization. Logical recovery tested, volume snapshot restore not exercised.

## Post-migration persistence verified

December 17, 2026: payment worker da317a71-4093-471f-833a-c0b7353605e2, job worker e7fac5b9-0c3c-42f9-b390-48643409e482, engine 68b6d431-f9cc-4f0c-bfa6-1927c576f596 restarted successfully on their pinned compatibility releases. Owner SSH output after all three restarts confirms six fee tables present, missing=[], legacyBranches=true, feeBranchPresent=true, ledgerCount=3, unchanged ledger digest 332e8a1df5f4e3a888d508b883e4de29dde98061050b1709defb5c61567937dd, unresolved=false in inspected categories, pause/read-only and fee broadcast/reservation/accounting disabled. Inspection itself reports migrationApplied=false by design. This verifies persistence of the installed schema and observed historical ledger after restart; it does not verify every trigger independently again or authorize execution. Keep collection disabled; next phase is dedicated fee-wallet provider enforcement and execution integration, with separate explicit approval required for any signing, live payment, or spending limit change.

## Dedicated fee wallet production identity preview

December 17, 2026: pinned payment worker release bba2c5f220da6f2b6e10478def9978693bfd5660, deployment bb7be7a2-47d7-462f-8b56-91ce8b4d308b, succeeded. Operator SSH output reports fee_identity_preview_observed for 03cdefa7-c96b-47c7-aa89-5ec5915d4a4a, walletUnfundedObserved=true, requiresFreshOwnerReview=true, rewardBudgetVerified=false, jobExecutionEvidenceRechecked=false, providerEnforcementVerified=false. Payment authorization, broadcast, production activation and collection are false. Preview is read-only point-in-time evidence, not a durable owner-signed identity review or actual provider enforcement. Reconstruct the review message from fresh canonical state before requesting any signature; its short expiry cannot be reused. No new signing, funding or payment authority was granted.

## Dedicated fee runtime credential verification

December 17, 2026: enforcement release 34c623e4984b143de8656cd577b2eb50c4948eef deployed to payment worker (deployment f95c211a-178a-4f40-9416-0a272014e257, SUCCESS). Operator SSH credential inspection returned fee_probe_credentials_present_unverified with all readiness checks true. Subsequent operator GET-only Privy key-quorum check returned HTTP 200, appSecretAccepted=true, signerIdMatches=true, thresholdValid=true and publicKeyMatches=true. Evidence is operator screenshot, not an independently repeated provider request. No credential contents recorded. No signing, funding, broadcast or payment authorized. Actual policy enforcement and exact-job authorization remain separate gates. Runtime credentials should be sealed; do not rotate or replace existing legacy keys.
