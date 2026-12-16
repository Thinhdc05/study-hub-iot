# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — config_manager.cpp

`ConfigManager` (`firmware/src/config/config_manager.cpp`) là bộ não quản lý vòng đời cấu hình động dạng JSON trên **ESP32 Gateway** — cầu nối trung tâm giữa `MqttHandler` (nhận bản tin cấu hình từ Cloud và trả `CONFIG_ACK`), `DriverRegistry` (khởi tạo/giải phóng driver GPIO phần cứng), `RuleEngine` (đồng bộ tập luật tự động cục bộ qua `/rules_offline.json`), `LanServer` (cổng cứu hộ offline dùng `space_name` và `rescue_pin`) và `LanBus` (kênh UDP LAN mã hóa xác thực HMAC-SHA256 dùng khóa 32 byte từ `/lan_key.txt`). Tệp này cài đặt cơ chế **giao dịch ghi Flash nguyên tử (Transactional LittleFS Persistence)** kết hợp ba lớp tệp `.tmp` + `.bak` + `/config_tx.active` để tự động phục hồi toàn vẹn cả cặp `/config.json` lẫn `/rules_offline.json` nếu ESP32 bị mất điện đột ngột giữa chừng (**power-loss rollback**); đồng thời bảo toàn trạng thái đang bật của thiết bị chấp hành khi hot-reload cấu hình (**MT-14**), tách riêng luồng cập nhật chỉ thay đổi luật (`apply_rules_only()`) để không làm nhấp nháy relay, bảo lưu `rescue_pin` & `space_name` qua các lần cập nhật thiết bị lẻ (`#76`, `#78`), và quản lý độc lập khóa `lanKey` 32 byte (`/lan_key.txt`) giúp giao tiếp UDP LAN hoạt động ngay cả khi Gateway khởi động ở chế độ mất mạng.

---

## 1. Constructor & Giao dịch File LittleFS (`stage_file`, `begin_transaction`, `promote_staged_file`, `rollback_transaction_files`, `commit_transaction_files`)

Phần đầu của `config_manager.cpp` (dòng 1–112) khởi tạo các biến thành viên của `ConfigManager` ở trạng thái sạch, sau đó thiết lập toàn bộ tầng giao dịch tệp trên LittleFS bên trong `namespace` ẩn danh (chỉ liên kết nội bộ trong đơn vị biên dịch này). Ý tưởng cốt lõi là biến thao tác cập nhật hai tệp cấu hình (`/config.json` và `/rules_offline.json`) thành một **giao dịch hai pha (Two-Phase Commit)**: mọi dữ liệu mới được ghi ra tệp `.tmp` và đối chiếu kích thước byte thực tế (`staged.size() == length`), kế đến ghi 1 byte cờ bitmask (`MARKER_BASE + flags`) vào `/config_tx.active`, rồi mới đổi tên tệp gốc sang `.bak` và đưa `.tmp` lên thay thế; điểm **commit** thực sự chính là thao tác xóa `/config_tx.active` — nếu mất điện xảy ra trước thời điểm đó, lần khởi động kế tiếp sẽ phát hiện marker hoặc tệp `.bak` mồ côi để khôi phục nguyên trạng cả hai tệp.

```cpp
// ============================================================================
// CỤM 1: INCLUDE HEADER, CONTAINER STL & CONSTRUCTOR CỦA `ConfigManager`
// Móc nối: `main.cpp` khởi tạo `ConfigManager config_manager(driver_registry)` và truyền tham chiếu vào `MqttHandler`.
// ============================================================================
// Nạp header `config_manager.h` khai báo lớp `ConfigManager`, các đường dẫn hằng số trên LittleFS (`/config.json`, `/rules_offline.json`, `/config_tx.active`, `/lan_key.txt`) và `MAX_CONFIG_JSON_SIZE = 16384`.
#include "config_manager.h"
// Nạp `<set>` để dùng `std::set<String> seen_ids` kiểm tra trùng lặp `device_id` trong O(log N) ở hàm `validate_devices()`.
#include <set>
// Nạp `<map>` để dùng `std::map<int, String> seen_pins` phát hiện xung đột chân GPIO và `std::map<String, String> saved_actuator_states` lưu trạng thái actuator khi hot-reload (MT-14).
#include <map>

// Hàm tạo của `ConfigManager`: nhận tham chiếu tới `DriverRegistry` (do `main.cpp` sở hữu) và khởi tạo toàn bộ trạng thái nội bộ về mặc định an toàn.
ConfigManager::ConfigManager(DriverRegistry& registry)
    // Gắn tham chiếu `driver_registry` tới thể hiện `DriverRegistry` duy nhất để đăng ký/xóa/khôi phục các driver phần cứng.
    : driver_registry(registry),
      // Đặt `current_config_version = 0` biểu thị chưa có cấu hình thiết bị nào được nạp (sẽ cập nhật khi `load_config_from_file()` hoặc `apply_config_from_mqtt()` thành công).
      current_config_version(0),
      // Đặt `current_rules_version = 0` biểu thị chưa có phiên bản luật tự động offline nào được áp dụng; `RuleEngine` sẽ đối chiếu giá trị này trong `loop()`.
      current_rules_version(0),
      // Khởi tạo mã PIN cứu hộ `rescue_pin` là chuỗi rỗng (trước khi nhận từ config, `LanServer` sẽ dùng fallback mặc định nếu có).
      rescue_pin(""),
      // Đánh dấu cờ `config_loaded = false` vì tại thời điểm tạo đối tượng, LittleFS chưa được mount và `/config.json` chưa được đọc.
      config_loaded(false),
      // Đánh dấu `littlefs_ready = false` để chặn mọi thao tác ghi Flash nếu `init()` chưa chạy hoặc mount LittleFS thất bại.
      littlefs_ready(false),
      // Đánh dấu `has_lan_key = false` vì khóa 32 byte UDP LAN chưa được nạp từ `/lan_key.txt` hay từ payload MQTT; `get_lan_key()` sẽ trả `nullptr` (tắt bus LAN).
      has_lan_key(false) {
    // Xóa trắng toàn bộ 32 byte của mảng `lan_key` về `0x00` để không tồn tại dữ liệu rác trong RAM trước khi nạp khóa thật.
    memset(lan_key, 0, sizeof(lan_key));
}

// ============================================================
// Helper: Rollback & Commit Transaction Files
// ============================================================

// Mở `namespace` ẩn danh để đóng gói các hằng số bitmask và hàm tiện ích giao dịch tệp nội bộ, tránh lộ ký hiệu ra ngoài `config_manager.cpp`.
namespace {

// ============================================================================
// CỤM 2: BITMASK GIAO DỊCH & CÁC HÀM DỌN DẸP / STAGING TỆP `.tmp`
// Móc nối: Được `init()`, `apply_config_from_mqtt()` và `apply_rules_only()` gọi để đảm bảo ghi tệp an toàn khi cúp điện và giảm hao mòn Flash.
// ============================================================================
// Bit 0 (`1`): đánh dấu giao dịch lần này CÓ thay thế `/config.json` (`true` ở `apply_config_from_mqtt`, `false` ở `apply_rules_only`).
constexpr int REPLACE_CONFIG = 1;
// Bit 1 (`2`): ghi nhận trạng thái trước giao dịch CÓ tồn tại tệp `/config.json` gốc trên LittleFS hay không (phân biệt rollback phục hồi vs xóa tệp mới).
constexpr int HAD_CONFIG = 2;
// Bit 2 (`4`): ghi nhận trạng thái trước giao dịch CÓ tồn tại tệp `/rules_offline.json` gốc hay không.
constexpr int HAD_RULES = 4;
// Ký tự gốc `'A'` (mã ASCII 65): cộng với tổ hợp 3 bit cờ (0..7) để mã hóa thành đúng 1 ký tự ASCII printable `'A'..'H'` trong `/config_tx.active`.
constexpr int MARKER_BASE = 'A';

// Hàm tiện ích xóa an toàn một tệp trên LittleFS nếu nó tồn tại; nếu tệp vốn không có thì coi như thành công (`true`).
bool remove_if_present(const char* path) {
    // Kiểm tra `!LittleFS.exists(path)` trước để tránh lỗi xóa tệp không tồn tại; chỉ gọi `LittleFS.remove(path)` khi tệp đang hiện diện trên Flash.
    return !LittleFS.exists(path) || LittleFS.remove(path);
}

// Dọn sạch mọi tệp tạm `.tmp` còn sót lại sau khi giao dịch bị hủy sớm hoặc sau khi rollback hoàn tất, tránh lãng phí dung lượng phân vùng LittleFS.
void discard_temporary_files() {
    // Xóa tệp tạm `/config.json.tmp` nếu tồn tại trên LittleFS.
    LittleFS.remove((String(ConfigManager::CONFIG_FILE_PATH) + ".tmp").c_str());
    // Xóa tệp tạm `/rules_offline.json.tmp` nếu tồn tại trên LittleFS.
    LittleFS.remove((String(ConfigManager::RULES_FILE_PATH) + ".tmp").c_str());
    // Xóa tệp tạm `/config_tx.active.tmp` nếu quá trình ghi marker từng bị gián đoạn trước bước `rename`.
    LittleFS.remove((String(ConfigManager::TX_MARKER_PATH) + ".tmp").c_str());
}

// Xóa toàn bộ tệp sao lưu `.bak` của cả config lẫn rules sau khi giao dịch đã commit hoặc trước khi bắt đầu giao dịch mới.
bool discard_backups() {
    // Gọi `remove_if_present` cho `/config.json.bak` và lưu kết quả thành công vào `config_ok`.
    const bool config_ok = remove_if_present((String(ConfigManager::CONFIG_FILE_PATH) + ".bak").c_str());
    // Gọi `remove_if_present` cho `/rules_offline.json.bak` và lưu kết quả vào `rules_ok`.
    const bool rules_ok = remove_if_present((String(ConfigManager::RULES_FILE_PATH) + ".bak").c_str());
    // Chỉ trả về `true` khi cả hai tệp `.bak` đều đã sạch sẽ, đảm bảo không có bản backup cũ cản trở bước `rename(..., ".bak")` kế tiếp.
    return config_ok && rules_ok;
}

// Ghi nội dung mới vào tệp tạm `<path>.tmp` và xác minh lại kích thước byte thực tế sau khi đóng tệp (chống ghi thiếu byte do đầy Flash).
bool stage_file(const char* path, const uint8_t* contents, size_t length) {
    // Tạo đường dẫn tệp tạm bằng cách nối hậu tố `".tmp"` vào sau đường dẫn đích `path`.
    const String tmp = String(path) + ".tmp";
    // Mở `<path>.tmp` ở chế độ ghi đè `"w"`; nếu tệp cũ từng sót lại sẽ bị cắt về 0 byte và ghi mới hoàn toàn.
    File file = LittleFS.open(tmp.c_str(), "w");
    // Nếu không mở được tệp tạm để ghi (ví dụ hết file descriptor hoặc Flash lỗi), thoát ngay với `false`.
    if (!file) return false;
    // Ghi chính xác `length` byte từ bộ đệm `contents` vào tệp tạm và kiểm tra số byte trả về phải bằng đúng `length`.
    const bool written = file.write(contents, length) == length;
    // Đóng tệp để ép LittleFS xả bộ đệm xuống Flash; lưu ý `File::close()` trên ESP32 trả `void` nên không tự báo lỗi ghi thiếu khi hết dung lượng.
    file.close();
    // Mở lại `<path>.tmp` ở chế độ chỉ đọc `"r"` để kiểm tra kích thước thực tế đã ghi bền vững trên Flash.
    File staged = LittleFS.open(tmp.c_str(), "r");
    // Chỉ xác nhận thành công khi `write` đủ `length`, mở lại được tệp `staged` và `staged.size() == length` (đối tượng `staged` tự đóng qua destructor khi rời hàm).
    return written && staged && staged.size() == length;
}

// ============================================================================
// CỤM 3: BẮT ĐẦU, NÂNG CẤP, KHÔI PHỤC & XÁC NHẬN GIAO DỊCH (`/config_tx.active` + `.bak`)
// Móc nối: Bảo vệ tính nguyên tử (atomicity) khi cập nhật đồng thời `/config.json` & `/rules_offline.json` hoặc chỉ `/rules_offline.json`.
// ============================================================================
// Mở một giao dịch ghi mới: ghi nhận trạng thái tồn tại ban đầu của các tệp vào `/config_tx.active` trước khi động chạm vào tệp chính.
bool begin_transaction(bool replace_config) {
    // Không cho phép mở giao dịch mới nếu marker `/config_tx.active` đang tồn tại (có giao dịch dở dang) hoặc không dọn sạch được các tệp `.bak` cũ.
    if (LittleFS.exists(ConfigManager::TX_MARKER_PATH) || !discard_backups()) {
        // Trả về `false` để caller biết chưa an toàn khi hoán đổi tệp.
        return false;
    }
    // Mã hóa 1 byte `marker` gồm ký tự gốc `'A'` cộng 3 bit cờ: có thay config không, trước đó có `/config.json` không, và trước đó có `/rules_offline.json` không.
    const uint8_t marker = MARKER_BASE +
        (replace_config ? REPLACE_CONFIG : 0) +
        (LittleFS.exists(ConfigManager::CONFIG_FILE_PATH) ? HAD_CONFIG : 0) +
        (LittleFS.exists(ConfigManager::RULES_FILE_PATH) ? HAD_RULES : 0);
    // Tạo đường dẫn tạm `/config_tx.active.tmp` để áp dụng kỹ thuật stage-then-rename cho chính tệp marker (tránh marker rỗng 0 byte nếu cúp điện).
    const String tmp = String(ConfigManager::TX_MARKER_PATH) + ".tmp";
    // Ghi 1 byte `marker` vào `/config_tx.active.tmp`, kiểm tra đủ 1 byte rồi đổi tên nguyên tử sang `/config_tx.active`.
    return stage_file(ConfigManager::TX_MARKER_PATH, &marker, 1) &&
        LittleFS.rename(tmp.c_str(), ConfigManager::TX_MARKER_PATH);
}

// Hoán đổi tệp đang chạy sang `.bak` và đưa tệp mới từ `.tmp` lên vị trí chính thức `path`.
bool promote_staged_file(const char* path) {
    // Tạo đường dẫn sao lưu `<path>.bak` để giữ lại bản cũ phòng khi cần rollback.
    const String backup = String(path) + ".bak";
    // Tạo đường dẫn tệp tạm `<path>.tmp` chứa nội dung mới đã được kiểm tra kích thước ở `stage_file()`.
    const String tmp = String(path) + ".tmp";
    // Nếu tệp gốc `path` đang tồn tại thì đổi tên sang `<path>.bak` trước, sau đó đổi tên `<path>.tmp` thành `path`.
    return (!LittleFS.exists(path) || LittleFS.rename(path, backup.c_str())) &&
        LittleFS.rename(tmp.c_str(), path);
}

// Phục hồi một tệp đơn lẻ (`path`) về trạng thái trước khi giao dịch bắt đầu dựa vào tệp `.bak` và các bit cờ trong marker.
bool restore_file(const char* path, bool had_original, bool legacy_marker) {
    // Xác định đường dẫn bản sao lưu `<path>.bak`.
    const String backup = String(path) + ".bak";
    // Trường hợp chuẩn: nếu bản `.bak` tồn tại, dùng `LittleFS.rename` đưa ngay bản cũ trở lại vị trí `path` (ghi đè bản lỗi nếu có).
    if (LittleFS.exists(backup.c_str())) {
        // Trả về kết quả của thao tác đổi tên `.bak` -> `path`.
        return LittleFS.rename(backup.c_str(), path);
    }
    // Tương thích ngược: nếu marker do firmware cũ tạo (`legacy_marker == true`), không có bit cờ `had_original` nên giữ nguyên hiện trạng nếu thiếu `.bak`.
    if (legacy_marker) return true;
    // Nếu trước giao dịch vốn đã có tệp gốc (`had_original == true`) mà không có `.bak` (cúp điện trước lúc rename sang `.bak`), xác nhận tệp gốc vẫn còn; ngược lại xóa tệp mới vừa tạo dở.
    return had_original ? LittleFS.exists(path) : remove_if_present(path);
}

// Thực thi khôi phục giao dịch chưa hoàn tất dựa trên `/config_tx.active` (chạy khi boot trong `init()` hoặc khi swap/register thất bại).
bool rollback_transaction_files() {
    // Mở tệp marker `/config_tx.active` ở chế độ đọc để lấy lại bitmask trạng thái trước giao dịch.
    File marker = LittleFS.open(ConfigManager::TX_MARKER_PATH, "r");
    // Nếu tệp marker tồn tại trên Flash nhưng không thể mở để đọc, báo lỗi không thể rollback an toàn.
    if (!marker && LittleFS.exists(ConfigManager::TX_MARKER_PATH)) return false;
    // Đọc 1 byte từ marker rồi trừ `MARKER_BASE` ('A') để tách ra giá trị cờ `0..7`; nếu không mở được marker (case legacy chỉ còn `.bak`), đặt `flags = -1`.
    const int flags = marker ? marker.read() - MARKER_BASE : -1;
    // Đóng handle `marker` ngay sau khi đọc xong 1 byte trước khi xóa tệp marker ở cuối hàm.
    if (marker) marker.close();

    // Firmware cũ dùng marker "1" và chỉ tạo marker sau khi di chuyển file gốc.
    // Nhận diện marker đời cũ nếu `flags < 0` (ví dụ ký tự `'1'` mã 49 trừ `'A'` mã 65 ra số âm) hoặc vượt quá tổ hợp tối đa `7` (`REPLACE_CONFIG | HAD_CONFIG | HAD_RULES`).
    const bool legacy_marker = flags < 0 || flags > (REPLACE_CONFIG | HAD_CONFIG | HAD_RULES);
    // Chỉ khôi phục `/config.json` khi đây là marker cũ HOẶC giao dịch hiện tại có bật cờ `REPLACE_CONFIG` (tránh động chạm `/config.json` khi `apply_rules_only()` rollback).
    const bool config_ok = (!legacy_marker && !(flags & REPLACE_CONFIG)) ||
        restore_file(ConfigManager::CONFIG_FILE_PATH, flags & HAD_CONFIG, legacy_marker);
    // Luôn gọi `restore_file` cho `/rules_offline.json` vì mọi giao dịch (`apply_config_from_mqtt` lẫn `apply_rules_only`) đều có cập nhật tệp rules.
    const bool rules_ok = restore_file(ConfigManager::RULES_FILE_PATH, flags & HAD_RULES, legacy_marker);
    // Chỉ khi khôi phục thành công cả `config_ok`, `rules_ok` VÀ xóa được `/config_tx.active` thì giao dịch rollback mới hoàn tất.
    if (!config_ok || !rules_ok || !remove_if_present(ConfigManager::TX_MARKER_PATH)) {
        // In log cảnh báo ra Serial nếu quá trình phục hồi gặp trục trặc phần cứng/Flash để ngăn firmware nạp cấu hình nửa vời.
        Serial.println("[ConfigManager] ❌ Khôi phục giao dịch chưa hoàn tất.");
        // Trả về `false` báo hiệu rollback chưa hoàn tất.
        return false;
    }
    // Sau khi đã khôi phục xong và gỡ marker, dọn sạch mọi tệp `.tmp` dư thừa để giải phóng dung lượng LittleFS.
    discard_temporary_files();
    // Trả về `true` xác nhận hệ thống tệp đã quay về trạng thái nhất quán trước giao dịch.
    return true;
}

// Kiểm tra trường hợp sót lại từ firmware cũ: tệp chính bị thiếu nhưng bản `.bak` lại tồn tại dù có thể không còn marker.
bool legacy_backup_needs_restore(const char* path) {
    // Trả về `true` khi tệp gốc `path` vắng mặt nhưng bản sao lưu `<path>.bak` vẫn hiện diện trên LittleFS.
    return !LittleFS.exists(path) && LittleFS.exists((String(path) + ".bak").c_str());
}

// Chốt giao dịch thành công (commit): xóa marker `/config_tx.active` trước, rồi mới dọn các bản sao lưu `.bak`.
bool commit_transaction_files() {
    // Xóa marker là điểm commit. Backup còn lại sau bước này chỉ cần được dọn.
    // Nếu không xóa được `/config_tx.active`, giao dịch chưa được xem là commit (lần sau vẫn sẽ rollback về `.bak`).
    if (!LittleFS.remove(ConfigManager::TX_MARKER_PATH)) return false;
    // Khi marker đã biến mất, các tệp chính đã hợp lệ nên gọi `discard_backups()` để xóa `.bak` giải phóng Flash.
    discard_backups();
    // Trả về `true` xác nhận giao dịch đã commit hoàn toàn.
    return true;
}

// Đóng `namespace` ẩn danh chứa toàn bộ các hàm hỗ trợ giao dịch tệp trên LittleFS.
} // namespace
```

