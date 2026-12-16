# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — base_driver.h, driver_registry.cpp & 6 Driver E01

Hệ thống 8 tệp này tạo thành tầng trừu tượng phần cứng (**HAL — Hardware Abstraction Layer**, Task **E01**) của **ESP32 Gateway** theo kiến trúc đa hình hướng đối tượng (**OOP Polymorphism**) và **IoC Container** (`DriverRegistry`). Lớp cơ sở thuần trừu tượng `BaseDriver` (`base_driver.h`) định nghĩa một giao diện thống nhất cho cả hai nhánh thiết bị — **Sensor** (`read_telemetry`) và **Actuator** (`execute_command`, `get_state`, `serialize_state`) — để toàn bộ tầng nghiệp vụ phía trên hoàn toàn tách rời khỏi chi tiết chân mạch hay giao thức vật lý của từng linh kiện. Ở trung tâm điều phối, `DriverRegistry` (`driver_registry.cpp`) đóng vai trò **Factory + IoC Container** nắm quyền sở hữu duy nhất (`std::unique_ptr<BaseDriver>`) và áp đặt các **hàng rào bảo vệ phần cứng ESP32** ngay lúc nạp cấu hình: chặn vùng chân **SPI Flash nội bộ (`GPIO 6–11`)** để tránh treo/hỏng flash, chặn xuất tín hiệu trên các chân **chỉ-nhập (`GPIO 34–39`)**, ép cứng quy tắc **chỉ dùng ADC1 (`32, 33, 34, 35, 36, 39`)** cho `MQ2_GAS` và `LDR_ANALOG` (**MT-11**) nhằm loại bỏ xung đột phần cứng giữa **ADC2** và bộ thu phát **Wi-Fi**, đồng thời loại bỏ hoàn toàn đoạn hardcode `pin == 13` cũ từng ép nhầm `RELAY_DIGITAL` thành `SERVO` gây hại rơ-le cơ. Phía trên `DriverRegistry`, bốn module cốt lõi tương tác trực tiếp với driver qua container này: `ConfigManager` gọi `is_supported_driver`, `validate_gpio_for_driver`, chụp trạng thái actuator qua `get_actuators()` + `serialize_state()` trước khi `clear_all()`, gọi `register_device()` để dựng lại toàn bộ thiết bị rồi khôi phục trạng thái đang bật qua `execute_command()` (**MT-14**); vòng lặp chính `main.cpp` duyệt `get_sensors()` gọi `read_telemetry()` rồi đẩy sang `RuleEngine`, `MqttHandler` (khi online) hoặc `OfflineTelemetryFilter` / `OfflineQueue` (khi offline); `MqttHandler` thực thi lệnh từ Cloud qua `execute_command()` và phản hồi bằng `serialize_state()`; `RuleEngine` kiểm tra tồn tại thiết bị qua `get_driver_by_id()` khi nạp luật và tự động kích hoạt actuator cục bộ qua `execute_command()`; còn `LanServer` xác thực token mạng nội bộ rồi tra `get_driver_by_id()`, kiểm tra `is_actuator()`, thực thi `execute_command()` và trả về JSON trạng thái qua `serialize_state()`. Sáu tệp header driver còn lại hiện thực hóa cụ thể giao diện `BaseDriver` gồm: `dht_driver.h` (cảm biến số DHT22 kèm bộ đệm **cache tối thiểu 2 giây** theo datasheet), `mq2_driver.h` (cảm biến khí gas xuất đồng thời `gas_adc` thô và `gas_ppm` theo nâng cấp `#80`), `ldr_driver.h` (quang trở ánh sáng xuất đồng thời `light_adc` và `light_lux` theo `#80`), `pir_driver.h` (cảm biến chuyển động hồng ngoại trả `"DETECTED"`/`"CLEAR"`), `relay_driver.h` (rơ-le số hỗ trợ cờ đảo mức logic `active_low`), và `buzzer_driver.h` (còi báo động điều khiển thuần `digitalWrite` để **tránh xung đột kênh LEDC PWM Timer** với `ServoDriver`).

---

## 1. `base_driver.h` — Lớp trừu tượng cơ sở (`BaseDriver`) & Hợp đồng đa hình HAL

Toàn bộ tệp `base_driver.h` định nghĩa hợp đồng giao tiếp chung giữa `DriverRegistry` / các module nghiệp vụ với mọi driver phần cứng cụ thể. Việc cung cấp triển khai mặc định trả về `false` (hoặc hàm rỗng) cho các phương thức không thuộc vai trò của thiết bị (ví dụ cảm biến không có `execute_command`, thiết bị chấp hành không có `read_telemetry`) giúp các lớp con chỉ cần `override` đúng phần năng lực của mình mà vẫn giữ được tính đa hình an toàn qua con trỏ `BaseDriver*`.

```cpp
// ============================================================================
// CỤM 1: INCLUDE GUARDS & THƯ VIỆN NỀN CHO LỚP TRỪU TƯỢNG BASEDRIVER
// Móc nối: Được include bởi `driver_registry.h` và tất cả 7 header driver con (`dht_driver.h`, `mq2_driver.h`, `ldr_driver.h`, `pir_driver.h`, `relay_driver.h`, `buzzer_driver.h`, `servo_driver.h`).
// ============================================================================
// Kiểm tra macro `BASE_DRIVER_H` chưa được định nghĩa để ngăn nạp trùng lặp nội dung lớp `BaseDriver` trong cùng đơn vị biên dịch.
#ifndef BASE_DRIVER_H
// Định nghĩa macro đánh dấu `BASE_DRIVER_H` ngay lần nạp đầu tiên nhằm khóa mọi lệnh `#include "base_driver.h"` tiếp theo.
#define BASE_DRIVER_H

// Nạp thư viện lõi `<Arduino.h>` cung cấp kiểu chuỗi `String`, hàm GPIO (`pinMode`, `digitalWrite`, `digitalRead`, `analogRead`), `millis()` và các hằng số `INPUT`/`OUTPUT`/`HIGH`/`LOW`.
#include <Arduino.h>
// Nạp thư viện `<ArduinoJson.h>` cung cấp kiểu `JsonObject` để các hàm `read_telemetry()` và `serialize_state()` ghi trực tiếp metric/trạng thái mà không cấp phát chuỗi trung gian thừa.
#include <ArduinoJson.h>

// ============================================================================
// CỤM 2: ĐỊNH NGHĨA LỚP CƠ SỞ `BaseDriver` — THUỘC TÍNH ĐỊNH DANH, HÀM THUẦN ẢO & GIAO DIỆN SENSOR / ACTUATOR
// Móc nối: `DriverRegistry` lưu `std::map<String, std::unique_ptr<BaseDriver>>`; `main.cpp`, `MqttHandler`, `ConfigManager`, `LanServer` thao tác qua con trỏ `BaseDriver*`.
// ============================================================================
/**
 * @brief Lớp trừu tượng cơ sở (Abstract Base Class) cho mọi Driver phần cứng trong hệ thống.
 * Tuân thủ quy ước đặt tên snake_case theo docs/04-contract.md.
 */
// Khai báo lớp cơ sở `BaseDriver` đóng vai trò giao diện HAL thống nhất cho toàn bộ cảm biến và thiết bị chấp hành trên ESP32:
class BaseDriver {
// Vùng thuộc tính `protected` cho phép các lớp driver con (như `RelayDriver`, `DhtDriver`, `BuzzerDriver`) truy cập trực tiếp `gpio_pin` mà vẫn ẩn với bên ngoài:
protected:
    // Định danh duy nhất của thiết bị trên Cloud/Gateway (ví dụ `"dht_living_room"` hoặc `"relay_fan_1"`), dùng làm khóa tra cứu trong `DriverRegistry`.
    String device_id;
    // Chuỗi tên loại driver chuẩn hóa theo hợp đồng (ví dụ `"DHT22"`, `"RELAY_DIGITAL"`, `"MQ2_GAS"`, `"BUZZER"`).
    String driver_type;
    // Số hiệu chân GPIO vật lý trên ESP32 mà thiết bị này đang đấu nối (trong dải hợp lệ `0..39` đã qua kiểm tra an toàn).
    int gpio_pin;
    // Chế độ chân GPIO dạng chuỗi từ cấu hình (`"INPUT"` đối với cảm biến hoặc `"OUTPUT"` đối với thiết bị chấp hành).
    String gpio_mode;

// Bắt đầu vùng giao diện công khai (`public`) phục vụ `DriverRegistry` và các tầng gọi nghiệp vụ phía trên:
public:
    // Hàm tạo nhận bộ 4 thông số định danh & phần cứng từ lớp con và khởi tạo trực tiếp qua member initializer list:
    BaseDriver(const String& id, const String& type, int pin, const String& mode)
        // Gán lần lượt `device_id`, `driver_type`, `gpio_pin` và `gpio_mode` trước khi vào thân hàm tạo rỗng.
        : device_id(id), driver_type(type), gpio_pin(pin), gpio_mode(mode) {}

    // Hàm hủy ảo (`virtual destructor`) mặc định: bắt buộc phải có để `std::unique_ptr<BaseDriver>` giải phóng đúng lớp con (ví dụ gọi `~BuzzerDriver()` tắt còi) khi xóa khỏi `DriverRegistry`.
    virtual ~BaseDriver() = default;

    // Khởi tạo phần cứng (pinMode, cấu hình ngoại vi ban đầu)
    // Phương thức thuần ảo `init() = 0`: mọi driver con bắt buộc phải cài đặt để thiết lập `pinMode` hoặc khởi động thư viện ngoại vi (`dht.begin()`, `servo.attach(...)`).
    virtual bool init() = 0;

    // Định danh
    // Getter trả về `device_id` của thiết bị (được `main.cpp` và `ConfigManager` gọi thường xuyên khi đóng gói telemetry hoặc chụp trạng thái).
    String get_device_id() const { return device_id; }
    // Getter trả về chuỗi `driver_type` để phục vụ log chẩn đoán hoặc kiểm tra phân loại thiết bị.
    String get_driver_type() const { return driver_type; }
    // Getter trả về số chân `gpio_pin` đang gán cho driver (được `DriverRegistry::register_device` dùng để giải phóng chân cũ khi hot-reload cấu hình).
    int get_pin() const { return gpio_pin; }
    // Getter trả về chuỗi chế độ chân `"INPUT"` hoặc `"OUTPUT"` hiện tại của thiết bị.
    String get_mode() const { return gpio_mode; }

    // Phương thức thuần ảo `is_sensor() const = 0`: lớp con phải khai báo `true` nếu là cảm biến (`DHT22`, `MQ2_GAS`, `LDR_ANALOG`, `PIR_MOTION`) hoặc `false` nếu là actuator.
    virtual bool is_sensor() const = 0;
    // Phương thức thuần ảo `is_actuator() const = 0`: lớp con phải khai báo `true` nếu là thiết bị chấp hành (`RELAY_DIGITAL`, `SERVO`, `BUZZER`) để `DriverRegistry::get_actuators()` lọc đúng.
    virtual bool is_actuator() const = 0;

    // Dành cho Thiết bị chấp hành (Actuator): nhận lệnh và phản hồi trạng thái hiện tại
    // Phương thức ảo thực thi lệnh điều khiển theo cặp khóa-giá trị (ví dụ `"power"`/`"ON"`), mặc định trả `false` cho các driver không phải actuator (hoặc không hiểu lệnh):
    virtual bool execute_command(const String& command_key, const String& command_value) {
        // Trả về `false` theo mặc định để ngăn việc gọi nhầm hoặc truyền lệnh không được hỗ trợ báo thành công giả.
        return false;
    }

    // Phương thức ảo truy vấn đơn lẻ một khóa trạng thái `state_key` ghi ra tham chiếu `out_value`; mặc định trả `false` nếu driver không có trạng thái đó:
    virtual bool get_state(const String& state_key, String& out_value) const {
        // Trả về `false` mặc định cho các lớp con chưa cài đặt hoặc không hỗ trợ khóa trạng thái được hỏi.
        return false;
    }

    // Phương thức ảo tuần tự hóa toàn bộ trạng thái hiện tại của actuator vào `JsonObject& out_state` (dùng cho `MqttHandler`, `LanServer` và `ConfigManager` MT-14); mặc định không làm gì.
    virtual void serialize_state(JsonObject& out_state) const {}

    // Dành cho Cảm biến (Sensor): đọc giá trị đo đạc và ghi vào JSON payload
    // Phương thức ảo đọc dữ liệu cảm biến và điền các trường metric vào `JsonObject& out_telemetry`; mặc định trả `false` đối với các actuator:
    virtual bool read_telemetry(JsonObject& out_telemetry) {
        // Trả về `false` mặc định nên nếu vô tình gọi `read_telemetry` trên actuator sẽ bị bỏ qua an toàn.
        return false;
    }
// Kết thúc khai báo lớp cơ sở `BaseDriver`.
};

