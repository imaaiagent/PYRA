// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;
import "../src/VerionAgentVault.sol";
interface DeployVm {
    function envUint(string calldata) external returns (uint256);
    function startBroadcast() external;
    function stopBroadcast() external;
}
contract Deploy {
    DeployVm constant vm = DeployVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    function run() external returns (VerionAgentVault vault) {
        uint256 expected = vm.envUint("EXPECTED_CHAIN_ID");
        require(expected != 0 && block.chainid == expected, "wrong network");
        vm.startBroadcast();
        vault = new VerionAgentVault();
        vm.stopBroadcast();
    }
}
