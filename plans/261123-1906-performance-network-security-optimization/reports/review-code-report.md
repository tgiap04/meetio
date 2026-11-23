# Review code — tối ưu hiệu năng, mạng và bảo mật (23/11/2026)

**Verdict: APPROVE WITH DEFERRALS** — mọi phát hiện Critical/Important đã sửa và có test; còn lại các mục hoãn (dưới)
và phần kiểm trên máy thật (**verification incomplete** cho SQLCipher/WAL thật, VAD, đo hiệu năng).

Phạm vi: toàn bộ thay đổi chưa commit trên `main` (base `851ada3`), 76+ file. Mức `--level high`.
- Stage 1 — đối chiếu plan: đạt, có lệch ghi nhận (phase 0/8 chưa đo; VAD chế độ đoạn hoãn; che PII ở `GeminiClient`
  thay vì 7 chỗ gọi; route `/stream` riêng; usage `stt-live` theo âm thanh).
- Stage 2 — `review-stage2.md` (strong/medium): REWORK 7/10, 4 P1, 7 P2.
- Stage 3 — `adv-whole-change.md` (strong/medium): 1 Critical, 9 Medium, 9 Low.
- Vòng sửa 1 → `adv-fix-round-1.md` (strong/medium): 3 Medium, 6 Low.
- Vòng sửa 2 → `adv-fix-round-2.md` (balanced/medium): 0 Critical, 3 Medium, 4 Low.
- Vòng sửa 3: G1, G2 (một phần), G6 + test e2e `reindex while processing` làm tất định.

## Đã nhận và sửa (đều có test thấy đỏ trước)

Số dòng là vị trí tham khảo trên cây hiện tại, chưa đối chiếu lại từng dòng — cần đối chiếu trước khi dùng cho
`inspection-verdict.json` (chỉ khi publish).

| Id | Mức | Nội dung | Vị trí |
|---|---|---|---|
| C1 | P0 | Transaction độc quyền của expo-sqlite mở kết nối mới không có `PRAGMA key` → mọi lần ghi hàng đợi hỏng | apps/mobile/src/queue/queue-db-encryption.ts:58 |
| M1 | P1 | Export lỗi → app hỏng mỗi lần mở; giờ giữ DB rõ (`left-unencrypted`), lỗi khi hoán đổi vẫn để phục hồi | apps/mobile/src/queue/queue-db-encryption.ts:138 |
| M2/ERR-1 | P1 | Mọi lỗi đọc bị coi là sai khóa → cách ly; giờ chỉ SQLITE_NOTADB | apps/mobile/src/queue/queue-db-encryption.ts:88 |
| M3/ARCH-1 | P1 | Restore cache lúc owner còn null → offline không chạy | apps/mobile/src/query/query-cache-persister.ts:79 |
| M4/PERF-1/ERR-3 | P1 | Không throttle, unhandled rejection | apps/mobile/src/query/query-cache-persister.ts:45 |
| M5/SEC-1, F4, F5 | P1 | Cache lộ / lưu sang người dùng khác (refresh hỏng, restore muộn) | apps/mobile/src/query/clear-cache-on-owner-change.ts:17 |
| M6/SEC-2 | P2 | Route stream nhân đôi hạn mức hỏi đáp | apps/api/src/common/throttler/user-throttler.guard.ts:24 |
| SEC-3, F3 | P2 | Khôi phục PII chèn xuống dòng/tab vào JSON | apps/api/src/ai/pii/spoken-number-normalizer.ts:24 |
| SEC-4, F1, F2, G1, G2 | P2 | Che nhầm số tiền; sót `(+84)`, STK có từ đệm, STK nhóm 4 | apps/api/src/ai/pii/pii-detectors.ts:21 |
| M8/ERR-2 | P2 | Chữ stream bị ghép sai (placeholder 8 hex, transport retry) | apps/api/src/qa/answer-generator.ts:84 |
| M7 | P2 | Ngắt giữa chừng không tính usage (giờ ước lượng) | apps/api/src/ai/gemini.client.ts:92 |
| F6, G6 | P2 | Thiếu `busy_timeout` cho hai kết nối ghi | apps/mobile/src/queue/queue-db-encryption.ts:47 |
| F7 | P3 | Lỗi close sau COMMIT bị báo là ghi hỏng | apps/mobile/src/queue/queue-db-encryption.ts:72 |
| F9 | P3 | Restore lỗi → TanStack xóa sạch cache | apps/mobile/src/query/query-cache-persister.ts:85 |
| ARCH-2 | P2 | VAD bật mặc định khi chưa hiệu chỉnh → có thể mất chữ; giờ bật bằng `EXPO_PUBLIC_STT_VAD=on` | apps/mobile/src/recording/server-stream-stt-native.ts:42 |
| — | P3 | Lỗi luồng SSE không log | apps/api/src/qa/qa-sse-response.ts:57 |

## Hoãn (theo dõi)

M9 phiên Live nằm không không tốn usage (mỗi người một luồng + giới hạn tổng) · không timeout/abort cho luồng hỏi đáp
mobile · khóa lưu sai định dạng chặn hàng đợi · `left-unencrypted` chưa báo người dùng · âm thanh phát lại khi xoay phiên
không tính · F8 usage của retry giữa chừng · G3 DELETE không theo owner có thể xóa lần ghi đầu của người mới nếu mở DB
chậm > 1 s · G5 close sau ROLLBACK lỗi · G7 nối số đọc qua dấu câu · STK nhóm bằng chấm/gạch, 16–19 số · TEST-1 SQLCipher
thật + WAL chỉ kiểm được trên máy.

## Bác

PII secret dẫn xuất từ `JWT_ACCESS_SECRET` (HMAC có nhãn riêng, có `PII_TOKEN_SECRET` để tách, đã ghi tài liệu) ·
G4 chuỗi ghi bị reject (`write()` bắt mọi lỗi nên không thể).

## Bao phủ sáu chiều

Security ✔ · Performance ✔ (số đo máy thật chưa có) · Clean code ✔ (file < 200 dòng) · Error handling ✔ ·
Architecture ✔ · Testing ✔ (test đỏ-trước, đột biến cho vùng an toàn trọng yếu; fake SQLCipher không thay được máy thật).
