# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — Thuật toán Tái tạo Thời gian Thực Offline → Online (`offline_record.h`, `offline_queue.cpp` Timing, `bulk_sync_arduino.h`, `bulk_sync_logic.h` & `bulk_sync_engine.h`)

Tài liệu này giải mã toàn bộ **luồng tính toán và khôi phục mốc thời gian thực (Timestamp Reconstruction)** khi ESP32 ghi nhận dữ liệu lúc mất mạng và đồng bộ bù lúc có mạng trở lại:
- **Giai đoạn 1 — Lúc Offline (`offline_record.h`):** ESP32 không có đồng hồ pin RTC (Real-Time Clock) nên khi mất mạng hoặc vừa khởi động lại trong lúc mất mạng, nó chưa chắc biết giờ UTC hiện tại. Firmware sinh `boot_session_id` (UUID v4) cho mỗi lần boot, gán số thứ tự `seq` và đóng dấu thời gian tương đối **`offset_ms`** (số mili-giây tính từ lúc chip khởi động, tức `millis()`). Nếu trước khi mất mạng chip từng đồng bộ NTP, nó gắn thêm trường nội bộ `"boot_ts"`.
- **Giai đoạn 2 — Lưu & Tra cứu Mốc Boot trên Flash (`offline_queue.cpp`):** Ngay khi NTP đồng bộ xong, `OfflineQueue::resolve_boot_epoch_ms()` tính `boot_epoch_ms = now_epoch_ms - millis()`, lưu bền vững cặp `(boot_session_id, boot_epoch_ms)` vào tệp riêng `/offline_queue.jsonl.sessions` (tối đa 16 phiên, ghi nguyên tử qua `.tmp`) để **không bị mất mốc giờ ngay cả khi chip mất điện đột ngột**. Ngoài ra `scan_session_timing()` quét streaming toàn bộ file hàng đợi tìm `boot_ts` và `max_offset_ms` lớn nhất của cả phiên.
- **Giai đoạn 3 — Lúc Online (`bulk_sync_arduino.h`):** `start_time_sync()` gọi `configTime(...)` lấy giờ NTP; `ArduinoSyncIo::now_epoch_ms()` chỉ chấp nhận đồng hồ sau mốc `1700000000` (tránh trả giờ mặc định năm 1970 của ESP32), đồng thời kích hoạt `queue_.record_boot_epoch_if_synced()`.
- **Giai đoạn 4 — Trừ Ngược Thời Gian & Ghép Ở Backend (`bulk_sync_logic.h` + `bulk_sync_engine.h` + `EdgeSyncServiceImpl.java`):** `estimate_boot_epoch_ms()` ưu tiên mốc `boot_ts`/`.sessions` đã lưu (chính xác tuyệt đối kể cả qua mất điện); nếu không có: phiên hiện tại dùng `now_epoch_ms - millis()`, còn phiên cũ từ lần boot trước chưa từng có NTP dùng `now_epoch_ms - max_offset_ms`. Chuỗi ISO-8601 `boot_started_at_estimate` được gửi lên MQTT; Backend lấy `bootStartedAt.plusMillis(offsetMs)` để suy ra đúng giờ UTC xảy ra từng sự kiện và kiểm tra chống bản ghi tương lai (`<= now + 300s`).

```mermaid
sequenceDiagram
    participant R as Offline (offline_record.h)
    participant Q as LittleFS (.jsonl & .sessions)
    participant A as ArduinoSyncIo (bulk_sync_arduino.h)
    participant E as BulkSyncEngine & Logic
    participant B as Backend (EdgeSyncServiceImpl)

    Note over R,Q: Lúc mất mạng: ghi offset_ms = millis(), gắn boot_ts nếu đã từng có NTP
    R->>Q: {"boot_session_id":"S1","seq":1,"offset_ms":180000,"boot_ts":...}
    Note over A,E: Lúc có mạng lại: NTP đồng bộ xong (tv_sec >= 1700000000)
    A->>Q: record_boot_epoch_if_synced() lưu (S1, now_epoch - millis()) vào .sessions
    E->>Q: Đọc chunk + lookup_session_boot_epoch(S1) / scan_session_timing(S1)
    E->>E: estimate_boot_epoch_ms() -> boot_started_at_estimate (ISO-8601)
    E->>B: Publish chunk (boot_started_at_estimate + mảng logs mang offset_ms)
    B->>B: recordInstant = bootStartedAt.plusMillis(offsetMs) -> lưu DB
```

---

## 1. Giai đoạn 1 — Đóng gói Bản ghi & Mốc Tương Đối Lúc Offline (`offline_record.h`)

Toàn bộ dữ liệu ghi xuống `/offline_queue.jsonl` đi qua `offline_record.h`. Ngoài các trường hợp đồng (`boot_session_id`, `seq`, `type`, `device_id`, `payload`, `offset_ms`, `triggered_by`), file còn tạo `UUID v4` bằng phần cứng TRNG (`esp_random()`), gắn cờ nội bộ `"hb":1` cho mẫu heartbeat (để `OfflineQueue` ưu tiên cắt tỉa trước) và gắn `"boot_ts"` nếu phiên chạy đã từng biết giờ thực NTP.

