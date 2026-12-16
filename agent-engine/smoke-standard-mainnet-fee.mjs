import {JsonRpcProvider,Contract,Interface,ZeroAddress,keccak256} from "ethers";
import {ROBINHOOD} from "./robinhood-network.mjs";
import {probeStandardMainnetFee,auditStandardMainnetFeeReceipt} from "./standard-mainnet-fee.mjs";
const provider=new JsonRpcProvider(process.env.ROBINHOOD_RPC_URL||ROBINHOOD.rpcUrl,undefined,{batchMaxCount:1,cacheTimeout:-1});
try{const result=await probeStandardMainnetFee({provider,router:"0xe44e339bc45cb3d5b13075961955f0c027c00363",vault:"0x4e9b24d205c73e73cfef44615055151f531aa482",routerCodeHash:"0x25c73e569080c60354d725d1ded23e35a1b3fa3d44d5764f7eb9203a2e80e6a0"});console.log("Standard fee capability",JSON.stringify(result));
// Historical VERION payment from the confirmed native-pilot receipt, read only.
// Legacy/non-EIP-1559 or incomplete RPC receipts cannot establish the fee model.
const txHash="0x7df15ba48bb1b10c722290100a399a45226ca16173e530eb1eb9a1dbd965c48b";
try{console.log("Standard historical fee audit",JSON.stringify(await auditStandardMainnetFeeReceipt({provider,txHash})));}catch{console.log("Standard historical fee audit",JSON.stringify({status:"historical_fee_receipt_unverified",txHash,mainnetFeeBoundVerified:false,paymentAuthorized:false,broadcast:false}));}

// One-off read-only audit of the owner-submitted renewal; no keys or writes.
try{
 const hash="0x2200ce9cf2c3de68530c73389501211ced2b8e7132dca87d834163191f99cebc",router="0xe44e339bc45cb3d5b13075961955f0c027c00363",vault="0x4e9b24d205c73e73cfef44615055151f531aa482";
 const [raw,receipt,tx,parsedReceipt,head]=await Promise.all([provider.send("eth_getTransactionByHash",[hash]),provider.send("eth_getTransactionReceipt",[hash]),provider.getTransaction(hash),provider.getTransactionReceipt(hash),provider.getBlock("latest")]);
 const abi=new Interface(["function configure(uint256 payer,(address verifier,uint256 maxPayment,uint256 dailyLimit,uint256 totalLimit,uint256 expiresAt) terms,uint256[] workers)","event PolicyConfigured(uint256 indexed payer,uint256 indexed epoch,address indexed verifier,uint256 maxPayment,uint256 dailyLimit,uint256 totalLimit,uint256 expiresAt)","event RecipientAllowed(uint256 indexed payer,uint256 indexed epoch,uint256 indexed worker)"]);
 const r=new Contract(router,["function policy(uint256) view returns(tuple(address owner,tuple(address verifier,uint256 maxPayment,uint256 dailyLimit,uint256 totalLimit,uint256 expiresAt) terms,uint256 epoch,uint256 spentTotal,uint256 spentToday,uint256 day))","function gasPolicies(uint256) view returns(address relayer,uint256 bounty,uint256 totalLimit,uint256 spent)","function gasBalances(uint256) view returns(uint256)","function recipientAllowed(uint256,uint256,uint256) view returns(bool)","function vault() view returns(address)"],provider);
 const v=new Contract(vault,["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"],provider);
 const at={blockTag:head.number},[p,a,g,escrow,linked,code]=await Promise.all([r.policy(2,at),v.agents(2,at),r.gasPolicies(2,at),r.gasBalances(2,at),r.vault(at),provider.getCode(router,head.number)]);
 let decoded=null;try{const d=abi.decodeFunctionData("configure",raw.input);decoded={payer:d.payer,terms:[...d.terms],workers:[...d.workers]};}catch{}
 const events=(receipt?.logs??[]).filter(l=>l.address.toLowerCase()===router).flatMap(l=>{try{const e=abi.parseLog(l);return e?[{name:e.name,args:[...e.args]}]:[];}catch{return [];}});
 console.log("VERION renewal receipt audit",JSON.stringify({hash,raw:raw?{hash:raw.hash,from:raw.from,to:raw.to,chainId:raw.chainId,type:raw.type,value:raw.value,input:raw.input,blockHash:raw.blockHash,blockNumber:raw.blockNumber}:null,parsed:tx?{hash:tx.hash,from:tx.from,to:tx.to,chainId:tx.chainId,value:tx.value,data:tx.data,blockHash:tx.blockHash}:null,receipt:receipt?{hash:receipt.transactionHash,status:receipt.status,blockHash:receipt.blockHash,blockNumber:receipt.blockNumber,canonical:(await provider.getBlock(Number(BigInt(receipt.blockNumber))))?.hash===receipt.blockHash,confirmations:head.number-Number(BigInt(receipt.blockNumber))+1,parsedHash:parsedReceipt?.hash,feeWei:BigInt(receipt.gasUsed)*BigInt(receipt.effectiveGasPrice)}:null,decoded,events,owner:a.owner,operator:a.operator,policyOwner:p.owner,epoch:p.epoch,terms:[...p.terms],spentTotal:p.spentTotal,recipient1:await r.recipientAllowed(2,p.epoch,1,at),gas:[...g],escrow,routerBinding:getAddressSafe(linked)===vault,codeMatches:keccak256(code)==="0x25c73e569080c60354d725d1ded23e35a1b3fa3d44d5764f7eb9203a2e80e6a0",headCanonical:(await provider.getBlock(head.number))?.hash===head.hash,paymentAuthorized:false,broadcast:false},(_,value)=>typeof value==="bigint"?String(value):value));
}catch(e){console.log("VERION renewal receipt audit",JSON.stringify({status:"audit_unavailable",reason:e.code??e.name,paymentAuthorized:false,broadcast:false}));}
}finally{provider.destroy();}
function getAddressSafe(x){return String(x).toLowerCase();}

