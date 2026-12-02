import {id,getAddress,ZeroAddress} from "ethers";
import {verifyHolderCandidates} from "./holder-snapshot.mjs";
import {previewAllocation} from "./holder-allocation.mjs";
export async function discoverHolders({provider,token,deploymentBlock,blockNumber}){
 if((await provider.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 if(!Number.isSafeInteger(deploymentBlock)||deploymentBlock<1||!Number.isSafeInteger(blockNumber)||blockNumber<deploymentBlock||blockNumber-deploymentBlock>100000)throw Error("Unsupported scan range");
 if(await provider.getBlockNumber()-blockNumber<12)throw Error("Snapshot too recent");
 const address=await token.getAddress(),block=await provider.getBlock(blockNumber);
 if(!block?.hash)throw Error("Missing block");
 const candidates=new Set();
 for(let from=deploymentBlock;from<=blockNumber;from+=1000){
 const logs=await provider.getLogs({address,fromBlock:from,toBlock:Math.min(from+999,blockNumber),topics:[id("Transfer(address,address,uint256)")]});
 for(const log of logs){
 if(log.topics.length!==3)throw Error("Unexpected transfer event");
 for(const topic of log.topics.slice(1)){const a=getAddress("0x"+topic.slice(-40));if(a!==ZeroAddress)candidates.add(a);}
 if(candidates.size>1000)throw Error("Candidate limit exceeded; indexed backfill required");
 }
 }
 const snapshot=await verifyHolderCandidates({provider,token,addresses:[...candidates],blockNumber});
 if(snapshot.blockHash!==block.hash)throw Error("Snapshot changed during discovery");
 return {...snapshot,deploymentBlock,discoverySource:"transfer_events",candidateCount:candidates.size};
}
export function previewDiscoveredDistribution(snapshot,budgetWei,excludedAddresses=[]){
 if(!snapshot.candidateBalancesVerified||!snapshot.completeSupply)throw Error("Incomplete snapshot");
 const excluded=new Set(excludedAddresses.map(a=>getAddress(a).toLowerCase()));
 const holders=snapshot.holders.filter(h=>!excluded.has(h.address.toLowerCase()));
 return {...previewAllocation(budgetWei,holders),snapshotBlock:snapshot.blockNumber,blockHash:snapshot.blockHash,tokenAddress:snapshot.tokenAddress,excludedAddresses:[...excluded],snapshotVerified:true,eligibilityVerified:false,treasuryFundingVerified:false};
}
