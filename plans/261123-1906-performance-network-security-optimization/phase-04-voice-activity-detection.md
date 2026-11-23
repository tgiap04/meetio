# Phase 04 — VAD cho chế độ nhận diện máy chủ

## Context Links
- `src/recording/server-stream-stt-engine.ts` · `server-stream-stt-pcm.ts` (`pcmVolume`) · `server-stt-engine.ts` (đoạn 10 s, có metering dBFS)
- `apps/api/src/stt/` (`SttStream`, `SttLiveSession`) · `docs/api-spec-stt-stream.md`
- Phase 03 (`peekLast`)

## Overview
Ưu tiên P1 · pending · 2d. Không gửi khoảng lặng lên máy chủ → radio được nghỉ, ít byte, ít phút Gemini.
**Chỉ chế độ `server`** — ở `on_device`, micro do bộ nhận diện của hệ điều hành giữ, không chạy VAD riêng được.
Ghi trong hồ sơ đúng phạm vi này.

## Key Insights
- Nguồn âm là loa laptop → nền nhiễu không cố định; ngưỡng cố định sẽ sai → cần ngưỡng nhiễu thích nghi.
- Cắt ngay khi lặng sẽ mất đuôi câu, mở ngay khi có tiếng sẽ mất âm đầu → hangover ~800 ms và pre-roll 300 ms (lấy từ ring buffer).
- Khoảng lặng không gửi **không phải** gián đoạn — không được hiện "— Gián đoạn N giây —".
- Phía máy chủ: cần biết `SttStream`/`SttLiveSession` xử lý thế nào khi không có khung trong nhiều giây (timeout? đồng hồ usage
  tính theo thời gian hay theo khung?). Bước 1 đọc mã để chốt.

## Requirements
- VAD thuần (không phụ thuộc RN), khung 30 ms: năng lượng RMS so với `noiseFloor × hệ số`; `noiseFloor` cập nhật chậm (EMA) chỉ khi đang lặng.
- Trạng thái: `silent` → `speech` khi vượt ngưỡng ≥ 2 khung liên tiếp; `speech` → `silent` sau hangover.
- Chuyển sang `speech`: gửi trước `peekLast(300)` rồi mới gửi khung hiện tại.
- Chế độ đoạn 10 s: đoạn có toàn bộ metering dưới ngưỡng → không tải lên, không báo gián đoạn.
- Có công tắc tắt VAD (cấu hình dev) để đo A/B.

## Architecture
`createVad({ frameMs, hangoverMs, preRollMs, sensitivity })` → `process(frame): 'start' | 'speech' | 'end' | 'silent'`.
Engine luồng: `onBuffer` → VAD quyết định có `uplink.push` hay không. Máy chủ: nếu bước 1 cho thấy cần, gửi sự kiện
`stt_activity` (`start`/`end`) để `SttLiveSession` không coi là mất kết nối — cập nhật `api-spec-stt-stream.md`.

## Related Code Files
- Tạo: `src/recording/voice-activity-detector.ts`, `.test.ts`
- Sửa: `server-stream-stt-engine.ts`, `server-stt-engine.ts`, test của chúng
- Có thể sửa: `apps/api/src/stt/*` + e2e `stt-stream.e2e`, `docs/api-spec-stt-stream.md`

## Implementation Steps
1. Đọc `apps/api/src/stt/` — chốt hành vi khi luồng không có khung 10–60 s và cách tính usage; ghi vào evidence.
2. **Test đỏ VAD:** im lặng hoàn toàn; tiếng nói ngắn hơn 2 khung (không kích hoạt); tiếng nói rồi lặng ngắn hơn hangover (giữ
   `speech`); nền nhiễu tăng dần (ngưỡng theo kịp, không kích hoạt nhầm); tiếng nói to đột ngột sau 10 phút lặng.
3. Cài VAD.
4. **Test đỏ engine:** dùng `fake-stream-stt.ts` — khung lặng không gửi; lúc chuyển `speech` gửi đúng 300 ms pre-roll trước;
   không phát `onGap` cho khoảng lặng; mất mạng giữa `speech` vẫn báo gián đoạn như cũ.
5. Nối vào engine luồng + engine đoạn; (nếu bước 1 cần) sự kiện `stt_activity` phía máy chủ + e2e.
6. Đo A/B (VAD bật/tắt) theo protocol: byte gửi, phút Gemini, pin 60 phút, và **tỷ lệ chữ bị mất** (so transcript hai lần
   chạy với cùng file âm thanh) → `evidence/phase-04-vad.md`.

## Todo List
- [ ] Đọc hành vi máy chủ khi không có khung
- [ ] Test VAD
- [ ] VAD
- [ ] Test engine (pre-roll, không gap)
- [ ] Nối engine luồng + đoạn
- [ ] (nếu cần) sự kiện phía máy chủ + e2e + spec
- [ ] Đo A/B

## Success Criteria
Test xanh; giảm byte gửi và phút Gemini (ghi %); chữ bị mất do VAD không tăng đáng kể so với tắt VAD (ghi số); số pin ghi đúng như đo, kể cả khi không giảm.

## Risk Assessment
- VAD năng lượng nhầm nhạc nền/tiếng gõ phím thành tiếng nói → chỉ giảm lợi ích, không mất chữ. Chấp nhận; không dùng Silero/ONNX (thêm vài MB, xem biên bản).
- Gemini Live có thể đóng phiên khi im lâu → xử lý ở bước 1/5; đã có cơ chế nối lại.
- Thay đổi giao thức socket là hợp đồng giữa client và máy chủ → thêm trường/sự kiện mới tương thích ngược, không đổi sự kiện cũ.

## Security Considerations
Ít âm thanh rời máy hơn — có lợi cho NFR-02. Cập nhật mô tả trong `docs/privacy-policy.md` nếu nói về lượng âm thanh gửi đi.

## Next Steps
Phase 05.
