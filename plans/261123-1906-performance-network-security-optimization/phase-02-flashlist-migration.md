# Phase 02 — FlashList v2 cho transcript và thư viện

## Context Links
- `src/components/recording-live/live-transcript-list.tsx` · `src/components/transcript/real-transcript-screen.tsx`
- `app/(app)/(tabs)/library.tsx` · `src/hooks/use-scroll-to-initial-seq.ts`

## Overview
Ưu tiên P2 · pending · 1.5d. Chỉ ba danh sách có thể dài: transcript live, transcript cuộc họp, thư viện.
Các FlatList ngắn còn lại (picker, entities, actions) **giữ nguyên** — đổi không đo được lợi ích.

## Key Insights
- Transcript 2 giờ ≈ 1.500 đoạn, chiều cao khác nhau (bản dịch, nhãn gián đoạn) — đúng trường hợp FlashList tái
  sử dụng ô có lợi.
- `@shopify/flash-list` **chưa cài**; tương thích với RN 0.86 / Expo 57 / kiến trúc mới **chưa kiểm** → bước 1 là spike.
- Danh sách live có logic "theo dòng mới nhất" dựa vào `onContentSizeChange` + `scrollToEnd`; FlashList v2 có
  `maintainVisibleContentPosition` (`autoscrollToBottomThreshold`, `startRenderingFromBottom`) — có thể thay một phần logic tự viết.
- `use-scroll-to-initial-seq.ts` dùng `scrollToIndex` của FlatList — phải kiểm API tương đương.

## Requirements
- Ba danh sách chạy FlashList; mọi test hành vi hiện có giữ xanh (theo dòng mới nhất, đếm dòng chưa đọc, cuộn tới seq ban đầu, vuốt xóa ở thư viện).
- Không ô trống quá 1 khung khi vuốt nhanh transcript 2 giờ trên máy tầm trung.

## Architecture
FlashList thay thế tại chỗ; `keyExtractor` theo `seq`/`id` như cũ; `getItemType` tách dòng có/không bản dịch để tái
sử dụng ô đúng loại. Không thêm lớp bọc chung (YAGNI — 3 chỗ dùng, cấu hình khác nhau).

## Related Code Files
- Sửa: 3 file danh sách ở trên, `use-scroll-to-initial-seq.ts`, `apps/mobile/package.json`, `jest.setup.ts` (nếu FlashList cần mock kích thước)
- Test: test hiện có của ba danh sách

## Implementation Steps
1. **Spike (≤ 2 giờ):** đọc `node_modules/@shopify/flash-list` README + `package.json` (peerDependencies), cài, build
   release Android + iOS với một màn thử. Không build được hoặc cần React Native khác → dừng, ghi `evidence/phase-02-spike.md`, báo người dùng.
2. Chuyển `real-transcript-screen.tsx` trước (không có logic follow) — chạy test của nó.
3. Chuyển `library.tsx` (kiểm vuốt xóa với gesture handler).
4. Chuyển `live-transcript-list.tsx`; giữ nguyên test follow/unread; nếu `maintainVisibleContentPosition` làm được
   việc follow thì bỏ code tự viết tương ứng, test vẫn phải xanh.
5. Typecheck + test nhóm `transcript`, `recording-live`, `library`.
6. Đo blank area / janky frames khi cuộn transcript seed 2 giờ, và bộ nhớ → `evidence/phase-02-flashlist.md`.

## Todo List
- [ ] Spike tương thích
- [ ] Transcript cuộc họp
- [ ] Thư viện
- [ ] Transcript live
- [ ] Đo máy thật

## Success Criteria
Spike qua; test xanh; số janky frames/bộ nhớ khi cuộn transcript 2 giờ tốt hơn baseline (ghi số).

## Risk Assessment
- Spike thất bại → giữ FlatList, tối ưu bằng `getItemLayout` không làm được (chiều cao động) → ghi kết luận trung thực
  vào hồ sơ thay vì ép. Đây là kết quả hợp lệ.
- Test Jest của FlashList cần kích thước layout giả — theo hướng dẫn testing trong README của gói.

## Security Considerations
Không có.

## Next Steps
Phase 03.
