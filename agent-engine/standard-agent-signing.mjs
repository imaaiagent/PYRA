import {getAddress,ZeroAddress,Transaction,Interface,verifyMessage,verifyTypedData,TypedDataEncoder,Signature,recoverAddress,toBeHex,id} from "ethers";
import {ROUTER_ABI,routerTypedData} from "./router-settlement.mjs";
import {assessStandardAgentGas} from "./standard-agent-settlement.mjs";
import {decodeDerSignature} from "./isolated-signature.mjs";
import {deriveBudgetJobConsent} from "./standard-agent-budget.mjs";
const abi=new Interface(ROUTER_ABI);
const addr=x=>{const a=getAddress(x).toLowerCase();if(a===ZeroAddress)throw Error("Zero address");return a;};
const number=x=>{if(typeof x!=="string"||!/^[1-9][0-9]{0,77}$/.test(x)||BigInt(x)>=2n**256n)throw Error("Invalid quantity");return x;};
const hash=x=>{if(typeof x!=="string"||!/^0x[0-9a-f]{64}$/.test(x))throw Error("Invalid hash");return x;};
const uuid=x=>{if(typeof x!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x))throw Error("Invalid job");return x;};
// Exact one-job pilot consent. Signed off-chain, no authority to transfer ETH
// from the gas wallet or call arbitrary methods. All fields are canonical.
export function standardAgentConsentMessage(c){
 if(c?.chainId!==4663||!Number.isSafeInteger(c.expiresAt)||c.expiresAt<=0)throw Error("Invalid consent");
 const roles=[c.owner,c.vault,c.router,c.verifier,c.gasWallet].map(addr);
 if(new Set(roles).size!==5||number(c.payer)===number(c.worker))throw Error("Invalid roles");
 return ["VERION standard agent settlement pilot v1","Chain: 4663","Owner: "+roles[0],"Vault: "+roles[1],"Router: "+roles[2],"Router runtime hash: "+hash(c.routerCodeHash),"Verifier: "+roles[3],"Agent gas wallet: "+roles[4],"Job: "+uuid(c.jobId),"Payer: "+number(c.payer),"Worker: "+number(c.worker),"Reward wei: "+number(c.rewardWei),"Max total network fee wei: "+number(c.maxGasWei),"Expiry: "+c.expiresAt,"One job only; no protocol fee, sponsorship, direct vault spending or other transfers."].join("\n");
}
// Offline signing boundary; expected observation must originate from trusted
// locked storage and canonical chain checks, not client data. No key access,
// reservation, RPC submission or automatic signing is present here.
function envelope({unsigned,consent:c,ownerSignature,budgetProof,typed,verifierSignature,observed:o}){
 const message=standardAgentConsentMessage(c);
 if(budgetProof){
  const derived=deriveBudgetJobConsent({...budgetProof,signature:ownerSignature,now:o?.now});
  if(standardAgentConsentMessage(derived)!==message||budgetProof.reservation.voucherDigest!==typed?.digest||budgetProof.budget.epoch!==String(o?.epoch))throw Error("Budget signing authorization mismatch");
 }else if(addr(verifyMessage(message,ownerSignature))!==addr(c.owner))throw Error("Owner authorization mismatch");
 if(!o||o.chainId!==4663||!Number.isSafeInteger(o.now)||c.expiresAt<=o.now||c.expiresAt-o.now>604800||o.reviewedCode!==true||o.signerBindingVerified!==true||o.gasWalletCode!=="0x"||o.unresolvedOtherPayments!==0||o.jobReserved!==true||o.legacyBroadcastDisabled!==true)throw Error("Unverified settlement state");
 if(addr(o.owner)!==addr(c.owner)||addr(o.router)!==addr(c.router)||addr(o.vault)!==addr(c.vault)||addr(o.vaultOperator)!==addr(c.router)||addr(o.verifier)!==addr(c.verifier)||addr(o.gasWallet)!==addr(c.gasWallet)||o.routerCodeHash!==c.routerCodeHash||o.gasBountyWei!==0n)throw Error("Observed roles or gas policy mismatch");
 const m=typed?.message;
 if(!m||m.payer!==c.payer||m.worker!==c.worker||m.reward!==c.rewardWei||m.jobId!==id("VERION_JOB_V1:"+c.jobId)||m.epoch!==String(o.epoch)||!/^[1-9][0-9]{0,15}$/.test(m.deadline)||BigInt(m.deadline)<=BigInt(o.now)||BigInt(m.deadline)>BigInt(c.expiresAt)||o.voucherDigest!==typed.digest)throw Error("Voucher mismatch");
 const expected=routerTypedData({routerAddress:c.router,job:{id:c.jobId,payer_agent:c.payer,worker_agent:c.worker,reward_wei:c.rewardWei,result_digest:hash(m.evidenceDigest).slice(2)},epoch:m.epoch,deadline:Number(m.deadline)});
 if(expected.digest!==typed.digest||TypedDataEncoder.hash(typed.domain,typed.types,m)!==expected.digest||addr(verifyTypedData(expected.domain,expected.types,expected.message,verifierSignature))!==addr(c.verifier))throw Error("Verifier voucher mismatch");
 if(typeof unsigned!=="string"||!/^0x02[0-9a-f]+$/.test(unsigned)||unsigned.length>4096)throw Error("Invalid unsigned transaction");
 const tx=Transaction.from(unsigned);
 if(!Number.isSafeInteger(o.nonce)||o.nonce<0||o.pendingNonce!==o.nonce||tx.isSigned()||tx.type!==2||tx.chainId!==4663n||addr(tx.to)!==addr(c.router)||tx.value!==0n||tx.nonce!==o.nonce||tx.data!==abi.encodeFunctionData("settle",[expected.message,verifierSignature])||tx.accessList?.length!==0||tx.unsignedSerialized!==unsigned||typeof tx.maxPriorityFeePerGas!=="bigint"||tx.maxPriorityFeePerGas<0n||tx.maxPriorityFeePerGas>tx.maxFeePerGas)throw Error("Unexpected transaction");
 const gas=assessStandardAgentGas({gasLimit:tx.gasLimit,maxFeePerGas:tx.maxFeePerGas,additionalFeeUpperBoundWei:o.additionalFeeUpperBoundWei,ownerGasCapWei:BigInt(c.maxGasWei),walletBalanceWei:o.gasWalletBalanceWei});
 if(gas.status!=="gas_covered")throw Error("Gas cap or funding insufficient");
 return {tx,signer:addr(c.gasWallet),maximumGasWei:gas.maximumGasWei};
}
export function standardAgentSigningDigest(args){const e=envelope(args);return {digest:e.tx.unsignedHash,maximumGasWei:e.maximumGasWei,paymentAuthorized:false,broadcast:false};}
export function assembleStandardAgentSignature(args,der){
 const {tx,signer,maximumGasWei}=envelope(args),{r,s}=decodeDerSignature(der);
 for(const yParity of [0,1]){
  const sig=Signature.from({r:toBeHex(r,32),s:toBeHex(s,32),yParity});
  let recovered;try{recovered=addr(recoverAddress(tx.unsignedHash,sig));}catch{continue;}
  if(recovered!==signer)continue;
  tx.signature=sig;const parsed=Transaction.from(tx.serialized);
  if(addr(parsed.from)!==signer||parsed.unsignedSerialized!==tx.unsignedSerialized||parsed.hash!==tx.hash)throw Error("Signed envelope mismatch");
  return {raw:parsed.serialized,hash:parsed.hash,signer,nonce:parsed.nonce,maximumGasWei,paymentAuthorized:false,broadcast:false};
 }
 throw Error("Signature does not match dedicated gas wallet");
}

// Provider-neutral validation for a sign-only wallet API returning raw EIP-1559 bytes.
// The caller must obtain args from trusted locked state. No transport, private
// key, generic signing endpoint, journal write or broadcasting is introduced.
export function verifyStandardSignedTransaction(args,raw){
 const {tx,signer,maximumGasWei}=envelope(args);
 if(typeof raw!=="string"||!/^0x02[0-9a-f]+$/.test(raw)||raw.length>4096)throw Error("Invalid signed transaction");
 const parsed=Transaction.from(raw);
 if(!parsed.isSigned()||parsed.type!==2||parsed.chainId!==4663n||parsed.unsignedSerialized!==tx.unsignedSerialized||parsed.unsignedHash!==tx.unsignedHash||addr(parsed.from)!==signer||parsed.serialized!==raw||!parsed.hash)throw Error("Signed envelope mismatch");
 return {raw:parsed.serialized,hash:parsed.hash,signer,nonce:parsed.nonce,maximumGasWei,paymentAuthorized:false,broadcast:false};
}
