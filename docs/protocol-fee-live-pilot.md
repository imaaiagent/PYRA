# VERION optional protocol fee — live pilot release checklist

The fee route is deployed on Robinhood chain 4663. The optional fee is 20 bps on the worker reward, paid separately by the payer wallet. Existing escrow, policies and settlements must not be repurposed. This is a review checklist, not a release authorization.

## One configuration batch

1. Select a fresh, unpaid, independently verified job with no existing settlement reservation or attempt. Do not reuse a prior payment approval. Record its UUID, agent IDs, reward and evidence digest from trusted backend state.
2. Generate the candidate policy with `prepareFeeProvisioningPlan` using the actual reward and the approved policy administrator. Use a separate fee wallet, policy and runtime signer. Create the policy and wallet only after the exact job is selected. No credentials in GitHub or chat.
3. Verify the actual provider policy fields and default denial behavior. The current candidate restricts contract, chain, exact fee and function name; the backend must separately enforce exact voucher, gas cap, job and deadline. Confirm provider support for sign-only rules and demonstrate rejection of disallowed requests before any funding or live signing. A matching JSON snapshot is not an enforcement test.
4. Record the new wallet, policy and signer IDs and read-only provider snapshot digests. Keep all legacy values unchanged. Configure the reviewed fee route, runtime code hash and treasury from `agent-engine/protocol-fee-route-deployment.json`. Use `inspectFeeReleaseConfiguration` as an offline diagnostic; its success is not execution readiness.
5. Review the actual payment worker source revision and the existing database ledger. Apply optional migration only after integration review, backup and an explicit release decision; preserve all existing rows. Do not create a new Railway project.
6. Before live execution, implement and test the trusted canonical observation/reservation path and provider transport, including exact signed-envelope verification, one-attempt journal, full network fee cap and fail-closed crash recovery. The current offline execution review is not a production worker.
7. Obtain a new owner authorization covering the exact job, worker reward, additional protocol fee, maximum network fee and total cap. No prior approval grants this authority. Then conduct one bounded pilot only, reconcile its receipt after confirmation and verify the full worker reward and fee ledger.

## Provider documentation

- https://docs.privy.io/controls/policies/create-a-policy
- https://docs.privy.io/controls/policies/example-policies/ethereum

The public examples describe transaction destination, chain and calldata constraints. They do not establish live enforcement for this particular policy or wallet. No production activation, live transaction or new fund transfer is authorized by this document.
