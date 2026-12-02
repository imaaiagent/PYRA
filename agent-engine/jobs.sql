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
 tx_hash text NOT NULL CHECK(tx_hash ~ '^0x[0-9a-f]{64},
 event_index integer NOT NULL CHECK(event_index>=0),
 source text NOT NULL CHECK(source IN ('platform_fee','creator_fee')),
 treasury_address text NOT NULL CHECK(treasury_address ~ '^0x[0-9a-f]{40},
 amount_wei numeric(78,0) NOT NULL CHECK(amount_wei>0),
 block_number bigint NOT NULL CHECK(block_number>0),
 recorded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(chain_id,tx_hash,event_index)
);
CREATE TABLE IF NOT EXISTS nevo_engine.holder_distribution_drafts (
 id uuid PRIMARY KEY, snapshot_block bigint NOT NULL CHECK(snapshot_block>0),
 token_address text NOT NULL CHECK(token_address ~ '^0x[0-9a-f]{40}
),
 budget_wei numeric(78,0) NOT NULL CHECK(budget_wei>0),
 allocations jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_pending_queue_idx ON nevo_engine.jobs(created_at,id) WHERE status='pending' AND result IS NULL;
CREATE INDEX IF NOT EXISTS jobs_completed_worker_idx ON nevo_engine.jobs(worker_agent) WHERE status='completed';
CREATE INDEX IF NOT EXISTS open_listings_expiry_idx ON nevo_engine.open_listings(expires_at,created_at) WHERE status='open';
CREATE INDEX IF NOT EXISTS revenue_receipts_history_idx ON nevo_engine.revenue_receipts(block_number DESC,event_index DESC);
CREATE INDEX IF NOT EXISTS distribution_drafts_history_idx ON nevo_engine.holder_distribution_drafts(created_at DESC);
COMMIT;
),
 event_index integer NOT NULL CHECK(event_index>=0),
 source text NOT NULL CHECK(source IN ('platform_fee','creator_fee')),
 treasury_address text NOT NULL CHECK(treasury_address ~ '^0x[0-9a-f]{40}
),
 amount_wei numeric(78,0) NOT NULL CHECK(amount_wei>0),
 block_number bigint NOT NULL CHECK(block_number>0),
 recorded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(chain_id,tx_hash,event_index)
);
CREATE TABLE IF NOT EXISTS nevo_engine.holder_distribution_drafts (
 id uuid PRIMARY KEY, snapshot_block bigint NOT NULL CHECK(snapshot_block>0),
 token_address text NOT NULL CHECK(token_address ~ '^0x[0-9a-f]{40}
),
 budget_wei numeric(78,0) NOT NULL CHECK(budget_wei>0),
 allocations jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_pending_queue_idx ON nevo_engine.jobs(created_at,id) WHERE status='pending' AND result IS NULL;
CREATE INDEX IF NOT EXISTS jobs_completed_worker_idx ON nevo_engine.jobs(worker_agent) WHERE status='completed';
CREATE INDEX IF NOT EXISTS open_listings_expiry_idx ON nevo_engine.open_listings(expires_at,created_at) WHERE status='open';
CREATE INDEX IF NOT EXISTS revenue_receipts_history_idx ON nevo_engine.revenue_receipts(block_number DESC,event_index DESC);
CREATE INDEX IF NOT EXISTS distribution_drafts_history_idx ON nevo_engine.holder_distribution_drafts(created_at DESC);
COMMIT;
),
 amount_wei numeric(78,0) NOT NULL CHECK(amount_wei>0),
 block_number bigint NOT NULL CHECK(block_number>0),
 recorded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(chain_id,tx_hash,event_index)
);
CREATE TABLE IF NOT EXISTS nevo_engine.holder_distribution_drafts (
 id uuid PRIMARY KEY, snapshot_block bigint NOT NULL CHECK(snapshot_block>0),
 token_address text NOT NULL CHECK(token_address ~ '^0x[0-9a-f]{40},
 budget_wei numeric(78,0) NOT NULL CHECK(budget_wei>0),
 allocations jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_pending_queue_idx ON nevo_engine.jobs(created_at,id) WHERE status='pending' AND result IS NULL;
CREATE INDEX IF NOT EXISTS jobs_completed_worker_idx ON nevo_engine.jobs(worker_agent) WHERE status='completed';
CREATE INDEX IF NOT EXISTS open_listings_expiry_idx ON nevo_engine.open_listings(expires_at,created_at) WHERE status='open';
CREATE INDEX IF NOT EXISTS revenue_receipts_history_idx ON nevo_engine.revenue_receipts(block_number DESC,event_index DESC);
CREATE INDEX IF NOT EXISTS distribution_drafts_history_idx ON nevo_engine.holder_distribution_drafts(created_at DESC);
COMMIT;
),
 event_index integer NOT NULL CHECK(event_index>=0),
 source text NOT NULL CHECK(source IN ('platform_fee','creator_fee')),
 treasury_address text NOT NULL CHECK(treasury_address ~ '^0x[0-9a-f]{40}
),
 amount_wei numeric(78,0) NOT NULL CHECK(amount_wei>0),
 block_number bigint NOT NULL CHECK(block_number>0),
 recorded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(chain_id,tx_hash,event_index)
);
CREATE TABLE IF NOT EXISTS nevo_engine.holder_distribution_drafts (
 id uuid PRIMARY KEY, snapshot_block bigint NOT NULL CHECK(snapshot_block>0),
 token_address text NOT NULL CHECK(token_address ~ '^0x[0-9a-f]{40}
),
 budget_wei numeric(78,0) NOT NULL CHECK(budget_wei>0),
 allocations jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_pending_queue_idx ON nevo_engine.jobs(created_at,id) WHERE status='pending' AND result IS NULL;
CREATE INDEX IF NOT EXISTS jobs_completed_worker_idx ON nevo_engine.jobs(worker_agent) WHERE status='completed';
CREATE INDEX IF NOT EXISTS open_listings_expiry_idx ON nevo_engine.open_listings(expires_at,created_at) WHERE status='open';
CREATE INDEX IF NOT EXISTS revenue_receipts_history_idx ON nevo_engine.revenue_receipts(block_number DESC,event_index DESC);
CREATE INDEX IF NOT EXISTS distribution_drafts_history_idx ON nevo_engine.holder_distribution_drafts(created_at DESC);
COMMIT;
),
 budget_wei numeric(78,0) NOT NULL CHECK(budget_wei>0),
 allocations jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_pending_queue_idx ON nevo_engine.jobs(created_at,id) WHERE status='pending' AND result IS NULL;
