# Thiết kế CSDL toàn hệ thống

## 1. Mô tả hệ thống bằng ngôn ngữ tự nhiên

UPJ Grad IoT là hệ thống quản lý và điều khiển thiết bị IoT theo từng ngôi nhà hoặc địa điểm, trong đó mỗi **tài khoản** có thông tin đăng nhập, hồ sơ, trạng thái và một **vai trò**, còn mỗi **phiên làm mới** cần có thời hạn và khả năng thu hồi để theo dõi các phiên đã cấp. Một tài khoản có thể sở hữu nhiều **hệ thống**, mỗi hệ thống có tên, mô tả, cấu hình giá điện và nhiều **phòng**. Phòng dùng để nhóm những đối tượng người dùng quản lý, chẳng hạn phòng khách, phòng ngủ hoặc khu vườn. Mỗi **gateway** ESP32 có mã MAC, tên, thông tin đăng ký, trạng thái kết nối và phiên bản cấu hình hoặc firmware. Gateway đã gán được quản lý tại một phòng. Gateway chưa đăng ký hoặc đã gỡ đăng ký có thể chưa có phòng. Một gateway có thể quản lý nhiều **thiết bị** như đèn, quạt, cảm biến nhiệt độ hoặc rơ-le. Khi thiết bị đang hoạt động qua gateway đã kích hoạt, phòng quản lý của nó lấy theo phòng của gateway, kể cả khi thiết bị ngoài thực tế được đặt ở phòng khác và nối dây đến gateway đó. Chuyển phòng bằng thao tác sửa gateway sẽ chuyển cả cụm thiết bị đang gắn. Khi gỡ đăng ký, hệ thống ghi thiết bị ngừng hoạt động, giữ phòng cũ và giữ liên kết để có thể khôi phục nếu đăng ký lại đúng phòng. Nếu đăng ký lại ở phòng khác, các thiết bị cũ được tách khỏi gateway và vẫn nằm ở phòng cũ. Thiết bị độc lập có phòng được gán trực tiếp. Để dùng lại thông tin phần cứng, hệ thống quản lý **mẫu thiết bị** gồm loại, trình điều khiển, công suất định mức và yêu cầu chân kết nối. Thiết bị có thể tham chiếu một mẫu và lưu riêng tên, cấu hình chân hoặc địa chỉ I²C, trạng thái mong muốn theo lệnh và trạng thái thực tế đã báo về. Mỗi lần gateway gửi **số đo** hoặc trạng thái, hệ thống có thể ghi một bản ghi đo đạc thuộc thiết bị, gồm dữ liệu và thời điểm. Mỗi lần có **lệnh điều khiển**, hệ thống có thể ghi một bản ghi nhật ký gồm nội dung lệnh, loại lệnh, nguồn phát và thời điểm. Khi mất Internet, gateway vẫn có thể xử lý lệnh qua mạng nội bộ hoặc thực hiện cấu hình tự động hóa đã nhận nếu đủ điều kiện. Dữ liệu cần gửi bù được giữ tại gateway và chuyển lên khi kết nối trở lại, kèm định danh phiên khởi động và số thứ tự để nhận biết bản ghi đã xử lý. Chủ hệ thống có thể lưu nhiều **luật tự động hóa** trong một hệ thống. Một luật chứa các **điều kiện** đọc số đo hoặc trạng thái từ một hay nhiều thiết bị, cùng ngưỡng, khoảng nghỉ và mức ưu tiên khi cần. Khi thỏa điều kiện, luật có thể thực hiện một **hành động** lên một thiết bị đích, phát **thông báo**, hoặc thực hiện cả hai theo cấu hình. Luật có thể được bật, tắt và đồng bộ xuống gateway cho trường hợp chạy tại chỗ. Để theo dõi sử dụng điện, hệ thống dùng thông tin công suất và thời gian hoạt động để lưu **điện năng theo ngày** của từng thiết bị, gồm ngày, kWh, thời lượng và chi phí ước tính. Khi xem báo cáo theo hệ thống, các bản ghi được tổng hợp từ các thiết bị hiện thuộc hệ thống đang xem. Người dùng cũng có thể lưu **bố cục bảng điều khiển** riêng cho từng hệ thống hoặc dùng một bố cục toàn cục. Mỗi bố cục chứa các **ô hiển thị** với vị trí và cấu hình trình bày. Một ô có thể tham chiếu tới thiết bị để hiện trạng thái hoặc số đo. Khi thiết lập bằng AI, người dùng nhập **mô tả yêu cầu**, nhận **bản xem trước** các phòng và thiết bị đề xuất từ danh mục mẫu, rồi xác nhận mới tạo phòng và thiết bị. Thiết bị do bước xác nhận tạo ra được quản lý theo phòng và có thể được gán gateway sau. Đối với cập nhật từ xa, hệ thống quản lý từng **bản firmware** có phiên bản, tệp, thông tin phát hành và mã kiểm tra tệp. Một bản có thể được triển khai lên nhiều gateway và một gateway có thể nhận nhiều bản theo thời gian. Mỗi **lần triển khai** cần lưu gateway đích, bản firmware, trạng thái, tiến độ và lỗi nếu có. Tệp nhị phân được lưu ở kho tệp, còn cơ sở dữ liệu lưu thông tin để tìm và kiểm tra tệp. Khi luật phát thông báo hoặc gateway thay đổi trạng thái, hệ thống ghi thông báo vào **hộp thư** của người nhận, cùng loại sự kiện, tên hệ thống, tên đối tượng liên quan, thời điểm nhận và trạng thái đã đọc. Tên được lưu tại thời điểm ghi để nội dung lịch sử vẫn hiểu được khi đối tượng đổi tên. Mỗi người dùng có thể có một **liên kết Telegram** để ghép tài khoản với chat. Việc ghép cần có mã và thời hạn. Với mỗi thông báo đủ điều kiện gửi, hệ thống có thể tạo một **lần gửi Telegram** để theo dõi trạng thái, số lần thử và thời điểm thử lại. Mỗi nghiệp vụ vì vậy cần phân biệt thông tin lưu lâu dài, thông tin chỉ dùng trong lúc xử lý và thông tin tổng hợp từ các bản ghi đã có.