// Kết thúc khối bảo vệ include guard `BASE_DRIVER_H` ở cuối tệp header.
#endif // BASE_DRIVER_H
```

---

## 2. `driver_registry.cpp` — Nhóm 1: Bảng tra cứu GPIO phần cứng ESP32, `is_supported_driver` & `validate_gpio_for_driver`

Phần đầu của `driver_registry.cpp` đóng vai trò **lá chắn phần cứng (Hardware Guardrail)** cho toàn bộ Gateway. Vì cấu hình thiết bị từ Cloud (`config.json` qua `ConfigManager`) có thể chứa bất kỳ số chân GPIO nào do người dùng cấu hình sai, các hàm tĩnh `is_supported_driver` và `validate_gpio_for_driver` được gọi ở cả bước **tiền kiểm (`validate_config`)** lẫn bước **đăng ký thực thi (`register_device`)**, giúp chặn triệt để các lỗi gây crash firmware hoặc mất khả năng đọc ADC khi bật Wi-Fi (**MT-11**).

```cpp
// ============================================================================
// CỤM 1: INCLUDE HEADER `driver_registry.h` & CÁC BẢNG HẰNG SỐ PHẦN CỨNG GPIO ESP32
// Móc nối: `ConfigManager::validate_devices()` và `DriverRegistry::register_device()` dùng chung các bảng tra cứu này để chặn cấu hình chân nguy hiểm.
// ============================================================================
// Nạp header `driver_registry.h` khai báo lớp `DriverRegistry` cùng toàn bộ 7 header driver con (`RelayDriver`, `DhtDriver`, `Mq2Driver`, `PirDriver`, `LdrDriver`, `BuzzerDriver`, `ServoDriver`).
#include "driver_registry.h"

// ---- Bảng tra cứu chân GPIO an toàn cho ESP32 DevKit ----
// GPIO 6-11: kết nối SPI Flash nội bộ, tuyệt đối không dùng
// Khai báo mảng tĩnh cục bộ (internal linkage) chứa 6 chân `6..11` nối trực tiếp tới chip bộ nhớ SPI Flash trên module ESP-WROOM-32; kéo mức hoặc đổi `pinMode` các chân này sẽ làm treo/reboot CPU ngay lập tức.
static const int FLASH_PINS[] = {6, 7, 8, 9, 10, 11};
// Lưu số phần tử của mảng `FLASH_PINS` (`6`) để truyền vào hàm tìm kiếm tuyến tính `is_in_array`.
static const int FLASH_PINS_COUNT = 6;

// GPIO 34-39: chỉ hỗ trợ INPUT (không có mạch OUTPUT bên trong)
// Khai báo mảng 4 chân input-only trên ESP32 DevKit (`34, 35, 36, 39` — lưu ý GPIO 37, 38 không được đưa ra pinout DevKit phổ thông): các chân này chỉ đọc được tín hiệu vào, không xuất được xung Relay/Servo/Buzzer.
static const int INPUT_ONLY_PINS[] = {34, 35, 36, 39};
// Lưu số phần tử của mảng `INPUT_ONLY_PINS` (`4`) phục vụ kiểm tra cho nhóm driver yêu cầu `OUTPUT`.
static const int INPUT_ONLY_PINS_COUNT = 4;

// GPIO hỗ trợ ADC (ADC1 channel): cần thiết cho MQ2_GAS và LDR_ANALOG
// ADC2 (GPIO 0,2,4,12-15,25-27) bị conflict khi WiFi bật nên chỉ dùng ADC1
// Khai báo mảng 6 chân thuộc bộ chuyển đổi tương tự-số **ADC1** (`32, 33, 34, 35, 36, 39`): bắt buộc dùng cho cảm biến analog khi Gateway kết nối Wi-Fi vì bộ **ADC2** bị driver Wi-Fi của ESP-IDF chiếm dụng độc quyền.
static const int ADC1_PINS[] = {32, 33, 34, 35, 36, 39};
// Lưu số phần tử của mảng `ADC1_PINS` (`6`) phục vụ kiểm tra bắt buộc cho `MQ2_GAS` và `LDR_ANALOG`.
static const int ADC1_PINS_COUNT = 6;

// Hàm tiện ích nội bộ `is_in_array` kiểm tra số nguyên `val` có nằm trong mảng `arr` độ dài `len` hay không:
static bool is_in_array(int val, const int arr[], int len) {
    // Duyệt tuần tự qua từng phần tử từ chỉ số `0` đến `len - 1` (kích thước mảng tối đa 6 nên chi phí O(1) thực tế, không tốn bộ nhớ STL):
    for (int i = 0; i < len; i++) {
        // Nếu tìm thấy giá trị trùng khớp với `val`, trả về `true` ngay lập tức.
        if (arr[i] == val) return true;
    }
    // Duyệt hết mảng không có phần tử nào khớp -> trả về `false`.
    return false;
}

// ============================================================================
// CỤM 2: KIỂM TRA LOẠI DRIVER HỢP LỆ (`is_supported_driver`) & RÀNG BUỘC CHÂN GPIO (`validate_gpio_for_driver`)
// Móc nối: Được `ConfigManager` gọi trực tiếp dưới dạng phương thức tĩnh trước khi ghi cấu hình xuống LittleFS và được `register_device` gọi lại để chốt an toàn.
// ============================================================================
// Hàm tĩnh kiểm tra chuỗi `driver_type` (không phân biệt hoa/thường) có thuộc danh sách driver phần cứng được Gateway hỗ trợ hay không:
bool DriverRegistry::is_supported_driver(const String& driver_type) {
    // So khớp lần lượt với 7 định danh driver phần cứng hiện có (gồm 3 actuator: `RELAY_DIGITAL`, `SERVO`, `BUZZER` và 4 sensor: `DHT22`, `MQ2_GAS`, `PIR_MOTION`, `LDR_ANALOG`):
    return (driver_type.equalsIgnoreCase("RELAY_DIGITAL") ||
            // Hỗ trợ động cơ Servo điều khiển góc bằng PWM 50Hz.
            driver_type.equalsIgnoreCase("SERVO") ||
            // Hỗ trợ cảm biến nhiệt độ & độ ẩm kỹ thuật số DHT22.
            driver_type.equalsIgnoreCase("DHT22") ||
            // Hỗ trợ cảm biến khí gas / khói qua ngõ vào analog MQ2.
            driver_type.equalsIgnoreCase("MQ2_GAS") ||
            // Hỗ trợ cảm biến phát hiện chuyển động hồng ngoại PIR.
            driver_type.equalsIgnoreCase("PIR_MOTION") ||
            // Hỗ trợ cảm biến đo cường độ ánh sáng quang trở analog LDR.
            driver_type.equalsIgnoreCase("LDR_ANALOG") ||
            // Hỗ trợ còi cảnh báo âm thanh điều khiển mức logic digital BUZZER.
            driver_type.equalsIgnoreCase("BUZZER"));
}

// Hàm tĩnh kiểm tra chân `pin` có an toàn và tương thích về mặt điện tử với `driver_type` hay không; ghi lý do lỗi chi tiết vào `out_error`:
bool DriverRegistry::validate_gpio_for_driver(int pin, const String& driver_type, String& out_error) {
    // Xóa sạch chuỗi `out_error` ngay đầu hàm để caller không bị đọc nhầm thông báo lỗi cũ nếu hàm trả về `true`.
    out_error = "";
    // Kiểm tra biên vật lý của chip ESP32: mọi chân GPIO chỉ nằm trong dải `0..39`:
    if (pin < 0 || pin > 39) {
        // Ghi thông báo lỗi vượt phạm vi GPIO 0-39 vào `out_error`.
        out_error = "GPIO pin ngoài phạm vi 0-39";
        // Từ chối cấu hình ngay lập tức với giá trị trả về `false`.
        return false;
    }

    // Chặn chân Flash SPI (6-11)
    // Kiểm tra chân `pin` có rơi vào vùng `FLASH_PINS` (`6..11`) kết nối chip SPI Flash hay không:
    if (is_in_array(pin, FLASH_PINS, FLASH_PINS_COUNT)) {
        // Tạo thông điệp lỗi cảnh báo rõ chân thuộc vùng Flash SPI bị cấm sử dụng.
        out_error = "GPIO " + String(pin) + " thuộc vùng Flash SPI (6-11), cấm sử dụng!";
        // In lỗi ra cổng Serial Monitor để hỗ trợ gỡ lỗi phần cứng tại chỗ.
        Serial.printf("[DriverRegistry] Lỗi: %s\n", out_error.c_str());
        // Trả về `false` để chặn nạp driver, bảo vệ ESP32 khỏi crash/treo bootloop.
        return false;
    }

    // Xác định driver hiện tại có thuộc nhóm thiết bị chấp hành cần xuất tín hiệu ra chân GPIO (`OUTPUT`) hay không:
    bool needs_output = (driver_type.equalsIgnoreCase("RELAY_DIGITAL") ||
                         // `SERVO` cần xuất xung PWM 50Hz ra chân GPIO.
                         driver_type.equalsIgnoreCase("SERVO") ||
                         // `BUZZER` cần xuất mức logic HIGH/LOW ra chân GPIO.
                         driver_type.equalsIgnoreCase("BUZZER"));
    // Xác định driver hiện tại có thuộc nhóm cảm biến đọc điện áp tương tự qua bộ chuyển đổi ADC (`MQ2_GAS`, `LDR_ANALOG`) hay không:
    bool needs_adc    = (driver_type.equalsIgnoreCase("MQ2_GAS") ||
                         // Quang trở `LDR_ANALOG` đọc điện áp cầu phân áp qua `analogRead`.
                         driver_type.equalsIgnoreCase("LDR_ANALOG"));

    // Chặn driver OUTPUT trên chân input-only (34-39)
    // Nếu thiết bị cần xuất tín hiệu (`needs_output`) nhưng lại bị gán vào một trong các chân chỉ-nhập `34, 35, 36, 39`:
    if (needs_output && is_in_array(pin, INPUT_ONLY_PINS, INPUT_ONLY_PINS_COUNT)) {
        // Ghi rõ lý do chân không có mạch driver ngõ ra nên không điều khiển được `driver_type`.
        out_error = "GPIO " + String(pin) + " chỉ hỗ trợ INPUT, không dùng được cho " + driver_type;
        // In thông báo lỗi lên Serial Monitor để kỹ sư sửa lại đấu nối hoặc cấu hình trên Backend/UI.
        Serial.printf("[DriverRegistry] Lỗi: %s\n", out_error.c_str());
        // Trả về `false` ngăn khởi tạo actuator trên chân không thể xuất điện áp.
        return false;
    }

    // MT-11: Chặn cứng driver cần ADC trên chân không hỗ trợ ADC1 (tránh conflict phần cứng WiFi với ADC2)
    // Nếu cảm biến cần ADC (`needs_adc`) mà chân `pin` KHÔNG nằm trong 6 chân `ADC1_PINS` (`32, 33, 34, 35, 36, 39`):
    if (needs_adc && !is_in_array(pin, ADC1_PINS, ADC1_PINS_COUNT)) {
        // Giải thích rõ xung đột ADC2 với Wi-Fi trên ESP32 và liệt kê chính xác 6 chân ADC1 được phép dùng.
        out_error = "GPIO " + String(pin) + " thuộc ADC2 bị xung đột khi bật WiFi, cảm biến " + driver_type + " bắt buộc dùng ADC1 (32,33,34,35,36,39)";
        // Ghi log cảnh báo lên Serial Monitor phục vụ kiểm tra phần cứng MT-11.
        Serial.printf("[DriverRegistry] Lỗi: %s\n", out_error.c_str());
        // Trả về `false` từ chối cấu hình thay vì để `analogRead()` trả về rác/0 hoặc lỗi khi Wi-Fi hoạt động.
        return false;
    }

    // Đã vượt qua toàn bộ 4 lớp kiểm tra (phạm vi 0-39, không thuộc Flash 6-11, không gán OUTPUT lên 34-39, cảm biến analog dùng đúng ADC1) -> hợp lệ.
    return true;
}
```

---

## 3. `driver_registry.cpp` — Nhóm 2: Dọn dẹp vòng đời (`clear_all`) & IoC Factory đăng ký thiết bị (`register_device`)

Cụm này quản lý vòng đời cấp phát và thu hồi driver mỗi khi `ConfigManager` tải hoặc hot-reload file `config.json`. Trước khi hủy bỏ driver cũ (trong `clear_all` hoặc khi ghi đè cùng `device_id`), `DriverRegistry` luôn đưa chân GPIO về trạng thái `INPUT` (trở kháng cao, High-Z) để ngắt dòng điều khiển an toàn. Ở bước Factory khởi tạo, đoạn mã áp dụng bản vá **MT-11**: bỏ quy tắc hardcode `pin == 13` từng ép `RELAY_DIGITAL` thành `SERVO`, chỉ khởi tạo `ServoDriver` khi `driver_type` là `"SERVO"` hoặc `attributes` khai báo rõ cờ servo (`servo`, `is_servo`, `isServo`).

```cpp
// ============================================================================
// CỤM 3: GIẢI PHÓNG TOÀN BỘ DRIVER (`clear_all`) & ĐĂNG KÝ THIẾT BỊ ĐỘNG (`register_device`)
// Móc nối: `ConfigManager::apply_config_json()` gọi `clear_all()` rồi lặp gọi `register_device()` qua `apply_devices()`; `~DriverRegistry()` cũng gọi `clear_all()`.
// ============================================================================
// Xóa toàn bộ driver đang quản lý và đưa mọi chân GPIO từng sử dụng về trạng thái an toàn `INPUT` (High-Z):
void DriverRegistry::clear_all() {
    // Duyệt từng cặp `(pin, dev_id)` trong bảng ánh xạ chân `pin_to_device_id`:
    for (auto const& [pin, dev_id] : pin_to_device_id) {
        // Đưa chân `pin` về chế độ `INPUT` (ngõ vào trở kháng cao) để ngăn thiết bị ngoại vi tiếp tục bị kích khi nạp lại cấu hình.
        pinMode(pin, INPUT);
    }
    // Xóa toàn bộ phần tử trong `drivers_by_id`; các `std::unique_ptr<BaseDriver>` tự động gọi hàm hủy ảo (như `~BuzzerDriver()`) để giải phóng bộ nhớ Heap.
    drivers_by_id.clear();
    // Xóa sạch bảng tra cứu ngược `pin_to_device_id` để sẵn sàng tiếp nhận bản đồ chân mới.
    pin_to_device_id.clear();
}

