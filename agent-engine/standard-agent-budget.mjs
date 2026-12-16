import {getAddress,ZeroAddress,verifyMessage,id} from "ethers";
const addr=x=>{const a=getAddress(x).toLowerCase();if(a===ZeroAddress)throw Error("Zero address");return a;};
const qty=x=>{if(typeof x!=="string"||!/^[1-9][0-9]{0,77}$/.test(x)||BigInt(x)>=2n**256n)throw Error("Invalid budget quantity");return BigInt(x);};
const hash=x=>{if(!/^0x[0-9a-f]{64}$/.test(x||""))throw Error("Invalid hash");return x;};
const jobId=x=>{if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x||""))throw Error("Invalid job");return x;};
const safeTime=x=>{if(!Number.isSafeInteger(x)||x<=0)throw Error("Invalid time");return x;};
const fields=["chainId","owner","vault","router","routerCodeHash","verifier","gasWallet","payer","epoch","workers","maxRewardWei","dailyRewardWei","totalRewardWei","maxGasWei","dailyGasWei","totalGasWei","maxJobs","startsAt","expiresAt","nonce"];
function validate(b){
 if(!b||Object.keys(b).sort().join(",")!==[...fields].sort().join(",")||b.chainId!==4663)throw Error("Invalid budget");
 const roles=[b.owner,b.vault,b.router,b.verifier,b.gasWallet].map(addr);
 if(new Set(roles).size!==5)throw Error("Distinct roles required");
 qty(b.payer);qty(b.epoch);hash(b.routerCodeHash);hash(b.nonce);
 if(!Array.isArray(b.workers)||b.workers.length<1||b.workers.length>32||b.workers.some((v,i)=>qty(v)===BigInt(b.payer)||(i>0&&BigInt(v)<=BigInt(b.workers[i-1]))))throw Error("Invalid recipients");
 for(const [a,d,t] of [[b.maxRewardWei,b.dailyRewardWei,b.totalRewardWei],[b.maxGasWei,b.dailyGasWei,b.totalGasWei]])if(qty(a)>qty(d)||qty(d)>qty(t))throw Error("Invalid caps");
 if(!Number.isSafeInteger(b.maxJobs)||b.maxJobs<1||b.maxJobs>100||safeTime(b.expiresAt)<=safeTime(b.startsAt)||b.expiresAt-b.startsAt>604800)throw Error("Invalid budget window");
 return roles;
}
export function standardBudgetMessage(b){
 const [owner,vault,router,verifier,gasWallet]=validate(b);
 return ["VERION standard agent budget v1","Chain: 4663","Owner: "+owner,"Vault: "+vault,"Router: "+router,"Router runtime hash: "+b.routerCodeHash,"Verifier: "+verifier,"Gas wallet: "+gasWallet,"Payer: "+b.payer,"Router epoch: "+b.epoch,"Allowed workers: "+b.workers.join(","),"Maximum reward per job wei: "+b.maxRewardWei,"Daily reward wei: "+b.dailyRewardWei,"Total reward wei: "+b.totalRewardWei,"Maximum network fee per job wei: "+b.maxGasWei,"Daily network fees wei: "+b.dailyGasWei,"Total network fees wei: "+b.totalGasWei,"Maximum jobs: "+b.maxJobs,"Starts: "+b.startsAt,"Expires: "+b.expiresAt,"Nonce: "+b.nonce,"Only verified jobs through the shared router; no protocol fee, sponsorship or arbitrary transfers. Reservations count conservatively even if a transaction fails."].join("\n");
}
export function standardBudgetId(b){return id(standardBudgetMessage(b));}
export function verifyStandardBudget(b,signature,now){
 safeTime(now);const message=standardBudgetMessage(b);
 if(now<b.startsAt||now>=b.expiresAt||addr(verifyMessage(message,signature))!==addr(b.owner))throw Error("Budget authorization invalid or expired");
 return standardBudgetId(b);
}
export function standardBudgetRevocationMessage(b){return ["VERION revoke standard agent budget v1","Chain: 4663","Owner: "+addr(b.owner),"Budget: "+standardBudgetId(b),"Stop new reservations. This does not cancel an already issued on-chain voucher."].join("\n");}
export function verifyStandardBudgetRevocation(b,signature){if(addr(verifyMessage(standardBudgetRevocationMessage(b),signature))!==addr(b.owner))throw Error("Invalid budget revocation");return standardBudgetId(b);}
// Pure reservation check. Observations and previous reservations MUST come
// from locked trusted state. No actual voucher, signer or transaction here.
export function assessBudgetReservation({budget:b,signature,now,job,observed:o,reservations,revoked=false}){
 const budgetId=verifyStandardBudget(b,signature,now);
 if(revoked||!o||o.chainId!==4663||o.reviewedCode!==true||o.signerBindingVerified!==true||o.legacyBroadcastDisabled!==true||o.gasBountyWei!==0n||o.epoch!==b.epoch||o.routerCodeHash!==b.routerCodeHash)throw Error("Budget binding blocked");
 for(const k of ["owner","vault","router","verifier","gasWallet"])if(addr(o[k])!==addr(b[k]))throw Error("Budget role mismatch");
 if(addr(o.vaultOperator)!==addr(b.router)||!job||job.payer!==b.payer||!b.workers.includes(job.worker)||job.evidenceVerified!==true||job.unpaid!==true||job.deadline<=now||!Number.isSafeInteger(job.deadline)||job.deadline>b.expiresAt)throw Error("Job not authorized");
 const key=jobId(job.id),reward=qty(job.rewardWei),gas=qty(job.maximumGasWei),day=Math.floor(now/86400);
 if(reward>BigInt(b.maxRewardWei)||gas>BigInt(b.maxGasWei))throw Error("Per-job budget exceeded");
 if(typeof o.vaultBalanceWei!=="bigint"||typeof o.gasWalletBalanceWei!=="bigint"||reward>o.vaultBalanceWei||gas>o.gasWalletBalanceWei)throw Error("Agent funding insufficient");
 if(!Array.isArray(reservations))throw Error("Reservation journal missing");
 let totalR=0n,totalG=0n,dailyR=0n,dailyG=0n;
 const seen=new Set();
 for(const r of reservations){
  if(r.budgetId!==budgetId||seen.has(jobId(r.jobId))||!Number.isSafeInteger(r.day)||r.day<Math.floor(b.startsAt/86400)||r.day>day)throw Error("Invalid reservation journal");
  seen.add(r.jobId);const rr=qty(r.rewardWei),gg=qty(r.maximumGasWei);
  totalR+=rr;totalG+=gg;if(r.day===day){dailyR+=rr;dailyG+=gg;}
 }
 if(seen.has(key))throw Error("Job already reserved");
 if(reservations.length>=b.maxJobs||totalR+reward>BigInt(b.totalRewardWei)||totalG+gas>BigInt(b.totalGasWei)||dailyR+reward>BigInt(b.dailyRewardWei)||dailyG+gas>BigInt(b.dailyGasWei))throw Error("Budget exhausted");
 return {budgetId,jobId:key,day,rewardWei:String(reward),maximumGasWei:String(gas),remainingRewardWei:String(BigInt(b.totalRewardWei)-totalR-reward),remainingGasWei:String(BigInt(b.totalGasWei)-totalG-gas),paymentAuthorized:false,broadcast:false};
}

// Derive an exact job envelope from a signed budget and a durable reservation.
// A budget signature is never represented as an owner signature on a job.
export function deriveBudgetJobConsent({budget:b,signature,reservation:r,now}){
 const budgetId=verifyStandardBudget(b,signature,now);
 if(!r||r.budgetId!==budgetId||!b.workers.includes(r.worker)||r.payer!==b.payer||r.day<Math.floor(b.startsAt/86400)||r.day>Math.floor(now/86400)||!Number.isSafeInteger(r.day)||!Number.isSafeInteger(r.deadline)||r.deadline<=now||r.deadline>b.expiresAt||qty(r.rewardWei)>qty(b.maxRewardWei)||qty(r.maximumGasWei)>qty(b.maxGasWei))throw Error("Budget job authorization mismatch");
 hash(r.voucherDigest);
 return {chainId:4663,owner:b.owner,vault:b.vault,router:b.router,routerCodeHash:b.routerCodeHash,verifier:b.verifier,gasWallet:b.gasWallet,jobId:jobId(r.jobId),payer:b.payer,worker:r.worker,rewardWei:r.rewardWei,maxGasWei:r.maximumGasWei,expiresAt:r.deadline};
}