## 2. Trích danh từ và cụm danh từ

Đọc đoạn trên và gạch chân những gì hệ thống cần nhận biết, theo dõi hoặc lưu lại. Nhóm những từ cùng nghĩa để tránh tách một đối tượng thành nhiều tên. Ví dụ, gateway và bộ điều khiển ESP32 chỉ cùng một đối tượng trong mô hình này.

| Nhóm từ | Danh từ trích từ mô tả |
| --- | --- |
| Tài khoản | Tài khoản, hồ sơ, vai trò, phiên làm mới, thời hạn, trạng thái thu hồi |
| Vị trí và phần cứng | Hệ thống, phòng, gateway, mã MAC, phiên bản, thiết bị, mẫu thiết bị, loại, trình điều khiển, chân kết nối, địa chỉ I²C |
| Đo và điều khiển | Số đo, bản ghi đo đạc, lệnh điều khiển, bản ghi nhật ký, thời điểm, trạng thái mong muốn, trạng thái thực tế, phiên khởi động, số thứ tự |
| Tự động hóa | Luật, điều kiện, ngưỡng, khoảng nghỉ, mức ưu tiên, hành động, thiết bị nguồn, thiết bị đích |
| Điện năng và bảng điều khiển | Điện năng theo ngày, thiết bị, kWh, chi phí ước tính, bố cục, phạm vi, ô hiển thị, vị trí, bản báo cáo |
| Thiết lập AI | Mô tả yêu cầu, bản xem trước, phòng đề xuất, thiết bị đề xuất, mẫu thiết bị |
| Cập nhật từ xa | Bản firmware, phiên bản, tệp, mã kiểm tra, gateway đích, lần triển khai, trạng thái, tiến độ, lỗi |
| Thông báo | Hộp thư, thông báo, người nhận, loại sự kiện, đối tượng liên quan, thời điểm nhận, trạng thái đã đọc, liên kết Telegram, chat, lần gửi, số lần thử |

