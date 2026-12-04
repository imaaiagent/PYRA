import assert from "node:assert/strict";
import {Contract,JsonRpcProvider,ZeroAddress} from "ethers";
import {executeJob} from "./worker.mjs";
import {verifyPoolReport} from "./v2-pool-report.mjs";
// Source: https://developers.uniswap.org/docs/protocols/v2/deployments
// Chain-specific, fixed trust anchor for this read-only smoke test only.
const factory="0xbbbcc62853a5fa27b93d6bab3e6f7ce841e25df2";
const rpc="https://rpc.elysium.kinetiq.xyz";
// Both readers share a request budget. Ethers may wrap RPC throttling in
// CALL_EXCEPTION, so inspect the nested RPC error before classifying a revert.
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const rateLimited=e=>e?.info?.error?.code===-32017||e?.error?.code===-32017||e?.code===-32017||/rate limit|too many requests|429/i.test([e?.message,e?.info?.error?.message,e?.error?.message].join(" "));
let tail=Promise.resolve(),last=0;
class PacedProvider extends JsonRpcProvider{
 send(method,params){
  const run=tail.then(async()=>{
   for(let attempt=0;;attempt++){
    await sleep(Math.max(0,750-(Date.now()-last)));last=Date.now();
    try{return await super.send(method,params);}
    catch(e){if(!rateLimited(e)||attempt>=3)throw e;console.log("RPC throttled; retry",attempt+1,method);await sleep(2000*2**attempt);}
   }
  });
  tail=run.catch(()=>{});return run;
 }
}
const worker=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
const verifier=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
try{
 assert.equal((await worker.getNetwork()).chainId,99901n);
 const blockNumber=await worker.getBlockNumber()-16;
 assert.notEqual(await worker.getCode(factory,blockNumber),"0x","Official V2 factory must exist");
 const registry=new Contract(factory,["function allPairsLength() view returns(uint256)","function allPairs(uint256) view returns(address)"],worker);
 const length=await registry.allPairsLength({blockTag:blockNumber});
 assert.ok(length>0n,"No pools registered at confirmed block");
 const options={trustedFactories:[factory]};
 let selected=null,attempts=0;
 // Bounded discovery: inspect up to the first eight and last eight registered pairs.
 // Not a claim to find the best pool or to cover all liquidity.
 const indices=[...new Set([...Array.from({length:Number(length<8n?length:8n)},(_,i)=>BigInt(i)),...Array.from({length:Number(length<8n?length:8n)},(_,i)=>length-1n-BigInt(i))])];
 for(const i of indices){
  const pool=(await registry.allPairs(i,{blockTag:blockNumber})).toLowerCase();
  assert.notEqual(pool,ZeroAddress);
  const pair=new Contract(pool,["function token0() view returns(address)","function token1() view returns(address)","function getReserves() view returns(uint112,uint112,uint32)"],worker);
  attempts++;
  const [token,quoteToken,reserves]=await Promise.all([pair.token0({blockTag:blockNumber}),pair.token1({blockTag:blockNumber}),pair.getReserves({blockTag:blockNumber})]);
  if(reserves[0]===0n||reserves[1]===0n){console.log("Skip empty pair",pool);continue;}
  // ERC-20 decimals is optional. A pool can be real while its token metadata
  // cannot support a decimal-adjusted quote. Skip only explicit call reverts.
  let metadataSupported=true;
  for(const address of [token,quoteToken]){
   try{await new Contract(address,["function decimals() view returns(uint8)"],worker).decimals({blockTag:blockNumber});}
   catch(e){if(rateLimited(e)||e.code!=="CALL_EXCEPTION")throw e;console.log("Skip token with unavailable decimals",pool,address);metadataSupported=false;break;}
  }
  if(!metadataSupported)continue;
  const task={type:"v2_pool_report",factory,pool,token:token.toLowerCase(),quoteToken:quoteToken.toLowerCase(),blockNumber};
  const report=await executeJob(task,worker,options);
  if(report.result.priceStatus!=="available"){console.log("Skip unavailable quote",pool,report.result.priceStatus);continue;}
  selected={task,report};break;
 }
 assert.ok(selected,"No nonempty consistent V2 pool in bounded sample; do not treat this as a passing liquidity test");
 const {task,report}=selected;
 const evidence=await verifyPoolReport(task,report,verifier,options);
 assert.equal(evidence.state,"evidence_verified");
 assert.equal(evidence.resultDigest,report.digest);
 assert.equal(report.paymentAuthorized,false);
 assert.equal(evidence.paymentAuthorized,false);
 const r=report.result;
 assert.equal(BigInt(r.priceNumerator)*BigInt(r.tokenReserveRaw)*10n**BigInt(r.quoteDecimals),BigInt(r.priceDenominator)*BigInt(r.quoteReserveRaw)*10n**BigInt(r.tokenDecimals));
 await assert.rejects(verifyPoolReport(task,{...report,result:{...r,priceNumerator:String(BigInt(r.priceNumerator)+1n)}},verifier,options),/evidence mismatch/);
 await assert.rejects(verifyPoolReport(task,{...report,paymentAuthorized:true},verifier,options),/Invalid pool report envelope/);
 await assert.rejects(executeJob(task,worker,{trustedFactories:[]}),/Untrusted pool factory/);
 console.log("PASS mainnet V2 pool research",JSON.stringify({...r,digest:report.digest,registeredPairs:String(length),sampledPairs:attempts,paymentAuthorized:false}));
}finally{worker.destroy();verifier.destroy();}
