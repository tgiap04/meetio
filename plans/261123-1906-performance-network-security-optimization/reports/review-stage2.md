# Code Review — pending changes (851ada3..working tree) · level strong / medium

**Verdict:** REWORK — không có P0, nhưng còn 4 lỗi P1: đọc offline không chạy khi mở app nguội, cache có thể lộ sang người dùng khác, persister không throttle, và migration SQLCipher chưa được chứng minh trên SQLCipher thật.
**Score:** 7/10 · **Accepted:** P0 0 · P1 4 · P2 7 · P3 4 · **Rejected:** 1 · **Deferred:** 1
**Scope:** 76 files (75 tracked + 39 untracked), +1363/−545 tracked, +2224 untracked · stages: spec fail (thiếu số đo trên máy và bằng chứng thiết bị) · quality reviewer subagent · adversarial not run (thuộc Stage 3 của skill gọi)

## P0 · Critical — must fix before merge
None.

## P1 · High — fix before merge

### SEC-1 · Security › Data exposure — Cache server của người dùng A hiện ra (và được lưu) dưới tài khoản B sau khi phiên A hết hạn
- **Where:** `apps/mobile/src/api/axios-client.ts:125-128` (also `apps/mobile/src/query/query-client.ts:23`, `apps/mobile/src/query/query-client.ts:31`, `apps/mobile/src/hooks/use-auth-mutations.ts:15-21`)
- **Problem:** Khi refresh token hỏng, interceptor chỉ gọi `clearTokens()`. Nó không gọi `queryClient.clear()` và cũng không gọi `removeClient()`. Đăng nhập (`persistSession`) cũng không xóa cache. Query key không chứa user id (`['meetings']`, `['meeting', id]`, `['segments', …]`). `gcTime` vừa được nâng từ 5 phút lên **7 ngày**.
- **Impact:** B đăng nhập trên cùng máy thì thấy ngay thư viện của A, và dữ liệu đó còn bị ghi vào dòng `query_cache` của B, nằm lại tới 7 ngày (persister lấy owner lúc lưu chứ không lấy owner của dữ liệu). Lỗi này vốn đã có, nhưng trước đây chỉ kéo dài 5 phút; giờ thành 7 ngày và được ghi xuống đĩa. Nó vi phạm thẳng AC Phase 7 "cache không lộ sang người dùng khác".
- **Fix:** Gom việc dọn phiên vào một hàm `endSession()` (xóa token, `queryClient.clear()`, `queryCachePersister.removeClient()`), rồi gọi nó ở logout, delete account **và** nhánh refresh-fail của interceptor. Thêm một phòng vệ: khi `setTokens` đổi sang `sub` khác owner trước đó thì `queryClient.clear()`.
- **Confidence:** confirmed (đọc mã) · **Found by:** quality

### ARCH-1 · Architecture › Correctness — Mở app nguội thì không khôi phục cache offline, còn ghi đè cache đã lưu bằng cache rỗng
- **Where:** `apps/mobile/app/_layout.tsx:44` (also `apps/mobile/src/query/query-cache-persister.ts:42-48`, `apps/mobile/src/query/query-client.ts:31`, `apps/mobile/src/hooks/use-hydrate-session.ts:16`)
- **Problem:** `PersistQueryClientProvider` gọi `restoreClient()` đúng một lần, trong effect lúc mount (`didRestore`). Ở thời điểm đó `useHydrateSession` chưa đọc xong token từ SecureStore (bất đồng bộ; effect của con còn chạy trước effect của cha), nên `currentOwner()` trả về `null` và restore trả `undefined`. Sau đó provider subscribe. Session hydrate xong, các query đầu tiên phát event `added`/`updated`, và `persistClient` ghi `clientState` chỉ gồm các query `success` (offline thì rỗng) vào dòng của owner. Cache cũ bị xóa.
- **Impact:** AC "Thư viện mở được khi tắt mạng" hỏng đúng ở kịch bản chính: mở app khi không có mạng. Nó chỉ chạy khi app còn trong RAM (nhờ gcTime). Test persister gọi `restoreClient` trực tiếp, đã có owner sẵn, nên không bắt được lỗi này. Còn `root-layout-boot-gate.test.tsx:58` thì mock luôn provider.
- **Fix:** Chỉ mount `PersistQueryClientProvider` (hoặc gọi `persistQueryClientRestore` thủ công) sau khi `authStatus !== 'hydrating'`, và restore lại khi owner đổi. Ví dụ: tách `QueryClientProvider` ngoài cùng, rồi chạy `persistQueryClient({ queryClient, ...queryPersistOptions })` trong effect phụ thuộc `ownerId`, unsubscribe khi owner đổi. Thêm test tích hợp: render layout với SecureStore trả token sau một tick, có cache đã lưu, kỳ vọng query `['meetings']` được hydrate và dòng DB không bị ghi đè.
- **Confidence:** confirmed (đọc mã nguồn `PersistQueryClientProvider.tsx` + `persist.ts` đã cài) · **Found by:** quality