## 3. Quy đổi danh từ thành thực thể và thuộc tính

Một **thực thể** có bản ghi cần nhận diện riêng hoặc có vòng đời riêng. **Thuộc tính** là thông tin mô tả một bản ghi. Một tập giá trị linh hoạt có thể lưu trong JSONB khi dự án đọc, ghi nó như một phần cấu hình của bản ghi chính. Tên ở bước này là tên đối tượng nghiệp vụ. Tên bảng vật lý được chốt ở bước 6.

| Danh từ hoặc cụm danh từ | Quy đổi | Lý do |
| --- | --- | --- |
| Tài khoản, vai trò, phiên làm mới | Ba thực thể **Tài khoản**, **Vai trò**, **Phiên làm mới** | Nhiều tài khoản dùng chung một vai trò. Một tài khoản có thể có nhiều phiên với hạn dùng và trạng thái thu hồi riêng. Hồ sơ, tên đăng nhập và trạng thái là thuộc tính của tài khoản. |
| Hệ thống, phòng | Hai thực thể **Hệ thống**, **Phòng** | Hệ thống có chủ sở hữu. Phòng thuộc một hệ thống và có thể được thêm, đổi tên hoặc xóa mềm riêng. |
| Gateway, thiết bị, mẫu thiết bị | Ba thực thể **Gateway**, **Thiết bị**, **Mẫu thiết bị** | Gateway có MAC và vòng đời đăng ký. Thiết bị có định danh và trạng thái riêng. Mẫu dùng lại cho nhiều thiết bị. Chân kết nối, địa chỉ I²C và trạng thái thay đổi theo thiết bị, nên nằm trong cấu hình thiết bị. |
| Số đo, lệnh điều khiển | Hai thực thể **Bản ghi đo đạc**, **Bản ghi điều khiển** | Một thiết bị có nhiều sự kiện theo thời gian. Nội dung, phiên khởi động và số thứ tự là thuộc tính của bản ghi tương ứng. |
| Luật, điều kiện, hành động | Thực thể **Luật** cùng hai cấu trúc thành phần | Tên, mức ưu tiên, trạng thái và khoảng nghỉ thuộc luật. Điều kiện và hành động hiện được lưu bằng JSONB, cùng ID thiết bị đóng vai trò nguồn hoặc đích. |
| Điện năng theo ngày | Thực thể **Điện năng theo ngày** | Dữ liệu tổng hợp được lưu lại để tra cứu, mỗi thiết bị có tối đa một dòng mỗi ngày. kWh, thời lượng và chi phí là thuộc tính của dòng. |
| Bố cục, ô hiển thị | Thực thể **Bố cục bảng điều khiển** và danh sách ô thành phần | Mỗi bố cục có chủ sở hữu và phạm vi riêng. Các ô, vị trí và cài đặt hiển thị nằm trong JSONB của bố cục. |
| Mô tả AI, bản xem trước | Dữ liệu tạm của bước thiết lập | Khi xác nhận, kết quả sinh ra các bản ghi **Phòng** và **Thiết bị** từ mẫu sẵn có. Bản xem trước chưa hình thành một bảng riêng. |
| Bản firmware, lần triển khai | Hai thực thể **Bản firmware**, **Lần triển khai OTA** | Bản firmware được dùng lại. Từng lần triển khai có tiến độ, trạng thái và lỗi riêng. Đường dẫn và mã kiểm tra là thuộc tính của firmware. |
| Thông báo, liên kết Telegram, lần gửi | Ba thực thể **Thông báo**, **Liên kết Telegram**, **Lần gửi Telegram** | Nội dung hộp thư, trạng thái ghép chat và tiến độ gửi có vòng đời riêng. Hộp thư là tập thông báo của một người nhận, còn báo cáo là kết quả truy vấn dữ liệu. |

