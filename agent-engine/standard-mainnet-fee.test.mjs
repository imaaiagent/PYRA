import {inspectProtocolFeeReceipt} from "./protocol-fee-receipt.mjs";
import {ROUTER_ABI,routerTypedData} from "./router-settlement.mjs";
import {economySummary} from "./economy.mjs";
import {treasurySummary} from "./treasury.mjs";
import {quoteProtocolFee,quoteVerionProtocolFee,VERION_PROTOCOL_FEE_BPS,quoteConfiguredVerionProtocolFee,protocolFeePolicy,VERION_APPROVED_TREASURY} from "./protocol-fee-quote.mjs";
import test from "node:test";import assert from "node:assert/strict";import {Interface,keccak256,Wallet} from "ethers";
import {probeStandardMainnetFee,auditStandardMainnetFeeReceipt,previewStandardMainnetBudget,reviewDynamicGasBudget,selectBudgetedFee} from "./standard-mainnet-fee.mjs";
const router="0x"+"11".repeat(20),vault="0x"+"22".repeat(20),code="0x6000",view=new Interface(["function vault() view returns(address)"]),node=new Interface(["function gasEstimateComponents(address,bool,bytes) returns(uint64,uint64,uint256,uint256)"]);
function fixture(){const state={total:50000n,l1:10000n,base:10n,parent:20n,fail:false,chain:4663n,reads:0,reorg:false};return {state,args:{router,vault,routerCodeHash:keccak256(code),provider:{getNetwork:async()=>({chainId:state.chain}),getBlock:async()=>({number:10,hash:state.reorg&&++state.reads>1?"changed":"canonical"}),getCode:async()=>code,send:async(method,[tx,tag])=>{assert.equal(method,"eth_call");assert.equal(tag,"0xa");if(tx.to===router)return view.encodeFunctionResult("vault",[vault]);if(state.fail)throw Error("Unsupported");return node.encodeFunctionResult("gasEstimateComponents",[state.total,state.l1,state.base,state.parent]);}}}};}
test("readonly fee capability reports L1 included in total estimate, never payment authorization",async()=>{const f=fixture(),r=await probeStandardMainnetFee(f.args);assert.equal(r.status,"fee_components_observed");assert.equal(r.executionGasEstimate,"40000");assert.equal(r.estimatedFeeWei,"500000");assert.equal(r.mainnetFeeBoundVerified,false);assert.equal(r.broadcast,false);});
test("unsupported or invalid components remain blocked; wrong chain or changed block reject",async()=>{for(const change of [{fail:true},{l1:50001n},{base:0n}]){const f=fixture();Object.assign(f.state,change);assert.equal((await probeStandardMainnetFee(f.args)).status,"fee_components_unavailable");}for(const change of [{chain:1n},{reorg:true}]){const f=fixture();Object.assign(f.state,change);await assert.rejects(probeStandardMainnetFee(f.args));}});

test("historical Nitro receipt includes parent gas and is bounded by signed gas limit times max fee",async()=>{
 const txHash="0x"+"12".repeat(32),blockHash="0x"+"34".repeat(32),headHash="0x"+"56".repeat(32);
 const tx={hash:txHash,blockHash,blockNumber:"0xa",type:"0x2",chainId:"0x1237",gas:"0xc350",maxFeePerGas:"0x14",maxPriorityFeePerGas:"0x1"};
 const receipt={transactionHash:txHash,blockHash,blockNumber:"0xa",type:"0x2",gasUsed:"0x9c40",effectiveGasPrice:"0xa",gasUsedForL1:"0x2710",status:"0x1"};
 const run=async(t=tx,r=receipt,change={})=>auditStandardMainnetFeeReceipt({txHash,provider:{getNetwork:async()=>({chainId:4663n}),getBlock:async n=>n==="latest"||n===30?{number:30,hash:headHash}:{number:10,hash:blockHash},send:async(method)=>method==="eth_getTransactionByHash"?t:r,...change}});
 const r=await run();assert.equal(r.actualFeeWei,"400000");assert.equal(r.signedFeeCapWei,"1000000");assert.equal(r.executionGasUsed,"30000");assert.equal(r.parentGasUsed,"10000");assert.equal(r.receiptWithinCap,true);assert.equal(r.mainnetFeeBoundVerified,false);
 for(const changed of [{gasUsed:"0xc351"},{effectiveGasPrice:"0x15"},{gasUsedForL1:"0x9c41"},{gasUsedForL1:undefined},{blockHash:headHash},{type:"0x0"},{status:"0x2"}])await assert.rejects(run(tx,{...receipt,...changed}));
 await assert.rejects(run({...tx,chainId:"0x1"}));await assert.rejects(run(tx,receipt,{getBlock:async()=>({number:10,hash:blockHash})}));
});

