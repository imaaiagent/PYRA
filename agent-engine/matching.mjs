export function rankBids(listing,bids){
 const budget=BigInt(listing.reward_wei);
 return bids.filter(b=>String(b.worker_agent)!==String(listing.payer_agent)&&BigInt(b.ask_wei)>0n&&BigInt(b.ask_wei)<=budget).sort((a,b)=>{
 const ar=BigInt(a.completed_jobs||0),br=BigInt(b.completed_jobs||0);
 if(ar!==br)return ar>br?-1:1;
 const ap=BigInt(a.ask_wei),bp=BigInt(b.ask_wei);
 if(ap!==bp)return ap<bp?-1:1;
 const ai=BigInt(a.worker_agent),bi=BigInt(b.worker_agent);
 return ai<bi?-1:ai>bi?1:0;
 }).map(b=>({...b,paymentAuthorized:false}));
}
export async function recommendMatch(pool,id){
 const {rows:[listing]}=await pool.query("SELECT * FROM nevo_engine.open_listings WHERE id=$1 AND status='open' AND expires_at>now()",[id]);
 if(!listing)throw Error("Listing unavailable");
 const {rows}=await pool.query("SELECT b.worker_agent,b.ask_wei, (SELECT count(*) FROM nevo_engine.jobs j JOIN nevo_engine.payment_intents p ON p.job_id=j.id WHERE j.worker_agent=b.worker_agent AND j.status='completed' AND p.status='confirmed')::text AS completed_jobs FROM nevo_engine.market_bids b WHERE b.listing_id=$1",[id]);
 return {listingId:id,ranked:rankBids(listing,rows),mode:"advisory",paymentAuthorized:false};
}
