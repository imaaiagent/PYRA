// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;
import "../src/VerionAgentAccount.sol";
interface SessionVm {function addr(uint256) external returns(address);function sign(uint256,bytes32) external returns(uint8,bytes32,bytes32);function prank(address) external;function deal(address,uint256) external;}
contract SessionEntryPoint {
 receive() external payable {}
 function validateFunds(VerionAgentAccount a,VerionPackedUserOperation calldata op,bytes32 h,uint256 funds) external returns(uint256){return a.validateUserOp(op,h,funds);}
 function validate(VerionAgentAccount a,VerionPackedUserOperation calldata op,bytes32 h) external returns(uint256){return a.validateUserOp(op,h,0);}
 function run(VerionAgentAccount a,bytes calldata data) external returns(bool){(bool ok,)=address(a).call(data);return ok;}
}
contract SessionRouter {
 uint256 public count;
 bool public fail;
 function setFail(bool f) external {fail=f;}
 function settle(VerionAgentAccount.Voucher calldata,bytes calldata) external {require(!fail,"failed");++count;}
}
contract VerionAccountSessionTest {
 SessionVm constant vm=SessionVm(address(uint160(uint256(keccak256("hevm cheat code")))));
 VerionAgentAccount a;SessionEntryPoint ep;SessionRouter router;
 address owner;address key;uint48 expiry;
 bytes32 constant H=keccak256("operation");
 function setUp() public {
  owner=vm.addr(123);key=vm.addr(456);ep=new SessionEntryPoint();router=new SessionRouter();a=new VerionAgentAccount(owner,address(ep));expiry=uint48(block.timestamp+1 days);
  uint256[] memory ids=new uint256[](1);ids[0]=1;
  vm.prank(owner);a.configureSession(key,address(router),address(router).codehash,2,10,20,100,200,expiry,ids);
 }
 function operation(uint256 job,uint256 worker,uint256 reward,uint256 k) internal returns(VerionPackedUserOperation memory op){
  VerionAgentAccount.Voucher memory v=VerionAgentAccount.Voucher(bytes32(job),2,worker,reward,bytes32(uint256(9)),1,expiry-1);
  op.sender=address(a);op.callData=abi.encodeCall(a.executeSession,(1,v,new bytes(65)));
  op.accountGasLimits=bytes32((uint256(20)<<128)|20);op.preVerificationGas=10;op.gasFees=bytes32((uint256(1)<<128)|2);
  (uint8 vv,bytes32 r,bytes32 ss)=vm.sign(k,H);op.signature=abi.encodePacked(r,ss,vv);
 }
 function testSessionExecutionAndReplay() public {
  VerionPackedUserOperation memory op=operation(1,1,10,456);
  require(ep.validate(a,op,H)>1);require(ep.run(a,op.callData));require(router.count()==1);
  require(ep.validate(a,op,H)==1);require(!ep.run(a,op.callData));
 }
 function testWrongKeyRecipientAndReward() public {
  require(ep.validate(a,operation(1,1,10,999),H)==1);
  require(ep.validate(a,operation(1,3,10,456),H)==1);
  require(ep.validate(a,operation(1,1,11,456),H)==1);
 }
 function testBudgetSurvivesFailedExecution() public {
  router.setFail(true);
  VerionPackedUserOperation memory op=operation(1,1,10,456);
  require(ep.validate(a,op,H)>1);require(!ep.run(a,op.callData));
  require(ep.validate(a,op,H)==1);
  require(ep.validate(a,operation(2,1,10,456),H)>1);
  require(ep.validate(a,operation(3,1,1,456),H)==1);
 }
 function testRevocationBlocksReservedExecution() public {
  VerionPackedUserOperation memory op=operation(1,1,10,456);
  require(ep.validate(a,op,H)>1);
  vm.prank(owner);a.revokeSession();
  require(!ep.run(a,op.callData));require(ep.validate(a,operation(2,1,10,456),H)==1);
 }
 function testGasLimitAndUnauthorizedConfig() public {
  VerionPackedUserOperation memory op=operation(1,1,10,456);op.preVerificationGas=11;
  require(ep.validate(a,op,H)==1);
  (bool ok,)=address(a).call(abi.encodeCall(a.revokeSession,()));require(!ok);
 }
 function testRejectsExpiredBoundaryAndNoncanonicalCalldata() public {
  VerionPackedUserOperation memory op=operation(1,1,10,456);
  VerionAgentAccount.Voucher memory v=VerionAgentAccount.Voucher(bytes32(uint256(1)),2,1,10,bytes32(uint256(9)),1,expiry);
  op.callData=abi.encodeCall(a.executeSession,(1,v,new bytes(65)));
  require(ep.validate(a,op,H)==1);
  op=operation(1,1,10,456);op.callData=bytes.concat(op.callData,hex"00");
  require(ep.validate(a,op,H)==1);require(!a.reservedJob(bytes32(uint256(1))));
 }
 function testPrefundAboveCapRejectedWithoutReservation() public {
  vm.deal(address(a),200);
  VerionPackedUserOperation memory op=operation(1,1,10,456);
  require(ep.validateFunds(a,op,H,101)==1);
  require(address(a).balance==200&&!a.reservedJob(bytes32(uint256(1))));
  require(ep.validateFunds(a,op,H,100)>1);
  require(address(a).balance==100&&address(ep).balance==100);
 }
 function testOverflowAndInitCodeRejected() public {
  VerionPackedUserOperation memory op=operation(1,1,10,456);op.preVerificationGas=type(uint256).max;
  require(ep.validate(a,op,H)==1);
  op=operation(1,1,10,456);op.initCode=hex"01";require(ep.validate(a,op,H)==1);
  require(!a.reservedJob(bytes32(uint256(1))));
 }
}