test("pre-consent budget uses historical reference and current fee, never an exact quote or authorization",async()=>{
 const txHash="0x"+"12".repeat(32),blockHash="0x"+"34".repeat(32),headHash="0x"+"56".repeat(32);
 const tx={hash:txHash,blockHash,blockNumber:"0xa",type:"0x2",chainId:"0x1237",gas:"0xc350",maxFeePerGas:"0x14",maxPriorityFeePerGas:"0x1"};
 const receipt={transactionHash:txHash,blockHash,blockNumber:"0xa",type:"0x2",gasUsed:"0x9c40",effectiveGasPrice:"0xa",gasUsedForL1:"0x2710",status:"0x1"};
 const provider={getNetwork:async()=>({chainId:4663n}),getBlock:async n=>n==="latest"||n===30?{number:30,hash:headHash,timestamp:100,baseFeePerGas:10n}:{number:10,hash:blockHash},send:async method=>method==="eth_getTransactionByHash"?tx:receipt,getFeeData:async()=>({maxFeePerGas:20n,maxPriorityFeePerGas:1n})};
 const args={provider,txHash,proposedGasCapWei:"1200000"};
 const result=await previewStandardMainnetBudget(args);
 assert.equal(result.referenceGasLimit,"60000");assert.equal(result.referenceEnvelopeWei,"1200000");assert.equal(result.referenceWithinProposedCap,true);
 assert.equal((await previewStandardMainnetBudget({...args,proposedGasCapWei:"1199999"})).referenceWithinProposedCap,false);
 for(const k of ["exactSettlementQuote","mainnetFeeBoundVerified","paymentAuthorized","broadcast","executionReady"])assert.equal(result[k],false);
 await assert.rejects(previewStandardMainnetBudget({...args,provider:{...provider,getFeeData:async()=>({maxFeePerGas:1n,maxPriorityFeePerGas:0n})}}));
 await assert.rejects(previewStandardMainnetBudget({...args,proposedGasCapWei:"0"}));
});


test("dynamic settlement planning waits at high gas prices and resumes within the same cap",async()=>{
 const head={number:120,hash:"0x"+"ab".repeat(32),timestamp:1000,baseFeePerGas:20000000n};
 let price=40000000n,balance=20000000000000n;
 const provider={getNetwork:async()=>({chainId:4663n}),getBlock:async()=>head,getFeeData:async()=>({maxFeePerGas:price,maxPriorityFeePerGas:0n}),getBalance:async()=>balance};
 const args={provider,gasWallet:router,observedSettlementGasUnits:"222285",ownerGasCapWei:"10000000000000"};
 const high=await reviewDynamicGasBudget(args);
 assert.equal(high.status,"waiting_for_gas_budget");
 assert.equal(high.planningEnvelopeWei,"10669680000000");
 assert.equal(high.planningGasLimit,"266742");
 price=35000000n;
 const low=await reviewDynamicGasBudget(args);
 assert.equal(low.status,"planning_budget_covered");
 assert.equal(low.planningEnvelopeWei,"9335970000000");
 assert.equal(low.ownerGasCapWei,high.ownerGasCapWei);
 assert.equal(low.exactSettlementQuote,false);
 assert.equal(low.paymentAuthorized,false);
 balance=1n;
 assert.equal((await reviewDynamicGasBudget(args)).status,"waiting_for_gas_funding");
 await assert.rejects(reviewDynamicGasBudget({...args,observedSettlementGasUnits:""}));
 price=100n;
 await assert.rejects(reviewDynamicGasBudget(args));
});


