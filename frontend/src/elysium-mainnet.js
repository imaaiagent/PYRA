import {ROBINHOOD} from "./robinhood-mainnet.js";
export const ELYSIUM=Object.freeze({...ROBINHOOD,get vault(){const a=import.meta.env?.VITE_ROBINHOOD_VAULT_ADDRESS;if(!/^0x[0-9a-f]{40}$/i.test(a||"")||/^0x0{40}$/i.test(a)||a.toLowerCase()==="0xd22c2f4a5cc681397a37aa29fb8ad0ce23b661dd")throw Error("Robinhood vault not configured");return a;},get deploymentBlock(){const n=Number(import.meta.env?.VITE_ROBINHOOD_VAULT_DEPLOYMENT_BLOCK);if(!Number.isSafeInteger(n)||n<1)throw Error("Robinhood deployment block not configured");return n;}});
export const VAULT_ABI = [
  "function count() view returns (uint256)",
  "function totalLiability() view returns (uint256)",
  "function agents(uint256) view returns (address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)",
  "function register() returns (uint256)",
  "function deposit(uint256 id) payable",
  "function withdraw(uint256 id,uint256 amount)",
  "function pay(uint256 from,uint256 to,uint256 amount)",
  "function setPolicy(uint256 id,address operator,uint256 dailyLimit,uint256 maxPayment)",
  "event Registered(uint256 indexed id,address indexed owner)",
  "event Deposited(uint256 indexed id,address indexed sender,uint256 amount)",
  "event Withdrawn(uint256 indexed id,address indexed owner,uint256 amount)",
  "event NevoPayment(uint256 indexed from,uint256 indexed to,uint256 amount)",
  "event PolicyChanged(uint256 indexed id,address operator,uint256 dailyLimit,uint256 maxPayment)"
];
