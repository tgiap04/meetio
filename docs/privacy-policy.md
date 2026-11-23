# Chính sách quyền riêng tư của Meetio

Phiên bản đồng ý: 4 · Cập nhật: 05/10/2026

> **Cần bổ sung trước khi phát hành:** tên pháp lý của bên kiểm soát dữ liệu, địa chỉ, email liên hệ về dữ liệu cá
> nhân, và nơi đặt máy chủ. Các mục này để trống có chủ đích — không được điền thông tin phỏng đoán.
> **Điều kiện phát hành:** mục 6 khẳng định mọi kết nối dùng TLS — chỉ công bố bản này khi máy chủ production đã chỉ
> nhận HTTPS và app trỏ tới địa chỉ `https://` (NFR-03, chưa triển khai tại thời điểm viết).

Meetio giúp bạn ghi lại, chép lời, tóm tắt và hỏi đáp về các cuộc họp. Chính sách này nói rõ Meetio thu thập dữ liệu
gì, đưa dữ liệu đi đâu, giữ trong bao lâu và bạn có những quyền gì, theo Nghị định 13/2023/NĐ-CP về bảo vệ dữ liệu cá
nhân.

## 1. Dữ liệu Meetio thu thập

- **Tài khoản:** email, tên hiển thị, mật khẩu (chỉ lưu dạng băm) hoặc định danh tài khoản Google nếu bạn đăng nhập
  bằng Google.
- **Nội dung cuộc họp:** bản chép lời (văn bản) do điện thoại của bạn tạo ra — hoặc do máy chủ chuyển từ âm thanh
  thành chữ khi điện thoại không nhận diện offline được —, bản dịch (nếu bạn bật dịch), tiêu đề, thời gian và thời
  lượng cuộc họp, những chỉnh sửa bạn làm trên bản chép lời.
- **Kết quả AI:** tóm tắt, việc cần làm, các thực thể và quan hệ (người, dự án, chủ đề…) rút ra từ cuộc họp, lịch sử
  hỏi đáp của bạn.
- **Thiết bị:** mã nhận thông báo đẩy (push token) nếu bạn cho phép thông báo.
- **Trên điện thoại (Android):** một tệp tóm tắt nhỏ cho widget màn hình chính (trạng thái đăng nhập, đang ghi hay không, số việc cần làm, cuộc họp gần nhất; ẩn tiêu đề khi bạn bật khoá vân tay), nằm trong bộ nhớ riêng của app, không chứa mã đăng nhập hay bản chép lời. Khi ghi âm, app đọc chế độ âm thanh của hệ thống để biết có cuộc gọi và tự tạm dừng; app không đọc số điện thoại, nhật ký cuộc gọi hay quyền trạng thái điện thoại.
- **Mức sử dụng:** số token AI mỗi lượt xử lý, để tính hạn mức và chi phí.

## 2. Âm thanh khi nhận diện giọng nói

Thông thường việc nhận diện giọng nói chạy ngay **trên điện thoại** của bạn. Khi đó Meetio không ghi lại và không gửi
tệp âm thanh lên máy chủ; chỉ văn bản đã chép lời được gửi đi. Riêng điện thoại không nhận diện giọng nói offline được
(Meetio báo rõ ở màn hình cài đặt ghi âm), ứng dụng thu âm và gửi âm thanh liên tục lên máy chủ Meetio, nơi Google
(Gemini API) chuyển âm thanh đó thành chữ; khi cách gửi liên tục không dùng được, ứng dụng dự phòng bằng cách gửi từng
đoạn âm thanh ngắn khoảng 10 giây. Máy chủ Meetio không lưu âm thanh: âm thanh chỉ nằm trong bộ nhớ lúc xử lý và bị bỏ
ngay khi trả chữ về. Khi dùng đoạn âm thanh ngắn, tệp âm thanh tạm trên điện thoại được xóa ngay sau khi gửi, hoặc khi
mở lại ứng dụng nếu ứng dụng bị tắt giữa chừng. Chế độ này cần kết nối mạng.

## 3. Dữ liệu được gửi đi đâu

| Nơi nhận | Dữ liệu | Để làm gì |
|---|---|---|
| Máy chủ Meetio | Bản chép lời, bản dịch (nếu bạn bật dịch), tài khoản, kết quả AI, lịch sử hỏi đáp | Lưu trữ, đồng bộ giữa các thiết bị, tìm kiếm |
| Google (Gemini API) | Văn bản bản chép lời, câu hỏi của bạn | Chia đoạn và tạo vector tìm kiếm, rút thực thể, tóm tắt, trả lời câu hỏi; gói miễn phí nên Google có thể dùng nội dung này để cải thiện sản phẩm |
| Google ML Kit (chạy trên điện thoại) | Gói ngôn ngữ dịch do điện thoại tải từ Google; bản chép lời không được gửi cho Google để dịch | Dịch bản chép lời ngay trên điện thoại (nếu bạn bật dịch); bản dịch được lưu cùng cuộc họp trên máy chủ Meetio |
| Máy chủ Meetio và Google (Gemini API) | Âm thanh gửi liên tục (hoặc từng đoạn khoảng 10 giây khi dự phòng) — chỉ khi điện thoại không nhận diện giọng nói offline được | Chuyển thành chữ; Meetio không lưu âm thanh, còn Google có thể dùng âm thanh để cải thiện sản phẩm và người của Google có thể xem lại, theo điều khoản gói miễn phí của Gemini API |
| Expo (dịch vụ thông báo đẩy) | Mã thiết bị và một thông báo chung chung | Báo khi cuộc họp xử lý xong hoặc sắp bị xóa theo hạn lưu trữ. Thông báo không chứa tiêu đề hay nội dung cuộc họp |

