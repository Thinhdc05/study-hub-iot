# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `token_verifier.cpp` & `lan_server.cpp`

Hai tệp nguồn C++ này tạo thành **lớp bảo mật mật mã học và máy chủ HTTP nội bộ** cho **Cổng Cứu Hộ LAN / SoftAP (Task E05 + gia cố bảo mật commit `#76` & `#78`)** chạy trực tiếp trên vi điều khiển ESP32 tại cổng `80`.
- `TokenVerifier` (`firmware/src/lan_control/token_verifier.cpp`) cài đặt hàm băm phần cứng/mbedTLS `SHA256(rescue_pin + scope_id)[0..15]` và phép so sánh **constant-time** nhằm xác thực header `X-Local-Token` bằng duy nhất mã `rescue_pin` cấp **System** (loại bỏ hoàn toàn nhánh fallback dùng `mqtt_code` hay PIN mặc định cứng).
- `LanServer` (`firmware/src/lan_control/lan_server.cpp`) phục vụ giao diện Portal HTML/JS nhúng trong Flash `PROGMEM` (`/`), endpoint hiện diện mở (`/local/ping`), cùng hai endpoint nhạy cảm được khóa bằng `X-Local-Token`, chốt `403 RESCUE_PIN_NOT_CONFIGURED` và **Rate Limit 2 tầng (Per-IP LRU `MAX_TRACKED_IPS = 4` + Global Cap `MAX_GLOBAL_FAILED_ATTEMPTS = 15`)** là `GET /local/status` (`scope_id = "status"`) và `POST /local/command` (`scope_id = device_id`).

---

## 1. `token_verifier.cpp` — Sinh & Xác thực `X-Local-Token` bằng SHA-256 Constant-Time

`TokenVerifier` chạy hoàn toàn ngoại tuyến trên ESP32 nhờ thư viện `mbedtls/sha256.h` tích hợp sẵn trong ESP-IDF. Cả Web Portal nhúng (`lan_portal_html.h`), Frontend Cloud (`features/devices/api.ts`) lẫn ESP32 đều dùng chung một công thức băm: `16` ký tự hex chữ thường đầu tiên (`8` byte đầu) của `SHA256(rescue_pin + scope_id)`.

```cpp
// ============================================================================
// CỤM INCLUDE: Khai báo lớp `TokenVerifier` & thư viện SHA-256 mbedTLS của ESP-IDF
// Móc nối: `lan_server.cpp` gọi `TokenVerifier::verify_token(...)` tại `/local/status` và `/local/command`.
// ============================================================================
#include "token_verifier.h" // Nhập tệp header `token_verifier.h` chứa khai báo lớp tĩnh `TokenVerifier` với các phương thức `generate_token`, `verify_token` và `constant_time_equals`.
#include <mbedtls/sha256.h> // Nhập thư viện mật mã học mbedTLS SHA-256 tích hợp sẵn trong ESP-IDF/Arduino-ESP32 để thực hiện băm trực tiếp trên phần cứng/RAM vi điều khiển khi mất Internet.

// ============================================================================
// CỤM 1: HÀM SINH TOKEN MONG ĐỢI (`TokenVerifier::generate_token`) — CÔNG THỨC `SHA256(rescue_pin + scope_id)[0..15]`
// Quy ước đồng bộ giữa Firmware, Web Portal (`lan_portal_html.h`) và Frontend (`features/devices/api.ts`):
//  - Đối với `GET /local/status`: `scope_id = "status"` để cấp quyền đọc trạng thái toàn Gateway.
//  - Đối với `POST /local/command`: `scope_id = device_id` (UUID/ID của từng thiết bị) nhằm cô lập quyền điều khiển theo từng thiết bị.
// Việc gắn `scope_id` vào đầu vào băm đảm bảo token của thiết bị A không thể bị tái sử dụng (replay) sang thiết bị B hoặc sang API `/local/status`.
// ============================================================================

// Định nghĩa phương thức tĩnh `generate_token` nhận `rescue_pin` (PIN 6 số cấp System) và `scope_id` (`"status"` hoặc `device_id`), trả về chuỗi hex 16 ký tự:
String TokenVerifier::generate_token(const String& rescue_pin, const String& scope_id) {
    // Nối chuỗi trực tiếp `rescue_pin + scope_id` (không chèn dấu phân cách) để khớp chính xác với thuật toán tính `X-Local-Token` phía Web Portal và Frontend:
    String input = rescue_pin + scope_id;
    // Khai báo mảng đệm 32 byte (`256 bit`) trên stack để nhận trọn vẹn giá trị băm SHA-256 đầu ra từ `mbedtls_sha256_finish`:
    unsigned char hash[32];

    // Khai báo biến ngữ cảnh `ctx` kiểu `mbedtls_sha256_context` lưu trạng thái nội bộ của bộ máy băm mbedTLS trong suốt quá trình nạp dữ liệu:
    mbedtls_sha256_context ctx;
    // Khởi tạo cấu trúc `ctx` về trạng thái sạch ban đầu trước khi cấu hình thuật toán, tránh đọc phải rác bộ nhớ trên stack:
    mbedtls_sha256_init(&ctx);
    // Bắt đầu phiên băm SHA-256 chuẩn bằng tham số `is224 = 0` (truyền `0` để chọn SHA-256 đầy đủ 32 byte, không dùng biến thể rút gọn SHA-224):
    mbedtls_sha256_starts(&ctx, 0);
    // Đưa toàn bộ mảng byte của chuỗi `input` (ép kiểu `const unsigned char*` kèm độ dài `input.length()`) vào bộ cập nhật của thuật toán SHA-256:
    mbedtls_sha256_update(&ctx, (const unsigned char*)input.c_str(), input.length());
    // Hoàn tất tính toán padding/round cuối của SHA-256 và xuất đủ 32 byte digest vào mảng `hash`:
    mbedtls_sha256_finish(&ctx, hash);
    // Giải phóng ngữ cảnh `ctx` ngay sau khi tính xong nhằm đảm bảo an toàn tài nguyên bộ nhớ (đặc biệt nếu mbedTLS dùng phần cứng tăng tốc SHA):
    mbedtls_sha256_free(&ctx);

    // Khai báo mảng ký tự `hex_str` gồm 17 phần tử: chứa đúng 16 ký tự hex tương ứng với 8 byte đầu tiên của `hash` cộng thêm 1 byte kết thúc chuỗi `'\0'`:
    char hex_str[17];
    // Lặp qua 8 byte đầu tiên (`hash[0]` đến `hash[7]`) để chuyển đổi 64-bit đầu của digest SHA-256 thành chuỗi thập lục phân 16 ký tự:
    for (int i = 0; i < 8; i++) {
        // Định dạng mỗi byte `hash[i]` thành đúng 2 ký tự hex in thường (`%02x`, có số 0 đệm ở đầu nếu < 0x10) và ghi vào vị trí `i * 2`:
        sprintf(&hex_str[i * 2], "%02x", hash[i]);
    }
    // Gán ký tự null terminator `'\0'` tại chỉ số 16 để đánh dấu kết thúc chuỗi C hợp lệ trước khi khởi tạo đối tượng Arduino `String`:
    hex_str[16] = '\0';

    // Chuyển mảng ký tự C `hex_str` thành đối tượng `String` dài 16 ký tự và trả về cho `verify_token(...)`:
    return String(hex_str);
}

// ============================================================================
// CỤM 2: XÁC THỰC TOKEN (`verify_token`) & SO SÁNH CONSTANT-TIME (`constant_time_equals`)
// Mục tiêu bảo mật: loại bỏ rò rỉ thông tin qua thời gian phản hồi (timing side-channel) và chặn hoàn toàn khi Gateway chưa được cấu hình `rescue_pin`.
// ============================================================================

// Định nghĩa hàm `verify_token` kiểm tra `client_token` từ header `X-Local-Token` có khớp với cặp `(rescue_pin, scope_id)` mong đợi hay không:
bool TokenVerifier::verify_token(const String& client_token, const String& rescue_pin, const String& scope_id) {
    // Từ chối ngay lập tức (`early return false`) nếu `client_token` không có đúng 16 ký tự HOẶC `rescue_pin` rỗng (chưa cấu hình từ System, tuyệt đối không chấp nhận PIN rỗng):
    if (client_token.length() != 16 || rescue_pin.length() == 0) {
        // Trả về `false` để `LanServer` ghi nhận lỗi xác thực `401 UNAUTHORIZED` (hoặc đã bị chặn từ bước kiểm tra `403 RESCUE_PIN_NOT_CONFIGURED` trước đó):
        return false;
    }

    // Gọi `generate_token(rescue_pin, scope_id)` để tính ra chuỗi token hợp lệ 16 ký tự hex mong đợi cho đúng phạm vi `scope_id` đang yêu cầu:
    String expected_pin = generate_token(rescue_pin, scope_id);
    // So sánh `client_token` với `expected_pin` thông qua `constant_time_equals(...)` để thời gian chạy luôn cố định bất kể ký tự sai nằm ở đầu hay cuối chuỗi:
    return constant_time_equals(client_token, expected_pin);
}

// Định nghĩa hàm `constant_time_equals` so sánh hai chuỗi hex có độ dài bằng nhau trong thời gian hằng số, không dừng sớm khi gặp ký tự khác biệt đầu tiên:
bool TokenVerifier::constant_time_equals(const String& a, const String& b) {
    // Kiểm tra độ dài hai chuỗi trước: nếu khác độ dài thì chắc chắn không khớp (trong luồng chính cả hai đều cố định 16 ký tự):
    if (a.length() != b.length()) {
        // Trả về `false` ngay khi độ dài không tương thích để tránh truy cập vượt biên bộ nhớ trong vòng lặp bên dưới:
        return false;
    }
    // Khởi tạo biến tích lũy sai khác `diff = 0`; chỉ khi mọi cặp ký tự đều trùng khớp tuyệt đối thì `diff` mới giữ nguyên bằng `0` sau vòng lặp:
    int diff = 0;
    // Duyệt tuần tự toàn bộ `a.length()` ký tự từ đầu đến cuối mà tuyệt đối không dùng `break` hay `return` sớm:
    for (size_t i = 0; i < a.length(); i++) {
        // Chuẩn hóa ký tự thứ `i` của chuỗi `a` về chữ thường bằng `tolower` nhằm chấp nhận linh hoạt cả client gửi hex hoa (`A-F`) lẫn hex thường (`a-f`):
        char ca = tolower(a[i]);
        // Chuẩn hóa ký tự thứ `i` của chuỗi `b` về chữ thường tương ứng để đối chiếu công bằng từng byte:
        char cb = tolower(b[i]);
        // Thực hiện phép XOR `(ca ^ cb)` (bằng 0 nếu giống nhau, khác 0 nếu khác nhau) rồi OR bit vào `diff` (`|=`) để ghi nhớ bất kỳ sai lệch nào mà không rẽ nhánh:
        diff |= (ca ^ cb);
    }
    // Chỉ trả về `true` khi `diff == 0` (tức không có bất kỳ vị trí nào sai khác trên toàn bộ độ dài chuỗi):
    return diff == 0;
}
```

---

## 2. `lan_server.cpp` — Nhóm 1: Khởi tạo, Cấu hình & Rate Limiting 2 tầng (Per-IP LRU + Global Cap)

