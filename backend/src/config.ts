import { clusterApiUrl } from "@solana/web3.js";

export const CLUSTER = (process.env.CLUSTER ?? "devnet") as
  | "devnet"
  | "mainnet-beta"
  | "testnet";

export const RPC_URL = clusterApiUrl(CLUSTER);
export const PORT = Number(process.env.PORT ?? 8787);

// If no treasury key is provided, we run in SIMULATION mode: the economy works
// end-to-end but settle() returns fake signatures instead of touching a chain.
// This lets you develop the whole product before dealing with real keys.
export const SIMULATION = !process.env.TREASURY_SECRET_KEY;

export const explorerTx = (sig: string) =>
  `https://explorer.solana.com/tx/${sig}` +
  (CLUSTER === "mainnet-beta" ? "" : `?cluster=${CLUSTER}`);
