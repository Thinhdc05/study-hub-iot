# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `lan_sensor_bus.cpp` & `rule_engine.cpp`

Hai tệp cài đặt này tạo thành đường dẫn **luật liên phòng (Cross-Controller Edge Rules — Task B08 & Task E02)** trên ESP32 Gateway. `LanSensorBus` (`lan_sensor_bus.cpp`) quản lý **socket UDP duy nhất trên cổng `5055`** để phát broadcast (`255.255.255.255:5055`) và nhận hai loại gói tin có xác thực **HMAC-SHA256** theo chuẩn khung `UPJ1|<JSON body>|<64 hex>`: gói **`TEL`** (số đo cảm biến cho luật liên phòng) và gói **`PING`** (beacon hiện diện mỗi 10 giây để nuôi bảng `PeerGatewayTable` cho Web Portal đa phòng). Khi nhận được gói `TEL` hợp lệ từ một Gateway hàng xóm (đã vượt qua kiểm khung, xác thực HMAC thời gian hằng, lọc gói vọng của chính mình và kiểm tra chống phát lại `ReplayGuard`), hàm `on_lan_reading` trong `main.cpp` đẩy số đo sang `RuleEngine` (`rule_engine.cpp`). `RuleEngine` nạp tập luật từ `/rules_offline.json` theo `rulesVersion`, ủy quyền cho lõi `RuleSet` đánh giá đa điều kiện, hysteresis riêng từng điều kiện, cooldown 64-bit và phân xử xung đột theo độ ưu tiên (`priority`), rồi thực thi lệnh xuống `DriverRegistry` khi Gateway ở chế độ ngoại tuyến (`edge_active == true`, tức mất MQTT) kèm ghi nhận hàng đợi hành động và cảnh báo Edge.

---

## 1. `lan_sensor_bus.cpp` — Imports, Constructor & Cấu hình Socket/Khóa/Định danh

Phần mở đầu của `lan_sensor_bus.cpp` nhập các thư viện mạng, bộ sinh số ngẫu nhiên phần cứng và đồng hồ 64-bit của ESP-IDF/Arduino; khởi tạo toàn bộ trạng thái nội bộ của `LanSensorBus`; quản lý vòng đời socket UDP cổng `5055` (`begin`/`stop`); và cập nhật danh tính Gateway (`controller_id_`), khóa bí mật `lanKey` 32 byte dùng chung toàn `System` (`set_key`), cũng như thông tin peer (`mac_`, `ip_`, `space_name_`) phục vụ gói beacon `PING`.

