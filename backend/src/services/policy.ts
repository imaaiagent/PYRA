import { PublicKey } from "@solana/web3.js";

/**
 * Central spending policy gate.
 *
 * EVERY outbound payment must pass authorize() BEFORE any signer is invoked.
 * This is the chokepoint that enforces the product's safety guarantees:
 *
 *  - amount <= maxTx and (spentToday + amount) <= dailyLimit
 *  - destination is on an explicit allowlist (no arbitrary addresses)
 *  - the payment "reason" is a known category, never free-form LLM text
 *
 * CRITICAL: authorize() takes structured, server-controlled inputs only. It is
 * never handed an LLM response. LLM output can *propose* that an agent wants to
 * act, but the amount, destination, and category are all chosen by server code
 * and validated here. LLM text is not an authorization mechanism.
 */

export interface SpendPolicy {
  dailyLimit: number;    // in the app's unit (USD-ish / SOL demo)
  maxTx: number;
  spentToday: number;
  spentDate?: string;    // YYYY-MM-DD (UTC) of the current window
}

export type PaymentReason = "x402" | "challenge_stake" | "reward_payout" | "withdraw";

export interface AuthorizeInput {
  policy: SpendPolicy;
  amount: number;
  to: string;                 // destination pubkey (base58)
  reason: PaymentReason;      // enum, NOT free text
  allowlist: string[];        // destinations this payment type may target
}

export interface AuthorizeResult {
  ok: boolean;
  reason?: string;
}

/** Roll the daily window forward if the UTC date changed. Mutates policy. */
export function rolloverDaily(policy: SpendPolicy): void {
  const today = new Date().toISOString().slice(0, 10);
  if (policy.spentDate !== today) {
    policy.spentDate = today;
    policy.spentToday = 0;
  }
}

function isValidPubkey(s: string): boolean {
  try { new PublicKey(s); return true; } catch { return false; }
}

export function authorize(input: AuthorizeInput): AuthorizeResult {
  const { policy, amount, to, reason, allowlist } = input;

  // 1) reason must be a known category (defends against LLM-driven free-form)
  const KNOWN: PaymentReason[] = ["x402", "challenge_stake", "reward_payout", "withdraw"];
  if (!KNOWN.includes(reason)) return { ok: false, reason: "unknown payment category" };

  // 2) amount sanity
  if (!(amount > 0) || !isFinite(amount)) return { ok: false, reason: "invalid amount" };
  if (amount > policy.maxTx) return { ok: false, reason: `over maxTx (${amount} > ${policy.maxTx})` };

  // 3) daily window (roll it first so a new day resets)
  rolloverDaily(policy);
  if (policy.spentToday + amount > policy.dailyLimit) {
    return { ok: false, reason: `over dailyLimit (${policy.spentToday}+${amount} > ${policy.dailyLimit})` };
  }

  // 4) destination must be valid AND explicitly allowlisted
  if (!isValidPubkey(to)) return { ok: false, reason: "invalid destination pubkey" };
  if (!allowlist.includes(to)) return { ok: false, reason: "destination not allowlisted" };

  return { ok: true };
}

/** Record a spend against the daily window AFTER a successful settle. */
export function recordSpend(policy: SpendPolicy, amount: number): void {
  rolloverDaily(policy);
  policy.spentToday += amount;
}
