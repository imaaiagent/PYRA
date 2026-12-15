// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IVerionVault {
    function agents(uint256) external view returns (address,address,uint256,uint256,uint256,uint256,uint256);
    function pay(uint256 from,uint256 to,uint256 amount) external;
}

/// @notice Opt-in settlement operator for an existing VERION vault. Job capital stays in vault.
/// Optional owner-funded gas escrow has separate liabilities and pull withdrawals.
/// No admin, upgradeability or arbitrary calls.
/// @dev Owner trusts their chosen evidence verifier within explicit caps and recipient set.
/// A verifier signature is an attestation, not independent on-chain proof of work.
contract VerionSettlementRouter {
    IVerionVault public immutable vault;
    bytes32 public constant VOUCHER_TYPEHASH = keccak256("Voucher(bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline)");
    bytes32 private constant DOMAIN_TYPEHASH = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    uint256 private constant HALF_N = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;
    uint256 public constant MAX_DURATION = 30 days;
    uint256 public constant MAX_RECIPIENTS = 32;
    struct Terms { address verifier; uint256 maxPayment; uint256 dailyLimit; uint256 totalLimit; uint256 expiresAt; }
    struct Policy { address owner; Terms terms; uint256 epoch; uint256 spentTotal; uint256 spentToday; uint256 day; }
    struct Voucher { bytes32 jobId; uint256 payer; uint256 worker; uint256 reward; bytes32 evidenceDigest; uint256 epoch; uint256 deadline; }
    mapping(uint256 => Policy) private policies;
    mapping(uint256 => mapping(uint256 => mapping(uint256 => bool))) private recipients;
    mapping(bytes32 => bool) public settled;
    struct GasPolicy { address relayer; uint256 bounty; uint256 totalLimit; uint256 spent; }
    mapping(uint256 => GasPolicy) public gasPolicies;
    mapping(uint256 => uint256) public gasBalances;
    mapping(address => uint256) public gasCredits;
    uint256 public gasLiability;
    uint256 private entered;
    event GasPolicyConfigured(uint256 indexed payer,uint256 indexed epoch,address indexed relayer,uint256 bounty,uint256 totalLimit);
    event GasFunded(uint256 indexed payer,address indexed sender,uint256 amount);
    event GasWithdrawn(uint256 indexed payer,address indexed owner,uint256 amount);
    event GasCredited(bytes32 indexed jobId,uint256 indexed payer,address indexed relayer,uint256 amount);
    event GasClaimed(address indexed relayer,uint256 amount);
    event PolicyConfigured(uint256 indexed payer,uint256 indexed epoch,address indexed verifier,uint256 maxPayment,uint256 dailyLimit,uint256 totalLimit,uint256 expiresAt);
    event RecipientAllowed(uint256 indexed payer,uint256 indexed epoch,uint256 indexed worker);
    event PolicyRevoked(uint256 indexed payer,uint256 indexed epoch);
    event JobSettled(bytes32 indexed jobId,uint256 indexed payer,uint256 indexed worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,bytes32 voucherDigest);
    modifier lock(){ require(entered==0,"reentrant"); entered=1; _; entered=0; }

    constructor(address existingVault){
        require(existingVault.code.length>0,"invalid vault");
        vault=IVerionVault(existingVault);
    }
    function domainSeparator() public view returns(bytes32){
        return keccak256(abi.encode(DOMAIN_TYPEHASH,keccak256("VERION Settlement Router"),keccak256("1"),block.chainid,address(this)));
    }
    function policy(uint256 payer) external view returns(Policy memory){ return policies[payer]; }
    function recipientAllowed(uint256 payer,uint256 epoch,uint256 worker) external view returns(bool){ return recipients[payer][epoch][worker]; }
    function configure(uint256 payer,Terms calldata terms,uint256[] calldata workers) external lock {
        _configure(payer,terms,workers);
    }
    function configureWithGas(uint256 payer,Terms calldata terms,uint256[] calldata workers,address relayer,uint256 bounty,uint256 totalGasLimit) external lock {
        require(relayer!=address(0)&&relayer!=address(this)&&relayer!=terms.verifier&&relayer!=msg.sender,"invalid relayer");
        require(bounty>0&&bounty<=totalGasLimit,"invalid gas limit");
        _configure(payer,terms,workers);
        gasPolicies[payer]=GasPolicy(relayer,bounty,totalGasLimit,0);
        emit GasPolicyConfigured(payer,policies[payer].epoch,relayer,bounty,totalGasLimit);
    }
    function _configure(uint256 payer,Terms calldata terms,uint256[] calldata workers) private {
        (address owner,,,,,,)=vault.agents(payer);
        require(owner!=address(0)&&msg.sender==owner,"owner only");
        require(terms.verifier!=address(0)&&terms.verifier!=address(this)&&terms.verifier!=owner,"invalid verifier");
        require(terms.maxPayment>0&&terms.maxPayment<=terms.dailyLimit&&terms.dailyLimit<=terms.totalLimit,"invalid limits");
        require(terms.expiresAt>block.timestamp&&terms.expiresAt<=block.timestamp+MAX_DURATION,"invalid expiry");
        require(workers.length>0&&workers.length<=MAX_RECIPIENTS,"invalid recipients");
        uint256 epoch=policies[payer].epoch+1;
        delete gasPolicies[payer];
        policies[payer]=Policy(owner,terms,epoch,0,0,block.timestamp/1 days);
        uint256 previous;
        for(uint256 i;i<workers.length;++i){
            uint256 worker=workers[i];
            (address workerOwner,,,,,,)=vault.agents(worker);
            require(worker>previous&&worker!=payer&&workerOwner!=address(0),"invalid recipient");
            recipients[payer][epoch][worker]=true;
            previous=worker;
            emit RecipientAllowed(payer,epoch,worker);
        }
        emit PolicyConfigured(payer,epoch,terms.verifier,terms.maxPayment,terms.dailyLimit,terms.totalLimit,terms.expiresAt);
    }
    function revoke(uint256 payer) external lock {
        (address owner,,,,,,)=vault.agents(payer);
        require(owner!=address(0)&&owner==msg.sender,"owner only");
        uint256 epoch=policies[payer].epoch+1;
        delete gasPolicies[payer];
        delete policies[payer];
        policies[payer].epoch=epoch;
        emit PolicyRevoked(payer,epoch);
    }
    function fundGas(uint256 payer) external payable lock {
        (address owner,,,,,,)=vault.agents(payer);
        require(owner!=address(0)&&msg.value>0,"invalid gas deposit");
        gasBalances[payer]+=msg.value; gasLiability+=msg.value;
        emit GasFunded(payer,msg.sender,msg.value);
    }
    function withdrawGas(uint256 payer,uint256 amount) external lock {
        (address owner,,,,,,)=vault.agents(payer);
        require(owner!=address(0)&&msg.sender==owner,"owner only");
        require(amount>0&&amount<=gasBalances[payer],"invalid gas withdrawal");
        gasBalances[payer]-=amount; gasLiability-=amount;
        (bool ok,)=payable(owner).call{value:amount}("");require(ok,"gas transfer failed");
        emit GasWithdrawn(payer,owner,amount);
    }
    function claimGas(uint256 amount) external lock {
        require(amount>0&&amount<=gasCredits[msg.sender],"invalid gas claim");
        gasCredits[msg.sender]-=amount;gasLiability-=amount;
        (bool ok,)=payable(msg.sender).call{value:amount}("");require(ok,"gas transfer failed");
        emit GasClaimed(msg.sender,amount);
    }
    function voucherDigest(Voucher calldata v) public view returns(bytes32){
        return keccak256(abi.encodePacked("\x19\x01",domainSeparator(),keccak256(abi.encode(VOUCHER_TYPEHASH,v.jobId,v.payer,v.worker,v.reward,v.evidenceDigest,v.epoch,v.deadline))));
    }
    function _verify(bytes32 digest,bytes calldata signature,address verifier) private pure {
        require(signature.length==65,"invalid signature");
        bytes32 r; bytes32 s; uint8 v;
        assembly { r:=calldataload(signature.offset) s:=calldataload(add(signature.offset,32)) v:=byte(0,calldataload(add(signature.offset,64))) }
        require(uint256(s)>0&&uint256(s)<=HALF_N&&(v==27||v==28),"invalid signature");
        require(verifier!=address(0)&&ecrecover(digest,v,r,s)==verifier,"invalid verifier signature");
    }
    function _checkVault(Voucher calldata v,address expectedOwner) private view {
        (address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)=vault.agents(v.payer);
        require(owner==expectedOwner&&operator==address(this),"vault authorization changed");
        (address workerOwner,,,,,,)=vault.agents(v.worker);
        require(workerOwner!=address(0),"unknown recipient");
        require(v.reward<=balance&&v.reward<=maxPayment,"vault limit");
        uint256 used=day==block.timestamp/1 days?spent:0;
        require(used<=dailyLimit&&v.reward<=dailyLimit-used,"vault daily limit");
    }
    function checkVoucher(Voucher calldata v,bytes calldata signature) public view returns(bytes32 digest){
        Policy storage p=policies[v.payer];
        require(v.jobId!=bytes32(0)&&v.evidenceDigest!=bytes32(0)&&v.payer!=v.worker&&v.reward>0,"invalid voucher");
        require(p.owner!=address(0)&&v.epoch==p.epoch&&block.timestamp<p.terms.expiresAt&&block.timestamp<=v.deadline&&v.deadline<=p.terms.expiresAt,"inactive policy");
        require(!settled[v.jobId],"job already settled");
        require(recipients[v.payer][p.epoch][v.worker],"recipient not allowed");
        require(v.reward<=p.terms.maxPayment&&v.reward<=p.terms.totalLimit-p.spentTotal,"router total or max limit");
        uint256 used=p.day==block.timestamp/1 days?p.spentToday:0;
        require(v.reward<=p.terms.dailyLimit-used,"router daily limit");
        GasPolicy storage g=gasPolicies[v.payer];
        if(g.relayer!=address(0))require(g.bounty<=g.totalLimit-g.spent&&g.bounty<=gasBalances[v.payer],"gas budget exceeded");
        _checkVault(v,p.owner);
        digest=voucherDigest(v);
        _verify(digest,signature,p.terms.verifier);
    }
    function settle(Voucher calldata v,bytes calldata signature) external lock {
        bytes32 digest=checkVoucher(v,signature);
        Policy storage p=policies[v.payer];
        settled[v.jobId]=true;
        uint256 day=block.timestamp/1 days;
        if(p.day!=day){p.day=day;p.spentToday=0;}
        p.spentToday+=v.reward;
        p.spentTotal+=v.reward;
        GasPolicy storage g=gasPolicies[v.payer];
        if(g.relayer!=address(0)){
            require(msg.sender==g.relayer,"gas relayer only");
            g.spent+=g.bounty;gasBalances[v.payer]-=g.bounty;gasCredits[g.relayer]+=g.bounty;
            emit GasCredited(v.jobId,v.payer,g.relayer,g.bounty);
        }
        vault.pay(v.payer,v.worker,v.reward);
        emit JobSettled(v.jobId,v.payer,v.worker,v.reward,v.evidenceDigest,v.epoch,digest);
    }
}