```cpp
// ============================================================================
// CỤM 1: KHAI BÁO HEADER, KIỂU BẢN GHI & HÀM SINH UUID V4 (`offline_record.h`)
// Móc nối: `OfflineQueue::begin()` gọi `generate_uuid_v4()` tạo `boot_session_id` mới mỗi lần ESP32 khởi động.
// ============================================================================

// Ngăn trình biên dịch C++ nạp trùng nội dung tệp header `offline_record.h` nhiều lần trong cùng một đơn vị biên dịch.
#ifndef OFFLINE_RECORD_H
#define OFFLINE_RECORD_H

// Nạp `<cstdint>` để dùng `uint8_t`, `uint32_t`, `uint64_t`, `int64_t` có độ rộng bit cố định giữa ESP32 và PC native test.
#include <cstdint>
// Nạp `<cstdio>` để gọi `std::snprintf` định dạng chuỗi UUID v4 36 ký tự vào buffer kích thước cố định trên stack.
#include <cstdio>
// Nạp `<string>` để nối chuỗi JSONL thuần C++ không phụ thuộc lớp `String` của Arduino.
#include <string>

// Phân nhánh theo môi trường biên dịch: trên ESP32 thật (`ARDUINO`) dùng TRNG phần cứng, trên PC (`native`) dùng `<chrono>` và `<random>`.
#ifdef ARDUINO
#include <Arduino.h>
#else
#include <chrono>
#include <random>
#endif

// Mở không gian tên `offline_queue` gom nhóm toàn bộ cấu trúc dữ liệu bản ghi và hàng đợi ngoại tuyến (Task E03).
namespace offline_queue {

// Phân loại bản ghi trên hàng đợi Flash theo hợp đồng `docs/04-contract.md` Mục 3.4: chỉ gồm số đo cảm biến (`TELEMETRY`) và lịch sử bật/tắt (`ACTION`).
enum class RecordType : uint8_t {
    TELEMETRY,
    ACTION
};

// Hàm tiện ích đổi enum `RecordType` sang chuỗi JSON `"telemetry"` hoặc `"action"`.
inline const char* record_type_to_string(RecordType type) {
    switch (type) {
        case RecordType::TELEMETRY: return "telemetry";
        case RecordType::ACTION:    return "action";
        default:                    return "unknown";
    }
}

// Sinh chuỗi UUID v4 chuẩn RFC 4122 (`xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx`) dài đúng 36 ký tự chữ thường để làm `boot_session_id` cho mỗi lần khởi động.
inline std::string generate_uuid_v4() {
    // Cấp phát đúng 16 byte (128 bit) trên stack để chứa ngẫu nhiên thô trước khi gắn các bit định danh chuẩn RFC 4122.
    uint8_t bytes[16];

#ifdef ARDUINO
    // Trên ESP32: đọc từng khối 4 byte từ bộ sinh số ngẫu nhiên thật phần cứng `esp_random()` (lấy nhiễu nhiệt từ khối RF/ADC), tránh trùng UUID khi mất điện liên tiếp.
    for (size_t i = 0; i < 16; i += 4) {
        uint32_t r = esp_random();
        bytes[i]     = static_cast<uint8_t>(r & 0xFF);
        bytes[i + 1] = static_cast<uint8_t>((r >> 8) & 0xFF);
        bytes[i + 2] = static_cast<uint8_t>((r >> 16) & 0xFF);
        bytes[i + 3] = static_cast<uint8_t>((r >> 24) & 0xFF);
    }
#else
    // Trên PC chạy unit test native (`pio test -e native`): khởi tạo bộ sinh Mersenne Twister `std::mt19937` một lần duy nhất (`static`) từ thời gian nanosecond + `random_device`.
    static std::mt19937 gen([]() {
        uint64_t seed = static_cast<uint64_t>(std::chrono::high_resolution_clock::now().time_since_epoch().count());
        try {
            std::random_device rd;
            seed ^= (static_cast<uint64_t>(rd()) << 32) | rd();
        } catch (...) {
            // Bỏ qua an toàn nếu môi trường MinGW/Windows không hỗ trợ `std::random_device` phần cứng.
        }
        return seed;
    }());
    // Sinh 16 byte ngẫu nhiên từ `std::mt19937` cho phiên bản chạy trên máy tính dev.
    std::uniform_int_distribution<uint32_t> dis;
    for (size_t i = 0; i < 16; i += 4) {
        uint32_t r = dis(gen);
        bytes[i]     = static_cast<uint8_t>(r & 0xFF);
        bytes[i + 1] = static_cast<uint8_t>((r >> 8) & 0xFF);
        bytes[i + 2] = static_cast<uint8_t>((r >> 16) & 0xFF);
        bytes[i + 3] = static_cast<uint8_t>((r >> 24) & 0xFF);
    }
#endif

    // Gán 4 bit cao của byte thứ 6 thành `0100` (`0x40`) để đánh dấu chuẩn UUID Version 4 (ngẫu nhiên).
    bytes[6] = static_cast<uint8_t>((bytes[6] & 0x0F) | 0x40);
    // Gán 2 bit cao của byte thứ 8 thành `10` (`0x80`) để đánh dấu Variant 1 theo chuẩn RFC 4122.
    bytes[8] = static_cast<uint8_t>((bytes[8] & 0x3F) | 0x80);

    // Định dạng 16 byte thành chuỗi hex 36 ký tự + 1 byte kết thúc `'\0'` (dạng `8-4-4-4-12`).
    char buf[37];
    std::snprintf(buf, sizeof(buf),
                  "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
                  bytes[0], bytes[1], bytes[2], bytes[3],
                  bytes[4], bytes[5],
                  bytes[6], bytes[7],
                  bytes[8], bytes[9],
                  bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]);

    return std::string(buf);
}

// ============================================================================
// CỤM 2: TUẦN TỰ HÓA BẢN GHI TELEMETRY & ACTION KÈM `offset_ms` VÀ `boot_ts`
// Móc nối: `OfflineQueue::push_telemetry()` / `push_action()` gọi hai hàm này, truyền `millis()` vào `offset_ms` và `resolve_boot_epoch_ms()` vào `boot_epoch_ms`.
// ============================================================================

// Đóng gói 1 dòng JSONL cho mẫu Telemetry; nếu `is_heartbeat == true` thì gắn `"hb":1` để cắt tỉa ưu tiên xóa trước; nếu `boot_epoch_ms > 0` thì gắn `"boot_ts"` làm mốc thời gian chính xác của phiên boot.
inline std::string serialize_telemetry_line(
    const std::string& boot_session_id,
    uint32_t seq,
    const std::string& device_id,
    const std::string& payload_json,
    uint64_t offset_ms,
    bool is_heartbeat = false,
    int64_t boot_epoch_ms = 0)
{
    // Kiểm tra bảo vệ để đảm bảo `payload_json` luôn là một JSON object hợp lệ (bắt đầu `{` và kết thúc `}`), tránh hỏng cả dòng JSONL.
    std::string safe_payload = payload_json.empty() ? "{}" : payload_json;
    if (safe_payload.front() != '{' || safe_payload.back() != '}') {
        safe_payload = "{}";
    }

    // Cấp phát sẵn dung lượng chuỗi một lần (`reserve`) để tránh phân mảnh bộ nhớ Heap trên ESP32 khi nối chuỗi nhiều lần.
    std::string line;
    line.reserve(boot_session_id.size() + device_id.size() + safe_payload.size() + 144);

    // Gắn `boot_session_id` ở ngay đầu dòng — quy ước bắt buộc để `bulk_sync::transform_line()` bóc nhanh không cần parser JSON nặng.
    line += "{\"boot_session_id\":\"";
    line += boot_session_id;
    // Gắn `seq` tăng đơn điệu trong phiên boot; Backend dùng cặp `(boot_session_id, seq)` để khử trùng lặp khi SYNC_ACK bị mất.
    line += "\",\"seq\":";
    line += std::to_string(seq);
    line += ",\"type\":\"telemetry\",\"device_id\":\"";
    line += device_id;
    line += "\",\"payload\":";
    line += safe_payload;
    // Gắn `offset_ms` (giá trị `millis()` lúc đọc cảm biến): số mili-giây trôi qua kể từ lúc ESP32 khởi động phiên này.
    line += ",\"offset_ms\":";
    line += std::to_string(offset_ms);
    // Nếu đây là mẫu heartbeat 5 phút do `OfflineTelemetryFilter` phát ra khi giá trị đứng yên, gắn nhãn nội bộ `"hb":1` (sẽ được `OfflineQueue` ưu tiên dọn trước khi đầy).
    if (is_heartbeat) {
        line += ",\"hb\":1";
    }
    // Nếu phiên chạy này đã từng đồng bộ giờ NTP thành công, nhúng thêm `"boot_ts"` (mốc epoch ms lúc boot) vào cuối dòng; `transform_line()` sẽ tách bỏ trường nội bộ này trước khi gửi lên Cloud.
    if (boot_epoch_ms > 0) {
        line += ",\"boot_ts\":";
        line += std::to_string(boot_epoch_ms);
    }
    line += "}";

    return line;
}

// Đóng gói 1 dòng JSONL cho bản ghi điều khiển Action (từ `RuleEngine` hoặc `LanActionLogger`), luôn lưu `offset_ms` và `triggered_by` (VD: `"RULE:<id>"` hoặc `"LAN"`) để tính tiền điện B11 chính xác sau khi đồng bộ bù.
inline std::string serialize_action_line(
    const std::string& boot_session_id,
    uint32_t seq,
    const std::string& device_id,
    const std::string& command_json,
    uint64_t offset_ms,
    const std::string& triggered_by,
    int64_t boot_epoch_ms = 0)
{
    // Kiểm tra bảo vệ chuỗi lệnh JSON để đảm bảo luôn có dạng object `{...}`.
    std::string safe_command = command_json.empty() ? "{}" : command_json;
    if (safe_command.front() != '{' || safe_command.back() != '}') {
        safe_command = "{}";
    }

    // Đặt trước bộ nhớ đủ cho toàn bộ dòng JSONL nhằm giữ Heap sạch trên vi điều khiển.
    std::string line;
    line.reserve(boot_session_id.size() + device_id.size() + safe_command.size() + triggered_by.size() + 152);

    line += "{\"boot_session_id\":\"";
    line += boot_session_id;
    line += "\",\"seq\":";
    line += std::to_string(seq);
    line += ",\"type\":\"action\",\"device_id\":\"";
    line += device_id;
    line += "\",\"payload\":";
    line += safe_command;
    // Mốc `offset_ms` của hành động bật/tắt để Backend cộng với `boot_started_at_estimate` ghép cặp ON/OFF tính runtime kWh.
    line += ",\"offset_ms\":";
    line += std::to_string(offset_ms);
    line += ",\"triggered_by\":\"";
    // Mặc định gán `"MANUAL"` nếu caller không truyền nguồn kích hoạt.
    line += triggered_by.empty() ? "MANUAL" : triggered_by;
    line += "\"";
    // Gắn kèm `"boot_ts"` nếu đã có mốc giờ NTP của phiên này để đảm bảo độ chính xác tuyệt đối ngay cả khi sau đó bị cúp điện rồi mới có mạng.
    if (boot_epoch_ms > 0) {
        line += ",\"boot_ts\":";
        line += std::to_string(boot_epoch_ms);
    }
    line += "}";

    return line;
}

} // namespace offline_queue

#endif // OFFLINE_RECORD_H
```

