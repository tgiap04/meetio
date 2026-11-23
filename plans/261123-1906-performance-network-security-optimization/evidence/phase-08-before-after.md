# Trước / sau trên máy thật — 23/11/2026

**Máy:** Xiaomi 24129RT7CC, Android 16 (API 36), RAM 16 GB — **máy cấu hình cao**, không phải máy tầm trung như plan
giả định; số giật/ô trống trên máy yếu hơn có thể khác.
**Bản trước:** commit `851ada3` + một bản vá 2 dòng chỉ để đo (`EXPO_PUBLIC_MEASURE_FORCE_SERVER_STT`).
**Bản sau:** cây làm việc hiện tại, cùng cờ đo, VAD bật (`EXPO_PUBLIC_STT_VAD=on`).
Cả hai: bản **release**, manifest đo cho phép HTTP (API dev chạy `http://`), cùng API (bản mới), cùng tài khoản đo.
**Kịch bản:** cuộc họp giả do giọng Linh (macOS) đọc, có khoảng lặng 0,4–8 s, phát 10 phút từ loa Mac, điện thoại cách
~30 cm, chế độ nhận diện máy chủ, chất lượng Cao, không dịch, máy chạy pin. Script: `measure-device.sh`,
`measure-scroll.sh`, `measure-scroll-blank.py`, `measure-qa.py`; số thô ở `runs/`.

## Ghi âm 10 phút (chế độ máy chủ)

| Chỉ số | Trước | Sau | Thay đổi |
|---|---|---|---|
| Khung hình giật (gfxinfo) | 21,81% (3.446/15.798) | 13,41% (3.200/23.854) | −8,4 điểm; vẽ được nhiều hơn 51% khung |
| Thời gian khung hình p50 / p90 / p99 | 13 / 21 / 42 ms | 13 / 26 / 29 ms | p99 −31%, p90 +24% |
| Bộ nhớ PSS / Java heap | 384 / 66 MB | 365 / 29 MB | −5% / −56% |
| CPU của app | 43% | 44% | không đổi |
| Byte gửi lên | 21,10 MB | 8,86 MB | **−58%** (VAD) |
| Byte nhận về | 4,08 MB | 0,40 MB | −90% |
| Âm thanh gửi Gemini (`stt-live`) | 599,8 s | 248,3 s | **−59%** (VAD) |
| Pin ước tính (batterystats, UID app) | 40,1 mAh | 40,2 mAh | **không đổi** |
| Chữ transcript thu được | 5.946 ký tự (2 đoạn) | 3.076 ký tự (95 đoạn) | **−48% chữ** ⚠️ |

## Cuộn transcript 2 giờ (1.500 đoạn, chế độ Song song)

| Chỉ số | Trước (FlatList) | Sau (FlashList) |
|---|---|---|
| Khung hình giật khi vuốt (80 lần) | 0 / 13.664 | 1 / 13.166 |
| Ảnh chụp có danh sách trống sau mỗi lần vuốt | 0 / 80 | 0 / 80 |
| Bộ nhớ PSS sau khi cuộn | 450 MB | 372 MB (**−17%**) |

## Hỏi đáp (cùng máy chủ, 5 câu, cuộc họp vừa ghi)

| | Trung vị | Khoảng |
|---|---|---|
| Endpoint thường — chờ trọn câu trả lời | 2,36 s | 2,17–2,70 s |
| Endpoint luồng — tới chữ đầu tiên | 2,34 s | 1,74–2,59 s |
| Endpoint luồng — trọn câu trả lời | 2,35 s | 1,76–2,60 s |

Gần như không khác: câu trả lời ngắn (1–2 câu, JSON có cấu trúc), thời gian chủ yếu là truy hồi + độ trễ token đầu của
Gemini. Luồng chỉ có lợi rõ với câu trả lời dài.

## Kết luận cho hồ sơ — chỉ ghi điều số liệu chứng minh

- **Có cải thiện, ghi được:** màn ghi âm giật ít hơn (21,8% → 13,4% khung giật, p99 42 → 29 ms, vẽ nhiều hơn 51% khung);
  Java heap −56% khi ghi; bộ nhớ khi cuộn transcript dài −17%.
- **VAD giảm 58–59% dữ liệu gửi lên và phút Gemini — nhưng làm mất ~48% chữ** trên kịch bản này (nhiều câu bị cụt cả
  đầu lẫn đuôi). Chưa đạt; phải giữ tắt mặc định và tìm nguyên nhân (ngưỡng so với giọng TTS qua mic ở 30 cm, hoặc cách
  Gemini Live xử lý sau mỗi `audioStreamEnd`) trước khi ghi vào hồ sơ như một cải thiện.
- **Không ghi:** "tiết kiệm pin" (batterystats 10 phút: 40,1 vs 40,2 mAh), "cuộn mượt hơn" (bản cũ đã không giật, không ô
  trống trên máy này), "hỏi đáp nhanh hơn" (chữ đầu tiên ≈ trọn câu).

## Phát hiện ngoài phạm vi

- **Chế độ luồng của bản gốc dồn transcript vào một đoạn khổng lồ** (5.298 ký tự cho 9 phút); ở lần đo đầu, 7,5 phút luồng
  chỉ để lại 62 ký tự. Bản mới tách đoạn theo khoảng lặng (nhờ `stt_idle`) nhưng mất chữ như trên. Cần sửa riêng bộ ghép
  đoạn ở chế độ luồng.
- **Luồng kết thúc vì `TOKEN_EXPIRED`** khi access token hết hạn giữa chừng (log mới thêm ở `SttStream.fail`). Lần đo bản gốc
  đầu tiên đứt ở phút 6 rồi lùi về chế độ đoạn — nhiều khả năng cùng lý do, bản gốc nối lại không thành.
- Pool khóa Gemini có ít nhất một khóa không hợp lệ (#10).

## Chưa kiểm được

- File DB trên máy có thật sự được mã hóa: bản release không `debuggable` (`run-as` bị từ chối). Đã thấy migration không
  làm hỏng gì (app vẫn đăng nhập, ghi và đồng bộ được). Cần một bản debug để đọc header file.
- Chế độ nhận diện trên máy, iOS, máy tầm trung; số đo một lần (không lặp lại) — chênh lệch nhỏ (CPU, pin) nằm trong nhiễu.
