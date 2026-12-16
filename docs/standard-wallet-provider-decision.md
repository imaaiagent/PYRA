# Standard gas wallet provider decision checkpoint

## Scope
Retain existing MetaMask session login, shared router/vault, owner-signed spending policy, dedicated gas-only EOA and existing Railway workers. Research agents need no hosted key. Do not create wallets automatically at registration. Do not use a user wallet private key, general-purpose digest signing permission, or subsidized network fees. No paid subscription or new provider is approved here.

## Candidate comparison (official pricing checked 2026-12-16)
- Privy: candidate for a small sign-only pilot; public Developer pricing advertises up to 500 MAU and 50,000 monthly signatures, Core $299/month, Scale $499/month. Confirm whether server wallets using existing independent authentication qualify, volume/overage billing, policy availability and effective spend limits before any commitment. https://www.privy.io/pricing
- Turnkey: PAYG includes up to 1,000 wallets and 25 signatures/month then $0.10/signature; Pro minimum $99/month and $0.05/signature. Separate broadcast charges apply when using its managed transaction service. https://www.turnkey.com/pricing
- Google Cloud HSM: existing adapter remains disabled and available for review; per-key cost differs by algorithm, region and tier. https://cloud.google.com/kms/pricing

## Before onboarding a provider
Confirm support for exact raw type-2 sign-only transactions on chain 4663, provider-side restriction to pinned router and settle calldata, no value transfers, no unreviewed signing/export or policy mutation by runtime credentials, owner recovery/withdrawal design, immutable provider identity and isolated provisioning authority. Provider fees must remain separate from network gas; establish an approved cost cap. Existing KMS registry is ring-specific and must not be populated with invented identifiers. A provider-specific schema/identity migration and sandbox proof are required if choosing another provider.

## Implementation
The provider-neutral response verifier reruns the full standard envelope authorization and validates exact serialized unsigned bytes, chain, recovered EOA, gas cap and nonce. Tests reject altered destination, calldata, gas, value, network, access list, nonce, wrong signer and invalid authorization. This is an offline response boundary only, not a hosted signer integration or proof of a live fee bound. No wallet created, no new cloud/Railway resource, no account credentials, no broadcast. Existing production payment worker remains paused.
