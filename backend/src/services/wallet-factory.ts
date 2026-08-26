import type { WalletProvider } from "./wallet-provider.js";
import { LocalWalletProvider } from "./wallet-local.js";
import { CrossmintProvider } from "./wallet-crossmint.js";

/**
 * Chooses the wallet provider. Business logic calls getWalletProvider() and
 * never knows which backend it gets.
 *
 * Selection:
 *   WALLET_PROVIDER=crossmint  → Crossmint managed custody
 *   otherwise (default)        → local keypairs (dev/devnet, current behavior)
 *
 * Kept intentionally simple: no mainnet coupling here. Whether Crossmint is used
 * is an explicit choice, so devnet-with-crossmint and devnet-with-local both work
 * for testing before any mainnet decision.
 */

let _provider: WalletProvider | null = null;

export function getWalletProvider(): WalletProvider {
  if (_provider) return _provider;
  const choice = (process.env.WALLET_PROVIDER || "local").toLowerCase();
  _provider = choice === "crossmint" ? new CrossmintProvider() : new LocalWalletProvider();
  return _provider;
}

export function walletProviderName(): string {
  return (process.env.WALLET_PROVIDER || "local").toLowerCase();
}
