# Phase 06 — PII redaction trước mọi lượt gọi Gemini

## Context Links
- `apps/api/src/ai/gemini.client.ts` (`generateText`, `embed`, `transcribeAudio`)
- Nơi gọi: `graph/extract-step.handler.ts:71`, `summaries/summary-generator.ts:94`, `qa/answer-generator.ts:65`,
  `chunking/embed-step.handler.ts:33`, `graph/resolve-step.handler.ts:91`, `qa/retriever.ts:57-58`, `search/search.service.ts:29`
- `privacy.e2e` (mẫu quét log) · `docs/privacy-policy.md`

## Overview
Ưu tiên P0 · pending · 2.5d. **Vùng an toàn trọng yếu** (dữ liệu cá nhân, hợp đồng với nhà cung cấp AI): chạy đủ nhóm
test `ai/`, `pipeline/`, `qa/`, `search/`, `summaries/`, `graph/`, `chunking/` + e2e privacy; tối đa 5 đột biến.

## Key Insights
- Mọi lượt gọi văn bản đi qua `GeminiClient` → có một điểm chặn duy nhất, nhưng **khôi phục** phải biết bảng ánh xạ của
  chính lượt gọi đó → che/khôi phục đặt ở `GeminiClient`, mỗi lượt gọi tự có bảng ánh xạ từ chính đầu vào.
- **Token tất định theo chủ sở hữu:** `⟦PHONE_<8 hex của HMAC(secret, ownerId, giá trị chuẩn hóa)>⟧`. Cùng một số điện
  thoại ở đoạn nào, câu hỏi nào cũng ra cùng token → nhúng vector của đoạn và của câu tìm kiếm vẫn khớp nhau, giảm
  đáng kể đánh đổi đã nêu ở biên bản. Khác chủ sở hữu → khác token (không liên kết chéo người dùng).
- Mô hình chỉ có thể sinh token đã thấy ở đầu vào → khôi phục bằng bảng ánh xạ của lượt gọi; token lạ (mô hình bịa) giữ nguyên.
- Nhận diện giọng nói hay ra số dạng chữ ("không chín một hai…") → chuẩn hóa chuỗi ≥ 9 chữ số đọc bằng chữ (tiếng Việt,
  tiếng Anh) sang số chỉ để **phát hiện**, rồi che đúng đoạn văn bản gốc tương ứng.
- **Ngoài phạm vi, ghi rõ:** âm thanh của chế độ `server` (`transcribeAudio`, Gemini Live) — không che được bằng văn bản;
  tên người — regex không bắt được, dùng Gemini để tìm PII là tự gửi PII đi.

## Requirements
- Phát hiện: email; SĐT Việt Nam (`0` hoặc `+84`/`84`, 10 số, cho phép khoảng trắng/chấm/gạch); CCCD 12 số; số thẻ
  13–19 số **qua kiểm Luhn**; số tài khoản ngân hàng 8–15 số chỉ khi có từ khóa gần đó ("số tài khoản", "STK", "account").
- Áp dụng cho: transcript/chunk trong prompt, câu hỏi người dùng, câu tìm kiếm, tên/mô tả thực thể đem nhúng.
- Kết quả `generateText` được khôi phục trước khi lưu DB/trả người dùng; `embed` không khôi phục (không có văn bản ra).
- Cờ cấu hình `PII_REDACTION_ENABLED` (mặc định bật) để đo A/B chất lượng.
- Log: chỉ ghi **số lượng** PII đã che theo loại (NFR-11), không ghi giá trị, không ghi token.

## Architecture
```
apps/api/src/ai/pii/
  pii-detectors.ts            // regex + Luhn + ngữ cảnh STK → spans {start,end,kind,normalized}
  spoken-number-normalizer.ts // "không chín một…" → chữ số, giữ ánh xạ vị trí về văn bản gốc
  pii-redactor.ts             // redact(text, ownerId) → {text, mapping}; restore(text, mapping)
GeminiClient.generateText({ ..., redact: { ownerId } })  → redact mọi phần văn bản → gọi → restore
GeminiClient.embed({ ..., redact: { ownerId } })         → redact → gọi
```
`ownerId` đã có sẵn trong attribution của lượt gọi (dùng cho `usage_records`) — kiểm ở bước 1; không có thì truyền thêm
từ nơi gọi. Secret HMAC: biến môi trường mới `PII_TOKEN_SECRET` (bắt buộc ở production, khởi động thất bại nếu thiếu).

