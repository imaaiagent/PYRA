import {getAddress,ZeroAddress} from "ethers";
export async function checkTreasuryFunding({provider,treasury,budgetWei}){
 const address=getAddress(treasury);
 if(address===ZeroAddress||typeof budgetWei!=="string"||!/^[1-9][0-9]{0,77}$/.test(budgetWei)||BigInt(budgetWei)>=2n**256n)throw Error("Invalid funding input");
 if((await provider.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 const block=await provider.getBlock("latest");if(!block?.hash)throw Error("Missing block");
 const balance=await provider.getBalance(address,block.number);
 if((await provider.getBlock(block.number))?.hash!==block.hash)throw Error("Block changed");
 return {treasury:address,blockNumber:block.number,balanceWei:balance.toString(),budgetWei,balanceCoversBudget:balance>=BigInt(budgetWei),gasIncluded:false,reservationsIncluded:false,revenueVerified:false,paymentAuthorized:false};
}
