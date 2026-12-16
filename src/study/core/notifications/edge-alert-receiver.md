# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `EdgeAlertReceiptServiceImpl.java`

`EdgeAlertReceiptServiceImpl` là lớp xử lý lớp bảo mật và tiếp nhận cảnh báo gửi bù từ ESP32 khi mất kết nối MQTT (`ALERT_SYNC`). Nó được `EdgeNotificationSyncListener` gọi sau khi tách JSON từ MQTT topic sync, thực hiện **khóa dòng controller theo MAC (`FOR UPDATE`)**, **kiểm tra chữ ký HMAC-SHA256** bằng `mqttCode` riêng của gateway qua so sánh thời gian hằng (`MessageDigest.isEqual`), **chuẩn hóa mốc thời gian xảy ra**, gọi `NotificationService.edgeRule(...)` để lưu chống trùng theo `eventId`, và trả về bản tin **`ALERT_ACK` đã ký HMAC** (`STORED` hoặc `SKIPPED`) để firmware yên tâm xóa file khỏi LittleFS.

## 1. Package, Imports & Khai báo lớp

```java
// Khai báo package `modules.notification.service.impl` chứa phần cài đặt nghiệp vụ tiếp nhận cảnh báo Edge (`EdgeAlertReceiptServiceImpl`), tách khỏi interface `EdgeAlertReceiptService` để `EdgeNotificationSyncListener` phụ thuộc qua hợp đồng trừu tượng.
package com.iot.platform.modules.notification.service.impl;

// ============================================================================
// CỤM IMPORT 1: Mã hóa HMAC-SHA256, So sánh an toàn thời gian hằng, Thời gian & Dữ liệu
// Móc nối: Triển khai giao thức chứng thực hai chiều `UPJ:ALERT:1` / `UPJ:ALERT:ACK:1` khớp từng byte với hàm `sign()` trong `firmware/src/offline/alert_queue.cpp`.
// ============================================================================
import java.nio.charset.StandardCharsets; // Nhập `StandardCharsets` để dùng `US_ASCII` khi chuyển chuỗi hex 64 ký tự sang mảng byte cho `MessageDigest.isEqual(...)` và `UTF_8` khi ký chuỗi thông điệp HMAC.
import java.security.GeneralSecurityException; // Nhập `GeneralSecurityException` làm lớp ngoại lệ cha bắt mọi lỗi JCA (`NoSuchAlgorithmException`, `InvalidKeyException`) khi khởi tạo hoặc tính toán `HmacSHA256`.
import java.security.MessageDigest; // Nhập `MessageDigest` để sử dụng `MessageDigest.isEqual(byte[], byte[])` so sánh hai chữ ký HMAC theo thời gian hằng (constant-time), chống tấn công dò từng byte theo độ trễ phản hồi (timing attack).
import java.time.Instant; // Nhập `Instant` để chuyển đổi mốc `seconds` (epoch giây từ ESP32) thành mốc UTC chuẩn xác cho `occurredAt`, hoặc `null` nếu đồng hồ gateway chưa hợp lệ.
import java.util.HexFormat; // Nhập `HexFormat` chuẩn Java 17+ để chuyển mảng 32 byte digest SHA-256 sang chuỗi 64 ký tự hex chữ thường (`[0-9a-f]{64}`), khớp định dạng đầu ra của firmware C++.
import java.util.Map; // Nhập `Map` để dựng payload phản hồi `ALERT_ACK` gọn nhẹ dưới dạng `Map<String, String>` cho `EdgeNotificationSyncListener` serialize sang JSON gửi qua MQTT.
import java.util.UUID; // Nhập `UUID` để nhận định danh `eventId` (khóa chính chống trùng do ESP32 sinh), `controllerId` (Gateway) và `ruleId` (luật Edge đã kích hoạt).
import javax.crypto.Mac; // Nhập `Mac` của thư viện JCA (`javax.crypto`) để thực thi thuật toán tính mã xác thực thông điệp HMAC-SHA256 phía Backend.
import javax.crypto.spec.SecretKeySpec; // Nhập `SecretKeySpec` để đóng gói chuỗi khóa bí mật `mqttCode` của Controller thành đối tượng `Key` nạp cho `Mac.init(...)`.

// ============================================================================
// CỤM IMPORT 2: Spring Framework, Repository Controller, Service Notification & Lombok
// Móc nối: Liên kết khóa hàng controller (`ControllerRepository`) với luồng ghi thông báo chống trùng (`NotificationService.edgeRule`).
// ============================================================================
import org.springframework.stereotype.Service; // Nhập `@Service` để đăng ký `EdgeAlertReceiptServiceImpl` thành Spring Bean phục vụ inject vào `EdgeNotificationSyncListener`.
import org.springframework.transaction.annotation.Transactional; // Nhập `@Transactional` để bao trùm thao tác khóa dòng controller (`FOR UPDATE`), lưu thông báo `edgeRule` và xếp hàng Telegram trong một giao dịch nguyên tử.

import com.iot.platform.modules.device.controller.ControllerRepository; // Nhập `ControllerRepository` để gọi `findByMacAddressForUpdate(mac)` tìm Gateway theo MAC và khóa hàng chống xung đột cập nhật/unclaim đồng thời.
import com.iot.platform.modules.notification.service.EdgeAlertReceiptService; // Nhập interface `EdgeAlertReceiptService` định nghĩa phương thức `persist(...)` tiếp nhận gói `ALERT_SYNC`.
import com.iot.platform.modules.notification.service.NotificationService; // Nhập `NotificationService` để gọi `notifications.edgeRule(...)` lưu cảnh báo chống trùng (`ON CONFLICT (id) DO NOTHING`) và xếp hàng gửi Telegram nếu mới.

import lombok.RequiredArgsConstructor; // Nhập `@RequiredArgsConstructor` để Lombok tự sinh constructor tiêm 2 dependency `controllers` và `notifications` lúc biên dịch.

// ============================================================================
// KHAI BÁO LỚP `EdgeAlertReceiptServiceImpl` & CÁC DEPENDENCY
// ============================================================================
@Service // Đăng ký `EdgeAlertReceiptServiceImpl` là Spring Service Bean để `EdgeNotificationSyncListener` gọi khi nhận bản tin MQTT `ALERT_SYNC`.
@RequiredArgsConstructor // Tự động tạo constructor `EdgeAlertReceiptServiceImpl(ControllerRepository controllers, NotificationService notifications)` cho Constructor Injection.
public class EdgeAlertReceiptServiceImpl implements EdgeAlertReceiptService { // Khai báo lớp triển khai hợp đồng `EdgeAlertReceiptService` chịu trách nhiệm xác thực HMAC và lưu cảnh báo bù từ Edge.

    private final ControllerRepository controllers; // Kho dữ liệu `ControllerRepository` dùng tra cứu Controller theo MAC từ MQTT topic kèm khóa bi quan `FOR UPDATE` để lấy `id` và khóa bí mật `mqttCode`.
    private final NotificationService notifications; // Service thông báo trung tâm dùng để thực thi `edgeRule(...)` ghi nhận thông báo nguồn `EDGE` chống trùng lặp theo `eventId`.
```

