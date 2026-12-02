import {verifyMessage,getAddress,ZeroAddress} from "ethers";
const uint=v=>{if(typeof v!=="string"||! /^[1-9][0-9]{0,77}$/.test(v)||BigInt(v)>=2n**256n)throw Error("Invalid integer");return v;};
export function creationMessage(body){
 const {id,payer,worker,rewardWei,expiresAt}=body;
 if(typeof id!=="string"||! /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))throw Error("Invalid job ID");
 uint(payer);uint(worker);uint(rewardWei);
 if(payer===worker||!Number.isSafeInteger(expiresAt)||body.task?.type!=="chain_snapshot")throw Error("Invalid job");
 return ["NEVOCOPS assigned job creation (not payment approval)","Chain: 99901","Vault: 0xD22c2F4A5cc681397A37aA29Fb8Ad0Ce23B661dD","Job: "+id,"Payer: "+payer,"Worker: "+worker,"Reward wei: "+rewardWei,"Task: chain_snapshot","Expires unix seconds: "+expiresAt].join("\n");
}
export async function createSignedJob(pool,vault,provider,body,now=Math.floor(Date.now()/1000)){
 const message=creationMessage(body);
 if(body.expiresAt<=now||body.expiresAt>now+300)throw Error("Expired or excessive validity");
 if((await provider.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 const signer=getAddress(verifyMessage(message,body.signature));
 const block=await provider.getBlock("latest");
 if(!block)throw Error("Missing block");
 const [payer,worker]=await Promise.all([vault.agents(body.payer,{blockTag:block.number}),vault.agents(body.worker,{blockTag:block.number})]);
 if(signer!==getAddress(payer.owner)||worker.owner===ZeroAddress||BigInt(body.rewardWei)>payer.balance)throw Error("Invalid owner, worker or balance");
 const {rowCount}=await pool.query("INSERT INTO nevo_engine.jobs(id,payer_agent,worker_agent,reward_wei,task) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO NOTHING",[body.id,body.payer,body.worker,body.rewardWei,JSON.stringify({type:"chain_snapshot"})]);
 if(rowCount!==1)throw Error("Job ID already used");
 return {id:body.id,status:"pending",escrowed:false,paymentAuthorized:false};
}
