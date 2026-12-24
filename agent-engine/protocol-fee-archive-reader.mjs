// Separate, explicitly configured historical reader. Never routes a live
// settlement or signer request through this endpoint. Do not log its URL.
import {JsonRpcProvider} from "ethers";
const deny=(reason="archive_configuration_invalid")=>Object.assign(Error("Archive reader unavailable"),{archiveReason:reason});
const reasons=new Set(["archive_configuration_invalid","archive_primary_chain_mismatch","archive_chain_mismatch","archive_network_unauthenticated","archive_network_forbidden","archive_rate_limited","archive_network_unavailable","archive_block_unavailable","archive_block_hash_mismatch","archive_block_timestamp_mismatch","archive_block_base_fee_mismatch","archive_primary_block_changed","archive_block_request_failed"]);
export function safeArchiveFailure(error){
 return reasons.has(error?.archiveReason)?error.archiveReason:"archive_network_unavailable";
}
function rpcFailure(error,fallback){
 const status=error?.status??error?.response?.statusCode??error?.response?.status??error?.info?.responseStatus;
 const code=error?.code;
 // Never return or log message, URL, request or response body: these
 // can contain the archive credential.
 if(status===401||code===401)return deny("archive_network_unauthenticated");
 if(status===403||code===403)return deny("archive_network_forbidden");
 if(status===429||code===429)return deny("archive_rate_limited");
 // Ethers may attach only a sanitized HTTP status string.
 const message=typeof error?.shortMessage==="string"?error.shortMessage:"";
 if(/\b401\b/.test(message))return deny("archive_network_unauthenticated");
 if(/\b403\b/.test(message))return deny("archive_network_forbidden");
 if(/\b429\b/.test(message))return deny("archive_rate_limited");
 return deny(fallback);
}
export function validateIncidentArchiveUrl(value){
 if(typeof value!=="string"||value.length>512)throw deny();
 let u;try{u=new URL(value);}catch{throw deny();}
 // Initial reviewed provider: Robinhood mainnet on Alchemy. A new provider
 // needs its own review; do not send voucher calldata to arbitrary hosts.
 if(u.protocol!=="https:"||u.hostname!=="robinhood-mainnet.g.alchemy.com"||u.port||u.username||u.password||u.search||u.hash||!/^\/v2\/[A-Za-z0-9_-]{10,160}$/.test(u.pathname))throw deny();
 return u.toString();
}
export async function openIncidentArchiveReader({primary,block,env={},makeProvider=url=>new JsonRpcProvider(url,4663,{batchMaxCount:1})}={}){
 if(!env.VERION_ARCHIVE_RPC_URL)return {reader:primary,source:"primary",close:()=>{}};
 if(!block?.hash||!Number.isSafeInteger(block.number)||!Number.isSafeInteger(block.timestamp))throw deny();
 const url=validateIncidentArchiveUrl(env.VERION_ARCHIVE_RPC_URL);
 let reader;
 try{
  if((await primary.getNetwork()).chainId!==4663n)throw deny("archive_primary_chain_mismatch");
  try{reader=makeProvider(url);}catch{throw deny("archive_configuration_invalid");}
  let network;
  try{network=await reader.getNetwork();}catch(error){throw rpcFailure(error,"archive_network_unavailable");}
  if(network.chainId!==4663n)throw deny("archive_chain_mismatch");
  const primaryBlock=await primary.getBlock(block.number);
  if(primaryBlock?.hash!==block.hash||primaryBlock.timestamp!==block.timestamp||primaryBlock.baseFeePerGas!==block.baseFeePerGas)throw deny("archive_primary_block_changed");
  let archiveBlock;
  try{archiveBlock=await reader.getBlock(block.number);}catch(error){throw rpcFailure(error,"archive_block_request_failed");}
  if(!archiveBlock)throw deny("archive_block_unavailable");
  if(archiveBlock.hash!==block.hash)throw deny("archive_block_hash_mismatch");
  if(archiveBlock.timestamp!==block.timestamp)throw deny("archive_block_timestamp_mismatch");
  if(archiveBlock.baseFeePerGas!==block.baseFeePerGas)throw deny("archive_block_base_fee_mismatch");
  return {reader,source:"archive",close:()=>reader.destroy?.()};
 }catch(error){reader?.destroy?.();throw deny(safeArchiveFailure(error));}
}
