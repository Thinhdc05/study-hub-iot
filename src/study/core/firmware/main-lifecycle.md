# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — main.cpp

`firmware/src/main.cpp` là **nhạc trưởng vòng đời (Lifecycle Orchestrator)** của toàn bộ firmware ESP32 Gateway trên nền tảng UPJ Grad IoT, kết nối đồng bộ 13 phân hệ cốt lõi gồm `ConfigManager`, `ProvisionManager`, `DriverRegistry`, `MqttHandler`, `RuleEngine`, `OfflineQueue`, `OfflineTelemetryFilter`, `AlertQueue`, `BulkSyncEngine`, `LanSensorBus`, `LanServer`, `MdnsManager` và `OtaClient` xuyên suốt 3 trạng thái vận hành liên tục: **Online** (kết nối đầy đủ Wi-Fi Router + MQTT Broker với Cloud), **Offline L1 (LAN-only)** (mất Internet/MQTT nhưng Router LAN vẫn hoạt động — `RuleEngine` tự chạy luật tại biên, `LanSensorBus` vẫn trao đổi số đo liên phòng qua UDP multicast/broadcast, và `LanServer` + `MdnsManager` phục vụ điều khiển tại chỗ qua IP LAN hoặc tên miền `.local`), và **Offline L2 (Full Offline / SoftAP Rescue)** (mất hẳn Router Wi-Fi — ESP32 tự phát điểm truy cập cứu hộ cố định tại `192.168.4.1` để chủ nhà truy cập Portal cấp cứu, trong khi `OfflineQueue`, `OfflineTelemetryFilter` và `AlertQueue` ghi bền bỉ sự kiện xuống Flash `LittleFS` chờ `BulkSyncEngine` đồng bộ lại theo lô ngay khi MQTT phục hồi).

---

## 1. Khai báo thư viện, hằng số Fallback & khởi tạo toàn cục các phân hệ

Phần mở đầu của `main.cpp` thiết lập các phụ thuộc phần cứng/mạng và **định vị toàn bộ các đối tượng dịch vụ ở vùng nhớ tĩnh (static global allocation)** thay vì cấp phát động bằng `new` trong heap. Trên vi điều khiển ESP32 không có MMU, việc cấp phát tĩnh toàn bộ từ lúc biên dịch giúp triệt tiêu nguy cơ phân mảnh heap (`heap fragmentation`) sau hàng tuần chạy liên tục, đồng thời định nghĩa rõ ràng đồ thị phụ thuộc (`dependency graph`) thông qua truyền tham chiếu lúc khởi tạo (`driver_registry` → `config_manager` / `lan_server` / `rule_engine` / `mqtt_handler`).

```cpp
// ============================================================================
// CỤM INCLUDE & TÀI LIỆU ĐẦU TỆP: Khai báo hợp đồng kiến trúc & toàn bộ các module của Gateway
// Móc nối: Liên kết chéo giữa tầng cấu hình (E01), luật biên (E02), hàng đợi ngoại tuyến (E03),
// đồng bộ bù (E04), cổng cứu hộ LAN/SoftAP (E05), cập nhật OTA (E06) và UDP liên phòng (B08 V4).
// ============================================================================
/**
 * @file main.cpp
 * @brief Entry point firmware ESP32 Gateway — Task E01, E02, E03, E05, E06
 *
 * Luồng hoạt động chính:
 * 1. setup(): Nạp LittleFS (config & rules) → Khởi tạo OfflineQueue (E03) → LanServer (E05)
 *             → Kết nối WiFi (Nếu rớt -> Bật SoftAP cứu hộ L2 tại 192.168.4.1) → Kết nối MQTT
 * 2. loop(): Duy trì LanServer (cả LAN & SoftAP) → Duy trì MQTT → Tự phục hồi WiFi → Đọc cảm biến định kỳ
 *
 * Hợp đồng kỹ thuật: docs/04-contract.md, docs/mqtt-topic.md
 */

#include <Arduino.h> // Nhập lõi Arduino-ESP32 cung cấp `setup()`, `loop()`, `millis()`, `delay()`, `Serial`, `String` và kiểu dữ liệu chuẩn trên FreeRTOS task chính.
#include <WiFi.h> // Nhập thư viện WiFi của ESP32 hỗ trợ đồng thời chế độ Station (`WIFI_STA`), SoftAP (`WIFI_AP_STA`), đọc MAC phần cứng và cấu hình IP tĩnh cho AP cứu hộ.

#include "config/config_manager.h" // Nhập `ConfigManager` (Task E01): nạp/lưu `/config.json` & `/rules_offline.json` trên LittleFS, giữ `config_version`, `rules_version`, `rescue_pin`, `space_name`, `lan_key`.
#include "config/provision_manager.h" // Nhập `ProvisionManager`: đọc phân vùng nạp cấu hình qua Web Serial (`prov`) + NVS và thực hiện kích hoạt `activation_token` lấy `mqtt_code` từ Backend.
#include "drivers/driver_registry.h" // Nhập `DriverRegistry`: kho lưu trữ danh sách driver cảm biến (`get_sensors()`) và thiết bị chấp hành (`get_driver_by_id()`) đã đăng ký từ config.
#include "lan_control/lan_server.h" // Nhập `LanServer` (Task E05): máy chủ HTTP cổng 80 phục vụ Web Portal cứu hộ (PROGMEM) và các API `/local/ping`, `/local/status`, `/local/command`.
#include "lan_control/mdns_manager.h" // Nhập `MdnsManager` (Task E05): quảng bá tên miền nội bộ `esp32-<mac>.local` qua mDNS khi Gateway đang kết nối Router LAN.
#include "mqtt/mqtt_handler.h" // Nhập `MqttHandler`: đóng gói PubSubClient kết nối Broker, publish telemetry/status, nhận lệnh điều khiển, cấu hình động và `SYNC_ACK` từ Cloud.
#include "rule_engine/rule_engine.h" // Nhập `RuleEngine` (Task E02): bộ máy suy luận luật tự động chạy trực tiếp tại biên (Edge) khi mất Cloud.
#include "ota/ota_client.h" // Nhập `OtaClient` (Task E06): trình tải và ghi phân vùng flash cập nhật firmware từ xa (Over-The-Air).
#include "offline/offline_queue.h" // Nhập `offline_queue::OfflineQueue` (Task E03): hàng đợi vòng/JSONL trên LittleFS lưu trữ telemetry và action khi mất mạng.
#include "offline/offline_telemetry_filter.h" // Nhập `OfflineTelemetryFilter` (Task E03): bộ lọc Deadband + Heartbeat 5 phút chống ghi tràn Flash LittleFS khi giá trị cảm biến đứng yên.
#include "offline/alert_queue.h" // Nhập `AlertQueue`: hàng đợi lưu các cảnh báo khẩn cấp (`notify_enabled`) phát sinh từ Edge Rule khi mất MQTT để gửi bù + đợi ACK.
#include "lan_control/lan_action_logger.h" // Nhập `QueueLanActionLogger`: bộ chuyển tiếp ghi nhận mọi lệnh điều khiển từ LAN Portal (`POST /local/command`) vào `OfflineQueue`.
#include "sync/bulk_sync_arduino.h" // Nhập `ArduinoSyncIo` và `bulk_sync::BulkSyncEngine` (Task E04): máy trạng thái đẩy dữ liệu offline theo từng chunk <= 100 dòng chờ ACK.
#include "lan/lan_sensor_bus.h" // Nhập `LanSensorBus` (Task B08 V4): kênh UDP mạng LAN có ký HMAC bằng `lanKey` để phát/nhận số đo cảm biến liên phòng giữa các Gateway.

// ============================================================================
// CỤM 1: HẰNG SỐ FALLBACK (WIFI, MQTT, CLAIM) & CẤU HÌNH IP TĨNH SOFTAP L2
// Móc nối: Chỉ dùng làm giá trị dự phòng khi `ProvisionManager` chưa được nạp qua Web Serial / NVS;
// bộ ba `AP_IP_FIXED` khóa cứng cổng cứu hộ Offline L2 ở `192.168.4.1` cho điện thoại Android/iOS.
// ============================================================================

// ================================================================
// CẤU HÌNH — Thay đổi theo môi trường thực tế của bạn
// ================================================================

// WiFi
const char* WIFI_SSID     = "WIFI"; // Tên Wi-Fi fallback mặc định biên dịch sẵn trong firmware; sẽ bị ghi đè nếu `ProvisionManager` có SSID trong NVS/Web Serial.
const char* WIFI_PASSWORD = "PASSWORD"; // Mật khẩu Wi-Fi fallback tương ứng khi người dùng nạp firmware thủ công để dev/test trước khi provision.

// MQTT Broker
const char*    MQTT_HOST = "192.168.1.100";  // VD: "192.168.1.100" hoặc domain // Địa chỉ Broker MQTT fallback nếu `provision_manager.get_mqtt_host()` rỗng hoặc trả về `localhost`/`127.0.0.1`.
const uint16_t MQTT_PORT = 1883;                    // 1883 (dev), 8883 (production TLS) // Cổng TCP MQTT fallback (1883 cho dev nội bộ, 8883 cho môi trường production TLS).

// Controller identity — được cấp khi claim qua POST /api/v1/controllers/claim
const char* MQTT_CODE = "YOUR_MQTT_CODE";  // Mật khẩu MQTT cấp 1 lần khi claim // Giá trị giữ chỗ (placeholder) cho mã bí mật MQTT dùng khi chưa activate qua Backend.

// ================================================================
// CẤU HÌNH SOFTAP CỐ ĐỊNH (IP 192.168.4.1)
// ================================================================
static const IPAddress AP_IP_FIXED(192, 168, 4, 1); // Địa chỉ IP tĩnh cấp cho chính giao diện SoftAP của ESP32 khi rơi xuống Offline L2 (`http://192.168.4.1`).
static const IPAddress AP_GATEWAY(192, 168, 4, 1); // Địa chỉ Default Gateway cấp qua DHCP của SoftAP trùng với IP ESP32 để hệ điều hành điện thoại định tuyến nội bộ đúng.
static const IPAddress AP_SUBNET(255, 255, 255, 0); // Mặt nạ mạng `/24` giới hạn dải IP SoftAP trong `192.168.4.x`, tránh xung đột định tuyến và giúp Android/iOS hoàn tất DHCP nhanh.