```cpp
// ============================================================================
// CỤM INCLUDE: Nạp khai báo lớp `LanSensorBus`, ngăn xếp Wi-Fi, bộ sinh số ngẫu nhiên TRNG, đồng hồ 64-bit và thao tác bộ nhớ C
// Móc nối: Liên kết trực tiếp với `lan_packet.h`, `replay_guard.h`, `peer_gateway_table.h` (đã include qua `lan_sensor_bus.h`) và các API ESP-IDF.
// ============================================================================
#include "lan_sensor_bus.h" // Nhập header khai báo lớp `LanSensorBus`, struct thống kê `LanBusCounters`, hằng `PORT = 5055` và các thành phần phụ thuộc `lan_packet`/`ReplayGuard`/`PeerGatewayTable`.

#include <WiFi.h>      // Nhập thư viện `WiFi` của ESP32 Arduino để gọi `WiFi.localIP()` lấy lại địa chỉ IPv4 hiện tại mỗi khi DHCP gia hạn địa chỉ mà không rớt kết nối Wi-Fi.
#include <esp_system.h> // Nhập API hệ thống ESP-IDF để gọi `esp_random()` (bộ sinh số ngẫu nhiên thật phần cứng TRNG khi khối RF Wi-Fi đã bật) nhằm tạo `boot_id_` duy nhất mỗi lần khởi động.
#include <esp_timer.h>  // Nhập bộ đếm thời gian phần cứng 64-bit `esp_timer_get_time()` (đơn vị micro giây) không bị tràn sau 49,7 ngày như `millis()` 32-bit, dùng làm mốc `now_ms` cho `ReplayGuard`.
#include <string.h>    // Nhập các hàm thao tác vùng nhớ byte cấp thấp (`memset`, `memcmp`, `memcpy`) để xóa, so sánh và sao chép mảng khóa HMAC `key_` dài cố định 32 byte trong RAM.

// ============================================================================
// CỤM 1: CONSTRUCTOR, MỞ/ĐÓNG SOCKET UDP 5055 & CẤU HÌNH KHÓA/ĐỊNH DANH
// Bảo đảm trạng thái ban đầu sạch sẽ (khóa bằng 0, `has_key_ = false`), giữ nguyên `boot_id_` qua các lần rớt/nối lại Wi-Fi và chỉ bật giao tiếp UDP khi có đủ `lanKey`.
// ============================================================================

// Định nghĩa constructor mặc định của `LanSensorBus`, khởi tạo toàn bộ cờ trạng thái, bộ định danh phiên boot và bộ đếm thời gian về giá trị an toàn trước khi kết nối Wi-Fi:
LanSensorBus::LanSensorBus()
    : started_(false), // Khởi tạo `started_ = false` vì tại thời điểm tạo đối tượng toàn cục trong `main.cpp`, Wi-Fi chưa kết nối và socket UDP cổng `5055` chưa được mở.
      has_key_(false), // Khởi tạo `has_key_ = false` để khóa chặt mọi hoạt động gửi và nhận gói UDP theo quy tắc bảo mật R11 cho tới khi `ConfigManager` nạp `lanKey` 32 byte hợp lệ.
      warned_no_key_(false), // Khởi tạo `warned_no_key_ = false` nhằm đảm bảo cảnh báo thiếu `lanKey` chỉ in ra Serial đúng một lần duy nhất mỗi chu kỳ mất khóa, tránh làm ngập log.
      boot_id_(0), // Khởi tạo `boot_id_ = 0` để đánh dấu rằng chưa sinh mã định danh phiên khởi động; giá trị khác 0 thực tế sẽ được sinh trong `begin()` sau khi RF Wi-Fi đã bật.
      next_seq_(1), // Khởi tạo số thứ tự gói tin `next_seq_ = 1` tăng đơn điệu chung cho cả `PING` và `TEL`, giúp `ReplayGuard` của các Gateway hàng xóm phân biệt gói mới với gói phát lại.
      last_summary_ms_(0), // Khởi tạo mốc thời gian in bảng thống kê `last_summary_ms_ = 0` để định kỳ mỗi `SUMMARY_INTERVAL_MS` (60 giây) ghi log chẩn đoán bộ đếm `[LAN]`.
      last_ping_ms_(0), // Khởi tạo mốc thời gian gửi gói `PING` gần nhất về `0` làm điểm neo cho chu kỳ `PING_INTERVAL_MS` (10 giây) trong `send_ping_if_due()`.
      ping_sent_once_(false), // Khởi tạo `ping_sent_once_ = false` để gói `PING` đầu tiên được phát ngay lập tức ở lần `poll()` đầu tiên sau khi nối Wi-Fi mà không cần đợi 10 giây.
      warned_bad_ping_(false) { // Khởi tạo `warned_bad_ping_ = false` để chỉ log cảnh báo một lần nếu thông tin peer (`mac`, `ip`, tên phòng) bị sai định dạng khiến `encode_ping` thất bại.
    // Xóa trắng toàn bộ 32 byte của mảng `key_` trong RAM về `0x00` bằng `memset` nhằm loại bỏ rác bộ nhớ trước khi được gán khóa thật qua `set_key(...)`:
    memset(key_, 0, sizeof(key_));
}

// Khởi mở hoặc mở lại socket UDP trên cổng `5055` sau khi ESP32 kết nối (hoặc kết nối lại) Wi-Fi router:
void LanSensorBus::begin() {
    // Chỉ sinh `boot_id_` khi đang bằng `0` (lần đầu mở bus sau khi bật nguồn): nếu Wi-Fi rớt rồi nối lại, `boot_id_` giữ nguyên để `ReplayGuard` phía nhận thấy cùng một phiên boot với `seq` tiếp tục tăng:
    if (boot_id_ == 0) {
        // Giữ nguyên lưu ý gốc: sinh khi Wi-Fi đã bật (RF bật → `esp_random()` là ngẫu nhiên thật từ nhiễu phần cứng); giá trị này cố định tới lần khởi động phần cứng tiếp theo:
        do {
            boot_id_ = esp_random(); // Gọi TRNG phần cứng của ESP32 để lấy số ngẫu nhiên 32-bit không dự đoán được, tránh trùng lặp khi Gateway vừa khởi động lại.
        } while (boot_id_ == 0); // Lặp lại nếu hi hữu sinh trúng `0` để quy ước `boot_id_ == 0` luôn chỉ trạng thái "chưa khởi tạo".
    }
    udp_.stop(); // Đóng socket UDP cũ (nếu từng mở ở lần kết nối Wi-Fi trước) nhằm giải phóng tài nguyên LwIP sạch sẽ trước khi bind lại cổng `5055`.
    started_ = udp_.begin(PORT) == 1; // Gọi `WiFiUDP::begin(5055)` lắng nghe gói broadcast/unicast trên cổng `5055` (trả `1` nếu thành công) và lưu kết quả vào `started_`.
    // Ghi log Serial thông báo trạng thái mở cổng UDP `5055` kèm giá trị `boot_id_` để kỹ thuật viên dễ đối chiếu trên Serial Monitor khi kiểm tra luồng B08:
    Serial.printf("[LAN] %s UDP cổng %u (boot=%lu)\n", started_ ? "✅ Mở" : "❌ Không mở được", (unsigned)PORT,
                  (unsigned long)boot_id_); // Ép kiểu `PORT` sang `unsigned` và `boot_id_` sang `unsigned long` để khớp chính xác đặc tả `%u`/`%lu` của `Serial.printf`.
}

// Đóng socket UDP cổng `5055` khi ESP32 mất kết nối Wi-Fi router (ví dụ khi chuyển sang chế độ SoftAP cứu hộ):
void LanSensorBus::stop() {
    // Nếu socket hiện chưa mở (`!started_`) thì thoát hàm sớm để tránh gọi `udp_.stop()` thừa và tránh in log đóng lặp đi lặp lại mỗi vòng `loop()`:
    if (!started_) return;
    udp_.stop(); // Đóng socket UDP đang lắng nghe trên ngăn xếp LwIP để giải phóng PCB/buffer mạng khi giao diện STA ngắt kết nối.
    started_ = false; // Cập nhật cờ `started_ = false` để chặn mọi lời gọi `broadcast()` và `poll()` cho tới khi `begin()` được gọi lại lúc có Wi-Fi.
    Serial.println("[LAN] Đóng UDP (mất Wi-Fi)."); // Ghi log thông báo bus UDP LAN đã tạm ngưng hoạt động do mất kết nối Wi-Fi router.
}

// Cập nhật định danh `controller_id_` (trường `gw` trong gói `UPJ1`) cho Gateway hiện tại từ `ConfigManager`:
void LanSensorBus::set_identity(const String& controller_id) {
    // Hàm được `main.cpp` gọi mỗi vòng `loop()`, nên nếu `controller_id` mới trùng với `controller_id_` đang giữ thì thoát ngay để tránh cấp phát chuỗi và spam log:
    if (controller_id == controller_id_) return;
    controller_id_ = controller_id; // Lưu bản sao `controller_id` mới vào biến thành viên `controller_id_` để gắn vào trường `gw` khi đóng gói `PING`/`TEL` và lọc gói tự vọng.
    Serial.printf("[LAN] gw=%s\n", controller_id_.c_str()); // In log một lần duy nhất mỗi khi `controller_id_` thay đổi (ví dụ sau khi Gateway được claim vào System).
}

// Nạp hoặc thu hồi khóa đối xứng `lanKey` 32 byte (dùng chung cho mọi Gateway trong cùng `System`) để ký và kiểm tra HMAC-SHA256:
void LanSensorBus::set_key(const uint8_t* key) {
    // Nếu `key == nullptr` (Gateway chưa gắn vào Space/System hoặc backend cũ chưa cấp `lanKey`):
    if (key == nullptr) {
        if (has_key_) Serial.println("[LAN] ⚠ Mất lanKey → tắt gửi/nhận UDP."); // Chỉ ghi log cảnh báo chuyển trạng thái nếu trước đó Gateway đang có khóa hoạt động.
        has_key_ = false; // Vô hiệu hóa cả chiều gửi (`broadcast`/`PING`) lẫn chiều nhận (`poll`) theo yêu cầu bảo mật bắt buộc R11 của spec B08.
        return; // Thoát hàm sớm vì không có vùng nhớ khóa 32 byte hợp lệ để sao chép vào `key_`.
    }
    // So sánh 32 byte của `key` đầu vào với `key_` hiện tại bằng `memcmp`; nếu đang bật khóa và nội dung giống hệt thì bỏ qua vì hàm được gọi liên tục trong `loop()`:
    if (has_key_ && memcmp(key_, key, lan_packet::KEY_LEN) == 0) return;
    memcpy(key_, key, lan_packet::KEY_LEN); // Sao chép đúng `lan_packet::KEY_LEN` (32 byte) từ `key` vào bộ đệm nội bộ `key_` để phục vụ ký và xác thực HMAC-SHA256.
    has_key_ = true; // Bật cờ `has_key_ = true` cho phép `send_ping_if_due()`, `broadcast()` và `poll()` vận hành bình thường.
    warned_no_key_ = false; // Đặt lại cờ cảnh báo `warned_no_key_` để nếu tương lai mất khóa lần nữa thì thông báo Serial vẫn xuất hiện lại đúng một lần.
    Serial.println("[LAN] 🔑 Đã nạp lanKey → bật gửi/nhận UDP."); // Ghi log xác nhận Gateway đã sẵn sàng trao đổi gói tin UDP có chữ ký HMAC-SHA256 trong mạng LAN.
}

// Cập nhật thông tin định danh mạng của chính Gateway này (`mac`, `ip`, `space_name`) để phát trong gói beacon `PING`:
void LanSensorBus::set_peer_info(const String& mac, const String& ip, const String& space_name) {
    mac_ = mac; // Lưu địa chỉ MAC 12 ký tự hex (không dấu `:`) dùng làm khóa định danh hàng xóm trong `PeerGatewayTable` và điều hướng Web Portal.
    ip_ = ip; // Lưu địa chỉ IPv4 hiện tại của Gateway trên mạng LAN để các Gateway khác hiển thị liên kết mở Portal của phòng này.
    // Chuẩn hóa tên phòng qua `lan_packet::ping_space_label()`: cắt tối đa 64 byte UTF-8 không làm rách ký tự đa byte (lùi qua byte tiếp nối `0x80..0xBF`) và thay ký tự điều khiển/HTML (`<>"'&`|`) bằng khoảng trắng để chống XSS trên Portal và tránh đụng ký tự phân tách khung `|`:
    space_name_ = lan_packet::ping_space_label(space_name.c_str()).c_str();
    ping_sent_once_ = false;  // IP mới hoặc tên phòng mới → xóa cờ `ping_sent_once_` để ép `send_ping_if_due()` báo ngay cho các Gateway hàng xóm ở lần `poll()` kế tiếp.
}
```

---

## 2. `lan_sensor_bus.cpp` — Gửi Broadcast, Beacon `PING` & Phát Telemetry `TEL`

Cụm hàm này xây dựng và phát đi hai loại khung UDP `UPJ1|<JSON>|<64 hex HMAC>` tới địa chỉ Limited Broadcast `255.255.255.255:5055`. Điểm cần chú ý là kỹ thuật **serialize rồi deserialize lại `telemetry`** trong `broadcast()` (vì các driver cảm biến ghi số thực dưới dạng `ArduinoJson::serialized("31.2")` raw JSON nên cần parse lại thành kiểu số thực `double` thì `encode_tel` mới nhận diện được), cũng như việc `encode_tel` tự động quy đổi trạng thái PIR `"DETECTED"`/`"CLEAR"` sang `1`/`0` để mọi Gateway khác đều đánh giá được luật liên phòng nhất quán với Cloud.

```cpp
// ============================================================================
// CỤM 2: GỬI DATAGRAM BROADCAST (`send_frame`), BEACON `PING` & PHÁT SỐ ĐO `TEL`
// Đóng gói khung `UPJ1|<body JSON>|<64 hex HMAC-SHA256>`, kiểm soát độ dài `<= 512` byte và tăng `next_seq_` chung cho mọi gói phát ra.
// ============================================================================

// Phát một khung `UPJ1|...|tag` hoàn chỉnh ra toàn mạng LAN bằng UDP Limited Broadcast tới `255.255.255.255:5055`:
bool LanSensorBus::send_frame(const std::string& frame) {
    // Khởi tạo gói UDP nhắm tới địa chỉ broadcast toàn subnet `255.255.255.255` trên cổng `5055`; trả `false` ngay nếu tầng LwIP không cấp phát được packet buffer:
    if (!udp_.beginPacket(IPAddress(255, 255, 255, 255), PORT)) return false;
    // Ghi toàn bộ mảng byte của chuỗi `frame` (gồm tiền tố `UPJ1|`, JSON body và tag HMAC 64 hex) vào bộ đệm truyền của socket UDP:
    udp_.write(reinterpret_cast<const uint8_t*>(frame.data()), frame.size());
    // Kết thúc và đẩy datagram xuống ngăn xếp mạng để phát broadcast; `WiFiUDP::endPacket()` trả `1` khi gửi thành công và `0` nếu lỗi:
    return udp_.endPacket() == 1;
}

