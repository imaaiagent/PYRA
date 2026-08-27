import type { WalletProvider, CreatedWallet } from "./wallet-provider.js";
import {
  Connection, PublicKey, SystemProgram, Transaction, LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import { RPC_URL } from "../config.js";

/**
 * CrossmintProvider — managed custody via Crossmint server signers.
 *
 * Model (from the server quickstart that we verified works for Solana):
 *  - createCrossmint({ apiKey })          → SDK client
 *  - createServerSigner(secret)           → deterministic server signer (HKDF)
 *  - wallets.getOrCreateWallet({chain, signer, ...}) → smart wallet
 *  - SolanaWallet.from(wallet).sendTransaction({transaction}) → sign+send
 *
 * The agent's wallet is a Crossmint smart wallet. The signer secret lives in
 * env (WALLET_SIGNER_SECRET) — per our decision, secret is server-side but the
 * wallet is a smart contract with on-chain controls, and the SDK handles
 * key derivation + signing (no raw keypair in Pyra's own code).
 *
 * `ref` for this provider = the Crossmint wallet locator (address / id), which
 * is what we store on the agent to re-derive the wallet handle later.
 *
 * NOTE: not yet exercised end-to-end against Crossmint from this repo. The
 * shapes follow the official server quickstart; expect to confirm a couple of
 * call signatures on first real run (e.g. sendTransaction payload for Solana).
 */

// Crossmint SDK uses a single "solana" chain name. Devnet vs mainnet is
// determined by the API key environment (staging key = devnet, prod = mainnet),
// NOT by the chain string. So this is always "solana".
const CHAIN = "solana";

let _wallets: any = null;
async function walletsClient() {
  if (_wallets) return _wallets;
  const { createCrossmint, CrossmintWallets } = await import("@crossmint/wallets-sdk");
  const apiKey = process.env.CROSSMINT_SERVER_API_KEY;
  if (!apiKey) throw new Error("CROSSMINT_SERVER_API_KEY not set");
  const crossmint = createCrossmint({ apiKey });
  _wallets = CrossmintWallets.from(crossmint);
  return _wallets;
}

// Signer CONFIG (not a created signer object). The SDK derives the key from
// the secret locally; per docs the shape is { type: "server", secret }.
function signerConfig(which: "recovery" | "operational") {
  const secret = which === "recovery"
    ? process.env.RECOVERY_SIGNER_SECRET
    : process.env.WALLET_SIGNER_SECRET;
  if (!secret) throw new Error(`${which} signer secret not set`);
  return { type: "server" as const, secret };
}

// Get an SDK wallet handle for an agent. We do NOT pass an `owner` — Crossmint
// expects a specific owner format and it's optional; Pyra stores the
// agent↔wallet mapping in its own DB (wallet_pubkey), so we don't need it.
// NOTE: without a stable owner, createWallet makes a NEW wallet each call, so
// createWallet() is called once at agent creation and the address is persisted.
async function getWallet(_agentId: string) {
  const wallets = await walletsClient();
  return wallets.createWallet({
    chain: CHAIN,
    recovery: signerConfig("recovery"),
    signers: [signerConfig("operational")],
  } as any);
}

// Re-open an existing wallet from its address (locator). Used by pay/withdraw
// so we operate on the agent's real wallet, not a freshly-created one.
async function openWallet(address: string) {
  const wallets = await walletsClient();
  return wallets.getWallet(address, {
    chain: CHAIN,
    signers: [signerConfig("operational")],
  } as any);
}

function conn() { return new Connection(RPC_URL, "confirmed"); }

export class CrossmintProvider implements WalletProvider {
  readonly name = "crossmint" as const;

  async createWallet(_agentId: string): Promise<CreatedWallet> {
    const wallet = await getWallet(_agentId);
    const address = wallet.address as string;
    // ref = the wallet address; pay/withdraw re-open the wallet from it.
    return { address, ref: address, provider: "crossmint" };
  }

  async getBalance(address: string): Promise<number> {
    try {
      const lamports = await conn().getBalance(new PublicKey(address));
      return lamports / LAMPORTS_PER_SOL;
    } catch { return 0; }
  }

  async pay(ref: string, to: string, sol: number): Promise<string> {
    // ref = wallet address. Use Crossmint's high-level send(): it builds, signs,
    // and submits the transfer internally with the operational signer.
    const wallet = await openWallet(ref);
    // SOL supports max 9 decimals (1 lamport = 1e-9 SOL). Float math can yield
    // long decimals (e.g. 1.5049900000000001), which Crossmint rejects — so
    // clamp to 9 decimal places.
    const amount = (Math.floor(sol * 1e9) / 1e9).toFixed(9);
    const res: any = await (wallet as any).send(to, "sol", amount);
    return res?.hash ?? res?.transactionId ?? res?.explorerLink ?? "sent";
  }

  async withdraw(ref: string, to: string): Promise<{ sig: string; sol: number }> {
    const bal = await this.getBalance(ref);
    // Leave enough for tx fee AND the smart wallet's rent-exempt minimum.
    // A Crossmint smart wallet can't drop below its rent reserve or the tx
    // simulation fails, so we keep a safety buffer rather than draining fully.
    const FEE_BUFFER = 0.005;
    const send = bal - FEE_BUFFER;
    if (send <= 0) throw new Error("nothing to withdraw");
    const sig = await this.pay(ref, to, send);
    return { sig, sol: send };
  }
}
