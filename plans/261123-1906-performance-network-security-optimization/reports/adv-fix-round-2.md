# Adversarial re-review, fix round 2

Scope: pii-detectors.ts, spoken-number-normalizer.ts, query-cache-persister.ts, clear-cache-on-owner-change.ts, queue-db-encryption.ts. F8 deferred, not reviewed.

## Findings

### G1 MEDIUM - spaced 12-digit number starting with 0 is never redacted, even with an account cue
LOCATION: apps/api/src/ai/pii/pii-detectors.ts:30 (ID), :36 (ACCOUNT), :64-66 (classifyDigits), :84-87 (detectPii kind filter)
ATTACK: Transcript "số tài khoản 0123 4567 8901" or a citizen ID spoken/typed as "079 203 004 567" or "0792 0300 4567".
- ID is contiguous only, so it does not match.
- The ACCOUNT pattern (4-4-4) does match, but `classifyDigits` checks `^0\d{11}$` before the cue test and returns kind ID. `detectPii` keeps a match only when `found.kind === kind` (ACCOUNT), so the span is dropped.
- CARD needs 13 or more digits.
- The spoken-run path skips an all-digit run (words === 0).
IMPACT: Real CCCD and 12-digit bank accounts (Sacombank and others, often leading 0) reach Gemini in clear. This is the F-round "ID spaced" false negative, now with a hard drop even when the cue is present.
FIX: Let ID accept grouped forms (`0\d{2}(?:[ .-]?\d{3}){3}` and 4-4-4). An amount never starts with 0, so this adds no false positives. Also make the kind check order-independent: when a pattern's match classifies as another kind, keep it under that kind (or drop the equality filter and rely on `withoutOverlaps`).

### G2 MEDIUM - ACCOUNT_CUE misses common phrasings, and accounts with dot or dash grouping or 16-19 digits
LOCATION: apps/api/src/ai/pii/pii-detectors.ts:36-38, :68
ATTACK:
- "tài khoản số 0123456789": "số" is not an allowed filler.
- "tài khoản ngân hàng Vietcombank 0123456789", "STK Vietcombank ...", "tài khoản của tôi số ...".
- "1903.4567.8901" or "1903-4567-8901": the ACCOUNT pattern allows spaces only.
- 16-19 digit accounts or wallets that fail Luhn: `digits.length <= 15` caps ACCOUNT, and CARD requires Luhn.
IMPACT: Account numbers announced in ordinary Vietnamese leak. Round 2 tightened the filler list to cut false positives, and "số" and bank names are the most common words between the cue and the number.
FIX: Add `số|no|number` and a bounded `(?:[\p{L}]+\s+){0,3}` window or a bank-name list. Allow `[ .-]` between 4-groups. Raise the account cap to 19 when a cue is present. A cue plus any 8-19 digit run is already a strong signal.

### G3 LOW-MEDIUM - removeClient's unscoped DELETE can erase the new user's first write
LOCATION: apps/mobile/src/query/query-cache-persister.ts:104-109 and clear-cache-on-owner-change.ts:25-26
ATTACK: A->B switch. `removeClient` does `cancelPending()`, then `await writing`, then `await openDb()`, then `DELETE FROM query_cache` (no owner filter). The DELETE is not part of the `writing` chain. If `openDb()` is slow (cold start, first open, encryption swap, keychain), B's 1000 ms throttle timer fires, `write()` INSERTs B's row, and the late DELETE then removes it. The same race applies to the A->null->B sequence, because the null->B step skips clearing.
IMPACT: B loses the offline cache for the session until the next write. The data is only a cache, so the loss is silent but not harmful. In the normal case (db already open) the window is a few microtasks plus one native call that is dispatched before the INSERT, so ordering holds. No deadlock: `write()` never awaits `removeClient`, so there is no cycle.
FIX: Run the DELETE through the same chain (`writing = writing.then(del)`) and scope it (`WHERE owner_id <> currentOwner()`, or the departing owner id captured at call time).