## Related Code Files
- Tạo: 3 file trong `apps/api/src/ai/pii/` + test `.spec.ts`
- Sửa: `gemini.client.ts`; 7 nơi gọi (chỉ thêm `redact`); `.env.example`; `load-env.ts` (kiểm biến)
- Sửa: `privacy.e2e` (thêm quét prompt), `docs/privacy-policy.md` + bản trong app, `docs/system-architecture.md`, `docs/api-spec.md` (nếu ghi biến môi trường)

## Implementation Steps
1. Đọc `gemini.client.ts` và 7 nơi gọi: chốt cấu trúc request (văn bản nằm ở trường nào), `ownerId` có sẵn chưa.
2. **Test đỏ detector** — biên: SĐT 9/10/11 số, `+84 912 345 678`, `0912.345.678`; CCCD 12 số so với chuỗi ngày `202611231906`
   (ghi rõ đây là dương tính giả chấp nhận được hay cần loại); thẻ Luhn đúng/sai; STK có/không từ khóa; email có dấu chấm,
   dấu cộng; văn bản không có PII giữ nguyên byte-identical; tiếng Việt có dấu quanh PII không vỡ.
3. **Test đỏ chuẩn hóa số đọc:** "không chín một hai ba bốn năm sáu bảy tám" → che đúng cụm chữ gốc; chuỗi < 9 số không che.
4. **Test đỏ redactor:** cùng giá trị → cùng token trong và giữa các lượt gọi của một chủ sở hữu; khác chủ sở hữu → khác token;
   `restore(redact(x))` = x; token lạ giữ nguyên; giá trị chứa ký tự regex đặc biệt.
5. Cài 3 module.
6. Nối vào `GeminiClient` + 7 nơi gọi. **Test đỏ e2e** (mở rộng `privacy.e2e`): Gemini giả ghi lại mọi request; seed transcript
   chứa SĐT/email/CCCD/thẻ mẫu; chạy pipeline + hỏi đáp + tìm kiếm → không request nào chứa giá trị mẫu; tóm tắt và câu trả lời
   lưu trong DB chứa giá trị gốc (đã khôi phục).
7. Đột biến (≤ 5): bỏ redact ở `embed`; bỏ restore; Luhn luôn đúng; HMAC không gồm `ownerId`; bỏ redact câu hỏi — mỗi cái làm test đỏ.
8. Đo A/B với Gemini thật (`qa:check`, `graph:check`): chất lượng câu trả lời và tóm tắt có/không redaction trên bộ câu hỏi cố định
   → `evidence/phase-06-pii.md`. Cập nhật chính sách quyền riêng tư (nêu rõ phạm vi và ngoài phạm vi).

## Todo List
- [ ] Đọc client + nơi gọi
- [ ] Test + detector
- [ ] Test + chuẩn hóa số đọc
- [ ] Test + redactor (token tất định, restore)
- [ ] Nối GeminiClient + 7 nơi gọi
- [ ] e2e quét prompt
- [ ] Đột biến
- [ ] A/B chất lượng + chính sách + evidence

## Success Criteria
e2e: 0 giá trị PII mẫu trong mọi request tới Gemini; dữ liệu lưu và hiển thị vẫn là bản gốc; mọi đột biến bị bắt; chất lượng hỏi đáp không giảm đáng kể (ghi số).

## Risk Assessment
- Dương tính giả (che nhầm số tiền, mã đơn hàng) làm tóm tắt kém → ngữ cảnh STK bắt buộc, Luhn cho thẻ; A/B ở bước 8 để thấy.
- Mô hình sửa token (bỏ ngoặc, đổi hoa thường) → restore không khớp → thêm prompt chỉ dẫn "giữ nguyên ⟦…⟧" và test với Gemini thật.
- Đổi `PII_TOKEN_SECRET` làm vector cũ và mới lệch token → ghi trong tài liệu vận hành: đổi secret cần chạy lại `reindex`.

## Security Considerations
Secret chỉ trong biến môi trường, không commit. Bảng ánh xạ chỉ sống trong bộ nhớ của một lượt gọi. Không log giá trị hay token.

## Next Steps
Phase 07.
