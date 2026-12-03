import {inferenceQuote} from "./inference-pricing.mjs";
// Internal tariff audit only. A matching calculation is not a provider invoice.
export function auditInferenceTariff(record){
 const fail=reason=>({state:"review_required",reason,providerInvoiceVerified:false});
 if(record?.state!=="settled")return fail("unsettled");
 const e=record.providerEvidence;
 if(!e||e.provider!=="openai"||e.clientRequestId!==record.requestId)return fail("missing_attribution");
 if(!e.providerRequestId||!e.completionId||!e.returnedModel)return fail("missing_provider_identity");
 try{
 const expected=inferenceQuote({inputTokens:record.inputTokens,outputTokens:record.outputTokens,inputRateWei:e.inputRateWei,outputRateWei:e.outputRateWei}).costWei;
 if(expected!==record.chargedWei||BigInt(expected)>BigInt(record.maxCostWei))return fail("tariff_mismatch");
 return {state:"tariff_matched",expectedWei:expected,providerInvoiceVerified:false};
 }catch{return fail("invalid_tariff_evidence");}
}
// Read-only bounded audit. No provider calls, refunds or automatic charge adjustments.
export async function auditRecentInference(pool){
 const {rows}=await pool.query("SELECT u.request_id::text,u.agent_id::text,u.actual_wei::text,u.reserved_wei::text,u.input_tokens::text,u.output_tokens::text,u.state,a.report#>'{investigation,inference}' AS record FROM nevo_engine.inference_usage u LEFT JOIN nevo_engine.runtime_activity a ON a.agent_id=u.agent_id AND a.slot=u.case_slot ORDER BY u.created_at DESC,u.request_id LIMIT 100");
 return rows.map(row=>{
 const r=row.record;
 if(row.state!=="settled")return {requestId:row.request_id,agentId:row.agent_id,state:"review_required",reason:row.state,providerInvoiceVerified:false};
 if(!r||r.requestId!==row.request_id||r.chargedWei!==row.actual_wei||r.maxCostWei!==row.reserved_wei||String(r.inputTokens)!==row.input_tokens||String(r.outputTokens)!==row.output_tokens)return {requestId:row.request_id,agentId:row.agent_id,state:"review_required",reason:"ledger_case_mismatch",providerInvoiceVerified:false};
 return {requestId:row.request_id,agentId:row.agent_id,...auditInferenceTariff(r)};
 });
}
