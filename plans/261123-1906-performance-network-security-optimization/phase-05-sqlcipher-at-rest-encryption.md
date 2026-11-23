# Phase 05 — Mã hóa SQLite trên máy (SQLCipher) + mã hóa đĩa Postgres

## Context Links
- `apps/mobile/src/queue/queue-db.ts:87` (`openDatabaseAsync('meetio-queue.db')`, `migrateQueueSchema`)
- `apps/mobile/app.config.ts` (plugin `'expo-sqlite'`, Android `allowBackup: false`)
- `node_modules/expo-sqlite/plugin/build/withSQLite.d.ts` (`useSQLCipher`)
- `src/storage/` (SecureStore) · `infra/` · `docker-compose.yml` · `docs/privacy-policy.md`

## Overview
Ưu tiên P0 · pending · 2d. **Vùng an toàn trọng yếu** (migration dữ liệu, dữ liệu cá nhân, khóa): chạy đủ nhóm test
`src/queue/` + `src/recording/`, phủ các đường lỗi, test mới phải đỏ trên mã cũ, tối đa 5 đột biến.

## Key Insights
- DB chứa đoạn transcript chưa đồng bộ, bản dịch chờ, thao tác chờ — dạng rõ trên đĩa.
- **Ghi âm khi khóa màn hình** (foreground service / background audio) vẫn mở DB → khóa trong Keychain phải
  `AFTER_FIRST_UNLOCK`, **không** `WHEN_UNLOCKED`, nếu không iOS sẽ không đọc được khóa khi máy khóa và mất đoạn.
- Android `allowBackup: false` → không có chuyện DB được khôi phục sang máy khác mà thiếu khóa. iOS: Keychain có thể
  còn sau khi gỡ app trong khi DB đã mất — vô hại (tạo DB mới, dùng lại khóa).
- Không mã hóa cột transcript ở Postgres: phá tìm kiếm trigram + unaccent và pgvector. Postgres dùng mã hóa đĩa của hạ tầng.

## Requirements
- `useSQLCipher: true`; khóa 256-bit ngẫu nhiên tạo lần đầu, lưu SecureStore (`AFTER_FIRST_UNLOCK`); `PRAGMA key` ngay sau khi mở, trước mọi câu lệnh.
- Migration DB rõ hiện có → mã hóa, **an toàn khi app chết giữa chừng**: xuất sang file tạm bằng `sqlcipher_export`,
  kiểm số dòng từng bảng khớp, rồi mới đổi tên; file rõ cũ bị xóa sau khi đổi tên thành công.
- Khóa không đọc được nhưng DB mã hóa tồn tại → chuyển DB sang tên `.unreadable-<ts>`, tạo DB mới, ghi số đoạn mất
  vào sự kiện cho người dùng thấy ở Home (không im lặng). Không xóa file cũ ngay (đề phòng khóa đọc được ở lần sau).
- Đăng xuất: hành vi xóa dữ liệu hiện có giữ nguyên (khóa giữ lại, DB đã trống theo luồng cũ).

## Architecture
```
openQueueDb()
  ├─ key = getOrCreateDbKey()            // SecureStore, AFTER_FIRST_UNLOCK
  ├─ nếu tồn tại meetio-queue.db dạng rõ  → migratePlainToEncrypted(key)
  ├─ open + PRAGMA key; SELECT count(*) FROM sqlite_master  // kiểm khóa đúng
  │     └─ lỗi "file is not a database" → quarantineAndRecreate()
  └─ migrateQueueSchema (như cũ)
```
Nhận biết DB dạng rõ: 16 byte đầu là `SQLite format 3\0`.

## Related Code Files
- Tạo: `src/queue/queue-db-key.ts`, `src/queue/queue-db-encryption-migration.ts` (+ test)
- Sửa: `queue-db.ts`, `app.config.ts`, `docs/privacy-policy.md` + bản trong app (test giữ hai bản khớp), `docs/system-architecture.md`
- Hạ tầng: ghi yêu cầu mã hóa đĩa + bản sao lưu vào tài liệu triển khai trong `infra/` (Postgres managed bật encryption-at-rest; tự host thì LUKS)

## Implementation Steps
1. Đọc `node_modules/expo-sqlite` (README/plugin, API `PRAGMA key`) — chốt cách bật và cách mở DB mã hóa; ghi evidence.
2. **Test đỏ** (`queue-db-key`): lần đầu tạo khóa 32 byte và lưu với `AFTER_FIRST_UNLOCK`; lần sau đọc lại đúng khóa; SecureStore ném lỗi → lỗi rõ ràng, không tạo khóa mới đè lên.
3. **Test đỏ** (migration, với sqlite giả/bộ chuyển đổi): DB rõ → mã hóa giữ đủ dòng mọi bảng; app chết sau export trước
   rename → lần mở sau làm lại sạch; DB đã mã hóa → không migrate lại; số dòng lệch → giữ file rõ, báo lỗi, không xóa.
4. **Test đỏ** (mở DB): khóa sai → quarantine + DB mới + sự kiện số đoạn mất; khóa đúng → mở bình thường.
5. Cài đặt; bật `useSQLCipher` trong `app.config.ts`; `prebuild` + build release cả hai nền tảng.
6. **Kiểm trên máy thật:** cài bản cũ, ghi dở một cuộc họp offline, cập nhật lên bản mới → đoạn vẫn đồng bộ đủ; kéo file
   DB ra (`adb exec-out run-as`) → `sqlite3` không đọc được; ghi khi khóa màn hình 10 phút trên iPhone → không mất đoạn.
7. Chạy đủ nhóm `src/queue/` + `src/recording/`; đột biến (≤ 5): bỏ `PRAGMA key`, đổi `AFTER_FIRST_UNLOCK`, bỏ kiểm số dòng, xóa file rõ trước rename — mỗi cái phải làm test đỏ.
8. Cập nhật chính sách quyền riêng tư + tài liệu hạ tầng. Ghi `evidence/phase-05-sqlcipher.md` (kích thước app tăng, thời gian mở DB trước/sau).

## Todo List
- [ ] Đọc API expo-sqlite SQLCipher
- [ ] Test + khóa
- [ ] Test + migration an toàn khi chết giữa chừng
- [ ] Test + quarantine khi khóa hỏng
- [ ] Bật plugin, build 2 nền tảng
- [ ] Kiểm máy thật (nâng cấp, đọc file, khóa màn hình)
- [ ] Đột biến
- [ ] Chính sách + hạ tầng + evidence

## Success Criteria
File DB trên máy không mở được khi thiếu khóa; nâng cấp từ bản cũ không mất đoạn nào; ghi khi khóa màn hình iPhone không mất đoạn; mọi đột biến bị test bắt.

## Risk Assessment
- Kích thước app tăng ~3–4 MB/nền tảng — ghi vào evidence.
- Migration trên DB lớn (hàng nghìn đoạn tồn đọng) chậm lúc mở app → chạy trước khi sync worker bắt đầu, đo thời gian với 5.000 đoạn.
- Widget / background task mở DB song song → `opening` promise dùng chung đã có; kiểm widget không mở DB này (widget đọc snapshot riêng).

## Security Considerations
Khóa không bao giờ log, không gửi lên máy chủ, không nằm trong JS lâu hơn lúc mở DB. Không dùng mật khẩu người dùng làm khóa (quên mật khẩu = mất dữ liệu, và đăng nhập Google không có mật khẩu).

## Next Steps
Phase 06 (máy chủ) và Phase 07 (cache đọc offline vào DB này).
