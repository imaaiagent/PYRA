export function holderAssignment(token,block,raw){
 const valid=a=>/^0x[0-9a-f]{40}$/.test(a)&&!/^0x0{40}$/.test(a);
 token=String(token).trim().toLowerCase();
 const addresses=String(raw).trim().toLowerCase().split(/[\s,]+/).sort();
 const blockNumber=Number(block);
 if(!valid(token)||!/^\d+$/.test(String(block))||!Number.isSafeInteger(blockNumber)||blockNumber<1||addresses.length>8||!addresses.every(valid)||new Set(addresses).size!==addresses.length)throw Error("Enter a valid token, confirmed block and one to eight distinct addresses");
 const task={type:"token_holder_sample_report",token,blockNumber,addresses};
 return {task,lines:["Task: "+task.type,"Token contract: "+token,"Block: "+blockNumber,"Sample addresses: "+addresses.join(","),"Scope: explicit address sample; not global holder distribution","Settlement: disabled (research trial only)"]};
}