---

## 2. Giai đoạn 2 — Lưu & Tra cứu Mốc Thời Điểm Boot trên Flash (`offline_queue.cpp`)

Tại sao chỉ gắn `boot_ts` vào từng dòng mới chưa đủ? Hãy xét tình huống: ESP32 đang mất mạng ở phút thứ 3 (`offset_ms = 180.000`, chưa có NTP nên dòng log ghi xuống chưa có `boot_ts`). Sau đó Wi-Fi kết nối lại ở phút thứ 5, NTP đồng bộ xong rồi lại rớt điện ngay trước khi `BulkSyncEngine` kịp gửi chunk. Nếu `OfflineQueue` không ghi lại mốc `boot_epoch_ms = now_epoch_ms - millis()` xuống tệp bền vững `/offline_queue.jsonl.sessions`, khi khởi động lại chip sẽ quên mất phiên cũ khởi động lúc nào!

Đoạn mã dưới đây trong `firmware/src/offline/offline_queue.cpp` (dòng 151–407) thực hiện 3 nhiệm vụ: lưu nguyên tử bảng ánh xạ `(session_id -> boot_epoch_ms)` tối đa 16 phiên gần nhất, tra cứu lại khi đồng bộ bù, và quét streaming toàn bộ file hàng đợi để tìm `boot_ts` lẫn `max_offset_ms`.

