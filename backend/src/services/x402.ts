import type { Request, Response } from "express";
import { CLUSTER } from "../config.js";

/**
 * A real x402-style paid endpoint.
 *
 * Flow:
 *   1. Client GETs /x402/market-data with no payment  → 402 + price quote
 *   2. Client pays (settles on-chain), then retries with header
 *      `X-Payment: <signature>`                         → 200 + the resource
 *
 * This is a faithful shape of the x402 pattern (HTTP 402 carries the price,
 * payment unlocks the resource). Verifying the payment on-chain is stubbed —
 * `verifyPayment()` is where you'd confirm the signature really paid the quoted
 * amount to the treasury before returning data. Left explicit so it's obvious
 * what must be real before production.
 */
const PRICE_USD = 0.02;

export function x402MarketData(req: Request, res: Response) {
  const payment = req.header("X-Payment");

  if (!payment) {
    res.status(402).json({
      error: "Payment Required",
      price: { amountUsd: PRICE_USD, asset: "SOL", cluster: CLUSTER },
      payTo: "TREASURY_PUBKEY_HERE",
      resource: "market-data",
      hint: "settle the amount, then retry with header X-Payment: <signature>",
    });
    return;
  }

  if (!verifyPayment(payment, PRICE_USD)) {
    res.status(402).json({ error: "Payment invalid or unconfirmed" });
    return;
  }

  // Paid — return the resource.
  res.status(200).json({
    resource: "market-data",
    paidWith: payment,
    data: {
      symbol: "SOL/USDC",
      price: 214.62 + (Math.random() - 0.5) * 3,
      change24h: (Math.random() - 0.5) * 6,
      ts: Date.now(),
    },
  });
}

/**
 * STUB. Replace with a real check:
 *   - fetch the tx by signature on `CLUSTER`
 *   - confirm it transferred >= priceUsd worth to the treasury pubkey
 *   - confirm it hasn't been used before (nonce/replay protection)
 * Until then this accepts any non-empty signature so the flow is testable.
 */
function verifyPayment(signature: string, _priceUsd: number): boolean {
  return typeof signature === "string" && signature.length > 20;
}
