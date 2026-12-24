import test from "node:test";
import assert from "node:assert/strict";
import {Interface,Wallet,Transaction,keccak256,toQuantity} from "ethers";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {routerTypedData} from "./router-settlement.mjs";
import {planExactFeeEnvelope,observeExactFeeQuote,quoteVerifiedFeeCall,selectConservativeQuoteBaseFee} from "./protocol-fee-exact-quote.mjs";
const base={gasEstimate:200000n,parentGas:30000n,baseFee:20000000n,feeData:{maxFeePerGas:40000000n,maxPriorityFeePerGas:1000000n},maxGasWei:10000000000000n,balanceWei:10020000000000n,feeWei:20000000000n};
test("exact quote includes parent gas, 20 percent headroom, separate protocol fee and hard cap",()=>{
 const p=planExactFeeEnvelope(base);
 assert.equal(p.gasLimit,240000n);
 assert.equal(p.maximumNetworkFeeWei,9600000000000n);
 assert.equal(p.maximumWalletDebitWei,9620000000000n);
 assert.equal(p.covered,true);
 const adjusted=planExactFeeEnvelope({...base,maxGasWei:8000000000000n});
 assert.equal(adjusted.gasLimit,p.gasLimit);
 assert.ok(adjusted.maximumNetworkFeeWei<=8000000000000n);
 assert.equal(adjusted.covered,true);
 assert.equal(planExactFeeEnvelope({...base,maxGasWei:1000000000000n}).gasBudgetCovered,false);
 assert.equal(planExactFeeEnvelope({...base,balanceWei:0n}).walletBalanceCovered,false);
 for(const patch of [{parentGas:200001n},{gasEstimate:1n},{feeWei:0n},{balanceWei:-1n}])assert.throws(()=>planExactFeeEnvelope({...base,...patch}));
});
test("exact quote disabled by default and rejects live gates before provider access",async()=>{
 let calls=0;const fail=()=>{calls++;throw Error("unexpected RPC")};
 const provider={getNetwork:fail,send:fail,getBlock:fail};
 const env={VERION_PROTOCOL_FEE_EXACT_QUOTE_ENABLED:"true",SETTLEMENT_PAUSED:"true"};
 for(const e of [{},{...env,SETTLEMENT_PAUSED:"false"},{...env,VERION_PROTOCOL_FEE_BROADCAST_ENABLED:"true"},{...env,VERION_PROTOCOL_FEE_RESERVATION_ENABLED:"true"},{...env,STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED:"true"}]){
  const r=await observeExactFeeQuote({provider,env:e});
  assert.equal(r.status,"disabled");assert.equal(r.broadcast,false);assert.equal(r.paymentAuthorized,false);
 }
 const r=await observeExactFeeQuote({provider,env});
 assert.equal(r.status,"exact_fee_quote_blocked");assert.equal(r.stage,"authorization");assert.equal(calls,0);
});