```cpp
// ============================================================================
// CỤM 3: LƯU BỀN VỮNG & TRA CỨU MỐC KHỞI ĐỘNG THEO PHIÊN (`offline_queue.cpp`)
// Móc nối: `ArduinoSyncIo::now_epoch_ms()` và `OfflineQueue::push_*()` gọi `resolve_boot_epoch_ms()`; `BulkSyncEngine::publish_pending()` gọi `lookup_session_boot_epoch()` và `scan_session_timing()`.
// ============================================================================

// Trả về đường dẫn tệp phụ lưu ánh xạ `boot_session_id -> boot_epoch_ms`: mặc định là `/offline_queue.jsonl.sessions`.
std::string OfflineQueue::session_map_path() const {
#ifdef ARDUINO
    return std::string(file_path.c_str()) + ".sessions";
#else
    return file_path + ".sessions";
#endif
}

// Ghi bền vững cặp `(session_id, epoch_ms)` xuống `.sessions` theo kiểu nguyên tử (ghi `.tmp` -> kiểm tra đủ byte -> `rename`), chỉ giữ tối đa 16 phiên gần nhất để không phình LittleFS.
bool OfflineQueue::persist_session_boot_epoch(const std::string& session_id, int64_t epoch_ms) {
    // Chặn đầu vào rỗng hoặc mốc thời gian không hợp lệ (<= 0).
    if (session_id.empty() || epoch_ms <= 0) {
        return false;
    }

    const std::string map_path = session_map_path();
    std::vector<std::pair<std::string, int64_t>> entries;

    // Đọc các dòng `<session_id> <boot_epoch_ms>` cũ đang có, bỏ qua chính `session_id` hiện tại để lát nữa chèn bản mới vào cuối danh sách.
    auto parse_line = [&](const std::string& raw) {
        std::istringstream iss(raw);
        std::string sid;
        int64_t ts = 0;
        if ((iss >> sid >> ts) && !sid.empty() && ts > 0 && sid != session_id) {
            entries.emplace_back(sid, ts);
        }
    };

#ifdef ARDUINO
    if (LittleFS.exists(map_path.c_str())) {
        File f = LittleFS.open(map_path.c_str(), "r");
        if (f) {
            while (f.available()) {
                String line = f.readStringUntil('\n');
                line.trim();
                if (!line.isEmpty()) {
                    parse_line(std::string(line.c_str()));
                }
            }
            f.close();
        }
    }
#else
    {
        std::ifstream f(map_path);
        if (f.is_open()) {
            std::string line;
            while (std::getline(f, line)) {
                parse_line(line);
            }
            f.close();
        }
    }
#endif

    // Đẩy cặp `(session_id, epoch_ms)` mới nhất vào cuối, cắt phần cũ nhất nếu vượt quá 16 phiên (`MAX_SESSION_ENTRIES`).
    entries.emplace_back(session_id, epoch_ms);
    static constexpr size_t MAX_SESSION_ENTRIES = 16;
    if (entries.size() > MAX_SESSION_ENTRIES) {
        entries.erase(entries.begin(), entries.begin() + static_cast<ptrdiff_t>(entries.size() - MAX_SESSION_ENTRIES));
    }

#ifdef ARDUINO
    // Ghi ra tệp tạm `.sessions.tmp`, kiểm tra kích thước byte thực tế trên Flash rồi mới đổi tên đè tệp chính để chống hỏng dữ liệu khi mất điện.
    const std::string tmp_path = map_path + ".tmp";
    File dst = LittleFS.open(tmp_path.c_str(), "w");
    if (!dst) {
        return false;
    }
    size_t expected_bytes = 0;
    bool written = true;
    for (const auto& item : entries) {
        const std::string row = item.first + " " + std::to_string(item.second) + "\n";
        if (dst.print(row.c_str()) != row.size()) {
            written = false;
            break;
        }
        expected_bytes += row.size();
    }
    dst.flush();
    dst.close();
    if (written) {
        File staged = LittleFS.open(tmp_path.c_str(), "r");
        written = staged && staged.size() == expected_bytes;
        if (staged) staged.close();
    }
    if (!written || !LittleFS.rename(tmp_path.c_str(), map_path.c_str())) {
        LittleFS.remove(tmp_path.c_str());
        return false;
    }
    return true;
#else
    // Nhánh native test trên PC: ghi ra file tạm rồi thay thế tệp `.sessions` bằng `MoveFileExA` (Windows) hoặc `std::rename` (POSIX).
    const std::string tmp_path = map_path + ".tmp";
    std::ofstream dst(tmp_path);
    if (!dst.is_open()) {
        return false;
    }
    for (const auto& item : entries) {
        dst << item.first << " " << item.second << "\n";
    }
    dst.flush();
    const bool flushed_ok = dst.good();
    dst.close();
    const bool closed_ok = flushed_ok && !dst.fail();
#ifdef _WIN32
    const bool replaced = closed_ok && MoveFileExA(tmp_path.c_str(), map_path.c_str(), MOVEFILE_REPLACE_EXISTING);
#else
    const bool replaced = closed_ok && std::rename(tmp_path.c_str(), map_path.c_str()) == 0;
#endif
    if (!replaced) {
        std::remove(tmp_path.c_str());
        return false;
    }
    return true;
#endif
}

// Tra cứu mốc `boot_epoch_ms` đã từng lưu trong `/offline_queue.jsonl.sessions` cho một `session_id` cũ (kể cả khi dòng log đầu tiên chưa kịp mang `boot_ts`).
int64_t OfflineQueue::lookup_session_boot_epoch(const std::string& session_id) const {
    if (session_id.empty()) {
        return 0;
    }

    const std::string map_path = session_map_path();
    int64_t result = 0;

    auto match_line = [&](const std::string& raw) {
        std::istringstream iss(raw);
        std::string sid;
        int64_t ts = 0;
        if ((iss >> sid >> ts) && sid == session_id && ts > 0) {
            result = ts;
        }
    };

#ifdef ARDUINO
    if (!LittleFS.exists(map_path.c_str())) {
        return 0;
    }
    File f = LittleFS.open(map_path.c_str(), "r");
    if (!f) {
        return 0;
    }
    while (f.available()) {
        String line = f.readStringUntil('\n');
        line.trim();
        if (!line.isEmpty()) {
            match_line(std::string(line.c_str()));
        }
    }
    f.close();
#else
    std::ifstream f(map_path);
    if (!f.is_open()) {
        return 0;
    }
    std::string line;
    while (std::getline(f, line)) {
        match_line(line);
    }
    f.close();
#endif

    return result;
}

// Hàm công khai được `ArduinoSyncIo::now_epoch_ms()` gọi khi phát hiện NTP đã sẵn sàng: đảm bảo hàng đợi đã init rồi tính và ghi mốc boot xuống Flash.
void OfflineQueue::record_boot_epoch_if_synced() {
    if (!initialized) {
        begin();
    }
    resolve_boot_epoch_ms();
}

// Tính mốc `boot_epoch_ms` của phiên hiện tại theo công thức cốt lõi: `boot_epoch_ms = now_epoch_ms - millis()`, và chỉ ghi xuống Flash đúng một lần (retry mỗi 5s nếu ghi lỗi).
int64_t OfflineQueue::resolve_boot_epoch_ms() {
    if (boot_epoch_ms <= 0) {
#ifdef ARDUINO
        struct timeval tv;
        gettimeofday(&tv, nullptr);
        // Trước khi NTP đồng bộ xong, đồng hồ hệ thống ESP32 bắt đầu từ 1970 (tv_sec nhỏ); chỉ tin cậy khi >= 1700000000 (cuối năm 2023).
        if (tv.tv_sec >= 1700000000) {
            const int64_t now_epoch_ms = static_cast<int64_t>(tv.tv_sec) * 1000 + tv.tv_usec / 1000;
            const int64_t now_up_ms = static_cast<int64_t>(millis());
            if (now_epoch_ms > now_up_ms) {
                // Trừ thời gian chạy của chip kể từ lúc boot (`millis()`) ra khỏi giờ thực hiện tại (`now_epoch_ms`) để chốt thời điểm khởi động phiên này.
                boot_epoch_ms = now_epoch_ms - now_up_ms;
            }
        }
#endif
    }
    // Khi đã chốt được `boot_epoch_ms` nhưng chưa lưu xuống tệp `.sessions`, lưu bền vững để sống sót qua lần cúp điện tiếp theo.
    if (boot_epoch_ms > 0 && !boot_epoch_persisted) {
#ifdef ARDUINO
        // Giãn cách thử lại tối thiểu 5 giây (`PERSIST_RETRY_INTERVAL_MS`) nếu LittleFS đang bận, tránh ghi Flash liên tục.
        static constexpr uint64_t PERSIST_RETRY_INTERVAL_MS = 5000;
        const uint64_t now_up = static_cast<uint64_t>(millis());
        const bool throttled =
            (last_persist_attempt_ms != 0 && (now_up - last_persist_attempt_ms) < PERSIST_RETRY_INTERVAL_MS);
        const std::string sid = boot_session_id.c_str();
        if (!throttled && !sid.empty()) {
            last_persist_attempt_ms = now_up == 0 ? 1 : now_up;
            boot_epoch_persisted = persist_session_boot_epoch(sid, boot_epoch_ms);
        }
#else
        const std::string sid = boot_session_id;
        if (!sid.empty()) {
            boot_epoch_persisted = persist_session_boot_epoch(sid, boot_epoch_ms);
        }
#endif
    }
    return boot_epoch_ms;
}

// Quét streaming từng dòng của phiên `session_id` ở đầu `/offline_queue.jsonl` (tiết kiệm RAM, không nạp cả 400 dòng vào `vector`) để lấy `boot_ts` sớm nhất và `max_offset_ms` lớn nhất của toàn phiên (dùng cho chunk đầu tiên của một phiên cũ có nhiều hơn 100 dòng).
void OfflineQueue::scan_session_timing(const std::string& session_id,
                                       int64_t& out_boot_epoch_ms,
                                       uint64_t& out_max_offset_ms) const {
    out_boot_epoch_ms = 0;
    out_max_offset_ms = 0;
    if (session_id.empty()) {
        return;
    }

    auto process_line = [&](const std::string& raw) -> bool {
        bulk_sync::LineEntry entry;
        if (!bulk_sync::transform_line(raw, entry)) {
            return true; // Bỏ qua dòng hỏng, tiếp tục quét giống logic của `plan_chunk`.
        }
        if (entry.session_id != session_id) {
            return false; // Đã chạm sang phiên boot kế tiếp -> dừng quét ngay.
        }
        if (out_boot_epoch_ms == 0 && entry.boot_epoch_ms > 0) {
            out_boot_epoch_ms = entry.boot_epoch_ms;
        }
        if (entry.offset_ms > out_max_offset_ms) {
            out_max_offset_ms = entry.offset_ms;
        }
        return true;
    };

#ifdef ARDUINO
    if (!LittleFS.exists(file_path.c_str())) {
        return;
    }
    File f = LittleFS.open(file_path.c_str(), "r");
    if (!f) {
        return;
    }
    while (f.available()) {
        String line = f.readStringUntil('\n');
        line.trim();
        if (line.isEmpty()) continue;
        if (!process_line(std::string(line.c_str()))) break;
    }
    f.close();
#else
    std::ifstream f(file_path);
    if (!f.is_open()) {
        return;
    }
    std::string line;
    while (std::getline(f, line)) {
        if (line.empty() || line.find_first_not_of(" \t\r\n") == std::string::npos) continue;
        if (!process_line(line)) break;
    }
    f.close();
#endif
}
```

