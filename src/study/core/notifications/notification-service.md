# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `NotificationServiceImpl.java`

`NotificationServiceImpl` là lớp nghiệp vụ trung tâm của module thông báo (`modules/notification`), đóng vai trò cầu nối giữa **hai đầu vào** (luồng đọc/đánh dấu đã đọc từ `NotificationController` và luồng phát sinh sự kiện từ Cloud Rule trong `RuleEvaluatorServiceImpl`, Gateway BIRTH/LWT từ `MqttInboundEventListener`, Edge `ALERT_SYNC` từ `EdgeAlertReceiptServiceImpl`) với **hai bảng PostgreSQL** (`notifications` cho hộp thư web và `telegram_deliveries` cho hàng đợi gửi bot Telegram). Mọi thao tác tạo thông báo mới đều cố gắng chèn `notifications` và xếp hàng Telegram trong **cùng một transaction** để đảm bảo tính nguyên tử.

## 1. Package, Imports & Khai báo lớp

```java
// Khai báo package `modules.notification.service.impl` chứa phần cài đặt nghiệp vụ (`NotificationServiceImpl`), tách biệt rõ ràng với interface hợp đồng `NotificationService` để Controller và các Listener chỉ phụ thuộc vào abstraction và dễ dàng mock khi viết unit test.
package com.iot.platform.modules.notification.service.impl;

// ============================================================================
// CỤM IMPORT 1: Các kiểu chuẩn của Java (`java.time.*`, `java.util.*`)
// Móc nối: `Instant` khớp với cột `TIMESTAMPTZ` trong PostgreSQL, `List` chứa trang DTO trả về web, và `UUID` là khóa chính 128-bit thống nhất toàn hệ thống.
// ============================================================================
import java.time.Instant; // Nhập kiểu mốc thời gian chuẩn UTC `Instant` để biểu diễn `occurredAt`, `receivedAt`, `snapshotAt` và mốc an toàn `Instant.EPOCH` (1970-01-01T00:00:00Z), tránh lệch múi giờ giữa ESP32, Backend và Frontend.
import java.util.List; // Nhập `List` để lưu danh sách có thứ tự các `NotificationItemResponse` trên trang hộp thư hiện tại trả về trong `NotificationInboxResponse`.
import java.util.UUID; // Nhập `UUID` (128-bit) làm định danh duy nhất cho `notificationId`, `userId` (người nhận), `systemId`, `ruleId`, `controllerId` và `eventId` do ESP32 tự sinh ở Edge.

// ============================================================================
// CỤM IMPORT 2: Spring Data & Spring Framework (`PageRequest`, `Slice`, `@Service`, `@Transactional`)
// Móc nối: `Slice` tối ưu truy vấn cuộn vô hạn/phân trang trên bảng `notifications` lớn mà không chạy `COUNT(*)`; `@Transactional` giữ atomicity giữa insert thông báo và enqueue Telegram.
// ============================================================================
import org.springframework.data.domain.PageRequest; // Nhập `PageRequest` để đóng gói cặp `(page, PAGE_SIZE)` làm tham số `Pageable` truyền xuống `NotificationRepository.findByRecipientIdOrderByReceivedAtDescIdDesc(...)`.
import org.springframework.data.domain.Slice; // Nhập `Slice` thay vì `Page` vì `Slice` chỉ yêu cầu DB lấy `PAGE_SIZE + 1` dòng (21 dòng) để xác định `hasNext()` mà không tốn một câu truy vấn `SELECT COUNT(*)` toàn bảng.
import org.springframework.stereotype.Service; // Nhập `@Service` để đăng ký `NotificationServiceImpl` thành một Spring Bean trong ApplicationContext, phục vụ inject vào `NotificationController`, `EdgeAlertReceiptServiceImpl` và các listener sự kiện.
import org.springframework.transaction.annotation.Transactional; // Nhập `@Transactional` để phân tách rõ transaction chỉ đọc (`readOnly = true`) cho luồng xem hộp thư và transaction đọc-ghi nguyên tử cho luồng ghi thông báo + xếp hàng Telegram.

// ============================================================================
// CỤM IMPORT 3: Ngoại lệ chuẩn hóa & Các thành phần nội bộ module `notification`
// Móc nối: Liên kết `NotificationServiceImpl` với `GlobalExceptionHandler` (qua `AppException`/`ErrorCode`), các DTO phản hồi web, Entity `Notification` và hai Repository thao tác SQL gốc.
// ============================================================================
import com.iot.platform.common.exception.AppException; // Nhập lớp ngoại lệ nghiệp vụ thống nhất `AppException`; khi ném ra ở Service sẽ được `GlobalExceptionHandler` bắt lại và chuyển thành JSON lỗi chuẩn hóa.
import com.iot.platform.common.exception.ErrorCode; // Nhập enum `ErrorCode` để sử dụng `ErrorCode.NOT_FOUND` (HTTP 404) khi thông báo không tồn tại hoặc không thuộc quyền sở hữu của `userId` đang đăng nhập.
import com.iot.platform.modules.notification.dto.NotificationInboxResponse; // Nhập record DTO `NotificationInboxResponse` gói 4 trường trả về cho `GET /api/v1/notifications`: `items`, `unreadCount`, `hasMore` và `snapshotAt`.
import com.iot.platform.modules.notification.dto.NotificationItemResponse; // Nhập record DTO `NotificationItemResponse` biểu diễn đầy đủ thông tin một thông báo để Frontend hiển thị ở chuông, trang lịch sử và trang chi tiết.
import com.iot.platform.modules.notification.entity.Notification; // Nhập Entity `Notification` ánh xạ trực tiếp tới bảng `notifications` trong PostgreSQL (lưu snapshot tên nhà, tên đối tượng, nguồn `CLOUD`/`EDGE` và thời điểm đọc).
import com.iot.platform.modules.notification.repository.NotificationRepository; // Nhập `NotificationRepository` cung cấp cả Spring Data JPA query (`Slice`, `count`, `exists`) lẫn native SQL (`markRead`, `markReadThrough`, `insertCloudRule`, `insertGateway`, `insertEdgeRule`).
import com.iot.platform.modules.notification.repository.TelegramDeliveryRepository; // Nhập `TelegramDeliveryRepository` để gọi `enqueueForNotification(id)` đẩy việc gửi tin vào bảng hàng đợi `telegram_deliveries` ngay sau khi insert thông báo thành công.
import com.iot.platform.modules.notification.service.NotificationService; // Nhập interface `NotificationService` định nghĩa hợp đồng nghiệp vụ mà `NotificationServiceImpl` cam kết triển khai đầy đủ.

// ============================================================================
// CỤM IMPORT 4: Lombok giảm mã mẫu Constructor Injection
// ============================================================================
import lombok.RequiredArgsConstructor; // Nhập `@RequiredArgsConstructor` để Lombok tự động sinh constructor nhận toàn bộ trường `private final` lúc biên dịch, giúp Spring thực hiện Constructor Injection sạch sẽ và bất biến.

// ============================================================================
// CỤM ANNOTATION CẤP CLASS, HẰNG SỐ & DEPENDENCY CỦA `NotificationServiceImpl`
// ============================================================================
@Service // Đăng ký `NotificationServiceImpl` làm Spring Service Bean để các lớp tầng Controller (`NotificationController`), Rule Engine và MQTT Listener có thể inject thông qua interface `NotificationService`.
@RequiredArgsConstructor // Tự động tạo constructor `NotificationServiceImpl(NotificationRepository notifications, TelegramDeliveryRepository deliveries)` nhằm tiêm 2 dependency bất biến mà không cần viết boilerplate thủ công.
public class NotificationServiceImpl implements NotificationService { // Khai báo lớp công khai `NotificationServiceImpl` triển khai đầy đủ hợp đồng `NotificationService` cho cả luồng Web API và luồng Event/Edge.

    // Hằng số cố định kích thước mỗi trang của hộp thư là 20 bản ghi (`PAGE_SIZE = 20`); cả dropdown chuông trên Header (lấy trang 0) và trang Lịch sử thông báo (`?page=0,1,...`) đều dùng chung kích thước này để đồng nhất UX.
    private static final int PAGE_SIZE = 20;

    private final NotificationRepository notifications; // Dependency `NotificationRepository` chịu trách nhiệm đọc hộp thư theo `recipientId`, đếm tin chưa đọc, đánh dấu đã đọc và chạy `INSERT ... SELECT` snapshot cho Cloud/Gateway/Edge.
    private final TelegramDeliveryRepository deliveries; // Dependency `TelegramDeliveryRepository` chịu trách nhiệm chèn bản ghi hàng đợi vào `telegram_deliveries` ngay khi có thông báo mới (nếu người nhận đã liên kết Telegram).
```