// Kiểm tra lịch và phát gói beacon `PING` (mỗi 10 giây hoặc ngay sau khi đổi IP/tên phòng) để nuôi danh bạ hàng xóm `PeerGatewayTable`:
void LanSensorBus::send_ping_if_due() {
    // Điều kiện tiên quyết để phát `PING`: socket đã mở, đã có `lanKey` 32 byte, và đủ `controller_id_`, `mac_`, `ip_` khác rỗng:
    if (!started_ || !has_key_ || controller_id_.isEmpty() || mac_.isEmpty() || ip_.isEmpty()) return;
    unsigned long now = millis(); // Lấy mốc thời gian hiện tại (ms) để so khoảng cách từ lần phát `PING` trước bằng phép trừ không dấu chống tràn 49,7 ngày.
    // Nếu đã gửi ít nhất một lần và chưa đủ chu kỳ `PING_INTERVAL_MS` (10000 ms) thì thoát sớm, tránh làm ngập mạng LAN bằng gói beacon:
    if (ping_sent_once_ && now - last_ping_ms_ < PING_INTERVAL_MS) return;
    last_ping_ms_ = now; // Cập nhật mốc thời gian gửi `PING` mới nhất trước khi gọi `encode_ping`/`send_frame` để giữ nhịp ổn định ngay cả khi gửi lỗi.
    ping_sent_once_ = true; // Đánh dấu đã qua lần gửi đầu tiên để các chu kỳ sau tuân thủ giãn cách `PING_INTERVAL_MS` (10 giây).
    // IP có thể đổi khi gia hạn DHCP mà không rớt Wi-Fi → lấy lại IPv4 thực tế từ `WiFi.localIP()` mỗi lần gửi `PING` để Portal hàng xóm luôn trỏ đúng địa chỉ:
    String ip = WiFi.localIP().toString();
    // Chỉ cập nhật `ip_` nếu giao diện Wi-Fi STA thực sự đang giữ một địa chỉ IP hợp lệ khác `"0.0.0.0"`:
    if (ip != "0.0.0.0") ip_ = ip;
    std::string frame; // Khai báo chuỗi `std::string` chứa khung datagram đầu ra có định dạng `UPJ1|{"t":"PING","gw":...,"boot":...,"seq":...,"mac":...,"ip":...,"spc":...}|<64 hex>`.
    // Gọi `lan_packet::encode_ping` để kiểm tra `is_mac12(mac)`, `is_ipv4(ip)`, `is_safe_space_name(spc)`, dựng JSON body không chứa `|` và ký `HMAC-SHA256(key_, "UPJ1|" + body)`:
    if (lan_packet::encode_ping(key_, controller_id_.c_str(), boot_id_, next_seq_, mac_.c_str(), ip_.c_str(),
                                space_name_.c_str(), frame) != lan_packet::EncodeStatus::OK) { // Kiểm tra trạng thái mã hóa `PING` có thành công (`EncodeStatus::OK`) hay vượt `512` byte / sai định dạng trường.
        counters_.tx_skipped++; // Tăng bộ đếm gói bị bỏ qua phía phát (`tx_skipped`) phục vụ chẩn đoán trong log tóm tắt 60 giây.
        // Chỉ in cảnh báo lỗi tạo `PING` một lần duy nhất (`!warned_bad_ping_`) để không làm tràn Serial mỗi 10 giây:
        if (!warned_bad_ping_) {
            warned_bad_ping_ = true; // Bật cờ đã cảnh báo để các lần lỗi tiếp theo im lặng tăng `tx_skipped`.
            Serial.println("[LAN] ⚠ Không tạo được gói PING (mac/ip/tên phòng sai dạng) → portal hàng xóm sẽ không thấy Gateway này."); // Thông báo nguyên nhân khiến Portal các phòng lân cận không hiển thị Gateway này.
        }
        return; // Thoát hàm mà không tăng `next_seq_` và không gọi `send_frame` vì chưa tạo được khung hợp lệ.
    }
    next_seq_++; // Tăng bộ đếm tuần tự `next_seq_` dùng chung giữa `PING` và `TEL` để `ReplayGuard` phía nhận thấy `seq` luôn tăng nghiêm ngặt trong cùng `boot_id_`.
    if (send_frame(frame)) counters_.tx_ping++; // Gửi broadcast gói `PING` ra cổng `5055`; nếu đẩy xuống UDP thành công thì tăng bộ đếm `tx_ping`.
}

// Ghi log Serial cảnh báo thiếu `lanKey` đúng một lần duy nhất nhằm nhắc người dùng gắn Controller vào Space hoặc nâng cấp Backend:
void LanSensorBus::warn_no_key_once() {
    // Nếu cờ `warned_no_key_` đã bật trong chu kỳ hiện tại thì thoát ngay để tránh spam log ở mỗi lần đọc cảm biến hay mỗi gói UDP nhận được:
    if (warned_no_key_) return;
    warned_no_key_ = true; // Đánh dấu đã in cảnh báo; cờ này chỉ được xóa lại khi `set_key(...)` nạp thành công một khóa 32 byte hợp lệ.
    Serial.println("[LAN] ⚠ Chưa có lanKey (backend cũ / Controller chưa gắn Space) → không gửi, không nhận UDP."); // Thông báo rõ lý do bus LAN đang ở trạng thái khóa theo quy tắc bảo mật R11.
}

// Đóng gói và phát broadcast gói số đo cảm biến `TEL` sau mỗi lần đọc cảm biến cục bộ thành công (chạy cả khi Online lẫn Offline theo spec R6):
void LanSensorBus::broadcast(const String& device_id, JsonObject& telemetry) {
    // Nếu socket UDP chưa mở (ví dụ đang mất Wi-Fi hoặc ở chế độ SoftAP) thì thoát im lặng vì không thể gửi gói ra mạng LAN:
    if (!started_) return;
    // Nếu chưa có `lanKey` 32 byte thì tuyệt đối không phát gói không ký ra mạng LAN (quy tắc R11):
    if (!has_key_) {
        warn_no_key_once(); // In cảnh báo thiếu khóa một lần duy nhất lên Serial.
        counters_.tx_skipped++; // Ghi nhận một lần bỏ qua phát `TEL` vào bộ đếm chẩn đoán.
        return; // Dừng phát gói khi chưa có khóa HMAC.
    }
    // Nếu Gateway chưa có `controller_id_` (chưa đồng bộ xong cấu hình claim từ Cloud/NVS) thì không thể điền trường `gw` bắt buộc:
    if (controller_id_.isEmpty()) {
        counters_.tx_skipped++; // Tăng bộ đếm `tx_skipped` vì thiếu trường định danh nguồn `gw`.
        return; // Thoát hàm sớm để tránh `encode_tel` trả về lỗi `BAD_FIELD`.
    }
    // Driver cảm biến ghi số dưới dạng `serialized("31.2")` (raw JSON) nên cần serialize thành chuỗi rồi parse lại thành số thực (giống `RuleEngine::process_reading`) để `kv.value().is<double>()` trả `true`:
    String raw; // Khai báo chuỗi tạm `raw` chứa JSON phẳng vừa serialize từ `telemetry`.
    serializeJson(telemetry, raw); // Chuyển `JsonObject& telemetry` (đang chứa raw literal `serialized(...)`) thành chuỗi JSON văn bản chuẩn.
    JsonDocument parsed; // Khai báo `JsonDocument` mới để chứa cây JSON sau khi parse lại kiểu số thực `double`/chuỗi chuẩn.
    // Gọi `deserializeJson(parsed, raw)`; nếu lỗi parse (trả về `DeserializationError` khác `Ok`) thì tăng `tx_skipped` và hủy gửi gói:
    if (deserializeJson(parsed, raw)) {
        counters_.tx_skipped++; // Tăng bộ đếm gói phát bị bỏ qua do dữ liệu telemetry đầu vào không hợp lệ.
        return; // Thoát hàm sớm để không đóng gói dữ liệu hỏng.
    }
    std::string frame; // Chuỗi kết quả chứa datagram `UPJ1|{"t":"TEL","gw":...,"boot":...,"seq":...,"dev":...,"m":{...}}|<64 hex HMAC>`.
    // Gọi `lan_packet::encode_tel` lọc giữ metric số (và tự quy đổi PIR `"DETECTED"`/`"CLEAR"` -> `1`/`0` qua `metric_value::to_number`), kiểm tra `m` khác rỗng, gắn chữ ký HMAC-SHA256 và kiểm kích thước `<= 512` byte:
    lan_packet::EncodeStatus status =
        lan_packet::encode_tel(key_, controller_id_.c_str(), boot_id_, next_seq_, device_id.c_str(), // Truyền khóa 32 byte, mã Gateway `gw`, `boot_id_`, `next_seq_` và mã cảm biến `device_id`.
                               parsed.as<JsonObjectConst>(), frame); // Truyền đối tượng telemetry chỉ đọc đã parse số thực chuẩn và chuỗi đầu ra `frame`.
    // Kiểm tra kết quả mã hóa; nếu không phải `EncodeStatus::OK` (ví dụ `NO_NUMERIC_METRIC`, `BAD_FIELD` hoặc `TOO_LONG > 512 B`):
    if (status != lan_packet::EncodeStatus::OK) {
        // Riêng trường hợp gói vượt quá ngưỡng tối đa `MAX_DATAGRAM` (512 byte), in cảnh báo cụ thể mã thiết bị để dễ phát hiện payload quá lớn:
        if (status == lan_packet::EncodeStatus::TOO_LONG) {
            Serial.printf("[LAN] ⚠ Gói của %s vượt %u byte → không gửi.\n", device_id.c_str(), // Ghi log cảnh báo thiết bị có gói telemetry sau khi đóng khung vượt 512 byte.
                          (unsigned)lan_packet::MAX_DATAGRAM); // Ép kiểu `MAX_DATAGRAM` (512) sang `unsigned` cho định dạng `%u`.
        }
        counters_.tx_skipped++; // Tăng bộ đếm `tx_skipped` cho mọi trường hợp không tạo được gói `TEL` (kể cả khi cảm biến không có metric số).
        return; // Thoát hàm; không tăng `next_seq_` vì chưa phát sinh gói nào cần đánh số thứ tự.
    }
    next_seq_++;  // Tăng `next_seq_` kể cả khi `send_frame` bên dưới có thể lỗi: bên nhận chỉ yêu cầu `seq` tăng dần theo từng `boot`, việc nhảy số không ảnh hưởng `ReplayGuard`.
    // Phát datagram `frame` qua `255.255.255.255:5055`; nếu socket UDP báo gửi thất bại thì ghi nhận `tx_skipped` và thoát:
    if (!send_frame(frame)) {
        counters_.tx_skipped++; // Tăng bộ đếm lỗi/bỏ qua phía phát khi `WiFiUDP::endPacket()` trả về thất bại.
        return; // Thoát hàm sớm để không cộng nhầm vào `tx_ok`.
    }
    counters_.tx_ok++; // Tăng bộ đếm `tx_ok` xác nhận đã phát broadcast thành công một gói `TEL` hợp lệ.
}
```

---

## 3. `lan_sensor_bus.cpp` — Nhận Datagram, Kiểm Khung/HMAC/`ReplayGuard` & Bảng đếm 60s

Trong mỗi vòng `loop()`, `poll()` thực hiện hai việc: phát `PING` nếu đến hạn 10 giây, và rút tối đa `MAX_PACKETS_PER_POLL = 8` gói từ hàng đợi socket UDP để tránh bão broadcast làm treo WebServer hoặc MQTT. Mỗi gói nhận được phải vượt qua 4 tầng phòng thủ liên tiếp trong `handle_datagram`: (1) kiểm khung `UPJ1|...|64 hex` + xác thực HMAC-SHA256 thời gian hằng (`equal_constant_time`) + parse JSON qua `lan_packet::decode`; (2) loại bỏ gói broadcast của chính mình vọng lại (`controller_id_ == result.gw`); (3) kiểm tra chống phát lại `ReplayGuard` theo bộ ba `(gw, boot, seq)` dùng đồng hồ 64-bit `esp_timer`; (4) định tuyến `PING` vào `PeerGatewayTable` và `TEL` vào `handler` (`on_lan_reading` -> `RuleEngine`).

```cpp
// ============================================================================
// CỤM 3: VÒNG NHẬN GÓI (`poll`), XỬ LÝ TỪNG DATAGRAM (`handle_datagram`) & LOG 60s
// Giới hạn tối đa 8 gói/vòng `loop()`, phòng thủ nhiều lớp chống giả mạo, XSS Portal và tấn công phát lại trước khi đẩy số đo sang `RuleEngine`.
// ============================================================================

