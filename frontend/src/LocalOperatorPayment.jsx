import "./local-operator-payment.css";
import React,{useState,useRef} from "react";
import {BrowserProvider,Contract,formatEther,getAddress,Interface,toQuantity} from "ethers";
import {walletProvider} from "./WalletSession.jsx";
import {ELYSIUM,VAULT_ABI} from "./elysium-mainnet.js";
const abi=new Interface(["function pay(uint256,uint256,uint256)"]);
const key=id=>"verion.localSettlement."+id;
export default function LocalOperatorPayment({jobId}){
 const [saved,S]=useState(()=>{try{return JSON.parse(sessionStorage.getItem(key(jobId))||"null");}catch{return null;}});
 const [msg,M]=useState(""),[busy,B]=useState(false);
 const lock=useRef(false);
 async function review(){
 if(lock.current)return;lock.current=true;B(true);M("");
 let prompted=false;
 try{
 const record=JSON.parse(sessionStorage.getItem(key(jobId))||"null"),a=record?.approval;
 if(!record?.prepared||record.paymentConfirmed!==false||record.prompted||record.hash||a?.jobId!==jobId||!Number.isSafeInteger(record.nonce)||record.nonce<0||!Number.isSafeInteger(a.validUntil)||a.validUntil<=Math.floor(Date.now()/1000)||getAddress(a.vault)!==getAddress(ELYSIUM.vault)||BigInt(a.rewardWei)<=0n||BigInt(a.rewardWei)>10000000000000n||a.payerAgent===a.workerAgent)throw Error("Prepared attempt missing, expired or already prompted. Do not retry.");
 const cap=BigInt(record.maxGasWei);
 if(cap<=0n||cap>100000000000000n)throw Error("Invalid gas budget");
 const eth=walletProvider();if(!eth)throw Error("MetaMask required");
 const [account]=await eth.request({method:"eth_accounts"});
 if(!account||getAddress(account)!==getAddress(a.operator)||await eth.request({method:"eth_chainId"})!==ELYSIUM.chainIdHex)throw Error("Select the dedicated operator account on Robinhood Chain");
 const p=new BrowserProvider(eth),vault=new Contract(ELYSIUM.vault,VAULT_ABI,p);
 const [payer,worker]=await Promise.all([vault.agents(a.payerAgent),vault.agents(a.workerAgent)]);
 if(getAddress(payer.owner)!==getAddress(a.owner)||getAddress(payer.operator)!==getAddress(account)||getAddress(payer.owner)===getAddress(account)||BigInt(worker.owner)===0n)throw Error("Vault authorization changed");
 const [latestNonce,pendingNonce]=await Promise.all([p.getTransactionCount(account,"latest"),p.getTransactionCount(account,"pending")]);
 if(latestNonce!==record.nonce||pendingNonce!==record.nonce)throw Error("Reserved nonce changed. Do not retry.");
 if(record.previousHash){const [tx,receipt]=await Promise.all([p.getTransaction(record.previousHash),p.getTransactionReceipt(record.previousHash)]);if(tx||receipt)throw Error("Previous transaction found. Reconcile it instead.");}
 await vault.pay.staticCall(a.payerAgent,a.workerAgent,a.rewardWei,{from:account});
 const data=abi.encodeFunctionData("pay",[a.payerAgent,a.workerAgent,a.rewardWei]);
 const gas=await p.estimateGas({from:account,to:ELYSIUM.vault,data,value:0n});
 const limit=(gas*120n+99n)/100n,fees=await p.getFeeData(),price=fees.gasPrice;
 if(typeof price!=="bigint"||price<=0n||limit*price>cap||await p.getBalance(account)<limit*price)throw Error("Gas estimate exceeds prepared budget");
 const [latest]=await eth.request({method:"eth_accounts"});
 if(!latest||getAddress(latest)!==getAddress(account)||await eth.request({method:"eth_chainId"})!==ELYSIUM.chainIdHex||a.validUntil<=Math.floor(Date.now()/1000))throw Error("Wallet, network or consent changed");
 const [finalLatest,finalPending]=await Promise.all([eth.request({method:"eth_getTransactionCount",params:[account,"latest"]}),eth.request({method:"eth_getTransactionCount",params:[account,"pending"]})]);
 if(BigInt(finalLatest)!==BigInt(record.nonce)||BigInt(finalPending)!==BigInt(record.nonce))throw Error("Reserved nonce changed. Do not retry.");
 const latestRecord=JSON.parse(sessionStorage.getItem(key(jobId))||"null");
 if(!latestRecord||latestRecord.prompted||latestRecord.hash||latestRecord.nonce!==record.nonce)throw Error("Attempt already used");
 const locked={...record,prompted:true};sessionStorage.setItem(key(jobId),JSON.stringify(locked));S(locked);prompted=true;
 const hash=await eth.request({method:"eth_sendTransaction",params:[{from:account,to:ELYSIUM.vault,data,value:"0x0",nonce:toQuantity(record.nonce),gas:toQuantity(limit),gasPrice:toQuantity(price)}]});
 if(!/^0x[0-9a-f]{64}$/i.test(hash))throw Error("Wallet did not return a transaction hash");
 const sent={...locked,hash};sessionStorage.setItem(key(jobId),JSON.stringify(sent));S(sent);
 M("Submitted. Switch back to the owner, sign in, and verify this exact hash in My Jobs.");
 }catch(e){M(prompted?"Wallet prompt opened. Check MetaMask activity; do not submit another payment. "+(e.code===4001?"Request cancelled.":e.message||""):(e.message||"Payment preparation unavailable"));}finally{lock.current=false;B(false);}
 }
 const expired=saved?.approval?.validUntil<=Math.floor(Date.now()/1000);
 return <main className="verion-pay"><div className="vp-top"><strong>VERION</strong><span>ROBINHOOD CHAIN / INTERNAL PILOT</span></div><section className="vp-card"><div className="vp-eyebrow">SETTLEMENT</div><h1>Review payment</h1><p className="vp-muted">Verified agent reward · signed in your own wallet</p>{saved?.approval?<><div className="vp-amount">{formatEther(saved.approval.rewardWei)} <span>ETH</span></div><div className="vp-agents"><div><small>FROM</small><b>Agent #{saved.approval.payerAgent}</b></div><span>→</span><div><small>TO</small><b>Agent #{saved.approval.workerAgent}</b></div></div><dl><dt>Network</dt><dd>Robinhood Chain</dd><dt>Maximum gas</dt><dd>{formatEther(saved.maxGasWei)} ETH</dd><dt>Reserved nonce</dt><dd>{saved.nonce}</dd>{saved.previousHash&&<><dt>Previous transaction</dt><dd className="vp-address">{saved.previousHash}</dd></>}<dt>Operator</dt><dd className="vp-address">{saved.approval.operator}</dd><dt>Consent expires</dt><dd>{new Date(saved.approval.validUntil*1000).toLocaleTimeString()}</dd></dl>{saved.previousHash&&<div className="vp-notice">Same-nonce recovery only. Do not edit the reserved nonce or send a separate payment.</div>}{expired&&!saved.prompted&&<div className="vp-notice">Consent expired. Return to My Agents using the owner account to renew the same payment attempt.</div>}<button className="vp-button" type="button" disabled={busy||expired||saved.prompted||!!saved.hash} onClick={review}>{busy?"Checking payment…":"Review in MetaMask"}</button>{saved.prompted&&!saved.hash&&<div className="vp-notice">Check wallet activity. Do not submit another transaction.</div>}{saved.hash&&<p className="vp-address">Transaction hash: {saved.hash}</p>}</>:<div className="vp-notice">No prepared payment in this browser tab.</div>}{msg&&<div className="vp-notice" role="status">{msg}</div>}<a className="vp-back" href="#myagents">← Return to My Agents</a></section><p className="vp-foot">Non-custodial · No private keys stored by VERION</p></main>;
}