---

## 2. Khởi tạo LittleFS, Phục hồi Transaction & Nạp cấu hình khi Boot — `init()`

Hàm `ConfigManager::init()` (dòng 114–163) được `main.cpp` gọi đúng 1 lần trong `setup()`. Nó thực hiện 4 bước phòng thủ liên tiếp trước khi hệ thống IoT đi vào vận hành: (1) mount LittleFS an toàn (`begin(false)` trước để không bao giờ vô tình xóa sạch `/offline_queue.jsonl` và `/config.json`, chỉ `begin(true)` format lần đầu khi phân vùng hoàn toàn mới); (2) kiểm tra dấu vết giao dịch dang dở (`/config_tx.active` hoặc `.bak` mồ côi do mất điện) để rollback đồng bộ cả cặp config và rules; (3) nạp khóa 32 byte `/lan_key.txt` **trước** `/config.json` để bus UDP LAN hoạt động ngay lập tức khi khởi động offline; và (4) nạp lại `/config.json` khôi phục toàn bộ thiết bị vào `DriverRegistry`.

```cpp
// ============================================================
// 1. Khởi tạo LittleFS & nạp config đã lưu
// ============================================================

// ============================================================================
// CỤM 4: HÀM `ConfigManager::init()` — MOUNT LITTLEFS, PHỤC HỒI SAU MẤT ĐIỆN & NẠP CONFIG/LANKEY
// Móc nối: Gọi 1 lần trong `setup()` của `main.cpp`, chạy trước `rule_engine.sync_rules_version()` và `lan_server.set_rescue_pin()`.
// ============================================================================
// Khởi tạo hệ thống tệp LittleFS, xử lý phục hồi giao dịch dở dang (nếu có), nạp khóa LAN và nạp lại `/config.json` từ lần chạy trước.
bool ConfigManager::init() {
    // Thử mount bình thường trước (không format để bảo vệ dữ liệu offline queue và config đã có)
    // Gọi `LittleFS.begin(false)` (tham số `formatOnFail = false`) để mount phân vùng Flash hiện hữu mà không mạo hiểm xóa dữ liệu người dùng.
    if (!LittleFS.begin(false)) {
        // Cảnh báo qua Serial rằng phân vùng LittleFS chưa được định dạng (thường gặp khi chip ESP32 mới xuất xưởng hoặc vừa flash phân vùng mới).
        Serial.println("[ConfigManager] ⚠ LittleFS chưa được format (phân vùng mới / chip mới). Đang tự động format lần đầu...");
        // Nếu mount thất bại do phân vùng chưa được định dạng, tự động format lần đầu
        // Thử lại với `LittleFS.begin(true)` để tự động format phân vùng LittleFS lần đầu tiên.
        if (!LittleFS.begin(true)) {
            // Nếu format vẫn thất bại -> lỗi phần cứng Flash nghiêm trọng; in thông báo FATAL để kỹ thuật viên kiểm tra.
            Serial.println("[ConfigManager] FATAL: Không thể format và mount LittleFS! Cần kiểm tra phần cứng Flash.");
            // Giữ `littlefs_ready = false` để mọi lệnh ghi config/lanKey về sau tự động từ chối an toàn.
            littlefs_ready = false;
            // Trả về `false` báo hiệu `setup()` biết phân vùng lưu trữ không khả dụng.
            return false;
        }
        // Xác nhận quá trình format phân vùng LittleFS lần đầu đã hoàn tất thành công.
        Serial.println("[ConfigManager] ✅ Format LittleFS lần đầu thành công!");
    }
    
    // Ghi log xác nhận hệ thống tệp LittleFS đã mount thành công và sẵn sàng đọc/ghi.
    Serial.println("[ConfigManager] LittleFS mount thành công.");
    // Bật cờ `littlefs_ready = true` cho phép các hàm cấu hình và lưu khóa truy cập Flash.
    littlefs_ready = true;

    // Kiểm tra xem lần chạy trước có bị cúp điện giữa lúc cập nhật file hay không: còn marker `/config_tx.active` hoặc thiếu file gốc nhưng còn `.bak`.
    if (LittleFS.exists(TX_MARKER_PATH) || legacy_backup_needs_restore(CONFIG_FILE_PATH) ||
        legacy_backup_needs_restore(RULES_FILE_PATH)) {
        // Thông báo phát hiện giao dịch chưa hoàn tất và tiến hành khôi phục đồng bộ cả cặp `/config.json` & `/rules_offline.json`.
        Serial.println("[ConfigManager] ⚠ Phát hiện Transaction chưa hoàn tất từ lần chạy trước! Phục hồi đồng bộ cả cặp config & rules...");
        // Gọi `rollback_transaction_files()` để hoàn nguyên dữ liệu cũ; nếu rollback thất bại thì không thể tin cậy hệ thống tệp.
        if (!rollback_transaction_files()) {
            // Đánh dấu `littlefs_ready = false` để tránh đọc/ghi đè lên trạng thái Flash đang hỏng.
            littlefs_ready = false;
            // Trả về `false` ngừng quá trình khởi tạo `ConfigManager`.
            return false;
        }
    // Ngược lại, nếu không có giao dịch dở dang (tất cả bình thường hoặc cúp điện xảy ra sau bước xóa marker commit):
    } else {
        // Dọn dẹp các tệp `.bak` còn sót lại (ví dụ cúp điện ngay sau khi xóa marker trong `commit_transaction_files()`).
        discard_backups();
        // Dọn dẹp mọi tệp `.tmp` mồ côi nếu giao dịch trước bị hủy trước khi tạo marker.
        discard_temporary_files();
    }

    // [B08 V4] Nạp lanKey trước config → boot offline vẫn gửi/nhận UDP LAN được
    // Đọc `/lan_key.txt` ngay lập tức để giải mã 32 byte khóa HMAC-SHA256 trước cả khi kiểm tra `/config.json`.
    load_lan_key_from_file();

    // Thử nạp config đã lưu từ lần chạy trước (phục hồi sau mất điện)
    // Kiểm tra sự tồn tại của tệp `/config.json` đã lưu trên phân vùng LittleFS.
    if (LittleFS.exists(CONFIG_FILE_PATH)) {
        // Thông báo đang tiến hành nạp lại cấu hình cũ từ Flash.
        Serial.println("[ConfigManager] Phát hiện config.json đã lưu, đang nạp lại...");
        // Gọi `load_config_from_file()` để parse JSON, validate toàn bộ thiết bị và đăng ký driver vào `DriverRegistry`.
        if (load_config_from_file()) {
            // In phiên bản config đã khôi phục cùng tổng số driver thiết bị đang hoạt động trong `DriverRegistry`.
            Serial.printf("[ConfigManager] Khôi phục thành công config v%d (%d thiết bị).\n",
                          current_config_version, (int)driver_registry.count());
        // Nếu tệp `/config.json` cũ bị hỏng JSON hoặc lỗi validation/GPIO:
        } else {
            // Ghi log cảnh báo và tiếp tục khởi động để ESP32 kết nối WiFi/MQTT nhận cấu hình mới từ Cloud thay thế.
            Serial.println("[ConfigManager] Cảnh báo: Đọc config.json cũ thất bại, chờ config mới từ Cloud.");
        }
    // Trường hợp thiết bị mới tinh (hoặc chưa từng nhận cấu hình từ Cloud):
    } else {
        // Thông báo chưa có `/config.json`; Gateway sẽ đợi `MqttHandler` nhận payload từ topic `config`.
        Serial.println("[ConfigManager] Chưa có config.json, chờ Cloud gửi config qua MQTT.");
    }

    // Trả về `true` báo hiệu LittleFS đã sẵn sàng (kể cả khi chưa có `/config.json`, thiết bị vẫn sẵn sàng nhận config mới qua MQTT).
    return true;
}
```

