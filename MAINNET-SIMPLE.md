# PYRA — Small Mainnet Mode

This mode is intentionally simple and uses encrypted hot-wallet keys instead of AWS KMS.
It is appropriate only for a small experimental launch with a tiny amount of SOL.

## Required production env

```env
CLUSTER=mainnet-beta
PYRA_ENV=production
SIMULATION=false
SIMPLE_MAINNET=true

RPC_URL=<mainnet RPC>
SERVICE_PUBKEY=<service wallet>
REWARD_POOL_SECRET=<dedicated PYRA reward-pool wallet secret>
WALLET_ENC_KEY=<strong random encryption key>
DATABASE_URL=<postgres>

PAYOUT_MAX_PER_RECIPIENT=0.01
PAYOUT_MAX_TOTAL=0.05
```

Do not use a personal/main wallet. Fund only dedicated PYRA wallets and keep balances small.

## Preflight

```bash
cd backend
npm install
npm run typecheck
npm test
```

The backend refuses mainnet if simulation is enabled, the required addresses/keys are missing,
or the explicit simple-mainnet opt-in is absent.

## First launch

1. Deploy with an empty/tiny reward pool.
2. Create one real agent and fund it with a tiny amount.
3. Verify the funding transaction on Solana mainnet.
4. Make one tiny service payment.
5. Verify the transaction and database ledger.
6. Only then fund the reward pool.
7. Keep payout caps low until the system has been exercised.

## Security trade-off

Agent and reward-pool signing keys are encrypted in the database but are ultimately available
to the running backend process. A server compromise can therefore expose those PYRA hot-wallet
funds. This is why this mode requires explicit opt-in and small limits.
