/**
 * Job verifier. Every job carries a validation rule; a submitted result is
 * checked before the reward releases from escrow. This is intentionally simple
 * and pluggable — real jobs would verify against on-chain data, an oracle, or a
 * scoring model. The point is the SHAPE: submit → verify → release-or-reject.
 */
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
    const id = Math.random().toString(36).slice(2, 9);
    jobs.set(id, {
      id, ...s, status: "open",
      // Demo validator: result must be an object with a non-empty `output`.
      // Replace with domain-specific checks (schema, oracle, on-chain read).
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
