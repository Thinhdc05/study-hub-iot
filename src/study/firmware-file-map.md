# RÀ SOÁT TOÀN BỘ MÃ NGUỒN FIRMWARE (`firmware/`) — CHỦ SỞ HỮU, CẤU TRÚC & LỊCH SỬ CHỈNH SỬA

> Tài liệu đối chiếu trực tiếp từ `git blame --line-porcelain` và `git log --follow` trên nhánh `develop` của kho `UPJ_Grad_IoT` (69 tệp trong `firmware/`, không tính `.pio/` và `.gitkeep`).
> Dùng để nắm chắc ranh giới công việc khi bảo vệ đồ án: **tệp nào do ai tạo, để làm gì, gồm các phần chính nào, và ai sửa thêm / viết ké vào để làm gì**.

---

## Phần 1 — Tổng quan kiến trúc & Thống kê sở hữu toàn bộ `firmware/`

### 1.1. Quy đổi tác giả Git trong dự án
* **Thịnh (Đinh Công Thịnh — `B22DCCN830`):** các commit dưới tên `Thinhdc05`, `thinh`.
* **Sơn (Bùi Công Sơn — `B22DCCN686`):** các commit dưới tên `CrisBui`, `Bùi Công Sơn`.
* **Thái (Nguyễn Trần Minh Thái — `B22DCCN782`):** các commit dưới tên `Minh Thái`, `Minh Thai`.

### 1.2. Thống kê tổng hợp trên toàn bộ 69 tệp `firmware/`

