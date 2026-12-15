import test from "node:test";
import assert from "node:assert/strict";
import {Wallet,getAddress} from "ethers";
import {consentMessage,assertConsentSigner} from "./src/settlement-consent-message.js";
const vault="0x"+"ab".repeat(20),operator=Wallet.createRandom(),owner=Wallet.createRandom();
const p={agentId:"2",operator:operator.address,enabled:true,maxPaymentWei:"10000000000000",dailyBudgetWei:"10000000000000",totalBudgetWei:"10000000000000",maxGasWei:"10000000000000",validUntil:2000,nonce:1600};
test("consent uses canonical checksum vault independently of configuration casing",async()=>{const canonical=getAddress(vault),a=consentMessage(p,vault),b=consentMessage(p,canonical);assert.notEqual(vault,canonical);assert.equal(a,b);assert.ok(a.includes("Vault: "+canonical+"\n"));const sig=await owner.signMessage(a);assert.doesNotThrow(()=>assertConsentSigner(b,sig,owner.address));assert.throws(()=>assertConsentSigner(b,sig,operator.address),/does not match owner/);assert.throws(()=>assertConsentSigner(consentMessage({...p,totalBudgetWei:"20000000000000"},vault),sig,owner.address),/does not match owner/);});

test("invalid vault addresses are rejected rather than signed",()=>{assert.throws(()=>consentMessage(p,"0x"+"ab".repeat(19)),/invalid address/);assert.throws(()=>consentMessage(p,"0x"+"ab".repeat(21)),/invalid address/);});
