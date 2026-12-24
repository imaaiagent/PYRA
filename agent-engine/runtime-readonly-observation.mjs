// Owner-scoped, on-demand observation. SELECT + public chain reads only.
// No scheduler, signer, inference, persistence, reservations, or settlement execution.
const address=v=>typeof v==="string"&&/^0x[0-9a-f]{40}$/i.test(v)?v.toLowerCase():null;
const zero="0x"+"0".repeat(40);
const uint=v=>typeof v==="bigint"&&v>=0n&&v<2n**256n;
const amount=v=>typeof v==="string"&&/^(0|[1-9][0-9]{0,77})$/.test(v)&&BigInt(v)<2n**256n;
const idValid=v=>amount(v)&&v!=="0";
const gasUnits=150000;
const classifyCode=code=>typeof code!=="string"||!/^0x(?:[0-9a-f]{2})*$/i.test(code)?"unavailable":code==="0x"?"eoa":/^0xef0100[0-9a-f]{40}$/i.test(code)?"delegated":"contract";
export async function readRuntimeObservation({pool,provider,vault,owner,agentId,clock=Date.now}){
 owner=address(owner);
 if(!owner||owner===zero||!idValid(agentId)||(await provider.getNetwork()).chainId!==4663n)throw Error("Invalid observation scope");
 const block=await provider.getBlock("latest");
 if(!block||!Number.isSafeInteger(block.number)||block.number<0||!/^0x[0-9a-f]{64}$/i.test(block.hash??"")||!Number.isSafeInteger(block.timestamp)||block.timestamp<=0)throw Error("Observation block unavailable");
 const agent=await vault.agents(agentId,{blockTag:block.number});
 if(address(agent.owner)!==owner)return null;
 if(!uint(agent.balance))throw Error("Invalid vault balance");
 const operator=address(agent.operator);
 if(operator===null)throw Error("Invalid operator");
 const dedicated=operator!==zero&&operator!==owner;
 const [{rows},gas,fee,code]=await Promise.all([
  pool.query("SELECT config FROM nevo_robinhood.runtime_profiles WHERE agent_id=$1 AND lower(owner)=$2",[agentId,owner]),
  dedicated?provider.getBalance(operator,block.number).catch(()=>null):null,
  provider.getFeeData().catch(()=>null),
  dedicated?provider.getCode(operator,block.number).catch(()=>null):null
 ]);
 const operatorAccountType=operator===zero?"not_configured":operator===owner?"owner_wallet":classifyCode(code);
 const operatorBalance=uint(gas)?gas:null;
 // A contract or delegated account's ETH balance cannot establish signer gas funding.
 const gasBalance=operatorAccountType==="eoa"?operatorBalance:null;
 const quotedPrice=fee?.maxFeePerGas??fee?.gasPrice;
 const price=uint(quotedPrice)&&quotedPrice>0n&&quotedPrice*BigInt(gasUnits)<2n**256n?quotedPrice:null;
 const estimate=price===null?null:price*BigInt(gasUnits);
 // Never expose a record for an owner who lost ownership during the read.
 const current=await vault.agents(agentId);
 if(address(current.owner)!==owner)return null;
 if((await provider.getBlock(block.number))?.hash!==block.hash)throw Error("Observation block changed");
 const config=rows[0]?.config;
 const valid=config&&typeof config.enabled==="boolean"&&["capitalReserveWei","gasReserveWei","maxGasWei"].every(k=>amount(config[k]))&&config.maxGasWei!=="0"&&BigInt(config.gasReserveWei)>=BigInt(config.maxGasWei);
 const profileStatus=!config?"not_configured":!valid?"unavailable":config.enabled?"enabled":"paused";
 const blockers=[];
 if(profileStatus==="not_configured")blockers.push("runtime_not_configured");
 else if(profileStatus==="unavailable")blockers.push("runtime_configuration_unavailable");
 else {
  if(!config.enabled)blockers.push("paused_by_owner");
  if(agent.balance<BigInt(config.capitalReserveWei))blockers.push("capital_below_reserve");
  if(!dedicated)blockers.push("dedicated_operator_required");
  else if(operatorAccountType!=="eoa")blockers.push(operatorAccountType==="unavailable"?"operator_type_unavailable":"legacy_operator_not_plain_eoa");
  else if(gasBalance===null)blockers.push("operator_balance_unavailable");
  else if(gasBalance<BigInt(config.gasReserveWei))blockers.push("gas_wallet_below_reserve");
  if(estimate===null)blockers.push("gas_quote_unavailable");
  else {
   if(estimate>BigInt(config.maxGasWei))blockers.push("gas_cap_exceeded");
   if(operatorAccountType==="eoa"&&gasBalance!==null&&gasBalance<estimate)blockers.push("gas_insufficient");
  }
 }
 const checks=profileStatus==="not_configured"||profileStatus==="unavailable"?"unavailable":blockers.length?"blocked":"clear";
 return {agentId,owner,mode:"on_demand_readonly",chainId:4663,observedAt:new Date(clock()).toISOString(),blockNumber:block.number,blockHash:block.hash,blockTimestamp:new Date(block.timestamp*1000).toISOString(),vaultBalanceWei:agent.balance.toString(),operatorAccountType,operatorBalanceWei:operatorBalance?.toString()??null,legacyFundingScope:"legacy_advisory_only",capitalReserveWei:valid?config.capitalReserveWei:null,gasReserveWei:valid?config.gasReserveWei:null,maxGasWei:valid?config.maxGasWei:null,operatorGasBalanceWei:gasBalance?.toString()??null,gasPriceWei:price?.toString()??null,gasEstimateWei:estimate?.toString()??null,gasUnitsAssumption:gasUnits,profileStatus,checks,blockers,paymentAuthorized:false,executionAuthorized:false,broadcast:false,storageWritten:false,modelCalled:false};
}
