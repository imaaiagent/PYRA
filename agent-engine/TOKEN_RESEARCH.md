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

## Pool research foundation
The v2_pool_report executor is a separate, read-only adapter for standard V2-compatible constant-product pairs. A trusted factory list must be supplied by the caller; it is empty by default and never comes from the job payload. The factory must map the token pair to the requested pool, and pool identity, token order, and contract code are checked at the same confirmed block. The report contains both raw reserves and observed balances, token decimals, and a reduced exact rational spot quote (quote units per token). A zero reserve or a reserve/balance mismatch suppresses the quote. This is not an executable swap quote, USD price, TWAP, aggregate TVL, volume, or manipulation-resistant oracle. No Elysium factory has been approved or tested by this adapter yet. It is not admitted to the production queue or signed job API. Settlement is explicitly blocked. V3/concentrated liquidity needs a distinct adapter.

## V4 pool research foundation
Uses official Elysium PoolManager and StateView deployments (https://developers.uniswap.org/docs/protocols/v4/deployments). Montra documents using V4 (https://montra.exchange/docs/contracts/). The executor requires the full sorted PoolKey, recomputes its pool ID, checks the StateView manager, reads confirmed historical slot0 and active liquidity, and computes an exact decimal-adjusted spot ratio. Native HYPE uses 18 decimals. Zero active liquidity suppresses the quote. Active liquidity is not TVL, a swap quote, USD price, or proof of safe trading; hook effects are not modeled. No production admission or settlement. A separate read-only smoke checks raw state for a publicly listed MONTRA/USDC pool ID; that alone does not verify the full PoolKey, official Montra registry membership or the normalized price on mainnet.

## V4 token discovery
The read-only discovery module queries both indexed currency positions of canonical PoolManager Initialize logs in a caller-supplied confirmed block interval (maximum 2000 blocks, 250 per query). It reconstructs and hashes PoolKeys, rejects conflicting or reorged logs, and returns bounded candidates, never a claim of complete market coverage. Optional hook filters are candidate filters only, not registry membership proof. The mainnet smoke uses the public LOCKIN contract as a fixture, locates the earliest observed runtime code with a binary search (fixture-specific persistence assumption), checks the launch interval, re-reads discovery with a separate provider and verifies a complete pool report. A hook identified by a third-party indexer is compared for diagnostics only. The official Montra registry address and callable ABI have not yet been verified; no registry trust, public job admission, or settlement is enabled. Production discovery needs a trusted launch index or registry/Lens resolver to avoid requiring a historical block range.
