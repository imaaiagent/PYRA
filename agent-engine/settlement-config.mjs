import {getAddress,verifyMessage,ZeroAddress} from "ethers";
import {settlementPolicyMessage} from "./settlement-policy.mjs";
import {externalOwnerAllowed} from "./external-agents.mjs";
export async function configureSettlement({pool,provider,vault,input,sessionOwner,env=process.env,now=Math.floor(Date.now()/1000)}){
 if(!input||Object.keys(input).sort().join(",")!=="agentId,dailyBudgetWei,enabled,maxGasWei,maxPaymentWei,nonce,operator,signature,totalBudgetWei,validUntil")throw Error("Invalid settlement input");
 const {signature,...policy}=input;
 if(typeof signature!=="string"||signature.length>200)throw Error("Invalid signature");
 const message=settlementPolicyMessage(policy);
 if(policy.validUntil<=now||policy.validUntil>now+30*86400||Math.abs(policy.nonce-now)>300)throw Error("Invalid consent window");
 if(policy.enabled&&(env.SETTLEMENT_POLICY_ENABLED!=="true"||env.EXTERNAL_AGENT_ENABLED!=="true"||env.EXTERNAL_AGENT_ACCESS_MODE!=="pilot"))throw Error("Settlement consent unavailable");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const owner=getAddress(verifyMessage(message,signature)).toLowerCase();
 if(typeof sessionOwner!=="string"||sessionOwner.toLowerCase()!==owner)throw Error("Owner session mismatch");
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 const {rows:[profile]}=await c.query("SELECT owner FROM nevo_robinhood.runtime_profiles WHERE agent_id=$1 FOR UPDATE",[policy.agentId]);
 const agent=await vault.agents(policy.agentId);
 if(!profile)throw Error("Agent runtime profile required");
 if(getAddress(profile.owner).toLowerCase()!==owner||getAddress(agent.owner).toLowerCase()!==owner||agent.owner===ZeroAddress)throw Error("Owner mismatch");
 if(policy.enabled&&!externalOwnerAllowed(owner,env))throw Error("Owner not in settlement pilot");
 if(policy.enabled&&(getAddress(policy.operator)!==getAddress(agent.operator)||getAddress(agent.operator)===ZeroAddress||getAddress(agent.operator).toLowerCase()===owner||BigInt(policy.maxPaymentWei)>agent.maxPayment||BigInt(policy.dailyBudgetWei)>agent.dailyLimit))throw Error("Operator or vault limit mismatch");
 const {rowCount}=await c.query("INSERT INTO nevo_robinhood.settlement_policies(agent_id,owner,policy,signature,nonce) VALUES($1,$2,$3::jsonb,$4,$5) ON CONFLICT(agent_id) DO UPDATE SET owner=EXCLUDED.owner,policy=EXCLUDED.policy,signature=EXCLUDED.signature,nonce=EXCLUDED.nonce,authorized_at=now(),updated_at=now() WHERE settlement_policies.nonce<EXCLUDED.nonce",[policy.agentId,owner,JSON.stringify(policy),signature,policy.nonce]);
 if(rowCount!==1)throw Error("Stale settlement consent");
 await c.query("COMMIT");
 return {agentId:policy.agentId,enabled:policy.enabled,nonce:policy.nonce,validUntil:policy.validUntil,paymentExecuted:false};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}

const safeConsentErrors=new Set(["Invalid settlement input","Invalid signature","Invalid settlement amount","Invalid settlement policy","Invalid consent window","Settlement consent unavailable","Wrong chain","Owner session mismatch","Agent runtime profile required","Owner mismatch","Owner not in settlement pilot","Operator or vault limit mismatch","Stale settlement consent"]);
export function settlementConsentError(e){return safeConsentErrors.has(e?.message)?e.message:"Consent verification unavailable";}