// Vòng poll không chặn được gọi mỗi lượt `loop()` khi đã kết nối Wi-Fi để phát `PING` định kỳ, đọc tối đa 8 gói UDP đến và in log tóm tắt mỗi 60 giây:
void LanSensorBus::poll(const Handler& handler) {
    // Nếu socket UDP chưa được mở bởi `begin()` thì thoát ngay lập tức để không đọc từ socket đóng:
    if (!started_) return;
    send_ping_if_due(); // Chủ động kiểm tra và phát gói beacon `PING` (ngay lần đầu hoặc sau mỗi 10 giây) để duy trì sự hiện diện trên các Gateway hàng xóm.
    // Giới hạn đọc tối đa `MAX_PACKETS_PER_POLL` (8 gói) trong một lần `poll()` nhằm tránh bão gói UDP LAN chiếm trọn thời gian CPU của `loop()`:
    for (size_t i = 0; i < MAX_PACKETS_PER_POLL; ++i) {
        int size = udp_.parsePacket(); // Kiểm tra và lấy kích thước (byte) của datagram tiếp theo đang nằm trong bộ đệm nhận của socket UDP `5055`.
        // Nếu `size <= 0` nghĩa là hàng đợi socket đã cạn gói chờ thì ngắt vòng lặp `for` sớm thay vì lặp đủ 8 lần vô ích:
        if (size <= 0) break;
        // Nếu chưa nạp `lanKey` 32 byte thì không thể xác thực HMAC nên phải loại bỏ gói đúng quy tắc bảo mật R11:
        if (!has_key_) {
            warn_no_key_once(); // In cảnh báo thiếu `lanKey` đúng một lần duy nhất ra Serial.
            udp_.flush();  // Bỏ toàn bộ byte của gói hiện tại; bắt buộc phải gọi `udp_.flush()` thì `parsePacket()` ở lượt kế mới chuyển sang đọc gói tiếp theo.
            continue; // Chuyển sang lượt đọc tiếp theo (tối đa 8 gói) để làm sạch hàng đợi socket khi chưa có khóa.
        }
        // Chống tràn bộ đệm stack: mọi datagram hợp lệ đều `<= MAX_DATAGRAM` (512 byte), nên gói lớn hơn 512 byte bị xả bỏ ngay trước khi đọc vào `buffer`:
        if ((size_t)size > lan_packet::MAX_DATAGRAM) {
            udp_.flush(); // Xả sạch datagram quá khổ khỏi bộ đệm LwIP để không kẹt `parsePacket()`.
            counters_.rx_bad_tag++; // Tính gói quá kích thước chuẩn vào nhóm lỗi khung/tag `rx_bad_tag` (phù hợp với `Status::MALFORMED`).
            continue; // Tiếp tục xử lý gói kế tiếp trong hàng đợi.
        }
        char buffer[lan_packet::MAX_DATAGRAM]; // Cấp phát bộ đệm stack cố định đúng 512 byte (`MAX_DATAGRAM`) — an toàn tuyệt đối vì đã kiểm `size <= 512` ở trên.
        int len = udp_.read(buffer, sizeof(buffer)); // Đọc toàn bộ nội dung datagram vào `buffer` và nhận số byte thực đọc `len`.
        udp_.flush(); // Đảm bảo tiêu thụ trọn vẹn gói hiện tại trong `WiFiUDP` trước khi sang vòng lặp kế tiếp.
        if (len <= 0) continue; // Nếu kết quả đọc rỗng hoặc lỗi (`len <= 0`) thì bỏ qua và chuyển sang gói tiếp theo.
        handle_datagram(buffer, (size_t)len, handler); // Đưa datagram vừa đọc qua pipeline xác thực HMAC, `ReplayGuard` và phân nhánh `PING`/`TEL`.
    }
    print_summary_if_due(); // Sau khi xả tối đa 8 gói, kiểm tra đồng hồ 60 giây để in bảng bộ đếm chẩn đoán `[LAN]` nếu đến hạn.
}

// Xử lý một datagram UDP thô qua 4 bước phòng thủ: Kiểm khung + HMAC + JSON -> Lọc gói tự vọng -> Chống phát lại `ReplayGuard` -> Phân nhánh `PING`/`TEL`:
void LanSensorBus::handle_datagram(const char* data, size_t len, const Handler& handler) {
    // Bước 1: Gọi `lan_packet::decode(data, len, key_)` để kiểm tiền tố `UPJ1|`, tách body trước `|` cuối, kiểm 64 hex thường, xác thực `HMAC-SHA256(key_, "UPJ1|" + body)` bằng so sánh thời gian hằng `equal_constant_time` và parse JSON:
    lan_packet::DecodeResult result = lan_packet::decode(data, len, key_);
    // Rẽ nhánh theo mã trạng thái giải mã `result.status` để phân loại thống kê và từ chối sớm gói không hợp lệ:
    switch (result.status) {
        case lan_packet::Status::OK: // Nhánh trạng thái `Status::OK`: khung chuẩn, HMAC hợp lệ và body JSON đầy đủ -> thoát `switch` để đi tiếp sang lọc gói tự vọng.
            break; // Khung chuẩn, chữ ký HMAC-SHA256 khớp hoàn toàn và các trường JSON bắt buộc đều hợp lệ -> đi tiếp xuống bước 2.
        case lan_packet::Status::MALFORMED: // Nhánh gói sai cấu trúc khung (thiếu `UPJ1|`, thiếu `|`, tag không đủ 64 ký tự hex thường, hoặc dài > 512 B).
        case lan_packet::Status::BAD_TAG: // Nhánh chữ ký HMAC-SHA256 không khớp (gói giả mạo, bị sửa nội dung, khác `lanKey`/khác `System`, hoặc gói `PING` không ký kiểu cũ).
            counters_.rx_bad_tag++; // Ghi nhận vào bộ đếm `rx_bad_tag` để kỹ thuật viên nhận biết khi có thiết bị lệch khóa LAN hoặc gói rác trên mạng.
            return; // Từ chối ngay lập tức; tuyệt đối không động vào `ReplayGuard` hay `PeerGatewayTable` khi HMAC chưa khớp.
        case lan_packet::Status::BAD_BODY: // Nhánh HMAC hợp lệ nhưng JSON body hỏng, thiếu trường bắt buộc (`gw`/`boot`/`seq`/`dev`/`m` hoặc `mac`/`ip`), sai kiểu IP/MAC/tên phòng, hoặc `m` không có metric số.
        case lan_packet::Status::UNKNOWN_TYPE: // Nhánh HMAC hợp lệ nhưng trường `t` không phải `"TEL"` hay `"PING"` (dành cho khả năng mở rộng loại gói trong tương lai).
            counters_.rx_ignored++; // Tăng bộ đếm gói bị bỏ qua (`rx_ignored`) và dừng xử lý gói này an toàn.
            return; // Thoát hàm sớm để không đưa dữ liệu bất thường vào `ReplayGuard` hoặc `RuleEngine`.
    }
    // Bước 2: Broadcast UDP trên Wi-Fi thường dội lại chính máy phát hoặc lặp qua AP; đối chiếu `controller_id_` với `result.gw` để bỏ qua gói của chính mình ("broadcast của chính mình vọng lại"):
    if (controller_id_ == result.gw.c_str()) {
        counters_.rx_ignored++; // Tính gói vọng của chính mình vào `rx_ignored` thay vì `rx_replay` để số liệu chẩn đoán phản ánh đúng.
        return; // Thoát ngay lập tức để không tự làm nhiễu `ReplayGuard` hoặc kích hoạt xử lý thừa.
    }
    // Bước 3: Kiểm tra chống phát lại (`ReplayGuard`) theo bộ ba `(gw, boot, seq)` với mốc thời gian `now_ms` lấy từ `esp_timer_get_time() / 1000` (64-bit không tràn):
    // `ReplayGuard` giữ tối đa 16 Gateway (`CAPACITY`) và tối đa 4 `boot` gần nhất mỗi Gateway (`BOOTS_PER_GW`); gói thuộc `boot` đã biết chỉ được nhận khi `seq > max_seq`, và gói bị từ chối tuyệt đối không làm mới `last_seen_ms`:
    if (!replay_guard_.accept(result.gw, result.boot, result.seq, (uint64_t)(esp_timer_get_time() / 1000))) {
        counters_.rx_replay++; // Tăng bộ đếm `rx_replay` khi phát hiện gói cũ, gói trùng lặp hoặc kẻ xấu phát lại gói bắt được trước đó.
        return; // Chặn đứng gói phát lại trước khi cập nhật `PeerGatewayTable` hoặc `RuleEngine`.
    }
    // Bước 4a: Nếu gói là beacon `PING` (đã qua HMAC, đã qua kiểm tra `is_mac12`/`is_ipv4`/`is_safe_space_name` chống XSS và đã qua `ReplayGuard`):
    if (result.kind == lan_packet::Kind::PING) {
        // Cập nhật (hoặc thêm mới) bản ghi hàng xóm `{mac, ip, spc}` vào `PeerGatewayTable` với dấu thời gian `millis()` để LanServer phục vụ Portal đa phòng:
        peer_table_.update_peer(result.mac, result.ip, result.spc, (uint64_t)millis());
        counters_.rx_ping++; // Tăng bộ đếm `rx_ping` xác nhận đã tiếp nhận thành công một beacon từ Gateway hàng xóm.
        return; // Kết thúc nhánh `PING` tại đây vì `PING` không mang số đo cảm biến cho `RuleEngine`.
    }
    // Bước 4b: Gói còn lại chắc chắn là `TEL`; tiến hành parse chuỗi `result.metrics_json` (chỉ gồm các cặp metric số đã lọc bởi `lan_packet::decode`) sang `JsonObject`:
    JsonDocument doc; // Khai báo `JsonDocument` tạm trên stack/heap để chứa đối tượng metric số của gói `TEL`.
    // Gọi `deserializeJson` chuyển `result.metrics_json` thành DOM JSON; nếu không parse được thì tăng `rx_ignored` và thoát:
    if (deserializeJson(doc, result.metrics_json)) {
        counters_.rx_ignored++; // Tăng bộ đếm gói bị bỏ qua nếu bước dựng lại `JsonObject` từ `metrics_json` gặp sự cố.
        return; // Thoát hàm sớm để không truyền `JsonObject` rỗng/hỏng sang callback `handler`.
    }
    JsonObject metrics = doc.as<JsonObject>(); // Lấy tham chiếu `JsonObject` trỏ vào tập metric số vừa parse để truyền vào `handler` (`on_lan_reading` trong `main.cpp`).
    // Gọi `handler(device_id, metrics)`: `on_lan_reading` chỉ trả `true` khi `rule_engine.references_device(dev)` đúng VÀ `dev` không phải cảm biến gắn tại chỗ trên Gateway này:
    if (handler && handler(String(result.dev.c_str()), metrics)) {
        counters_.rx_ok++; // Tăng `rx_ok` khi gói `TEL` thực sự được đưa vào `RuleEngine::process_reading` để đánh giá luật liên phòng.
    } else { // Nhánh `else`: callback `handler` không tồn tại hoặc trả `false` (thiết bị nguồn không xuất hiện trong rule hoặc là thiết bị cục bộ tại chỗ).
        counters_.rx_ignored++; // Tăng `rx_ignored` nếu thiết bị nguồn không nằm trong điều kiện của bất kỳ luật nào trên Gateway này (hoặc là thiết bị cục bộ).
    }
}

