# Thông báo từ Cloud, ESP32 và Telegram

Giả sử Hoàng muốn biết khi nhiệt độ phòng khách vượt ngưỡng hoặc gateway ở nhà mất kết nối. Cùng một sự kiện có thể xuất hiện trong chuông, trong lịch sử, dưới dạng thông báo máy tính và trong Telegram. Để hiểu luồng này, hãy lần lượt trả lời bốn câu hỏi: **sự kiện hình thành ở đâu, dựa vào đâu để chọn người nhận, trạng thái nào được lưu, và kết quả ra sao nếu một bước thất bại**. Ví dụ, bot đã nhắn tới Telegram chỉ xác nhận đường gửi bot. Trạng thái đã đọc trên web là một việc khác và được lưu riêng cho người dùng.

```mermaid
flowchart LR
    C[Luật chạy trên Cloud] --> N[Thông báo của chủ nhà trong PostgreSQL]
    G[Gateway đổi trạng thái] --> N
    E[Luật chạy trên Edge] --> F[Hàng đợi trên flash ESP32]
    F -->|MQTT gửi bù| N
    N -->|API hộp thư| W[Chuông và lịch sử trên web]
    W --> D[Thông báo máy tính khi trang mở]
    N -->|Tạo việc gửi nếu đã liên kết| Q[Hàng đợi Telegram]
    Q -->|Worker gọi Bot API| T[Chat riêng với bot]
```

## Nguồn phát sinh và cách chọn người nhận

### Từ số đo đến lần kích hoạt luật

Cảm biến gửi telemetry lên MQTT. `MqttInboundEventListener.handleTelemetryEvent()` chuyển dữ liệu cho service thiết bị, rồi lấy ID thiết bị và các metric kiểu số để gọi bộ đánh giá luật. Ví dụ có luật theo dõi nhiệt độ trên 30 °C, không đặt hysteresis, với chuỗi số đo 29,0 → 31,2 → 31,4 → 29,1 → 31,3. Số đo 31,2 tạo **cạnh lên** vì điều kiện chuyển từ sai sang đúng. Số đo 31,4 duy trì trạng thái đúng. 29,1 đưa trạng thái về sai, lần 31,3 có thể tạo cạnh lên mới. Nếu lúc ấy còn cooldown thì lần này bị chặn. Với luật nhiều điều kiện, xét cạnh lên của kết quả chung. Với các luật cùng tranh lệnh trên một thiết bị, còn có bước phân xử trước khi thực thi. Chi tiết ngưỡng có hysteresis và Cloud/Edge nằm trong bài [Offline & giao tiếp giữa Gateway](offline-flow.md).

Tại `RuleEvaluatorServiceImpl.fire()`, Cloud gọi bộ thực thi hành động nếu luật có hành động, cập nhật thời điểm kích hoạt và gọi `NotificationService.cloudRule()` nếu `notify_enabled` bật. Vì vậy **một bản ghi thông báo Cloud chứng minh luật đã được xử lý tới bước tạo thông báo**. Muốn chứng minh relay đã đổi trạng thái, cần xem dữ liệu phản hồi từ thiết bị. Luật có hành động vẫn có thể chạy với tùy chọn thông báo tắt. Luật **Chỉ gửi thông báo** dành cho trường hợp có cảm biến mà chưa cần điều khiển thiết bị.

| Cấu hình luật | Hành vi dự kiến khi luật kích hoạt ở phía có quyền thực thi |
| --- | --- |
| Có hành động, tắt thông báo | Thực hiện nhánh gửi lệnh. |
| Có hành động, bật thông báo | Thực hiện nhánh gửi lệnh và tạo thông báo. |
| Bỏ trống hành động, bật thông báo | Tạo thông báo, phù hợp hệ thống chỉ có cảm biến. |
| Bỏ trống hành động, tắt thông báo | Service từ chối với `ACTION_REQUIRED`. DB cũng có ràng buộc `action IS NOT NULL OR notify_enabled`. |

`RuleServiceImpl` kiểm tra thiết bị trong điều kiện và hành động thuộc hệ thống của luật. Khi bật `syncToEdge`, các thiết bị tham gia còn phải có controller. `EdgeRuleSyncServiceImpl` đưa luật có hành động xuống gateway của thiết bị đích. Luật chỉ thông báo đi xuống gateway của cảm biến ở điều kiện đầu tiên. Với các gateway khác phòng, gateway thực thi lấy số đo liên quan qua LAN nếu các điều kiện kết nối cho phép. Thông báo khi gateway đứt MQTT chỉ đến Cloud sau khi gateway kết nối lại và gửi bù.

### Gateway online, offline và thời điểm backend biết

**BIRTH** là thông báo do ESP32 gửi khi kết nối. **LWT** là Last Will do gateway đăng ký khi mở phiên MQTT; broker có thể phát khi nhận ra phiên bị đứt đột ngột. Khi nhận bản tin trạng thái, `MqttInboundEventListener` tìm controller qua MAC, ghi mốc thời gian backend nhận và cập nhật `isOnline`. Notify chỉ được gọi khi trạng thái đổi. Ví dụ đang online nhận LWT thì có `GATEWAY_OFFLINE`; nếu một LWT khác đến sau khi trạng thái đã là offline, nhánh tạo thông báo không chạy lại. BIRTH khi từ offline sang online tạo `GATEWAY_ONLINE`. Nhánh thông báo chỉ áp dụng cho gateway đã claim và có phòng; repository cũng kiểm gateway và phòng còn hiệu lực.

Nếu cúp điện gateway lúc 20:00:00, broker phát hiện rồi backend nhận LWT lúc 20:00:18, mốc dùng cho loại thông báo này là lúc backend quan sát được sự kiện. Mốc đó giúp giải thích độ trễ khi demo; thời gian thực tế phụ thuộc vào cách phiên MQTT bị đứt và thời điểm broker phát hiện. Nếu backend mất luôn đường nghe broker, cần đợi đường này phục hồi hoặc xem phía broker để biết sự kiện đã đi đến đâu. Cờ online được cập nhật ở luồng trạng thái, còn việc gọi service lưu thông báo được bọc xử lý lỗi riêng. Do đó gateway có thể đổi trạng thái trên hệ thống dù bước lưu thông báo gặp lỗi.

### Người nhận lấy từ quan hệ dữ liệu nào?

