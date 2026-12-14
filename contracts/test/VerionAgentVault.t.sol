// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;
import "../src/VerionAgentVault.sol";
interface Vm { function deal(address,uint256) external; function prank(address) external; function expectRevert(bytes calldata) external; function warp(uint256) external; }
contract VerionAgentVaultTest {
 Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
 VerionAgentVault v;
 address constant alice = address(0xA11CE);
 address constant bob = address(0xB0B);
 address constant operator = address(0xCAFE);
 function setUp() public {
 v = new VerionAgentVault(); vm.deal(alice, 10 ether);
 vm.prank(alice); v.register(); vm.prank(bob); v.register();
 vm.prank(alice); v.deposit{value: 2 ether}(1);
 vm.prank(alice); v.setPolicy(1,operator,0.5 ether,0.3 ether);
 }
 function balance(uint256 id) internal view returns(uint256 b) { (,,b,,,,) = v.agents(id); }
 function testDepositWithdraw() public {
 vm.prank(alice); v.withdraw(1,1 ether);
 require(balance(1)==1 ether && v.totalLiability()==1 ether && address(v).balance==1 ether);
 }
 function testPaymentConservesFunds() public {
 vm.prank(operator); v.pay(1,2,0.3 ether);
 require(balance(1)==1.7 ether && balance(2)==0.3 ether && v.totalLiability()==2 ether);
 }
 function testDailyLimit() public {
 vm.prank(operator); v.pay(1,2,0.3 ether);
 vm.expectRevert(bytes("policy exceeded")); vm.prank(operator); v.pay(1,2,0.3 ether);
 }
 function testDailyReset() public {
 vm.prank(operator); v.pay(1,2,0.3 ether);
 vm.warp(block.timestamp+1 days); vm.prank(operator); v.pay(1,2,0.3 ether);
 require(balance(2)==0.6 ether);
 }
 function testMaxPayment() public {
 vm.expectRevert(bytes("policy exceeded")); vm.prank(operator); v.pay(1,2,0.4 ether);
 }
 function testUnauthorizedWithdrawal() public {
 vm.expectRevert(bytes("owner only")); vm.prank(operator); v.withdraw(1,1 ether);
 }
 function testUnauthorizedPayment() public {
 vm.expectRevert(bytes("unauthorized")); vm.prank(bob); v.pay(1,2,0.1 ether);
 }
 function testRevocation() public {
 vm.prank(alice); v.setPolicy(1,address(0),0,0);
 vm.expectRevert(bytes("unauthorized")); vm.prank(operator); v.pay(1,2,0.1 ether);
 }
 function testFuzzOwnerPayment(uint96 amount) public {
 uint256 a = uint256(amount)%2 ether+1;
 vm.prank(alice); v.pay(1,2,a);
 require(balance(1)+balance(2)==v.totalLiability() && v.totalLiability()==address(v).balance);
 }
}
