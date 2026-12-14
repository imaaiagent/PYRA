# Robinhood vault deployment and release

The existing Elysium contract and database are not migrated or overwritten.

## Owner-operated deployment
Use Foundry and a dedicated funded Robinhood wallet. Never paste a private key into chat, logs or source control. Import the wallet into an encrypted Foundry keystore locally.

From contracts/:
```sh
cast chain-id --rpc-url https://rpc.mainnet.chain.robinhood.com
forge test
forge script script/DeployRobinhood.s.sol:DeployRobinhood --rpc-url https://rpc.mainnet.chain.robinhood.com --account robinhood-deployer
```
Review simulation and gas before repeating with --broadcast. Record the successful creation transaction, contract address and block. Verify source and runtime bytecode against the compiled VerionAgentVault artifact. No broadcast is performed by CI.

## Cutover requirements
- Set ROBINHOOD_VAULT_ADDRESS and ROBINHOOD_VAULT_DEPLOYMENT_BLOCK from verified receipt; set matching VITE_ variables for frontend.
- Explicit ROBINHOOD_DATABASE_URL required; apply schema using ROBINHOOD_SCHEMA_APPLY=true node robinhood-schema.mjs --apply. Preserve old schema.
- Verify chain, vault code, Uniswap V4 deployment, database schema, every capability and wallet signing domain.
- Leave ROBINHOOD_SETTLEMENT_RELEASE, PAYMENT_EXECUTION_ENABLED, SETTLEMENT_EXECUTION_ENABLED and automatic approval disabled until a separately authorized real pilot.
- Do not reuse Elysium agent IDs, approvals, operator authorization, or outstanding payment intents.
- Preserve old vault withdrawal instructions before public cutover.