## 2. Xác thực HMAC, chuẩn hóa thời gian, lưu cảnh báo & ký `ALERT_ACK` (`persist`, `sign`)

Lưu ý quy ước giữa `EdgeAlertReceiptServiceImpl` và `EdgeNotificationSyncListener`: nếu trả về `null` (không tìm thấy controller, sai `controllerId`, thiếu `mqttCode`, hoặc sai chữ ký HMAC), listener **sẽ không phát `ALERT_ACK`**. Chỉ khi xác thực thành công mới trả về gói `ALERT_ACK` có `status = STORED` (đã lưu mới hoặc đã tồn tại đúng nguồn) hoặc `SKIPPED` (xác thực hợp lệ nhưng luật/phòng/controller không còn thuộc phạm vi hợp lệ).

```java
    // ========================================================================
    // HÀM NGHIỆP VỤ CHÍNH: `persist(...)`
    // Thực hiện chuỗi 8 bước: Khóa MAC -> Đối chiếu controllerId -> Kiểm tra secret & proof -> Tái tạo chuỗi ký -> So sánh constant-time -> Lọc mốc thời gian -> Lưu chống trùng -> Ký ALERT_ACK.
    // ========================================================================
    @Override // Đánh dấu ghi đè phương thức `persist` từ interface `EdgeAlertReceiptService`.
    @Transactional // Mở transaction đọc-ghi giữ khóa bi quan (`FOR UPDATE`) trên dòng controller cho đến khi `notifications.edgeRule(...)` hoàn tất ghi DB, ngăn race condition khi vừa sync vừa unclaim/xoay mã.
    public Map<String, String> persist( // Khai báo hàm xử lý bản tin `ALERT_SYNC`, trả về `Map<String, String>` chứa payload `ALERT_ACK` hoặc `null` nếu từ chối im lặng.
            String mac, UUID eventId, UUID controllerId, UUID ruleId, long seconds, Boolean executed, String proof) { // Nhận MAC từ MQTT topic cùng 6 trường dữ liệu giải mã từ payload JSON `ALERT_SYNC` của ESP32.
        // Bước 1: Tìm bản ghi `Controller` theo địa chỉ `mac` (đã chuẩn hóa `AABBCCDDEEFF`) bằng khóa `FOR UPDATE`; nếu không tìm thấy bản ghi khớp thì gán `null`.
        var controller = controllers.findByMacAddressForUpdate(mac).orElse(null);
        // Bước 2: Kiểm tra sự tồn tại của `controller` và đối chiếu `controllerId` trong JSON phải khớp tuyệt đối `controller.getId()` sở hữu MAC trên topic, ngăn gateway giả mạo ID của gateway khác.
        if (controller == null || !controllerId.equals(controller.getId())) return null;
        // Bước 3: Lấy khóa bí mật `mqttCode` của controller (được cấp khi claim thiết bị) để chuẩn bị kiểm chứng chữ ký HMAC-SHA256 từ firmware gửi lên.
        String secret = controller.getMqttCode();
        // Nếu `secret` bị `null`/trắng (gateway chưa claim hợp lệ) HOẶC `proof` không khớp đúng 64 ký tự hex chữ thường (256-bit SHA-256), từ chối im lặng bằng cách trả `null` (không gửi ACK).
        if (secret == null || secret.isBlank() || !proof.matches("[0-9a-f]{64}")) return null;
        // Bước 4: Tái tạo chuỗi thông điệp gốc đúng từng ký tự (kể cả ký tự xuống dòng `\n` và tiền tố tách miền `"UPJ:ALERT:1"`) khớp 100% với hàm `event_message` trong `firmware/src/offline/alert_queue.cpp`:
        String signed = "UPJ:ALERT:1\n" + eventId + "\n" + controllerId + "\n" + ruleId + "\n" + seconds + "\n"
                + (executed == null ? "null" : executed); // Nối giá trị `executed` (chuyển thành chuỗi `"null"` nếu thiếu, hoặc `"true"`/`"false"`) vào cuối chuỗi chuẩn bị tính HMAC phía server.
        // Bước 5: Tính HMAC-SHA256 bằng `sign(secret, signed)` rồi so sánh với `proof` bằng `MessageDigest.isEqual(...)` (so sánh thời gian hằng chống timing attack):
        if (!MessageDigest.isEqual(
                sign(secret, signed).getBytes(StandardCharsets.US_ASCII), proof.getBytes(StandardCharsets.US_ASCII))) { // Chuyển cả hai chuỗi hex 64 ký tự sang mảng byte `US_ASCII` để đối chiếu từng byte an toàn.
            // Nếu chữ ký HMAC không khớp (gói tin bị giả mạo, sửa đổi trên đường truyền hoặc sai `mqttCode`), trả `null` để listener không phát `ALERT_ACK`.
            return null;
        }
        // Bước 6: Kiểm tra tính hợp lệ của đồng hồ ESP32 (`seconds`): phải nằm từ mốc `1704067200L` (`2024-01-01T00:00:00Z`, loại trường hợp firmware chưa sync NTP gửi `0`) đến tối đa `+300` giây tương lai so với giờ server:
        Instant occurredAt = seconds >= 1704067200L && seconds <= Instant.now().getEpochSecond() + 300
                ? Instant.ofEpochSecond(seconds) // Nếu `seconds` nằm trong khoảng hợp lệ, chuyển đổi sang `Instant` UTC chính xác để lưu làm `occurred_at`.
                : null; // Nếu ESP32 chưa có giờ NTP hoặc đồng hồ bị lệch bất thường, gán `null` để UI/Telegram hiển thị `"Gateway chưa xác định được giờ"` (vẫn giữ nguyên `receivedAt` của server).
        // Bước 7: Giao cho `NotificationService.edgeRule(...)` chèn chống trùng theo khóa chính `eventId`:
        // trả `true` -> `"STORED"` (vừa lưu mới + đã xếp Telegram, hoặc bản ghi cùng `eventId` + cùng nguồn đã tồn tại từ lần sync trước); trả `false` -> `"SKIPPED"` (luật/phòng/controller không còn hợp lệ).
        String result =
                notifications.edgeRule(controllerId, eventId, ruleId, occurredAt, executed) ? "STORED" : "SKIPPED"; // Chuyển kết quả boolean của `edgeRule(...)` thành chuỗi trạng thái giao thức `"STORED"` hoặc `"SKIPPED"`.
        // Bước 8: Tạo bản tin phản hồi `ALERT_ACK` dưới dạng `Map<String, String>` kèm chữ ký `proof` dùng tiền tố tách miền `"UPJ:ALERT:ACK:1"` để firmware xác thực trước khi xóa tệp cảnh báo khỏi LittleFS:
        return Map.of(
                "event", // Khóa `"event"` định danh loại bản tin phản hồi trên topic MQTT đồng bộ cảnh báo.
                "ALERT_ACK", // Giá trị hằng `"ALERT_ACK"` báo hiệu cho `AlertQueue::acknowledge()` bên firmware biết đây là gói xác nhận từ Backend.
                "eventId", // Khóa `"eventId"` đối chiếu chính xác với tệp `/alertq/<eventId>.json` đang chờ ACK trên flash của ESP32.
                eventId.toString(), // Chuỗi UUID của sự kiện vừa xử lý xong (`STORED` hoặc `SKIPPED`).
                "status", // Khóa `"status"` cho biết kết quả lưu trữ phía máy chủ để firmware ghi log và quyết định dọn hàng đợi offline.
                result, // Giá trị `"STORED"` hoặc `"SKIPPED"` vừa xác định ở bước 7.
                "proof", // Khóa `"proof"` chứa chữ ký HMAC-SHA256 phía server giúp ESP32 chống giả mạo gói `ALERT_ACK` trên mạng MQTT.
                sign(secret, "UPJ:ALERT:ACK:1\n" + eventId + "\n" + result)); // Ký bằng `secret` (`mqttCode`) với chuỗi tách miền `"UPJ:ALERT:ACK:1\n<eventId>\n<status>"` khớp với hàm kiểm chứng trên firmware.
    }

    // ========================================================================
    // HÀM TIỆN ÍCH KÝ HMAC-SHA256 (`sign`)
    // Khai báo `public static` để vừa dùng nội bộ trong `persist(...)` vừa cho phép các unit test tạo chữ ký chuẩn mà không lặp lại code JCA.
    // ========================================================================
    public static String sign(String secret, String message) { // Khai báo hàm tĩnh tính chữ ký HMAC-SHA256 trả về chuỗi 64 ký tự hex chữ thường từ khóa `secret` và thông điệp `message`.
        // Khối `try-catch` khởi tạo JCA `Mac` cho thuật toán chuẩn `HmacSHA256` và chuyển ngoại lệ checked `GeneralSecurityException` thành `IllegalStateException`:
        try {
            // Lấy instance bộ tính mã xác thực `Mac` cho thuật toán `HmacSHA256` từ nhà cung cấp bảo mật mặc định của JVM.
            Mac hmac = Mac.getInstance("HmacSHA256");
            // Khởi tạo đối tượng `hmac` bằng `SecretKeySpec` tạo từ mảng byte UTF-8 của `secret` (`mqttCode`) gắn với tên thuật toán `"HmacSHA256"`.
            hmac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            // Tính mảng 32 byte digest HMAC trên dữ liệu UTF-8 của `message` (`doFinal`) và định dạng thành chuỗi 64 ký tự hex chữ thường bằng `HexFormat.of().formatHex(...)`.
            return HexFormat.of().formatHex(hmac.doFinal(message.getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException ex) { // Bắt `GeneralSecurityException` nếu JVM thiếu thuật toán `HmacSHA256` hoặc khóa khởi tạo không hợp lệ.
            // Ném `IllegalStateException` vì `HmacSHA256` là thuật toán bắt buộc phải có trên mọi JVM chuẩn Java; nếu lỗi xảy ra là sự cố hạ tầng nghiêm trọng.
            throw new IllegalStateException("HMAC-SHA256 unavailable", ex);
        }
    }
}
```