test("adaptive fee cap preserves gas limit and signed owner maximum with base fee headroom",async()=>{
 const gasLimit=266742n,ownerCap=10000000000000n;
 const args={gasLimit,ownerCap,baseFee:20000000n,maxFeePerGas:40112000n,maxPriorityFeePerGas:0n};
 const fit=selectBudgetedFee(args);
 assert.equal(fit.covered,true);
 assert.equal(fit.selectedMaxFeePerGas,ownerCap/gasLimit);
 assert.ok(fit.maximumFeeWei<=ownerCap);
 assert.equal(fit.minimumMaxFeePerGas,25000000n);
 assert.equal(selectBudgetedFee({...args,baseFee:35000000n}).covered,false);
 assert.equal(selectBudgetedFee({...args,maxPriorityFeePerGas:15000000n}).covered,false);
 const head={number:120,hash:"0x"+"ab".repeat(32),timestamp:1000,baseFeePerGas:20000000n};
 const provider={getNetwork:async()=>({chainId:4663n}),getBlock:async()=>head,getFeeData:async()=>({maxFeePerGas:40112000n,maxPriorityFeePerGas:0n}),getBalance:async()=>20000000000000n};
 const result=await reviewDynamicGasBudget({provider,gasWallet:router,observedSettlementGasUnits:"222285",ownerGasCapWei:String(ownerCap),adaptiveFeeCap:true});
 assert.equal(result.status,"planning_budget_covered");
 assert.equal(result.planningGasLimit,String(gasLimit));
 assert.equal(result.selectedMaxFeePerGasWei,String(fit.selectedMaxFeePerGas));
 assert.equal(result.planningEnvelopeWei,String(fit.maximumFeeWei));
 assert.equal(result.exactSettlementQuote,false);
 assert.equal(result.paymentAuthorized,false);
});


test("protocol revenue quote is explicit, adds fee without reducing worker reward, and cannot authorize collection",()=>{
 const args={rewardWei:"10000000000000",maxNetworkFeeWei:"10000000000000",feeBps:100,treasuryAddress:router,maxTotalWei:"20100000000000"};
 const quote=quoteProtocolFee(args);
 assert.equal(quote.rewardWei,args.rewardWei);
 assert.equal(quote.platformFeeWei,"100000000000");
 assert.equal(quote.maximumTotalWei,"20100000000000");
 assert.equal(quote.withinOwnerCap,true);
 for(const field of ["collectionEnabled","paymentAuthorized","broadcast"])assert.equal(quote[field],false);
 assert.equal(quoteProtocolFee({...args,maxTotalWei:"20000000000000"}).withinOwnerCap,false);
 assert.equal(quoteProtocolFee({...args,feeBps:0}).platformFeeWei,"0");
 for(const change of [{feeBps:undefined},{feeBps:-1},{feeBps:10001},{feeBps:0.5},{treasuryAddress:"0x"+"0".repeat(40)},{treasuryAddress:undefined},{rewardWei:"0"},{maxTotalWei:"-1"},{maxNetworkFeeWei:"1.5"}])assert.throws(()=>quoteProtocolFee({...args,...change}));
});

