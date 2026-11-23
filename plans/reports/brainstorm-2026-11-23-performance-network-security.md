# Tư vấn: tối ưu hiệu năng, điện năng, mạng và bảo mật

Ngày: 23/11/2026 · Góc nhìn: CTO · Trạng thái: **đã duyệt hướng C (23/11/2026), chuyển sang lập plan**

## 1. Đề bài và ràng buộc thật

- Nguồn gốc: danh sách cho **đề xuất/hồ sơ dự án**, chưa có sự cố đo được trên máy thật.
  → Mỗi hạng mục phải **làm thật và có số đo trước/sau**. Hạng mục không đo được thì không đáng ghi vào hồ sơ.
- Mã hóa: **mã hóa khi lưu**, giữ nguyên toàn bộ tính năng AI (không làm E2E thật).
- PII: che **trước khi gửi Gemini**; DB của Meetio vẫn giữ bản gốc cho chủ sở hữu.
- Nền tảng: **Android và iOS**.

## 2. Hiện trạng (đọc từ mã, 23/11/2026)

| Hạng mục đề bài | Đã có | Còn thiếu |
|---|---|---|
| Luồng nền | Foreground service (Android), `UIBackgroundModes: audio` (iOS); thu âm ở native | Đổi PCM (downmix, resample) chạy trên luồng JS — `server-stream-stt-pcm.ts` |
| Ring buffer | `server-stream-stt-uplink.ts` đệm 4 giây khi mất mạng | Là mảng các khối + `concat`/`slice` mỗi lần xả → cấp phát liên tục; không có đệm "pre-roll" |
| Đồng bộ thời gian thực | Hàng đợi SQLite, `seq` + upsert, ack sau COMMIT, chuyển bulk khi tồn đọng | Gần đủ |
| Không nghẽn luồng giao diện | — | **Lỗi thật:** `recording-live.tsx:33` subscribe `volume` ở cấp màn hình, cập nhật mỗi 150 ms → cả màn hình và `LiveTranscriptList` render lại ~6,7 lần/giây; `extraData={{...}}` và `onRetryTranslation` là đối tượng mới mỗi lần → FlatList dựng lại mọi dòng đang hiện. Đồng hồ 1 giây cũng nằm ở cấp màn hình. `lines` và `translations` sao chép toàn mảng mỗi đoạn mới |
| FlashList | FlatList ở 9 màn | Chưa cài |
| Dirty Rectangle | Waveform = 50 `View`, mỗi tick dựng lại cả 50 qua React state | Chưa |
| VAD | Có `pcmVolume`; bỏ đoạn < 300 ms | Không có VAD; chế độ máy chủ gửi cả khoảng lặng lên Gemini |
| WebSocket | `/meeting-room` (đoạn transcript), `/stt-stream` (PCM nhị phân 150 ms) | Gần đủ |
| SSE | — | Hỏi đáp trả trọn câu một lần (p95 thật 3,1–3,8 s), không trả dạng luồng |
| Offline-first | Ghi đầy đủ khi offline | **Đọc** offline chưa có: TanStack Query không được lưu xuống đĩa → mất mạng là Thư viện trống |
| Mã hóa khi lưu | Token trong SecureStore | SQLite chứa transcript ở dạng rõ. `expo-sqlite` đã cài có sẵn tùy chọn `useSQLCipher` |
| PII redaction | Không log transcript (NFR-04) | Prompt gửi Gemini chứa nguyên văn |

**Kết luận thẳng:** khoảng 40% đề bài (offline-first ghi, WebSocket, đồng bộ) đã làm xong. Viết lại phần đó chỉ để có
từ khóa trong hồ sơ là phí công. Giá trị thật nằm ở 6 việc dưới đây.

## 3. Các hướng đã cân nhắc

### Hướng A — Làm đủ mọi từ khóa theo nghĩa đen
Skia cho Dirty Rectangle, Silero VAD qua ONNX, JSI/C++ cho ring buffer, viết lại sync sang SSE.
- Được: hồ sơ "đủ chữ".
- Mất: thêm vài MB native (Skia, ONNX runtime) cho 50 thanh sóng âm và một bộ phát hiện giọng nói; SSE không thay
  được WebSocket ở chiều gửi lên; rủi ro build cả hai nền tảng. **Không khuyến nghị.**

