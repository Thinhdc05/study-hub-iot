# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — mqtt_handler.cpp

Tệp nguồn [`firmware/src/mqtt/mqtt_handler.cpp`](file:///d:/Downloads/DATN_IOT/UPJ_Grad_IoT/firmware/src/mqtt/mqtt_handler.cpp) (343 dòng) cài đặt lớp `MqttHandler` — **lớp cầu nối giao tiếp hai chiều giữa vi điều khiển ESP32 và MQTT Broker** thông qua thư viện `PubSubClient` (tham khảo hợp đồng topic tại `docs/mqtt-topic.md` và khai báo lớp tại [`mqtt_handler.h`](file:///d:/Downloads/DATN_IOT/UPJ_Grad_IoT/firmware/src/mqtt/mqtt_handler.h)).
- **Đệm gói tin lớn & KeepAlive**: Cấu hình bộ đệm `PubSubClient` lên **16 KB (`16384` byte)** để tiếp nhận trọn vẹn bản tin `config` chứa danh sách thiết bị và nhiều luật tự động phức tạp, đồng thời đặt `KeepAlive = 15s` giúp Broker phát hiện mất kết nối đột ngột sau khoảng `~22s`.
- **Vòng đời hiện diện (`LWT` vs `BIRTH`)**: Khi `connect()`, Gateway đăng ký di chúc **LWT** (`event = "LWT"`, `isOnline = false`, `reason = "CONNECTION_LOST"`) với **QoS 1, Retain = true** để Broker tự phát tán trạng thái `OFFLINE` khi rớt mạng đột ngột; ngược lại ngay sau khi subscribe thành công, Gateway chủ động gửi bản tin **`BIRTH`** (`event = "BIRTH"`, `isOnline = true`, kèm `firmwareVersion`, `ipAddress`, `configVersion`, `rulesVersion`) với **QoS 0, Retain = false**.
- **Bảo mật & An toàn bộ nhớ**: Che giá trị khóa `lanKey` (64 ký tự hex theo `[B08 V4]`) bằng `***` trước khi ghi log `Serial` để không rò rỉ khóa LAN qua cổng UART; khắc phục lỗi đọc tràn bộ nhớ (**`MT-13`**) trên kênh `/sync` bằng cách tạo `std::string((const char*)payload, length)` đúng độ dài byte thay vì ép kiểu trực tiếp con trỏ không có `'\0'`.
- **Tương thích `camelCase` / `snake_case` (`8e5b421`) & Điều phối liên phân hệ**: Hỗ trợ fallback song song cả hai quy ước đặt tên trường JSON trong gói OTA và Command, đồng thời định tuyến thông điệp đến đúng phân hệ đích: **`ConfigManager`** (`/config`), **`DriverRegistry`** (`/command`), **`OtaClient`** (`/ota`), và **`sync_callback`** kết nối tới **`AlertQueue` + `BulkSyncEngine`** (`/sync`).

---

## 1. Include, Singleton C-Callback Bridge & Constructor

Thư viện `PubSubClient` của Arduino dùng con trỏ hàm kiểu C (`void (*)(char*, byte*, unsigned int)`) không nhận tham số ngữ cảnh `void*` hay `std::function` (trên kiến trúc mặc định của thư viện), nên `MqttHandler` áp dụng mẫu cầu nối tĩnh `instance` + `static_callback` để chuyển tiếp callback về đúng phương thức thành viên `on_message(...)` của đối tượng `MqttHandler`.

```cpp
// ============================================================================
// CỤM INCLUDE & CẦU NỐI SINGLETON C-CALLBACK CHO PUBSUBCLIENT
// Móc nối: `mqtt_handler.h` khai báo `static MqttHandler* instance` và `static_callback`;
// `configure()` đăng ký `MqttHandler::static_callback` vào `mqtt_client.setCallback(...)`.
// ============================================================================
#include "mqtt_handler.h" // Nhập header `mqtt_handler.h` chứa khai báo lớp `MqttHandler`, hằng số `FIRMWARE_VERSION`, `RECONNECT_INTERVAL_MS` và các thành viên `PubSubClient`, `ConfigManager&`, `DriverRegistry&`, `OtaClient*`.
#include <string> // Nhập thư viện chuẩn C++ `<string>` để dùng `std::string(ptr, length)` tại nhánh `/sync` (khắc phục lỗi đọc tràn bộ nhớ MT-13 khi `payload` không kết thúc bằng `'\0'`).

// Singleton instance cho PubSubClient C-style callback
MqttHandler* MqttHandler::instance = nullptr; // Khởi tạo biến con trỏ tĩnh toàn lớp `instance` về `nullptr` trước khi constructor của `MqttHandler` chạy.

// Hàm tĩnh chuẩn C được truyền cho `PubSubClient::setCallback(...)`; tự động chuyển hướng mọi gói tin MQTT đến về phương thức thành viên `on_message(...)`:
void MqttHandler::static_callback(char* topic, byte* payload, unsigned int length) {
    // Kiểm tra bảo vệ con trỏ `instance` khác `nullptr` để tránh dereference null nếu callback được kích hoạt bất thường trước khi khởi tạo xong:
    if (instance) {
        // Gọi phương thức nội bộ `on_message(...)` trên thể hiện duy nhất của `MqttHandler` với đầy đủ tên topic, buffer byte thô và độ dài `length`:
        instance->on_message(topic, payload, length);
    }
}

// ============================================================================
// CỤM 1: CONSTRUCTOR — TIÊM PHỤ THUỘC & GÁN SINGLETON INSTANCE
// Móc nối: Được khởi tạo toàn cục trong `firmware/src/main.cpp` với `(wifi_client, config_manager, driver_registry, &ota_client)`.
// ============================================================================

// ============================================================
// Constructor
// ============================================================

// Định nghĩa constructor nhận tham chiếu tới `WiFiClient`, `ConfigManager`, `DriverRegistry` và con trỏ tùy chọn `OtaClient*`:
MqttHandler::MqttHandler(WiFiClient& wifi_client, ConfigManager& config_mgr, DriverRegistry& registry, OtaClient* ota)
    : mqtt_client(wifi_client), // Khởi tạo đối tượng `PubSubClient` gắn với tầng socket TCP `wifi_client` dùng chung để giao tiếp Broker.
      config_manager(config_mgr), // Lưu tham chiếu tới `ConfigManager` nhằm nạp cấu hình JSON từ topic `/config` và đọc `config_version`/`rules_version` cho `BIRTH`.
      driver_registry(registry), // Lưu tham chiếu tới `DriverRegistry` nhằm thực thi lệnh điều khiển actuator từ `/command` và đọc lại trạng thái `reported`.
      ota_client(ota), // Lưu con trỏ `OtaClient*` (có thể truyền `nullptr` ban đầu rồi gắn sau qua `set_ota_client()`) để kích hoạt cập nhật firmware khi nhận lệnh `/ota`.
      last_reconnect_attempt(0) { // Đặt mốc thời gian thử kết nối lại gần nhất bằng `0` ms để lần `loop()` đầu tiên khi mất mạng không bị trì hoãn.
    instance = this; // Gán con trỏ `this` vào biến tĩnh `instance` để `static_callback` định tuyến đúng về đối tượng `MqttHandler` này.
}
```

---

## 2. Thiết lập thông tin kết nối & Cấu hình `PubSubClient` (`configure`)

Hàm `configure()` chuẩn bị một lần toàn bộ thông số xác thực Broker (`host`, `port`, `client_id`, `mac`, `mqtt_password`), dựng sẵn 6 chuỗi topic theo chuẩn `v1/controllers/{mac}/...`, thiết lập bộ đệm 16 KB (`16384` byte), KeepAlive 15 giây và dựng trước payload LWT. Việc build topic trước trong `configure()` giúp tránh cấp phát/nối chuỗi `String` lặp đi lặp lại trong `loop()`, hạn chế phân mảnh heap trên ESP32.

```cpp
// ============================================================================
// CỤM 2: THIẾT LẬP THÔNG TIN KẾT NỐI & CẤU HÌNH PUBSUBCLIENT (`configure`)
// Móc nối: Được `main.cpp` gọi sau khi Wi-Fi kết nối và `ProvisionManager` đã nạp xong thông tin Broker + `mac` + `mqtt_code`.
// ============================================================================

// ============================================================
// 1. Thiết lập thông tin kết nối
// ============================================================

// Định nghĩa `configure` thiết lập địa chỉ Broker, cổng TCP, địa chỉ MAC làm username và `mqtt_code` làm mật khẩu kết nối:
void MqttHandler::configure(const char* host, uint16_t port,
                            const String& mac_address, const String& mqtt_code) {
    broker_host = (host != nullptr) ? host : ""; // Sao chép `host` vào member `String broker_host` (nếu `host == nullptr` thì gán chuỗi rỗng an toàn); giữ vùng nhớ bền vững suốt vòng đời đối tượng.
    broker_port = port; // Lưu cổng TCP của MQTT Broker (thường là 1883 khi dev không TLS hoặc 8883 khi chạy production).
    mac = mac_address; // Lưu địa chỉ MAC 12 ký tự hex (không dấu `:`) dùng vừa làm phần định danh trong topic vừa làm `Username` đăng nhập Broker.
    mqtt_password = mqtt_code; // Lưu mật khẩu MQTT được cấp phát khi claim controller trên Cloud Backend.
    client_id = "controller-" + mac;  // mqtt-topic.md Mục 1.2 // Tạo `client_id` theo đúng quy ước `controller-{mac}` trong `docs/mqtt-topic.md` để Broker định danh duy nhất Gateway.

    // Build topic strings 1 lần (tiết kiệm String allocation trong loop)
    String prefix = "v1/controllers/" + mac; // Khởi tạo tiền tố topic chung `v1/controllers/{mac}` dùng lại cho cả 6 kênh giao tiếp MQTT.
    topic_config    = prefix + "/config"; // Kênh nhận cấu hình thiết bị, `rescue_pin`, `lanKey` và luật tự động từ Cloud (`subscribe` QoS 1).
    topic_command   = prefix + "/command"; // Kênh nhận lệnh điều khiển tức thì cho các actuator (`subscribe` QoS 1).
    topic_telemetry = prefix + "/telemetry"; // Kênh gửi dữ liệu cảm biến (`telemetry`) và trạng thái phản hồi (`reported`) lên Cloud (`publish` QoS 0).
    topic_status    = prefix + "/status"; // Kênh báo trạng thái sống/chết (`BIRTH`, `LWT`) và xác nhận cấu hình/cập nhật (`CONFIG_ACK`, `OTA_STATUS`).
    topic_sync      = prefix + "/sync"; // OUT OF SCOPE (E01): Kênh đồng bộ dành riêng cho Task E03 // Kênh song công Task E04: ESP32 gửi chunk log offline lên và nhận `SYNC_ACK` từ Backend.
    topic_ota       = prefix + "/ota";  // Kênh nhận lệnh OTA từ Backend (Task E06) // Kênh nhận chỉ thị cập nhật firmware OTA từ Cloud Backend.

    // Cấu hình PubSubClient - đảm bảo trỏ tới .c_str() của member String broker_host bền vững suốt vòng đời
    mqtt_client.setServer(broker_host.c_str(), broker_port); // Truyền con trỏ C-string của member `broker_host` (không phải tham số tạm `host`) vì `PubSubClient::setServer` chỉ lưu con trỏ chứ không sao chép chuỗi.
    mqtt_client.setCallback(MqttHandler::static_callback); // Đăng ký hàm cầu nối tĩnh `static_callback` làm nơi tiếp nhận mọi message MQTT từ Broker gửi xuống.
    mqtt_client.setBufferSize(16384);  // Config gồm devices + rules nhiều điều kiện (đo ở plan E02 Task 7) // Mở rộng kích thước buffer đọc/ghi gói tin của `PubSubClient` từ mặc định 256 byte lên 16.384 byte (16 KB) để chứa trọn JSON `/config` và chunk `/sync`.
    mqtt_client.setKeepAlive(15);     // KeepAlive 15 giây (Broker phát hiện LWT sau ~22s khi mất nguồn đột ngột) // Đặt chu kỳ ping KeepAlive 15 giây để Broker sớm phát hiện Gateway mất điện/mất mạng (sau 1.5x = 22.5s) và kích hoạt phát LWT.

    // Chuẩn bị LWT payload
    lwt_payload = build_lwt_payload(); // Tạo trước chuỗi JSON LWT (`OFFLINE`) lưu vào `lwt_payload` để hàm `connect()` truyền ngay cho Broker lúc bắt tay MQTT.

    Serial.printf("[MQTT] Cấu hình: Broker=%s:%d, ClientID=%s\n",
                  broker_host.c_str(), broker_port, client_id.c_str()); // In log xác nhận thông tin Broker và `ClientID` vừa nạp ra cổng Serial (không in `mqtt_password`).
}
```

---

## 3. Kết nối Broker, Đăng ký LWT, Subscribe Topics & Gửi `BIRTH` (`connect`)

Hàm `connect()` thực hiện phiên kết nối đầy đủ tới MQTT Broker theo trình tự chuẩn:
1. Nếu đã kết nối sẵn (`mqtt_client.connected()`), trả về `true` ngay lập tức.
2. Gọi `mqtt_client.connect(...)` với `Username = mac`, `Password = mqtt_password`, kèm thông số **LWT** trên `topic_status` với **`QoS = 1`** và **`Retain = true`** (`docs/mqtt-topic.md` Mục 3.4.1).
3. Nếu kết nối thành công, lần lượt đăng ký (`subscribe` **QoS 1**) 4 kênh nhận dữ liệu từ Backend: `config`, `command`, `ota`, và `sync`.
4. Cuối cùng dựng và gửi ngay bản tin **`BIRTH`** (`build_birth_payload()`) lên `topic_status` với **`QoS = 0, Retain = false`** (`docs/mqtt-topic.md` Mục 3.4.2) để đánh dấu Gateway vừa trực tuyến và báo cáo phiên bản firmware/config/rules hiện có.

```cpp
// ============================================================================
// CỤM 3: KẾT NỐI BROKER, ĐĂNG KÝ LWT, SUBSCRIBE 4 TOPIC & PUBLISH BIRTH (`connect`)
// Móc nối: Được gọi trực tiếp khi khởi động hoặc định kỳ từ `MqttHandler::loop()` mỗi `RECONNECT_INTERVAL_MS` (5000ms).
// ============================================================================

// ============================================================
// 2. Kết nối / Tái kết nối
// ============================================================

// Định nghĩa `connect()` thiết lập phiên MQTT với LWT, subscribe các kênh điều khiển/đồng bộ và phát tín hiệu `BIRTH`:
bool MqttHandler::connect() {
    // Kiểm tra nhanh nếu socket MQTT vẫn đang kết nối hợp lệ thì bỏ qua thao tác bắt tay lại:
    if (mqtt_client.connected()) {
        return true; // Trả về `true` báo hiệu kênh MQTT đã sẵn sàng hoạt động.
    }

    Serial.printf("[MQTT] Đang kết nối tới Broker %s:%d... (ClientID: %s)\n",
                  broker_host.c_str(), broker_port, client_id.c_str()); // Ghi log trạng thái bắt đầu thử kết nối Broker kèm `ClientID`.

    // Kết nối với LWT: khi mất kết nối đột ngột, Broker tự publish LWT
    // mqtt-topic.md Mục 3.4.1: LWT QoS=1, Retain=true
    bool connected = mqtt_client.connect(
        client_id.c_str(),       // `id`: Định danh phiên MQTT duy nhất (`controller-{mac}`).
        mac.c_str(),             // Username = MAC // `user`: Tên đăng nhập MQTT là chuỗi MAC 12 ký tự hex của ESP32.
        mqtt_password.c_str(),   // Password = mqtt_code // `pass`: Mật khẩu `mqtt_code` nhận được từ quá trình provisioning.
        topic_status.c_str(),    // LWT topic // `willTopic`: Topic nhận bản tin di chúc khi Gateway mất kết nối bất ngờ (`v1/controllers/{mac}/status`).
        1,                       // LWT QoS = 1 // `willQos`: Đặt QoS 1 cho LWT để đảm bảo Backend nhận được ít nhất một lần thông báo `OFFLINE`.
        true,                    // LWT Retain = true // `willRetain`: Đặt `true` để Broker giữ lại trạng thái `OFFLINE` cuối cùng cho các subscriber nối sau.
        lwt_payload.c_str()      // LWT payload // `willMessage`: Chuỗi JSON LWT đã được build sẵn trong `configure()`.
    );

    // Nếu bắt tay `CONNECT` thất bại (sai credentials, Broker chưa mở, mất Wi-Fi...):
    if (!connected) {
        Serial.printf("[MQTT] Kết nối thất bại! Mã lỗi: %d. Thử lại sau %lu ms.\n",
                      mqtt_client.state(), RECONNECT_INTERVAL_MS); // In mã lỗi nội bộ của `PubSubClient` (ví dụ `-2` connect failed, `5` unauthorized) và chu kỳ thử lại 5000ms.
        return false; // Trả về `false` để `loop()` chờ đủ `RECONNECT_INTERVAL_MS` mới thử lại, không block CPU.
    }

    Serial.println("[MQTT] ✅ Kết nối thành công!"); // Ghi log xác nhận đã thiết lập xong phiên TCP + MQTT với Broker.

    // ---- Subscribe các topic ----
    // config (QoS 1): Nhận cấu hình thiết bị từ Backend
    mqtt_client.subscribe(topic_config.c_str(), 1); // Đăng ký kênh `/config` với QoS 1 để không bỏ sót gói cấu hình thiết bị/luật từ Backend.
    Serial.printf("[MQTT] Subscribed: %s (QoS 1)\n", topic_config.c_str()); // In log xác nhận đã subscribe topic cấu hình.

    // command (QoS 1): Nhận lệnh điều khiển tức thì
    mqtt_client.subscribe(topic_command.c_str(), 1); // Đăng ký kênh `/command` với QoS 1 để đảm bảo lệnh điều khiển từ người dùng đến được Gateway.
    Serial.printf("[MQTT] Subscribed: %s (QoS 1)\n", topic_command.c_str()); // In log xác nhận đã subscribe topic điều khiển.

    // ota (QoS 1): Nhận lệnh cập nhật firmware từ Backend (Task E06)
    mqtt_client.subscribe(topic_ota.c_str(), 1); // Đăng ký kênh `/ota` với QoS 1 để tiếp nhận yêu cầu nâng cấp firmware từ xa.
    Serial.printf("[MQTT] Subscribed: %s (QoS 1)\n", topic_ota.c_str()); // In log xác nhận đã subscribe topic OTA.

    // sync (QoS 1): nhận SYNC_ACK cho các chunk log offline đã gửi (Task E04)
    mqtt_client.subscribe(topic_sync.c_str(), 1); // Đăng ký kênh `/sync` với QoS 1 để nhận các gói xác nhận `SYNC_ACK` từ Backend trong quá trình đồng bộ bù dữ liệu offline.
    Serial.printf("[MQTT] Subscribed: %s (QoS 1)\n", topic_sync.c_str()); // In log xác nhận đã subscribe topic đồng bộ offline.

    // ---- Publish BIRTH status ----
    // mqtt-topic.md Mục 3.4.2: QoS=0, Retain=false (tối ưu tải nhẹ cho ESP32)
    String birth = build_birth_payload(); // Đóng gói JSON `BIRTH` chứa trạng thái online, `FIRMWARE_VERSION`, IP LAN, `configVersion` và `rulesVersion`.
    mqtt_client.publish(topic_status.c_str(), birth.c_str(), false); // Gửi bản tin `BIRTH` lên `topic_status` với `retained = false` (và QoS 0 mặc định của `PubSubClient::publish`).
    Serial.println("[MQTT] Published BIRTH status."); // In log xác nhận hoàn tất chu trình kết nối và báo danh trực tuyến với Cloud.

    return true; // Trả về `true` báo hiệu `MqttHandler` đã kết nối và sẵn sàng xử lý message.
}
```

---

## 4. Vòng lặp duy trì kết nối & Tự động tái kết nối (`loop`)

Hàm `loop()` được gọi liên tục từ vòng lặp chính của firmware. Nó sử dụng kỹ thuật **non-blocking timer** (`now - last_reconnect_attempt >= RECONNECT_INTERVAL_MS`, trong đó `RECONNECT_INTERVAL_MS = 5000` ms) để thử `connect()` mỗi 5 giây khi mất kết nối mà không dùng `delay()` làm treo các tác vụ khác (như `LanServer`, cảm biến hay `RuleEngine`). Phép trừ hai số nguyên không dấu `unsigned long` đảm bảo hoạt động đúng ngay cả khi `millis()` bị tràn 32-bit sau ~49,7 ngày.

```cpp
// ============================================================================
// CỤM 4: VÒNG LẶP DUY TRÌ KẾT NỐI & NON-BLOCKING AUTO-RECONNECT (`loop`)
// Móc nối: Được gọi ở mỗi chu kỳ `loop()` trong `main.cpp` khi thiết bị đang ở chế độ kết nối Wi-Fi STA.
// ============================================================================

// ============================================================
// 3. Loop — duy trì kết nối, auto reconnect
// ============================================================

// Định nghĩa `loop()` kiểm tra trạng thái kết nối, tự động kết nối lại theo chu kỳ 5s hoặc bơm vòng xử lý gói tin `PubSubClient`:
void MqttHandler::loop() {
    // Nếu kết nối tới Broker đang bị ngắt (chưa nối hoặc vừa rớt mạng):
    if (!mqtt_client.connected()) {
        unsigned long now = millis(); // Đọc đồng hồ hệ thống tính bằng mili-giây kể từ lúc ESP32 khởi động.
        // Kiểm tra xem đã đủ khoảng nghỉ 5000ms (`RECONNECT_INTERVAL_MS`) kể từ lần thử kết nối trước hay chưa (phép trừ unsigned an toàn khi tràn `millis()`):
        if (now - last_reconnect_attempt >= RECONNECT_INTERVAL_MS) {
            last_reconnect_attempt = now; // Cập nhật ngay mốc thời gian thử kết nối mới trước khi gọi `connect()` để tránh lặp liên tục nếu kết nối lỗi.
            connect(); // Thử bắt tay lại với Broker, subscribe lại 4 topic và gửi `BIRTH`.
        }
        return; // Thoát sớm khỏi `loop()` vì chưa có kết nối hoạt động, không gọi `mqtt_client.loop()`.
    }
    mqtt_client.loop(); // Khi đã kết nối: xử lý nhận gói tin đến (kích hoạt `static_callback`), gửi ping KeepAlive định kỳ và giải phóng socket `PubSubClient`.
}
```

---

## 5. Callback trung tâm: Che khóa `lanKey` & Điều phối Topic (`on_message`)

Hàm `on_message(...)` là cổng tiếp nhận tập trung toàn bộ bản tin MQTT đi xuống ESP32. Trước khi điều phối theo topic, hàm thực hiện **che giá trị `"lanKey"`** (64 ký tự hex theo `[B08 V4]`) khi in payload ra `Serial` để ngăn lộ khóa xác thực mạng LAN trong nhật ký debug. Sau đó hàm rẽ nhánh theo 4 topic chính:
- `topic_config`: Chuyển payload cho `config_manager.apply_config_from_mqtt(...)`; nếu áp dụng thành công thì dựng `CONFIG_ACK` và gửi lên `topic_status` qua `publish_status(...)`.
- `topic_command`: Giao cho `handle_command(...)`.
- `topic_ota`: Giải mã JSON bằng `ArduinoJson`, đọc các trường OTA với **fallback song song `camelCase` / `snake_case` (`8e5b421`)**, rồi gọi `ota_client->trigger_ota(...)` nếu `ota_client` đã được gắn.
- `topic_sync`: Thực hiện cắt chuỗi an toàn đúng `length` byte thông qua `std::string safe_payload((const char*)payload, length)` (**khắc phục lỗi `MT-13`** — buffer từ `PubSubClient` không bảo đảm kết thúc bằng `'\0'`, nếu truyền thô vào `String` hoặc parser sẽ đọc tràn sang dữ liệu cũ trong buffer 16 KB), rồi chuyển vào `sync_callback` (trong `main.cpp` sẽ gọi `alert_queue.acknowledge(...)` và `bulk_sync_engine.on_message(...)`).

```cpp
// ============================================================================
// CỤM 5: CALLBACK XỬ LÝ MESSAGE ĐẾN — CHE LOG `lanKey` & ĐỊNH TUYẾN THEO TOPIC
// Móc nối: Được gọi từ `static_callback(...)`; định tuyến sang `ConfigManager`, `handle_command()`, `OtaClient` và `sync_callback` (`AlertQueue`/`BulkSyncEngine`).
// ============================================================================

// ============================================================
// 4. Callback xử lý message nhận được
// ============================================================

// Định nghĩa `on_message` tiếp nhận `topic`, vùng nhớ byte `payload` và độ dài thực tế `length` từ `PubSubClient`:
void MqttHandler::on_message(const char* topic, byte* payload, unsigned int length) {
    Serial.printf("[MQTT] Message nhận: topic=%s, size=%u bytes\n", topic, length); // In tên topic và kích thước byte của bản tin vừa nhận ra Serial.
    {
        // [B08 V4] Che giá trị lanKey (64 hex) — không in khóa ra Serial
        static const char kTag[] = "\"lanKey\":\""; // Khai báo chuỗi mồi nhận diện trường JSON `"lanKey":"` (`sizeof(kTag) - 1 = 10` ký tự) không cấp phát heap.
        const char* p = (const char*)payload; // Ép kiểu con trỏ buffer `byte*` sang `const char*` để quét tuần tự từng byte trong phạm vi `length`.
        const char* hit = nullptr; // Con trỏ lưu vị trí bắt đầu của giá trị khóa `lanKey` (ngay sau dấu ngoặc kép mở `"`), mặc định `nullptr` nếu không tìm thấy.
        // Duyệt tìm chuỗi `kTag` trong đúng giới hạn `[0, length)` (không dùng `strstr` vì `payload` không có null-terminator `'\0'`):
        for (unsigned int i = 0; i + sizeof(kTag) - 1 <= length; i++) {
            // So sánh đúng `sizeof(kTag) - 1` byte tại vị trí `p + i`; nếu khớp tức là tìm thấy trường `"lanKey":"`:
            if (memcmp(p + i, kTag, sizeof(kTag) - 1) == 0) { hit = p + i + sizeof(kTag) - 1; break; }
        }
        // Nếu payload không chứa `"lanKey":"`:
        if (!hit) {
            Serial.printf("[MQTT] Payload: %.*s\n", length, p); // In an toàn tối đa `length` ký tự của `p` nhờ specifier `%.*s` (tránh đọc quá biên `payload`).
        } else {
            // Nếu tìm thấy `"lanKey":"`: tính phần đầu `head` trước giá trị khóa và tìm dấu ngoặc kép đóng `"` kết thúc giá trị khóa:
            unsigned int head = (unsigned int)(hit - p); // Độ dài đoạn JSON từ đầu payload cho tới ngay trước ký tự đầu tiên của `lanKey`.
            const char* end = (const char*)memchr(hit, '"', length - head); // Tìm dấu `"` đóng chuỗi giá trị `lanKey` trong phần còn lại của payload (`length - head` byte).
            unsigned int tail_off = end ? (unsigned int)(end - p) : length; // Vị trí bắt đầu phần đuôi sau giá trị khóa (nếu thiếu dấu `"` đóng thì cắt tới `length`).
            Serial.printf("[MQTT] Payload: %.*s***%.*s\n", head, p, length - tail_off, p + tail_off); // In đoạn đầu + `***` thay cho 64 hex của `lanKey` + đoạn JSON còn lại sau dấu `"`.
        }
    }

    String topic_str(topic); // Chuyển `topic` (C-string có null-terminator) sang `String` để so sánh trực tiếp với các biến `topic_*`.

    // Nhánh 1: Bản tin đến từ kênh `/config`:
    if (topic_str == topic_config) {
        // ---- Xử lý Config ----
        bool applied = config_manager.apply_config_from_mqtt((const char*)payload, length); // Giao payload và độ dài cho `ConfigManager` phân tích JSON, lưu LittleFS và cập nhật thiết bị/luật/PIN/lanKey.
        // Nếu cấu hình hợp lệ và được áp dụng thành công:
        if (applied) {
            // Gửi CONFIG_ACK lên topic status
            String ack = config_manager.build_config_ack_json(); // Tạo chuỗi JSON `CONFIG_ACK` mang `configVersion` / `rulesVersion` vừa nạp thành công.
            publish_status(ack); // Gửi phản hồi `CONFIG_ACK` lên kênh `v1/controllers/{mac}/status` để Backend ghi nhận Gateway đã đồng bộ xong cấu hình.
            Serial.println("[MQTT] Đã gửi CONFIG_ACK."); // In log xác nhận đã phát hành `CONFIG_ACK`.
        }
    // Nhánh 2: Bản tin đến từ kênh `/command`:
    } else if (topic_str == topic_command) {
        // ---- Xử lý Command ----
        handle_command((const char*)payload, length); // Chuyển tiếp payload thô kèm `length` cho hàm `handle_command()` phân tích và điều khiển phần cứng.
    // Nhánh 3: Bản tin đến từ kênh `/ota`:
    } else if (topic_str == topic_ota) {
        // ---- Xử lý OTA Update (Task E06) ----
        JsonDocument doc; // Khai báo tài liệu `ArduinoJson` trên heap/stack để giải mã JSON chỉ thị OTA từ Backend.
        DeserializationError err = deserializeJson(doc, payload, length); // Parse JSON trong đúng phạm vi `length` byte (an toàn với buffer không null-terminated).
        // Nếu chuỗi JSON bị lỗi cú pháp hoặc thiếu bộ nhớ:
        if (err) {
            Serial.printf("[MQTT] ❌ Lỗi parse OTA JSON: %s\n", err.c_str()); // In thông báo lỗi parse OTA ra Serial.
            return; // Thoát sớm, không kích hoạt tiến trình OTA khi payload hỏng.
        }

        // Áp dụng quy ước fallback song song `camelCase` | `snake_case` (commit `8e5b421`) để tương thích mọi phiên bản payload Backend:
        String ota_id = doc["otaId"] | (doc["ota_id"] | ""); // Lấy mã phiên OTA ưu tiên khóa `otaId`, fallback sang `ota_id`, mặc định rỗng `""`.
        String target_ver = doc["targetVersion"] | (doc["target_version"] | ""); // Lấy phiên bản firmware đích ưu tiên `targetVersion`, fallback `target_version`, mặc định `""`.
        String firmware_url = doc["firmwareUrl"] | (doc["firmware_url"] | ""); // Lấy URL tải file `.bin` ưu tiên `firmwareUrl`, fallback `firmware_url`, mặc định `""`.
        String checksum = doc["checksumSha256"] | (doc["checksum_sha256"] | ""); // Lấy mã băm SHA-256 kiểm tra toàn vẹn ưu tiên `checksumSha256`, fallback `checksum_sha256`, mặc định `""`.
        size_t size = doc["fileSizeBytes"] | (doc["file_size_bytes"] | 0); // Lấy kích thước file firmware (byte) ưu tiên `fileSizeBytes`, fallback `file_size_bytes`, mặc định `0`.

        // Kiểm tra xem đối tượng `OtaClient` đã được tiêm vào `MqttHandler` hay chưa:
        if (ota_client) {
            ota_client->trigger_ota(ota_id, target_ver, firmware_url, checksum, size); // Giao toàn bộ tham số OTA cho `OtaClient` thực hiện tải, kiểm SHA-256 và flash firmware mới.
        } else {
            Serial.println("[MQTT] ⚠ OtaClient chưa được gắn kết! Bỏ qua lệnh OTA."); // Cảnh báo nếu `ota_client == nullptr` và bỏ qua yêu cầu OTA an toàn.
        }
    // Nhánh 4: Bản tin đến từ kênh `/sync`:
    } else if (topic_str == topic_sync) {
        // ---- [E04] SYNC_ACK (hoặc chunk của chính mình dội lại — engine tự lọc) ----
        // MT-13: Cắt chuỗi đúng độ dài length byte ngay từ đầu, tránh đọc tràn bộ nhớ chưa null-terminated
        // Chỉ xử lý khi `main.cpp` đã đăng ký `sync_callback` (nối tới `AlertQueue::acknowledge` và `BulkSyncEngine::on_message`):
        if (sync_callback) {
            std::string safe_payload((const char*)payload, length); // Sao chép chính xác `length` byte từ `payload` vào `std::string` để đảm bảo có `'\0'` kết thúc chuỗi hợp lệ (fix `MT-13`).
            sync_callback(String(safe_payload.c_str())); // Tạo đối tượng Arduino `String` an toàn từ `safe_payload.c_str()` và chuyển cho callback xử lý `SYNC_ACK` / lọc chunk tự dội.
        }
    // Nhánh mặc định: Topic không nằm trong 4 kênh đăng ký xử lý:
    } else {
        Serial.printf("[MQTT] Topic không xử lý: %s\n", topic); // Ghi log cảnh báo khi nhận được message từ một topic lạ không khớp kênh nào.
    }
}
```

---

## 6. Xử lý lệnh điều khiển thiết bị & Phản hồi Reported State (`handle_command`)

Hàm `handle_command(...)` giải mã bản tin JSON trên kênh `/command` theo chuẩn `docs/mqtt-topic.md` Mục 3.2:
- Đọc `deviceId` (có fallback sang `device_id` theo quy ước song song `camelCase` / `snake_case`) và đối tượng `command`.
- Nếu hợp lệ, gọi `driver_registry.execute_command(device_id, command)` để điều khiển chân GPIO / driver tương ứng.
- Nếu thực thi thành công (`ok == true`), kiểm tra xem driver có phải là actuator (`driver->is_actuator()`) hay không; nếu đúng thì trích xuất trạng thái hiện tại qua `driver->serialize_state(reported)` và gửi ngay `reported state` lên kênh `telemetry` để Cloud cập nhật UI đồng bộ tức thì.

```cpp
// ============================================================================
// CỤM 6: XỬ LÝ LỆNH ĐIỀU KHIỂN ACTUATOR & PHẢN HỒI REPORTED STATE (`handle_command`)
// Móc nối: Được gọi từ nhánh `topic_command` trong `on_message()`; gọi `DriverRegistry` và `publish_reported_state()`.
// ============================================================================

