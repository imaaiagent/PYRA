import {protocolFeePolicy} from "./protocol-fee-quote.mjs";
export async function treasurySummary(pool){
 const {rows}=await pool.query("SELECT source,treasury_address,sum(amount_wei)::text AS received_wei,count(*)::text AS receipts FROM nevo_robinhood.revenue_receipts GROUP BY source,treasury_address ORDER BY source,treasury_address");
 const {rows:history}=await pool.query("SELECT source,treasury_address,amount_wei::text,tx_hash,event_index,block_number,recorded_at FROM nevo_robinhood.revenue_receipts ORDER BY block_number DESC,event_index DESC LIMIT 50");
 return {recordedRevenue:rows,history,protocolFee:protocolFeePolicy(),verificationConfigured:false,treasuryBalanceWei:null,distributableWei:null,distributionEnabled:false,source:"revenue_ledger",note:"Recorded receipts are not independently verified by this endpoint."};
}