Hiện Meetio dùng gói miễn phí của Gemini API. Theo điều khoản của Google cho gói này, Google có thể dùng nội dung được
gửi tới (văn bản bản chép lời và câu hỏi của bạn; cùng âm thanh nếu bạn dùng chế độ nhận diện qua máy chủ) để cải
thiện sản phẩm của họ, và người của Google có thể xem lại nội dung đó. Máy chủ Meetio vẫn không lưu âm thanh.

Trước khi gửi văn bản tới Gemini API, Meetio thay số điện thoại, email, số căn cước, số thẻ và số tài khoản ngân hàng mà nó nhận ra bằng một mã giữ chỗ: Google chỉ thấy mã này, còn máy chủ Meetio vẫn giữ nội dung gốc cho bạn. Cách nhận diện này có giới hạn — tên người, địa chỉ và những con số đọc không rõ ràng có thể không được thay — và không áp dụng cho âm thanh gửi đi ở chế độ nhận diện qua máy chủ.

Việc dịch (nếu bạn bật dịch) chạy trên điện thoại của bạn bằng Google ML Kit, không qua máy chủ Meetio hay Gemini API. Lần đầu dùng một ngôn ngữ, điện thoại tải gói ngôn ngữ của Google về máy; văn bản bản chép lời không được gửi tới Google để dịch. Bản dịch sau đó được gửi về máy chủ Meetio và lưu cùng cuộc họp.

Meetio không bán dữ liệu của bạn và không dùng nội dung cuộc họp để quảng cáo.

## 4. Thời gian lưu trữ

- Cuộc họp được giữ cho tới khi bạn xóa, hoặc tới hạn lưu trữ bạn chọn trong **Cài đặt** (số ngày tính từ lúc cuộc họp
  kết thúc). Trước hạn 7 ngày, Meetio gửi một thông báo nhắc; đến hạn, cuộc họp bị xóa hẳn cùng mọi dữ liệu gắn với nó.
- Xóa một cuộc họp là xóa hẳn: bản chép lời, tóm tắt, việc cần làm, lịch sử hỏi đáp của cuộc họp đó, và những thực thể
  không còn được nhắc ở cuộc họp nào khác.
- Xóa tài khoản: đăng nhập bị chặn ngay; toàn bộ dữ liệu bị xóa hẳn sau 30 ngày.

## 5. Quyền của bạn

Theo Nghị định 13/2023/NĐ-CP, bạn có quyền được biết, đồng ý hoặc rút lại sự đồng ý, truy cập, chỉnh sửa, xóa dữ liệu,
hạn chế xử lý và phản đối việc xử lý. Trong ứng dụng, bạn có thể xem và sửa bản chép lời, xóa từng cuộc họp, đặt hạn
lưu trữ, tắt thông báo và xóa tài khoản. Rút lại sự đồng ý nghĩa là ngừng ghi và xử lý cuộc họp mới; bạn có thể xóa
các cuộc họp đã có.

## 6. Bảo mật

Mọi kết nối tới máy chủ dùng mã hóa TLS. Mã đăng nhập được lưu trong vùng lưu trữ an toàn của điện thoại. Máy chủ chỉ
cho mỗi người đọc dữ liệu của chính mình. Nội dung bản chép lời, câu hỏi và câu trả lời không được ghi vào nhật ký hệ
thống.

Mỗi đoạn chép lời được lưu tạm trên điện thoại, trong một cơ sở dữ liệu được mã hóa, trước khi gửi lên máy chủ, và bị xóa khỏi máy ngay khi máy chủ xác nhận đã nhận — nhờ vậy mất mạng hay app bị đóng đột ngột cũng không mất nội dung. Khóa giải mã nằm trong vùng lưu trữ an toàn của chính điện thoại này và không rời khỏi máy. Trên Android, dữ liệu tạm này bị loại khỏi bản sao lưu tự động của thiết bị. Trên iOS, phần chưa kịp gửi có thể nằm trong bản sao lưu iCloud của chính bạn ở dạng đã mã hóa, không đọc được trên máy khác. Danh sách cuộc họp, bản chép lời và việc cần làm bạn đã mở được giữ trong cùng cơ sở dữ liệu mã hóa đó để xem khi không có mạng, tối đa 7 ngày, và bị xóa khi bạn đăng xuất. Bạn có thể bật khoá vân tay trong **Cài đặt**; khi bật, ảnh xem trước của app ở màn hình đa nhiệm bị làm trống.

## 7. Đồng ý

Trước lần ghi đầu tiên, và mỗi khi nội dung đồng ý thay đổi, Meetio hỏi bạn đồng ý với việc xử lý nêu trên. Không đồng
ý thì bạn không thể ghi cuộc họp mới.
