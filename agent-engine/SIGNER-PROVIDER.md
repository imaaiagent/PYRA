# Restricted signer provisioning: Google Cloud KMS (Cloud HSM)

This adapter is a candidate, not a deployed signer. It is not wired to a route, worker, or public registration. No live keys were created by this change.

- Select a dedicated GCP project and HSM-capable key ring; do not silently change the ring once bindings exist.
- Provisioner identity: grant only cloudkms.cryptoKeys.create, cloudkms.cryptoKeys.get, cloudkms.cryptoKeyVersions.get and cloudkms.cryptoKeyVersions.viewPublicKey in the dedicated scope. No sign, import, destroy, IAM administration or key rotation permissions.
- Supply short-lived OAuth tokens through a reviewed workload identity integration. Do not add long-lived service account JSON or user private keys to VERION.
- The deterministic key name is derived from the full request ID (chain, vault, owner, agent). Retry uses that name; conflict is resolved by reading the existing resource. Verify purpose, HSM protection, algorithm, binding labels, version 1, enabled state and public key CRC32C before deriving the EVM address.
- Registry stores public address, opaque key reference, owner-signed key ring, and full key version resource. Never treat a provisioning result as signing readiness or authorization.
- If a request expires or ownership changes during the cloud operation, the cloud key may exist without a committed binding. Do not fund or sign with such a key; reconcile and review it separately. Google key storage may incur charges.
- Before activation: real sandbox integration test, IAM review, account/ring binding persistence, per-agent limits and rate limits, separate narrowly scoped signing identity, signing policy enforcement and revocation design. Do not enable payment flags.

References: https://docs.cloud.google.com/kms/docs/reference/rest/v1/projects.locations.keyRings.cryptoKeys/create and https://docs.cloud.google.com/kms/docs/reference/rest/v1/projects.locations.keyRings.cryptoKeys.cryptoKeyVersions/getPublicKey

## Offline signature assembly

`isolated-signature.mjs` implements strict DER parsing, low-s normalization, recovery of the bound operator address and EIP-1559 payment-envelope validation. Tests use ephemeral local keys and compare signed bytes against ethers. No Cloud KMS asymmetricSign call, signer credential, worker wiring, broadcast or production release is provided. Expected transaction fields must be sourced from locked, freshly revalidated settlement state; this helper is not an authorization or accounting boundary. Production integration still requires independent signer IAM review, live sandbox tests, durable per-key resource identity, revocation and nonce handling, and verification of complete rollup gas costs.

## KMS signing protocol (offline)

`gcp-signing-envelope.mjs` builds a KMS request from the validated Ethereum Keccak-256 digest and verifies the returned resource name, HSM protection, digest verification flag, signature CRC32C and recovered operator. Google documents ECDSA support for other digest algorithms of the same length. The REST field is named sha256; do not hash the Ethereum digest again. The registry now persists the full key version resource; production callers must load it from trusted locked state, never synthesize it from a mutable environment variable. This helper deliberately requires a pinned full resource and has no transport, credentials, authorization, persistence or broadcast. Tests emulate responses with ephemeral local keys only. See https://docs.cloud.google.com/kms/docs/create-validate-signatures#ecdsa_support_for_other_hash_algorithms and https://docs.cloud.google.com/kms/docs/reference/rest/v1/projects.locations.keyRings.cryptoKeys.cryptoKeyVersions/asymmetricSign .

## Persistent signer identity

Set SIGNER_PROVISIONING_KEY_RING only in an explicitly approved pilot configuration. The owner request signs the full ring, and the adapter must match it before cloud calls. The stored resource must match that ring and the deterministic request ID. Existing unpinned rows are deliberately unusable and are not backfilled from environment variables. The migration is additive and repeatable; a database trigger rejects identity changes. A future reviewed recovery process is needed for legacy rows and orphan cloud resources. No live database migration, key creation, signing or payment release is performed by this change.

`readBoundSigner` is a read-only restricted-pilot lookup. It requires the stored full resource, matching current configured ring, and a canonical on-chain snapshot of owner and operator. It returns no consent signature, credential or signing authority, and deliberately does not connect to the payment worker. A caller must revalidate state at execution time and independently enforce consent, job eligibility, nonce, budget and gas limits. A positive lookup does not verify live KMS key availability or IAM readiness.

## Operator payment isolation diagnostics

`inspectBoundSignerIsolation` verifies the stored signer and on-chain binding before checking unresolved server intents and local wallet attempts for the same operator across all payers, including expired local reservations with unresolved attempts. It separately checks latest and pending account nonce. It exposes only coarse diagnostic statuses, never another agent's job IDs. A clean result means no known conflict at the time of inspection, not proof of exclusive operator ownership, live signer readiness, or authorization. The helper is not wired to the payment worker. Future execution must repeat checks under the shared global and operator locks, enforce current policy and budgets, account for legacy operator configurations, and preserve recovery of already persisted payments. No signing or broadcast is introduced.

## Fresh payment staging enforcement

The existing server, native exact-job and fresh local preparation paths now apply `assertFreshOperatorPayment` while holding their shared settlement and operator transaction locks. They reject unresolved payments for the operator (including prepared server intents), cross-agent conflicts, conflicts with already-provisioned registry entries, and a pending or inconsistent chain nonce. Historical nonces cannot force a skipped nonce. Existing signed intent returns and receipt reconciliation are not new staging; their recovery paths remain unchanged. This is intentionally conservative: one unresolved payment blocks new staging for that operator. It is not full cloud execution isolation, does not enumerate every on-chain agent or legacy key, and does not prevent out-of-band transactions. Provisioning/rotation and future cloud execution still require coordinated locks, IAM review and fresh authorization. No flags or production deployment changed.

## Real cloud read-only preflight (operator-run)

The standalone diagnostic can check an existing dedicated ring and inspect a fixed permission set using a short-lived token from a reviewed provisioner identity. It never creates keys, modifies IAM, signs, or broadcasts. Run locally from a trusted checkout using a separately configured least-privilege identity, not a personal administrator or production wallet credential:

```sh
gcloud auth application-default print-access-token | node agent-engine/gcp-cloud-preflight-cli.mjs projects/PROJECT_ID/locations/LOCATION/keyRings/RING
```

Do not paste tokens into chat, Railway, command arguments, or logs. The token is passed over stdin. The CLI's successful status means only that the requested permissions were observed at the ring, not a complete IAM audit. Child key grants, conditional policies, HSM availability, quota, billing, and workload identity still require independent review. The intended provisioner additionally needs cloudkms.keyRings.get for this diagnostic. No production auth mechanism or live signing transport is wired. Tests are mock HTTP only. See https://docs.cloud.google.com/kms/docs/reference/rest/v1/projects.locations.keyRings/testIamPermissions and https://docs.cloud.google.com/kms/docs/reference/rest/v1/projects.locations.keyRings/get .

See [Cloud sandbox setup](./GCP-SANDBOX-SETUP.md) for operator-run setup and the ring-scoped custom role. No cloud resources are automatically created.
