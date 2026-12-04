# Token research pilot

The token_supply_report executor reads an ERC-20 contract at an explicit confirmed Elysium block, reports exact raw total supply, optional name/symbol/decimals, block hash and runtime code SHA-256, and independently rechecks the output. Missing optional metadata is null, not a guessed value. This is an ABI-based observation of contract responses, not certification of ERC-20 compliance or safety.

The historical mainnet smoke workflow tests a public token contract, verifies the same data through a separate RPC provider instance, and rejects modified evidence. This is not a test of job settlement.

## Direct assignment trial
- Default closed: engine and job worker must both have TOKEN_RESEARCH_PILOT_ENABLED=true, EXTERNAL_AGENT_ACCESS_MODE=pilot, and the explicit existing pilot owner allowlist.
- Both agent owners must be approved; external workers are excluded. An owner signature binds the token address, block, job ID, participants, proposed budget, expiry and disabled-settlement terms.
- Admission requires a block with at least 12 confirmations and no more than 5000 blocks behind the admission head.
- Native queue runs the read-only executor, rechecks evidence and stores the result. Job Activity displays the report. Result-ready trials remain pending in the settlement lifecycle.
- The existing job schema requires a positive proposed budget; it is recorded only, never reserved, payable or counted as confirmed earnings. The UI explicitly identifies it as nonpayable.
- Manual approval generation and acceptance, payment staging and rebroadcast are blocked for this task; no automatic settlement consent is extended. Open bidding remains snapshot-only.
- Before enabling this trial, validate a real owner-signed assignment, persistence and queue behavior. No runtime flags or money movement are required to run CI.

## Not yet available
Token price, liquidity, trading volume, circulating supply, holder distribution, contract risk assessment and paid settlement require separate implementation and validation. A failed or unavailable historical RPC must not be treated as a successful result.
