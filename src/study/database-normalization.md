# Chuẩn hóa 1NF, 2NF, 3NF

## I. Lý thuyết

### Chuẩn hóa để làm gì?

Chuẩn hóa giúp mỗi dữ kiện có **một nơi lưu có thẩm quyền**. Nếu tên bạn đọc được chép vào nhiều dòng mượn, đổi tên phải sửa nhiều chỗ. Sửa sót một dòng sẽ làm hai phiếu hiển thị hai tên khác nhau. Bảng gộp cũng có thể buộc phải tạo một lượt mượn mới lưu được sách, hoặc làm mất thông tin sách khi xóa dòng mượn cuối cùng. Đó là các lỗi phát sinh khi **thêm, sửa và xóa** dữ liệu.

Trước khi tách bảng, cần biết **khóa ứng viên** và **phụ thuộc hàm**. Khóa ứng viên là tập cột ít nhất đủ để xác định một dòng. Khi nói `MaSach → TenSach`, ta đang nói mỗi mã sách luôn xác định một tên sách. Quy tắc này phải đến từ nghiệp vụ. Hai dòng mẫu trùng tên chưa đủ để kết luận tên là khóa.

### 1NF — Tách danh sách lặp thành các dòng

Giả sử quản lý thư viện có dữ liệu ban đầu như sau.

| Mã phiếu | Ngày mượn | Mã bạn đọc | Tên bạn đọc | Danh sách sách |
| --- | --- | --- | --- | --- |
| P01 | 12/11 | B01 | An | S01 «CSDL» × 1, S02 «Mạng» × 2 |
| P02 | 13/11 | B01 | An | S01 «CSDL» × 1 |

**Vấn đề.** Ô Danh sách sách chứa nhiều mục. Muốn đếm tổng số cuốn S02 hoặc tìm mọi phiếu có S01, ta phải bóc danh sách trong từng ô.

**Cách chuyển.** Mỗi sách trên một phiếu trở thành một dòng, với một mã sách, một tên sách và một số lượng. Giả sử một mã sách chỉ xuất hiện một dòng trên mỗi phiếu thì khóa của bảng mới là **mã phiếu + mã sách**.

| Mã phiếu | Ngày mượn | Mã bạn đọc | Tên bạn đọc | Mã sách | Tên sách | Số lượng |
| --- | --- | --- | --- | --- | --- | --- |
| P01 | 12/11 | B01 | An | S01 | CSDL | 1 |
| P01 | 12/11 | B01 | An | S02 | Mạng | 2 |
| P02 | 13/11 | B01 | An | S01 | CSDL | 1 |

Dữ liệu đã có thể lọc, đếm và ràng buộc theo từng dòng sách. Tên người mượn, ngày và tên sách vẫn lặp, nên cần xét tiếp chúng phụ thuộc vào phần nào của khóa.

### 2NF — Tách cột chỉ phụ thuộc một phần khóa

**Quy tắc.** Bảng đã đạt 1NF. Với mỗi khóa ứng viên, thuộc tính không nằm trong bất kỳ khóa ứng viên nào phải phụ thuộc vào **toàn bộ khóa**. Khi khóa gồm nhiều cột, thử bỏ từng phần xem giá trị còn lại đã xác định được cột đang xét chưa.

| Phụ thuộc trong ví dụ | Cách đọc | Đưa vào đâu |
| --- | --- | --- |
| Mã phiếu → Ngày mượn, mã bạn đọc, tên bạn đọc | Biết phiếu là đủ để biết các giá trị này. | Bảng `PHIEU_MUON` |
| Mã sách → Tên sách | Biết mã sách là đủ để biết tên. | Bảng `SACH` |
| Mã phiếu + mã sách → Số lượng | Cần biết cả phiếu lẫn sách. | Bảng `CHI_TIET_MUON` |

Sau bước này, lược đồ gồm ba bảng.

```text
PHIEU_MUON      (MaPhieu PK, NgayMuon, MaBanDoc, TenBanDoc)
SACH            (MaSach PK, TenSach)
CHI_TIET_MUON   (MaPhieu PK/FK, MaSach PK/FK, SoLuong)
```

Hai cột đánh dấu PK trong `CHI_TIET_MUON` tạo thành **một khóa ghép**. Khóa ngoại nối chi tiết về phiếu và sách. Tên sách giờ chỉnh tại bảng `SACH`, và sách mới có thể được lưu trước khi có ai mượn. Thêm cột `id` riêng vào bảng gộp cũng không xử lý được sự lặp nếu cặp mã phiếu và mã sách vẫn là một khóa ứng viên.