Phần đầu của `lan_server.cpp` gồm Constructor khởi tạo trạng thái sạch, các hàm setter/getter kết nối `ConfigManager`, `OfflineQueue`, `LanActionLogger`, và cơ chế chống dò mã PIN brute-force **2 tầng** được bổ sung ở commit `#76`:
- **Tầng 1 (Per-IP LRU)**: Theo dõi tối đa `MAX_TRACKED_IPS = 4` địa chỉ IP đồng thời trong mảng cố định `rate_limit_slots[4]` (tránh cấp phát động gây phân mảnh heap trên ESP32) theo chiến lược đẩy **LRU** (`last_seen_ms` cũ nhất). Nếu một IP sai `MAX_FAILED_ATTEMPTS = 5` lần trong cửa sổ trượt `60s`, chỉ khóa riêng IP đó `60s` để các máy hợp lệ khác trong nhà không bị ảnh hưởng.
- **Tầng 2 (Global Anti-Spoofing Cap)**: Nếu tổng số lần sai cộng dồn từ mọi IP đạt `MAX_GLOBAL_FAILED_ATTEMPTS = 15` lần trong `60s`, kích hoạt khóa toàn cục `60s` (`global_locked = true`) để chặn kịch bản kẻ tấn công xoay IP hoặc dùng nhiều thiết bị dò PIN song song.