---

## 3. Giai đoạn 3 — Đồng bộ Giờ NTP Lúc Online & Adapter Phần cứng (`bulk_sync_arduino.h`)

`ArduinoSyncIo` là lớp cầu nối triển khai interface `bulk_sync::SyncIo`, giúp lõi `BulkSyncEngine` đọc được đồng hồ UTC thật của ESP32 (`gettimeofday`), ghi nhận mốc boot khi NTP vừa có, đồng bộ `locked_prefix` với `OfflineQueue`, và phát bản tin JSON qua `MqttHandler`.

```cpp
// ============================================================================
// CỤM 4: ĐỒNG BỘ GIỜ NTP & ADAPTER `ArduinoSyncIo` (`bulk_sync_arduino.h`)
// Móc nối: `main.cpp` gọi `start_time_sync()` khi có Wi-Fi và truyền `ArduinoSyncIo` vào `BulkSyncEngine`.
// ============================================================================

#ifndef BULK_SYNC_ARDUINO_H
#define BULK_SYNC_ARDUINO_H

// [Task E04] Gắn BulkSyncEngine vào phần cứng thật: OfflineQueue (E03) + MqttHandler + NTP.

#include <Arduino.h>
// Nạp `<sys/time.h>` để đọc đồng hồ POSIX `gettimeofday(&tv, nullptr)` sau khi SNTP đồng bộ giờ từ Internet.
#include <sys/time.h>

#include "../mqtt/mqtt_handler.h"
#include "../offline/offline_queue.h"
#include "bulk_sync_engine.h"

// Kích hoạt client SNTP chạy nền của ESP-IDF, trỏ về 2 máy chủ giờ chuẩn UTC (`offset = 0, dst = 0` — vì `format_iso8601_utc()` và Backend đều tính theo UTC).
inline void start_time_sync() {
    configTime(0, 0, "pool.ntp.org", "time.google.com");
}

// Lớp Adapter nối `BulkSyncEngine` (thuần C++) với các module phần cứng thật trên ESP32.
class ArduinoSyncIo : public bulk_sync::SyncIo {
public:
    ArduinoSyncIo(offline_queue::OfflineQueue& queue, MqttHandler& mqtt) : queue_(queue), mqtt_(mqtt) {}

    // Đọc tối đa `n` dòng đầu từ `/offline_queue.jsonl` chuyển sang `std::vector<std::string>` cho `plan_chunk()`.
    std::vector<std::string> read_lines(size_t n) override {
        std::vector<std::string> out;
        for (const String& line : queue_.read_chunk(n)) out.emplace_back(line.c_str());
        return out;
    }
    // Xóa `n` dòng đầu sau khi Backend trả về `SYNC_ACK`.
    bool remove_lines(size_t n) override { return queue_.trim_oldest(n); }
    // Đếm tổng số dòng đang chờ để ước lượng `total_chunks`.
    size_t pending_lines() override { return queue_.get_count(); }
    // Gửi payload chunk lên MQTT topic `v1/controllers/{mac}/sync`.
    bool publish(const std::string& payload) override { return mqtt_.publish_sync(String(payload.c_str())); }

    // Trả về thời gian thực UTC hiện tại (epoch mili-giây); trả `0` nếu NTP chưa đồng bộ xong để `BulkSyncEngine` tiếp tục chờ.
    int64_t now_epoch_ms() override {
        struct timeval tv;
        gettimeofday(&tv, nullptr);
        // Trước khi NTP xong, ESP32 đếm từ 1970-01-01 (`tv_sec` nhỏ); mốc `1700000000` (14/11/2023) lọc sạch trường hợp chưa có giờ thật.
        if (tv.tv_sec < 1700000000) return 0;
        // Ngay tại thời điểm phát hiện có giờ thật đầu tiên, chốt và lưu `boot_epoch_ms = now_epoch_ms - millis()` xuống Flash `.sessions`.
        queue_.record_boot_epoch_if_synced();
        // Quy đổi giây + micro-giây sang tổng mili-giây chuẩn 64-bit (`int64_t` tránh tràn 32-bit).
        return static_cast<int64_t>(tv.tv_sec) * 1000 + tv.tv_usec / 1000;
    }
    // Trả về `millis()` hiện tại của ESP32 (thời gian chạy kể từ khi bật nguồn).
    uint64_t millis() override { return ::millis(); }
    // Trả về `boot_session_id` của phiên đang chạy để `BulkSyncEngine` biết chunk đang gửi là phiên hiện tại (`is_current`) hay phiên cũ trước khi mất điện.
    std::string current_boot_session_id() override { return queue_.get_boot_session_id().c_str(); }
    // Tra cứu mốc boot đã lưu trong `.sessions` cho các phiên cũ.
    int64_t lookup_session_boot_epoch(const std::string& session_id) override {
        return queue_.lookup_session_boot_epoch(session_id);
    }
    // Quét streaming toàn bộ file hàng đợi cho `session_id` để lấy `boot_ts` và `max_offset_ms`.
    bool scan_session_timing_streaming(const std::string& session_id,
                                       int64_t& out_boot_epoch_ms,
                                       uint64_t& out_max_offset_ms) override {
        queue_.scan_session_timing(session_id, out_boot_epoch_ms, out_max_offset_ms);
        return true;
    }
    // Khi hàng đợi đã đồng bộ hết, yêu cầu Cloud đẩy lại bản config/rules mới nhất đề phòng thay đổi trong lúc mất mạng.
    void request_config() override { mqtt_.request_config_refresh(); }
    // Khóa tiền tố `n` dòng đầu đang chờ ACK để thuật toán cắt tỉa phân tầng không làm trượt chỉ số xóa.
    void set_locked_prefix(size_t n) override { queue_.set_locked_prefix(n); }
    // Đưa log chẩn đoán đồng bộ ra Serial Monitor.
    void log(const std::string& message) override { Serial.println(message.c_str()); }

private:
    offline_queue::OfflineQueue& queue_;
    MqttHandler& mqtt_;
};

#endif // BULK_SYNC_ARDUINO_H
```

