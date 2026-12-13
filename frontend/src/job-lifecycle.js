// Shared presentation of recorded job states. No state grants payment permission.
export const jobType=j=>j?.task_type??j?.task?.type??null;
export const isResearchTrial=j=>!j?.researchPaymentEligible&&!j?.approvalMessage&&j?.status!=="approved"&&j?.status!=="completed"&&["token_supply_report","contract_security_report","v4_token_launch_report","v4_swap_volume_report","token_holder_sample_report","market_intelligence_report","v4_pool_forecast_report","v4_trading_analysis_report","abi_codec_development"].includes(jobType(j));
export const isSettled=j=>j?.status==="completed"&&j?.payment_status==="confirmed";
export const jobUuid=id=>typeof id==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
export const jobLink=id=>jobUuid(id)?"#jobactivity/"+id:"#jobactivity";
export function jobStage(j){
 if(j.status==="cancelled")return "Cancelled";
 if(isSettled(j))return "Settled";
 if(j.payment_status==="uncertain")return "Settlement uncertain";
 if(j.payment_status==="failed")return "Settlement failed";
 if(j.status==="completed")return "Completion recorded · payment unconfirmed";
 if(j.status==="approved")return "Approved · awaiting settlement";
 const submitted=!!(j.has_result||j.result||j.external_submitted);
 if(isResearchTrial(j))return submitted?(j.evidence_status==="verified"?"Research verified · no payment":"Research result ready · no payment"):"Research trial · awaiting result";
 if(j.evidence_status==="verified")return "Evidence verified";
 if(j.evidence_status==="not_verified")return "Evidence not verified";
 return submitted?"Result submitted":"Awaiting result";
}
export const isActiveJob=j=>["pending","approved"].includes(j.status)&&!(isResearchTrial(j)&&!!(j.has_result||j.result)&&j.evidence_status==="verified");
export const isVerifiedTrial=j=>isResearchTrial(j)&&j.status==="pending"&&!!(j.has_result||j.result)&&j.evidence_status==="verified";
