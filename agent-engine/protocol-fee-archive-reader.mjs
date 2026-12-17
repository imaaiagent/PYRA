// Separate, explicitly configured historical reader. Never routes a live
// settlement or signer request through this endpoint. Do not log its URL.
import {JsonRpcProvider} from "ethers";
const deny=()=>Error("Archive reader unavailable");
export function validateIncidentArchiveUrl(value){
 if(typeof value!=="string"||value.length>512)throw deny();
 const u=new URL(value);
 // Initial reviewed provider: Robinhood mainnet on Alchemy. A new provider
 // needs its own review; do not send voucher calldata to arbitrary hosts.
 if(u.protocol!=="https:"||u.hostname!=="robinhood-mainnet.g.alchemy.com"||u.port||u.username||u.password||u.search||u.hash||!/^\/v2\/[A-Za-z0-9_-]{10,160}$/.test(u.pathname))throw deny();
 return u.toString();
}
export async function openIncidentArchiveReader({primary,block,env={},makeProvider=url=>new JsonRpcProvider(url,4663,{batchMaxCount:1})}={}){
 if(!env.VERION_ARCHIVE_RPC_URL)return {reader:primary,source:"primary",close:()=>{}};
 if(!block?.hash||!Number.isSafeInteger(block.number)||!Number.isSafeInteger(block.timestamp))throw deny();
 const url=validateIncidentArchiveUrl(env.VERION_ARCHIVE_RPC_URL);
 const reader=makeProvider(url);
 try{
  if((await primary.getNetwork()).chainId!==4663n||(await reader.getNetwork()).chainId!==4663n)throw deny();
  const [a,b]=await Promise.all([primary.getBlock(block.number),reader.getBlock(block.number)]);
  if(a?.hash!==block.hash||b?.hash!==block.hash||a.timestamp!==block.timestamp||b.timestamp!==block.timestamp||a.baseFeePerGas!==block.baseFeePerGas||b.baseFeePerGas!==block.baseFeePerGas)throw deny();
  return {reader,source:"archive",close:()=>reader.destroy?.()};
 }catch{reader.destroy?.();throw deny();}
}