// Định kỳ mỗi 60 giây (`SUMMARY_INTERVAL_MS = 60000`) in một dòng tổng hợp toàn bộ bộ đếm bus LAN và số lượng Gateway hàng xóm đang hoạt động:
void LanSensorBus::print_summary_if_due() {
    unsigned long now = millis(); // Lấy thời gian hiện tại (ms) để kiểm tra xem đã trôi qua đủ `SUMMARY_INTERVAL_MS` (60000 ms) từ lần in trước hay chưa.
    if (now - last_summary_ms_ < SUMMARY_INTERVAL_MS) return; // Chưa đủ 60 giây thì thoát sớm để tránh ghi log quá dày ra cổng Serial.
    last_summary_ms_ = now; // Cập nhật mốc thời gian in tóm tắt mới nhất trước khi xuất chuỗi log tổng hợp.
    // In báo cáo chẩn đoán đầy đủ: trạng thái khóa, số gói phát/nhận thành công, gói bị skip, lỗi tag/khung, gói replay, gói bỏ qua và số peer còn sống trong `PeerGatewayTable`:
    Serial.printf(
        "[LAN] key=%s tx_ok=%lu tx_ping=%lu tx_skipped=%lu rx_ok=%lu rx_ping=%lu rx_bad_tag=%lu rx_replay=%lu " // Nửa đầu chuỗi format log tổng hợp: trạng thái khóa, số gói gửi và nhận thành công/bị skip/lỗi tag/replay.
        "rx_ignored=%lu peers=%u\n", // Chuỗi định dạng 10 trường chẩn đoán giúp đối chiếu trực tiếp sự cố mạng LAN hoặc sai lệch `lanKey` giữa các phòng.
                  has_key_ ? "yes" : "no", (unsigned long)counters_.tx_ok, (unsigned long)counters_.tx_ping, // Trạng thái `lanKey`, số gói `TEL` đã phát và số beacon `PING` đã phát.
                  (unsigned long)counters_.tx_skipped, (unsigned long)counters_.rx_ok, // Số lần bỏ qua không phát và số gói `TEL` hợp lệ đã đẩy vào `RuleEngine`.
                  (unsigned long)counters_.rx_ping, (unsigned long)counters_.rx_bad_tag, // Số beacon `PING` đã cập nhật vào `PeerGatewayTable` và số gói lỗi khung/HMAC.
                  (unsigned long)counters_.rx_replay, (unsigned long)counters_.rx_ignored, // Số gói bị `ReplayGuard` chặn và số gói hợp lệ nhưng không thuộc luật nào/tự vọng.
                  (unsigned)peer_table_.count_active((uint64_t)now)); // Đếm số Gateway hàng xóm còn hiệu lực (chưa hết TTL 30 giây trong `PeerGatewayTable`) tính tới thời điểm `now`.
}
```

---

## 4. `rule_engine.cpp` — Imports, Khởi tạo & Đồng bộ Phiên bản Luật (`/rules_offline.json`)

`RuleEngine` (`rule_engine.cpp`) đóng vai trò cầu nối giữa hệ thống tệp `LittleFS` (`/rules_offline.json` do `ConfigManager` ghi bằng atomic swap), lõi thuật toán thuần C++ `RuleSet` (`rule_set.h`) và lớp điều khiển phần cứng `DriverRegistry`. Thiết kế ở đây chú trọng ba điểm an toàn: (1) dùng `esp_timer_get_time() / 1000ULL` để có đồng hồ 64-bit không bị tràn sau 49,7 ngày cho tính toán cooldown; (2) chỉ đọc và parse lại `/rules_offline.json` khi `config_rules_version != loaded_version`, và vẫn cập nhật `loaded_version` kể cả khi file lỗi để không đọc đĩa Flash liên tục ở mỗi vòng `loop()`; (3) chặn dung lượng file `> 16384` byte và bảo toàn trạng thái hysteresis/cooldown trong RAM cho các rule không đổi điều kiện khi nạp lại cấu hình.

```cpp
// ============================================================================
// CỤM INCLUDE: Nạp khai báo `RuleEngine`, hệ thống tệp LittleFS, cấu hình đường dẫn chuẩn và đồng hồ 64-bit ESP-IDF
// Móc nối: Liên kết `ConfigManager::RULES_FILE_PATH` ("/rules_offline.json") với lõi `RuleSet` và tầng phần cứng `DriverRegistry`.
// ============================================================================
#include "rule_engine.h" // Nhập header khai báo lớp `RuleEngine`, struct sự kiện `RuleFireEvent`, kiểu callback `FireCallback` và hằng `MAX_RULES_FILE_SIZE = 16384`.

#include <LittleFS.h> // Nhập thư viện hệ thống tệp Flash `LittleFS` của ESP32 để kiểm tra tồn tại, mở và đọc nội dung tệp `/rules_offline.json`.
#include "../config/config_manager.h" // Nhập `ConfigManager` chỉ để lấy hằng đường dẫn chuẩn `ConfigManager::RULES_FILE_PATH`, bảo đảm đồng bộ tuyệt đối giữa bên ghi config và bên đọc luật.
#include <esp_timer.h> // Nhập API `esp_timer_get_time()` trả về thời gian từ lúc khởi động ở độ phân giải micro giây dưới dạng số nguyên có dấu 64-bit không bị tràn sau 49,7 ngày.

// Constructor của `RuleEngine`: gắn tham chiếu tới `DriverRegistry` (để thực thi lệnh và kiểm tra thiết bị) và đặt `loaded_version = -1` để ép nạp file ngay lần đồng bộ đầu tiên:
RuleEngine::RuleEngine(DriverRegistry& registry) : driver_registry(registry), loaded_version(-1) {}

// Hàm tĩnh cung cấp mốc thời gian mili-giây 64-bit đơn điệu tính từ lúc boot cho toàn bộ tính toán cooldown và TTL `LatestValueStore`:
uint64_t RuleEngine::now_ms() {
    // Chia `esp_timer_get_time()` (micro giây) cho `1000ULL` sau khi ép sang `uint64_t`, tránh hoàn toàn lỗi tràn 32-bit của `millis()` sau ~49,7 ngày chạy liên tục:
    return (uint64_t)esp_timer_get_time() / 1000ULL;
}

