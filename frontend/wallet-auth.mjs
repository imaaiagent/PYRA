import {randomBytes,createHash} from "node:crypto";
import {getAddress,verifyMessage} from "ethers";
const CHALLENGE_MS=5*60*1000, SESSION_MS=8*60*60*1000, MAX=10000;
const challenges=new Map(),sessions=new Map();
const digest=s=>createHash("sha256").update(s).digest("hex");
const random=()=>randomBytes(32).toString("hex");
const normalize=a=>getAddress(a).toLowerCase();
function prune(map,now){for(const [k,v] of map)if(v.expires<=now)map.delete(k);while(map.size>=MAX)map.delete(map.keys().next().value);}
function cookie(req){return /(?:^|;\s*)__Host-verion_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie||"")?.[1];}
function setCookie(res,value,maxAge){res.setHeader("Set-Cookie","__Host-verion_session="+value+"; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age="+maxAge);}
export function sessionOwner(req,now=Date.now()){const raw=cookie(req);if(!raw)return null;const key=digest(raw),s=sessions.get(key);if(!s||s.expires<=now){sessions.delete(key);return null;}return s.address;}
function revoke(req){const raw=cookie(req);if(raw)sessions.delete(digest(raw));}
export function issueChallenge(address,host,now=Date.now()){
 address=normalize(address);if(typeof host!=="string"||! /^[a-z0-9.\-:[\]]{1,253}$/i.test(host))throw Error("Invalid host");
 prune(challenges,now);const nonce=random(),expires=now+CHALLENGE_MS;
 const message=[host+" wants you to sign in to VERION", "Wallet: "+address,"Chain: 4663","Nonce: "+nonce,"Expires: "+new Date(expires).toISOString(),"Sign-in only. No transaction, payment, delegation or withdrawal permission."].join("\n");
 challenges.set(nonce,{address,message,host,expires});return {nonce,message,expiresAt:expires};
}
export function consumeChallenge({nonce,signature},host,now=Date.now()){
 if(typeof nonce!=="string"||!/^[a-f0-9]{64}$/.test(nonce)||typeof signature!=="string"||!/^0x[0-9a-f]{130}$/i.test(signature))throw Error("Invalid signature");
 const c=challenges.get(nonce);if(!c||c.expires<=now||c.host!==host)throw Error("Challenge expired");challenges.delete(nonce);
 if(normalize(verifyMessage(c.message,signature))!==c.address)throw Error("Wrong signer");return c.address;
}
export async function walletAuth(req,res,send,path){
 if(path==="/api/auth/session"&&req.method==="GET"){const address=sessionOwner(req);return send(200,{address});}
 if(req.method!=="POST")return send(405,{error:"Method not allowed"});
 const host=req.headers.host||"",origin=req.headers.origin;
 if(origin&&origin!=="https://"+host&&!(host.startsWith("127.0.0.1:")&&origin==="http://"+host))return send(403,{error:"Origin not allowed"});
 if(req.headers["sec-fetch-site"]==="cross-site")return send(403,{error:"Origin not allowed"});
 if(path==="/api/auth/logout"){revoke(req);setCookie(res,"",0);return send(200,{address:null});}
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"]||""))return send(415,{error:"JSON required"});
 let body="";for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>2048)return send(413,{error:"Too large"});}
 try{const data=JSON.parse(body);
 if(path==="/api/auth/challenge")return send(200,issueChallenge(data.address,host));
 if(path==="/api/auth/verify"){const address=consumeChallenge(data,host);revoke(req);prune(sessions,Date.now());const secret=random();sessions.set(digest(secret),{address,expires:Date.now()+SESSION_MS});setCookie(res,secret,SESSION_MS/1000);return send(200,{address});}
 return send(404,{error:"Not found"});
 }catch{return send(401,{error:"Wallet sign-in rejected. Request a new challenge."});}
}