// Tạo mới, kiểm tra hợp lệ, khởi tạo phần cứng và đăng ký một thiết bị vào `DriverRegistry`:
bool DriverRegistry::register_device(
    // Định danh duy nhất của thiết bị trong hệ thống (lấy từ `id` hoặc `device_id` của JSON cấu hình).
    const String& device_id,
    // Chuỗi loại driver phần cứng (`"RELAY_DIGITAL"`, `"SERVO"`, `"DHT22"`, `"MQ2_GAS"`, `"PIR_MOTION"`, `"LDR_ANALOG"`, `"BUZZER"`).
    const String& driver_type,
    // Số hiệu chân GPIO vật lý gắn thiết bị trên ESP32.
    int pin,
    // Chuỗi chế độ chân GPIO cấu hình gửi kèm (`"INPUT"` hoặc `"OUTPUT"`).
    const String& mode,
    // Đối tượng JSON bất biến chứa các thuộc tính mở rộng tùy driver (`defaultState`, `activeLow`, `readIntervalSec`, `openAngle`, `closeAngle`, `is_servo`...).
    JsonObjectConst attributes
) {
    // --- Validation cơ bản ---
    // Kiểm tra `device_id` không rỗng và số chân `pin` nằm trong phạm vi `0..39`:
    if (device_id.length() == 0 || pin < 0 || pin > 39) {
        // Ghi log báo lỗi định danh rỗng hoặc chân GPIO nằm ngoài dải phần cứng ESP32.
        Serial.printf("[DriverRegistry] Lỗi: device_id rỗng hoặc chân GPIO pin (%d) ngoài phạm vi 0-39!\n", pin);
        // Thoát sớm với `false`, không tạo đối tượng driver.
        return false;
    }

    // Kiểm tra `driver_type` có nằm trong danh sách các driver được firmware hỗ trợ hay không:
    if (!is_supported_driver(driver_type)) {
        // In log cảnh báo tên driver không hợp lệ (lưu ý chuỗi log vẫn giữ câu `"6 driver hỗ trợ"` từ phiên bản trước khi thêm `BUZZER` là driver thứ 7).
        Serial.printf("[DriverRegistry] Lỗi: Driver type '%s' không nằm trong 6 driver hỗ trợ!\n", driver_type.c_str());
        // Từ chối đăng ký thiết bị mang loại driver lạ.
        return false;
    }

    // --- Validation GPIO an toàn cho loại driver ---
    // Khai báo biến tạm `gpio_err` để nhận thông báo chi tiết từ `validate_gpio_for_driver`.
    String gpio_err;
    // Chạy bộ kiểm tra phần cứng GPIO (Flash 6-11, input-only 34-39 cho OUTPUT, ADC1-only MT-11 cho cảm biến analog):
    if (!validate_gpio_for_driver(pin, driver_type, gpio_err)) {
        // Trả về `false` ngay khi vi phạm ràng buộc phần cứng (`validate_gpio_for_driver` đã in chi tiết ra Serial).
        return false;
    }

    // --- Chặn trùng GPIO: không cho 2 thiết bị dùng cùng một chân ---
    // Tìm xem chân `pin` đã có thiết bị nào khác đăng ký trước đó trong `pin_to_device_id` hay chưa:
    auto pin_it = pin_to_device_id.find(pin);
    // Nếu chân `pin` đã được gán VÀ chủ sở hữu hiện tại không phải chính `device_id` đang cập nhật lại cấu hình:
    if (pin_it != pin_to_device_id.end() && pin_it->second != device_id) {
        // Báo lỗi xung đột chân GPIO giữa 2 thiết bị khác nhau để tránh chập tín hiệu hoặc ghi đè trạng thái vật lý.
        Serial.printf("[DriverRegistry] Lỗi: GPIO %d đã được gán cho device '%s', không thể gán thêm cho '%s'!\n",
                      // Truyền số chân trùng, tên thiết bị đang giữ chân và tên thiết bị xin đăng ký vào chuỗi log.
                      pin, pin_it->second.c_str(), device_id.c_str());
        // Từ chối đăng ký thiết bị thứ hai trùng chân.
        return false;
    }

    // --- Validate mode phải khớp với loại driver ---
    // Xác định lại nhóm driver cần xuất tín hiệu (`OUTPUT`): `RELAY_DIGITAL`, `SERVO` và `BUZZER`.
    bool driver_needs_output = (driver_type.equalsIgnoreCase("RELAY_DIGITAL") ||
                                // Driver Servo điều khiển xung PWM ra chân GPIO.
                                driver_type.equalsIgnoreCase("SERVO") ||
                                // Driver Buzzer điều khiển mức logic ra chân GPIO.
                                driver_type.equalsIgnoreCase("BUZZER"));
    // Nếu driver thuộc nhóm actuator (`driver_needs_output == true`) mà cấu hình lại gửi `mode` khác `"OUTPUT"`:
    if (driver_needs_output && !mode.equalsIgnoreCase("OUTPUT")) {
        // Ghi log từ chối vì actuator bắt buộc phải cấu hình `mode='OUTPUT'`.
        Serial.printf("[DriverRegistry] Lỗi: Driver %s yêu cầu OUTPUT nhưng config gửi mode='%s'!\n",
                      // In tên loại driver và giá trị `mode` sai lệch nhận từ cấu hình.
                      driver_type.c_str(), mode.c_str());
        // Trả về `false` để chặn cấu hình không nhất quán.
        return false;
    // Ngược lại, nếu driver thuộc nhóm cảm biến (`!driver_needs_output`) mà cấu hình gửi `mode` khác `"INPUT"`:
    } else if (!driver_needs_output && !mode.equalsIgnoreCase("INPUT")) {
        // Ghi log từ chối vì cảm biến bắt buộc phải cấu hình `mode='INPUT'`.
        Serial.printf("[DriverRegistry] Lỗi: Driver %s yêu cầu INPUT nhưng config gửi mode='%s'!\n",
                      // In tên cảm biến và `mode` sai lệch nhận được.
                      driver_type.c_str(), mode.c_str());
        // Trả về `false` ngăn cấu hình cảm biến làm ngõ ra `OUTPUT` (có thể gây xung đột dòng với cảm biến).
        return false;
    }

    // --- Xoá driver cũ nếu đăng ký lại cùng device_id (đổi pin / đổi config) ---
    // Tra xem `device_id` này đã tồn tại trong `drivers_by_id` từ trước hay chưa:
    auto old_it = drivers_by_id.find(device_id);
    // Nếu tìm thấy bản ghi driver cũ của cùng `device_id`:
    if (old_it != drivers_by_id.end()) {
        // Lấy số chân GPIO cũ mà driver trước đó đang nắm giữ.
        int old_pin = old_it->second->get_pin();
        // Giải phóng chân GPIO cũ về trạng thái an toàn `INPUT` trước khi hủy đối tượng cũ.
        pinMode(old_pin, INPUT); // Giải phóng chân GPIO cũ về trạng thái an toàn
        // Xóa ánh xạ chân cũ khỏi bảng tra cứu ngược `pin_to_device_id`.
        pin_to_device_id.erase(old_pin);
        // Xóa driver cũ khỏi `drivers_by_id` (làm `unique_ptr` giải phóng đối tượng cũ ngay lập tức).
        drivers_by_id.erase(old_it);
        // Ghi log thông báo đã gỡ bỏ driver cũ để chuẩn bị đăng ký lại cho `device_id`.
        Serial.printf("[DriverRegistry] Xoá driver cũ của device '%s' (pin cũ: %d) trước khi đăng ký lại.\n",
                      // In định danh thiết bị và số chân GPIO cũ vừa giải phóng.
                      device_id.c_str(), old_pin);
    }

    // --- Khởi tạo Driver mới theo loại ---
    // Khai báo con trỏ thông minh `std::unique_ptr<BaseDriver>` khởi đầu bằng `nullptr` để hứng thực thể lớp con được tạo bởi nhánh Factory bên dưới.
    std::unique_ptr<BaseDriver> new_driver = nullptr;

    // MT-11: Bỏ hardcode pin == 13 ép RELAY_DIGITAL thành SERVO gây cháy rơ-le cơ
    // Chỉ khởi tạo `ServoDriver` khi `driver_type` là `"SERVO"` hoặc `attributes` bật một trong các cờ `servo`/`is_servo`/`isServo` (loại bỏ hoàn toàn điều kiện `pin == 13` cũ):
    bool is_servo = driver_type.equalsIgnoreCase("SERVO") ||
                    // Hỗ trợ thuộc tính JSON `servo: true` (dùng toán tử `|` của ArduinoJson lấy mặc định `false`).
                    attributes["servo"] | false ||
                    // Hỗ trợ thuộc tính JSON snake_case `is_servo: true`.
                    attributes["is_servo"] | false ||
                    // Hỗ trợ thuộc tính JSON camelCase `isServo: true`.
                    attributes["isServo"] | false;

    // Nhánh Factory 1: khởi tạo động cơ `ServoDriver` nếu `is_servo == true`:
    if (is_servo) {
        // Đọc trạng thái mặc định ưu tiên key camelCase `"defaultState"`, dự phòng `"default_state"`, mặc định cuối cùng `"OFF"`.
        String default_state = attributes["defaultState"] | (attributes["default_state"] | "OFF");
        // Đọc góc mở Servo ưu tiên `"openAngle"`, dự phòng `"open_angle"`, mặc định `90` độ.
        int open_angle = attributes["openAngle"] | (attributes["open_angle"] | 90);
        // Đọc góc đóng Servo ưu tiên `"closeAngle"`, dự phòng `"close_angle"`, mặc định `0` độ.
        int close_angle = attributes["closeAngle"] | (attributes["close_angle"] | 0);
        // Cấp phát `ServoDriver` trên Heap qua `std::make_unique` kèm các góc đóng/mở và trạng thái mặc định.
        new_driver = std::make_unique<ServoDriver>(device_id, pin, open_angle, close_angle, default_state);
        // Ghi log thông số cấu hình PWM Servo vừa khởi tạo để dễ kiểm tra trên Serial Monitor.
        Serial.printf("[DriverRegistry] Khởi tạo SERVO PWM trên GPIO %d (default: %s, open: %d, close: %d)\n",
                      // Truyền số chân GPIO, trạng thái mặc định, góc mở và góc đóng vào câu log.
                      pin, default_state.c_str(), open_angle, close_angle);
    // Nhánh Factory 2: khởi tạo `RelayDriver` khi `driver_type` là `"RELAY_DIGITAL"` (không còn bị `pin == 13` cướp nhánh):
    } else if (driver_type.equalsIgnoreCase("RELAY_DIGITAL")) {
        // Đọc trạng thái mặc định khi khởi động (`"ON"` hoặc `"OFF"`), mặc định `"OFF"`.
        String default_state = attributes["defaultState"] | (attributes["default_state"] | "OFF");
        // Đọc cờ đảo logic kích mức thấp (`activeLow` / `active_low`), mặc định `false` (kích mức `HIGH`).
        bool active_low = attributes["activeLow"] | (attributes["active_low"] | false);
        // Cấp phát `RelayDriver` và gán vào `new_driver`.
        new_driver = std::make_unique<RelayDriver>(device_id, pin, default_state, active_low);
    // Nhánh Factory 3: khởi tạo `DhtDriver` khi `driver_type` là `"DHT22"`:
    } else if (driver_type.equalsIgnoreCase("DHT22")) {
        // Đọc chu kỳ tối thiểu giữa các lần đọc thực tế (đơn vị giây: `readIntervalSec` / `read_interval_sec`), mặc định `15` giây.
        unsigned long interval_sec = attributes["readIntervalSec"] | (attributes["read_interval_sec"] | 15);
        // Cấp phát `DhtDriver` với chu kỳ đọc `interval_sec` (sẽ tự kẹp tối thiểu 2 giây bên trong constructor).
        new_driver = std::make_unique<DhtDriver>(device_id, pin, interval_sec);
    // Nhánh Factory 4: khởi tạo `Mq2Driver` cho cảm biến khí gas `MQ2_GAS`:
    } else if (driver_type.equalsIgnoreCase("MQ2_GAS")) {
        // Cấp phát `Mq2Driver` gắn với chân `pin` thuộc kênh ADC1.
        new_driver = std::make_unique<Mq2Driver>(device_id, pin);
    // Nhánh Factory 5: khởi tạo `PirDriver` cho cảm biến chuyển động `PIR_MOTION`:
    } else if (driver_type.equalsIgnoreCase("PIR_MOTION")) {
        // Cấp phát `PirDriver` đọc tín hiệu số HIGH/LOW từ chân `pin`.
        new_driver = std::make_unique<PirDriver>(device_id, pin);
    // Nhánh Factory 6: khởi tạo `LdrDriver` cho cảm biến quang trở `LDR_ANALOG`:
    } else if (driver_type.equalsIgnoreCase("LDR_ANALOG")) {
        // Cấp phát `LdrDriver` đọc điện áp ánh sáng trên chân `pin` thuộc ADC1.
        new_driver = std::make_unique<LdrDriver>(device_id, pin);
    // Nhánh Factory 7: khởi tạo `BuzzerDriver` cho còi cảnh báo `BUZZER`:
    } else if (driver_type.equalsIgnoreCase("BUZZER")) {
        // Đọc trạng thái mặc định cho còi (`"SILENT"` hoặc `"BEEP"`/`"ON"`), mặc định `"SILENT"` để tránh kêu lúc vừa cấp nguồn.
        String default_state = attributes["defaultState"] | (attributes["default_state"] | "SILENT");
        // Đọc cờ `activeLow` / `active_low` cho mạch còi kích mức thấp, mặc định `false`.
        bool active_low = attributes["activeLow"] | (attributes["active_low"] | false);
        // Cấp phát `BuzzerDriver` điều khiển bằng `digitalWrite` thuần.
        new_driver = std::make_unique<BuzzerDriver>(device_id, pin, default_state, active_low);
    }

    // Kiểm tra phòng vệ trường hợp `new_driver` vẫn rỗng (nếu không khớp nhánh Factory nào):
    if (!new_driver) {
        // Trả về `false` để không đưa con trỏ null vào bảng ánh xạ `drivers_by_id`.
        return false;
    }

    // Khởi tạo phần cứng (pinMode, init sensor)
    // Gọi phương thức đa hình `init()` để cấu hình `pinMode` và ngoại vi thật trên ESP32; nếu khởi tạo phần cứng thất bại:
    if (!new_driver->init()) {
        // Ghi log thông báo lỗi khởi tạo phần cứng kèm định danh, loại driver và số chân GPIO.
        Serial.printf("[DriverRegistry] Lỗi khởi tạo phần cứng cho device_id: %s (driver: %s, pin: %d)\n",
                      // Truyền các thông số nhận diện thiết bị lỗi vào log Serial.
                      device_id.c_str(), driver_type.c_str(), pin);
        // Trả về `false` và `new_driver` sẽ tự động được giải phóng khi ra khỏi hàm mà không làm ô nhiễm `drivers_by_id`.
        return false;
    }

    // Lưu trữ vào bảng ánh xạ
    // Chuyển quyền sở hữu (`std::move`) `unique_ptr<BaseDriver>` vào bảng tra cứu theo ID `drivers_by_id`.
    drivers_by_id[device_id] = std::move(new_driver);
    // Lưu ánh xạ ngược từ số chân `pin` sang `device_id` để chống trùng chân và hỗ trợ `get_driver_by_pin()`.
    pin_to_device_id[pin] = device_id;

    // Ghi log xác nhận đã đăng ký và khởi tạo thành công thiết bị lên Serial Monitor:
    Serial.printf("[DriverRegistry] OK: device '%s' -> %s @ GPIO %d\n",
                  // In `device_id`, `driver_type` và `pin` đã gán thành công.
                  device_id.c_str(), driver_type.c_str(), pin);
    // Trả về `true` báo hiệu thiết bị đã sẵn sàng phục vụ đọc telemetry hoặc nhận lệnh điều khiển.
    return true;
}
```

---

## 4. `driver_registry.cpp` — Nhóm 3: Tra cứu Driver, Lọc theo vai trò (`get_sensors` / `get_actuators`) & Điều phối lệnh (`execute_command`)

Nhóm cuối cùng của `driver_registry.cpp` cung cấp API cho các module nghiệp vụ phía trên sử dụng container mà không cần biết cấu trúc map nội bộ. Hàm `execute_command(device_id, command)` là điểm hội tụ duy nhất cho mọi luồng điều khiển (từ `MqttHandler` khi online, `RuleEngine` khi offline/LAN, `LanServer` qua HTTP LAN, và `ConfigManager` khi khôi phục trạng thái sau reload), đảm bảo mọi lệnh đều đi qua 2 lớp kiểm tra: thiết bị phải tồn tại và bắt buộc phải là actuator (`is_actuator()`).

```cpp
// ============================================================================
// CỤM 4: CÁC HÀM TRA CỨU & PHÂN LOẠI DRIVER (`get_driver_by_id`, `get_driver_by_pin`, `get_all_drivers`, `get_sensors`, `get_actuators`)
// Móc nối: `main.cpp` duyệt `get_sensors()`, `ConfigManager` duyệt `get_actuators()`, `RuleEngine` và `LanServer` kiểm tra qua `get_driver_by_id()`.
// ============================================================================
// Tra cứu con trỏ `BaseDriver*` (không chuyển quyền sở hữu) dựa theo `device_id`:
BaseDriver* DriverRegistry::get_driver_by_id(const String& device_id) {
    // Tìm kiếm `device_id` trong bảng `drivers_by_id` (`std::map`, độ phức tạp O(log N)):
    auto it = drivers_by_id.find(device_id);
    // Nếu tìm thấy mục tương ứng trong map:
    if (it != drivers_by_id.end()) {
        // Trả về con trỏ thô (`raw pointer`) từ `std::unique_ptr::get()` để caller sử dụng tạm thời.
        return it->second.get();
    }
    // Không tìm thấy thiết bị mang `device_id` này -> trả về `nullptr`.
    return nullptr;
}