## 4. Xét bội số và sự phụ thuộc

Đọc bội số theo hai chiều. Một hệ thống có thể có từ 0 đến nhiều phòng, còn mỗi phòng phải thuộc đúng một hệ thống. Hợp thành mô tả thành phần có vòng đời phụ thuộc đối tượng chứa. Kết tập mô tả đối tượng có thể rời nhóm và vẫn tồn tại. Cách xóa vật lý trong PostgreSQL được ghi riêng ở bước 6.

| Quan hệ nghiệp vụ | Số lượng | Sự phụ thuộc |
| --- | --- | --- |
| Vai trò và tài khoản | Một vai trò có thể dùng cho nhiều tài khoản. Mỗi tài khoản có đúng một vai trò. | Tham chiếu danh mục. |
| Tài khoản và phiên làm mới | Một tài khoản có thể có nhiều phiên. Mỗi phiên gắn đúng một tài khoản. | Phiên phụ thuộc tài khoản. |
| Tài khoản và hệ thống | Một tài khoản có thể sở hữu nhiều hệ thống. Mỗi hệ thống có đúng một chủ sở hữu. | Quan hệ sở hữu. |
| Hệ thống và phòng, luật | Một hệ thống có thể có nhiều phòng và nhiều luật. Mỗi phòng hoặc luật thuộc đúng một hệ thống. | Phòng và luật phụ thuộc hệ thống. |
| Phòng và gateway | Một phòng có thể có nhiều gateway. Một gateway có tối đa một phòng tại một thời điểm. | Kết tập. Gateway có thể tồn tại trong lúc chưa gán phòng. |
| Phòng và thiết bị | Một phòng có thể quản lý nhiều thiết bị. Mỗi thiết bị có đúng một phòng trong schema. | Thiết bị phụ thuộc phòng quản lý. |
| Gateway và thiết bị | Một gateway có thể gắn nhiều thiết bị. Một thiết bị có tối đa một gateway. | Kết tập. Thiết bị độc lập có cấu hình và phòng riêng. |
| Mẫu và thiết bị | Một mẫu có thể được nhiều thiết bị dùng. Một thiết bị tham chiếu tối đa một mẫu. | Tham chiếu danh mục dùng lại. |
| Thiết bị và bản ghi đo, bản ghi lệnh, điện năng theo ngày | Mỗi thiết bị có thể phát sinh nhiều bản ghi. Mỗi bản ghi thuộc đúng một thiết bị. | Bản ghi phụ thuộc thiết bị. Điện năng giới hạn một dòng cho mỗi ngày và thiết bị. |
| Gateway và bản firmware | Một gateway có thể nhận nhiều bản firmware. Một bản firmware có thể dùng trên nhiều gateway. | Quan hệ **N–N**, mỗi lần dùng có kết quả riêng. |
| Tài khoản, hệ thống và bố cục | Một tài khoản có nhiều bố cục theo phạm vi. Mỗi bố cục có đúng một tài khoản và tối đa một hệ thống. | Bố cục toàn cục có thể không gắn hệ thống. Cặp tài khoản và phạm vi chỉ có tối đa một bố cục. |
| Người nhận, hệ thống và thông báo | Một người nhận hoặc hệ thống có thể liên quan nhiều thông báo. Mỗi thông báo có một người nhận và tối đa một hệ thống. | Hộp thư phụ thuộc người nhận. Thông báo có thể giữ lại khi hệ thống bị xóa. |
| Tài khoản và liên kết Telegram | Mỗi tài khoản có từ 0 đến 1 liên kết. Một liên kết thuộc đúng một tài khoản. | Quan hệ **1–0..1**. Liên kết có vòng đời ghép chat riêng. |
| Thông báo và lần gửi Telegram | Một thông báo có từ 0 đến 1 lần gửi được theo dõi. Lần gửi thuộc đúng một thông báo. | Quan hệ **1–0..1**. Số lần thử nằm trong cùng bản ghi gửi. |
| Luật, ô hiển thị và thiết bị | Một luật có thể đọc nhiều thiết bị nguồn và điều khiển tối đa một thiết bị đích. Một thiết bị có thể tham gia nhiều luật và xuất hiện trong nhiều bố cục. | Đây là quan hệ ở mức nghiệp vụ. Schema đang lưu các ID bên trong JSONB. |

