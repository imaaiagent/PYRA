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

/* ---- payout authorization (reward pool → agents) ------------------------ */

export interface PayoutRule {
  maxPerRecipient: number;   // hard cap per agent per payout
  maxTotal: number;          // hard cap for the whole payout run
}

export interface PayoutAuthzInput {
  to: string;                        // destination pubkey
  amount: number;                    // this recipient's share
  registeredWallets: Set<string>;    // known agent wallet pubkeys
  rule: PayoutRule;
  runningTotal: number;              // total already scheduled this run
}

export function authorizePayout(input: PayoutAuthzInput): AuthorizeResult {
  const { to, amount, registeredWallets, rule, runningTotal } = input;
  if (!(amount > 0) || !isFinite(amount)) return { ok: false, reason: "invalid payout amount" };
  if (!isValidPubkey(to)) return { ok: false, reason: "invalid destination pubkey" };
  // destination MUST be a known agent wallet — never an arbitrary address
  if (!registeredWallets.has(to)) return { ok: false, reason: "destination is not a registered agent wallet" };
  if (amount > rule.maxPerRecipient) return { ok: false, reason: `over maxPerRecipient (${amount} > ${rule.maxPerRecipient})` };
  if (runningTotal + amount > rule.maxTotal) return { ok: false, reason: `over maxTotal payout (${runningTotal}+${amount} > ${rule.maxTotal})` };
  return { ok: true };
}

/** Privileged-action check for manual/force payout. Requires a matching admin
 *  token supplied by the caller (server-side), never by an LLM or agent. */
export function authorizeManualPayout(providedKey: string | undefined): AuthorizeResult {
  const expected = process.env.ADMIN_KEY;
  if (!expected) return { ok: false, reason: "ADMIN_KEY not configured — manual payout disabled" };
  if (!providedKey || providedKey !== expected) return { ok: false, reason: "unauthorized manual payout" };
  return { ok: true };
}
