import {createPublicKey,createPrivateKey,createHash} from "node:crypto";
import {Wallet,Contract,JsonRpcProvider,getAddress,keccak256} from "ethers";
import {pathToFileURL} from "node:url";
import {ROUTER_ABI} from "./router-settlement.mjs";
const router="0xe44e339bc45cb3d5b13075961955f0c027c00363",routerHash="0x25c73e569080c60354d725d1ded23e35a1b3fa3d44d5764f7eb9203a2e80e6a0";
const addr=x=>getAddress(x).toLowerCase();
const closed={paymentAuthorized:false,broadcast:false,executionReady:false};
export async function auditFeeRole({env={},provider}={}){
 const role=env.STANDARD_PRIVY_HANDOFF_ROLE,checks={paused:env.SETTLEMENT_PAUSED==="true",roleValid:["verifier","payment"].includes(role),legacyHandoffDisabled:env.STANDARD_PRIVY_HANDOFF_ENABLED!=="true",executionDisabled:["PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_PRIVY_VERIFIER_HANDOFF_WORKER_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","VERION_PROTOCOL_FEE_ONE_SHOT_ENABLED","VERION_PROTOCOL_FEE_BROADCAST_ENABLED"].every(k=>env[k]!=="true"),roleSeparated:false,handoffKeyMatches:false,verifierAddressMatches:false,chainPolicyMatches:false};
 let handoffDigest;
 try{
 if(!Object.values(checks).slice(0,4).every(Boolean))throw Error();
 checks.roleSeparated=role==="verifier"?!!env.ROUTER_VERIFIER_PRIVATE_KEY&&!env.STANDARD_PRIVY_HANDOFF_PRIVATE_KEY&&!env.VERION_PROTOCOL_FEE_RUNTIME_AUTH_KEY&&!env.VERION_PROTOCOL_FEE_RUNTIME_APP_SECRET:!env.ROUTER_VERIFIER_PRIVATE_KEY&&!!env.STANDARD_PRIVY_HANDOFF_PRIVATE_KEY&&!!env.VERION_PROTOCOL_FEE_RUNTIME_AUTH_KEY;
 if(!checks.roleSeparated)throw Error();
 const key=role==="verifier"?createPublicKey(env.STANDARD_PRIVY_HANDOFF_PUBLIC_KEY):createPublicKey(createPrivateKey(env.STANDARD_PRIVY_HANDOFF_PRIVATE_KEY));
 handoffDigest="0x"+createHash("sha256").update(key.export({format:"der",type:"spki"})).digest("hex");
 checks.handoffKeyMatches=key.asymmetricKeyType==="rsa"&&key.asymmetricKeyDetails.modulusLength===3072&&key.asymmetricKeyDetails.publicExponent===65537n&&handoffDigest===env.STANDARD_PRIVY_HANDOFF_KEY_DIGEST;
 const verifier=addr(env.ROUTER_VERIFIER_ADDRESS);
 checks.verifierAddressMatches=role==="verifier"?addr(new Wallet(env.ROUTER_VERIFIER_PRIVATE_KEY).address)===verifier:true;
 const h=await provider.getBlock("latest");
 if((await provider.getNetwork()).chainId!==4663n||!h?.hash||keccak256(await provider.getCode(router,h.number))!==routerHash)throw Error();
 const r=new Contract(router,ROUTER_ABI,provider),p=await r.policy(2,{blockTag:h.number});
 checks.chainPolicyMatches=addr(p.terms.verifier)===verifier&&(await provider.getBlock(h.number))?.hash===h.hash;
 }catch{}
 return {...closed,status:Object.values(checks).every(Boolean)?"fee_role_audit_passed":"fee_role_audit_blocked",role,checks,handoffDigest};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 let provider;
 try{if(process.argv.length!==2||new URL(process.env.ROBINHOOD_RPC_URL).protocol!=="https:")throw Error();provider=new JsonRpcProvider(process.env.ROBINHOOD_RPC_URL);const r=await auditFeeRole({env:process.env,provider});console.log(JSON.stringify(r));if(r.status!=="fee_role_audit_passed")process.exitCode=1;}catch{console.log(JSON.stringify({...closed,status:"fee_role_audit_blocked"}));process.exitCode=1;}finally{provider?.destroy();}
}