// ============================================================================
// CỤM 2: KHỞI TẠO TĨNH TOÀN BỘ CÁC PHÂN HỆ & TIÊM PHỤ THUỘC (DEPENDENCY INJECTION)
// Móc nối: Thứ tự khai báo ở đây quyết định thứ tự gọi constructor C++ trước `setup()`.
// `driver_registry` phải đứng trước `config_manager`, `mqtt_handler`, `lan_server` và `rule_engine`
// vì các lớp này giữ tham chiếu `DriverRegistry&` suốt vòng đời thiết bị.
// ============================================================================

// ================================================================
// KHỞI TẠO CÁC THÀNH PHẦN
// ================================================================

WiFiClient     wifi_client; // Đối tượng TCP socket nền của ESP32 dùng làm tầng vận chuyển cho `MqttHandler` (PubSubClient).
DriverRegistry driver_registry; // Kho trung tâm quản lý toàn bộ driver phần cứng (cảm biến & relay/actuator) được khởi tạo đầu tiên để tiêm vào các lớp khác.
ConfigManager  config_manager(driver_registry); // Quản lý cấu hình thiết bị & luật ngoại tuyến trên LittleFS; tự động cập nhật `driver_registry` khi có config mới.
ProvisionManager provision_manager; // Quản lý thông tin Wi-Fi, MQTT host/port/code và `activation_token` lưu bền vững trong NVS/phân vùng `prov`.
OtaClient      ota_client; // Thành phần tải & flash firmware OTA; được khai báo trước `mqtt_handler` để truyền con trỏ `&ota_client` vào MQTT.
MqttHandler    mqtt_handler(wifi_client, config_manager, driver_registry, &ota_client); // Trình xử lý MQTT kết nối Broker, nhận config/command/OTA trigger và trả `SYNC_ACK`.
MdnsManager    mdns_manager; // Quản lý dịch vụ mDNS (`esp32-<mac>.local`) giúp trình duyệt/app tìm Gateway trong LAN không cần nhớ IP động DHCP.
LanServer      lan_server(driver_registry); // Máy chủ Web Cứu hộ cổng 80 phục vụ cả trong mạng LAN (Offline L1) lẫn SoftAP (Offline L2).

// Chu kỳ đọc telemetry mặc định (ms) — được config ghi đè nếu có
unsigned long telemetry_interval_ms = 5000; // Chu kỳ lấy mẫu cảm biến mặc định là 5000 ms (5 giây/lần), cân bằng giữa độ phản hồi của Edge Rule và tải CPU/mạng.
unsigned long last_telemetry_time   = 0; // Mốc `millis()` của lần đọc cảm biến gần nhất để bộ đếm không chặn (non-blocking) trong `loop()` so sánh độ trôi thời gian.

// Trạng thái kết nối WiFi
bool wifi_connected = false; // Cờ trạng thái toàn cục theo dõi ESP32 đang nối thành công vào Router (`true` -> Online/Offline L1) hay đang chạy SoftAP cứu hộ (`false` -> Offline L2).

// [Task E02] Edge Rule Engine — chạy rule offline khi mất kết nối Cloud
RuleEngine rule_engine(driver_registry); // Bộ suy luận luật tự động ngoại tuyến; nhận `driver_registry` để trực tiếp gọi lệnh điều khiển actuator khi điều kiện thỏa mãn.

// [Task E03] Hàng đợi Ngoại tuyến — lưu trữ telemetry & action khi mất mạng
offline_queue::OfflineQueue offline_queue_mgr; // Hàng đợi lưu xuống Flash (`/offline_queue.jsonl`) mọi bản ghi telemetry đã qua lọc và action phát sinh khi offline.
offline_queue::OfflineTelemetryFilter offline_telemetry_filter; // Bộ lọc Deadband + Heartbeat 5 phút chống mài mòn Flash LittleFS khi thông số môi trường ít biến động.
AlertQueue alert_queue; // Hàng đợi lưu các cảnh báo đẩy có `notify_enabled = true` phát sinh từ Edge Rule trong lúc mất kết nối MQTT.

// [Task E04] Bulk Sync: khi MQTT online lại, gửi hàng đợi offline lên Cloud theo chunk <= 100 dòng, chờ ACK rồi xoá
ArduinoSyncIo sync_io(offline_queue_mgr, mqtt_handler); // Lớp cầu nối I/O gắn `OfflineQueue` (nguồn đọc/xóa) với `MqttHandler` (kênh publish lên Broker) cho `BulkSyncEngine`.
bulk_sync::BulkSyncEngine bulk_sync_engine(sync_io); // Máy trạng thái đồng bộ bù theo lô `<= 100` dòng mỗi chunk, chỉ cắt đầu hàng đợi khi nhận được `SYNC_ACK` từ Backend.
bool mqtt_was_connected = false; // Cờ nhớ trạng thái MQTT của vòng `loop()` trước đó nhằm phát hiện chính xác cạnh chuyển tiếp `offline -> online` và `online -> offline`.

// [B08 V4] Kênh UDP LAN: gửi số đo cảm biến cho Gateway khác, nhận số đo cho rule liên phòng
LanSensorBus lan_bus; // Kênh truyền thông UDP nội mạng LAN dùng chung giữa các Gateway trong cùng nhà để kích hoạt rule liên phòng không phụ thuộc Cloud.
```

---

## 2. Nhóm hàm phụ trợ mạng: định danh MAC, phát SoftAP cứu hộ L2 & kết nối Wi-Fi STA không khóa cứng

Ba hàm tiện ích mạng này giải quyết bài toán **khả năng sống sót khi khởi động và mất mạng (Offline Survival)**:
- `get_mac_no_colons()` chuẩn hóa địa chỉ MAC phần cứng thành đúng chuỗi 12 ký tự hex chữ thường theo hợp đồng `docs/mqtt-topic.md` (dùng làm `client_id` MQTT, hostname `upj-<mac>`, mDNS và tên Wi-Fi cứu hộ).
- `start_softap_rescue()` chuyển radio sang chế độ lai `WIFI_AP_STA` và cấu hình tường minh IP/Gateway/Subnet `192.168.4.1` trước khi phát SSID `UPJ-Gateway-<6_ký_tự_cuối>` để điện thoại Android/iOS không bị treo ở bước `Obtaining IP Address...`, đồng thời vẫn giữ bộ thu STA sẵn sàng cho `loop()` thử nối lại router sau này.
- `connect_wifi()` giới hạn thời gian chờ bằng `timeout_ms` (15 giây lúc boot) thay vì `while (WiFi.status() != WL_CONNECTED)` vô hạn, đảm bảo mạch vẫn vào được `setup()` nhánh SoftAP và chạy Edge Rule ngay cả khi Router mất điện hoặc sai mật khẩu.

```cpp
// ============================================================================
// CỤM 3: CÁC HÀM PHỤ TRỢ MẠNG — CHUẨN HÓA MAC, KHỞI CHẠY SOFTAP L2 & KẾT NỐI WI-FI CÓ TIMEOUT
// Móc nối: Được gọi từ cả `setup()` (lúc boot) và `loop()` (khi rớt mạng chuyển sang L2 hoặc phục hồi về L1).
// ============================================================================

// ================================================================
// HÀM PHỤ TRỢ
// ================================================================

/**
 * @brief Lấy MAC address 12 ký tự hex không dấu hai chấm (chuẩn mqtt-topic.md Mục 1.1).
 */
// Định nghĩa hàm chuẩn hóa địa chỉ MAC Wi-Fi phần cứng của ESP32 thành chuỗi 12 ký tự hex viết thường:
String get_mac_no_colons() {
    String mac = WiFi.macAddress();   // "AA:BB:CC:DD:EE:FF" // Đọc chuỗi MAC gốc từ chip Wi-Fi ESP32 theo định dạng có dấu hai chấm chữ hoa.
    mac.replace(":", "");             // "AABBCCDDEEFF" // Xóa toàn bộ 5 dấu `:` phân tách để thu về chuỗi liền 12 ký tự hex.
    mac.toLowerCase();                // "aabbccddeeff" // Đưa về chữ thường đồng bộ tuyệt đối với topic MQTT (`devices/<mac>/...`), mDNS và backend ID.
    return mac; // Trả về chuỗi MAC chuẩn hóa dùng chung cho hostname, mDNS, SoftAP SSID và định danh MQTT.
}

/**
 * @brief Khởi động Wi-Fi SoftAP cứu hộ nội bộ với IP tĩnh cố định 192.168.4.1.
 * Cấu hình tường minh IP, Gateway và Subnet để điện thoại Android/iOS không bị treo DHCP.
 */