```cpp
// ============================================================================
// CỤM INCLUDE: Header nội bộ `lan_server.h`, `token_verifier.h`, `lan_portal_html.h`,
// hàng đợi ngoại tuyến `OfflineQueue`, trình quản lý cấu hình `ConfigManager` & hệ thống tệp `LittleFS`
// ============================================================================
#include "lan_server.h" // Nhập header khai báo lớp `LanServer`, các hằng số Rate Limit (`MAX_TRACKED_IPS = 4`, `MAX_FAILED_ATTEMPTS = 5`, `MAX_GLOBAL_FAILED_ATTEMPTS = 15`) và cấu trúc `IpRateLimitSlot`.
#include "token_verifier.h" // Nhập `TokenVerifier` để gọi `verify_token(client_token, current_pin, scope_id)` trong `handle_status()` và `handle_command()`.
#include "lan_portal_html.h" // Nhập hằng chuỗi HTML/JS `LOCAL_PORTAL_HTML` lưu trong bộ nhớ chương trình `PROGMEM` (Flash) để phục vụ Web Portal tại `/`.
#include "../offline/offline_queue.h" // Nhập định nghĩa `offline_queue::OfflineQueue` để đọc số lượng bản ghi đang chờ đồng bộ (`get_count()`) và hằng `MAX_QUEUE_RECORDS` trả về trong `/local/status`.
#include "../config/config_manager.h" // Nhập `ConfigManager` để đọc `rescue_pin` dự phòng, `config_version`, `rules_version` và hằng đường dẫn `RULES_FILE_PATH`.
#include <LittleFS.h> // Nhập thư viện hệ thống tệp Flash `LittleFS` của ESP32 để mở và đọc danh sách luật tự động ngoại tuyến từ tệp `RULES_FILE_PATH` (`/rules.json`).

// ============================================================================
// CỤM 1: CONSTRUCTOR & CÁC HÀM SETTER/GETTER KẾT NỐI CÁC PHÂN HỆ LÂN CẬN TRONG FIRMWARE
// Móc nối: Nhận `DriverRegistry` qua tham chiếu, nhận `ConfigManager`, `OfflineQueue`, `PeerGatewayTable` và `QueueLanActionLogger` từ `main.cpp`.
// ============================================================================

// Định nghĩa constructor của `LanServer`, nhận tham chiếu `DriverRegistry&` (quản lý actuator/sensor) và cổng HTTP `port` (mặc định 80 trong `lan_server.h`):
LanServer::LanServer(DriverRegistry& registry, uint16_t port)
    : server(port), // Khởi tạo đối tượng `WebServer` lắng nghe kết nối HTTP trên cổng `port` (mặc định cổng 80 chuẩn HTTP LAN/SoftAP).
      driver_registry(registry), // Gán tham chiếu tới `DriverRegistry` dùng chung toàn firmware để đọc telemetry cảm biến và thực thi lệnh điều khiển phần cứng.
      rescue_pin(""), // Khởi tạo `rescue_pin` rỗng thay vì gán PIN mặc định cứng; Gateway chưa có PIN hợp lệ sẽ trả `403 RESCUE_PIN_NOT_CONFIGURED`.
      action_logger(std::make_shared<DefaultLanActionLogger>()), // Khởi tạo mặc định `DefaultLanActionLogger` làm logger an toàn (tránh null pointer) trước khi `main.cpp` tiêm `QueueLanActionLogger`.
      is_started(false), // Đặt cờ `is_started = false` vì `WebServer` chưa gọi `begin()`, giúp `handle_client()` và `stop()` không thao tác khi chưa khởi chạy.
      peer_table_ref(nullptr), // Khởi tạo con trỏ `PeerGatewayTable*` bằng `nullptr`; sẽ được gắn qua `set_peer_table()` để trả danh bạ Gateway hàng xóm.
      offline_queue_ref(nullptr), // Khởi tạo con trỏ `OfflineQueue*` bằng `nullptr`; gắn qua `set_offline_queue()` để hiển thị tiến độ hàng đợi đồng bộ E03.
      config_manager_ref(nullptr), // Khởi tạo con trỏ `ConfigManager*` bằng `nullptr`; gắn qua `set_config_manager()` để đọc version E01/E02 và fallback `rescue_pin`.
      connectivity_mode("LAN"), // Đặt chế độ kết nối mặc định là `"LAN"`; có thể chuyển sang `"SOFTAP"` qua `set_connectivity_mode()` khi mạch phát Wi-Fi cứu hộ.
      failed_auth_attempts(0), // Khởi tạo bộ đếm số lần xác thực sai gần nhất về `0` phục vụ tương thích và theo dõi trạng thái nội bộ của `LanServer`.
      lockout_until_ms(0), // Khởi tạo mốc thời gian mở khóa gần nhất bằng `0` để khẳng định chưa có IP nào bị phạt khóa khi mạch vừa khởi động.
      global_failed_attempts(0), // Khởi tạo bộ đếm lỗi xác thực toàn cục (cộng dồn từ mọi IP trong cửa sổ 60s) bằng `0` trước khi có request lỗi nào.
      global_window_start_ms(0), // Khởi tạo mốc bắt đầu cửa sổ trượt toàn cục bằng `0` (sẽ được gán lại theo `millis()` ở lần xác thực lỗi đầu tiên).
      global_locked(false), // Khởi tạo cờ khóa toàn cục `global_locked = false` để cho phép xác thực bình thường trên toàn Gateway khi vừa boot.
      global_lockout_until_ms(0) {} // Khởi tạo mốc thời điểm hết khóa toàn cục bằng `0` để đồng bộ trạng thái sạch khi khởi tạo đối tượng `LanServer`.

// Hàm setter cập nhật `rescue_pin` cho `LanServer` mỗi khi `main.cpp` nhận cấu hình mới từ Cloud hoặc đọc từ Flash lúc khởi động:
void LanServer::set_rescue_pin(const String& pin) {
    rescue_pin = pin; // Ghi đè giá trị `rescue_pin` nội bộ bằng chuỗi `pin` 6 chữ số cấp System do `ConfigManager` đồng bộ qua MQTT/LittleFS.
}

// Hàm getter lấy `rescue_pin` hiện hành theo thứ tự ưu tiên: biến nội bộ `rescue_pin` trước, fallback sang `ConfigManager`, cuối cùng trả rỗng:
String LanServer::get_rescue_pin() const {
    // Nếu `rescue_pin` đã được truyền trực tiếp qua `set_rescue_pin()` và khác rỗng thì trả về ngay mà không cần truy cập `ConfigManager`:
    if (rescue_pin.length() > 0) {
        return rescue_pin; // Trả về mã PIN cứu hộ hợp lệ đang được lưu giữ trực tiếp trong bộ nhớ RAM của đối tượng `LanServer`.
    }
    // Nhánh fallback an toàn: nếu `rescue_pin` cục bộ chưa kịp cập nhật nhưng đã gắn `config_manager_ref` và `ConfigManager` đã có PIN thì đọc trực tiếp từ đó:
    if (config_manager_ref != nullptr && config_manager_ref->get_rescue_pin().length() > 0) {
        return config_manager_ref->get_rescue_pin(); // Trả về mã PIN cứu hộ cấp System lấy từ `ConfigManager` (đã đọc từ `/config.json` trên LittleFS).
    }
    // Tuyệt đối không dùng PIN mặc định cứng (như "123456"): trả chuỗi rỗng `""` để tầng handler chặn bằng mã lỗi `403 RESCUE_PIN_NOT_CONFIGURED`.
    return ""; // Trả về chuỗi rỗng báo hiệu Gateway chưa có PIN cứu hộ hợp lệ, kích hoạt chốt chặn HTTP `403 RESCUE_PIN_NOT_CONFIGURED`.
}

// Hàm gắn con trỏ `OfflineQueue` (Task E03) để endpoint `/local/status` báo cáo số lượng bản ghi đang chờ đồng bộ lên Cloud:
void LanServer::set_offline_queue(offline_queue::OfflineQueue* queue) {
    offline_queue_ref = queue; // Lưu địa chỉ đối tượng `OfflineQueue` vào biến thành viên `offline_queue_ref` để truy vấn `get_count()`.
}

// Hàm gắn con trỏ `ConfigManager` (Task E01) để `LanServer` đọc được `config_version`, `rules_version` và fallback `rescue_pin`:
void LanServer::set_config_manager(ConfigManager* cm) {
    config_manager_ref = cm; // Lưu địa chỉ đối tượng `ConfigManager` vào biến thành viên `config_manager_ref` phục vụ đọc cấu hình và phiên bản luật.
}

// Hàm cập nhật chế độ kết nối mạng hiện tại (`"LAN"` khi nối router nhà, `"SOFTAP"` khi ESP32 tự phát điểm truy cập cứu hộ):
void LanServer::set_connectivity_mode(const String& mode) {
    connectivity_mode = mode; // Gán chuỗi chế độ mới vào `connectivity_mode` để trả kèm trong `/local/ping`, `/local/status` và log điều khiển.
}

// Hàm tiêm bộ ghi log hành vi cứu hộ ngoại tuyến (như `QueueLanActionLogger` trong `main.cpp` để đẩy lệnh vào `/offline_queue.jsonl`):
void LanServer::set_action_logger(std::shared_ptr<LanActionLogger> logger) {
    // Chỉ thay thế logger mặc định nếu con trỏ thông minh `logger` được truyền vào khác rỗng (an toàn chống null):
    if (logger) {
        action_logger = logger; // Gán `logger` mới để mọi lệnh `POST /local/command` thành công đều được ghi nhận để Bulk Sync lên Cloud sau này.
    }
}

// ============================================================================
// CỤM 2: CƠ CHẾ CHỐNG BRUTE-FORCE RATE LIMITING 2 TẦNG (PER-IP LRU + GLOBAL CAP)
// Tầng 1: Theo dõi tối đa `MAX_TRACKED_IPS = 4` IP trong mảng tĩnh `rate_limit_slots` theo thuật toán đẩy LRU.
// Tầng 2: Chặn toàn cục nếu tổng lỗi từ mọi IP chạm `MAX_GLOBAL_FAILED_ATTEMPTS = 15` trong cửa sổ 60s (`RATE_WINDOW_MS`).
// Mọi phép so sánh thời gian đều dùng ép kiểu có dấu `(int32_t)` hoặc hiệu không dấu `(uint32_t)`
// để an toàn tuyệt đối khi `millis()` 32-bit tràn số quay về 0 sau ~49,7 ngày hoạt động liên tục.
// ============================================================================

// Hàm xóa sạch toàn bộ trạng thái đếm lỗi và khóa Rate Limit (cả per-IP lẫn toàn cục), thường dùng trong unit test hoặc khi cần reset thủ công:
void LanServer::reset_rate_limit() {
    failed_auth_attempts = 0; // Đưa bộ đếm số lần xác thực thất bại gần nhất về `0` để đồng bộ trạng thái ban đầu trước khi có yêu cầu mới.
    lockout_until_ms = 0; // Xóa mốc thời gian hết khóa gần nhất về `0` để xác nhận không còn lệnh phạt nào đang có hiệu lực trên máy chủ.
    global_failed_attempts = 0; // Xóa bộ đếm lỗi toàn cục (tổng số lần sai cộng dồn từ mọi IP trong cửa sổ 60s) về giá trị `0`.
    global_window_start_ms = 0; // Xóa mốc thời gian bắt đầu cửa sổ trượt toàn cục về `0` để khởi tạo lại sạch sẽ ở lần lỗi đầu tiên tiếp theo.
    global_locked = false; // Tắt cờ khóa toàn cục (`false`) nhằm mở lại quyền kiểm tra xác thực trên toàn bộ Gateway cho mọi địa chỉ IP.
    global_lockout_until_ms = 0; // Xóa mốc thời gian hết khóa toàn cục về `0` sau khi giải phóng hoàn toàn trạng thái khóa toàn hệ thống.
    // Duyệt toàn bộ `MAX_TRACKED_IPS` (4 phần tử) để khởi tạo lại từng slot IP về trạng thái trống mặc định không còn vết khóa cũ:
    for (size_t i = 0; i < MAX_TRACKED_IPS; ++i) {
        rate_limit_slots[i] = IpRateLimitSlot(); // Ghi đè bằng `IpRateLimitSlot` mới (`used = false`, `failed_attempts = 0`, `locked = false`, `last_seen_ms = 0`).
    }
}

// Hàm lấy địa chỉ IP thực của client đang gửi HTTP request trực tiếp từ tầng TCP socket (chống giả mạo header):
String LanServer::resolve_client_ip() {
    // Đọc địa chỉ IP kết nối TCP trực tiếp từ `server.client().remoteIP()`; tuyệt đối không tin header HTTP `X-Forwarded-For` dễ bị giả mạo để qua mặt rate limit:
    IPAddress remote = server.client().remoteIP();
    // Chuyển đối tượng `IPAddress` sang chuỗi dạng `"192.168.1.x"` để làm khóa tra cứu trong `rate_limit_slots`:
    String ip_str = remote.toString();
    // Nếu đọc được IP hợp lệ (khác rỗng và khác `"0.0.0.0"` trong môi trường mock/loopback đặc biệt) thì trả về `ip_str`, ngược lại gom về khóa `"local"`:
    return (ip_str.length() > 0 && ip_str != "0.0.0.0") ? ip_str : "local";
}

// Hàm tìm slot Rate Limit đang theo dõi `ip`, hoặc cấp phát slot trống / đẩy bỏ slot ít hoạt động gần đây nhất (LRU) nếu cả 4 slot đều đã kín:
LanServer::IpRateLimitSlot* LanServer::get_or_allocate_ip_slot(const String& ip, uint32_t now_ms) {
    // Vòng lặp 1: Tìm xem `ip` này đã có sẵn một slot đang sử dụng trong mảng `rate_limit_slots[0..3]` hay chưa:
    for (size_t i = 0; i < MAX_TRACKED_IPS; ++i) {
        // Nếu slot `i` đang được dùng (`used == true`) và trùng khớp chính xác với địa chỉ `ip` của client hiện tại:
        if (rate_limit_slots[i].used && rate_limit_slots[i].ip == ip) {
            rate_limit_slots[i].last_seen_ms = now_ms; // Cập nhật dấu thời gian truy cập gần nhất `last_seen_ms` phục vụ thuật toán chọn nạn nhân LRU.
            return &rate_limit_slots[i]; // Trả về con trỏ tới đúng slot đang có để tiếp tục cộng dồn hoặc kiểm tra cửa sổ trượt.
        }
    }
    // Vòng lặp 2 (khi `ip` chưa được theo dõi): Tìm một slot còn trống (`!used`) hoặc chọn nạn nhân `victim` có `last_seen_ms` cũ nhất (LRU):
    size_t victim = 0;
    for (size_t i = 0; i < MAX_TRACKED_IPS; ++i) {
        // Nếu phát hiện slot `i` chưa được sử dụng (`!used`) thì chọn ngay slot trống đó và thoát vòng lặp không cần đẩy ai:
        if (!rate_limit_slots[i].used) {
            victim = i; // Ghi nhận chỉ số slot trống `i` làm vị trí cấp phát mới cho `ip` mà không làm mất lịch sử của các IP khác.
            break; // Dừng quét ngay khi tìm thấy ô trống đầu tiên trong mảng cố định `MAX_TRACKED_IPS` (tối đa 4 IP đồng thời).
        }
        // So sánh có dấu `(int32_t)(a - b) < 0` để xác định `last_seen_ms` nào cũ hơn ngay cả khi bộ đếm `millis()` bị tràn 32-bit qua mốc 0:
        if ((int32_t)(rate_limit_slots[i].last_seen_ms - rate_limit_slots[victim].last_seen_ms) < 0) {
            victim = i; // Cập nhật `victim` sang slot có thời điểm hoạt động cuối cùng xa nhất (Least Recently Used).
        }
    }
    // Khởi tạo mới hoàn toàn slot `victim` (xóa sạch bộ đếm/trạng thái khóa cũ của IP bị đẩy ra nếu có):
    rate_limit_slots[victim] = IpRateLimitSlot();
    rate_limit_slots[victim].used = true; // Đánh dấu slot `victim` đang được chiếm dụng để các lần tìm slot trống kế tiếp không ghi đè nhầm vào ô này.
    rate_limit_slots[victim].ip = ip; // Gán chuỗi địa chỉ `ip` mới cần theo dõi vào slot để đối chiếu chính xác ở các HTTP request tiếp theo.
    rate_limit_slots[victim].window_start_ms = now_ms; // Đặt mốc mở cửa sổ trượt 60 giây (`RATE_WINDOW_MS`) cho slot mới tại đúng thời điểm hiện tại `now_ms`.
    rate_limit_slots[victim].last_seen_ms = now_ms; // Ghi nhận dấu thời gian xuất hiện gần nhất là `now_ms` phục vụ so sánh thuật toán LRU khi bảng đầy.
    return &rate_limit_slots[victim]; // Trả về con trỏ tới slot vừa cấp phát để `record_ip_auth_failure(...)` cập nhật bộ đếm lỗi của IP này.
}

// Hàm kiểm tra xem `ip` (hoặc toàn bộ hệ thống qua khóa toàn cục) có đang bị tạm khóa ở thời điểm `now_ms` hay không, đồng thời trả ra số giây còn lại `out_remaining_s`:
bool LanServer::is_ip_locked(const String& ip, uint32_t now_ms, uint32_t& out_remaining_s) {
    out_remaining_s = 0; // Khởi tạo số giây chờ mặc định bằng `0` trước khi kiểm tra lần lượt tầng khóa toàn cục và tầng per-IP.
    // Tầng kiểm tra 1 — Khóa toàn cục (`global_locked`): nếu toàn hệ thống đang bị khóa do >= 15 lần sai từ mọi IP thì chặn tất cả IP:
    if (global_locked) {
        // Tính hiệu thời gian còn lại bằng ép kiểu có dấu `int32_t` để xử lý chính xác trường hợp `millis()` quay vòng 32-bit sau 49,7 ngày:
        int32_t g_diff = (int32_t)(global_lockout_until_ms - now_ms);
        // Nếu `g_diff > 0` nghĩa là thời điểm `now_ms` vẫn chưa vượt qua mốc mở khóa toàn cục `global_lockout_until_ms`:
        if (g_diff > 0) {
            // Quy đổi mili-giây còn lại sang giây (làm tròn lên `+ 1` để không bao giờ báo "còn 0 giây" khi vẫn đang khóa):
            out_remaining_s = (uint32_t)g_diff / 1000 + 1;
            return true; // Trả về `true` để báo Gateway đang ở trạng thái khóa toàn cục, handler sẽ trả ngay HTTP `429 RATE_LIMITED`.
        }
        // Khi `g_diff <= 0` tức đã hết 60 giây khóa toàn cục -> tự động mở khóa và mở cửa sổ đếm toàn cục mới:
        global_locked = false; // Tắt cờ khóa toàn cục (`false`) để gỡ chặn cho toàn Gateway sau khi đã hết đủ thời gian phạt 60 giây (`LOCKOUT_DURATION_MS`).
        global_failed_attempts = 0; // Đặt lại bộ đếm số lần sai toàn cục về `0` nhằm bắt đầu một chu kỳ giám sát chống brute-force mới sạch sẽ.
        global_window_start_ms = now_ms; // Bắt đầu cửa sổ trượt toàn cục 60 giây mới kể từ đúng thời điểm tự động mở khóa `now_ms`.
    }
    // Tầng kiểm tra 2 — Khóa riêng theo từng IP: duyệt mảng `rate_limit_slots` (tối đa `MAX_TRACKED_IPS = 4` phần tử):
    for (size_t i = 0; i < MAX_TRACKED_IPS; ++i) {
        // Tìm slot đang dùng trùng với `ip` hiện tại và đang ở trạng thái bị khóa (`locked == true`):
        if (rate_limit_slots[i].used && rate_limit_slots[i].ip == ip && rate_limit_slots[i].locked) {
            // MT-12: Dùng phép trừ có dấu `(int32_t)` chống lỗi tràn số 32-bit `millis()` khi ESP32 chạy liên tục qua ngày thứ 49,7:
            int32_t diff = (int32_t)(rate_limit_slots[i].lockout_until_ms - now_ms);
            // Nếu `diff > 0`, IP này vẫn đang nằm trong khoảng thời gian bị phạt 60 giây và chưa được phép thử lại:
            if (diff > 0) {
                out_remaining_s = (uint32_t)diff / 1000 + 1; // Tính số giây còn lại cần chờ (làm tròn lên tối thiểu 1s) để gắn vào `retry_after_seconds`.
                return true; // Trả về `true` để từ chối request ngay bằng HTTP `429` mà không chạy hàm băm SHA-256 tốn CPU.
            }
            // Nếu `diff <= 0` (đã hết 60 giây phạt) -> tự động gỡ khóa cho slot của IP này và reset cửa sổ thử mới:
            rate_limit_slots[i].locked = false; // Gỡ cờ khóa cho slot của `ip` vì thời gian phạt `LOCKOUT_DURATION_MS` (60 giây) đã trôi qua hết hoàn toàn.
            rate_limit_slots[i].failed_attempts = 0; // Đưa bộ đếm lỗi riêng của `ip` về `0` để bắt đầu chu kỳ 5 lần thử mới sạch sẽ trong cửa sổ kế tiếp.
            rate_limit_slots[i].window_start_ms = now_ms; // Thiết lập mốc bắt đầu cửa sổ trượt 60 giây mới cho slot này bằng thời điểm hiện tại `now_ms`.
            return false; // Cho phép request của IP này đi tiếp vào các bước kiểm tra `rescue_pin` và xác thực `X-Local-Token` phía sau.
        }
    }
    // Trả về `false` nếu IP không nằm trong bất kỳ slot đang bị khóa nào hoặc chưa từng sai lần nào:
    return false;
}

// Hàm ghi nhận một lần xác thực sai của `ip` tại `now_ms`, cập nhật cả bộ đếm toàn cục lẫn bộ đếm riêng của IP, bật `out_just_locked` nếu vừa chạm ngưỡng khóa và trả về số lần thử còn lại:
uint8_t LanServer::record_ip_auth_failure(const String& ip, uint32_t now_ms, bool& out_just_locked) {
    out_just_locked = false; // Khởi tạo cờ báo "vừa kích hoạt khóa ngay ở lần sai này" thành `false` trước khi tăng bộ đếm.
    // Bước 1 (Tầng toàn cục): Nếu đã trôi qua quá `RATE_WINDOW_MS` (60.000ms) kể từ `global_window_start_ms`, reset cửa sổ trượt toàn cục (phép trừ không dấu `uint32_t` tự xử lý đúng wraparound):
    if ((uint32_t)(now_ms - global_window_start_ms) > RATE_WINDOW_MS) {
        global_failed_attempts = 0; // Đặt lại số lần sai toàn cục về `0` khi cửa sổ trượt 60 giây cũ đã hết hạn (chống tích lũy lỗi quá khứ).
        global_window_start_ms = now_ms; // Dời mốc đầu cửa sổ trượt toàn cục sang thời điểm hiện tại `now_ms` để mở cửa sổ 60s mới.
    }
    global_failed_attempts++; // Cộng thêm `1` vào tổng số lần xác thực thất bại toàn cục tính gộp từ mọi địa chỉ IP trong 60 giây.
    // Kiểm tra ngưỡng khóa toàn cục `MAX_GLOBAL_FAILED_ATTEMPTS` (15 lần sai từ bất kỳ tập IP nào trong 60s):
    if (global_failed_attempts >= MAX_GLOBAL_FAILED_ATTEMPTS) {
        global_locked = true; // Bật khóa toàn cục (`true`) để chặn kịch bản kẻ tấn công xoay IP / dùng nhiều máy dò PIN cùng lúc.
        global_lockout_until_ms = now_ms + LOCKOUT_DURATION_MS; // Ấn định thời điểm hết khóa toàn cục sau đúng `60.000ms` (60 giây) kể từ `now_ms`.
        global_failed_attempts = 0; // Reset bộ đếm lỗi toàn cục về `0` để chuẩn bị cho chu kỳ giám sát mới sau khi hết hạn khóa.
        out_just_locked = true; // Báo cho caller biết hệ thống vừa bị khóa ngay ở request này (trả `429` thay vì `401`).
    }

    // Bước 2 (Tầng Per-IP): Tìm hoặc cấp phát slot theo dõi riêng cho `ip` (dùng cơ chế LRU `MAX_TRACKED_IPS = 4`):
    IpRateLimitSlot* slot = get_or_allocate_ip_slot(ip, now_ms);
    // Nếu cửa sổ trượt 60s của riêng IP này đã hết hạn thì reset bộ đếm riêng về `0` và mở cửa sổ mới:
    if ((uint32_t)(now_ms - slot->window_start_ms) > RATE_WINDOW_MS) {
        slot->failed_attempts = 0; // Xóa toàn bộ số lần sai thuộc cửa sổ 60s cũ của riêng IP này để bắt đầu đếm lại từ đầu.
        slot->window_start_ms = now_ms; // Đặt lại mốc đầu cửa sổ trượt 60 giây cho slot IP này bằng thời điểm hiện tại `now_ms`.
    }
    slot->failed_attempts++; // Tăng bộ đếm số lần nhập sai liên tiếp trong cửa sổ trượt hiện tại của IP này lên `1`.
    failed_auth_attempts = slot->failed_attempts; // Đồng bộ biến thành viên tổng quan `failed_auth_attempts` theo slot vừa cập nhật gần nhất.
    // Kiểm tra xem IP này đã chạm ngưỡng sai liên tiếp `MAX_FAILED_ATTEMPTS` (5 lần trong 60s) hay chưa:
    if (slot->failed_attempts >= MAX_FAILED_ATTEMPTS) {
        slot->locked = true; // Đánh dấu khóa riêng IP này (`locked = true`) để chặn các request kế tiếp trong vòng 60 giây.
        slot->lockout_until_ms = now_ms + LOCKOUT_DURATION_MS; // Ấn định mốc tự động mở khóa cho IP này sau 60 giây (`LOCKOUT_DURATION_MS`).
        slot->failed_attempts = 0; // Reset bộ đếm trong slot về `0` để sau 60s phạt có thể bắt đầu một chu kỳ đếm sạch mới.
        lockout_until_ms = slot->lockout_until_ms; // Lưu mốc khóa gần nhất vào biến thành viên `lockout_until_ms` phục vụ theo dõi nội bộ.
        failed_auth_attempts = 0; // Đặt lại `failed_auth_attempts` về `0` tương ứng sau khi IP đã chuyển hẳn sang trạng thái bị khóa.
        out_just_locked = true; // Báo cho handler biết IP vừa bị khóa ngay ở lần thử sai thứ 5 này để trả về HTTP `429`.
        return 0; // Trả về `0` lần thử còn lại vì IP này vừa chạm ngưỡng khóa tạm thời trong 60 giây.
    }
    // Nếu chưa chạm ngưỡng per-IP (5 lần) nhưng đã chạm ngưỡng toàn cục (15 lần) ở Bước 1 thì cũng trả về `0` lần thử còn lại:
    if (out_just_locked) {
        return 0; // Không còn lần thử nào được phép vì toàn hệ thống vừa bật khóa toàn cục ở tầng kiểm tra phía trên.
    }
    // Trả về số lần thử còn lại của riêng IP này (`MAX_FAILED_ATTEMPTS - slot->failed_attempts`) để hiển thị trong thông báo lỗi `401`:
    return MAX_FAILED_ATTEMPTS - slot->failed_attempts;
}

// Hàm xóa sạch bộ đếm thất bại của `ip` (và reset trạng thái toàn cục) ngay sau khi client gửi đúng `X-Local-Token`:
void LanServer::clear_ip_auth_failures(const String& ip) {
    failed_auth_attempts = 0; // Đưa bộ đếm lỗi gần nhất về `0` ngay khi chủ nhà xác thực thành công bằng mã PIN đúng.
    global_failed_attempts = 0; // Xóa bộ đếm lỗi toàn cục về `0` vì chủ sở hữu hợp lệ đã xác thực thành công trên mạng LAN.
    global_locked = false; // Đảm bảo cờ khóa toàn cục được đặt về trạng thái mở (`false`) cho các thao tác kế tiếp.
    // Duyệt mảng `rate_limit_slots` để tìm đúng slot của `ip` vừa xác thực thành công và xóa sạch vết lỗi:
    for (size_t i = 0; i < MAX_TRACKED_IPS; ++i) {
        // Kiểm tra slot `i` có đang được sử dụng và mang đúng địa chỉ `ip` vừa đăng nhập thành công hay không:
        if (rate_limit_slots[i].used && rate_limit_slots[i].ip == ip) {
            rate_limit_slots[i].failed_attempts = 0; // Xóa toàn bộ số lần nhập sai trước đó của `ip` này để cấp lại đủ 5 lượt thử.
            rate_limit_slots[i].locked = false; // Đảm bảo cờ khóa của slot `ip` này được gỡ bỏ hoàn toàn sau khi xác thực đúng.
        }
    }
}
```

