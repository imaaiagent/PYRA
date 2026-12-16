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

/// @notice Experimental ERC-4337 v0.8 account with bounded router sessions.
/// The owner signs the EntryPoint-provided EIP-712 userOpHash directly.
/// Not production audited. Session calls are limited to a pinned settlement router.
contract VerionAgentAccount {
    address public immutable owner;
    address public immutable entryPoint;
    uint256 private constant HALF_N=0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;

    struct Voucher { bytes32 jobId; uint256 payer; uint256 worker; uint256 reward; bytes32 evidenceDigest; uint256 epoch; uint256 deadline; }
    struct Session { address key; address router; bytes32 routerHash; uint256 payer; uint256 maxReward; uint256 remainingReward; uint256 maxGas; uint256 remainingGas; uint48 expiresAt; uint256 epoch; }
    Session public session;
    mapping(uint256 => mapping(uint256 => bool)) public allowedRecipient;
    mapping(bytes32 => bool) public reservedJob;
    mapping(bytes32 => bytes32) private reservation;
    event SessionConfigured(uint256 indexed epoch,address indexed key,address indexed router);
    event SessionRevoked(uint256 indexed epoch);
    event SessionReserved(bytes32 indexed job,uint256 reward,uint256 maximumGas);
    event SessionExecuted(bytes32 indexed job);
    bytes4 private constant SETTLE=bytes4(keccak256("settle((bytes32,uint256,uint256,uint256,bytes32,uint256,uint256),bytes)"));

    function configureSession(address key,address router,bytes32 routerHash,uint256 payer,uint256 maxReward,uint256 totalReward,uint256 maxGas,uint256 totalGas,uint48 expiresAt,uint256[] calldata recipients) external {
        require(msg.sender==owner,"owner only");
        require(key!=address(0)&&key!=owner&&router!=address(this)&&router!=entryPoint&&router.code.length>0&&router.codehash==routerHash,"identity");
        require(payer>0&&maxReward>0&&totalReward>=maxReward&&maxGas>0&&totalGas>=maxGas,"limits");
        require(expiresAt>block.timestamp&&expiresAt<=block.timestamp+7 days,"expiry");
        require(recipients.length>0&&recipients.length<=32,"recipients");
        uint256 epoch=session.epoch+1;
        session=Session(key,router,routerHash,payer,maxReward,totalReward,maxGas,totalGas,expiresAt,epoch);
        uint256 last;
        for(uint256 i;i<recipients.length;++i){uint256 id=recipients[i];require(id>last&&id!=payer,"recipient");allowedRecipient[epoch][id]=true;last=id;}
        emit SessionConfigured(epoch,key,router);
    }
    function revokeSession() external {
        require(msg.sender==owner,"owner only");
        uint256 epoch=session.epoch+1;delete session;session.epoch=epoch;emit SessionRevoked(epoch);
    }

    constructor(address owner_,address entryPoint_) {
        require(owner_!=address(0)&&entryPoint_.code.length>0&&owner_!=entryPoint_,"identity");
        owner=owner_;
        entryPoint=entryPoint_;
    }
    receive() external payable {}

    function validateUserOp(VerionPackedUserOperation calldata op,bytes32 userOpHash,uint256 missingAccountFunds) external returns(uint256) {
        require(msg.sender==entryPoint,"entrypoint only");
        if(op.sender!=address(this)||op.paymasterAndData.length!=0||op.initCode.length!=0||op.callData.length<4)return 1;
        bytes4 selector=bytes4(op.callData[:4]);
        uint256 validationData;
        if(selector==this.execute.selector){
            if(!_validSignature(userOpHash,op.signature,owner))return 1;
        }else if(selector==this.executeSession.selector){
            validationData=_reserveSession(op,userOpHash,missingAccountFunds);
            if(validationData==1)return 1;
        }else return 1;
        if(missingAccountFunds!=0){
            (bool ok,)=payable(entryPoint).call{value:missingAccountFunds}("");
            require(ok,"agent prefund unavailable");
        }
        return validationData;
    }

    function _reserveSession(VerionPackedUserOperation calldata op,bytes32 digest,uint256 missingAccountFunds) private returns(uint256) {
        Session storage g=session;
        if(g.key==address(0)||!_validSignature(digest,op.signature,g.key)||op.callData.length!=420)return 1;
        (uint256 epoch,Voucher memory v,bytes memory proof)=abi.decode(op.callData[4:],(uint256,Voucher,bytes));
        if(epoch!=g.epoch||v.payer!=g.payer||v.jobId==bytes32(0)||v.evidenceDigest==bytes32(0)||reservedJob[v.jobId]||!allowedRecipient[epoch][v.worker]||proof.length!=65||v.reward==0||v.reward>g.maxReward||v.reward>g.remainingReward||v.deadline==0||v.deadline>=g.expiresAt)return 1;
        if(keccak256(op.callData)!=keccak256(abi.encodeWithSelector(this.executeSession.selector,epoch,v,proof)))return 1;
        uint256 cap=_sessionGasCap(op,g.maxGas,g.remainingGas);
        if(cap==0||missingAccountFunds>cap)return 1;
        // Reserve the entire prefund ceiling during validation. A failed call
        // still consumes gas budget; no optimistic refund or automatic retry.
        g.remainingGas-=cap;g.remainingReward-=v.reward;reservedJob[v.jobId]=true;
        reservation[v.jobId]=keccak256(op.callData);
        emit SessionReserved(v.jobId,v.reward,cap);
        return uint256(v.deadline)<<160;
    }
    function _sessionGasCap(VerionPackedUserOperation calldata op,uint256 perJob,uint256 remaining) private pure returns(uint256) {
        uint256 fee=uint128(uint256(op.gasFees));
        if(fee==0||uint128(uint256(op.gasFees)>>128)>fee)return 0;
        uint256 unitsLimit=(perJob<remaining?perJob:remaining)/fee;
        uint256 baseUnits=uint256(uint128(uint256(op.accountGasLimits)>>128))+uint128(uint256(op.accountGasLimits));
        if(baseUnits==0||baseUnits>unitsLimit||op.preVerificationGas>unitsLimit-baseUnits)return 0;
        return (baseUnits+op.preVerificationGas)*fee;
    }
    function executeSession(uint256 epoch,Voucher calldata v,bytes calldata proof) external {
        require(msg.sender==entryPoint,"entrypoint only");
        Session storage g=session;
        require(epoch==g.epoch&&g.key!=address(0)&&block.timestamp<=v.deadline&&block.timestamp<g.expiresAt,"inactive");
        require(reservation[v.jobId]==keccak256(msg.data)&&g.router.codehash==g.routerHash,"reservation");
        delete reservation[v.jobId];
        (bool ok,bytes memory result)=g.router.call(abi.encodeWithSelector(SETTLE,v,proof));
        if(!ok)assembly {revert(add(result,32),mload(result))}
        emit SessionExecuted(v.jobId);
    }
    function execute(address target,uint256 value,bytes calldata data) external returns(bytes memory result) {
        require(msg.sender==owner||msg.sender==entryPoint,"unauthorized");
        require(target!=address(0)&&target!=address(this),"invalid target");
        bool ok;
        (ok,result)=target.call{value:value}(data);
        if(!ok)assembly { revert(add(result,32),mload(result)) }
    }
    function _validSignature(bytes32 digest,bytes calldata sig,address expected) private pure returns(bool) {
        if(sig.length!=65)return false;
        bytes32 r;bytes32 s;uint8 v;
        assembly { r:=calldataload(sig.offset) s:=calldataload(add(sig.offset,32)) v:=byte(0,calldataload(add(sig.offset,64))) }
        if(uint256(s)==0||uint256(s)>HALF_N||(v!=27&&v!=28))return false;
        return ecrecover(digest,v,r,s)==expected;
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