---

## 3. Nhận & Áp dụng Config mới từ MQTT (Transactional & Atomic + Hot-Reload MT-14) — `apply_config_from_mqtt()`

Hàm `ConfigManager::apply_config_from_mqtt()` (dòng 165–360) là phương thức trung tâm được `MqttHandler::on_message()` gọi mỗi khi có bản tin từ topic `v1/controllers/{mac}/config`. Khi hàm trả về `true`, `MqttHandler` lập tức gọi `build_config_ack_json()` và gửi lên topic `status`. Luồng xử lý bên trong gồm các lớp bảo vệ chặt chẽ:
- **Trích xuất `lanKey` trước so sánh version**: đảm bảo khóa UDP LAN luôn được cập nhật dù bản tin chỉ đổi rules hay gửi lại version cũ.
- **Nhận diện Reset / Re-claim**: `new_config_version == 1` hoặc `controllerId` đổi sẽ ép nạp lại toàn bộ thay vì bỏ qua theo kiểm tra `>`.
- **Tách nhánh `apply_rules_only()`**: nếu chỉ `rulesVersion` tăng mà `configVersion` không đổi, cập nhật riêng `/rules_offline.json` mà không đụng tới `DriverRegistry` (relay/actuator không bị reset hay nhấp nháy).
- **Bảo toàn `space_name` (`#76`, `#78`)**: nếu bản tin cập nhật thiết bị từ Cloud không kèm trường `space_name` nhưng không phải đổi controller, tự động ghép lại `space_name` đang lưu vào JSON trước khi ghi `/config.json`.
- **Giao dịch nguyên tử 2 tệp + Hot-reload `MT-14`**: chụp trạng thái hiện tại của toàn bộ actuator qua `serialize_state()` trước `driver_registry.clear_all()`, nạp driver mới, kiểm tra khớp số lượng và commit; nếu lỗi thì rollback cả 2 tệp và khôi phục cấu hình cũ; nếu thành công thì khôi phục trạng thái đang ON/mức hiện tại cho các actuator không bị xóa qua `execute_command()`.

