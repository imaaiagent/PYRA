import {Wallet,Contract,getAddress,parseEther} from "ethers";
import {auditRelease} from "./router-release-audit.mjs";
import {prepareRouterCandidate} from "./router-settlement.mjs";
const addr=x=>getAddress(x).toLowerCase();
export async function auditRouterPilot({pool,provider,role,env=process.env}){
 const result={role,jobId:env.ROUTER_TEST_JOB_ID,paymentAuthorized:false,broadcast:false};
 let stage="signer";
 try{
  const prefix=role==="verifier"?"ROUTER_VERIFIER":"ROUTER_RELAYER",other=role==="verifier"?"ROUTER_RELAYER":"ROUTER_VERIFIER";
  if(env[other+"_PRIVATE_KEY"]||!/^0x[0-9a-f]{64}$/i.test(env[prefix+"_PRIVATE_KEY"]||""))throw Error("Signer isolation");
  if(addr(new Wallet(env[prefix+"_PRIVATE_KEY"]).address)!==addr(env[prefix+"_ADDRESS"]))throw Error("Signer mismatch");
  result.signerMatches=true;
  stage="journal";const journal=await auditRelease(pool);result.unresolved=journal.unresolved;result.approvedJobs=journal.approvedJobs;
  if(journal.unresolved!==0||!journal.routerSchemaPresent||!journal.relayJournalPresent)throw Error("Journal blocked");
  stage="chain";const head=await provider.getBlock("latest");
  const v=new Contract(env.ROBINHOOD_VAULT_ADDRESS,["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"],provider);
  const router=new Contract(env.ROUTER_ADDRESS,["function gasBalances(uint256) view returns(uint256)","function gasPolicies(uint256) view returns(address relayer,uint256 bounty,uint256 totalLimit,uint256 spent)"],provider);
  const [agent,balance,escrow,gas]=await Promise.all([v.agents(env.ROUTER_TEST_PAYER_AGENT_ID),provider.getBalance(env.ROUTER_RELAYER_ADDRESS),router.gasBalances(env.ROUTER_TEST_PAYER_AGENT_ID),router.gasPolicies(env.ROUTER_TEST_PAYER_AGENT_ID)]);
  result.relayerBalanceWei=String(balance);result.escrowWei=String(escrow);result.bountyWei=String(gas.bounty);result.agentBalanceWei=String(agent.balance);
  result.observedOwner=addr(agent.owner);
  if(!/^0x[0-9a-f]{40}$/i.test(env.ROUTER_TEST_OWNER||""))throw Error("Invalid configured owner address");
  if(addr(agent.owner)!==addr(env.ROUTER_TEST_OWNER)||addr(agent.operator)!==addr(env.ROUTER_ADDRESS)||addr(gas.relayer)!==addr(env.ROUTER_RELAYER_ADDRESS)||gas.bounty!==parseEther("0.000005")||escrow<gas.bounty||gas.totalLimit-gas.spent<gas.bounty)throw Error("Policy mismatch");
  stage="job";const c=await pool.connect();
  try{
   await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
   const {rows:[runtime]}=await c.query("SELECT agent_id FROM nevo_robinhood.runtime_profiles WHERE agent_id=$1 AND lower(owner)=$2 AND config->>'enabled'='true'",[env.ROUTER_TEST_PAYER_AGENT_ID,addr(env.ROUTER_TEST_OWNER)]);
   if(!runtime)throw Error("Runtime disabled");
   const candidate=await prepareRouterCandidate({pool:c,provider,routerAddress:env.ROUTER_ADDRESS,routerCodeHash:env.ROUTER_CODE_HASH,vaultAddress:env.ROBINHOOD_VAULT_ADDRESS,jobId:env.ROUTER_TEST_JOB_ID,sessionOwner:env.ROUTER_TEST_OWNER,deadline:head.timestamp+240});
   const m=candidate.typed.message;
   if(m.payer!=="2"||m.worker!=="1"||m.reward!==String(parseEther("0.00001"))||addr(candidate.verifier)!==addr(env.ROUTER_VERIFIER_ADDRESS)||agent.balance<BigInt(m.reward))throw Error("Target mismatch");
   await c.query("COMMIT");result.status="eligible_readonly";
  }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
 }catch(e){result.status="blocked";result.stage=stage;result.reason=["Verified unpaid job required","Current owner runtime required","Runtime disabled","Snapshot outside job window","Evidence recheck failed","Owner or policy mismatch","Already settled","Target mismatch","Journal blocked","Signer isolation","Signer mismatch","Policy mismatch","Invalid configured owner address"].includes(e.message)?e.message:"Check failed";}
 console.log("VERION router readiness:",JSON.stringify(result));return result;
}