Với **phòng – gateway – thiết bị**, cần phân biệt ba việc. Chọn phòng lúc sửa gateway là chuyển cả cụm. Gỡ đăng ký giữ liên kết cũ của thiết bị ở trạng thái ngừng hoạt động để có thể khôi phục. Đăng ký lại ở phòng khác thì tách thiết bị cũ và giữ chúng ở phòng cũ. Phòng của thiết bị được xét theo gateway khi thiết bị đang vận hành qua gateway đã kích hoạt.

## 5. Chuyển quan hệ N–N thành cấu trúc lưu trữ

**Gateway – firmware** là trường hợp cần bảng trung gian rõ nhất. Nếu chỉ lưu phiên bản hiện tại trên gateway, hệ thống sẽ mất lịch sử các lần triển khai và kết quả của từng lần. Vì vậy tạo **Lần triển khai OTA** làm bản ghi nối. Mỗi lần có một gateway và một firmware, cùng tiến độ, trạng thái và lỗi. Từ đó quan hệ N–N trở thành **Gateway 1–N Lần triển khai OTA** và **Firmware 1–N Lần triển khai OTA**. Một cặp gateway và firmware có thể lặp lại nếu thực hiện nhiều lần, nên mỗi lần có ID riêng.

**Tài khoản – hệ thống qua bố cục** cũng có dữ liệu nằm ở cặp đối tượng. Vì vậy cần thực thể **Bố cục bảng điều khiển** lưu tên và danh sách ô của người dùng theo phạm vi. Khóa duy nhất đảm bảo một cấu hình cho mỗi cặp người dùng và hệ thống, cùng tối đa một bố cục toàn cục cho người dùng. Hai khóa ngoại trong DB có thể tham chiếu nhiều người dùng và nhiều hệ thống qua các dòng bố cục. Backend hiện giới hạn đọc và lưu bố cục theo hệ thống của chính người dùng.

**Luật – thiết bị** có thể triển khai bằng các bản ghi nối cho điều kiện nếu cần theo dõi từng điều kiện như một dòng riêng và kiểm tra thiết bị bằng khóa ngoại. Thiết kế hiện tại lưu các điều kiện và hành động cùng cấu hình luật trong JSONB. Các ô trên dashboard cũng được nhúng trong bố cục. Vì vậy, ERD vật lý bên dưới thể hiện các khóa ngoại hiện có. Các tham chiếu theo ID trong JSONB là quan hệ ở mức nghiệp vụ.

## 6. Chốt lược đồ PostgreSQL và ERD

Mô hình nghiệp vụ đã chốt gồm **18 bảng và 20 khóa ngoại**. Bốn bảng dự phòng `permissions`, `guest_tokens`, `sequences` và `sequence_executions` nằm ngoài phạm vi này. Checkout vẫn có migration V2 tạo các bảng đó. Số bảng trên là phạm vi thiết kế của hồ sơ B1–B3, chưa phải số bảng đã đo trên một PostgreSQL đang chạy.

`PK` là khóa chính. `FK` là khóa ngoại. `CASCADE` và `SET NULL` trong bảng dưới áp dụng khi xóa vật lý. Xóa mềm chỉ đánh dấu bản ghi và được xử lý theo nghiệp vụ của ứng dụng. Sơ đồ ghi `1` cho đầu bắt buộc, `0..1` cho đầu tùy chọn và `0..*` cho đầu có thể có nhiều bản ghi. Đường liền biểu thị FK đồng thời là PK của bảng con.

