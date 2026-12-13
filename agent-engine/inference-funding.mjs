import {robinhoodVaultAddress,robinhoodRpcUrl} from "./robinhood-runtime.mjs";
import {getAddress,verifyMessage,ZeroAddress} from "ethers";
const hash=v=>{if(typeof v!=="string"||!/^0x[0-9a-f]{64}$/i.test(v))throw Error("Invalid transaction hash");return v.toLowerCase();};
const address=v=>{const a=getAddress(v).toLowerCase();if(a===ZeroAddress)throw Error("Invalid funding address");return a;};
const uint=v=>{if(typeof v!=="string"||!/^[1-9][0-9]{0,77}$/.test(v)||BigInt(v)>=2n**256n)throw Error("Invalid agent");return v;};
export function fundingMessage({agentId,txHash,recipient}){
 return ["NEVOCOPS inference credit claim","Chain: 4663","Agent: "+uint(agentId),"Transaction: "+hash(txHash),"Recipient: "+address(recipient)].join("\n");
}
// Verify a direct native-token deposit; no credit or transaction is issued here.
export async function verifyFunding({provider,vault,agentId,txHash,signature,recipient,minConfirmations=12}){
 uint(agentId);txHash=hash(txHash);recipient=address(recipient);
 if(!Number.isSafeInteger(minConfirmations)||minConfirmations<12)throw Error("Insufficient confirmation policy");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const [tx,receipt,head]=await Promise.all([provider.getTransaction(txHash),provider.getTransactionReceipt(txHash),provider.getBlockNumber()]);
 if(!tx||!receipt||receipt.status!==1||tx.chainId!==4663n||hash(tx.hash)!==txHash||hash(receipt.hash)!==txHash||tx.blockNumber!==receipt.blockNumber||hash(tx.blockHash)!==hash(receipt.blockHash))throw Error("Unconfirmed deposit");
 if(!Number.isSafeInteger(receipt.blockNumber)||receipt.blockNumber<1||head-receipt.blockNumber+1<minConfirmations)throw Error("Deposit awaiting confirmations");
 if(!tx.to||!receipt.to||address(tx.to)!==recipient||address(receipt.to)!==recipient||tx.data!=="0x"||typeof tx.value!=="bigint"||tx.value<=0n||tx.value>=2n**256n)throw Error("Not a qualifying direct deposit");
 const block=await provider.getBlock(receipt.blockNumber);
 if(!block?.hash||hash(block.hash)!==hash(receipt.blockHash))throw Error("Deposit block changed");
 const sender=address(tx.from);
 if(address(receipt.from)!==sender||sender===recipient||address(verifyMessage(fundingMessage({agentId,txHash,recipient}),signature))!==sender)throw Error("Sender signature required");
 const [historical,current,code]=await Promise.all([vault.agents(agentId,{blockTag:receipt.blockNumber}),vault.agents(agentId),provider.getCode(recipient,receipt.blockNumber)]);
 if(code!=="0x")throw Error("Funding recipient must be a dedicated externally owned account");
 if(address(historical.owner)!==sender||address(current.owner)!==sender)throw Error("Agent ownership mismatch");
 return {chainId:4663,agentId,txHash,sender,recipient,amountWei:tx.value.toString(),blockNumber:receipt.blockNumber,blockHash:hash(block.hash)};
}

