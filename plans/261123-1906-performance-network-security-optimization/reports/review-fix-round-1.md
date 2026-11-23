# Fix round 1 — what changed after Stage 2 + Stage 3

Repo: /Users/tgiap.dev/devs/meetio (uncommitted working tree). Findings: `review-stage2.md`, `adv-whole-change.md` in this folder.

| Finding | Fix | Where |
|---|---|---|
| C1 exclusive transactions unkeyed | `withKeyedTransactions` replaces `db.withExclusiveTransactionAsync`: new connection via `QueueDbFiles.openNewConnection` (expo-sqlite `openDatabaseAsync(name, { useNewConnection: true })`), `PRAGMA key` first, then BEGIN / task / COMMIT, ROLLBACK on error, close in finally | apps/mobile/src/queue/queue-db-encryption.ts, queue-db-files-native.ts, jest.setup.ts mock, test-support/fake-queue-db-files.ts |
| M1 export throws → every launch fails | `exportVerified` errors → treated as unverified: partial export removed, plain DB opened (`left-unencrypted`); the swap after a verified export is NOT caught (crash recovery handles it) | queue-db-encryption.ts `encryptPlainDb` |
| M2 / ERR-1 any read error → quarantine | only SQLITE_NOTADB ("file is not a database") counts as wrong key; other errors close and rethrow | queue-db-encryption.ts `canRead` |
| M3 / ARCH-1 cold-start restore with null owner | `restoreClient` awaits `ownerReady()` (session store leaves `hydrating`) | apps/mobile/src/query/query-cache-persister.ts, query-client.ts |
| M4 / PERF-1 / ERR-3 no throttle, unhandled rejections | trailing throttle (1 s, latest state wins), write errors → `warn` with error name only | query-cache-persister.ts |
| M5 / SEC-1 cross-user cache | `clearCacheOnOwnerChange`: token subject changes from a user to anything else → `queryClient.clear()` + `persister.cancelPending()`; pending write records its owner and is dropped if the owner changed; `removeClient` cancels the pending write and waits for an in-flight one before deleting | query/clear-cache-on-owner-change.ts, query-cache-persister.ts, query-client.ts |
| ARCH-2 VAD default on, uncalibrated | VAD now opt-in (`EXPO_PUBLIC_STT_VAD=on`) | apps/mobile/src/recording/server-stream-stt-native.ts |
| M6 / SEC-2 throttle per route | `@ThrottleBucket('qa-ask')` on the four ask handlers; `UserThrottlerGuard.generateKey` uses the bucket | apps/api/src/common/throttler/user-throttler.guard.ts, qa/qa.controller.ts |
| SEC-3 raw newline restored into JSON | spoken-number joiner no longer matches line breaks | apps/api/src/ai/pii/spoken-number-normalizer.ts |
| SEC-4 PII false positive / misses | bare `84` phone prefix only unseparated; `(+84)` accepted; account cue may be followed by up to 3 words; account digits may be space-grouped | apps/api/src/ai/pii/pii-detectors.ts |
| M8 / ERR-2 garbled streaming | partial-placeholder hold-back allows 8 hex digits; `AnswerGenerator` bumps the run (→ SSE `reset`) whenever the answer no longer extends what was shown | ai/pii/pii-stream-restore.ts, qa/answer-generator.ts |
| M7 hang-up skips usage | `generateTextStream` records an estimate (~4 chars/token) when the stream fails after text was generated | apps/api/src/ai/gemini.client.ts |
| Low: SSE errors swallowed | logs the error name | apps/api/src/qa/qa-sse-response.ts |

Deferred (not fixed): M9 idle Live sessions hold slots without billing (one stream per user + global cap exist); no timeout/abort on the mobile Q&A stream; malformed stored key blocks the queue; `left-unencrypted` not surfaced to the user; replayed audio on rotation/recovery not metered; TEST-1 real SQLCipher/WAL behaviour only verifiable on a device. Rejected: PII secret derived from JWT secret (deliberate, labelled HMAC derivation, documented).