// Định nghĩa hàm bật điểm phát Wi-Fi cứu hộ Offline L2 nhận chuỗi `mac_addr` 12 ký tự để sinh SSID duy nhất:
bool start_softap_rescue(const String& mac_addr) {
    String ap_ssid = "UPJ-Gateway-" + mac_addr.substring(6); // Ghép tiền tố `UPJ-Gateway-` với 6 ký tự cuối của MAC để phân biệt từng phòng/Gateway nếu có nhiều mạch cùng mất Router.
    WiFi.mode(WIFI_AP_STA); // Bắt buộc dùng chế độ kép AP+STA thay vì chỉ `WIFI_AP`: vừa phát SoftAP cho điện thoại kết nối, vừa giữ giao diện STA để `loop()` thăm dò Router mỗi 30 giây.
    WiFi.softAPConfig(AP_IP_FIXED, AP_GATEWAY, AP_SUBNET); // Ép cứng IP/Gateway `192.168.4.1` và subnet `255.255.255.0` trước khi `softAP()` chạy, ngăn lỗi cấp DHCP chậm/treo trên Android/iOS.
    bool ok = WiFi.softAP(ap_ssid.c_str(), "upj12345"); // Bật phát sóng AP cứu hộ với mật khẩu chuẩn nội bộ `"upj12345"` (tối thiểu 8 ký tự theo chuẩn WPA2).
    IPAddress ap_ip = WiFi.softAPIP(); // Đọc lại địa chỉ IP thực tế đang gán cho giao diện SoftAP để in log kiểm chứng.

    Serial.printf("[SoftAP] %s Wi-Fi cứu hộ: '%s' (Pass: upj12345)\n",
                  ok ? "✅ Đã phát" : "⚠ Lỗi phát", ap_ssid.c_str()); // In thông báo trạng thái phát SoftAP và tên SSID ra Serial Monitor.
    Serial.printf("[SoftAP] ✅ Truy cập giao diện cứu hộ tại: http://%s\n", ap_ip.toString().c_str()); // In đường dẫn `http://192.168.4.1` để kỹ thuật viên hoặc người dùng mở Portal cứu hộ.
    return ok; // Trả về kết quả bật SoftAP (`true` nếu khởi tạo thành công).
}

/**
 * @brief Kết nối WiFi với timeout.
 * Finding #8: Không block vô hạn — nếu mất WiFi, firmware vẫn phải khởi động
 * để chạy Edge Rule Engine (E02) và LAN Control (E05) sau này.
 *
 * @param timeout_ms Thời gian chờ tối đa (mặc định 15 giây).
 * @return true nếu kết nối thành công, false nếu timeout.
 */
// Định nghĩa hàm kết nối Wi-Fi Station có giới hạn thời gian `timeout_ms` để không làm treo boot khi mất Router:
bool connect_wifi(const String& ssid = WIFI_SSID, const String& password = WIFI_PASSWORD, unsigned long timeout_ms = 15000) {
    Serial.printf("\n[WiFi] Đang kết nối tới SSID: %s (timeout %lu ms)...", ssid.c_str(), timeout_ms); // Log tên Wi-Fi đích và ngưỡng timeout đang thử kết nối.
    WiFi.mode(WIFI_STA); // Đặt Wi-Fi về chế độ Station thuần túy khi khởi động kết nối Router (tiết kiệm điện và tránh nhiễu kênh AP khi chưa cần cứu hộ).
    WiFi.setHostname(("upj-" + get_mac_no_colons()).c_str()); // Đặt DHCP hostname dạng `upj-<mac>` giúp router nhà hiển thị định danh thiết bị rõ ràng trong bảng DHCP.
    WiFi.begin(ssid.c_str(), password.c_str()); // Khởi phát tiến trình bắt tay kết nối Wi-Fi bất đồng bộ với Router ở tầng ESP-IDF Wi-Fi task.

    unsigned long start = millis(); // Ghi nhận mốc thời gian bắt đầu chờ kết nối để tính thời gian trôi qua an toàn theo hàm trừ `millis() - start`.
    while (WiFi.status() != WL_CONNECTED) { // Lặp kiểm tra cho tới khi ngăn xếp TCP/IP nhận đủ IP từ DHCP của Router (`WL_CONNECTED`).
        if (millis() - start >= timeout_ms) { // Nếu thời gian chờ đã vượt quá `timeout_ms` (mặc định 15.000 ms) thì thoát ngay thay vì treo vĩnh viễn:
            Serial.println("\n[WiFi] ⚠ Timeout! Không kết nối được WiFi."); // Cảnh báo timeout kết nối Wi-Fi trên cổng debug Serial.
            Serial.println("[WiFi] Firmware sẽ kích hoạt chế độ SoftAP Cứu hộ nội bộ (Offline L2)."); // Thông báo chuyển hướng sang nhánh SoftAP L2 trong `setup()`.
            return false; // Trả về `false` để `setup()` kích hoạt SoftAP cứu hộ và vẫn cho phép mạch vào `loop()` chạy Edge Rule.
        }
        delay(500); // Nghỉ 500 ms mỗi vòng thăm dò (nhường CPU cho FreeRTOS Wi-Fi/TCP tasks chạy nền, tránh Watchdog Timer reset).
        Serial.print("."); // In dấu chấm tiến trình giúp người theo dõi Serial biết thiết bị vẫn đang thử bắt tay Wi-Fi.
    }

    Serial.printf("\n[WiFi] ✅ Đã kết nối! IP: %s, MAC: %s\n",
                  WiFi.localIP().toString().c_str(),
                  WiFi.macAddress().c_str()); // In địa chỉ IP LAN được DHCP cấp cùng địa chỉ MAC ngay khi kết nối thành công.
    return true; // Trả về `true` để `setup()` chuyển sang khởi động mDNS, `LanServer` chế độ `"LAN"`, `LanSensorBus` và kết nối MQTT.
}
```

---

## 3. Luồng cảm biến, lọc Flash ngoại tuyến, suy luận luật biên & kênh UDP liên phòng (`LanSensorBus`)

Cụm hàm này là **đường ống dữ liệu cốt lõi (Data & Control Pipeline)** của Gateway:
1. **`read_sensors_and_run_rules()`** chạy mỗi `5` giây dù mạng đang Online, Offline L1 hay Offline L2:
   - Mọi số đo cảm biến đọc từ `DriverRegistry` đều đi qua `rule_engine.process_reading(..., !online)` — nghĩa là khi `online == true`, `RuleEngine` chỉ ở trạng thái **STANDBY** (cập nhật trạng thái nội bộ/Edge, nhường quyền bắn lệnh cho Cloud theo hợp đồng `docs/04-contract.md` Mục 3.3); chỉ khi `!online`, `RuleEngine` mới tự thực thi hành động ra chân GPIO/Relay.
   - Khi `online == true`, telemetry được đẩy thẳng lên Broker qua `mqtt_handler.publish_telemetry(...)`.
   - Khi `online == false`, dữ liệu đi qua **bộ lọc 2 điều kiện `OfflineTelemetryFilter`** (`Deadband` so với mẫu ghi thành công gần nhất + `Heartbeat` 5 phút + ép ghi ngay nếu `rule_edge == true` tức cảm biến vừa kích hoạt cạnh luật). Chỉ khi `decision != SKIP` mới ghi vào `offline_queue_mgr` trên LittleFS và gọi `commit(...)` để cập nhật mốc mẫu tham chiếu — vừa bảo vệ tuổi thọ Flash NOR, vừa giữ không phình tệp JSONL.
   - Cuối mỗi lần đọc, bất kể online hay offline, `lan_bus.broadcast(...)` phát số đo ra mạng LAN (nếu bus đang mở và đã có `lanKey`) phục vụ rule liên phòng.
2. **`refresh_lan_peer_info()` & `start_lan_bus()`** mở socket UDP và gắn thông tin phòng (`space_name`) vào gói `PING` để `LanServer` hiển thị danh bạ Gateway đa phòng trên Portal cứu hộ.
3. **`on_lan_reading()`** là callback lọc 2 lớp (R7) khi nhận số đo từ Gateway hàng xóm qua UDP: chỉ đưa vào `RuleEngine` nếu `device_id` thực sự xuất hiện trong luật đang nạp (`references_device`) và **không** phải thiết bị gắn cục bộ trên chính Gateway này (`get_driver_by_id == nullptr`), chống vòng lặp tự phản hồi hoặc xử lý rác mạng LAN.

```cpp
// ============================================================================
// CỤM 4: ĐƯỜNG ỐNG CẢM BIẾN — RULE ENGINE (STANDBY/ACTIVE) — LỌC DEADBAND/HEARTBEAT — UDP LAN BUS
// Móc nối: `read_sensors_and_run_rules()` được `loop()` gọi mỗi 5 giây; `on_lan_reading()` được
// `lan_bus.poll(...)` kích hoạt khi có gói UDP số đo từ Gateway khác trong cùng mạng LAN.
// ============================================================================

/**
 * @brief Đọc tất cả cảm biến: ONLINE thì publish telemetry, mọi chế độ đều đưa vào Edge Rule Engine.
 * [Task E02] Rule Engine chỉ tự bắn lệnh khi KHÔNG còn kết nối Cloud (LAN_ONLY / FULL_OFFLINE);
 * khi ONLINE ở trạng thái STANDBY (Cloud bắn) — docs/04-contract.md Mục 3.3.
 */
