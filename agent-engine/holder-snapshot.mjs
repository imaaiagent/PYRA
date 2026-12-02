import {getAddress,ZeroAddress} from "ethers";
export async function verifyHolderCandidates({provider,token,addresses,blockNumber}){
 if((await provider.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 if(!Number.isSafeInteger(blockNumber)||blockNumber<1||!Array.isArray(addresses)||!addresses.length||addresses.length>1000)throw Error("Invalid snapshot");
 const head=await provider.getBlockNumber();if(head-blockNumber<12)throw Error("Snapshot too recent");
 const block=await provider.getBlock(blockNumber);if(!block?.hash)throw Error("Missing block");
 const seen=new Set(),holders=[];
 for(const raw of addresses){
 const address=getAddress(raw);if(address===ZeroAddress||seen.has(address))throw Error("Duplicate or zero address");seen.add(address);
 }
 const supply=await token.totalSupply({blockTag:blockNumber});
 for(const address of seen){const balance=await token.balanceOf(address,{blockTag:blockNumber});if(balance>0n)holders.push({address,balanceWei:balance.toString()});}
 const observed=holders.reduce((s,h)=>s+BigInt(h.balanceWei),0n);
 if(observed>supply)throw Error("Inconsistent supply");
 const end=await provider.getBlock(blockNumber);if(end?.hash!==block.hash)throw Error("Snapshot block changed");
 return {chainId:99901,blockNumber,blockHash:block.hash,tokenAddress:await token.getAddress(),holders,totalSupplyWei:supply.toString(),observedSupplyWei:observed.toString(),candidateBalancesVerified:true,completeSupply:observed===supply,eligibilityVerified:false,paymentAuthorized:false};
}
