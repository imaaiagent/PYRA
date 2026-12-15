// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice Experimental session budget primitive, not an ERC-4337 account.
/// No custody, arbitrary calls, signature validation or transaction execution.
/// A future audited account must call consume itself with verified operation data.
contract VerionSessionBudget {
    struct Grant {
        address key;
        address target;
        bytes32 codeHash;
        uint256 maxReward;
        uint256 remainingReward;
        uint256 maxGas;
        uint256 remainingGas;
        uint256 expiry;
        uint256 epoch;
    }
    mapping(address => Grant) public grants;
    mapping(address => mapping(uint256 => mapping(uint256 => bool))) public allowed;
    mapping(address => mapping(bytes32 => bool)) public consumed;
    event Configured(address indexed account,uint256 indexed epoch,address indexed key);
    event Revoked(address indexed account,uint256 indexed epoch);
    event Consumed(address indexed account,bytes32 indexed job,uint256 reward,uint256 gasCap);
    function configure(address key,address target,bytes32 codeHash,uint256 maxReward,uint256 totalReward,uint256 maxGas,uint256 totalGas,uint256 expiry,uint256[] calldata recipients) external {
        require(key!=address(0)&&key!=msg.sender&&target!=address(0)&&target.code.length>0&&target.codehash==codeHash,"identity");
        require(maxReward>0&&totalReward>=maxReward&&maxGas>0&&totalGas>=maxGas,"limits");
        require(expiry>block.timestamp&&expiry<=block.timestamp+7 days,"expiry");
        require(recipients.length>0&&recipients.length<=32,"recipients");
        uint256 epoch=grants[msg.sender].epoch+1;
        grants[msg.sender]=Grant(key,target,codeHash,maxReward,totalReward,maxGas,totalGas,expiry,epoch);
        uint256 prior;
        for(uint256 i;i<recipients.length;++i){
            require(recipients[i]>prior,"recipient order");
            prior=recipients[i];
            allowed[msg.sender][epoch][prior]=true;
        }
        emit Configured(msg.sender,epoch,key);
    }
    function revoke() external {
        uint256 epoch=grants[msg.sender].epoch+1;
        delete grants[msg.sender];
        grants[msg.sender].epoch=epoch;
        emit Revoked(msg.sender,epoch);
    }
    // Only the account's own namespace can be changed. Account integration must
    // authenticate key, bind all calldata and reserve full fee before calling.
    function consume(address key,address target,uint256 epoch,bytes32 job,uint256 recipient,uint256 reward,uint256 gasCap) external {
        Grant storage g=grants[msg.sender];
        require(key!=address(0)&&key==g.key&&epoch==g.epoch&&block.timestamp<g.expiry,"inactive");
        require(target==g.target&&target.code.length>0&&target.codehash==g.codeHash,"target");
        require(job!=bytes32(0)&&!consumed[msg.sender][job]&&allowed[msg.sender][epoch][recipient],"job");
        require(reward>0&&reward<=g.maxReward&&reward<=g.remainingReward,"reward");
        require(gasCap>0&&gasCap<=g.maxGas&&gasCap<=g.remainingGas,"gas");
        consumed[msg.sender][job]=true;
        g.remainingReward-=reward;
        g.remainingGas-=gasCap;
        emit Consumed(msg.sender,job,reward,gasCap);
    }
}