### PERF-1 · Performance › Hot path — Mỗi cache event là một lần dehydrate + `JSON.stringify` toàn bộ cache (tới 50 MB) + một lần ghi SQLite
- **Where:** `apps/mobile/src/query/query-cache-persister.ts:30-40` (also `apps/mobile/src/query/query-client.ts:37-43`)
- **Problem:** `persistQueryClientSubscribe` gọi `persistQueryClientSave` ở **mọi** event `added/removed/updated` của query cache và mutation cache, không throttle. Throttle (mặc định 1 s) nằm trong `createAsync/SyncStoragePersister`, mà persister tự viết này không có. Một lần fetch phát vài event `updated` (fetch → success), một infinite transcript 3600 đoạn nằm trong `['segments', …]`.
- **Impact:** Trên luồng JS: serialise cache lớn nhiều lần mỗi giây khi cuộn transcript hoặc khi refetch on focus, cộng thêm ghi DB liên tục, trong lúc màn ghi âm cũng đang chạy trên cùng luồng JS. Điều này đi ngược mục tiêu jank của Phase 1–2.
- **Fix:** Bọc `persistClient` bằng throttle/trailing debounce (ví dụ 1–2 s, luôn ghi bản mới nhất), hoặc dùng `createAsyncStoragePersister({ storage: sqliteKv, throttleTime: 1000 })` với adapter `getItem/setItem/removeItem` theo owner.
- **Confidence:** confirmed (mã thư viện) · **Found by:** quality

### TEST-1 · Testing › Safety-critical — Migration SQLCipher chỉ được kiểm trên ổ đĩa giả khớp SQL bằng regex; lớp file native chưa có test nào
- **Where:** `apps/mobile/src/queue/test-support/fake-queue-db-files.ts:42-55` (also `apps/mobile/src/queue/queue-db-files-native.ts:13-48`, `apps/mobile/src/queue/queue-db-encryption.ts:85-104`)
- **Problem:** Fake coi `move` là nguyên tử (thật ra là 3 lần move file `''/-wal/-shm`). Nó "hiểu" `ATTACH … KEY "x'…'"` và `sqlcipher_export` bằng regex, và trả `state` từ một cờ thay vì đọc 16 byte đầu. Chưa có gì chạy cú pháp `ATTACH … KEY` thật, `sqlcipher_export` với main DB đang ở chế độ WAL, phát hiện header, chuỗi `defaultDatabaseDirectory` → `file://` URI, hay chuyện `useSQLCipher` có thật sự được link vào bản build hay không (nếu không link thì `ATTACH … KEY` là lỗi cú pháp, `openQueueDb` hỏng ở mọi lần mở). Plan ghi "nâng cấp từ bản cũ không mất đoạn nào" và "mọi đột biến bị test bắt", nhưng không thấy bằng chứng đột biến hay bằng chứng chạy trên máy.
- **Impact:** Đây là vùng an toàn trọng yếu (migration, dữ liệu cá nhân, khóa). Logic thứ tự swap đúng trên giấy (xem Done well), nhưng toàn bộ phần tiếp xúc với SQLCipher và hệ thống file thật chưa được chứng minh. Hỏng ở đây nghĩa là hàng đợi chưa đồng bộ không mở được trên mọi máy nâng cấp.
- **Fix:** (1) Một test tích hợp trên máy hoặc emulator (dev build có `useSQLCipher`): tạo DB thường ở chế độ WAL có hàng chưa checkpoint → mở bằng `openQueueDb` → kiểm số hàng, kiểm byte đầu file khác `SQLite format 3\0`, mở lại bằng khóa sai thì bị cách ly. (2) Unit test cho `nativeQueueDbFiles` với mock `expo-file-system` (move kèm companion, xóa `-wal` cũ ở đích, file 0 byte = `missing`). Báo `verification incomplete` cho tới khi (1) chạy xong.
- **Confidence:** confirmed · **Found by:** quality

