// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;
import "../src/VerionSessionBudget.sol";
contract BudgetTarget {}
contract BudgetOther {
 function attempt(VerionSessionBudget b,address key,address target) external returns(bool){
  (bool ok,)=address(b).call(abi.encodeCall(b.consume,(key,target,1,bytes32(uint256(1)),1,10,5)));
  return ok;
 }
}
contract VerionSessionBudgetTest {
 VerionSessionBudget b;
 BudgetTarget target;
 address constant KEY=address(1234);
 function setUp() public {
  b=new VerionSessionBudget();target=new BudgetTarget();configure();
 }
 function configure() internal {
  uint256[] memory ids=new uint256[](1);ids[0]=1;
  b.configure(KEY,address(target),address(target).codehash,10,20,5,10,block.timestamp+1 days,ids);
 }
 function attempt(uint256 epoch,uint256 job,uint256 recipient,uint256 reward,uint256 gasCap) internal returns(bool){
  (bool ok,)=address(b).call(abi.encodeCall(b.consume,(KEY,address(target),epoch,bytes32(job),recipient,reward,gasCap)));return ok;
 }
 function testBudgetAndReplay() public {
  require(attempt(1,1,1,10,5));
  require(!attempt(1,1,1,10,5));
  require(attempt(1,2,1,10,5));
  require(!attempt(1,3,1,1,1));
 }
 function testLimitsAndRecipient() public {
  require(!attempt(1,1,2,10,5));
  require(!attempt(1,1,1,11,5));
  require(!attempt(1,1,1,10,6));
  require(attempt(1,1,1,10,5));
 }
 function testRevokeAndReconfigure() public {
  require(attempt(1,1,1,10,5));
  b.revoke();require(!attempt(1,2,1,10,5));
  configure();require(!attempt(1,2,1,10,5));
  require(!attempt(3,1,1,10,5));
  require(attempt(3,2,1,10,5));
 }
 function testNamespaceIsolation() public {
  BudgetOther other=new BudgetOther();
  require(!other.attempt(b,KEY,address(target)));
  require(attempt(1,1,1,10,5));
 }
}
