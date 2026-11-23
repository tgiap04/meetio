# Adversarial review: whole change (base 851ada3 to working tree)

Scope: review-diff.patch plus the untracked files in review-untracked-files.txt. This review was read-only. Line numbers refer to the current working tree.

Summary: 1 Critical, 9 Medium, 9 Low.

---

## C1. Every exclusive transaction runs on an unkeyed SQLCipher connection, so the queue cannot write

- SEVERITY: Critical
- CATEGORY: Assumption / Data
- LOCATION: apps/mobile/src/queue/queue-db-encryption.ts:48-50, apps/mobile/src/queue/queue-db.ts:103-116. Callers: apps/mobile/src/queue/segment-queue.ts:29, local-meetings.ts:109, lifecycle-ops.ts:30
- ATTACK: Make a normal recording on a device build after the migration. `PRAGMA key` is only applied to the shared connection that `files.open()` returns. expo-sqlite 57's `withExclusiveTransactionAsync` (node_modules/expo-sqlite/src/SQLiteDatabase.ts:175-192, `Transaction.createAsync` at :787-797) opens a new native connection with `useNewConnection: true`. That connection never receives `PRAGMA key`. Its first read of the encrypted file fails with SQLITE_NOTADB ("file is not a database"), and the transaction rolls back.
- IMPACT: Enqueueing a segment, creating a local meeting and recording lifecycle ops all throw. Finalised segments never reach disk, which breaks the "persist before send" guarantee (US-14/15), and recordings lose their transcript or fail to start. Jest does not catch this: the node:sqlite adapter ignores `PRAGMA key`, and its `withExclusiveTransactionAsync` reuses the same connection.
- FIX: Every connection to the queue file must be keyed. Either stop using `withExclusiveTransactionAsync` on the encrypted DB (use `withTransactionAsync` or explicit `BEGIN IMMEDIATE`/`COMMIT` on the single keyed connection behind a JS-side mutex), or wrap the handle so a transaction connection gets `PRAGMA key` before `BEGIN`. Add an on-device or integration check that runs an exclusive transaction against a real SQLCipher build.

---

## M1. An exception during the plain-to-encrypted export leaves the queue unopenable on every launch

- SEVERITY: Medium
- CATEGORY: Failure
- LOCATION: apps/mobile/src/queue/queue-db-encryption.ts:78-106 and :112-115
- ATTACK: Any throw from `ATTACH ... KEY`, `sqlcipher_export` or `DETACH` escapes `encryptPlainDb` instead of returning `false`. Examples: SQLITE_FULL when the phone is low on disk (the export needs space equal to the DB size, and the offline backlog can be large), a native build without SQLCipher, or a busy lock. The `left-unencrypted` fallback only covers a row-count mismatch. `openQueueDb` rejects and resets `opening`, and every caller fails again in the same way.
- IMPACT: Recording, recovery, sync and the offline cache all fail. The plain DB is still perfectly readable but is never used. The data is not lost, but the app cannot record until the user frees space. If `DETACH` throws inside the `finally`, its error also hides the real one.
- FIX: Catch errors from the export phase, remove the half-written `encrypting` file, and return `false` so the run falls back to the plain DB with the `left-unencrypted` notice. Guard `DETACH` so it cannot replace the original error. Log the error type (never the path or key).

## M2. Any read error on open is treated as "wrong key": the whole queue is moved aside and never retried

- SEVERITY: Medium
- CATEGORY: Data / Assumption
- LOCATION: apps/mobile/src/queue/queue-db-encryption.ts:53-60, :119-125
- ATTACK: `canRead` swallows every error: SQLITE_BUSY/LOCKED, SQLITE_IOERR, SQLITE_NOMEM, an iOS data-protection read failure, or a transient error. Any of these causes the DB to be renamed `meetio-queue.unreadable-<ts>.db` and a fresh empty DB to start. Nothing ever reads, retries or cleans up the set-aside file.
- IMPACT: Unsynced transcript segments and local meetings silently disappear after a one-off error. Set-aside files pile up on disk forever. The only signal is a banner that is read once during render (see L6).
- FIX: Move the file aside only for SQLITE_NOTADB (or "file is not a database"). For any other error, rethrow so the open is retried. Keep a bounded number of `unreadable-*` files and try the current key against them on later launches. Log the error code.

