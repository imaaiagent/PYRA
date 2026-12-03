import {Wallet} from "ethers";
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
