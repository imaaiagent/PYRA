import {Interface,id,keccak256} from "ethers";

const expected=Object.freeze(["21047f13-d947-4c7b-8f70-8514c8007726","7024bf13-0fe7-4769-8df4-580e583918b2"]);
const router="0xe44e339bc45cb3d5b13075961955f0c027c00363";
const routerCodeHash="0x25c73e569080c60354d725d1ded23e35a1b3fa3d44d5764f7eb9203a2e80e6a0";
const abi=new Interface(["function settled(bytes32) view returns(bool)"]);
const fail=()=>{throw Error("Legacy quarantine verification failed");};
const tables=["privy_voucher_reservations","privy_voucher_handoffs","privy_execution_attempts","privy_execution_hashes","privy_execution_receipts","privy_production_consents","jobs","router_intents","payment_intents","local_settlement_attempts","native_settlement_reservations","settlement_reservations","external_job_proposals"];
// Schema installation exception only. Never release a reservation, modify a job,
// sign a voucher, broadcast or permit these jobs on the new fee route.
// Generic observation helper for isolated fixtures; production wrapper below pins identity.
export async function observeLegacyQuarantine({client,present,provider,approvedIds},{router,routerCodeHash}){
 if(!Array.isArray(approvedIds)||approvedIds.length!==expected.length||[...approvedIds].sort().some((x,i)=>x!==expected[i])||tables.some(t=>!present.has(t)))fail();
 const {rows}=await client.query(`SELECT j.id::text AS job_id,j.status,j.approval_signature IS NULL AS unsigned,
 r.deadline::text,r.voucher_digest=h.voucher_digest AND r.proof_digest=h.proof_digest AND r.proof_digest=c.proof_digest AS consistent
 FROM nevo_robinhood.jobs j JOIN nevo_robinhood.privy_voucher_reservations r ON r.job_id=j.id
 JOIN nevo_robinhood.privy_voucher_handoffs h ON h.job_id=j.id
 JOIN nevo_robinhood.privy_production_consents c ON c.job_id=j.id
 WHERE j.id=ANY($1::uuid[]) ORDER BY j.id`,[expected]);
 if(rows.length!==expected.length||rows.some((r,i)=>r.job_id!==expected[i]||r.status!=="pending"||r.unsigned!==true||r.consistent!==true||!/^\d+$/.test(r.deadline)||!Number.isSafeInteger(Number(r.deadline))))fail();
 for(const t of ["privy_execution_attempts","privy_execution_hashes","privy_execution_receipts","router_intents","payment_intents","local_settlement_attempts","native_settlement_reservations","settlement_reservations","external_job_proposals","standard_job_consents","agent_aa_attempts","router_relay_attempts"].filter(t=>present.has(t))){
  const {rows:[r]}=await client.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood."+t+" WHERE job_id=ANY($1::uuid[])) AS conflict",[expected]);if(r?.conflict!==false)fail();
 }
 // The existing immutable and cross-route guards must still be enabled.
 const {rows:guards}=await client.query("SELECT r.relname AS tab,t.tgname AS name,t.tgenabled AS enabled FROM pg_trigger t JOIN pg_class r ON r.oid=t.tgrelid WHERE r.relnamespace='nevo_robinhood'::regnamespace AND NOT t.tgisinternal");
 const required=[["jobs","guard_privy_voucher_job"],["privy_voucher_reservations","guard_privy_voucher_reservation"],["privy_voucher_handoffs","guard_privy_voucher_handoff"],["privy_execution_attempts","guard_privy_voucher_reserved_attempt"],...["router_intents","payment_intents","local_settlement_attempts","native_settlement_reservations","settlement_reservations","external_job_proposals"].map(t=>[t,"guard_privy_voucher_overlap"])];
 if(required.some(([tab,name])=>!guards.some(g=>g.tab===tab&&g.name===name&&["O","A"].includes(g.enabled))))fail();
 if((await provider.getNetwork()).chainId!==4663n)fail();
 const tip=await provider.getBlock("latest");
 if(!tip||!Number.isSafeInteger(tip.number)||tip.number<12)fail();
 const head=await provider.getBlock(tip.number-12);
 if(!head?.hash||!Number.isSafeInteger(head.timestamp)||head.number!==tip.number-12||rows.some(r=>Number(r.deadline)>=head.timestamp)||keccak256(await provider.getCode(router,head.number))!==routerCodeHash)fail();
 for(const jobId of expected){
  const data=abi.encodeFunctionData("settled",[id("VERION_JOB_V1:"+jobId)]);
  const [settled]=abi.decodeFunctionResult("settled",await provider.call({to:router,data,blockTag:head.number}));
  if(settled!==false)fail();
 }
 if((await provider.getBlock(head.number))?.hash!==head.hash||(await provider.getNetwork()).chainId!==4663n)fail();
 return {jobIds:[...expected],block:head.number,blockHash:head.hash};
}

// No caller-supplied router identity in the production entry point.
export function verifyLegacyQuarantine(args){return observeLegacyQuarantine(args,{router,routerCodeHash});}

export async function inspectLegacyQuarantine({pool,env,provider}){
 if(env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only")throw Error("Maintenance inspection disabled");
 const c=await pool.connect();
 try{
  await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await c.query("SET LOCAL statement_timeout='10s'");
  const {rows}=await c.query("SELECT relname FROM pg_class WHERE relnamespace='nevo_robinhood'::regnamespace AND relkind IN ('r','p','v')");
  const result=await verifyLegacyQuarantine({client:c,present:new Set(rows.map(r=>r.relname)),provider,approvedIds:expected});
  return {...result,status:"legacy_quarantine_observed",paymentAuthorized:false,broadcast:false,migrationApplied:false};
 }finally{await c.query("ROLLBACK").catch(()=>{});c.release();}
}