// ============================================================
// 5. Xử lý lệnh điều khiển (Command)
// ============================================================

// Định nghĩa `handle_command` phân tích JSON lệnh điều khiển và thực thi xuống driver phần cứng:
void MqttHandler::handle_command(const char* payload, unsigned int length) {
    // Parse command JSON theo mqtt-topic.md Mục 3.2
    JsonDocument doc; // Khởi tạo `JsonDocument` để chứa cây JSON của lệnh điều khiển.
    DeserializationError err = deserializeJson(doc, payload, length); // Parse đúng `length` byte từ buffer `payload` vào `doc`.
    // Nếu payload không phải JSON hợp lệ:
    if (err) {
        Serial.printf("[MQTT] Lỗi parse command JSON: %s\n", err.c_str()); // In lý do lỗi parse JSON ra Serial.
        return; // Dừng xử lý lệnh hỏng.
    }

    String device_id = ""; // Khởi tạo chuỗi `device_id` rỗng trước khi trích xuất theo 2 biến thể tên khóa.
    // Hỗ trợ cả `camelCase` (`deviceId`) lẫn `snake_case` (`device_id`) bằng kiểm tra kiểu `.is<const char*>()`:
    if (doc["deviceId"].is<const char*>()) {
        device_id = doc["deviceId"].as<const char*>(); // Đọc ID thiết bị từ khóa chuẩn `deviceId`.
    } else if (doc["device_id"].is<const char*>()) {
        device_id = doc["device_id"].as<const char*>(); // Fallback sang khóa `device_id` nếu bản tin dùng `snake_case`.
    }
    JsonObject command = doc["command"]; // Trích xuất object con `"command"` chứa các thông số điều khiển (ví dụ `{"power": true}` hoặc độ sáng/tốc độ).

    // Kiểm tra điều kiện bắt buộc: phải có cả `device_id` khác rỗng và object `command` hợp lệ:
    if (device_id.length() == 0 || command.isNull()) {
        Serial.println("[MQTT] Command thiếu deviceId hoặc command object."); // Báo lỗi thiếu trường bắt buộc ra Serial.
        return; // Không gọi xuống `DriverRegistry` khi thiếu dữ liệu.
    }

    Serial.printf("[MQTT] Nhận lệnh cho device '%s'\n", device_id.c_str()); // Ghi log thông báo chuẩn bị thực thi lệnh cho thiết bị `device_id`.

    // Thực thi lệnh qua DriverRegistry
    bool ok = driver_registry.execute_command(device_id, command); // Tìm driver theo `device_id` và áp dụng trạng thái mới từ `command` ra phần cứng.

    // Nếu điều khiển phần cứng thành công:
    if (ok) {
        // Publish reported state phản hồi theo mqtt-topic.md Mục 3.3
        BaseDriver* driver = driver_registry.get_driver_by_id(device_id); // Tra cứu lại con trỏ `BaseDriver*` để đọc trạng thái thực tế sau khi thi hành.
        // Chỉ phản hồi `reported state` nếu tìm thấy driver và driver đó thuộc nhóm thiết bị chấp hành (`is_actuator()`):
        if (driver && driver->is_actuator()) {
            JsonDocument reported_doc; // Khai báo `JsonDocument` mới chứa snapshot trạng thái vừa cập nhật của actuator.
            JsonObject reported = reported_doc.to<JsonObject>(); // Chuyển `reported_doc` thành `JsonObject` rỗng để truyền vào `serialize_state`.
            driver->serialize_state(reported); // Yêu cầu driver tự điền các cặp key/value trạng thái hiện tại vào `reported`.
            publish_reported_state(device_id, reported); // Đẩy bản tin `reported` lên `topic_telemetry` để Backend/App biết lệnh đã tác động thành công.
            Serial.printf("[MQTT] Lệnh thực thi OK, đã publish reported state cho '%s'.\n",
                          device_id.c_str()); // Ghi log xác nhận hoàn tất chu trình điều khiển và báo cáo lại trạng thái.
        }
    } else {
        Serial.printf("[MQTT] ❌ Thực thi lệnh thất bại cho device '%s'.\n", device_id.c_str()); // Ghi log lỗi nếu `device_id` không tồn tại hoặc tham số lệnh không hợp lệ.
    }
}
```

---

## 7. Publish Telemetry, Reported State & Status (`publish_telemetry`, `publish_reported_state`, `publish_status`)

Cụm 3 hàm publish hướng lên (uplink) đều sử dụng **QoS 0** (`retain = false`) nhằm tối ưu bộ nhớ và băng thông cho ESP32:
- `publish_telemetry`: Đóng gói `{ deviceId, telemetry, timestamp }` cho dữ liệu cảm biến tần suất cao gửi lên `topic_telemetry`.
- `publish_reported_state`: Đóng gói `{ deviceId, reported, timestamp }` gửi chung trên `topic_telemetry` (`docs/mqtt-topic.md` Mục 3.3) sau khi actuator thực thi lệnh.
- `publish_status`: Gửi thẳng chuỗi JSON đã dựng sẵn (như `CONFIG_ACK`, `OTA_STATUS`) lên `topic_status`.

```cpp
// ============================================================================
// CỤM 7: CÁC HÀM PUBLISH UPLINK — TELEMETRY, REPORTED STATE & STATUS (QoS 0)
// Móc nối: Được gọi từ `main.cpp` (sensor loop), `handle_command()`, `on_message()` (`CONFIG_ACK`) và `ota_client` (`status_callback`).
// ============================================================================

