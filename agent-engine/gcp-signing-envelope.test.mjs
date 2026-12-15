import test from "node:test";
import assert from "node:assert/strict";
import {Wallet,Transaction,Interface,id,toBeHex} from "ethers";
import {crc32c} from "./gcp-signer-provider.mjs";
import {buildKmsSettlementRequest,verifyKmsSettlementResponse} from "./gcp-signing-envelope.mjs";
const ring="projects/verion-test/locations/us-east1/keyRings/test",vault="0x"+"11".repeat(20),owner="0x"+"22".repeat(20),abi=new Interface(["function pay(uint256,uint256,uint256)"]);
function der(sig){
 const integer=v=>{let b=Buffer.from(toBeHex(BigInt(v)).slice(2),"hex");if(b[0]&128)b=Buffer.concat([Buffer.from([0]),b]);return Buffer.concat([Buffer.from([2,b.length]),b]);};
 const body=Buffer.concat([integer(sig.r),integer(sig.s)]);return Buffer.concat([Buffer.from([48,body.length]),body]);
}
function fixture(){
 const wallet=Wallet.createRandom(),operator=wallet.address.toLowerCase(),requestId=id(["verion-signer-v1","4663",vault,"2",owner].join(":")),keyRef="verion-"+Buffer.from(requestId.slice(2),"hex").toString("base64url");
 const name=ring+"/cryptoKeys/"+keyRef+"/cryptoKeyVersions/1";
 const binding={state:"provisioned",chainId:4663,agentId:"2",owner,vault,operatorAddress:operator,requestId,keyRef,keyVersionResource:name};
 const expected={vault,operator,payer:2n,worker:1n,reward:1000n,maxRewardWei:1000n,maxGasWei:1000000n,operatorBalanceWei:1000000n,nonce:2};
 const tx={type:2,chainId:4663,to:vault,nonce:2,value:0n,data:abi.encodeFunctionData("pay",[2,1,1000]),gasLimit:50000n,maxFeePerGas:10n,maxPriorityFeePerGas:1n,accessList:[]};
 const unsigned=Transaction.from(tx).unsignedSerialized,args={binding,expected,unsigned,pinnedKeyRing:ring};
 const mockResponse=wallet=>{const bytes=der(wallet.signingKey.sign(Transaction.from(unsigned).unsignedHash));return {name,protectionLevel:"HSM",verifiedDigestCrc32c:true,signature:bytes.toString("base64"),signatureCrc32c:String(crc32c(bytes))};};
 return {wallet,tx,args,mockResponse};
}
test("mock HSM response matches offline Ethereum transaction; request uses original digest and checksum",async()=>{
 const f=fixture(),r=buildKmsSettlementRequest(f.args),digest=Buffer.from(Transaction.from(f.args.unsigned).unsignedHash.slice(2),"hex");
 assert.equal(r.name,f.args.binding.keyVersionResource);assert.equal(r.body.digest.sha256,digest.toString("base64"));assert.equal(r.body.digestCrc32c,String(crc32c(digest)));
 const p=verifyKmsSettlementResponse({...f.args,response:f.mockResponse(f.wallet)});assert.equal(p.raw,await f.wallet.signTransaction(f.tx));
});
test("cannot substitute another agent, owner, operator, vault, key ring or key version",()=>{
 const f=fixture();for(const change of [{agentId:"3"},{owner:"0x"+"33".repeat(20)},{operatorAddress:Wallet.createRandom().address},{vault:"0x"+"44".repeat(20)},{chainId:1},{state:"requested"},{keyRef:"other"},{requestId:"0x"+"11".repeat(32)},{keyVersionResource:f.args.binding.keyVersionResource.replace("/1","/2")},{keyVersionResource:undefined}]){
  assert.throws(()=>buildKmsSettlementRequest({...f.args,binding:{...f.args.binding,...change}}));
 }
 assert.throws(()=>buildKmsSettlementRequest({...f.args,pinnedKeyRing:ring+"-other"}));
});
test("reject corrupt checksum, unexpected key, non-HSM, missing digest verification and wrong signer",()=>{
 const f=fixture(),r=f.mockResponse(f.wallet);
 for(const change of [{name:r.name+"/other"},{protectionLevel:"SOFTWARE"},{verifiedDigestCrc32c:false},{signatureCrc32c:"0"},{signature:r.signature+" "},{signature:""}])assert.throws(()=>verifyKmsSettlementResponse({...f.args,response:{...r,...change}}));
 assert.throws(()=>verifyKmsSettlementResponse({...f.args,response:f.mockResponse(Wallet.createRandom())}));
});
test("reject altered transaction before request and again before response acceptance",()=>{
 const f=fixture(),unsigned=Transaction.from({...f.tx,value:1n}).unsignedSerialized;
 assert.throws(()=>buildKmsSettlementRequest({...f.args,unsigned}));assert.throws(()=>verifyKmsSettlementResponse({...f.args,unsigned,response:f.mockResponse(f.wallet)}));
});