```cpp
// ============================================================
// 2. Nhận config mới từ MQTT và áp dụng — TRANSACTIONAL & ATOMIC
// ============================================================

// ============================================================================
// CỤM 5: `apply_config_from_mqtt()` — KIỂM TRA TIỀN ĐIỀU KIỆN, PARSE JSON, TÁCH `lanKey`, RESET & NHÁNH RULES-ONLY
// Móc nối: Được `MqttHandler` gọi khi nhận message ở `topic_config`; nếu trả `true`, `MqttHandler` sẽ phát `CONFIG_ACK`.
// ============================================================================
// Tiếp nhận payload JSON cấu hình mới từ MQTT, thẩm định, ghi giao dịch an toàn xuống Flash và nạp lại `DriverRegistry`.
bool ConfigManager::apply_config_from_mqtt(const char* payload, unsigned int length) {
    // Từ chối ngay nếu LittleFS chưa sẵn sàng (chưa mount hoặc vừa gặp lỗi I/O nghiêm trọng ở `init()`).
    if (!littlefs_ready) {
        // Ghi log báo lỗi LittleFS chưa sẵn sàng để kỹ thuật viên theo dõi qua Serial.
        Serial.println("[ConfigManager] Lỗi: LittleFS chưa sẵn sàng, bỏ qua config.");
        // Trả về `false` để `MqttHandler` không phát nhầm `CONFIG_ACK`.
        return false;
    }

    // Nếu phát hiện vẫn còn marker giao dịch dở dang từ trước, buộc phải rollback sạch sẽ trước khi mở giao dịch mới; nếu rollback lỗi thì hủy ngay.
    if (LittleFS.exists(TX_MARKER_PATH) && !rollback_transaction_files()) {
        // Trả về `false` nhằm bảo vệ dữ liệu hiện có trên Flash khỏi bị ghi đè chồng chéo.
        return false;
    }

    // Kiểm tra độ dài payload phải lớn hơn 0 và không vượt trần `MAX_CONFIG_JSON_SIZE` (16384 byte = 16 KiB) để tránh tràn RAM ESP32.
    if (length == 0 || length > MAX_CONFIG_JSON_SIZE) {
        // In log kích thước payload bất hợp lệ kèm giới hạn tối đa cho phép.
        Serial.printf("[ConfigManager] Lỗi: Kích thước payload không hợp lệ (%u bytes, max %u).\n",
                      length, (unsigned int)MAX_CONFIG_JSON_SIZE);
        // Bỏ qua payload quá khổ hoặc rỗng.
        return false;
    }

    // Parse JSON
    // Khai báo `JsonDocument` trên vùng nhớ động để giải mã chuỗi JSON payload nhận từ MQTT.
    JsonDocument doc;
    // Giải mã `payload` với độ dài chính xác `length` byte (an toàn với buffer không có null-terminator từ thư viện PubSubClient).
    DeserializationError err = deserializeJson(doc, payload, length);
    // Nếu chuỗi JSON sai cú pháp hoặc không đủ bộ nhớ parse:
    if (err) {
        // Ghi log mã lỗi cụ thể từ `ArduinoJson` (ví dụ `InvalidInput`, `NoMemory`).
        Serial.printf("[ConfigManager] Lỗi parse JSON: %s\n", err.c_str());
        // Từ chối áp dụng và giữ nguyên cấu hình đang chạy.
        return false;
    }

    // ---- Validate config_version / configVersion ----
    // Khởi tạo biến phiên bản config mới với giá trị không hợp lệ `-1`.
    int new_config_version = -1;
    // Hỗ trợ chuẩn `camelCase` (`configVersion`) theo quy ước thống nhất mới của Backend/Firmware.
    if (doc["configVersion"].is<int>()) {
        // Đọc số nguyên từ trường `configVersion`.
        new_config_version = doc["configVersion"].as<int>();
    // Hỗ trợ tương thích ngược `snake_case` (`config_version`) theo hợp đồng cũ.
    } else if (doc["config_version"].is<int>()) {
        // Đọc số nguyên từ trường `config_version`.
        new_config_version = doc["config_version"].as<int>();
    }

    // Phiên bản cấu hình hợp lệ bắt buộc phải lớn hơn `0`; mọi payload thiếu trường hoặc version <= 0 đều bị loại bỏ.
    if (new_config_version <= 0) {
        // In thông báo thiếu trường phiên bản cấu hình hợp lệ.
        Serial.println("[ConfigManager] Lỗi: Thiếu trường 'configVersion' (hoặc 'config_version') hợp lệ > 0.");
        // Trả về `false` không áp dụng payload lỗi.
        return false;
    }

    // [B08 V4] lanKey xử lý riêng, TRƯỚC so sánh version: message chỉ đổi rules hoặc gửi lại cùng version vẫn mang khóa
    // Cập nhật khóa bảo mật UDP LAN 32 byte vào RAM và `/lan_key.txt` ngay tại đây, độc lập với việc `configVersion` có tăng hay không.
    update_lan_key(doc.as<JsonObjectConst>());

    // Parse controllerId nếu có
    // Khởi tạo chuỗi `incoming_controller_id` rỗng để nhận định danh Gateway mà Cloud gán trong payload.
    String incoming_controller_id = "";
    // Ưu tiên đọc khóa `camelCase` `"controllerId"` nếu có kiểu chuỗi hợp lệ.
    if (doc["controllerId"].is<const char*>()) {
        // Gán giá trị `"controllerId"` vào `incoming_controller_id`.
        incoming_controller_id = doc["controllerId"].as<const char*>();
    // Dự phòng đọc khóa `snake_case` `"controller_id"` nếu payload dùng định dạng cũ.
    } else if (doc["controller_id"].is<const char*>()) {
        // Gán giá trị `"controller_id"` vào `incoming_controller_id`.
        incoming_controller_id = doc["controller_id"].as<const char*>();
    }

    // Nhận diện Controller Reset / Re-claim:
    // Nếu new_config_version == 1 hoặc controllerId thay đổi (do unclaim/recreate trên Cloud)
    // -> Bắt buộc nạp lại toàn bộ cấu hình, bỏ qua so sánh version.
    // Xác định `controller_changed` khi cả ID mới và ID cũ đều có giá trị và khác nhau (tránh nhầm khi mới boot chưa có ID cũ).
    bool controller_changed = (incoming_controller_id.length() > 0 &&
                               current_controller_id.length() > 0 &&
                               incoming_controller_id != current_controller_id);
    // Cờ `is_reset` bật khi Cloud phát lại từ version 1 (reset/re-claim) hoặc khi controller bị gán sang `controllerId` mới.
    bool is_reset = (new_config_version == 1) || controller_changed;

    // [E02] Rules có version riêng: Backend (B07) chỉ tăng rulesVersion khi rule đổi, config_version có thể
    // giữ nguyên → vẫn phải nhận rules mới. Config thiếu hẳn trường "rules" → GIỮ rules đang có (không xoá).
    // Kiểm tra payload lần này có mang mảng `"rules"` hay không (nếu không có nghĩa là gói tin chỉ sửa thiết bị).
    bool has_rules_field = doc["rules"].is<JsonArrayConst>();
    // Đọc phiên bản luật `rulesVersion` / `rules_version` từ payload (trả về `0` nếu không có).
    int incoming_rules_version = read_rules_version(doc.as<JsonObjectConst>());
    // Config được coi là mới nếu chưa từng nạp config, hoặc là lệnh reset/re-claim, hoặc `new_config_version > current_config_version`.
    bool config_newer = !config_loaded || is_reset || new_config_version > current_config_version;
    // Rules được coi là mới nếu payload có trường `"rules"` VÀ (`is_reset` hoặc `incoming_rules_version > current_rules_version`).
    bool rules_newer = has_rules_field && (is_reset || incoming_rules_version > current_rules_version);

    // Nếu đây là trường hợp ép nạp lại do Reset / Re-claim trên một Gateway vốn đang chạy config cũ:
    if (is_reset && config_loaded) {
        // Ghi log thông báo rõ lý do ép nạp lại cấu hình bất chấp version cũ trước đó.
        Serial.printf("[ConfigManager] 🔄 Phát hiện Controller Reset / Re-claim (v%d). Ép nạp lại cấu hình mới!\n",
                      new_config_version);
    }

    // Nếu cả `configVersion` lẫn `rulesVersion` đều không mới hơn phiên bản đang chạy (ví dụ MQTT retained/duplicate delivery):
    if (!config_newer && !rules_newer) {
        // Ghi log bỏ qua bản tin cũ/trùng để tránh ghi Flash và reset driver vô ích.
        Serial.printf("[ConfigManager] Bỏ qua: config_version %d <= %d và rulesVersion %d <= %d.\n",
                      new_config_version, current_config_version, incoming_rules_version, current_rules_version);
        // Trả về `false` (lưu ý `lanKey` ở trên vẫn đã được kiểm tra/cập nhật xong nếu có thay đổi).
        return false;
    }

    // Nếu phần thiết bị (`configVersion`) không đổi mà chỉ có `rulesVersion` tăng lên:
    if (!config_newer) {
        // Chỉ rules đổi → không đụng tới driver (tránh reset trạng thái relay)
        // Rẽ sang `apply_rules_only()` để chỉ cập nhật `/rules_offline.json`, giữ nguyên toàn bộ `DriverRegistry` đang chạy.
        return apply_rules_only(doc["rules"].as<JsonArrayConst>(), incoming_rules_version);
    }

    // ============================================================================
    // CỤM 6: THẨM ĐỊNH THIẾT BỊ, CHUẨN BỊ PAYLOAD ĐỒNG BỘ (`rules` + `space_name`) & GIAO DỊCH HAI TỆP
    // Móc nối: Gọi `validate_devices()`, bảo lưu `space_name` (#76/#78), và dùng `stage_file`/`begin_transaction`/`promote_staged_file`.
    // ============================================================================
    // In log bắt đầu quy trình thẩm định trước khi ghi cấu hình thiết bị mới xuống Flash.
    Serial.printf("[ConfigManager] Nhận config mới v%d (hiện tại: v%d). Đang validate...\n",
                  new_config_version, current_config_version);

    // ---- Validate danh sách thiết bị trước khi áp dụng ----
    // Trích xuất mảng `devices` từ JSON cấu hình (có thể null nếu Gateway chưa được gắn thiết bị nào).
    JsonArray devices = doc["devices"];
    // Biến lưu số lượng thiết bị kỳ vọng sẽ đăng ký thành công vào `DriverRegistry`.
    int expected_count = 0;
    // Nếu mảng `devices` hiện diện trong payload JSON:
    if (!devices.isNull()) {
        // Lưu tổng số phần tử trong `devices` để lát nữa đối chiếu với số lượng driver đăng ký thành công.
        expected_count = devices.size();
        // Chạy bộ kiểm định `validate_devices()` kiểm tra toàn bộ ID, driver, GPIO pin, mode và xung đột chân trước khi đụng vào phần cứng hay Flash.
        int validation_errors = validate_devices(devices);
        // Nếu có bất kỳ thiết bị nào lỗi (`validation_errors > 0`):
        if (validation_errors > 0) {
            // Từ chối toàn bộ cấu hình (nguyên tắc Atomic Config) để không làm hỏng hệ thống đang chạy ổn định.
            Serial.printf("[ConfigManager] ❌ Config bị từ chối: %d thiết bị không hợp lệ. Giữ nguyên config cũ.\n",
                          validation_errors);
            // Trả về `false`, chưa ghi bất kỳ tệp nào xuống LittleFS.
            return false;
        }
    }

    // ---- Chuẩn bị rules payload để lưu ----
    // Mặc định giữ nguyên `current_rules_version` nếu bản tin config lần này không kèm mảng `"rules"`.
    int new_rules_version = current_rules_version;
    // Chuỗi chứa toàn bộ nội dung JSON sẽ ghi vào `/rules_offline.json`.
    String rules_str;
    // Nếu payload mới có trường `"rules"`:
    if (has_rules_field) {
        // Cập nhật `new_rules_version` bằng phiên bản luật đi kèm trong bản tin.
        new_rules_version = incoming_rules_version;
        // Tạo chuỗi JSON chuẩn hóa `{ "rulesVersion": ..., "rules": [...] }` để lưu vào `/rules_offline.json`.
        rules_str = build_rules_file_json(doc["rules"].as<JsonArrayConst>(), new_rules_version);
    // Ngược lại, nếu payload chỉ cập nhật danh sách thiết bị (ví dụ từ dịch vụ thiết bị B05) mà bỏ qua `"rules"`:
    } else {
        // Config chỉ có devices (VD B05 sửa device) → ghi lại nguyên rules_offline.json hiện có
        // Đọc lại nội dung `/rules_offline.json` đang có trên Flash (hoặc fallback rỗng với `current_rules_version`) để đưa vào cùng giao dịch.
        rules_str = read_current_rules_file();
        // Ghi log thông báo giữ nguyên tập luật offline hiện tại.
        Serial.println("[ConfigManager] Config không kèm 'rules' → giữ nguyên rules_offline.json hiện có.");
    }

    // Khai báo chuỗi `merged_config` phòng trường hợp cần bổ sung lại `space_name` vào JSON trước khi ghi ra `/config.json`.
    String merged_config;
    // Bảo lưu `space_name` (#76, #78): nếu payload mới không gửi trường `space_name`, cùng một controller (`!controller_changed`) và RAM đang giữ `space_name` không rỗng:
    if (!doc["space_name"].is<const char*>() && !controller_changed && !space_name.isEmpty()) {
        // Chèn lại `space_name` hiện có vào `doc` để sau khi ESP32 reboot vẫn khôi phục được tên phòng cho `LanServer` và beacon `PING`.
        doc["space_name"] = space_name;
        // Đo kích thước JSON chính xác sau khi chèn thêm trường `space_name`.
        const size_t merged_size = measureJson(doc);
        // Kiểm tra `doc` không bị tràn bộ đệm nội bộ, kích thước sau ghép không vượt `16384` byte và `serializeJson` ghi khớp hoàn toàn số byte đo được.
        if (doc.overflowed() || merged_size > MAX_CONFIG_JSON_SIZE ||
            serializeJson(doc, merged_config) != merged_size) return false;
        // Trỏ `payload` sang chuỗi `merged_config` đã bảo lưu `space_name` để ghi xuống `/config.json.tmp`.
        payload = merged_config.c_str();
        // Cập nhật `length` tương ứng với độ dài chuỗi `merged_config`.
        length = merged_config.length();
    }
    // Pha chuẩn bị (Staging): ghi `/config.json.tmp`, ghi `/rules_offline.json.tmp`, rồi tạo marker `/config_tx.active` với cờ `replace_config = true`.
    if (!stage_file(CONFIG_FILE_PATH, reinterpret_cast<const uint8_t*>(payload), length) ||
        !stage_file(RULES_FILE_PATH, reinterpret_cast<const uint8_t*>(rules_str.c_str()), rules_str.length()) ||
        !begin_transaction(true)) {
        // Nếu bất kỳ bước nào thất bại (ví dụ đầy Flash), xóa ngay các tệp `.tmp` vừa tạo để giữ nguyên tệp gốc.
        discard_temporary_files();
        // In thông báo lỗi không thể chuẩn bị giao dịch.
        Serial.println("[ConfigManager] ❌ Không thể chuẩn bị file tạm hoặc marker cho giao dịch.");
        // Trả về `false`, chưa làm thay đổi cấu hình đang chạy.
        return false;
    }

    // Pha hoán đổi (Promote): lần lượt chuyển bản cũ sang `.bak` và đưa `.tmp` lên thay thế cho cả `/config.json` lẫn `/rules_offline.json`.
    if (!promote_staged_file(CONFIG_FILE_PATH) || !promote_staged_file(RULES_FILE_PATH)) {
        // Nếu đổi tên một trong hai tệp thất bại, lập tức gọi `rollback_transaction_files()` khôi phục đồng bộ CẢ 2 tệp từ `.bak`.
        Serial.println("[ConfigManager] ❌ Swap file mới thất bại! Rollback CẢ 2 file từ backup .bak.");
        // Hoàn nguyên hệ thống tệp về trạng thái trước giao dịch và xóa marker/tmp.
        rollback_transaction_files();
        // Trả về `false` báo áp dụng thất bại.
        return false;
    }

    // ============================================================================
    // CỤM 7: HOT-RELOAD DRIVER AN TOÀN (`MT-14`), COMMIT GIAO DỊCH & CẬP NHẬT TRẠNG THÁI RAM
    // Móc nối: Chụp/khôi phục trạng thái actuator qua `DriverRegistry::get_actuators()` & `execute_command()`, cập nhật `space_name`/`rescue_pin` cho `LanServer` & `main.cpp`.
    // ============================================================================
    // ---- MT-14: Chụp trạng thái hiện tại của các thiết bị chấp hành trước khi clear_all() ----
    // Tạo bảng ánh xạ `device_id -> JSON trạng thái` để ghi nhớ trạng thái đang ON/mức hiện tại của các relay, servo, buzzer trước khi hủy driver cũ.
    std::map<String, String> saved_actuator_states;
    // Duyệt qua toàn bộ danh sách thiết bị chấp hành đang hoạt động trong `DriverRegistry`.
    for (BaseDriver* act : driver_registry.get_actuators()) {
        // Bỏ qua an toàn nếu con trỏ driver bị null.
        if (!act) continue;
        // Tạo tài liệu JSON tạm để chứa trạng thái hiện tại của actuator (ví dụ `{"state":"ON"}` hoặc góc `{"angle":90}`).
        JsonDocument state_doc;
        // Khởi tạo đối tượng JSON gốc bên trong `state_doc`.
        JsonObject state_obj = state_doc.to<JsonObject>();
        // Yêu cầu driver tự tuần tự hóa trạng thái phần cứng hiện tại của nó vào `state_obj`.
        act->serialize_state(state_obj);
        // Chuỗi đệm chứa JSON trạng thái đã serialize.
        String state_str;
        // Chuyển `state_obj` thành chuỗi JSON gọn nhẹ.
        serializeJson(state_obj, state_str);
        // Lưu cặp `(device_id, state_str)` vào `saved_actuator_states` để khôi phục sau khi đăng ký lại driver mới.
        saved_actuator_states[act->get_device_id()] = state_str;
    }

    // ---- Áp dụng driver vào phần cứng ----
    // Giải phóng toàn bộ các đối tượng driver cũ khỏi `DriverRegistry` (giải phóng `unique_ptr` và bảng ánh xạ ID/Pin).
    driver_registry.clear_all();
    // Biến đếm số thiết bị đăng ký thành công từ cấu hình mới.
    int registered_count = 0;
    // Nếu danh sách `devices` không null, tiến hành khởi tạo và đăng ký từng driver vào `DriverRegistry`.
    if (!devices.isNull()) {
        // Gọi `apply_devices()` trả về số thiết bị đăng ký thành công thực tế.
        registered_count = apply_devices(devices);
    }

    // ---- Nếu đăng ký driver thất bại: Rollback đồng bộ CẢ 2 FILE và khôi phục driver cũ ----
    // Kiểm tra: tổng số driver đăng ký được phải khớp `expected_count` VÀ bước xóa marker commit (`commit_transaction_files()`) phải thành công.
    if (registered_count != expected_count || !commit_transaction_files()) {
        // Ghi log báo lỗi đăng ký phần cứng hoặc không commit được giao dịch.
        Serial.println("[ConfigManager] ❌ Đăng ký driver hoặc commit thất bại. Khôi phục config và rules.");
        // Phục hồi đồng bộ cả `/config.json` lẫn `/rules_offline.json` về bản `.bak` trước giao dịch.
        const bool recovered = rollback_transaction_files();

        // Nạp lại cấu hình cũ đang chạy
        // Nếu khôi phục tệp thành công và `/config.json` cũ tồn tại trên LittleFS:
        if (recovered && LittleFS.exists(CONFIG_FILE_PATH)) {
            // Đọc lại `/config.json` cũ và đăng ký lại toàn bộ driver cũ vào `DriverRegistry`.
            load_config_from_file();
        // Trường hợp hiếm: không có `/config.json` trước đó (lần nhận config đầu tiên bị lỗi) hoặc rollback gặp sự cố:
        } else {
            // Xóa sạch mọi driver đang đăng ký dở dang để phần cứng không rơi vào trạng thái nửa vời.
            driver_registry.clear_all();
            // Đánh dấu chưa có cấu hình hợp lệ nào được nạp.
            config_loaded = false;
        }
        // Trả về `false` để `MqttHandler` không gửi `CONFIG_ACK` thành công.
        return false;
    }

    // ---- MT-14: Khôi phục trạng thái đang ON cho các thiết bị chấp hành không bị xóa ----
    // Duyệt qua toàn bộ các trạng thái actuator đã chụp trước lúc `clear_all()`.
    for (auto const& [dev_id, state_str] : saved_actuator_states) {
        // Tra cứu xem thiết bị có mã `dev_id` còn tồn tại trong cấu hình mới hay không.
        BaseDriver* restored_drv = driver_registry.get_driver_by_id(dev_id);
        // Chỉ khôi phục nếu thiết bị vẫn tồn tại sau hot-reload VÀ vẫn là thiết bị chấp hành (`is_actuator()`).
        if (restored_drv && restored_drv->is_actuator()) {
            // Tạo `JsonDocument` tạm để giải mã lại chuỗi trạng thái đã lưu.
            JsonDocument state_doc;
            // Nếu parse lại JSON trạng thái thành công (`DeserializationError::Ok` tương đương `false`):
            if (!deserializeJson(state_doc, state_str)) {
                // Gửi lại chính trạng thái cũ xuống `DriverRegistry::execute_command()` để relay/servo/buzzer trở lại đúng trạng thái trước khi reload.
                driver_registry.execute_command(dev_id, state_doc.as<JsonObjectConst>());
            }
        }
    }

    // Cập nhật phiên bản config đang chạy trong RAM bằng `new_config_version` vừa commit.
    current_config_version = new_config_version;
    // Cập nhật phiên bản rules trong RAM (ở vòng `loop()` kế tiếp, `main.cpp` sẽ truyền giá trị này vào `rule_engine.sync_rules_version()`).
    current_rules_version = new_rules_version;
    // Cập nhật `space_name` trong RAM (mặc định chuỗi rỗng `""` nếu không có); `main.cpp` sẽ đồng bộ sang `LanServer` và beacon `PING`.
    space_name = doc["space_name"] | "";
    // Đọc `rescue_pin` nếu Cloud gửi dưới dạng chuỗi JSON (ví dụ `"1234"`).
    if (doc["rescue_pin"].is<const char*>()) {
        // Lưu mã PIN cứu hộ dạng chuỗi vào biến thành viên `rescue_pin`.
        rescue_pin = doc["rescue_pin"].as<const char*>();
    // Dự phòng nếu Cloud gửi `rescue_pin` dưới dạng số nguyên (ví dụ `1234`), chuyển sang `String` để không mất mã PIN.
    } else if (doc["rescue_pin"].is<int>()) {
        // Ép kiểu `int` thành `String` lưu vào `rescue_pin`.
        rescue_pin = String(doc["rescue_pin"].as<int>());
    }
    // Nếu bản tin có mang `controllerId` / `controller_id` hợp lệ thì cập nhật `current_controller_id` (lưu ý không xóa về rỗng nếu gói tin lược bỏ trường này).
    if (incoming_controller_id.length() > 0) {
        // Ghi nhận ID định danh Gateway hiện tại cho `LanBus` và `AlertQueue`.
        current_controller_id = incoming_controller_id;
    }
    // Đánh dấu hệ thống đã có cấu hình hợp lệ được nạp thành công.
    config_loaded = true;

    // In tổng kết cấu hình config/rules version và số lượng thiết bị đăng ký thành công lên Serial Monitor.
    Serial.printf("[ConfigManager] ✅ Config v%d & Rules v%d áp dụng thành công: %d/%d thiết bị.\n",
                  current_config_version, current_rules_version, registered_count, expected_count);
    // Trả về `true` để `MqttHandler` phát bản tin `CONFIG_ACK` về Cloud.
    return true;
}
```