// ============================================================================
// CỤM 1: NẠP VÀ ĐỒNG BỘ PHIÊN BẢN TẬP LUẬT TỪ `/rules_offline.json`
// Chỉ đọc Flash khi `rulesVersion` thay đổi; bảo vệ heap khỏi file quá khổ (`> 16384` B); giữ nguyên trạng thái RAM/cooldown của các luật không đổi điều kiện.
// ============================================================================

// Được gọi lúc `setup()` và trong mỗi vòng `loop()`: kiểm tra nếu `config_rules_version` từ `ConfigManager` khác `loaded_version` thì mới đọc lại file luật từ Flash:
void RuleEngine::sync_rules_version(int config_rules_version) {
    // Nếu phiên bản luật đang chạy trong RAM đã khớp với `config_rules_version` thì thoát ngay lập tức (`early return`) để không chạm vào Flash mỗi vòng `loop()`:
    if (config_rules_version == loaded_version) return;

    // Ghi log thông báo phát hiện phiên bản luật mới (`config_rules_version`) so với phiên bản đang nạp (`loaded_version`) và sắp nạp lại tệp cấu hình:
    Serial.printf("[RuleEngine] Rules v%d (đang chạy v%d) → nạp lại %s\n",
                  config_rules_version, loaded_version, ConfigManager::RULES_FILE_PATH); // Truyền lần lượt version mới, version hiện tại và đường dẫn `/rules_offline.json`.
    load_from_file(ConfigManager::RULES_FILE_PATH); // Gọi `load_from_file` đọc và nạp tập luật mới vào `rule_set` (nếu file hỏng thì `rule_set` cũ vẫn được giữ nguyên).
    // Ghi nhận `loaded_version` kể cả khi file lỗi hoặc chưa tồn tại → ngăn việc mở/đọc lại file Flash liên tục ở mọi vòng `loop()` tiếp theo cho tới khi có phiên bản mới:
    loaded_version = config_rules_version;
}

// Đọc tệp `/rules_offline.json` từ `LittleFS`, kiểm tra an toàn kích thước và chuyển chuỗi JSON sang `load_from_json(...)`:
bool RuleEngine::load_from_file(const char* path) {
    // Kiểm tra xem tệp `path` đã tồn tại trên phân vùng `LittleFS` hay chưa (ví dụ Gateway mới xuất xưởng hoặc bị xóa sạch cấu hình):
    if (!LittleFS.exists(path)) {
        Serial.println("[RuleEngine] Chưa có rules_offline.json → 0 rule."); // Thông báo hiện chưa có tệp luật ngoại tuyến trên Flash.
        load_from_json("{}", 2); // Nạp JSON rỗng `"{}"` (2 byte) để xóa sạch tập luật cũ trong RAM nếu trước đó từng có luật nhưng file vừa bị gỡ.
        return false; // Trả `false` báo hiệu không tìm thấy tệp luật trên Flash.
    }
    File file = LittleFS.open(path, "r"); // Mở tệp `/rules_offline.json` ở chế độ chỉ đọc (`"r"`).
    // Nếu không mở được tệp (ví dụ lỗi hệ thống tệp LittleFS), giữ nguyên tập luật đang chạy trong RAM và trả `false`:
    if (!file) {
        Serial.println("[RuleEngine] ❌ Không mở được rules_offline.json, giữ rules cũ."); // Ghi log lỗi mở tệp và khẳng định vẫn bảo toàn luật cũ trong RAM.
        return false; // Thoát hàm sớm để tránh thao tác trên handle `File` không hợp lệ.
    }
    size_t size = file.size(); // Lấy tổng kích thước tệp (byte) trước khi đọc vào RAM để phòng chống tràn heap (OOM) trên ESP32.
    // Chặn tệp rỗng (`size == 0`) hoặc vượt quá giới hạn an toàn `MAX_RULES_FILE_SIZE` (`16384` byte = 16 KB):
    if (size == 0 || size > MAX_RULES_FILE_SIZE) {
        // Ghi log kích thước bất thường và giữ nguyên bộ luật cũ trong RAM thay vì cấp phát chuỗi khổng lồ:
        Serial.printf("[RuleEngine] ❌ rules_offline.json kích thước bất thường (%u bytes), giữ rules cũ.\n",
                      (unsigned int)size); // Ép `size` sang `unsigned int` cho đặc tả `%u` trong `Serial.printf`.
        file.close(); // Đóng ngay file handle để tránh rò rỉ file descriptor trên LittleFS trước khi trả về.
        return false; // Trả `false` báo nạp tệp thất bại nhưng không làm sập bộ luật đang vận hành.
    }
    String content = file.readString(); // Đọc toàn bộ nội dung JSON hợp lệ (`<= 16 KB`) vào đối tượng `String` trong RAM.
    file.close(); // Đóng tệp ngay sau khi đọc xong để giải phóng tài nguyên LittleFS trước bước parse JSON.
    return load_from_json(content.c_str(), content.length()); // Chuyển con trỏ chuỗi và độ dài sang `load_from_json` để deserialize và cập nhật `rule_set`.
}

// Parse chuỗi JSON cấu hình luật, nạp tối đa 32 rule vào `RuleSet`, bảo toàn trạng thái RAM cũ và đối chiếu cảnh báo thiết bị với `DriverRegistry`:
bool RuleEngine::load_from_json(const char* json, size_t length) {
    JsonDocument doc; // Khai báo `JsonDocument` để chứa cây JSON sau khi giải mã chuỗi `/rules_offline.json`.
    DeserializationError err = deserializeJson(doc, json, length); // Giải mã tối đa `length` byte JSON từ bộ đệm `json`; nếu cú pháp hỏng thì giữ nguyên luật cũ.
    // Nếu quá trình deserialize thất bại (`err` khác `Ok`), ghi log mã lỗi chi tiết và trả `false` để bảo toàn `rule_set` hiện hành:
    if (err) {
        Serial.printf("[RuleEngine] ❌ Lỗi parse rules_offline.json: %s — giữ rules cũ.\n", err.c_str()); // In thông điệp lỗi từ ArduinoJson (ví dụ `InvalidInput`, `NoMemory`).
        return false; // Thoát hàm sớm, không đụng chạm tới `rule_set` đang chạy.
    }

    std::vector<std::string> warnings; // Khai báo vector thu thập các cảnh báo không nghiêm trọng (như vượt 32 rule hoặc bỏ qua 1 rule sai schema).
    // Nạp mảng `"rules"` vào `rule_set`: parse từng rule qua `edge_rule::parse`, giữ nguyên hysteresis/cooldown nếu `rule_id` và điều kiện không đổi (`carry_state`), và `stable_sort` tăng dần theo `priority`:
    rule_set.load(doc.as<JsonObjectConst>(), warnings);
    // Duyệt qua toàn bộ cảnh báo thu được từ `rule_set.load` và in ra Serial để phục vụ kiểm tra cấu hình trên hiện trường:
    for (const std::string& warning : warnings) {
        Serial.printf("[RuleEngine] ⚠ %s\n", warning.c_str()); // In từng thông báo cảnh báo (ví dụ rule bị bỏ qua do thiếu trường hoặc vượt trần 32 rule).
    }
    Serial.printf("[RuleEngine] ✅ Đã nạp %u rule offline.\n", (unsigned int)rule_set.size()); // Báo tổng số rule hợp lệ đã sẵn sàng hoạt động trong `rule_set`.

    // Duyệt qua từng `EdgeRule` vừa nạp để kiểm tra chéo xem `action_device_id` và mọi `condition.device_id` đã được đăng ký trong `DriverRegistry` cục bộ hay chưa:
    for (const EdgeRule& rule : rule_set.rules()) {
        // Kiểm tra thiết bị nhận lệnh (`action_device_id`) có nằm trong `DriverRegistry` của Gateway này không (chú ý rule notify-only có `action_device_id` rỗng cũng sẽ đánh dấu để kiểm tra):
        bool missing = driver_registry.get_driver_by_id(String(rule.action_device_id.c_str())) == nullptr;
        // Duyệt tiếp toàn bộ các điều kiện (`EdgeCondition`) của rule để phát hiện cảm biến không có tại chỗ (thường là cảm biến phòng khác gửi qua UDP LAN):
        for (const EdgeCondition& condition : rule.conditions) {
            missing = missing || driver_registry.get_driver_by_id(String(condition.device_id.c_str())) == nullptr; // Nối logic `||`: chỉ cần bất kỳ `condition.device_id` nào vắng mặt tại chỗ thì `missing = true`.
        }
        // Nếu phát hiện có thiết bị chưa nằm trong `DriverRegistry` cục bộ (có thể do config thiết bị chưa về hoặc do luật liên phòng chờ gói `TEL` qua LAN):
        if (missing) {
            // Ghi log cảnh báo nhẹ (chỉ để thông tin, không loại bỏ rule vì luật liên phòng hợp lệ sẽ lấy giá trị từ UDP LAN vào `LatestValueStore`):
            Serial.printf("[RuleEngine] ⚠ Rule %s trỏ tới device chưa có trong config hiện tại.\n",
                          rule.rule_id.c_str()); // In `rule_id` tương ứng giúp phân biệt cấu hình thiếu hay cảm biến đặt ở Gateway hàng xóm.
        }
    }
    return true; // Trả `true` xác nhận tập luật mới đã được nạp thành công vào `rule_set`.
}
```

---

## 5. `rule_engine.cpp` — Đánh giá Telemetry Đa điều kiện, Hysteresis, Cooldown & Phân xử Ưu tiên

Nhóm hàm thứ hai tiếp nhận số đo cảm biến từ cả **cảm biến cục bộ** (`read_sensors_and_run_rules` trong `main.cpp`) lẫn **cảm biến phòng khác qua UDP LAN** (`on_lan_reading` -> `references_device` -> `process_reading`). Sau bước chuẩn hóa kiểu số thực giống `LanSensorBus::broadcast`, `process_telemetry` gọi `rule_set.process(...)` thực hiện trọn vẹn 4 cơ chế đồng bộ với Cloud `RuleEvaluatorServiceImpl` (Task B07):
1. **Quy đổi số & Lưu giá trị mới nhất (`LatestValueStore`)**: `metric_value::to_number` chuyển số thực và quy đổi chuỗi PIR `"DETECTED"`/`"CLEAR"` (không phân biệt hoa/thường) thành `1.0`/`0.0`, lưu vào `LatestValueStore` với TTL `300000 ms` (300 giây) để phục vụ đánh giá chéo giữa các cảm biến ở nhiều phòng khác nhau.
2. **Đánh giá đa điều kiện & Hysteresis riêng từng điều kiện (`step_multi` + `evaluate_condition`)**: Chỉ các rule chứa `(device_id, metric)` vừa đọc mới được đánh giá lại (`is_triggered_by`), nhưng khi đánh giá thì kết hợp phép `AND` trên **mọi điều kiện** của rule đó (dữ liệu thiếu hoặc quá hạn 300s khiến `present == false` -> điều kiện `false`). Mỗi điều kiện giữ `ConditionState` riêng và áp dụng hysteresis: với `GT`/`GTE`, lúc đang tắt phải vượt `threshold + h`, lúc đang bật giữ tới khi `< threshold - h`; với `LT`/`LTE` thì đối xứng (`< threshold - h` khi tắt, `<= threshold + h` khi bật); với `EQ`/`NEQ` hoặc `h <= 0` thì so sánh trực tiếp. Mọi thay đổi trạng thái ngưỡng của rule hoặc từng điều kiện của `device_id` sẽ bật cờ `threshold_changed = true` để `OfflineTelemetryFilter` ép ghi ngay mẫu telemetry xuống Flash.
3. **Kiểm tra cạnh lên & Cooldown 64-bit (`is_cooldown_elapsed`)**: Chỉ cạnh lên (`false -> true` của tổng AND toàn rule) mới có cơ hội bắn; nếu `now_ms - last_triggered_ms < cooldown_seconds * 1000` thì trả `COOLDOWN` và bỏ qua hoàn toàn (không bắn bù khi hết cooldown).
4. **Phân xử xung đột theo `priority` (`rule_arbitration::arbitrate`)**: Các rule cùng lên cạnh ở trạng thái `CANDIDATE` được sắp xếp ổn định theo `priority` nhỏ thắng trước (bằng nhau giữ thứ tự từ Backend); rule thắng chiếm quyền `(action_device_id + '\x1f' + command_key)`, gọi `commit_trigger` ghi nhận `last_triggered_ms` và trả `FIRED` (khi `edge_active == true`) hoặc `SHADOW_FIRED` (khi `edge_active == false`, tức còn kết nối MQTT — Cloud bắn, Edge chỉ cập nhật trạng thái/cooldown để không bắn trùng lúc rớt mạng); các rule trùng khóa lệnh trên cùng thiết bị bị đánh dấu `SUPERSEDED` (không bắn và không ghi cooldown).

```cpp
// ============================================================================
// CỤM 2: LỌC THIẾT BỊ LIÊN PHÒNG (`references_device`) & ĐÁNH GIÁ TELEMETRY (`process_reading`, `process_telemetry`)
// Nối số đo cục bộ và UDP LAN vào lõi `RuleSet::process` (LatestValueStore 300s, đa điều kiện AND, hysteresis từng điều kiện, cooldown 64-bit, phân xử ưu tiên) và điều phối kết quả `RuleDecision`.
// ============================================================================

