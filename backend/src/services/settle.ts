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

  // Simulation mode: no key configured. Economy runs end-to-end with fake sigs.
  if (SIMULATION || !input.toPubkey) {
    return { ...base, simulated: true, sig: fakeSig() };
  }

  // Real on-chain path (devnet by default).
  const conn = getConnection();
  const payer = getTreasury();
  const lamports = Math.max(
    1, Math.round((input.amountUsd / USD_PER_SOL) * LAMPORTS_PER_SOL)
  );
  const tx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: payer.publicKey,
      toPubkey: new PublicKey(input.toPubkey),
      lamports,
    })
  );
  const sig = await conn.sendTransaction(tx, [payer]);
  await conn.confirmTransaction(sig, "confirmed");
  return { ...base, simulated: false, sig };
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
