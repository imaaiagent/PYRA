import test from "node:test";
import assert from "node:assert/strict";
import {reserveReviewedFeeJob} from "./protocol-fee-reservation.mjs";
test("reservation refuses disabled and broadcast-enabled configurations without external calls",async()=>{
 let calls=0;const fail=()=>{calls++;throw Error("unexpected connection")};
 for(const env of [{},{VERION_PROTOCOL_FEE_RESERVATION_ENABLED:"true",VERION_PROTOCOL_FEE_RESERVATION_ACK:"immutable-reservation-review-v1",SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",VERION_PROTOCOL_FEE_BROADCAST_ENABLED:"true"}]){
 await assert.rejects(reserveReviewedFeeJob({env,pool:{connect:fail},provider:{getNetwork:fail},fetchImpl:fail}),/Fee reservation blocked/);
 }
 assert.equal(calls,0);
});
