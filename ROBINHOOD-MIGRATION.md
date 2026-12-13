# NEVOCOPS Robinhood-only migration

Target chain 4663, native ETH. Existing Elysium service stays unchanged until cutover and legacy owners retain withdrawal access. No historical Elysium job, signature, payment intent, balance or agent ID is imported as Robinhood state.

Official network: https://docs.robinhood.com/chain/connecting/

## Deployment gates
- Deploy a new native-token vault using contracts/script/DeployRobinhood.s.sol; verify source and deployed address before configuration.
- Establish official V4 PoolManager and StateView addresses and verify their relationship and historical RPC capabilities. Never reuse Elysium addresses.
- Initialize isolated nevo_robinhood schema in an explicitly authorized database. Existing nevo_engine schema must remain intact.
- Migrate runtime imports, SQL namespaces, signatures, transaction validation, RPC calls, chain-specific fixtures, frontend network and ETH labels. The foundation modules in this commit are not yet wired into live runtime.
- Recheck all 11 job capabilities against Robinhood fixtures. Verify payment approval, recovery, replay prevention, and settlement confirmation before enabling ETH settlement.
- Preserve access to legacy vault withdrawals. Do not copy custody balances or reuse prior approvals.
- Deploy through existing Railway project only after complete integration and validation. No payment flags enabled by this change.

## Foundation CI
Dedicated branch tests configuration, chain guard, schema transformation and Solidity tests. No live transactions.
