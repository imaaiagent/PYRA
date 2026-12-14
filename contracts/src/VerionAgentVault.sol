// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice Native-token agent custody. Only real deposits create withdrawable credit.
/// @dev No administrator, upgradeability, external reward minting or operator withdrawals.
contract VerionAgentVault {
    struct Agent { address owner; address operator; uint256 balance; uint256 dailyLimit; uint256 maxPayment; uint256 spent; uint256 day; }
    mapping(uint256 => Agent) public agents;
    uint256 public count;
    uint256 public totalLiability;
    uint256 private entered;
    event Registered(uint256 indexed id, address indexed owner);
    event Deposited(uint256 indexed id, address indexed sender, uint256 amount);
    event Withdrawn(uint256 indexed id, address indexed owner, uint256 amount);
    event NevoPayment(uint256 indexed from, uint256 indexed to, uint256 amount);
    event PolicyChanged(uint256 indexed id, address operator, uint256 dailyLimit, uint256 maxPayment);
    modifier lock() { require(entered == 0, "reentrant"); entered = 1; _; entered = 0; }
    modifier onlyOwner(uint256 id) { require(agents[id].owner == msg.sender, "owner only"); _; }
    function register() external lock returns (uint256 id) {
        id = ++count; agents[id].owner = msg.sender; emit Registered(id, msg.sender);
    }
    function setPolicy(uint256 id, address operator, uint256 dailyLimit, uint256 maxPayment) external onlyOwner(id) lock {
        require(maxPayment <= dailyLimit, "invalid limit");
        Agent storage a = agents[id]; a.operator = operator; a.dailyLimit = dailyLimit; a.maxPayment = maxPayment;
        emit PolicyChanged(id, operator, dailyLimit, maxPayment);
    }
    function deposit(uint256 id) external payable lock {
        require(agents[id].owner != address(0) && msg.value > 0, "invalid deposit");
        agents[id].balance += msg.value; totalLiability += msg.value; emit Deposited(id, msg.sender, msg.value);
    }
    function withdraw(uint256 id, uint256 amount) external onlyOwner(id) lock {
        Agent storage a = agents[id]; require(amount > 0 && amount <= a.balance, "invalid amount");
        a.balance -= amount; totalLiability -= amount;
        emit Withdrawn(id, a.owner, amount);
        (bool ok,) = payable(a.owner).call{value: amount}(""); require(ok, "transfer failed");
    }
    function pay(uint256 from, uint256 to, uint256 amount) external lock {
        Agent storage a = agents[from]; Agent storage b = agents[to];
        require(a.owner != address(0) && b.owner != address(0) && from != to, "invalid agent");
        require(msg.sender == a.owner || msg.sender == a.operator, "unauthorized");
        require(amount > 0 && amount <= a.balance, "invalid amount");
        if (msg.sender != a.owner) {
            uint256 day = block.timestamp / 1 days;
            if (a.day != day) { a.day = day; a.spent = 0; }
            require(amount <= a.maxPayment && a.spent + amount <= a.dailyLimit, "policy exceeded");
            a.spent += amount;
        }
        a.balance -= amount; b.balance += amount; emit NevoPayment(from, to, amount);
    }
}
