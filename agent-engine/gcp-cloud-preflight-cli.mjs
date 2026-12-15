// Standalone operator diagnostic; no server/worker wiring. A short-lived token is
// received over stdin, never argv, environment, log output or a persistent file.
import {inspectCloudProvisioner} from "./gcp-cloud-preflight.mjs";
async function run(){
 if(process.argv.length!==3||process.stdin.isTTY){console.error("Supply a reviewed key ring argument and a short-lived token through stdin.");process.exitCode=2;return;}
 let input="";
 try{
  process.stdin.setEncoding("utf8");
  for await(const chunk of process.stdin){input+=chunk;if(input.length>8194)throw Error("Input too long");}
  const result=await inspectCloudProvisioner({keyRing:process.argv[2],getAccessToken:async()=>input.trim()});
  console.log(JSON.stringify(result,null,2));process.exitCode=result.status==="ring_permissions_observed"?0:1;
 }catch{console.error("Cloud preflight unavailable");process.exitCode=1;}finally{input="";}
}
await run();
