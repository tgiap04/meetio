# Phase 07 — SSE cho hỏi đáp + đọc offline

## Context Links
- API: `apps/api/src/qa/qa.controller.ts` (`POST meetings/:id/qa`, `POST qa`), `qa.service.ts`, `answer-generator.ts`, `ai/gemini.client.ts`
- Mobile: `src/api/qa.ts`, `src/components/qa/`, `src/query/query-client.ts`, `node_modules/expo/build/winter/fetch` (`expo/fetch`)
- Phase 05 (DB mã hóa) · Phase 06 (redaction trong luồng)

## Overview
Ưu tiên P2 · pending · 2d. **API công khai mới** (endpoint luồng) → kiểm hợp đồng, xác thực, phân quyền chủ sở hữu, hạn mức.
Phần đọc offline cắt được nếu thiếu thời gian (xem plan.md).

## Key Insights
- Hỏi đáp p95 thật 3,1–3,8 s cho trọn câu; với luồng, người dùng thấy chữ đầu tiên sớm hơn nhiều.
- Hỏi đáp là `POST` (có thân câu hỏi) → không dùng `@Sse()` của NestJS (chỉ GET); ghi `text/event-stream` trực tiếp lên response Express.
- React Native không có `EventSource`; `expo/fetch` (có trong Expo 57) hỗ trợ đọc thân phản hồi dạng luồng → không thêm thư viện.
  Kiểm lại trong `node_modules/expo` ở bước 1.
- **Vì sao SSE mà không dùng socket.io đã có:** luồng một chiều, gắn với một request, đi qua xác thực HTTP và hạn mức hiện có,
  không phụ thuộc trạng thái phòng socket. Ghi lý do này trong hồ sơ.
- Redaction (phase 06) với luồng: token có thể bị cắt ngang giữa hai mảnh → bộ khôi phục phải đệm phần đuôi có thể là token dở.
- Đọc offline: TanStack Query chưa lưu xuống đĩa → mất mạng là Thư viện trống. Lưu vào **DB đã mã hóa** của phase 05.

## Requirements
- `POST .../qa?stream=1` (hoặc header `Accept: text/event-stream`) trả sự kiện `delta` (đoạn chữ đã khôi phục PII), `done`
  (id câu trả lời đã lưu + trích dẫn), `error` (mã lỗi hiện có). Không có `stream` → hành vi cũ y nguyên (tương thích ngược).
- Lưu câu trả lời vào lịch sử **một lần** khi xong; usage ghi đúng token khi xong; client ngắt giữa chừng → hủy lượt gọi Gemini, ghi usage phần đã tiêu, không lưu câu trả lời dở.
- Mobile hiện chữ tăng dần; mất kết nối giữa chừng → hiện lỗi + nút thử lại (gọi lại toàn bộ).
- Đọc offline: Thư viện, chi tiết cuộc họp, transcript đã mở gần đây xem được khi tắt mạng; cache lưu bảng `query_cache` trong
  `meetio-queue.db`; giới hạn 7 ngày / 50 MB; **đăng xuất xóa cache**; chỉ lưu query khóa theo danh sách trắng (không lưu kết quả tìm kiếm).

## Architecture
```
API: QaController(stream) → QaService.answerStream() → GeminiClient.generateTextStream({redact})
       → StreamingRestorer (đệm token dở) → res.write("event: delta\ndata: …\n\n") … → event: done
Mobile: api/qa-stream.ts (expo/fetch, parse SSE thuần) → hook useQaStream → QA thread hiển thị dần
        query-persister.ts (SQLite, dehydrate/hydrate danh sách trắng) → PersistQueryClientProvider
```
Parser SSE viết thuần (~40 dòng, có test) thay vì thêm thư viện.

## Related Code Files
- API tạo/sửa: `qa.controller.ts`, `qa.service.ts`, `answer-generator.ts`, `gemini.client.ts` (`generateTextStream`), `ai/pii/streaming-restorer.ts`, e2e `qa` mới cho luồng, `docs/api-spec.md`, OpenAPI
- Mobile tạo: `src/api/qa-stream.ts`, `src/api/sse-parser.ts`, `src/hooks/use-qa-stream.ts`, `src/query/query-persister.ts` (+ test)
- Mobile sửa: `src/components/qa/*`, `src/query/query-client.ts`, `app/_layout.tsx`, luồng đăng xuất, `package.json` (`@tanstack/query-persist-client-core` cùng phiên bản với react-query)

## Implementation Steps
1. Kiểm `expo/fetch` đọc luồng trên Android + iOS (màn thử với endpoint giả); không được → dừng, báo người dùng (phương án: dùng socket.io sẵn có).
2. **Test đỏ** `sse-parser` (mảnh cắt giữa dòng, nhiều sự kiện một mảnh, `\r\n`, dòng `:` chú thích) và `streaming-restorer` (token bị cắt qua 2–3 mảnh, token lạ, kết thúc khi còn đệm).
3. **Test đỏ e2e API:** luồng trả `delta…done`; chủ sở hữu khác → 404 như endpoint cũ; chưa đồng ý → 403; hạn mức → 429 trước khi gọi Gemini;
   client ngắt → không lưu câu trả lời, usage ghi đúng; không có `stream` → phản hồi cũ không đổi; log không chứa câu hỏi/câu trả lời (mở rộng `privacy.e2e`).
4. Cài API.
5. Cài mobile luồng hỏi đáp + test hook (fetch giả).
6. **Test đỏ** persister: hydrate sau khởi động lại; query ngoài danh sách trắng không lưu; quá hạn bị bỏ; đăng xuất xóa sạch; người dùng khác đăng nhập không thấy cache người trước.
7. Cài persister.
8. Đo thời gian tới chữ đầu tiên (5 câu cố định) và kiểm tắt mạng mở Thư viện → `evidence/phase-07-sse-offline.md`.

## Todo List
- [ ] Kiểm expo/fetch streaming
- [ ] Test + parser + restorer
- [ ] Test e2e + API luồng
- [ ] Mobile luồng hỏi đáp
- [ ] Test + persister (đăng xuất, đổi người dùng)
- [ ] Đo + evidence

## Success Criteria
Chữ đầu tiên < 1,5 s (ghi số so với baseline 3,1–3,8 s trọn câu); endpoint cũ không đổi (test cũ xanh); Thư viện mở được khi tắt mạng; cache không lộ sang người dùng khác.

## Risk Assessment
- Proxy/hạ tầng gom đệm phản hồi làm mất tính luồng → đặt `X-Accel-Buffering: no`, `Cache-Control: no-cache`, tắt nén cho route này.
- `throttler` / interceptor đóng gói phản hồi JSON có thể chặn ghi luồng → kiểm thứ tự interceptor.

## Security Considerations
Cùng guard xác thực + kiểm chủ sở hữu như endpoint cũ. Cache trên máy nằm trong DB mã hóa; xóa khi đăng xuất.

## Next Steps
Phase 08.