## P2 · Medium — fix in this change or defer with an issue

### SEC-2 · Security › Rate limit — Thêm hai route stream làm hạn mức hỏi đáp tăng gấp đôi (30 → 60/giờ mỗi phạm vi)
- **Where:** `apps/api/src/qa/qa.controller.ts:35` and `apps/api/src/qa/qa.controller.ts:69` (limit at `:15`)
- **Problem:** `ThrottlerGuard.generateKey` mặc định là `${Class}-${handler}-${name}` (`node_modules/@nestjs/throttler/dist/throttler.guard.js:151-152`), nên mỗi handler có bucket riêng. `askMeeting` và `askMeetingStream` mỗi cái 30/giờ, tương tự cặp global. Comment ghi "30 questions / hour / user across both endpoints".
- **Impact:** Chi phí Gemini mỗi người dùng tăng gấp đôi so với NFR phase-15. Budget tháng vẫn chặn trần, nhưng hạn mức theo giờ mất ý nghĩa.
- **Fix:** Đặt `generateKey` dùng chung cho cả 4 route hỏi (ví dụ `@Throttle({ ask: { limit: 30, ttl, generateKey: (_c, tracker) => `qa-ask:${tracker}` } })`), thêm e2e: 30 lần plain + 1 lần stream → 429.
- **Confidence:** confirmed · **Found by:** quality

### SEC-3 · Security › PII restore — Giá trị gốc được chèn thô vào output JSON; một số đọc bằng lời vắt qua dòng làm JSON vỡ
- **Where:** `apps/api/src/ai/pii/pii-redactor.ts:46-48` (also `apps/api/src/ai/pii/spoken-number-normalizer.ts:30`)
- **Problem:** `JOINER = /^[\s,.-]*$/` cho phép `\n`, nên một dãy số đọc bằng lời vắt qua hai đoạn transcript sẽ thành một span có ký tự xuống dòng. `restore` thay placeholder bằng đúng chuỗi gốc đó, kể cả bên trong chuỗi JSON (`responseSchema`/`json`). Đã chạy thử: `redact('gọi số không chín một\nhai ba bốn năm sáu bảy tám nhé')` → `[PHONE_…]`; restore vào `{"summary":"Liên hệ [PHONE_…]"}` → `JSON.parse` báo "Bad control character".
- **Impact:** Summarize, actions và Q&A (đều JSON) có thể hỏng parse chỉ vì người nói đọc số điện thoại qua một quãng ngừng. Q&A thì retry rồi thất bại.
- **Fix:** Ở chế độ JSON, restore bằng `JSON.stringify(value).slice(1, -1)`. Hoặc thu `JOINER` về `[ \t,.-]*` (không qua dòng). Thêm test restore vào JSON với giá trị có `\n`.
- **Confidence:** confirmed (đã chạy thử) · **Found by:** quality

### SEC-4 · Security › PII detection — Các lỗ sai âm/dương có thật trong bộ nhận diện
- **Where:** `apps/api/src/ai/pii/pii-detectors.ts:21` (also `:27`, `:24-25`)
- **Problem:** Đã chạy thử:
  - Sai dương: `"Doanh thu quý là 84.900.000.000 đồng"` → `PHONE` (nhánh `84[ .-]?` khớp với số tiền VND bắt đầu bằng 84). Model sẽ thấy placeholder thay cho con số, nên tóm tắt và phép tính sai, dù chuỗi cuối được restore lại.
  - Sai âm: `"(+84) 912 345 678"` (dấu ngoặc); `"số tài khoản của tôi là 1234567890"` (cue bị chen chữ, `ACCOUNT_CUE` neo `$`); `"STK: 1903 4567 8901"` (`ACCOUNT` chỉ nhận chữ số liền nhau).