// Được `on_lan_reading()` trong `main.cpp` gọi trước khi đẩy gói `TEL` từ mạng LAN vào `RuleEngine`: chỉ nhận nếu `device_id` có mặt trong điều kiện của ít nhất 1 rule đang nạp (spec R7):
bool RuleEngine::references_device(const String& device_id) const {
    std::string id(device_id.c_str()); // Chuyển `Arduino String` sang `std::string` một lần duy nhất trước vòng lặp để so sánh nhanh với `condition.device_id`.
    // Duyệt tuần tự tối đa 32 rule đang nạp trong `rule_set.rules()`:
    for (const EdgeRule& rule : rule_set.rules()) {
        // Duyệt từng điều kiện trong danh sách `rule.conditions` của rule hiện tại:
        for (const EdgeCondition& condition : rule.conditions) {
            if (condition.device_id == id) return true; // Tìm thấy thiết bị `id` xuất hiện trong ít nhất một điều kiện -> trả `true` ngay lập tức để nhận số đo từ LAN.
        }
    }
    return false; // Thiết bị này không được bất kỳ rule nào trên Gateway hiện tại tham chiếu -> trả `false` để `LanSensorBus` ghi nhận `rx_ignored`.
}

// Điểm vào xử lý một lần đọc cảm biến (từ driver cục bộ hoặc gói `TEL` qua LAN), chuẩn hóa raw JSON `serialized()` sang số thực rồi đẩy vào `process_telemetry`:
bool RuleEngine::process_reading(const String& device_id, JsonObject& telemetry, bool edge_active) {
    if (rule_set.size() == 0) return false; // Thoát sớm ngay lập tức nếu Gateway hiện chưa có bất kỳ rule offline nào, tiết kiệm thao tác serialize/deserialize JSON.
    // Driver cảm biến ghi số dạng `serialized("33.1")` (raw JSON) → phải serialize thành chuỗi rồi parse lại để `ArduinoJson` nhận diện đúng kiểu `double` (và giữ nguyên chuỗi `"DETECTED"`/`"CLEAR"` để `metric_value::to_number` quy đổi `1`/`0`):
    String raw; // Khai báo chuỗi tạm giữ bản serialize JSON của `telemetry`.
    serializeJson(telemetry, raw); // Chuyển toàn bộ `JsonObject& telemetry` (đang chứa giá trị raw literal) ra chuỗi JSON chuẩn.
    JsonDocument parsed; // Khai báo `JsonDocument` mới để chứa cây JSON sau khi phân tích lại các literal số thành kiểu số thực `double`.
    if (deserializeJson(parsed, raw)) return false; // Nếu lỗi parse JSON thì bỏ qua lần đánh giá này và trả `false` (không có thay đổi ngưỡng).
    // Đẩy `JsonObjectConst` đã chuẩn hóa kèm cờ `edge_active` (`!mqtt_handler.is_connected()`) và đồng hồ 64-bit `now_ms()` vào lõi `process_telemetry`; trả về `threshold_changed` cho `OfflineTelemetryFilter`:
    return process_telemetry(device_id, parsed.as<JsonObjectConst>(), edge_active, now_ms());
}