---

## 3. `lan_server.cpp` — Nhóm 2: CORS, Portal HTML (`PROGMEM`) & Endpoint `/local/ping`, `/local/status`

Nhóm hàm này giải quyết bài toán giao tiếp trình duyệt trong mạng LAN đa phòng:
1. Gắn đầy đủ **CORS headers** (`Access-Control-Allow-Origin: *`, `Access-Control-Allow-Headers: Content-Type, X-Local-Token`) để trang Web Frontend hoặc Portal của Gateway phòng A có thể gọi `fetch` trực tiếp sang IP của Gateway phòng B (cross-origin HTTP).
2. Phục vụ HTML/JS tĩnh từ bộ nhớ chương trình **`PROGMEM`** qua `server.send_P(...)` mà không tốn RAM heap quý giá của ESP32.
3. Mở endpoint `GET /local/ping` không cần PIN để kiểm tra độ trễ và lấy danh bạ Gateway hàng xóm.
4. Bảo vệ `GET /local/status` bằng **Rate Limit 2 tầng** + chốt `403 RESCUE_PIN_NOT_CONFIGURED` + xác thực `X-Local-Token` với `scope_id = "status"`.

```cpp
// ============================================================================
// CỤM 3: HELPER PHẢN HỒI HTTP, CẤU HÌNH CORS ĐA PHÒNG & PHỤC VỤ WEB PORTAL (`PROGMEM`)
// ============================================================================

// Hàm gắn các header CORS vào HTTP response hiện tại trước khi gọi `server.send(...)`:
void LanServer::send_cors_headers() {
    // Cho phép bất kỳ origin nào (Web App Cloud, localhost hoặc Web Portal trên Gateway phòng khác) gọi API LAN trực tiếp tới ESP32 này:
    server.sendHeader("Access-Control-Allow-Origin", "*");
    // Khai báo danh sách phương thức HTTP được phép trong các yêu cầu CORS từ trình duyệt (`GET`, `POST` và preflight `OPTIONS`):
    server.sendHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    // Cho phép trình duyệt đính kèm header tùy biến `X-Local-Token` (chứa token SHA-256) và `Content-Type` trong các lệnh `fetch` cross-origin:
    server.sendHeader("Access-Control-Allow-Headers", "Content-Type, X-Local-Token");
    // Cho phép trình duyệt lưu cache kết quả preflight `OPTIONS` trong 86.400 giây (24 giờ) để giảm bớt một nửa số request thừa gửi lên ESP32:
    server.sendHeader("Access-Control-Max-Age", "86400");
}

// Hàm helper gửi phản hồi JSON chuẩn kèm tự động đính CORS headers cho mọi mã trạng thái HTTP:
void LanServer::send_json(int status_code, const String& json_body) {
    send_cors_headers(); // Gắn đầy đủ CORS headers trước khi gửi thân JSON để trình duyệt luôn đọc được cả response thành công lẫn lỗi 4xx/5xx.
    server.send(status_code, "application/json", json_body); // Gửi mã trạng thái HTTP `status_code`, kiểu MIME `application/json` và chuỗi `json_body` về client.
}

// Hàm helper chuẩn hóa định dạng JSON báo lỗi (`success: false`, `error`, `message`) trả về cho Portal/Frontend:
void LanServer::send_error(int status_code, const String& error_code, const String& message) {
    JsonDocument doc; // Tạo đối tượng `JsonDocument` của ArduinoJson để dựng payload lỗi có cấu trúc JSON nhất quán cho mọi endpoint.
    doc["success"] = false; // Đánh dấu cờ `success = false` thống nhất theo hợp đồng `docs/04-contract.md` để client nhận biết lỗi ngay.
    doc["error"] = error_code; // Ghi mã lỗi máy đọc (như `"RATE_LIMITED"`, `"RESCUE_PIN_NOT_CONFIGURED"`, `"UNAUTHORIZED"`, `"BAD_REQUEST"`).
    doc["message"] = message; // Ghi thông báo tiếng Việt thân thiện để Portal và giao diện Web Frontend hiển thị trực tiếp cho người dùng.

    String body; // Khai báo chuỗi đệm `body` nhận kết quả JSON hoàn chỉnh sau khi tuần tự hóa đối tượng `doc`.
    serializeJson(doc, body); // Chuyển đổi cấu trúc `JsonDocument` thành chuỗi JSON gọn nhẹ `body` phục vụ truyền qua HTTP.
    send_json(status_code, body); // Gửi chuỗi lỗi JSON kèm đầy đủ CORS headers và mã HTTP `status_code` tương ứng về cho trình duyệt.
}

// Hàm xử lý các yêu cầu preflight `OPTIONS` do trình duyệt tự động bắn trước khi gửi `GET`/`POST` có header `X-Local-Token`:
void LanServer::handle_cors_preflight() {
    send_cors_headers(); // Gắn toàn bộ header CORS cho phép `X-Local-Token`, `GET`, `POST` và `Max-Age: 86400`.
    server.send(204); // Trả mã `204 No Content` (không có thân bài) đúng chuẩn HTTP CORS preflight để trình duyệt tiến hành gửi request chính thức ngay sau đó.
}

// Hàm phục vụ trang HTML/JS Web Portal Cứu hộ nhúng sẵn trong Flash tại đường dẫn `/` hoặc `/index.html`:
void LanServer::handle_portal() {
    send_cors_headers(); // Gắn CORS headers phòng trường hợp trang Portal được kiểm tra hoặc truy cập qua proxy/iframe nội bộ.
    server.sendHeader("Content-Type", "text/html; charset=utf-8"); // Chỉ định rõ bảng mã UTF-8 để giao diện hiển thị chuẩn dấu tiếng Việt trên mọi trình duyệt.
    server.sendHeader("Cache-Control", "no-cache, no-store, must-revalidate"); // Cấm trình duyệt cache trang Portal để đảm bảo luôn tải phiên bản HTML/JS khớp với firmware vừa OTA.
    // Gọi `server.send_P` để stream thẳng chuỗi `LOCAL_PORTAL_HTML` từ bộ nhớ Flash (`PROGMEM`) ra socket TCP mà không phải copy toàn bộ sang RAM heap:
    server.send_P(200, "text/html", LOCAL_PORTAL_HTML);
}

// ============================================================================
// CỤM 4: `GET /local/ping` — KIỂM TRA HIỆN DIỆN MỞ & DANH BẠ GATEWAY HÀNG XÓM
// Không yêu cầu `X-Local-Token` để Frontend/Portal đo độ trễ LAN và phát hiện IP các phòng lân cận.
// ============================================================================

// Định nghĩa handler cho `GET /local/ping` trả về trạng thái sống (`ok`), `uptime_ms`, `connectivity_mode` và danh bạ hàng xóm:
void LanServer::handle_ping() {
    JsonDocument doc; // Khởi tạo đối tượng `JsonDocument` để chứa payload JSON phản hồi cho endpoint kiểm tra sống `/local/ping`.
    doc["success"] = true; // Đánh dấu cờ `success = true` xác nhận Gateway đang trực tuyến và phục vụ HTTP nội bộ bình thường.
    doc["status"] = "ok"; // Gắn trường trạng thái `"ok"` theo chuẩn contract để hàm `pingGatewayLAN` bên Frontend nhận diện mạch sống.
    doc["uptime_ms"] = millis(); // Trả về thời gian đã chạy của ESP32 tính bằng mili-giây (`millis()`) để chẩn đoán tình trạng vừa reboot hay ổn định.
    doc["connectivity_mode"] = connectivity_mode; // Cho biết mạch đang chạy ở chế độ `"LAN"` (qua router nhà) hay `"SOFTAP"` (phát Wi-Fi cứu hộ riêng).

    String body; // Khai báo chuỗi đệm `body` để chứa nội dung JSON phản hồi `/local/ping` sau khi tuần tự hóa.
    // Đính kèm danh bạ Gateway hàng xóm từ `PeerGatewayTable` (đã xác thực qua UDP PING HMAC) phục vụ Web Portal đa phòng (nhánh 3):
    if (peer_table_ref != nullptr) {
        // Lấy danh sách các Gateway hàng xóm còn hoạt động (chưa quá TTL hết hạn) tính tại thời điểm `millis()`:
        auto peers = peer_table_ref->get_active_peers(millis());
        JsonArray peers_arr = doc["peers"].to<JsonArray>(); // Tạo mảng JSON `"peers"` trong `doc` để chứa danh sách phòng lân cận phát hiện được qua UDP.
        // Duyệt từng bản ghi `peer` còn sống trong bảng hàng xóm:
        for (const auto& peer : peers) {
            JsonObject p_obj = peers_arr.add<JsonObject>(); // Thêm một đối tượng JSON mới vào mảng `"peers"` cho từng Gateway hàng xóm.
            p_obj["mac"] = peer.mac.c_str(); // Gắn địa chỉ MAC của Gateway hàng xóm để định danh phần cứng duy nhất giữa các phòng.
            p_obj["ip"] = peer.ip.c_str(); // Gắn địa chỉ IP LAN hiện tại của Gateway hàng xóm để Web Portal có thể chuyển tab sang phòng đó.
            p_obj["space_name"] = peer.space_name.c_str(); // Gắn tên phòng (`space_name`) giúp người dùng nhận diện đúng Gateway cần điều khiển.
        }
    }

    serializeJson(doc, body); // Tuần tự hóa toàn bộ `doc` thành chuỗi JSON gọn nhẹ `body` trước khi gửi về client.
    send_json(200, body); // Trả về mã HTTP `200 OK` cùng danh sách Gateway hàng xóm và đầy đủ CORS headers cho trình duyệt.
}

// ============================================================================
// CỤM 5: `GET /local/status` — TRẢ TRẠNG THÁI THIẾT BỊ, TELEMETRY & LUẬT NGOẠI TUYẾN
// Chuỗi bảo vệ 4 lớp: (1) Rate Limit 2 tầng -> (2) Chốt 403 `RESCUE_PIN_NOT_CONFIGURED` ->
// (3) Kiểm tra thiếu `X-Local-Token` -> (4) `TokenVerifier::verify_token(..., "status")`.
// ============================================================================

// Định nghĩa handler cho `GET /local/status` cung cấp toàn bộ telemetry cảm biến, trạng thái relay/servo, hàng đợi E03 và luật E02:
void LanServer::handle_status() {
    uint32_t now = millis(); // Chụp mốc thời gian hiện tại `now` một lần duy nhất để đồng bộ cho cả kiểm tra khóa và ghi nhận lỗi.
    String client_ip = resolve_client_ip(); // Lấy địa chỉ IP thực của client từ TCP socket nhằm áp dụng Rate Limit đúng đối tượng.
    uint32_t remaining_lock_s = 0; // Biến nhận số giây khóa còn lại nếu IP hoặc toàn cục đang bị chặn.
    // Lớp bảo vệ 1: Kiểm tra khóa Rate Limit 2 tầng (khóa toàn cục 15 lần sai hoặc khóa riêng IP 5 lần sai):
    if (is_ip_locked(client_ip, now, remaining_lock_s)) {
        JsonDocument lock_doc; // Tạo JSON lỗi riêng có bổ sung trường `retry_after_seconds` để Portal hiển thị đồng hồ đếm ngược.
        lock_doc["success"] = false; // Đánh dấu yêu cầu thất bại do vượt ngưỡng bảo vệ brute-force.
        lock_doc["error"] = "RATE_LIMITED"; // Mã lỗi chuẩn báo hiệu đang bị giới hạn tốc độ.
        lock_doc["message"] = "Tạm khóa truy cập 60 giây do nhập sai mã PIN quá số lần cho phép."; // Thông báo tiếng Việt giải thích lý do khóa 60s.
        lock_doc["retry_after_seconds"] = remaining_lock_s; // Số giây còn lại trước khi IP/hệ thống được mở khóa tự động.
        String lock_body; // Khai báo chuỗi đệm `lock_body` chứa nội dung JSON phản hồi `429` khi đang bị khóa.
        serializeJson(lock_doc, lock_body); // Serialize `lock_doc` thành chuỗi `lock_body`.
        send_json(429, lock_body); // Trả HTTP `429 Too Many Requests` và thoát handler ngay, không tốn CPU tính SHA-256.
        return; // Kết thúc sớm `handle_status()` ngay sau khi trả về phản hồi bị giới hạn tốc độ `429`.
    }

    // Lớp bảo vệ 2: Lấy `rescue_pin` từ cấu hình System; nếu rỗng -> từ chối bằng `403 RESCUE_PIN_NOT_CONFIGURED` (không có cửa hậu PIN mặc định):
    String current_pin = get_rescue_pin();
    if (current_pin.length() == 0) {
        send_error(403, "RESCUE_PIN_NOT_CONFIGURED", "Gateway chưa được cấu hình mã PIN cứu hộ từ System"); // Trả mã 403 nhắc chủ nhà đồng bộ PIN từ Cloud trước khi dùng cứu hộ LAN.
        return; // Dừng xử lý ngay vì Gateway chưa được thiết lập bí mật xác thực từ System.
    }

    // Lớp bảo vệ 3: Kiểm tra client có gửi kèm header `X-Local-Token` (đã đăng ký thu thập qua `collectHeaders` trong `begin()`) hay không:
    if (!server.hasHeader("X-Local-Token")) {
        send_error(401, "UNAUTHORIZED", "Yêu cầu xác thực mã PIN cứu hộ"); // Trả `401 UNAUTHORIZED` yêu cầu trình duyệt/Portal nhắc người dùng nhập mã PIN 6 số.
        return; // Dừng xử lý ngay khi thiếu header xác thực `X-Local-Token` trên `/local/status`.
    }

    // Lấy giá trị chuỗi 16 ký tự hex từ header `X-Local-Token` do client gửi lên:
    String client_token = server.header("X-Local-Token");
    // Lớp bảo vệ 4: Đối chiếu constant-time `client_token` với `SHA256(current_pin + "status")[0..15]`:
    if (!TokenVerifier::verify_token(client_token, current_pin, "status")) {
        bool just_locked = false; // Cờ nhận biết lần nhập sai này có vừa kích hoạt khóa 60s (tầng IP hoặc tầng toàn cục) hay không.
        uint8_t remaining = record_ip_auth_failure(client_ip, now, just_locked); // Ghi nhận lỗi vào Rate Limit 2 tầng và lấy số lần thử còn lại.
        // Nếu lần sai này vừa chạm ngưỡng 5 lần (per-IP) hoặc 15 lần (global) -> trả ngay `429 RATE_LIMITED`:
        if (just_locked) {
            send_error(429, "RATE_LIMITED", "Đã khóa truy cập 60 giây do nhập sai mã PIN quá số lần cho phép!"); // Báo khóa 60 giây ngay tại lần sai chạm ngưỡng.
            return; // Dừng thực thi `handle_status()` ngay sau khi đã trả về phản hồi khóa `429`.
        }
        // Chưa chạm ngưỡng khóa -> trả `401 UNAUTHORIZED` kèm thông báo số lần thử còn lại (`remaining`):
        send_error(401, "UNAUTHORIZED", "Mã PIN không hợp lệ. Còn lại " + String(remaining) + " lần thử.");
        return; // Dừng thực thi `handle_status()` ngay sau khi trả về mã lỗi `401 UNAUTHORIZED`.
    }

    // Xác thực `X-Local-Token` thành công -> xóa sạch bộ đếm thất bại của `client_ip` và toàn cục:
    clear_ip_auth_failures(client_ip);

    // Khởi tạo đối tượng `JsonDocument` để tổng hợp toàn bộ trạng thái Gateway trả về cho Portal/Frontend:
    JsonDocument doc;
    doc["success"] = true; // Đánh dấu request `GET /local/status` đã xác thực thành công và trả dữ liệu hợp lệ.
    doc["uptime_ms"] = now; // Gắn thời gian hoạt động liên tục của Gateway (tính bằng mili-giây từ lần boot gần nhất).
    doc["connectivity_mode"] = connectivity_mode; // Gắn chế độ kết nối mạng hiện tại `"LAN"` hoặc `"SOFTAP"` để Portal hiển thị badge tương ứng.
    doc["space_name"] = space_name.length() > 0 ? space_name : "Chưa gán phòng"; // Gắn tên phòng đồng bộ từ System (`#78`), mặc định `"Chưa gán phòng"` nếu rỗng.
    JsonArray peers_arr = doc["peers"].to<JsonArray>(); // Tạo mảng JSON `"peers"` trên phản hồi để chứa danh sách các Gateway hàng xóm trong nhà.
    // Nếu có callback `peer_provider` được gắn từ bên ngoài thì gọi callback để điền thêm danh sách peer vào `peers_arr`:
    if (peer_provider) {
        peer_provider(peers_arr); // Gọi callback `std::function` để cho phép module ngoài bổ sung danh sách peer linh hoạt vào mảng JSON.
    }

    // Tích hợp Task E03: Đọc số bản ghi thao tác/telemetry đang nằm chờ đồng bộ trong tệp `/offline_queue.jsonl`:
    size_t pending_queue = (offline_queue_ref != nullptr) ? offline_queue_ref->get_count() : 0;
    doc["queue_pending_count"] = pending_queue; // Gửi số lượng bản ghi pending để Portal hiển thị bộ đếm log đang chờ đồng bộ bù lên Cloud.
    doc["max_queue_size"] = offline_queue::OfflineQueue::MAX_QUEUE_RECORDS; // Gửi ngưỡng dung lượng tối đa của hàng đợi vòng E03 (`MAX_QUEUE_RECORDS`).

    // Tích hợp Task E01: Đọc phiên bản cấu hình phần cứng (`config_version`) và phiên bản bộ luật (`rules_version`) từ `ConfigManager`:
    int cfg_ver = (config_manager_ref != nullptr) ? config_manager_ref->get_config_version() : 0;
    int rules_ver = (config_manager_ref != nullptr) ? config_manager_ref->get_rules_version() : 0;
    doc["config_version"] = cfg_ver; // Trả về số phiên bản cấu hình phần cứng (`config_version`) hiện tại đang nạp trên ESP32.
    doc["rules_version"] = rules_ver; // Trả về số phiên bản bộ luật tự động hóa ngoại tuyến (`rules_version`) hiện đang áp dụng.

    doc["rate_limit_locked"] = false; // Khẳng định phiên hiện tại đã qua cổng xác thực và không ở trạng thái bị khóa Rate Limit.

    // Gắn cờ xác nhận trạng thái cấu hình bảo mật cứu hộ của Gateway (đã có PIN hợp lệ từ System):
    doc["rescue_pin_configured"] = true;

    doc["device_count"] = driver_registry.count(); // Trả về tổng số thiết bị (cảm biến + thiết bị chấp hành) đã đăng ký trong `DriverRegistry`.

    // Đọc danh sách thiết bị phần cứng & trạng thái/telemetry thời gian thực từ `DriverRegistry`:
    JsonArray devices_arr = doc["devices"].to<JsonArray>(); // Khởi tạo mảng JSON `"devices"` chứa thông tin từng thiết bị gắn trên Gateway.
    auto drivers = driver_registry.get_all_drivers(); // Lấy toàn bộ danh sách con trỏ `BaseDriver*` đang được quản lý trong `DriverRegistry`.
    // Duyệt qua từng driver thiết bị để đóng gói metadata và đọc giá trị thực tế trên chân GPIO:
    for (BaseDriver* driver : drivers) {
        JsonObject d_obj = devices_arr.add<JsonObject>(); // Thêm một phần tử thiết bị mới vào mảng `"devices"` cho từng driver đang hoạt động.
        d_obj["id"] = driver->get_device_id(); // Gắn `device_id` (UUID) khớp với Cloud để Frontend/Portal gọi `/local/command` với đúng `scope_id = device_id`.
        d_obj["type"] = driver->get_driver_type(); // Gắn loại driver phần cứng (như `"RELAY_DIGITAL"`, `"SERVO"`, `"DHT22"`, `"MQ2_GAS"`).
        d_obj["pin"] = driver->get_pin(); // Gắn số chân GPIO vật lý trên vi điều khiển ESP32 mà thiết bị đang được đấu nối.
        d_obj["is_actuator"] = driver->is_actuator(); // Phân biệt thiết bị chấp hành (`true`: điều khiển được) với cảm biến (`false`: chỉ đọc).

        JsonObject reported = d_obj["reported"].to<JsonObject>(); // Tạo object con `"reported"` chứa trạng thái hiện tại hoặc giá trị đo của thiết bị.
        // Nếu là thiết bị chấp hành (Relay/Servo/Buzzer) -> gọi `serialize_state` để lấy trạng thái đang giữ (ví dụ `{"power": "ON"}`):
        if (driver->is_actuator()) {
            driver->serialize_state(reported); // Xuất trạng thái nội bộ hiện tại của thiết bị chấp hành (ví dụ Relay ON/OFF) ra JSON `reported`.
        } else if (driver->is_sensor()) {
            // Ngược lại nếu là cảm biến (DHT22/MQ2/PIR/LDR) -> gọi `read_telemetry` để đo/trích giá trị cảm biến mới nhất:
            driver->read_telemetry(reported); // Đọc thông số đo thời gian thực (nhiệt độ, độ ẩm, khí gas, ánh sáng, chuyển động) vào `reported`.
        }
    }

    // Nếu có gắn `PeerGatewayTable`, tiếp tục điền các Gateway hàng xóm còn sống vào mảng `"peers"` của `doc`:
    if (peer_table_ref != nullptr) {
        auto peers = peer_table_ref->get_active_peers(millis()); // Lấy danh sách peer chưa quá hạn TTL tại thời điểm `millis()`.
        JsonArray peers_arr = doc["peers"].to<JsonArray>(); // Truy cập mảng `"peers"` trong `doc` để bổ sung danh sách Gateway hàng xóm.
        // Duyệt từng Gateway hàng xóm và chép 3 trường `mac`, `ip`, `space_name` phục vụ điều hướng đa phòng:
        for (const auto& peer : peers) {
            JsonObject p_obj = peers_arr.add<JsonObject>(); // Tạo một đối tượng peer mới trong mảng `"peers"` cho từng Gateway hàng xóm.
            p_obj["mac"] = peer.mac.c_str(); // Gán chuỗi địa chỉ MAC phần cứng của Gateway hàng xóm để nhận diện duy nhất.
            p_obj["ip"] = peer.ip.c_str(); // Gán chuỗi địa chỉ IP LAN của Gateway hàng xóm để Portal nhảy trực tiếp sang phòng đó.
            p_obj["space_name"] = peer.space_name.c_str(); // Gán tên phòng tương ứng của Gateway hàng xóm hiển thị trên thanh chuyển phòng.
        }
    }

    // Tích hợp Task E02: Đọc danh sách luật tự động hóa ngoại tuyến đang lưu trên Flash (`LittleFS`) để hiển thị trên Portal:
    JsonArray rules_out = doc["active_rules"].to<JsonArray>(); // Tạo mảng JSON `"active_rules"` trong phản hồi `/local/status` cho Web Portal.
    // Chỉ mở tệp khi `RULES_FILE_PATH` thực sự tồn tại trên `LittleFS` để tránh log lỗi mở file không tồn tại:
    if (LittleFS.exists(ConfigManager::RULES_FILE_PATH)) {
        File f = LittleFS.open(ConfigManager::RULES_FILE_PATH, "r"); // Mở tệp chứa các rule ngoại tuyến trên LittleFS ở chế độ chỉ đọc (`"r"`).
        // Kiểm tra mở tệp thành công trước khi đọc và giải mã JSON:
        if (f) {
            JsonDocument rules_doc; // Tạo `JsonDocument` tạm thời trên stack/heap để parse nội dung tệp rules đọc từ Flash.
            DeserializationError err = deserializeJson(rules_doc, f); // Parse luồng dữ liệu JSON trực tiếp từ đối tượng `File f` của LittleFS.
            f.close(); // Đóng tệp ngay sau khi parse xong để giải phóng file descriptor trên hệ thống tệp `LittleFS`.
            // Nếu parse thành công (`!err`) và trường `"rules"` đúng là mảng JSON:
            if (!err && rules_doc["rules"].is<JsonArray>()) {
                // Duyệt từng rule `r` trong mảng nguồn và trích xuất các trường tóm tắt đưa vào `"active_rules"`:
                for (JsonObjectConst r : rules_doc["rules"].as<JsonArrayConst>()) {
                    JsonObject r_obj = rules_out.add<JsonObject>(); // Thêm một bản ghi luật rút gọn mới vào mảng đầu ra `"active_rules"` trả về cho giao diện Portal.
                    r_obj["rule_id"] = r["rule_id"]; // Gắn mã định danh UUID duy nhất của luật tự động hóa ngoại tuyến đang chạy trên ESP32.
                    r_obj["condition_device_id"] = r["condition"]["device_id"]; // Gắn `device_id` của cảm biến đóng vai trò điều kiện kích hoạt cho luật tự động.
                    r_obj["metric"] = r["condition"]["metric"]; // Gắn tên đại lượng đo làm điều kiện kích hoạt (ví dụ `"temperature"`, `"gas"`, `"motion"`).
                    r_obj["operator"] = r["condition"]["operator"]; // Gắn toán tử so sánh điều kiện (`">"`, `"<"`, `">="`, `"=="`, ...) dùng để đánh giá ngưỡng.
                    r_obj["threshold"] = r["condition"]["threshold"]; // Gắn giá trị ngưỡng kích hoạt luật khi giá trị đo từ cảm biến vượt mức cho phép.
                    r_obj["action_device_id"] = r["action"]["device_id"]; // Gắn `device_id` của thiết bị chấp hành sẽ tự động được bật/tắt khi thỏa mãn điều kiện.
                    r_obj["command"] = r["action"]["command"]; // Gắn payload lệnh JSON sẽ thực thi tự động lên thiết bị chấp hành tương ứng khi luật kích hoạt.
                }
            }
        }
    }

    String body; // Khai báo chuỗi đệm `body` để chứa toàn bộ JSON phản hồi hoàn chỉnh của endpoint `GET /local/status`.

    serializeJson(doc, body); // Chuyển đổi toàn bộ `doc` (trạng thái hệ thống, thiết bị, peer, hàng đợi, luật) sang chuỗi JSON `body`.
    send_json(200, body); // Gửi phản hồi HTTP `200 OK` kèm đầy đủ CORS headers về cho Web Portal hoặc Frontend Cloud.
}
```

---

## 4. `lan_server.cpp` — Nhóm 3: Điều khiển phần cứng (`POST /local/command`) & Vòng đời WebServer

Nhóm cuối cùng xử lý luồng nhạy cảm nhất — điều khiển phần cứng trực tiếp qua `POST /local/command` — cùng các hàm vòng đời máy chủ HTTP (`begin()`, `stop()`, `handle_client()`, `handle_not_found()`):
- Trên `POST /local/command`, `scope_id` để băm `X-Local-Token` chính là `device_id` trong JSON body, nên token hợp lệ cho Relay 1 không thể dùng để bật/tắt Relay 2.
- Cả trường hợp gửi sai token lẫn **thiếu header `X-Local-Token`** trên `/local/command` đều bị ghi nhận vào bộ đếm thất bại 2 tầng để chống bỏ qua bước xác thực.
- Sau khi xác thực thành công và xác minh `driver->is_actuator()`, lệnh được chuyển xuống `driver_registry.execute_command(device_id, command)` (ví dụ `RelayDriver` gọi `digitalWrite(gpio_pin, ...)` đổi trạng thái `power: ON/OFF`), ghi log vào `/offline_queue.jsonl` qua `action_logger->log_action(...)` để đồng bộ bù khi có Internet, rồi trả trạng thái `reported` mới nhất về ngay cho giao diện.

```cpp
// ============================================================================
// CỤM 6: `POST /local/command` — XÁC THỰC TOKEN THEO `device_id` & ĐIỀU KHIỂN PHẦN CỨNG
// Chuỗi kiểm tra: Rate Limit 2 tầng (429) -> Parse JSON body (400) -> PIN tồn tại (403) ->
// X-Local-Token theo `device_id` (401/429) -> Driver tồn tại & là Actuator (404/422) -> Thực thi & Log E03 (200/500).
// ============================================================================

