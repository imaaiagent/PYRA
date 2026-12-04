import {JsonRpcProvider} from "ethers";
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export const rateLimited=e=>e?.info?.error?.code===-32017||e?.error?.code===-32017||e?.code===-32017||/rate limit|too many requests|429/i.test([e?.message,e?.info?.error?.message,e?.error?.message].join(" "));
let tail=Promise.resolve(),last=0;
export class PacedProvider extends JsonRpcProvider{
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