## 2. Luồng đọc hộp thư & đánh dấu đã đọc (`inbox`, `get`, `read`, `readThrough`)

Nhóm phương thức này phục vụ trực tiếp cho 4 endpoint trên `NotificationController`. Điểm thiết kế quan trọng là **mọi truy vấn đều lọc theo `userId` (lấy từ `CurrentUserProvider`)** để chống lộ thông báo của người dùng khác (IDOR), và dùng **mốc `snapshotAt`** cho thao tác "Đọc tất cả" nhằm tránh đánh dấu nhầm tin vừa mới đến sau khi người dùng mở chuông.

```java
    // ========================================================================
    // CỤM HÀM ĐỌC & ĐÁNH DẤU ĐÃ ĐỌC (PHỤC VỤ `NotificationController`)
    // Bảo vệ chống IDOR bằng cách luôn ràng buộc `recipientId = userId` trong mọi câu truy vấn và câu lệnh `UPDATE`.
    // ========================================================================

    @Override // Đánh dấu ghi đè phương thức `inbox` được khai báo trong interface `NotificationService` để trình biên dịch kiểm tra chữ ký hàm.
    @Transactional(readOnly = true) // Mở transaction chỉ đọc (`readOnly = true`) vì hàm chỉ truy vấn danh sách và đếm số chưa đọc, giúp tối ưu kết nối DB và bỏ qua dirty-checking của Hibernate.
    public NotificationInboxResponse inbox(UUID userId, int page) { // Khai báo hàm tải trang hộp thư thứ `page` của người dùng `userId`, trả về `NotificationInboxResponse` gồm danh sách tin, tổng chưa đọc, `hasMore` và `snapshotAt`.
        // Gọi `findByRecipientIdOrderByReceivedAtDescIdDesc` với `PageRequest.of(page, PAGE_SIZE)` để tận dụng index `idx_notifications_inbox (recipient_id, received_at DESC, id DESC)`:
        // dùng `id DESC` làm tiêu chí phụ phá hòa khi hai sự kiện có cùng `received_at` tới từng micro-giây, đồng thời `Slice` chỉ truy vấn `20 + 1` dòng nên không chạy `COUNT(*)` nặng nề.
        Slice<Notification> slice =
                notifications.findByRecipientIdOrderByReceivedAtDescIdDesc(userId, PageRequest.of(page, PAGE_SIZE)); // Lưu kết quả `Slice<Notification>` chứa tối đa 20 phần tử cùng cờ `hasNext()` báo còn trang kế tiếp hay không.
        // Chuyển đổi từng Entity `Notification` trong nội dung trang hiện tại sang record DTO `NotificationItemResponse` bằng method reference `NotificationServiceImpl::toItem`:
        List<NotificationItemResponse> items =
                slice.getContent().stream().map(NotificationServiceImpl::toItem).toList(); // Gọi `slice.getContent()` lấy danh sách Entity của trang hiện tại, biến đổi qua `toItem` và gom thành `List` bất biến bằng `.toList()`.
        // Đếm tổng số thông báo chưa đọc (`read_at IS NULL`) trên TOÀN BỘ hộp thư của `userId` (không giới hạn trong 20 phần tử của trang hiện tại) nhờ partial index `idx_notifications_unread` trên PostgreSQL.
        long unread = notifications.countByRecipientIdAndReadAtIsNull(userId);
        // Xác định mốc con trỏ thời gian `snapshotAt` cho thao tác "Đọc tất cả" (`readThrough`): nếu trang rỗng trả `Instant.EPOCH` (1970-01-01) để lỡ client gửi lên cũng không đánh dấu nhầm tin mới; ngược lại lấy `receivedAt` của tin mới nhất (`items.getFirst()`).
        Instant snapshotAt = items.isEmpty() ? Instant.EPOCH : items.getFirst().receivedAt();
        // Đóng gói và trả về `NotificationInboxResponse`: truyền `items`, tổng `unread`, cờ `slice.hasNext()` làm `hasMore` (bật/tắt nút tải thêm ở Frontend) và con trỏ `snapshotAt` chống race condition khi có tin mới đến sau lúc mở chuông.
        return new NotificationInboxResponse(items, unread, slice.hasNext(), snapshotAt);
    }

    @Override // Đánh dấu ghi đè phương thức `get` từ interface `NotificationService`.
    @Transactional(readOnly = true) // Mở transaction chỉ đọc (`readOnly = true`) vì hàm chỉ đọc chi tiết một thông báo theo `id` và `userId`.
    public NotificationItemResponse get(UUID userId, UUID id) { // Khai báo hàm lấy chi tiết một thông báo theo `id`, bắt buộc phải khớp cả chủ sở hữu `userId` để ngăn truy cập trái phép.
        // Truy vấn theo ĐỒNG THỜI `id` và `recipientId = userId`: nếu bản ghi không tồn tại HOẶC thuộc về tài khoản khác, cả hai đều trả 404 `NOT_FOUND` (thay vì 403) để tránh làm lộ thông tin UUID có tồn tại trong DB hay không.
        return notifications
                .findByIdAndRecipientId(id, userId) // Trả về `Optional<Notification>` chỉ khi tìm thấy đúng thông báo có `id` và thuộc về `userId`.
                .map(NotificationServiceImpl::toItem) // Ánh xạ Entity `Notification` tìm được sang DTO `NotificationItemResponse` bằng helper tĩnh `toItem` (ẩn trường nội bộ `sourceControllerId`).
                .orElseThrow(() -> new AppException(ErrorCode.NOT_FOUND)); // Nếu `Optional` rỗng, ném `AppException(ErrorCode.NOT_FOUND)` để `GlobalExceptionHandler` trả HTTP 404 về cho Frontend.
    }

    @Override // Đánh dấu ghi đè phương thức `read` từ interface `NotificationService`.
    @Transactional // Mở transaction đọc-ghi mặc định (`readOnly = false`) vì hàm thực thi câu `UPDATE` lên cột `read_at` trong bảng `notifications`.
    public void read(UUID userId, UUID id) { // Khai báo hàm đánh dấu một thông báo cụ thể `id` thuộc về `userId` là đã đọc.
        // Gọi native query `markRead(id, userId)` chạy `UPDATE notifications SET read_at = COALESCE(read_at, clock_timestamp()) WHERE id = :id AND recipient_id = :userId`:
        // dùng `COALESCE` để giữ tính idempotent (nếu đã đọc từ trước thì giữ nguyên mốc đọc đầu tiên); nếu số dòng bị tác động `== 0` (không tồn tại hoặc sai chủ) thì ném 404 `NOT_FOUND`.
        if (notifications.markRead(id, userId) == 0) {
            // Ném `AppException(ErrorCode.NOT_FOUND)` (HTTP 404) khi không có dòng nào khớp cặp `(id, userId)` được cập nhật.
            throw new AppException(ErrorCode.NOT_FOUND);
        }
    }

    @Override // Đánh dấu ghi đè phương thức `readThrough` từ interface `NotificationService`.
    @Transactional // Mở transaction đọc-ghi để cập nhật hàng loạt cột `read_at` cho các thông báo chưa đọc của `userId`.
    public void readThrough(UUID userId, Instant snapshotAt) { // Khai báo hàm đánh dấu đã đọc toàn bộ các thông báo chưa đọc có thời điểm nhận không vượt quá mốc con trỏ `snapshotAt`.
        // Gọi native query `markReadThrough(userId, snapshotAt)` cập nhật `read_at = clock_timestamp()` cho các bản ghi `read_at IS NULL` thỏa `received_at <= LEAST(CAST(:snapshotAt AS timestamptz), clock_timestamp())`:
        // chốt trần bằng `snapshotAt` (và chặn mốc tương lai bằng `clock_timestamp()`) giúp những thông báo vừa tới sau khi người dùng mở chuông KHÔNG bị nuốt mất trạng thái chưa đọc.
        notifications.markReadThrough(userId, snapshotAt);
    }
```