| Bảng | Vai trò và cột chính | FK đi ra và cách xóa |
| --- | --- | --- |
| `roles` | Vai trò tài khoản. `id` là PK số tự tăng, `name` duy nhất. | — |
| `users` | Tài khoản, PK `id`, tên đăng nhập và email duy nhất, thông tin hồ sơ và trạng thái. | `role_id` → `roles`, bắt buộc, `NO ACTION`. |
| `refresh_tokens` | Phiên làm mới. PK `id` là định danh token, có hạn và cờ thu hồi. | `user_id` → `users`, bắt buộc, `CASCADE`. |
| `systems` | Nhà hoặc hệ thống IoT. PK `id`, tên, mô tả, cấu hình giá điện. | `owner_id` → `users`, bắt buộc, `CASCADE`. |
| `spaces` | Phòng. PK `id`, tên và dấu xóa mềm. | `system_id` → `systems`, bắt buộc, `CASCADE`. |
| `controllers` | Gateway. PK `id`, MAC duy nhất, trạng thái đăng ký, kết nối và phiên bản. | `space_id` → `spaces`, tùy chọn, `SET NULL`. |
| `device_templates` | Mẫu dùng lại. PK `id`, loại, driver, thuộc tính mặc định và công suất. | — |
| `devices` | Thiết bị. PK `id`, loại, tên, cấu hình `attributes` và trạng thái `state`. | `space_id` → `spaces`, bắt buộc, `CASCADE`. `controller_id` → `controllers` và `template_id` → `device_templates` đều tùy chọn, `SET NULL`. |
| `rules` | Luật. PK `id`, `condition`, `action`, `notify_enabled`, mức ưu tiên và khoảng nghỉ. | `system_id` → `systems`, bắt buộc, `CASCADE`. |
| `telemetry_logs` | Bản ghi đo đạc. PK `id`, dữ liệu đo, thời điểm, phiên khởi động và số thứ tự. | `device_id` → `devices`, bắt buộc, `CASCADE`. |
| `action_logs` | Bản ghi điều khiển. PK `id`, loại lệnh, nội dung, nguồn kích hoạt và thời điểm. | `device_id` → `devices`, bắt buộc, `CASCADE`. `triggered_by` là UUID lưu ngữ cảnh. |
| `daily_energy_usage` | Tổng hợp điện năng. PK `id`, ngày, kWh, chi phí và thời lượng. Cặp thiết bị và ngày duy nhất. | `device_id` → `devices`, bắt buộc, `CASCADE`. |
| `ota_firmwares` | Bản firmware. PK `id`, `version_tag` duy nhất, vị trí tệp và checksum. | — |
| `ota_logs` | Bảng nối ghi lần triển khai. PK `id`, trạng thái, tiến độ và lỗi. | `controller_id` → `controllers` và `firmware_id` → `ota_firmwares` đều bắt buộc, `CASCADE`. |
| `dashboard_configs` | Bố cục. PK `id`, tên bố cục và danh sách `widgets`. | `user_id` → `users`, bắt buộc, `CASCADE`. `system_id` → `systems`, tùy chọn, `CASCADE` khi đã gắn hệ thống. |
| `notifications` | Thông báo. PK `id`, loại, đối tượng, tên lưu tại thời điểm phát sinh và trạng thái đã đọc. | `recipient_id` → `users`, bắt buộc, `CASCADE`. `system_id` → `systems`, tùy chọn, `SET NULL`. |
| `telegram_links` | Liên kết chat, có mã ghép, hạn và định danh lần ghép. | `user_id` vừa là PK vừa là FK đến `users`, `CASCADE`. |
| `telegram_deliveries` | Lần gửi Telegram, giữ trạng thái, số lần thử và lịch thử lại. | `notification_id` vừa là PK vừa là FK đến `notifications`, `CASCADE`. |