// Internal entry point. The recipient and minimum block are trusted deployment settings,
// never request body fields. No HTTP route or deposit instructions are enabled here.
export async function creditVerifiedFunding({pool,provider,vault,input,env=process.env}){
 if(env.INFERENCE_FUNDING_ENABLED!=="true"||!env.INFERENCE_FUNDING_RECIPIENT||!/^[1-9][0-9]*$/.test(env.INFERENCE_FUNDING_START_BLOCK||""))throw Error("Inference funding disabled");
 const startBlock=Number(env.INFERENCE_FUNDING_START_BLOCK);
 if(!Number.isSafeInteger(startBlock))throw Error("Invalid funding start block");
 const receipt=await verifyFunding({provider,vault,agentId:input.agentId,txHash:input.txHash,signature:input.signature,recipient:env.INFERENCE_FUNDING_RECIPIENT});
 if(receipt.blockNumber<startBlock)throw Error("Deposit predates funding activation");
 const client=await pool.connect();
 try{
  await client.query("BEGIN");
  const {rows:[profile]}=await client.query("SELECT owner FROM nevo_robinhood.runtime_profiles WHERE agent_id=$1 FOR UPDATE",[receipt.agentId]);
  if(!profile||address(profile.owner)!==receipt.sender)throw Error("Runtime owner mismatch");
  await client.query("INSERT INTO nevo_robinhood.inference_accounts(agent_id) VALUES($1) ON CONFLICT DO NOTHING",[receipt.agentId]);
  const {rowCount}=await client.query("INSERT INTO nevo_robinhood.inference_funding(chain_id,tx_hash,agent_id,sender,recipient,amount_wei,block_number,block_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(chain_id,tx_hash) DO NOTHING",[receipt.chainId,receipt.txHash,receipt.agentId,receipt.sender,receipt.recipient,receipt.amountWei,receipt.blockNumber,receipt.blockHash]);
  if(rowCount!==1)throw Error("Deposit already credited");
  const {rows:[account]}=await client.query("UPDATE nevo_robinhood.inference_accounts SET available_wei=available_wei+$2,updated_at=now() WHERE agent_id=$1 RETURNING available_wei::text,daily_limit_wei::text",[receipt.agentId,receipt.amountWei]);
  if(!account)throw Error("Inference account unavailable");
  await client.query("COMMIT");
  return {agentId:receipt.agentId,txHash:receipt.txHash,creditedWei:receipt.amountWei,availableWei:account.available_wei,dailyLimitWei:account.daily_limit_wei,paymentAuthorized:false};
 }catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}finally{client.release();}
}

// Read-only public accounting view: no signatures, credentials, or recipient exposed.
export async function inferenceSummary(pool,agentId){
 uint(agentId);
 const {rows:[account]}=await pool.query("SELECT p.agent_id::text,coalesce(a.available_wei,0)::text AS available_wei,coalesce(a.daily_limit_wei,0)::text AS daily_limit_wei FROM nevo_robinhood.runtime_profiles p LEFT JOIN nevo_robinhood.inference_accounts a ON a.agent_id=p.agent_id WHERE p.agent_id=$1",[agentId]);
 if(!account)throw Error("Unknown agent");
 const {rows:[usage]}=await pool.query("SELECT coalesce(sum(actual_wei) FILTER (WHERE state='settled'),0)::text AS settled_wei,coalesce(sum(reserved_wei) FILTER (WHERE state IN ('reserved','uncertain')),0)::text AS reserved_wei,coalesce(sum(CASE WHEN state='settled' THEN actual_wei ELSE reserved_wei END) FILTER (WHERE budget_day=(now() AT TIME ZONE 'UTC')::date AND state IN ('reserved','settled','uncertain')),0)::text AS used_today_wei FROM nevo_robinhood.inference_usage WHERE agent_id=$1",[agentId]);
 return {agentId,availableWei:account.available_wei,dailyLimitWei:account.daily_limit_wei,settledWei:usage.settled_wei,reservedWei:usage.reserved_wei,usedTodayWei:usage.used_today_wei,mode:"accounting_only",paymentAuthorized:false};
}

