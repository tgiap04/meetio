# Phase 03 — Ring buffer cấp phát sẵn + xử lý PCM ngoài luồng JS

## Context Links
- `src/recording/server-stream-stt-uplink.ts` (bộ đệm hiện tại) · `server-stream-stt-pcm.ts` (downmix/resample)
- `server-stream-stt-engine.ts:77` (`onBuffer`) · `server-stream-stt-uplink.test.ts`
- `node_modules/react-native-worklets/lib/typescript/index.d.ts` (`createWorkletRuntime`, `scheduleOnRuntime`)

## Overview
Ưu tiên P2 · pending · 2d. Chỉ áp dụng cho chế độ `server` (luồng `/stt-stream`) — chế độ `on_device` không có PCM trong JS.

## Key Insights
- Uplink giữ `Int16Array[]`; mỗi lần xả tạo mảng nối mới rồi `slice` từng khung → cấp phát liên tục ~7 lần/giây,
  mỗi lần cỡ khung 150 ms (4,8 KB) cộng mảng nối. Khi offline, `trim` `slice` khối cũ nhất.
- Đổi PCM dùng `Int16Array.from(out)` — thêm một bản sao mỗi buffer micro.
- Tất cả chạy trên luồng JS cùng với React → GC và xử lý âm thanh tranh nhau với giao diện.
- Dung lượng cố định: 4 s × 16 kHz × 2 byte = 128 KB → cấp phát một lần.

## Requirements
- Ring buffer: ghi/đọc O(1), **không cấp phát** trong đường nóng (trừ khung gửi đi nếu socket cần `ArrayBuffer` riêng —
  dùng pool 2 khung xoay vòng nếu socket.io sao chép trước khi trả về; kiểm bằng đọc mã socket.io-client).
- Giữ nguyên hợp đồng `Uplink` (`push`, `setOnline`, `flush`, `takeDroppedMs`) → engine và test engine không đổi.
- Thêm API đọc lại N ms gần nhất (`peekLast(ms)`) cho pre-roll của phase 04.
- Worklet runtime: chỉ chuyển nếu số đo cho thấy đáng (cổng quyết định ở bước 5).

## Architecture
```
mic buffer (native) → [JS] onBuffer → convert (ghi thẳng vào vùng tạm cấp sẵn) → RingBuffer.write
                                                         └─ đủ khung & online → readFrame → channel.send
```
`RingBuffer` (file mới, thuần, không phụ thuộc RN): `capacity`, `write(src)`, `readInto(dst)`, `peekLast(ms)`,
`dropOldest` đếm byte bị bỏ. `createUplink` dùng nó bên trong.

Worklet (nếu qua cổng): `createWorkletRuntime('audio')`; `onBuffer` chuyển `ArrayBuffer` sang runtime đó, convert + VAD
+ ring buffer chạy ở đó, chỉ khung gửi đi và mức âm lượng quay về JS.

## Related Code Files
- Tạo: `src/recording/pcm-ring-buffer.ts`, `pcm-ring-buffer.test.ts`
- Sửa: `server-stream-stt-uplink.ts`, `server-stream-stt-pcm.ts` (ghi vào buffer đích thay vì `Int16Array.from`)
- Có thể tạo: `src/recording/audio-worklet-runtime.ts`

## Implementation Steps
1. **Test đỏ** cho `pcm-ring-buffer`: ghi qua mép cuối (wrap), ghi vượt dung lượng (bỏ cũ nhất, đếm đúng byte), đọc khi
   rỗng, `peekLast` dài hơn dữ liệu có, dung lượng 0/1 mẫu, ghi mảng rỗng.
2. Cài `RingBuffer`; xanh.
3. Thay ruột `createUplink`; toàn bộ `server-stream-stt-uplink.test.ts` và `server-stream-stt-engine.test.ts` giữ xanh không sửa.
4. Bỏ bản sao thừa trong `server-stream-stt-pcm.ts`; test pcm xanh.
5. **Cổng quyết định worklet:** đo Hermes profiler 60 s ở chế độ server. Nếu convert + uplink < 2% thời gian luồng JS
   → **không** chuyển worklet, ghi số và lý do vào evidence (đó là kết luận đúng cho hồ sơ). Nếu ≥ 2% → làm bước 6.
6. Chuyển convert + ring buffer sang worklet runtime; đo chi phí chuyển `ArrayBuffer` giữa runtime; giữ nếu thời gian
   luồng JS giảm thật.
7. Đo bộ nhớ/GC (Hermes) trước/sau → `evidence/phase-03-ring-buffer.md`.

## Todo List
- [ ] Test RingBuffer (biên)
- [ ] RingBuffer
- [ ] Uplink dùng RingBuffer, test cũ xanh
- [ ] Bỏ bản sao PCM
- [ ] Cổng đo worklet
- [ ] (tuỳ cổng) worklet runtime
- [ ] Evidence

## Success Criteria
Test biên xanh; test uplink/engine cũ xanh không sửa; số cấp phát trong đường nóng giảm (Hermes allocation profile); quyết định worklet có số đo đi kèm.

## Risk Assessment
- socket.io-client có thể giữ tham chiếu `ArrayBuffer` sau `emit` → dùng lại vùng nhớ sẽ làm hỏng khung đang gửi. Kiểm
  mã gói trước khi dùng pool; không chắc thì cấp khung mới (chỉ 1 cấp phát/khung, vẫn hơn hiện tại).
- Worklet không truy cập được module native/socket → chỉ đưa phần tính toán thuần sang.

## Security Considerations
Âm thanh vẫn chỉ trong RAM, không ghi đĩa (giữ cam kết NFR-02).

## Next Steps
Phase 04 dùng `peekLast`.
