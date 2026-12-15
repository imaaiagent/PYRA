# Experimental owner-only ERC-4337 account and factory

The account implements the packed v0.8 validateUserOp ABI, owner ECDSA validation of the supplied EntryPoint digest, native self-prefund, and owner/EntryPoint execution. The factory uses CREATE2 with owner and agent ID. No platform admin or upgrade path. No paymaster. Session keys are intentionally NOT accepted.

The mock EntryPoint tests do not establish real EntryPoint compatibility, ERC-7562 validation compliance, full gas accounting, factory deployment through initCode, or live bundler support. Before any deployment: pin a reviewed EntryPoint and implementation, use actual upstream EntryPoint integration tests, evaluate audited account libraries, establish session execution and failure-cost accounting, verify bundler/provider fee coverage, and design owner-controlled recovery and migration. Existing Agent Vault ownership and Router V1 are unaffected. This code must not be deployed with user funds yet.