## M3. Offline cache restore always runs before the session is hydrated, so it never restores anything

- SEVERITY: Medium
- CATEGORY: Assumption / Race
- LOCATION: apps/mobile/src/query/query-cache-persister.ts:42-48, apps/mobile/src/query/query-client.ts:29-35, apps/mobile/app/_layout.tsx:43-46
- ATTACK: On every cold start, `PersistQueryClientProvider` restores in its mount effect. That effect runs before RootLayout's `useHydrateSession` effect, and `readTokens()` is async anyway. `currentOwner()` reads `accessToken === null`, so `restoreClient` returns `undefined`. The provider then subscribes, and the first cache events after login overwrite the stored row with the near-empty in-memory cache.
- IMPACT: The "library, meeting and transcript open without network" feature never works on a cold start, which is exactly the offline case. It still pays the full persistence cost (M4).
- FIX: Mount the persisting provider (or call `persistQueryClientRestore`) only once `authStatus` has left `hydrating` and an owner is known, and restore again when the owner changes. Add a test that hydrates the session asynchronously after mount.

## M4. The custom persister has no throttle: every cache event serialises the whole cache (up to 50 MB) on the JS thread

- SEVERITY: Medium
- CATEGORY: Failure (resource exhaustion)
- LOCATION: apps/mobile/src/query/query-cache-persister.ts:30-40, apps/mobile/src/query/query-client.ts:23 (gcTime 7 days), :33 (maxBytes 50 MB)
- ATTACK: `persistQueryClientSubscribe` calls `persistClient` on every query or mutation cache `added`/`removed`/`updated` event. Throttling lives only inside the stock async/sync storage persisters, which this code does not use. A single fetch emits several `updated` events. With gcTime raised to 7 days, the cache keeps every meeting's segments ever opened. Each event runs `dehydrate` + `JSON.stringify` of the whole cache plus a SQLite UPSERT of a string up to 50 MB, all on the same connection the recorder uses.
- IMPACT: JS-thread stalls and dropped frames while recording (which the waveform and FlashList work was meant to fix), memory spikes from many 10-50 MB strings, battery drain, and contention with queue writes. The size check counts UTF-16 code units, not bytes.
- FIX: Throttle or debounce persistence (about 1 s, trailing), skip a write when the dehydrated content has not changed, persist on AppState background, and use a much smaller size cap. Consider a lower gcTime for the large `segments` queries.

## M5. Query cache not cleared after a failed refresh, now written to disk under the next user's id

- SEVERITY: Medium
- CATEGORY: Security (personal-data exposure)
- LOCATION: apps/mobile/src/api/axios-client.ts:125-127 (existing; this change makes it exploitable), apps/mobile/src/query/query-cache-persister.ts:30-39, apps/mobile/src/query/query-client.ts:23
- ATTACK: User A's refresh token expires or is revoked. The axios interceptor clears the tokens but not `queryClient`. User B signs in on the same phone. The in-memory cache still holds A's `meetings`/`meeting`/`segments` queries, now kept for 7 days instead of 5 minutes. The next cache event calls `persistClient` with `currentOwner()` = B, which stores A's transcripts in B's `query_cache` row. B also sees A's library list as cached data before the refetch, or indefinitely when offline.
- IMPACT: Cross-account disclosure of meeting titles and transcripts on shared devices, and the leak survives restarts once M3 is fixed.
- FIX: When the owner changes (refresh failure, login with a different `sub`), clear `queryClient` and call `removeClient`. Tag the persisted body with its owner and refuse to persist when the dehydrated state was fetched under a different owner. A simpler option: call `queryClient.clear()` in the refresh-failure path and before `setTokens` on login.

## M6. Each streaming endpoint has its own throttle bucket, which multiplies the documented "30/hour across endpoints" limit