- **Impact:** Số điện thoại và số tài khoản ở những cách viết rất thường gặp vẫn tới Gemini. Số tiền thì bị che sai.
- **Fix:** PHONE: yêu cầu ranh giới bên trái không phải `.`/chữ số sau một nhóm nghìn, hoặc loại khi theo sau là `đồng|vnd|tỷ|triệu`. Cho phép `\(?\+84\)?`. ACCOUNT: cho phép tới ~4 từ giữa cue và số, và cho phép nhóm cách nhau bằng dấu cách. Bổ sung từng ca trên vào `pii-detectors.spec.ts`.
- **Confidence:** confirmed (đã chạy thử) · **Found by:** quality

### ERR-1 · Error Handling — DB bị cách ly ("reset-unreadable") khi gặp **bất kỳ** lỗi đọc nào, không chỉ khi sai khóa
- **Where:** `apps/mobile/src/queue/queue-db-encryption.ts:53-60` (used at `:118-125`)
- **Problem:** `canRead` nuốt mọi lỗi (`catch {}`). Lỗi I/O tạm thời, `SQLITE_BUSY`, hay một trang hỏng cục bộ đều dẫn tới move DB sang `unreadable-*` rồi tạo hàng đợi mới. App không bao giờ đọc lại file bị cách ly.
- **Impact:** Các đoạn transcript chưa đồng bộ của người dùng coi như mất (file vẫn còn nhưng app không đọc lại) vì một lỗi không liên quan tới khóa.
- **Fix:** Chỉ coi là "không mở được bằng khóa này" khi lỗi là `SQLITE_NOTADB` / "file is not a database". Các lỗi khác thì ném ra để `openQueueDb` không cache và lần sau thử lại. Thêm test fake ném lỗi khác → không move.
- **Confidence:** plausible · **Found by:** quality

### ERR-2 · Error Handling — Hai chỗ làm hỏng tính "chỉ nối thêm" của luồng SSE, client ghép ra chữ lộn xộn
- **Where:** `apps/api/src/ai/pii/pii-stream-restore.ts:4` (also `apps/api/src/ai/gemini.client.ts:83-92`, `apps/api/src/qa/qa-sse-response.ts:49`)
- **Problem:** (a) `PARTIAL_PLACEHOLDER` chỉ giữ lại tối đa 7 ký tự hex (`_[0-9A-F]{0,7}`). Placeholder dài 8 hex, nên `"[PHONE_3F2A9C1D"` (đủ 8 hex nhưng chưa có `]`) bị gửi ra. Chunk sau restore thành `0912…`, chuỗi mới không còn nhận chuỗi cũ làm tiền tố, trong khi `slice(sent)` giả định có. Đã chạy thử regex: 7 hex → giữ lại, 8 hex → không. (b) Khi stream lỗi giữa chừng, `runner.run` gọi lại hàm (`raw = ''`) nhưng `attempt` vẫn giữ nguyên, nên không có `reset`. Sau khi bản mới dài hơn bản cũ, client nối phần đuôi của một câu trả lời khác.
- **Impact:** Bong bóng đang gõ hiện chữ ghép sai cho tới khi `done` thay bằng câu trả lời đã lưu. Không mất dữ liệu, nhưng là lỗi nhìn thấy được.
- **Fix:** (a) `_[0-9A-F]{0,8}` (vẫn giữ lại khi chưa có `]`). (b) Trong `generateTextStream`, báo cho caller khi một lần chạy mới bắt đầu (ví dụ `onText` nhận thêm `runId` hoặc gọi `onRestart()`), rồi để `AnswerGenerator` tăng `attempt` để `streamAnswer` gửi `reset`. Một cách tổng quát hơn: trong `streamAnswer`, nếu `!answerSoFar.startsWith(lastSent)` thì gửi `reset` rồi gửi lại toàn bộ.
- **Confidence:** confirmed (a), plausible (b) · **Found by:** quality

