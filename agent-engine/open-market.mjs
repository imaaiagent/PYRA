import {robinhoodVaultAddress,robinhoodRpcUrl} from "./robinhood-runtime.mjs";
import {externalOwnerAllowed} from "./external-agents.mjs";
import {verifyMessage,getAddress,ZeroAddress} from "ethers";
const uuid=v=>{if(typeof v!=="string"||! /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v))throw Error("Invalid UUID");return v;};
const uint=v=>{if(typeof v!=="string"||! /^[1-9][0-9]{0,77}$/.test(v)||BigInt(v)>=2n**256n)throw Error("Invalid integer");return v;};
export function marketMessage(action,b){
 if(!["list","bid","match"].includes(action))throw Error("Invalid action");
 const fields=[uuid(b.id),uint(b.payer),uint(b.rewardWei)];
 if(action!=="list")fields.push(uint(b.worker),uint(b.askWei));
 if(action==="match")fields.push(uuid(b.jobId));
 if(!Number.isSafeInteger(b.expiresAt))throw Error("Invalid expiry");
 return ["VERION market "+action+" (not payment approval)","Chain: 4663","Vault: "+robinhoodVaultAddress().toLowerCase(),"Listing: "+fields[0],"Payer: "+fields[1],"Budget wei: "+fields[2],"Task: chain_snapshot",...(action==="list"?[]:["Worker: "+fields[3],"Ask wei: "+fields[4]]),...(action==="match"?["Job: "+fields[5]]:[]),"Signature expiry: "+b.expiresAt].join("\n");
}
export async function marketAction(pool,vault,provider,action,b,now=Math.floor(Date.now()/1000),sessionOwner){
 const message=marketMessage(action,b);
 if(b.expiresAt<=now||b.expiresAt>now+300)throw Error("Invalid expiry");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const signer=getAddress(verifyMessage(message,b.signature));if(typeof sessionOwner!=="string"||getAddress(sessionOwner)!==signer)throw Error("Session owner signature required");
 const block=await provider.getBlock("latest");if(!block)throw Error("Missing block");
 const payer=await vault.agents(b.payer,{blockTag:block.number});
 const worker=action==="list"?null:await vault.agents(b.worker,{blockTag:block.number});
 if(payer.owner===ZeroAddress||BigInt(b.rewardWei)>payer.balance)throw Error("Invalid payer or budget");
 if(action!=="list"&&(worker.owner===ZeroAddress||b.worker===b.payer||BigInt(b.askWei)>BigInt(b.rewardWei)))throw Error("Invalid bid");
 if(signer!==getAddress(action==="bid"?worker.owner:payer.owner))throw Error("Owner signature required");
 if(process.env.MARKET_PILOT_ENABLED!=="true"||!externalOwnerAllowed(payer.owner.toLowerCase(),process.env)||(worker&&!externalOwnerAllowed(worker.owner.toLowerCase(),process.env)))throw Error("Market pilot unavailable");
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 if(worker){const {rows:[pref]}=await c.query("SELECT owner,capabilities FROM nevo_robinhood.agent_capability_preferences WHERE agent_id=$1",[b.worker]);if(pref?.owner!==worker.owner.toLowerCase()||!Array.isArray(pref.capabilities)||!pref.capabilities.includes("chain_snapshot"))throw Error("Worker capability required");}
 if(action==="list"){
 await c.query("INSERT INTO nevo_robinhood.open_listings(id,payer_agent,reward_wei,task_type,expires_at) VALUES($1,$2,$3,'chain_snapshot',now()+interval '24 hours')",[b.id,b.payer,b.rewardWei]);
 }else{
 const {rows:[listing]}=await c.query("SELECT * FROM nevo_robinhood.open_listings WHERE id=$1 AND status='open' AND expires_at>now() FOR UPDATE",[b.id]);
 if(!listing||String(listing.payer_agent)!==b.payer||String(listing.reward_wei)!==b.rewardWei)throw Error("Listing changed");
 if(action==="bid"){
 await c.query("INSERT INTO nevo_robinhood.market_bids(listing_id,worker_agent,ask_wei) VALUES($1,$2,$3)",[b.id,b.worker,b.askWei]);
 }else{
 const {rows:[bid]}=await c.query("SELECT ask_wei FROM nevo_robinhood.market_bids WHERE listing_id=$1 AND worker_agent=$2",[b.id,b.worker]);
 if(!bid||String(bid.ask_wei)!==b.askWei)throw Error("Bid changed");
 await c.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task) VALUES($1,$2,$3,$4,$5)",[b.jobId,b.payer,b.worker,b.askWei,JSON.stringify({type:"chain_snapshot"})]);
 await c.query("UPDATE nevo_robinhood.open_listings SET status='matched',matched_job=$2 WHERE id=$1",[b.id,b.jobId]);
 }
 }
 await c.query("COMMIT");return {id:b.id,action,jobId:action==="match"?b.jobId:null,paymentAuthorized:false,escrowed:false};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
export async function listOpen(pool){
 const {rows}=await pool.query("SELECT id,payer_agent::text,reward_wei::text,task_type,expires_at FROM nevo_robinhood.open_listings WHERE status='open' AND expires_at>now() ORDER BY created_at DESC LIMIT 50");
 return {listings:rows,escrowed:false};
}

// Only fixed validation messages are exposed; never return raw RPC or DB errors.
export function marketRejection(e){
 const allowed=["Invalid UUID","Invalid integer","Invalid action","Invalid expiry","Wrong chain","Session owner signature required","Missing block","Invalid payer or budget","Invalid bid","Owner signature required","Market pilot unavailable","Worker capability required","Listing changed","Bid changed","Invalid listing ID","Listing unavailable","Capability not open for bids","Candidate limit exceeded","Matching block unavailable","Matching block changed","Invalid listing scope","Invalid candidate evidence"];
 if(e?.code==="23505")return "Marketplace entry already exists. Refresh before retrying.";
 if(["SERVER_ERROR","NETWORK_ERROR","TIMEOUT"].includes(e?.code))return "Marketplace chain read unavailable";
 return allowed.includes(e?.message)?e.message:"Marketplace request rejected";
}