### Hướng B — Chỉ sửa chỗ đo được là hỏng (tối thiểu)
Tách subscribe, memo, Reanimated cho waveform. Một tuần, rủi ro thấp — nhưng hồ sơ mỏng, bỏ trống mảng bảo mật.

### Hướng C — Mỗi từ khóa ánh xạ vào đúng vấn đề có thật, có số đo (khuyến nghị)
Dùng đúng kỹ thuật ở đúng chỗ, gọi tên trung thực trong hồ sơ:

| # | Việc | Kỹ thuật (tên trong hồ sơ) | Số đo chứng minh |
|---|---|---|---|
| 1 | Cô lập render màn ghi âm | Selector hẹp, `memo`, callback ổn định; waveform chạy bằng shared value của Reanimated trên luồng UI — chỉ cập nhật thanh thay đổi, không qua React (**tương đương Dirty Rectangle** trong RN) | Số lần render/giây của `LiveTranscriptList` (React Profiler), JS FPS khi ghi 60 phút |
| 2 | FlashList v2 cho transcript dài | Tái sử dụng ô, chiều cao động, `startRenderingFromBottom` cho danh sách live | Blank area, JS FPS khi cuộn transcript 2 giờ (~1.500 đoạn kèm bản dịch); bộ nhớ |
| 3 | Ring buffer + xử lý âm thanh ngoài luồng JS | `Int16Array` cấp phát sẵn (4 s = 128 KB), ghi/đọc O(1), không cấp phát mỗi khung; đổi PCM + VAD chạy trên **worklet runtime riêng** (`createWorkletRuntime`, đã có trong `react-native-worklets` 0.10.1) | Số lần cấp phát/GC (Hermes profiler), thời gian luồng JS bận mỗi giây |
| 4 | VAD cho chế độ máy chủ | Năng lượng + ngưỡng nhiễu thích nghi + hangover ~800 ms + **pre-roll 300 ms lấy từ ring buffer** (không cắt mất âm đầu câu); không gửi khung im lặng | % thời lượng âm thanh không gửi; byte gửi lên; pin (Android `batterystats`, iOS Energy Log) cho 60 phút; phút Gemini tiết kiệm |
| 5 | Hỏi đáp dạng luồng + đọc offline | SSE cho câu trả lời hỏi đáp (`generateContentStream`); lưu cache TanStack Query xuống SQLite | Thời gian tới chữ đầu tiên (hiện 3,1–3,8 s trọn câu); Thư viện mở được khi tắt mạng |
| 6 | Mã hóa khi lưu + PII redaction | SQLCipher (khóa 256-bit trong Keychain/Keystore qua SecureStore), migrate DB rõ → mã hóa bằng `sqlcipher_export`; Postgres mã hóa đĩa + bản sao lưu. Che PII bằng **token hóa đảo ngược theo cuộc họp** trước mọi lượt gọi Gemini, khôi phục trong kết quả | Test: file DB không đọc được bằng `sqlite3`; test quét prompt gửi Gemini không chứa PII mẫu (như cách `privacy.e2e` quét log) |

## 4. Những điều phải nói thẳng

- **VAD chỉ có ý nghĩa ở chế độ máy chủ.** Ở chế độ `on_device`, micro do bộ nhận diện của hệ điều hành giữ; Android
  không cho mở thêm luồng micro song song để tự chạy VAD. Pin ở chế độ này do hệ điều hành quyết. Ghi vào hồ sơ là
  "VAD cho chế độ nhận diện trên máy chủ", đừng ghi chung chung.
- **Pin phải đo, không suy ra.** Lợi ích lớn nhất của VAD là radio được nghỉ khi không gửi gì; nếu socket vẫn gửi
  heartbeat dày thì radio không nghỉ. Chưa đo thì không được ghi "tiết kiệm X% pin".
- **Không mã hóa cột transcript ở Postgres.** Làm vậy phá tìm kiếm không dấu (trigram + unaccent) và pgvector. Mã hóa
  đĩa ở hạ tầng là đủ cho "mã hóa khi lưu"; ghi rõ vậy trong chính sách quyền riêng tư.