// ============================================================
// 6. Publish telemetry (Sensor)
// ============================================================

// Định nghĩa `publish_telemetry` đóng gói số đo cảm biến và gửi lên kênh `v1/controllers/{mac}/telemetry`:
bool MqttHandler::publish_telemetry(const String& device_id, JsonObject& telemetry_data) {
    // mqtt-topic.md Mục 3.3: payload có deviceId, telemetry, timestamp
    // QoS 0 cho sensor telemetry (tần suất cao, chấp nhận mất vài bản tin)
    JsonDocument doc; // Tạo tài liệu JSON chứa gói tin telemetry chuẩn.
    doc["deviceId"] = device_id; // Gắn mã định danh thiết bị cảm biến vào trường `deviceId`.
    doc["telemetry"] = telemetry_data; // Gắn object chứa các cặp thông số đo (ví dụ `temperature`, `humidity`) vào trường `telemetry`.
    doc["timestamp"] = millis(); // Gắn dấu thời gian uptime hiện tại (`millis()`) của ESP32.

    String output; // Khai báo chuỗi đích chứa JSON sau khi tuần tự hóa.
    serializeJson(doc, output); // Tuần tự hóa `doc` thành chuỗi JSON gọn vào `output`.

    return mqtt_client.publish(topic_telemetry.c_str(), output.c_str()); // Gửi lên `topic_telemetry` với QoS 0, `retained = false` và trả về kết quả thành công/thất bại.
}

