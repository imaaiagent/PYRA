/**
 * Job verifier.
 *
 * ⚠️ TRUST MODEL (important, per audit): the current validator is DEMO-GRADE.
 * The server both produces the job result and checks it, so it is NOT an
 * independent source of truth. A real economy would verify against on-chain
 * data, an oracle, a third-party attestation, or human review.
 *
 * BECAUSE of this, job rewards must NEVER mint real-SOL-eligible value. That
 * invariant is enforced elsewhere: credit() in real mode only increments the
 * display `earned`, never `earnedBacked`, and reward payout requires
 * `earnedBacked > 0`. So a gamed/demo job can move the leaderboard's display
 * numbers but can never extract real SOL from the reward pool. Do not "fix" the
 * validator into looking trustworthy without a real independent oracle — that
 * would be worse (false confidence) than an honestly-labelled demo check.
 */
import { randomUUID } from "node:crypto";

export interface Job {
  id: string;
  title: string;
  skill: string;
  reward: number;
  serviceCost: number;
  status: "open" | "claimed" | "done" | "failed";
  claimedBy?: string;
  validator: (result: unknown) => boolean;
}

export interface JobResult {
  jobId: string;
  agentId: string;
  payload: unknown;
}

const JOB_SEEDS: Omit<Job, "id" | "status" | "validator">[] = [
  { title: "Analyze a Solana wallet", skill: "Research", reward: 0.05, serviceCost: 0.02 },
  { title: "Token research report", skill: "Research", reward: 0.25, serviceCost: 0.06 },
  { title: "Classify 500 thumbnails", skill: "Classification", reward: 0.12, serviceCost: 0.03 },
  { title: "Summarize liquidity flows", skill: "Data", reward: 0.18, serviceCost: 0.05 },
  { title: "Forecast SOL/USDC (4h)", skill: "Forecasting", reward: 0.20, serviceCost: 0.05 },
  { title: "Audit a contract", skill: "Coding", reward: 0.30, serviceCost: 0.08 },
  { title: "Backtest a momentum signal", skill: "Signals", reward: 0.16, serviceCost: 0.04 },
];

const jobs = new Map<string, Job>();

export function seedJobs(n = 6) {
  for (let i = 0; i < n; i++) {
    const s = JOB_SEEDS[Math.floor(Math.random() * JOB_SEEDS.length)];
    const id = randomUUID().replace(/-/g, "").slice(0, 10); // unguessable id
    jobs.set(id, {
      id, ...s, status: "open",
      // DEMO validator (see trust-model note above): shape check only. This is
      // deliberately NOT a security boundary — real SOL is gated on earnedBacked.
      validator: (r) =>
        typeof r === "object" && r !== null &&
        typeof (r as any).output === "string" &&
        (r as any).output.length > 0,
    });
  }
}

export function listJobs() {
  return [...jobs.values()].map(({ validator, ...j }) => j);
}
export function getJob(id: string) {
  return jobs.get(id);
}
export function verify(job: Job, result: JobResult): boolean {
  return job.validator(result.payload);
}
export function replaceJob(oldId: string) {
  jobs.delete(oldId);
  seedJobs(1);
}
