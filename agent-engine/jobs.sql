-- Apply to a dedicated NEVOCOPS database, not the legacy PYRA schema.
BEGIN;
CREATE SCHEMA IF NOT EXISTS nevo_engine;
CREATE TABLE IF NOT EXISTS nevo_engine.jobs (
 id uuid PRIMARY KEY,
 payer_agent numeric(78,0) NOT NULL CHECK(payer_agent > 0),
 worker_agent numeric(78,0) NOT NULL CHECK(worker_agent > 0),
 reward_wei numeric(78,0) NOT NULL CHECK(reward_wei > 0),
 task jsonb NOT NULL,
 result jsonb,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','completed','cancelled')),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(payer_agent <> worker_agent),
 CHECK(status NOT IN ('approved','completed') OR result IS NOT NULL)
);
ALTER TABLE nevo_engine.jobs ADD COLUMN IF NOT EXISTS approval_signature text;
ALTER TABLE nevo_engine.jobs ADD COLUMN IF NOT EXISTS approved_at timestamptz;
CREATE TABLE IF NOT EXISTS nevo_engine.payment_intents (
 job_id uuid PRIMARY KEY REFERENCES nevo_engine.jobs(id),
 chain_id integer NOT NULL CHECK(chain_id=99901),
 operator_address text NOT NULL CHECK(operator_address ~ '^0x[0-9a-f]{40}$'),
 nonce numeric(78,0),
 tx_hash text UNIQUE,
 signed_transaction text,
 status text NOT NULL DEFAULT 'prepared' CHECK(status IN ('prepared','signed','submitted','confirmed','failed','uncertain')),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(chain_id,operator_address,nonce),
 CHECK(status NOT IN ('signed','submitted','confirmed','uncertain') OR (nonce IS NOT NULL AND tx_hash IS NOT NULL AND signed_transaction IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS nevo_engine.decision_history (
 slot bigint NOT NULL, profile text NOT NULL, payer_agent numeric(78,0) NOT NULL, worker_agent numeric(78,0) NOT NULL,
 report jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(slot,profile,payer_agent,worker_agent)
);
CREATE TABLE IF NOT EXISTS nevo_engine.open_listings (
 id uuid PRIMARY KEY, payer_agent numeric(78,0) NOT NULL CHECK(payer_agent>0),
 reward_wei numeric(78,0) NOT NULL CHECK(reward_wei>0),
 task_type text NOT NULL CHECK(task_type='chain_snapshot'),
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','matched','cancelled')),
 expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 matched_job uuid UNIQUE REFERENCES nevo_engine.jobs(id),
 CHECK((status='matched')=(matched_job IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS nevo_engine.market_bids (
 listing_id uuid NOT NULL REFERENCES nevo_engine.open_listings(id),
 worker_agent numeric(78,0) NOT NULL CHECK(worker_agent>0),
 ask_wei numeric(78,0) NOT NULL CHECK(ask_wei>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(listing_id,worker_agent)
);
CREATE TABLE IF NOT EXISTS nevo_engine.bid_recommendations (
 slot bigint NOT NULL, listing_id uuid NOT NULL REFERENCES nevo_engine.open_listings(id),
 worker_agent numeric(78,0) NOT NULL, profile text NOT NULL, report jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(slot,listing_id,worker_agent,profile)
);
CREATE TABLE IF NOT EXISTS nevo_engine.revenue_receipts (
 chain_id integer NOT NULL CHECK(chain_id=99901),
 tx_hash text NOT NULL CHECK(tx_hash ~ '^0x[0-9a-f]{64}$'),
 event_index integer NOT NULL CHECK(event_index>=0),
 source text NOT NULL CHECK(source IN ('platform_fee','creator_fee')),
 treasury_address text NOT NULL CHECK(treasury_address ~ '^0x[0-9a-f]{40}$'),
 amount_wei numeric(78,0) NOT NULL CHECK(amount_wei>0),
 block_number bigint NOT NULL CHECK(block_number>0),
 recorded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(chain_id,tx_hash,event_index)
);
CREATE TABLE IF NOT EXISTS nevo_engine.holder_distribution_drafts (
 id uuid PRIMARY KEY, snapshot_block bigint NOT NULL CHECK(snapshot_block>0),
 token_address text NOT NULL CHECK(token_address ~ '^0x[0-9a-f]{40}$'),
 budget_wei numeric(78,0) NOT NULL CHECK(budget_wei>0),
 allocations jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_pending_queue_idx ON nevo_engine.jobs(created_at,id) WHERE status='pending' AND result IS NULL;
CREATE INDEX IF NOT EXISTS jobs_completed_worker_idx ON nevo_engine.jobs(worker_agent) WHERE status='completed';
CREATE INDEX IF NOT EXISTS open_listings_expiry_idx ON nevo_engine.open_listings(expires_at,created_at) WHERE status='open';
CREATE INDEX IF NOT EXISTS revenue_receipts_history_idx ON nevo_engine.revenue_receipts(block_number DESC,event_index DESC);
CREATE INDEX IF NOT EXISTS distribution_drafts_history_idx ON nevo_engine.holder_distribution_drafts(created_at DESC);
CREATE TABLE IF NOT EXISTS nevo_engine.runtime_profiles (
 agent_id numeric(78,0) PRIMARY KEY CHECK(agent_id>0), owner text NOT NULL, config jsonb NOT NULL, signature_expiry bigint NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS nevo_engine.runtime_activity (
 agent_id numeric(78,0) NOT NULL REFERENCES nevo_engine.runtime_profiles(agent_id), slot bigint NOT NULL, report jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(agent_id,slot)
);
-- Internal accounting only: credits must be reconciled against verified funding.
CREATE TABLE IF NOT EXISTS nevo_engine.inference_accounts (
 agent_id numeric(78,0) PRIMARY KEY REFERENCES nevo_engine.runtime_profiles(agent_id),
 available_wei numeric(78,0) NOT NULL DEFAULT 0 CHECK(available_wei>=0),
 daily_limit_wei numeric(78,0) NOT NULL DEFAULT 0 CHECK(daily_limit_wei>=0),
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE nevo_engine.inference_accounts ADD COLUMN IF NOT EXISTS budget_signature_expiry bigint NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS nevo_engine.inference_usage (
 request_id uuid PRIMARY KEY,
 agent_id numeric(78,0) NOT NULL REFERENCES nevo_engine.inference_accounts(agent_id),
 case_slot bigint NOT NULL,
 reserved_wei numeric(78,0) NOT NULL CHECK(reserved_wei>0),
 actual_wei numeric(78,0) CHECK(actual_wei>=0 AND actual_wei<=reserved_wei),
 input_tokens bigint CHECK(input_tokens>=0),
 output_tokens bigint CHECK(output_tokens>=0),
 state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','settled','released','uncertain')),
 budget_day date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(agent_id,case_slot),
 CHECK((state='settled')=(actual_wei IS NOT NULL)),
 CHECK(state<>'settled' OR (input_tokens IS NOT NULL AND output_tokens IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS inference_usage_daily_idx ON nevo_engine.inference_usage(agent_id,budget_day);
CREATE TABLE IF NOT EXISTS nevo_engine.inference_funding (
 chain_id integer NOT NULL CHECK(chain_id=99901),
 tx_hash text NOT NULL CHECK(tx_hash ~ '^0x[0-9a-f]{64}$'),
 agent_id numeric(78,0) NOT NULL REFERENCES nevo_engine.inference_accounts(agent_id),
 sender text NOT NULL CHECK(sender ~ '^0x[0-9a-f]{40}$'),
 recipient text NOT NULL CHECK(recipient ~ '^0x[0-9a-f]{40}$'),
 amount_wei numeric(78,0) NOT NULL CHECK(amount_wei>0),
 block_number bigint NOT NULL CHECK(block_number>0),
 block_hash text NOT NULL CHECK(block_hash ~ '^0x[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(chain_id,tx_hash)
);
-- Aggregate provider billing observations, not per-agent invoices.
CREATE TABLE IF NOT EXISTS nevo_engine.provider_billing_snapshots (
 project_id text NOT NULL,
 window_start bigint NOT NULL CHECK(window_start>=0 AND window_start%86400=0),
 window_end bigint NOT NULL CHECK(window_end>window_start AND window_end%86400=0 AND window_end-window_start<=2678400),
 observed_at timestamptz NOT NULL DEFAULT now(),
 provider_nano_usd numeric(30,0) NOT NULL CHECK(provider_nano_usd>=0),
 budget_nano_usd numeric(30,0) NOT NULL CHECK(budget_nano_usd>=0),
 state text NOT NULL CHECK(state IN ('incomplete','within_budget','budget_exceeded')),
 PRIMARY KEY(project_id,window_start,window_end),
 CHECK(state='incomplete' OR (state='within_budget')=(provider_nano_usd<=budget_nano_usd))
);
-- Native trial is lifetime per wallet, not per agent. No credit is issued.
CREATE TABLE IF NOT EXISTS nevo_engine.native_trial_claims (
 owner text PRIMARY KEY CHECK(owner ~ '^0x[0-9a-f]{40}$'),
 agent_id numeric(78,0) NOT NULL CHECK(agent_id>0),
 request_id uuid NOT NULL UNIQUE,
 state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','completed','uncertain')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS nevo_engine.external_agent_connections (
 agent_id numeric(78,0) PRIMARY KEY REFERENCES nevo_engine.runtime_profiles(agent_id),
 owner text NOT NULL CHECK(owner ~ '^0x[0-9a-f]{40}$'),
 provider text NOT NULL CHECK(provider IN ('muse','claude','openclaw','custom')),
 token_digest text NOT NULL UNIQUE CHECK(token_digest ~ '^[0-9a-f]{64}$'),
 signature_expiry bigint NOT NULL,
 expires_at timestamptz NOT NULL,
 revoked boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE nevo_engine.native_trial_claims ADD COLUMN IF NOT EXISTS analysis text;
ALTER TABLE nevo_engine.native_trial_claims ADD COLUMN IF NOT EXISTS completed_at timestamptz;
-- External submissions are proposals only; never populate jobs.result or payment intents.
CREATE TABLE IF NOT EXISTS nevo_engine.external_job_proposals (
 job_id uuid PRIMARY KEY REFERENCES nevo_engine.jobs(id),
 worker_agent numeric(78,0) NOT NULL CHECK(worker_agent>0),
 owner text NOT NULL CHECK(owner ~ '^0x[0-9a-f]{40}$'),
 result_text text NOT NULL CHECK(octet_length(result_text) BETWEEN 1 AND 2048),
 result_digest text NOT NULL CHECK(length(result_digest)=64),
 created_at timestamptz NOT NULL DEFAULT now()
);
-- Separate opt-in bid authority; existing read-only tokens do not grant it.
CREATE TABLE IF NOT EXISTS nevo_engine.external_bid_policies (
 agent_id numeric(78,0) PRIMARY KEY REFERENCES nevo_engine.runtime_profiles(agent_id),
 owner text NOT NULL,
 token_digest text NOT NULL,
 minimum_ask_wei numeric(78,0) NOT NULL CHECK(minimum_ask_wei>0),
 max_bids integer NOT NULL CHECK(max_bids BETWEEN 0 AND 20),
 used_bids integer NOT NULL DEFAULT 0 CHECK(used_bids>=0 AND used_bids<=max_bids),
 signature_expiry bigint NOT NULL,
 expires_at timestamptz NOT NULL
);
-- Persistent owner delegation, bound to a particular external credential generation.
CREATE TABLE IF NOT EXISTS nevo_engine.external_autonomy_policies (
 agent_id numeric(78,0) PRIMARY KEY REFERENCES nevo_engine.runtime_profiles(agent_id),
 owner text NOT NULL,
 token_digest text NOT NULL,
 enabled boolean NOT NULL,
 max_submissions_per_day integer NOT NULL CHECK(max_submissions_per_day BETWEEN 1 AND 100),
 signature_expiry bigint NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS nevo_engine.external_autonomy_usage (
 agent_id numeric(78,0) NOT NULL REFERENCES nevo_engine.runtime_profiles(agent_id),
 usage_day date NOT NULL,
 submissions integer NOT NULL DEFAULT 0 CHECK(submissions>=0),
 PRIMARY KEY(agent_id,usage_day)
);
-- Evidence checks are observations, never payment approvals.
CREATE TABLE IF NOT EXISTS nevo_engine.external_evidence_checks (
 job_id uuid PRIMARY KEY REFERENCES nevo_engine.external_job_proposals(job_id),
 result_digest text NOT NULL,
 checked_at timestamptz NOT NULL DEFAULT now(),
 evidence jsonb,
 CHECK(evidence IS NULL OR evidence->>'paymentAuthorized'='false')
);
-- Persistent bids require a new explicitly signed v2 policy; legacy policies retain their expiry.
ALTER TABLE nevo_engine.external_bid_policies ADD COLUMN IF NOT EXISTS persistent boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS nevo_engine.external_bid_daily_usage (
 agent_id numeric(78,0) NOT NULL REFERENCES nevo_engine.runtime_profiles(agent_id),
 usage_day date NOT NULL,
 bids integer NOT NULL CHECK(bids BETWEEN 0 AND 20),
 PRIMARY KEY(agent_id,usage_day)
);
-- Assignment authority only: no escrow, approval or transfer permission.
CREATE TABLE IF NOT EXISTS nevo_engine.external_match_policies (
 agent_id numeric(78,0) PRIMARY KEY REFERENCES nevo_engine.runtime_profiles(agent_id),
 owner text NOT NULL,
 enabled boolean NOT NULL,
 max_matches integer NOT NULL CHECK(max_matches BETWEEN 0 AND 20),
 max_reward_wei numeric(78,0) NOT NULL CHECK(max_reward_wei>0),
 daily_budget_wei numeric(78,0) NOT NULL CHECK(daily_budget_wei>=max_reward_wei),
 signature_expiry bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS nevo_engine.external_match_usage (
 agent_id numeric(78,0) NOT NULL REFERENCES nevo_engine.runtime_profiles(agent_id),
 usage_day date NOT NULL,
 matches integer NOT NULL CHECK(matches BETWEEN 0 AND 20),
 promised_wei numeric(78,0) NOT NULL CHECK(promised_wei>=0),
 PRIMARY KEY(agent_id,usage_day)
);
-- Encrypted checkpoint for the explicitly provisioned hosted pilot runner.
CREATE TABLE IF NOT EXISTS nevo_engine.hosted_runner_state (
 agent_id numeric(78,0) PRIMARY KEY,
 sealed_state text NOT NULL CHECK(length(sealed_state)<=45000000),
 updated_at timestamptz NOT NULL DEFAULT now()
);
-- Settlement consent is independent of matching and inference permissions.
CREATE TABLE IF NOT EXISTS nevo_engine.settlement_policies (
 agent_id numeric(78,0) PRIMARY KEY REFERENCES nevo_engine.runtime_profiles(agent_id),
 owner text NOT NULL CHECK(owner ~ '^[0]x[0-9a-f]{40}$'),
 policy jsonb NOT NULL,
 signature text NOT NULL,
 nonce bigint NOT NULL CHECK(nonce>0),
 authorized_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS nevo_engine.settlement_reservations (
 job_id uuid PRIMARY KEY REFERENCES nevo_engine.jobs(id),
 payer_agent numeric(78,0) NOT NULL REFERENCES nevo_engine.settlement_policies(agent_id),
 policy_nonce bigint NOT NULL,
 reward_wei numeric(78,0) NOT NULL CHECK(reward_wei>0),
 usage_day date NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS settlement_reservations_payer_day_idx ON nevo_engine.settlement_reservations(payer_agent,usage_day);
CREATE TABLE IF NOT EXISTS nevo_engine.native_market_policies (
 agent_id numeric(78,0) NOT NULL, role text NOT NULL CHECK(role IN ('bid','match')), owner text NOT NULL, enabled boolean NOT NULL, limit_wei numeric(78,0) NOT NULL CHECK(limit_wei>0), max_actions integer NOT NULL CHECK(max_actions BETWEEN 1 AND 5), valid_until timestamptz NOT NULL, signature_expiry bigint NOT NULL, PRIMARY KEY(agent_id,role)
);
CREATE TABLE IF NOT EXISTS nevo_engine.native_market_actions (
 agent_id numeric(78,0) NOT NULL, role text NOT NULL CHECK(role IN ('bid','match')), listing_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(agent_id,role,listing_id)
);
COMMIT;

CREATE TABLE IF NOT EXISTS nevo_engine.agent_capability_preferences (
 agent_id numeric(78,0) PRIMARY KEY CHECK(agent_id>0),
 owner text NOT NULL CHECK(owner ~ '^0x[0-9a-f]{40}$'),
 capabilities jsonb NOT NULL CHECK(jsonb_typeof(capabilities)='array' AND jsonb_array_length(capabilities)<=14),
 revision integer NOT NULL CHECK(revision>0),
 updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS nevo_engine.self_research_requests (
 id uuid PRIMARY KEY, agent_id numeric(78,0) NOT NULL CHECK(agent_id>0),
 owner text NOT NULL CHECK(owner ~ '^0x[0-9a-f]{40}$'),
 task jsonb NOT NULL CHECK(task->>'type' IN ('token_supply_report','contract_security_report')),
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','verified','failed')),
 result jsonb, evidence jsonb, created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL, finished_at timestamptz,
 CHECK((state='verified')=(result IS NOT NULL AND evidence IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS self_research_queue_idx ON nevo_engine.self_research_requests(created_at,id) WHERE state='queued';
CREATE INDEX IF NOT EXISTS self_research_owner_idx ON nevo_engine.self_research_requests(owner,agent_id,created_at DESC);

CREATE TABLE IF NOT EXISTS nevo_engine.native_job_evidence (
 job_id uuid PRIMARY KEY REFERENCES nevo_engine.jobs(id),
 task_type text NOT NULL,
 result_digest text NOT NULL CHECK(result_digest ~ '^[0-9a-f]{64}$'),
 evidence jsonb NOT NULL CHECK(evidence->>'state'='evidence_verified' AND evidence->>'resultDigest'=result_digest AND evidence->>'taskType'=task_type AND evidence->>'paymentAuthorized'='false'),
 checked_at timestamptz NOT NULL DEFAULT now()
);

-- Unpaid internal assignments are deliberately outside the settlement tables.
CREATE TABLE IF NOT EXISTS nevo_engine.assignment_trials (
 id uuid PRIMARY KEY, agent_id numeric(78,0) NOT NULL CHECK(agent_id>0), worker_id numeric(78,0) NOT NULL CHECK(worker_id>0 AND worker_id<>agent_id),
 owner text NOT NULL CHECK(owner ~ '^0x[0-9a-f]{40}$'), task jsonb NOT NULL CHECK(task->>'type'='chain_snapshot'),
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','verified','failed')),
 result jsonb, evidence jsonb, created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, finished_at timestamptz,
 CHECK((state='verified')=(result IS NOT NULL AND evidence IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS assignment_trials_queue_idx ON nevo_engine.assignment_trials(created_at,id) WHERE state='queued';

-- Native approval preparation: isolated from executable payment intents.
CREATE TABLE IF NOT EXISTS nevo_engine.native_settlement_reservations (
 job_id uuid PRIMARY KEY REFERENCES nevo_engine.jobs(id),
 payer_agent numeric(78,0) NOT NULL CHECK(payer_agent>0),
 reward_wei numeric(78,0) NOT NULL CHECK(reward_wei>0 AND reward_wei<=10000000000000),
 result_digest text NOT NULL CHECK(result_digest ~ '^[0-9a-f]{64}$'),
 approval jsonb NOT NULL,
 signature text NOT NULL,
 expires_at timestamptz NOT NULL,
 usage_day date NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS native_settlement_reservations_payer_day_idx ON nevo_engine.native_settlement_reservations(payer_agent,usage_day);

-- Isolated local wallet attempts. A pending or uncertain attempt is never recycled automatically.
CREATE TABLE IF NOT EXISTS nevo_engine.local_settlement_attempts (
 job_id uuid PRIMARY KEY REFERENCES nevo_engine.native_settlement_reservations(job_id),
 operator_address text NOT NULL CHECK(operator_address ~ '^0x[0-9a-f]{40}$'),
 nonce numeric(78,0) NOT NULL CHECK(nonce>=0),
 attempt_block bigint NOT NULL CHECK(attempt_block>0),
 attempt_timestamp bigint NOT NULL CHECK(attempt_timestamp>0),
 max_gas_wei numeric(78,0) NOT NULL CHECK(max_gas_wei>0 AND max_gas_wei<=100000000000000),
 tx_hash text UNIQUE CHECK(tx_hash ~ '^0x[0-9a-f]{64}$'),
 state text NOT NULL DEFAULT 'prepared' CHECK(state IN ('prepared','submitted','confirmed','failed')),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(operator_address,nonce),
 CHECK(state='prepared' OR tx_hash IS NOT NULL)
);

-- Durable original hash for an explicitly approved same-nonce recovery.
ALTER TABLE nevo_engine.local_settlement_attempts ADD COLUMN IF NOT EXISTS recovery_hash text CHECK(recovery_hash ~ '^0x[0-9a-f]{64}
CREATE OR REPLACE VIEW nevo_engine.confirmed_job_payments AS
 SELECT job_id,tx_hash,created_at FROM nevo_engine.payment_intents WHERE status='confirmed'
 UNION ALL
 SELECT a.job_id,a.tx_hash,a.created_at FROM nevo_engine.local_settlement_attempts a WHERE a.state='confirmed' AND NOT EXISTS(SELECT 1 FROM nevo_engine.payment_intents p WHERE p.job_id=a.job_id OR p.tx_hash=a.tx_hash);
);

-- Unified read-only accounting: server intents win on overlap; one row per job.
CREATE OR REPLACE VIEW nevo_engine.confirmed_job_payments AS
 SELECT job_id,tx_hash,created_at FROM nevo_engine.payment_intents WHERE status='confirmed'
 UNION ALL
 SELECT a.job_id,a.tx_hash,a.created_at FROM nevo_engine.local_settlement_attempts a WHERE a.state='confirmed' AND NOT EXISTS(SELECT 1 FROM nevo_engine.payment_intents p WHERE p.job_id=a.job_id OR p.tx_hash=a.tx_hash);
