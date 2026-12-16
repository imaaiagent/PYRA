import {getAddress,ZeroAddress,Interface,keccak256} from "ethers";
const addr=x=>getAddress(x).toLowerCase();
const routerAbi=new Interface(["function configure(uint256 payer,(address verifier,uint256 maxPayment,uint256 dailyLimit,uint256 totalLimit,uint256 expiresAt) terms,uint256[] workers)","function withdrawGas(uint256 payer,uint256 amount)"]);
const uint=x=>{if(typeof x!=="bigint"||x<0n||x>=2n**256n)throw Error("Invalid amount");return x;};
// The shared router remains the vault operator. The EOA pays network fees,
// but cannot spend vault funds directly. A verifier voucher is still required.
// Pure unsigned preview; never creates a key, signs, submits or changes policy.
export function previewStandardAgentSettlement({owner,router,vault,verifier,gasWallet,agentId,recipients,maxReward,dailyReward,totalReward,expiresAt,now,observed}){
 owner=addr(owner);router=addr(router);vault=addr(vault);verifier=addr(verifier);gasWallet=addr(gasWallet);
 if([owner,router,vault,verifier,gasWallet].includes(ZeroAddress)||new Set([owner,router,vault,verifier,gasWallet]).size!==5)throw Error("Distinct nonzero roles required");
 if(!observed||observed.chainId!==4663||observed.reviewedCode!==true||observed.legacyBroadcastDisabled!==true||observed.unresolvedPayments!==0||observed.unresolvedVouchers!==0||observed.unresolvedUserOps!==0)throw Error("Existing activity or unverified deployment");
 if(addr(observed.owner)!==owner||addr(observed.operator)!==router||addr(observed.routerVault)!==vault||addr(observed.gasWallet)!==gasWallet||observed.gasWalletCode!=="0x"||observed.signerBindingVerified!==true)throw Error("Unverified owner, router or dedicated signer");
 for(const x of [agentId,maxReward,dailyReward,totalReward,observed.vaultBalance,observed.vaultMaxPayment,observed.vaultDailyLimit,observed.gasEscrow,observed.gasWalletBalance])uint(x);
 if(agentId===0n||maxReward===0n||maxReward>dailyReward||dailyReward>totalReward||totalReward>observed.vaultBalance||maxReward>observed.vaultMaxPayment||dailyReward>observed.vaultDailyLimit)throw Error("Reward limits exceed current vault authority");
 if(!Number.isSafeInteger(now)||!Number.isSafeInteger(expiresAt)||expiresAt<=now||expiresAt-now>7*86400)throw Error("Invalid expiry");
 if(!Array.isArray(recipients)||!recipients.length||recipients.length>32||recipients.some((v,i)=>uint(v)===0n||v===agentId||(i>0&&v<=recipients[i-1])))throw Error("Invalid recipients");
 const tx=(label,data)=>({label,from:owner,to:router,value:"0",chainId:4663,data});
 const transactions=[tx("Configure bounded voucher settlement without fixed gas bounty",routerAbi.encodeFunctionData("configure",[agentId,[verifier,maxReward,dailyReward,totalReward,expiresAt],recipients]))];
 if(observed.gasEscrow>0n)transactions.push(tx("Return unused gas escrow to owner",routerAbi.encodeFunctionData("withdrawGas",[agentId,observed.gasEscrow])));
 return {mode:"standard_eoa",status:"unsigned_review_only",transactions,gasWallet,gasWalletBalanceWei:String(observed.gasWalletBalance),requiresIndividualContract:false,vaultOperatorChanged:false,gasFundingIncluded:false,protocolFeeWei:"0",paymentAuthorized:false,broadcast:false,requiresFreshReviewBeforeEachStep:true};
}
// A funded EOA pays the transaction directly; no fixed reimbursement and no
// platform subsidy. Additional rollup fees must be bounded independently.
export function assessStandardAgentGas({gasLimit,maxFeePerGas,additionalFeeUpperBoundWei,ownerGasCapWei,walletBalanceWei}){
 for(const x of [gasLimit,maxFeePerGas,additionalFeeUpperBoundWei,ownerGasCapWei,walletBalanceWei])uint(x);
 if(gasLimit===0n||maxFeePerGas===0n||ownerGasCapWei===0n)throw Error("Invalid gas cap");
 const maximumGasWei=gasLimit*maxFeePerGas+additionalFeeUpperBoundWei;
 return {status:maximumGasWei>ownerGasCapWei?"owner_gas_cap_exceeded":maximumGasWei>walletBalanceWei?"agent_gas_insufficient":"gas_covered",maximumGasWei,paymentAuthorized:false,broadcast:false};
}
