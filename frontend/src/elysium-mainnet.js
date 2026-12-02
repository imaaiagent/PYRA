export const ELYSIUM = Object.freeze({
  chainId: 99901,
  chainIdHex: "0x1863d",
  rpcUrl: "https://rpc.elysium.kinetiq.xyz",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  vault: "0xD22c2F4A5cc681397A37aA29Fb8Ad0Ce23B661dD",
  deploymentBlock: 15348153,
});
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