test("verified read-only quote uses exact calldata, larger estimate, and rejects stale state",async()=>{
 const gas=Wallet.createRandom(),verifier=Wallet.createRandom(),job={id:"81000000-0000-4000-8000-000000000811",payer_agent:"2",worker_agent:"1",reward_wei:"10000000000000",result_digest:"ab".repeat(32)};
 const head={number:100,timestamp:1000,hash:"0x"+"11".repeat(32),baseFeePerGas:20000000n},deadline=1200;
 const t=routerTypedData({routerAddress:d.router,job,epoch:"4",deadline}),verifierSignature=await verifier.signTypedData(t.domain,t.types,t.message);
 const route=new Interface(["function settleWithFee((bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline),bytes) payable"]);
 const node=new Interface(["function gasEstimateComponents(address to,bool contractCreation,bytes data) returns(uint64 gasEstimate,uint64 gasEstimateForL1,uint256 baseFee,uint256 l1BaseFeeEstimate)"]);
 const data=route.encodeFunctionData("settleWithFee",[t.message,verifierSignature]);
 const b={gasWallet:gas.address},c={jobId:job.id,rewardWei:job.reward_wei,maxGasWei:"10000000000000"},proof={feeWei:"20000000000",maxTotalWei:"20020000000000",proofDigest:"0x"+"22".repeat(32)};
 const methods=[],provider={getNetwork:async()=>({chainId:4663n}),getBlock:async()=>head,getTransactionCount:async()=>7,getBalance:async()=>10020000000000n,getFeeData:async()=>({maxFeePerGas:40000000n,maxPriorityFeePerGas:1000000n}),send:async(method,params)=>{
  methods.push(method);assert.equal(params[1],toQuantity(head.number));
  const call=params[0];assert.equal(call.from,b.gasWallet);assert.equal(call.value,toQuantity(BigInt(proof.feeWei)));
  if(call.to===d.routeAddress){assert.equal(call.data,data);return method==="eth_call"?"0x":toQuantity(205000n);}
  assert.equal(method,"eth_call");assert.equal(call.to,"0x00000000000000000000000000000000000000c8");
  const decoded=node.decodeFunctionData("gasEstimateComponents",call.data);
  assert.equal(decoded[0].toLowerCase(),d.routeAddress);assert.equal(decoded[1],false);assert.equal(decoded[2],data);
  return node.encodeFunctionResult("gasEstimateComponents",[200000n,30000n,head.baseFeePerGas,1n]);
 }};
 const args={provider,head,b,c,t,proof,verifierSignature,deadline};
 const q=await quoteVerifiedFeeCall(args);
 assert.equal(q.status,"exact_fee_quote_observed");assert.equal(q.gasLimit,"246000");assert.equal(q.maximumNetworkFeeWei,"9840000000000");
 assert.equal(q.broadcast,false);assert.equal(q.mainnetFeeBoundVerified,false);
 assert.deepEqual(methods,["eth_call","eth_call","eth_estimateGas"]);
 const unsigned=Transaction.from({type:2,chainId:4663,to:d.routeAddress,data,value:BigInt(proof.feeWei),nonce:7,gasLimit:BigInt(q.gasLimit),maxFeePerGas:BigInt(q.maxFeePerGas),maxPriorityFeePerGas:BigInt(q.maxPriorityFeePerGas),accessList:[]}).unsignedSerialized;
 assert.equal(q.envelopeDigest,keccak256(unsigned));assert.equal(Object.hasOwn(q,"unsigned"),false);
 await assert.rejects(quoteVerifiedFeeCall({...args,provider:{...provider,getTransactionCount:async(_,tag)=>tag==="pending"?8:7}}));
 await assert.rejects(quoteVerifiedFeeCall({...args,provider:{...provider,getBalance:async(_,tag)=>tag==="pending"?1n:10020000000000n}}));
 await assert.rejects(quoteVerifiedFeeCall({...args,provider:{...provider,getBlock:async n=>n==="latest"?{...head,timestamp:1016}:head}}));
 await assert.rejects(quoteVerifiedFeeCall({...args,provider:{...provider,send:async()=>{throw Error("simulation reverted");}}}));
 assert.equal((await quoteVerifiedFeeCall({...args,provider:{...provider,getBalance:async()=>0n}})).status,"exact_fee_budget_blocked");
 const noNode={...provider,send:async(method,params)=>{if(params[0].to==="0x00000000000000000000000000000000000000c8")throw Error("node interface unavailable");return provider.send(method,params);}};
 await assert.rejects(quoteVerifiedFeeCall({...args,provider:noNode}));
 const fallback=await quoteVerifiedFeeCall({...args,provider:noNode,allowNativeEstimate:true});
 assert.equal(fallback.status,"exact_fee_quote_observed");
 assert.equal(fallback.estimationMethod,"native_total_only");
 assert.equal(fallback.parentGasBreakdownAvailable,false);
 assert.equal(fallback.gasLimit,"246000");
 assert.equal(fallback.maximumNetworkFeeWei,"9840000000000");
 assert.equal(fallback.broadcast,false);
 const lowCap=await quoteVerifiedFeeCall({...args,c:{...c,maxGasWei:"100000000000"},provider:noNode,allowNativeEstimate:true});
 assert.equal(lowCap.status,"exact_fee_budget_blocked");
 const inconsistent={...provider,send:async(method,params)=>params[0].to==="0x00000000000000000000000000000000000000c8"?node.encodeFunctionResult("gasEstimateComponents",[200000n,30000n,1n,1n]):provider.send(method,params)};
 await assert.rejects(quoteVerifiedFeeCall({...args,provider:inconsistent,allowNativeEstimate:true}));
 await assert.rejects(quoteVerifiedFeeCall({...args,provider:inconsistent,allowBoundedDrift:true}));
 const slightDrift={...provider,send:async(method,params)=>params[0].to==="0x00000000000000000000000000000000000000c8"?node.encodeFunctionResult("gasEstimateComponents",[200000n,30000n,20062000n,1n]):provider.send(method,params)};
 await assert.rejects(quoteVerifiedFeeCall({...args,provider:slightDrift}));
 const conservative=await quoteVerifiedFeeCall({...args,provider:slightDrift,allowBoundedDrift:true});
 assert.equal(conservative.estimationMethod,"native_and_node_conservative_base_fee");
 assert.equal(conservative.budgetBaseFeeWei,"20062000");assert.equal(conservative.parentGasBreakdownAvailable,true);
 assert.ok(BigInt(conservative.maximumNetworkFeeWei)<=BigInt(c.maxGasWei));
 const moving=await quoteVerifiedFeeCall({...args,provider:{...slightDrift,getBlock:async n=>n==="latest"?{...head,baseFeePerGas:20100000n}:head},allowBoundedDrift:true});
 assert.equal(moving.status,"exact_fee_quote_observed");assert.equal(moving.budgetBaseFeeWei,"20100000");assert.ok(BigInt(moving.maximumNetworkFeeWei)<=BigInt(c.maxGasWei));
 const tooHigh=await quoteVerifiedFeeCall({...args,provider:{...slightDrift,getBlock:async n=>n==="latest"?{...head,baseFeePerGas:35000000n}:head},allowBoundedDrift:true});
 assert.equal(tooHigh.status,"exact_fee_budget_blocked");
 await assert.rejects(quoteVerifiedFeeCall({...args,provider:{...provider,send:async()=>{throw Error("private RPC data");}}}),e=>e.quoteStage==="route_simulation"&&!e.message.includes("private"));
 await assert.rejects(quoteVerifiedFeeCall({...args,provider:{...noNode,send:async(method,params)=>{if(method==="eth_estimateGas")throw Error("native unavailable");return noNode.send(method,params);}},allowNativeEstimate:true}));
 await assert.rejects(quoteVerifiedFeeCall({...args,provider:{...noNode,getTransactionCount:async(_,tag)=>tag==="pending"?8:7},allowNativeEstimate:true}));
});

