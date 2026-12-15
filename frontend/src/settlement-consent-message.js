import {getAddress,verifyMessage} from "ethers";
export function consentMessage(p,vault){return ["NEVOCOPS autonomous settlement consent v1","Chain: 4663","Vault: "+getAddress(vault),"Payer agent: "+p.agentId,"Operator: "+getAddress(p.operator),"Enabled: "+p.enabled,"Maximum payment wei: "+p.maxPaymentWei,"Daily budget wei: "+p.dailyBudgetWei,"Total budget wei: "+p.totalBudgetWei,"Maximum gas wei: "+p.maxGasWei,"Valid until: "+p.validUntil,"Nonce: "+p.nonce,"Only verified chain snapshot marketplace jobs created after consent. No withdrawals or arbitrary transfers."].join("\n");}
export function assertConsentSigner(message,signature,owner){
 if(getAddress(verifyMessage(message,signature))!==getAddress(owner))throw Error("Settlement signature does not match owner. No consent submitted.");
}