// Tra cứu con trỏ `BaseDriver*` gián tiếp dựa theo số chân GPIO vật lý `pin`:
BaseDriver* DriverRegistry::get_driver_by_pin(int pin) {
    // Tìm số chân `pin` trong bảng ánh xạ ngược `pin_to_device_id`:
    auto it = pin_to_device_id.find(pin);
    // Nếu chân `pin` đang được gán cho một `device_id`:
    if (it != pin_to_device_id.end()) {
        // Gọi lại `get_driver_by_id` với `it->second` để lấy con trỏ `BaseDriver*` tương ứng.
        return get_driver_by_id(it->second);
    }
    // Chân `pin` hiện chưa được thiết bị nào sử dụng -> trả về `nullptr`.
    return nullptr;
}

// Thu thập danh sách toàn bộ con trỏ `BaseDriver*` đang đăng ký trong hệ thống:
std::vector<BaseDriver*> DriverRegistry::get_all_drivers() {
    // Khai báo vector `list` chứa các con trỏ không sở hữu tới toàn bộ driver.
    std::vector<BaseDriver*> list;
    // Cấp phát trước đúng dung lượng `drivers_by_id.size()` để tránh cấp phát lại bộ nhớ Heap nhiều lần khi `push_back`.
    list.reserve(drivers_by_id.size());
    // Duyệt từng cặp `[id, driver]` trong `drivers_by_id`:
    for (auto const& [id, driver] : drivers_by_id) {
        // Lấy con trỏ thô từ `unique_ptr` và đưa vào `list`.
        list.push_back(driver.get());
    }
    // Trả về vector danh sách toàn bộ driver hiện có.
    return list;
}

// Thu thập danh sách các driver thuộc nhóm cảm biến (`is_sensor() == true`) để `main.cpp` đọc telemetry định kỳ:
std::vector<BaseDriver*> DriverRegistry::get_sensors() {
    // Khai báo vector kết quả `list` chỉ chứa con trỏ tới các cảm biến.
    std::vector<BaseDriver*> list;
    // Duyệt toàn bộ driver trong `drivers_by_id`:
    for (auto const& [id, driver] : drivers_by_id) {
        // Kiểm tra tính đa hình `driver->is_sensor()`: chỉ chọn `DHT22`, `MQ2_GAS`, `PIR_MOTION`, `LDR_ANALOG`:
        if (driver->is_sensor()) {
            // Thêm con trỏ cảm biến vào vector kết quả.
            list.push_back(driver.get());
        }
    }
    // Trả về danh sách cảm biến để vòng lặp chính đọc dữ liệu và đẩy qua `RuleEngine`/`MqttHandler`/`OfflineQueue`.
    return list;
}

// Thu thập danh sách các driver thuộc nhóm thiết bị chấp hành (`is_actuator() == true`) để `ConfigManager` chụp trạng thái trước khi reload:
std::vector<BaseDriver*> DriverRegistry::get_actuators() {
    // Khai báo vector kết quả `list` chỉ chứa con trỏ tới các thiết bị chấp hành.
    std::vector<BaseDriver*> list;
    // Duyệt toàn bộ driver trong `drivers_by_id`:
    for (auto const& [id, driver] : drivers_by_id) {
        // Kiểm tra tính đa hình `driver->is_actuator()`: chỉ chọn `RELAY_DIGITAL`, `SERVO`, `BUZZER`:
        if (driver->is_actuator()) {
            // Thêm con trỏ thiết bị chấp hành vào vector kết quả.
            list.push_back(driver.get());
        }
    }
    // Trả về danh sách actuator đang hoạt động.
    return list;
}

