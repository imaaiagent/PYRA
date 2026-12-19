// Public read model only. A confirmed payment comes from the same
// canonical accounting view used by economy and reputation.
// Aggregate to one row per job; never multiply the public job list.
export const JOB_PAYMENT_JOIN = "LEFT JOIN LATERAL (SELECT min(c.tx_hash) AS tx_hash FROM nevo_robinhood.confirmed_job_payments c WHERE c.job_id=j.id HAVING count(*)=1) cp ON j.status='completed'";
export const JOB_PAYMENT_COLUMNS = "CASE WHEN cp.tx_hash IS NOT NULL THEN 'confirmed' ELSE COALESCE(p.status,la.state) END AS payment_status,COALESCE(cp.tx_hash,p.tx_hash,la.tx_hash) AS payment_tx_hash";

// Owner dashboard additionally has the historical router-intent join.
export const OWNER_JOB_PAYMENT_COLUMNS = "CASE WHEN cp.tx_hash IS NOT NULL THEN 'confirmed' ELSE COALESCE(p.status,la.state,ri.status) END AS payment_status,COALESCE(cp.tx_hash,p.tx_hash,la.tx_hash,ri.tx_hash) AS payment_tx_hash";
