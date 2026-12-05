export function intelligenceAssignment(token,block,raw){
 const valid=a=>/^0x[0-9a-f]{40}$/.test(a)&&!/^0x0{40}$/.test(a);
 token=String(token).trim().toLowerCase();
 const input=String(raw).trim().toLowerCase();
 const holderAddresses=input?input.split(/[\s,]+/).sort():[];
 const blockNumber=Number(block);
 if(!valid(token)||!/^\d+$/.test(String(block))||!Number.isSafeInteger(blockNumber)||blockNumber<1||holderAddresses.length>8||!holderAddresses.every(valid)||new Set(holderAddresses).size!==holderAddresses.length)throw Error("Enter a valid token, confirmed block and up to eight distinct addresses");
 const task={type:"market_intelligence_report",token,blockNumber,holderAddresses};
 return {task,lines:["Task: "+task.type,"Token contract: "+token,"Block: "+blockNumber,"Sample addresses: "+holderAddresses.join(","),"Scope: bounded V4 launch research; optional explicit holder sample","Settlement: disabled (research trial only)"]};
}
