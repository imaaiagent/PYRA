import {JsonRpcProvider} from "ethers";
import {ROBINHOOD} from "./robinhood-network.mjs";
import {verifyFeeRouteRelease} from "./protocol-fee-release.mjs";
const provider=new JsonRpcProvider(ROBINHOOD.rpcUrl);
try{
 const result=await verifyFeeRouteRelease(provider);
 console.log(JSON.stringify(result));
 if(result.status!=="fee_route_identity_verified"||result.broadcast!==false||result.paymentAuthorized!==false||result.collectionEnabled!==false)throw Error("Fee route release check failed");
}finally{provider.destroy();}