| Thành viên | Số dòng (`git blame`) | Tỉ lệ dòng | Số tệp sở hữu chính (tạo đầu / chiếm đa số dòng) | Cụm nhiệm vụ chính trên Firmware |
| :--- | :---: | :---: | :---: | :--- |
| **Thịnh** | **5.539** | **47,3%** | **25 tệp** | Khung lõi `E01` (`ConfigManager`, `DriverRegistry`, 6 driver đầu, `MqttHandler`, `main.cpp`), bộ đệm ngoại tuyến `E03` + lọc deadband/retention (`OfflineQueue`, `OfflineTelemetryFilter`), hàng đợi cảnh báo biên (`AlertQueue`), cổng Web cứu hộ đa phòng `E05` + SoftAP + Rate-limit + Dual/Single Rescue PIN (`lan_portal_html.h`, `lan_server.cpp`, `peer_gateway_table.h`), gia cố Flash (`QA Hardening`). |
| **Sơn** | **4.496** | **38,4%** | **30 tệp** | Bộ máy luật biên `E02` + đa điều kiện + trọng tài xung đột (`RuleEngine`, `RuleSet`, `EdgeRule`, `RuleLogic`, `RuleArbitration`, `LatestValueStore`, `MetricValue`), đồng bộ bù ngoại tuyến `E04` (`BulkSyncEngine`, `BulkSyncLogic`, `ArduinoSyncIo`), giao thức UDP LAN có ký HMAC `B08 V4` (`LanPacket`, `LanSensorBus`, `ReplayGuard`, `Sha256`), và **9/12 bộ unit test native** cho các module này. |
| **Thái** | **1.665** | **14,2%** | **14 tệp** | Hạ tầng build/partition/flash Web Serial (`platformio.ini` môi trường OTA/prov, `partitions.csv`, `copy_firmware.py`, `scripts/sync_firmware_to_frontend.*`), cấp phát Web Serial & NVS `ProvisionManager`, cập nhật từ xa `E06` (`OtaClient`), driver `ServoDriver`, khung `LanServer` + `MdnsManager` + `TokenVerifier` bản đầu (`E05` #31), và chỉnh sửa tích hợp E2E (`#59`, `#85`). |
| **Tổng cộng** | **11.700** | **100%** | **69 tệp** | *(Gồm 7 tệp cấu hình/script, 50 tệp mã nguồn `src/`, 12 tệp unit test `test/`).* |

> **Lưu ý khi bảo vệ:** Tỉ lệ dòng `git blame` tính cả các file HTML nhúng (`lan_portal_html.h` 638 dòng) và 12 file unit test native (`test/*`). Khi giải thích đóng góp cho hội đồng, nên trình bày theo **cụm tính năng và kiến trúc** thay vì đếm số dòng thô.

---

## Phần 2 — Rà soát chi tiết từng tệp (69/69 tệp)

### Nhóm 0 — Cấu hình Build, Phân vùng Flash & Script đồng bộ (7 tệp)

#### 1. `firmware/platformio.ini` — 36 dòng
* **Chủ sở hữu:** **Thịnh (tạo đầu, 22 dòng — `078b9c4`)**, có chỉnh sửa của Sơn (11 dòng) và Thái (3 dòng).
* **Tạo ra để làm gì:** Tệp cấu hình trung tâm của PlatformIO định nghĩa board đích (`esp32dev`), framework (`arduino`), tốc độ Serial/Upload, chuẩn C++17 và danh sách thư viện ngoài (`ArduinoJson`, `DHT`, `Adafruit Unified Sensor`, `PubSubClient`, `ESP32Servo`).
* **Các phần chính:**
  * `[env:esp32dev]` (dòng 6–27): cấu hình build cho mạch ESP32 thật (`littlefs`, `partitions.csv`, script `copy_firmware.py`).
  * `[env:native]` (dòng 31–36): cấu hình biên dịch và chạy unit test C++ thuần ngay trên máy dev (`pio test -e native`) mà không cần cắm mạch ESP32.
* **Ai viết ké / sửa thêm để làm gì:**
  * **Thái (`be22cc8` — PR #59):** Thêm `board_build.partitions = partitions.csv` và `extra_scripts = post:copy_firmware.py` để hỗ trợ phân vùng `prov` và tự động chép `firmware.bin` sang Frontend.
  * **Sơn (`1aaddef` — PR #34, `3e389ae` — PR #67):** Thêm môi trường `[env:native]` (chỉ chạy unit test trên PC) và bổ sung `ArduinoJson` vào `[env:native]` để test `RuleSet`/`EdgeRule`.

#### 2. `firmware/partitions.csv` — 9 dòng
* **Chủ sở hữu:** **Thái (9/9 dòng — `be22cc8`, PR #59)**.
* **Tạo ra để làm gì:** Chia lại bảng phân vùng 4 MB Flash của ESP32 để vừa chạy được OTA kép, vừa có chỗ nạp cấu hình Wi-Fi/token qua Web Serial mà không mất khi xóa LittleFS.
* **Các phần chính:**
  * `nvs` (`0x5000` = 20 KB): lưu Wi-Fi và `mqtt_code` lâu dài.
  * `otadata` (`0x2000` = 8 KB): cờ chọn boot `app0` hay `app1`.
  * `app0` & `app1` (`0x1E0000` ≈ 1,875 MB mỗi phân vùng): chứa 2 bản firmware luân phiên cho OTA (`E06`).
  * `prov` (`0x3D0000`, `0x1000` = 4 KB): phân vùng tạm nhận blob cấu hình nạp qua Web Serial (`ProvisionManager`).
  * `spiffs` (`0x3D1000`, `0x2F000` = **188 KB**): phân vùng LittleFS lưu `/config.json`, `/rules_offline.json`, `/offline_queue.jsonl`, `/alertq/`, `/lan_key.txt`.
* **Ai sửa thêm:** Không có (100% Thái).

#### 3. `firmware/copy_firmware.py` — 15 dòng
* **Chủ sở hữu:** **Thái (15/15 dòng — `be22cc8`, PR #59)**.
* **Tạo ra để làm gì:** Hook `post_build_action` của PlatformIO/SCons, mỗi lần build xong `firmware.bin` tự động copy sang `frontend/public/firmware/esp32/firmware.bin` phục vụ tính năng nạp mạch trực tiếp từ trình duyệt (Web Serial / ESPTool).
* **Ai sửa thêm:** Không có.

#### 4. `firmware/scripts/sync_firmware_to_frontend.ps1` — 63 dòng
* **Chủ sở hữu:** **Thái (63/63 dòng — `be22cc8`, PR #59)**.
* **Tạo ra để làm gì:** Script PowerShell gom đủ 4 tệp nhị phân (`bootloader.bin`, `partitions.bin`, `boot_app0.bin`, `firmware.bin`) từ `.pio/build/esp32dev` sang `frontend/public/firmware/esp32/` và tự sinh `manifest.json` kèm offset flash (`0x1000`, `0x8000`, `0xe000`, `0x10000`, `0x3D0000`).
* **Ai sửa thêm:** Không có.

#### 5. `firmware/scripts/sync_firmware_to_frontend.bat` — 6 dòng
* **Chủ sở hữu:** **Thái (6/6 dòng — `be22cc8`, PR #59)**.
* **Tạo ra để làm gì:** File batch Windows gọi `powershell -ExecutionPolicy Bypass` chạy `sync_firmware_to_frontend.ps1` cho tiện click đôi.
* **Ai sửa thêm:** Không có.

#### 6. `firmware/.gitignore` — 5 dòng
* **Chủ sở hữu:** **Thái (5/5 dòng — `be22cc8`, PR #59)**.
* **Tạo ra để làm gì:** Bỏ qua thư mục build `.pio` và các tệp cache IntelliSense của VSCode (`.vscode/.browse.c_cpp.db*`, `c_cpp_properties.json`, `launch.json`, `ipch`).
* **Ai sửa thêm:** Không có.

#### 7. `firmware/.vscode/extensions.json` — 11 dòng
* **Chủ sở hữu:** **Thái (11/11 dòng — `be22cc8`, PR #59)**.
* **Tạo ra để làm gì:** Gợi ý cài `platformio.platformio-ide` và chặn extension xung đột (`ms-vscode.cpptools-extension-pack`, `pioarduino.pioarduino-ide`) khi mở thư mục `firmware/` bằng VSCode.
* **Ai sửa thêm:** Không có.

---

### Nhóm 1 — Điểm vào trung tâm & Vòng đời Gateway (`src/main.cpp`) (1 tệp)

#### 8. `firmware/src/main.cpp` — 488 dòng
* **Chủ sở hữu chính:** **Thịnh (tạo đầu, 302 dòng / 61,9% — `078b9c4`)**; có đóng góp tích hợp của **Sơn (99 dòng / 20,3%)** và **Thái (87 dòng / 17,8%)** qua 14 commit.
* **Tạo ra để làm gì:** File điều phối trung tâm của ESP32 (`setup()` và `loop()`), nối toàn bộ các module độc lập (`ConfigManager`, `ProvisionManager`, `DriverRegistry`, `MqttHandler`, `RuleEngine`, `OfflineQueue`, `AlertQueue`, `BulkSyncEngine`, `LanSensorBus`, `LanServer`, `MdnsManager`, `OtaClient`) thành một vòng đời thống nhất.
* **Các phần chính:**
  * Dòng 31–88: Khai báo cấu hình fallback (`WIFI_SSID`, `MQTT_HOST`, `AP_IP_FIXED = 192.168.4.1`) và khởi tạo toàn bộ đối tượng toàn cục.
  * `get_mac_no_colons()`, `start_softap_rescue()`, `connect_wifi()` (dòng 96–149): tiện ích mạng, phát Wi-Fi cứu hộ `UPJ-Gateway-<6_hex>` với IP tĩnh `192.168.4.1`, kết nối Wi-Fi non-blocking timeout 15 giây.
  * `read_sensors_and_run_rules()` (dòng 156–196): vòng đọc mọi cảm biến → đưa vào `RuleEngine` → nếu online thì gửi MQTT, nếu offline thì lọc deadband (`OfflineTelemetryFilter`) rồi đẩy `OfflineQueue` → phát UDP LAN (`lan_bus.broadcast`).
  * `refresh_lan_peer_info()`, `start_lan_bus()`, `on_lan_reading()` (dòng 206–222): cập nhật tên phòng/IP vào `LanSensorBus` và nhận số đo cảm biến từ Gateway hàng xóm đẩy vào `RuleEngine`.
  * `alert_mqtt_code()`, `on_edge_rule_fired()` (dòng 228–248): callback khi rule biên bắn → đẩy `AlertQueue` (nếu có cảnh báo) và đẩy `action` vào `OfflineQueue`.
  * `setup()` (dòng 254–357): Mount LittleFS & nạp `config.json` trước khi vào mạng → khởi tạo `RuleEngine`, `OfflineQueue`, callback `BulkSyncEngine`/`AlertQueue`/`LanServer`/`OtaClient` → đọc phân vùng `prov` qua `ProvisionManager` → nối Wi-Fi (nếu được thì activate nếu có token, đồng bộ NTP, bật mDNS + `LanServer` + `LanSensorBus` + `MqttHandler`; nếu mất Wi-Fi thì bật **SoftAP Offline L2**).
  * `loop()` (dòng 367–488): Nhường 100% CPU/băng thông cho OTA khi đang chạy → phục vụ `LanServer` → giám sát mất Wi-Fi để bật SoftAP hoặc tự thử nối lại mỗi 30 giây → bắt cạnh MQTT offline→online để chạy `BulkSyncEngine` & `AlertQueue` → đồng bộ `rulesVersion`, `rescue_pin`, `space_name`, `lanKey` → đọc cảm biến định kỳ 5 giây.
* **Ai viết ké / sửa thêm để làm gì:**
  * **Sơn (`1aaddef`, `6c38425`, `77a205a`):** Nối `RuleEngine` vào `read_sensors_and_run_rules()` + tạo `on_edge_rule_fired()` (`E02`); gắn `ArduinoSyncIo` + `BulkSyncEngine` + bắt cạnh `mqtt_was_connected` + `start_time_sync()` (`E04`); gắn `LanSensorBus` + `start_lan_bus()` + `on_lan_reading()` (`B08 V4`).
  * **Thái (`ac338fe`, `9d83c87`, `be22cc8`, `fc2ad83`):** Gắn `LanServer` & `MdnsManager` bản đầu (`E05`); gắn `OtaClient` & đoạn chặn `if (ota_client.is_running())` đầu `loop()` (`E06`); tích hợp `ProvisionManager` để đọc Wi-Fi/MQTT từ NVS/phân vùng `prov` và gọi `provision_manager.activate()` khi boot hoặc nối lại Wi-Fi (`#59`, thêm kiểm tra bỏ qua `localhost`/`127.0.0.1` ở `#85`).
  * **Thịnh tự nâng cấp về sau (`56c1cfe`, `f8d62c9`, `04db032`, `f74ccbe`, `f8dc670`, `6ea76a5`):** Tích hợp `OfflineQueue`, `start_softap_rescue` (`192.168.4.1`), `AlertQueue`, `OfflineTelemetryFilter`, đồng bộ `rescue_pin` và `space_name`.

---

### Nhóm 2 — Quản lý cấu hình & Cấp phát thiết bị (`src/config/`) (4 tệp)

#### 9. `firmware/src/config/config_manager.h` — 116 dòng
* **Chủ sở hữu chính:** **Thịnh (93/116 dòng — tạo đầu `078b9c4`)**, có bổ sung của Sơn (22 dòng) và Thái (1 dòng).
* **Tạo ra để làm gì:** Khai báo class `ConfigManager` quản lý toàn bộ vòng đời cấu hình động (`config.json`), đường dẫn file trên LittleFS (`/config.json`, `/rules_offline.json`, `/config_tx.active`, `/lan_key.txt`) và giới hạn 16 KB JSON.
* **Ai viết ké / sửa thêm để làm gì:**
  * **Sơn (`1aaddef`, `3e389ae`, `77a205a`):** Thêm hằng `RULES_FILE_PATH`, biến `current_rules_version`, các hàm `read_rules_version`, `apply_rules_only`, nâng `MAX_CONFIG_JSON_SIZE` lên 16384 byte (`#67`), và thêm mảng `lan_key` + `LAN_KEY_FILE_PATH` + `controller_id` (`#68`).
  * **Thái (`be22cc8` — PR #59):** Bổ sung `#include` / chữ ký nhỏ khi test E2E.

#### 10. `firmware/src/config/config_manager.cpp` — 759 dòng
* **Chủ sở hữu chính:** **Thịnh (537/759 dòng / 70,8% — tạo đầu `078b9c4`)**, có đóng góp của Sơn (160 dòng) và Thái (62 dòng).
* **Tạo ra để làm gì:** Cài đặt logic nhận cấu hình JSON từ Cloud, kiểm tra version, validate toàn bộ GPIO trước khi áp dụng, lưu LittleFS kiểu transactional chống hỏng dữ liệu khi mất điện, và khôi phục sau reboot.
* **Các phần chính & phân rã tác giả:**
  * **Dòng 1–113 — Helper Rollback & Commit Transaction Files (Thịnh 109 dòng, Sơn 4 dòng):** `stage_file()`, `begin_transaction()` (tạo `/config_tx.active`), `promote_staged_file()` (đẩy `.tmp` qua `.bak` thành file chính), `rollback_transaction_files()`, `commit_transaction_files()` (xóa `.bak` & marker khi thành công).
  * **Dòng 114–164 — Mục 1: `init()` (Thịnh 39 dòng, Thái 9, Sơn 3):** Mount LittleFS, nếu thấy `/config_tx.active` còn sót từ lần sập nguồn trước thì tự rollback từ `.bak`, rồi nạp `/config.json` và `/lan_key.txt`.
  * **Dòng 165–361 — Mục 2: `apply_config_from_mqtt()` (Thịnh 139, Thái 33, Sơn 25):** Kiểm tra `configVersion` (và `rulesVersion`), validate toàn bộ `devices`, chụp trạng thái ON/OFF hiện tại của actuator trước `clear_all()` (`MT-14`), ghi transactional 2 file, rollback nếu đăng ký lỗi, khôi phục trạng thái actuator, lưu `rescue_pin` và `space_name`.
  * **Dòng 362–380 — Mục 3: `build_config_ack_json()` (Thịnh 17, Thái 2):** Tạo JSON `CONFIG_ACK` (gửi cả `appliedConfigVersion`/`applied_config_version` và `appliedRulesVersion`/`applied_rules_version`).
  * **Dòng 381–458 — Mục 4: `load_config_from_file()` (Thịnh 71, Thái 6, Sơn 1):** Đọc `/config.json` từ LittleFS sau khi reboot, validate, đăng ký lại vào `DriverRegistry`, nạp `space_name`, `rescue_pin`, `controllerId`.
  * **Dòng 459–525 — Mục 4b: `[E02]` Rules offline (Sơn 62/67 dòng — `1aaddef`):** Đọc/ghi riêng `/rules_offline.json` và hàm `apply_rules_only()` để khi chỉ có rule thay đổi thì không đụng tới `DriverRegistry` (tránh nháy relay).
  * **Dòng 526–635 — Mục 5: `validate_devices()` (Thịnh 101, Thái 9):** Kiểm tra `id`, `driver`, `gpio.pin`, `gpio.mode`, phát hiện trùng `device_id` hoặc trùng chân GPIO trước khi thay đổi bất kỳ phần cứng nào.
  * **Dòng 636–695 — Mục 7: `apply_devices()` (Thịnh 56, Thái 3, Sơn 1):** Duyệt mảng `devices` gọi `driver_registry.register_device(...)`.
  * **Dòng 696–759 — Mục 8: `[B08 V4]` `lanKey` (Sơn 64/64 dòng — `77a205a`):** `update_lan_key()`, `save_lan_key_file()`, `load_lan_key_from_file()` quản lý khóa HMAC 32 byte lưu riêng tại `/lan_key.txt`.
* **Lý do Thái sửa ké (`be22cc8` — PR #59):** Chuẩn hóa hỗ trợ đồng thời `camelCase` và `snake_case` (`configVersion`/`config_version`, `controllerId`/`controller_id`), bổ sung đọc `attributes` thiết bị, và tinh chỉnh log/kiểm tra khi chạy E2E với Backend.

#### 11. `firmware/src/config/provision_manager.h` — 82 dòng
* **Chủ sở hữu:** **Thái (82/82 dòng — `be22cc8`, PR #59)**.
* **Tạo ra để làm gì:** Khai báo class `ProvisionManager` đọc cấu hình cấp phát ban đầu từ phân vùng nhị phân `"prov"` (magic `"GWC1"`, payload JSON, kiểm tra CRC32) khi người dùng nạp mạch qua Web Serial trên Frontend.
* **Ai sửa thêm:** Không có.

#### 12. `firmware/src/config/provision_manager.cpp` — 285 dòng
* **Chủ sở hữu:** **Thái (285/285 dòng — `be22cc8`, PR #59)**.
* **Tạo ra để làm gì:** Cài đặt bảng tra CRC32 IEEE 802.3, đọc phân vùng `prov`, kiểm tra CRC32, chuyển thông tin Wi-Fi / `server_url` / `activation_token` vào NVS (`Preferences`) rồi xóa trắng phân vùng `prov` để bảo mật; sau đó gọi `HTTP POST /api/v1/controllers/activate` lên Backend để lấy `mqtt_host`, `mqtt_port`, `mqtt_code` lưu NVS.
* **Ai sửa thêm:** Không có.

---

### Nhóm 3 — Lớp trừu tượng & 7 Driver thiết bị (`src/drivers/`) (10 tệp)

#### 13. `firmware/src/drivers/base_driver.h` — 53 dòng
* **Chủ sở hữu:** **Thịnh (53/53 dòng — `078b9c4`, PR #22)**.
* **Tạo ra để làm gì:** Lớp cơ sở trừu tượng (`BaseDriver`) cho mọi linh kiện phần cứng; định nghĩa hợp đồng đa hình thống nhất (`init`, `is_sensor`, `is_actuator`, `execute_command`, `get_state`, `serialize_state`, `read_telemetry`) và destructor ảo `virtual ~BaseDriver()` để giải phóng tài nguyên an toàn qua smart pointer.
* **Ai sửa thêm:** Không có.

#### 14. `firmware/src/drivers/driver_registry.h` — 64 dòng
* **Chủ sở hữu chính:** **Thịnh (63/64 dòng — `078b9c4`)**, Thái thêm 1 dòng (`#include "servo_driver.h"` trong `be22cc8`).
* **Tạo ra để làm gì:** Khai báo `DriverRegistry` quản lý `std::map<String, std::unique_ptr<BaseDriver>>` và bảng ánh xạ `pin_to_device_id`, cung cấp hàm đăng ký động, tra cứu, lọc sensor/actuator và thực thi lệnh.

#### 15. `firmware/src/drivers/driver_registry.cpp` — 261 dòng
* **Chủ sở hữu chính:** **Thịnh (229/261 dòng — `078b9c4`, `1b94c00`)**, có sửa thêm của Thái (32 dòng — `be22cc8`).
* **Tạo ra để làm gì:** Hiện thực bộ kiểm tra chân GPIO an toàn trên ESP32 và nhà máy (factory) khởi tạo đúng driver theo `driver_type` từ JSON.
* **Các phần chính:**
  * Chốt chặn phần cứng (dòng 5–69): cấm GPIO `6–11` (SPI Flash), cấm `OUTPUT` trên GPIO `34–39` (input-only), ép `MQ2_GAS` / `LDR_ANALOG` dùng **ADC1** (`32, 33, 34, 35, 36, 39`) để tránh xung đột ADC2 khi bật Wi-Fi (`MT-11`, thêm bởi Thịnh ở `#73`).
  * `register_device()`, `clear_all()`, `execute_command()` (dòng 71–261).
* **Ai viết ké / sửa thêm để làm gì:**
  * **Thái (`be22cc8` — PR #59):** Thêm nhánh đăng ký driver mới `SERVO` (và đọc `defaultState`/`openAngle`/`closeAngle`, `activeLow` cho Relay/Buzzer từ `attributes`), bổ sung kiểu `bool`/`int` khi parse `command` trong `execute_command()`.

#### 16. `firmware/src/drivers/dht_driver.h` — 84 dòng
* **Chủ sở hữu:** **Thịnh (84/84 dòng — `078b9c4`, PR #22)**.
* **Tạo ra để làm gì:** Driver cảm biến nhiệt độ & độ ẩm `DHT22` (dùng thư viện `adafruit/DHT sensor library`), có cache giá trị và chặn khoảng cách đọc tối thiểu 2 giây (`DHT22_MIN_INTERVAL_MS = 2000`) đúng datasheet để tránh đọc lỗi `NaN`.
* **Ai sửa thêm:** Không có.

#### 17. `firmware/src/drivers/mq2_driver.h` — 49 dòng
* **Chủ sở hữu:** **Thịnh (49/49 dòng — `078b9c4` tạo đầu, `9f73a96` PR #80 cập nhật)**.
* **Tạo ra để làm gì:** Driver cảm biến khí gas / khói `MQ2_GAS` đọc qua `analogRead()`, ánh xạ 12-bit (0–4095) sang `gas_ppm` (0–10000 PPM) và xuất thêm `gas_adc` (thêm ở PR #80 để hỗ trợ lọc deadband ADC chính xác hơn).
* **Ai sửa thêm:** Không có.

#### 18. `firmware/src/drivers/ldr_driver.h` — 46 dòng
* **Chủ sở hữu:** **Thịnh (46/46 dòng — `078b9c4` tạo đầu, `9f73a96` PR #80 cập nhật)**.
* **Tạo ra để làm gì:** Driver cảm biến ánh sáng quang trở `LDR_ANALOG` đọc `analogRead()`, quy đổi sang `light_lux` (0–1000 Lux) và xuất thêm `light_adc` (PR #80).
* **Ai sửa thêm:** Không có.

#### 19. `firmware/src/drivers/pir_driver.h` — 37 dòng
* **Chủ sở hữu:** **Thịnh (37/37 dòng — `078b9c4`, PR #22)**.
* **Tạo ra để làm gì:** Driver cảm biến chuyển động hồng ngoại `PIR_MOTION`, đọc `digitalRead()` và trả metric `motion` là `"DETECTED"` hoặc `"CLEAR"`.
* **Ai sửa thêm:** Không có.

#### 20. `firmware/src/drivers/relay_driver.h` — 63 dòng
* **Chủ sở hữu:** **Thịnh (63/63 dòng — `078b9c4`, PR #22)**.
* **Tạo ra để làm gì:** Driver rơ-le số `RELAY_DIGITAL` bật/tắt đèn, quạt, máy bơm; hỗ trợ cả kích mức cao (`active_low = false`) lẫn kích mức thấp (`active_low = true`) phổ biến ở module relay opto ngoài thực tế, nhận lệnh `power: ON/OFF`.
* **Ai sửa thêm:** Không có.

#### 21. `firmware/src/drivers/buzzer_driver.h` — 93 dòng
* **Chủ sở hữu chính:** **Thịnh (53/93 dòng — `078b9c4`)**, Thái sửa/bổ sung 40 dòng (`be22cc8` — PR #59).
* **Tạo ra để làm gì:** Driver còi cảnh báo `BUZZER`, dùng `digitalWrite()` thay vì `tone()` để **không tranh chấp kênh PWM LEDC** với `ServoDriver`.
* **Ai viết ké / sửa thêm để làm gì:**
  * **Thái (`be22cc8` — PR #59):** Bổ sung hỗ trợ `active_low`, thêm destructor `~BuzzerDriver()` tự tắt còi khi xóa driver, chấp nhận đa dạng khóa lệnh (`state: BEEP/SILENT`, `power: ON/OFF`, `alert: true/false`, `durationMs`).

#### 22. `firmware/src/drivers/servo_driver.h` — 83 dòng
* **Chủ sở hữu:** **Thái (83/83 dòng — `be22cc8`, PR #59)**.
* **Tạo ra để làm gì:** Driver động cơ `SERVO` (ví dụ kéo rèm, mở cửa) dùng thư viện `ESP32Servo` PWM 50 Hz (500–2400 µs), nhận cả lệnh `power: ON/OFF` (quay tới `open_angle`/`close_angle`) lẫn `angle: 0..180`.
* **Ai sửa thêm:** Không có.

---

### Nhóm 4 — Giao tiếp Cloud MQTT (`src/mqtt/`) (2 tệp)

#### 23. `firmware/src/mqtt/mqtt_handler.h` — 144 dòng
* **Chủ sở hữu chính:** **Thịnh (118/144 dòng — `078b9c4`)**, Sơn thêm 14 dòng, Thái thêm 12 dòng.
* **Tạo ra để làm gì:** Khai báo `MqttHandler` bọc `PubSubClient` để quản lý kết nối broker, subscribe các topic điều khiển (`config`, `command`, `sync`, `ota`) và publish các bản tin (`telemetry`, `status`, `sync`).
* **Ai viết ké / sửa thêm để làm gì:**
  * **Sơn (`1aaddef`, `6c38425`):** Thêm `topic_sync`, `SyncMessageCallback`, `publish_sync()`, `request_config_refresh()` cho luồng `BulkSync` (`E04`) và cập nhật phiên bản/comment rule (`E02`).
  * **Thái (`9d83c87`, `be22cc8`):** Thêm `OtaClient* ota_client`, `set_ota_client()`, `topic_ota` cho luồng cập nhật firmware từ xa (`E06`).

#### 24. `firmware/src/mqtt/mqtt_handler.cpp` — 343 dòng
* **Chủ sở hữu chính:** **Thịnh (249/343 dòng / 72,6% — `078b9c4`, `1b94c00`)**, Thái 54 dòng, Sơn 40 dòng.
* **Tạo ra để làm gì:** Cài đặt kết nối Broker (Username = MAC, Password = `mqtt_code`, LWT `OFFLINE` QoS 1 Retain, `BIRTH` khi vừa nối xong), auto-reconnect non-blocking mỗi 5 giây, định tuyến message đến và xuất `telemetry`/`reported`/`status`.
* **Các phần chính & phân rã tác giả:**
  * `configure()`, `connect()`, `loop()`, `handle_command()`, `publish_telemetry()`, `publish_reported_state()`, `publish_status()`, `build_lwt_payload()`, `build_birth_payload()`: **Thịnh** viết phần lõi (`078b9c4`).
  * **Thái (`9d83c87`, `be22cc8`):** Thêm subscribe & xử lý `topic_ota` gọi `ota_client->trigger_ota(...)` (hỗ trợ cả camelCase/snake_case), chỉnh `setBufferSize` / fallback `deviceId`/`device_id` trong `handle_command()`, cập nhật `FIRMWARE_VERSION` / `build_birth_payload()`.
  * **Sơn (`6c38425`, `3e389ae`, `77a205a`):**
    * Nâng buffer MQTT lên `16384` byte để chứa đủ config nhiều rule (`#67`).
    * Subscribe `topic_sync`, định tuyến `SYNC_ACK` qua `sync_callback` và viết `publish_sync()`, `request_config_refresh()` (`#52`).
    * Viết đoạn che giá trị `"lanKey"` thành `***` khi log payload config ra Serial (`#68`, dòng 140–156) để không lộ khóa bí mật UDP LAN.
  * **Thịnh sửa thêm (`1b94c00` — PR #73):** Sửa điều kiện định tuyến `topic_sync` để xử lý cả `ALERT_ACK` và `SYNC_ACK` an toàn hơn.

---

### Nhóm 5 — Kênh UDP LAN có ký HMAC-SHA256 (`src/lan/`) (5 tệp)

> **Lưu ý kiến trúc:** Ở PR #60 (`f8d62c9`), Thịnh từng tạo phiên bản `lan_sensor_bus` ban đầu (trong `lan_control/`) để truyền UDP thô phục vụ portal và rule biên. Sau đó ở PR #68 (`77a205a`), Sơn xây dựng chuẩn giao thức bảo mật **B08 V4** (`src/lan/`) gộp cả `TEL` và `PING` vào **một socket UDP duy nhất cổng 5055** có ký HMAC-SHA256 và chống phát lại (`ReplayGuard`).

#### 25. `firmware/src/lan/sha256.h` — 166 dòng
* **Chủ sở hữu:** **Sơn (166/166 dòng — `77a205a`, PR #68)**.
* **Tạo ra để làm gì:** Cài đặt thuật toán băm `SHA-256` (FIPS 180-4) và `HMAC-SHA256` (RFC 2104) thuần C++ (header-only, không phụ thuộc `Arduino.h` hay `mbedtls`) để chạy được cả trên ESP32 lẫn `[env:native]` khi unit test trên PC.
* **Ai sửa thêm:** Không có.

#### 26. `firmware/src/lan/lan_packet.h` — 310 dòng
* **Chủ sở hữu chính:** **Sơn (297/310 dòng — `77a205a`, `f456142`)**, Thịnh thêm 13 dòng (`6ea76a5` — PR #78).
* **Tạo ra để làm gì:** Đóng gói và giải mã khung gói UDP LAN theo định dạng `UPJ1|<body JSON>|<64 hex HMAC>` (tối đa 512 byte), hỗ trợ 2 loại gói `TEL` (số đo cảm biến số) và `PING` (beacon hiện diện cho portal đa phòng), kèm hàm `equal_constant_time()` chống timing attack.
* **Ai viết ké / sửa thêm để làm gì:**
  * **Thịnh (`6ea76a5` — PR #78):** Thêm hàm `ping_space_label()` cắt an toàn chuỗi UTF-8 tên phòng về ≤ 64 byte và thay các ký tự điều khiển / HTML (`< > " ' & \` |`) thành khoảng trắng trước khi nhét vào gói `PING`.

#### 27. `firmware/src/lan/replay_guard.h` — 95 dòng
* **Chủ sở hữu:** **Sơn (95/95 dòng — `77a205a`, PR #68)**.
* **Tạo ra để làm gì:** Chống tấn công phát lại (replay attack) trên kênh UDP LAN bằng cách theo dõi tối đa 16 Gateway, mỗi Gateway nhớ tối đa 4 cặp `{boot, max_seq, last_seen_ms}`; chỉ nhận gói khi `seq > max_seq` của đúng phiên `boot` đó.
* **Ai sửa thêm:** Không có.

#### 28. `firmware/src/lan/lan_sensor_bus.h` — 97 dòng
* **Chủ sở hữu:** **Sơn (97/97 dòng — `77a205a`, PR #68)**.
* **Tạo ra để làm gì:** Khai báo `LanSensorBus` (cổng UDP `5055`, chu kỳ `PING` 10 giây, in thống kê `LanBusCounters` mỗi 60 giây, giữ tham chiếu `PeerGatewayTable` cho `LanServer`).
* **Ai sửa thêm:** Không có.

#### 29. `firmware/src/lan/lan_sensor_bus.cpp` — 218 dòng
* **Chủ sở hữu chính:** **Sơn (217/218 dòng — `77a205a`, PR #68)**, Thịnh sửa 1 dòng (`6ea76a5` — PR #78).
* **Tạo ra để làm gì:** Mở/đóng socket `WiFiUDP`, phát broadcast `255.255.255.255:5055` gói `TEL` sau mỗi lần đọc cảm biến và gói `PING` định kỳ 10 giây, đồng thời `poll()` tối đa 8 gói/lần để kiểm HMAC → kiểm `ReplayGuard` → nạp `PeerGatewayTable` (nếu `PING`) hoặc đẩy `RuleEngine` (nếu `TEL`). Thiếu `lanKey` thì tự tắt gửi/nhận.
* **Ai viết ké / sửa thêm để làm gì:**
  * **Thịnh (`6ea76a5` — PR #78):** Sửa `set_peer_info()` để bọc `space_name` qua `lan_packet::ping_space_label(...)` trước khi phát `PING`.

---

### Nhóm 6 — Cổng Web cục bộ, SoftAP cứu hộ & Bảo mật LAN (`src/lan_control/`) (9 tệp)

#### 30. `firmware/src/lan_control/lan_server.h` — 150 dòng
* **Chủ sở hữu chính:** **Thịnh (88/150 dòng — `#55`, `#60`, `#73`, `#76`, `#78`)**, **Thái tạo khung ban đầu (62/150 dòng — `ac338fe`, PR #31)**.
* **Tạo ra để làm gì:** Khai báo `LanServer` (bọc `WebServer` cổng 80) phục vụ cả API JSON (`/local/ping`, `/local/status`, `/local/command`) lẫn trang web cứu hộ HTML (`/`), cùng cấu trúc chống brute-force theo từng IP (`IpRateLimitSlot` — tối đa 4 slot IP, 5 lần sai khóa 60 giây; toàn cục 15 lần sai khóa 60 giây).
* **Ai viết ké / sửa thêm để làm gì:**
  * **Sơn (`f96810d` — PR #65):** Xóa các biến thành viên bị trùng lặp sót lại sau khi merge `#55` và `#60`.

#### 31. `firmware/src/lan_control/lan_server.cpp` — 526 dòng
* **Chủ sở hữu chính:** **Thịnh (337/526 dòng / 64,1%)**, **Thái tạo bản đầu (189/526 dòng / 35,9% — `ac338fe`, PR #31)**.
* **Tạo ra để làm gì:** Cài đặt Embedded HTTP Server chạy liên tục ở cả 2 chế độ `LAN` và `SOFTAP`:
  * Phần **Thái** viết (`ac338fe` — `E05` giai đoạn 1): khung `WebServer`, `send_cors_headers()`, `send_json()`, `send_error()`, `handle_cors_preflight()`, `handle_ping()`, lõi `handle_status()` & `handle_command()` gọi `DriverRegistry`, `handle_not_found()`, `begin()`, `stop()`, `handle_client()`.
  * Phần **Thịnh** bổ sung & nâng cấp (`#55`, `#60`, `#73`, `#76`, `#78`):
    * Thêm `handle_portal()` phục vụ trang web nhúng `LOCAL_PORTAL_HTML` từ Flash (`PROGMEM`) tại route `/`.
    * Bổ sung `IpRateLimitSlot` chống vét cạn mã PIN theo IP (`429 RATE_LIMITED` kèm `Retry-After`) và toàn cục (`MT-12`).
    * Chuyển xác thực sang dùng duy nhất `rescue_pin` cấp `System` (trả `503 RESCUE_PIN_NOT_SET` nếu chưa cấu hình).
    * Mở rộng `/local/status` trả thêm `connectivity_mode`, `space_name`, `config_version`, `rules_version`, `offline_queue_count`, `peers[]` (từ `PeerGatewayTable`) để phục vụ Portal đa phòng.
  * **Sơn (`f96810d` — PR #65):** Xóa khối `peers` bị lặp sót sau khi gộp PR #55 và #60.

#### 32. `firmware/src/lan_control/lan_portal_html.h` — 638 dòng
* **Chủ sở hữu chính:** **Thịnh (637/638 dòng — tạo ở `f8d62c9`/`42a6726`, cập nhật ở `#76`, `#78`, `#80`, `#82`)**.
* **Tạo ra để làm gì:** Chứa toàn bộ giao diện HTML/CSS/JS của **Rescue Web Portal** lưu trong `PROGMEM` (bộ nhớ Flash, không ngốn RAM, chạy 100% không cần Internet hay CDN ngoài), hỗ trợ **Client-side Peer Aggregation** (trình duyệt tự fetch song song IP các Gateway hàng xóm trong `peers` để hiển thị lưới Bento nhiều phòng), nhập `rescue_pin` tính SHA-256 cục bộ bằng WebCrypto/JS fallback, đồng bộ icon/metric DHT22/PIR/LDR/MQ2/Servo.
* **Ai viết ké / sửa thêm để làm gì:**
  * **Sơn (`77a205a` — PR #68):** Bổ sung thoát HTML an toàn (`safeName`) khi hiển thị `peer.space_name` để tránh lỗi XSS nếu tên phòng chứa ký tự đặc biệt.

#### 33. `firmware/src/lan_control/token_verifier.h` — 31 dòng
* **Chủ sở hữu chính:** **Thái tạo đầu (20 dòng — `ac338fe`)**, **Thịnh cập nhật chuẩn mới (11 dòng — `f8d62c9`, `f8dc670`)**.
* **Tạo ra để làm gì:** Khai báo `TokenVerifier` tính và kiểm tra header `X-Local-Token` (16 ký tự hex đầu của `SHA256(rescue_pin + scope_id)` với `scope_id` là `"status"` hoặc `device_id`).
* **Lưu ý thay đổi bởi Thịnh (`#76`):** Ban đầu hỗ trợ Dual-Key (`mqtt_code` hoặc `rescue_pin`), sau PR #76 Thịnh chuẩn hóa lại **chỉ dùng duy nhất `rescue_pin` cấp System** để thống nhất trải nghiệm cứu hộ.

#### 34. `firmware/src/lan_control/token_verifier.cpp` — 45 dòng
* **Chủ sở hữu chính:** **Thái tạo đầu (38 dòng — `ac338fe`)**, **Thịnh sửa logic xác thực (7 dòng — `f8d62c9`, `f8dc670`)**.
* **Tạo ra để làm gì:** Tính `SHA-256` qua `mbedtls/md.h` và so sánh thời gian hằng (`constant_time_equals`) chống side-channel attack khi kiểm tra `X-Local-Token`.

#### 35. `firmware/src/lan_control/lan_action_logger.h` — 56 dòng
* **Chủ sở hữu:** **Thái tạo interface + logger mặc định (36 dòng — `ac338fe`)**, **Thịnh viết cầu nối sang `OfflineQueue` (20 dòng — `56c1cfe`, PR #45)**.
* **Tạo ra để làm gì:** Interface `LanActionLogger` tách rời `LanServer` (`E05`) khỏi `OfflineQueue` (`E03`).
* **Các phần chính:** `DefaultLanActionLogger` (chỉ in Serial, Thái viết) và `QueueLanActionLogger` (đẩy lệnh điều khiển LAN vào `OfflineQueue` với `triggered_by = "LAN"`, Thịnh viết).

#### 36. `firmware/src/lan_control/peer_gateway_table.h` — 136 dòng
* **Chủ sở hữu:** **Thịnh (136/136 dòng — `f8d62c9`, PR #60)**.
* **Tạo ra để làm gì:** Lưu danh bạ tối đa 8 Gateway hàng xóm trong mạng LAN (MAC, IP, `space_name`, `last_seen_ms`), TTL 30 giây, tự cập nhật IP nếu DHCP đổi dựa trên khóa MAC, ưu tiên thay mục hết hạn trước rồi mới LRU, và chống tràn `millis()`.
* **Ai sửa thêm:** Không có.

#### 37. `firmware/src/lan_control/mdns_manager.h` — 33 dòng
* **Chủ sở hữu:** **Thái (33/33 dòng — `ac338fe`, PR #31)**.
* **Tạo ra để làm gì:** Khai báo `MdnsManager` quản lý quảng bá tên miền cục bộ `.local` trên ESP32.
* **Ai sửa thêm:** Không có.

#### 38. `firmware/src/lan_control/mdns_manager.cpp` — 44 dòng
* **Chủ sở hữu:** **Thái (44/44 dòng — `ac338fe`, PR #31)**.
* **Tạo ra để làm gì:** Gọi `ESPmDNS` đăng ký hostname `esp32-<6_hex_cuoi>.local` và dịch vụ `_http._tcp` cổng 80 kèm TXT record `mac`, `type=upj-gateway` để Frontend/trình duyệt tìm thấy Gateway trong LAN mà không cần nhớ IP.
* **Ai sửa thêm:** Không có.

---

### Nhóm 7 — Bộ đệm ngoại tuyến, Lọc Deadband & Hàng đợi cảnh báo (`src/offline/`) (6 tệp)

#### 39. `firmware/src/offline/offline_record.h` — 168 dòng
* **Chủ sở hữu:** **Thịnh (168/168 dòng — `56c1cfe`, `f74ccbe`)**.
* **Tạo ra để làm gì:** Sinh `UUID v4` cho `boot_session_id` (trên ESP32 dùng True RNG phần cứng `esp_random()`, trên PC test native dùng `std::mt19937`) và đóng gói dòng JSONL chuẩn cho `telemetry` (có cờ nội bộ `"hb":1` khi là heartbeat) và `action`.
* **Ai sửa thêm:** Không có.

#### 40. `firmware/src/offline/offline_queue.h` — 127 dòng
* **Chủ sở hữu:** **Thịnh (127/127 dòng — `56c1cfe`, `1b94c00`, `f74ccbe`)**.
* **Tạo ra để làm gì:** Khai báo `OfflineQueue` quản lý tệp `/offline_queue.jsonl` tối đa `MAX_QUEUE_RECORDS = 400` dòng (giới hạn an toàn cho phân vùng LittleFS 188 KB khi nhân đôi tệp `.tmp`), `TRIM_BATCH_SIZE = 50`, cùng API `read_chunk()`, `trim_oldest()`, `evict_for_space()` và `set_locked_prefix()`.
* **Ai sửa thêm:** Không có.

#### 41. `firmware/src/offline/offline_queue.cpp` — 641 dòng
* **Chủ sở hữu chính:** **Thịnh (639/641 dòng — `56c1cfe`, `1b94c00`, `f74ccbe`)**, Sơn sửa 2 dòng (`6c38425`).
* **Tạo ra để làm gì:** Cài đặt hàng đợi bền vững trên LittleFS (hỗ trợ cả `fstream` khi chạy test native trên Windows/Linux/macOS):
  * `evict_for_space()` & `EvictionPlan` (dòng 20–143, 316–459): Khi đầy 400 dòng, **không đụng vùng `[0, locked_prefix)` đang chờ `SYNC_ACK`**, giữ 400 `LineMeta` gọn nhẹ trên RAM, ưu tiên xóa bản ghi `"hb":1` (heartbeat) → telemetry biến động → chỉ xóa `action` cũ nhất khi bản ghi mới cũng là `action` (bảo vệ lịch sử thao tác/lệnh).
  * `begin()`, `push_telemetry()`, `push_action()`, `trim_oldest()`, `read_chunk()`, `clear()`: ghi ra `.tmp`, kiểm tra đủ byte trước khi `rename` đè file chính, và tự dọn `.tmp` mồ côi khi khởi động lại.
* **Ai viết ké / sửa thêm để làm gì:**
  * **Sơn (`6c38425` — PR #52):** Đổi 2 dòng `boot_session_id.empty()` → `boot_session_id.length() == 0` để biên dịch sạch cho `Arduino String` trên ESP32 khi tích hợp `E04`.

#### 42. `firmware/src/offline/offline_telemetry_filter.h` — 150 dòng
* **Chủ sở hữu:** **Thịnh (150/150 dòng — `f74ccbe` PR #77, `9f73a96` PR #80)**.
* **Tạo ra để làm gì:** Bộ lọc **Zero-Order Hold (Change-of-Value Deadband) + Heartbeat 5 phút** trước khi ghi telemetry xuống Flash. So sánh với **mẫu đã ghi thành công gần nhất** (tránh bỏ sót biến đổi chậm), tách 3 quyết định `SKIP`, `RECORD_EVENT`, `RECORD_HEARTBEAT` (để đánh dấu `"hb":1`). PR #80 bổ sung `gas_adc_deadband` (20) và `light_adc_deadband` (200).
* **Ai sửa thêm:** Không có.

#### 43. `firmware/src/offline/alert_queue.h` — 26 dòng
* **Chủ sở hữu:** **Thịnh (26/26 dòng — `04db032`, PR #74)**.
* **Tạo ra để làm gì:** Khai báo `AlertQueue` lưu tối đa 24 sự kiện cảnh báo trong thư mục `/alertq` trên LittleFS (chu kỳ retry 2,5 giây) để không mất cảnh báo rule biên khi rớt mạng.
* **Ai sửa thêm:** Không có.

#### 44. `firmware/src/offline/alert_queue.cpp` — 158 dòng
* **Chủ sở hữu:** **Thịnh (158/158 dòng — `04db032`, PR #74)**.
* **Tạo ra để làm gì:** Khi rule biên bật `notify_enabled` kích hoạt lúc offline, `push()` ghi tệp `<eventId>.json` (qua `.tmp` nguyên tử) kèm chữ ký `HMAC-SHA256` dùng `mqtt_code`; khi MQTT nối lại, `tick()` đẩy `ALERT_SYNC` lên `topic_sync`, và `acknowledge()` xác minh chữ ký `ALERT_ACK` trước khi xóa tệp khỏi `/alertq`.
* **Ai sửa thêm:** Không có.

---

### Nhóm 8 — Cập nhật Firmware từ xa OTA (`src/ota/`) (2 tệp)

#### 45. `firmware/src/ota/ota_client.h` — 90 dòng
* **Chủ sở hữu:** **Thái (90/90 dòng — `9d83c87`, PR #47)**.
* **Tạo ra để làm gì:** Khai báo `OtaClient`, enum `OtaState` (`IDLE`, `DOWNLOADING`, `SUCCESS`, `FAILED`) và task FreeRTOS riêng tải & nạp firmware song song không chặn vòng lặp chính.
* **Ai sửa thêm:** Không có.

#### 46. `firmware/src/ota/ota_client.cpp` — 302 dòng
* **Chủ sở hữu:** **Thái (302/302 dòng — `9d83c87` PR #47, `be22cc8` PR #59)**.
* **Tạo ra để làm gì:** Cài đặt luồng OTA an toàn cho ESP32: tạo FreeRTOS task trên Core 0, tải streaming từng chunk 4 KB qua HTTP/HTTPS (`WiFiClientSecure`), tính **SHA-256 phần cứng bằng `mbedtls`** đồng thời trong lúc ghi vào phân vùng Flash thụ động (`Update.h`); sai checksum hoặc đứt mạng thì `Update.abort()` và **không reboot** (chống brick mạch); thành công thì gửi `SUCCESS` lên MQTT và khởi động lại sang phân vùng mới.
* **Ai sửa thêm:** Không có (Thái tự chỉnh thêm trong PR #59).

---

### Nhóm 9 — Bộ máy luật tự động hóa tại biên Edge Rule Engine (`src/rule_engine/`) (8 tệp)

#### 47. `firmware/src/rule_engine/rule_logic.h` — 167 dòng
* **Chủ sở hữu:** **Sơn (167/167 dòng — `1aaddef` PR #34, `3e389ae` PR #67)**.
* **Tạo ra để làm gì:** Cài đặt toán học đánh giá luật thuần C++ (không phụ thuộc Arduino để chạy test native) khớp 1-1 với Backend `RuleEvaluatorServiceImpl`: hỗ trợ `GT/GTE/LT/LTE/EQ/NEQ`, **Hysteresis** (ngưỡng đệm chống bật/tắt liên tục), chỉ kích ở **cạnh lên (`false → true`)**, và **Cooldown** chống spam lệnh.
* **Ai sửa thêm:** Không có.

#### 48. `firmware/src/rule_engine/metric_value.h` — 45 dòng
* **Chủ sở hữu:** **Sơn (45/45 dòng — `f456142`, PR #70)**.
* **Tạo ra để làm gì:** Quy đổi giá trị số đo thành `double` cho rule engine (số giữ nguyên, chuỗi `"DETECTED"`/`"CLEAR"` của cảm biến PIR quy về `1.0`/`0.0` đồng bộ với Cloud).
* **Ai sửa thêm:** Không có.

#### 49. `firmware/src/rule_engine/latest_value_store.h` — 41 dòng
* **Chủ sở hữu:** **Sơn (41/41 dòng — `3e389ae`, PR #67)**.
* **Tạo ra để làm gì:** Lưu giá trị cảm biến mới nhất theo `(device_id, metric)` trên RAM để đánh giá rule đa điều kiện (`AND`); tự hết hạn sau `STALE_AFTER_MS = 300000` (5 phút) giống Cloud.
* **Ai sửa thêm:** Không có.

#### 50. `firmware/src/rule_engine/edge_rule.h` — 180 dòng
* **Chủ sở hữu chính:** **Sơn (175/180 dòng — `3e389ae`, PR #67)**, Thịnh thêm 5 dòng (`04db032` — PR #74).
* **Tạo ra để làm gì:** Định nghĩa struct `EdgeCondition`, `EdgeRule` và bộ parser JSON từ `/rules_offline.json` (hỗ trợ 1–5 điều kiện `conditions[]`, hysteresis riêng từng điều kiện, `priority`, đồng thời tương thích ngược với dạng `condition` đơn cũ và `camelCase`/`snake_case`).
* **Ai viết ké / sửa thêm để làm gì:**
  * **Thịnh (`04db032` — PR #74):** Thêm trường `bool notify_enabled` và cho phép parser chấp nhận rule chỉ gửi cảnh báo (không bắt buộc có `action` khi `notifyEnabled == true`).

#### 51. `firmware/src/rule_engine/rule_arbitration.h` — 62 dòng
* **Chủ sở hữu:** **Sơn (62/62 dòng — `3e389ae`, PR #67)**.
* **Tạo ra để làm gì:** Bộ trọng tài phân xử xung đột khi nhiều rule cùng kích hoạt trong một nhịp đọc: sắp theo `priority` nhỏ nhất thắng (bằng nhau giữ thứ tự từ Backend), rule trùng `command_key` trên cùng `action_device_id` với rule thắng sẽ bị chặn (`SUPERSEDED`).
* **Ai sửa thêm:** Không có.

#### 52. `firmware/src/rule_engine/rule_set.h` — 184 dòng
* **Chủ sở hữu chính:** **Sơn (156/184 dòng — `3e389ae`, `f456142`)**, Thịnh bổ sung 28 dòng (`f74ccbe` — PR #77).
* **Tạo ra để làm gì:** Lõi đánh giá 2 pha thuần C++ (`MAX_RULES = 32`), giữ nguyên trạng thái RAM nếu reload rule cùng điều kiện, đánh giá đa điều kiện `AND` + phân xử `RuleArbitration`, hỗ trợ cả chế độ `FIRED` (offline) và `SHADOW_FIRED` (standby khi online để tránh bắn trùng lúc vừa rớt mạng).
* **Ai viết ké / sửa thêm để làm gì:**
  * **Thịnh (`f74ccbe` — PR #77):** Thêm cờ đầu ra `out_threshold_changed` phát hiện thời điểm điều kiện/rule vừa đổi trạng thái ngưỡng, giúp `OfflineTelemetryFilter` ép ghi ngay mẫu cảm biến ngay tại điểm vượt ngưỡng thay vì bị deadband bỏ qua.

#### 53. `firmware/src/rule_engine/rule_engine.h` — 81 dòng
* **Chủ sở hữu chính:** **Sơn (76/81 dòng — `1aaddef`, `3e389ae`, `77a205a`)**, Thịnh thêm 5 dòng (`04db032`, `f74ccbe`).
* **Tạo ra để làm gì:** Khai báo `RuleEngine` (lớp bọc Arduino cho `RuleSet`), `RuleFireEvent`, đọc `/rules_offline.json`, `sync_rules_version()`, `references_device()`, đồng hồ 64-bit `esp_timer` `now_ms()`.
* **Ai viết ké / sửa thêm để làm gì:**
  * **Thịnh (`04db032`, `f74ccbe`):** Thêm `bool notify_enabled` vào `RuleFireEvent` (để `AlertQueue` biết rule nào cần báo động) và đổi kiểu trả về của `process_reading()`/`process_telemetry()` sang `bool` (`threshold_changed`) cho bộ lọc deadband.

#### 54. `firmware/src/rule_engine/rule_engine.cpp` — 158 dòng
* **Chủ sở hữu chính:** **Sơn (141/158 dòng — `1aaddef`, `3e389ae`, `77a205a`)**, Thịnh thêm 17 dòng (`04db032`, `f74ccbe`).
* **Tạo ra để làm gì:** Hiện thực nạp `/rules_offline.json` (tối đa 16 KB), kiểm tra `references_device()` cho kênh UDP LAN, chạy `RuleSet::process()` và gọi `DriverRegistry::execute_command()` khi thắng phân xử.
* **Ai viết ké / sửa thêm để làm gì:**
  * **Thịnh (`04db032` — PR #74):** Xử lý nhánh `action_device_id.isEmpty()` trong `fire()` cho rule chỉ bật cảnh báo (`notify_enabled`) và truyền `rule.notify_enabled` vào `RuleFireEvent`.
  * **Thịnh (`f74ccbe` — PR #77):** Trả về `threshold_changed` từ `process_reading()` / `process_telemetry()`.

---

### Nhóm 10 — Đồng bộ bù dữ liệu ngoại tuyến Bulk Sync (`src/sync/`) (3 tệp)

#### 55. `firmware/src/sync/bulk_sync_logic.h` — 217 dòng
* **Chủ sở hữu:** **Sơn (217/217 dòng — `6c38425`, PR #52)**.
* **Tạo ra để làm gì:** Logic thuần C++ chuyển đổi từng dòng `/offline_queue.jsonl` (`E03`) sang định dạng chunk gửi lên `v1/controllers/{mac}/sync` (`<= 100` dòng, `<= 6500` byte, tách chunk theo `boot_session_id`), tính thời điểm ISO-8601 UTC (`format_iso8601_utc`), và parse `SYNC_ACK` từ Backend.
* **Ai sửa thêm:** Không có.

#### 56. `firmware/src/sync/bulk_sync_engine.h` — 206 dòng
* **Chủ sở hữu chính:** **Sơn (185/206 dòng — `6c38425` PR #52, `3e389ae` PR #67)**, Thịnh bổ sung 21 dòng (`1b94c00` PR #73, `f74ccbe` PR #77).
* **Tạo ra để làm gì:** Máy trạng thái `BulkSyncEngine` (`IDLE`, `SENDING`, `WAITING_ACK`, `BACKOFF`) cùng interface `SyncIo` để tách khỏi phần cứng khi test native. Đọc chunk → gửi MQTT → đợi `SYNC_ACK` (tối đa 10s, retry 3 lần, nghỉ 60s) → xóa đúng số dòng đã ACK → lặp tới khi hết hàng đợi.
* **Ai viết ké / sửa thêm để làm gì:**
  * **Thịnh (`1b94c00` — PR #73):** Thêm hàm `remove_queue_lines()` kiểm tra nếu `io_.remove_lines()` thất bại (lỗi Flash) thì chuyển sang `BACKOFF` để thử lại thay vì gửi trùng sai thứ tự.
  * **Thịnh (`f74ccbe` — PR #77):** Thêm `io_.set_locked_prefix(pending_.lines_consumed)` khi ở `WAITING_ACK` (và trả về `0` khi xong/ngắt kết nối) để khóa các dòng đầu hàng đợi, ngăn `OfflineQueue::evict_for_space()` làm trượt chỉ số xóa khi có lệnh LAN chen vào lúc đang chờ ACK.

#### 57. `firmware/src/sync/bulk_sync_arduino.h` — 49 dòng
* **Chủ sở hữu chính:** **Sơn (48/49 dòng — `6c38425`)**, Thịnh thêm 1 dòng (`f74ccbe`).
* **Tạo ra để làm gì:** Cài đặt `ArduinoSyncIo` nối `BulkSyncEngine` vào phần cứng ESP32 (`OfflineQueue`, `MqttHandler`, và đồng bộ giờ NTP `start_time_sync()`).
* **Ai viết ké / sửa thêm để làm gì:**
  * **Thịnh (`f74ccbe` — PR #77):** Nối `set_locked_prefix(size_t n)` tới `queue_.set_locked_prefix(n)`.

---

### Nhóm 11 — Bộ kiểm thử C++ chạy trên máy dev (`test/`, `pio test -e native`) (12 tệp)

| STT | Tệp test | Số dòng | Chủ sở hữu & chỉnh sửa | Nội dung kiểm thử |
| :-: | :--- | :---: | :--- | :--- |
| 58 | `firmware/test/test_offline_queue/test_main.cpp` | 680 | **Thịnh (680/680 — `#45`, `#77`, `#80`)** | 10 suite test cho `OfflineRecord`, `OfflineQueue`, `OfflineTelemetryFilter` + mô phỏng kịch bản 6 giờ (23.766 lần đọc, đỉnh gas, mất tín hiệu, 31 action, deadband ADC, khóa `locked_prefix`). |
| 59 | `firmware/test/test_lan_security/test_main.cpp` | 212 | **Thịnh (212/212 — `#60`, `#76`)** | Kiểm thử logic Rate Limiting (Per-IP 5 lần + Global 15 lần, khóa 60s) và xác thực đơn khóa `rescue_pin` cấp System cho `LanServer` (`E05`). |
| 60 | `firmware/test/test_bulk_sync/test_main.cpp` | 394 | **Sơn (363 — `#52`), Thịnh (31 — `#73`)** | 22 Unity tests cho `BulkSyncLogic` & `BulkSyncEngine` (ISO-8601, chunking, timeout, backoff, ignore stale ACK). Thịnh thêm test `test_engine_waits_to_retry_when_queue_trim_fails`. |
| 61 | `firmware/test/test_edge_rule/test_main.cpp` | 200 | **Sơn (188 — `#67`), Thịnh (12 — `#74`)** | 10 Unity tests cho parser `edge_rule.h` (cả dạng mới `conditions[]` lẫn dạng cũ). Thịnh thêm ca kiểm tra rule chỉ bật `notifyEnabled` không có `action`. |
| 62 | `firmware/test/test_lan_packet/test_main.cpp` | 367 | **Sơn (356 — `#68`, `#70`), Thịnh (11 — `#78`)** | 31 Unity tests cho khung gói `UPJ1|...|HMAC`, vector HMAC chuẩn, `TEL` và `PING`. Thịnh thêm test cho hàm `ping_space_label()` cắt UTF-8 và lọc ký tự HTML. |
| 63 | `firmware/test/test_peer_gateway_table/test_main.cpp` | 67 | **Sơn (67/67 — `#68`)** | 4 Unity tests viết lại từ `test_lan_sensor_bus` của Thịnh (`#60`) để kiểm tra `PeerGatewayTable` (TTL 30s, đổi IP giữ tên phòng, thay thế mục hết hạn trước). |
| 64 | `firmware/test/test_latest_value_store/test_main.cpp` | 56 | **Sơn (56/56 — `#67`)** | 5 Unity tests kiểm tra lưu giá trị mới nhất và hết hạn sau 300 giây (`LatestValueStore`). |
| 65 | `firmware/test/test_replay_guard/test_main.cpp` | 132 | **Sơn (132/132 — `#68`)** | 12 Unity tests kiểm tra chống phát lại `ReplayGuard` (16 gateway × 4 boot). |
| 66 | `firmware/test/test_rule_arbitration/test_main.cpp` | 88 | **Sơn (88/88 — `#67`)** | 6 Unity tests kiểm tra trọng tài xung đột theo `priority` và `command_key`. |
| 67 | `firmware/test/test_rule_logic/test_main.cpp` | 306 | **Sơn (306/306 — `#34`, `#67`)** | 26 Unity tests kiểm tra Hysteresis, Cooldown, cạnh lên/xuống khớp 1-1 với Cloud. |
| 68 | `firmware/test/test_rule_set/test_main.cpp` | 293 | **Sơn (293/293 — `#67`, `#68`, `#70`)** | 16 Unity tests cho `RuleSet` đa điều kiện `AND`, standby `SHADOW_FIRED`, reload giữ trạng thái. |
| 69 | `firmware/test/test_sha256/test_main.cpp` | 113 | **Sơn (113/113 — `#68`)** | 10 Unity tests kiểm tra `SHA-256` & `HMAC-SHA256` bằng vector chuẩn NIST và RFC 4231. |

---

## Phần 3 — Bản đồ các tệp giao cắt (Shared Files) cần nhớ nhanh khi Hội đồng hỏi

Nếu thầy/cô mở ngẫu nhiên một tệp có **nhiều người cùng sửa** và hỏi *"đoạn này em viết hay bạn em viết?"*, dưới đây là bảng tra nhanh **19 tệp giao cắt** trong `firmware/`:

| Tệp | Người tạo gốc | Người sửa thêm & Lý do cụ thể |
| :--- | :--- | :--- |
| `src/main.cpp` | **Thịnh** (`#22`) | **Sơn** gắn `RuleEngine` (`#34`), `BulkSyncEngine` (`#52`), `LanSensorBus` (`#68`); **Thái** gắn `LanServer`/`mDNS` (`#31`), `OtaClient` (`#47`), `ProvisionManager` (`#59`, `#85`). |
| `src/config/config_manager.cpp` / `.h` | **Thịnh** (`#22`) | **Sơn** thêm mục `4b` (`rules_offline.json`, `#34`, `#67`) & mục `8` (`lanKey`, `#68`); **Thái** chuẩn hóa dual-case & thuộc tính E2E (`#59`). |
| `src/drivers/driver_registry.cpp` / `.h` | **Thịnh** (`#22`) | **Thái** thêm `ServoDriver`, `activeLow` & thuộc tính actuator (`#59`). |
| `src/drivers/buzzer_driver.h` | **Thịnh** (`#22`) | **Thái** thêm `active_low`, `~BuzzerDriver()`, nhận thêm khóa `power`/`alert`/`durationMs` (`#59`). |
| `src/mqtt/mqtt_handler.cpp` / `.h` | **Thịnh** (`#22`) | **Thái** thêm luồng `topic_ota` (`#47`, `#59`); **Sơn** thêm `topic_sync` (`#52`), buffer 16 KB (`#67`) & che `lanKey` khi log Serial (`#68`). |
| `src/lan_control/lan_server.cpp` / `.h` | **Thái** (`#31`) | **Thịnh** mở rộng toàn diện Portal HTML, SoftAP, rate-limit theo IP/global, single `rescue_pin`, `/local/status` đa phòng (`#55`, `#60`, `#73`, `#76`, `#78`); **Sơn** dọn code trùng sau merge (`#65`). |
| `src/lan_control/token_verifier.cpp` / `.h` | **Thái** (`#31`) | **Thịnh** đổi từ Dual-Key sang chỉ dùng duy nhất `rescue_pin` cấp System (`#60`, `#76`). |
| `src/lan_control/lan_action_logger.h` | **Thái** (`#31`) | **Thịnh** viết `QueueLanActionLogger` nối lệnh LAN vào `OfflineQueue` (`#45`). |
| `src/lan_control/lan_portal_html.h` | **Thịnh** (`#60`) | **Sơn** thêm escape `safeName` chống XSS cho tên phòng trong card peer (`#68`). |
| `src/lan/lan_packet.h` & `lan_sensor_bus.cpp` | **Sơn** (`#68`) | **Thịnh** thêm `ping_space_label()` cắt UTF-8 ≤ 64B và lọc ký tự HTML cho tên phòng trong gói `PING` (`#78`). |
| `src/offline/offline_queue.cpp` | **Thịnh** (`#45`) | **Sơn** đổi 2 dòng `boot_session_id.empty()` sang `length() == 0` để build ESP32 (`#52`). |
| `src/rule_engine/rule_engine.cpp` / `.h`, `edge_rule.h`, `rule_set.h` | **Sơn** (`#34`, `#67`) | **Thịnh** thêm `notify_enabled` + rule chỉ cảnh báo cho `AlertQueue` (`#74`) và cờ `threshold_changed` cho bộ lọc deadband (`#77`). |
| `src/sync/bulk_sync_engine.h` & `bulk_sync_arduino.h` | **Sơn** (`#52`) | **Thịnh** thêm xử lý fallback `BACKOFF` khi xóa queue lỗi (`#73`) và cơ chế khóa `set_locked_prefix()` (`#77`). |
| `platformio.ini` | **Thịnh** (`#22`) | **Sơn** thêm `[env:native]` & `ArduinoJson` (`#34`, `#67`); **Thái** gắn `partitions.csv` & `copy_firmware.py` (`#59`). |
| `test/test_bulk_sync`, `test_edge_rule`, `test_lan_packet` | **Sơn** (`#52`, `#67`, `#68`) | **Thịnh** bổ sung test case tương ứng cho các phần mình thêm vào (`#73`, `#74`, `#78`). |
