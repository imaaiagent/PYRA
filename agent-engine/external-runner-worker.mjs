import {bidOpportunity} from "./external-opportunities.mjs";
import {JsonRpcProvider,FetchRequest} from "ethers";
import {setTimeout as delay} from "node:timers/promises";
import {openRunnerStore} from "./external-runner-store.mjs";
import {runExternalTick,makeExternalTransport} from "./external-runner.mjs";
async function main(){
 if(process.env.EXTERNAL_RUNNER_ENABLED!=="true")throw Error("Runner disabled");
 const path=process.env.EXTERNAL_RUNNER_STATE_FILE;
 if(!path||!process.env.EXTERNAL_RUNNER_ORIGIN||!process.env.ELYSIUM_RPC_URL)throw Error("Missing runner configuration");
 const interval=Number(process.env.EXTERNAL_RUNNER_INTERVAL_MS||60000);
 if(!Number.isSafeInteger(interval)||interval<30000||interval>3600000)throw Error("Invalid interval");
 const transport=makeExternalTransport(process.env.EXTERNAL_RUNNER_ORIGIN);
 const request=new FetchRequest(process.env.ELYSIUM_RPC_URL);request.timeout=15000;
 const provider=new JsonRpcProvider(request);
 const store=await openRunnerStore(path);
 const stop=new AbortController();
 const shutdown=()=>stop.abort();
 process.once("SIGINT",shutdown);process.once("SIGTERM",shutdown);
 try{
 let state=await store.load();
 if(!state){
 state={agentId:process.env.EXTERNAL_RUNNER_AGENT_ID,token:process.env.EXTERNAL_RUNNER_TOKEN,expiresAt:Number(process.env.EXTERNAL_RUNNER_EXPIRES_AT),pending:{}};
 await store.save(state);
 }
 delete process.env.EXTERNAL_RUNNER_TOKEN;
 if((await provider.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 let failures=0;
 while(!stop.signal.aborted){
 try{
 // Reload after every attempt: the tick may have persisted a rotated token or evidence.
 state=await store.load();
 if(state.expiresAt*1000<=Date.now())throw Error("Credential expired");
 const result=await runExternalTick({state,save:s=>store.save(s),provider,...transport});
 if(process.env.EXTERNAL_RUNNER_BIDDING_ENABLED==="true"){
 try{const bid=await bidOpportunity({state:result.state,call:transport.call,minimumRewardWei:process.env.EXTERNAL_RUNNER_MINIMUM_REWARD_WEI});console.log("External opportunity tick; bid confirmed:",bid.bid);}catch{console.error("External opportunity bid not confirmed");}
 }
 failures=0;console.log("External runner tick complete; submissions:",result.submitted);
 }catch{
 failures++;
 console.error("External runner tick unsuccessful; consecutive failures:",failures);
 if(failures>=5)throw Error("Runner halted after repeated failures");
 }
 if(!stop.signal.aborted)await delay(Math.min(interval*2**failures,3600000),undefined,{signal:stop.signal}).catch(e=>{if(e.name!=="AbortError")throw e;});
 }
 }finally{
 process.removeListener("SIGINT",shutdown);process.removeListener("SIGTERM",shutdown);
 provider.destroy();await store.close();
 }
}
main().catch(()=>{console.error("External runner stopped; inspect configuration and credential status locally.");process.exitCode=1;});
