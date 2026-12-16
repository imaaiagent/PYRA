// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;
import "./VerionSettlementRouter.sol";

/// @notice Optional atomic paid route for the existing immutable settlement router.
/// @dev Does not replace or disable the legacy direct route. The caller explicitly
/// supplies the protocol fee as transaction value; the vault reward is unchanged.
/// Restricted to zero-bounty router policies so this wrapper never owns gas credits.
/// No admin, sweep, upgrade, arbitrary destination or custody of collected fees.
contract VerionProtocolFeeRoute {
    VerionSettlementRouter public immutable router;
    bytes32 public immutable routerCodeHash;
    address payable public constant TREASURY = payable(0x5eBC4D1fb9dF0018174AcdA8Ce61fB5102227644);
    uint256 public constant FEE_BPS = 20;
    uint256 private entered;

    event ProtocolFeePaid(bytes32 indexed jobId, uint256 indexed payer, address indexed treasury, uint256 reward, uint256 fee, bytes32 voucherDigest);

    constructor(address existingRouter, bytes32 expectedCodeHash) {
        require(existingRouter.code.length > 0 && existingRouter.codehash == expectedCodeHash, "router code mismatch");
        router = VerionSettlementRouter(existingRouter);
        routerCodeHash = expectedCodeHash;
    }

    function feeFor(uint256 reward) public pure returns (uint256) {
        return reward / 500; // 20 bps, rounded down without multiplication overflow
    }

    function settleWithFee(VerionSettlementRouter.Voucher calldata voucher, bytes calldata signature) external payable {
        require(entered == 0, "reentrant");
        entered = 1;
        require(address(router).codehash == routerCodeHash, "router code mismatch");
        uint256 fee = feeFor(voucher.reward);
        require(fee > 0 && msg.value == fee, "incorrect protocol fee");
        (address relayer,,,) = router.gasPolicies(voucher.payer);
        require(relayer == address(0), "gas bounty unsupported");
        bytes32 digest = router.checkVoucher(voucher, signature);
        router.settle(voucher, signature);
        (bool ok,) = TREASURY.call{value: fee}("");
        require(ok, "treasury transfer failed");
        emit ProtocolFeePaid(voucher.jobId, voucher.payer, TREASURY, voucher.reward, fee, digest);
        entered = 0;
    }
}
