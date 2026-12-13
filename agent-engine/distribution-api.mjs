import {Contract,getAddress} from "ethers";
import {randomUUID} from "node:crypto";
import {discoverHolders,previewDiscoveredDistribution} from "./holder-discovery.mjs";
let busy=false;
export async function createDistributionDraft(pool,provider,input,env=process.env){
 if(busy)throw Error("Preview already running");
 if(!env.HOLDER_TOKEN_ADDRESS||!env.HOLDER_DEPLOYMENT_BLOCK||env.HOLDER_EXCLUSIONS===undefined)throw Error("Holder configuration missing");
 if(typeof input.budgetWei!=="string"||!/^[1-9][0-9]{0,77}$/.test(input.budgetWei)||BigInt(input.budgetWei)>=2n**256n)throw Error("Invalid budget");
 busy=true;
 try{
 const token=new Contract(getAddress(env.HOLDER_TOKEN_ADDRESS),["function totalSupply() view returns(uint256)","function balanceOf(address) view returns(uint256)"],provider);
 const blockNumber=await provider.getBlockNumber()-12;
 const snapshot=await discoverHolders({provider,token,deploymentBlock:Number(env.HOLDER_DEPLOYMENT_BLOCK),blockNumber});
 const preview=previewDiscoveredDistribution(snapshot,input.budgetWei,env.HOLDER_EXCLUSIONS.split(",").map(s=>s.trim()).filter(Boolean));
 const id=randomUUID();
 await pool.query("INSERT INTO nevo_robinhood.holder_distribution_drafts(id,snapshot_block,token_address,budget_wei,allocations) VALUES($1,$2,$3,$4,$5::jsonb)",[id,blockNumber,snapshot.tokenAddress.toLowerCase(),input.budgetWei,JSON.stringify(preview)]);
 return {id,...preview};
 }finally{busy=false;}
}
export async function distributionHistory(pool){
 const {rows}=await pool.query("SELECT id,snapshot_block,token_address,budget_wei::text,created_at,allocations->>'allocatedWei' AS allocated_wei,allocations->>'remainderWei' AS remainder_wei,jsonb_array_length(allocations->'allocations') AS holder_count FROM nevo_robinhood.holder_distribution_drafts ORDER BY created_at DESC LIMIT 30");
 return {drafts:rows,mode:"preview",paymentAuthorized:false,treasuryFundingVerified:false};
}
