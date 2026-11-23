# Adversarial re-review: fix round 1

Scope: the fixes listed in `review-fix-round-1.md`, read against the current working tree. Findings only.
Probes were run against the real detectors (temporary jest spec, since deleted). The output is quoted where it matters.

Verdict by fix: C1 closes its finding (the key is applied on the transaction connection; BEGIN is deferred exactly as in stock expo-sqlite; nothing nests; every write path calls the wrapped `db.withExclusiveTransactionAsync`: segment-queue.ts:29, local-meetings.ts:109, lifecycle-ops.ts:30). M1, M2, M4, M6 and M8 close their findings. **SEC-4, SEC-3, M3/M5 and M7 leave gaps or introduce new ones**, listed below.

---

## F1. SEC-4 fix adds ACCOUNT false positives on money amounts, the same class of bug it was meant to remove
- SEVERITY: Medium
- CATEGORY: Data correctness (PII false positive)
- LOCATION: apps/api/src/ai/pii/pii-detectors.ts:29 (`ACCOUNT` now allows space groups) together with :31 (`ACCOUNT_CUE` allows up to 3 words before the number)
- ATTACK: Normal finance talk. Probe output:
  - `"tài khoản của tôi có 15 000 000 đồng"` → `ACCOUNT "15 000 000"`
  - `"tài khoản còn lại 20 000 000 nhé"` → `ACCOUNT "20 000 000"`
  - `"account balance is 12 345 678 today"` → `ACCOUNT "12 345 678"`

  Vietnamese writes amounts in space-separated thousands. Any amount of 8 or more digits within 3 words of "tài khoản/stk/account" now counts as an account number.
- IMPACT: Gemini sees `[ACCOUNT_…]` in place of the balance, so summaries, actions and Q&A about money are wrong or say "not found". Restore puts the text back but cannot fix the model's reasoning. This is the same harm the original SEC-4 false positive (`84.900.000.000`) caused.
- FIX: Accept a space-grouped run only when the groups look like an account number, for example a first group of 3–4 digits and no group of exactly `000`. Or reject a run followed by an amount word (`đồng|vnd|triệu|tỷ|nghìn|k`) or preceded by `có|còn|dư|số dư|balance`. Add the three probes above as RED tests.

## F2. ACCOUNT/ID patterns absorb a trailing number, so the redacted value and its normalized key are wrong
- SEVERITY: Low
- CATEGORY: Data correctness
- LOCATION: apps/api/src/ai/pii/pii-detectors.ts:29 (` ?\d` repeats greedily across a single space), :26 (same for ID with `[ .-]?`)
- ATTACK: Probes:
  - `"stk 12345678 9 giờ gặp"` → `ACCOUNT "12345678 9"`, normalized `123456789`
  - `"số tài khoản 0123456789 10 triệu"` → classified as `ID "0123456789 10"`, normalized `012345678910`
- IMPACT: The quantity that follows ("9 giờ", "10 triệu") is hidden from the model. The same account number gets a different placeholder each time it is mentioned with a different neighbour, so the model can no longer tell that two mentions are the same account. An account number is also mislabelled as a citizen ID.
- FIX: Inside a space-grouped run, require every group after the first to have ≥3 digits. In the ID pattern, allow a separator only at the usual 3/3/3/3 or 4/4/4 positions.

## F3. SEC-3 is only partly closed: the spoken-number joiner still allows TAB, which breaks JSON the same way
- SEVERITY: Low
- CATEGORY: Failure (output corruption)
- LOCATION: apps/api/src/ai/pii/spoken-number-normalizer.ts:24 (`JOINER = /^[ \t,.-]*$/`)
- ATTACK: Probe: `findSpokenDigitRuns('số không\tchín một hai ba bốn năm sáu bảy tám')` → one run whose span includes the raw `\t`. `restore` writes that span verbatim into the model's JSON output, and `JSON.parse` rejects a raw tab inside a string ("Bad control character"), the same failure as with `\n`.
- IMPACT: Summarize, actions and Q&A fail to parse. Q&A uses up its 3 attempts and returns 503. This needs a tab in transcript text (rare from STT, possible from imported or pasted text).
- FIX: Remove `\t` from the joiner, or better, fix it at the root: in JSON mode, restore with `JSON.stringify(value).slice(1, -1)`. That covers any control character, quote or backslash a future detector might capture.

