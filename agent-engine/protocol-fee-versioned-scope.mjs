// Shared private read model, not an authorization or execution entrypoint.
// Checks the frozen versioned journal, verifies expired owner signatures,
// and independently observes a canonical zero-nonce, unsettled job.
import {readFileSync} from "node:fs";
import {Contract,id,getAddress} from "ethers";
import {inspectVersionedFrozenSchema} from "./protocol-fee-versioned-schema.mjs";
import {assertGenerationNoExecution,assertGenerationSchemaReady} from "./protocol-fee-generation-live-scope.mjs";
import {verifyFeeOperatorPackage} from "./protocol-fee-operator.mjs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {ROUTER_ABI} from "./router-settlement.mjs";
const t=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const deny=()=>Error("Versioned scope not ready");
export async function readVersionedJournalMetadata(client,jobId){
 if(jobId!==t.jobId)throw deny();
 const schema=await inspectVersionedFrozenSchema(client);
 if(schema.status==="versioned_schema_absent")return {schemaStatus:schema.status,generation:null};
 // Frozen schema must be empty; if any write occurred after activation,
 // this observer cannot present the result as ready for renewal.
 if(schema.status!=="versioned_schema_frozen")return {schemaStatus:schema.status,generation:null};
 const {rows}=await client.query("SELECT generation,deadline,epoch::text FROM nevo_robinhood.protocol_fee_current_authorization WHERE job_id=$1",[jobId]);
 if(rows.length!==1||rows[0].generation!==2||!Number.isSafeInteger(Number(rows[0].deadline)))throw deny();
 return {schemaStatus:schema.status,generation:rows[0].generation,deadline:Number(rows[0].deadline)};
}
export async function readExpiredVersionedScope({client,provider,env,owner,head}={}){
 await assertGenerationSchemaReady(client,env);
 await assertGenerationNoExecution(client);
 const meta=await readVersionedJournalMetadata(client,t.jobId);
 if(meta.schemaStatus!=="versioned_schema_frozen"||meta.generation!==2)throw deny();
 const {rows:[prior]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_current_authorization WHERE job_id=$1",[t.jobId]);
 const {rows:[job]}=await client.query("SELECT status,approval_signature FROM nevo_robinhood.jobs WHERE id=$1",[t.jobId]);
 if(prior?.generation!==2||job?.status!=="pending"||job.approval_signature!==null||getAddress(owner)!==getAddress(env.ROUTER_TEST_OWNER))throw deny();
 const checked=verifyFeeOperatorPackage({pkg:prior.package,owner,now:Number(prior.verified_at)});
 if(checked.jobId!==t.jobId||checked.proofDigest!==prior.proof_digest||checked.voucherDigest!==prior.voucher_digest||checked.deadline!==meta.deadline||prior.package.epoch!==String(prior.epoch))throw deny();
 if(!head?.hash||!Number.isSafeInteger(head.number)||head.number<12||!Number.isSafeInteger(head.timestamp))throw deny();
 const confirmed=await provider.getBlock(head.number-11),router=new Contract(d.router,ROUTER_ABI,provider),jobHash=id("VERION_JOB_V1:"+t.jobId),wallet=t.feeWalletAddress;
 if(!confirmed?.hash||confirmed.timestamp<=meta.deadline||confirmed.number!==head.number-11||confirmed.timestamp>head.timestamp||await router.settled(jobHash,{blockTag:head.number})!==false||await router.settled(jobHash,{blockTag:confirmed.number})!==false||await provider.getTransactionCount(wallet,head.number)!==0||await provider.getTransactionCount(wallet,confirmed.number)!==0||await provider.getTransactionCount(wallet,"pending")!==0||(await provider.getBlock(head.number))?.hash!==head.hash||(await provider.getBlock(confirmed.number))?.hash!==confirmed.hash)throw deny();
 return {schemaStatus:meta.schemaStatus,generation:meta.generation,priorDeadline:meta.deadline,previousExpiryConfirmed:true,confirmedBlock:confirmed.number,confirmedBlockHash:confirmed.hash,confirmedTimestamp:confirmed.timestamp};
}
