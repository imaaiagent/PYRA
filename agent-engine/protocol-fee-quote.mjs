// Pure quote only. No signer, treasury transfer, journal or database access.
// The agreed worker reward is preserved; the platform fee is an explicit
// additional payer expense. No default rate, treasury or implicit opt-in.
import {getAddress,ZeroAddress} from "ethers";
const wei=x=>{if(typeof x!=="string"||! /^(0|[1-9][0-9]{0,77})$/.test(x)||BigInt(x)>=2n**256n)throw Error("Invalid wei");return BigInt(x);};
export function quoteProtocolFee({rewardWei,maxNetworkFeeWei,feeBps,treasuryAddress,maxTotalWei}){
 const reward=wei(rewardWei),gas=wei(maxNetworkFeeWei),limit=wei(maxTotalWei);
 if(reward<=0n||!Number.isSafeInteger(feeBps)||feeBps<0||feeBps>10000)throw Error("Invalid fee terms");
 const treasury=getAddress(treasuryAddress);
 if(treasury===ZeroAddress)throw Error("Invalid treasury");
 const fee=reward*BigInt(feeBps)/10000n,total=reward+gas+fee;
 if(total>=2n**256n)throw Error("Total overflow");
 return {rewardWei:String(reward),feeBps,platformFeeWei:String(fee),maxNetworkFeeWei:String(gas),maximumTotalWei:String(total),ownerTotalCapWei:String(limit),withinOwnerCap:total<=limit,treasuryAddress:treasury,collectionEnabled:false,paymentAuthorized:false,broadcast:false};
}

// VERION's selected protocol rate: 20 basis points = 0.2% of worker reward.
// Treasury and total spending cap remain explicit. Quote is not collection.
export const VERION_PROTOCOL_FEE_BPS=20;
export function quoteVerionProtocolFee({rewardWei,maxNetworkFeeWei,treasuryAddress,maxTotalWei}){
 return quoteProtocolFee({rewardWei,maxNetworkFeeWei,treasuryAddress,maxTotalWei,feeBps:VERION_PROTOCOL_FEE_BPS});
}

// Approved public recipient. Pin the address and require explicit environment
// configuration; a missing or mismatched recipient cannot produce a configured quote.
export const VERION_APPROVED_TREASURY=getAddress("0x5eBC4D1fb9dF0018174AcdA8Ce61fB5102227644");
function configuredTreasury(env){
 try{
 const a=getAddress(env.VERION_PROTOCOL_TREASURY_ADDRESS);
 return a===VERION_APPROVED_TREASURY?a:null;
 }catch{return null;}
}
export function quoteConfiguredVerionProtocolFee({rewardWei,maxNetworkFeeWei,maxTotalWei},env=process.env){
 const treasuryAddress=configuredTreasury(env);
 if(!treasuryAddress)throw Error("Approved treasury not configured");
 return quoteVerionProtocolFee({rewardWei,maxNetworkFeeWei,maxTotalWei,treasuryAddress});
}
// Public configuration, not a receipt or a claim of revenue.
export function protocolFeePolicy(env=process.env){
 const treasuryAddress=configuredTreasury(env);
 return {feeBps:VERION_PROTOCOL_FEE_BPS,feePercent:"0.2",basis:"worker_reward",chargedTo:"payer",workerRewardDeduction:false,collectionEnabled:false,treasuryConfigured:treasuryAddress!==null,treasuryAddress,mode:"quote_only"};
}
