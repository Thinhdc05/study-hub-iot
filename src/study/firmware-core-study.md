# Firmware ESP32 lõi & Ngoại tuyến · E01–E05 / Hardening

Firmware trên ESP32 là tầng sát phần cứng nhất của hệ thống UPJ Grad IoT: nó trực tiếp đọc điện áp cảm biến, đóng ngắt rơ-le, giữ cấu hình qua mất điện và tự vận hành khi Internet hoặc router Wi-Fi gặp sự cố. Bài học này chia thành hai phần nối tiếp nhau: **Track 1 (Lõi Firmware E01 / MQTT)** đi từ vòng đời `setup()` / `loop()`, phân vùng Flash 188 KiB, cơ chế lưu cấu hình transactional, lớp trừu tượng HAL + 7 driver đến `MqttHandler` và các chốt chặn QA Hardening; **Track 2 (Ngoại tuyến, Cảnh báo & Portal)** kết nối sâu sang bộ lọc deadband `E03`, đồng bộ bù `BulkSyncEngine` + hàng đợi cảnh báo `AlertQueue`, bus UDP LAN 5055 + `RuleEngine` đa phòng và cổng web nhúng `PROGMEM` + SoftAP `192.168.4.1`.

Mỗi phần dưới đây giải thích rõ **tệp nào gọi tệp nào, dữ liệu đi qua cấu trúc nào và vì sao phần cứng buộc phải thiết kế như vậy**. Để đọc từng dòng C++ thực tế kèm chú thích móc nối, hãy chuyển sang tab **Core** ở thanh phía trên.

## Core 1 · Vòng đời setup() & loop() — Từ bật nguồn đến tự chủ offline

Khác với Spring Boot chỉ phản hồi thụ động khi có HTTP request hoặc bản tin MQTT, vi điều khiển ESP32 chạy theo mô hình **chủ động vô hạn**: hàm `setup()` chạy đúng một lần khi cấp điện hoặc reset, sau đó `loop()` quay liên tục hàng nghìn lượt mỗi giây để giữ kết nối, phục vụ Web Portal cục bộ, kiểm tra thời hạn đồng bộ và đọc cảm biến theo chu kỳ.

### Thứ tự khởi động Offline-First trong `setup()`

Điểm sống còn của `firmware/src/main.cpp` là **nạp toàn bộ cấu hình từ Flash trước khi chạm tới Wi-Fi hay MQTT**:

```mermaid
flowchart TD
    BOOT["Cấp điện / Reset ESP32"] --> LFS["1. ConfigManager::init() mở LittleFS\nRollback nếu còn /config_tx.active"]
    LFS --> CFG["Nạp /config.json -> DriverRegistry\nNạp rescue_pin, space_name, /lan_key.txt"]
    CFG --> RULE["2. RuleEngine::init() nạp /rules_offline.json\n3. OfflineQueue::begin() & AlertQueue::begin()"]
    RULE --> PROV["4. ProvisionManager kiểm tra phân vùng prov\nĐọc Wi-Fi & server_url vào NVS"]
    PROV --> WIFI{"5. connect_wifi()\ntối đa 15 giây"}
    WIFI -- "Thành công" --> ACT["Activate controller nếu có token\nĐồng bộ NTP, mDNS, LanServer, LanSensorBus, MqttHandler"]
    WIFI -- "Mất Wi-Fi / Timeout" --> AP["Offline L2: start_softap_rescue()\nPhát Wi-Fi UPJ-Gateway-XXXXXX (192.168.4.1)\nMở LanServer (mode = SOFTAP)"]
```

1. **Mất điện có mạng hay mất điện mất cả Internet, ESP32 vẫn tự chạy được luật cũ:** Vì `ConfigManager::init()`, `RuleEngine::init()` và `OfflineQueue::begin()` đều chạy xong từ LittleFS trước bước `connect_wifi()`, phần cứng (`RelayDriver`, `DHTDriver`...) đã sẵn sàng ngay cả khi router tắt nguồn.
2. **Offline L2 tự động mở SoftAP:** Nếu `connect_wifi()` thất bại sau 15 giây, `start_softap_rescue()` cấu hình IP tĩnh `192.168.4.1` cho Access Point `UPJ-Gateway-<6 hex cuối MAC>`, chuyển `LanServer` sang chế độ `"SOFTAP"` và **không tắt WebServer** ngay cả khi mất mạng.

### Nhịp điều phối trong `loop()`

Trong `loop()`, `main.cpp` tránh tuyệt đối hàm `delay()` dài (trừ bước nhường ngắn khi OTA) để giữ độ phản hồi cho HTTP Portal và UDP LAN:

| Nhiệm vụ trong `loop()` | Điều kiện hoặc chu kỳ | Móc nối sang module khác |
| :--- | :--- | :--- |
| Nhường OTA | `if (ota_client.is_running())` | Ngưng mọi tác vụ phụ, nhường băng thông và Flash cho `OtaClient` tải chunk 4 KB ở Core 0. |
| Phục vụ cổng cứu hộ | Mỗi vòng lặp | `lan_server.handle_client()` luôn chạy ở cả chế độ `LAN` và `SOFTAP`. |
| Giám sát Wi-Fi & tự nối lại | Mỗi `30.000 ms` nếu mất Wi-Fi | Tự thử nối lại router ở chế độ `WIFI_AP_STA` mà không tắt SoftAP đang phục vụ người dùng; khi có Wi-Fi lại thì bật lại `MdnsManager` và `LanSensorBus`. |
| Bắt cạnh MQTT `offline → online` | So sánh `mqtt_now` với `mqtt_was_connected` | Khi vừa nối lại MQTT: reset `OfflineTelemetryFilter`, gọi `bulk_sync.on_connected()`, cập nhật `alert_queue.tick()`. |
| Đọc cảm biến & phát dữ liệu | Mỗi `5.000 ms` (`read_sensors_and_run_rules()`) | Đọc mọi sensor từ `DriverRegistry` → đẩy vào `RuleEngine` → nếu MQTT online thì publish telemetry; nếu offline thì lọc qua `OfflineTelemetryFilter` trước khi đẩy `OfflineQueue` → broadcast UDP `TEL` qua `LanSensorBus`. |

## Core 2 · ConfigManager & Phân vùng LittleFS 188 KiB