// ============================================================
// 7. Publish reported state (Actuator)
// ============================================================

// Định nghĩa `publish_reported_state` gửi trạng thái thực tế của thiết bị chấp hành lên kênh `v1/controllers/{mac}/telemetry`:
bool MqttHandler::publish_reported_state(const String& device_id, JsonObject& reported_state) {
    // mqtt-topic.md Mục 3.3: payload actuator có deviceId, reported, timestamp (QoS 0)
    JsonDocument doc; // Tạo tài liệu JSON chứa gói tin phản hồi trạng thái actuator.
    doc["deviceId"] = device_id; // Gắn mã định danh actuator vào trường `deviceId`.
    doc["reported"] = reported_state; // Gắn object trạng thái hiện tại sau khi thực thi lệnh vào trường `reported`.
    doc["timestamp"] = millis(); // Gắn dấu thời gian `millis()` tại thời điểm báo cáo trạng thái.

    String output; // Khai báo chuỗi đích để tuần tự hóa JSON.
    serializeJson(doc, output); // Chuyển đổi `doc` sang chuỗi JSON lưu vào `output`.

    return mqtt_client.publish(topic_telemetry.c_str(), output.c_str(), false); // Publish lên `topic_telemetry` với `retained = false` (QoS 0) và trả về boolean kết quả.
}

