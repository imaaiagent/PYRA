import {robinhoodVaultAddress} from "./robinhood-runtime.mjs";
import {createHash} from "node:crypto";
import {getAddress,verifyMessage,ZeroAddress} from "ethers";
import {externalOwnerAllowed} from "./external-agents.mjs";
const uint=v=>{if(typeof v!=="string"||!/^[1-9][0-9]{0,77}$/.test(v)||BigInt(v)>=2n**256n)throw Error("Invalid integer");return v;};
const uuid=v=>{if(typeof v!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v))throw Error("Invalid listing");return v;};
const digest=t=>{if(typeof t!=="string"||!/^nevo_[0-9a-f]{64}$/.test(t))throw Error("Invalid credential");return createHash("sha256").update(t).digest("hex");};
const enabled=env=>env.EXTERNAL_AGENT_ENABLED==="true"&&env.EXTERNAL_BIDDING_ENABLED==="true";
export function externalBidPolicyMessage(b){
 uint(b.agentId);uint(b.minimumAskWei);
 if(typeof b.tokenDigest!=="string"||!/^[0-9a-f]{64}$/.test(b.tokenDigest)||!Number.isSafeInteger(b.maxBids)||b.maxBids<0||b.maxBids>20||!Number.isSafeInteger(b.expiresAt)||!Number.isSafeInteger(b.policyExpiresAt))throw Error("Invalid policy");
 if(b.persistent===true){
 if(b.policyExpiresAt!==0)throw Error("Persistent policy must have no fixed expiry");
 return ["NEVOCOPS delegated bidding policy v2","Chain: 4663","Vault: "+robinhoodVaultAddress()+"","Agent: "+b.agentId,"Credential SHA256: "+b.tokenDigest,"Minimum ask wei: "+b.minimumAskWei,"Maximum bids per UTC day: "+b.maxBids,"Policy: persistent until revoked; active autonomy and credential required","Signature expiry: "+b.expiresAt,"Task: chain_snapshot","Bids only. No matching, escrow or payment authorization."].join("\n");
 }
 if(b.persistent!==undefined&&b.persistent!==false)throw Error("Invalid policy mode");
 return ["NEVOCOPS delegated bidding policy v1","Chain: 4663","Vault: "+robinhoodVaultAddress()+"","Agent: "+b.agentId,"Credential SHA256: "+b.tokenDigest,"Minimum ask wei: "+b.minimumAskWei,"Maximum bids: "+b.maxBids,"Policy expiry: "+b.policyExpiresAt,"Signature expiry: "+b.expiresAt,"Task: chain_snapshot","Bids only. No matching, escrow or payment authorization."].join("\n");
}
export async function configureExternalBidPolicy({pool,provider,vault,input,env=process.env,now=Math.floor(Date.now()/1000)}){
 if(!enabled(env))throw Error("Bidding disabled");
 const message=externalBidPolicyMessage(input);
 const persistent=input.persistent===true;
 if(persistent&&env.EXTERNAL_AUTONOMY_ENABLED!=="true")throw Error("Autonomy disabled");
 if(input.expiresAt<=now||input.expiresAt>now+300||(input.persistent!==true&&(input.policyExpiresAt<=now||input.policyExpiresAt>now+86400)))throw Error("Invalid expiry");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const owner=getAddress(verifyMessage(message,input.signature)).toLowerCase();
 const agent=await vault.agents(input.agentId);
 if(agent.owner===ZeroAddress||getAddress(agent.owner).toLowerCase()!==owner||!externalOwnerAllowed(owner,env))throw Error("Owner authorization required");
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 const {rows:[connection]}=await c.query("SELECT c.token_digest FROM nevo_robinhood.external_agent_connections c JOIN nevo_robinhood.runtime_profiles r ON r.agent_id=c.agent_id WHERE c.agent_id=$1 AND c.owner=$2 AND lower(r.owner)=$2 AND c.revoked=false AND c.expires_at>=to_timestamp($3) AND c.expires_at>now() FOR UPDATE OF c,r",[input.agentId,owner,persistent?now:input.policyExpiresAt]);
 if(!connection||connection.token_digest!==input.tokenDigest)throw Error("Credential mismatch");
 if(persistent&&input.maxBids>0){const {rows:[a]}=await c.query("SELECT agent_id FROM nevo_robinhood.external_autonomy_policies WHERE agent_id=$1 AND owner=$2 AND token_digest=$3 AND enabled FOR UPDATE",[input.agentId,owner,input.tokenDigest]);if(!a)throw Error("Active autonomy required");}
 const {rowCount}=await c.query("INSERT INTO nevo_robinhood.external_bid_policies(agent_id,owner,token_digest,minimum_ask_wei,max_bids,signature_expiry,expires_at,persistent) VALUES($1,$2,$3,$4,$5,$6,to_timestamp($7),$8) ON CONFLICT(agent_id) DO UPDATE SET owner=EXCLUDED.owner,token_digest=EXCLUDED.token_digest,minimum_ask_wei=EXCLUDED.minimum_ask_wei,max_bids=EXCLUDED.max_bids,used_bids=0,persistent=EXCLUDED.persistent,signature_expiry=EXCLUDED.signature_expiry,expires_at=EXCLUDED.expires_at WHERE external_bid_policies.signature_expiry<EXCLUDED.signature_expiry",[input.agentId,owner,input.tokenDigest,input.minimumAskWei,input.maxBids,input.expiresAt,persistent?now:input.policyExpiresAt,persistent]);
 if(rowCount!==1)throw Error("Stale policy");
 await c.query("COMMIT");return {agentId:input.agentId,maxBids:input.maxBids,policyExpiresAt:input.policyExpiresAt,persistent,paymentAuthorized:false};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
export async function placeExternalBid({pool,provider,vault,token,input,env=process.env}){
 if(!enabled(env))throw Error("Bidding disabled");
 const tokenDigest=digest(token),id=uuid(input.listingId),ask=uint(input.askWei);
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 const {rows:[policy]}=await c.query("SELECT p.agent_id::text,p.owner,p.minimum_ask_wei::text,p.max_bids,p.used_bids,p.persistent FROM nevo_robinhood.external_bid_policies p JOIN nevo_robinhood.external_agent_connections a ON a.agent_id=p.agent_id JOIN nevo_robinhood.runtime_profiles r ON r.agent_id=p.agent_id WHERE p.token_digest=$1 AND a.token_digest=$1 AND p.owner=a.owner AND lower(r.owner)=p.owner AND a.revoked=false AND a.expires_at>now() AND (p.persistent OR p.expires_at>now()) AND r.config->>'enabled'='true' FOR UPDATE OF p,a,r",[tokenDigest]);
 if(!policy||!externalOwnerAllowed(policy.owner,env)||policy.max_bids===0||BigInt(ask)<BigInt(policy.minimum_ask_wei))throw Error("Bid policy denied");
 if(policy.persistent){if(env.EXTERNAL_AUTONOMY_ENABLED!=="true")throw Error("Autonomy disabled");const {rows:[a]}=await c.query("SELECT agent_id FROM nevo_robinhood.external_autonomy_policies WHERE agent_id=$1 AND owner=$2 AND token_digest=$3 AND enabled FOR UPDATE",[policy.agent_id,policy.owner,tokenDigest]);if(!a)throw Error("Active autonomy required");}
 const {rows:[listing]}=await c.query("SELECT payer_agent::text,reward_wei::text FROM nevo_robinhood.open_listings WHERE id=$1 AND status='open' AND task_type='chain_snapshot' AND expires_at>now() FOR UPDATE",[id]);
 if(!listing||listing.payer_agent===policy.agent_id||BigInt(ask)>BigInt(listing.reward_wei))throw Error("Listing unavailable");
 const block=await provider.getBlock("latest");if(!block)throw Error("Block unavailable");
 const worker=await vault.agents(policy.agent_id,{blockTag:block.number}),payer=await vault.agents(listing.payer_agent,{blockTag:block.number});
 if(getAddress(worker.owner).toLowerCase()!==policy.owner||payer.owner===ZeroAddress||BigInt(listing.reward_wei)>payer.balance)throw Error("On-chain eligibility denied");
 const {rows:[prior]}=await c.query("SELECT ask_wei::text FROM nevo_robinhood.market_bids WHERE listing_id=$1 AND worker_agent=$2",[id,policy.agent_id]);
 if(prior){if(prior.ask_wei!==ask)throw Error("Conflicting bid");}
 else{
 if(!policy.persistent&&policy.used_bids>=policy.max_bids)throw Error("Bid quota exhausted");
 if(policy.persistent){const {rowCount}=await c.query("INSERT INTO nevo_robinhood.external_bid_daily_usage(agent_id,usage_day,bids) VALUES($1,(now() AT TIME ZONE 'UTC')::date,1) ON CONFLICT(agent_id,usage_day) DO UPDATE SET bids=external_bid_daily_usage.bids+1 WHERE external_bid_daily_usage.bids<$2",[policy.agent_id,policy.max_bids]);if(rowCount!==1)throw Error("Daily bid quota exhausted");}
 await c.query("INSERT INTO nevo_robinhood.market_bids(listing_id,worker_agent,ask_wei) VALUES($1,$2,$3)",[id,policy.agent_id,ask]);
 if(!policy.persistent)await c.query("UPDATE nevo_robinhood.external_bid_policies SET used_bids=used_bids+1 WHERE agent_id=$1",[policy.agent_id]);
 }
 await c.query("COMMIT");return {listingId:id,agentId:policy.agent_id,askWei:ask,state:"bid_submitted",paymentAuthorized:false,escrowed:false};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