ESP32-WROOM-32 trên mạch chuẩn có **4 MB (4.096 KiB) Flash SPI**, nhưng không phải toàn bộ 4 MB đó đều dùng để lưu file cấu hình và log. Trong `firmware/partitions.csv`, Thái đã chia bảng phân vùng phục vụ đồng thời Dual-OTA (`E06`) và cấp phát Web Serial (`ProvisionManager`):

| Phân vùng | Offset | Kích thước | Vai trò trong hệ thống |
| :--- | :--- | :--- | :--- |
| `nvs` | `0x9000` | `0x5000` (20 KiB) | Lưu Wi-Fi SSID/password, `server_url`, `mqtt_host`, `mqtt_port`, `mqtt_code` lâu dài. |
| `otadata` | `0xe000` | `0x2000` (8 KiB) | Con trỏ xác định chip boot từ `app0` hay `app1`. |
| `app0` & `app1` | `0x10000` & `0x1F0000` | `0x1E0000` (~1,875 MiB × 2) | Chứa mã thực thi firmware + HTML Portal nhúng `PROGMEM` (luân phiên khi OTA). |
| `prov` | `0x3D0000` | `0x1000` (4 KiB) | Vùng nhận payload cấu hình đầu tiên (`GWC1` + JSON + CRC32) từ Web Serial rồi tự xóa sau khi nạp vào NVS. |
| `spiffs` (mount LittleFS) | `0x3D1000` | `0x2F000` (**188 KiB**) | Lưu `/config.json`, `/rules_offline.json`, `/offline_queue.jsonl`, thư mục `/alertq/` và `/lan_key.txt`. |

### Vì sao lưu `config.json` cần giao dịch `.tmp` + `.bak` + `/config_tx.active`?

Nếu mở `/config.json` để ghi đè trực tiếp mà giữa chừng bị cúp điện hoặc watchdog reset, file cũ bị cắt cụt và file mới chưa ghi xong → ESP32 khởi động lại sẽ không biết chân GPIO nào nối relay hay cảm biến. `ConfigManager` (`firmware/src/config/config_manager.cpp`) áp dụng cơ chế ghi **transactional** gồm 5 bước:

```mermaid
sequenceDiagram
    participant M as MqttHandler / Cloud
    participant C as ConfigManager
    participant L as LittleFS (188 KiB)
    participant D as DriverRegistry
    M->>C: apply_config_from_mqtt(json)
    C->>C: validate_devices() & chụp saved_actuator_states (MT-14)
    C->>L: stage_file() ghi /config.json.tmp & /rules_offline.json.tmp
    C->>L: begin_transaction() tạo marker /config_tx.active
    C->>L: promote_staged_file() đổi file cũ -> .bak, đổi .tmp -> file chính
    C->>D: clear_all() rồi apply_devices()
    alt Đăng ký driver thành công
        C->>D: Khôi phục trạng thái ON/OFF đã chụp cho thiết bị còn tồn tại
        C->>L: commit_transaction_files() xóa .bak và /config_tx.active
    else Lỗi phần cứng hoặc mất điện giữa chừng
        C->>L: rollback_transaction_files() phục hồi .bak về file chính
    end
```

