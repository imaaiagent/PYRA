import {Wallet,Transaction,Interface,getAddress} from "ethers";
import {createHash,sign,generateKeyPairSync} from "node:crypto";
import {canonicalPrivyRequest} from "./standard-privy-auth-transport.mjs";
import {routerTypedData,ROUTER_ABI} from "./router-settlement.mjs";
import {reserveLockedPrivyProductionVoucher,stageLockedPrivyMainnetAttempt,readSettlementIdentity} from "./standard-settlement-identity.mjs";
import {preparePinnedPrivyRequest} from "./standard-privy-production-signing.mjs";
import {recordPinnedPrivyHash} from "./standard-privy-hash-reconciliation.mjs";
const addr=x=>getAddress(x).toLowerCase(),abi=new Interface(ROUTER_ABI);
const base={paymentAuthorized:false,broadcast:false,executionReady:false,mainnetFeeBoundVerified:false,retryAllowed:false};
// One private orchestration boundary for the production-shaped primitives.
// Only the isolated CI signer is enabled. No production key, network POST,
// broadcast, automatic retry, public endpoint or raw response output.
// A later live release must independently establish fee and authorization
// gates; switching a generic environment flag cannot enable this fixture.
export async function runPrivySigningPipelineFixture({pool,provider,env={},verifier,gasSigner}){
 const url=process.env.ROBINHOOD_PRIVY_TEST_DATABASE_URL;
 if(process.env.GITHUB_ACTIONS!=="true"||env.STANDARD_PRIVY_PIPELINE_FIXTURE_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true"||
 env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||!url||pool?.options?.connectionString!==url||
 new URL(url).hostname!=="127.0.0.1"||new URL(url).pathname!=="/verion_privy_ci"||
 !(verifier instanceof Wallet)||!(gasSigner instanceof Wallet)||verifier.provider!==null||gasSigner.provider!==null||
 env.STANDARD_PRIVY_RUNTIME_APP_SECRET||env.STANDARD_PRIVY_RUNTIME_AUTH_KEY)return {...base,status:"disabled"};
 const jobId=env.STANDARD_PRIVY_TEST_JOB_ID,agentId=env.STANDARD_PRIVY_TEST_AGENT_ID;
 let phase="reservation";
 try{
 const db=await pool.query("SELECT current_database() AS db,current_user AS role");
 if(db.rows[0]?.db!=="verion_privy_ci"||db.rows[0]?.role!=="verion")throw Error("Not isolated CI");
 const args={pool,provider,sessionOwner:env.ROUTER_TEST_OWNER,agentId};
 const reservation=await reserveLockedPrivyProductionVoucher({...args,env:{...env,STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED:"true",STANDARD_PRIVY_VOUCHER_RESERVATION_ACK:"reserve-only-v1"}});
 if(reservation.status!=="production_voucher_reserved_unsigned")throw Error("Reservation failed");
 phase="verifier";
 const {rows:[journal]}=await pool.query("SELECT * FROM nevo_robinhood.privy_production_consents WHERE job_id=$1 AND proof_digest=$2",[jobId,reservation.proofDigest]);
 if(!journal||addr(verifier.address)!==addr(journal.consent.verifier)||addr(gasSigner.address)!==addr(journal.consent.gasWallet))throw Error("Wrong fixture signers");
 const typed=routerTypedData({routerAddress:journal.consent.router,job:{id:jobId,payer_agent:journal.consent.payer,worker_agent:journal.consent.worker,reward_wei:journal.consent.rewardWei,result_digest:journal.evidence_digest.slice(2)},epoch:String(journal.epoch),deadline:reservation.deadline});
 if(typed.digest!==reservation.voucherDigest)throw Error("Voucher mismatch");
 const verifierSignature=await verifier.signTypedData(typed.domain,typed.types,typed.message);
 phase="attempt";
 const stage=await stageLockedPrivyMainnetAttempt({...args,verifierSignature,env:{...env,STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED:"false",STANDARD_PRIVY_MAINNET_ENVELOPE_REVIEW_ENABLED:"true",STANDARD_PRIVY_EXACT_FEE_QUOTE_ENABLED:"true",STANDARD_PRIVY_ATTEMPT_STAGE_ENABLED:"true",STANDARD_PRIVY_ATTEMPT_STAGE_ACK:"journal-only-v1"}});
 if(stage.status!=="mainnet_attempt_staged_unsigned")throw Error("Attempt not staged");
 phase="signing";
 const {rows:[attempt]}=await pool.query("SELECT * FROM nevo_robinhood.privy_execution_attempts WHERE job_id=$1",[jobId]);
 const {rows:[storedReservation]}=await pool.query("SELECT * FROM nevo_robinhood.privy_voucher_reservations WHERE job_id=$1",[jobId]);
 const binding=await readSettlementIdentity({client:pool,agentId});
 const unsigned=Transaction.from({type:2,chainId:4663,to:journal.consent.router,value:0n,nonce:stage.nonce,gasLimit:BigInt(stage.gasLimit),maxFeePerGas:BigInt(stage.maxFeePerGasWei),maxPriorityFeePerGas:BigInt(stage.maxPriorityFeePerGasWei),data:abi.encodeFunctionData("settle",[typed.message,verifierSignature]),accessList:[]}).unsignedSerialized;
 const request=preparePinnedPrivyRequest({binding,journal,reservation:storedReservation,attempt,unsigned,env:{...env,STANDARD_PRIVY_PINNED_REQUEST_REVIEW_ENABLED:"true"}});
 if(request.envelopeDigest!==stage.envelopeDigest)throw Error("Envelope drift");
 const head=await provider.getBlock("latest");
 if(!head?.hash||head.timestamp<Number(attempt.prepared_at)||head.timestamp-Number(attempt.prepared_at)>15||head.timestamp>=reservation.deadline||await provider.getTransactionCount(gasSigner.address,"pending")!==stage.nonce)throw Error("Stale signing attempt");
 // Authenticate the exact request with a throwaway P-256 key. Exercise
 // the same canonical request representation as the Privy transport,
 // without network or real authorization secrets.
 const {privateKey}=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
 const endpoint="https://api.privy.io/v1/wallets/"+request.walletId+"/rpc";
 const headers={"privy-app-id":binding.appId,"privy-request-expiry":String(Date.now()+15000),"privy-idempotency-key":createHash("sha256").update(binding.appId+":"+request.walletId+":"+request.envelopeDigest).digest("hex")};
 const auth=sign("sha256",Buffer.from(canonicalPrivyRequest({version:1,method:"POST",url:endpoint,body:request.body,headers})),privateKey);
 if(!auth.length)throw Error("Fixture authorization failed");
 const p=request.body.params.transaction;
 const raw=await gasSigner.signTransaction({type:p.type,chainId:p.chain_id,to:p.to,data:p.data,value:BigInt(p.value),nonce:Number(BigInt(p.nonce)),gasLimit:BigInt(p.gas_limit),maxFeePerGas:BigInt(p.max_fee_per_gas),maxPriorityFeePerGas:BigInt(p.max_priority_fee_per_gas),accessList:[]});
 phase="hash";
 const recorded=await recordPinnedPrivyHash({pool,provider,raw,env:{...env,STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED:"false",STANDARD_PRIVY_ATTEMPT_STAGE_ENABLED:"false",STANDARD_PRIVY_HASH_RECONCILIATION_ENABLED:"true",STANDARD_PRIVY_HASH_RECONCILIATION_ACK:"hash-only-v1"}});
 if(recorded.status!=="pinned_hash_recorded")throw Error("Hash unresolved");
 return {...base,status:"pipeline_fixture_hash_recorded",jobId,proofDigest:stage.proofDigest,envelopeDigest:stage.envelopeDigest,txHash:recorded.txHash};
 }catch{return {...base,status:"pipeline_fixture_blocked",jobId,phase};}
}