// Định nghĩa handler xử lý yêu cầu điều khiển thiết bị chấp hành cục bộ qua HTTP `POST /local/command`:
void LanServer::handle_command() {
    // Bước 0: Kiểm tra Rate Limiting 2 tầng (Per-IP LRU + Global Anti-Spoofing Cap) trước khi xử lý payload nặng:
    uint32_t now = millis(); // Lưu mốc thời gian `now` (tính theo ms) một lần duy nhất để dùng thống nhất xuyên suốt `handle_command()`.
    String client_ip = resolve_client_ip(); // Trích xuất IP thực từ TCP socket (`remoteIP()`) để chống giả mạo header vượt Rate Limit.
    uint32_t remaining_s = 0; // Khởi tạo biến đầu ra nhận số giây còn lại nếu địa chỉ IP này hoặc toàn hệ thống đang bị khóa tạm thời.
    // Nếu `client_ip` hoặc toàn cục đang trong trạng thái khóa tạm thời 60 giây:
    if (is_ip_locked(client_ip, now, remaining_s)) {
        JsonDocument lock_doc; // Dựng đối tượng `JsonDocument` phản hồi lỗi `429` có chứa thời gian đếm ngược `retry_after_seconds` cho UI.
        lock_doc["success"] = false; // Đánh dấu yêu cầu điều khiển bị từ chối vì địa chỉ IP hoặc toàn Gateway đang trong thời gian khóa Rate Limit.
        lock_doc["error"] = "RATE_LIMITED"; // Gán mã lỗi chuẩn `"RATE_LIMITED"` báo hiệu IP hoặc toàn Gateway đang bị khóa tạm thời do brute-force.
        lock_doc["message"] = "Địa chỉ IP này tạm khóa điều khiển 60 giây do nhập sai mã quá 5 lần."; // Ghi thông báo rõ lý do khóa và thời lượng 60 giây cho người dùng.
        lock_doc["retry_after_seconds"] = remaining_s; // Trả về số giây còn lại chính xác để giao diện Portal vô hiệu hóa nút bấm tương ứng.
        String lock_body; // Khai báo chuỗi đệm `lock_body` nhận kết quả JSON lỗi `429` sau khi tuần tự hóa từ `lock_doc`.
        serializeJson(lock_doc, lock_body); // Tuần tự hóa đối tượng `lock_doc` thành chuỗi JSON gọn `lock_body` để gửi về client.
        send_json(429, lock_body); // Gửi ngay phản hồi HTTP `429 Too Many Requests` kèm CORS headers và thoát sớm khỏi hàm.
        return; // Kết thúc hàm `handle_command()` ngay tại đây để không giải mã JSON hay tác động vào chân GPIO phần cứng.
    }

    // Bước 1: Kiểm tra request POST có đính kèm phần thân thô (`"plain"` body trong Arduino `WebServer`) hay không:
    if (!server.hasArg("plain")) {
        send_error(400, "BAD_REQUEST", "Thiếu request body JSON"); // Trả HTTP `400 BAD_REQUEST` nếu client gửi POST rỗng không kèm payload JSON hợp lệ.
        return; // Thoát hàm sớm vì không có dữ liệu JSON body chứa `device_id` và `command` để phân tích và thực thi.
    }

    // Bước 2: Giải mã chuỗi JSON từ thân request (`server.arg("plain")`) thành `JsonDocument`:
    JsonDocument doc; // Khởi tạo đối tượng `JsonDocument` để phân tích cấu trúc lệnh điều khiển JSON gửi lên từ Portal/Frontend.
    DeserializationError err = deserializeJson(doc, server.arg("plain")); // Parse chuỗi JSON thô từ HTTP body; trả về mã lỗi khác `Ok` nếu cú pháp bị hỏng.
    // Nếu chuỗi gửi lên không phải JSON hợp lệ (ví dụ thiếu ngoặc nhọn hoặc sai định dạng JSON):
    if (err) {
        send_error(400, "INVALID_JSON", "Định dạng JSON không hợp lệ"); // Trả HTTP `400 INVALID_JSON` báo lỗi cú pháp JSON cho client sửa lại payload.
        return; // Dừng xử lý ngay khi không thể parse được cấu trúc JSON hợp lệ từ phần thân HTTP request.
    }

    // Kiểm tra sự tồn tại và đúng kiểu dữ liệu của hai trường bắt buộc: `device_id` (chuỗi) và `command` (JSON object):
    if (!doc["device_id"].is<String>() || !doc["command"].is<JsonObjectConst>()) {
        send_error(400, "MISSING_FIELDS", "Yêu cầu có 'device_id' và 'command'"); // Trả HTTP `400 MISSING_FIELDS` nếu thiếu hoặc sai kiểu trường đầu vào bắt buộc.
        return; // Dừng xử lý ngay để tránh đọc giá trị rỗng khi trích xuất `device_id` và `command` ở hai dòng bên dưới.
    }

    String device_id = doc["device_id"].as<String>(); // Trích xuất `device_id` mục tiêu — đồng thời chính là `scope_id` dùng để xác thực `X-Local-Token`.
    JsonObjectConst command = doc["command"].as<JsonObjectConst>(); // Trích xuất object chỉ đọc `command` chứa cặp khóa/giá trị điều khiển (ví dụ `{"power": "ON"}`).

    // Bước 3: Xác thực header `X-Local-Token` bằng mã `rescue_pin` cấp System gắn với phạm vi `device_id`:
    String current_pin = get_rescue_pin(); // Lấy mã PIN cứu hộ hiện hành từ biến cục bộ `LanServer` hoặc fallback qua `ConfigManager`.
    // Nếu Gateway chưa có mã PIN cứu hộ từ System (chuỗi rỗng) -> khóa cứng cổng điều khiển bằng lỗi `403`:
    if (current_pin.length() == 0) {
        send_error(403, "RESCUE_PIN_NOT_CONFIGURED", "Gateway chưa được cấu hình mã PIN cứu hộ từ System"); // Chặn tuyệt đối thao tác phần cứng khi chưa thiết lập PIN System.
        return; // Thoát hàm với mã lỗi `403` để bảo vệ an toàn phần cứng khi Gateway chưa được đồng bộ PIN từ System.
    }

    // Trên endpoint nhạy cảm `/local/command`, ngay cả hành vi gửi thiếu header `X-Local-Token` cũng bị tính vào bộ đếm thất bại:
    if (!server.hasHeader("X-Local-Token")) {
        bool just_locked = false; // Biến cờ theo dõi request thiếu header `X-Local-Token` này có vừa chạm ngưỡng khóa 60s hay không.
        record_ip_auth_failure(client_ip, now, just_locked); // Cộng dồn 1 lần sai cho IP và toàn cục nhằm ngăn hành vi spam request không gửi token.
        // Nếu chạm ngưỡng khóa ngay tại lần thiếu header này -> trả ngay mã `429 RATE_LIMITED`:
        if (just_locked) {
            send_error(429, "RATE_LIMITED", "Đã khóa điều khiển 60 giây do nhập sai token quá số lần cho phép!"); // Báo khóa điều khiển 60 giây khi vừa chạm ngưỡng.
            return; // Dừng xử lý `handle_command()` ngay sau khi trả về phản hồi khóa `429 RATE_LIMITED`.
        }
        send_error(401, "UNAUTHORIZED", "Thiếu header X-Local-Token"); // Trả `401 UNAUTHORIZED` yêu cầu client bắt buộc phải đính kèm header `X-Local-Token`.
        return; // Dừng xử lý `handle_command()` ngay sau khi trả về mã lỗi `401 UNAUTHORIZED`.
    }

    // Đọc chuỗi token 16 ký tự hex từ header `X-Local-Token` và xác thực theo đúng `device_id` đang yêu cầu điều khiển:
    String client_token = server.header("X-Local-Token");
    // Kiểm tra constant-time `client_token` với `SHA256(current_pin + device_id)[0..15]`; ngăn tái sử dụng token của thiết bị khác:
    if (!TokenVerifier::verify_token(client_token, current_pin, device_id)) {
        bool just_locked = false; // Cờ kiểm tra lần sai token này có làm IP hoặc toàn hệ thống bị khóa ngay lập tức hay không.
        uint8_t remaining = record_ip_auth_failure(client_ip, now, just_locked); // Ghi nhận lỗi vào Rate Limit 2 tầng và nhận về số lần thử còn lại.
        // Nếu vừa đạt 5 lần sai (per-IP) hoặc 15 lần sai (global) -> kích hoạt trả về HTTP `429`:
        if (just_locked) {
            send_error(429, "RATE_LIMITED", "Đã khóa điều khiển 60 giây do nhập sai token quá số lần cho phép!"); // Thông báo đã khóa điều khiển trong 60 giây do vượt ngưỡng.
            return; // Dừng xử lý `handle_command()` ngay sau khi kích hoạt khóa Rate Limit `429`.
        }
        // Chưa đạt ngưỡng khóa -> trả `401 UNAUTHORIZED` kèm thông báo số lần thử còn lại của IP:
        send_error(401, "UNAUTHORIZED", "Mã PIN/Token không hợp lệ. Còn lại " + String(remaining) + " lần thử.");
        return; // Dừng xử lý và tuyệt đối không cho phép chuyển lệnh xuống `DriverRegistry`.
    }

    // Xác thực token thành công -> xóa sạch bộ đếm thất bại của `client_ip` và reset khóa toàn cục:
    clear_ip_auth_failures(client_ip);

    // Bước 4: Tra cứu driver phần cứng tương ứng với `device_id` trong `DriverRegistry`:
    BaseDriver* driver = driver_registry.get_driver_by_id(device_id); // Tìm con trỏ `BaseDriver*` đã đăng ký từ `/config.json` theo đúng `device_id`.
    // Nếu `device_id` không tồn tại trên Gateway ESP32 này -> trả lỗi `404 DEVICE_NOT_FOUND`:
    if (!driver) {
        send_error(404, "DEVICE_NOT_FOUND", "Không tìm thấy device_id trên Gateway này"); // Báo không tìm thấy `device_id` trên Gateway đang nhận lệnh.
        return; // Thoát hàm sớm vì không tìm thấy đối tượng driver phần cứng tương ứng trong `DriverRegistry` để điều khiển.
    }

    // Kiểm tra loại thiết bị: cảm biến (DHT22, MQ2, PIR, LDR) chỉ hỗ trợ đọc, tuyệt đối không nhận lệnh điều khiển:
    if (!driver->is_actuator()) {
        send_error(422, "SENSOR_CANNOT_RECEIVE_COMMAND", "Thiết bị là cảm biến, không thể nhận lệnh"); // Trả `422 Unprocessable Entity` khi gửi lệnh nhầm vào thiết bị cảm biến.
        return; // Dừng xử lý ngay vì thiết bị cảm biến không có hành vi chấp hành trên phần cứng GPIO.
    }

    // Bước 5: Thực thi lệnh xuống phần cứng thông qua `DriverRegistry::execute_command(...)`:
    // Ví dụ với `RelayDriver`: duyệt các cặp `key/value` trong `command` (như `power: "ON"`/`"OFF"`), đổi trạng thái `is_on` và gọi `digitalWrite(gpio_pin, ...)` ra chân GPIO thực tế:
    bool success = driver_registry.execute_command(device_id, command);
    // Nếu không có key lệnh nào trong `command` được driver chấp nhận hoặc thực thi thất bại -> trả `500 COMMAND_EXECUTION_FAILED`:
    if (!success) {
        send_error(500, "COMMAND_EXECUTION_FAILED", "Không thể thực thi lệnh xuống phần cứng"); // Báo lỗi thực thi lệnh xuống driver (ví dụ sai tên key hoặc giá trị không hợp lệ).
        return; // Thoát hàm ngay và tuyệt đối không ghi nhận log hành động thất bại vào `OfflineQueue`.
    }

    // Bước 6: Ghi log hành vi điều khiển ngoại tuyến thông qua Logger Hook (tích hợp Task E03):
    // Khi gắn `QueueLanActionLogger` trong `main.cpp`, lời gọi này đẩy bản ghi action vào `/offline_queue.jsonl` để Bulk Sync gửi bù lên Cloud ngay khi có Internet trở lại:
    if (action_logger) {
        action_logger->log_action(device_id, command); // Ghi nhận dấu vết thao tác cứu hộ ngoại tuyến của `device_id` và `command` vào logger hook.
    }

    // Bước 7: Đóng gói JSON phản hồi theo hợp đồng `docs/04-contract.md` Mục 3.5 (trả về `device_id` và trạng thái `reported` mới nhất):
    JsonDocument resp_doc; // Khởi tạo `JsonDocument` để đóng gói JSON phản hồi kết quả thực thi thành công theo chuẩn contract.
    resp_doc["device_id"] = device_id; // Gắn lại `device_id` vừa điều khiển để Frontend/Portal đối chiếu cập nhật đúng thẻ thiết bị.
    JsonObject reported = resp_doc["reported"].to<JsonObject>(); // Tạo object con `"reported"` để chứa trạng thái phần cứng thực tế sau khi đóng/mở.
    driver->serialize_state(reported); // Đọc trạng thái mới nhất trực tiếp từ `driver` (ví dụ `{"power": "ON"}` từ `RelayDriver`) ghi vào `reported`.

    String resp_body; // Khai báo chuỗi đệm `resp_body` nhận kết quả JSON phản hồi thành công sau khi tuần tự hóa.
    serializeJson(resp_doc, resp_body); // Chuyển đổi `resp_doc` thành chuỗi JSON `resp_body` gọn nhẹ để gửi qua HTTP.
    send_json(200, resp_body); // Trả HTTP `200 OK` kèm CORS headers để giao diện Portal/Frontend cập nhật trạng thái nút gạt ngay lập tức.

    // In log ra cổng Serial phục vụ debug phần cứng tại hiện trường (hiển thị `device_id` và chế độ mạng `LAN`/`SOFTAP`):
    Serial.printf("[LanServer] ✅ Điều khiển thành công device '%s' qua %s!\n",
                  device_id.c_str(), connectivity_mode.c_str());
}

