import test from "node:test";
import assert from "node:assert/strict";
import {auditInferenceTariff,auditRecentInference} from "./inference-audit.mjs";
const requestId="12345678-1234-1234-1234-123456789abc";
const record={state:"settled",requestId,inputTokens:20,outputTokens:10,chargedWei:"50",maxCostWei:"100",providerEvidence:{provider:"openai",clientRequestId:requestId,providerRequestId:"req_test",completionId:"chatcmpl_test",returnedModel:"test-model",inputRateWei:"1000000",outputRateWei:"3000000"}};
test("matching tariff does not imply invoice verification",()=>{
 assert.deepEqual(auditInferenceTariff(record),{state:"tariff_matched",expectedWei:"50",providerInvoiceVerified:false});
});
test("invalid, incomplete and mismatched evidence requires review",()=>{
 for(const r of [{...record,state:"uncertain"},{...record,providerEvidence:null},{...record,providerEvidence:{...record.providerEvidence,completionId:null}},{...record,chargedWei:"51"},{...record,maxCostWei:"49"},{...record,providerEvidence:{...record.providerEvidence,inputRateWei:"invalid"}}]){
 assert.equal(auditInferenceTariff(r).state,"review_required");assert.equal(auditInferenceTariff(r).providerInvoiceVerified,false);
 }
});
test("bounded read-only audit detects case and ledger mismatches",async()=>{
 const row={request_id:requestId,agent_id:"1",actual_wei:"50",reserved_wei:"100",input_tokens:"20",output_tokens:"10",state:"settled",record};
 const calls=[];
 const result=await auditRecentInference({query:async(sql)=>{calls.push(sql);return {rows:[row,{...row,actual_wei:"51"},{...row,state:"uncertain"}]};}});
 assert.equal(calls.length,1);assert.match(calls[0],/^SELECT /);assert.match(calls[0],/LIMIT 100/);
 assert.deepEqual(result.map(r=>r.state),["tariff_matched","review_required","review_required"]);
 assert.equal(result[1].reason,"ledger_case_mismatch");assert.equal(result[2].reason,"uncertain");
 assert.ok(result.every(r=>r.providerInvoiceVerified===false));
});
