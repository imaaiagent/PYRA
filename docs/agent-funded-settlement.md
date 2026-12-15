# Agent-funded settlement upgrade

Status: design and conservative admission tests; not a live fee-reimbursement implementation.

- Existing deployed V1 router is immutable and pays a fixed success bounty. It cannot guarantee full reimbursement, failed transaction costs, or a protocol fee.
- A relayer must hold native ETH before a normal transaction is included. Escrow alone cannot pay the network upfront.
- Do not enable the existing production broadcast path or fund a shared relayer as a workaround.
- A future owner-funded relayer or external sponsored execution adapter must establish chain support, full fee bounds including rollup fees, owner consent, deposit/recovery accounting, and fee collection. No claim of zero capital is made until a provider or agent explicitly supplies it.
- Admission helper checks conservative total fee bound, bounty, remaining escrow and authorization, and working capital. It is tested but not connected to live broadcasting.
- Any replacement contract requires review, tests, separate deployment, owner migration and safe withdrawal of unused V1 escrow. Existing vault funds are not moved by this change.