// ============================================================================
// CỤM 7: XỬ LÝ ROUTE DỰ PHÒNG (`handle_not_found`) & VÒNG ĐỜI WEBSERVER (`begin`, `stop`, `handle_client`)
// ============================================================================

// Hàm xử lý mọi HTTP request không khớp trực tiếp với các route đã đăng ký trong `begin()`:
void LanServer::handle_not_found() {
    // Nếu trình duyệt gửi preflight `OPTIONS` tới một đường dẫn bất kỳ chưa khai báo riêng -> vẫn trả CORS `204` để không chặn trình duyệt:
    if (server.method() == HTTP_OPTIONS) {
        handle_cors_preflight(); // Đính kèm đầy đủ các header CORS cho phép cross-origin và trả mã `204 No Content`.
        return; // Kết thúc hàm `handle_not_found()` ngay sau khi xử lý xong yêu cầu CORS preflight `OPTIONS`.
    }
    // Hỗ trợ fallback nếu client truy cập `/` hoặc `/index.html` mà đi qua nhánh not-found (hoặc captive portal chuyển hướng):
    if (server.uri() == "/" || server.uri() == "/index.html") {
        handle_portal(); // Phục vụ ngay giao diện HTML Web Portal Cứu hộ từ bộ nhớ Flash `PROGMEM` về trình duyệt.
        return; // Kết thúc hàm ngay sau khi đã truyền trọn nội dung trang HTML Web Portal về trình duyệt.
    }
    // Với mọi đường dẫn không tồn tại khác -> trả lỗi JSON chuẩn `404 NOT_FOUND` kèm CORS headers:
    send_error(404, "NOT_FOUND", "Endpoint không tồn tại trên WebServer LAN");
}

