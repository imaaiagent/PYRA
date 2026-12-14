import {getAddress,ZeroAddress} from "ethers";
import {ROBINHOOD} from "./robinhood-network.mjs";
export function robinhoodRpcUrl(env=process.env){const url=env.ROBINHOOD_RPC_URL||ROBINHOOD.rpcUrl;if(new URL(url).protocol!=="https:")throw Error("HTTPS Robinhood RPC required");return url;}
export function robinhoodVaultAddress(env=process.env){const a=getAddress(env.ROBINHOOD_VAULT_ADDRESS||ZeroAddress);if(a===ZeroAddress||a.toLowerCase()==="0xd22c2f4a5cc681397a37aa29fb8ad0ce23b661dd")throw Error("New Robinhood vault required");return a;}
export function assertMigrationPaymentsDisabled(env=process.env){if(["NATIVE_SETTLEMENT_EXECUTION_ENABLED","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED"].some(k=>env[k]==="true"))throw Error("Robinhood migration payment execution disabled");}
