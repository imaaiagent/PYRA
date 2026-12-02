import {test} from "node:test";
import assert from "node:assert/strict";
import {scheduledInput,scheduleOnce} from "./scheduler.mjs";
const config={profile:"observer",payer:"1",worker:"2",rewardWei:"100",costWei:"20"};
test("observer profile maps to supported task",()=>assert.equal(scheduledInput(config).opportunities[0].taskType,"chain_snapshot"));
test("unknown profile rejected",()=>assert.throws(()=>scheduledInput({...config,profile:"unknown"})));
test("analyst applies minimum profit",()=>assert.equal(scheduledInput({...config,profile:"analyst"}).opportunities[0].minProfitWei,"10000000000000"));
test("scheduler records advisory result once per slot",async()=>{
 const seen=new Set(),operator="0x1111111111111111111111111111111111111111";
 const pool={query:async(sql,args)=>{assert.match(sql,/ON CONFLICT DO NOTHING/);assert.equal(JSON.parse(args[4]).paymentAuthorized,false);const key=args.slice(0,4).join(":");if(seen.has(key))return {rowCount:0};seen.add(key);return {rowCount:1};}};
 const provider={getNetwork:async()=>({chainId:99901n}),getBlock:async()=>({number:12,timestamp:86400})};
 const vault={agents:async()=>({owner:"0x2222222222222222222222222222222222222222",operator,balance:100n,dailyLimit:100n,maxPayment:100n,spent:0n,day:1n})};
 const args={pool,provider,vault,operator,config,now:300000};
 assert.equal((await scheduleOnce(args)).recorded,true);
 assert.equal((await scheduleOnce(args)).recorded,false);
 assert.equal((await scheduleOnce({...args,now:600000})).recorded,true);
});
