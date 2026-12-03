import {Wallet} from "ethers";
// Never log the input or errors originating from JSON parsing or wallet construction.
export function loadSettlementOperators(value,provider){
 let configured;
 try{configured=JSON.parse(value||"{}");}catch{throw Error("SETTLEMENT_KEYS_JSON_INVALID");}
 if(!configured||Array.isArray(configured)||typeof configured!=="object"||Object.keys(configured).length<1||Object.keys(configured).length>10)throw Error("SETTLEMENT_KEYS_MAP_INVALID");
 const operators=new Map();
 for(const [id,key] of Object.entries(configured)){
 if(!/^[1-9][0-9]{0,77}$/.test(id)||BigInt(id)>=2n**256n||typeof key!=="string"||!/^(?:0x)?[0-9a-fA-F]{64}$/.test(key))throw Error("SETTLEMENT_KEY_FORMAT_INVALID");
 try{operators.set(id,new Wallet(key.startsWith("0x")?key:"0x"+key,provider));}catch{throw Error("SETTLEMENT_KEY_INVALID");}
 }
 return operators;
}