Cloud rule tìm `rules.system_id → systems.owner_id`. Gateway tìm `controllers.space_id → spaces.system_id → systems.owner_id`. Với Edge, repository còn nối luật với **cùng hệ thống** của gateway đang gửi. Tài khoản nhận được ghi vào `notifications.recipient_id` lúc tạo bản ghi. Khi mở hộp thư, server tra theo ID người nhận; khi phát Telegram, server dùng chính ID đã lưu để tìm liên kết. Web chỉ nhìn thấy thông báo của tài khoản đang đăng nhập. Nếu hệ thống đã tạo xong thông báo rồi tên phòng, nhà hoặc luật thay đổi, bản ghi vẫn giữ tên hệ thống và tên đối tượng đã chép ở lúc lưu để đọc lại lịch sử.

**Đọc code theo chuỗi** `MqttInboundEventListener.java` → `RuleEvaluatorServiceImpl.java` → `NotificationServiceImpl.java` → `NotificationRepository.java`. Đối chiếu các trường và ràng buộc với `V20261201100000__add_notifications.sql`.

## Hộp thư, quyền đọc và cách chuông cập nhật

### Ba bảng phục vụ ba việc

| Bảng | Dữ liệu định danh và trạng thái | Ảnh hưởng khi thay đổi |
| --- | --- | --- |
| `notifications` | `id`, `recipient_id`, `kind`, `severity`, `origin`, đối tượng liên quan và các mốc thời gian. | Xóa tài khoản nhận thì DB xóa thông báo theo FK. Nếu dòng hệ thống bị xóa vật lý thì `system_id` về `NULL`, còn tên lưu trong lịch sử vẫn đọc được. |
| `telegram_links` | `user_id` là khóa chính, `chat_id` và `link_token` có unique riêng, `binding_id` xác định lần liên kết. | Có thể có dòng chờ với `chat_id=NULL`. Ngắt liên kết xóa dòng đó và làm mất hiệu lực đường gửi gắn với binding cũ. |
| `telegram_deliveries` | `notification_id` vừa là PK vừa là FK, kèm `binding_id`, trạng thái, số lần gửi và giờ thử tiếp. | Một thông báo có tối đa một hàng gửi. Xóa thông báo thì hàng gửi bị xóa theo. Hủy liên kết được xử lý theo binding, để trạng thái của việc gửi vẫn có thể lưu lại. |

`occurred_at` là lúc sự kiện xảy ra nếu biết. `received_at` là lúc backend ghi vào hộp thư. `read_at` là lúc tài khoản đã đọc trong ứng dụng. Ví dụ ESP32 ghi sự kiện lúc 19:30 rồi lên mạng lúc 20:05, người dùng thấy nó xuất hiện gần đầu hộp thư vì danh sách xếp theo **lúc nhận**, còn trang chi tiết có thể hiển thị cả hai mốc. Ba trường này trả lời các câu hỏi khác nhau: sự kiện xảy ra khi nào, bản ghi sẵn sàng cho người dùng khi nào, người dùng đã mở nó chưa.

### API dùng ID nào để kiểm quyền?

`NotificationController` lấy người dùng hiện tại từ `CurrentUserProvider`. Trong luồng JWT, đó là danh tính đã xác thực với ứng dụng. API mở chi tiết dùng đồng thời `id` và `recipient_id`, API đánh dấu đọc cũng cập nhật theo cả hai. Do đó B biết UUID thông báo của A thì yêu cầu vẫn trả 404. Cùng một URL mở từ Telegram vẫn đi qua các kiểm tra đăng nhập và người nhận trên web. Khi đánh dấu một tin đã đọc nhiều lần, SQL dùng `COALESCE(read_at, clock_timestamp())` để giữ thời điểm đọc đầu tiên.

Hộp thư trả mỗi trang tối đa 20 mục, ưu tiên `received_at DESC, id DESC`. Trường `hasMore` trong `NotificationInboxResponse` (lấy từ `slice.hasNext()`) phục vụ nút phân trang. Badge `unreadCount` đếm theo tài khoản trên toàn bộ hộp thư. Ví dụ trang đầu có 20 mục mà badge hiện 37, 17 mục có thể nằm ở các trang sau. Index hộp thư phục vụ truy vấn theo người nhận và thứ tự thời gian. Partial index giúp đếm hoặc lọc các dòng còn `read_at IS NULL`. Trang lịch sử (`NotificationHistoryPage` / `useNotificationHistory`) dùng phân trang theo số trang (`?page=0,1,...`), nên khi dữ liệu mới đến, vị trí các mục ở trang sau có thể dịch chuyển giữa hai lần tải.

### Vì sao Đọc tất cả cần mốc thời gian?

Giả sử chuông đọc được mục mới nhất lúc 20:00 và nhận `snapshotAt=20:00`. Lúc 20:01 có tin mới, người dùng bấm nút trên danh sách vừa xem. Server chỉ cập nhật những mục còn chưa đọc, đúng người nhận và có `received_at` đến mốc đã gửi. Tin 20:01 vẫn chưa đọc. Mốc do service trả là `receivedAt` của mục đầu tiên trên trang lấy về, hoặc mốc epoch nếu trang rỗng. SQL còn chặn mốc trong tương lai bằng giờ server. Đây là cách xác định phạm vi theo thời gian. Tất cả mục có cùng hoặc cũ hơn mốc, kể cả mục cũ ở trang sau, đều thuộc phạm vi. Vì mốc là thời điểm nhận, một cảnh báo ESP32 xảy ra từ sớm nhưng vừa gửi bù sau mốc vẫn xuất hiện là chưa đọc.

### Tại sao chuông và desktop notification có thể khác nhau?

Chuông (`NotificationBell` gắn trên `AppHeader` với `key={user.id}` để reset state khi đổi tài khoản) theo dõi hộp thư qua `useNotificationInbox`. Hook gọi `GET /api/v1/notifications?page=0` ngay khi mở, định kỳ **12 giây**, và làm mới khi trình duyệt lấy focus, online trở lại hoặc nhận custom event `upj:notification-read` (`INBOX_CHANGED`) báo trạng thái đọc thay đổi. Nó dùng tập ID `seen` ở lần tải trước để phát hiện mục chưa đọc vừa xuất hiện. Lần tải đầu thiết lập mốc `seen`, giúp mở web mà không hiện lại hàng loạt thông báo cũ. Nếu request lỗi, hook giữ dữ liệu đã tải và đặt cờ `offline=true` cho giao diện. Request đang chạy được hủy qua `AbortController` khi có lệnh làm mới thay thế (`replace=true`) sau thao tác đọc.

