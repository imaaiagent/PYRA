/**
 * WalletProvider — the seam that lets Pyra use either local keypairs (dev) or a
 * managed custody provider (Crossmint) without business logic knowing which.
 *
 * Business logic only ever calls these four things:
 *   createWallet()  → make an agent a wallet, return its address (+ opaque ref)
 *   getAddress()    → the agent's on-chain address
 *   getBalance()    → read balance from chain
 *   pay()           → send funds (agent → destination), already policy-authorized
 *
 * It never learns whether the wallet is a local keypair or a Crossmint smart
 * wallet. Swapping providers is a config choice, not a code change in ledger/engine.
 */

export interface CreatedWallet {
  address: string;
  // Opaque provider reference. For local: the encrypted secret. For Crossmint:
  // the wallet locator/id. Business logic treats this as a black box and just
  // stores it alongside the agent.
  ref: string;
  provider: "local" | "crossmint";
}

export interface WalletProvider {
  readonly name: "local" | "crossmint";
  createWallet(agentId: string): Promise<CreatedWallet>;
  getBalance(address: string): Promise<number>;
  /** Send `sol` SOL from the agent wallet (identified by ref) to `to`. Returns tx sig. */
  pay(ref: string, to: string, sol: number): Promise<string>;
  /** Withdraw the full balance back to `to`. Returns {sig, sol}. */
  withdraw(ref: string, to: string): Promise<{ sig: string; sol: number }>;
}