// ============================================================================
// CỤM 5: ĐIỀU PHỐI LỆNH ĐIỀU KHIỂN XUỐNG THIẾT BỊ CHẤP HÀNH (`execute_command`)
// Móc nối: Điểm gọi duy nhất của `MqttHandler::handle_command()`, `RuleEngine::fire()`, `LanServer::handle_control()` và `ConfigManager` (khôi phục MT-14).
// ============================================================================
// Phân giải và thực thi một đối tượng lệnh JSON (`command`, ví dụ `{"power":"ON"}` hoặc `{"angle":90}`) xuống đúng thiết bị `device_id`:
bool DriverRegistry::execute_command(const String& device_id, const JsonObjectConst& command) {
    // Tra cứu driver theo `device_id` trong registry:
    BaseDriver* driver = get_driver_by_id(device_id);
    // Nếu không tìm thấy thiết bị tương ứng (chưa cấu hình hoặc sai `device_id`):
    if (!driver) {
        // Ghi log lỗi kèm tổng số thiết bị hiện có trong registry để hỗ trợ đối chiếu cấu hình.
        Serial.printf("[DriverRegistry] ❌ Lỗi: Device '%s' không tồn tại trong DriverRegistry! (Hiện có %d thiết bị đã nạp)\n",
                      // Truyền `device_id` và kích thước `drivers_by_id` ép kiểu sang `int`.
                      device_id.c_str(), (int)drivers_by_id.size());
        // Trả về `false` báo hiệu thực thi lệnh thất bại.
        return false;
    }
    // Kiểm tra bảo vệ vai trò: từ chối nếu đối tượng tìm được là cảm biến chứ không phải thiết bị chấp hành:
    if (!driver->is_actuator()) {
        // Ghi log cảnh báo ngăn điều khiển nhầm vào một `Sensor`.
        Serial.printf("[DriverRegistry] ❌ Lỗi: Device '%s' là cảm biến (Sensor), không phải thiết bị chấp hành (Actuator)!\n",
                      // In `device_id` bị gửi nhầm lệnh.
                      device_id.c_str());
        // Trả về `false` ngay lập tức.
        return false;
    }

    // Cờ theo dõi xem có ít nhất một cặp khóa-giá trị trong `command` được driver xử lý thành công hay không:
    bool executed_any = false;
    // Duyệt tuần tự từng cặp khóa-giá trị (`JsonPairConst kv`) có trong JSON `command` (hỗ trợ payload đa khóa như `{"state":"BEEP","durationMs":3000}`):
    for (JsonPairConst kv : command) {
        // Trích tên khóa lệnh (ví dụ `"power"`, `"angle"`, `"state"`, `"alert"`, `"durationMs"`).
        String key = kv.key().c_str();
        // Chuyển giá trị JSON bất kỳ (chuỗi, số nguyên, boolean) thành `String` thống nhất để truyền vào hàm ảo `execute_command(key, value)`.
        String value = kv.value().as<String>();
        // Gọi đa hình `driver->execute_command(key, value)` của lớp con tương ứng:
        if (driver->execute_command(key, value)) {
            // Đánh dấu `executed_any = true` nếu có ít nhất một khóa lệnh thực thi thành công xuống phần cứng.
            executed_any = true;
        // Nếu lớp con trả về `false` (tên khóa không hỗ trợ hoặc giá trị ngoài miền hợp lệ):
        } else {
            // In cảnh báo trên Serial Monitor nhưng vẫn tiếp tục duyệt các khóa còn lại trong object `command`.
            Serial.printf("[DriverRegistry] ⚠ Driver không xử lý được lệnh: key='%s', value='%s'\n",
                          // In cặp `key` và `value` bị driver bỏ qua.
                          key.c_str(), value.c_str());
        }
    }
    // Trả về `true` nếu có ít nhất 1 lệnh trong `command` thực thi thành công, ngược lại trả `false`.
    return executed_any;
}
```

---

## 5. `dht_driver.h` — Driver cảm biến nhiệt độ & độ ẩm `DhtDriver` (DHT22 & Cache tối thiểu 2 giây)

`DhtDriver` đóng gói thư viện `DHT` (chuẩn giao tiếp 1-wire đặc thù của DHT22). Theo datasheet phần cứng, DHT22 cần tối thiểu **2 giây** (`DHT22_MIN_INTERVAL_MS = 2000`) giữa hai lần lấy mẫu mới nếu không sẽ trả `NaN`. Do đó `DhtDriver` vừa kẹp chu kỳ `read_interval_ms = max(interval_sec * 1000UL, 2000UL)`, vừa cài đặt cơ chế **throttle + cache**: nếu chưa đủ `read_interval_ms` hoặc lần đọc vật lý trả `NaN`, nó trả lại `last_temp`/`last_hum` đã lưu kèm `return has_valid_reading` (`true` nếu đã từng đọc thành công, `false` nếu mới khởi động mà sensor chưa có mẫu nào). Nhiệt độ và độ ẩm được định dạng 1 chữ số thập phân qua `serialized(String(..., 1))` để JSON gọn đẹp (lý do `RuleEngine::process_reading()` đọc lại chuỗi JSON để trích `double`).

```cpp
// ============================================================================
// CỤM 1: INCLUDE GUARDS & KHAI BÁO LỚP `DhtDriver` KẾ THỪA `BaseDriver`
// Móc nối: Được `driver_registry.h` nạp và `DriverRegistry::register_device()` khởi tạo khi `driver_type == "DHT22"`.
// ============================================================================
// Kiểm tra macro `DHT_DRIVER_H` chưa định nghĩa để tránh nạp trùng lặp file header này.
#ifndef DHT_DRIVER_H
// Định nghĩa macro `DHT_DRIVER_H` khóa các lần include tiếp theo.
#define DHT_DRIVER_H

// Nạp lớp cơ sở `BaseDriver` để kế thừa các thuộc tính định danh và giao diện đa hình `init()`, `read_telemetry()`.
#include "base_driver.h"
// Nạp thư viện `DHT.h` (Adafruit DHT sensor library) thực hiện giao thức xung timing 1-wire với cảm biến DHT22.
#include <DHT.h>

/**
 * @brief Driver cảm biến nhiệt độ & độ ẩm kỹ thuật số (DHT22)
 * Metrics trả về: temperature (°C), humidity (%)
 * 
 * DHT22 yêu cầu khoảng cách tối thiểu 2 giây giữa các lần đọc.
 * Nếu gọi read_telemetry() sớm hơn read_interval_ms, sẽ trả về
 * giá trị đã cache lần đọc trước (vẫn return true).
 */
// Khai báo lớp `DhtDriver` kế thừa công khai từ `BaseDriver`:
class DhtDriver : public BaseDriver {
// Vùng thuộc tính nội bộ lưu đối tượng thư viện DHT và trạng thái bộ đệm cache thời gian đọc:
private:
    // Thực thể `DHT` của thư viện phần cứng gắn với chân GPIO và loại cảm biến `DHT22`.
    DHT dht;
    // Chu kỳ tối thiểu giữa 2 lần gọi phần cứng thực tế (đơn vị ms, được kẹp tối thiểu `2000` ms).
    unsigned long read_interval_ms;
    // Mốc `millis()` của lần đọc cảm biến thành công gần nhất từ phần cứng.
    unsigned long last_read_time;
    // Giá trị nhiệt độ (°C) hợp lệ được lưu đệm (`cache`) gần nhất.
    float last_temp;
    // Giá trị độ ẩm (%) hợp lệ được lưu đệm (`cache`) gần nhất.
    float last_hum;
    // Cờ đánh dấu đã từng có ít nhất 1 lần đọc thành công từ cảm biến kể từ lúc khởi động (`true`) hay chưa (`false`).
    bool has_valid_reading;

    // Hằng số biên dịch `constexpr` quy định khoảng nghỉ tối thiểu `2000` ms (2 giây) theo datasheet DHT22.
    static constexpr unsigned long DHT22_MIN_INTERVAL_MS = 2000; // Datasheet: tối thiểu 2s

// ============================================================================
// CỤM 2: HÀM TẠO, KHỞI TẠO PHẦN CỨNG (`init`), ĐỌC CÓ CACHE (`read_telemetry`) & GETTER
// Móc nối: `main.cpp` gọi `read_telemetry()` trong `read_sensors_and_run_rules()`; `RuleEngine::process_reading()` đọc cặp `temperature` / `humidity`.
// ============================================================================
// Vùng giao diện công khai (`public`):
public:
    // Hàm tạo nhận `id`, số chân `pin` và chu kỳ đọc `interval_sec` (mặc định `15` giây nếu cấu hình không truyền):
    DhtDriver(const String& id, int pin, unsigned long interval_sec = 15)
        // Khởi tạo lớp cha `BaseDriver` với `driver_type = "DHT22"` và `gpio_mode = "INPUT"`.
        : BaseDriver(id, "DHT22", pin, "INPUT"),
          // Khởi tạo đối tượng phần cứng `dht` với chân `pin` và hằng số model `DHT22`.
          dht(pin, DHT22),
          // Tính chu kỳ đọc theo ms và ép không bao giờ nhỏ hơn `DHT22_MIN_INTERVAL_MS` (2000 ms) để bảo vệ timing phần cứng DHT22.
          read_interval_ms(max(interval_sec * 1000UL, DHT22_MIN_INTERVAL_MS)),
          // Khởi tạo mốc đọc cuối cùng là `0` ms.
          last_read_time(0),
          // Khởi tạo nhiệt độ cache ban đầu bằng `0.0f`.
          last_temp(0.0f),
          // Khởi tạo độ ẩm cache ban đầu bằng `0.0f`.
          last_hum(0.0f),
          // Khởi tạo cờ `has_valid_reading = false` vì chưa có mẫu đo thật nào từ phần cứng.
          has_valid_reading(false) {}

    // Khởi tạo ngoại vi DHT22 thông qua thư viện `DHT`:
    bool init() override {
        // Gọi `dht.begin()` thiết lập `pinMode` đầu vào kèm điện trở kéo lên (`INPUT_PULLUP` nội bộ của thư viện DHT) và biến timing.
        dht.begin();
        // Trả về `true` xác nhận khởi tạo driver hoàn tất.
        return true;
    }

    // Khẳng định đây là cảm biến (`true`) để `DriverRegistry::get_sensors()` đưa vào vòng quét telemetry.
    bool is_sensor() const override { return true; }
    // Khẳng định đây không phải thiết bị chấp hành (`false`) để chặn mọi lệnh điều khiển gửi nhầm.
    bool is_actuator() const override { return false; }

    /**
     * @brief Đọc telemetry có throttle theo read_interval_ms.
     * Nếu chưa đủ khoảng cách thời gian, trả về giá trị cache.
     * Nếu chưa có lần đọc hợp lệ nào, trả false.
     */
    // Đọc nhiệt độ & độ ẩm vào `out_telemetry`, áp dụng cơ chế throttle & fallback cache khi lỗi đọc `NaN`:
    bool read_telemetry(JsonObject& out_telemetry) override {
        // Lấy thời gian hệ thống hiện tại tính bằng millisecond kể từ lúc boot.
        unsigned long now = millis();

        // Kiểm tra đã đủ khoảng cách thời gian chưa
        // Nếu đã có mẫu hợp lệ trước đó VÀ thời gian trôi qua (`now - last_read_time`, an toàn tràn `unsigned long`) chưa đạt `read_interval_ms`:
        if (has_valid_reading && (now - last_read_time) < read_interval_ms) {
            // Trả về giá trị cache từ lần đọc trước
            // Ghi `last_temp` đã làm tròn 1 chữ số thập phân dạng số JSON thô (`serialized`) vào khóa `"temperature"`.
            out_telemetry["temperature"] = serialized(String(last_temp, 1));
            // Ghi `last_hum` đã làm tròn 1 chữ số thập phân dạng số JSON thô (`serialized`) vào khóa `"humidity"`.
            out_telemetry["humidity"] = serialized(String(last_hum, 1));
            // Trả về `true` để vòng lặp telemetry vẫn gửi được dữ liệu hợp lệ mà không ép đọc phần cứng quá nhanh.
            return true;
        }

        // Đọc mới từ cảm biến
        // Đọc nhiệt độ độ C từ cảm biến DHT22 qua giao thức 1-wire (mất ~250ms hoặc đọc từ cache nội bộ của thư viện DHT).
        float t = dht.readTemperature();
        // Đọc độ ẩm tương đối (%) từ cảm biến DHT22.
        float h = dht.readHumidity();

        // Kiểm tra nếu một trong hai giá trị đọc về là `NaN` (đứt dây, lỗi checksum, cảm biến chưa sẵn sàng):
        if (isnan(t) || isnan(h)) {
            // In thông báo lỗi đọc DHT22 kèm số chân GPIO lên Serial Monitor để chẩn đoán phần cứng.
            Serial.printf("[DHT22] Đọc thất bại tại GPIO %d\n", gpio_pin);
            // Trả `has_valid_reading`: lưu ý nhánh này trả `true` nếu đã có mẫu cũ (nhưng không ghi vào `out_telemetry`), hoặc `false` nếu chưa từng đọc thành công lần nào.
            return has_valid_reading; // Trả cache nếu có, false nếu chưa từng đọc
        }

        // Cập nhật giá trị nhiệt độ hợp lệ mới nhất vào bộ đệm `last_temp`.
        last_temp = t;
        // Cập nhật giá trị độ ẩm hợp lệ mới nhất vào bộ đệm `last_hum`.
        last_hum = h;
        // Cập nhật mốc thời gian đọc thành công gần nhất `last_read_time = now` cho chu kỳ throttle tiếp theo.
        last_read_time = now;
        // Bật cờ `has_valid_reading = true` xác nhận driver đã có dữ liệu cảm biến hợp lệ.
        has_valid_reading = true;

        // Ghi nhiệt độ mới dạng số JSON thô 1 chữ số thập phân vào `out_telemetry["temperature"]`.
        out_telemetry["temperature"] = serialized(String(t, 1));
        // Ghi độ ẩm mới dạng số JSON thô 1 chữ số thập phân vào `out_telemetry["humidity"]`.
        out_telemetry["humidity"] = serialized(String(h, 1));
        // Trả về `true` báo hiệu `out_telemetry` đã sẵn sàng cho `RuleEngine`, `MqttHandler` hoặc `OfflineQueue`.
        return true;
    }