---

## 4. Giai đoạn 4 — Trừ Ngược Thời Gian Boot & Đóng Gói Chunk (`bulk_sync_logic.h` & `bulk_sync_engine.h`)

Đây là đoạn lõi giải quyết bài toán **"ESP32 không có giờ thực lúc offline, làm sao khi có mạng lại Backend biết chính xác từng bản ghi xảy ra lúc mấy giờ?"**.

Hãy đọc kỹ 3 trường hợp trong `estimate_boot_epoch_ms()` và `publish_pending()`:
1. **Trường hợp A (`recorded_boot_epoch_ms > 0`):** Phiên này đã từng kết nối NTP trước khi mất mạng/mất điện, nên có sẵn `"boot_ts"` trên dòng JSONL hoặc trong tệp `.sessions` → dùng **ngay mốc đó** (độ chính xác chuẩn tuyệt đối dù thiết bị cúp điện bao lâu).
2. **Trường hợp B (`is_current_session == true`):** Gateway chỉ rớt mạng/MQTT mà **không mất điện** (vẫn đang trong cùng `boot_session_id`). Khi có mạng lại lúc `epoch` (vd `14:10:00`) và uptime hiện tại là `now_millis` (vd `600.000 ms` = 10 phút), thời điểm boot chính là `epoch - now_millis = 14:00:00`.
3. **Trường hợp C (`is_current_session == false` và `recorded == 0`):** Gateway khởi động trong lúc mất mạng, ghi log rồi lại cúp điện trước khi có mạng lần nào. Ở lần boot mới, không thể lấy `now_millis` của phiên mới để trừ! Firmware dùng `scan_session_timing()` tìm `max_offset_ms` lớn nhất của phiên cũ đó và ước lượng `epoch - max_offset_ms` (đặt mốc bản ghi cuối cùng sát trước hiện tại). Vì kết quả được cache vào `resolved_session_boot_ms_` theo `resolved_session_id_`, toàn bộ các chunk thuộc cùng một `boot_session_id` luôn dùng **cùng một mốc `boot_started_at_estimate`** nhất quán.

```cpp
// ============================================================================
// CỤM 5: BÓC `boot_ts`, QUÉT PHIÊN & TRỪ NGƯỢC MỐC BOOT (`bulk_sync_logic.h`)
// Móc nối: `BulkSyncEngine::send_next()` gọi `plan_chunk()`, `publish_pending()` gọi `scan_session_timing()`, `estimate_boot_epoch_ms()` và `build_chunk_json()`.
// ============================================================================

// Cấu trúc trung gian cho 1 dòng đã chuyển đổi sang định dạng hợp đồng Cloud (tách riêng `boot_session_id`, `offset_ms` và `boot_epoch_ms`).
struct LineEntry {
    std::string session_id;   // `boot_session_id` của dòng
    std::string entry_json;   // bản ghi đã chuẩn hóa theo contract (đã bỏ `boot_session_id` và `boot_ts`)
    uint64_t    offset_ms = 0;
    int64_t     boot_epoch_ms = 0; // mốc boot ghi nhận từ lúc có NTP (> 0 nếu có)
};

// Bóc trường nội bộ `,"boot_ts":<digits>` nằm ở cuối JSONL trước khi gửi lên Backend (Backend chỉ nhận `boot_started_at_estimate` ở cấp chunk + `offset_ms` ở từng log).
inline bool strip_trailing_boot_ts(std::string& body, int64_t& out_boot_epoch_ms) {
    out_boot_epoch_ms = 0;
    static const std::string kSuffixKey = ",\"boot_ts\":";
    if (body.size() < kSuffixKey.size() + 2 || body.back() != '}') return false;

    // Lùi con trỏ từ trước dấu `}` qua toàn bộ các chữ số của giá trị `boot_ts`.
    size_t pos = body.size() - 1;
    size_t digits_end = pos;
    while (pos > 0 && body[pos - 1] >= '0' && body[pos - 1] <= '9') {
        pos--;
    }
    if (pos == digits_end || pos < kSuffixKey.size()) return false;
    // Đối chiếu chính xác tiền tố `,"boot_ts":` ngay trước dãy chữ số (tránh chạm nhầm nội dung bên trong `payload`).
    if (body.compare(pos - kSuffixKey.size(), kSuffixKey.size(), kSuffixKey) != 0) return false;

    // Chuyển phần số sang `int64_t` và xóa hẳn `,"boot_ts":...` khỏi chuỗi JSON gửi đi.
    const uint64_t boot_ts = std::stoull(body.substr(pos, digits_end - pos));
    body.erase(pos - kSuffixKey.size(), digits_end - (pos - kSuffixKey.size()));
    if (boot_ts == 0) return false;
    out_boot_epoch_ms = static_cast<int64_t>(boot_ts);
    return true;
}

// Biến 1 dòng lưu trên Flash E03 thành `LineEntry` theo hợp đồng Mục 3.5: tách `boot_session_id` lên cấp chunk, bóc `boot_ts`, đổi `payload` thành `command` + gán `action_type` nếu là `action`.
inline bool transform_line(const std::string& line, LineEntry& out) {
    static const std::string kPrefix = "{\"boot_session_id\":\"";
    if (line.size() < kPrefix.size() + 10 || line.compare(0, kPrefix.size(), kPrefix) != 0) return false;
    if (line.back() != '}') return false;

    // Tách nhanh `boot_session_id` ngay ở đầu dòng JSONL.
    size_t id_end = line.find('"', kPrefix.size());
    if (id_end == std::string::npos || id_end == kPrefix.size()) return false;
    std::string session = line.substr(kPrefix.size(), id_end - kPrefix.size());

    // Bỏ qua `",` ngay sau `boot_session_id` để dựng lại JSON object không còn `boot_session_id`.
    size_t rest = id_end + 2;
    if (rest >= line.size() || line[id_end + 1] != ',') return false;
    std::string body = "{" + line.substr(rest);

    // Đọc và loại bỏ trường nội bộ `,"boot_ts":...` nếu dòng này được ghi khi đã biết giờ thực.
    strip_trailing_boot_ts(body, out.boot_epoch_ms);

    // Bắt buộc dòng hợp lệ phải có `type` và `offset_ms` (để Backend tính `bootStartedAt.plusMillis(offsetMs)`).
    uint64_t offset = 0;
    std::string type;
    if (!json_string_field(body, "type", type) || !json_uint_field(body, "offset_ms", offset)) return false;

    if (type == "action") {
        // Với bản ghi điều khiển: hợp đồng Backend B06 dùng khóa `"command"` thay vì `"payload"` và yêu cầu thêm `"action_type"`.
        size_t p = body.find("\"payload\":");
        if (p == std::string::npos) return false;
        body.replace(p, 10, "\"command\":");
        std::string triggered_by;
        json_string_field(body, "triggered_by", triggered_by);
        // Nếu nguồn kích hoạt bắt đầu bằng `"RULE:"` -> luật tự động tại biên (`AUTOMATED`); ngược lại (như `"LAN"`) -> `MANUAL`.
        const bool automated = triggered_by.compare(0, 5, "RULE:") == 0;
        body.insert(1, std::string("\"action_type\":\"") + (automated ? "AUTOMATED" : "MANUAL") + "\",");
    } else if (type != "telemetry") {
        return false;
    }

    out.session_id = session;
    out.entry_json = body;
    out.offset_ms = offset;
    return true;
}