test("VERION quote uses fixed 0.2 percent and requires explicit total cap and treasury",()=>{
 const args={rewardWei:"10000000000000",maxNetworkFeeWei:"10000000000000",treasuryAddress:router,maxTotalWei:"20020000000000"};
 const quote=quoteVerionProtocolFee({...args,feeBps:10000});
 assert.equal(VERION_PROTOCOL_FEE_BPS,20);
 assert.equal(quote.feeBps,20);
 assert.equal(quote.platformFeeWei,"20000000000");
 assert.equal(quote.rewardWei,args.rewardWei);
 assert.equal(quote.maximumTotalWei,"20020000000000");
 assert.equal(quote.withinOwnerCap,true);
 assert.equal(quoteVerionProtocolFee({...args,maxTotalWei:"20000000000000"}).withinOwnerCap,false);
 assert.equal(quote.collectionEnabled,false);
 assert.equal(quote.paymentAuthorized,false);
 assert.equal(quote.broadcast,false);
 assert.throws(()=>quoteVerionProtocolFee({...args,treasuryAddress:undefined}));
});


test("economy and treasury expose quote-only 20 bps without inventing revenue",async()=>{
 const economy=await economySummary({query:async sql=>({rows:sql.includes("AS settled_jobs")?[{settled_jobs:"1",settled_volume_wei:"10000000000000"}]:[]})});
 const treasury=await treasurySummary({query:async()=>({rows:[]})});
 for(const summary of [economy,treasury]){
 assert.equal(summary.protocolFee.feeBps,20);
 assert.equal(summary.protocolFee.chargedTo,"payer");
 assert.equal(summary.protocolFee.workerRewardDeduction,false);
 assert.equal(summary.protocolFee.collectionEnabled,false);
 assert.equal(summary.protocolFee.treasuryConfigured,false);
 }
 assert.equal(economy.platformRevenueWei,null);
 assert.equal(treasury.treasuryBalanceWei,null);
 assert.deepEqual(treasury.recordedRevenue,[]);
 assert.equal(treasury.distributionEnabled,false);
});


test("configured VERION treasury is pinned to the explicitly approved address",()=>{
 const treasury="0x5eBC4D1fb9dF0018174AcdA8Ce61fB5102227644";
 const env={VERION_PROTOCOL_TREASURY_ADDRESS:treasury};
 const args={rewardWei:"10000000000000",maxNetworkFeeWei:"10000000000000",maxTotalWei:"20020000000000"};
 assert.equal(VERION_APPROVED_TREASURY,treasury);
 assert.equal(protocolFeePolicy(env).treasuryAddress,treasury);
 assert.equal(protocolFeePolicy(env).treasuryConfigured,true);
 assert.equal(protocolFeePolicy(env).collectionEnabled,false);
 const q=quoteConfiguredVerionProtocolFee({...args,treasuryAddress:router},env);
 assert.equal(q.treasuryAddress,treasury);
 assert.equal(q.platformFeeWei,"20000000000");
 assert.equal(q.rewardWei,args.rewardWei);
 assert.equal(q.maximumTotalWei,args.maxTotalWei);
 assert.equal(q.paymentAuthorized,false);
 assert.equal(q.broadcast,false);
 for(const bad of [{},{VERION_PROTOCOL_TREASURY_ADDRESS:router},{VERION_PROTOCOL_TREASURY_ADDRESS:"invalid"}]){
  assert.equal(protocolFeePolicy(bad).treasuryConfigured,false);
  assert.equal(protocolFeePolicy(bad).treasuryAddress,null);
  assert.throws(()=>quoteConfiguredVerionProtocolFee(args,bad));
 }
});

