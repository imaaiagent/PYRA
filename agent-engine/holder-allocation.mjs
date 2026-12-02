const uint=v=>{if(typeof v!=="string"||! /^(0|[1-9][0-9]{0,77})$/.test(v)||BigInt(v)>=2n**256n)throw Error("Invalid integer");return BigInt(v);};
export function previewAllocation(budgetWei,holders){
 const budget=uint(budgetWei);
 if(budget===0n||!Array.isArray(holders)||!holders.length||holders.length>10000)throw Error("Invalid allocation");
 const seen=new Set();
 const rows=holders.map(h=>{if(typeof h.address!=="string"||! /^0x[0-9a-f]{40}$/i.test(h.address))throw Error("Invalid address");const address=h.address.toLowerCase();if(seen.has(address)||/^0x0{40}$/.test(address))throw Error("Duplicate or zero address");seen.add(address);return {address,balance:uint(h.balanceWei)};}).filter(h=>h.balance>0n);
 const total=rows.reduce((s,h)=>s+h.balance,0n);if(!total)throw Error("Empty supply");
 const allocations=rows.map(h=>({address:h.address,amountWei:(budget*h.balance/total).toString()}));
 const allocated=allocations.reduce((s,h)=>s+BigInt(h.amountWei),0n);
 return {budgetWei,allocatedWei:allocated.toString(),remainderWei:(budget-allocated).toString(),allocations,mode:"preview",paymentAuthorized:false,snapshotVerified:false};
}