Ngoài dropdown chuông, `useNotificationBell` còn điều khiển `NotificationBanner` nổi khi có mục mới mức `WARN` và popover chuông đang đóng (tự ẩn khi mở xem, bấm đóng, hoặc bấm **Đọc tất cả**). Thông báo máy tính do trang đang chạy tạo qua `Notification` của trình duyệt (`desktopNotifications.ts`). Cần quyền **granted**, ngữ cảnh bảo mật (`window.isSecureContext`), trang ở nền hoặc mất focus, và có mục mới được phát hiện ở trang đầu. Code chọn tối đa ba mục (`items.slice(0, 3)`) cho một lượt hiện thông báo. Vì vậy có thể chuông tăng 5 mà máy tính chỉ hiện 3, hoặc tab đang mở và có focus thì vẫn thấy chuông mà không thấy thông báo hệ thống. Timer 12 giây là chu kỳ cấu hình; mạng, tab nền và khoảng cách giữa hai lượt tải ảnh hưởng thời điểm nhận ra mục mới. Hộp thư trong DB vẫn là nơi xem đầy đủ. Kiến trúc này phù hợp với việc cập nhật định kỳ ở quy mô đồ án; WebSocket hay push có thể giảm độ trễ hoặc phục vụ khi đóng tab, đổi lại phải quản lý kết nối hoặc đăng ký kênh push, đồng thời vẫn cần dữ liệu bền vững để tải lại lịch sử.

**Đọc code theo chuỗi** `AppHeader.tsx` → `NotificationBell.tsx` → `useNotificationInbox.ts` → `useNotificationBell.ts` → `NotificationController.java`. Khi bấm vào mục, xem `NotificationDetailPage.tsx` và `useNotificationDetail.ts` để thấy request GET chi tiết (`GET /api/v1/notifications/{id}`) và request đánh dấu đọc (`POST /api/v1/notifications/{id}/read`) là hai thao tác riêng: nếu bước đánh dấu đọc lỗi, trang vẫn hiển thị nội dung chi tiết kèm cảnh báo `readError`.

## Liên kết Telegram dựa vào đâu?

### Trước hết phải ghép hai danh tính độc lập

Hoàng đang đăng nhập trên web thì backend biết UUID tài khoản **H** qua phiên xác thực. Hoàng mở Telegram thì Telegram biết anh đang gửi từ chat riêng **C** của bot. Telegram không có UUID web **H**, còn trình duyệt không có căn cứ để tự xác nhận rằng một số chat nhập vào thực sự thuộc người đang đăng nhập. Dự án dùng **mã liên kết ngẫu nhiên dùng một lần** làm cầu nối. Ai khởi tạo mã được xác định ở phía web. Chat nào gửi lại mã được xác định qua bản tin Telegram Bot API. Sau khi kiểm hai điều kiện đó, backend mới ghi cặp **H ↔ C**.

| Thành phần | Ai cung cấp và dùng ở bước nào? |
| --- | --- |
| `user_id` | Backend lấy từ `CurrentUserProvider` ở request web. Đây là tài khoản sẽ nhận thông báo. |
| `link_token` | Backend sinh UUID ngẫu nhiên cho một lần yêu cầu liên kết. Mã được đưa vào link, sau đó được chuyển lại trong `/start`. Khi thấy mã, backend tra ra tài khoản web tương ứng. |
| `chat_id` | Backend đọc `message.chat.id` từ update Telegram. Đây là địa chỉ chat để gọi `sendMessage`. Đồ án kiểm chat có loại `private`. |
| `binding_id` | Backend sinh UUID khác khi đã ghép thành công. Nó đại diện cho **lần liên kết** giữa tài khoản và chat, dùng để quản lý việc gửi sau này. |
| Bot token | Bí mật cấu hình ở máy chủ dùng để gọi Bot API. Tất cả người dùng có thể dùng cùng một bot; mỗi tài khoản có mã liên kết và chat riêng. |
| Tên bot | Tên công khai dùng để dựng link mở bot. Địa chỉ web dùng trong nội dung tin đến từ cấu hình khác. |

**Điều backend thực sự kiểm chứng** là người có mã do tài khoản H tạo đã gửi mã đó từ chat riêng C. Nếu chính Hoàng mở và bấm Start, đó là hành động ghép đúng hai phía. Mã mang quyền hoàn tất liên kết trong lúc còn hạn, nên cần giữ riêng. Nếu người khác nhận được link còn hạn và bấm Start trước, backend có thể ghép chat của người đó với H khi chat thỏa các ràng buộc. Hạn 10 phút, UUID ngẫu nhiên và việc tiêu thụ mã một lần thu hẹp phạm vi rủi ro. Chúng không tự xác minh người dùng ở hai nền tảng là cùng một người ngoài đời. Nếu nghiệp vụ sau này cần xác nhận mạnh hơn, có thể thêm bước hiển thị đích và yêu cầu xác nhận lại trên web, với chi phí là thêm một thao tác.

### Bước 1. Tạo yêu cầu tại web

Trong trang **Cài đặt thông báo**, frontend gọi `GET /api/v1/notifications/telegram`. Response phân biệt `available` và `linked`. `available` hiện là kiểm tra định dạng bot token và tên bot trong cấu hình. `linked` là truy vấn DB xem tài khoản đã có dòng với `chat_id` chưa. Ví dụ cấu hình có dạng hợp lệ nhưng token sai, web vẫn có thể báo máy chủ có cấu hình, còn việc gọi Telegram sẽ lỗi. Hai cờ giúp tách trạng thái cấu hình và quan hệ tài khoản.

Khi Hoàng bấm **Liên kết Telegram**, frontend gọi `POST /api/v1/notifications/telegram/link`. Server lấy `user_id` của người đăng nhập, sinh UUID và mốc hết hạn sau 10 phút. `TelegramLinkRepository.upsertLinkToken()` thêm dòng chờ nếu chưa có hoặc thay mã trên dòng chưa có `chat_id`. DB ràng buộc `user_id` là khóa chính, nên mỗi tài khoản giữ tối đa một yêu cầu chờ hoặc một liên kết. Nếu tạo lại link trước khi bấm Start, mã mới thay mã cũ. Nếu tài khoản đã có chat, điều kiện `WHERE telegram_links.chat_id IS NULL` ngăn ghi đè, service trả `409 TELEGRAM_ALREADY_LINKED`. Nếu thiếu cấu hình hợp lệ, API tạo link trả `400 TELEGRAM_UNAVAILABLE`.