test("observed production base fee discrepancy stays within exact signed gas cap using higher base fee",()=>{
 const blockBaseFee=20308000n,nodeBaseFee=20370000n;
 assert.throws(()=>selectConservativeQuoteBaseFee({blockBaseFee,nodeBaseFee}));
 const higher=selectConservativeQuoteBaseFee({blockBaseFee,nodeBaseFee,allowBoundedDrift:true});assert.equal(higher,nodeBaseFee);
 assert.equal(selectConservativeQuoteBaseFee({blockBaseFee:nodeBaseFee,nodeBaseFee:blockBaseFee,allowBoundedDrift:true}),nodeBaseFee);
 const input={gasEstimate:305944n,parentGas:0n,baseFee:higher,feeData:{maxFeePerGas:40000000n,maxPriorityFeePerGas:1000000n},maxGasWei:10000000000000n,balanceWei:10020000000000n,feeWei:20000000000n};
 const p=planExactFeeEnvelope(input);assert.equal(p.gasLimit,367133n);assert.equal(p.covered,true);assert.ok(p.maximumNetworkFeeWei<=input.maxGasWei);assert.ok(p.maximumWalletDebitWei<=input.balanceWei);
 assert.equal(planExactFeeEnvelope({...input,feeData:{...input.feeData,maxPriorityFeePerGas:2000000n}}).covered,false);
 for(const bad of [0n,-1n,1n,21000000n])assert.throws(()=>selectConservativeQuoteBaseFee({blockBaseFee,nodeBaseFee:bad,allowBoundedDrift:true}));
});

test("generation 3 observed gas and five-second base fee movement remain bounded by original owner cap",()=>{
 const head=20096000n,node=20126000n,tip=20288000n;
 assert.ok(tip>selectConservativeQuoteBaseFee({blockBaseFee:head,nodeBaseFee:node,allowBoundedDrift:true}));
 const input={gasEstimate:308883n,parentGas:0n,baseFee:tip,feeData:{maxFeePerGas:40000000n,maxPriorityFeePerGas:1000000n},balanceWei:16438985372000n,maxGasWei:10000000000000n,feeWei:20000000000n};
 const q=planExactFeeEnvelope(input);assert.equal(q.gasLimit,370660n);assert.equal(q.covered,true);assert.ok(q.maximumNetworkFeeWei<=input.maxGasWei);
 assert.equal(planExactFeeEnvelope({...input,feeData:{...input.feeData,maxPriorityFeePerGas:2000000n}}).covered,false);
});