export function inferenceBudgetMessage({agentId,dailyLimitWei,expiresAt}){
 uint(agentId);
 if(typeof dailyLimitWei!=="string"||!/^(0|[1-9][0-9]{0,77})$/.test(dailyLimitWei)||BigInt(dailyLimitWei)>=2n**256n)throw Error("Invalid daily limit");
 if(!Number.isSafeInteger(expiresAt)||expiresAt<=0)throw Error("Invalid expiry");
 return ["NEVOCOPS inference spending limit","Chain: 4663","Vault: "+robinhoodVaultAddress()+"","Agent: "+agentId,"Daily limit wei: "+dailyLimitWei,"Signature expiry: "+expiresAt].join("\n");
}
export async function configureInferenceBudget({pool,provider,vault,input,now=Math.floor(Date.now()/1000)}){
 const message=inferenceBudgetMessage(input);
 if(input.expiresAt<=now||input.expiresAt>now+300)throw Error("Expired budget authorization");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const owner=address(verifyMessage(message,input.signature));
 const current=await vault.agents(input.agentId);
 if(address(current.owner)!==owner)throw Error("Owner signature required");
 const client=await pool.connect();
 try{
  await client.query("BEGIN");
  const {rows:[profile]}=await client.query("SELECT owner FROM nevo_robinhood.runtime_profiles WHERE agent_id=$1 FOR UPDATE",[input.agentId]);
  if(!profile||address(profile.owner)!==owner)throw Error("Runtime owner mismatch");
  await client.query("INSERT INTO nevo_robinhood.inference_accounts(agent_id) VALUES($1) ON CONFLICT DO NOTHING",[input.agentId]);
  const {rowCount}=await client.query("UPDATE nevo_robinhood.inference_accounts SET daily_limit_wei=$2,budget_signature_expiry=$3,updated_at=now() WHERE agent_id=$1 AND budget_signature_expiry<$3",[input.agentId,input.dailyLimitWei,input.expiresAt]);
  if(rowCount!==1)throw Error("Stale budget authorization");
  await client.query("COMMIT");
  return {agentId:input.agentId,dailyLimitWei:input.dailyLimitWei,automaticInferenceEnabled:false,paymentAuthorized:false};
 }catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}finally{client.release();}
}

// Public availability fails closed until operational funding and reconciliation are approved.
export function fundingAvailability(env=process.env){
 const disabled={enabled:false,chainId:4663,minConfirmations:12,recipient:null};
 if(env.INFERENCE_PUBLIC_FUNDING_ENABLED!=="true"||env.INFERENCE_FUNDING_ENABLED!=="true"||env.INFERENCE_PROVIDER_COST_READY!=="true")return disabled;
 try{
  const recipient=address(env.INFERENCE_FUNDING_RECIPIENT);
  if(!/^[1-9][0-9]*$/.test(env.INFERENCE_FUNDING_START_BLOCK||"")||!Number.isSafeInteger(Number(env.INFERENCE_FUNDING_START_BLOCK)))return disabled;
  return {...disabled,enabled:true,recipient};
 }catch{return disabled;}
}
export async function claimPublicFunding({pool,provider,vault,input,env=process.env}){
 if(!fundingAvailability(env).enabled)throw Error("Public funding disabled");
 if(!input||typeof input.signature!=="string"||!/^0x[0-9a-f]{130}$/i.test(input.signature))throw Error("Invalid signature");
 return creditVerifiedFunding({pool,provider,vault,input,env});
}

// Read-only deposit preflight. Never authorizes or broadcasts a transfer.
export async function prepareFundingDeposit({pool,provider,vault,input,env=process.env}){
 const config=fundingAvailability(env);
 if(!config.enabled||env.INFERENCE_DIRECT_DEPOSIT_ENABLED!=="true")throw Error("Direct deposit disabled");
 const agentId=uint(input.agentId),sender=address(input.sender);
 if(typeof input.amountWei!=="string"||!/^[1-9][0-9]{0,77}$/.test(input.amountWei)||BigInt(input.amountWei)>=2n**256n)throw Error("Invalid deposit amount");
 if(sender===config.recipient)throw Error("Invalid deposit sender");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const block=await provider.getBlock("latest");
 if(!block||block.number<Number(env.INFERENCE_FUNDING_START_BLOCK))throw Error("Funding not active");
 const [agent,code,profile]=await Promise.all([
  vault.agents(agentId,{blockTag:block.number}),
  provider.getCode(config.recipient,block.number),
  pool.query("SELECT owner FROM nevo_robinhood.runtime_profiles WHERE agent_id=$1",[agentId])
 ]);
 if(code!=="0x")throw Error("Invalid funding recipient");
 if(address(agent.owner)!==sender||!profile.rows[0]||address(profile.rows[0].owner)!==sender)throw Error("Agent owner mismatch");
 return {agentId,sender,recipient:config.recipient,amountWei:input.amountWei,chainId:4663,minConfirmations:config.minConfirmations,blockNumber:block.number,paymentAuthorized:false,broadcast:false};
}
