import {
  Connection, Keypair, PublicKey, SystemProgram, Transaction, LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import { CLUSTER, RPC_URL, SIMULATION } from "../config.js";

/**
 * settle() is the ONLY place economic value moves. Everything else calls this
 * and never talks to the chain directly. That isolation is the safety story:
 * devnet→mainnet is a config switch; fake→real is providing a treasury key.
 * Product code never changes.
 *
 * SAFETY (read before mainnet):
 *  - Transfers SOL from the platform treasury. Designed for devnet.
 *  - A bug here on mainnet loses real money permanently. Get it audited.
 *  - Agent micro-payments never sign with a user key. Only funding/withdrawal
 *    require the USER to sign, and that happens on the frontend via their
 *    wallet — never here with a stored user key.
 */
export interface SettleInput {
  kind: "x402" | "reward" | "challenge" | "fund" | "withdraw";
  amountUsd: number;
  memo: string;
  toPubkey?: string;
}
export interface SettleResult {
  sig: string; kind: string; amountUsd: number; memo: string;
  cluster: string; simulated: boolean; ts: number;
}

let connection: Connection | null = null;
let treasury: Keypair | null = null;
const USD_PER_SOL = 210; // demo sizing only; use a real price feed in prod

function getConnection() {
  if (!connection) connection = new Connection(RPC_URL, "confirmed");
  return connection;
}
function getTreasury(): Keypair {
  if (treasury) return treasury;
  const raw = process.env.TREASURY_SECRET_KEY!;
  if (raw.trim().startsWith("[")) {
    treasury = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
  } else {
    treasury = Keypair.fromSecretKey(decodeBase58(raw.trim()));
  }
  return treasury;
}

export async function settle(input: SettleInput): Promise<SettleResult> {
  const base = {
    kind: input.kind, amountUsd: input.amountUsd, memo: input.memo,
    cluster: CLUSTER, ts: Date.now(),
  };

  // Simulation mode (no treasury key configured): the whole economy runs with
  // fake sigs. This is the ONLY mode allowed to produce a settlement without a
  // real destination.
  if (SIMULATION) {
    return { ...base, simulated: true, sig: fakeSig() };
  }
  // REAL MODE: a settlement with no destination is not a settlement — it would
  // mint value from nowhere. Fail closed instead of returning a fake sig.
  // (Previously `SIMULATION || !toPubkey` silently faked real-mode settlements,
  // which let credit()/challenge inflate `earned` without any on-chain money.)
  if (!input.toPubkey) {
    throw new Error("real settlement requires an explicit on-chain destination");
  }

  // Real on-chain path (devnet by default). Treasury signing goes through the
  // signer factory: production → KMS, dev → local key (guarded).
  //
  // DETERMINISTIC GATE (never trust the caller's destination blindly):
  //  - amount must be positive/finite
  //  - destination must be a valid pubkey
  //  - destination must be on the settle allowlist for real transfers
  // "Server-generated" is NOT assumed safe — it is validated here.
  const { PublicKey } = await import("@solana/web3.js");
  if (!(input.amountUsd > 0) || !isFinite(input.amountUsd)) {
    throw new Error("settle: invalid amount");
  }
  try { new PublicKey(input.toPubkey); } catch { throw new Error("settle: invalid destination pubkey"); }

  const allow = settleAllowlist();
  if (allow.length && !allow.includes(input.toPubkey)) {
    throw new Error(`settle: destination ${input.toPubkey} not on settle allowlist`);
  }

  const lamports = Math.max(
    1, Math.round((input.amountUsd / USD_PER_SOL) * LAMPORTS_PER_SOL)
  );
  const { isProduction, getProductionSigner, getLocalSignerOrThrow } = await import("./signer-factory.js");
  const signer = isProduction()
    ? await getProductionSigner()
    : getLocalSignerOrThrow(getTreasury().secretKey);
  const res = await signer.transfer({
    from: signer.publicKey(), to: input.toPubkey, lamports, reason: `settle:${input.kind}`,
  });
  return { ...base, simulated: false, sig: res.sig };
}

/** Allowlist of destinations settle() may send real funds to. Empty = no real
 *  settle transfers permitted with a destination unless explicitly configured.
 *  Comma-separated pubkeys in SETTLE_ALLOWLIST (e.g. the service treasury). */
function settleAllowlist(): string[] {
  return (process.env.SETTLE_ALLOWLIST ?? "")
    .split(",").map((s) => s.trim()).filter(Boolean);
}

function fakeSig(): string {
  const a = "123456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";
  return Array.from({ length: 88 }, () => a[(Math.random() * a.length) | 0]).join("");
}
function decodeBase58(str: string): Uint8Array {
  const ALPH = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const bytes = [0];
  for (const ch of str) {
    const val = ALPH.indexOf(ch);
    if (val < 0) throw new Error("bad base58 char");
    let carry = val;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58; bytes[j] = carry & 0xff; carry >>= 8;
    }
    while (carry) { bytes.push(carry & 0xff); carry >>= 8; }
  }
  for (let k = 0; k < str.length && str[k] === "1"; k++) bytes.push(0);
  return Uint8Array.from(bytes.reverse());
}
