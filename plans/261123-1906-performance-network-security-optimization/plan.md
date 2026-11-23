---
title: "Tối ưu hiệu năng, điện năng, mạng và bảo mật — có số đo trước/sau"
description: "Sáu hạng mục tối ưu ánh xạ vào vấn đề có thật của Meetio (render màn ghi âm, FlashList, ring buffer, VAD, SQLCipher, PII redaction, SSE + đọc offline), mỗi hạng mục có số đo trên máy thật cho hồ sơ dự án."
status: in-progress
priority: P1
effort: 15d
branch: main
tags: [performance, battery, network, security, mobile, api]
blockedBy: []
blocks: []
created: 2026-11-23
---

# Tối ưu hiệu năng, điện năng, mạng và bảo mật

## Overview

Hướng C đã duyệt ở [biên bản tư vấn](../reports/brainstorm-2026-11-23-performance-network-security.md):
mỗi từ khóa trong đề xuất (đa luồng, ring buffer, FlashList, Dirty Rectangle, VAD, SSE, offline-first,
mã hóa, PII redaction) được gắn vào **một vấn đề có thật trong mã**, làm thật, và chứng minh bằng
**số đo trước/sau trên máy thật** (một Android tầm trung + một iPhone). Không có số đo thì không ghi
vào hồ sơ.

Ràng buộc đã chốt: mã hóa **khi lưu** (không E2E — giữ AI phía máy chủ); che PII **trước khi gửi
Gemini**, DB giữ bản gốc; chạy trên **cả Android và iOS**.

Phần đã có, **không làm lại**: hàng đợi ghi offline (SQLite, `seq`, ack sau COMMIT, bulk), WebSocket
`/meeting-room` và `/stt-stream`, foreground service.

## Phases

| Phase | Name | Status |
|-------|------|--------|
| 0 | [Đo nền trên máy thật](./phase-00-baseline-measurement.md) | Completed |
| 1 | [Cô lập render màn ghi âm, waveform trên luồng UI](./phase-01-recording-screen-render-isolation.md) | In Progress |
| 2 | [FlashList v2 cho transcript và thư viện](./phase-02-flashlist-migration.md) | In Progress |
| 3 | [Ring buffer cấp phát sẵn + xử lý PCM ngoài luồng JS](./phase-03-ring-buffer-and-off-js-audio.md) | In Progress |
| 4 | [VAD cho chế độ nhận diện máy chủ](./phase-04-voice-activity-detection.md) | In Progress |
| 5 | [Mã hóa SQLite trên máy (SQLCipher) + mã hóa đĩa Postgres](./phase-05-sqlcipher-at-rest-encryption.md) | In Progress |
| 6 | [PII redaction trước mọi lượt gọi Gemini](./phase-06-pii-redaction-before-gemini.md) | In Progress |
| 7 | [SSE cho hỏi đáp + đọc offline](./phase-07-sse-qa-streaming-and-offline-read.md) | In Progress |
| 8 | [Đo lại, cập nhật tài liệu và NFR](./phase-08-remeasure-and-docs.md) | In Progress |

**Effort:** 0: 1d · 1: 1d · 2: 1.5d · 3: 2d · 4: 2d · 5: 2d · 6: 2.5d · 7: 2d · 8: 1d.
**Vùng an toàn trọng yếu:** 5 (migration, dữ liệu cá nhân, khóa) · 6 (dữ liệu cá nhân, hợp đồng AI) · 7 (API công khai mới).

## Phụ thuộc chính

- **00 trước mọi phase** — không có số nền thì không có "trước/sau".
- 01 → 02 (02 dựng lại `LiveTranscriptList` trên nền đã cô lập render ở 01).
- 03 → 04 (VAD lấy pre-roll 300 ms từ ring buffer của 03, chạy trên cùng worklet runtime).
- 05 → 07 (cache đọc offline của 07 nằm trong DB đã mã hóa của 05).
- 06 độc lập với mobile; làm song song với 03–05 được nếu có người.
- 08 sau cùng, cùng kịch bản và thiết bị với 00.

**Cắt bỏ nếu thiếu thời gian (theo thứ tự):** 07 phần đọc offline → 03 phần worklet runtime (giữ ring
buffer). 00, 05, 06, 08 không cắt.

## Quy ước chung cho mọi phase

- Bằng chứng (số đo, ảnh chụp, log) lưu ở `evidence/` của plan này, tên `phase-XX-<nội dung>.md`.
- Test viết trước, thấy đỏ trên assertion rồi mới sửa (`testing-policy.md`).
- Lệnh kiểm: `yarn workspace @meetio/mobile typecheck && yarn workspace @meetio/mobile test <phạm vi>`;
  API: `yarn workspace @meetio/api typecheck && yarn workspace @meetio/api test:unit <phạm vi>`.
- File mã < 200 dòng; tên kebab-case mô tả rõ mục đích.
