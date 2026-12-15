# Restricted signer provisioning: Google Cloud KMS (Cloud HSM)

This adapter is a candidate, not a deployed signer. It is not wired to a route, worker, or public registration. No live keys were created by this change.

- Select a dedicated GCP project and HSM-capable key ring; do not silently change the ring once bindings exist.
- Provisioner identity: grant only cloudkms.cryptoKeys.create, cloudkms.cryptoKeys.get, cloudkms.cryptoKeyVersions.get and cloudkms.cryptoKeyVersions.viewPublicKey in the dedicated scope. No sign, import, destroy, IAM administration or key rotation permissions.
- Supply short-lived OAuth tokens through a reviewed workload identity integration. Do not add long-lived service account JSON or user private keys to VERION.
- The deterministic key name is derived from the full request ID (chain, vault, owner, agent). Retry uses that name; conflict is resolved by reading the existing resource. Verify purpose, HSM protection, algorithm, binding labels, version 1, enabled state and public key CRC32C before deriving the EVM address.
- Registry stores public address and opaque key reference. Version 1 and the fixed ring are part of the reference convention. Never treat a provisioning result as signing readiness or authorization.
- If a request expires or ownership changes during the cloud operation, the cloud key may exist without a committed binding. Do not fund or sign with such a key; reconcile and review it separately. Google key storage may incur charges.
- Before activation: real sandbox integration test, IAM review, account/ring binding persistence, per-agent limits and rate limits, separate narrowly scoped signing identity, signing policy enforcement and revocation design. Do not enable payment flags.

References: https://docs.cloud.google.com/kms/docs/reference/rest/v1/projects.locations.keyRings.cryptoKeys/create and https://docs.cloud.google.com/kms/docs/reference/rest/v1/projects.locations.keyRings.cryptoKeys.cryptoKeyVersions/getPublicKey

## Offline signature assembly

`isolated-signature.mjs` implements strict DER parsing, low-s normalization, recovery of the bound operator address and EIP-1559 payment-envelope validation. Tests use ephemeral local keys and compare signed bytes against ethers. No Cloud KMS asymmetricSign call, signer credential, worker wiring, broadcast or production release is provided. Expected transaction fields must be sourced from locked, freshly revalidated settlement state; this helper is not an authorization or accounting boundary. Production integration still requires independent signer IAM review, live sandbox tests, durable per-key resource identity, revocation and nonce handling, and verification of complete rollup gas costs.