// Quét một danh sách dòng đã đọc sẵn thuộc cùng `session_id` (dùng trên môi trường test hoặc fallback khi không có streaming IO) để trích `boot_ts` và `max_offset_ms`.
inline void scan_session_timing(const std::vector<std::string>& lines,
                                const std::string& session_id,
                                int64_t& out_boot_epoch_ms,
                                uint64_t& out_max_offset_ms) {
    out_boot_epoch_ms = 0;
    out_max_offset_ms = 0;
    for (const std::string& line : lines) {
        LineEntry e;
        if (!transform_line(line, e)) continue;
        if (e.session_id != session_id) break;
        if (out_boot_epoch_ms == 0 && e.boot_epoch_ms > 0) {
            out_boot_epoch_ms = e.boot_epoch_ms;
        }
        if (e.offset_ms > out_max_offset_ms) {
            out_max_offset_ms = e.offset_ms;
        }
    }
}

// Kế hoạch đóng gói một chunk trước khi xuất ra JSON MQTT.
struct ChunkPlan {
    std::string session_id;
    size_t lines_consumed = 0;      // tổng số dòng đầu hàng đợi sẽ xóa khi nhận SYNC_ACK (gồm cả dòng hỏng)
    std::vector<std::string> entries;
    uint64_t max_offset_ms = 0;     // `offset_ms` lớn nhất trong chunk hiện tại
    int64_t  boot_epoch_ms = 0;     // mốc `boot_ts` sớm nhất tìm thấy trong chunk
};

// Gom tối đa `max_lines` dòng (100) và ~`max_bytes` byte (6.500) CÙNG một `boot_session_id` vào 1 chunk gửi lên `sync`.
inline ChunkPlan plan_chunk(const std::vector<std::string>& lines, size_t max_lines, size_t max_bytes) {
    ChunkPlan plan;
    size_t bytes = 0;
    for (const std::string& line : lines) {
        if (plan.lines_consumed >= max_lines) break;
        LineEntry e;
        // Dòng hỏng vẫn được tính vào `lines_consumed` để khi ACK (hoặc cả chunk hỏng) nó bị dọn sạch, tránh kẹt đầu hàng đợi.
        if (!transform_line(line, e)) {
            plan.lines_consumed++;
            continue;
        }
        // Chốt `session_id` theo bản ghi hợp lệ đầu tiên; gặp dòng của phiên boot sau thì dừng chunk ngay vì 1 chunk chỉ mang 1 `boot_started_at_estimate`.
        if (plan.session_id.empty()) {
            plan.session_id = e.session_id;
        } else if (e.session_id != plan.session_id) {
            break;
        }
        // Kiểm tra trần byte để gói JSON cuối vừa gọn trong buffer 16 KB của `PubSubClient` (luôn lấy ít nhất 1 dòng để không kẹt).
        if (!plan.entries.empty() && bytes + e.entry_json.size() + 1 > max_bytes) break;
        bytes += e.entry_json.size() + 1;
        plan.entries.push_back(e.entry_json);
        if (e.offset_ms > plan.max_offset_ms) plan.max_offset_ms = e.offset_ms;
        if (plan.boot_epoch_ms == 0 && e.boot_epoch_ms > 0) plan.boot_epoch_ms = e.boot_epoch_ms;
        plan.lines_consumed++;
    }
    return plan;
}

// Công thức trừ ngược thời gian cốt lõi: tính thời điểm khởi động (epoch mili-giây) của một `boot_session_id`.
inline int64_t estimate_boot_epoch_ms(bool is_current_session, int64_t now_epoch_ms,
                                      uint64_t now_millis, uint64_t max_offset_ms,
                                      int64_t recorded_boot_epoch_ms = 0) {
    // Ưu tiên 1: Nếu phiên này đã từng lưu `boot_ts` hoặc `.sessions` khi có NTP -> dùng thẳng mốc chính xác đó.
    if (recorded_boot_epoch_ms > 0) return recorded_boot_epoch_ms;
    // Ưu tiên 2 & 3: Phiên hiện tại lấy `giờ thực hiện tại - millis()`; phiên cũ chưa từng có NTP lấy `giờ thực hiện tại - max_offset_ms` của cả phiên.
    return now_epoch_ms - static_cast<int64_t>(is_current_session ? now_millis : max_offset_ms);
}