    // Getter trả về nhiệt độ cache gần nhất (`float`).
    float get_temperature() const { return last_temp; }
    // Getter trả về độ ẩm cache gần nhất (`float`).
    float get_humidity() const { return last_hum; }
    // Getter trả về chu kỳ throttle thực tế đang áp dụng (đơn vị ms).
    unsigned long get_interval_ms() const { return read_interval_ms; }
// Kết thúc khai báo lớp `DhtDriver`.
};

// Kết thúc include guard `DHT_DRIVER_H` của driver cảm biến DHT22.
#endif // DHT_DRIVER_H
```

---

## 6. `mq2_driver.h` — Driver cảm biến khí gas / khói `Mq2Driver` (`gas_adc` + `gas_ppm`, `#80`)

`Mq2Driver` đọc tín hiệu analog 12-bit (`0..4095`) từ chân `ADC1` qua `analogRead(gpio_pin)` và ánh xạ tuyến tính sang thang `0..10000` PPM. Theo nâng cấp ở commit `#80`, driver xuất đồng thời **cả `gas_adc` thô lẫn `gas_ppm` quy đổi** vào `out_telemetry`, giúp `OfflineTelemetryFilter` (với `gas_adc_deadband = 20.0` và `gas_deadband = 20.0`), Backend và giao diện chẩn đoán theo dõi được cả giá trị ADC nguyên bản lẫn nồng độ PPM ước lượng.

```cpp
// ============================================================================
// CỤM 1: INCLUDE GUARDS & KHAI BÁO LỚP `Mq2Driver` (CẢM BIẾN KHÍ GAS / KHÓI MQ2)
// Móc nối: `DriverRegistry` ép buộc chân `pin` của `MQ2_GAS` phải thuộc nhóm `ADC1` (`32, 33, 34, 35, 36, 39`) trước khi khởi tạo lớp này.
// ============================================================================
// Kiểm tra macro `MQ2_DRIVER_H` chưa định nghĩa để ngăn nạp trùng lặp header.
#ifndef MQ2_DRIVER_H
// Định nghĩa macro `MQ2_DRIVER_H` khóa các lần include tiếp theo.
#define MQ2_DRIVER_H

// Nạp lớp cơ sở `BaseDriver` để kế thừa giao diện đa hình cảm biến.
#include "base_driver.h"

/**
 * @brief Driver cảm biến nồng độ khói / khí gas (MQ2_GAS) qua chân Analog
 * Metric trả về: gas_ppm (PPM)
 *
 * ⚠ Lưu ý: Giá trị PPM hiện là ÁNH XẠ TUYẾN TÍNH đơn giản từ ADC 12-bit (0-4095)
 * sang thang 0-10000 PPM, phục vụ prototype và kiểm tra luồng dữ liệu.
 * Trong thực tế, MQ2 cần warm-up 24-48h và calibration theo đường cong Rs/Ro.
 */
// Khai báo lớp `Mq2Driver` kế thừa công khai từ `BaseDriver`:
class Mq2Driver : public BaseDriver {
// Vùng thuộc tính nội bộ lưu giá trị đọc gần nhất:
private:
    // Lưu giá trị ADC 12-bit thô (`0..4095`) của lần đọc gần nhất.
    int last_raw;
    // Lưu nồng độ gas quy đổi (`0.0f..10000.0f` PPM) của lần đọc gần nhất.
    float last_ppm;

// ============================================================================
// CỤM 2: HÀM TẠO, KHỞI TẠO CHÂN ANALOG (`init`) & ĐỌC TELEMETRY (`gas_adc` + `gas_ppm`)
// Móc nối: `OfflineTelemetryFilter` áp dụng `gas_deadband` và `gas_adc_deadband` lên 2 khóa JSON do hàm `read_telemetry()` xuất ra.
// ============================================================================
// Vùng giao diện công khai (`public`):
public:
    // Hàm tạo nhận `id` và số chân `pin` thuộc kênh ADC1:
    Mq2Driver(const String& id, int pin)
        // Khởi tạo lớp cha `BaseDriver` với `driver_type = "MQ2_GAS"` và `gpio_mode = "INPUT"`.
        : BaseDriver(id, "MQ2_GAS", pin, "INPUT"),
          // Khởi tạo giá trị ADC thô gần nhất bằng `0`.
          last_raw(0),
          // Khởi tạo nồng độ PPM gần nhất bằng `0.0f`.
          last_ppm(0.0f) {}

    // Cấu hình chân phần cứng ở chế độ ngõ vào để sẵn sàng đọc ADC:
    bool init() override {
        // Thiết lập `pinMode(gpio_pin, INPUT)` (không bật pull-up/pull-down để tránh làm sai lệch điện áp đầu ra của module MQ2).
        pinMode(gpio_pin, INPUT);
        // Trả về `true` xác nhận khởi tạo xong cảm biến MQ2.
        return true;
    }

    // Khẳng định đây là cảm biến (`true`).
    bool is_sensor() const override { return true; }
    // Khẳng định đây không phải thiết bị chấp hành (`false`).
    bool is_actuator() const override { return false; }

    // Đọc giá trị ADC 12-bit từ cảm biến MQ2 và ghi đồng thời `gas_adc` lẫn `gas_ppm` vào `out_telemetry`:
    bool read_telemetry(JsonObject& out_telemetry) override {
        // Đọc mẫu ADC 12-bit (`0..4095`) tại chân `gpio_pin` (chắc chắn là ADC1 nên không bị Wi-Fi làm nhiễu/lỗi).
        int raw = analogRead(gpio_pin);
        // Lưu lại giá trị ADC thô vào `last_raw`.
        last_raw = raw;
        // Ước lượng tuyến tính: ADC 12-bit (0-4095) -> PPM (0-10000)
        // TODO: Thay thế bằng công thức calibration Rs/Ro khi có dữ liệu datasheet thực tế
        // Quy đổi tuyến tính giá trị thô `raw` từ dải `0..4095` sang thang `0..10000` PPM dùng phép tính `float`.
        float ppm = (float)raw * (10000.0f / 4095.0f);
        // Lưu lại kết quả PPM vừa tính vào thuộc tính `last_ppm`.
        last_ppm = ppm;

        // Xuất giá trị ADC thô vào khóa `"gas_adc"` (bổ sung ở #80 giúp theo dõi độ nhạy phần cứng và lọc deadband `gas_adc_deadband`).
        out_telemetry["gas_adc"] = raw;
        // Xuất nồng độ quy đổi đã làm tròn nguyên vào khóa `"gas_ppm"` (khớp hợp đồng metric `gas_ppm` với Backend/RuleEngine).
        out_telemetry["gas_ppm"] = (int)ppm;
        // Trả về `true` báo hiệu đọc telemetry thành công.
        return true;
    }

    // Getter trả về giá trị nồng độ gas PPM gần nhất đã đo.
    float get_gas_ppm() const { return last_ppm; }
// Kết thúc khai báo lớp `Mq2Driver`.
};

// Kết thúc include guard `MQ2_DRIVER_H`.
#endif // MQ2_DRIVER_H
```

---

## 7. `ldr_driver.h` — Driver cảm biến ánh sáng quang trở `LdrDriver` (`light_adc` + `light_lux`, `#80`)

Tương tự `Mq2Driver`, `LdrDriver` cũng chịu sự kiểm soát **MT-11** của `DriverRegistry` (chỉ được phép gán lên 6 chân **ADC1**). Cảm biến đọc điện áp từ mạch phân áp quang trở qua ADC 12-bit (`0..4095`) và ánh xạ tuyến tính sang thang `0..1000` Lux, đồng thời xuất cả `light_adc` (thô, hỗ trợ `#80` và `light_adc_deadband = 200.0` trong `OfflineTelemetryFilter`) lẫn `light_lux` (quy đổi, `lux_deadband = 50.0`).

```cpp
// ============================================================================
// CỤM 1: INCLUDE GUARDS & KHAI BÁO LỚP `LdrDriver` (CẢM BIẾN ÁNH SÁNG QUANG TRỞ LDR)
// Móc nối: `DriverRegistry` bắt buộc chân `pin` của `LDR_ANALOG` thuộc nhóm `ADC1` (`32, 33, 34, 35, 36, 39`) để không xung đột Wi-Fi.
// ============================================================================
// Kiểm tra macro `LDR_DRIVER_H` chưa định nghĩa để ngăn nạp trùng header.
#ifndef LDR_DRIVER_H
// Định nghĩa macro `LDR_DRIVER_H` khóa các lần include sau.
#define LDR_DRIVER_H

// Nạp lớp cơ sở `BaseDriver` cung cấp khung giao diện HAL chung.
#include "base_driver.h"

/**
 * @brief Driver cảm biến đo cường độ ánh sáng quang trở (LDR_ANALOG) qua chân Analog
 * Metric trả về: light_lux (Lux)
 *
 * ⚠ Lưu ý: Giá trị Lux hiện là ÁNH XẠ TUYẾN TÍNH đơn giản từ ADC 12-bit (0-4095)
 * sang thang 0-1000 Lux. Trong thực tế, LDR cần mạch phân áp và công thức
 * chuyển đổi phụ thuộc vào điện trở và calibration từ nhà sản xuất.
 */
// Khai báo lớp `LdrDriver` kế thừa công khai từ `BaseDriver`:
class LdrDriver : public BaseDriver {
// Vùng thuộc tính nội bộ:
private:
    // Lưu cường độ ánh sáng Lux (`0.0f..1000.0f`) của lần đọc gần nhất.
    float last_lux;

// ============================================================================
// CỤM 2: HÀM TẠO, KHỞI TẠO CHÂN (`init`) & ĐỌC TELEMETRY (`light_adc` + `light_lux`)
// Móc nối: Xuất cả `light_adc` và `light_lux` cho `RuleEngine`, `MqttHandler` và `OfflineTelemetryFilter`.
// ============================================================================
// Vùng giao diện công khai (`public`):
public:
    // Hàm tạo nhận `id` và số chân `pin` thuộc ADC1:
    LdrDriver(const String& id, int pin)
        // Khởi tạo lớp cha `BaseDriver` với `driver_type = "LDR_ANALOG"` và `gpio_mode = "INPUT"`.
        : BaseDriver(id, "LDR_ANALOG", pin, "INPUT"),
          // Khởi tạo giá trị `last_lux` ban đầu bằng `0.0f`.
          last_lux(0.0f) {}

    // Khởi tạo chân GPIO ở chế độ ngõ vào analog:
    bool init() override {
        // Đặt `pinMode(gpio_pin, INPUT)` để chân sẵn sàng đọc điện áp từ mạch cầu phân áp LDR.
        pinMode(gpio_pin, INPUT);
        // Trả về `true` xác nhận driver LDR đã sẵn sàng.
        return true;
    }

    // Khẳng định đây là cảm biến (`true`).
    bool is_sensor() const override { return true; }
    // Khẳng định đây không phải thiết bị chấp hành (`false`).
    bool is_actuator() const override { return false; }

    // Đọc giá trị ADC 12-bit từ quang trở và ghi đồng thời `light_adc` lẫn `light_lux` vào `out_telemetry`:
    bool read_telemetry(JsonObject& out_telemetry) override {
        // Đọc mẫu ADC 12-bit (`0..4095`) trên chân `gpio_pin` (chân ADC1).
        int raw = analogRead(gpio_pin);
        // Ước lượng tuyến tính: ADC 12-bit (0-4095) -> Lux (0-1000)
        // TODO: Thay thế bằng công thức calibration theo mạch phân áp và datasheet LDR
        // Ánh xạ tuyến tính giá trị ADC `raw` (`0..4095`) sang thang `0..1000` Lux bằng phép nhân số thực `float`.
        float lux = (float)raw * (1000.0f / 4095.0f);
        // Cập nhật bộ đệm `last_lux` với giá trị vừa tính.
        last_lux = lux;

        // Ghi giá trị ADC thô vào khóa `"light_adc"` (nâng cấp `#80`, khớp `light_adc_deadband` trong bộ lọc offline).
        out_telemetry["light_adc"] = raw;
        // Ghi giá trị quy đổi làm tròn nguyên vào khóa `"light_lux"` phục vụ rule ngưỡng ánh sáng và biểu đồ Dashboard.
        out_telemetry["light_lux"] = (int)lux;
        // Trả về `true` báo hiệu đọc telemetry ánh sáng thành công.
        return true;
    }

    // Getter trả về giá trị ánh sáng Lux gần nhất đã đo.
    float get_light_lux() const { return last_lux; }
// Kết thúc khai báo lớp `LdrDriver`.
};