Tại thời điểm này, DB có thể hình dung như sau. Các ký hiệu H, N1, C1 và B1 là tên minh họa cho giá trị thật.

| Thời điểm | user_id | link_token | link_expires_at | chat_id | binding_id |
| --- | --- | --- | --- | --- | --- |
| Trước khi tạo link | Chưa có dòng |  |  |  |  |
| Đã tạo link ở web | H | N1 | Giờ tạo + 10 phút | NULL | NULL |
| Đã bấm Start thành công | H | NULL | NULL | C1 | B1 |
| Sau khi hủy | Dòng H bị xóa |  |  |  |  |
| Sau khi liên kết lại vào cùng chat | H | NULL | NULL | C1 | B2 |

### Bước 2. Chuyển mã từ web sang Telegram

Response trả URL dạng `https://t.me/<tên-bot>?start=<mã>` và `expiresAt`. Đây là **deep link**: Telegram mở cuộc chat với bot và chuyển tham số `start` thành nội dung lệnh khi người dùng bắt đầu tương tác. Khi Hoàng bấm Start, bot có thể nhận bản tin `/start N1` đi kèm thông tin chat do Telegram cung cấp. Frontend chỉ mở đường dẫn. Bước ghép danh tính diễn ra ở backend sau khi nhận update. Bấm Start từ màn hình chat mà thiếu mã gắn với yêu cầu có thể dẫn đến lệnh `/start` trống, và code bỏ qua. [Telegram Bot Features — Deep Linking](https://core.telegram.org/bots/features#deep-linking)

### Bước 3. Backend nhận update, kiểm và ghi liên kết

`TelegramServiceImpl.pollLinks()` gọi `getUpdates` định kỳ với khoảng chờ mặc định 3 giây giữa các lần, tối đa 25 update mỗi lượt và yêu cầu loại message. Backend gửi `offset` bằng ID đã xử lý gần nhất cộng một. Theo Bot API, gọi với offset lớn hơn ID update là xác nhận các update trước đó. Trong đồ án, `updateOffset` nằm trong RAM. Khởi động lại có thể thấy lại update chưa được xác nhận ở phía Telegram. Lớp chặn lặp quan trọng là thao tác tiêu thụ mã trong DB: sau lần cập nhật thành công, mã đã bị xóa khỏi dòng chờ. Nên có một tiến trình nhận update cho mỗi bot theo cách triển khai hiện tại. Nếu cùng bot từng cấu hình webhook, các lời gọi `getUpdates` chỉ dùng được sau khi gỡ webhook. [Telegram Bot API — getUpdates](https://core.telegram.org/bots/api#getupdates)

`bindFrom()` kiểm message đến từ chat riêng, có `chat.id` dạng số và văn bản chứa `/start` kèm UUID hợp lệ. Sau đó repository thực hiện một câu UPDATE có điều kiện. Có thể đọc truy vấn dưới dạng rút gọn:

```sql
UPDATE telegram_links
SET chat_id = :chatId,
    binding_id = :bindingId,
    link_token = NULL,
    link_expires_at = NULL
WHERE link_token = :nonce
  AND link_expires_at > clock_timestamp()
  AND chat_id IS NULL
```

Điều quan trọng là DB kiểm **trong chính thao tác ghi**. Nếu hai update cùng mang N1, một cập nhật thành công sẽ đặt mã đó thành NULL. Lượt sau tìm theo N1 sẽ cập nhật 0 dòng. Nếu chat đã thuộc một tài khoản khác, unique trên `chat_id` làm thao tác ghi thất bại và service bỏ qua update đó. Mã hết hạn hoặc mã cũ sau khi bấm **Tạo liên kết mới** cũng không khớp. Một bản ghi chờ hết hạn có thể vẫn hiện diện trong DB; nó chỉ hết khả năng liên kết và có thể được thay bằng yêu cầu mới.

### Bước 4. Xác nhận ở hai nơi, từ hai nguồn khác nhau

Nếu UPDATE sửa đúng một dòng, backend thử gửi tin xác nhận tới `chat_id`. Việc lưu liên kết đã hoàn tất ở repository. Nếu Telegram lỗi khi gửi xác nhận, DB vẫn có C1 và B1, nên web vẫn có thể báo **Đã liên kết**. Tin xác nhận chỉ là phản hồi thuận tiện. Trạng thái đáng tin cho web là `GET /telegram` đọc DB. Trang cài đặt lấy trạng thái khi mở, khi cửa sổ lấy focus và mỗi 4 giây trong lúc còn giữ link dự kiến. Backend có chu kỳ đọc Telegram riêng, nên từ lúc bấm Start đến lúc giao diện đổi trạng thái có thể qua hai lượt polling.

```mermaid
sequenceDiagram
    participant W as Web đã đăng nhập
    participant B as Backend
    participant D as PostgreSQL
    participant T as Telegram Bot API
    W->>B: Yêu cầu tạo liên kết
    B->>D: Lưu user H, nonce N1 và hạn
    B-->>W: Trả deep link chứa N1
    Note over W,T: Người dùng mở Telegram và bấm Start
    B->>T: getUpdates
    T-->>B: Message /start N1 và chat C1
    B->>D: Ghép C1, tạo B1, tiêu thụ N1
    B->>T: Thử gửi lời xác nhận tới C1
    W->>B: Đọc lại trạng thái liên kết
    B-->>W: linked = true nếu DB đã có chat
```

### Những trường hợp dễ nhầm khi bảo vệ

| Tình huống | Hành vi và lý do |
| --- | --- |
| Hai người cùng bấm một link còn hạn | Lần ghi thỏa điều kiện và thành công trước sẽ tiêu thụ mã. Trạng thái liên kết theo chat của lần đó. |
| Một Telegram định liên kết hai tài khoản web | Unique của `chat_id` chặn giữ cùng một chat trên hai dòng. Cần ngắt liên kết cũ trước khi ghép chat vào tài khoản web khác. |
| Hai thiết bị web tạo link gần nhau cho cùng tài khoản | Dòng chờ chỉ giữ mã được ghi sau cùng. Một trang có thể đang hiển thị URL cũ. |
| Bot chặn gửi hoặc Telegram API lỗi khi gửi lời xác nhận | Nếu bước ghi đã thành công, DB vẫn liên kết. Kiểm `linked` để phân biệt lỗi ghép với lỗi gửi. |
| Web báo máy chủ có cấu hình, bấm Start mãi vẫn chờ | Xem đúng tên bot và token có cùng bot, link còn hạn, backend gọi được Bot API, chat riêng, webhook và số tiến trình đọc update. `available` chỉ kiểm định dạng cấu hình. |

**Đọc code theo chuỗi** `NotificationSettingsPage.tsx` → `useTelegramSettings.ts` → `NotificationController.java` → `TelegramServiceImpl.createLink()/pollLinks()/bindFrom()` → `TelegramLinkRepository.java`.

## Ngắt liên kết, liên kết lại và tác động đến tin đã xếp hàng

### Ngắt dựa vào danh tính web

Nút **Ngắt liên kết** gọi `DELETE /api/v1/notifications/telegram`. Controller lấy tài khoản hiện tại và service xóa dòng `telegram_links` theo `user_id`. Endpoint xác định được dòng cần xóa từ phiên đăng nhập. Người dùng đã kiểm soát tài khoản web nên có thể ngắt đường gửi ngay cả khi mất quyền truy cập chat cũ. Frontend đặt `linked=false` sau khi request thành công. Nếu cuộc gọi lỗi, giao diện báo lỗi; lần đọc trạng thái tiếp theo phản ánh dữ liệu còn trong DB.

Ngắt liên kết xóa cả thông tin chat và mã chờ trong cùng dòng nếu có. Tin đã lưu trong hộp thư vẫn đọc được. Tin đã xuất hiện trong Telegram vẫn ở đoạn chat. Thao tác này thay đổi **quyền gửi tiếp từ ứng dụng**. Nó không gọi Telegram để xóa chat hay thu hồi tin đã gửi. Khóa bot chung ở backend tiếp tục phục vụ các tài khoản khác đang liên kết.

### Vì sao hàng đợi cần binding_id?

Hình dung Hoàng liên kết với chat C1, lần đó mang mã **B1**. Nhà có thông báo N, worker chưa gửi nên DB có mục `(N, B1)`. Hoàng hủy C1 và liên kết chat C2, lần mới là **B2**. Nếu việc gửi chỉ ghi `user_id=H` và luôn tra chat mới nhất, tin vốn xếp để gửi theo lần liên kết cũ có thể bị chuyển sang C2. Dự án lưu `binding_id` ngay lúc xếp việc gửi để giữ đúng phạm vi lựa chọn đã có lúc đó.

Worker gọi `cancelOrphaned()` để chuyển các mục **PENDING** có binding biến mất sang **CANCELLED**. Khi lấy dữ liệu gửi, truy vấn còn nối bằng **người nhận + binding hiện tại**. N thuộc H nhưng mang B1; dòng H hiện là B2 nên việc gửi cũ không thể lấy C2 làm đích. Kể cả Hoàng hủy rồi ghép lại **cùng chat C1**, lần mới vẫn có B2. Như vậy trạng thái của hàng đợi tách theo lần người dùng cấp lại đường nhận tin.

### Hủy ở giữa lúc worker đang gửi

Có ba thời điểm khác nhau:

1. **Hủy trước khi worker lấy mục.** Sau khi dòng liên kết bị xóa, mục cũ sẽ bị hủy hoặc không qua được phép nối để lấy chat gửi.
2. **Hủy sau khi worker đã lấy chat cũ.** Worker có thể đã giữ C1 trong bộ nhớ và đang gọi Telegram. Một tin đang xử lý dở vẫn có thể đến C1. UPDATE hoàn tất còn so binding và trạng thái PENDING, giúp trạng thái đã hủy không bị ghi đè nếu lượt hủy mục đã chạy trước.
3. **Hủy sau khi tin đến Telegram.** Tin đó đã đi ra dịch vụ ngoài, việc xóa liên kết chỉ ảnh hưởng các lượt tiếp theo.

Tương tự, một thông báo hình thành khi H chưa có liên kết sẽ lưu vào hộp thư nhưng không có việc gửi Telegram. Khi H liên kết lại, code sẽ xếp việc gửi cho **thông báo mới sau đó**. Riêng một cảnh báo Edge xảy ra trước lúc hủy nhưng tới backend sau khi H đã liên kết lại được xem là bản ghi vừa được tạo trong hộp thư. Ở thời điểm đó server lấy binding hiện tại. Nhìn hai mốc `occurred_at` và `received_at` sẽ giải thích được trường hợp này.

**Đọc code theo chuỗi** `useTelegramSettings.changeLink()` → `NotificationController.telegramUnlink()` → `TelegramServiceImpl.unlink()` → `TelegramDeliveryRepository.cancelOrphaned()/leaseNextDeliveries()`.

## Telegram gửi tin sau khi có liên kết

### Vì sao cần hàng đợi trong PostgreSQL?

Khi `NotificationServiceImpl` chèn được một thông báo, nó gọi `enqueueForNotification()` trong cùng transaction. Truy vấn dựa vào `notifications.recipient_id` để tìm `telegram_links` hiện tại. Nếu có binding thì thêm công việc gửi cho đúng thông báo và đúng lần liên kết đó. Khóa chính `notification_id` cùng `ON CONFLICT DO NOTHING` giữ tối đa một hàng gửi trên mỗi thông báo. Nếu chưa có liên kết thì hộp thư vẫn lưu bình thường. Qua thiết kế này, một sự kiện trong DB có thể có hoặc chưa có đường gửi Telegram, và việc Telegram chậm không giữ request hoặc luồng xử lý rule chờ cuộc gọi ra Internet.

Việc lưu thông báo và tạo hàng gửi chung transaction giúp giảm khoảng hở giữa hai việc: nếu có lỗi DB làm transaction rollback thì cả thay đổi trong hộp thư lẫn việc gửi của lần đó đều được rollback. Sau khi commit, worker mới đọc công việc đến hạn. Hệ thống giữ việc cần làm trong DB, nên worker khởi động lại vẫn có thể xử lý các mục còn PENDING. Điều này tách **trạng thái tồn tại của thông báo**, **trạng thái đọc** và **trạng thái gửi ra Telegram**.

### Từ PENDING đến SENT, FAILED hoặc CANCELLED

1. Worker `deliver()` chạy theo khoảng chờ mặc định 2 giây giữa các lượt khi máy chủ có cấu hình bot phù hợp. Nó xử lý mục mất binding trước. Truy vấn chọn **một mục** `PENDING` đến hạn theo `next_attempt_at`. `FOR UPDATE SKIP LOCKED` giúp các lượt lấy việc đồng thời bỏ qua dòng đang bị giữ khóa.
2. Trong cùng truy vấn, worker đẩy `next_attempt_at` của hàng vừa lấy thêm 60 giây và đọc chat theo binding. Khoảng 60 giây là **thời hạn giữ việc**. Khi transaction kết thúc, khóa dòng được nhả; thời điểm đẩy lên trong DB giúp worker khác chưa lấy lại mục ngay. Nếu tiến trình dừng sau bước giữ việc, trạng thái vẫn PENDING và có thể được lấy lại sau mốc này.
3. Bên ngoài thao tác giữ việc, worker dựng nội dung rồi gọi HTTPS `sendMessage` với `chat_id`. Nội dung cho biết tên nhà, đối tượng, thời điểm, thông tin gửi bù của Edge và đường dẫn nếu có cấu hình địa chỉ web. Đường dẫn cần truy cập được từ điện thoại và chi tiết vẫn cần đúng tài khoản web. Điều kiện ghi nhận gửi thành công là Bot API trả `ok=true`. Đây là kết quả của API, còn `read_at` trong hộp thư phản ánh thao tác đọc trên web. [Telegram Bot API — sendMessage](https://core.telegram.org/bots/api#sendmessage)
4. Nếu API thành công, worker ghi `SENT`. Lỗi 400 hoặc 403 được đánh `FAILED`. Lỗi khác có thể để lại `PENDING` với thời gian thử lại tăng dần theo hàm mũ có trần: `Math.min(900, 15L << attempt)` (tối đa 900 giây = 15 phút). Chẳng hạn lỗi ở lượt 1 có thời gian chờ cơ sở 30 giây, lượt 2 là 60 giây. Nếu Telegram trả `retry_after`, worker chờ ít nhất theo mốc đó (`Math.max(delay, retryAfter)`). Lần thất bại thứ 6 chuyển `FAILED`. Khi binding hết hiệu lực, worker đánh `CANCELLED` các mục PENDING tương ứng.

| Trạng thái hàng gửi | Điều có thể kết luận |
| --- | --- |
| Chưa có hàng | Thông báo có thể đã nằm trong hộp thư. Lúc tạo thông báo chưa có binding đủ điều kiện để xếp việc. |
| PENDING | Đã xếp hàng. Có thể đang chờ đến hạn, đang được worker giữ để gửi hoặc đợi lần thử tiếp. |
| SENT | Backend nhận kết quả thành công từ Bot API và cập nhật hàng gửi. |
| FAILED | Worker đã dừng thử lại theo điều kiện lỗi hoặc số lần thử. |
| CANCELLED | Mục chờ gắn với binding đã biến mất nên bị hủy. |

### Vì sao vẫn có thể có hai tin Telegram?

Timeline điển hình: worker gửi N → Telegram nhận và tạo tin → đường truyền đứt trước khi backend đọc response → DB vẫn xem việc gửi chưa hoàn thành → worker thử lại. Nếu lần hai cũng được Telegram chấp nhận thì chat có thể thấy hai tin. Trường hợp tương tự là tiến trình dừng sau khi API nhận nhưng trước khi cập nhật DB. PK ở bảng gửi đảm bảo **một hàng việc cho một thông báo**. Mỗi lần worker thử lại vẫn là một cuộc gọi tới hệ thống ngoài. Code hiện tại chỉ gửi `chat_id` và `text` trong lời gọi này. Vì vậy có thể trình bày bảo đảm ở hai phạm vi: kho dữ liệu nội bộ có khóa chống tạo hàng gửi trùng, còn đường gửi ngoài có thử lại với giới hạn và có khả năng lặp.

### Chẩn đoán khi chuông có tin mà bot chưa gửi

Đi theo đường `notifications → telegram_deliveries → telegram_links → Bot API`. Đầu tiên xác định bản ghi đã đến đúng người nhận. Sau đó xem lúc tạo thông báo tài khoản đã liên kết chưa, có hàng gửi cho notification ID chưa và binding trên hàng còn khớp không. Nếu có hàng gửi, xem trạng thái và thời điểm thử tiếp để phân biệt đang chờ với đã dừng. Nếu đã `SENT`, đối chiếu đang mở đúng chat và đúng bot. Nếu chỉ lỗi bấm link xem chi tiết trên điện thoại, kiểm `NOTIFICATIONS_WEB_URL` và phiên đăng nhập web. Việc nhận tin và mở chi tiết là hai đường riêng.

**Đọc code theo chuỗi** `NotificationServiceImpl.java` → `TelegramDeliveryRepository.java` → `TelegramServiceImpl.deliver()/send()/message()`. Đọc cấu hình chạy ở `docs/notifications.md`.

## Cảnh báo từ ESP32 khi mất MQTT

### Một cảnh báo đi qua hai hàng đợi khác nhau

Khi ESP32 mất MQTT nhưng còn điện và có rule Edge đã nạp, Rule Engine có thể chạy khi số đo và điều kiện phù hợp. Callback `on_edge_rule_fired()` nhận một sự kiện. Nếu bật thông báo, nó gọi `AlertQueue.push()`. Nếu có thiết bị hành động, callback còn ghi nhật ký action vào hàng đợi log. Với luật chỉ gửi thông báo, callback vẫn có thể ghi cảnh báo, rồi kết thúc nhánh action vì không có thiết bị đích.

| Đường dữ liệu | Mục đích | Căn cứ chống trùng và xác nhận |
| --- | --- | --- |
| `/offline_queue.jsonl` | Lưu lịch sử số đo và thao tác để đồng bộ theo chunk. | `boot_session_id + seq` trong bảng log, về qua `SYNC_ACK`. |
| `/alertq/<eventId>.json` | Lưu từng sự kiện thông báo phát sinh ở Edge. | UUID sự kiện dùng làm PK của thông báo, về qua `ALERT_ACK` có HMAC. |
| `telegram_deliveries` | Sau khi backend đã có thông báo hợp lệ, xếp việc gửi bot nếu người nhận đã liên kết. | Một hàng theo `notification_id`, gắn `binding_id`. |

Các luồng firmware dùng chung topic MQTT sync, nhưng listener phân loại theo cấu trúc bản tin. Log có chunk và mảng log. Cảnh báo có `event=ALERT_SYNC`, nhận kết quả qua `ALERT_ACK`. Còn UDP LAN phục vụ đường số đo giữa gateway. Khi bảo vệ, hãy nêu rõ dữ liệu đang theo đường **UDP số đo**, **MQTT log** hay **MQTT cảnh báo**, vì mỗi đường mang một loại dữ liệu và cách xác nhận riêng.

### ESP32 lưu gì và vì sao lưu ngay xuống flash?

Firmware tạo `eventId` ngẫu nhiên cho lần phát sinh, lấy `controllerId`, `ruleId`, mốc giờ và `actionExecuted`. Nếu chưa có giờ thật hợp lệ, firmware dùng giá trị 0 khi gửi để backend hiểu thời điểm xảy ra chưa xác định. Nếu là luật chỉ thông báo, `actionExecuted=null`. Với luật có thiết bị đích, trường này phản ánh kết quả gọi driver ở Edge. Trạng thái `false` có thể xuất hiện trong chi tiết dưới dạng thao tác thiết bị không thành công.

Firmware tính HMAC từ các trường cố định bằng **mã MQTT của lần gateway được đăng ký**. HMAC giúp hai phía nhận biết bản tin đúng khóa và dữ liệu ký còn nguyên. Payload vẫn là JSON, nên tính bí mật của đường truyền thuộc cấu hình mạng và MQTT TLS. Khóa ký cảnh báo thuộc từng controller. `lanKey` dùng ở UDP LAN thuộc hệ thống và phục vụ bài toán chia sẻ số đo trong nhà.

`AlertQueue` ghi file tạm, mở đọc lại rồi đổi tên thành `<eventId>.json` trong LittleFS. File hoàn tất tồn tại qua lần khởi động lại nếu flash còn nguyên. Cách viết file tạm giảm việc chọn nhầm file chưa ghi xong để gửi. Hàng đợi giới hạn **24 file cảnh báo**. Khi đầy, code giữ các mục đã ghi và từ chối cảnh báo mới. Flash đầy, lỗi ghi hoặc thiếu định danh/mã MQTT cũng khiến một lần kích hoạt có thể không tạo được file. Vì vậy “luật đã chạy tại chỗ” và “đã có thông báo chờ gửi” là hai kết quả cần quan sát riêng.

### Backend dựa vào đâu để nhận hoặc bỏ qua?

1. Khi MQTT trở lại, firmware duyệt hàng đợi và kiểm file còn thuộc đúng controller, chữ ký còn khớp với mã hiện tại. File hỏng hoặc gắn với định danh và mã đăng ký cũ có thể bị loại ở firmware. Firmware gửi từng file theo cơ chế giữ một mục đang chờ, với chu kỳ thử lại 2,5 giây khi chưa có xác nhận.
2. `EdgeNotificationSyncListener` chỉ xử lý loại `ALERT_SYNC`, kiểm cấu trúc và chuyển thông tin sang `EdgeAlertReceiptServiceImpl`. Service tìm controller theo MAC từ topic, so controller ID trong bản tin, lấy MQTT code của controller từ DB và tính lại HMAC. Nếu không qua kiểm tra danh tính hoặc chữ ký, service không sinh ACK hợp lệ. Nếu xử lý DB lỗi, listener cũng không gửi ACK xác nhận đã lưu.
3. Với sự kiện qua xác thực, repository tra gateway đã claim, đang gắn phòng còn hiệu lực, và luật cùng hệ thống. Nó thử chèn thông báo với `id=eventId`. Nếu chèn mới và có binding thì xếp Telegram. Nếu PK đã tồn tại, service kiểm dòng có cùng controller nguồn, ID luật và nguồn `EDGE` để nhận ra đây là cùng sự kiện đã lưu.
4. Kết quả `STORED` bao gồm sự kiện vừa lưu hoặc đã có đúng nguồn. Nếu xác thực thành công nhưng sự kiện không thể lưu theo phạm vi hiện tại, chẳng hạn luật đã bị xóa, service có thể trả `SKIPPED`. Cả hai ACK đều có HMAC, UUID và trạng thái trong dữ liệu được ký. Listener phát ACK sau khi service giao dịch đã trả về. Firmware kiểm ACK khớp file đang chờ, đúng trạng thái và đúng HMAC rồi xóa file đó. Với SKIPPED firmware ghi dấu vết để việc gửi có thể tiến sang mục khác.

### Một ví dụ đủ để giải thích việc thử lại

Lúc 19:30 MQTT mất, ESP32 ghi sự kiện N vào flash. Lúc 20:05 nó kết nối lại và gửi N. PostgreSQL đã lưu N và việc gửi bot nếu lúc này chủ nhà có binding. ACK mất trên đường về. ESP32 vẫn có file N, nên gửi lại **cùng ID**. Lần sau PostgreSQL nhận ra N đã tồn tại đúng nguồn và backend ký lại ACK. Firmware xóa file sau khi nhận ACK hợp lệ. Kết quả là một thông báo trong hộp thư và tối đa một hàng gửi Telegram cho N.

Phạm vi chống trùng này gắn với một `eventId`. Cloud và Edge có thể quan sát dữ liệu hoặc kết nối lệch nhau gần thời điểm chuyển mạng. Nếu hai phía thực sự hình thành hai sự kiện riêng thì chúng có ID khác và có thể cùng hiện. Ngoài ra, nếu ESP32 chưa biết giờ vào lúc kích hoạt, DB vẫn lưu được với `occurred_at=NULL` và `received_at` lúc backend ghi nhận. Khi xem CSDL, xét `origin`, ID sự kiện, thời điểm nhận và kết quả action trước khi kết luận một tin là bản lặp.

**Đọc code theo chuỗi** `firmware/src/main.cpp` → `firmware/src/offline/alert_queue.cpp` → `EdgeNotificationSyncListener.java` → `EdgeAlertReceiptServiceImpl.java` → `NotificationRepository.java`. Khi muốn đọc kỹ vì sao Edge giữ được hoạt động khi mất mạng, xem [bài Offline](offline-flow.md).

## Demo thông báo và câu hỏi bảo vệ

### Kịch bản có thể lần theo từ đầu đến cuối

Chuẩn bị gateway và cảm biến đã kết nối, một luật chỉ gửi thông báo đã bật và đã đồng bộ xuống ESP32 nếu demo Edge, hai tài khoản web khi cần kiểm quyền, và Telegram đã cấu hình. Với ngưỡng thử đơn giản, để số đo dưới ngưỡng trước khi đưa lên trên. Kiểm badge và nội dung chi tiết. Đứng ở tab khác nếu muốn thấy thông báo máy tính và đã cấp quyền. Dùng bot để chứng minh đường gửi khi đóng web. Sau đó bấm đã đọc, tải lại và xem trạng thái. Nếu demo cả Edge, ngắt đường MQTT trong khi vẫn cấp điện cho ESP32, tạo một cạnh lên mới, rồi nối lại và đối chiếu hai mốc trong chi tiết. Đưa số đo về vùng sai và chờ đủ cooldown nếu cần tạo thêm một lần kích hoạt.

| Điều muốn chứng minh | Thao tác và bằng chứng |
| --- | --- |
| Số đo giữ nguyên trên ngưỡng không tạo tin liên tục | Tạo cạnh lên, rồi giữ số đo trong vùng đúng. Badge tăng khi có cạnh lên và không tăng theo từng số đo giữ cùng trạng thái. |
| Hộp thư có phân quyền | Tài khoản nhận mở được chi tiết. Đăng nhập tài khoản khác và mở cùng ID để quan sát 404. |
| Chuông và Telegram phụ trách hai đường | Quan sát hộp thư khi bot chưa liên kết. Liên kết và tạo một sự kiện mới, sau đó đóng web để kiểm bot vẫn nhận từ backend. |
| Link đã hết hiệu lực khi tạo lại | Tạo N1, tạo N2 trên cùng tài khoản đang chờ, rồi lần lượt thử link cũ và mới. Quan sát trạng thái web để phân biệt bước ghép với tin xác nhận. |
| Ngắt liên kết không đổi trạng thái hộp thư | Ngắt liên kết trên web, tạo sự kiện mới, kiểm chuông và đường gửi Telegram. Nếu một tin cũ đang gửi tới thì đối chiếu thời điểm worker đã lấy nó. |
| Edge gửi bù đúng sự kiện | Tạo cảnh báo khi mất MQTT, nối lại rồi xem nguồn Edge, thời gian xảy ra và nhận. Nếu diễn tập mất ACK, đối chiếu UUID của các lần gửi lại và số bản ghi được lưu. |

### Câu 1. Làm sao backend biết chat Telegram nào thuộc tài khoản đang đăng nhập?

Backend xác định tài khoản qua request web và lưu mã ngẫu nhiên vào dòng của tài khoản đó. Telegram chuyển mã qua `/start` trong message kèm chat ID. Backend chỉ ghép khi mã còn hạn, chưa dùng, chat riêng và chat ID thỏa khóa duy nhất. Sự liên kết dựa trên việc chat đó trình được mã, nên cần giữ URL chứa mã riêng trong lúc chờ.

### Câu 2. Vì sao hủy theo user_id còn xếp việc gửi theo binding_id?

`user_id` xác định người có quyền thay đổi thiết lập trên web. `binding_id` xác định một lần cấp đường nhận tin. Sau khi hủy B1 và ghép B2, công việc cũ mất binding để gửi và sẽ không chuyển sang chat mới. Một lượt đã lấy chat cũ và đã bắt đầu gọi Telegram có thể hoàn tất.

### Câu 3. Tại sao web báo Đã liên kết mà bot chưa nhắn?

Trạng thái web đến từ dòng đã lưu `chat_id` trong DB. Việc gửi xác nhận diễn ra sau bước ghi và có thể lỗi riêng. Kiểm trạng thái liên kết, sau đó dùng một thông báo mới và xem hàng gửi để chẩn đoán Bot API.

### Câu 4. Bấm Đọc tất cả có đánh dấu mọi tin đến cùng lúc không?

Server đánh dấu các dòng của tài khoản có `received_at` đến mốc `snapshotAt` được gửi lên. Tin nhận sau mốc vẫn chưa đọc. Một cảnh báo Edge xảy ra trước nhưng tới backend sau mốc cũng vẫn chưa đọc.

### Câu 5. Chuông thấy tin, tại sao màn hình máy tính không bật thông báo?

Thông báo máy tính phụ thuộc quyền, ngữ cảnh bảo mật, focus và việc tin mới vừa xuất hiện trên trang đầu ở lượt polling. Hộp thư lưu đầy đủ trong PostgreSQL. Telegram có hàng gửi riêng và có thể hoạt động khi web đóng.

### Câu 6. ACK mất thì hệ thống chống trùng ở đâu?

Firmware giữ UUID trên file tới khi có ACK hợp lệ. Backend dùng UUID làm PK và đối chiếu nguồn trước khi xác nhận bản đã có. Hàng Telegram chỉ được tạo lúc chèn mới. Retry của cuộc gọi Bot API có giới hạn riêng và vẫn có thể tạo tin trùng khi mạng mất sau lúc Telegram đã nhận.

### Câu 7. LWT có chứng minh router hỏng, hay chỉ biết gateway mất kết nối?

LWT phản ánh broker phát hiện phiên MQTT kết thúc đột ngột. Mất điện, mất Wi‑Fi hoặc mất đường tới broker đều có thể dẫn tới tín hiệu đó. Muốn xác định nguyên nhân, đối chiếu trạng thái router, ESP32 và broker. Thời điểm hiển thị là lúc backend quan sát được LWT.

### Câu 8. Muốn tìm bug nhanh nên nhìn dữ liệu nào trước?

Xác định loại sự kiện và người nhận, rồi tìm hàng trong `notifications`. Nếu chưa có, đi ngược về trigger Cloud, sự kiện MQTT hoặc ACK Edge. Nếu đã có nhưng thiếu Telegram, xem `telegram_deliveries` và binding. Nếu chỉ thiếu chuông hoặc banner máy tính, xem response hộp thư, thời điểm polling, trạng thái đã đọc và quyền trình duyệt.
