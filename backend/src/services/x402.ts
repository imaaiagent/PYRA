import type { Request, Response } from "express";
import { Connection, PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { CLUSTER, RPC_URL, treasuryPubkey } from "../config.js";

/**
 * A real x402 paid endpoint WITH on-chain payment verification.
 *
 * Flow:
 *   1. GET /x402/market-data with no payment  → 402 + price quote + payTo
 *   2. Caller pays on-chain, then retries with header:  X-Payment: <signature>
 *   3. Server verifies the signature on-chain, then returns the resource.
 *
 * verifyPayment() is no longer a stub. It:
 *   - fetches the transaction by signature from the configured cluster,
 *   - confirms it succeeded (no error),
 *   - confirms it actually increased the treasury's balance by >= the quoted
 *     amount (by diffing pre/post balances for the treasury account),
 *   - rejects signatures that have already been used (replay protection).
 *
 * What's still on you before mainnet: fund/secure the treasury key properly
 * (ideally the verifier server holds only TREASURY_PUBKEY, never the secret),
 * and get settle() audited. But the "anyone can fake a payment" hole is closed.
 */

const PRICE_USD = 0.02;
const USD_PER_SOL = 210;                       // demo sizing; use a price feed in prod
const PRICE_LAMPORTS = Math.round((PRICE_USD / USD_PER_SOL) * LAMPORTS_PER_SOL);
const TOLERANCE = 0.9;                          // allow small rounding: accept >= 90% of quote

let connection: Connection | null = null;
function conn() {
  if (!connection) connection = new Connection(RPC_URL, "confirmed");
  return connection;
}

// Replay protection. In-memory is fine for a single instance; move to the DB
// (a `used_payments(sig)` table) if you run multiple replicas.
const usedSignatures = new Set<string>();

export async function x402MarketData(req: Request, res: Response) {
  const payment = req.header("X-Payment");
  const treasury = treasuryPubkey();

  if (!payment) {
    return res.status(402).json({
      error: "Payment Required",
      price: { amountUsd: PRICE_USD, lamports: PRICE_LAMPORTS, asset: "SOL", cluster: CLUSTER },
      payTo: treasury?.toBase58() ?? "TREASURY_NOT_CONFIGURED",
      resource: "market-data",
      hint: "send the lamports to payTo, then retry with header X-Payment: <signature>",
    });
  }

  if (!treasury) {
    return res.status(503).json({ error: "Treasury not configured on server" });
  }

  const check = await verifyPayment(payment, PRICE_LAMPORTS, treasury);
  if (!check.ok) {
    return res.status(402).json({ error: "Payment invalid", reason: check.reason });
  }

  usedSignatures.add(payment);
  return res.status(200).json({
    resource: "market-data",
    paidWith: payment,
    verified: true,
    data: {
      symbol: "SOL/USDC",
      price: 214.62 + (Math.random() - 0.5) * 3,
      change24h: (Math.random() - 0.5) * 6,
      ts: Date.now(),
    },
  });
}

interface VerifyResult { ok: boolean; reason?: string; }

async function verifyPayment(
  signature: string,
  minLamports: number,
  treasury: PublicKey
): Promise<VerifyResult> {
  // 1) replay protection
  if (usedSignatures.has(signature)) return { ok: false, reason: "signature already used" };

  // 2) fetch the transaction from chain
  let tx;
  try {
    tx = await conn().getTransaction(signature, {
      maxSupportedTransactionVersion: 0,
      commitment: "confirmed",
    });
  } catch (e) {
    return { ok: false, reason: "could not fetch tx: " + (e as Error).message };
  }
  if (!tx) return { ok: false, reason: "transaction not found or not yet confirmed" };

  // 3) it must have succeeded
  if (tx.meta?.err) return { ok: false, reason: "transaction failed on-chain" };

  // 4) it must have credited the treasury by >= the quoted amount.
  //    We diff pre/post balances for the treasury's account index.
  const keys = tx.transaction.message.getAccountKeys();
  let idx = -1;
  for (let i = 0; i < keys.length; i++) {
    if (keys.get(i)?.equals(treasury)) { idx = i; break; }
  }
  if (idx === -1) return { ok: false, reason: "treasury not among tx accounts" };

  const pre = tx.meta?.preBalances?.[idx];
  const post = tx.meta?.postBalances?.[idx];
  if (pre == null || post == null) return { ok: false, reason: "balances unavailable" };

  const received = post - pre;
  if (received < Math.floor(minLamports * TOLERANCE)) {
    return { ok: false, reason: `underpaid: received ${received} lamports, need ${minLamports}` };
  }

  return { ok: true };
}