test("protocol fee receipt verifier requires exact treasury event, vault reward, payer, canonical block and router pins",async()=>{
 const route="0x"+"33".repeat(20),feePayer="0x"+"44".repeat(20),signer=Wallet.createRandom(),job={id:"81000000-0000-4000-8000-000000000001",payer_agent:"2",worker_agent:"1",reward_wei:"10000000000000",result_digest:"ab".repeat(32)};
 const epoch="3",deadline=1100,typed=routerTypedData({routerAddress:router,job,epoch,deadline}),m=typed.message;
 const signature=await signer.signTypedData(typed.domain,typed.types,m),fee=20000000000n,txHash="0x"+"12".repeat(32),blockHash="0x"+"34".repeat(32),headHash="0x"+"56".repeat(32);
 const tuple="(bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline)";
 const feeAbi=new Interface(["function settleWithFee("+tuple+",bytes) payable","function router() view returns(address)","function routerCodeHash() view returns(bytes32)","function TREASURY() view returns(address)","function FEE_BPS() view returns(uint256)","event ProtocolFeePaid(bytes32 indexed jobId,uint256 indexed payer,address indexed treasury,uint256 reward,uint256 fee,bytes32 voucherDigest)"]),rAbi=new Interface(ROUTER_ABI),vAbi=new Interface(["event NevoPayment(uint256 indexed from,uint256 indexed to,uint256 amount)"]);
 const log=(abi,address,name,args,index)=>({...abi.encodeEventLog(abi.getEvent(name),args),address,index});
 const feeLog=log(feeAbi,route,"ProtocolFeePaid",[m.jobId,m.payer,VERION_APPROVED_TREASURY,m.reward,fee,typed.digest],2);
 const paymentLog=log(vAbi,vault,"NevoPayment",[m.payer,m.worker,m.reward],0),jobLog=log(rAbi,router,"JobSettled",[m.jobId,m.payer,m.worker,m.reward,m.evidenceDigest,m.epoch,typed.digest],1);
 const tx={hash:txHash,chainId:4663n,to:route,from:feePayer,value:fee,data:feeAbi.encodeFunctionData("settleWithFee",[m,signature]),blockNumber:10,blockHash},receipt={hash:txHash,to:route,from:feePayer,blockNumber:10,blockHash,status:1,logs:[paymentLog,jobLog,feeLog]};
 const state={head:30,tx,receipt,code,treasury:VERION_APPROVED_TREASURY};
 const provider={getNetwork:async()=>({chainId:4663n}),getTransaction:async()=>state.tx,getTransactionReceipt:async()=>state.receipt,getBlock:async n=>n==="latest"||n===state.head?{number:state.head,hash:headHash,timestamp:1050}:{number:10,hash:blockHash,timestamp:1000},getCode:async()=>state.code,call:async tx=>{
 const abi=tx.to===route?feeAbi:rAbi,parsed=abi.parseTransaction({data:tx.data});
 const values={router:[router],routerCodeHash:[keccak256(code)],TREASURY:[state.treasury],FEE_BPS:[20n],vault:[vault],settled:[true]};
 return abi.encodeFunctionResult(parsed.name,values[parsed.name]);
 }};
 const args={provider,routeAddress:route,routeCodeHash:keccak256(code),routerAddress:router,routerCodeHash:keccak256(code),vaultAddress:vault,verifierAddress:signer.address,feePayerAddress:feePayer,job,epoch,deadline,signature,txHash};
 const result=await inspectProtocolFeeReceipt(args);
 assert.equal(result.status,"protocol_fee_receipt_observed");assert.equal(result.amountWei,String(fee));assert.equal(result.eventIndex,2);assert.equal(result.accountingUpdated,false);assert.equal(result.broadcast,false);
 state.head=20;assert.equal((await inspectProtocolFeeReceipt(args)).status,"receipt_unconfirmed");state.head=30;
 for(const bad of [{logs:[paymentLog,jobLog]},{logs:[paymentLog,jobLog,feeLog,feeLog]},{logs:[jobLog,feeLog]},{logs:[paymentLog,jobLog,log(feeAbi,route,"ProtocolFeePaid",[m.jobId,m.payer,router,m.reward,fee,typed.digest],2)]}]){
 state.receipt={...receipt,...bad};await assert.rejects(inspectProtocolFeeReceipt(args));
 }
 state.receipt=receipt;state.tx={...tx,value:fee+1n};await assert.rejects(inspectProtocolFeeReceipt(args));state.tx=tx;
 state.treasury=router;await assert.rejects(inspectProtocolFeeReceipt(args));state.treasury=VERION_APPROVED_TREASURY;
 state.code="0x6001";await assert.rejects(inspectProtocolFeeReceipt(args));state.code=code;
 await assert.rejects(inspectProtocolFeeReceipt({...args,feePayerAddress:router}));
});