// Hàm khởi động Embedded WebServer trên cổng 80, đăng ký header tùy biến `X-Local-Token` và ánh xạ toàn bộ route REST + Portal:
bool LanServer::begin() {
    // Khai báo mảng tên header tùy biến cần giữ lại; ESP32 `WebServer` mặc định vứt bỏ mọi header lạ nếu không gọi `collectHeaders` trước `begin()`:
    const char* header_keys[] = {"X-Local-Token"};
    // Đăng ký thu thập đúng 1 custom header (`X-Local-Token`) để `server.hasHeader("X-Local-Token")` và `server.header(...)` hoạt động chính xác:
    server.collectHeaders(header_keys, 1);

    // Gán các route `GET` phục vụ giao diện Web Portal Cứu hộ tĩnh nhúng sẵn trong bộ nhớ Flash `PROGMEM`:
    server.on("/", HTTP_GET, [this]() { handle_portal(); }); // Ánh xạ route gốc `GET /` vào `handle_portal()` để mở ngay bảng điều khiển cứu hộ offline.
    server.on("/index.html", HTTP_GET, [this]() { handle_portal(); }); // Ánh xạ route bí danh `GET /index.html` về cùng trang Portal cứu hộ ngoại tuyến.

    // Gán route mở `/local/ping` cho cả `GET` (kiểm tra sống + lấy danh sách peer) và `OPTIONS` (CORS preflight):
    server.on("/local/ping", HTTP_GET, [this]() { handle_ping(); }); // Kết nối route `GET /local/ping` tới `handle_ping()` phục vụ kiểm tra hiện diện LAN.
    server.on("/local/ping", HTTP_OPTIONS, [this]() { handle_cors_preflight(); }); // Kết nối route `OPTIONS /local/ping` tới `handle_cors_preflight()` phục vụ CORS preflight.

    // Gán route `/local/status` cho `GET` (đọc trạng thái có xác thực `X-Local-Token`) và `OPTIONS` (CORS preflight):
    server.on("/local/status", HTTP_GET, [this]() { handle_status(); }); // Kết nối route `GET /local/status` tới `handle_status()` để trả trạng thái có bảo vệ token.
    server.on("/local/status", HTTP_OPTIONS, [this]() { handle_cors_preflight(); }); // Kết nối route `OPTIONS /local/status` tới `handle_cors_preflight()` cho phép `X-Local-Token`.

    // Gán route `/local/command` cho `POST` (điều khiển actuator có xác thực theo `device_id`) và `OPTIONS` (CORS preflight):
    server.on("/local/command", HTTP_POST, [this]() { handle_command(); }); // Kết nối route `POST /local/command` tới `handle_command()` để thực thi lệnh thiết bị.
    server.on("/local/command", HTTP_OPTIONS, [this]() { handle_cors_preflight(); }); // Kết nối route `OPTIONS /local/command` tới `handle_cors_preflight()` cho phép `POST` cross-origin.

    // Đăng ký handler dự phòng cho mọi đường dẫn chưa khai báo (xử lý `OPTIONS` toàn cục và lỗi `404`):
    server.onNotFound([this]() { handle_not_found(); });

    // Bắt đầu lắng nghe kết nối TCP đến trên cổng đã cấu hình (mặc định cổng 80 của `LanServer`):
    server.begin();
    is_started = true; // Đánh dấu trạng thái máy chủ đang chạy (`true`) để `handle_client()` bắt đầu phục vụ trong vòng lặp `loop()`.
    // Ghi log khởi động thành công ra Serial (cố tình che giá trị PIN thành `******` để tránh lộ mã PIN bảo mật qua cổng UART/Serial):
    Serial.printf("[LanServer] ✅ WebServer cứu hộ đã khởi động trên cổng 80 (Chế độ: %s, PIN: ******).\n",
                  connectivity_mode.c_str());
    return true; // Trả về `true` xác nhận `LanServer` đã khởi động thành công và sẵn sàng phục vụ yêu cầu HTTP LAN/SoftAP.
}