## F4. M3/M5: a restore that resolves after the owner changed hydrates the previous user's cache, which can then be persisted under the next user
- SEVERITY: Medium
- CATEGORY: Security (cross-user data exposure)
- LOCATION: apps/mobile/src/query/query-cache-persister.ts:76-83 (`restoreClient`) and apps/mobile/src/query/clear-cache-on-owner-change.ts:23 (`if (!hadOwner) return`)
- ATTACK: Cold start with user A's stored session. `ownerReady()` resolves to A, then `restoreClient` awaits `openDb()`. On the first launch after the update, that open includes the plain→encrypted export and can be slow. During that wait the session changes. The likely path is a forced sign-out (stored refresh token revoked, the first authenticated call refreshes, refresh fails, `clearTokens`) with no user action. `clearCacheOnOwnerChange` clears an almost-empty cache. Then `restoreClient` returns A's row and `PersistQueryClientProvider` hydrates it into the shared `queryClient`. When B signs in, the transition is null→B, so `hadOwner` is false and nothing is cleared: B's session starts with A's `meetings` / `meeting` / `segments` / `actions` queries in memory. Once the provider subscribes, the next cache event calls `persistClient` with owner B, which writes A's data into B's row.
- IMPACT: A's meeting list, transcripts and actions are visible to B and stored under B's id on disk. The window is narrow (restore must outlast the sign-out), but the forced sign-out needs no user action, and this is exactly the leak M5/SEC-1 was meant to close.
- FIX: In `restoreClient`, re-check `deps.currentOwner() === owner` after the read and return `undefined` if it changed. Additionally (or instead), make `clearCacheOnOwnerChange` also clear on null→X when X differs from the last non-null owner it saw, so a late hydrate cannot survive into a different user's session.

## F5. M5: a forced sign-out never deletes the stored cache row
- SEVERITY: Low
- CATEGORY: Privacy (data retention)
- LOCATION: apps/mobile/src/query/clear-cache-on-owner-change.ts:24-25; `removeClient` is called only from use-auth-mutations.ts:58 and use-account-mutations.ts:40
- ATTACK: The user loses the phone and revokes sessions from another device, or the refresh token expires. The app's refresh fails and tokens are cleared through the store. The in-memory cache is cleared, but `query_cache` keeps A's row (meetings, transcripts) on disk with no time limit: `maxAgeMs` is checked only at restore, and nothing prunes the row.
- IMPACT: This contradicts the persister's contract ("nothing is kept while nobody is signed in"). Meeting content stays on a device whose session the owner revoked. It is encrypted, but with a key that sits on the same device.
- FIX: When the owner goes from a user to null, also delete that owner's row (call `removeClient` after `cancelPending`, or delete `WHERE owner_id = ?` for the previous owner). Optionally prune rows older than `maxAgeMs` on open.

## F6. C1 keeps two writers on one database without a busy handler; the new `query_cache` writes widen the contention
- SEVERITY: Medium
- CATEGORY: Failure (concurrency)
- LOCATION: apps/mobile/src/queue/queue-db-encryption.ts:59-77 (transaction connection, deferred `BEGIN`, no `busy_timeout`), apps/mobile/src/query/query-cache-persister.ts:53 (cache write on the main connection), apps/mobile/src/queue/queue-db.ts:100 (the comment claims "a single writer — no database is locked")
- ATTACK: expo-sqlite installs no busy handler (no `busy_timeout` anywhere in expo-sqlite or the app; confirmed by grep). While recording, `enqueueSegment` (second connection) wants the WAL write lock at the same time as a main-connection write: the ack `DELETE` in segment-queue.ts:79, translation-queue writes, or the persister's `INSERT` of a cache body up to 50 MB. A multi-MB SQLCipher write holds the lock long enough that the transaction's first `UPDATE` fails at once with SQLITE_BUSY. Two `withExclusiveTransactionAsync` calls in flight (`recordOp` together with `enqueueSegment`) collide the same way.
- IMPACT: `enqueueSegment` throws and the segment stays in RAM (`recording-session.ts` drain: "save problem" banner) until the next segment retries it; it is lost if the app dies in between. `recordOp` (pause/end) or `deleteLocalMeeting` can fail outright. The stock expo-sqlite transaction already had this race, so it is not new, but this change set adds the large `query_cache` writes on the main connection, and the comment claims the problem away.
- FIX: Run `PRAGMA busy_timeout = 5000` on both the main connection and every transaction connection, right after `PRAGMA key`. Consider `BEGIN IMMEDIATE` so contention shows up at BEGIN rather than mid-task. Correct the queue-db.ts comment.