// Định nghĩa hàm quét toàn bộ driver cảm biến, đánh giá luật tại biên, định tuyến Online/OfflineQueue và phát UDP LAN:
void read_sensors_and_run_rules() {
    bool online = mqtt_handler.is_connected(); // Lấy trạng thái kết nối MQTT thời điểm hiện tại làm ranh giới phân chia quyền thực thi Cloud vs Edge.
    for (BaseDriver* sensor : driver_registry.get_sensors()) { // Duyệt qua từng driver cảm biến đã đăng ký trong `DriverRegistry` từ `/config.json`.
        JsonDocument doc; // Cấp phát `JsonDocument` trên stack (tự giải phóng sau mỗi vòng lặp sensor) để chứa cặp key-value số đo của một cảm biến.
        JsonObject telemetry = doc.to<JsonObject>(); // Khởi tạo gốc của `doc` dưới dạng JSON object trống sẵn sàng cho driver điền chỉ số (`temp`, `hum`, `lux`,...).
        if (!sensor->read_telemetry(telemetry)) continue; // Gọi phần cứng đọc cảm biến; nếu cảm biến lỗi/chưa tới kỳ đọc hợp lệ (`false`) thì bỏ qua sang cảm biến kế tiếp.

        bool rule_edge = rule_engine.process_reading(sensor->get_device_id(), telemetry, !online); // Luôn nạp số đo vào `RuleEngine` ở mọi chế độ; tham số thứ 3 (`!online`) bật quyền tự bắn lệnh khi mất MQTT và giữ STANDBY khi Online; trả về `true` nếu có cạnh rule vừa chuyển trạng thái/kích hoạt.

        if (online) { // Nhánh Online: có kết nối MQTT Broker với Cloud:
            mqtt_handler.publish_telemetry(sensor->get_device_id(), telemetry); // Đẩy ngay bản tin telemetry thời gian thực lên MQTT Broker cho Backend & Dashboard hiển thị.
            String output; // Tạo chuỗi đệm lưu JSON tuần tự hóa phục vụ in log kiểm tra.
            serializeJson(telemetry, output); // Chuyển đổi `JsonObject telemetry` sang chuỗi JSON gọn nhẹ.
            Serial.printf("[Telemetry] Sensor '%s': %s\n", sensor->get_device_id().c_str(), output.c_str()); // In số đo cảm biến vừa publish lên Serial để theo dõi vận hành.
        } else { // Nhánh Offline (L1 LAN-only hoặc L2 SoftAP): mất kết nối MQTT Broker:
            String output; // Tạo chuỗi JSON chứa toàn bộ số đo của cảm biến để chuẩn bị lọc và lưu hàng đợi.
            serializeJson(doc, output); // Tuần tự hóa `doc` thành chuỗi JSON `output`.
            Serial.printf("[Offline-Sensor] %s: %s\n", sensor->get_device_id().c_str(), output.c_str()); // Log số đo đọc được trong trạng thái ngoại tuyến.

            // [Task E03] Lọc Deadband (theo mẫu ghi thành công gần nhất) + Heartbeat 5 phút trước khi ghi LittleFS
            JsonDocument parsed; // Tạo `JsonDocument` trung gian để phân tách chuỗi JSON thành `JsonObjectConst` phục vụ trích xuất map chỉ số số học.
            if (!deserializeJson(parsed, output)) { // Chỉ tiếp tục nếu phân tích lại JSON thành công (tránh ghi dữ liệu lỗi cấu trúc xuống Flash).
                offline_queue::MetricMap metrics; // Khai báo `MetricMap` (bảng ánh xạ tên chỉ số -> giá trị số) dùng cho thuật toán so sánh độ lệch Deadband.
                offline_queue::extract_metrics_from_json(parsed.as<JsonObjectConst>(), metrics); // Trích xuất toàn bộ trường số học từ JSON số đo vào `metrics`.
                const std::string dev_id(sensor->get_device_id().c_str()); // Chuyển `device_id` sang `std::string` chuẩn dùng làm khóa tra cứu trong `OfflineTelemetryFilter`.
                const uint64_t now_ms = RuleEngine::now_ms(); // Lấy dấu thời gian đơn điệu/thực hiện tại để kiểm tra chu kỳ Heartbeat 5 phút.
                const offline_queue::SampleDecision decision =
                    offline_telemetry_filter.evaluate(dev_id, metrics, now_ms, rule_edge); // Đánh giá xem mẫu này có cần ghi Flash không (`SKIP`, ghi theo Deadband/cạnh rule `rule_edge`, hoặc `RECORD_HEARTBEAT`).
                if (decision != offline_queue::SampleDecision::SKIP) { // Chỉ ghi xuống LittleFS khi mẫu vượt ngưỡng biến thiên, tới chu kỳ Heartbeat, hoặc liên quan trực tiếp cạnh rule:
                    const bool is_hb = (decision == offline_queue::SampleDecision::RECORD_HEARTBEAT); // Đánh dấu cờ `is_hb` nếu bản ghi được phép lọt qua do hết chu kỳ Heartbeat 5 phút.
                    if (offline_queue_mgr.push_telemetry(sensor->get_device_id(), output, millis(), is_hb)) { // Đẩy bản ghi telemetry kèm `millis()` offset và cờ Heartbeat vào `/offline_queue.jsonl`.
                        offline_telemetry_filter.commit(dev_id, metrics, now_ms); // Chỉ cập nhật mẫu chuẩn "ghi thành công gần nhất" khi `push_telemetry` thực sự ghi xong xuống Flash (tránh mất dữ liệu nếu Flash đầy tạm thời).
                    }
                }
            }
        }

        // [B08 V4] Gửi cho Gateway khác bất kể online/offline (R6); bus tự bỏ qua nếu chưa mở / chưa có lanKey
        lan_bus.broadcast(sensor->get_device_id(), telemetry); // Phát gói UDP có chữ ký HMAC cho các Gateway khác trong LAN dùng cho rule liên phòng; giữ tính nhất quán cả khi có hoặc mất Internet (R6).
    }
}

/**
 * @brief [B08 V4] Số đo hợp lệ nhận qua UDP LAN (spec mục 2.3 bước 7–8).
 * Chỉ nhận device có trong điều kiện rule đang nạp và KHÔNG gắn trên Gateway này (R7).
 * @return true nếu đã đưa vào rule engine.
 */
/**
 * [B08 V4 + #60] Mở UDP LAN và cập nhật thông tin gửi trong PING (portal đa phòng). Gọi mỗi lần Wi-Fi kết nối.
 */
// Định nghĩa hàm đồng bộ thông tin định danh & tên phòng của Gateway vào gói `PING` trên `LanSensorBus`:
void refresh_lan_peer_info(const String& mac_addr) {
    String space_name = config_manager.get_space_name(); // Đọc tên phòng/khu vực (VD: "Phòng khách") hiện tại từ `ConfigManager`.
    if (space_name.isEmpty()) space_name = "Chưa gán phòng"; // Gán nhãn mặc định dễ hiểu nếu Gateway chưa được cấu hình tên phòng trên Cloud.
    lan_bus.set_peer_info(mac_addr, WiFi.localIP().toString(), space_name); // Cập nhật bộ ba `(MAC, IP LAN hiện tại, space_name)` vào `lan_bus` để phát trong các gói PING đa phòng.
}

// Định nghĩa hàm khởi động kênh UDP liên phòng ngay sau khi ESP32 có kết nối Wi-Fi LAN:
void start_lan_bus(const String& mac_addr) {
    lan_bus.begin(); // Mở cổng UDP lắng nghe các gói số đo & PING từ các Gateway hàng xóm trong cùng mạng LAN.
    refresh_lan_peer_info(mac_addr); // Nạp ngay thông tin MAC, IP và `space_name` mới nhất vào gói PING phát đi.
}

// Định nghĩa callback xử lý một gói số đo hợp lệ nhận được từ Gateway khác qua UDP LAN (tuân thủ quy tắc R7):
bool on_lan_reading(const String& device_id, JsonObject& metrics) {
    if (!rule_engine.references_device(device_id)) return false; // Lớp lọc 1 (R7): bỏ qua ngay nếu `device_id` này không xuất hiện trong bất kỳ điều kiện rule nào đang nạp tại Gateway hiện tại.
    if (driver_registry.get_driver_by_id(device_id) != nullptr) return false; // Lớp lọc 2 (R7): từ chối nếu `device_id` thực chất là thiết bị gắn trực tiếp trên chính Gateway này (tránh tự nhận lại gói hoặc giả mạo đè số đo cục bộ).
    rule_engine.process_reading(device_id, metrics, !mqtt_handler.is_connected()); // Nạp số đo ngoại vi vào `RuleEngine` để kích hoạt rule liên phòng; quyền bắn lệnh vẫn tuân theo `!mqtt_handler.is_connected()`.
    return true; // Trả về `true` báo hiệu cho `LanSensorBus` biết số đo đã được tiếp nhận vào bộ suy luận luật.
}
```

---

## 4. Callback thực thi luật biên & xếp hàng cảnh báo (`on_edge_rule_fired`)

Khi `RuleEngine` quyết định kích hoạt một luật trong chế độ ngoại tuyến, hàm `on_edge_rule_fired()` đóng vai trò cầu nối giữa **Tầng suy luận (E02)**, **Hàng đợi cảnh báo (`AlertQueue`)** và **Hàng đợi hành động ngoại tuyến (E03/E04)**:
- Nếu luật có bật cờ `notify_enabled`, sự kiện được đẩy vào `alert_queue` kèm `controller_id` và `alert_mqtt_code()` (lấy ưu tiên từ `ProvisionManager`, fallback sang hằng số `MQTT_CODE` nếu đã đổi khỏi placeholder).
- Nếu `event.device_id` hợp lệ (không rỗng), lệnh thực thi được đẩy vào `offline_queue_mgr.push_action(...)` với nguồn kích hoạt `"RULE:" + event.rule_id` để khi có mạng lại, `BulkSyncEngine` báo cáo đầy đủ lên Cloud rằng Gateway đã tự động bật/tắt thiết bị theo luật nào, đồng thời in bản ghi JSON chẩn đoán ra Serial (`[E02→E03]`).

```cpp
// ============================================================================
// CỤM 5: CALLBACK KHI EDGE RULE BẮN — ĐẨY CẢNH BÁO (`AlertQueue`) & NHẬT KÝ HÀNH ĐỘNG (`OfflineQueue`)
// Móc nối: `on_edge_rule_fired` được gắn vào `rule_engine.set_fire_callback(...)` trong `setup()`.
// ============================================================================

/**
 * @brief [Task E02] Ghi nhận 1 lần rule bắn trên Edge.
 * [Task E03] Ghi nhận action vào /offline_queue.jsonl để E04 sync lên Cloud khi có mạng lại.
 */