// Dựng chuỗi JSON hoàn chỉnh cho 1 chunk gửi lên `v1/controllers/{mac}/sync`, gắn `boot_started_at_estimate` để Backend cộng `offset_ms` của từng bản ghi.
inline std::string build_chunk_json(const ChunkPlan& plan, const std::string& boot_started_at_iso,
                                    int chunk_seq, int total_chunks) {
    std::string out;
    out.reserve(160 + plan.entries.size() * 160);
    out += "{\"boot_session_id\":\"" + plan.session_id + "\"";
    out += ",\"boot_started_at_estimate\":\"" + boot_started_at_iso + "\"";
    out += ",\"chunk_seq\":" + std::to_string(chunk_seq);
    out += ",\"total_chunks\":" + std::to_string(total_chunks);
    out += ",\"records_count\":" + std::to_string(plan.entries.size());
    out += ",\"logs\":[";
    for (size_t i = 0; i < plan.entries.size(); i++) {
        if (i > 0) out += ",";
        out += plan.entries[i];
    }
    out += "]}";
    return out;
}
```

Tiếp theo là phần điều phối trong `BulkSyncEngine` (`firmware/src/sync/bulk_sync_engine.h`, dòng 159–235): đảm bảo **không bao giờ gửi khi chưa có NTP (`epoch <= 0`)**, giải quyết mốc `resolved_session_boot_ms_` **một lần cho mỗi `boot_session_id`**, và khóa vùng `lines_consumed` bằng `set_locked_prefix()` trước khi publish.

```cpp
// ============================================================================
// CỤM 6: CHỜ NTP, GIẢI QUYẾT MỐC BOOT THEO PHIÊN & PUBLISH CHUNK (`bulk_sync_engine.h`)
// Móc nối: Khi Backend (`EdgeSyncServiceImpl.java`) nhận chunk này, Backend gọi `Instant.parse(boot_started_at_estimate).plusMillis(offsetMs)` cho từng log trong mảng `logs`.
// ============================================================================

    // Đọc giờ NTP hiện tại, lập kế hoạch chunk kế tiếp và phát lên MQTT nếu đủ điều kiện.
    void send_next(uint64_t now) {
        // Chưa có giờ thực (NTP trả 0) thì chưa thể trừ ngược ra `boot_started_at_estimate` -> tạm chờ, không gửi bừa giờ 1970.
        const int64_t epoch = io_.now_epoch_ms();
        if (epoch <= 0) {
            if (!wait_started_) { wait_started_ = true; wait_began_ = now; io_.log("[Sync] Chờ đồng bộ giờ NTP..."); }
            // Nếu chờ NTP quá lâu (~60 giây = 12 * 5s) mà vẫn chưa có giờ (VD router LAN không ra Internet), tạm lùi sang BACKOFF để đỡ tốn CPU.
            if (elapsed(now, wait_began_) >= cfg_.time_wait_ms * 12) {
                backoff_started_ = now;
                state_ = State::BACKOFF;
            }
            return;
        }

        // Lập kế hoạch chunk cho tối đa `max_lines` (100) dòng cùng `boot_session_id`.
        ChunkPlan plan = plan_chunk(io_.read_lines(cfg_.max_lines), cfg_.max_lines, cfg_.max_bytes);
        if (plan.lines_consumed == 0) {
            // Hàng đợi đã trống hoàn toàn -> báo hoàn tất và xin Cloud đẩy lại config/rules mới nhất.
            io_.log("[Sync] Hàng đợi đã sạch, yêu cầu config/rules mới nhất.");
            io_.request_config();
            state_ = State::IDLE;
            return;
        }
        if (plan.entries.empty()) {
            // Trường hợp hiếm: toàn bộ dòng đầu bị hỏng định dạng -> xóa luôn khỏi hàng đợi để không bị tắc vĩnh viễn.
            remove_queue_lines(plan.lines_consumed);
            return;
        }
        pending_ = plan;
        publish_pending(now, epoch);
    }

    // Tính `resolved_session_boot_ms_` (cache theo phiên), khóa tiền tố trên Flash và gửi JSON chunk qua MQTT.
    void publish_pending(uint64_t now, int64_t epoch) {
        // Kiểm tra xem chunk sắp gửi có thuộc phiên boot đang chạy trên RAM hay thuộc một phiên cũ đã cúp điện trước đó.
        const bool is_current = pending_.session_id == io_.current_boot_session_id();
        // Chỉ tính mốc thời điểm boot ĐÚNG 1 LẦN khi chuyển sang một `boot_session_id` mới (các chunk 2, 3... của cùng phiên giữ nguyên mốc này cho nhất quán).
        if (pending_.session_id != resolved_session_id_) {
            int64_t recorded = pending_.boot_epoch_ms;
            uint64_t max_off = pending_.max_offset_ms;
            // Nếu chunk đầu chưa có `boot_ts`, thử tra bảng bền vững `/offline_queue.jsonl.sessions`.
            if (recorded <= 0) {
                recorded = io_.lookup_session_boot_epoch(pending_.session_id);
            }
            // Với phiên cũ không tìm thấy trong `.sessions` (ví dụ từng cúp điện khi chưa kịp có NTP), quét streaming toàn bộ các dòng thuộc phiên đó để tìm `boot_ts` ở chunk sau hoặc `max_offset_ms` lớn nhất của cả phiên.
            if (recorded <= 0 && !is_current) {
                int64_t scanned_boot = 0;
                uint64_t scanned_max_off = 0;
                if (!io_.scan_session_timing_streaming(pending_.session_id, scanned_boot, scanned_max_off)) {
                    scan_session_timing(io_.read_lines(400), pending_.session_id, scanned_boot, scanned_max_off);
                }
                if (scanned_boot > 0) recorded = scanned_boot;
                if (scanned_max_off > max_off) max_off = scanned_max_off;
            }
            // Chốt và lưu cache mốc boot cho `pending_.session_id`.
            resolved_session_id_ = pending_.session_id;
            resolved_session_boot_ms_ = estimate_boot_epoch_ms(
                is_current, epoch, io_.millis(), max_off, recorded);
        }
        // Bảo đảm `total_chunks` không bao giờ nhỏ hơn `chunk_seq_` nếu có bản ghi mới vừa chèn thêm lúc đang sync.
        const int total = total_chunks_ < chunk_seq_ ? chunk_seq_ : total_chunks_;
        // Đổi epoch mili-giây sang chuỗi UTC ISO-8601 (VD `"2026-12-15T07:00:00.000Z"`) để gắn vào `boot_started_at_estimate`.
        const std::string json = build_chunk_json(
            pending_, format_iso8601_utc(resolved_session_boot_ms_), chunk_seq_, total);

        attempts_++;
        sent_at_ = now;
        // Khóa đúng `lines_consumed` dòng đầu của hàng đợi để thuật toán cắt tỉa (nếu xảy ra lúc chờ ACK) không xóa nhầm làm lệch chỉ số.
        io_.set_locked_prefix(pending_.lines_consumed);
        if (!io_.publish(json)) {
            io_.set_locked_prefix(0);
            io_.log("[Sync] Publish chunk " + std::to_string(chunk_seq_) + " thất bại");
            retry_or_backoff(now);
            return;
        }
        // Chuyển sang chờ `SYNC_ACK` (tối đa 10 giây); khi nhận ACK khớp, `on_message()` sẽ gọi `remove_queue_lines()` và mở khóa prefix về 0.
        state_ = State::WAITING_ACK;
    }

    // Xử lý thử lại khi gửi lỗi hoặc hết 10 giây chưa thấy `SYNC_ACK`: quá 3 lần thì nghỉ 60s, ngược lại quay về `SENDING` tính lại chunk.
    void retry_or_backoff(uint64_t now) {
        io_.set_locked_prefix(0);
        if (attempts_ >= cfg_.max_attempts) {
            io_.log("[Sync] Quá số lần thử, tạm nghỉ — dữ liệu vẫn nằm trong hàng đợi.");
            backoff_started_ = now;
            state_ = State::BACKOFF;
        } else {
            state_ = State::SENDING;
        }
    }
```
