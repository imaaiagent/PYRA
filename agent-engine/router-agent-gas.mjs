// Conservative relayer admission: never spend platform funds on an underfunded job.
export function assessAgentGasBudget({gasLimit,maxFeePerGas,additionalFeeUpperBoundWei,relayerBalanceWei,escrowWei,bountyWei,remainingGasAuthorizationWei,protocolFeeWei=0n}){
 const all=[gasLimit,maxFeePerGas,additionalFeeUpperBoundWei,relayerBalanceWei,escrowWei,bountyWei,remainingGasAuthorizationWei,protocolFeeWei];
 if(all.some(x=>typeof x!=="bigint"||x<0n)||gasLimit===0n||maxFeePerGas===0n)return {status:"fee_bound_unavailable"};
 const maximumNetworkFeeWei=gasLimit*maxFeePerGas+additionalFeeUpperBoundWei;
 const required=maximumNetworkFeeWei+protocolFeeWei;
 if(bountyWei<required)return {status:"agent_gas_bounty_insufficient",maximumNetworkFeeWei,required};
 if(escrowWei<bountyWei||remainingGasAuthorizationWei<bountyWei)return {status:"agent_gas_budget_insufficient",maximumNetworkFeeWei,required};
 if(relayerBalanceWei<maximumNetworkFeeWei)return {status:"relayer_prefund_required",maximumNetworkFeeWei,required};
 return {status:"funded",maximumNetworkFeeWei,required};
}
