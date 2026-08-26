import type { WalletProvider, CreatedWallet } from "./wallet-provider.js";
import {
  generateAgentWallet, getBalance as localGetBalance,
  agentPay, withdrawToOwner,
} from "./wallet.js";

/**
 * LocalWalletProvider — wraps Pyra's existing local-keypair wallet code.
 * The `ref` is the encrypted secret (what we already store today). Behavior is
 * identical to the current devnet implementation; this is the dev/test provider.
 */
export class LocalWalletProvider implements WalletProvider {
  readonly name = "local" as const;

  async createWallet(_agentId: string): Promise<CreatedWallet> {
    const w = generateAgentWallet();
    return { address: w.pubkey, ref: w.encryptedSecret, provider: "local" };
  }

  getBalance(address: string): Promise<number> {
    return localGetBalance(address);
  }

  pay(ref: string, to: string, sol: number): Promise<string> {
    return agentPay(ref, to, sol); // ref = encryptedSecret
  }

  withdraw(ref: string, to: string): Promise<{ sig: string; sol: number }> {
    return withdrawToOwner(ref, to);
  }
}