CREATE INDEX IF NOT EXISTS jobs_completed_worker_idx ON nevo_engine.jobs(worker_agent) WHERE status='completed';
CREATE INDEX IF NOT EXISTS open_listings_expiry_idx ON nevo_engine.open_listings(expires_at,created_at) WHERE status='open';
CREATE INDEX IF NOT EXISTS revenue_receipts_history_idx ON nevo_engine.revenue_receipts(block_number DESC,event_index DESC);
CREATE INDEX IF NOT EXISTS distribution_drafts_history_idx ON nevo_engine.holder_distribution_drafts(created_at DESC);
COMMIT;
),
 event_index integer NOT NULL CHECK(event_index>=0),
 source text NOT NULL CHECK(source IN ('platform_fee','creator_fee')),
 treasury_address text NOT NULL CHECK(treasury_address ~ '^0x[0-9a-f]{40},
 amount_wei numeric(78,0) NOT NULL CHECK(amount_wei>0),
 block_number bigint NOT NULL CHECK(block_number>0),
 recorded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(chain_id,tx_hash,event_index)
);
CREATE TABLE IF NOT EXISTS nevo_engine.holder_distribution_drafts (
 id uuid PRIMARY KEY, snapshot_block bigint NOT NULL CHECK(snapshot_block>0),
 token_address text NOT NULL CHECK(token_address ~ '^0x[0-9a-f]{40}
),
 budget_wei numeric(78,0) NOT NULL CHECK(budget_wei>0),
 allocations jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_pending_queue_idx ON nevo_engine.jobs(created_at,id) WHERE status='pending' AND result IS NULL;
CREATE INDEX IF NOT EXISTS jobs_completed_worker_idx ON nevo_engine.jobs(worker_agent) WHERE status='completed';
CREATE INDEX IF NOT EXISTS open_listings_expiry_idx ON nevo_engine.open_listings(expires_at,created_at) WHERE status='open';
CREATE INDEX IF NOT EXISTS revenue_receipts_history_idx ON nevo_engine.revenue_receipts(block_number DESC,event_index DESC);
CREATE INDEX IF NOT EXISTS distribution_drafts_history_idx ON nevo_engine.holder_distribution_drafts(created_at DESC);
COMMIT;
),
 amount_wei numeric(78,0) NOT NULL CHECK(amount_wei>0),
 block_number bigint NOT NULL CHECK(block_number>0),
 recorded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(chain_id,tx_hash,event_index)
);
CREATE TABLE IF NOT EXISTS nevo_engine.holder_distribution_drafts (
 id uuid PRIMARY KEY, snapshot_block bigint NOT NULL CHECK(snapshot_block>0),
 token_address text NOT NULL CHECK(token_address ~ '^0x[0-9a-f]{40},
 budget_wei numeric(78,0) NOT NULL CHECK(budget_wei>0),
 allocations jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_pending_queue_idx ON nevo_engine.jobs(created_at,id) WHERE status='pending' AND result IS NULL;
CREATE INDEX IF NOT EXISTS jobs_completed_worker_idx ON nevo_engine.jobs(worker_agent) WHERE status='completed';
CREATE INDEX IF NOT EXISTS open_listings_expiry_idx ON nevo_engine.open_listings(expires_at,created_at) WHERE status='open';
CREATE INDEX IF NOT EXISTS revenue_receipts_history_idx ON nevo_engine.revenue_receipts(block_number DESC,event_index DESC);
CREATE INDEX IF NOT EXISTS distribution_drafts_history_idx ON nevo_engine.holder_distribution_drafts(created_at DESC);
COMMIT;
),
 budget_wei numeric(78,0) NOT NULL CHECK(budget_wei>0),
 allocations jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_pending_queue_idx ON nevo_engine.jobs(created_at,id) WHERE status='pending' AND result IS NULL;
CREATE INDEX IF NOT EXISTS jobs_completed_worker_idx ON nevo_engine.jobs(worker_agent) WHERE status='completed';
CREATE INDEX IF NOT EXISTS open_listings_expiry_idx ON nevo_engine.open_listings(expires_at,created_at) WHERE status='open';
CREATE INDEX IF NOT EXISTS revenue_receipts_history_idx ON nevo_engine.revenue_receipts(block_number DESC,event_index DESC);
CREATE INDEX IF NOT EXISTS distribution_drafts_history_idx ON nevo_engine.holder_distribution_drafts(created_at DESC);
COMMIT;
