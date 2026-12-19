// Shared read gate for the existing fee worker paths. No activation or
// payment authority is granted. A cutover job must never fall back to v1.
export async function assertLegacyFeeGeneration({client,jobId}){
 const {rows:[table]}=await client.query("SELECT to_regclass($1) IS NOT NULL AS present",["nevo_robinhood.protocol_fee_generation_cutovers"]);
 if(table?.present===false)return;
 if(table?.present!==true)throw Error("Fee generation state unavailable");
 const {rows}=await client.query("SELECT generation,state FROM nevo_robinhood.protocol_fee_generation_cutovers WHERE job_id=$1",[jobId]);
 if(rows.length!==0)throw Error("Legacy fee generation fenced");
}
