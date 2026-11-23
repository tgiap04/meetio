# Phase 00 — Đo nền trên máy thật

## Context Links
- [plan.md](plan.md) · [Biên bản tư vấn](../reports/brainstorm-2026-11-23-performance-network-security.md) §5
- `docs/nfr-verification.md` (các mục ⏳ "chưa đo trên máy thật")

## Overview
Ưu tiên P0 · pending · 1d. Lấy số liệu hiện trạng bằng kịch bản lặp lại được, để phase 08 đo lại y hệt.

## Key Insights
- Số đo phải lấy trên **bản release** (dev build có Metro + kiểm tra thêm, chậm hơn nhiều, số vô nghĩa).
- Âm thanh đầu vào phải giống nhau mỗi lần: phát **cùng một file ghi âm cuộc họp 60 phút** từ loa laptop,
  điện thoại đặt cố định cách 30 cm (đúng bối cảnh dùng chính ở `system-architecture.md` §2).
- Số render/giây đo bằng test Jest (chính xác, tự động) — không cần profiler trên máy; FPS và pin thì phải đo máy thật.

## Requirements
- Chức năng: bảng số nền cho từng chỉ số ở bảng dưới, cả Android và iOS, cả chế độ `on_device` và `server`.
- Phi chức năng: kịch bản ghi thành checklist để người khác lặp lại được.

## Architecture — chỉ số và cách đo

| Chỉ số | Phase dùng | Android | iOS |
|---|---|---|---|
| Khung hình giật khi ghi 60 phút | 01, 02 | `adb shell dumpsys gfxinfo <pkg> reset` trước, `... framestats` sau → % janky frames, p90/p99 frame time | Instruments → Animation Hitches |
| Blank area / FPS khi cuộn transcript 2 giờ | 02 | `gfxinfo` khi vuốt nhanh 10 lần từ đầu đến cuối | Instruments Hitches |
| Bộ nhớ sau 60 phút ghi | 01–03 | `dumpsys meminfo <pkg>` (PSS tổng, Java/Native heap) | Instruments Allocations |
| Thời gian luồng JS bận | 03 | Hermes sampling profiler (bản profiling) 60 giây giữa phiên | như Android |
| Pin 60 phút | 04 | `dumpsys batterystats --reset` → ghi → `dumpsys batterystats <pkg>` (mAh ước tính, thời gian radio active) | Xcode Energy Log / Organizer |
| Byte gửi lên (chế độ server) | 04 | `dumpsys netstats detail` theo uid | Instruments Network |
| Phút âm thanh gửi Gemini | 04 | `usage_records` (`operation='stt'`) qua `yarn workspace @meetio/api ops:metrics` | như Android |
| Thời gian tới câu trả lời hỏi đáp | 07 | Đồng hồ trong app (log dev) từ bấm gửi tới ký tự đầu tiên hiện | như Android |

## Related Code Files
- Tạo: `evidence/phase-00-baseline.md` (bảng số + model máy, phiên bản OS, build hash).
- Tạo: `evidence/phase-00-measurement-protocol.md` (checklist kịch bản).
- Tạo (nếu chưa có): dữ liệu seed cuộc họp 2 giờ ~1.500 đoạn kèm bản dịch — mở rộng `apps/api/src/database/seed.ts`
  thay vì viết script mới.

## Implementation Steps
1. Chọn thiết bị (hỏi người dùng nếu chưa chốt): 1 Android tầm trung (Android 13+), 1 iPhone (iOS 16.4+).
2. Viết `measurement-protocol.md`: build release, sạc 100% rồi rút sạc, tắt Wi-Fi tự động cập nhật, độ sáng cố định, file âm thanh.
3. Thêm cuộc họp seed 2 giờ vào `seed.ts` (cờ riêng để không ảnh hưởng seed hiện có).
4. Chạy kịch bản 60 phút × 2 chế độ × 2 nền tảng; cuộn transcript 2 giờ; hỏi 5 câu hỏi đáp cố định.
5. Ghi số vào `baseline.md`, kèm commit hash.

## Todo List
- [x] Chốt thiết bị
- [x] Protocol
- [x] Seed cuộc họp 2 giờ
- [x] Đo Android (on_device, server)
- [x] Đo iOS (on_device, server)
- [x] Ghi baseline.md

## Success Criteria
Mọi ô trong bảng chỉ số có số thật, có tên máy và commit hash. Ô nào không đo được thì ghi rõ lý do.

## Risk Assessment
- iPhone có thể không vào chế độ `server` (nhận diện trên máy có sẵn) → ép bằng cờ dev chỉ dùng khi đo, ghi rõ trong protocol.
- Pin dao động theo nhiệt độ → đo mỗi kịch bản 2 lần, lấy trung bình.

## Security Considerations
File âm thanh dùng để đo là nội dung giả, không phải cuộc họp thật. Không commit dữ liệu thật vào `evidence/`.

## Next Steps
Phase 01.