- SEVERITY: Medium
- CATEGORY: Security (cost abuse)
- LOCATION: apps/api/src/qa/qa.controller.ts:34-35, :68-69 (with :27, :62)
- ATTACK: @nestjs/throttler's default key is `<Class>-<handler>-<throttlerName>-<tracker>`, so each decorated handler counts separately. A user can now call `askMeeting`, `askMeetingStream`, `askGlobal` and `askGlobalStream` 30 times an hour each, which is 120 Gemini answer calls per hour instead of 30.
- IMPACT: Four times the model cost per account, and the documented NFR is not met. The existing two-handler split was already double the intended limit.
- FIX: Override `generateKey` in `UserThrottlerGuard` (or use a named throttler with a shared key) so all ask routes share one per-user bucket. Add an e2e test that mixes the plain and stream routes.

## M7. Disconnecting mid-stream skips usage recording even though Gemini consumed the tokens

- SEVERITY: Medium
- CATEGORY: Security (budget bypass)
- LOCATION: apps/api/src/ai/gemini.client.ts:79-101, apps/api/src/qa/qa-sse-response.ts:30-33
- ATTACK: Read the `delta` events until the answer looks complete, then close the connection before `done`. `hangUp` aborts the signal and the `for await` throws, so `this.record(...)` never runs. Usage is recorded only after a fully successful stream. The same happens when a mid-stream failure is retried inside `runner.run`: the failed partial attempt's tokens are never recorded.
- IMPACT: The monthly budget (`assertWithinBudget`) can be bypassed. The user receives most or all of the answer while consuming no budget. Only the per-route throttle limits this.
- FIX: Record usage in a `finally` using the last `usageMetadata` seen. When none arrived, estimate from the prompt token count plus streamed characters. Also record usage for attempts that failed or were retried.

## M8. A runner retry or a delayed placeholder restore breaks the "each text extends the previous one" contract, garbling the streamed answer

- SEVERITY: Medium
- CATEGORY: Data
- LOCATION: apps/api/src/ai/gemini.client.ts:85-92, apps/api/src/ai/pii/pii-stream-restore.ts:4, apps/api/src/qa/answer-generator.ts:83-86, apps/api/src/qa/qa-sse-response.ts:43-51
- ATTACK: There are two ways to trigger this.
  - (a) A network or 5xx error mid-stream makes `GeminiCallRunner.attempt` retry the callback. `raw` is reset and a new, different reply streams. `answer-generator` emits only when the new text is longer than `shown`, and `streamAnswer` then sends `answerSoFar.slice(sent)` from the new text. No RESET is sent because `attempt` did not change.
  - (b) `PARTIAL_PLACEHOLDER` allows only `{0,7}` hex digits. A chunk boundary right before `]` therefore shows `[PHONE_ABCD1234`, and the next chunk replaces it with the restored value (a different length). The new text is no longer a prefix extension of the old one.
- IMPACT: The client shows corrupted text: old prefix plus a tail from a different offset, and in case (b) a visible placeholder. `done` replaces it at the end, but an aborted or failed stream leaves the garbled text in front of the user. Case (a) also loses usage (M7).
- FIX: Have `streamAnswer` check that `answerSoFar.startsWith(previous)` and send RESET plus the full text otherwise. Signal runner-level retries to `onText` (for example an attempt counter, or by not retrying once any chunk was delivered). Change the partial regex to `{0,8}` hex so a placeholder missing only its `]` is also held back.

## M9. VAD silence costs nothing and frees no Gemini Live slot, so idle streams can hold capacity at zero budget cost

