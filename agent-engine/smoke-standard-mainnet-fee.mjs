import {JsonRpcProvider} from "ethers";
import {ROBINHOOD} from "./robinhood-network.mjs";
import {probeStandardMainnetFee,auditStandardMainnetFeeReceipt,previewStandardMainnetBudget} from "./standard-mainnet-fee.mjs";
const provider=new JsonRpcProvider(process.env.ROBINHOOD_RPC_URL||ROBINHOOD.rpcUrl,undefined,{batchMaxCount:1,cacheTimeout:-1});
try{const result=await probeStandardMainnetFee({provider,router:"0xe44e339bc45cb3d5b13075961955f0c027c00363",vault:"0x4e9b24d205c73e73cfef44615055151f531aa482",routerCodeHash:"0x25c73e569080c60354d725d1ded23e35a1b3fa3d44d5764f7eb9203a2e80e6a0"});console.log("Standard fee capability",JSON.stringify(result));
// Historical VERION payment from the confirmed native-pilot receipt, read only.
// Legacy/non-EIP-1559 or incomplete RPC receipts cannot establish the fee model.
const txHash="0x7df15ba48bb1b10c722290100a399a45226ca16173e530eb1eb9a1dbd965c48b";
try{console.log("Standard historical fee audit",JSON.stringify(await auditStandardMainnetFeeReceipt({provider,txHash})));}catch{console.log("Standard historical fee audit",JSON.stringify({status:"historical_fee_receipt_unverified",txHash,mainnetFeeBoundVerified:false,paymentAuthorized:false,broadcast:false}));}

try{console.log("Standard reference gas budget",JSON.stringify(await previewStandardMainnetBudget({provider,txHash,proposedGasCapWei:"10000000000000"})));}catch{console.log("Standard reference gas budget",JSON.stringify({status:"historical_reference_budget_unavailable",exactSettlementQuote:false,mainnetFeeBoundVerified:false,paymentAuthorized:false,broadcast:false}));}

}finally{provider.destroy();}