### ERR-3 · Error Handling — Lỗi lưu cache thành unhandled rejection ở mọi cache event
- **Where:** `apps/mobile/src/query/query-cache-persister.ts:30-40`
- **Problem:** `persistQueryClientSubscribe` gọi `persistQueryClientSave(props)` mà không `.catch`. Khi `openQueueDb()` reject (Keychain chưa mở được trước lần mở khóa đầu, hoặc `QueueDbKeyUnavailableError`), hay `runAsync` lỗi, mỗi event sinh một unhandled rejection: hộp đỏ trên bản dev, cảnh báo dồn dập ở production.
- **Fix:** Bắt lỗi bên trong `persistClient` (`try { … } catch { /* cache is best-effort */ }`), có thể kèm log theo tên lỗi. Kết hợp với throttle của PERF-1.
- **Confidence:** confirmed · **Found by:** quality

### ARCH-2 · Architecture › Assumption — VAD bật mặc định với ngưỡng chưa hiệu chỉnh; giọng nhỏ hoặc ở xa bị bỏ hẳn, không lấy lại được
- **Where:** `apps/mobile/src/recording/server-stream-stt-native.ts:41` (also `apps/mobile/src/recording/voice-activity-detector.ts:38-39`)
- **Problem:** Ở chế độ server, âm thanh chưa vượt `floor + 12 dB` trong 3 cửa sổ liên tiếp thì không bao giờ rời máy. Đúng kịch bản "điện thoại đặt cạnh laptop" (người nói phía xa qua loa laptop, phòng có quạt), chênh lệch 12 dB là cao. Comment "a false 'speech' only costs bandwidth, never a word" chỉ đúng cho sai dương. Sai âm thì mất chữ, và audio không được lưu lại ở đâu khác. Phase 4 yêu cầu đo "chữ bị mất do VAD không tăng đáng kể", nhưng chưa có số đo nào.
- **Fix:** Mặc định tắt (`EXPO_PUBLIC_STT_VAD === 'on'`) cho tới khi có số đo trên máy, hoặc hạ `marginDb` xuống khoảng 6–8 dB và thêm test với tín hiệu giọng −20 dB so với nền.
- **Confidence:** plausible · **Found by:** quality

## P3 · Low — optional

### SEC-5 · Security › At rest — Ở trạng thái `left-unencrypted`, cache offline (gồm transcript) bị ghi ra file thường
- **Where:** `apps/mobile/src/queue/queue-db-encryption.ts:112-115` (writer at `apps/mobile/src/query/query-cache-persister.ts:36-39`)
- **Problem / Fix:** Khi xuất bản mã hóa không qua được bước kiểm, DB chạy dạng thường trong lần chạy đó. `query_cache` là dữ liệu mới mà trước thay đổi này không hề nằm trên đĩa. Nên bỏ qua `persistClient` khi `getQueueDbNotice() === 'left-unencrypted'`.

### CODE-1 · Clean Code — File bị cách ly `meetio-queue.unreadable-*.db` không bao giờ được dọn
- **Where:** `apps/mobile/src/queue/queue-db-encryption.ts:122`
- **Problem / Fix:** Khóa đã mất (Android `BadPaddingException` làm expo-secure-store xóa item rồi trả `null`, xem `SecureStoreModule.kt:156-168`) nên file không bao giờ đọc lại được. File sẽ chồng chất mãi. Nên dọn các file quá N ngày, hoặc ghi rõ trong copy của notice rằng dữ liệu cũ không khôi phục được (hiện copy nói "Bản cũ vẫn được giữ nguyên", dễ gây hiểu nhầm là còn lấy lại được).

### ARCH-3 · Architecture › Ops — Lần deploy đầu có redaction cũng cần reindex, không chỉ khi đổi khóa
- **Where:** `apps/api/src/ai/gemini.client.ts:138` (docs at `docs/api-spec.md:513`, `.env.example`)
- **Problem / Fix:** Vector của chunk cũ được tính trên văn bản gốc. Câu hỏi có số điện thoại hay email giờ được embed dưới dạng placeholder nên không còn khớp. Cần ghi vào runbook: "reindex toàn bộ sau khi bật PII redaction lần đầu". Thêm nữa, khóa dẫn xuất từ `JWT_ACCESS_SECRET` (`pii-redactor-from-config.ts:17`) đồng nghĩa với việc xoay khóa JWT lặng lẽ làm hỏng tìm kiếm PII. Nên khuyến nghị đặt `PII_TOKEN_SECRET` riêng ở production.

