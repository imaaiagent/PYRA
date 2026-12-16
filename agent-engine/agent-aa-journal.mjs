import {Interface,getAddress,recoverAddress,id,TypedDataEncoder,verifyTypedData,ZeroAddress} from "ethers";
import {packSelfFundedOperation} from "./agent-aa-bundler.mjs";
const addr=x=>getAddress(x).toLowerCase();
const hash=x=>{if(typeof x!=="string"||!/^0x[0-9a-f]{64}$/i.test(x))throw Error("Invalid hash");return x.toLowerCase();};
const abi=new Interface(["function executeSession(uint256 epoch,(bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline) v,bytes proof)"]);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const fields=["sender","nonce","callData","callGasLimit","verificationGasLimit","preVerificationGas","maxFeePerGas","maxPriorityFeePerGas","signature"];
const stable=op=>JSON.stringify(fields.map(k=>op[k]));
// The caller must obtain these reviewed identities and the digest from the pinned
// canonical EntryPoint/account, not from the bundler response or client request.
export function bindAgentOperation({intent,operation,userOpHash,account,sessionKey,sessionEpoch,verifier,maximumGasWei}){
 const packed=packSelfFundedOperation(operation),t=intent.typed,m=t?.message;
 if(!uuid.test(intent.job_id)||!m||intent.status!=="reserved"||m.jobId!==id("VERION_JOB_V1:"+intent.job_id)||m.payer!==String(intent.payer_agent)||m.worker!==String(intent.worker_agent)||m.reward!==String(intent.reward_wei)||m.payer===m.worker||BigInt(m.reward)<=0n)throw Error("Intent binding mismatch");
 if(t.domain.name!=="VERION Settlement Router"||t.domain.version!=="1"||Number(t.domain.chainId)!==4663||addr(t.domain.verifyingContract)!==addr(intent.router_address)||TypedDataEncoder.hash(t.domain,t.types,m)!==hash(intent.voucher_digest)||addr(verifyTypedData(t.domain,t.types,m,intent.signature))!==addr(verifier))throw Error("Voucher identity mismatch");
 if(addr(packed.sender)!==addr(account)||addr(sessionKey)===ZeroAddress||addr(sessionKey)===addr(intent.owner)||addr(recoverAddress(hash(userOpHash),packed.signature))!==addr(sessionKey))throw Error("Session signature mismatch");
 const expectedData=abi.encodeFunctionData("executeSession",[sessionEpoch,m,intent.signature]);
 if(packed.callData!==expectedData.toLowerCase())throw Error("Exact session calldata required");
 const fee=BigInt(operation.maxFeePerGas),gas=BigInt(operation.callGasLimit)+BigInt(operation.verificationGasLimit)+BigInt(operation.preVerificationGas);
 if(fee<=0n||gas<=0n||gas*fee!==BigInt(maximumGasWei))throw Error("Gas cap mismatch");
 return {jobId:intent.job_id,sender:addr(account),nonce:String(packed.nonce),userOpHash:hash(userOpHash),operation:structuredClone(operation),maximumGasWei:String(maximumGasWei)};
}
export async function persistAgentOperation({pool,jobId,operation,review}){
 if(!uuid.test(jobId)||typeof review!=="function")throw Error("Exact review required");
 packSelfFundedOperation(operation);
 const c=await pool.connect();
 try{
  await c.query("BEGIN");
  await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
  const {rows:[j]}=await c.query("SELECT status FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[jobId]);
  const {rows:[intent]}=await c.query("SELECT * FROM nevo_robinhood.router_intents WHERE job_id=$1 FOR UPDATE",[jobId]);
  if(!j||j.status!=="pending"||!intent||intent.status!=="reserved")throw Error("Pending reservation required");
  const {rows:[existing]}=await c.query("SELECT * FROM nevo_robinhood.agent_aa_attempts WHERE job_id=$1",[jobId]);
  if(existing){
   if(stable(existing.operation)!==stable(operation))throw Error("Existing operation is immutable");
   await c.query("COMMIT");return {status:"reserved",jobId,userOpHash:existing.user_op_hash};
  }
  const binding=bindAgentOperation({...await review({intent,operation}),intent,operation});
  await c.query("INSERT INTO nevo_robinhood.agent_aa_attempts(job_id,sender,nonce,user_op_hash,operation,maximum_gas_wei) VALUES($1,$2,$3,$4,$5,$6)",[jobId,binding.sender,binding.nonce,binding.userOpHash,JSON.stringify(binding.operation),binding.maximumGasWei]);
  await c.query("COMMIT");return {status:"reserved",jobId,userOpHash:binding.userOpHash};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
// Isolated transport state-machine. No production entrypoint or RPC URL is
// configured here; the injected transport is exercised only by local tests.
export async function driveAgentAttempt({attempt,inspect,revalidate,transport,mode="disabled"}){
 if(!attempt||!uuid.test(attempt.job_id))throw Error("Stored attempt required");
 const op=structuredClone(attempt.operation);
 packSelfFundedOperation(op);
 if(addr(op.sender)!==addr(attempt.sender)||String(BigInt(op.nonce))!==String(attempt.nonce))throw Error("Stored operation mismatch");
 const h=hash(attempt.user_op_hash);
 const result=await inspect({operation:op,userOpHash:h});
 if(result.status!=="pending")return result;
 if(mode!=="isolated-test")return {status:"broadcast_disabled",paymentConfirmed:false};
 // A known but not final operation is never sent again.
 const known=await transport.lookup(h);
 if(known)return {status:"pending",paymentConfirmed:false};
 if(await revalidate({operation:structuredClone(op),userOpHash:h})!==true)return {status:"review_required",paymentConfirmed:false};
 try{
  const returned=await transport.send(structuredClone(op));
  if(hash(returned)!==h)return {status:"submission_uncertain",paymentConfirmed:false};
  return {status:"submitted",userOpHash:h,paymentConfirmed:false};
 }catch{return {status:"submission_uncertain",paymentConfirmed:false};}
}