1. **Khi khởi động lại sau sập nguồn:** `ConfigManager::init()` kiểm tra `LittleFS.exists("/config_tx.active")`. Nếu marker còn tồn tại (tức lần ghi trước chết giữa chừng), firmware gọi ngay `rollback_transaction_files()` để đưa file `.bak` an toàn trở lại trước khi đọc `/config.json`.
2. **Chống nháy relay khi chỉ đổi luật (`apply_rules_only()`):** Khi `configVersion` không đổi nhưng `rulesVersion` tăng lên, `ConfigManager` chỉ ghi riêng `/rules_offline.json` và trả về mà **không động tới `DriverRegistry`**, giữ nguyên điện áp chân GPIO của mọi thiết bị đang chạy.
3. **Bảo toàn trạng thái khi hot-reload cấu hình thiết bị (`MT-14`):** Trước khi gọi `clear_all()` để dựng lại danh sách driver mới, `apply_config_from_mqtt()` chụp toàn bộ trạng thái hiện tại của các actuator (`saved_actuator_states`) và phát lại lệnh cho những thiết bị vẫn còn tồn tại sau khi nạp xong.
4. **Lưu bền vững `rescue_pin`, `space_name` và `lanKey`:** Mã PIN cứu hộ cấp System (#76), tên phòng `space_name` (#78 — giữ lại tên phòng cũ nếu bản tin mới trên cùng `controllerId` không gửi kèm) được ghi vào `/config.json`, còn khóa đối xứng UDP LAN 32 byte lưu riêng ở `/lan_key.txt`.

## Core 3 · Lớp trừu tượng HAL & 7 Driver phần cứng

Để `main.cpp`, `ConfigManager`, `RuleEngine` và `LanServer` không phải viết câu lệnh rẽ nhánh `if (type == "RELAY") ... else if (type == "SERVO") ...` ở khắp nơi, firmware áp dụng **Hardware Abstraction Layer (HAL)** theo mẫu đa hình OOP trong `firmware/src/drivers/`.

### Hợp đồng `BaseDriver` và IoC Container `DriverRegistry`

- **`BaseDriver` (`base_driver.h`):** Khai báo 3 hàm thuần ảo bắt buộc mọi linh kiện tự triển khai (`init()`, `is_sensor()`, `is_actuator()`) và 4 hàm ảo tùy chọn (`execute_command()`, `get_state()`, `serialize_state()`, `read_telemetry()`). Destructor ảo `virtual ~BaseDriver() = default` đảm bảo `std::unique_ptr<BaseDriver>` giải phóng sạch vùng nhớ của lớp con khi `clear_all()` chạy.
- **`DriverRegistry` (`driver_registry.h` / `driver_registry.cpp`):** Quản lý hai bảng ánh xạ `drivers_by_id` (từ `device_id` sang `std::unique_ptr<BaseDriver>`) và `pin_to_device_id` (để phát hiện trùng chân vật lý ngay khi kiểm tra).

### Chốt chặn an toàn GPIO trong `validate_gpio_for_driver()`

ESP32 DevKit có nhiều nhóm chân đặc thù nếu gán sai sẽ treo chip hoặc hỏng thiết bị ngoại vi. `DriverRegistry::validate_gpio_for_driver()` chặn cứng ngay tại tầng firmware (đồng bộ với Backend):

| Nhóm chân GPIO | Đặc tính vật lý trên ESP32 | Quy tắc xử lý trong `driver_registry.cpp` |
| :--- | :--- | :--- |
| **GPIO 6 – 11** | Nối trực tiếp với chip **SPI Flash** chứa chương trình. | **Cấm tuyệt đối** mọi driver (`FLASH_PINS`). Cấu hình vào các chân này làm treo MCU tức thì. |
| **GPIO 34, 35, 36, 39** | Chân **chỉ đọc (Input-only)**, không có mạch transistor kéo mức ra (`INPUT_ONLY_PINS`). | **Cấm** gán cho `RELAY_DIGITAL`, `SERVO`, `BUZZER`. Chỉ dùng được cho cảm biến. |
| **ADC2 (0, 2, 4, 12–15, 25–27)** | Bộ chuyển đổi tương tự-số **ADC2 bị xung đột tài nguyên khi bật Wi-Fi**. | **Cấm (`MT-11`):** `MQ2_GAS` và `LDR_ANALOG` bắt buộc dùng **ADC1 (`32, 33, 34, 35, 36, 39`)**, trả `false` ngay nếu cấu hình sai. |
| **GPIO 13** | Chân GPIO xuất/nhập bình thường. | Đã gỡ bỏ đoạn hardcode ép `pin == 13` thành Servo (PR #73), tránh phát xung PWM 50 Hz lên cuộn hút rơ-le cơ. |

### Bảng 7 Driver phần cứng thực tế trong hệ thống

| Driver (`driver_type`) | Tệp nguồn | Loại | Chi tiết triển khai quan trọng |
| :--- | :--- | :--- | :--- |
| **`DHT22`** | `dht_driver.h` | Sensor | Cache mẫu đọc và ép khoảng cách đọc tối thiểu `2.000 ms` (`DHT22_MIN_INTERVAL_MS`) theo datasheet để tránh trả `NaN`. |
| **`MQ2_GAS`** | `mq2_driver.h` | Sensor | Đọc `analogRead()` 12-bit (`0..4095`), ánh xạ sang `gas_ppm` (`0..10000`) và xuất thêm trường thô `gas_adc` (PR #80) để lọc deadband ADC chính xác. |
| **`LDR_ANALOG`** | `ldr_driver.h` | Sensor | Đọc `analogRead()` quy đổi sang `light_lux` (`0..1000`) và xuất thêm `light_adc` (PR #80) cho bộ lọc deadband offline. |
| **`PIR_MOTION`** | `pir_driver.h` | Sensor | Đọc mức logic `digitalRead()` xuất `motion: "DETECTED"` hoặc `"CLEAR"`. |
| **`RELAY_DIGITAL`** | `relay_driver.h` | Actuator | Hỗ trợ `active_low` (thông dụng trên mạch relay kích mức thấp) và chuẩn hóa lệnh `power: ON/OFF`. |
| **`BUZZER`** | `buzzer_driver.h` | Actuator | Dùng `digitalWrite()` thay cho `tone()` để **không chiếm kênh PWM LEDC** của Servo; nhận `state: BEEP/SILENT`, `power: ON/OFF`, `alert: true/false`, có `~BuzzerDriver()` tự tắt còi khi hủy driver. |
| **`SERVO`** | `servo_driver.h` | Actuator | Dùng `ESP32Servo` PWM 50 Hz (`500..2400 µs`), nhận `power: ON/OFF` (`open_angle`/`close_angle`) và `angle: 0..180`. |

## Core 4 · MqttHandler, Chuẩn hóa snake_case & Chống tràn bộ đệm

`MqttHandler` (`firmware/src/mqtt/mqtt_handler.cpp`) bọc thư viện `PubSubClient` làm cầu nối dữ liệu giữa ESP32 và Broker. Mỗi Gateway xác thực bằng cặp `username = mac_address` (12 ký tự hex viết hoa không dấu `:`) và `password = mqtt_code` cấp khi claim trên Web.

### 5 luồng Topic & cơ chế LWT / BIRTH

| Topic | Chiều | QoS / Retain | Mục đích & xử lý |
| :--- | :--- | :--- | :--- |
| `v1/controllers/{mac}/status` | ESP32 → Cloud | LWT: `QoS 1, retain=true` · BIRTH/ACK: `QoS 0, retain=false` | Broker tự phát **LWT** `{"event":"OFFLINE"}` nếu ESP32 đứt phiên đột ngột; khi vừa kết nối, `connect()` gửi **BIRTH** kèm `firmwareVersion`, `ip_address` (`99f780e`), `configVersion`, `rulesVersion`. |
| `v1/controllers/{mac}/config` | Cloud → ESP32 | `QoS 1, retain=false` | Nhận JSON cấu hình hệ thống + luật (`16.384` byte buffer), nạp qua `ConfigManager`, sau đó gửi `CONFIG_ACK` lên `status`. |
| `v1/controllers/{mac}/command` | Cloud → ESP32 | `QoS 1, retain=false` | Nhận lệnh điều khiển thiết bị, thực thi qua `DriverRegistry::execute_command()`, ghi ActionLog và gửi `reported` lên `telemetry`. |
| `v1/controllers/{mac}/telemetry` | ESP32 → Cloud | `QoS 0, retain=false` | Đẩy số đo cảm biến định kỳ hoặc trạng thái chấp hành `reported` sau mỗi lệnh. |
| `v1/controllers/{mac}/sync` | Hai chiều | `QoS 1, retain=false` | ESP32 gửi chunk log (`E03/E04`) hoặc `ALERT_SYNC` (`PR #74`); Backend trả về `SYNC_ACK` hoặc `ALERT_ACK`. |
| `v1/controllers/{mac}/ota` | Cloud → ESP32 | `QoS 1` | Nhận `otaId`, `targetVersion`, `firmwareUrl`, `checksumSha256`, `fileSizeBytes` đẩy sang `OtaClient`. |

### Ba điểm gia cố quan trọng trong `mqtt_handler.cpp`

1. **Chuẩn hóa payload lệnh `snake_case` kèm fallback 2 chiều (`8e5b421`):** Trong `handle_command()`, firmware đọc linh hoạt cả `deviceId` lẫn `device_id`, đồng thời ở `ConfigManager` cũng đọc song song `configVersion`/`config_version`, `rulesVersion`/`rules_version`, `spaceName`/`space_name`, `rescuePin`/`rescue_pin`. Nhờ vậy firmware và Backend không bị gãy hợp đồng khi nâng cấp lệch phiên bản.
2. **Chống đọc tràn bộ đệm (Buffer Over-read `MT-13`, PR #73):** Callback `on_message(topic, byte* payload, unsigned int length)` của `PubSubClient` truyền mảng byte thô **không đảm bảo kết thúc bằng ký tự null `'\0'`**. Code cũ dùng `String((const char*)payload).substring(0, length)` có thể đọc lố sang vùng RAM lân cận gây rác JSON hoặc reset chip. Bản sửa dùng `std::string safe_payload((const char*)payload, length);` để cắt đúng `length` byte ngay từ đầu.
3. **Che khóa bí mật `lanKey` khi in log Serial (PR #68):** Trong `on_message()`, trước khi in payload `config` ra cổng COM debug, firmware tìm chuỗi `"lanKey":"..."` bằng `memcmp`/`memchr` và thay phần giá trị 64 ký tự hex bằng `***` để không làm rò khóa UDP LAN ra log USB.

## Core 5 · Tổng hợp QA Hardening & Câu hỏi bảo vệ Lõi

Bảng dưới đây gom các điểm gia cố ổn định & bảo mật firmware qua các đợt hardening (PR #73 `1b94c00`, `99f780e`, `7a2d632`, #76, #77, #78, #80) để bạn tra cứu nhanh khi hội đồng hỏi về độ tin cậy phần cứng:

| Mã / Commit | Vấn đề gốc | Cách khắc phục trong Firmware |
| :--- | :--- | :--- |
| **`99f780e`** | Chưa lưu IP LAN Gateway để truy cập trực tiếp khi mất Internet; hàng đợi 1.000 dòng dễ làm đầy phân vùng LittleFS 188 KiB khi cắt file `.tmp`. | Gửi `ip_address` trong BIRTH/status để Backend & FE cache (`offlineRescue.ts`); giới hạn `OfflineQueue` còn **400 dòng** (~48 KiB) với `TRIM_BATCH_SIZE = 50` (**LittleFS 188KB guard**). |
| **PR #73 (`MT-11`)** | Cảm biến analog cấu hình vào ADC2 bị lỗi khi bật Wi-Fi; hardcode GPIO 13 ép thành Servo làm cháy/nhấp nháy rơ-le cơ. | Chặn cứng chỉ cho `MQ2_GAS`/`LDR_ANALOG` dùng ADC1 (`32, 33, 34, 35, 36, 39`) và gỡ bỏ hardcode GPIO 13. |
| **PR #73 (`MT-13`)** | Payload MQTT không có `'\0'` khiến `String(...)` đọc tràn bộ nhớ; xóa dòng `OfflineQueue` lỗi có thể làm gửi sai thứ tự. | Cắt chuỗi chuẩn bằng `std::string((const char*)payload, length)`; thêm `remove_queue_lines()` chuyển `BulkSyncEngine` sang `BACKOFF` nếu xóa Flash lỗi. |
| **PR #73 (`MT-14`)** | Hot-reload `/config` gọi `clear_all()` làm tắt phụt các đèn/quạt đang bật. | Chụp `saved_actuator_states` trước khi xóa driver và phát lại trạng thái sau khi nạp cấu hình mới xong. |
| **`7a2d632` / `#65`** | Xung đột merge giữa nhánh #55 và #60 để lại khối `peers` trùng lặp và dư dấu ngoặc đóng trong `lan_server.cpp`. | Dọn sạch khối trùng trong `handle_status()` và hợp nhất bus UDP vào `src/lan/`. |

### Câu 1. Vì sao không lưu cấu hình và hàng đợi offline trên RAM mà bắt buộc dùng LittleFS?

SRAM trên ESP32 chỉ khoảng 520 KiB (sau khi trừ Wi-Fi stack, FreeRTOS, LwIP, TLS/MQTT chỉ còn khoảng ~150–200 KiB heap trống) và **mất trắng ngay khi cúp điện hoặc reset chip**. LittleFS trên phân vùng Flash `188 KiB` giữ dữ liệu bền vững qua mất nguồn, có cơ chế **Copy-on-write** và **Dynamic Wear Leveling** xoay vòng sector (vốn chỉ chịu khoảng 10.000–100.000 lần xóa/ghi) nên vừa chống hỏng file khi sập nguồn vừa bảo vệ tuổi thọ chip nhớ.

### Câu 2. Nếu đang ghi `/config.json` mới qua MQTT mà bị rút phích điện đúng giữa chừng thì sao?

`ConfigManager` không bao giờ ghi đè thẳng lên `/config.json`. Nó ghi toàn bộ ra `/config.json.tmp` trước, tạo file cờ `/config_tx.active`, rồi mới đổi tên file cũ thành `.bak` và đẩy `.tmp` thành file chính, cuối cùng mới xóa `.bak` và `/config_tx.active`. Nếu mất điện ở bất kỳ bước nào trước khi commit, ở lần boot kế tiếp `ConfigManager::init()` nhìn thấy `/config_tx.active` sẽ tự động chạy `rollback_transaction_files()` khôi phục `.bak` về bản cấu hình ổn định gần nhất.

### Câu 3. Khi thêm mới một rule trên Web, tại sao rơ-le đang bật trên ESP32 không bị tắt phụt?

Có hai cơ chế phối hợp: thứ nhất, nếu chỉ `rulesVersion` tăng mà `configVersion` giữ nguyên, `ConfigManager` đi vào nhánh `apply_rules_only()` chỉ cập nhật `/rules_offline.json` và **không động vào `DriverRegistry`**; thứ hai, ngay cả khi `configVersion` thay đổi phải dựng lại driver, `apply_config_from_mqtt()` chụp lại `saved_actuator_states` trước `clear_all()` rồi khôi phục lại trạng thái ON/OFF cho thiết bị sau khi khởi tạo xong (`MT-14`).

### Câu 4. Tại sao `DriverRegistry` cấm cắm cảm biến ánh sáng / khí gas vào chân ADC2?

Trên phần cứng ESP32, bộ chuyển đổi tương tự-số **ADC2 dùng chung tài nguyên nội bộ với khối thu phát RF Wi-Fi**. Khi Gateway bật Wi-Fi để kết nối router hoặc phát SoftAP cứu hộ, các lệnh `analogRead()` trên chân ADC2 trả giá trị sai hoặc lỗi. Vì vậy `validate_gpio_for_driver()` bắt buộc `MQ2_GAS` và `LDR_ANALOG` chỉ được cấu hình vào 6 chân **ADC1 (`32, 33, 34, 35, 36, 39`)**.

### Câu 5. `BuzzerDriver` dùng `digitalWrite()` thay vì `tone()` để giải quyết xung đột gì?

`ServoDriver` dùng thư viện `ESP32Servo` chiếm các kênh định thời **LEDC PWM** để phát xung 50 Hz điều khiển góc quay. Nếu `BuzzerDriver` cũng gọi `tone()` (vốn cũng xin kênh LEDC trên Arduino-ESP32), hai driver có thể tranh chấp kênh PWM gây nhiễu góc Servo hoặc tắt còi. Dùng `digitalWrite()` cho còi active buzzer giúp tách biệt hoàn toàn tài nguyên định thời.

### Câu 6. Vì sao lỗi đọc tràn bộ đệm MQTT (`MT-13`) chỉ xảy ra ngẫu nhiên chứ không phải lúc nào cũng crash?

Hàm callback của `PubSubClient` cấp vùng nhớ `byte* payload` có độ dài đúng `length` byte và **không tự chèn byte `0x00` kết thúc chuỗi** ở cuối. Nếu dùng `String((const char*)payload)` rồi mới `.substring(0, length)`, constructor của `String` sẽ đọc tiếp qua ranh giới `length` cho tới khi tình cờ gặp một byte `0x00` trong RAM — lúc may mắn có `0x00` ngay sau thì chạy bình thường, lúc gặp dữ liệu khác thì dính rác JSON hoặc văng `LoadProhibited` panic. Cắt ngay `std::string((const char*)payload, length)` loại bỏ hoàn toàn rủi ro này.

---

## Edge 1 · Bộ đệm E03, Deadband + Heartbeat & Cắt tỉa phân tầng

Trong giai đoạn đầu (PR #45), `OfflineQueue` lưu tối đa 1.000 dòng và cắt FIFO 100 dòng mỗi lần đầy. Qua kiểm thử thực tế trên phân vùng LittleFS chỉ **188 KiB**, hai vấn đề lớn xuất hiện: (1) cảm biến đọc mỗi 5 giây khi nhiệt độ đứng yên làm đầy hàng đợi rất nhanh bằng hàng trăm dòng gần như giống hệt nhau; (2) khi đầy, thao tác cắt file cần chép phần còn lại sang `.tmp`, tức có lúc cả file gốc lẫn file `.tmp` cùng tồn tại trên Flash — nếu giữ trần 1.000 dòng có thể chạm ngưỡng cạn dung lượng phân vùng.

Các bản nâng cấp PR #77 (`f74ccbe`) và PR #80 (`9f73a96`) trong `firmware/src/offline/` giải quyết triệt để bài toán này bằng **3 lớp kết hợp**:

### Lớp 1: Bộ lọc Deadband + Heartbeat 5 phút (`offline_telemetry_filter.h`)

Trước khi ghi một mẫu telemetry offline xuống Flash, `read_sensors_and_run_rules()` trong `main.cpp` đẩy số đo qua `OfflineTelemetryFilter::evaluate()`. Bộ lọc đối chiếu với **baseline** (mẫu đã ghi thành công gần nhất của thiết bị đó) và trả về 1 trong 3 quyết định:

| Quyết định | Điều kiện kích hoạt | Hành vi ghi xuống Flash |
| :--- | :--- | :--- |
| **`RECORD_EVENT`** | Mẫu đầu tiên khi mất mạng, hoặc có metric số lệch đạt ngưỡng deadband, hoặc metric chuỗi/boolean đổi (`PIR` `"DETECTED"`/`"CLEAR"`), hoặc **luật biên vừa đổi trạng thái ngưỡng** (`force_event` từ `RuleSet`). | Ghi dòng `telemetry` bình thường (không có cờ `"hb"`). |
| **`RECORD_HEARTBEAT`** | Mọi metric nằm gọn trong deadband nhưng đã quá **5 phút (`300.000 ms`)** chưa ghi mẫu nào cho thiết bị này. | Ghi một dòng đánh dấu `"hb":1` để báo thiết bị vẫn sống và bắt được xu hướng trôi chậm. |
| **`SKIP`** | Giá trị chưa lệch đủ deadband và chưa tới hạn 5 phút. | Bỏ qua hoàn toàn, không mở file Flash. |

Các ngưỡng deadband mặc định (đã gồm nâng cấp ADC ở PR #80 cho `mq2_driver.h` và `ldr_driver.h`):
- `temperature`: `0,5 °C` · `humidity`: `2,0 %`
- `gas_ppm`: `20,0 ppm` · `gas_adc`: `20,0` đơn vị ADC
- `light_lux`: `50,0 lux` · `light_adc`: `200,0` đơn vị ADC
- Metric số mở rộng khác: `default_numeric_deadband = 1,0`

### Lớp 2: Giới hạn 400 dòng JSONL & Cắt tỉa phân tầng (`offline_queue.cpp`)

`OfflineQueue` giảm trần xuống **`MAX_QUEUE_RECORDS = 400`** dòng (~48 KiB) với mục tiêu dọn mỗi lần **`TRIM_BATCH_SIZE = 50`** dòng (`99f780e` + PR #77). Thay vì xóa mù theo kiểu FIFO, `compute_eviction_plan()` áp dụng **4 bậc ưu tiên bảo vệ dữ liệu nghiệp vụ**:

1. **Bậc 1a:** Xóa các bản ghi **heartbeat (`"hb":1`)** của những thiết bị hiện đang có nhiều hơn 1 mẫu telemetry trong hàng đợi.
2. **Bậc 1b:** Xóa các bản ghi heartbeat còn lại.
3. **Bậc 2a:** Xóa các bản ghi telemetry biến động của thiết bị có nhiều hơn 1 mẫu (giữ lại mẫu cuối của cảm biến có thể vừa mất tín hiệu).
4. **Bậc 2b:** Xóa telemetry biến động còn lại.
5. **Bảo vệ `action`:** Nếu đã dọn được ít nhất 1 dòng telemetry/heartbeat, hệ thống **tuyệt đối không xóa bản ghi `action`** (lịch sử bật/tắt dùng cho tính tiền điện B11). Chỉ khi toàn bộ vùng mở khóa đều là `action`: nếu bản ghi mới đẩy vào là telemetry thì từ chối ghi mới (`dropped_telemetry++`); chỉ xóa `action` cũ nhất khi bản ghi mới cũng là `action`.

### Lớp 3: Khóa tiền tố `locked_prefix` & bộ test `test_offline_queue`

Trong lúc `BulkSyncEngine` đang gửi lô đầu hàng đợi `[0 .. lines_consumed)` lên MQTT và chờ `SYNC_ACK`, nếu người dùng bấm bật đèn trên LAN Portal khiến `OfflineQueue::push_action()` kích hoạt cắt tỉa, vùng đầu hàng đợi có thể bị xóa làm lệch chỉ số khi nhận `SYNC_ACK`. Vì vậy `BulkSyncEngine` gọi `set_locked_prefix(pending_.lines_consumed)` để khóa cứng đầu hàng đợi; `compute_eviction_plan()` chỉ được phép tỉa từ vị trí `locked_prefix` trở về sau. Toàn bộ 10 suite kiểm thử (kể cả mô phỏng 6 giờ với 23.766 lần đọc, đỉnh gas, mất tín hiệu và ADC deadband) được kiểm chứng tự động bằng C++ native trong `firmware/test/test_offline_queue/test_main.cpp`.

## Edge 2 · Bulk Sync E04 & Hàng đợi cảnh báo AlertQueue

Khi đường truyền MQTT phục hồi (`mqtt_was_connected == false && mqtt_now == true`), ESP32 đồng thời kích hoạt **hai luồng gửi bù độc lập** cùng đi qua topic `v1/controllers/{mac}/sync`, nhưng khác nhau hoàn toàn về tệp lưu trên LittleFS, cấu trúc payload và cơ chế xác nhận:

| Tiêu chí so sánh | `BulkSyncEngine` (Log lịch sử — `E04`) | `AlertQueue` (Cảnh báo Edge — `PR #74`) |
| :--- | :--- | :--- |
| **Tệp trên LittleFS** | 1 tệp JSON Lines `/offline_queue.jsonl` (tối đa 400 dòng). | Thư mục `/alertq/<eventId>.json` (tối đa **24 tệp**). |
| **Dữ liệu mang theo** | Telemetry (`temperature`, `gas_ppm`...) & Action (`ON`/`OFF`, `triggered_by`). | Sự kiện cảnh báo của rule biên có `notify_enabled = true` (`eventId`, `controllerId`, `ruleId`, `seconds`, `executed`). |
| **Gửi lên & retry** | Đọc theo chunk tối đa `100` dòng / `6.500` byte theo từng `boot_session_id`, đợi `SYNC_ACK` 10 giây, retry tối đa 3 lần trước khi backoff 60 giây. | Duyệt từng tệp, gửi `event = "ALERT_SYNC"` lên `topic_sync`, chu kỳ thử lại **2,5 giây** khi chưa có ACK. |
| **Xác thực & Chống trùng** | Backend kiểm tra cặp `(boot_session_id, seq)` để nhận diện `duplicates` nếu `SYNC_ACK` bị mất. | Ký **HMAC-SHA256** (`UPJ:ALERT:1`) bằng `mqtt_code` của controller; Backend `EdgeAlertReceiptServiceImpl` kiểm tra constant-time, dùng `eventId` làm PK bảng `notifications` và ký lại `ALERT_ACK` (`UPJ:ALERT:ACK:1`, trạng thái `STORED` hoặc `SKIPPED`). |
| **Hành động khi nhận ACK** | Khớp `boot_session_id` + `chunk_seq` → gọi `remove_queue_lines()` (`trim_oldest`) → mở khóa `set_locked_prefix(0)`. | Kiểm tra khớp `eventId` và chữ ký HMAC của `ALERT_ACK` → xóa tệp `/alertq/<eventId>.json` khỏi Flash. |

Lưu ý thao tác ghi nguyên tử của `AlertQueue::push()`: tạo tệp tạm `/alertq/<eventId>.tmp`, ghi JSON, mở đọc lại kiểm tra kích thước rồi mới `rename` sang `.json`. Nhờ đó `tick()` sẽ không bao giờ đọc nhầm một tệp cảnh báo mới ghi dở lúc mất điện.

### Thuật toán tái tạo mốc thời gian thực (Offline → Online)

ESP32 không có pin đồng hồ RTC riêng nên khi mất mạng hoặc mới khởi động lại khi chưa có Internet, chip chỉ biết bộ đếm **`millis()`** (số mili-giây trôi qua kể từ lúc bật nguồn). Để khi có mạng lại Backend vẫn biết chính xác từng bản ghi xảy ra lúc mấy giờ (phục vụ đồ thị Telemetry và tính tiền điện `B11`), hệ thống chia phép tính thành **2 bước trừ – cộng** giữa Firmware và Backend:

```mermaid
sequenceDiagram
    participant FW as ESP32 Offline (offline_record.h)
    participant FS as LittleFS (.jsonl & .sessions)
    participant NTP as ArduinoSyncIo + BulkSyncEngine
    participant BE as Backend (EdgeSyncServiceImpl)

    Note over FW,FS: Ví dụ: Bật nguồn 14:00:00, mất mạng lúc 14:01, bật đèn lúc 14:03
    FW->>FS: Ghi action với offset_ms = 180.000 ms (3 phút)
    Note over NTP: 14:10:00 có mạng lại -> NTP đồng bộ xong (now_epoch_ms = 14:10:00, millis = 600.000 ms)
    NTP->>FS: record_boot_epoch_if_synced() lưu (session -> 14:00:00) vào .sessions
    NTP->>NTP: estimate_boot_epoch_ms() = 14:10:00 - 600.000 ms = 14:00:00
    NTP->>BE: Gửi chunk mang boot_started_at_estimate = 14:00:00Z & log offset_ms = 180.000
    BE->>BE: recordInstant = bootStartedAt.plusMillis(180.000) = 14:03:00Z
```

1. **Cách Firmware chọn công thức tính `boot_started_at_estimate` (`estimate_boot_epoch_ms`):**
   - **Kịch bản A — Phiên đã từng có NTP trước khi mất mạng/mất điện (`recorded_boot_epoch_ms > 0`):** Ngay khi đồng bộ NTP thành công (`tv.tv_sec >= 1700000000`), `OfflineQueue::resolve_boot_epoch_ms()` chốt `boot_epoch_ms = now_epoch_ms - millis()`, ghi bền vững vào `/offline_queue.jsonl.sessions` (tối đa 16 phiên) và đính kèm `"boot_ts"` vào các dòng JSONL mới. Khi gửi bù, `BulkSyncEngine` đọc lại mốc này (qua `boot_ts` hoặc `lookup_session_boot_epoch()`) nên **chính xác tuyệt đối kể cả khi chip bị cúp điện giữa chừng**.
   - **Kịch bản B — Chỉ rớt mạng/MQTT nhưng không mất điện (`is_current_session == true`):** Lúc kết nối lại lúc `14:10:00` khi `millis() = 600.000 ms` (10 phút), firmware lấy `now_epoch_ms - millis() = 14:00:00`.
   - **Kịch bản C — Khởi động trong lúc mất mạng rồi lại cúp điện trước khi có NTP (`is_current_session == false` và `recorded == 0`):** Không thể lấy `millis()` của phiên mới để trừ! `OfflineQueue::scan_session_timing()` quét streaming toàn bộ dòng của phiên cũ đó để tìm `max_offset_ms` lớn nhất rồi trừ ngược `now_epoch_ms - max_offset_ms` (và cache `resolved_session_boot_ms_` cho mọi chunk cùng `boot_session_id`).
2. **Cách Backend ghép giờ thực (`EdgeSyncServiceImpl.java`):** Nhận `boot_started_at_estimate` ở đầu chunk, cộng từng `offset_ms` (`bootStartedAt.plusMillis(offsetMs)`), chặn bản ghi lệch tương lai quá 5 phút (`now + 300s`), lưu chống trùng theo `(boot_session_id, seq)` và tính lại `daily_energy_usage` cho đúng ngày phát sinh lệnh.

## Edge 3 · Bus UDP LAN 5055 & Edge Rule Engine liên phòng

### Tiến hóa từ bản sơ khai PR #60 lên giao thức ký HMAC B08 V4 (PR #68)

Ở giai đoạn đầu (`PR #60`, `f8d62c9`), hệ thống có `remote_sensor_cache.h` (TTL 15 giây) và UDP JSON chưa ký để thử nghiệm giao tiếp đa phòng. Khi tích hợp chính thức ở `PR #68` (`77a205a`), toàn bộ kênh liên phòng được chuẩn hóa vào `firmware/src/lan/` trên **một socket UDP duy nhất cổng 5055** phát tới địa chỉ broadcast `255.255.255.255:5055`:

```text
UPJ1|<JSON body>|<64 ký tự hex HMAC-SHA256>    (tổng chiều dài khung <= 512 byte)
```

1. **Gói `TEL` (Telemetry liên phòng):** Gửi sau mỗi lần cảm biến cục bộ đọc xong. Riêng giá trị chuỗi của cảm biến chuyển động PIR (`"DETECTED"` / `"CLEAR"`) được `metric_value::to_number()` đổi thành `1` / `0` khi đóng gói để Gateway khác đánh giá được điều kiện luật.
2. **Gói `PING` (Beacon hiện diện cho Portal):** Phát định kỳ 10 giây khi bus đã mở, mang `gw`, `boot`, `seq`, `mac`, `ip` và `spc` (`space_name` đã được `lan_packet::ping_space_label()` cắt an toàn UTF-8 tối đa 64 byte và lọc ký tự điều khiển / HTML ở PR #78). `PeerGatewayTable` lưu tối đa 8 hàng xóm với TTL 30 giây.
3. **Bảo mật `lanKey` & `ReplayGuard`:** Backend cấp chung một khóa `lanKey` 32 byte cho mọi Gateway trong cùng `System`. Thiếu `lanKey`, `LanSensorBus` tự khóa cả gửi lẫn nhận. Phía nhận kiểm tra HMAC bằng `equal_constant_time()`, bỏ qua gói có `gw` trùng chính mình, và dùng `ReplayGuard` (nhớ tối đa 16 Gateway × 4 `boot_id`) loại bỏ mọi gói có `seq <= max_seq`.

### `RuleEngine` đa điều kiện, Hysteresis & Trọng tài xung đột

`RuleEngine` (`firmware/src/rule_engine/`) nạp `/rules_offline.json` (tối đa `MAX_RULES = 32`, mỗi rule tối đa 5 điều kiện `AND`). Khi nhận gói `TEL` hợp lệ từ Gateway hàng xóm, callback `on_lan_reading()` trong `main.cpp` kiểm tra hai điều kiện trước khi gọi `rule_engine.process_reading()`:
- Luật hiện tại của Gateway này có tham chiếu `device_id` đó không (`references_device()`).
- Thiết bị đó **không phải thiết bị nội bộ** của chính mình (`driver_registry.get_driver_by_id(device_id) == nullptr`).

Bên trong `RuleSet` (`rule_set.h`):
- **`LatestValueStore` (thay thế `remote_sensor_cache` cũ):** Lưu số đo gần nhất theo `(device_id, metric)` với thời hạn **300 giây (5 phút)**. Quá 5 phút không nhận được gói `TEL` mới, mẫu bị coi là hết hạn.
- **Shadow mode khi online (`edge_active = !mqtt_handler.is_connected()`):** Khi MQTT đang kết nối, Gateway vẫn đánh giá điều kiện và cooldown ở chế độ `SHADOW_FIRED` để đồng bộ trạng thái cạnh lên với Cloud nhưng **không tự đóng rơ-le**. Khi MQTT đứt, `edge_active = true` mở quyền thực thi ngay tại chỗ.
- **Trọng tài xung đột (`rule_arbitration.h`):** Nếu nhiều rule cùng kích hoạt trong một nhịp đọc trên cùng `action_device_id` và `command_key`, rule có `priority` nhỏ hơn thắng (nếu bằng nhau thì giữ thứ tự gửi từ Backend); các rule thua bị đánh dấu `SUPERSEDED`.

## Edge 4 · LAN Portal PROGMEM, SoftAP L2, Bảo mật PIN & Câu hỏi bảo vệ

### Vì sao nhúng Portal vào `PROGMEM` thay vì dùng React App hay đặt lên LittleFS?

Gói build React 18 Frontend nặng hơn 800 KiB (~250 KiB nén Gzip), lớn hơn toàn bộ phân vùng LittleFS 188 KiB. Ngược lại, phân vùng chương trình `app0`/`app1` rộng gần 1,9 MiB vẫn còn dư nhiều trăm KiB. Nhờ đặt chuỗi `LOCAL_PORTAL_HTML[] PROGMEM` trong `firmware/src/lan_control/lan_portal_html.h`, Web Portal không chiếm 1 byte nào của LittleFS, được `server.send_P(200, "text/html", LOCAL_PORTAL_HTML)` đẩy thẳng từ Flash ra socket TCP không tốn RAM Heap, và chạy độc lập 100% không phụ thuộc Internet hay CDN.

- **Bento Grid đa phòng & tổng hợp phía trình duyệt (#82):** Khi mở trang Portal trên Gateway A, JavaScript gọi `GET /local/status` lấy thiết bị của A kèm danh sách `peers[]` nhận được qua UDP `PING`, rồi tự gọi `fetch()` song song tới IP của từng Gateway B, C để ghép toàn bộ phòng vào lưới Bento. Tên phòng và thông tin hiển thị được gán qua `.textContent` kèm kiểm tra định dạng IPv4 trước khi nối URL (#68) để chống XSS.
- **Thuật toán SHA-256 thuần JS:** Trên HTTP nội bộ (`http://192.168.x.x` hoặc SoftAP `http://192.168.4.1`), trình duyệt không coi là Secure Context nên `window.crypto.subtle` bị vô hiệu hóa (`undefined`). Do đó `lan_portal_html.h` cài đặt sẵn hàm `sha256(str)` bằng JavaScript thuần để tính đúng `X-Local-Token` trong mọi tình huống mất mạng.

### Nâng cấp bảo mật PIN cấp System (#76) & Rate Limit 2 tầng (`MT-12`)

Ở bản E05 sơ khai (#55), hệ thống từng dùng mô hình Dual-Key (`mqtt_code` hoặc `rescue_pin` kèm fallback). Từ bản hardening **PR #76 (`f8dc670`)**, `TokenVerifier` và `LanServer` chuẩn hóa chặt chẽ:
1. **Duy nhất `rescue_pin` 6 chữ số cấp System:** Không còn PIN mặc định cứng và không còn đường fallback dùng `mqtt_code`. Nếu Gateway chưa nhận PIN hợp lệ từ Cloud (`rescue_pin` rỗng), cả `GET /local/status` và `POST /local/command` đều trả **`403 RESCUE_PIN_NOT_CONFIGURED`**.
2. **Cách tính `X-Local-Token` theo scope:** `16` ký tự hex đầu của `SHA256(rescue_pin + scope_id)` (`scope_id = "status"` khi đọc trạng thái, `scope_id = device_id` khi ra lệnh điều khiển) và đối chiếu bằng hàm `constant_time_equals()` chống timing attack.
3. **Rate Limit 2 tầng (`MT-12`):** Bộ đếm **Per-IP** theo tối đa `MAX_TRACKED_IPS = 4` slot LRU (sai 5 lần trong 60 giây khóa riêng IP đó 60 giây để không khóa nhầm chủ nhà dùng máy khác) kết hợp **ngưỡng toàn cục** (`MAX_GLOBAL_FAILED_ATTEMPTS = 15` lần sai trong 60 giây khóa toàn cổng 60 giây). Mọi phép kiểm tra thời gian dùng `(int32_t)(lockout_until_ms - now_ms) > 0` để an toàn khi `millis()` quay vòng sau 49,7 ngày.

### Câu 7. Tại sao cần cơ chế `locked_prefix` khi đồng bộ bù `BulkSyncEngine`?

Khi `BulkSyncEngine` gửi một lô ví dụ 80 dòng ở đầu tệp `/offline_queue.jsonl`, nó chuyển sang trạng thái `WAITING_ACK` để đợi `SYNC_ACK` từ Backend (có thể mất vài giây). Nếu đúng khoảnh khắc đó người dùng thao tác trên LAN Portal hoặc rule biên bắn tạo thêm bản ghi mới khiến hàng đợi vượt 400 dòng và kích hoạt `evict_for_space()`, việc xóa bớt dòng ở đầu tệp sẽ làm lệch vị trí: lúc `SYNC_ACK` quay về gọi `trim_oldest(80)`, firmware có thể xóa nhầm các bản ghi mới chưa hề được gửi. Khóa tiền tố `set_locked_prefix(lines_consumed)` bảo vệ nguyên vẹn lô đang chờ ACK khỏi thuật toán cắt tỉa.

### Câu 8. Khi mất Internet và rớt cả Wi-Fi nhà (SoftAP L2), Portal đa phòng hoạt động thế nào?

Khi router Wi-Fi nhà hỏng hoặc mất điện, ESP32 tự đóng UDP LAN (`LanSensorBus::stop()`) và mở SoftAP `UPJ-Gateway-XXXXXX` tại `192.168.4.1`. Vì mỗi Gateway lúc này phát một mạng Wi-Fi riêng cô lập, điện thoại kết nối vào Wi-Fi của Gateway nào thì điều khiển trực tiếp được toàn bộ thiết bị gắn trên Gateway đó; tính năng ghép nhiều phòng qua LAN `peers[]` tạm dừng cho tới khi router nhà có mạng lại và firmware tự kết nối lại trong chu kỳ 30 giây.

### Câu 9. Làm sao `AlertQueue` không gửi trùng thông báo lên Telegram nếu `ALERT_ACK` bị rớt mạng?

Trước khi ghi tệp xuống `/alertq/<eventId>.json`, ESP32 sinh một `eventId` dạng UUID v4 duy nhất cho đúng lần kích hoạt rule đó. Nếu Backend đã lưu thông báo vào PostgreSQL nhưng gói `ALERT_ACK` bị rớt khiến `AlertQueue` gửi lại tệp cũ sau 2,5 giây, `EdgeAlertReceiptServiceImpl` phát hiện trùng khóa chính `id = eventId` cùng nguồn `EDGE`, **không chèn thêm dòng mới và không xếp lại việc gửi Telegram**, đồng thời vẫn ký trả lại `ALERT_ACK (STORED)` để ESP32 xóa tệp trên Flash.

### Câu 10. Trình duyệt ở `http://192.168.x.x` hoặc `http://192.168.4.1` bị tắt `crypto.subtle`, vì sao Portal vẫn tạo được `X-Local-Token`?

Web Crypto API (`window.crypto.subtle.digest`) theo chuẩn W3C chỉ được bật trên Secure Context (`https://` hoặc `localhost`). Khi người dùng truy cập trực tiếp địa chỉ IP LAN hoặc IP SoftAP qua giao thức `http://`, `crypto.subtle` không tồn tại. Vì vậy `lan_portal_html.h` nhúng sẵn hàm `sha256()` viết bằng JavaScript thuần thực hiện đủ 64 vòng nén SHA-256 trên bit 32-bit, cho ra chuỗi 16 ký tự hex khớp từng ký tự với `TokenVerifier` sử dụng `mbedtls` trên ESP32.