### TEST-2 · Testing — Thiếu test cho các ca biên đã nêu
- **Where:** `apps/api/src/ai/pii/pii-redactor.spec.ts:35-50`, `apps/api/src/qa/answer-generator-stream.spec.ts:27-53`
- **Problem / Fix:** Chưa có test cho: restore vào JSON (SEC-3), placeholder đủ 8 hex chưa đóng (ERR-2a), runner retry giữa stream (ERR-2b), số tiền 84.xxx (SEC-4). Mỗi ca dưới đây đều đỏ trên mã hiện tại, nên chúng là test RED hợp lệ.

## Notes
- **Billing STT (info, speculative):** `LiveUsageMeter` giờ tính theo byte audio nhận được. Phép toán đúng: phần dưới 1 giây được cộng dồn sang dòng sau, dòng cuối tính nốt phần còn lại, `unbilledMs` được đặt lại đồng bộ trước `await` nên tick và stop chạy song song cũng không tính hai lần. Chỉ có một giả định chưa kiểm: Gemini Live có thể tính phí theo context tích lũy mỗi lượt. Khi đó mỗi `stt_idle` → `audioStreamEnd` có thể tạo một "lượt" mới, và budget nội bộ (32 token/giây audio) sẽ thấp hơn hóa đơn thật. Nên đối chiếu với Billing console trong lần đo trên máy.
- `stt_idle` không có rate limit riêng, nhưng mỗi lần chỉ gửi một `audioStreamEnd`, chi phí không đáng kể.
- Resampler trả về `subarray` của một buffer lớn hơn. Mọi chỗ tiêu thụ hiện tại đều copy (ring `write`, `peekLast`), nên an toàn. Đừng bao giờ gửi thẳng `.buffer` của mảng này.

## Coverage by dimension
| # | Dimension | Status | P0 | P1 | P2 | P3 |
|---|---|---|---|---|---|---|
| 1 | Security | checked — SSE auth/ownership/throttle, PII, persister, key handling, ATTACH quoting | 0 | 1 | 3 | 1 |
| 2 | Performance & Optimization | checked — persister, ring buffer, resampler, memo/FlashList, waveform | 0 | 1 | 0 | 0 |
| 3 | Clean Code & Readability | checked | 0 | 0 | 0 | 1 |
| 4 | Error Handling & Logging | checked — không có PII/khóa nào trong log | 0 | 0 | 3 | 0 |
| 5 | Architecture & Design | checked | 0 | 1 | 1 | 1 |
| 6 | Testing & Maintainability | checked | 0 | 1 | 0 | 1 |

## Spec compliance
| # | Requirement | PASS / MISSING / EXTRA | Evidence |
|---|---|---|---|
| 0 | Đo nền trên máy thật | MISSING | không có `evidence/`; báo cáo gọi xác nhận không có thiết bị |
| 1 | Cô lập render màn ghi âm, waveform qua shared value | PASS (mã) / MISSING (số janky frames) | `recording-live.tsx` bỏ `volume`, `ClockedStatusBar`; `waveform.tsx` `followInputLevel` |
| 2 | FlashList v2 cho live transcript, transcript, thư viện | PASS (mã) / MISSING (số đo) | `live-transcript-list.tsx`, `real-transcript-screen.tsx` có guard `isSearchingAllPages` |
| 3 | Ring buffer cấp phát sẵn, resampler ghi tại chỗ | PASS | `pcm-ring-buffer.ts`, `server-stream-stt-uplink.ts`, `server-stream-stt-pcm.ts` |
| 4 | VAD + pre-roll 300 ms + `stt_idle` + tính phí theo audio | PASS (mã) / MISSING (số chữ mất, % byte) | ARCH-2 |
| 5 | SQLCipher at rest, migrate không mất hàng, khóa trên máy | PASS (logic) / MISSING (chạy trên máy, đột biến) | TEST-1, ERR-1 |
| 6 | PII redaction cho mọi generateText/embed, restore output | PASS với lỗ hổng | SEC-3, SEC-4 |
| 7a | SSE Q&A, kiểm trước khi mở stream, hủy thì không lưu | PASS | `qa.controller.ts:34-45`, `qa.service.ts` `throwIfAborted`; e2e `qa-stream.e2e.spec.ts:96,114` |
| 7b | Thư viện mở được khi tắt mạng | MISSING (nguội) | ARCH-1 |
| 7c | Cache không lộ sang người dùng khác | MISSING | SEC-1 |
| 8 | Đo lại + tài liệu | PASS (tài liệu) / MISSING (số đo) | `docs/*.md` đã cập nhật |