### G4 LOW - a rejected `writing` chain permanently disables writes and sign-out deletion
LOCATION: apps/mobile/src/query/query-cache-persister.ts:73, :105
ATTACK: If `write()` ever rejects (only `deps.currentOwner()` or `deps.warn` can throw outside the try), `writing` stays rejected. Every later `writing.then(write)` is skipped, and `removeClient`'s `await writing` throws before the DELETE.
IMPACT: The cache stops persisting, and sign-out leaves the previous user's cache on disk. The window is narrow.
FIX: `writing = writing.then(write).catch(() => undefined)`, and in `removeClient` use `await writing.catch(() => undefined)`.

### G5 MEDIUM-LOW - swallowed `closeAsync` can hide a failed ROLLBACK that leaves the write lock held
LOCATION: apps/mobile/src/queue/queue-db-encryption.ts:72-80
ATTACK: The task throws, ROLLBACK also fails (swallowed), and `closeAsync()` then fails (now swallowed). The connection leaks with an open write transaction.
IMPACT: Every later write on the main connection waits BUSY_TIMEOUT_MS (5 s) and then fails with SQLITE_BUSY, with nothing logged. The queue stays wedged until the app restarts. A failed close after a successful COMMIT is safe to swallow, which is what the comment justifies.
FIX: Swallow the close error only when COMMIT succeeded. When ROLLBACK or close failed, log the failure and keep a handle to retry the close, or mark the queue DB unhealthy so the next open rebuilds the connection.

### G6 LOW - busy_timeout is not set on the `left-unencrypted` path
LOCATION: apps/mobile/src/queue/queue-db-encryption.ts:129-132 (`return { db: await files.open(...), notice: 'left-unencrypted' }`), :53-56
ATTACK: Confirmed: that branch returns before `applyKey`, so no busy_timeout. `withKeyedTransactions` is also not applied, so expo's native exclusive-transaction connection has no timeout either. Concurrent main-connection and transaction writes fail with SQLITE_BUSY immediately, as before round 2.
IMPACT: Dropped enqueue or transaction writes on devices where encryption failed. That is the same population that is already degraded.
FIX: Run `PRAGMA busy_timeout` on the plain connection too (split it out of `applyKey`). Wrap exclusive transactions on that path as well, or set the pragma through expo's connection options.

### G7 LOW - spoken-run JOINER lets "." and "," merge across sentences
LOCATION: apps/api/src/ai/pii/spoken-number-normalizer.ts:26
ATTACK: Digit words separated by ". " or ", " join into one run. "... hai ba. Bốn năm sáu bảy tám chín" becomes one 9+ digit run. "ba" and "năm" are ordinary words (father/year), so a sentence boundary can glue unrelated words (for example "2024-11-23 one" gives 9 digits).
IMPACT: Rarely a false positive, and only when the run also classifies as PHONE or ID, or follows a cue. Newline exclusion works as intended.
FIX: Allow `.` only between two digit tokens, or cap the joiner at one punctuation mark plus spaces and break at sentence-final `.` followed by a capital letter.

## Checked, no finding
- ReDoS in ACCOUNT_CUE: the `before` text is capped at 60 characters. The `(?:\s+(?:...))*` group needs a word after each `\s+`, and the alternatives do not overlap, so backtracking is bounded. The adjacent `\s*` pair is at most quadratic over 60 characters.
- restoreClient: the owner recheck after the read is correct. It never throws, so TanStack will not call `removeClient` on a failed restore. A corrupt row stays until the next upsert, which is harmless.
- Contiguous ID FP: a 12-digit number starting with 0 and no cue is labelled ID. It is redacted anyway.
- busy_timeout PRAGMA on the keyed connection runs after `PRAGMA key`, in the right order. Transactions start with a write statement, so the BUSY_SNAPSHOT upgrade problem does not apply.

Critical: none. Medium: G1, G2 (G5 medium-low).

**Status:** DONE
**Summary:** No Critical findings. Medium findings are G1 (spaced 12-digit ID or account starting with 0 is dropped by the kind filter), G2 (cue and format gaps), and G5 (swallowed close can hide a failed ROLLBACK). G3, G4, G6 and G7 are low.
**Report:** /Users/tgiap.dev/devs/meetio/plans/261123-1906-performance-network-security-optimization/reports/adv-fix-round-2.md
