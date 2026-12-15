// Fail closed when a queue process is configured with both signing roles.
export function assertRouterQueueConfig(env){
 if(env.ROUTER_RUNTIME_ENABLED!=="true")return;
 const issuer=env.ROUTER_ISSUER_WORKER_ENABLED==="true",relay=env.ROUTER_BROADCAST_PILOT_ENABLED==="true";
 if(issuer&&relay)throw Error("Verifier and relayer must run in separate security domains");
 if(issuer&&env.ROUTER_RELAYER_PRIVATE_KEY)throw Error("Verifier process must not receive relayer key");
 if(relay&&env.ROUTER_VERIFIER_PRIVATE_KEY)throw Error("Relayer process must not receive verifier key");
 if(!issuer&&!relay&&(env.ROUTER_VERIFIER_PRIVATE_KEY||env.ROUTER_RELAYER_PRIVATE_KEY))throw Error("Recovery-only process must not receive signing keys");
 if(relay&&env.ROUTER_RELAYER_WORKER_ENABLED!=="true")throw Error("Relayer worker flag required");
 if((issuer||relay)&&env.ROUTER_RESTRICTED_PILOT_ACK!=="true")throw Error("Explicit restricted pilot acknowledgement required");
}

export function assertRouterServiceRole(env,serviceRole){
 if(env.ROUTER_RUNTIME_ENABLED!=="true")return;
 assertRouterQueueConfig(env);
 if(serviceRole!=="verifier"&&serviceRole!=="relayer")throw Error("Unknown router service role");
 if(serviceRole==="verifier"&&(env.ROUTER_BROADCAST_PILOT_ENABLED==="true"||env.ROUTER_RELAYER_WORKER_ENABLED==="true"||env.ROUTER_RELAYER_PRIVATE_KEY))throw Error("Job worker cannot relay");
 if(serviceRole==="relayer"&&(env.ROUTER_ISSUER_WORKER_ENABLED==="true"||env.ROUTER_VERIFIER_PRIVATE_KEY))throw Error("Payment worker cannot issue vouchers");
}