// Gọi lõi `RuleSet::process` để cập nhật `LatestValueStore`, đánh giá đa điều kiện/hysteresis/cooldown/phân xử, rồi xử lý từng `RuleDecision` trả về:
bool RuleEngine::process_telemetry(const String& device_id, JsonObjectConst telemetry, bool edge_active,
                                   uint64_t now) { // Nhận `telemetry` đã chuẩn hóa kiểu số, trạng thái mất MQTT `edge_active` và mốc thời gian 64-bit `now` (ms).
    bool threshold_changed = false; // Cờ đầu ra cho biết có điều kiện thuộc `device_id` hoặc trạng thái tổng của rule nào vừa lật ngưỡng trong lượt đánh giá này hay không.
    // Gọi `rule_set.process`: (1) đưa metric số và PIR `DETECTED`/`CLEAR` -> `1`/`0` vào `LatestValueStore` (TTL 300s), (2) chạy `step_multi` với hysteresis từng điều kiện & cooldown, (3) chạy `rule_arbitration::arbitrate` chọn rule `priority` nhỏ nhất cho mỗi cặp `(action_device_id, command_key)`:
    std::vector<RuleDecision> decisions =
        rule_set.process(device_id.c_str(), telemetry, edge_active, now, &threshold_changed); // Truyền địa chỉ `&threshold_changed` để nhận biết sự kiện vượt ngưỡng hoặc hồi về ngưỡng cho `OfflineTelemetryFilter`.
    // Duyệt qua danh sách quyết định cuối cùng mà `rule_set.process` đã phân xử trong lượt đọc cảm biến này:
    for (const RuleDecision& decision : decisions) {
        const EdgeRule& rule = rule_set.rules()[decision.rule_index]; // Truy xuất tham chiếu hằng tới `EdgeRule` tương ứng trong `rule_set.rules()` theo chỉ số `rule_index`.
        // Xử lý theo 4 loại kết quả quyết định có thể xảy ra đối với một rule vừa xét cạnh lên:
        switch (decision.kind) {
            case DecisionKind::FIRED: // Trường hợp 1: Rule lên cạnh + hết cooldown + thắng phân xử xung đột + Gateway đang ngoại tuyến (`edge_active == true`):
                fire(rule, now); // Gọi `fire(rule, now)` thực thi lệnh JSON xuống driver phần cứng và kích hoạt callback ghi `OfflineQueue`/`AlertQueue`.
                break; // Kết thúc nhánh `FIRED` để chuyển sang quyết định tiếp theo (nếu có nhiều rule cùng thắng trên các khóa lệnh khác nhau).
            case DecisionKind::SHADOW_FIRED: // Trường hợp 2: Rule lên cạnh + hết cooldown + thắng phân xử nhưng MQTT đang ONLINE (`edge_active == false` - chế độ STANDBY):
                // Không bắn lệnh xuống phần cứng (nhường Cloud bắn), nhưng `rule_set.process` đã gọi `commit_trigger` cập nhật trạng thái/cooldown trong RAM để khi mất mạng đột ngột Edge không bắn lặp lại:
                Serial.printf("[RuleEngine] Rule %s: cạnh lên khi ONLINE → Cloud bắn, Edge chỉ ghi nhận.\n",
                              rule.rule_id.c_str()); // In thông báo trạng thái STANDBY giúp theo dõi sự đồng bộ trạng thái giữa Cloud và Edge.
                break; // Thoát nhánh `SHADOW_FIRED` mà không gọi `fire(...)`.
            case DecisionKind::COOLDOWN: // Trường hợp 3: Rule lên cạnh nhưng khoảng thời gian từ `last_triggered_ms` tới `now` chưa đủ `cooldown_seconds * 1000`:
                // Bỏ qua hoàn toàn lần kích hoạt này (không xếp hàng bắn bù khi hết cooldown, khớp 100% hành vi Cloud `RuleEvaluatorServiceImpl`):
                Serial.printf("[RuleEngine] Rule %s: cạnh lên trong cooldown %lds → bỏ qua.\n",
                              rule.rule_id.c_str(), (long)rule.cooldown_seconds); // In `rule_id` và thời gian nghỉ cooldown (giây) để giải thích lý do rule không bắn.
                break; // Thoát nhánh `COOLDOWN`: giữ nguyên trạng thái đã lên ngưỡng trong `RuleState` để không bắn lặp lại cho tới khi cảm biến hạ xuống rồi lên lại sau cooldown.
            case DecisionKind::SUPERSEDED: // Trường hợp 4: Rule lên cạnh + hết cooldown nhưng đụng cùng `command_key` trên cùng `action_device_id` với một rule khác có `priority` nhỏ hơn (ưu tiên cao hơn):
                // Rule thua phân xử không gửi lệnh xuống driver và cũng không bị ghi nhận cooldown (`commit_trigger` không được gọi cho rule thua):
                Serial.printf("[RuleEngine] RULE_CONFLICT_SUPERSEDED: rule %s bị chặn bởi rule %s (device %s, key %s).\n",
                              rule.rule_id.c_str(), rule_set.rules()[decision.winner_rule_index].rule_id.c_str(), // In cặp `rule_id` bị chặn và `rule_id` của rule thắng phân xử.
                              rule.action_device_id.c_str(), decision.conflict_key.c_str()); // In mã thiết bị hành động và khóa lệnh (`command_key`) gây xung đột để kiểm tra lại cấu hình ưu tiên.
                break; // Thoát nhánh `SUPERSEDED`: rule thua cuộc không điều khiển phần cứng và cũng không kích hoạt thời gian nghỉ cooldown.
        }
    }
    return threshold_changed; // Trả về `true` nếu có bất kỳ điều kiện/rule nào vừa chuyển trạng thái ngưỡng để `main.cpp` ép lưu mẫu telemetry xuống Flash.
}
```

---

## 6. `rule_engine.cpp` — Thực thi Lệnh Ngoại tuyến (`fire`) & Kích hoạt Cảnh báo Edge

Hàm `fire()` là chặng cuối cùng khi một rule ở trạng thái `DecisionKind::FIRED` được phép kích hoạt lúc mất mạng. Hàm giải quyết hai kịch bản: (a) **rule chỉ gửi cảnh báo** (`action_device_id` rỗng) thì bỏ qua `DriverRegistry` và đẩy thẳng `RuleFireEvent` vào `fire_callback` để `AlertQueue` lưu cảnh báo chờ đồng bộ lên Cloud khi có mạng lại; (b) **rule điều khiển thiết bị chấp hành** (`action_device_id` khác rỗng) thì gọi `driver_registry.execute_command(...)` điều khiển trực tiếp Relay/Buzzer/Servo tại chỗ, không retry nếu thất bại (giống ngữ nghĩa của Cloud), rồi gọi `fire_callback` (`on_edge_rule_fired` trong `main.cpp`) để vừa đẩy cảnh báo vào `AlertQueue` (nếu `notify_enabled`) vừa ghi `ActionLog` ngoại tuyến vào `OfflineQueue` (Task E03).

```cpp
// ============================================================================
// CỤM 3: THỰC THI LỆNH NGOẠI TUYẾN (`fire`) & KÍCH HOẠT CALLBACK CẢNH BÁO / HÀNG ĐỢI E03
// Thực thi `command_json` qua `DriverRegistry` (hoặc đi thẳng nhánh chỉ cảnh báo khi `action_device_id` rỗng) rồi báo cho `on_edge_rule_fired` ghi `AlertQueue` và `OfflineQueue`.
// ============================================================================

// Thực thi hành động của `rule` vừa thắng phân xử ở chế độ Edge (`edge_active == true`) tại thời điểm `now` (ms):
void RuleEngine::fire(const EdgeRule& rule, uint64_t now) {
    JsonDocument command_doc; // Khai báo `JsonDocument` để giải mã chuỗi lệnh JSON (ví dụ `{"power":"ON"}`) của rule.
    deserializeJson(command_doc, rule.command_json); // Parse `rule.command_json` thành đối tượng JSON truyền cho `DriverRegistry::execute_command`.
    String action_device_id(rule.action_device_id.c_str()); // Chuyển `action_device_id` sang `Arduino String` phục vụ kiểm tra rỗng, gọi driver và đóng gói `RuleFireEvent`.
    String command_json(rule.command_json.c_str()); // Chuyển `command_json` sang `Arduino String` để ghi log Serial và lưu vào `OfflineQueue` qua `RuleFireEvent`.
    // Nhánh đặc biệt cho rule chỉ thông báo cảnh báo (không gắn thiết bị chấp hành nên `action_device_id` rỗng):
    if (action_device_id.isEmpty()) {
        // Nếu `main.cpp` đã đăng ký `fire_callback` (`on_edge_rule_fired`), phát sự kiện với `executed = false` để `alert_queue.push(...)` ghi nhận cảnh báo khi `notify_enabled == true`, còn `OfflineQueue` sẽ tự bỏ qua khi thấy `device_id` rỗng:
        if (fire_callback) {
            fire_callback(RuleFireEvent{String(rule.rule_id.c_str()), action_device_id, command_json, false, // Khởi tạo `RuleFireEvent` với `executed = false` vì không có thiết bị phần cứng nào được điều khiển.
                                        now, rule.notify_enabled}); // Đính kèm dấu thời gian 64-bit `now` và cờ bật thông báo `notify_enabled` của rule.
        }
        return; // Thoát hàm sớm, không gọi `driver_registry.execute_command` cho một `device_id` rỗng.
    }
    // Nhánh điều khiển thiết bị chấp hành tại chỗ: gọi `DriverRegistry::execute_command` phát lệnh xuống driver Relay / Buzzer / Servo tương ứng với `action_device_id`:
    bool ok = driver_registry.execute_command(action_device_id, command_doc.as<JsonObjectConst>());

    // Ghi log kết quả thực thi phần cứng ra Serial Monitor:
    if (ok) {
        // Xác nhận lệnh đã được driver phần cứng tiếp nhận và thi hành thành công tại chỗ:
        Serial.printf("[RuleEngine] ⚡ Rule %s triggered → %s %s\n",
                      rule.rule_id.c_str(), action_device_id.c_str(), command_json.c_str()); // In mã rule, mã thiết bị nhận lệnh và chuỗi JSON lệnh vừa kích hoạt.
    } else { // Nhánh `else`: `driver_registry.execute_command` trả `false` (thiết bị chưa đăng ký trong `DriverRegistry` hoặc định dạng lệnh sai với driver).
        // Giống hành vi trên Cloud: nếu driver không tìm thấy thiết bị hoặc từ chối lệnh thì vẫn tính rule là đã bắn (state và `last_triggered_ms` đã được `commit_trigger` lưu từ trước), tuyệt đối không retry lặp:
        Serial.printf("[RuleEngine] ❌ Rule %s: device %s không nhận lệnh %s.\n",
                      rule.rule_id.c_str(), action_device_id.c_str(), command_json.c_str()); // Ghi log lỗi thực thi để kỹ thuật viên kiểm tra cấu hình driver hoặc khóa lệnh.
    }

    // Nếu đã gắn `fire_callback` (`on_edge_rule_fired` trong `main.cpp`), chuyển tiếp `RuleFireEvent` để (1) đẩy cảnh báo Edge vào `AlertQueue` nếu `notify_enabled` và (2) ghi nhật ký hành động vào `OfflineQueue` (Task E03) chờ đồng bộ khi có mạng lại:
    if (fire_callback) {
        RuleFireEvent event{String(rule.rule_id.c_str()), action_device_id, command_json, ok, now, rule.notify_enabled}; // Đóng gói đầy đủ kết quả thực thi `ok`, thời điểm `now` và cờ `notify_enabled` thành `RuleFireEvent`.
        fire_callback(event); // Gọi đồng bộ callback `on_edge_rule_fired(event)` để lưu sự kiện vào bộ nhớ đệm/Flash trước khi kết thúc lượt xử lý rule.
    }
}
```