## Done well
- Thứ tự swap mã hóa an toàn khi crash: xuất ra file → kiểm số hàng từng bảng → move cũ ra → move mới vào → xóa cũ. `recoverInterruptedSwap` xử lý mọi tiền tố của chuỗi đó, và bản xuất chưa kiểm thì bị bỏ (`queue-db-encryption.ts:68-78`). `move` xóa `-wal` cũ ở đích (`queue-db-files-native.ts:33-36`).
- Khóa: 256 bit từ `expo-crypto`, `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`, kiểm định dạng hex trước khi đưa vào SQL. Keychain lỗi thì ném ra chứ không tạo khóa đè, và `openQueueDb` không cache lần mở thất bại (`queue-db-key.ts:23-36`, `queue-db.ts:103-115`). Quote đường dẫn ATTACH và identifier đúng cách.
- Placeholder là HMAC theo owner, nên không liên kết được giữa các tài khoản và không tính trước được nếu không có khóa. Restore bỏ qua placeholder do model bịa ra (`pii-redactor.ts:14-50`). Thiếu khóa thì từ chối khởi động thay vì gửi dữ liệu chưa che (`pii-redactor-from-config.ts:16`).
- SSE: mọi kiểm tra chủ sở hữu, độ sẵn sàng và entity chạy trước `flushHeaders`. Lỗi trong stream chỉ mang `code/message` đã map, không lộ nội bộ (`qa-sse-response.ts:8-15`). Client ngắt thì hủy generation và không lưu gì (`qa.service.ts` `throwIfAborted`).
- Memo đúng: `onRetryTranslation` ổn định qua `useCallback` trên `retry` vốn đã ổn định; `extraData` được `useMemo`; `LiveTranscriptLine` memo theo prop từng dòng.
- `LiveUsageMeter` đặt `unbilledMs = 0` đồng bộ trước `await`, nên không tính hai lần.

## Actions in order
1. SEC-1: một `endSession()` dùng chung cho logout, delete account và nhánh refresh-fail; xóa cache khi đổi owner.
2. ARCH-1: chỉ restore sau khi session hydrate xong (và restore lại theo owner); thêm test tích hợp ở layout.
3. PERF-1 + ERR-3: throttle persister và bắt lỗi bên trong.
4. TEST-1: chạy migration trên máy hoặc emulator với SQLCipher thật (DB WAL có hàng chưa checkpoint); unit test cho `nativeQueueDbFiles`.
5. ERR-1: chỉ cách ly khi gặp `SQLITE_NOTADB`.
6. SEC-3, ERR-2, SEC-4 (+TEST-2): sửa restore cho JSON, regex 8 hex, reset khi runner retry, các mẫu PHONE/ACCOUNT.
7. SEC-2: dùng chung bucket throttle cho 4 route hỏi.
8. ARCH-2: tắt VAD mặc định hoặc hạ ngưỡng cho tới khi có số đo.
9. P3: SEC-5, CODE-1, ARCH-3.

## Rejected and deferred
| ID | Title | Disposition | Reason or issue |
|---|---|---|---|
| — | `sqlcipher_export` không chép `user_version` | Reject | Schema không dùng `user_version`; `migrateQueueSchema` dò bằng `PRAGMA table_info` |
| — | Client stream không truyền `AbortSignal` khi rời màn hình | Defer | Server vẫn trả lời và lưu như endpoint thường; chỉ tốn một lượt hỏi đã được tính phí |

## Not verified
- Không chạy lại suite nào. Dùng kết quả đã ghi: mobile tsc 0, jest 274/1903; api tsc 0, unit 516, e2e 190, schema 5. Coverage: not measured.
- Chưa kiểm hành vi thật của SQLCipher/expo-sqlite (cú pháp ATTACH KEY, export với WAL, cache kết nối theo tên của `openDatabaseAsync`) vì không có thiết bị.
- Mọi số đo hiệu năng, pin, mạng của Phase 0–8: chưa có.
- Cách Gemini Live tính phí theo lượt (xem Notes).
- Stage 3 (adversarial) không thuộc lượt này.