// ============================================================
// 8. Publish trạng thái (Status)
// ============================================================

// Định nghĩa `publish_status` gửi các thông điệp trạng thái điều khiển/vận hành (`CONFIG_ACK`, `OTA_STATUS`, ...) lên `topic_status`:
bool MqttHandler::publish_status(const String& json_payload) {
    // mqtt-topic.md Mục 3.4: QoS 0 cho CONFIG_ACK / OTA_STATUS (tiết kiệm tài nguyên cho ESP32)
    return mqtt_client.publish(topic_status.c_str(), json_payload.c_str(), false); // Gửi nguyên chuỗi `json_payload` lên `v1/controllers/{mac}/status` với `retained = false` (QoS 0).
}
```

---

## 8. Đóng gói Payload `LWT` & `BIRTH` (`build_lwt_payload`, `build_birth_payload`)

Hai hàm `const` này tạo JSON cho hai sự kiện đối lập trên kênh `status`:
- `build_lwt_payload()` (`docs/mqtt-topic.md` Mục 3.4.1): Đóng gói bản tin di chúc `event = "LWT"`, `isOnline = false`, `reason = "CONNECTION_LOST"`. Giá trị này được Broker giữ sẵn từ lúc `connect()` (QoS 1, Retain = true) để phát đi khi Gateway đột ngột mất kết nối.
- `build_birth_payload()` (`docs/mqtt-topic.md` Mục 3.4.2): Đóng gói bản tin khai sinh `event = "BIRTH"`, `isOnline = true`, `connectivityMode = "ONLINE"`, kèm `firmwareVersion`, địa chỉ IP LAN hiện tại (`WiFi.localIP().toString()`), `configVersion` và `rulesVersion` lấy từ `ConfigManager`.

```cpp
// ============================================================================
// CỤM 8: ĐÓNG GÓI PAYLOAD HIỆN DIỆN LWT (OFFLINE) & BIRTH (ONLINE)
// Móc nối: `build_lwt_payload()` gọi trong `configure()`; `build_birth_payload()` gọi trong `connect()` và `request_config_refresh()`.
// ============================================================================