// Kết thúc include guard `LDR_DRIVER_H`.
#endif // LDR_DRIVER_H
```

---

## 8. `pir_driver.h` — Driver cảm biến chuyển động hồng ngoại `PirDriver` (`motion`: `"DETECTED"` / `"CLEAR"`)

`PirDriver` là driver cảm biến rời rạc (digital binary sensor): đọc trực tiếp mức logic `HIGH`/`LOW` tại chân `gpio_pin` qua `digitalRead()` và ánh xạ thành hai chuỗi trạng thái chuẩn hợp đồng là `"DETECTED"` và `"CLEAR"` dưới khóa `"motion"`. Khi offline, chuỗi này được `extract_metrics_from_json()` đưa vào `MetricMap::strs`, nên bất kỳ lần chuyển trạng thái nào giữa `"DETECTED"` và `"CLEAR"` đều lập tức kích hoạt `RECORD_EVENT` trong `OfflineTelemetryFilter` mà không bị trễ bởi deadband số học.

```cpp
// ============================================================================
// CỤM 1: INCLUDE GUARDS & KHAI BÁO LỚP `PirDriver` (CẢM BIẾN CHUYỂN ĐỘNG HỒNG NGOẠI PIR)
// Móc nối: Được `DriverRegistry::register_device()` khởi tạo khi `driver_type == "PIR_MOTION"` với `mode == "INPUT"`.
// ============================================================================
// Kiểm tra macro `PIR_DRIVER_H` chưa định nghĩa để ngăn nạp trùng header.
#ifndef PIR_DRIVER_H
// Định nghĩa macro `PIR_DRIVER_H` khóa các lần include sau.
#define PIR_DRIVER_H

// Nạp lớp cơ sở `BaseDriver` để kế thừa hợp đồng HAL cho cảm biến.
#include "base_driver.h"

/**
 * @brief Driver cảm biến phát hiện chuyển động hồng ngoại (PIR_MOTION)
 * Metric trả về: motion (DETECTED / CLEAR)
 */
// Khai báo lớp `PirDriver` kế thừa công khai từ `BaseDriver`:
class PirDriver : public BaseDriver {
// Vùng thuộc tính nội bộ lưu trạng thái phát hiện chuyển động gần nhất:
private:
    // Biến boolean lưu trạng thái chuyển động của lần đọc gần nhất (`true` = có người, `false` = yên tĩnh).
    bool last_motion_state;

// ============================================================================
// CỤM 2: HÀM TẠO, KHỞI TẠO CHÂN (`init`) & ĐỌC TRẠNG THÁI CHUYỂN ĐỘNG (`read_telemetry`)
// Móc nối: Chuỗi `"DETECTED"`/`"CLEAR"` ở khóa `"motion"` đi thẳng tới `RuleEngine` (so khớp `== "DETECTED"`) và `OfflineTelemetryFilter::evaluate()` (`strs`).
// ============================================================================
// Vùng giao diện công khai (`public`):
public:
    // Hàm tạo nhận `id` và số chân `pin`:
    PirDriver(const String& id, int pin)
        // Khởi tạo lớp cha `BaseDriver` với `driver_type = "PIR_MOTION"` và `gpio_mode = "INPUT"`.
        : BaseDriver(id, "PIR_MOTION", pin, "INPUT"),
          // Khởi tạo trạng thái chuyển động ban đầu là `false` (`CLEAR`).
          last_motion_state(false) {}

    // Khởi tạo chân GPIO ở chế độ ngõ vào số:
    bool init() override {
        // Đặt `pinMode(gpio_pin, INPUT)` để đọc xung mức logic đầu ra từ module PIR HC-SR501 / AM312.
        pinMode(gpio_pin, INPUT);
        // Trả về `true` xác nhận khởi tạo cảm biến PIR thành công.
        return true;
    }

    // Khẳng định đây là cảm biến (`true`).
    bool is_sensor() const override { return true; }
    // Khẳng định đây không phải thiết bị chấp hành (`false`).
    bool is_actuator() const override { return false; }

    // Đọc mức logic tại chân PIR và ghi chuỗi trạng thái `"DETECTED"` hoặc `"CLEAR"` vào khóa `"motion"`:
    bool read_telemetry(JsonObject& out_telemetry) override {
        // Đọc tín hiệu số tại chân `gpio_pin` (`HIGH` khi phát hiện chuyển động hồng ngoại, `LOW` khi không có).
        int val = digitalRead(gpio_pin);
        // Cập nhật `last_motion_state = true` nếu `val == HIGH`, ngược lại `false`.
        last_motion_state = (val == HIGH);
        // Ghi chuỗi chuẩn hợp đồng `"DETECTED"` hoặc `"CLEAR"` vào trường `"motion"` của đối tượng JSON telemetry.
        out_telemetry["motion"] = last_motion_state ? "DETECTED" : "CLEAR";
        // Trả về `true` báo hiệu đọc cảm biến PIR hoàn tất.
        return true;
    }

    // Getter trả về trạng thái boolean của lần đọc chuyển động gần nhất.
    bool is_motion_detected() const { return last_motion_state; }
// Kết thúc khai báo lớp `PirDriver`.
};

// Kết thúc include guard `PIR_DRIVER_H`.
#endif // PIR_DRIVER_H
```

---

## 9. `relay_driver.h` — Driver điều khiển rơ-le số `RelayDriver` (hỗ trợ đảo logic `active_low`)

`RelayDriver` hiện thực hóa nhóm **Actuator** cho công tắc/rơ-le số (`RELAY_DIGITAL`). Vì trên thực tế các module relay 1–4 kênh bán sẵn có hai loại mạch kích là **active-high** (`HIGH` = đóng rơ-le) và **active-low** (`LOW` = đóng rơ-le, rất phổ biến trên các bo mạch opto-isolated), driver tách bạch trạng thái logic `is_on` khỏi mức điện áp vật lý thông qua hàm nội bộ `apply_gpio_state()`. Nhờ đó, ở lớp nghiệp vụ bên trên (`MqttHandler`, `RuleEngine`, `LanServer`, `ConfigManager` MT-14), lệnh luôn thống nhất là `power: "ON"` / `"OFF"` còn mức chân GPIO thật tự động đảo đúng theo cờ `active_low`.

```cpp
// ============================================================================
// CỤM 1: INCLUDE GUARDS & KHAI BÁO LỚP `RelayDriver` (HỖ TRỢ ĐẢO MỨC LOGIC `active_low`)
// Móc nối: Được `DriverRegistry::register_device()` tạo khi `driver_type == "RELAY_DIGITAL"` (đã bỏ lỗi hardcode `pin == 13` ép thành Servo ở MT-11).
// ============================================================================
// Kiểm tra macro `RELAY_DRIVER_H` chưa định nghĩa để ngăn nạp trùng header.
#ifndef RELAY_DRIVER_H
// Định nghĩa macro `RELAY_DRIVER_H` khóa các lần include tiếp theo.
#define RELAY_DRIVER_H

// Nạp lớp cơ sở `BaseDriver` để kế thừa bộ giao diện Actuator (`execute_command`, `get_state`, `serialize_state`).
#include "base_driver.h"

/**
 * @brief Driver điều khiển Relay số (RELAY_DIGITAL)
 * Metric trả về: power (ON / OFF)
 */
// Khai báo lớp `RelayDriver` kế thừa công khai từ `BaseDriver`:
class RelayDriver : public BaseDriver {
// Vùng thuộc tính và hàm phụ trợ nội bộ:
private:
    // Trạng thái logic hiện tại của rơ-le (`true` = đang bật `ON`, `false` = đang tắt `OFF`).
    bool is_on;
    // Cờ cấu hình phân cực mạch kích rơ-le (`true` = kích mức thấp `LOW` mới bật, `false` = kích mức cao `HIGH` mới bật).
    bool active_low;

    // Hàm nội bộ chuyển đổi trạng thái logic `is_on` thành mức điện áp vật lý `HIGH`/`LOW` dựa trên `active_low` và xuất ra GPIO:
    void apply_gpio_state() {
        // Nếu `is_on == true`: xuất `LOW` khi `active_low` hoặc `HIGH` khi active-high; nếu `is_on == false`: đảo ngược lại (`HIGH` khi `active_low` hoặc `LOW` khi active-high).
        int level = is_on ? (active_low ? LOW : HIGH) : (active_low ? HIGH : LOW);
        // Xuất mức điện áp `level` đã quy đổi ra chân vật lý `gpio_pin`.
        digitalWrite(gpio_pin, level);
    }

// ============================================================================
// CỤM 2: HÀM TẠO, KHỞI TẠO (`init`), THỰC THI LỆNH (`execute_command`) & PHẢN HỒI TRẠNG THÁI (`get_state`, `serialize_state`)
// Móc nối: `MqttHandler`, `RuleEngine`, `LanServer` điều khiển qua `power`; `ConfigManager` MT-14 gọi `serialize_state()` để chụp rồi phục hồi `ON`/`OFF` sau reload.
// ============================================================================
// Vùng giao diện công khai (`public`):
public:
    // Hàm tạo nhận `id`, chân `pin`, trạng thái mặc định `default_state` (mặc định `"OFF"`) và cờ `is_active_low` (mặc định `false`):
    RelayDriver(const String& id, int pin, const String& default_state = "OFF", bool is_active_low = false)
        // Khởi tạo lớp cha `BaseDriver` với `driver_type = "RELAY_DIGITAL"` và `gpio_mode = "OUTPUT"`.
        : BaseDriver(id, "RELAY_DIGITAL", pin, "OUTPUT"),
          // Quy đổi chuỗi `default_state` (không phân biệt hoa/thường) thành giá trị boolean khởi đầu của `is_on`.
          is_on(default_state.equalsIgnoreCase("ON")),
          // Lưu lại cấu hình phân cực kích `active_low` từ attributes của cấu hình thiết bị.
          active_low(is_active_low) {}

    // Khởi tạo phần cứng cho rơ-le khi đăng ký vào `DriverRegistry`:
    bool init() override {
        // Đặt chân `gpio_pin` thành ngõ ra số (`OUTPUT`).
        pinMode(gpio_pin, OUTPUT);
        // Áp ngay mức điện áp tương ứng với `default_state` và `active_low` (quan trọng với relay active-low để không bị hút nhầm khi mới đổi `OUTPUT`).
        apply_gpio_state();
        // Trả về `true` xác nhận khởi tạo rơ-le thành công.
        return true;
    }

    // Khẳng định đây không phải cảm biến (`false`).
    bool is_sensor() const override { return false; }
    // Khẳng định đây là thiết bị chấp hành (`true`).
    bool is_actuator() const override { return true; }

    // Thực thi lệnh điều khiển rơ-le từ `DriverRegistry::execute_command()`:
    bool execute_command(const String& command_key, const String& command_value) override {
        // Chỉ chấp nhận khóa lệnh `"power"` (không phân biệt hoa/thường):
        if (command_key.equalsIgnoreCase("power")) {
            // Nếu giá trị lệnh là `"ON"`:
            if (command_value.equalsIgnoreCase("ON")) {
                // Cập nhật trạng thái logic sang bật (`true`).
                is_on = true;
                // Xuất mức điện áp tương ứng (`LOW` nếu `active_low`, `HIGH` nếu không) ra chân GPIO.
                apply_gpio_state();
                // Trả về `true` xác nhận đã thực thi lệnh bật rơ-le.
                return true;
            // Nếu giá trị lệnh là `"OFF"`:
            } else if (command_value.equalsIgnoreCase("OFF")) {
                // Cập nhật trạng thái logic sang tắt (`false`).
                is_on = false;
                // Xuất mức điện áp ngắt rơ-le (`HIGH` nếu `active_low`, `LOW` nếu không) ra chân GPIO.
                apply_gpio_state();
                // Trả về `true` xác nhận đã thực thi lệnh tắt rơ-le.
                return true;
            }
        }
        // Mọi khóa lệnh khác `"power"` hoặc giá trị khác `"ON"`/`"OFF"` đều bị từ chối với `false`.
        return false;
    }

    // Truy vấn đơn lẻ một khóa trạng thái của rơ-le:
    bool get_state(const String& state_key, String& out_value) const override {
        // Nếu caller hỏi trạng thái `"power"`:
        if (state_key.equalsIgnoreCase("power")) {
            // Ghi `"ON"` hoặc `"OFF"` vào tham chiếu `out_value` theo biến `is_on`.
            out_value = is_on ? "ON" : "OFF";
            // Trả về `true` báo hiệu tìm thấy khóa trạng thái hợp lệ.
            return true;
        }
        // Không hỗ trợ các khóa trạng thái khác -> trả về `false`.
        return false;
    }

