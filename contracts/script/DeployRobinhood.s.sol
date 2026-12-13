// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;
import "../src/NevoAgentVault.sol";
interface RobinhoodDeployVm {
    function startBroadcast() external;
    function stopBroadcast() external;
}
contract DeployRobinhood {
    RobinhoodDeployVm constant vm = RobinhoodDeployVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    function run() external returns (NevoAgentVault vault) {
        require(block.chainid == 4663, "Robinhood mainnet required");
        vm.startBroadcast();
        vault = new NevoAgentVault();
        vm.stopBroadcast();
    }
}