// ============================================================
// 9. Build LWT payload — mqtt-topic.md Mục 3.4.1
// ============================================================

// Định nghĩa hàm `const` tạo chuỗi JSON LWT báo hiệu Gateway mất kết nối bất ngờ:
String MqttHandler::build_lwt_payload() const {
    JsonDocument doc; // Khởi tạo `JsonDocument` để dựng bản tin LWT.
    doc["event"] = "LWT"; // Gắn loại sự kiện `"LWT"` (Last Will and Testament) để Backend phân biệt với `BIRTH` hoặc `CONFIG_ACK`.
    doc["isOnline"] = false; // Đánh dấu trạng thái trực tuyến là `false` (OFFLINE).
    doc["reason"] = "CONNECTION_LOST"; // Ghi rõ lý do mất kết nối là `"CONNECTION_LOST"` khi Broker hết thời gian chờ KeepAlive.
    doc["timestamp"] = millis(); // Gắn mốc `millis()` tại thời điểm build payload LWT (trong `configure()`).

    String output; // Khai báo chuỗi kết quả chứa JSON LWT.
    serializeJson(doc, output); // Tuần tự hóa `doc` thành chuỗi JSON lưu vào `output`.
    return output; // Trả về chuỗi JSON LWT để lưu vào member `lwt_payload`.
}

