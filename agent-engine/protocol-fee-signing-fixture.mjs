import {Transaction,getAddress,toQuantity,keccak256,Wallet} from "ethers";
import {reviewJournaledFeeExecution} from "./protocol-fee-execution-review.mjs";
const deny=()=>Error("Isolated fee signing rehearsal rejected");
const addr=x=>getAddress(x).toLowerCase();
// Fixture only. No HTTP, provider signer, production credentials, or raw
// signed transaction output. The ephemeral key must match the CI journal.
export async function rehearseFeeSigning({client,jobId,authorization,verifierSignature,deadline,unsigned,observation,fixtureKey,env={}}={}){
 if(env.VERION_PROTOCOL_FEE_SIGNING_FIXTURE!=="isolated-ci-only"||env.SETTLEMENT_PAUSED!=="true"||env.VERION_PROTOCOL_FEE_BROADCAST_ENABLED==="true"||env.STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED==="true"||env.PAYMENT_EXECUTION_ENABLED==="true"||env.SETTLEMENT_EXECUTION_ENABLED==="true")throw deny();
 const url=new URL(env.ROBINHOOD_DATABASE_URL||"");
 if(!["127.0.0.1","localhost"].includes(url.hostname)||url.pathname!=="/verion_fee_ci")throw deny();
 const {rows:[db]}=await client.query("SELECT current_database() AS name");
 if(db?.name!=="verion_fee_ci")throw deny();
 const args={client,jobId,authorization,verifierSignature,deadline,unsigned,observation};
 const reviewed=await reviewJournaledFeeExecution(args);
 if(reviewed.status!=="fee_attempt_already_journaled"||reviewed.executionReady!==false||reviewed.broadcast!==false)throw deny();
 const {rows:[a]}=await client.query("SELECT gas_wallet,envelope_digest FROM nevo_robinhood.protocol_fee_attempts WHERE job_id=$1",[jobId]);
 if(!a||a.envelope_digest!==keccak256(unsigned))throw deny();
 const signer=new Wallet(fixtureKey),tx=Transaction.from(unsigned);
 if(addr(signer.address)!==addr(a.gas_wallet))throw deny();
 const request={method:"eth_signTransaction",params:{transaction:{type:2,chain_id:4663,to:tx.to,data:tx.data,value:toQuantity(tx.value),nonce:toQuantity(tx.nonce),gas_limit:toQuantity(tx.gasLimit),max_fee_per_gas:toQuantity(tx.maxFeePerGas),max_priority_fee_per_gas:toQuantity(tx.maxPriorityFeePerGas)}}};
 const p=request.params.transaction;
 const raw=await signer.signTransaction({type:p.type,chainId:p.chain_id,to:p.to,data:p.data,value:BigInt(p.value),nonce:Number(BigInt(p.nonce)),gasLimit:BigInt(p.gas_limit),maxFeePerGas:BigInt(p.max_fee_per_gas),maxPriorityFeePerGas:BigInt(p.max_priority_fee_per_gas),accessList:[]});
 const signed=Transaction.from(raw);
 if(!signed.isSigned()||signed.serialized!==raw||signed.unsignedSerialized!==unsigned||addr(signed.from)!==addr(a.gas_wallet)||signed.chainId!==4663n)throw deny();
 return {status:"isolated_fee_signing_verified",jobId,envelopeDigest:reviewed.envelopeDigest,signatureVerified:true,requestMethod:request.method,maximumNetworkFeeWei:reviewed.maximumNetworkFeeWei,feeWei:reviewed.feeWei,paymentAuthorized:false,broadcast:false,retryAllowed:false,executionReady:false,providerEnforcementVerified:false,mainnetFeeBoundVerified:false};
}
