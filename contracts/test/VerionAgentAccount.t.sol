// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;
import "../src/VerionAgentAccount.sol";
interface AccountVm {
    function addr(uint256 key) external returns(address);
    function sign(uint256 key,bytes32 digest) external returns(uint8,bytes32,bytes32);
    function deal(address who,uint256 amount) external;
    function prank(address who) external;
}
contract AccountEntryPointMock {
    receive() external payable {}
    function validate(VerionAgentAccount a,VerionPackedUserOperation calldata op,bytes32 h,uint256 funds) external returns(uint256){return a.validateUserOp(op,h,funds);}
}
contract AccountTestTarget {
    uint256 public value;
    function set(uint256 n) external {value=n;}
}
contract VerionAgentAccountTest {
    AccountVm constant vm=AccountVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    AccountEntryPointMock ep;
    VerionAgentAccountFactory factory;
    VerionAgentAccount a;
    AccountTestTarget target;
    address owner;
    bytes32 constant H=keccak256("test operation");
    function setUp() public {
        owner=vm.addr(123);
        ep=new AccountEntryPointMock();factory=new VerionAgentAccountFactory(address(ep));
        a=factory.createAccount(owner,2);target=new AccountTestTarget();
    }
    function operation(uint256 key) internal returns(VerionPackedUserOperation memory op){
        op.sender=address(a);
        op.callData=abi.encodeCall(a.execute,(address(target),0,abi.encodeCall(target.set,(7))));
        (uint8 v,bytes32 r,bytes32 s)=vm.sign(key,H);
        op.signature=abi.encodePacked(r,s,v);
    }
    function testDeterministicFactory() public {
        require(address(a)==factory.predict(owner,2));
        require(address(factory.createAccount(owner,2))==address(a));
        require(factory.predict(owner,3)!=address(a));
        require(a.owner()==owner);
    }
    function testOwnerExecution() public {
        vm.prank(owner);a.execute(address(target),0,abi.encodeCall(target.set,(7)));
        require(target.value()==7);
    }
    function testUnauthorizedExecution() public {
        (bool ok,)=address(a).call(abi.encodeCall(a.execute,(address(target),0,abi.encodeCall(target.set,(7)))));
        require(!ok&&target.value()==0);
    }
    function testAgentPrefund() public {
        vm.deal(address(a),100);
        require(ep.validate(a,operation(123),H,25)==0);
        require(address(a).balance==75&&address(ep).balance==25);
    }
    function testWrongSignatureDoesNotPay() public {
        vm.deal(address(a),100);
        require(ep.validate(a,operation(124),H,25)==1);
        require(address(a).balance==100&&address(ep).balance==0);
    }
    function testNoPaymaster() public {
        VerionPackedUserOperation memory op=operation(123);
        op.paymasterAndData=hex"01";
        require(ep.validate(a,op,H,0)==1);
    }
    function testUnauthorizedValidation() public {
        VerionPackedUserOperation memory op=operation(123);
        (bool ok,)=address(a).call(abi.encodeCall(a.validateUserOp,(op,H,0)));
        require(!ok);
    }
}
