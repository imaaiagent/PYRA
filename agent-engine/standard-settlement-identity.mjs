import {getAddress,verifyMessage,id} from "ethers";
import {standardAgentConsentMessage} from "./standard-agent-signing.mjs";
import {manualPrivyReviewMessage} from "./standard-privy-manual-review.mjs";
import {standardPrivyExternalId} from "./standard-privy-sign-only.mjs";
const addr=x=>getAddress(x).toLowerCase(),hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x),num=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
const ident=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
// The caller must hold the common settlement lock when consuming a binding.
// A provider-neutral identity is not an execution capability.
export async function readSettlementIdentity({client,agentId}){
 if(!num(agentId))throw Error("Invalid agent");
 const {rows:[r]}=await client.query("SELECT * FROM nevo_robinhood.standard_privy_wallet_reviews WHERE agent_id=$1",[agentId]);
 const {rows:[k]}=await client.query("SELECT * FROM nevo_robinhood.standard_gas_wallets WHERE agent_id=$1",[agentId]);
 const {rows:[legacy]}=await client.query("SELECT agent_id FROM nevo_robinhood.signer_provision_requests WHERE agent_id=$1",[agentId]);
 if([r,k,legacy].filter(Boolean).length>1)throw Error("Conflicting settlement identity");
 if(!r)return k?{provider:"kms",state:k.state==="provisioned"?"identity_recorded":"requested",agentId,paymentAuthorized:false}:null;
 const b={agentId,owner:addr(r.owner),vault:addr(r.vault),router:addr(r.router),routerCodeHash:r.router_code_hash,gasWallet:addr(r.gas_wallet),appId:r.app_id,walletId:r.wallet_id,policyId:r.policy_id,policyDigest:r.policy_digest,walletDigest:r.wallet_digest,signerId:r.runtime_signer_id,policyOwnerId:r.policy_owner_id};
 b.internalReference=standardPrivyExternalId(b);
 if(r.review_mode!=="manual_pilot"||r.external_id!==b.internalReference||![b.appId,b.walletId,b.policyId,b.signerId,b.policyOwnerId].every(ident)||b.signerId===b.policyOwnerId||![b.routerCodeHash,b.policyDigest,b.walletDigest].every(hash)||!Number.isSafeInteger(Number(r.expires_at))||addr(verifyMessage(manualPrivyReviewMessage(b,Number(r.expires_at)),r.signature))!==b.owner)throw Error("Unverified Privy identity");
 const {rows:[conflict]}=await client.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.standard_gas_wallets WHERE gas_wallet=$1) OR EXISTS(SELECT 1 FROM nevo_robinhood.signer_provision_requests WHERE operator_address=$1) AS blocked",[b.gasWallet]);
 if(conflict?.blocked!==false)throw Error("Conflicting wallet address");
 return {...b,provider:"privy",state:"identity_reviewed",paymentAuthorized:false};
}
// Distinct domain; existing owner review signatures and old KMS consents cannot
// authorize this envelope. The proof pins the result and new router epoch.
export function privyJobConsentMessage({binding:b,consent:c,epoch,evidenceDigest}){
 if(b?.provider!=="privy"||b.state!=="identity_reviewed"||!num(epoch)||!hash(evidenceDigest)||!hash(b.policyDigest)||!hash(b.walletDigest)||!ident(b.appId)||!ident(b.walletId)||!ident(b.policyId)||!ident(b.signerId)||!ident(b.policyOwnerId)||b.signerId===b.policyOwnerId||b.internalReference!==standardPrivyExternalId(b)||b.agentId!==c.payer||b.routerCodeHash!==c.routerCodeHash)throw Error("Invalid Privy consent binding");
 for(const k of ["owner","vault","router","gasWallet"])if(addr(b[k])!==addr(c[k]))throw Error("Identity mismatch");
 return ["VERION Privy exact-job consent rehearsal v1",standardAgentConsentMessage(c),"Router epoch: "+epoch,"Evidence digest: "+evidenceDigest,"App: "+b.appId,"Wallet: "+b.walletId,"Policy: "+b.policyId,"Policy digest: "+b.policyDigest,"Wallet digest: "+b.walletDigest,"Runtime signer: "+b.signerId,"Policy admin: "+b.policyOwnerId,"Internal reference: "+b.internalReference,"Staged proof only; no voucher issuance, wallet signing or broadcast until separately authorized."].join("\n");
}
export function verifyPrivyJobConsent({binding,consent,epoch,evidenceDigest,signature,now}){
 const message=privyJobConsentMessage({binding,consent,epoch,evidenceDigest});
 if(!Number.isSafeInteger(now)||now<1||consent.expiresAt<=now||consent.expiresAt-now>604800||typeof signature!=="string"||!/^0x[0-9a-f]{130}$/i.test(signature)||addr(verifyMessage(message,signature))!==addr(binding.owner))throw Error("Invalid exact-job proof");
 return {digest:id(message),paymentAuthorized:false,broadcast:false};
}
// Test-only store. Not exposed via any production API, worker or voucher issuer.
export async function stagePrivyJobConsentLocal({pool,provider,env={},consent,epoch,evidenceDigest,signature}){
 if(env.STANDARD_AGENT_LOCAL_TEST!=="true"||env.STANDARD_PRIVY_CONSENT_REHEARSAL_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true"||["STANDARD_AGENT_EXECUTION_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED"].some(k=>env[k]==="true")||provider._getConnection().url!=="http://127.0.0.1:18545"||(await provider.getNetwork()).chainId!==4663n)throw Error("Privy consent rehearsal disabled");
 const c=await pool.connect();
 try{
 await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const b=await readSettlementIdentity({client:c,agentId:consent.payer});
 const head=await provider.getBlock("latest");if(!head?.hash)throw Error("Missing canonical head");
 const proof=verifyPrivyJobConsent({binding:b,consent,epoch,evidenceDigest,signature,now:head.timestamp});
 if((await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Chain changed");
 await c.query("INSERT INTO nevo_robinhood.privy_job_consent_rehearsals(job_id,payer_agent,epoch,evidence_digest,consent,signature,proof_digest,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[consent.jobId,consent.payer,epoch,evidenceDigest,JSON.stringify(consent),signature.toLowerCase(),proof.digest,consent.expiresAt]);
 await c.query("COMMIT");return {status:"consent_rehearsed",...proof};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