// Định nghĩa hàm tiện ích chọn mã xác thực `mqtt_code` hợp lệ để ký/gắn vào các gói cảnh báo của `AlertQueue`:
String alert_mqtt_code() {
    String code = provision_manager.get_mqtt_code(); // Ưu tiên đọc `mqtt_code` thực tế đã được nạp/kích hoạt và lưu trong NVS của `ProvisionManager`.
    return code.isEmpty() && String(MQTT_CODE) != "YOUR_MQTT_CODE" ? String(MQTT_CODE) : code; // Nếu `provision_manager` chưa có code nhưng hằng fallback `MQTT_CODE` đã được cấu hình khác placeholder `"YOUR_MQTT_CODE"` thì dùng `MQTT_CODE`, ngược lại trả về `code`.
}

// Định nghĩa hàm callback được `RuleEngine` gọi tự động mỗi khi một luật ngoại tuyến thỏa mãn điều kiện và kích hoạt:
void on_edge_rule_fired(const RuleFireEvent& event) {
    if (event.notify_enabled) alert_queue.push(event, config_manager.get_controller_id(), alert_mqtt_code()); // Nếu rule có bật thông báo đẩy (`notify_enabled`), đưa sự kiện cảnh báo vào `AlertQueue` để gửi ngay hoặc lưu chờ MQTT có mạng lại.
    if (event.device_id.isEmpty()) return; // Nếu rule chỉ mang tính cảnh báo thuần túy (không tác động lên thiết bị chấp hành nào) thì kết thúc tại đây, không ghi bản ghi action rỗng.
    // [Task E03] Đẩy sự kiện action do Rule kích hoạt vào hàng đợi ngoại tuyến
    offline_queue_mgr.push_action(event.device_id, event.command_json, event.now_ms, "RULE:" + event.rule_id); // Ghi lại hành động điều khiển cùng `command_json`, thời điểm `event.now_ms` và nhãn truy vết `"RULE:<rule_id>"` vào `/offline_queue.jsonl` trên LittleFS.

    JsonDocument doc; // Tạo `JsonDocument` trên stack để dựng log JSON mô phỏng đúng định dạng bản ghi action phục vụ debug qua Serial.
    doc["type"] = "action"; // Gắn loại bản ghi là `"action"` theo chuẩn schema của `OfflineQueue`.
    doc["device_id"] = event.device_id; // Ghi ID thiết bị đích vừa nhận lệnh từ Edge Rule.
    deserializeJson(doc["payload"].to<JsonVariant>(), event.command_json); // Giải mã chuỗi `event.command_json` lồng vào trường `payload` dưới dạng object JSON thực thụ thay vì chuỗi thoát ký tự.
    doc["offset_ms"] = event.now_ms; // Ghi dấu thời gian nội suy/bộ đếm của sự kiện để đối chiếu thứ tự thời gian.
    doc["triggered_by"] = "RULE:" + event.rule_id; // Đánh dấu tác nhân kích hoạt là luật biên cụ thể (`RULE:<id>`).
    String line; // Khai báo chuỗi chứa kết quả tuần tự hóa log.
    serializeJson(doc, line); // Xuất `doc` thành một dòng JSON hoàn chỉnh.
    Serial.printf("[E02→E03] %s%s\n", line.c_str(), event.executed ? "" : "  (lệnh không thực thi được)"); // In dòng nhật ký E02→E03 ra Serial, kèm cảnh báo tường minh nếu phần cứng/driver không thực thi được lệnh (`!event.executed`).
}
```

---

## 5. `setup()` — Khởi động Offline-First, nối dây toàn bộ phân hệ & rẽ nhánh Wi-Fi vs SoftAP cứu hộ L2

Trình tự thực thi trong `setup()` được thiết kế chặt chẽ theo nguyên tắc **Offline-First (sống sót trước khi nói chuyện với mạng)**:
1. **Bước 1 (Flash trước mạng)**: Gọi `config_manager.init()` để mount `LittleFS` và nạp `/config.json` cùng các driver thiết bị ngay lập tức. Nếu `LittleFS` hỏng hoàn toàn thì dừng an toàn trong vòng lặp vô hạn để tránh chạy sai cấu hình phần cứng. Ngay sau đó nạp `RuleEngine` (`set_fire_callback`, `sync_rules_version`), mở `offline_queue_mgr.begin()`, nối callback `SYNC_ACK` của `MqttHandler` vào đồng thời `alert_queue.acknowledge(...)` và `bulk_sync_engine.on_message(...)`, tiêm toàn bộ dependency vào `LanServer` (`QueueLanActionLogger`, `OfflineQueue`, `ConfigManager`, `space_name`, `rescue_pin`, `peer_table`), và gắn callback báo cáo tiến độ OTA lên MQTT.
2. **Bước 2 (Provisioning)**: Gọi `provision_manager.init()` đọc thông số cấu hình từ phân vùng `prov` / NVS; nếu chưa có SSID thì lấy hằng số fallback `WIFI_SSID`/`WIFI_PASSWORD`.
3. **Bước 3 (Kết nối Wi-Fi có timeout)**: Gọi `connect_wifi(..., 15000)` lấy `wifi_connected` và chuẩn hóa `mac_addr`.
4. **Bước 4 (Rẽ nhánh mạng)**:
   - Nếu `wifi_connected == true`: Kích hoạt `activation_token` với Backend (nếu có), giải quyết thông số MQTT host/port/code (loại bỏ giá trị vô nghĩa `localhost`/`127.0.0.1`), đồng bộ giờ thực (`start_time_sync()` cho phép E04 nội suy timestamp bản ghi offline), bật `mdns_manager`, mở `lan_server` ở chế độ `"LAN"`, khởi động `start_lan_bus()`, rồi cấu hình và kết nối `mqtt_handler`.
   - Nếu `wifi_connected == false`: Lập tức kích hoạt **Offline L2** (`start_softap_rescue(mac_addr)` phát IP `192.168.4.1`), đặt `lan_server` ở chế độ `"SOFTAP"` và chạy `lan_server.begin()` để phục vụ cấp cứu tại chỗ với toàn bộ driver và rule đã nạp ở Bước 1.

```cpp
// ============================================================================
// CỤM 6: HÀM `setup()` — KHỞI TẠO OFFLINE-FIRST (LITTLEFS/CONFIG/RULES/QUEUE), PROVISIONING & RẼ NHÁNH LAN / SOFTAP L2
// Móc nối: Chạy duy nhất 1 lần khi ESP32 cấp nguồn hoặc reset trước khi chuyển quyền điều khiển sang `loop()`.
// ============================================================================

// ================================================================
// SETUP — Chạy 1 lần khi khởi động
// ================================================================