---

## 4. Sinh gói tin xác nhận `CONFIG_ACK` & Nạp lại từ Flash sau Reboot — `build_config_ack_json()` & `load_config_from_file()`

Hai hàm này (dòng 362–457) phục vụ hai đầu vòng đời cấu hình:
1. `build_config_ack_json()` tạo chuỗi JSON xác nhận `CONFIG_ACK` theo `docs/mqtt-topic.md` Mục 3.4.3 để `MqttHandler` gửi lên topic `v1/controllers/{mac}/status` ngay sau khi `apply_config_from_mqtt()` trả về `true`. Để tương thích chéo giữa các dịch vụ Backend, gói tin xuất cả cặp tên trường `camelCase` (`appliedConfigVersion`, `appliedRulesVersion`) lẫn `snake_case` (`applied_config_version`, `applied_rules_version`) kèm mốc thời gian `millis()`.
2. `load_config_from_file()` chạy trong `init()` khi Gateway khởi động lại sau mất điện: đọc `/config.json`, kiểm tra lại tính hợp lệ bằng `validate_devices()` trước khi nạp vào `DriverRegistry`, và khôi phục đầy đủ `current_config_version`, `current_rules_version` (ưu tiên đọc từ `/rules_offline.json` vì có thể đã được cập nhật riêng qua `apply_rules_only()`), `space_name`, `rescue_pin` và `current_controller_id`.

```cpp
// ============================================================
// 3. Sinh payload CONFIG_ACK — mqtt-topic.md Mục 3.4.3
// ============================================================

// ============================================================================
// CỤM 8: HÀM `build_config_ack_json()` — ĐÓNG GÓI PHẢN HỒI XÁC NHẬN CẤU HÌNH CHO CLOUD
// Móc nối: `MqttHandler::on_message()` gọi hàm này ngay khi `apply_config_from_mqtt()` trả `true` rồi truyền vào `publish_status()`.
// ============================================================================
// Tạo chuỗi JSON `CONFIG_ACK` chứa phiên bản config và rules thực tế vừa áp dụng thành công trên ESP32.
String ConfigManager::build_config_ack_json() const {
    // Khai báo `JsonDocument` để lắp ghép các trường của gói tin phản hồi trạng thái cấu hình.
    JsonDocument doc;
    // Gán loại sự kiện `"CONFIG_ACK"` để Backend nhận diện gói tin xác nhận nạp cấu hình thành công.
    doc["event"] = "CONFIG_ACK";
    // Gán trạng thái `"SUCCESS"` báo hiệu toàn bộ bước validate, lưu Flash và đăng ký driver đều thành công.
    doc["status"] = "SUCCESS";
    // Ghi phiên bản cấu hình hiện hành theo chuẩn `camelCase` (`appliedConfigVersion`).
    doc["appliedConfigVersion"] = current_config_version;
    // Ghi song song phiên bản cấu hình theo chuẩn `snake_case` (`applied_config_version`) để tương thích các consumer cũ.
    doc["applied_config_version"] = current_config_version;
    // Ghi phiên bản luật offline hiện hành theo chuẩn `camelCase` (`appliedRulesVersion`).
    doc["appliedRulesVersion"] = current_rules_version;
    // Ghi song song phiên bản luật offline theo chuẩn `snake_case` (`applied_rules_version`).
    doc["applied_rules_version"] = current_rules_version;
    // Đính kèm dấu thời gian tương đối `millis()` kể từ lúc Gateway khởi động.
    doc["timestamp"] = millis();

    // Chuỗi kết quả đầu ra.
    String output;
    // Tuần tự hóa `doc` thành chuỗi JSON gọn trên 1 dòng.
    serializeJson(doc, output);
    // Trả về chuỗi JSON `CONFIG_ACK` cho `MqttHandler` gửi lên Broker.
    return output;
}

// ============================================================
// 4. Đọc config.json từ LittleFS (khôi phục sau reboot)
// ============================================================

// ============================================================================
// CỤM 9: HÀM `load_config_from_file()` — KHÔI PHỤC CẤU HÌNH TỪ `/config.json` KHI BOOT HOẶC KHI ROLLBACK
// Móc nối: Được `init()` gọi khi khởi động lại và được `apply_config_from_mqtt()` gọi khi cần nạp lại config cũ sau rollback.
// ============================================================================
// Đọc `/config.json` từ LittleFS, kiểm tra hợp lệ và đăng ký lại toàn bộ driver phần cứng cùng metadata (`space_name`, `rescue_pin`, `controller_id`).
bool ConfigManager::load_config_from_file() {
    // Mở tệp `/config.json` ở chế độ chỉ đọc `"r"`.
    File file = LittleFS.open(CONFIG_FILE_PATH, "r");
    // Nếu không mở được tệp (lỗi VFS hoặc tệp không tồn tại), ghi log và trả về `false`.
    if (!file) {
        // In thông báo không thể mở `/config.json`.
        Serial.println("[ConfigManager] Không thể mở config.json để đọc.");
        // Thoát sớm vì không có tệp để nạp.
        return false;
    }

    // Lấy kích thước tệp thực tế trên LittleFS để phát hiện tệp rỗng 0 byte hoặc tệp phình quá giới hạn bộ nhớ.
    size_t file_size = file.size();
    // Kiểm tra kích thước phải nằm trong đoạn `(0, MAX_CONFIG_JSON_SIZE]` (tối đa 16384 byte).
    if (file_size == 0 || file_size > MAX_CONFIG_JSON_SIZE) {
        // In log cảnh báo kích thước tệp bất thường.
        Serial.printf("[ConfigManager] File config.json có kích thước bất thường (%u bytes).\n",
                      (unsigned int)file_size);
        // Đóng handle tệp trước khi thoát để tránh rò rỉ file descriptor trên LittleFS.
        file.close();
        // Trả về `false` không nạp tệp hỏng.
        return false;
    }

    // Đọc toàn bộ nội dung văn bản JSON của `/config.json` vào RAM.
    String content = file.readString();
    // Đóng tệp ngay sau khi đọc xong nhằm giải phóng tài nguyên LittleFS.
    file.close();

    // Khai báo `JsonDocument` để giải mã nội dung cấu hình vừa đọc từ Flash.
    JsonDocument doc;
    // Parse chuỗi JSON từ `content`.
    DeserializationError err = deserializeJson(doc, content);
    // Nếu `/config.json` bị hỏng cấu trúc JSON (ví dụ bị sửa tay hoặc lỗi Flash):
    if (err) {
        // In chi tiết lỗi parse JSON lên Serial Monitor.
        Serial.printf("[ConfigManager] Lỗi parse config.json từ LittleFS: %s\n", err.c_str());
        // Trả về `false` để chờ Cloud cấp lại cấu hình mới.
        return false;
    }

    // Trích xuất mảng `devices` từ `doc` để tiến hành kiểm định trước khi chạm vào `DriverRegistry`.
    JsonArray devices = doc["devices"];
    // Lưu số lượng thiết bị kỳ vọng đăng ký thành công.
    int expected_count = 0;
    // Nếu mảng `devices` tồn tại trong tệp `/config.json`:
    if (!devices.isNull()) {
        // Ghi nhận tổng số phần tử thiết bị trong mảng.
        expected_count = devices.size();
        // Chạy `validate_devices()` phòng trường hợp tệp cũ từ phiên bản firmware khác chứa cấu hình chân GPIO không hợp lệ.
        int val_errors = validate_devices(devices);
        // Nếu phát hiện bất kỳ lỗi validation nào:
        if (val_errors > 0) {
            // In log từ chối nạp tệp cấu hình lỗi.
            Serial.printf("[ConfigManager] Lỗi: config.json đã lưu chứa %d lỗi validation. Không nạp!\n", val_errors);
            // Xóa sạch mọi driver đang có (đảm bảo trạng thái sạch nếu hàm này được gọi sau một rollback).
            driver_registry.clear_all();
            // Đánh dấu chưa nạp cấu hình thành công.
            config_loaded = false;
            // Trả về `false`.
            return false;
        }
    }

    // Clear registry trước khi nạp lại
    // Xóa toàn bộ driver cũ trong `DriverRegistry` trước khi đăng ký lại từ đầu theo tệp `/config.json`.
    driver_registry.clear_all();

    // Đếm số thiết bị đăng ký thành công thực tế.
    int registered_count = 0;
    // Nếu có mảng `devices`, gọi `apply_devices()` khởi tạo từng driver phần cứng tương ứng.
    if (!devices.isNull()) {
        // Thực hiện đăng ký vào `DriverRegistry` và nhận lại số lượng thành công.
        registered_count = apply_devices(devices);
    }

    // Nếu số lượng đăng ký thành công không khớp `expected_count` (có thiết bị đăng ký thất bại ở tầng driver):
    if (registered_count != expected_count) {
        // In log tỷ lệ thiết bị đăng ký lỗi và hủy bỏ toàn bộ.
        Serial.printf("[ConfigManager] Lỗi: Chỉ đăng ký được %d/%d thiết bị từ config.json cũ. Hủy nạp.\n",
                      registered_count, expected_count);
        // Xóa sạch các driver đã đăng ký dở dang để bảo toàn tính nguyên tử.
        driver_registry.clear_all();
        // Đặt `config_loaded = false`.
        config_loaded = false;
        // Trả về `false`.
        return false;
    }

    // Khôi phục `current_config_version` (ưu tiên `configVersion`, dự phòng `config_version`, mặc định `0`).
    current_config_version = doc["configVersion"] | (doc["config_version"] | 0);
    // Khôi phục `current_rules_version` bằng cách đọc từ `/rules_offline.json` (vì rules có thể đã nâng cấp riêng qua `apply_rules_only()`), fallback về version trong `config.json`.
    current_rules_version  = load_rules_version_from_file(read_rules_version(doc.as<JsonObjectConst>()));
    // Khôi phục `space_name` (#76/#78) để `LanServer` và beacon UDP LAN hiển thị đúng tên phòng ngay khi boot offline.
    space_name = doc["space_name"] | "";
    // Khôi phục `rescue_pin` từ kiểu chuỗi nếu Cloud lưu dạng chuỗi.
    if (doc["rescue_pin"].is<const char*>()) {
        // Gán chuỗi `rescue_pin` đã lưu.
        rescue_pin = doc["rescue_pin"].as<const char*>();
    // Hỗ trợ tương thích nếu `rescue_pin` trong JSON lưu ở dạng số nguyên.
    } else if (doc["rescue_pin"].is<int>()) {
        // Chuyển số nguyên thành `String`.
        rescue_pin = String(doc["rescue_pin"].as<int>());
    // Nếu tệp `/config.json` không có trường `rescue_pin`:
    } else {
        // Đặt lại `rescue_pin` về rỗng (tránh giữ sót mã PIN của cấu hình trước khi gọi từ rollback).
        rescue_pin = "";
    }
    // Khôi phục `current_controller_id` theo chuẩn `camelCase` hoặc `snake_case`.
    if (doc["controllerId"].is<const char*>()) {
        // Gán `controllerId` vào `current_controller_id`.
        current_controller_id = doc["controllerId"].as<const char*>();
    } else if (doc["controller_id"].is<const char*>()) {
        // Gán `controller_id` vào `current_controller_id`.
        current_controller_id = doc["controller_id"].as<const char*>();
    }
    // Đánh dấu đã nạp cấu hình hoàn chỉnh từ Flash thành công.
    config_loaded = true;

    // Trả về `true` báo hiệu Gateway sẵn sàng hoạt động tự động với cấu hình vừa khôi phục.
    return true;
}
```

---

## 5. Quản lý Rules Offline tách Version & Cập nhật không Reset Relay — `read_rules_version()`, `build_rules_file_json()`, `read_current_rules_file()`, `load_rules_version_from_file()`, `apply_rules_only()`

