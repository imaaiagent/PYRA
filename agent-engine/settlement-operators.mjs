import {Wallet,getAddress,ZeroAddress} from "ethers";
// Never log inputs or errors originating from JSON parsing or wallet construction.
function operatorFrom(id,value,provider){
 if(typeof id!=="string"||!/^[1-9][0-9]{0,77}$/.test(id)||BigInt(id)>=2n**256n)throw Error("SETTLEMENT_AGENT_ID_INVALID");
 if(typeof value!=="string")throw Error("SETTLEMENT_KEY_FORMAT_INVALID");
 const key=value.trim().replace(/^0[xX]/,"");
 if(/^[0-9a-fA-F]{40}$/.test(key))throw Error("SETTLEMENT_KEY_IS_PUBLIC_ADDRESS");
 if(key.length!==64)throw Error("SETTLEMENT_KEY_LENGTH_INVALID");
 if(!/^[0-9a-fA-F]{64}$/.test(key))throw Error("SETTLEMENT_KEY_FORMAT_INVALID");
 try{return new Wallet("0x"+key,provider);}catch{throw Error("SETTLEMENT_KEY_INVALID");}
}
export function loadSettlementOperators(value,provider){
 let configured;
 try{configured=JSON.parse(value||"{}");}catch{throw Error("SETTLEMENT_KEYS_JSON_INVALID");}
 if(!configured||Array.isArray(configured)||typeof configured!=="object"||Object.keys(configured).length<1||Object.keys(configured).length>10)throw Error("SETTLEMENT_KEYS_MAP_INVALID");
 return new Map(Object.entries(configured).map(([id,key])=>[id,operatorFrom(id,key,provider)]));
}
export function loadSettlementOperatorsFromEnv(env,provider){
 const id=env.SETTLEMENT_OPERATOR_AGENT_ID,key=env.SETTLEMENT_OPERATOR_PRIVATE_KEY;
 // Explicit single-operator configuration takes precedence; incomplete config fails closed.
 if(id!==undefined||key!==undefined){
 if(!id||!key)throw Error("SETTLEMENT_SINGLE_OPERATOR_INCOMPLETE");
 return new Map([[id,operatorFrom(id,key,provider)]]);
 }
 return loadSettlementOperators(env.SETTLEMENT_OPERATOR_KEYS_JSON,provider);
}

// Check dedicated operator binding and gas balance without signing or broadcasting.
// Report fixed diagnostic codes and, for mismatches, only normalized public addresses. Never report key material.
export async function inspectSettlementOperators({operators,vault,provider}){
 const eligible=new Map(),results=[],mismatches=[],counts=new Map();
 for(const signer of operators.values()){const address=getAddress(await signer.getAddress());counts.set(address,(counts.get(address)||0)+1);}
 for(const [agentId,signer] of operators){
  let status="unavailable";
  try{
   const address=getAddress(await signer.getAddress()),agent=await vault.agents(agentId);
   const owner=getAddress(agent.owner),operator=getAddress(agent.operator);
   if(counts.get(address)!==1)status="shared_operator";
   else if(owner===ZeroAddress||operator===ZeroAddress)status="agent_unconfigured";
   else if(address===owner)status="owner_wallet_disallowed";
   else if(address!==operator){status="operator_mismatch";mismatches.push({agentId,configuredAddress:address,expectedAddress:operator});}
   else if(await provider.getBalance(address)<=0n)status="no_operator_gas";
   else {status="ready";eligible.set(agentId,signer);}
  }catch{status="unavailable";}
  results.push({agentId,status});
 }
 return {eligible,results,mismatches};
}