- SEVERITY: Medium
- CATEGORY: Failure (resource exhaustion)
- LOCATION: apps/api/src/stt/stt-live-usage-meter.ts:42-45, :66-70, apps/api/src/stt/stt-stream.ts:117-125, apps/api/src/stt/stt-stream.service.ts:60
- ATTACK: Before this change, Live usage was billed by wall-clock time, so a held stream used up the budget and was eventually refused. Now only forwarded bytes are billed. A client (or a script with N free accounts) can `stt_start`, send nothing or send `stt_idle`, and keep a Live session plus one of the global `slots` until the token expires, then reconnect. There is no inactivity timeout, so each held slot costs 0 tokens.
- IMPACT: The global Live slot limit and Gemini's concurrent-session quota can be exhausted, refusing real users' recordings, while the budget check never fires.
- FIX: Add a server-side inactivity limit (close or recycle the Live leg after X minutes without audio) and/or a small time-based floor charge per open minute. Count idle time against a per-user cap.

---

## L1. Restored PII is written raw into JSON text before JSON.parse

- SEVERITY: Low
- CATEGORY: Data
- LOCATION: apps/api/src/ai/gemini.client.ts:66, :94; apps/api/src/ai/pii/spoken-number-normalizer.ts:24
- ATTACK: `JOINER` allows any `\s`, so a spoken-number run that spans a newline or tab has an original value containing a control character. When the model copies its placeholder into a structured-output response (summary, graph extraction, QA answer), `restore` splices the raw newline into a JSON string literal.
- IMPACT: `JSON.parse` fails ("Bad control character"). The call is treated as malformed and retried or skipped: the summary or answer fails, or chunks are skipped in extraction.
- FIX: For JSON responses, parse first and then restore inside string values, or JSON-escape the replacement (`JSON.stringify(value).slice(1, -1)`) when restoring JSON text. Limit `JOINER` to horizontal spaces.

## L2. Common PII formats slip past the detectors

- SEVERITY: Low
- CATEGORY: Security
- LOCATION: apps/api/src/ai/pii/pii-detectors.ts:19-27, apps/api/src/ai/pii/spoken-number-normalizer.ts:7-24
- ATTACK: Examples that are not caught:
  - Phones written `(+84) 912 345 678`, `+84 (0)912…`, or with double spaces.
  - Account numbers with spaces after the cue (`stk 1903 5678 9012`): `ACCOUNT` requires contiguous digits, and spoken runs need at least one word.
  - Full-width or other Unicode digits (`\d` without `u` is ASCII only).
  - Spoken e-mails (`a còng gmail chấm com`).
  - Grouped spoken numbers (`không chín mươi một…`, `linh`, `double five`).
- IMPACT: That personal data reaches Gemini despite the redaction claim in the docs.
- FIX: Normalise Unicode digits (NFKC) before detection. Allow `()` and repeated separators in `PHONE`, and spaced groups after the account cue. Add a spoken-email rule. Document the residual gaps.

## L3. The placeholder secret is derived from JWT_ACCESS_SECRET by default

- SEVERITY: Low
- CATEGORY: Assumption / Observability
- LOCATION: apps/api/src/ai/pii/pii-redactor-from-config.ts:13-17
- ATTACK: An operator rotates `JWT_ACCESS_SECRET` (a routine incident response) in a deployment where `PII_TOKEN_SECRET` is unset.
- IMPACT: Every placeholder changes. Stored embeddings no longer match query placeholders, so PII-based retrieval silently degrades until someone thinks to reindex. Nothing logs it.
- FIX: Require `PII_TOKEN_SECRET` in production (fail at boot), or log a warning when it is derived. Store a fingerprint of the secret with the embeddings so a mismatch is detected.

## L4. Server SSE path swallows internal errors and logs streams as 200

- SEVERITY: Low
- CATEGORY: Observability
- LOCATION: apps/api/src/qa/qa-sse-response.ts:54-56
- ATTACK: A DB error while storing the answer, or any non-HTTP error after the headers are sent.
- IMPACT: `errorPayload` maps the error to INTERNAL_ERROR for the client, but nothing logs it, because the global `ApiExceptionFilter` never sees it. `RequestLoggingInterceptor` records status 200. Production failures on the stream routes become invisible.
- FIX: Log the error type and request id in the catch (never its message, per NFR-04), and add a stream outcome field (done, error code or aborted) to the request log.

