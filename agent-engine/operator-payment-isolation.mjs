import {getAddress,ZeroAddress} from "ethers";
import {inspectOperatorPaymentConflicts} from "./signer-provisioning.mjs";
// Fresh payment staging only. Caller holds the existing global settlement lock,
// operator lock and job row lock for the same transaction through durable insert.
// Does not grant authorization or change recovery rules.
export async function assertFreshOperatorPayment({client,provider,agentId,operator}){
 if(typeof agentId!=="string"||!/^[1-9][0-9]{0,77}$/.test(agentId)||BigInt(agentId)>=2n**256n)throw Error("Invalid payer agent");
 const op=getAddress(operator).toLowerCase();
 if(op===ZeroAddress)throw Error("Invalid operator");
 const conflicts=await inspectOperatorPaymentConflicts({pool:client,agentId,operator:op});
 if(conflicts.crossAgent)throw Error("Cross-agent operator conflict");
 if(conflicts.unresolved)throw Error("Operator has unresolved settlement");
 // Do not let an env-configured legacy signer use a different agent's reserved
 // cloud operator, or substitute the operator of an existing provisioned agent.
 const {rows:[binding]}=await client.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.signer_provision_requests WHERE state='provisioned' AND ((operator_address=$1 AND agent_id<>$2) OR (agent_id=$2 AND operator_address<>$1))) AS conflict",[op,agentId]);
 if(binding?.conflict!==false)throw Error("Signer registry conflict or unavailable");
 const [latest,pending]=await Promise.all(["latest","pending"].map(tag=>provider.getTransactionCount(op,tag)));
 if(!Number.isSafeInteger(latest)||!Number.isSafeInteger(pending)||latest<0||latest!==pending)throw Error("Operator nonce unresolved");
 return latest;
}
// A stored historical nonce must not cause new staging to skip a nonce that the
// canonical account has not consumed. Reconcile history instead.
export function assertFreshNonce(chainNonce,lastStoredNonce){
 if(!Number.isSafeInteger(chainNonce)||chainNonce<0)throw Error("Operator nonce unresolved");
 if(lastStoredNonce!==null&&lastStoredNonce!==undefined){
  const value=String(lastStoredNonce);
  if(!/^(0|[1-9][0-9]*)$/.test(value)||BigInt(value)>=BigInt(chainNonce))throw Error("Stored operator nonce unresolved");
 }
 return chainNonce;
}