### 3NF — Tách thông tin đi vòng qua một cột khác

Trong bảng `PHIEU_MUON`, khóa `MaPhieu` đã xác định được mọi thông tin trên phiếu. Tên bạn đọc được xác định theo chuỗi sau.

```text
MaPhieu → MaBanDoc → TenBanDoc
```

**Vấn đề.** Tên là thông tin của bạn đọc. Nếu An đổi tên, tên bị chép lại trên mọi phiếu của người đó. Đây là **phụ thuộc bắc cầu** trong ví dụ này.

**Cách chuyển.** Tách mã và tên bạn đọc sang `BAN_DOC`. Phiếu chỉ giữ mã bạn đọc làm khóa ngoại.

```text
BAN_DOC         (MaBanDoc PK, TenBanDoc)
PHIEU_MUON      (MaPhieu PK, NgayMuon, MaBanDoc FK)
SACH            (MaSach PK, TenSach)
CHI_TIET_MUON   (MaPhieu PK/FK, MaSach PK/FK, SoLuong)
```

Bây giờ đổi tên chỉ sửa một dòng ở `BAN_DOC`. Khi cần in phiếu có đủ tên, truy vấn nối các bảng bằng khóa. **Đánh đổi** là có nhiều bảng hơn và phải nối dữ liệu ở một số truy vấn. Đổi lại, mỗi bảng có trách nhiệm rõ ràng và ít nguy cơ lưu mâu thuẫn.

Nhớ nhanh theo thứ tự **1NF tách nhóm lặp → 2NF đưa dữ liệu về đúng phần khóa → 3NF tách dữ kiện phụ thuộc bắc cầu**.

## II. Áp dụng vào đồ án IoT

| Ý vừa học | Ví dụ trong đồ án | Vì sao chọn cách lưu đó |
| --- | --- | --- |
| **1NF — Một dòng cho một sự kiện** | `ota_logs` lưu mỗi lần triển khai firmware thành một dòng, với một `controller_id` và một `firmware_id`. | Một gateway có thể cập nhật nhiều lần. Mỗi lần có trạng thái và tiến độ riêng để tra theo gateway hoặc firmware. |
| **2NF — Xét toàn bộ khóa ghép** | `daily_energy_usage` có khóa duy nhất theo **thiết bị + ngày**, ngoài khóa chính `id`. | `total_kwh` thay đổi theo cả thiết bị lẫn ngày. Tên thiết bị chỉ phụ thuộc thiết bị, nên để trong `devices`. |
| **3NF — Tra dữ kiện qua bảng sở hữu nó** | `users` giữ `role_id`. Tên vai trò nằm trong `roles`. | Tên vai trò phụ thuộc mã vai trò. Đổi tên một vai trò chỉ sửa ở `roles`. |

### Những chỗ được thiết kế theo yêu cầu riêng

- **JSONB trong luật và dashboard.** `rules.condition` và `dashboard_configs.widgets` lưu cấu trúc gồm nhiều mục trong một cột. Đồ án đọc và ghi chúng như một khối cấu hình. Nếu cần quản lý từng điều kiện hoặc ô hiển thị như một dòng có khóa ngoại riêng, có thể tách chúng thành bảng con. Cách lưu hiện tại không đủ căn cứ để tuyên bố toàn bộ schema đạt 1NF–3NF nghiêm ngặt.
- **Phòng của thiết bị.** `devices.space_id` có ý nghĩa riêng với thiết bị độc lập và thiết bị ngừng hoạt động sau khi gỡ gateway. Với thiết bị đang vận hành qua gateway đã kích hoạt, backend phải giữ phòng của hai bên trùng nhau theo nghiệp vụ.
- **Tên trong thông báo.** `notifications.system_name` là tên được ghi lúc phát sinh sự kiện. Giữ tên ở dòng thông báo giúp đọc lại lịch sử sau khi hệ thống đổi tên. Tên này mang ý nghĩa khác với tên hiện tại trong `systems`.

Khi tự rà một bảng của đồ án, hãy hỏi theo thứ tự **một dòng đại diện cho gì**, **những cột nào xác định dòng**, rồi **mỗi thông tin thực sự phụ thuộc vào cái gì**. Sau đó mới quyết định tách bảng hay giữ dữ liệu vì một yêu cầu cụ thể, chẳng hạn lưu tên tại thời điểm phát sinh.
