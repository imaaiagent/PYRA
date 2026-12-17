# VERION settlement: expiry incident and recovery gates

This review branch is not a production release. It neither enables execution nor grants permission to retry an expired reservation.

## Incident
The exact-job pilot committed its immutable identity and reservation records, but the user-driven handoff ran out of time before voucher issuance. The browser could not proceed. Treat the job as blocked until independently observed; do not infer absence of an attempted transaction from the UI.

## Incident observation — 2026-12-17, production payment-worker SSH

Operator-provided output from a read-only database/RPC diagnostic for job `03cdefa7-c96b-47c7-aa89-5ec5915d4a4a`:
- SETTLEMENT_PAUSED=true; jobs=1; protocol_fee_reservations=1; protocol_fee_wallet_reviews=1.
- protocol_fee_attempts=0; protocol_fee_hashes=0; protocol_fee_outcomes=0; router settled=false.
- Reservation was recorded with epoch 5 and deadline 1797500117. This is a point-in-time observation, not a recovery authorization or proof of absence of every other payment path.

### Concrete migration boundary
The reviewed `protocol-fee-execution-journal.sql` and `protocol-fee-wallet-reviews.sql` use job_id as a primary key and have immutable-row triggers. The attempt references the original reservation by job_id; the hash references the attempt. The existing overlap triggers block legacy payment paths and the job guard prevents status mutation without a canonical confirmed outcome. Do not remove or weaken these guards, copy the job into another UUID, modify the expired deadline, or delete the reservation to make a new one fit.

Recovery needs a generation-aware successor journal with unique (job_id, generation), an append-only retirement record referencing the original proof and voucher digests, job-level single-settlement and wallet-nonce protection, and freshly verified owner signatures. The active-generation selection must be shared by reservation, verifier, one-shot execution and accounting, with old readers/writers fenced off before deployment. Existing attempts and ambiguous dispatch always go to reconciliation, never to generation replacement. The observed old job is a candidate for this procedure only after a complete, fresh, sufficiently confirmed chain and DB review; any actual retirement or replacement needs explicit authorization. The existing production job remains unchanged and blocked.

## Read-only diagnostic
`node protocol-fee-expiry-observation.mjs` is an explicit CLI diagnostic for the existing payment-worker environment, pinned to the reviewed pilot target. It uses a read-only database transaction and canonical chain observations. It does not print credentials, signatures or signed packets. Missing data, conflicting legacy records, attempts, hashes, chain settlement or nonzero wallet nonce all block any inference of safe recovery. Even expired_reservation_no_attempt_observed is not permission to retry.

## Implemented in the review branch (isolated test only)
The coordination reducer enforces an immutable scope, ordered stages, deadline runway, one durable claim before each reservation, voucher issuance and dispatch effect, and a terminal no-retry/reconciliation classification. The isolated fixture coordinator selects actions by worker role, records claims before calling synthetic adapters, rejects insufficient runway, and never restarts ambiguous effects. Disposable PostgreSQL tests run concurrent role ticks through the complete synthetic sequence and verify no duplicate adapter invocations after crashes. The fixture does not transmit real authorization packages or encrypted vouchers and is not connected to production worker entry points. A dedicated append-only fixture payload table now demonstrates durable transfer of synthetic authorization and voucher tokens, bound to exact proof/voucher digests and restricted by worker role and current phase. No real signature or encrypted packet is accepted. The role checks in this test module are not a production authentication boundary: real integration requires independently authenticated worker identities and database grants, encryption/key management, an atomic intake/reservation handoff, and audited recovery transitions. The append-only test event store serializes writes under the common advisory lock and uses compare-and-set revisions plus event idempotency. Its SQL schema is guarded against non-test databases. Integration tests exercise competing writers and immutable history using disposable PostgreSQL. The reducer is not a source of payment authority: events must be verified by future role-specific adapters, and all returned authorization/broadcast/retry flags remain false. This is not a recovery migration for the existing reservation.

## Production design (not implemented)
1. Replace manual clipboard handoff with an authenticated backend submission that validates the exact owner-signed job, evidence, caps, epoch, wallet, and deadline. Never place signer credentials in browser or generic API service. Do not reserve while the verifier or payment worker is unavailable.
2. Introduce a durable state machine with generation-scoped, append-only authorization records and an outbox. Keep job-level uniqueness for final settlement and preserve the current attempt and transaction journals. Use a common lock and compare-and-set transitions. Encrypted voucher handoff stays between the separated roles; never log or return plaintext signatures.
3. Treat expiry as a terminal state for that generation. No automatic replay, signing, or broadcast. A recovery proposal requires canonical on-chain unsettled observation after expiry with sufficient finality, complete database inspection under the shared lock, no signing/broadcast attempt or ambiguity, and no competing path. If any attempt/hash exists or wallet nonce changed, reconcile instead; do not retry. A new authorization requires a separate owner approval and new proof/voucher digests. Never update or delete historic records. Establish generation isolation in every existing reader before changing uniqueness.
4. A single coordinated worker run should process verified reservations, issue an encrypted voucher, validate exact network fees and perform the one authorized attempt before expiry. All steps fail closed; never extend or bypass a signed deadline. Recovery and automatic execution remain separate, explicitly approved releases.
5. Accounting must independently confirm canonical receipts and exact events; UI distinguishes pending, expired, reconciliation required, confirmed, and failed. Display result and audit identifiers, not secrets. The UI is never an authority for payment success.

## Acceptance gates
- Disposable-database integration tests for migration compatibility, immutable histories, competing worker claims, duplicate/reordered delivery, crashes at each boundary, expiry before/after reservation, missing hash, ambiguous broadcast and reorgs.
- No real signer, credentials, network broadcast or production writes in CI.
- Verify both pinned worker baselines and actual schema, and keep other jobs paused.
- Explicit approval before any recovery mutation or new live payment.