Nhóm hàm `4b` (`[E02]`, dòng 459–524) giải quyết bài toán tách rời vòng đời giữa **thiết bị phần cứng** (`/config.json`) và **luật tự động cục bộ** (`/rules_offline.json`). Khi người dùng chỉ sửa/thêm luật tự động trên Cloud, Backend chỉ tăng `rulesVersion` mà giữ nguyên `configVersion`. Nhờ nhánh `apply_rules_only()`, `ConfigManager` mở giao dịch với cờ `begin_transaction(false)` (không bật bit `REPLACE_CONFIG`), chỉ stage và hoán đổi nguyên tử duy nhất tệp `/rules_offline.json`, rồi cập nhật `current_rules_version` trong RAM. Ở vòng lặp chính, `main.cpp` gọi `rule_engine.sync_rules_version(config_manager.get_rules_version())` khiến `RuleEngine` tự đọc lại `/rules_offline.json`, hoàn toàn không đụng tới `DriverRegistry::clear_all()` nên **relay/actuator đang bật tuyệt đối không bị ngắt hay nhấp nháy**.

```cpp
// ============================================================
// 4b. [E02] Rules offline — version riêng, ghi file riêng
// ============================================================

// ============================================================================
// CỤM 10: CÁC HÀM HELPER ĐỌC/ĐÓNG GÓI RULES & HÀM `apply_rules_only()` (KHÔNG RESET DRIVER)
// Móc nối: `apply_config_from_mqtt()` rẽ vào `apply_rules_only()` khi `!config_newer && rules_newer`; `RuleEngine::sync_rules_version()` theo dõi `current_rules_version` để tự nạp `/rules_offline.json`.
// ============================================================================
// Đọc số phiên bản rules từ một `JsonObjectConst` bất kỳ (payload MQTT hoặc nội dung tệp JSON).
int ConfigManager::read_rules_version(JsonObjectConst doc) {
    // camelCase theo quyết định nhóm 23/09; vẫn đọc snake_case của file/config cũ
    // Ưu tiên trường `rulesVersion` nếu tồn tại ở kiểu số nguyên.
    if (doc["rulesVersion"].is<int>()) return doc["rulesVersion"].as<int>();
    // Dự phòng đọc `rules_version` (snake_case), trả về `0` nếu cả hai trường đều vắng mặt.
    return doc["rules_version"] | 0;
}

// Đóng gói mảng `rules` và `rules_version` thành chuỗi JSON chuẩn cho tệp `/rules_offline.json`.
String ConfigManager::build_rules_file_json(JsonArrayConst rules, int rules_version) {
    // Tạo `JsonDocument` đại diện cho cấu trúc tệp `/rules_offline.json`.
    JsonDocument rules_doc;
    // Ghi trường `"rulesVersion"` để `load_rules_version_from_file()` và `RuleEngine` đọc lại khi cần.
    rules_doc["rulesVersion"] = rules_version;
    // Tạo mảng JSON `"rules"` bên trong `rules_doc`.
    JsonArray rules_arr = rules_doc["rules"].to<JsonArray>();
    // Nếu mảng `rules` đầu vào khác null, sao chép từng đối tượng luật vào `rules_arr`.
    if (!rules.isNull()) {
        // Duyệt từng phần tử `JsonObjectConst` trong `rules` và chép vào mảng đích.
        for (JsonObjectConst r : rules) {
            // Thêm bản sao luật `r` vào `rules_arr`.
            rules_arr.add(r);
        }
    }
    // Chuỗi đầu ra chứa nội dung tệp `/rules_offline.json`.
    String out;
    // Tuần tự hóa `rules_doc` thành chuỗi JSON một dòng.
    serializeJson(rules_doc, out);
    // Trả về chuỗi JSON hoàn chỉnh sẵn sàng ghi vào `.tmp`.
    return out;
}

// Đọc nguyên văn nội dung tệp `/rules_offline.json` đang có trên LittleFS (dùng khi gói tin config mới không mang trường `"rules"`).
String ConfigManager::read_current_rules_file() const {
    // Chuẩn bị chuỗi dự phòng gồm mảng rỗng cùng `current_rules_version` phòng trường hợp chưa có tệp `/rules_offline.json` trên Flash.
    String fallback = build_rules_file_json(JsonArrayConst(), current_rules_version);
    // Mở tệp `/rules_offline.json` ở chế độ chỉ đọc `"r"`.
    File file = LittleFS.open(RULES_FILE_PATH, "r");
    // Nếu tệp chưa tồn tại hoặc không mở được, trả về chuỗi dự phòng `fallback`.
    if (!file) return fallback;
    // Đọc kích thước tệp để bảo đảm không đọc tệp rỗng hoặc quá giới hạn `MAX_CONFIG_JSON_SIZE` (16 KiB).
    size_t size = file.size();
    // Chỉ đọc nội dung khi kích thước hợp lệ `(0, 16384]`; ngược lại tạo chuỗi rỗng để rơi về `fallback`.
    String content = (size > 0 && size <= MAX_CONFIG_JSON_SIZE) ? file.readString() : String();
    // Đóng tệp ngay sau khi đọc.
    file.close();
    // Trả về nội dung tệp hiện tại nếu đọc được, hoặc `fallback` nếu tệp rỗng/lỗi.
    return content.length() > 0 ? content : fallback;
}

// Đọc `rulesVersion` từ `/rules_offline.json` trên LittleFS; dùng `fallback_version` nếu tệp chưa tồn tại hoặc lỗi JSON.
int ConfigManager::load_rules_version_from_file(int fallback_version) const {
    // Mở `/rules_offline.json` ở chế độ chỉ đọc `"r"`.
    File file = LittleFS.open(RULES_FILE_PATH, "r");
    // Nếu không có tệp `/rules_offline.json` (ví dụ mới migrate từ bản cũ chỉ có `config.json`), dùng `fallback_version`.
    if (!file) return fallback_version;
    // Tạo `JsonDocument` để parse trực tiếp từ luồng `File`.
    JsonDocument doc;
    // Giải mã JSON trực tiếp từ stream `file` mà không cần đọc trung gian qua `String`.
    DeserializationError err = deserializeJson(doc, file);
    // Đóng tệp ngay sau khi parse xong.
    file.close();
    // Nếu tệp `/rules_offline.json` bị lỗi JSON, quay về dùng `fallback_version`.
    if (err) return fallback_version;
    // Trích xuất `rulesVersion` / `rules_version` từ `doc` thông qua `read_rules_version()`.
    return read_rules_version(doc.as<JsonObjectConst>());
}

// Cập nhật riêng tệp `/rules_offline.json` bằng giao dịch nguyên tử mà KHÔNG xóa hay khởi tạo lại bất kỳ driver phần cứng nào.
bool ConfigManager::apply_rules_only(JsonArrayConst rules, int new_rules_version) {
    // Ghi log báo hiệu chỉ có tập luật thay đổi, giữ nguyên `configVersion` và trạng thái phần cứng hiện tại.
    Serial.printf("[ConfigManager] Chỉ rules thay đổi: v%d → v%d. Giữ nguyên config v%d.\n",
                  current_rules_version, new_rules_version, current_config_version);

    // Tạo chuỗi JSON mới cho `/rules_offline.json` kèm `new_rules_version`.
    String rules_str = build_rules_file_json(rules, new_rules_version);
    // Ghi `/rules_offline.json.tmp`, kiểm tra kích thước byte, và mở giao dịch với `replace_config = false` (chỉ bảo vệ tệp rules, không động tới `/config.json`).
    if (!stage_file(RULES_FILE_PATH, reinterpret_cast<const uint8_t*>(rules_str.c_str()), rules_str.length()) ||
        !begin_transaction(false)) {
        // Nếu tạo tệp tạm hoặc ghi marker thất bại, dọn ngay rác `.tmp`.
        discard_temporary_files();
        // In log lỗi chuẩn bị giao dịch rules.
        Serial.println("[ConfigManager] ❌ Không thể chuẩn bị giao dịch cập nhật rules.");
        // Trả về `false` giữ nguyên rules cũ.
        return false;
    }

    // Hoán đổi `/rules_offline.json` cũ sang `.bak`, đưa `.tmp` lên làm tệp chính, rồi xóa marker để commit giao dịch.
    if (!promote_staged_file(RULES_FILE_PATH) || !commit_transaction_files()) {
        // Nếu hoán đổi hoặc commit thất bại, gọi `rollback_transaction_files()` để đưa `/rules_offline.json.bak` trở lại ngay.
        Serial.println("[ConfigManager] ❌ Swap rules_offline.json thất bại! Rollback từ .bak.");
        // Thực hiện rollback an toàn (vì `REPLACE_CONFIG` bằng 0 nên `/config.json` hoàn toàn không bị đụng tới).
        rollback_transaction_files();
        // Trả về `false` báo cập nhật rules thất bại.
        return false;
    }

    // Cập nhật `current_rules_version` trong RAM; vòng `loop()` tiếp theo `RuleEngine::sync_rules_version()` sẽ thấy số mới và tự nạp lại tệp.
    current_rules_version = new_rules_version;
    // Ghi log hoàn tất cập nhật rules v mới.
    Serial.printf("[ConfigManager] ✅ Rules v%d áp dụng thành công.\n", current_rules_version);
    // Trả về `true` để `MqttHandler` gửi `CONFIG_ACK` phản hồi Cloud.
    return true;
}
```

---

## 6. Kiểm định Toàn diện Thiết bị trước khi Áp dụng (Atomic Config Validation) — `validate_devices()`

Hàm `ConfigManager::validate_devices()` (dòng 526–634) là hàng rào bảo vệ phần cứng ESP32 theo nguyên tắc **Atomic Config**: toàn bộ mảng `devices` được kiểm tra **8 điều kiện** trước khi bất kỳ tệp nào được ghi xuống Flash hay bất kỳ chân GPIO nào bị tác động. Nếu dù chỉ 1 thiết bị sai, toàn bộ payload config mới bị từ chối và cấu hình cũ vẫn chạy bình thường. Tám bước kiểm định gồm: (1) kiểm tra `id`/`device_id` không rỗng; (2) chống trùng `device_id` qua `std::set<String>`; (3) bỏ qua an toàn các thiết bị `"VIRTUAL"` / `"CUSTOM"` và kiểm tra `DriverRegistry::is_supported_driver(driver)`; (4) kiểm tra tồn tại object `gpio`; (5) giới hạn chân `pin` trong dải `0..39` của ESP32; (6) chống trùng chân GPIO giữa hai thiết bị qua `std::map<int, String>`; (7) kiểm tra an toàn phần cứng riêng cho từng driver qua `DriverRegistry::validate_gpio_for_driver()` (chặn chân Flash SPI 6–11, chặn chân Input-only 34–39 cho actuator); và (8) bắt buộc `gpio.mode` khớp loại thiết bị (`OUTPUT` cho `RELAY_DIGITAL`/`SERVO`/`BUZZER`, `INPUT` cho các cảm biến).

