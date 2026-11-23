# Phase 08 — Đo lại, cập nhật tài liệu và NFR

## Context Links
- `evidence/phase-00-baseline.md`, `evidence/phase-00-measurement-protocol.md`
- `docs/nfr-verification.md`, `docs/system-architecture.md`, `docs/privacy-policy.md`, `docs/api-spec.md`, `docs/api-spec-stt-stream.md`

## Overview
Ưu tiên P0 · pending · 1d. Cùng thiết bị, cùng protocol, cùng file âm thanh như phase 00 — chỉ khác commit.

## Requirements
- Bảng trước/sau cho mọi chỉ số của phase 00.
- Tài liệu khớp mã; mục ⏳ nào trong `nfr-verification.md` đã có số đo thì chuyển trạng thái, kèm số.

## Implementation Steps
1. Build release từ commit cuối; chạy đúng protocol phase 00.
2. Viết `evidence/phase-08-before-after.md`: bảng trước/sau, % thay đổi, ghi rõ chỉ số nào **không** cải thiện và lý do.
3. Cập nhật `nfr-verification.md` (NFR-02, 05, 09 và thêm dòng cho mã hóa khi lưu / PII nếu cần), `system-architecture.md`
   (ring buffer, VAD, SQLCipher, PII, SSE, cache offline), các đặc tả API đã đổi.
4. Chạy cổng cuối một lần trên cây hoàn chỉnh: typecheck + test mobile và API; báo exit code thật.
5. Cập nhật trạng thái plan.

## Todo List
- [ ] Đo lại
- [ ] Bảng trước/sau
- [ ] Cập nhật docs + NFR
- [ ] Cổng test cuối
- [ ] Trạng thái plan

## Success Criteria
Mỗi dòng trong hồ sơ dự án trỏ được tới một số trong `phase-08-before-after.md`.

## Risk Assessment
Điều kiện đo khác phase 00 (OS cập nhật, nhiệt độ) → ghi lại; nếu OS đã cập nhật thì đo lại baseline từ commit cũ trên OS mới.

## Security Considerations
Không đưa dữ liệu thật vào evidence.

## Next Steps
Đóng plan; `/tobi:capture-lessons`.