// Hàm dừng máy chủ WebServer nội bộ khi chuyển trạng thái hệ thống hoặc tắt chế độ cứu hộ:
void LanServer::stop() {
    // Chỉ gọi `server.stop()` khi máy chủ đang thực sự chạy (`is_started == true`) để tránh thao tác dư thừa:
    if (is_started) {
        server.stop(); // Đóng socket lắng nghe của `WebServer` và giải phóng toàn bộ tài nguyên kết nối đang mở.
        is_started = false; // Đặt lại cờ `is_started = false` để vòng lặp `loop()` ngừng gọi `server.handleClient()`.
        Serial.println("[LanServer] Đã dừng WebServer nội bộ."); // In thông báo xác nhận đã dừng WebServer cứu hộ an toàn ra cổng Serial debug.
    }
}

// Hàm được gọi liên tục trong `loop()` chính của `main.cpp` để xử lý các HTTP request đang chờ trên cổng 80:
void LanServer::handle_client() {
    // Chỉ bơm vòng xử lý HTTP khi WebServer đã được khởi chạy bằng `begin()` (`is_started == true`):
    if (is_started) {
        server.handleClient(); // Tiếp nhận và điều phối một chu kỳ request/response HTTP đang chờ trong hàng đợi TCP của ESP32.
    }
}
```