```cpp
// ============================================================
// 5. Validate toàn bộ thiết bị TRƯỚC KHI áp dụng (Atomic Config)
// ============================================================

// ============================================================================
// CỤM 11: HÀM `validate_devices()` — BỘ LỌC 8 TẦNG CHỐNG LỖI ID, TRÙNG CHÂN & XUNG ĐỘT PHẦN CỨNG ESP32
// Móc nối: Liên kết trực tiếp với `DriverRegistry::is_supported_driver()` và `DriverRegistry::validate_gpio_for_driver()`; chạy trước cả khi tạo `.tmp`.
// ============================================================================
// Duyệt toàn bộ mảng `devices` và đếm số thiết bị vi phạm quy tắc; trả về `0` nghĩa là 100% hợp lệ.
int ConfigManager::validate_devices(JsonArrayConst devices) {
    // Bộ đếm tổng số thiết bị không hợp lệ phát hiện được trong mảng.
    int error_count = 0;
    // Tập hợp lưu các `device_id` đã gặp để phát hiện hai thiết bị dùng chung một ID.
    std::set<String> seen_ids;
    // Bảng ánh xạ `pin -> device_id` để phát hiện xung đột hai thiết bị dùng chung một chân GPIO vật lý.
    std::map<int, String> seen_pins;

    // Duyệt tuần tự từng đối tượng thiết bị `JsonObjectConst dev` trong mảng `devices`.
    for (JsonObjectConst dev : devices) {
        // Đọc định danh thiết bị: hỗ trợ cả `"id"` (`mqtt-topic.md`) và `"device_id"` (`04-contract.md`).
        String device_id  = dev["id"] | dev["device_id"] | "";
        // Đọc tên loại driver phần cứng (ví dụ `"DHT22"`, `"RELAY_DIGITAL"`, `"MQ2"`, `"PIR"`, `"LDR"`, `"SERVO"`, `"BUZZER"`).
        String driver     = dev["driver"] | "";
        // Đọc tên hiển thị của thiết bị để in kèm trong log giúp debug dễ dàng.
        String name       = dev["name"] | "";

        // 1. Kiểm tra device_id rỗng
        // Nếu thiết bị thiếu cả `"id"` lẫn `"device_id"` hoặc chuỗi rỗng:
        if (device_id.length() == 0) {
            // In log báo thiết bị thiếu định danh.
            Serial.printf("[ConfigManager] Validate FAIL '%s': thiếu id hoặc device_id.\n", name.c_str());
            // Tăng số lỗi lên 1.
            error_count++;
            // Chuyển sang kiểm tra thiết bị tiếp theo trong mảng (để báo cáo đầy đủ tất cả lỗi trong 1 lượt).
            continue;
        }

        // 2. Kiểm tra trùng device_id trong cùng một config
        // Tra cứu `device_id` trong tập `seen_ids` xem đã xuất hiện ở phần tử trước đó chưa.
        if (seen_ids.find(device_id) != seen_ids.end()) {
            // In log phát hiện trùng lặp `device_id` vì `DriverRegistry` lập chỉ mục theo `device_id` duy nhất.
            Serial.printf("[ConfigManager] Validate FAIL: Trùng lặp device_id '%s'!\n", device_id.c_str());
            // Tăng bộ đếm lỗi.
            error_count++;
            // Tiếp tục duyệt phần tử kế.
            continue;
        }
        // Ghi nhận `device_id` hợp lệ vào tập đã thấy.
        seen_ids.insert(device_id);

        // 3. Kiểm tra driver hợp lệ (bỏ qua an toàn nếu là thiết bị ảo / 3rd-party)
        // Nếu là thiết bị ảo (`"VIRTUAL"`) hoặc bên thứ ba (`"CUSTOM"`), ESP32 không trực tiếp điều khiển GPIO nên bỏ qua các kiểm tra chân vật lý bên dưới.
        if (driver.equalsIgnoreCase("VIRTUAL") || driver.equalsIgnoreCase("CUSTOM")) {
            // Ghi log thông báo bỏ qua an toàn thiết bị không quản lý trực tiếp trên GPIO ESP32.
            Serial.printf("[ConfigManager] Bỏ qua thiết bị ảo / 3rd-party: '%s' (%s)\n", name.c_str(), driver.c_str());
            // Sang thiết bị tiếp theo mà không tăng `error_count`.
            continue;
        }

        // Nếu chuỗi `driver` rỗng hoặc không nằm trong danh sách driver được `DriverRegistry` hỗ trợ:
        if (driver.length() == 0 || !DriverRegistry::is_supported_driver(driver)) {
            // In log báo tên driver không hợp lệ.
            Serial.printf("[ConfigManager] Validate FAIL '%s': driver '%s' không hợp lệ.\n",
                          name.c_str(), driver.c_str());
            // Tăng bộ đếm lỗi.
            error_count++;
            // Tiếp tục phần tử kế tiếp.
            continue;
        }

        // 4. Kiểm tra object gpio
        // Lấy đối tượng lồng nhau `"gpio"` chứa `pin` và `mode` của thiết bị phần cứng.
        JsonObjectConst gpio = dev["gpio"];
        // Nếu thiết bị phần cứng thật thiếu hẳn object `"gpio"`:
        if (gpio.isNull()) {
            // In log báo thiếu cấu hình `"gpio"`.
            Serial.printf("[ConfigManager] Validate FAIL '%s': thiếu object 'gpio'.\n", name.c_str());
            // Tăng bộ đếm lỗi.
            error_count++;
            // Tiếp tục phần tử kế.
            continue;
        }

        // Đọc số hiệu chân GPIO (`pin`), mặc định `-1` nếu thiếu trường `"pin"`.
        int pin = gpio["pin"] | -1;
        // Đọc chế độ chân (`mode`: `"INPUT"` hoặc `"OUTPUT"`), mặc định rỗng nếu thiếu.
        String mode = gpio["mode"] | "";

        // 5. Kiểm tra chân pin cơ bản (0-39)
        // Kiểm tra `pin` nằm trong dải số chân hợp lệ trên chip ESP32 tiêu chuẩn (`GPIO0` đến `GPIO39`).
        if (pin < 0 || pin > 39) {
            // In log báo số chân nằm ngoài giới hạn `0-39`.
            Serial.printf("[ConfigManager] Validate FAIL '%s': GPIO pin %d ngoài phạm vi 0-39.\n",
                          name.c_str(), pin);
            // Tăng bộ đếm lỗi.
            error_count++;
            // Tiếp tục phần tử kế.
            continue;
        }

        // 6. Kiểm tra trùng chân GPIO giữa 2 thiết bị khác nhau
        // Tìm xem chân `pin` hiện tại đã bị thiết bị nào trước đó chiếm giữ trong `seen_pins` chưa.
        auto pin_it = seen_pins.find(pin);
        // Nếu `pin` đã xuất hiện trước đó (`pin_it != seen_pins.end()`):
        if (pin_it != seen_pins.end()) {
            // In log chỉ rõ chân GPIO bị trùng và cặp `device_id` đang tranh chấp nhau.
            Serial.printf("[ConfigManager] Validate FAIL: Trùng GPIO %d giữa '%s' và '%s'!\n",
                          pin, pin_it->second.c_str(), device_id.c_str());
            // Tăng bộ đếm lỗi.
            error_count++;
            // Tiếp tục phần tử kế.
            continue;
        }
        // Đánh dấu chân `pin` đã được gán cho `device_id` này.
        seen_pins[pin] = device_id;

        // 7. Kiểm tra tính hợp lệ của GPIO theo loại driver (Flash SPI, Input-only cho Actuator)
        // Chuỗi nhận thông báo lỗi chi tiết từ `DriverRegistry` (ví dụ cấm GPIO 6–11 nối SPI Flash, hoặc cấm GPIO 34–39 làm OUTPUT).
        String gpio_err;
        // Gọi `DriverRegistry::validate_gpio_for_driver()` để thẩm định tương thích phần cứng giữa chân `pin` và loại `driver`.
        if (!DriverRegistry::validate_gpio_for_driver(pin, driver, gpio_err)) {
            // In nguyên nhân từ chối phần cứng chi tiết từ `gpio_err`.
            Serial.printf("[ConfigManager] Validate FAIL '%s': %s\n", name.c_str(), gpio_err.c_str());
            // Tăng bộ đếm lỗi.
            error_count++;
            // Tiếp tục phần tử kế.
            continue;
        }

        // 8. Kiểm tra mode nghiêm ngặt: Phải khớp với loại driver (OUTPUT cho Actuator, INPUT cho Sensor)
        // Nếu trường `gpio.mode` bị bỏ trống:
        if (mode.length() == 0) {
            // In log báo thiếu `gpio.mode`.
            Serial.printf("[ConfigManager] Validate FAIL '%s': thiếu gpio.mode.\n", name.c_str());
            // Tăng bộ đếm lỗi.
            error_count++;
            // Tiếp tục phần tử kế.
            continue;
        }

        // Phân loại driver có phải là thiết bị chấp hành (`RELAY_DIGITAL`, `SERVO`, `BUZZER`) cần xuất tín hiệu `OUTPUT` hay không.
        bool driver_needs_output = (driver.equalsIgnoreCase("RELAY_DIGITAL") ||
                                    driver.equalsIgnoreCase("SERVO") ||
                                    driver.equalsIgnoreCase("BUZZER"));
        // Nếu là thiết bị chấp hành mà `gpio.mode` không phải `"OUTPUT"` -> cấu hình sai chiều tín hiệu.
        if (driver_needs_output && !mode.equalsIgnoreCase("OUTPUT")) {
            // In log chi tiết tên driver chấp hành và mode sai vừa nhận.
            Serial.printf("[ConfigManager] Validate FAIL '%s': Driver %s là thiết bị chấp hành, yêu cầu gpio.mode='OUTPUT' (nhận: '%s').\n",
                          name.c_str(), driver.c_str(), mode.c_str());
            // Tăng bộ đếm lỗi.
            error_count++;
            // Tiếp tục phần tử kế.
            continue;
        }
        // Ngược lại, nếu là cảm biến (`!driver_needs_output`) mà `gpio.mode` không phải `"INPUT"` -> từ chối để tránh cấu hình nhầm thành `OUTPUT` gây chập mạch chân cảm biến.
        if (!driver_needs_output && !mode.equalsIgnoreCase("INPUT")) {
            // In log chi tiết tên driver cảm biến và mode sai vừa nhận.
            Serial.printf("[ConfigManager] Validate FAIL '%s': Driver %s là cảm biến, yêu cầu gpio.mode='INPUT' (nhận: '%s').\n",
                          name.c_str(), driver.c_str(), mode.c_str());
            // Tăng bộ đếm lỗi.
            error_count++;
            // Tiếp tục phần tử kế.
            continue;
        }
    }

    // Nếu duyệt hết toàn bộ mảng `devices` mà không phát hiện lỗi nào (`error_count == 0`):
    if (error_count == 0) {
        // In thông báo xác nhận toàn bộ thiết bị trong cấu hình đều đạt chuẩn ID, GPIO và mode.
        Serial.printf("[ConfigManager] Validate OK: %d thiết bị đều hợp lệ (đầy đủ ID, GPIO, đúng mode theo driver).\n",
                      (int)devices.size());
    }
    // Trả về tổng số thiết bị không hợp lệ (bằng `0` mới cho phép bước sang giai đoạn ghi tệp và đăng ký driver).
    return error_count;
}
```

---

## 7. Phân tích & Đăng ký Thiết bị Phần cứng vào `DriverRegistry` — `apply_devices()`

Hàm `ConfigManager::apply_devices()` (dòng 636–693) chỉ được gọi sau khi `validate_devices()` đã xác nhận 0 lỗi và `driver_registry.clear_all()` đã giải phóng bộ driver cũ. Nhiệm vụ của hàm là chuẩn hóa các trường thuộc tính phụ (`attributes`) từ hai biến thể schema JSON khác nhau trên Cloud (`default_state` đặt trực tiếp ở mức device hoặc nằm bên trong object `attributes`, cùng `read_interval_sec`, `active_low`, và `telemetry_interval_ms` quy đổi từ mili-giây sang giây), rồi gọi `driver_registry.register_device(...)` để khởi tạo từng đối tượng driver cụ thể (`RelayDriver`, `DhtDriver`, `Mq2Driver`, `PirDriver`, `LdrDriver`, `BuzzerDriver`, `ServoDriver`) và trả về số thiết bị đăng ký thành công để đối chiếu với `expected_count`.

```cpp
// ============================================================
// 7. Parse mảng devices và đăng ký vào DriverRegistry
// ============================================================

// ============================================================================
// CỤM 12: HÀM `apply_devices()` — CHUẨN HÓA ATTRIBUTES & KHỞI TẠO DRIVER VÀO `DriverRegistry`
// Móc nối: Chạy ngay sau `driver_registry.clear_all()` trong cả `apply_config_from_mqtt()` và `load_config_from_file()`.
// ============================================================================
// Duyệt mảng `devices` đã qua kiểm định, gom `attributes` chuẩn hóa và đăng ký từng thiết bị vào `DriverRegistry`.
int ConfigManager::apply_devices(JsonArrayConst devices) {
    // Biến đếm số thiết bị gọi `driver_registry.register_device()` thành công.
    int success_count = 0;

    // Duyệt từng phần tử `JsonObjectConst dev` trong mảng cấu hình `devices`.
    for (JsonObjectConst dev : devices) {
        // Hỗ trợ cả "id" (mqtt-topic.md) và "device_id" (04-contract.md)
        // Trích xuất `device_id` ưu tiên khóa `"id"` rồi đến `"device_id"`.
        String device_id  = dev["id"] | dev["device_id"] | "";
        // Trích xuất chuỗi loại driver (`"DHT22"`, `"RELAY_DIGITAL"`, ...).
        String driver     = dev["driver"] | "";
        // Trích xuất tên thiết bị (giữ lại phục vụ mở rộng/đọc schema).
        String name       = dev["name"] | "";

        // Lấy object `"gpio"` chứa thông tin chân vật lý và chiều vào/ra.
        JsonObjectConst gpio = dev["gpio"];
        // Lấy số chân GPIO (`pin`), mặc định `-1` nếu thiếu.
        int    pin  = gpio["pin"] | -1;
        // Lấy `mode` (`"INPUT"` hoặc `"OUTPUT"`), mặc định `"INPUT"` nếu thiếu.
        String mode = gpio["mode"] | "INPUT";

        // Bỏ qua an toàn nếu thiếu dữ liệu bắt buộc hoặc là thiết bị ảo/3rd-party không cần tạo driver GPIO trên ESP32.
        if (device_id.length() == 0 || driver.length() == 0 || pin < 0 ||
            driver.equalsIgnoreCase("VIRTUAL") || driver.equalsIgnoreCase("CUSTOM")) {
            continue;  // Đã validate hoặc thiết bị ảo, skip an toàn
        }

        // Gom attributes cho DriverRegistry
        // Khởi tạo một `JsonDocument` tạm chứa `attributes` chuẩn hóa truyền vào `register_device()`.
        JsonDocument attr_doc;
        // Tạo đối tượng JSON gốc `attributes` bên trong `attr_doc`.
        JsonObject attributes = attr_doc.to<JsonObject>();

        // Nhánh 1 (schema dạng `default_state` đặt ở cấp device, ví dụ `{"state": "OFF"}`):
        if (dev["default_state"].is<JsonObject>()) {
            // Lấy tham chiếu hằng tới object `default_state`.
            JsonObjectConst ds = dev["default_state"];
            // Lấy giá trị cặp khóa-giá trị đầu tiên bên trong `ds` (ví dụ `"OFF"` hoặc `"ON"`) gán thành chuỗi `attributes["default_state"]`.
            for (JsonPairConst kv : ds) {
                // Chuyển giá trị trạng thái mặc định sang `String` rồi thoát vòng lặp ngay sau phần tử đầu tiên.
                attributes["default_state"] = kv.value().as<String>();
                break;
            }
        // Nhánh 2 (schema đặt thông số phụ trong object `dev["attributes"]`):
        } else if (dev["attributes"].is<JsonObject>()) {
            // Lấy tham chiếu hằng tới object `attributes` từ payload thiết bị.
            JsonObjectConst attrs = dev["attributes"];
            // Nếu có `default_state` bên trong `attributes`, chép sang `attributes["default_state"]` dạng chuỗi.
            if (attrs["default_state"]) {
                attributes["default_state"] = attrs["default_state"].as<String>();
            }
            // Nếu có `read_interval_sec` (chu kỳ đọc cảm biến theo giây), chép sang `unsigned long`.
            if (attrs["read_interval_sec"]) {
                attributes["read_interval_sec"] = attrs["read_interval_sec"].as<unsigned long>();
            }
            // Nếu có `active_low` (cấu hình relay kích mức thấp `LOW` hay mức cao `HIGH`), chép sang kiểu `bool`.
            if (attrs["active_low"]) {
                attributes["active_low"] = attrs["active_low"].as<bool>();
            }
        }

        // Nếu device ở cấp ngoài có trường `telemetry_interval_ms` (đơn vị mili-giây), ưu tiên quy đổi sang giây cho `read_interval_sec`.
        if (dev["telemetry_interval_ms"]) {
            // Đọc khoảng thời gian theo ms (mặc định `15000` ms = 15 giây nếu không đọc được số).
            unsigned long interval_ms = dev["telemetry_interval_ms"] | 15000;
            // Chia nguyên cho `1000` để đổi sang đơn vị giây chuẩn của các sensor driver.
            attributes["read_interval_sec"] = interval_ms / 1000;
        }

        // Yêu cầu `DriverRegistry` khởi tạo đúng lớp driver tương ứng, cấu hình `pinMode` phần cứng và đưa vào bảng quản lý.
        bool ok = driver_registry.register_device(device_id, driver, pin, mode, attributes);
        // Nếu đăng ký driver thành công, tăng bộ đếm `success_count` lên 1.
        if (ok) {
            success_count++;
        }
    }

    // Trả về tổng số thiết bị đã khởi tạo driver thành công để caller đối chiếu với `expected_count`.
    return success_count;
}
```