- **PII redaction bằng regex có giới hạn thật:** nhận diện giọng nói hay ra số dạng chữ ("không chín không…"), tên
  người tiếng Việt không bắt được bằng regex. Phạm vi trung thực: email, số điện thoại VN, CCCD 12 số, số thẻ (Luhn),
  số tài khoản dạng số — kèm bộ chuẩn hóa số đọc thành chữ. Dùng Gemini để tìm PII là tự gửi PII đi — loại.
- **Chế độ máy chủ gửi âm thanh thô lên Gemini** — redaction văn bản không che được phần này. Ghi rõ trong chính sách.
- **Che PII đổi chất lượng AI:** tóm tắt sẽ thấy `[SĐT_1]` thay vì số thật; khôi phục ở đầu ra lo phần hiển thị,
  nhưng nhúng vector của đoạn có PII sẽ là bản đã che → tìm theo số điện thoại sẽ không ra. Đây là đánh đổi phải chấp nhận.
- **Dirty Rectangle là kỹ thuật canvas**; RN không cho vẽ lại theo vùng. Cách làm đúng tinh thần là chỉ đẩy giá trị thay
  đổi xuống luồng UI. Ghi tên trong hồ sơ như ở bảng trên để không bị bắt bẻ khi phỏng vấn.

## 5. Thứ tự đề xuất

1. **Đo nền** trên một máy Android tầm trung + một iPhone: ghi 60 phút ở cả hai chế độ, lấy số render/giây, JS FPS,
   bộ nhớ, pin, byte gửi lên. Không có bước này thì mọi "trước/sau" là bịa.
2. Việc 1 (render) → 2 (FlashList): rủi ro thấp, thấy ngay.
3. Việc 3 → 4 (ring buffer rồi VAD dùng chính ring buffer cho pre-roll).
4. Việc 6 (SQLCipher + PII) — **vùng an toàn trọng yếu** (migration dữ liệu, dữ liệu cá nhân): chạy đủ nhóm test,
   test migrate từ DB rõ, test mất khóa.
5. Việc 5 (SSE + đọc offline).
6. Đo lại, cập nhật `docs/nfr-verification.md`.

Mỗi việc nên là một phase riêng; 4 và 6 nên có plan và review riêng.

## 6. Rủi ro cần theo dõi

- FlashList v2 với RN 0.86 / Expo 57 / kiến trúc mới: **chưa kiểm tương thích** — kiểm trước khi cam kết.
- `startRenderingFromBottom` + logic "theo dòng mới nhất" hiện tại (`live-transcript-list.tsx`) có thể xung đột; cần
  viết lại phần follow.
- Worklet runtime riêng: dữ liệu `ArrayBuffer` qua lại giữa runtime có chi phí sao chép; đo trước khi kết luận nó nhanh hơn.
- SQLCipher: tăng kích thước app ~3–4 MB mỗi nền tảng; mất khóa trong Keystore (đổi khóa màn hình trên vài máy Android)
  = mất hàng đợi chưa đồng bộ → cần đường phục hồi (đồng bộ trước, xóa DB, tạo lại).
- Đổi consent: PII redaction và mã hóa không đổi luồng dữ liệu nên không cần bản đồng ý v5, nhưng chính sách phải cập nhật.

## 7. Tiêu chí thành công

- Màn ghi âm: `LiveTranscriptList` không render lại khi chỉ `volume` đổi; JS FPS ≥ 55 khi ghi 60 phút.
- Transcript 2 giờ cuộn mượt, không ô trống quá 1 khung.
- Chế độ máy chủ: giảm byte gửi lên và phút Gemini (con số theo đo nền), không mất chữ đầu câu (test pre-roll).
- Hỏi đáp: chữ đầu tiên < 1,5 s.
- File SQLite trên máy không mở được khi thiếu khóa; prompt gửi Gemini không chứa PII mẫu.

## 8. Việc mở

- Chọn thiết bị đo nền (model Android cụ thể).
- Có làm việc 5 (SSE/đọc offline) trong đợt này không, hay để đợt sau.