## 3. Luồng phát sinh thông báo & xếp hàng Telegram (`cloudRule`, `gateway`, `edgeRule`, `toItem`)

Ba hàm ghi nhận sự kiện (`cloudRule`, `gateway`, `edgeRule`) đều chèn dữ liệu bằng native `INSERT ... SELECT` trong `NotificationRepository` để **chụp ảnh (snapshot) `system_name`, `subject_name` và tra `owner_id` ngay tại thời điểm tạo**. Nếu câu lệnh insert chèn thành công (`> 0` dòng), service lập tức gọi `deliveries.enqueueForNotification(id)` trong cùng transaction để tạo công việc gửi Telegram nếu người nhận đang có liên kết hợp lệ.

```java
    // ========================================================================
    // CỤM HÀM PHÁT SINH THÔNG BÁO TỪ 3 NGUỒN SỰ KIỆN & XẾP HÀNG TELEGRAM
    // Mỗi hàm chạy `INSERT ... SELECT` để snapshot tên ngôi nhà/đối tượng tại thời điểm xảy ra sự kiện, sau đó gọi `enqueueForNotification` trong cùng transaction.
    // ========================================================================

    @Override // Đánh dấu ghi đè phương thức `cloudRule` từ interface `NotificationService` (được `RuleEvaluatorServiceImpl` gọi khi luật trên Cloud kích hoạt).
    @Transactional // Gộp bước chèn dòng `notifications` và bước xếp hàng `telegram_deliveries` vào chung một transaction nguyên tử để tránh có thông báo nhưng mất job Telegram khi lỗi giữa chừng.
    public void cloudRule(UUID systemId, UUID ruleId, Instant occurredAt) { // Khai báo hàm tạo thông báo khi một rule trên Cloud kích hoạt trong hệ thống `systemId` tại thời điểm `occurredAt`.
        // Sinh `UUID.randomUUID()` làm khóa chính `id` mới cho thông báo xuất phát từ Cloud (khác với luồng Edge dùng `eventId` do ESP32 gửi lên).
        UUID id = UUID.randomUUID();
        // Gọi native `insertCloudRule`: thực hiện `INSERT INTO notifications ... SELECT ... FROM rules r JOIN systems s ON s.id = r.system_id WHERE r.id = :ruleId AND s.id = :systemId AND r.notify_enabled`:
        // câu SQL vừa lấy `s.owner_id` làm `recipient_id`, vừa snapshot `s.name` / `r.name`, và chỉ chèn khi `r.notify_enabled = true` (trả `> 0` nếu chèn thành công).
        if (notifications.insertCloudRule(id, systemId, ruleId, occurredAt) > 0) {
            // Chỉ khi bản ghi `notifications` thực sự được chèn vào DB thì mới gọi `deliveries.enqueueForNotification(id)` để tạo dòng `PENDING` trong `telegram_deliveries` nếu chủ nhà đã liên kết Telegram (`binding_id IS NOT NULL`).
            deliveries.enqueueForNotification(id);
        }
    }

    @Override // Đánh dấu ghi đè phương thức `gateway` từ interface `NotificationService` (được `MqttInboundEventListener` gọi khi nhận gói BIRTH/LWT của Gateway).
    @Transactional // Gộp bước chèn thông báo trạng thái Gateway và xếp hàng Telegram trong một transaction đọc-ghi thống nhất.
    public void gateway(UUID controllerId, boolean online, Instant occurredAt) { // Khai báo hàm tạo thông báo khi Gateway `controllerId` chuyển trạng thái kết nối (`online = true` cho BIRTH, `false` cho LWT) lúc `occurredAt`.
        // Sinh `UUID` ngẫu nhiên mới cho sự kiện thay đổi trạng thái kết nối của bộ điều khiển trung tâm `controllerId`.
        UUID id = UUID.randomUUID();
        // Ánh xạ cờ boolean `online` sang chuỗi `kind`: `GATEWAY_ONLINE` khi kết nối lại (BIRTH), ngược lại `GATEWAY_OFFLINE` khi mất kết nối đột ngột (LWT).
        String kind = online ? "GATEWAY_ONLINE" : "GATEWAY_OFFLINE";
        // Ánh xạ cờ boolean `online` sang mức độ nghiêm trọng `severity`: `INFO` khi Gateway online trở lại, ngược lại `WARN` khi offline để Frontend bật banner cảnh báo.
        String severity = online ? "INFO" : "WARN";
        // Gọi native `insertGateway`: JOIN `controllers -> spaces -> systems` để tìm `s.owner_id` và chỉ chèn nếu Gateway đã claim (`c.is_claimed`), chưa xóa mềm (`c.deleted_at IS NULL`) và phòng chưa xóa mềm (`sp.deleted_at IS NULL`).
        if (notifications.insertGateway(id, controllerId, kind, severity, occurredAt) > 0) {
            // Chỉ xếp công việc gửi Telegram vào `telegram_deliveries` khi câu `insertGateway` chèn thành công 1 dòng thông báo hợp lệ vào `notifications`.
            deliveries.enqueueForNotification(id);
        }
    }

    @Override // Đánh dấu ghi đè phương thức `edgeRule` từ interface `NotificationService` (được `EdgeAlertReceiptServiceImpl` gọi sau khi xác thực HMAC bản tin `ALERT_SYNC`).
    @Transactional // Đảm bảo quá trình chèn chống trùng `ON CONFLICT (id) DO NOTHING`, kiểm tra nguồn trùng và xếp hàng Telegram diễn ra nhất quán trong cùng transaction.
    public boolean edgeRule(UUID controllerId, UUID eventId, UUID ruleId, Instant occurredAt, Boolean actionExecuted) { // Khai báo hàm lưu cảnh báo gửi bù từ Edge (`ALERT_SYNC`), trả `true` nếu ứng với `STORED` hoặc `false` nếu `SKIPPED`.
        // Khác với `cloudRule`, ở luồng Edge `eventId` do ESP32 sinh và giữ làm khóa chính `id`: `insertEdgeRule` kiểm tra `controller` đã claim + chưa xóa mềm + `rule` cùng `system` và dùng `ON CONFLICT (id) DO NOTHING` để chống chèn trùng khi firmware retry.
        int inserted = notifications.insertEdgeRule(eventId, controllerId, ruleId, occurredAt, actionExecuted);
        // Nếu `inserted > 0`, đây là lần ĐẦU TIÊN server tiếp nhận `eventId` này (không phải bản tin gửi lại do mất `ALERT_ACK` trước đó):
        if (inserted > 0) {
            // Chỉ xếp hàng gửi Telegram một lần duy nhất ở lần chèn đầu tiên (`inserted > 0`), tuyệt đối không tạo thêm job Telegram nếu ESP32 gửi lại `ALERT_SYNC` do retry mạng.
            deliveries.enqueueForNotification(eventId);
            // Trả về `true` để `EdgeAlertReceiptServiceImpl` ký gói `ALERT_ACK` với `status = "STORED"`, báo cho firmware xóa tệp cảnh báo khỏi LittleFS.
            return true;
        }
        // Khi `inserted == 0`, kiểm tra xem `eventId` đã tồn tại từ trước có khớp chính xác nguồn `(id = eventId, source_controller_id = controllerId, subject_id = ruleId, origin = 'EDGE')` hay không:
        // nếu khớp (trường hợp firmware retry vì lần trước mất ACK) -> trả `true` (`STORED`) để phát lại ACK; ngược lại (luật đã xóa, sai controller/phòng, hoặc đụng UUID giả mạo) -> trả `false` (`SKIPPED`).
        return notifications.existsByIdAndSourceControllerIdAndSubjectIdAndOrigin(
                eventId, controllerId, ruleId, "EDGE"); // Thực thi truy vấn đối chiếu 4 trường khóa/nguồn để phân biệt bản tin retry hợp lệ với bản tin không hợp lệ.
    }

    // ========================================================================
    // HÀM HELPER NỘI BỘ: ÁNH XẠ ENTITY `Notification` SANG RECORD `NotificationItemResponse`
    // Dùng chung cho cả `inbox(...)` và `get(...)` để bảo đảm cấu trúc JSON trả ra cho Frontend nhất quán tuyệt đối.
    // ========================================================================
    private static NotificationItemResponse toItem(Notification n) { // Khai báo helper tĩnh `toItem` chuyển đổi một Entity `Notification` sang record DTO bất biến `NotificationItemResponse` (loại bỏ `recipientId` và `sourceControllerId` nội bộ).
        // Khởi tạo và trả về bản ghi `NotificationItemResponse` gồm đủ 12 trường công khai cho giao diện Web:
        return new NotificationItemResponse(
                n.getId(), // Truyền `id` (UUID) của thông báo để Frontend dùng làm khóa React key và mở URL `/notifications/{id}`.
                n.getSystemId(), // Truyền `systemId` (UUID ngôi nhà) giúp giao diện nhóm hoặc lọc thông báo theo từng hệ thống.
                n.getSystemName(), // Truyền `systemName` đã snapshot lúc tạo thông báo (giữ đúng tên lịch sử ngay cả khi chủ nhà đổi tên nhà sau này).
                n.getKind(), // Truyền loại sự kiện `kind` (`RULE_TRIGGERED`, `GATEWAY_ONLINE`, `GATEWAY_OFFLINE`) để Frontend chọn biểu tượng và tiêu đề tiếng Việt tương ứng.
                n.getSeverity(), // Truyền mức độ cảnh báo `severity` (`INFO` hoặc `WARN`) để tô màu huy hiệu và bật banner cảnh báo Gateway mất kết nối.
                n.getOrigin(), // Truyền nguồn phát sinh `origin` (`CLOUD` hoặc `EDGE`) để giao diện ghi chú thêm nếu cảnh báo được ghi offline tại Gateway.
                n.getSubjectId(), // Truyền `subjectId` (`ruleId` nếu là luật, `controllerId` nếu là trạng thái Gateway) để liên kết ngữ cảnh đối tượng gây sự kiện.
                n.getSubjectName(), // Truyền `subjectName` (tên luật hoặc tên Gateway đã snapshot tại thời điểm phát sinh sự kiện).
                n.getOccurredAt(), // Truyền `occurredAt` (thời điểm sự kiện thực sự xảy ra; có thể `null` nếu Gateway Edge chưa có giờ NTP lúc mất mạng).
                n.getReceivedAt(), // Truyền `receivedAt` (thời điểm máy chủ PostgreSQL ghi nhận bản ghi thông báo, luôn có giá trị UTC chính xác).
                n.getReadAt(), // Truyền `readAt` (mốc thời gian người dùng đã đọc thông báo; bằng `null` nếu thông báo vẫn đang ở trạng thái chưa đọc).
                n.getActionExecuted()); // Truyền `actionExecuted` (cho biết lệnh điều khiển kèm theo ở Edge có thực thi thành công hay thất bại; `null` đối với sự kiện không có kết quả thực thi Edge).
    }
}
```
