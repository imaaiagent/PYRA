import {getAddress,Interface,ZeroAddress} from "ethers";
const addr=x=>{const a=getAddress(x).toLowerCase();if(a===ZeroAddress)throw Error("Zero address");return a;};
const uint=x=>{if(typeof x!=="bigint"||x<0n||x>=2n**256n)throw Error("Invalid integer");return x;};
const routerAbi=new Interface(["function configure(uint256 payer,(address verifier,uint256 maxPayment,uint256 dailyLimit,uint256 totalLimit,uint256 expiresAt) terms,uint256[] workers)","function withdrawGas(uint256 payer,uint256 amount)"]);
const factoryAbi=new Interface(["function createAccount(address owner,uint256 agentId)"]);
const accountAbi=new Interface(["function configureSession(address key,address router,bytes32 routerHash,uint256 payer,uint256 maxReward,uint256 totalReward,uint256 maxGas,uint256 totalGas,uint48 expiresAt,uint256[] recipients)"]);
// Quote only. A positive fee cannot be collected by the currently deployed router.
export function quoteAgentCosts({rewardWei,maximumGasWei,feeBps,ownerMaxFeeWei,ownerTotalCapWei}){
 for(const v of [rewardWei,maximumGasWei,ownerMaxFeeWei,ownerTotalCapWei])uint(v);
 if(rewardWei===0n||maximumGasWei===0n||!Number.isInteger(feeBps)||feeBps<0||feeBps>10000)throw Error("Invalid quote");
 const protocolFeeWei=(rewardWei*BigInt(feeBps)+9999n)/10000n;
 const totalWei=rewardWei+maximumGasWei+protocolFeeWei;
 return {workerRewardWei:rewardWei,maximumGasWei,protocolFeeWei,totalWei,withinOwnerCaps:protocolFeeWei<=ownerMaxFeeWei&&totalWei<=ownerTotalCapWei,collectionSupported:protocolFeeWei===0n,paymentAuthorized:false};
}
// Explicit unsigned proposal for review. A caller must derive observed values
// from pinned, canonical reads. No RPC mutation or wallet action is performed.
export function planExistingVaultMigration({owner,account,factory,router,vault,verifier,sessionKey,payer,recipients,routerCodeHash,now,expiresAt,rewardPerJob,dailyReward,totalReward,maxGas,totalGas,observed,feeBps=0}){
 owner=addr(owner);account=addr(account);factory=addr(factory);router=addr(router);vault=addr(vault);verifier=addr(verifier);sessionKey=addr(sessionKey);
 if(new Set([owner,account,factory,router,vault,verifier,sessionKey]).size!==7)throw Error("Distinct roles required");
 if(feeBps!==0)throw Error("Fee collection not supported by existing router");
 if(!observed||observed.chainId!==4663||observed.unresolvedPayments!==0||observed.unresolvedVouchers!==0||observed.unresolvedUserOps!==0||observed.legacyBroadcastDisabled!==true||observed.reviewedCode!==true)throw Error("Migration readiness blocked");
 if(addr(observed.owner)!==owner||addr(observed.operator)!==router||addr(observed.predictedAccount)!==account)throw Error("Observed ownership mismatch");
 if(!/^0x[0-9a-f]{64}$/i.test(routerCodeHash)||routerCodeHash.toLowerCase()!==observed.routerCodeHash?.toLowerCase())throw Error("Router identity mismatch");
 for(const v of [payer,rewardPerJob,dailyReward,totalReward,maxGas,totalGas,observed.vaultBalanceWei,observed.gasEscrowWei,observed.vaultDailyLimitWei,observed.vaultMaxPaymentWei])uint(v);
 if(payer===0n||rewardPerJob===0n||rewardPerJob>dailyReward||dailyReward>totalReward||totalReward>observed.vaultBalanceWei||dailyReward>observed.vaultDailyLimitWei||rewardPerJob>observed.vaultMaxPaymentWei||maxGas===0n||maxGas>totalGas)throw Error("Policy exceeds existing limits");
 if(!Number.isSafeInteger(now)||!Number.isSafeInteger(expiresAt)||expiresAt<=now||expiresAt-now>604800)throw Error("Invalid expiry");
 if(!Array.isArray(recipients)||!recipients.length||recipients.length>32||recipients.some((v,i)=>uint(v)===0n||v===payer||(i>0&&v<=recipients[i-1])))throw Error("Invalid recipients");
 const tx=(label,to,data)=>({label,to,data,value:"0",from:owner,chainId:4663});
 const transactions=[];
 // Changing policy invalidates old vouchers and removes fixed gas bounty.
 transactions.push(tx("Disable fixed bounty and configure new router epoch",router,routerAbi.encodeFunctionData("configure",[payer,[verifier,rewardPerJob,dailyReward,totalReward,expiresAt],recipients])));
 if(observed.gasEscrowWei>0n)transactions.push(tx("Return unused gas escrow to vault owner",router,routerAbi.encodeFunctionData("withdrawGas",[payer,observed.gasEscrowWei])));
 if(observed.accountDeployed===false)transactions.push(tx("Create deterministic agent account",factory,factoryAbi.encodeFunctionData("createAccount",[owner,payer])));
 else if(observed.accountDeployed!==true||addr(observed.accountOwner)!==owner)throw Error("Account ownership unverified");
 transactions.push(tx("Configure bounded session",account,accountAbi.encodeFunctionData("configureSession",[sessionKey,router,routerCodeHash,payer,rewardPerJob,totalReward,maxGas,totalGas,expiresAt,recipients])));
 return {status:"unsigned_review_only",transactions,vaultFundsMoved:false,gasEscrowRefundWei:String(observed.gasEscrowWei),accountFundingIncluded:false,paymentAuthorized:false,requiresFreshReviewBeforeEachStep:true};
}
