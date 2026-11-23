# Phase 01 — Cô lập render màn ghi âm, waveform trên luồng UI

## Context Links
- `apps/mobile/app/(app)/recording-live.tsx` · `src/components/recording-live/live-transcript-list.tsx`
- `src/components/recording-live/waveform.tsx` · `src/recording/recording.store.ts` · `src/recording/recording-session.ts:90,116`

## Overview
Ưu tiên P1 · pending · 1d. Trong hồ sơ: "cô lập cập nhật tần số cao khỏi cây React; waveform cập nhật
trực tiếp trên luồng UI bằng shared value (tương đương Dirty Rectangle trong React Native)".

## Key Insights (đọc từ mã)
- `recording-live.tsx:33` subscribe `volume` ở cấp màn hình; `volume` đổi mỗi 150 ms (`meterIntervalMs`,
  `volumeChangeEventOptions.intervalMillis: 150`) → cả màn hình render lại ~6,7 lần/giây.
- Mỗi lần đó `LiveTranscriptList` nhận `onRetryTranslation` mới (arrow inline) và FlatList nhận
  `extraData={{...}}` mới → FlatList coi như dữ liệu đổi, dựng lại mọi dòng đang hiện.
- `useElapsedClock` (1 giây) cũng ở cấp màn hình → thêm 1 lần render/giây cho cả cây.
- Waveform giữ 50 giá trị trong React state, mỗi tick tạo mảng mới và dựng lại 50 `View`.
- `react-native-reanimated` 4.5.1 đã cài — không cần thêm thư viện.

## Requirements
- Khi chỉ `volume` hoặc đồng hồ đổi: `LiveTranscriptList` render **0 lần**.
- Waveform không đi qua React reconcile mỗi tick; hành vi giữ nguyên (50 thanh, phẳng khi `null`, chỉ ở chất lượng `high`).
- Không đổi hành vi theo dòng mới nhất / nút "Xuống dòng mới nhất".

## Architecture
- Các thành phần tự subscribe phần store của mình: `RecordingStatusBar` tự lấy đồng hồ; `Waveform` tự đọc
  `volume` qua `useRecordingStore.subscribe` (không qua hook gây render) và ghi vào `SharedValue<number[]>`
  (hoặc 50 shared value) — mỗi thanh dùng `useAnimatedStyle` đọc chiều cao của mình.
- `LiveTranscriptList` bọc `memo`; `extraData` tạo bằng `useMemo` theo đúng 3 phụ thuộc; callback `useCallback`.
- `renderItem` tách thành component `LiveTranscriptLine` bọc `memo`, so theo `line` + `translation` của dòng đó.

## Related Code Files
- Sửa: `recording-live.tsx`, `live-transcript-list.tsx`, `waveform.tsx`, `recording-status-bar.tsx`
- Tạo: `src/components/recording-live/live-transcript-line.tsx`
- Test: `live-transcript-list.test.tsx`, `waveform.test.tsx`, `recording-live-screen.test.tsx`

## Implementation Steps
1. **Test đỏ trước:** trong `recording-live-screen.test.tsx`, đếm render của `LiveTranscriptList` bằng `React.Profiler`
   (`onRender`); đổi `volume` 10 lần qua `useRecordingStore.setState` → kỳ vọng 0 lần render thêm. Tương tự cho tick đồng hồ (fake timers).
2. Test đỏ: một dòng mới chỉ render đúng dòng đó (`LiveTranscriptLine` đếm render theo `seq`).
3. Chuyển đồng hồ vào `RecordingStatusBar`; bỏ subscribe `volume` khỏi màn hình.
4. Viết lại `Waveform` dùng shared value + `useAnimatedStyle`; giữ `levelToRatio` (đã có test).
5. `memo` + `useMemo`/`useCallback` cho list; tách `LiveTranscriptLine`.
6. Chạy test nhóm `recording-live` + typecheck.
7. Đo trên máy theo protocol (janky frames khi ghi 60 phút) → `evidence/phase-01-render.md`.

## Todo List
- [ ] Test render-count màn hình (volume, đồng hồ)
- [ ] Test render-count theo dòng
- [ ] Đồng hồ vào status bar
- [ ] Waveform Reanimated
- [ ] memo/useMemo/useCallback + LiveTranscriptLine
- [ ] Đo máy thật, ghi evidence

## Success Criteria
Test render-count xanh (và đỏ trên mã cũ); % janky frames khi ghi giảm so với baseline (ghi số cụ thể).

## Risk Assessment
- Jest không chạy worklet thật → test waveform kiểm logic `levelToRatio` và việc ghi shared value, không kiểm vẽ; vẽ kiểm bằng mắt trên máy.
- `memo` sai phụ thuộc làm bản dịch không hiện → test hiện có của bản dịch phải xanh.

## Security Considerations
Không có.

## Next Steps
Phase 02.