---

## 8. Quản lý Khóa Bảo mật UDP LAN 32-byte (`/lan_key.txt`) — `update_lan_key()`, `save_lan_key_file()`, `load_lan_key_from_file()`

Phần cuối của tệp (dòng 696–759) hiện thực lưu trữ bền vững và cập nhật khóa mật mã `lanKey` (32 byte, tương ứng chuỗi 64 ký tự hex) phục vụ giao tiếp mạng nội bộ UDP LAN giữa các ESP32 Gateway trong cùng một không gian (`LanBus` dùng `lan_packet.h`). Nhóm hàm này có 4 điểm thiết kế đáng chú ý:
1. **Giữ khóa cũ khi thiếu trường**: nếu payload không có `"lanKey"`, không xóa khóa hiện tại (tương tự quy ước `"rules"`).
2. **Chống ghi mòn Flash (Wear Leveling)**: `update_lan_key()` giải mã chuỗi hex 64 ký tự trong RAM rồi dùng `memcmp(parsed, lan_key, 32)` so sánh với khóa hiện có; nếu khóa giống hệt nhau thì thoát ngay, không ghi lại `/lan_key.txt`.
3. **Bảo mật đầu ra Serial**: tuyệt đối không in nội dung khóa hay chuỗi hex ra `Serial.print`, chỉ ghi nhận sự kiện đã nhận/nạp khóa.
4. **Phục hồi mất điện riêng cho `/lan_key.txt`**: `save_lan_key_file()` ghi ra `/lan_key.txt.tmp`, xóa `/lan_key.txt` rồi `rename` `.tmp` sang `/lan_key.txt`; nếu ESP32 cúp điện đúng khoảng giữa `remove` và `rename`, lần boot kế tiếp `load_lan_key_from_file()` phát hiện thiếu `/lan_key.txt` nhưng có `/lan_key.txt.tmp` sẽ lập tức phục hồi bản `.tmp` đầy đủ.

```cpp
// ============================================================
// 8. [B08 V4] lanKey cho UDP LAN (spec mục 4.2)
// ============================================================

// ============================================================================
// CỤM 13: CẬP NHẬT, LƯU AN TOÀN & NẠP KHÓA `lanKey` 32 BYTE (`/lan_key.txt`)
// Móc nối: `init()` gọi `load_lan_key_from_file()`; `apply_config_from_mqtt()` gọi `update_lan_key()`; `main.cpp` truyền `get_lan_key()` vào `lan_bus.set_key()`.
// ============================================================================
// Kiểm tra và cập nhật khóa UDP LAN 32 byte từ payload JSON cấu hình MQTT (gọi TRƯỚC khi so sánh `configVersion`).
void ConfigManager::update_lan_key(JsonObjectConst doc) {
    // Lấy trường `"lanKey"` ở dạng bất biến từ JSON payload.
    JsonVariantConst value = doc["lanKey"];
    // Nếu bản tin không mang `"lanKey"` (ví dụ bản tin sửa thiết bị lẻ), thoát ngay để giữ nguyên khóa hiện hành.
    if (value.isNull()) return;  // Thiếu → giữ khóa đang có (giống quy ước "rules")

    // Bộ đệm tạm 32 byte (`lan_packet::KEY_LEN`) chứa kết quả giải mã chuỗi hex.
    uint8_t parsed[lan_packet::KEY_LEN];
    // Kiểm tra giá trị phải là chuỗi (`const char*`) và giải mã thành công đủ 64 ký tự hex (hoa hoặc thường) thông qua `lan_packet::parse_hex_key()`.
    if (!value.is<const char*>() || !lan_packet::parse_hex_key(std::string(value.as<const char*>()), parsed)) {
        // Nếu sai định dạng (không đủ 64 ký tự hoặc chứa ký tự ngoài `0-9a-fA-F`), bỏ qua để không làm mất khóa hợp lệ đang chạy.
        Serial.println("[ConfigManager] ⚠ lanKey sai định dạng (cần 64 ký tự hex) → bỏ qua, giữ khóa cũ.");
        return;
    }
    // Nếu Gateway đã có khóa và 32 byte khóa mới trùng khớp hoàn toàn với khóa đang giữ -> bỏ qua ghi Flash để bảo vệ tuổi thọ chip nhớ.
    if (has_lan_key && memcmp(parsed, lan_key, sizeof(lan_key)) == 0) return;  // Không đổi → không ghi Flash

    // Tạo bản sao chuỗi hex từ payload để chuẩn hóa chữ thường trước khi ghi ra `/lan_key.txt`.
    String hex(value.as<const char*>());
    // Chuyển toàn bộ 64 ký tự hex sang chữ thường thống nhất.
    hex.toLowerCase();
    // Lưu chuỗi hex xuống `/lan_key.txt` qua tệp tạm `.tmp`; nếu ghi Flash lỗi vẫn tiếp tục nạp vào RAM để UDP LAN hoạt động tạm thời trong phiên hiện tại.
    if (!save_lan_key_file(hex)) {
        // Cảnh báo trên Serial rằng khóa mới chỉ hiệu lực trong RAM cho tới khi mất điện hoặc khởi động lại.
        Serial.println("[ConfigManager] ⚠ Không lưu được lanKey vào LittleFS → chỉ dùng trong RAM tới lần khởi động sau.");
    }
    // Chép 32 byte khóa đã parse vào mảng thành viên `lan_key`.
    memcpy(lan_key, parsed, sizeof(lan_key));
    // Bật cờ `has_lan_key = true` để `get_lan_key()` trả về con trỏ hợp lệ cho `lan_bus.set_key(...)` trong `main.cpp`.
    has_lan_key = true;
    // Ghi log xác nhận đã cập nhật khóa mới (tuyệt đối không in giá trị khóa ra Serial vì lý do bảo mật).
    Serial.println("[ConfigManager] 🔑 Đã nhận lanKey mới.");  // Không in khóa ra Serial
}

// Lưu chuỗi hex 64 ký tự của `lanKey` vào `/lan_key.txt` theo kỹ thuật ghi qua tệp tạm `.tmp`.
bool ConfigManager::save_lan_key_file(const String& hex) const {
    // Không thao tác nếu LittleFS chưa sẵn sàng.
    if (!littlefs_ready) return false;
    // Tạo đường dẫn tệp tạm `/lan_key.txt.tmp`.
    String tmp = String(LAN_KEY_FILE_PATH) + ".tmp";
    // Mở tệp tạm để ghi mới hoàn toàn.
    File f = LittleFS.open(tmp.c_str(), "w");
    // Kiểm tra mở tệp thành công VÀ ghi đủ đúng `hex.length()` (64) ký tự vào tệp tạm.
    if (!f || f.print(hex) != hex.length()) {
        // Nếu handle tệp đã mở nhưng ghi thiếu byte thì đóng lại trước khi xóa.
        if (f) f.close();
        // Xóa bỏ tệp tạm `.tmp` bị hỏng/thiếu dữ liệu.
        LittleFS.remove(tmp.c_str());
        // Trả về `false` giữ nguyên `/lan_key.txt` cũ.
        return false;
    }
    // Đóng tệp tạm để xả dữ liệu xuống Flash trước khi hoán đổi tên.
    f.close();
    // Xóa bản `/lan_key.txt` cũ (lưu ý: nếu cúp điện ngay sau dòng này trước dòng `rename`, `load_lan_key_from_file()` sẽ tự phục hồi từ `.tmp`).
    LittleFS.remove(LAN_KEY_FILE_PATH);
    // Đổi tên nguyên tử `/lan_key.txt.tmp` thành `/lan_key.txt` và trả về kết quả thao tác.
    return LittleFS.rename(tmp.c_str(), LAN_KEY_FILE_PATH);
}

// Nạp khóa `lanKey` 32 byte từ `/lan_key.txt` trong lúc `init()`, đồng thời tự phục hồi nếu cúp điện đúng lúc cập nhật tệp khóa.
void ConfigManager::load_lan_key_from_file() {
    // Tạo đường dẫn tệp tạm `/lan_key.txt.tmp` để kiểm tra khả năng sót lại do cúp điện.
    String tmp = String(LAN_KEY_FILE_PATH) + ".tmp";
    // Nếu tệp chính `/lan_key.txt` không tồn tại nhưng tệp tạm `/lan_key.txt.tmp` lại có mặt:
    if (!LittleFS.exists(LAN_KEY_FILE_PATH) && LittleFS.exists(tmp.c_str())) {
        // Mất điện giữa remove và rename ở save_lan_key_file → .tmp là bản đầy đủ mới nhất
        // Đưa ngay `/lan_key.txt.tmp` lên làm `/lan_key.txt` chính thức.
        LittleFS.rename(tmp.c_str(), LAN_KEY_FILE_PATH);
    }
    // Dọn bỏ `/lan_key.txt.tmp` nếu còn sót (ví dụ cúp điện xảy ra lúc đang ghi dở `.tmp` trong khi `/lan_key.txt` cũ vẫn còn nguyên).
    LittleFS.remove(tmp.c_str());
    // Nếu vẫn không có tệp `/lan_key.txt` (Gateway mới chưa từng nhận `lanKey` từ Cloud):
    if (!LittleFS.exists(LAN_KEY_FILE_PATH)) {
        // In log thông báo bus UDP LAN tạm thời tắt (`has_lan_key == false`) tới khi Cloud gửi config kèm `lanKey`.
        Serial.println("[ConfigManager] Chưa có lanKey → UDP LAN tắt tới khi Cloud gửi config có lanKey.");
        // Thoát giữ `has_lan_key = false`.
        return;
    }
    // Mở `/lan_key.txt` ở chế độ chỉ đọc `"r"`.
    File f = LittleFS.open(LAN_KEY_FILE_PATH, "r");
    // Nếu không mở được tệp khóa, thoát giữ `has_lan_key = false`.
    if (!f) return;
    // Đọc toàn bộ chuỗi hex trong tệp khóa.
    String hex = f.readString();
    // Đóng tệp sau khi đọc xong.
    f.close();
    // Cắt bỏ ký tự trắng hoặc xuống dòng `\r\n` thừa ở hai đầu chuỗi hex (nếu có).
    hex.trim();
    // Bộ đệm tạm 32 byte nhận khóa đã giải mã.
    uint8_t parsed[lan_packet::KEY_LEN];
    // Giải mã chuỗi hex 64 ký tự thành 32 byte nhị phân qua `lan_packet::parse_hex_key()`.
    if (!lan_packet::parse_hex_key(std::string(hex.c_str()), parsed)) {
        // Nếu tệp `/lan_key.txt` bị hỏng nội dung, bỏ qua để Gateway đợi Cloud gửi lại `lanKey` qua MQTT.
        Serial.println("[ConfigManager] ⚠ lan_key.txt hỏng → bỏ qua, chờ Cloud gửi lại.");
        return;
    }
    // Sao chép 32 byte khóa hợp lệ vào `lan_key`.
    memcpy(lan_key, parsed, sizeof(lan_key));
    // Bật `has_lan_key = true` cho phép `LanBus` hoạt động ngay cả khi khởi động không có WiFi/Internet.
    has_lan_key = true;
    // In thông báo đã nạp khóa từ LittleFS (không bao giờ in khóa thật ra Serial).
    Serial.println("[ConfigManager] 🔑 Đã nạp lanKey từ LittleFS.");
}
```