// Định nghĩa hàm khởi tạo hệ thống của Arduino-ESP32:
void setup() {
    Serial.begin(115200); // Khởi tạo cổng giao tiếp UART0 tốc độ 115200 baud để xuất log chẩn đoán khởi động và trạng thái các module.
    delay(1000); // Chờ 1 giây cho bộ chuyển đổi USB-UART và điện áp nguồn ổn định trước khi in banner và truy cập Flash.

    Serial.println("\n========================================"); // In dòng phân cách đầu banner khởi động firmware.
    Serial.println("  UPJ IoT Edge-Cloud Gateway v" + String(MqttHandler::FIRMWARE_VERSION)); // In tên sản phẩm và phiên bản firmware hiện tại lấy từ hằng số của `MqttHandler`.
    Serial.println("  Task E05: Rescue Web Portal & SoftAP Fallback"); // In thông tin tính năng Cổng cứu hộ LAN/SoftAP đang tích hợp.
    Serial.println("========================================\n"); // In dòng phân cách cuối banner khởi động.

    // 1. Khởi tạo LittleFS + nạp config đã lưu (nếu có) — TRƯỚC khi kết nối mạng
    //    Đảm bảo firmware có thể chạy offline với config cũ
    if (!config_manager.init()) { // Mount hệ thống tệp Flash `LittleFS` và nạp `/config.json` vào `DriverRegistry` trước mọi thao tác Wi-Fi (Offline-First):
        Serial.println("[FATAL] LittleFS init thất bại! Không thể tiếp tục."); // Báo lỗi chí mạng nếu phân vùng Flash cấu hình không mount được.
        while (true) { delay(1000); } // Treo an toàn có nhường `delay(1000)` cho FreeRTOS tránh mạch hoạt động mù không có cấu hình chân GPIO.
    }

    // [Task E02] Nạp rules_offline.json đã lưu → rule chạy được ngay cả khi boot không có mạng
    rule_engine.set_fire_callback(on_edge_rule_fired); // Đăng ký hàm `on_edge_rule_fired` để mỗi khi luật biên bắn sẽ ghi `OfflineQueue` và đẩy `AlertQueue`.
    rule_engine.sync_rules_version(config_manager.get_rules_version()); // Đối chiếu `rules_version` từ `ConfigManager` và nạp ngay tập luật từ `/rules_offline.json` để Edge Rule sẵn sàng từ giây đầu tiên.

    // [Task E03] Khởi tạo Hàng đợi Ngoại tuyến trên LittleFS
    offline_queue_mgr.begin(); // Mở và kiểm tra tệp hàng đợi `/offline_queue.jsonl` trên LittleFS (đếm số bản ghi tồn đọng từ lần mất điện/mất mạng trước).

    // [Task E04] SYNC_ACK từ Backend đi vào máy trạng thái Bulk Sync
    mqtt_handler.set_sync_callback([](const String& payload) { // Đăng ký lambda xử lý các gói tin phản hồi đồng bộ (`SYNC_ACK`) nhận từ Backend qua MQTT:
        alert_queue.acknowledge(payload, alert_mqtt_code()); // Cho phép `AlertQueue` kiểm tra và xóa các cảnh báo đã được Cloud xác nhận nhận thành công.
        bulk_sync_engine.on_message(payload.c_str()); // Chuyển tiếp payload ACK vào máy trạng thái `BulkSyncEngine` để xác nhận chunk <= 100 dòng đã xong và đẩy chunk kế tiếp.
    });

    // [Task E05] Tích hợp LanServer với OfflineQueue (E03), ConfigManager (E01) và Action Logger
    lan_server.set_action_logger(std::make_shared<QueueLanActionLogger>(offline_queue_mgr)); // Tiêm `QueueLanActionLogger` để mọi lệnh điều khiển từ Portal LAN/SoftAP đều được ghi vào `OfflineQueue` đồng bộ lên Cloud sau.
    lan_server.set_offline_queue(&offline_queue_mgr); // Cấp con trỏ `OfflineQueue` cho `LanServer` để endpoint `/local/status` trả về số lượng bản ghi đang chờ sync.
    lan_server.set_config_manager(&config_manager); // Cấp con trỏ `ConfigManager` để `LanServer` lấy `config_version`, `rules_version` và fallback `rescue_pin`.
    lan_server.set_space_name(config_manager.get_space_name()); // Gán tên phòng ban đầu lấy từ `/config.json` để hiển thị trên tiêu đề Portal cứu hộ.
    lan_server.set_rescue_pin(config_manager.get_rescue_pin()); // Gán mã PIN cứu hộ 6 số cấp System vào `LanServer` phục vụ xác thực `X-Local-Token`.

    // [Task E06] Cấu hình callback cho OTA Client để publish tiến độ/kết quả lên MQTT
    ota_client.set_status_callback([](const String& payload) { // Đăng ký lambda chuyển tiếp thông điệp tiến độ tải/nạp OTA từ `OtaClient`:
        mqtt_handler.publish_status(payload); // Gửi chuỗi JSON trạng thái OTA qua `MqttHandler` lên Cloud để giao diện quản trị theo dõi phần trăm cập nhật.
    });

    // [#60 + B08] Danh bạ Gateway hàng xóm (từ gói PING đã kiểm HMAC) cho Web Portal đa phòng
    lan_server.set_peer_table(&lan_bus.peer_table()); // Liên kết bảng `peer_table` của `LanSensorBus` sang `LanServer` để API `/local/ping` trả kèm danh sách các Gateway phòng khác.

    // 2. Kiểm tra phân vùng nạp cấu hình qua Web Serial ('prov') và nạp NVS
    provision_manager.init(); // Đọc thông tin provisioning (SSID, password, MQTT host/port/code, `activation_token`) từ phân vùng `prov` và bộ nhớ NVS.

    String current_ssid = provision_manager.get_wifi_ssid(); // Đọc SSID Wi-Fi đã lưu trong `ProvisionManager`.
    String current_pass = provision_manager.get_wifi_password(); // Đọc mật khẩu Wi-Fi tương ứng từ `ProvisionManager`.
    if (current_ssid.isEmpty()) { // Nếu thiết bị chưa được provision SSID nào (hoặc đang chạy bản test nội bộ):
        current_ssid = String(WIFI_SSID); // Fallback sang hằng số `WIFI_SSID` khai báo ở đầu tệp.
        current_pass = String(WIFI_PASSWORD); // Fallback sang hằng số `WIFI_PASSWORD` tương ứng.
    }

    // 3. Kết nối WiFi (có timeout, không block vô hạn)
    wifi_connected = connect_wifi(current_ssid, current_pass, 15000); // Thử kết nối Wi-Fi STA tối đa 15 giây; cập nhật cờ toàn cục `wifi_connected`.
    String mac_addr = get_mac_no_colons(); // Chuẩn hóa địa chỉ MAC 12 ký tự hex chữ thường dùng xuyên suốt cho các bước cấu hình mạng bên dưới.

    // 4. Khởi động chế độ mạng (LAN hoặc SoftAP cứu hộ)
    if (wifi_connected) { // Nhánh A: Đã kết nối được vào Router Wi-Fi (trạng thái Online hoặc Offline L1):
        // Kích hoạt qua Backend nếu có activation token mới
        if (!provision_manager.get_activation_token().isEmpty()) { // Kiểm tra nếu vừa nhận được `activation_token` mới từ Web Serial provisioning mà chưa claim xong:
            Serial.println("[PROV] Phát hiện activation token, tiến hành kích hoạt với Backend..."); // Log thông báo bắt đầu quy trình kích hoạt thiết bị.
            bool ok = provision_manager.activate(WiFi.macAddress(), String(MqttHandler::FIRMWARE_VERSION)); // Gọi HTTP API kích hoạt lên Backend kèm MAC chuẩn và firmware version để đổi lấy `mqtt_code`.
            if (ok) { // Nếu Backend xác nhận kích hoạt thành công và đã lưu credentials vào NVS:
                Serial.println("[PROV] ✅ Kích hoạt thành công! Đã nhận MQTT credentials."); // Log kết quả kích hoạt thành công.
            } else { // Nếu kích hoạt thất bại (VD: Backend tạm mất kết nối dù Router Wi-Fi vẫn chạy):
                Serial.println("[PROV] ⚠ Kích hoạt thất bại, sẽ thử lại sau."); // Cảnh báo sẽ tự động thử kích hoạt lại ở chu kỳ phục hồi sau (token không bị mất).
            }
        }

        String mqtt_host_str = provision_manager.get_mqtt_host(); // Đọc địa chỉ MQTT Broker từ NVS/`ProvisionManager`.
        uint16_t mqtt_port_val = provision_manager.get_mqtt_port(); // Đọc cổng MQTT Broker từ `ProvisionManager`.
        String mqtt_code_str = provision_manager.get_mqtt_code(); // Đọc mật khẩu kết nối MQTT (`mqtt_code`) từ `ProvisionManager`.
        if (mqtt_host_str.isEmpty() || mqtt_host_str.equalsIgnoreCase("localhost") || mqtt_host_str == "127.0.0.1") { // Bảo vệ chống cấu hình loopback: trên ESP32, `localhost` hay `127.0.0.1` trỏ vào chính ESP32 chứ không phải máy chủ Backend!
            mqtt_host_str = String(MQTT_HOST); // Thay bằng địa chỉ IP/domain Broker fallback thực tế `MQTT_HOST`.
        }
        if (mqtt_port_val == 0) mqtt_port_val = MQTT_PORT; // Nếu port chưa được cấu hình (bằng 0) thì dùng cổng mặc định `MQTT_PORT`.
        if (mqtt_code_str.isEmpty()) mqtt_code_str = String(MQTT_CODE); // Nếu chưa có `mqtt_code` từ NVS thì fallback sang hằng số `MQTT_CODE`.

        // [Task E04] Cần giờ thật để nội suy thời điểm bản ghi offline
        start_time_sync(); // Khởi động đồng bộ thời gian thực SNTP/NTP ngay khi có Internet để làm mốc nội suy timestamp chính xác cho hàng đợi `OfflineQueue`.
        // [Task E05] Khởi động mDNS quảng bá esp32-<mac>.local và WebServer LAN cổng 80
        mdns_manager.begin(mac_addr, true); // true = dùng 6 ký tự cuối MAC // Bật quảng bá mDNS dạng rút gọn bằng 6 ký tự cuối MAC để app/trình duyệt tìm thấy Gateway trong LAN.
        lan_server.set_connectivity_mode("LAN"); // Báo cho `LanServer` biết đang ở chế độ `"LAN"` (hiển thị đúng trạng thái trên `/local/ping` & `/local/status`).
        lan_server.begin(); // Khởi động máy chủ HTTP `LanServer` trên cổng 80.
        start_lan_bus(mac_addr);  // [B08 V4] // Mở socket UDP `LanSensorBus` và nạp thông tin IP/tên phòng cho gói PING liên phòng.

        mqtt_handler.configure(mqtt_host_str.c_str(), mqtt_port_val, mac_addr, mqtt_code_str); // Nạp tham số host, port, `client_id = mac_addr` và `mqtt_code` vào `MqttHandler`.
        mqtt_handler.connect(); // Thực hiện kết nối MQTT Broker ban đầu (nếu Broker sập, mạch vẫn chạy tiếp sang chế độ Offline L1).
    } else { // Nhánh B (Offline L2): Kết nối Wi-Fi Router thất bại hoàn toàn sau 15 giây:
        // [Task E05] Mức Offline L2 (Mất Router): Khởi động SoftAP phát Wi-Fi cứu hộ tại 192.168.4.1
        Serial.println("[Setup] ⚠ Không kết nối được Router Wi-Fi. Kích hoạt SoftAP Cứu hộ nội bộ (Offline L2)..."); // Thông báo hạ cấp sang chế độ cứu hộ độc lập hoàn toàn.
        start_softap_rescue(mac_addr); // Phát mạng Wi-Fi nội bộ `UPJ-Gateway-<6_ký_tự_cuối>` với IP tĩnh cố định `192.168.4.1`.

        lan_server.set_connectivity_mode("SOFTAP"); // Đặt trạng thái `LanServer` sang `"SOFTAP"` để Web Portal hiển thị đúng ngữ cảnh cứu hộ L2.
        lan_server.begin(); // Khởi động máy chủ HTTP `LanServer` cổng 80 phục vụ người dùng kết nối vào `192.168.4.1`.

        Serial.printf("[Setup] Config v%d đã nạp, %d thiết bị sẵn sàng chạy OFFLINE.\n",
                      config_manager.get_config_version(), (int)driver_registry.count()); // Xác nhận phiên bản cấu hình và số lượng thiết bị phần cứng sẵn sàng vận hành ngoại tuyến.
    }

    Serial.println("\n[Setup] ✅ Khởi động hoàn tất. Bắt đầu vòng lặp chính.\n"); // Đánh dấu kết thúc `setup()`, chính thức chuyển vào vòng lặp liên tục `loop()`.
}
```

---

## 6. `loop()` — Điều phối vòng lặp chính: Ưu tiên OTA, phục vụ `LanServer`, tự phục hồi Wi-Fi/SoftAP, bắt cạnh MQTT Bulk Sync, đồng bộ cấu hình & chu kỳ đọc cảm biến 5s

Hàm `loop()` vận hành theo mô hình **non-blocking cooperative loop** gồm 6 giai đoạn rõ rệt trong mỗi chu kỳ (~10 ms khi nhàn rỗi):
1. **Nhường ưu tiên tuyệt đối cho OTA (`ota_client.is_running()`)**: Khi đang tải và ghi firmware mới vào phân vùng flash dự phòng, toàn bộ `LanServer`, cảm biến và `LanSensorBus` được tạm dừng để tránh tranh chấp băng thông Wi-Fi, tránh ngốn CPU và ngăn sụt áp nguồn gây hỏng flash (`brick`).
2. **Phục vụ `lan_server.handle_client()` liên tục**: Hoạt động trong mọi trạng thái mạng (Online, Offline L1 LAN, Offline L2 SoftAP) để Web Portal cứu hộ luôn phản hồi tức thì.
3. **Giám sát kết nối & Tự chuyển đổi L1 ↔ L2 (`wifi_connected`)**:
   - Nếu đang `wifi_connected` mà `WiFi.status() != WL_CONNECTED`: lập tức tắt `mdns_manager` và `lan_bus` (tránh giữ socket chết), bật `start_softap_rescue()` và chuyển `LanServer` sang `"SOFTAP"`.
   - Nếu đang ở chế độ SoftAP (`!wifi_connected`): cứ mỗi `WIFI_RETRY_INTERVAL_MS` (`30000` ms = 30 giây), thử `WiFi.begin(...)` trong cửa sổ ngắn `4000` ms nhưng **vẫn gọi `lan_server.handle_client()` mỗi 50 ms trong vòng chờ** để không làm đơ trình duyệt điện thoại đang kết nối SoftAP. Khi Router phục hồi (`WL_CONNECTED`), ngắt SoftAP (`WiFi.softAPdisconnect(true)`), chuyển lại `WIFI_STA`, kích hoạt `activation_token` (nếu còn), đồng bộ giờ, bật lại mDNS + `LanServer("LAN")` + `LanSensorBus` và nối lại MQTT.
4. **Bắt cạnh MQTT (`offline → online` / `online → offline`) & bơm hàng đợi bù**: Khi phát hiện `mqtt_now && !mqtt_was_connected`, gọi `offline_telemetry_filter.reset()` (xóa trạng thái deadband cũ để bắt đầu chu kỳ mới sạch sẽ) và `bulk_sync_engine.on_connected()`; khi rớt MQTT (`!mqtt_now && mqtt_was_connected`), gọi `bulk_sync_engine.on_disconnected()` (dừng đẩy nhưng giữ nguyên dữ liệu trong LittleFS). Sau đó luôn gọi `bulk_sync_engine.tick()` và `alert_queue.tick(...)`.
5. **Đồng bộ cấu hình nóng (`rules_version`, `rescue_pin`, `space_name`, `controller_id`, `lan_key`) & `lan_bus.poll(on_lan_reading)`**: Cập nhật ngay các thay đổi mới nhất do `MqttHandler` vừa ghi vào `ConfigManager` xuống `RuleEngine`, `LanServer` và `LanSensorBus` mà không cần reboot ESP32; nếu `space_name` đổi trong lúc có Wi-Fi thì gọi `refresh_lan_peer_info(...)` để gói PING đa phòng phản ánh tên phòng mới ngay lập tức.
6. **Chu kỳ đọc cảm biến 5 giây & `delay(10)`**: Kích hoạt `read_sensors_and_run_rules()` theo bộ đếm `millis() - last_telemetry_time >= telemetry_interval_ms` rồi gọi `delay(10)` nhường CPU cho các FreeRTOS tasks nền (Wi-Fi driver, TCP/IP stack, Idle task nuôi Watchdog).

```cpp
// ============================================================================
// CỤM 7: HÀM `loop()` — ĐIỀU PHỐI TOÀN BỘ VÒNG ĐỜI RUNTIME (OTA YIELD, LAN SERVER,
// TỰ PHỤC HỒI L2↔L1, BẮT CẠNH BULK SYNC/ALERT QUEUE, ĐỒNG BỘ CONFIG & TICK CẢM BIẾN 5S)
// ============================================================================

