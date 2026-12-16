# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — alert_queue.h & alert_queue.cpp

Hai tệp nguồn C++ này tạo thành **hàng đợi lưu trữ và đồng bộ bù cảnh báo Rule ở biên (Edge Alert Persistence & Sync Queue — PR #74)** chạy trên vi điều khiển ESP32, đảm bảo thông báo khi luật tự động hóa (`RuleEngine`) kích hoạt trong lúc mất kết nối Internet/MQTT sẽ không bao giờ bị thất lạc:
- Mỗi lần một luật có `notify_enabled = true` kích hoạt (`on_edge_rule_fired` trong `firmware/src/main.cpp`), `AlertQueue::push(...)` tạo một tệp JSON độc lập `/alertq/<eventId>.json` trên hệ thống tệp Flash `LittleFS` (giới hạn tối đa `MAX_EVENTS = 24` tệp nhằm bảo vệ dung lượng Flash) bằng quy trình ghi nguyên tử 3 bước: ghi ra tệp tạm `/alertq/pending.tmp` -> đọc kiểm tra lại toàn bộ nội dung (**read-back verification**) -> đổi tên nguyên tử sang `/alertq/<eventId>.json` (chống hỏng JSON nếu ESP32 mất điện giữa chừng).
- Cả thông điệp gửi đi (`ALERT_SYNC`) lẫn thông điệp xác nhận từ Cloud (`ALERT_ACK`) đều được ký xác thực bằng **HMAC-SHA256** (`lan_crypto::hmac_sha256`) dùng chung khóa bí mật `mqtt_code` của Gateway với hai tiền tố phân tách miền (**domain separation**) là `UPJ:ALERT:1` và `UPJ:ALERT:ACK:1`, kết hợp hàm so sánh **constant-time** `proof_matches(...)` để chống giả mạo gói tin và chống tấn công đo thời gian (timing side-channel).
- Khi MQTT kết nối lại, vòng lặp chính gọi `AlertQueue::tick(...)` gửi từng bản ghi theo chu kỳ thử lại `RETRY_MS = 2500` (2,5 giây) qua `topic_sync` (`MqttHandler::publish_sync`). Phía Backend, `EdgeNotificationSyncListener.java` tiếp nhận `ALERT_SYNC` và chuyển cho `EdgeAlertReceiptServiceImpl.java` (`persist(...)`) kiểm tra chữ ký `UPJ:ALERT:1` bằng `MessageDigest.isEqual(...)`, lưu thông báo vào CSDL (trả `"STORED"` hoặc `"SKIPPED"` nếu rule không còn thuộc phạm vi Gateway đang hoạt động), rồi ký ngược lại `ALERT_ACK` bằng `UPJ:ALERT:ACK:1` gửi về ESP32. Chỉ khi `AlertQueue::acknowledge(...)` xác minh chữ ký `ALERT_ACK` hợp lệ thì tệp `/alertq/<eventId>.json` mới được xóa khỏi Flash.

---

## 1. `alert_queue.h` — Khai báo lớp `AlertQueue`, hằng số giới hạn Flash & trạng thái gửi lại

Tệp header `firmware/src/offline/alert_queue.h` định nghĩa giao diện công khai gọn nhẹ gồm 3 phương thức (`push`, `tick`, `acknowledge`) và sử dụng **forward declaration** cho `MqttHandler` và `RuleFireEvent` để tránh kéo theo phụ thuộc vòng (circular include) giữa các phân hệ trong firmware.

```cpp
// ============================================================================
// CỤM INCLUDE GUARD & FORWARD DECLARATION: Bảo vệ biên dịch 1 lần & giảm phụ thuộc header
// Móc nối: `main.cpp` include `offline/alert_queue.h` để khai báo biến toàn cục `alert_queue`.
// ============================================================================
#ifndef UPJ_ALERT_QUEUE_H // Mở header guard chuẩn C/C++: nếu macro `UPJ_ALERT_QUEUE_H` chưa được định nghĩa thì biên dịch phần nội dung bên dưới.
#define UPJ_ALERT_QUEUE_H // Định nghĩa macro `UPJ_ALERT_QUEUE_H` để ngăn trình biên dịch nạp trùng tệp header này nhiều lần trong một đơn vị dịch.

#include <Arduino.h> // Nhập thư viện lõi Arduino cung cấp kiểu chuỗi `String`, kiểu số nguyên chuẩn (`size_t`, `uint32_t`) và API hệ thống trên ESP32.

class MqttHandler; // Khai báo trước (forward declaration) lớp `MqttHandler` vì chữ ký `tick(...)` chỉ nhận tham chiếu `MqttHandler&`, chưa cần nạp toàn bộ `mqtt_handler.h`.
struct RuleFireEvent; // Khai báo trước cấu trúc `RuleFireEvent` vì chữ ký `push(...)` chỉ nhận tham chiếu hằng `const RuleFireEvent&`, giúp tách rời header với `rule_engine.h`.

// ============================================================================
// CỤM KHAI BÁO LỚP `AlertQueue`: Giao diện công khai & cấu hình bộ đệm Flash trên LittleFS
// Móc nối:
//  - `push(...)` được gọi từ `on_edge_rule_fired()` trong `firmware/src/main.cpp`.
//  - `tick(...)` được gọi định kỳ trong `loop()` của `firmware/src/main.cpp`.
//  - `acknowledge(...)` được gọi trong callback `mqtt_handler.set_sync_callback(...)` của `firmware/src/main.cpp`.
// ============================================================================
class AlertQueue { // Khai báo lớp `AlertQueue` quản lý vòng đời lưu trữ ngoại tuyến, gửi bù và xóa theo ACK của các cảnh báo Rule bắn ở biên.
public: // Phần giao diện công khai cho `main.cpp` gọi trực tiếp mà không cần chạm vào trạng thái tệp tin bên trong.
    void push(const RuleFireEvent& event, const String& controller_id, const String& secret); // Lưu một sự kiện `RuleFireEvent` (khi `notify_enabled == true`) thành tệp JSON đã ký HMAC trong `/alertq/`.
    void tick(MqttHandler& mqtt, const String& controller_id, const String& secret); // Kiểm tra kết nối MQTT và bộ đếm `RETRY_MS = 2500ms` để gửi (hoặc gửi lại) sự kiện đang chờ qua `publish_sync`.
    void acknowledge(const String& payload, const String& secret); // Xác thực gói `ALERT_ACK` trả về từ `EdgeAlertReceiptServiceImpl.java`; nếu chữ ký hợp lệ thì xóa tệp đang chờ trên Flash.

private: // Phần hằng số cấu hình và biến trạng thái nội bộ chỉ lớp `AlertQueue` được phép truy xuất.
    static constexpr const char* DIRECTORY = "/alertq"; // Đường dẫn thư mục gốc trên LittleFS chuyên chứa các tệp cảnh báo chưa được Cloud xác nhận (`<eventId>.json`).
    static constexpr const char* TEMP = "/alertq/pending.tmp"; // Đường dẫn tệp tạm duy nhất dùng để ghi nguyên tử (write -> read-back verify -> rename) tránh lỗi nửa chừng khi mất nguồn.
    static constexpr size_t MAX_EVENTS = 24; // Giới hạn tối đa 24 tệp cảnh báo lưu đồng thời trong `/alertq`, tránh tràn phân vùng LittleFS khi mất mạng kéo dài.
    static constexpr size_t MAX_PAYLOAD = 512; // Ngưỡng kích thước tối đa 512 byte cho mỗi JSON `ALERT_SYNC` và `ALERT_ACK` (khớp chặn `payload.length() > 512` ở `EdgeNotificationSyncListener.java`).
    static constexpr uint32_t RETRY_MS = 2500; // Chu kỳ chờ tối thiểu 2.500 ms (2,5 giây) giữa hai lần gửi lại cùng một cảnh báo khi chưa nhận được `ALERT_ACK` từ Cloud.

    String in_flight; // Lưu đường dẫn đầy đủ (VD: `/alertq/<uuid>.json`) của cảnh báo đang được gửi và chờ `ALERT_ACK` từ Backend; rỗng khi chưa gửi bản ghi nào.
    uint32_t next_attempt_ms = 0; // Mốc thời gian `millis()` sớm nhất được phép thực hiện lần `publish_sync` kế tiếp (`0` nghĩa là sẵn sàng gửi ngay lập tức).
}; // Kết thúc khai báo lớp `AlertQueue`.

#endif // Kết thúc khối bảo vệ `#ifndef UPJ_ALERT_QUEUE_H`.
```

---

## 2. `alert_queue.cpp` — Nhóm 1: Khai báo Include & Các hàm trợ giúp mật mã, chuẩn hóa thông điệp

Nhóm đầu của `firmware/src/offline/alert_queue.cpp` nhập các thư viện cần thiết và định nghĩa 4 hàm nội bộ trong **anonymous namespace** (chỉ nhìn thấy nội bộ trong đơn vị dịch `alert_queue.cpp`):
1. `sign(...)`: Tính HMAC-SHA256 từ `secret` (`mqtt_code`) và chuỗi `message`, mã hóa ra đúng 64 ký tự hex chữ thường. Khớp tuyệt đối với `EdgeAlertReceiptServiceImpl.sign(String secret, String message)` phía Java (`HexFormat.of().formatHex(...)`).
2. `event_message(...)`: Dựng chuỗi chuẩn hóa đa dòng bắt đầu bằng tiền tố miền `"UPJ:ALERT:1\n"` nối với `id`, `controller`, `rule`, `seconds`, `action` bằng ký tự `\n`.
3. `action_status(...)`: Chuẩn hóa trường JSON `actionExecuted` (`null`, `"true"`, `"false"`) sao cho dù trường là `nullptr` hay `bool` thì chuỗi đầu vào ký HMAC đều đồng nhất với `Boolean executed` bên Java (`executed == null ? "null" : executed`).
4. `proof_matches(...)`: So sánh 2 chữ ký hex theo thời gian hằng số (**constant-time**) bằng phép XOR tích lũy, không thoát sớm giữa vòng lặp, khớp với `MessageDigest.isEqual(...)` phía Backend.

```cpp
// ============================================================================
// CỤM INCLUDE: Header nội bộ, thư viện JSON/LittleFS/RTC & mật mã LAN/Offline
// Móc nối:
//  - `../lan/sha256.h`: cung cấp `lan_crypto::hmac_sha256(...)` chuẩn RFC 2104 không phụ thuộc mbedTLS.
//  - `../mqtt/mqtt_handler.h`: cung cấp `is_connected()` và `publish_sync(...)`.
//  - `../rule_engine/rule_engine.h`: cung cấp định nghĩa đầy đủ của `struct RuleFireEvent`.
//  - `offline_record.h`: cung cấp `offline_queue::generate_uuid_v4()` sinh `eventId` 36 ký tự chuẩn RFC 4122.
// ============================================================================
#include "alert_queue.h" // Nhập khai báo lớp `AlertQueue` và các hằng số `DIRECTORY`, `TEMP`, `MAX_EVENTS`, `MAX_PAYLOAD`, `RETRY_MS`.

#include <ArduinoJson.h> // Nhập thư viện ArduinoJson v7 dùng `JsonDocument`, `JsonVariantConst`, `serializeJson` và `deserializeJson`.
#include <LittleFS.h> // Nhập API hệ thống tệp Flash `LittleFS` của ESP32 để mở thư mục `/alertq`, ghi tệp tạm, đổi tên và xóa tệp khi ACK thành công.
#include <time.h> // Nhập thư viện thời gian chuẩn C (`time(nullptr)`) để lấy dấu thời gian Unix epoch (giây) từ đồng hồ RTC/NTP của ESP32.

#include "../lan/sha256.h" // Nhập hàm `lan_crypto::hmac_sha256` để ký và kiểm chứng chữ ký HMAC-SHA256 32 byte cho `ALERT_SYNC` và `ALERT_ACK`.
#include "../mqtt/mqtt_handler.h" // Nhập định nghĩa đầy đủ lớp `MqttHandler` để kiểm tra `mqtt.is_connected()` và gọi `mqtt.publish_sync(payload)` trong `tick()`.
#include "../rule_engine/rule_engine.h" // Nhập định nghĩa đầy đủ `RuleFireEvent` (`rule_id`, `device_id`, `command_json`, `executed`, `now_ms`, `notify_enabled`) dùng trong `push()`.
#include "offline_record.h" // Nhập `offline_queue::generate_uuid_v4()` sử dụng phần cứng `esp_random()` trên ESP32 để sinh `eventId` duy nhất toàn cục.

// ============================================================================
// CỤM 1: ANONYMOUS NAMESPACE — HÀM KÝ HMAC-SHA256, CHUẨN HÓA PAYLOAD & SO SÁNH CONSTANT-TIME
// Móc nối đối ứng Backend: `EdgeAlertReceiptServiceImpl.java` dòng 37-42, 55-56, 59-67.
// ============================================================================
namespace { // Mở không gian tên ẩn danh để giới hạn phạm vi liên kết (internal linkage) của các hàm trợ giúp chỉ trong tệp `alert_queue.cpp`.
String sign(const String& secret, const String& message) { // Tính chữ ký HMAC-SHA256 dạng chuỗi hex 64 ký tự chữ thường cho cặp khóa `secret` và thông điệp `message`.
    uint8_t digest[32]; // Khai báo mảng đệm 32 byte (256 bit) trên stack để nhận đầu ra băm thô từ hàm `lan_crypto::hmac_sha256`.
    lan_crypto::hmac_sha256(reinterpret_cast<const uint8_t*>(secret.c_str()), secret.length(), // Truyền con trỏ byte và độ dài khóa bí mật `secret` (`mqtt_code` của Gateway).
                           reinterpret_cast<const uint8_t*>(message.c_str()), message.length(), digest); // Truyền con trỏ byte và độ dài chuỗi thông điệp chuẩn hóa cùng bộ đệm đầu ra `digest`.
    static constexpr char HEX_DIGITS[] = "0123456789abcdef"; // Bảng tra 16 ký tự thập lục phân chữ thường (khớp định dạng `HexFormat.of()` của Java phía Backend).
    char encoded[65]; // Khai báo mảng ký tự chứa đúng 64 ký tự hex (32 byte x 2 ký tự/byte) cộng 1 byte kết thúc chuỗi `'\0'`.
    for (size_t i = 0; i < sizeof(digest); ++i) { // Duyệt lần lượt toàn bộ 32 byte của kết quả HMAC `digest[0..31]`.
        encoded[2 * i] = HEX_DIGITS[digest[i] >> 4]; // Lấy 4 bit cao (`nibble` trên) bằng phép dịch phải 4 bit để ánh xạ thành ký tự hex ở vị trí chẵn `2 * i`.
        encoded[2 * i + 1] = HEX_DIGITS[digest[i] & 0xf]; // Lấy 4 bit thấp (`nibble` dưới) bằng mặt nạ `& 0xf` để ánh xạ thành ký tự hex ở vị trí lẻ `2 * i + 1`.
    } // Kết thúc vòng lặp chuyển đổi nhị phân sang chuỗi hex.
    encoded[64] = '\0'; // Ghi ký tự null terminator `'\0'` tại chỉ số 64 để tạo chuỗi C hợp lệ trước khi dựng đối tượng `String`.
    return String(encoded); // Trả về chuỗi HMAC-SHA256 dài đúng 64 ký tự hex chữ thường.
} // Kết thúc hàm `sign`.

String event_message(const String& id, const String& controller, const String& rule, // Dựng chuỗi đầu vào chuẩn hóa để ký/xác thực gói tin `ALERT_SYNC` theo đúng hợp đồng Backend.
                     int64_t seconds, const char* action) { // Nhận `seconds` kiểu 64-bit (`occurredAt`) và `action` đã chuẩn hóa (`"null"`, `"true"` hoặc `"false"`).
    char time_buf[24]; // Khai báo bộ đệm 24 byte đủ chứa giá trị số nguyên 64-bit có dấu lớn nhất (tối đa 20 ký tự gồm dấu và 19 chữ số) cùng `'\0'`.
    snprintf(time_buf, sizeof(time_buf), "%lld", static_cast<long long>(seconds)); // Định dạng số giây epoch `seconds` sang chuỗi thập phân an toàn tránh tràn bộ đệm; ép sang `long long` để khớp `%lld`.
    return "UPJ:ALERT:1\n" + id + "\n" + controller + "\n" + rule + "\n" + time_buf + "\n" + action; // Ghép tiền tố phiên bản/miền `"UPJ:ALERT:1"` và 5 trường theo thứ tự phân cách bởi `\n`, khớp 1:1 với `EdgeAlertReceiptServiceImpl.java` dòng 37-38.
} // Kết thúc hàm `event_message`.

const char* action_status(JsonVariantConst action) { // Chuyển giá trị `doc["actionExecuted"]` từ kiểu JSON variant sang chuỗi hằng C phục vụ dựng thông điệp ký HMAC.
    return action.isNull() ? "null" : (action.as<bool>() ? "true" : "false"); // Nếu rule chỉ gửi thông báo (không có thiết bị chấp hành) trả `"null"`; ngược lại trả `"true"` hoặc `"false"` theo `bool`.
} // Kết thúc hàm `action_status`.

bool proof_matches(const String& expected, const String& supplied) { // So sánh hai chuỗi chữ ký trong thời gian hằng số (constant-time) nhằm loại bỏ rò rỉ thông tin qua kênh thời gian.
    if (expected.length() != supplied.length()) return false; // Loại ngay nếu hai chuỗi khác độ dài (ở đây `expected` luôn 64 ký tự) để tránh đọc vượt biên bộ nhớ.
    unsigned char difference = 0; // Khởi tạo biến tích lũy sai khác bằng `0`; giữ nguyên `0` khi và chỉ khi mọi byte tại mọi vị trí đều trùng khớp.
    for (size_t i = 0; i < expected.length(); ++i) { // Duyệt toàn bộ độ dài chuỗi từ đầu đến cuối, tuyệt đối không dùng `break` hay `return` sớm khi gặp sai lệch đầu tiên.
        difference |= expected[i] ^ supplied[i]; // Thực hiện XOR từng byte (0 nếu giống, khác 0 nếu lệch) rồi OR dồn vào `difference` mà không rẽ nhánh.
    } // Kết thúc vòng lặp đối chiếu từng ký tự của chữ ký.
    return difference == 0; // Chỉ trả về `true` khi tổng sai khác tích lũy `difference` bằng đúng `0`.
} // Kết thúc hàm `proof_matches`.
} // Kết thúc anonymous namespace nội bộ của `alert_queue.cpp`.
```

---

## 3. `alert_queue.cpp` — Nhóm 2: Lưu bền vững cảnh báo vào Flash (`AlertQueue::push`)

`AlertQueue::push(...)` được gọi ngay tại thời điểm `RuleEngine` kích hoạt một luật có bật thông báo (`if (event.notify_enabled)` trong `on_edge_rule_fired()` ở `firmware/src/main.cpp`). Hàm thực hiện tuần tự 5 chặng bảo vệ:
1. **Kiểm tra danh tính Gateway**: từ chối lưu nếu thiếu `controller_id` hoặc `secret` (`mqtt_code`).
2. **Đảm bảo thư mục & kiểm soát dung lượng Flash**: tạo `/alertq` nếu chưa có, đếm số tệp đuôi `.json` hiện tại và chặn nếu đã chạm trần `MAX_EVENTS = 24`.
3. **Chuẩn hóa thời gian xảy ra sự kiện (`occurredAt`)**: lấy `time(nullptr)`. Nếu ESP32 chưa đồng bộ NTP/RTC hợp lệ (giá trị nhỏ hơn mốc `1704067200L` tương ứng `2024-01-01T00:00:00Z`), gán `seconds = 0` để Backend (`EdgeAlertReceiptServiceImpl.java` dòng 43-45) biết là timestamp chưa xác thực và fallback sang thời điểm nhận tại Server.
4. **Đóng gói JSON `ALERT_SYNC` và ký `proof`**: gắn `"actionExecuted": null` nếu `event.device_id.isEmpty()` (rule thuần cảnh báo), hoặc `event.executed` nếu có thiết bị chấp hành; sau đó ký `UPJ:ALERT:1\n...`.
5. **Ghi nguyên tử (Atomic Write)**: ghi vào `/alertq/pending.tmp`, mở lại đọc đối chiếu toàn văn (`persisted.readString() == payload`), rồi mới gọi `LittleFS.rename(TEMP, path)`. Nếu bất kỳ bước nào thất bại sẽ xóa tệp tạm để không bao giờ để lại tệp `.json` hỏng trong `/alertq`.

```cpp
// ============================================================================
// CỤM 2: LƯU BỀN VỮNG CẢNH BÁO RULE VÀO FLASH (`AlertQueue::push`)
// Móc nối: Được gọi từ `on_edge_rule_fired(const RuleFireEvent& event)` trong `firmware/src/main.cpp` dòng 234.
// ============================================================================
void AlertQueue::push(const RuleFireEvent& event, const String& controller_id, const String& secret) { // Lưu một lần kích hoạt rule cần thông báo vào hàng đợi bền vững `/alertq/<eventId>.json`.
    if (controller_id.isEmpty() || secret.isEmpty()) { // Kiểm tra chốt an toàn đầu vào: nếu Gateway chưa được gán `controller_id` hoặc chưa có `mqtt_code` thì không thể ký hay định danh bản ghi.
        Serial.println("[AlertQueue] Cannot store event without gateway identity"); // In cảnh báo ra Serial để phục vụ chẩn đoán khi thiết bị chưa provision xong mà rule đã bắn.
        return; // Thoát sớm, không tạo tệp rác không có danh tính trên LittleFS.
    } // Kết thúc kiểm tra danh tính Gateway.
    if (!LittleFS.exists(DIRECTORY) && !LittleFS.mkdir(DIRECTORY)) { // Kiểm tra thư mục `/alertq` đã tồn tại chưa; nếu chưa thì gọi `mkdir("/alertq")` để khởi tạo.
        Serial.println("[AlertQueue] Cannot open alert directory"); // In lỗi nếu phân vùng LittleFS gặp sự cố hoặc không thể tạo thư mục `/alertq`.
        return; // Thoát sớm khi không thể chuẩn bị thư mục chứa hàng đợi.
    } // Kết thúc bước đảm bảo thư mục `/alertq`.
    File directory = LittleFS.open(DIRECTORY); // Mở tay cầm thư mục `/alertq` để duyệt đếm các tệp cảnh báo đang tồn đọng chưa được đồng bộ.
    size_t count = 0; // Khởi tạo biến đếm số lượng tệp `.json` hiện có trong `/alertq` bằng `0`.
    for (File entry = directory.openNextFile(); entry; entry = directory.openNextFile()) { // Lặp qua từng mục con bên trong thư mục `/alertq` bằng iterator của LittleFS.
        if (String(entry.name()).endsWith(".json")) ++count; // Chỉ tính các tệp cảnh báo hoàn chỉnh có đuôi `.json` (bỏ qua tệp tạm `pending.tmp` nếu còn sót).
        entry.close(); // Đóng ngay tay cầm của từng tệp con sau khi kiểm tra tên để tránh rò rỉ file descriptor trên ESP32.
    } // Kết thúc vòng lặp đếm tệp trong `/alertq`.
    directory.close(); // Đóng tay cầm thư mục `/alertq` sau khi đếm xong để giải phóng tài nguyên hệ thống tệp.
    if (count >= MAX_EVENTS) { // Nếu số tệp cảnh báo tồn đọng đã đạt hoặc vượt ngưỡng trần `MAX_EVENTS` (24 tệp):
        Serial.println("[AlertQueue] Queue full, new alert could not be stored"); // Ghi log cảnh báo hàng đợi đầy; chọn giữ lại 24 cảnh báo cũ thay vì ghi đè làm tràn Flash.
        return; // Từ chối lưu sự kiện mới và thoát sớm để bảo vệ tính ổn định của phân vùng LittleFS.
    } // Kết thúc bước kiểm tra giới hạn hàng đợi.

    String id(offline_queue::generate_uuid_v4().c_str()); // Sinh `eventId` duy nhất dạng UUID v4 chuẩn 36 ký tự dùng bộ sinh số ngẫu nhiên phần cứng `esp_random()` (giúp Backend chống trùng lặp idempotency).
    const time_t now = time(nullptr); // Đọc đồng hồ Unix hiện tại (số giây kể từ 1970-01-01) của hệ thống ESP32.
    const int64_t seconds = now >= 1704067200L ? now : 0; // Chỉ tin tưởng `now` nếu >= `1704067200L` (01/01/2024 00:00:00 UTC, chứng tỏ đã sync NTP); ngược lại gán `0` để Backend nhận biết thời gian chưa sync.
    JsonDocument doc; // Khởi tạo đối tượng `JsonDocument` dựng payload JSON chuẩn `ALERT_SYNC` cho Cloud.
    doc["event"] = "ALERT_SYNC"; // Gắn tên sự kiện `"ALERT_SYNC"` để `EdgeNotificationSyncListener.java` phân luồng đúng bản tin từ topic sync.
    doc["eventId"] = id; // Gắn mã UUID v4 của sự kiện vừa sinh để làm khóa chính chống trùng (idempotency) và khớp ngược trong `ALERT_ACK`.
    doc["controllerId"] = controller_id; // Gắn UUID định danh Controller/Gateway hiện tại để Backend đối chiếu khớp với MAC kết nối MQTT.
    doc["ruleId"] = event.rule_id; // Gắn UUID của rule đã kích hoạt trên Edge (`RuleFireEvent::rule_id`).
    doc["occurredAt"] = seconds; // Gắn dấu thời gian phát sinh sự kiện (Unix seconds, hoặc `0` nếu chưa có NTP).
    if (event.device_id.isEmpty()) doc["actionExecuted"] = nullptr; // Nếu rule không gắn thiết bị chấp hành (`device_id` rỗng) -> đặt `actionExecuted` là JSON `null`.
    else doc["actionExecuted"] = event.executed; // Ngược lại nếu rule có kích hoạt actuator -> ghi boolean `true`/`false` phản ánh lệnh có thực thi thành công xuống driver hay không.
    doc["proof"] = sign(secret, event_message(id, controller_id, event.rule_id, seconds, // Ký HMAC-SHA256 toàn bộ chuỗi chuẩn hóa `UPJ:ALERT:1\n...` bằng `secret` (`mqtt_code`).
                                               action_status(doc["actionExecuted"]))); // Chuyển `doc["actionExecuted"]` thành `"null"`, `"true"` hoặc `"false"` trước khi truyền vào `event_message`.
    String payload; // Khai báo chuỗi `payload` để nhận dữ liệu JSON tuần tự hóa.
    serializeJson(doc, payload); // Tuần tự hóa `doc` thành chuỗi JSON gọn trên một dòng để ghi xuống tệp và sau này publish thẳng qua MQTT.
    File file = LittleFS.open(TEMP, "w"); // Mở tệp tạm `/alertq/pending.tmp` ở chế độ ghi đè (`"w"`) để thực hiện pha 1 của ghi nguyên tử.
    bool wrote = file && file.print(payload) == payload.length(); // Kiểm tra mở tệp thành công và số byte thực ghi ra Flash khớp chính xác `payload.length()`.
    file.close(); // Đóng tệp tạm ngay để xả buffer ghi xuống Flash trước khi kiểm tra đọc lại.
    if (wrote) { // Nếu bước ghi thô thành công thì thực hiện pha 2 (read-back verification) nhằm phát hiện lỗi bit/tràn Flash âm thầm:
        File persisted = LittleFS.open(TEMP); // Mở lại tệp `/alertq/pending.tmp` ở chế độ đọc mặc định.
        wrote = persisted && persisted.readString() == payload; // Đọc toàn bộ nội dung vừa ghi và đối chiếu từng ký tự với chuỗi `payload` gốc trong RAM.
        persisted.close(); // Đóng tệp sau khi xác minh xong dữ liệu trên Flash.
    } // Kết thúc bước read-back verification.
    String path = String(DIRECTORY) + "/" + id + ".json"; // Tạo đường dẫn đích cuối cùng `/alertq/<eventId>.json` cho bản ghi cảnh báo.
    if (!wrote || !LittleFS.rename(TEMP, path.c_str())) { // Pha 3: nếu ghi/kiểm tra thất bại hoặc `LittleFS.rename` từ `pending.tmp` sang `<eventId>.json` thất bại:
        LittleFS.remove(TEMP); // Xóa bỏ tệp tạm `/alertq/pending.tmp` để tránh rác tồn đọng trên hệ thống tệp.
        Serial.println("[AlertQueue] Unable to persist alert"); // In thông báo lỗi lưu cảnh báo ra Serial để phục vụ debug phần cứng.
    } // Kết thúc nhánh xử lý lỗi lưu trữ nguyên tử.
} // Kết thúc hàm `AlertQueue::push`.
```

---

## 4. `alert_queue.cpp` — Nhóm 3: Gửi bù tuần tự & thử lại mỗi 2,5 giây (`AlertQueue::tick`)

`AlertQueue::tick(...)` được gọi liên tục trong `loop()` của `main.cpp`. Thiết kế của `tick()` đi theo mô hình **Stop-and-Wait** (tại một thời điểm chỉ giữ tối đa một tệp trong `in_flight`):
- Khi mất MQTT hoặc thiếu `controller_id` / `secret`: xóa `in_flight` và đặt lại `next_attempt_ms = 0` để ngay khoảnh khắc có mạng trở lại sẽ gửi lập tức mà không phải chờ hết bộ đếm cũ.
- Khi đã kết nối: kiểm tra bộ định thời `RETRY_MS = 2500` ms bằng phép trừ có dấu `static_cast<int32_t>(now - next_attempt_ms) < 0` (chống lỗi tràn số `millis()` 32-bit sau ~49,7 ngày chạy liên tục).
- Nếu chưa có tệp `in_flight`, mở `/alertq` chọn tệp `.json` đầu tiên tìm thấy.
- Trước khi gọi `mqtt.publish_sync(payload)`, hàm luôn **kiểm tra toàn vẹn lần cuối** đối với tệp đọc từ Flash: kích thước <= `MAX_PAYLOAD` (512 byte), parse JSON hợp lệ, tên tệp trên đĩa khớp với `"/alertq/" + eventId + ".json"`, `controllerId` trùng với Gateway hiện tại và chữ ký `proof` khớp bằng `proof_matches(...)`. Nếu người dùng đã claim lại Gateway sang controller/secret khác hoặc tệp bị hỏng, `tick()` tự động xóa tệp lỗi đó (`LittleFS.remove`) để hàng đợi không bao giờ bị kẹt vĩnh viễn ở phần tử đầu.

```cpp
// ============================================================================
// CỤM 3: ĐỒNG BỘ BÙ TUẦN TỰ & THỬ LẠI THEO CHU KỲ 2,5 GIÂY (`AlertQueue::tick`)
// Móc nối:
//  - Được gọi mỗi vòng `loop()` trong `firmware/src/main.cpp` dòng 459.
//  - Đẩy JSON lên MQTT qua `MqttHandler::publish_sync(...)` (`topic_sync` -> `EdgeNotificationSyncListener.java`).
// ============================================================================
void AlertQueue::tick(MqttHandler& mqtt, const String& controller_id, const String& secret) { // Hàm bơm trạng thái hàng đợi cảnh báo, gửi từng tệp một và tự động thử lại nếu chưa nhận được `ALERT_ACK`.
    if (!mqtt.is_connected() || controller_id.isEmpty() || secret.isEmpty()) { // Nếu MQTT đang mất kết nối hoặc Gateway chưa có đủ danh tính `controller_id` và `secret`:
        in_flight = ""; // Xóa trạng thái bản ghi đang gửi dở vì phiên kết nối hiện tại không khả dụng (tệp trên Flash vẫn giữ nguyên).
        next_attempt_ms = 0; // Đặt lại bộ đếm thời gian về `0` để khi MQTT vừa nối lại sẽ gửi ngay ở vòng `tick()` đầu tiên.
        return; // Thoát sớm, không truy cập Flash hay gọi publish khi ngoại tuyến.
    } // Kết thúc kiểm tra điều kiện tiên quyết kết nối & danh tính.
    uint32_t now = millis(); // Chụp mốc thời gian hiện tại (mili-giây) một lần duy nhất cho toàn chu kỳ `tick()`.
    if (next_attempt_ms != 0 && static_cast<int32_t>(now - next_attempt_ms) < 0) return; // Nếu đã đặt lịch chờ và `now` chưa vượt quá `next_attempt_ms` (so sánh có dấu an toàn tràn số 32-bit) thì thoát sớm.
    next_attempt_ms = now + RETRY_MS; // Lên lịch mốc thử lại kế tiếp sau đúng `2500ms` (kể cả lần gửi hiện tại mất ACK trên đường truyền).
    String path = in_flight; // Ưu tiên lấy đường dẫn tệp đang chờ ACK (`in_flight`) để gửi lại (retry) nếu chưa được Backend xác nhận.
    if (path.isEmpty()) { // Nếu hiện tại chưa có cảnh báo nào đang nằm trong trạng thái `in_flight`:
        File directory = LittleFS.open(DIRECTORY); // Mở thư mục `/alertq` để tìm cảnh báo tiếp theo cần đồng bộ lên Cloud.
        if (!directory || !directory.isDirectory()) return; // Nếu `/alertq` chưa tồn tại (chưa từng có cảnh báo nào) hoặc không phải thư mục thì thoát sớm an toàn.
        for (File entry = directory.openNextFile(); entry; entry = directory.openNextFile()) { // Duyệt qua các tệp trong thư mục `/alertq`.
            String name(entry.name()); // Lấy tên tệp hiện tại để kiểm tra phần mở rộng.
            if (name.endsWith(".json")) { // Bỏ qua các tệp không phải `.json` (ví dụ `pending.tmp` nếu tồn tại); chỉ chọn tệp cảnh báo hoàn chỉnh.
                path = entry.path(); // Lưu đường dẫn đầy đủ của tệp cảnh báo đầu tiên tìm thấy vào biến `path`.
                break; // Dừng vòng lặp ngay (mô hình gửi tuần tự từng tệp một: chỉ xử lý 1 cảnh báo `in_flight` tại một thời điểm).
            } // Kết thúc kiểm tra đuôi `.json`.
        } // Kết thúc vòng quét thư mục `/alertq`.
    } // Kết thúc nhánh chọn tệp mới khi `in_flight` đang rỗng.
    if (path.isEmpty()) return; // Nếu không còn tệp `.json` nào chờ gửi trong `/alertq` thì kết thúc `tick()` ngay.
    File file = LittleFS.open(path.c_str()); // Mở tệp cảnh báo tại `path` ở chế độ chỉ đọc để chuẩn bị kiểm tra toàn vẹn và publish.
    String payload = file && file.size() <= MAX_PAYLOAD ? file.readString() : String(); // Chỉ đọc nội dung vào RAM nếu mở tệp thành công và dung lượng không vượt `MAX_PAYLOAD` (512 byte), tránh OOM/vượt ngưỡng listener.
    file.close(); // Đóng ngay tay cầm tệp sau khi đọc xong nội dung vào chuỗi `payload`.
    JsonDocument doc; // Tạo `JsonDocument` để giải mã và xác thực lại từng trường dữ liệu đọc từ Flash trước khi đẩy lên MQTT.
    const bool parsed = !deserializeJson(doc, payload); // Parse chuỗi `payload`; biến `parsed` mang giá trị `true` khi JSON hợp lệ không có lỗi.
    String id = doc["eventId"] | ""; // Trích xuất trường `eventId` (mặc định chuỗi rỗng `""` nếu thiếu hoặc sai kiểu).
    String controller = doc["controllerId"] | ""; // Trích xuất trường `controllerId` đã lưu trong tệp.
    String rule = doc["ruleId"] | ""; // Trích xuất trường `ruleId` đã lưu trong tệp.
    String expected_path = String(DIRECTORY) + "/" + id + ".json"; // Dựng lại đường dẫn chuẩn `/alertq/<eventId>.json` để đối chiếu xem tệp có khớp với `eventId` bên trong không.
    String proof = doc["proof"] | ""; // Trích xuất chữ ký HMAC-SHA256 `proof` đã lưu khi `push()`.
    if (!parsed || path != expected_path || controller != controller_id // Kiểm tra 5 điều kiện toàn vẹn: (1) JSON hợp lệ, (2) tên tệp khớp `eventId`, (3) thuộc đúng `controller_id` đang chạy,
        || !proof_matches(sign(secret, event_message(id, controller, rule, doc["occurredAt"] | 0LL, // (4) tính lại HMAC-SHA256 bằng `secret` hiện hành của Gateway với `occurredAt` (mặc định `0LL`),
                                                       action_status(doc["actionExecuted"]))), proof)) { // và (5) đối chiếu constant-time với `proof` trong tệp.
        // Gateway đã đổi danh tính, mã claim hoặc bản ghi không còn nguyên vẹn.
        LittleFS.remove(path.c_str()); // Tự động xóa bản ghi lỗi/không còn hợp lệ khỏi Flash để tránh làm tắc nghẽn vĩnh viễn các cảnh báo phía sau.
        in_flight = ""; // Giải phóng trạng thái `in_flight` để chu kỳ `tick()` kế tiếp có thể bốc tệp hợp lệ tiếp theo.
        return; // Thoát hàm, tuyệt đối không publish bản ghi sai danh tính hoặc hỏng chữ ký lên MQTT Broker.
    } // Kết thúc cụm kiểm tra toàn vẹn và tái xác thực chữ ký HMAC.
    in_flight = path; // Đánh dấu `path` chính thức là cảnh báo đang bay (`in_flight`) chờ gói `ALERT_ACK` xác nhận.
    mqtt.publish_sync(payload); // Phát chuỗi JSON `ALERT_SYNC` lên MQTT topic đồng bộ (`topic_sync`) để Backend xử lý.
} // Kết thúc hàm `AlertQueue::tick`.
```

---

## 5. `alert_queue.cpp` — Nhóm 4: Xử lý xác nhận hai chiều từ Cloud & dọn hàng đợi (`AlertQueue::acknowledge`)

`AlertQueue::acknowledge(...)` đóng vòng xác nhận tin cậy (**end-to-end authenticated ACK**) giữa Backend và Firmware:
- Phía Backend, sau khi `EdgeAlertReceiptServiceImpl.persist(...)` xác minh chữ ký `ALERT_SYNC` và xử lý nghiệp vụ lưu thông báo, Server tạo bản tin `ALERT_ACK` gửi ngược về `MqttTopics.sync(mac)` với chữ ký HMAC-SHA256 mới dùng tiền tố tách biệt miền `"UPJ:ALERT:ACK:1\n" + eventId + "\n" + result`, trong đó `result` chỉ nhận một trong hai giá trị `"STORED"` hoặc `"SKIPPED"`.
- Trên ESP32, `mqtt_handler.set_sync_callback(...)` (trong `firmware/src/main.cpp` dòng 278-281) chuyển mọi bản tin nhận từ `topic_sync` vào `alert_queue.acknowledge(payload, alert_mqtt_code())` trước khi đưa qua `bulk_sync_engine`.
- Chỉ khi `ALERT_ACK` khớp đúng `eventId` đang nằm trong `in_flight`, có độ dài UUID 36 ký tự, `status` hợp lệ (`"STORED"` hoặc `"SKIPPED"`), và chữ ký `proof` trùng khớp constant-time, ESP32 mới xóa tệp `/alertq/<eventId>.json` khỏi Flash và xóa `in_flight` + `next_attempt_ms` để chu kỳ `tick()` tiếp theo đẩy ngay bản ghi kế tiếp mà không phải chờ hết 2,5 giây.

```cpp
// ============================================================================
// CỤM 4: XÁC NHẬN HAI CHIỀU `ALERT_ACK` TỪ CLOUD & DỌN HÀNG ĐỢI (`AlertQueue::acknowledge`)
// Móc nối:
//  - Nhận payload từ `mqtt_handler.set_sync_callback(...)` trong `firmware/src/main.cpp` dòng 279.
//  - Đối ứng trực tiếp với JSON trả về của `EdgeAlertReceiptServiceImpl.java` dòng 48-56.
// ============================================================================
void AlertQueue::acknowledge(const String& payload, const String& secret) { // Xử lý bản tin `ALERT_ACK` nhận từ topic sync để xác nhận đã đồng bộ thành công và xóa tệp đang `in_flight`.
    if (in_flight.isEmpty() || secret.isEmpty() || payload.length() > MAX_PAYLOAD) return; // Chốt chặn nhanh: bỏ qua nếu không có bản ghi nào đang `in_flight`, thiếu `secret` hoặc payload vượt quá `512` byte.
    JsonDocument doc; // Khởi tạo `JsonDocument` để giải mã chuỗi JSON nhận từ callback MQTT sync.
    if (deserializeJson(doc, payload) || doc["event"] != "ALERT_ACK") return; // Bỏ qua nhẹ nhàng nếu JSON lỗi hoặc đây là loại bản tin khác trên cùng `topic_sync` (VD: `SYNC_ACK` của `BulkSyncEngine`).
    String id = doc["eventId"] | ""; // Trích xuất `eventId` được Backend phản hồi lại trong `ALERT_ACK`.
    String result = doc["status"] | ""; // Trích xuất trạng thái xử lý phía Backend (`"STORED"` hoặc `"SKIPPED"`).
    String proof = doc["proof"] | ""; // Trích xuất chữ ký HMAC-SHA256 do Backend tạo ra để chứng minh ACK xuất phát từ Server sở hữu `mqtt_code`.
    if (id.length() != 36 || in_flight != String(DIRECTORY) + "/" + id + ".json" // Kiểm tra `eventId` phải đúng độ dài UUID 36 ký tự, khớp chính xác tệp đang giữ trong `in_flight`,
        || (result != "STORED" && result != "SKIPPED")) return; // và `status` bắt buộc thuộc tập hợp cho phép `{"STORED", "SKIPPED"}` (tránh kẻ tấn công chèn giá trị lạ vào thông điệp ký).
    if (!proof_matches(sign(secret, "UPJ:ALERT:ACK:1\n" + id + "\n" + result), proof)) return; // Tính lại HMAC-SHA256 với tiền tố miền ACK `"UPJ:ALERT:ACK:1"` và so sánh constant-time với `proof`; sai chữ ký thì giữ nguyên tệp.
    if (result == "SKIPPED") Serial.println("[AlertQueue] Alert belongs to a rule outside the active gateway scope"); // Ghi log giải thích khi Backend từ chối lưu thông báo (do rule đã bị xóa/tắt hoặc không thuộc Gateway đang hoạt động), nhưng vẫn cho phép xóa tệp để không kẹt hàng đợi.
    if (LittleFS.remove(in_flight.c_str())) { // Xóa tệp `/alertq/<eventId>.json` khỏi hệ thống tệp Flash `LittleFS` sau khi đã có bằng chứng mật mã học từ Cloud.
        in_flight = ""; // Xóa đường dẫn `in_flight` báo hiệu không còn bản ghi nào đang chờ ACK.
        next_attempt_ms = 0; // Reset mốc thời gian chờ về `0` để vòng `tick()` tiếp theo đẩy ngay bản ghi tiếp theo trong `/alertq` (nếu còn) mà không phải đợi đủ `2500ms`.
    } // Kết thúc khối xóa tệp và reset trạng thái sau ACK hợp lệ.
} // Kết thúc hàm `AlertQueue::acknowledge`.
```