    // Tuần tự hóa toàn bộ trạng thái hiện tại của rơ-le vào `JsonObject& out_state`:
    void serialize_state(JsonObject& out_state) const override {
        // Ghi trường `"power"` với giá trị `"ON"` hoặc `"OFF"` (vừa dùng báo cáo MQTT/LAN, vừa dùng để `ConfigManager` MT-14 phát lại lệnh khôi phục sau reload).
        out_state["power"] = is_on ? "ON" : "OFF";
    }
// Kết thúc khai báo lớp `RelayDriver`.
};

// Kết thúc include guard `RELAY_DRIVER_H`.
#endif // RELAY_DRIVER_H
```

---

## 10. `buzzer_driver.h` — Driver còi cảnh báo `BuzzerDriver` (`digitalWrite` tránh xung đột LEDC PWM với Servo)

`BuzzerDriver` điều khiển còi báo động active-buzzer hoàn toàn bằng **`digitalWrite` thuần** thay vì dùng `tone()` (vốn sử dụng ngoại vi **LEDC PWM Timer** trên ESP32 và rất dễ tranh chấp timer/kênh với thư viện `ESP32Servo` trong `ServoDriver`). Ngoài hỗ trợ cờ `active_low` tương tự `RelayDriver`, `BuzzerDriver` còn cài đặt hàm hủy `~BuzzerDriver()` để tự động ngắt còi (`is_beeping = false; apply_state();`) khi `DriverRegistry::clear_all()` xóa hoặc thay thế driver, đồng thời chấp nhận đa dạng từ khóa điều khiển (`state`, `power`, `alert`, cùng tham số `durationMs`/`duration_ms`/`duration`) và phản hồi đồng thời cả 3 trường trạng thái (`state`, `power`, `alert`) để tương thích giữa UI, Backend và Edge Rule Engine.

```cpp
// ============================================================================
// CỤM 1: INCLUDE GUARDS & KHAI BÁO LỚP `BuzzerDriver` (TRÁNH XUNG ĐỘT LEDC PWM TIMER VỚI SERVO)
// Móc nối: Dùng `digitalWrite` thuần để chung sống an toàn với `ServoDriver` (`ESP32Servo` dùng LEDC PWM 50Hz); `~BuzzerDriver()` tự ngắt còi khi reload config.
// ============================================================================
// Kiểm tra macro `BUZZER_DRIVER_H` chưa định nghĩa để ngăn nạp trùng lặp header.
#ifndef BUZZER_DRIVER_H
// Định nghĩa macro `BUZZER_DRIVER_H` khóa mọi lần include sau.
#define BUZZER_DRIVER_H

// Nạp lớp cơ sở `BaseDriver` để kế thừa giao diện Actuator.
#include "base_driver.h"

/**
 * @brief Driver còi cảnh báo âm thanh (BUZZER)
 * Điều khiển qua GPIO digital. Hỗ trợ cả active-high (HIGH = kêu) và active-low (LOW = kêu).
 * KHÔNG sử dụng tone() để tránh xung đột kênh LEDC PWM Timer với động cơ SERVO (ESP32Servo).
 * Metric trả về: state (BEEP / SILENT), power (ON / OFF), alert (true / false)
 */
// Khai báo lớp `BuzzerDriver` kế thừa công khai từ `BaseDriver`:
class BuzzerDriver : public BaseDriver {
// Vùng thuộc tính và hàm phụ trợ nội bộ:
private:
    // Trạng thái logic hiện tại của còi (`true` = đang kêu `BEEP`, `false` = đang im `SILENT`).
    bool is_beeping;
    // Cờ phân cực phần cứng (`true` = xuất `LOW` để kêu, `false` = xuất `HIGH` để kêu).
    bool active_low;

    // Hàm nội bộ ánh xạ trạng thái `is_beeping` sang mức điện áp vật lý dựa trên `active_low` rồi xuất ra chân GPIO bằng `digitalWrite`:
    void apply_state() {
        // Khi `is_beeping == true`: chọn `LOW` nếu `active_low` hoặc `HIGH` nếu active-high; khi `is_beeping == false`: chọn mức ngược lại để tắt còi.
        int level = is_beeping ? (active_low ? LOW : HIGH) : (active_low ? HIGH : LOW);
        // Ghi trực tiếp mức logic ra chân `gpio_pin` bằng `digitalWrite`, tuyệt đối không dùng `tone()`/LEDC để tránh đụng timer với `ServoDriver`.
        digitalWrite(gpio_pin, level);
    }

// ============================================================================
// CỤM 2: HÀM TẠO, HÀM HỦY TỰ TẮT CÒI (`~BuzzerDriver`), `init`, `execute_command` & PHẢN HỒI ĐA KHÓA (`get_state`, `serialize_state`)
// Móc nối: Hỗ trợ đồng thời các schema lệnh `state` (`BEEP`/`SILENT`), `power` (`ON`/`OFF`), `alert` (`true`/`false`/`1`/`0`) và `durationMs` từ Cloud/LAN/RuleEngine.
// ============================================================================
// Vùng giao diện công khai (`public`):
public:
    // Hàm tạo nhận `id`, chân `pin`, `default_state` (mặc định `"SILENT"`) và cờ `is_active_low` (mặc định `false`):
    BuzzerDriver(const String& id, int pin, const String& default_state = "SILENT", bool is_active_low = false)
        // Khởi tạo lớp cha `BaseDriver` với `driver_type = "BUZZER"` và `gpio_mode = "OUTPUT"`.
        : BaseDriver(id, "BUZZER", pin, "OUTPUT"),
          // Bật `is_beeping = true` chỉ khi `default_state` là `"BEEP"` hoặc `"ON"`, còn lại (như `"SILENT"`) đều tắt an toàn lúc khởi động.
          is_beeping(default_state.equalsIgnoreCase("BEEP") || default_state.equalsIgnoreCase("ON")),
          // Lưu lại cấu hình kích mức thấp `active_low`.
          active_low(is_active_low) {}

    // Hàm hủy ghi đè `~BuzzerDriver()`: được gọi tự động khi `DriverRegistry::clear_all()` hoặc `register_device()` hủy đối tượng driver cũ:
    ~BuzzerDriver() override {
        // Đặt trạng thái còi về tắt (`false`) trước khi đối tượng biến mất khỏi bộ nhớ.
        is_beeping = false;
        // Kéo chân GPIO về mức tắt còi ngay lập tức để còi không bị kêu kẹt trong quá trình reload cấu hình.
        apply_state();
    }

    // Khởi tạo chân GPIO cho còi cảnh báo:
    bool init() override {
        // Đặt chân `gpio_pin` thành ngõ ra số `OUTPUT`.
        pinMode(gpio_pin, OUTPUT);
        // Áp ngay trạng thái mặc định (`SILENT` hoặc `BEEP`) ra chân GPIO.
        apply_state();
        // Trả về `true` xác nhận khởi tạo driver còi hoàn tất.
        return true;
    }

    // Khẳng định đây không phải cảm biến (`false`).
    bool is_sensor() const override { return false; }
    // Khẳng định đây là thiết bị chấp hành (`true`).
    bool is_actuator() const override { return true; }

    // Thực thi đa dạng định dạng lệnh bật/tắt còi từ Backend, UI, LAN Portal hoặc RuleEngine:
    bool execute_command(const String& command_key, const String& command_value) override {
        // Nhóm 1: Chấp nhận cả 3 tên khóa bật/tắt phổ biến là `"state"`, `"power"` và `"alert"`:
        if (command_key.equalsIgnoreCase("state") ||
            // Hỗ trợ khóa `"power"` tương đồng với rơ-le và chuẩn hóa lệnh chung.
            command_key.equalsIgnoreCase("power") ||
            // Hỗ trợ khóa `"alert"` dùng cho các quy tắc cảnh báo khẩn cấp (ví dụ rò rỉ gas / đột nhập).
            command_key.equalsIgnoreCase("alert")) {
            // Nhánh bật còi: nhận bất kỳ giá trị nào trong `"BEEP"`, `"ON"`, `"true"` hoặc `"1"`:
            if (command_value.equalsIgnoreCase("BEEP") ||
                // Giá trị bật chuẩn theo khóa `power`.
                command_value.equalsIgnoreCase("ON") ||
                // Giá trị boolean chuyển sang chuỗi từ JSON `{"alert": true}`.
                command_value.equalsIgnoreCase("true") ||
                // Giá trị số `1` chuyển sang chuỗi từ JSON `{"alert": 1}`.
                command_value == "1") {
                // Bật trạng thái còi `is_beeping = true`.
                is_beeping = true;
                // Xuất mức điện áp kích còi ra chân GPIO.
                apply_state();
                // Trả về `true` báo hiệu thực thi lệnh bật còi thành công.
                return true;
            // Nhánh tắt còi: nhận bất kỳ giá trị nào trong `"SILENT"`, `"OFF"`, `"false"` hoặc `"0"`:
            } else if (command_value.equalsIgnoreCase("SILENT") ||
                       // Giá trị tắt chuẩn theo khóa `power`.
                       command_value.equalsIgnoreCase("OFF") ||
                       // Giá trị boolean `false` chuyển sang chuỗi từ JSON.
                       command_value.equalsIgnoreCase("false") ||
                       // Giá trị số `0` chuyển sang chuỗi từ JSON.
                       command_value == "0") {
                // Tắt trạng thái còi `is_beeping = false`.
                is_beeping = false;
                // Xuất mức điện áp ngắt còi ra chân GPIO.
                apply_state();
                // Trả về `true` báo hiệu thực thi lệnh tắt còi thành công.
                return true;
            }
        // Nhóm 2: Nếu payload lệnh gửi kèm tham số thời lượng (`"durationMs"`, `"duration_ms"` hoặc `"duration"`):
        } else if (command_key.equalsIgnoreCase("durationMs") ||
                   // Biến thể tên khóa snake_case `"duration_ms"`.
                   command_key.equalsIgnoreCase("duration_ms") ||
                   // Biến thể tên khóa rút gọn `"duration"`.
                   command_key.equalsIgnoreCase("duration")) {
            // Chấp nhận tham số thời lượng phát xung từ UI/Backend
            // Trả về `true` để `DriverRegistry::execute_command()` không in cảnh báo khóa lạ (logic tự tắt theo thời lượng nếu có được xử lý ở tầng gọi hoặc giữ công tắc số).
            return true;
        }
        // Mọi khóa lệnh hoặc giá trị không thuộc các tập hợp trên đều trả về `false`.
        return false;
    }

    // Truy vấn đơn lẻ trạng thái hiện tại của còi theo từng tên khóa mà tầng gọi yêu cầu:
    bool get_state(const String& state_key, String& out_value) const override {
        // Nếu hỏi khóa `"state"`, trả về `"BEEP"` hoặc `"SILENT"`:
        if (state_key.equalsIgnoreCase("state")) {
            // Gán chuỗi trạng thái đặc trưng của còi vào `out_value`.
            out_value = is_beeping ? "BEEP" : "SILENT";
            // Trả về `true` xác nhận tìm thấy khóa `"state"`.
            return true;
        }
        // Nếu hỏi khóa `"power"`, trả về `"ON"` hoặc `"OFF"`:
        if (state_key.equalsIgnoreCase("power")) {
            // Gán chuỗi trạng thái công tắc chuẩn vào `out_value`.
            out_value = is_beeping ? "ON" : "OFF";
            // Trả về `true` xác nhận tìm thấy khóa `"power"`.
            return true;
        }
        // Nếu hỏi khóa `"alert"`, trả về chuỗi `"true"` hoặc `"false"`:
        if (state_key.equalsIgnoreCase("alert")) {
            // Gán biểu diễn boolean dạng chuỗi vào `out_value`.
            out_value = is_beeping ? "true" : "false";
            // Trả về `true` xác nhận tìm thấy khóa `"alert"`.
            return true;
        }
        // Khóa trạng thái không được hỗ trợ -> trả về `false`.
        return false;
    }

    // Tuần tự hóa đầy đủ cả 3 trường trạng thái vào `JsonObject& out_state` để đồng bộ với mọi consumer trên Cloud và LAN:
    void serialize_state(JsonObject& out_state) const override {
        // Ghi trường `"state"` mang giá trị `"BEEP"` hoặc `"SILENT"`.
        out_state["state"] = is_beeping ? "BEEP" : "SILENT";
        // Ghi trường `"power"` mang giá trị `"ON"` hoặc `"OFF"`.
        out_state["power"] = is_beeping ? "ON" : "OFF";
        // Ghi trường `"alert"` kiểu JSON boolean thật (`true` / `false`) thay vì chuỗi.
        out_state["alert"] = is_beeping;
    }
// Kết thúc khai báo lớp `BuzzerDriver`.
};

// Kết thúc include guard `BUZZER_DRIVER_H`.
#endif // BUZZER_DRIVER_H