## F7. C1: an error from `closeAsync` after a successful COMMIT is reported as a failed transaction, which leads to a duplicate enqueue
- SEVERITY: Low
- CATEGORY: Data correctness
- LOCATION: apps/mobile/src/queue/queue-db-encryption.ts:72-74
- ATTACK: The task and COMMIT succeed, but `txn.closeAsync()` throws (native close returns an error, or the resource is already closed). The `finally` rethrows, and `enqueueSegment` rejects even though the row and the incremented `last_seq` are committed. `recording-session` keeps the segment in `unsaved` and enqueues it again with the next seq. The same thing happens when `closeAsync` fails after a task error: the close error replaces the real one.
- IMPACT: A duplicated transcript line is uploaded under a new seq. This is rare and matches stock behaviour, but the custom wrapper could avoid it cheaply.
- FIX: Catch and log the `closeAsync` error in the `finally` instead of propagating it. The transaction result has already been decided by then.

## F8. M7: usage from a runner retry is still unbilled, and an abort before the first chunk bills nothing
- SEVERITY: Low
- CATEGORY: Security (budget accounting)
- LOCATION: apps/api/src/ai/gemini.client.ts:86-99
- ATTACK:
  - (a) Mid-stream 5xx or network error with no status: `GeminiCallRunner.attempt` retries the callback and `raw = ''` throws away attempt 1's text. On success, only the final attempt's usage is recorded. If the client hangs up after attempt 2 has started but before its first chunk, `raw` is empty and the catch records nothing, even though attempt 1's text was streamed and read. This was named in the original M7 and is not covered by the fix.
  - (b) Hanging up before the first chunk (the prompt, with up to ~all context passages, has already been sent) records nothing. Gemini still charges the prompt tokens. At 30 asks/hour/user this is unbudgeted input spend.
  - (c) The estimate ignores `systemInstruction` and assumes ~4 chars/token. Vietnamese text tokenizes denser than that, so the estimate runs low.
- IMPACT: Small budget leakage. No double billing: the catch wraps the whole `runner.run`, so it runs once, after the runner has given up, and the success path records once.
- FIX: Accumulate an estimate per attempt (add `raw.length` to a running total before resetting `raw` in the callback) and record the total in the catch. Count the prompt (contents + system instruction) whenever any attempt reached Gemini, even if no text came back.

## F9. M2/M3: a transient open failure during restore makes TanStack delete every user's offline cache
- SEVERITY: Low
- CATEGORY: Failure (data loss, cache only)
- LOCATION: apps/mobile/src/query/query-cache-persister.ts:79 and :85-90; @tanstack/query-persist-client-core `persistQueryClientRestore` (calls `removeClient()` when restore throws, is expired or busted)
- ATTACK: M2 now rethrows non-NOTADB errors (busy, I/O, a keychain that is not ready before first unlock) out of `openQueueDb`. `restoreClient` throws, TanStack calls `removeClient`, which calls `openDb()` again, and since `opening` is not cached on failure, the second open can succeed. Its `DELETE FROM query_cache` (no owner filter) then wipes every stored cache.
- IMPACT: The offline library is lost after a passing hiccup. No privacy impact.
- FIX: Have `restoreClient` catch errors from `openDb` and the read and return `undefined`, so that only a corrupt body takes TanStack's discard path. Scope `removeClient` to the current owner when it is called from that path.

---

Checked with no finding: M1 (unverified export → plain DB kept; swap failures not swallowed; `recoverInterruptedSwap` covers every prefix, and `move` deletes stale target companions); the NOTADB regex (both platforms raise `"Error code 26: file is not a database"` from `convertSqlLiteErrorToString`); M4 throttle and cancel ordering (the timer chains onto `writing`; `cancelPending` empties `pending` so a queued write no-ops; `removeClient` awaits the in-flight write and logout clears tokens first, so no later write is accepted); a token refresh with the same `sub` makes no change; M6 bucket key `bucket:qa-ask:default:user:<id>` keeps per-user separation, the throttler's `commonOptions.generateKey` is bound to the subclass, no module-level `generateKey` overrides it, the 429 envelope is unchanged and only the four ask handlers share the bucket; the new regexes have no ReDoS risk (bounded quantifiers; the cue is tested on ≤60 chars); M8 run counter (resets only on a runner retry or a new attempt, at most `retries` + 3 times; the extractor and the 8-hex hold-back are monotonic, so no reset storm and no skipped text); `left-unencrypted` uses stock transactions on the plain DB, which is correct.
