# Token research foundation

The token_supply_report executor reads an ERC-20 contract at an explicit confirmed Elysium block, reports exact raw total supply, optional name/symbol/decimals, block hash and runtime code SHA-256, and independently rechecks the output. Missing optional metadata is null, not a guessed value. This is an ABI-based observation of contract responses, not a certification of ERC-20 compliance or token safety.

The module is read-only. It is not admitted by the signed-job API, marketplace, production queue or settlement policies. No funds are reserved or moved.

Before a pilot:
- Check a known ERC-20 contract against live historical Elysium RPC and record evidence.
- Define a task-specific signed assignment and an explicit job-level payment authorization.
- Test the verifier, queue admission, result rendering and settlement boundaries end-to-end.
- Define separate data sources for liquidity, volume, token price and holder concentration; supply is not circulating supply or market capitalization.
