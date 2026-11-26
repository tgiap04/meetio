/** Shared bits of the local HTTP benchmarks (report §3.4.3–3.4.4): stats and the infra precondition. */
import { writeFileSync } from 'node:fs';
import { hasInfra } from '../src/test-support/e2e-app.js';

export interface Stats {
  median: number;
  min: number;
  max: number;
  samples: number[];
}

export function stats(samples: number[]): Stats {
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const r = (x: number) => Math.round(x * 10) / 10;
  return { median: r(median), min: r(sorted[0]), max: r(sorted[sorted.length - 1]), samples: samples.map(r) };
}

/** The compiled API needs Postgres + Redis (`make up`) and the dev .env; fail with a clear message otherwise. */
export function requireInfra(script: string): void {
  if (hasInfra) return;
  console.error(`${script}: DATABASE_URL, REDIS_URL and JWT_ACCESS_SECRET must be set (run from apps/api with --env-file=../../.env after \`make up\`).`);
  process.exit(2);
}

export function writeResult(path: string | undefined, result: unknown): void {
  const json = JSON.stringify(result, null, 2);
  if (path) writeFileSync(path, json);
  console.log(json);
}