## L5. Mobile stream has no abort or timeout, and late text can reach a new turn

- SEVERITY: Low
- CATEGORY: Failure / Race
- LOCATION: apps/mobile/src/api/qa.ts:66-73 (no signal passed), apps/mobile/src/api/qa-stream.ts:74-85, apps/mobile/src/hooks/use-qa-thread.ts:81-82
- ATTACK: A proxy keeps the connection open without sending events, or the user leaves the screen. `reader.read()` waits forever, and the turn stays in `sending`. Asking the same question twice: the `p.question === questionText` guard does not tell the two turns apart. The first 401 response body is never consumed or cancelled.
- IMPACT: Turns hang until the app restarts, and text from the old stream can briefly appear on the new turn.
- FIX: Pass an AbortSignal from the hook (abort on unmount or a new ask) and add an idle timeout between events. Identify turns by a per-ask id instead of the question text. Cancel the first response body before retrying.

## L6. Queue notices are read once during render, and `left-unencrypted` is never reported

- SEVERITY: Low
- CATEGORY: Observability
- LOCATION: apps/mobile/src/queue/queue-db.ts:94-97, apps/mobile/src/components/home/recording-banners.tsx:49
- ATTACK: The home screen renders before `openQueueDb` resolves, and `getQueueDbNotice()` is a plain module variable with no subscription. A persistent `left-unencrypted` outcome is not logged or shown anywhere.
- IMPACT: The "queue reset" banner can fail to appear, so data loss goes unexplained. A device can stay plaintext forever (now including the offline transcript cache) without anyone knowing.
- FIX: Expose the notice through a store or event the banner subscribes to. Record `left-unencrypted` (by type) in telemetry and retry with backoff.

## L7. A malformed keychain value blocks the queue permanently

- SEVERITY: Low
- CATEGORY: Failure
- LOCATION: apps/mobile/src/queue/queue-db-key.ts:30-32
- ATTACK: A partial write or a value from an older build fails `KEY_PATTERN`.
- IMPACT: Every `openQueueDb` call throws `QueueDbKeyUnavailableError('malformed')` forever, and the user cannot record until they reinstall. This error is distinct from a transient keychain failure but is treated the same way.
- FIX: Treat a malformed key like a missing key that cannot open the existing DB: set the DB aside, write a fresh key, and surface the `reset-unreadable` notice.

## L8. The energy VAD can classify continuous speech as silence and drop words

- SEVERITY: Low
- CATEGORY: Data
- LOCATION: apps/mobile/src/recording/voice-activity-detector.ts:39-60, apps/mobile/src/recording/server-stream-stt-voice-gate.ts:31
- ATTACK: Continuous audio with no dips back to the noise floor (overlapping speakers, a laptop speaker playing a call over music, a reverberant room). The floor rises 3 dB/s, so after about 12/3 = 4 s plus the 800 ms hangover, `speaking` becomes false and the gate drops audio until a quiet window resets the floor. Distant speakers below the -55 dBFS absolute minimum are never sent at all. The comment claims "a false speech only costs bandwidth, never a word", but a false silence costs words.
- IMPACT: Words are missing from server-mode transcripts, with no gap marker (only the uplink's offline drops are counted).
- FIX: Cap how far the floor can rise during a speech run (freeze the floor while speaking, or require a minimum quiet duration before it rises). Lower or adapt `absoluteMinDb`. Report gated time so missing audio is visible.

## L9. Replayed audio on rotation or recovery is sent to Gemini but never metered

- SEVERITY: Low
- CATEGORY: Data (billing)
- LOCATION: apps/api/src/stt/stt-live-session.ts:167-168, :200-201, apps/api/src/stt/stt-stream.ts:117
- ATTACK: Every rotation replays `overlapMs`, and every recovery replays the whole ring (several seconds). `meter.addAudio` counts only frames received from the client.
- IMPACT: Live usage is systematically under-recorded. It is small per rotation but scales with session errors.
- FIX: Meter at the point where audio is sent to the Live leg (including replays), or add the replay length to the meter.
