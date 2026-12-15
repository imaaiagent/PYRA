// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

struct VerionPackedUserOperation {
    address sender;
    uint256 nonce;
    bytes initCode;
    bytes callData;
    bytes32 accountGasLimits;
    uint256 preVerificationGas;
    bytes32 gasFees;
    bytes paymasterAndData;
    bytes signature;
}

/// @notice Experimental owner-only ERC-4337 v0.8 account foundation.
/// The owner signs the EntryPoint-provided EIP-712 userOpHash directly.
/// Session execution is deliberately not enabled. Not production audited.
contract VerionAgentAccount {
    address public immutable owner;
    address public immutable entryPoint;
    uint256 private constant HALF_N=0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;

    constructor(address owner_,address entryPoint_) {
        require(owner_!=address(0)&&entryPoint_.code.length>0&&owner_!=entryPoint_,"identity");
        owner=owner_;
        entryPoint=entryPoint_;
    }
    receive() external payable {}

    function validateUserOp(VerionPackedUserOperation calldata op,bytes32 userOpHash,uint256 missingAccountFunds) external returns(uint256) {
        require(msg.sender==entryPoint,"entrypoint only");
        if(op.sender!=address(this)||op.paymasterAndData.length!=0||op.callData.length<4||bytes4(op.callData[:4])!=this.execute.selector)return 1;
        if(!_validSignature(userOpHash,op.signature))return 1;
        if(missingAccountFunds!=0){
            (bool ok,)=payable(entryPoint).call{value:missingAccountFunds}("");
            require(ok,"agent prefund unavailable");
        }
        return 0;
    }
    function execute(address target,uint256 value,bytes calldata data) external returns(bytes memory result) {
        require(msg.sender==owner||msg.sender==entryPoint,"unauthorized");
        require(target!=address(0)&&target!=address(this),"invalid target");
        bool ok;
        (ok,result)=target.call{value:value}(data);
        if(!ok)assembly { revert(add(result,32),mload(result)) }
    }
    function _validSignature(bytes32 digest,bytes calldata sig) private view returns(bool) {
        if(sig.length!=65)return false;
        bytes32 r;bytes32 s;uint8 v;
        assembly { r:=calldataload(sig.offset) s:=calldataload(add(sig.offset,32)) v:=byte(0,calldataload(add(sig.offset,64))) }
        if(uint256(s)==0||uint256(s)>HALF_N||(v!=27&&v!=28))return false;
        return ecrecover(digest,v,r,s)==owner;
    }
}

/// @notice Non-upgradeable deterministic account factory; no platform custody.
/// Creating an account for a given owner never gives the creator authority.
contract VerionAgentAccountFactory {
    address public immutable entryPoint;
    constructor(address entryPoint_) {
        require(entryPoint_.code.length>0,"entrypoint code required");
        entryPoint=entryPoint_;
    }
    function predict(address owner,uint256 agentId) public view returns(address) {
        bytes32 salt=keccak256(abi.encode(owner,agentId));
        bytes32 initHash=keccak256(abi.encodePacked(type(VerionAgentAccount).creationCode,abi.encode(owner,entryPoint)));
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff),address(this),salt,initHash)))));
    }
    function createAccount(address owner,uint256 agentId) external returns(VerionAgentAccount account) {
        require(owner!=address(0)&&agentId!=0,"identity");
        address expected=predict(owner,agentId);
        if(expected.code.length!=0)return VerionAgentAccount(payable(expected));
        account=new VerionAgentAccount{salt:keccak256(abi.encode(owner,agentId))}(owner,entryPoint);
        require(address(account)==expected,"address mismatch");
    }
}