// ================================================================
// LOOP — Vòng lặp chính
// ================================================================

// Chu kỳ thử kết nối lại WiFi khi đang offline (30 giây)
unsigned long last_wifi_retry = 0; // Lưu mốc `millis()` của lần thăm dò kết nối lại Router gần nhất khi mạch đang phát SoftAP L2.
static constexpr unsigned long WIFI_RETRY_INTERVAL_MS = 30000; // Hằng số biên dịch chu kỳ thăm dò Wi-Fi khi mất mạng là 30.000 ms (30 giây), tránh quét Wi-Fi liên tục làm gián đoạn client đang nối SoftAP.

// Định nghĩa vòng lặp chính chạy liên tục trên core ứng dụng của ESP32:
void loop() {
    // [Task E06] Khi đang nạp OTA, tạm hoãn các tác vụ đọc cảm biến và LAN Server
    // để dồn 100% tài nguyên CPU và băng thông WiFi cho OTA Client, chống sụt áp nguồn.
    if (ota_client.is_running()) { // Kiểm tra cờ tiến trình cập nhật firmware OTA đang chạy:
        mqtt_handler.loop(); // Chỉ duy trì vòng lặp MQTT để tiếp nhận/báo cáo tiến độ và giữ kết nối điều khiển OTA.
        delay(10); // Nhường CPU 10 ms cho tác vụ nạp flash/Wi-Fi của OTA Client rồi quay lại đầu `loop()` ngay (bỏ qua toàn bộ phần còn lại).
        return; // Thoát sớm vòng `loop()` hiện tại, tạm dừng đọc cảm biến, UDP LAN và WebServer cứu hộ trong suốt quá trình OTA.
    }

    // 1. [Task E05] Phục vụ WebServer Cứu hộ LAN / SoftAP trong mọi hoàn cảnh (kể cả online và offline)
    lan_server.handle_client(); // Xử lý các HTTP request đến cổng 80 (`/` Portal, `/local/ping`, `/local/status`, `/local/command`) dù mạch đang Online, L1 hay L2.

    // 2. Quản lý trạng thái kết nối & Tự phục hồi mạng
    if (wifi_connected) { // Trường hợp 1: Mạch đang ở trạng thái đã kết nối Router Wi-Fi (Online hoặc Offline L1):
        if (WiFi.status() == WL_CONNECTED) { // Nếu liên kết Wi-Fi với Router vẫn còn sống:
            mqtt_handler.loop(); // Duy trì kết nối PubSubClient, gửi ping MQTT keep-alive và xử lý các bản tin đến (command, config, OTA, SYNC_ACK).
        } else { // Nếu bất ngờ mất kết nối với Router Wi-Fi giữa chừng (chuyển từ Online/L1 xuống Offline L2):
            // Mất kết nối WiFi router giữa chừng (Mức Offline L2)
            wifi_connected = false; // Hạ cờ `wifi_connected` để các vòng `loop()` sau bước vào nhánh thăm dò khôi phục Wi-Fi định kỳ.
            mdns_manager.stop(); // Dừng dịch vụ quảng bá mDNS vì giao diện LAN không còn IP hợp lệ.
            lan_bus.stop();  // [B08 V4] // Đóng kênh UDP liên phòng `LanSensorBus` tránh gửi/nhận trên socket mạng đã mất kết nối.
            Serial.println("\n[Loop] ⚠ Mất kết nối WiFi Router! Kích hoạt SoftAP Cứu hộ..."); // In log cảnh báo rớt Wi-Fi Router.

            String mac_addr = get_mac_no_colons(); // Lấy chuỗi MAC 12 ký tự để đặt tên SSID cứu hộ đúng chuẩn `UPJ-Gateway-<6_ký_tự_cuối>`.
            start_softap_rescue(mac_addr); // Chuyển Wi-Fi sang `WIFI_AP_STA` và phát mạng cứu hộ tại `192.168.4.1`.
            lan_server.set_connectivity_mode("SOFTAP"); // Cập nhật trạng thái hiển thị của `LanServer` sang `"SOFTAP"`.
        }
    } else { // Trường hợp 2: Mạch đang chạy SoftAP cứu hộ (Offline L2):
        // Đang ở chế độ Offline / SoftAP: thử kết nối lại WiFi router định kỳ
        unsigned long now = millis(); // Đọc thời gian hiện tại để kiểm tra đã tới chu kỳ thăm dò 30 giây hay chưa.
        if (now - last_wifi_retry >= WIFI_RETRY_INTERVAL_MS) { // Dùng phép trừ không dấu `now - last_wifi_retry` an toàn chống tràn số `millis()` 49,7 ngày:
            last_wifi_retry = now; // Ghi nhận mốc thời gian lần thử phục hồi hiện tại.
            Serial.println("[Loop] [SoftAP] Đang thăm dò kết nối lại Wi-Fi router nhà..."); // Log thông báo bắt đầu cửa sổ thăm dò Router.

            String retry_ssid = provision_manager.get_wifi_ssid(); // Đọc lại SSID từ `ProvisionManager` (hỗ trợ trường hợp vừa được cấu hình lại mà chưa reboot).
            String retry_pass = provision_manager.get_wifi_password(); // Đọc lại mật khẩu Wi-Fi từ `ProvisionManager`.
            if (retry_ssid.isEmpty()) { // Nếu NVS chưa lưu SSID riêng thì dùng cặp fallback biên dịch sẵn:
                retry_ssid = String(WIFI_SSID); // Lấy SSID fallback.
                retry_pass = String(WIFI_PASSWORD); // Lấy password fallback.
            }

            // Thử kết nối nhanh (timeout 4s), vẫn duy trì phục vụ client SoftAP
            WiFi.begin(retry_ssid.c_str(), retry_pass.c_str()); // Thử bắt tay nối lại Router trên giao diện STA (trong khi giao diện AP của `WIFI_AP_STA` vẫn đang mở).
            unsigned long start_chk = millis(); // Đánh dấu mốc bắt đầu cửa sổ thăm dò ngắn 4 giây.
            while (WiFi.status() != WL_CONNECTED && (millis() - start_chk < 4000)) { // Chờ tối đa 4000 ms xem Router đã có sóng trở lại chưa:
                delay(50); // Nghỉ ngắn 50 ms mỗi nhịp kiểm tra.
                lan_server.handle_client(); // Vẫn phục vụ liên tục các request HTTP trên `192.168.4.1` để trình duyệt đang dùng SoftAP không bị timeout trong lúc thăm dò Router!
            }

            if (WiFi.status() == WL_CONNECTED) { // Nếu Router đã phục hồi và cấp IP thành công:
                wifi_connected = true; // Bật lại cờ `wifi_connected = true` để các vòng lặp kế tiếp quay về nhánh LAN/MQTT bình thường.
                Serial.println("[Loop] ✅ Wi-Fi router nhà đã phục hồi! Tắt SoftAP và chuyển về LAN mode."); // Log thông báo thoát chế độ cứu hộ L2.
                WiFi.softAPdisconnect(true); // Ngắt phát điểm truy cập SoftAP và tắt radio AP để tránh nhiễu kênh và giải phóng tài nguyên.
                WiFi.mode(WIFI_STA); // Chuyển radio Wi-Fi về chế độ Station thuần túy.

                String mac_addr = get_mac_no_colons(); // Chuẩn hóa MAC phục vụ kích hoạt, mDNS, LAN Bus và MQTT.

                if (!provision_manager.get_activation_token().isEmpty()) { // Nếu lúc boot bị mất mạng chưa kịp kích hoạt `activation_token` với Backend thì thực hiện ngay lúc mạng vừa có lại:
                    provision_manager.activate(WiFi.macAddress(), String(MqttHandler::FIRMWARE_VERSION)); // Gọi API kích hoạt lấy `mqtt_code` lưu vào NVS.
                }

                String mqtt_host_str = provision_manager.get_mqtt_host(); // Đọc lại địa chỉ MQTT Broker sau khi có thể vừa kích hoạt xong.
                uint16_t mqtt_port_val = provision_manager.get_mqtt_port(); // Đọc lại cổng MQTT Broker.
                String mqtt_code_str = provision_manager.get_mqtt_code(); // Đọc lại `mqtt_code` mới nhất từ `ProvisionManager`.
                if (mqtt_host_str.isEmpty() || mqtt_host_str.equalsIgnoreCase("localhost") || mqtt_host_str == "127.0.0.1") { // Chặn fallback loopback tương tự như trong `setup()`.
                    mqtt_host_str = String(MQTT_HOST); // Dùng IP/domain fallback thực tế của Broker.
                }
                if (mqtt_port_val == 0) mqtt_port_val = MQTT_PORT; // Dùng cổng mặc định nếu port bằng 0.
                if (mqtt_code_str.isEmpty()) mqtt_code_str = String(MQTT_CODE); // Dùng `MQTT_CODE` fallback nếu NVS chưa có.

                // [Task E04] Cần giờ thật để nội suy thời điểm bản ghi offline
                start_time_sync(); // Đồng bộ lại thời gian thực SNTP/NTP ngay khi Wi-Fi phục hồi để E04 nội suy đúng thời điểm lịch sử cho các bản ghi trong `OfflineQueue`.
                mdns_manager.begin(mac_addr, true); // Khởi động lại dịch vụ mDNS quảng bá `esp32-<6_mac>.local` trong mạng LAN.
                lan_server.set_connectivity_mode("LAN"); // Chuyển trạng thái `LanServer` về `"LAN"`.
                start_lan_bus(mac_addr);  // [B08 V4] // Mở lại UDP `LanSensorBus` và cập nhật IP LAN mới vào gói PING đa phòng.

                mqtt_handler.configure(mqtt_host_str.c_str(), mqtt_port_val, mac_addr, mqtt_code_str); // Cấu hình lại thông số kết nối `MqttHandler`.
                mqtt_handler.connect(); // Kết nối lại MQTT Broker (khi thành công sẽ kích hoạt cạnh `offline -> online` ở bước `2b` bên dưới).
            }
        }
    }

    // 2b. [Task E04] Bắt cạnh MQTT offline→online để bắt đầu Bulk Sync; online→offline thì dừng (giữ nguyên hàng đợi)
    bool mqtt_now = mqtt_handler.is_connected(); // Lấy trạng thái kết nối MQTT ở cuối bước quản lý mạng.
    if (mqtt_now && !mqtt_was_connected) { // Phát hiện cạnh lên (`false -> true`): MQTT vừa mới kết nối lại sau khi ngoại tuyến:
        offline_telemetry_filter.reset(); // Xóa trạng thái bộ lọc Deadband cũ để lần mất mạng tiếp theo bắt đầu ghi sạch sẽ không bị lệch mốc cũ.
        bulk_sync_engine.on_connected(); // Kích hoạt máy trạng thái `BulkSyncEngine` bắt đầu đọc từng chunk `<= 100` bản ghi từ `/offline_queue.jsonl` đẩy lên Cloud.
    } else if (!mqtt_now && mqtt_was_connected) { // Phát hiện cạnh xuống (`true -> false`): MQTT vừa mới rớt giữa chừng:
        bulk_sync_engine.on_disconnected(); // Dừng phiên Bulk Sync đang dang dở nhưng giữ nguyên vẹn các bản ghi chưa được ACK trong LittleFS để đồng bộ lại ở lần sau.
    }
    mqtt_was_connected = mqtt_now; // Cập nhật trạng thái MQTT cho chu kỳ `loop()` kế tiếp phát hiện cạnh chuyển tiếp chính xác.
    bulk_sync_engine.tick(); // Bơm một bước thực thi của máy trạng thái Bulk Sync (gửi chunk tiếp theo hoặc kiểm tra timeout chờ `SYNC_ACK` mà không chặn `loop()`).
    alert_queue.tick(mqtt_handler, config_manager.get_controller_id(), alert_mqtt_code()); // Bơm một bước của hàng đợi cảnh báo khẩn cấp để gửi các cảnh báo Edge Rule tồn đọng lên Broker khi có mạng.

    // 3. [Task E02 & E05] Đồng bộ rules & mã PIN cứu hộ mới từ ConfigManager
    rule_engine.sync_rules_version(config_manager.get_rules_version()); // Kiểm tra nhanh xem Cloud vừa đẩy `rules_version` mới xuống `ConfigManager` hay chưa; nếu có đổi thì nạp lại tập luật ngay.
    lan_server.set_rescue_pin(config_manager.get_rescue_pin()); // Đồng bộ tức thời mã `rescue_pin` cấp System mới nhất vào `LanServer` để mở khóa Portal LAN/SoftAP bằng PIN mới.

    if (lan_server.get_space_name() != config_manager.get_space_name()) { // Nếu tên phòng (`space_name`) trong `ConfigManager` vừa thay đổi từ cấu hình Cloud mới:
        lan_server.set_space_name(config_manager.get_space_name()); // Cập nhật tên phòng mới cho `LanServer` hiển thị trên Portal.
        if (wifi_connected) { // Nếu đang có kết nối Wi-Fi LAN thì đồng thời cập nhật lại thông tin vào gói PING của `LanSensorBus`:
            refresh_lan_peer_info(get_mac_no_colons()); // Làm mới trường `space_name` phát đi để các Gateway phòng khác hiển thị đúng tên phòng mới trong danh bạ đa phòng.
        }
    }

    // 3b. [B08 V4] Khóa + định danh có thể đổi theo config mới; nhận số đo từ Gateway khác qua UDP LAN
    lan_bus.set_identity(config_manager.get_controller_id()); // Cập nhật `controller_id` mới nhất vào `LanSensorBus` dùng định danh nguồn phát gói UDP.
    lan_bus.set_key(config_manager.get_lan_key()); // Cập nhật khóa mật mã `lanKey` mới nhất để ký/kiểm tra HMAC mọi gói UDP liên phòng (tự bỏ qua phát/nhận nếu rỗng).
    if (wifi_connected) { // Chỉ đọc gói UDP LAN khi ESP32 đang kết nối vào mạng Router nhà (`wifi_connected == true`):
        lan_bus.poll(on_lan_reading); // Đọc các gói UDP đang chờ trong bộ đệm socket, kiểm tra HMAC, cập nhật `peer_table` từ gói PING và gọi `on_lan_reading` cho số đo hợp lệ.
    }

    // 4. Đọc cảm biến định kỳ (chạy cả khi online và offline)
    unsigned long now = millis(); // Đọc bộ đếm thời gian `millis()` hiện tại để kiểm tra chu kỳ lấy mẫu cảm biến.
    if (now - last_telemetry_time >= telemetry_interval_ms) { // Nếu đã trôi qua đủ `telemetry_interval_ms` (mặc định 5000 ms = 5 giây) kể từ lần đọc trước:
        last_telemetry_time = now; // Cập nhật mốc `last_telemetry_time` sang thời điểm hiện tại.
        read_sensors_and_run_rules(); // Chạy toàn bộ pipeline: đọc driver cảm biến -> đưa vào `RuleEngine` -> publish MQTT hoặc lọc Deadband/Heartbeat ghi `OfflineQueue` -> broadcast `LanSensorBus`.
    }

    // 5. Nhường CPU cho FreeRTOS tasks khác
    delay(10); // Tạm nghỉ 10 ms nhường thời gian CPU cho các FreeRTOS tasks nền (Wi-Fi, LwIP TCP/IP, Idle task reset Watchdog) và giữ mức tiêu thụ điện ổn định.
}
```
