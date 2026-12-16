// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;
import "../src/VerionAgentVault.sol";
import "../src/VerionSettlementRouter.sol";
import "../src/VerionProtocolFeeRoute.sol";
interface RouterVm {
 function deal(address,uint256) external; function prank(address) external; function expectRevert(bytes calldata) external; function warp(uint256) external;
 function addr(uint256) external returns(address); function sign(uint256,bytes32) external returns(uint8,bytes32,bytes32);
}
contract VerionSettlementRouterTest {
 RouterVm constant vm=RouterVm(address(uint160(uint256(keccak256("hevm cheat code")))));
 VerionAgentVault vault; VerionSettlementRouter router;
 address constant ALICE=address(0xA11CE); address constant BOB=address(0xB0B); address constant CAROL=address(0xCA901); address constant RELAYER=address(0x1234);
 uint256 constant VERIFIER_KEY=0x987654; address verifier;
 function setUp() public {
  vault=new VerionAgentVault();router=new VerionSettlementRouter(address(vault));verifier=vm.addr(VERIFIER_KEY);
  vm.warp(100 days);vm.deal(ALICE,10 ether);vm.deal(CAROL,10 ether);
  vm.prank(ALICE);vault.register();vm.prank(BOB);vault.register();vm.prank(CAROL);vault.register();
  vm.prank(ALICE);vault.deposit{value:2 ether}(1);vm.prank(CAROL);vault.deposit{value:1 ether}(3);
  config(1,ALICE,0.3 ether,0.5 ether,0.7 ether);config(3,CAROL,0.2 ether,0.3 ether,0.4 ether);
  vm.prank(ALICE);vault.setPolicy(1,address(router),0.5 ether,0.3 ether);
  vm.prank(CAROL);vault.setPolicy(3,address(router),0.3 ether,0.2 ether);
 }
 function config(uint256 payer,address owner,uint256 max,uint256 daily,uint256 total) internal {
  uint256[] memory workers=new uint256[](1);workers[0]=2;
  vm.prank(owner);router.configure(payer,VerionSettlementRouter.Terms(verifier,max,daily,total,block.timestamp+7 days),workers);
 }
 function voucher(uint256 job,uint256 payer,uint256 amount) internal view returns(VerionSettlementRouter.Voucher memory){
  return VerionSettlementRouter.Voucher(bytes32(job),payer,2,amount,bytes32(uint256(99)),router.policy(payer).epoch,block.timestamp+1 hours);
 }
 function sign(VerionSettlementRouter.Voucher memory v,uint256 key) internal returns(bytes memory){
  (uint8 y,bytes32 r,bytes32 s)=vm.sign(key,router.voucherDigest(v));return abi.encodePacked(r,s,y);
 }
 function pay(VerionSettlementRouter.Voucher memory v) internal {bytes memory sig=sign(v,VERIFIER_KEY);vm.prank(RELAYER);router.settle(v,sig);}
 function balance(uint256 id) internal view returns(uint256 b){(,,b,,,,)=vault.agents(id);}
 function testSharedRouterSeparateBalancesAndBudgets() public {
  pay(voucher(1,1,0.3 ether));pay(voucher(2,3,0.2 ether));
  require(balance(1)==1.7 ether&&balance(3)==0.8 ether&&balance(2)==0.5 ether);
  require(vault.totalLiability()==3 ether&&address(vault).balance==3 ether);
  require(router.policy(1).spentTotal==0.3 ether&&router.policy(3).spentTotal==0.2 ether);
 }
 function testReplayAcrossEpochAndPayer() public {
  pay(voucher(1,1,0.1 ether));config(1,ALICE,0.3 ether,0.5 ether,0.7 ether);
  VerionSettlementRouter.Voucher memory v=voucher(1,1,0.1 ether);bytes memory sig=sign(v,VERIFIER_KEY);
  vm.expectRevert(bytes("job already settled"));router.settle(v,sig);
  v=voucher(1,3,0.1 ether);sig=sign(v,VERIFIER_KEY);vm.expectRevert(bytes("job already settled"));router.settle(v,sig);
 }
 function testRelayerCannotForgeOrModifyVoucher() public {
  VerionSettlementRouter.Voucher memory v=voucher(1,1,0.1 ether);bytes memory wrong=sign(v,123);
  vm.expectRevert(bytes("invalid verifier signature"));vm.prank(RELAYER);router.settle(v,wrong);
  bytes memory sig=sign(v,VERIFIER_KEY);v.reward=0.2 ether;
  vm.expectRevert(bytes("invalid verifier signature"));router.settle(v,sig);
 }
 function testRecipientRestrictionEvenWithVerifierSignature() public {
  VerionSettlementRouter.Voucher memory v=voucher(1,1,0.1 ether);v.worker=3;bytes memory sig=sign(v,VERIFIER_KEY);
  vm.expectRevert(bytes("recipient not allowed"));router.settle(v,sig);
 }
 function testDailyAndTotalCaps() public {
  pay(voucher(1,1,0.3 ether));
  VerionSettlementRouter.Voucher memory v=voucher(2,1,0.3 ether);bytes memory sig=sign(v,VERIFIER_KEY);
  vm.expectRevert(bytes("router daily limit"));router.settle(v,sig);
  vm.warp(block.timestamp+1 days);pay(voucher(2,1,0.3 ether));
  v=voucher(3,1,0.2 ether);sig=sign(v,VERIFIER_KEY);vm.expectRevert(bytes("router total or max limit"));router.settle(v,sig);
 }
 function testVaultRevocation() public {
  VerionSettlementRouter.Voucher memory v=voucher(1,1,0.1 ether);bytes memory sig=sign(v,VERIFIER_KEY);
  vm.prank(ALICE);vault.setPolicy(1,address(0),0,0);
  vm.expectRevert(bytes("vault authorization changed"));router.settle(v,sig);require(!router.settled(v.jobId));
 }
 function testRouterRevocationAndOldEpoch() public {
  VerionSettlementRouter.Voucher memory v=voucher(1,1,0.1 ether);bytes memory sig=sign(v,VERIFIER_KEY);
  vm.prank(ALICE);router.revoke(1);vm.expectRevert(bytes("inactive policy"));router.settle(v,sig);
  config(1,ALICE,0.3 ether,0.5 ether,0.7 ether);vm.expectRevert(bytes("inactive policy"));router.settle(v,sig);
 }
 function testExpiredVoucher() public {
  VerionSettlementRouter.Voucher memory v=voucher(1,1,0.1 ether);bytes memory sig=sign(v,VERIFIER_KEY);vm.warp(v.deadline+1);
  vm.expectRevert(bytes("inactive policy"));router.settle(v,sig);
 }
 function testOwnerOnlyAndNoRelayerDirectVaultAuthority() public {
  vm.expectRevert(bytes("owner only"));vm.prank(RELAYER);router.revoke(1);
  vm.expectRevert(bytes("owner only"));vm.prank(RELAYER);vault.withdraw(1,0.1 ether);
  vm.expectRevert(bytes("unauthorized"));vm.prank(RELAYER);vault.pay(1,2,0.1 ether);
 }
 function testFuzzPaymentConservesFunds(uint96 amount) public {
  uint256 a=uint256(amount)%0.3 ether+1;pay(voucher(1,1,a));require(balance(1)+balance(2)+balance(3)==vault.totalLiability());
 }
 function gasConfig(uint256 payer,address owner,uint256 bounty,uint256 total) internal {
  uint256[] memory workers=new uint256[](1);workers[0]=2;
  vm.prank(owner);router.configureWithGas(payer,VerionSettlementRouter.Terms(verifier,0.3 ether,0.5 ether,0.7 ether,block.timestamp+7 days),workers,RELAYER,bounty,total);
 }
 function testGasEscrowCreditIsSeparateAndOwnerFunded() public {
  gasConfig(1,ALICE,0.01 ether,0.02 ether);
  vm.prank(ALICE);router.fundGas{value:0.03 ether}(1);
  pay(voucher(1,1,0.1 ether));
  require(router.gasBalances(1)==0.02 ether&&router.gasCredits(RELAYER)==0.01 ether&&router.gasLiability()==0.03 ether);
  require(vault.totalLiability()==3 ether&&balance(1)==1.9 ether&&balance(2)==0.1 ether&&router.gasBalances(3)==0);
  vm.prank(RELAYER);router.claimGas(0.01 ether);
  vm.prank(ALICE);router.withdrawGas(1,0.02 ether);
  require(router.gasLiability()==0&&address(router).balance==0);
 }
 function testGasCapAndExactRelayerAndReplay() public {
  gasConfig(1,ALICE,0.01 ether,0.01 ether);
  vm.prank(ALICE);router.fundGas{value:0.03 ether}(1);
  VerionSettlementRouter.Voucher memory v=voucher(1,1,0.1 ether);bytes memory sig=sign(v,VERIFIER_KEY);
  vm.expectRevert(bytes("gas relayer only"));vm.prank(BOB);router.settle(v,sig);
  require(!router.settled(v.jobId)&&router.gasCredits(RELAYER)==0);
  pay(v);
  vm.expectRevert(bytes("job already settled"));vm.prank(RELAYER);router.settle(v,sig);
  v=voucher(2,1,0.1 ether);sig=sign(v,VERIFIER_KEY);
  vm.expectRevert(bytes("gas budget exceeded"));vm.prank(RELAYER);router.settle(v,sig);
  require(router.gasCredits(RELAYER)==0.01 ether);
 }
 function testGasCannotBeChargedWithoutFundingOrValidSettlement() public {
  gasConfig(1,ALICE,0.01 ether,0.02 ether);
  VerionSettlementRouter.Voucher memory v=voucher(1,1,0.1 ether);bytes memory sig=sign(v,VERIFIER_KEY);
  vm.expectRevert(bytes("gas budget exceeded"));vm.prank(RELAYER);router.settle(v,sig);
  vm.prank(ALICE);router.fundGas{value:0.02 ether}(1);
  vm.prank(ALICE);vault.setPolicy(1,address(0),0,0);
  vm.expectRevert(bytes("vault authorization changed"));vm.prank(RELAYER);router.settle(v,sig);
  require(router.gasBalances(1)==0.02 ether&&router.gasCredits(RELAYER)==0);
  vm.expectRevert(bytes("owner only"));vm.prank(RELAYER);router.withdrawGas(1,0.01 ether);
  vm.expectRevert(bytes("invalid gas claim"));vm.prank(RELAYER);router.claimGas(0.01 ether);
  vm.prank(ALICE);router.revoke(1);
  vm.prank(ALICE);router.withdrawGas(1,0.02 ether);require(router.gasLiability()==0);
 }
 function testGasPolicyChangeInvalidatesOldVoucher() public {
  gasConfig(1,ALICE,0.01 ether,0.02 ether);
  VerionSettlementRouter.Voucher memory v=voucher(1,1,0.1 ether);bytes memory sig=sign(v,VERIFIER_KEY);
  config(1,ALICE,0.3 ether,0.5 ether,0.7 ether);
  vm.expectRevert(bytes("inactive policy"));vm.prank(RELAYER);router.settle(v,sig);
 }

 function testAtomicProtocolFeeRoutePreservesRewardAndRejectsReplay() public {
  VerionProtocolFeeRoute route=new VerionProtocolFeeRoute(address(router),address(router).codehash);
  VerionSettlementRouter.Voucher memory v=voucher(100,1,0.1 ether);bytes memory sig=sign(v,VERIFIER_KEY);
  uint256 fee=route.feeFor(v.reward);require(fee==0.0002 ether&&route.FEE_BPS()==20);
  uint256 before=route.TREASURY().balance;vm.deal(RELAYER,1 ether);
  vm.prank(RELAYER);route.settleWithFee{value:fee}(v,sig);
  require(balance(1)==1.9 ether&&balance(2)==0.1 ether);
  require(route.TREASURY().balance==before+fee&&address(route).balance==0&&router.settled(v.jobId));
  require(router.gasLiability()==0&&vault.totalLiability()==3 ether);
  vm.expectRevert(bytes("job already settled"));vm.prank(RELAYER);route.settleWithFee{value:fee}(v,sig);
  require(route.TREASURY().balance==before+fee);
 }
 function testProtocolFeeRouteRejectsWrongFeeInvalidVoucherAndGasBounty() public {
  VerionProtocolFeeRoute route=new VerionProtocolFeeRoute(address(router),address(router).codehash);
  VerionSettlementRouter.Voucher memory v=voucher(101,1,0.1 ether);
  bytes memory sig=sign(v,VERIFIER_KEY);uint256 fee=route.feeFor(v.reward);
  uint256 before=route.TREASURY().balance;vm.deal(RELAYER,1 ether);
  vm.expectRevert(bytes("incorrect protocol fee"));vm.prank(RELAYER);route.settleWithFee{value:fee-1}(v,sig);
  vm.expectRevert(bytes("incorrect protocol fee"));vm.prank(RELAYER);route.settleWithFee{value:fee+1}(v,sig);
  bytes memory wrong=sign(v,123);
  vm.expectRevert(bytes("invalid verifier signature"));vm.prank(RELAYER);route.settleWithFee{value:fee}(v,wrong);
  require(!router.settled(v.jobId)&&balance(1)==2 ether&&balance(2)==0&&route.TREASURY().balance==before);
  gasConfig(1,ALICE,0.01 ether,0.02 ether);v=voucher(101,1,0.1 ether);sig=sign(v,VERIFIER_KEY);
  vm.expectRevert(bytes("gas bounty unsupported"));vm.prank(RELAYER);route.settleWithFee{value:fee}(v,sig);
  require(!router.settled(v.jobId)&&route.TREASURY().balance==before);
 }
 function testProtocolFeeRouteRequiresPinnedRouterAndRejectsZeroFee() public {
  vm.expectRevert(bytes("router code mismatch"));new VerionProtocolFeeRoute(address(router),bytes32(0));
  VerionProtocolFeeRoute route=new VerionProtocolFeeRoute(address(router),address(router).codehash);
  VerionSettlementRouter.Voucher memory v=voucher(102,1,499);bytes memory sig=sign(v,VERIFIER_KEY);
  require(route.feeFor(499)==0&&route.feeFor(500)==1&&route.feeFor(type(uint256).max)==type(uint256).max/500);
  vm.expectRevert(bytes("incorrect protocol fee"));route.settleWithFee(v,sig);
  require(!router.settled(v.jobId));
 }
}
