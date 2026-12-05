import {forecastAssignment} from "./forecast-assignment.js";
import {volumeAssignment} from "./volume-assignment.js";
export function tradingAssignment(fields){
 const f=forecastAssignment(fields),v=volumeAssignment(fields);
 const task={...f.task,type:"v4_trading_analysis_report",fromBlock:v.task.fromBlock};
 return {task,lines:["Task: "+task.type,...f.lines.slice(1,-2),"Volume from block: "+task.fromBlock,"Scope: historical single-pool analysis; no trading","Settlement: disabled (research trial only)"]};
}
export function developmentAssignment(raw){
 const input=JSON.parse(raw),types=new Set(["address","uint8","uint256","int256","bool","bytes32","string"]);
 const valid=a=>Array.isArray(a)&&a.length<=4&&a.every(t=>types.has(t));
 if(!Array.isArray(input)||input.length<1||input.length>4)throw Error("Provide one to four ABI functions");
 const functions=input.map(f=>{
  if(!f||Object.keys(f).sort().join(",")!=="inputs,mutability,name,outputs"||typeof f.name!=="string"||! /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(f.name)||!valid(f.inputs)||!valid(f.outputs)||!f.outputs.length||!["view","pure"].includes(f.mutability))throw Error("Invalid read-only ABI function");
  return {name:f.name,inputs:f.inputs,outputs:f.outputs,mutability:f.mutability};
 });
 const sig=f=>f.name+"("+f.inputs.join(",")+")";
 functions.sort((a,b)=>sig(a)<sig(b)?-1:sig(a)>sig(b)?1:0);
 if(new Set(functions.map(sig)).size!==functions.length)throw Error("Duplicate ABI signature");
 const task={type:"abi_codec_development",functions};
 return {task,lines:["Task: "+task.type,"Functions: "+JSON.stringify(functions),"Scope: deterministic ABI codec only; no arbitrary code or repository access","Settlement: disabled (research trial only)"]};
}