// ============================================================
// 10. Build BIRTH payload — mqtt-topic.md Mục 3.4.2
// ============================================================

// Định nghĩa hàm `const` tạo chuỗi JSON `BIRTH` báo danh Gateway đã trực tuyến và cung cấp thông tin phiên bản hiện hành:
String MqttHandler::build_birth_payload() const {
    JsonDocument doc; // Khởi tạo `JsonDocument` để dựng bản tin `BIRTH`.
    doc["event"] = "BIRTH"; // Gắn loại sự kiện `"BIRTH"` theo `docs/mqtt-topic.md` Mục 3.4.2.
    doc["isOnline"] = true; // Đánh dấu Gateway đã trực tuyến (`true`).
    doc["connectivityMode"] = "ONLINE"; // Báo chế độ kết nối hiện tại là `"ONLINE"` (đã kết nối Cloud qua MQTT).
    doc["firmwareVersion"] = FIRMWARE_VERSION; // Gắn phiên bản firmware hiện tại (`"1.0.0"` khai báo trong `mqtt_handler.h`) để Backend đối chiếu khi quản lý OTA.
    doc["ipAddress"] = WiFi.localIP().toString(); // Lấy địa chỉ IPv4 nội bộ hiện tại do router cấp cho ESP32 ở chế độ STA.
    doc["configVersion"] = config_manager.get_config_version(); // Đọc phiên bản cấu hình hiện đang lưu trên Gateway từ `ConfigManager`.
    doc["rulesVersion"] = config_manager.get_rules_version(); // Đọc phiên bản tập luật tự động ngoại tuyến hiện đang lưu từ `ConfigManager`.
    doc["timestamp"] = millis(); // Gắn dấu thời gian `millis()` tại thời điểm phát hành `BIRTH`.

    String output; // Khai báo chuỗi kết quả chứa JSON `BIRTH`.
    serializeJson(doc, output); // Tuần tự hóa `doc` thành chuỗi JSON vào `output`.
    return output; // Trả về chuỗi JSON `BIRTH` để gửi lên `topic_status`.
}
```

---

## 9. Kênh đồng bộ Offline & Yêu cầu làm mới cấu hình (`publish_sync`, `request_config_refresh`)

Hai phương thức cuối cùng phục vụ luồng đồng bộ bù dữ liệu ngoại tuyến (**Task E04**):
- `publish_sync(const String& json_payload)`: Đẩy từng chunk bản ghi log ngoại tuyến (hoặc gói cảnh báo từ `AlertQueue`) lên `topic_sync` với `retained = false` (QoS 0). Vì `PubSubClient` có giới hạn bộ đệm `16384` byte và sẽ trả về `false` nếu bản tin vượt quá ngưỡng này, tầng gọi (`BulkSyncEngine`) tự chịu trách nhiệm chia nhỏ chunk theo byte trước khi gọi `publish_sync`.
- `request_config_refresh()`: Dựng lại một bản tin `BIRTH` mới nhất (mang `configVersion` và `rulesVersion`) và gửi lên `topic_status` nhằm báo hiệu cho Backend sau khi hoàn tất quá trình đồng bộ bù offline.

```cpp
// ============================================================================
// CỤM 9: KÊNH ĐỒNG BỘ OFFLINE `/sync` & YÊU CẦU LÀM MỚI CẤU HÌNH (`publish_sync`, `request_config_refresh`)
// Móc nối: Được gọi bởi `BulkSyncEngine` và `AlertQueue::tick(...)` trong phân hệ `firmware/src/offline/` khi có mạng trở lại.
// ============================================================================

// ============================================================
// [E04] Kênh sync
// ============================================================

// Định nghĩa `publish_sync` gửi một chunk JSON log ngoại tuyến hoặc gói cảnh báo lên kênh `v1/controllers/{mac}/sync`:
bool MqttHandler::publish_sync(const String& json_payload) {
    // PubSubClient chỉ publish QoS 0 và trả false nếu payload vượt buffer (16384) → engine chia chunk theo byte.
    return mqtt_client.publish(topic_sync.c_str(), json_payload.c_str(), false); // Publish lên `topic_sync` với `retained = false` (QoS 0); trả về `false` nếu mất kết nối hoặc payload vượt 16.384 byte.
}

// Định nghĩa `request_config_refresh` gửi lại bản tin `BIRTH` lên `topic_status` sau khi đồng bộ offline xong:
bool MqttHandler::request_config_refresh() {
    String birth = build_birth_payload(); // Tạo lại payload `BIRTH` mới nhất mang `configVersion` và `rulesVersion` hiện tại trên Gateway.
    return mqtt_client.publish(topic_status.c_str(), birth.c_str(), false); // Gửi bản tin `BIRTH` lên `topic_status` với `retained = false` (QoS 0) và trả về kết quả gửi.
}
```