```mermaid
erDiagram
  roles ||..o{ users : role_id
  users ||..o{ refresh_tokens : user_id
  users ||..o{ systems : owner_id
  systems ||..o{ spaces : system_id
  spaces |o..o{ controllers : space_id
  spaces ||..o{ devices : space_id
  controllers |o..o{ devices : controller_id
  device_templates |o..o{ devices : template_id
  systems ||..o{ rules : system_id
  devices ||..o{ telemetry_logs : device_id
  devices ||..o{ action_logs : device_id
  devices ||..o{ daily_energy_usage : device_id
  controllers ||..o{ ota_logs : controller_id
  ota_firmwares ||..o{ ota_logs : firmware_id
  users ||..o{ dashboard_configs : user_id
  systems |o..o{ dashboard_configs : system_id
  users ||..o{ notifications : recipient_id
  systems |o..o{ notifications : system_id
  users ||--o| telegram_links : user_id
  notifications ||--o| telegram_deliveries : notification_id
```

## 7. Rà lại khóa và các đánh đổi

- **Phòng của thiết bị.** Lưu phòng ở cả thiết bị và gateway giúp giữ phòng cho thiết bị độc lập và thiết bị ngừng hoạt động sau khi gỡ đăng ký. Hai FK hiện kiểm tra riêng rẽ. Quy tắc cùng phòng được thực hiện theo các luồng ghi của backend khi thiết bị vận hành qua gateway đã kích hoạt. Ép trùng phòng cho mọi dòng có `controller_id` sẽ cản trạng thái gỡ đăng ký đang được dùng để khôi phục liên kết.
- **Tham chiếu trong JSONB.** Cách lưu giúp điều kiện, hành động và widget có cấu trúc linh hoạt. DB chưa kiểm tra các ID thiết bị nhúng. Khi lưu luật, backend có kiểm tra phạm vi, nhưng phần tra cứu hiện tìm hệ thống thông qua gateway. Khi thực thi, câu cập nhật thiết bị đích chỉ lọc theo ID. Dashboard kiểm quyền ở cấp bố cục, chưa đối chiếu từng ID thiết bị. Sau khi thiết bị đổi hệ thống hoặc bị xóa mềm, ID cũ vẫn có thể còn trong cấu hình.
- **Điện năng và lịch sử.** Khóa duy nhất theo thiết bị và ngày ngăn trùng dòng tổng hợp. Báo cáo theo hệ thống lấy thiết bị theo vị trí hiện tại. Nếu yêu cầu báo cáo theo địa điểm tiêu thụ trong quá khứ, phải ghi nhận vị trí tại thời điểm sử dụng. Chụp vị trí cuối ngày không đủ khi thiết bị đổi hệ thống trong ngày.
- **Khóa duy nhất và chỉ mục.** API kiểm tra tên hệ thống trùng trong cùng chủ sở hữu và tên phòng trùng trong cùng hệ thống. DB chưa có khóa duy nhất theo tên không phân biệt hoa thường cho hai phạm vi đó. `daily_energy_usage` có chỉ mục thường trên cặp đã có chỉ mục duy nhất. `ota_firmwares` có chỉ mục thường trên `version_tag` dù cột đã có `UNIQUE`.
- **Thông tin giữ lại để đọc lịch sử.** Tên hệ thống và tên chủ thể trong thông báo phản ánh lúc ghi sự kiện. `subject_id` và `triggered_by` lưu định danh có thể thuộc nhiều loại đối tượng. `binding_id` của lần gửi Telegram được đối chiếu với lần ghép còn hiệu lực khi xử lý gửi.

Căn cứ đối chiếu gồm hồ sơ chi tiết B1–B3, các migration trong `backend/src/main/resources/db/migration` và các luồng `DeviceServiceImpl`, `ControllerServiceImpl`, `RuleServiceImpl`, `JdbcDeviceLookup`, `JdbcRuleActionExecutor`, `DashboardConfigServiceImpl` và `EnergyServiceImpl`.
