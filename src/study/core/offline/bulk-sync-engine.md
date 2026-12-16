# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `bulk_sync_logic.h` & `bulk_sync_engine.h`

Hai tệp header thuần C++ này triển khai toàn bộ luồng **Gửi bù nhật ký theo lô khi có mạng trở lại (Bulk Sync — Task E04 + bản vá khóa tiền tố `#77`)** trên ESP32 Gateway:
- `bulk_sync_logic.h` đảm nhiệm phần xử lý chuỗi, thời gian và chuyển đổi dữ liệu **phi trạng thái (stateless)**: đọc từng dòng JSONL từ `/offline_queue.jsonl` (`OfflineQueue` — Task E03), bóc tách `boot_session_id` lên cấp chunk, đổi định dạng `action` theo hợp đồng `docs/mqtt-topic.md` Mục 3.5, gom tối đa `100` dòng / `6500` byte cùng một phiên khởi động, nội suy thời điểm boot theo UTC ISO-8601 (`format_iso8601_utc`) và phân tích bản tin `SYNC_ACK` (`ACCEPTED` / `REJECTED`) từ Backend (`EdgeSyncServiceImpl` + `MqttSyncEventListener` — Task B06).
- `bulk_sync_engine.h` đóng gói **giao diện trừu tượng `SyncIo`** (tách phần cứng `LittleFS` / `PubSubClient` khỏi lõi để chạy unit test native bằng `pio test -e native -f test_bulk_sync`) và **máy trạng thái hữu hạn `BulkSyncEngine`** (`IDLE`, `SENDING` kèm pha phụ chờ giờ NTP `WAIT_TIME`, `WAITING_ACK`, `BACKOFF`) cùng cơ chế khóa tiền tố `set_locked_prefix(...)` bảo vệ các dòng đang chờ ACK không bị cơ chế cắt tỉa hàng đợi xóa nhầm.

---

## 1. `bulk_sync_logic.h` — Header Guard, Includes & JSON Helpers tối giản

Phần đầu của `bulk_sync_logic.h` thiết lập include guard chống nạp trùng lặp, khai báo các thư viện chuẩn C++ tối thiểu (hoàn toàn không kéo `Arduino.h` hay `ArduinoJson`) và hai hàm trích xuất chuỗi/số nguyên không dấu phục vụ việc đọc dòng hàng đợi E03 cũng như phản hồi `SYNC_ACK` từ Broker.

```cpp
// ============================================================================
// CỤM INCLUDE GUARD & THƯ VIỆN CHUẨN C++ (`bulk_sync_logic.h`)
// Móc nối: Tách hoàn toàn khỏi `Arduino.h` và `ArduinoJson` để biên dịch chạy trực tiếp trên host dev qua PlatformIO native (`pio test -e native -f test_bulk_sync`).
// ============================================================================

// Kiểm tra macro bảo vệ `BULK_SYNC_LOGIC_H` chưa được định nghĩa trong đơn vị dịch hiện tại nhằm ngăn lỗi tái định nghĩa struct/inline function khi nhiều tệp `.cpp`/`.h` cùng include.
#ifndef BULK_SYNC_LOGIC_H
// Định nghĩa macro đánh dấu `BULK_SYNC_LOGIC_H` ngay khi đi qua `#ifndef` để các lần `#include "bulk_sync_logic.h"` kế tiếp trong cùng translation unit bị bỏ qua.
#define BULK_SYNC_LOGIC_H

// [Task E04] Logic thuần C++ (không phụ thuộc Arduino) của Bulk Sync MQTT:
// biến các dòng /offline_queue.jsonl (E03) thành chunk gửi lên v1/controllers/{mac}/sync
// theo docs/mqtt-topic.md Mục 3.5, rồi xoá khỏi hàng đợi khi Backend (B06) ACK.
// Chạy được trên máy dev: pio test -e native -f test_bulk_sync

// Nhập `<cstddef>` để sử dụng kiểu kích thước chuẩn `size_t` cho chỉ số chuỗi (`std::string::find`, `substr`), giới hạn số dòng `max_lines` và kích thước byte `max_bytes`.
#include <cstddef>
// Nhập `<cstdint>` để sử dụng các kiểu số nguyên có bề rộng cố định (`int64_t` cho epoch mili-giây có dấu, `uint64_t` cho `offset_ms` và `chunk_seq` không dấu).
#include <cstdint>
// Nhập `<cstdio>` để dùng hàm `std::snprintf` định dạng chuỗi ngày giờ chuẩn UTC ISO-8601 vào buffer stack kích thước cố định, tránh cấp phát heap lắt nhắt trên ESP32.
#include <cstdio>
// Nhập `<string>` để thao tác chuỗi JSONL, cắt ghép payload chunk và so khớp khóa JSON mà không cần thư viện ngoài.
#include <string>
// Nhập `<vector>` để chứa danh sách các dòng đầu vào của hàng đợi và mảng `entries` các bản ghi đã chuyển đổi trong `ChunkPlan`.
#include <vector>

// Mở không gian tên `bulk_sync` nhằm gom toàn bộ helper phi trạng thái và máy trạng thái đồng bộ vào một phạm vi riêng, tránh xung đột tên với `OfflineQueue` hay `MqttHandler`.
namespace bulk_sync {

// ============================================================================
// CỤM 1: JSON HELPERS TỐI GIẢN (`json_string_field`, `json_uint_field`)
// Lý do: Cả dòng trong `/offline_queue.jsonl` (sinh bởi `offline_record.h`) lẫn gói `SYNC_ACK` (sinh bởi Jackson ở Backend) đều là JSON nén 1 dòng, không xuống dòng và không lồng escape phức tạp ở các trường metadata; dò chuỗi trực tiếp nhanh hơn và nhẹ RAM hơn nhiều so với dựng cây DOM `ArduinoJson`.
// ============================================================================

// Khai báo hàm `inline` trích xuất giá trị chuỗi của khóa `key` từ chuỗi `json` nén 1 dòng; trả `true` và ghi kết quả vào tham chiếu `out` nếu tìm thấy cặp `"key":"value"` hợp lệ.
inline bool json_string_field(const std::string& json, const std::string& key, std::string& out) {
    // Tạo mẫu tiền tố cần tìm có dạng `"key":"` (bao gồm dấu ngoặc kép mở giá trị chuỗi) để khớp chính xác trường dạng chuỗi thay vì nhầm với giá trị số hoặc tên trường lân cận.
    const std::string needle = "\"" + key + "\":\"";
    // Tìm vị trí xuất hiện đầu tiên của chuỗi mẫu `needle` trong toàn bộ nội dung `json` (độ phức tạp tuyến tính trên chuỗi ngắn vài trăm byte).
    size_t pos = json.find(needle);
    // Nếu `find` trả về `std::string::npos` nghĩa là trường `key` không tồn tại (hoặc không có định dạng chuỗi), lập tức trả về `false` báo không đọc được.
    if (pos == std::string::npos) return false;
    // Dịch con trỏ `pos` qua hết phần tiền tố `"key":"` để trỏ đúng vào ký tự đầu tiên của phần giá trị chuỗi cần trích xuất.
    pos += needle.size();
    // Tìm dấu ngoặc kép đóng `"` kế tiếp tính từ `pos`; giả định giá trị các khóa metadata (`type`, `event`, `boot_session_id`, `status`, `triggered_by`, `reason`) không chứa `\"` bên trong.
    size_t end = json.find('"', pos);
    // Nếu không thấy dấu ngoặc kép đóng (`end == npos`) nghĩa là chuỗi JSON bị cắt cụt hoặc hỏng định dạng, trả về `false` để caller loại bỏ dòng lỗi.
    if (end == std::string::npos) return false;
    // Cắt đoạn chuỗi con nằm giữa `pos` và `end` (độ dài `end - pos`) gán vào biến đầu ra `out` cho caller sử dụng.
    out = json.substr(pos, end - pos);
    // Trả về `true` xác nhận đã đọc thành công giá trị chuỗi của khóa `key`.
    return true;
}

// Khai báo hàm `inline` trích xuất giá trị số nguyên không dấu (`uint64_t`) của khóa `key` trong chuỗi `json`; dùng cho `offset_ms` của dòng queue và `chunk_seq` của `SYNC_ACK`.
inline bool json_uint_field(const std::string& json, const std::string& key, uint64_t& out) {
    // Tạo mẫu tiền tố `"key":` (không có dấu ngoặc kép mở sau dấu hai chấm vì giá trị cần đọc là số JSON nguyên bản).
    const std::string needle = "\"" + key + "\":";
    // Tìm vị trí xuất hiện đầu tiên của `"key":` trong chuỗi `json`.
    size_t pos = json.find(needle);
    // Nếu không thấy khóa `key` trong JSON, trả về `false` để báo thiếu trường bắt buộc (ví dụ thiếu `offset_ms` hoặc `chunk_seq`).
    if (pos == std::string::npos) return false;
    // Dịch `pos` qua hết phần `"key":` để trỏ tới ký tự đầu tiên của giá trị số nguyên sau dấu hai chấm.
    pos += needle.size();
    // Khởi tạo con trỏ kết thúc `end` bằng `pos` để quét liên tiếp các chữ số thập phân `0..9`.
    size_t end = pos;
    // Tiến `end` qua từng ký tự miễn là còn nằm trong độ dài chuỗi và ký tự tại `json[end]` là chữ số ASCII từ `'0'` đến `'9'`.
    while (end < json.size() && json[end] >= '0' && json[end] <= '9') end++;
    // Nếu `end == pos` nghĩa là ngay sau `"key":` không có chữ số nào (ví dụ gặp khoảng trắng, dấu âm `-`, chữ cái hoặc chuỗi `null`), trả về `false` tránh `std::stoull` ném ngoại lệ.
    if (end == pos) return false;
    // Cắt dãy chữ số hợp lệ từ `pos` đến `end` và chuyển sang kiểu `uint64_t` bằng `std::stoull` rồi gán vào biến đầu ra `out`.
    out = std::stoull(json.substr(pos, end - pos));
    // Trả về `true` xác nhận đã phân tích thành công trường số nguyên không dấu `key`.
    return true;
}
```

---

## 2. `bulk_sync_logic.h` — Quy đổi Epoch sang ISO-8601 UTC (`format_iso8601_utc`)

Hàm `format_iso8601_utc` chuyển đổi mốc thời gian `epoch_ms` (tính bằng mili-giây kể từ `1970-01-01T00:00:00.000Z`) sang chuỗi ISO-8601 chuẩn UTC để điền vào trường `boot_started_at_estimate` gửi lên Backend (`Instant.parse(...)` trong `EdgeSyncServiceImpl`). Việc dùng thuật toán số nguyên thuần của Howard Hinnant giúp hàm hoàn toàn độc lập với biến môi trường `TZ` hay hàm `gmtime` của C runtime trên cả ESP32 lẫn máy Windows/Linux chạy test native.

```cpp
// ============================================================================
// CỤM 2: CHUYỂN ĐỔI THỜI GIAN EPOCH MILLISECONDS SANG CHUỖI UTC ISO-8601 (`format_iso8601_utc`)
// Móc nối: Đầu vào lấy từ `estimate_boot_epoch_ms(...)` trong `BulkSyncEngine::publish_pending`, đầu ra gắn vào `boot_started_at_estimate` để Backend Java parse bằng `Instant.parse(...)`.
// ============================================================================

// Chuyển đổi mốc thời gian `epoch_ms` (epoch UTC tính bằng mili-giây) sang chuỗi định dạng `"YYYY-MM-DDTHH:MM:SS.mmmZ"` theo thuật toán `civil-from-days` của Howard Hinnant.
inline std::string format_iso8601_utc(int64_t epoch_ms) {
    // Tách phần dư mili-giây trong giây hiện tại bằng phép chia lấy dư cho `1000` (có thể âm nếu `epoch_ms < 0`).
    int64_t ms = epoch_ms % 1000;
    // Tách tổng số giây nguyên tính từ mốc Unix Epoch (`1970-01-01 00:00:00 UTC`).
    int64_t secs = epoch_ms / 1000;
    // Chuẩn hóa phép chia Euclidean khi `epoch_ms` âm (trường hợp hiếm nếu ước lượng lùi về trước 1970): cộng bù `1000` ms và lùi `1` giây để `ms` luôn nằm trong `[0, 999]`.
    if (ms < 0) { ms += 1000; secs -= 1; }
    // Chia tổng số giây cho `86400` (số giây trong 1 ngày chuẩn UTC không tính giây nhuận) để lấy số ngày tính từ `1970-01-01`.
    int64_t days = secs / 86400;
    // Lấy phần dư số giây trong ngày hiện tại (`0..86399`) để suy ra giờ, phút, giây.
    int64_t rem = secs % 86400;
    // Chuẩn hóa tương tự nếu `rem < 0`: cộng bù `86400` giây và lùi `1` ngày để `rem` luôn không âm và `days` phản ánh đúng ngày lịch.
    if (rem < 0) { rem += 86400; days -= 1; }

    // Dịch gốc tọa độ ngày từ `1970-01-01` thêm `719468` ngày về mốc giả định `0000-03-01`; mẹo của Howard Hinnant đưa tháng 2 (tháng có ngày nhuận) thành tháng cuối cùng của năm tính toán.
    days += 719468;
    // Tính chỉ số kỷ nguyên `era` (mỗi kỷ nguyên lịch Gregory dài đúng `400` năm = `146097` ngày, bao gồm 97 năm nhuận), xử lý cả giá trị `days` âm đối xứng quanh 0.
    const int64_t era = (days >= 0 ? days : days - 146096) / 146097;
    // Tính số ngày đã trôi qua trong kỷ nguyên `era` hiện tại (`doe` — day of era, luôn nằm trong đoạn `[0, 146096]`).
    const int64_t doe = days - era * 146097;
    // Suy ra năm trong kỷ nguyên (`yoe` — year of era, trong `[0, 399]`) bằng cách trừ đi các ngày nhuận tích lũy theo chu kỳ 4 năm, 100 năm và cộng lại chu kỳ 400 năm.
    const int64_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    // Khôi phục năm tính toán ban đầu bằng cách ghép `yoe` với phần bội `era * 400` (vẫn đang neo theo năm bắt đầu từ tháng 3).
    int64_t y = yoe + era * 400;
    // Tính số ngày đã trôi qua trong năm tính toán (`doy` — day of year, `[0, 365]`) bằng cách trừ đi số ngày của `yoe` năm trước đó.
    const int64_t doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    // Tính chỉ số tháng dịch chuyển `mp` (`0` ứng với tháng 3, `1` ứng với tháng 4, ..., `11` ứng với tháng 2) dựa trên phân bố độ dài các tháng liên tiếp (31, 30, 31, 30, 31...).
    const int64_t mp = (5 * doy + 2) / 153;
    // Tính ngày trong tháng `d` (`1..31`) bằng cách lấy `doy` trừ đi tổng số ngày tích lũy của `mp` tháng trước đó rồi cộng `1`.
    const int64_t d = doy - (153 * mp + 2) / 5 + 1;
    // Chuyển chỉ số tháng dịch chuyển `mp` về tháng dương lịch chuẩn (`1..12`): nếu `mp < 10` (tháng 3..12) thì cộng `3`, ngược lại (tháng 1..2) thì trừ `9`.
    const int64_t m = mp < 10 ? mp + 3 : mp - 9;
    // Vì tháng 1 và tháng 2 vừa được quy đổi từ phần cuối của năm tính toán trước đó, cần cộng thêm `1` vào `y` khi `m <= 2` để ra đúng năm dương lịch.
    if (m <= 2) y += 1;

    // Khai báo mảng ký tự tĩnh `buf` kích thước `32` byte trên stack (chuỗi `"YYYY-MM-DDTHH:MM:SS.mmmZ"` chỉ cần 24 ký tự + 1 ký tự `'\0'`, chừa dư an toàn).
    char buf[32];
    // Định dạng chuỗi UTC ISO-8601 đầy đủ độ chính xác mili-giây (`%04lld-...T...Z`) vào `buf`; ép kiểu `(long long)` để khớp đặc tả `%lld` trên cả ESP32 32-bit lẫn host 64-bit.
    std::snprintf(buf, sizeof(buf), "%04lld-%02lld-%02lldT%02lld:%02lld:%02lld.%03lldZ",
                  // Truyền lần lượt năm `y`, tháng `m` và ngày `d` đã chuẩn hóa theo lịch Gregory.
                  (long long)y, (long long)m, (long long)d,
                  // Truyền lần lượt giờ (`rem / 3600`), phút (`(rem % 3600) / 60`) và giây (`rem % 60`) trong ngày UTC.
                  (long long)(rem / 3600), (long long)((rem % 3600) / 60), (long long)(rem % 60),
                  // Truyền phần dư mili-giây `ms` (`000..999`) và đóng khung dấu ngoặc hàm `snprintf`.
                  (long long)ms);
    // Tạo và trả về đối tượng `std::string` từ buffer `buf` đã kết thúc bằng `'\0'`.
    return std::string(buf);
}
```

---

## 3. `bulk_sync_logic.h` — Biến đổi dòng hàng đợi E03 sang entry chuẩn Mục 3.5 (`LineEntry` & `transform_line`)

Mỗi dòng trong `/offline_queue.jsonl` (được tạo bởi Task E03 trong `offline_record.h`) chứa `boot_session_id` ở đầu dòng và dùng khóa `"payload"` cho cả `telemetry` lẫn `action`. Khi đóng gói thành chunk gửi lên `v1/controllers/{mac}/sync` (Mục 3.5 `docs/mqtt-topic.md`), `transform_line` tách `boot_session_id` ra ngoài để đưa lên cấp chunk, giữ nguyên bản ghi `telemetry`, và với `action` thì đổi `"payload"` thành `"command"` đồng thời chèn thêm `"action_type":"AUTOMATED"` (nếu `triggered_by` bắt đầu bằng `"RULE:"`) hoặc `"MANUAL"`.

```cpp
// ============================================================================
// CỤM 3: CẤU TRÚC `LineEntry` & HÀM CHUYỂN ĐỔI DÒNG E03 → ENTRY CHUNK E04 (`transform_line`)
// Móc nối: Nhận từng dòng đọc từ `OfflineQueue::read_oldest` (định dạng E03) và xuất ra `LineEntry` để `plan_chunk` gom nhóm theo `boot_session_id`.
// ============================================================================

// Định nghĩa struct `LineEntry` lưu kết quả sau khi tách và chuẩn hóa 1 dòng JSONL từ hàng đợi offline.
struct LineEntry {
    // Chuỗi định danh phiên khởi động (`boot_session_id`) được tách ra khỏi dòng gốc để `plan_chunk` đảm bảo 1 chunk chỉ mang bản ghi của 1 phiên duy nhất.
    std::string session_id;
    // Chuỗi JSON của bản ghi đã bỏ `boot_session_id` và chuẩn hóa theo hợp đồng Mục 3.5 (được nhúng vào mảng `"logs":[...]`).
    std::string entry_json;
    // Độ lệch thời gian (mili-giây) kể từ lúc ESP32 khởi động phiên đó (`millis()` tại thời điểm ghi log), dùng để tìm `max_offset_ms` của chunk.
    uint64_t    offset_ms = 0;
};

// Hàm chuyển đổi 1 dòng E03 sang bản ghi hợp đồng Mục 3.5: tách `boot_session_id`, giữ nguyên `telemetry`, còn `action` thì đổi `"payload"` thành `"command"` và chèn `"action_type"`; trả `false` nếu dòng hỏng hoặc lạ để `plan_chunk` bỏ qua mà không làm kẹt hàng đợi.
inline bool transform_line(const std::string& line, LineEntry& out) {
    // Khai báo hằng tĩnh `kPrefix` là chuỗi mở đầu bắt buộc của mọi dòng do `offline_record.h` sinh ra (`{"boot_session_id":"`), tránh cấp phát lại chuỗi ở mỗi lần gọi.
    static const std::string kPrefix = "{\"boot_session_id\":\"";
    // Kiểm tra nhanh độ dài tối thiểu (ít nhất tiền tố + 10 ký tự dữ liệu) và kiểm tra dòng phải bắt đầu chính xác bằng `kPrefix`; nếu sai thì trả `false` loại dòng hỏng ngay.
    if (line.size() < kPrefix.size() + 10 || line.compare(0, kPrefix.size(), kPrefix) != 0) return false;
    // Kiểm tra ký tự cuối cùng của dòng phải là dấu ngoặc nhọn đóng `}` (phòng trường hợp mất điện giữa chừng khi đang ghi file `/offline_queue.jsonl` tạo ra dòng cắt cụt).
    if (line.back() != '}') return false;

    // Tìm dấu ngoặc kép đóng `"` kết thúc giá trị `boot_session_id` ngay sau `kPrefix`.
    size_t id_end = line.find('"', kPrefix.size());
    // Nếu không tìm thấy dấu ngoặc kép đóng hoặc `boot_session_id` rỗng (`id_end == kPrefix.size()`), coi là dòng hỏng và trả về `false`.
    if (id_end == std::string::npos || id_end == kPrefix.size()) return false;
    // Cắt lấy chuỗi `boot_session_id` nằm giữa `kPrefix.size()` và `id_end` lưu tạm vào biến `session`.
    std::string session = line.substr(kPrefix.size(), id_end - kPrefix.size());

    // Sau giá trị id phải là cặp ký tự `",` rồi mới tới `"seq":...`; tính vị trí `rest = id_end + 2` để bỏ qua `",` và giữ toàn bộ phần trường còn lại của JSON.
    size_t rest = id_end + 2;
    // Kiểm tra `rest` không vượt quá độ dài dòng và ký tự ngay sau dấu ngoặc kép đóng (`line[id_end + 1]`) đúng là dấu phẩy `,`; nếu sai trả `false`.
    if (rest >= line.size() || line[id_end + 1] != ',') return false;
    // Dựng lại đối tượng JSON `body` không còn trường `boot_session_id` bằng cách ghép `"{"` với phần đuôi từ vị trí `rest` trở đi.
    std::string body = "{" + line.substr(rest);

    // Khai báo biến tạm `offset` (kiểu `uint64_t`) để nhận giá trị `offset_ms` trích xuất từ `body`.
    uint64_t offset = 0;
    // Khai báo biến tạm `type` để nhận loại bản ghi (`"telemetry"` hoặc `"action"`) trích xuất từ `body`.
    std::string type;
    // Bắt buộc dòng phải có cả trường chuỗi `"type"` lẫn trường số nguyên `"offset_ms"`; nếu thiếu một trong hai thì coi dòng hỏng và trả về `false`.
    if (!json_string_field(body, "type", type) || !json_uint_field(body, "offset_ms", offset)) return false;

    // Kiểm tra nhánh xử lý riêng cho bản ghi điều khiển thiết bị (`type == "action"`) theo đúng schema Mục 3.5:
    if (type == "action") {
        // Tìm khóa `"payload":` trong dòng E03 gốc để đổi tên sang `"command":` theo yêu cầu DTO ở Backend (`EdgeSyncServiceImpl`).
        size_t p = body.find("\"payload\":");
        // Nếu bản ghi `action` lại không chứa `"payload":` thì sai cấu trúc, trả về `false` để loại bỏ.
        if (p == std::string::npos) return false;
        // Thay thế đúng `10` ký tự của `"payload":` bằng `"command":` ngay tại vị trí `p`.
        body.replace(p, 10, "\"command\":");
        // Khai báo biến `triggered_by` để đọc nguồn kích hoạt lệnh (ví dụ `"RULE:<uuid>"`, `"LAN_PORTAL"`, `"PHYSICAL_BUTTON"`).
        std::string triggered_by;
        // Thử đọc trường `"triggered_by"` nếu có; không bắt buộc fail nếu thiếu vì lúc đó `triggered_by` rỗng và mặc định rơi về `"MANUAL"`.
        json_string_field(body, "triggered_by", triggered_by);
        // Xác định `automated` là `true` nếu `triggered_by` bắt đầu bằng tiền tố 5 ký tự `"RULE:"` (do Rule Engine cục bộ kích hoạt), ngược lại là `false` (`"MANUAL"`).
        const bool automated = triggered_by.compare(0, 5, "RULE:") == 0;
        // Chèn trường `"action_type":"AUTOMATED",` hoặc `"action_type":"MANUAL",` vào ngay sau dấu `'{'` đầu tiên (index `1`) của chuỗi `body`.
        body.insert(1, std::string("\"action_type\":\"") + (automated ? "AUTOMATED" : "MANUAL") + "\",");
    // Nếu `type` không phải `"action"` thì chỉ hợp lệ khi là `"telemetry"`; mọi giá trị `type` lạ khác đều bị từ chối:
    } else if (type != "telemetry") {
        // Trả về `false` để `plan_chunk` bỏ qua bản ghi lạ mà vẫn đánh dấu đã tiêu thụ khỏi hàng đợi.
        return false;
    }

    // Gán `session` đã tách vào trường `out.session_id`.
    out.session_id = session;
    // Gán chuỗi JSON đã chuyển đổi `body` vào trường `out.entry_json`.
    out.entry_json = body;
    // Gán giá trị `offset_ms` vừa phân tích vào trường `out.offset_ms`.
    out.offset_ms = offset;
    // Trả về `true` báo hiệu chuyển đổi 1 dòng thành công.
    return true;
}
```

---

## 4. `bulk_sync_logic.h` — Gom Chunk, Ước lượng giờ Boot & Phân tích `SYNC_ACK` / NACK

Cụm này thực hiện ba bước cốt lõi của giao thức đồng bộ lô:
1. `plan_chunk`: gom tiền tố các dòng **cùng một `boot_session_id`** với giới hạn `max_lines` (`100`) và `max_bytes` (`6500` byte, chừa dư cho topic + header trong buffer MQTT 16KB của `PubSubClient`), đồng thời vẫn cộng `lines_consumed` cho các dòng hỏng để không bị kẹt ở đầu hàng đợi.
2. `estimate_boot_epoch_ms`: nội suy mốc thời gian khởi động của phiên bằng `now_epoch_ms - now_millis` (nếu là phiên hiện tại) hoặc `now_epoch_ms - max_offset_ms` (nếu là phiên cũ trước lần mất điện/reset).
3. `build_chunk_json` & `parse_ack`: đóng gói JSON chunk và kiểm tra phản hồi `SYNC_ACK` (lọc bỏ chính bản tin chunk vừa gửi bị broker dội lại vì subscribe cùng topic, đồng thời đọc `status` = `ACCEPTED` / `REJECTED` cùng `reason`).

```cpp
// ============================================================================
// CỤM 4: LẬP KẾ HOẠCH CHUNK (`ChunkPlan`, `plan_chunk`), ƯỚC LƯỢNG GIỜ BOOT, ĐÓNG GÓI JSON & PARSE `SYNC_ACK`
// Móc nối: Được `BulkSyncEngine::send_next` và `BulkSyncEngine::publish_pending` gọi trực tiếp; kết nối với `EdgeSyncServiceImpl` qua hợp đồng JSON Mục 3.5.
// ============================================================================

// Định nghĩa struct `ChunkPlan` mô tả kế hoạch cho 1 chunk sắp gửi đi và số dòng tương ứng ở đầu hàng đợi cần xóa khi nhận ACK.
struct ChunkPlan {
    // Mã phiên khởi động chung của toàn bộ các bản ghi trong chunk này (mỗi chunk chỉ chứa duy nhất 1 `boot_session_id`).
    std::string session_id;
    // Tổng số dòng ở đầu hàng đợi `/offline_queue.jsonl` thuộc phạm vi chunk này (bao gồm cả dòng hỏng đã bị bỏ qua) sẽ bị xóa khi Backend trả ACK/NACK.
    size_t lines_consumed = 0;
    // Danh sách các chuỗi JSON entry đã chuẩn hóa theo Mục 3.5 sẵn sàng nối vào mảng `"logs":[...]`.
    std::vector<std::string> entries;
    // Giá trị `offset_ms` lớn nhất trong số các bản ghi của chunk, dùng làm độ lệch tham chiếu khi ước lượng giờ boot của phiên cũ.
    uint64_t max_offset_ms = 0;
};

// Hàm lập kế hoạch gom chunk từ tiền tố `lines`: lấy các dòng hợp lệ cùng `boot_session_id`, tối đa `max_lines` dòng và xấp xỉ `max_bytes` byte để vừa buffer MQTT của `PubSubClient`; dòng hỏng vẫn tăng `lines_consumed` để hàng đợi không bị tắc.
inline ChunkPlan plan_chunk(const std::vector<std::string>& lines, size_t max_lines, size_t max_bytes) {
    // Khởi tạo đối tượng `plan` rỗng (`lines_consumed = 0`, `max_offset_ms = 0`).
    ChunkPlan plan;
    // Biến tích lũy `bytes` theo dõi tổng kích thước các chuỗi JSON entry cộng thêm dấu phẩy ngăn cách để không vượt ngưỡng `max_bytes` (6500 byte).
    size_t bytes = 0;
    // Duyệt tuần tự từng dòng `line` theo đúng thứ tự FIFO từ đầu hàng đợi.
    for (const std::string& line : lines) {
        // Nếu số dòng đã tiêu thụ đạt ngưỡng `max_lines` (mặc định `100` dòng/chunk theo docs) thì dừng gom thêm cho chunk hiện tại.
        if (plan.lines_consumed >= max_lines) break;
        // Khai báo biến tạm `e` chứa kết quả parse và biến đổi của dòng hiện tại.
        LineEntry e;
        // Gọi `transform_line(line, e)` để xác thực và chuyển đổi dòng E03 sang entry E04; nếu thất bại (dòng cắt cụt/hỏng/lạ):
        if (!transform_line(line, e)) {
            // Vẫn tăng `plan.lines_consumed` lên 1 để khi chunk hoàn tất (hoặc toàn dòng hỏng), `remove_queue_lines` dọn sạch dòng rác này khỏi file thay vì kẹt vĩnh viễn ở dòng đầu.
            plan.lines_consumed++;
            // Bỏ qua dòng hỏng này và chuyển sang dòng kế tiếp trong `lines`.
            continue;
        }
        // Nếu chunk chưa có `session_id` (đây là dòng hợp lệ đầu tiên gặp được):
        if (plan.session_id.empty()) {
            // Chốt `e.session_id` làm `boot_session_id` đại diện cho toàn bộ chunk hiện tại.
            plan.session_id = e.session_id;
        // Ngược lại, nếu gặp dòng hợp lệ thuộc một `boot_session_id` khác (phiên boot mới hơn nằm phía sau trong queue):
        } else if (e.session_id != plan.session_id) {
            // Dừng vòng lặp ngay tại ranh giới phiên để dòng này được giữ nguyên trong queue và gửi ở chunk tiếp theo (tránh trộn 2 phiên trong 1 chunk).
            break;
        }
        // Kiểm tra giới hạn kích thước `max_bytes` (+1 byte cho dấu phẩy `,` ngăn cách phần tử mảng JSON); luôn cho phép nhận ít nhất 1 bản ghi (`!plan.entries.empty()`) để không bao giờ bị kẹt nếu 1 dòng đơn lẻ hơi lớn.
        if (!plan.entries.empty() && bytes + e.entry_json.size() + 1 > max_bytes) break;
        // Cộng dồn độ dài chuỗi entry cộng thêm 1 byte dấu phẩy vào bộ đếm `bytes`.
        bytes += e.entry_json.size() + 1;
        // Đưa bản ghi JSON đã chuẩn hóa vào cuối danh sách `plan.entries`.
        plan.entries.push_back(e.entry_json);
        // Cập nhật `plan.max_offset_ms` nếu `e.offset_ms` của bản ghi này lớn hơn giá trị lớn nhất ghi nhận trước đó trong chunk.
        if (e.offset_ms > plan.max_offset_ms) plan.max_offset_ms = e.offset_ms;
        // Tăng `plan.lines_consumed` lên 1 đánh dấu dòng hợp lệ này đã được đưa vào chunk.
        plan.lines_consumed++;
    }
    // Trả về `ChunkPlan` hoàn chỉnh để `BulkSyncEngine` kiểm tra rỗng, ước lượng giờ boot và dựng JSON gửi đi.
    return plan;
}

// Hàm ước lượng thời điểm boot (epoch ms) của phiên: nếu là phiên hiện tại (`is_current_session == true`) thì lấy `now_epoch_ms - now_millis` (chính xác tuyệt đối); nếu là phiên của lần boot trước (bộ đếm `millis()` cũ đã mất) thì ước lượng theo công thức `now_epoch_ms - max_offset_ms` (giả định bản ghi cuối chunk xảy ra ngay trước khi có mạng lại).
inline int64_t estimate_boot_epoch_ms(bool is_current_session, int64_t now_epoch_ms,
                                      uint64_t now_millis, uint64_t max_offset_ms) {
    // Trừ đi `now_millis` hoặc `max_offset_ms` (ép kiểu sang `int64_t`) từ `now_epoch_ms` để ra mốc epoch mili-giây lúc ESP32 khởi động phiên đó.
    return now_epoch_ms - static_cast<int64_t>(is_current_session ? now_millis : max_offset_ms);
}

// Hàm dựng chuỗi JSON hoàn chỉnh cho 1 chunk gửi lên topic MQTT `v1/controllers/{mac}/sync` từ `plan`, mốc giờ boot UTC `boot_started_at_iso`, số thứ tự `chunk_seq` và tổng số chunk ước lượng `total_chunks`.
inline std::string build_chunk_json(const ChunkPlan& plan, const std::string& boot_started_at_iso,
                                    int chunk_seq, int total_chunks) {
    // Khai báo chuỗi kết quả `out` chứa toàn bộ payload JSON của chunk.
    std::string out;
    // Cấp phát trước dung lượng ước lượng (`160` byte header + `160` byte mỗi bản ghi) để giảm số lần tái cấp phát bộ nhớ heap (`realloc`) và chống phân mảnh RAM trên ESP32.
    out.reserve(160 + plan.entries.size() * 160);
    // Mở object JSON và ghi trường `"boot_session_id"` từ `plan.session_id`.
    out += "{\"boot_session_id\":\"" + plan.session_id + "\"";
    // Nối trường `"boot_started_at_estimate"` mang chuỗi UTC ISO-8601 đã tính từ `format_iso8601_utc`.
    out += ",\"boot_started_at_estimate\":\"" + boot_started_at_iso + "\"";
    // Nối trường `"chunk_seq"` (số thứ tự chunk hiện tại, bắt đầu từ `1`) để Backend đối chiếu và phản hồi lại trong `SYNC_ACK`.
    out += ",\"chunk_seq\":" + std::to_string(chunk_seq);
    // Nối trường `"total_chunks"` phản ánh tổng số chunk ước lượng của đợt sync hiện tại.
    out += ",\"total_chunks\":" + std::to_string(total_chunks);
    // Nối trường `"records_count"` bằng đúng `plan.entries.size()` giúp Backend kiểm tra tính nhất quán số lượng bản ghi trong mảng `logs`.
    out += ",\"records_count\":" + std::to_string(plan.entries.size());
    // Mở đầu mảng JSON `"logs":[` để chuẩn bị nối từng phần tử bản ghi.
    out += ",\"logs\":[";
    // Lặp qua toàn bộ các chuỗi bản ghi trong `plan.entries` theo chỉ số `i`.
    for (size_t i = 0; i < plan.entries.size(); i++) {
        // Từ phần tử thứ hai trở đi (`i > 0`), chèn dấu phẩy `","` ngăn cách giữa các object JSON trong mảng.
        if (i > 0) out += ",";
        // Nối chuỗi JSON của bản ghi thứ `i` trực tiếp vào mảng `"logs"`.
        out += plan.entries[i];
    }
    // Đóng mảng `]` của `"logs"` và đóng dấu ngoặc nhọn `}` kết thúc payload JSON của chunk.
    out += "]}";
    // Trả chuỗi JSON hoàn chỉnh về cho `BulkSyncEngine::publish_pending` để publish qua MQTT.
    return out;
}

// ============================================================================
// CỤM 5: CẤU TRÚC `Ack` & HÀM PHÂN TÍCH `SYNC_ACK` (`parse_ack`)
// Móc nối: Giải mã bản tin Backend (`MqttSyncEventListener`) gửi xuống `v1/controllers/{mac}/sync`, đồng thời loại bỏ bản tin chunk của chính Gateway bị broker dội lại.
// ============================================================================

// Định nghĩa struct `Ack` lưu thông tin phản hồi `SYNC_ACK` từ Backend cho một chunk đã gửi.
struct Ack {
    // Mã phiên `boot_session_id` mà Backend đang xác nhận, phải khớp với `pending_.session_id` của Engine.
    std::string session_id;
    // Số thứ tự `chunk_seq` mà Backend xác nhận (`-1` là giá trị khởi tạo mặc định trước khi parse).
    int chunk_seq = -1;
    // Trạng thái xử lý của Backend: `"ACCEPTED"` (ACK — đã lưu DB thành công) hoặc `"REJECTED"` (NACK — Backend từ chối chunk do lỗi dữ liệu/timestamp/kích thước).
    std::string status;
    // Lý do chi tiết khi `status == "REJECTED"` để Gateway ghi log chẩn đoán (có thể rỗng khi `ACCEPTED`).
    std::string reason;
};

// Hàm phân tích chuỗi `payload` nhận từ topic `sync` vào struct `ack`; trả về `false` nếu bản tin không phải `SYNC_ACK` (ví dụ chính chunk Gateway vừa publish dội lại từ MQTT broker).
inline bool parse_ack(const std::string& payload, Ack& ack) {
    // Biến tạm `event` lưu giá trị trường `"event"` trong payload nhận được.
    std::string event;
    // Biến tạm `seq` kiểu `uint64_t` nhận giá trị số nguyên không dấu của `"chunk_seq"` trước khi ép sang `int`.
    uint64_t seq = 0;
    // Vì Gateway subscribe chính topic `v1/controllers/{mac}/sync` nơi nó publish chunk, broker sẽ dội lại cả bản tin chunk; kiểm tra `"event" == "SYNC_ACK"` giúp loại ngay các bản tin không phải ACK.
    if (!json_string_field(payload, "event", event) || event != "SYNC_ACK") return false;
    // Bắt buộc `SYNC_ACK` phải có trường `"boot_session_id"` để đối chiếu đúng phiên đang chờ xác nhận; thiếu thì trả về `false`.
    if (!json_string_field(payload, "boot_session_id", ack.session_id)) return false;
    // Bắt buộc `SYNC_ACK` phải có trường số `"chunk_seq"`; thiếu hoặc sai kiểu số thì trả về `false`.
    if (!json_uint_field(payload, "chunk_seq", seq)) return false;
    // Bắt buộc `SYNC_ACK` phải có trường `"status"` (`"ACCEPTED"` hoặc `"REJECTED"`); thiếu thì trả về `false`.
    if (!json_string_field(payload, "status", ack.status)) return false;
    // Thử đọc trường `"reason"` (thường chỉ xuất hiện khi Backend trả NACK `status == "REJECTED"`); không ép fail nếu thiếu khi `ACCEPTED`.
    json_string_field(payload, "reason", ack.reason);
    // Ép kiểu `seq` từ `uint64_t` sang `int` gán vào `ack.chunk_seq` cho khớp kiểu dữ liệu `chunk_seq_` trong `BulkSyncEngine`.
    ack.chunk_seq = static_cast<int>(seq);
    // Trả về `true` xác nhận đây là một gói `SYNC_ACK` hợp lệ sẵn sàng cho `BulkSyncEngine::on_message` xử lý.
    return true;
}

// Đóng không gian tên `bulk_sync` sau khi đã khai báo trọn vẹn các helper và cấu trúc dữ liệu thuần C++.
}

// Kết thúc khối include guard `BULK_SYNC_LOGIC_H` đã mở ở đầu tệp `bulk_sync_logic.h`.
#endif
```

---

## 5. `bulk_sync_engine.h` — Include Guard, Giao diện `SyncIo` & Cấu hình máy trạng thái

Phần này định nghĩa lớp giao diện trừu tượng `SyncIo` (theo nguyên lý Dependency Inversion để gắn `ArduinoSyncIo` khi chạy thật trên ESP32 và gắn `FakeSyncIo` khi chạy test native) cùng các trạng thái/tham số cấu hình của `BulkSyncEngine`:
- **Máy trạng thái 4 enum (`IDLE`, `SENDING`, `WAITING_ACK`, `BACKOFF`) + pha phụ `WAIT_TIME` (chờ NTP)**:
  - `IDLE`: rỗi (đã đồng bộ sạch hàng đợi hoặc đang mất kết nối MQTT).
  - `SENDING`: chuẩn bị đọc queue và gửi chunk; nếu chưa đồng bộ giờ thực NTP (`now_epoch_ms() <= 0`), engine đi vào **pha chờ `WAIT_TIME`** (theo dõi qua cờ `wait_started_` và mốc `wait_began_`), đợi tối đa `time_wait_ms * 12 = 5000 * 12 = 60000ms` (1 phút) trước khi chuyển sang `BACKOFF`.
  - `WAITING_ACK` (tương ứng `WAIT_ACK`): đã khóa `locked_prefix`, đã publish chunk lên MQTT và đang chờ `SYNC_ACK` trong giới hạn `ack_timeout_ms = 10000ms`.
  - `BACKOFF`: tạm nghỉ `backoff_ms = 60000ms` khi quá số lần thử (`max_attempts = 3`), chờ NTP quá hạn (`time_wait_ms * 12`), hoặc lỗi I/O xóa file LittleFS; dữ liệu vẫn được bảo toàn nguyên vẹn trong `/offline_queue.jsonl`.

```cpp
// ============================================================================
// CỤM INCLUDE GUARD & PHỤ THUỘC CỦA `bulk_sync_engine.h`
// Móc nối: Nạp `bulk_sync_logic.h` để dùng `ChunkPlan`, `plan_chunk`, `build_chunk_json`, `parse_ack`, `format_iso8601_utc` và `estimate_boot_epoch_ms`.
// ============================================================================

// Kiểm tra macro `BULK_SYNC_ENGINE_H` chưa được định nghĩa để chống nạp trùng header máy trạng thái trong quá trình biên dịch nhiều tệp nguồn.
#ifndef BULK_SYNC_ENGINE_H
// Định nghĩa macro đánh dấu `BULK_SYNC_ENGINE_H` hoàn tất include guard cho tệp `bulk_sync_engine.h`.
#define BULK_SYNC_ENGINE_H

// [Task E04] Máy trạng thái Bulk Sync: đọc hàng đợi → gửi chunk → chờ SYNC_ACK → xoá dòng đã ACK → lặp.
// Tách khỏi phần cứng bằng giao diện SyncIo để test native bằng fake (pio test -e native -f test_bulk_sync).

// Nhập `<cstdint>` để dùng các kiểu số nguyên chuẩn xác định kích thước (`uint32_t`, `uint64_t`, `int64_t`) cho bộ đếm thời gian `millis()` và epoch UTC.
#include <cstdint>
// Nhập `<string>` để truyền payload JSON chunk, `boot_session_id` và thông điệp nhật ký qua các phương thức của `SyncIo`.
#include <string>
// Nhập `<vector>` để nhận danh sách các dòng JSONL trả về từ `SyncIo::read_lines`.
#include <vector>

// Nhập `bulk_sync_logic.h` chứa các hàm thuần C++ chuyển đổi dòng E03, gom chunk, tính giờ UTC và giải mã `SYNC_ACK`.
#include "bulk_sync_logic.h"

// Mở không gian tên `bulk_sync` để đặt `SyncIo` và `BulkSyncEngine` chung không gian với các hàm helper trong `bulk_sync_logic.h`.
namespace bulk_sync {

// ============================================================================
// CỤM 1: GIAO DIỆN TRỪU TƯỢNG `SyncIo` (DEPENDENCY INVERSION)
// Móc nối: Trên ESP32 thực tế được cài đặt bởi `ArduinoSyncIo` (kết nối `OfflineQueue`, `MqttHandler`, `TimeUtils`); trong unit test native được cài đặt bởi `FakeSyncIo`.
// ============================================================================

// Khai báo lớp cơ sở thuần ảo `SyncIo` đóng vai trò cổng trừu tượng hóa mọi thao tác I/O (Flash LittleFS, MQTT publish, đồng hồ hệ thống, log) khỏi `BulkSyncEngine`.
class SyncIo {
public:
    // Khai báo destructor ảo mặc định (`= default`) bắt buộc cho lớp cơ sở đa hình để đảm bảo giải phóng đúng lớp dẫn xuất khi hủy qua con trỏ/tham chiếu `SyncIo`.
    virtual ~SyncIo() = default;
    // Đọc tối đa `n` dòng đầu tiên từ hàng đợi offline theo thứ tự FIFO mà không xóa khỏi tệp; kết quả trả về là `std::vector<std::string>`.
    virtual std::vector<std::string> read_lines(size_t n) = 0;
    // Xóa đúng `n` dòng đầu tiên ở hàng đợi (sau khi đã được Backend ACK/NACK hoặc toàn dòng hỏng); trả về `true` nếu thao tác I/O LittleFS thành công.
    virtual bool remove_lines(size_t n) = 0;
    // Trả về tổng số dòng hiện đang chờ đồng bộ trong hàng đợi để `BulkSyncEngine` ước lượng `total_chunks_` khi bắt đầu đợt sync.
    virtual size_t pending_lines() = 0;
    // Gửi chuỗi payload JSON chunk lên topic `v1/controllers/{mac}/sync`; trả về `false` nếu mất kết nối MQTT hoặc payload vượt kích thước buffer `PubSubClient`.
    virtual bool publish(const std::string& payload) = 0;
    // Trả về thời gian thực UTC hiện tại tính bằng epoch mili-giây; trả về giá trị `<= 0` nếu ESP32 chưa đồng bộ được giờ qua NTP.
    virtual int64_t now_epoch_ms() = 0;
    // Trả về bộ đếm thời gian đơn điệu tính bằng mili-giây kể từ lúc boot (tương ứng `millis()` của Arduino) dùng để đo timeout ACK, NTP và backoff.
    virtual uint64_t millis() = 0;
    // Trả về `boot_session_id` của phiên khởi động hiện tại nhằm phân biệt với các phiên cũ còn sót lại trong `/offline_queue.jsonl`.
    virtual std::string current_boot_session_id() = 0;
    // Gửi yêu cầu Cloud đồng bộ cấu hình/rules mới nhất ngay sau khi hàng đợi đã sạch (`request_config` khi hoàn tất đợt sync).
    virtual void request_config() = 0;
    // Khóa tiền tố `count` dòng đầu hàng đợi đang chờ `SYNC_ACK` (`set_locked_prefix`) để cơ chế cắt tỉa khi đầy file (`OfflineQueue`) không xóa nhầm dòng đang bay trên mạng; mặc định là no-op cho fake cũ.
    virtual void set_locked_prefix(size_t /*count*/) {}
    // Ghi thông điệp log chẩn đoán (`[Sync] ...`) ra Serial (trên ESP32) hoặc bộ đệm kiểm tra (trong test native).
    virtual void log(const std::string& message) = 0;
};

// ============================================================================
// CỤM 2: KHAI BÁO `BulkSyncEngine`, ENUM `State`, STRUCT `Config` & CONSTRUCTORS
// Móc nối: Điều phối luồng gửi bù không chặn (non-blocking) mỗi vòng `loop()` qua `tick()` và nhận phản hồi bất đồng bộ qua `on_message()`.
// ============================================================================

// Khai báo lớp `BulkSyncEngine` chứa toàn bộ máy trạng thái hữu hạn điều khiển quá trình gửi bù nhật ký offline lên MQTT.
class BulkSyncEngine {
public:
    // Định nghĩa 4 trạng thái cốt lõi của máy trạng thái: `IDLE` (rỗi/ngắt mạng), `SENDING` (chuẩn bị & gửi chunk, gồm cả pha phụ `WAIT_TIME` chờ NTP), `WAITING_ACK` (chờ `SYNC_ACK`/`WAIT_ACK`), và `BACKOFF` (tạm nghỉ 60s trước khi thử lại).
    enum class State { IDLE, SENDING, WAITING_ACK, BACKOFF };

    // Khai báo struct `Config` chứa các hằng số giới hạn chunk và thời gian chờ mặc định (có thể tùy biến khi chạy test để không phải chờ 60 giây thật).
    struct Config {
        // Giới hạn tối đa `100` dòng mỗi chunk theo đúng đặc tả trong `docs/mqtt-topic.md` Mục 3.5 để Backend xử lý lô ổn định.
        size_t   max_lines      = 100;
        // Giới hạn tối đa `6500` byte phần mảng bản ghi mỗi chunk nhằm chừa dư không gian cho metadata JSON, topic và header trong buffer MQTT 16384 byte của `PubSubClient`.
        size_t   max_bytes      = 6500;
        // Thời gian chờ tối đa `10000` ms (10 giây) kể từ lúc publish chunk để nhận `SYNC_ACK` từ Backend trước khi tính là timeout.
        uint32_t ack_timeout_ms = 10000;
        // Số lần thử gửi tối đa (`3` lần) cho cùng một chunk (tính cả lỗi `publish` lẫn `ack_timeout_ms`) trước khi chuyển sang `BACKOFF`.
        int      max_attempts   = 3;
        // Thời gian tạm nghỉ `60000` ms (60 giây) ở trạng thái `BACKOFF` trước khi thử đồng bộ lại; toàn bộ dữ liệu chưa ACK vẫn nằm an toàn trong hàng đợi.
        uint32_t backoff_ms     = 60000;
        // Đơn vị thời gian chờ NTP cơ sở `5000` ms (được nhân bội `* 12` = `60000` ms trong `send_next` làm ngưỡng timeout chờ đồng bộ giờ thực `WAIT_TIME`).
        uint32_t time_wait_ms   = 5000;
    };

    // Constructor nhận tham chiếu `SyncIo& io` và dùng bộ tham số `Config` mặc định của sản phẩm (`max_lines = 100`, `max_bytes = 6500`, `backoff_ms = 60000`).
    explicit BulkSyncEngine(SyncIo& io) : io_(io) {}
    // Constructor nạp chồng nhận cả `SyncIo& io` lẫn `const Config& cfg` tùy chỉnh (rất hữu ích trong unit test với timeout ngắn vài chục mili-giây).
    BulkSyncEngine(SyncIo& io, const Config& cfg) : io_(io), cfg_(cfg) {}
```

---

## 6. `bulk_sync_engine.h` — Vòng đời Public API (`on_connected`, `on_disconnected`, `tick`, `on_message` & Getters)

Cụm này chứa các phương thức công khai mà `main.cpp` / `MqttHandler` gọi trực tiếp theo sự kiện mạng và vòng lặp chính:
- `on_connected()` khởi động một đợt sync mới (reset `chunk_seq_ = 1`, `attempts_ = 0`, ước lượng `total_chunks_`, đặt `state_ = State::SENDING`).
- `on_disconnected()` đưa máy về `IDLE` và mở khóa tiền tố `set_locked_prefix(0)` ngay lập tức nhưng tuyệt đối không xóa dòng nào.
- `tick()` thúc đẩy máy trạng thái theo đồng hồ `io_.millis()`.
- `on_message()` đối chiếu `SYNC_ACK` theo `boot_session_id` và `chunk_seq`, xóa `pending_.lines_consumed` dòng đầu, mở khóa tiền tố, phân biệt `ACCEPTED` (ACK) với `REJECTED` (NACK — ghi log + tăng `rejected_chunks_` + bỏ qua chunk để tránh tắc hàng đợi).

```cpp
    // ========================================================================
    // CỤM 3: CÁC HÀM SỰ KIỆN & VÒNG LẶP CÔNG KHAI (`on_connected`, `on_disconnected`, `tick`, `on_message`)
    // Móc nối: Được `MqttHandler` gọi khi kết nối/ngắt kết nối/nhận tin nhắn trên topic `sync`, và được `loop()` gọi liên tục qua `tick()`.
    // ========================================================================

    // Hàm được gọi khi MQTT vừa kết nối (hoặc kết nối lại) thành công: khởi tạo lại chỉ số đợt đồng bộ mới và chuyển máy sang trạng thái `SENDING`.
    void on_connected() {
        // Đặt lại số thứ tự chunk về `1` cho đợt đồng bộ mới tính từ đầu hàng đợi.
        chunk_seq_ = 1;
        // Xóa bộ đếm số lần thử gửi của chunk hiện tại về `0`.
        attempts_ = 0;
        // Ước lượng tổng số chunk cần gửi dựa trên số dòng đang chờ trong `/offline_queue.jsonl` để điền trường `total_chunks` trong payload.
        total_chunks_ = estimate_total_chunks();
        // Chuyển trạng thái máy sang `State::SENDING` để ngay lần `tick()` kế tiếp bắt đầu kiểm tra NTP và đọc chunk đầu tiên.
        state_ = State::SENDING;
        // Đặt lại mốc thời gian thử kế tiếp về `0` (trạng thái sạch cho chu kỳ mới).
        next_try_ms_ = 0;
        // Đặt lại cờ `wait_started_ = false` để nếu chưa có NTP thì `send_next` bắt đầu đếm lại cửa sổ chờ `WAIT_TIME` từ đầu.
        wait_started_ = false;
    }

    // Hàm được gọi ngay khi mất kết nối MQTT: dừng quá trình gửi bù nhưng KHÔNG xóa bất kỳ dòng nào khỏi hàng đợi vì chưa nhận được ACK từ Backend.
    void on_disconnected() {
        // Đưa máy trạng thái về `State::IDLE` để `tick()` ngừng xử lý cho tới khi có sự kiện `on_connected()` tiếp theo.
        state_ = State::IDLE;
        // Xóa bộ đếm `pending_.lines_consumed` về `0` vì chunk đang chờ ACK (nếu có) chưa hoàn tất và cần được dựng lại sau khi có mạng.
        pending_.lines_consumed = 0;
        // Mở khóa tiền tố (`set_locked_prefix(0)`) vì không còn đang ở trạng thái `WAITING_ACK`, cho phép `OfflineQueue` vận hành cắt tỉa bình thường nếu offline kéo dài.
        io_.set_locked_prefix(0);
    }

    // Hàm được gọi liên tục trong mỗi vòng lặp `loop()` của firmware để kiểm tra đồng hồ và thúc đẩy chuyển trạng thái mà không block CPU.
    void tick() {
        // Đọc mốc thời gian đơn điệu hiện tại (`millis()`) một lần duy nhất cho toàn bộ nhánh xử lý trong lượt `tick()` này.
        const uint64_t now = io_.millis();
        // Rẽ nhánh xử lý dựa trên trạng thái hiện tại `state_` của máy trạng thái hữu hạn:
        switch (state_) {
            // Nhánh `State::IDLE`: hàng đợi đã trống hoặc MQTT đang ngoại tuyến, không làm gì thêm:
            case State::IDLE:
                // Thoát hàm `tick()` ngay lập tức, tiêu tốn gần như 0 chu kỳ CPU.
                return;
            // Nhánh `State::BACKOFF`: đang tạm nghỉ sau khi lỗi quá `max_attempts`, lỗi I/O hoặc chờ NTP quá lâu (`time_wait_ms * 12`):
            case State::BACKOFF:
                // Nếu thời gian nghỉ đã đạt đủ `cfg_.backoff_ms` (mặc định `60000` ms = 1 phút), gọi `on_connected()` để khởi động lại chu kỳ gửi từ `State::SENDING`.
                if (elapsed(now, backoff_started_) >= cfg_.backoff_ms) on_connected();
                // Kết thúc lượt `tick()` hiện tại sau khi kiểm tra điều kiện thoát `BACKOFF`.
                return;
            // Nhánh `State::WAITING_ACK` (chờ `SYNC_ACK` từ Backend cho chunk đã publish):
            case State::WAITING_ACK:
                // Kiểm tra nếu thời gian chờ tính từ `sent_at_` đã vượt quá `cfg_.ack_timeout_ms` (mặc định `10000` ms):
                if (elapsed(now, sent_at_) >= cfg_.ack_timeout_ms) {
                    // Ghi log cảnh báo quá hạn chờ ACK cho số thứ tự `chunk_seq_` hiện tại để phục vụ debug hiện trường.
                    io_.log("[Sync] Hết thời gian chờ ACK chunk " + std::to_string(chunk_seq_));
                    // Gọi `retry_or_backoff(now)` để mở khóa tiền tố, kiểm tra số lần thử và quyết định gửi lại hay chuyển sang `BACKOFF`.
                    retry_or_backoff(now);
                }
                // Kết thúc lượt `tick()` sau khi kiểm tra ngưỡng timeout ACK.
                return;
            // Nhánh `State::SENDING`: đang trong pha chuẩn bị (hoặc chờ NTP `WAIT_TIME`) và gửi chunk tiếp theo:
            case State::SENDING:
                // Gọi `send_next(now)` để kiểm tra đồng bộ giờ thực NTP, lập kế hoạch chunk từ hàng đợi và publish lên MQTT.
                send_next(now);
                // Kết thúc lượt `tick()` sau khi xử lý xong pha `SENDING`.
                return;
        }
    }

    // Hàm xử lý bản tin đến trên topic `v1/controllers/{mac}/sync` (bao gồm cả chunk do chính Gateway gửi bị broker dội lại — sẽ được lọc bỏ an toàn).
    void on_message(const std::string& payload) {
        // Khai báo struct `ack` để nhận kết quả phân tích bản tin `SYNC_ACK`.
        Ack ack;
        // Nếu máy không ở trạng thái `WAITING_ACK` hoặc `parse_ack(payload, ack)` trả về `false` (tức bản tin không phải `SYNC_ACK`, ví dụ echo chunk), bỏ qua ngay.
        if (state_ != State::WAITING_ACK || !parse_ack(payload, ack)) return;
        // Chỉ chấp nhận `SYNC_ACK` khớp đúng cả `boot_session_id` lẫn `chunk_seq_` đang chờ (chặn trường hợp ACK trễ của chunk cũ hoặc phiên cũ làm xóa nhầm dữ liệu).
        if (ack.session_id != pending_.session_id || ack.chunk_seq != chunk_seq_) return;
        // Gọi `remove_queue_lines` xóa đúng `pending_.lines_consumed` dòng đầu khỏi hàng đợi; nếu xóa file LittleFS thất bại, hàm đã tự chuyển sang `BACKOFF` nên thoát sớm (lúc này giữ nguyên lock).
        if (!remove_queue_lines(pending_.lines_consumed)) return;
        // Sau khi các dòng đầu đã bị cắt bỏ an toàn khỏi `/offline_queue.jsonl`, mở khóa tiền tố (`set_locked_prefix(0)`) ngay để giải phóng hàng đợi.
        io_.set_locked_prefix(0);

        // Phân biệt ACK (`ACCEPTED`) với NACK (`status != "ACCEPTED"`, tức `"REJECTED"` từ `EdgeSyncServiceImpl`):
        if (ack.status != "ACCEPTED") {
            // Backend từ chối (NACK) do chính nội dung/schema/mốc giờ của chunk nên gửi lại y nguyên cũng vô ích; chấp nhận bỏ qua chunk đã xóa này để hàng đợi không bị kẹt cứng tại đầu queue.
            // Ghi nhật ký lỗi chi tiết kèm `chunk_seq_` và `ack.reason` trả về từ Backend để phục vụ truy vết sau này.
            io_.log("[Sync] Chunk " + std::to_string(chunk_seq_) + " bị từ chối: " + ack.reason + " — bỏ qua chunk");
            // Tăng bộ đếm thống kê `rejected_chunks_` lên 1 phục vụ giám sát và kiểm thử unit test.
            rejected_chunks_++;
        }
        // Đặt lại `pending_.lines_consumed = 0` đánh dấu chunk hiện tại đã được giải quyết xong.
        pending_.lines_consumed = 0;
        // Tăng `chunk_seq_` lên 1 chuẩn bị đánh số cho chunk kế tiếp trong đợt sync.
        chunk_seq_++;
        // Đặt lại bộ đếm `attempts_ = 0` vì chunk mới sẽ có đủ `max_attempts` (3 lần) thử gửi mới.
        attempts_ = 0;
        // Chuyển trạng thái về `State::SENDING` để ở vòng `tick()` tiếp theo đọc và gửi ngay chunk kế tiếp (không cần chờ hết đợt).
        state_ = State::SENDING;
    }

    // Getter hằng trả về trạng thái hiện tại `state_` của máy trạng thái (dùng cho test và kiểm tra trạng thái từ `main.cpp`).
    State state() const { return state_; }
    // Getter hằng trả về số thứ tự `chunk_seq_` hiện đang xử lý hoặc sắp gửi tiếp theo.
    int chunk_seq() const { return chunk_seq_; }
    // Getter hằng trả về tổng số chunk bị Backend từ chối (`REJECTED` / NACK) từ lúc khởi tạo Engine.
    int rejected_chunks() const { return rejected_chunks_; }
```

---

## 7. `bulk_sync_engine.h` — Trạng thái nội bộ & Các hàm điều phối Private

Phần `private` nắm giữ toàn bộ trạng thái nội bộ của máy (`state_`, `pending_`, bộ đếm `attempts_`, các mốc thời gian đo timeout `sent_at_`, `backoff_started_`, `wait_began_`) cùng các hàm helper cốt lõi:
- `elapsed(now, since)`: phép trừ số nguyên không dấu `uint64_t` an toàn khi bộ đếm tràn số.
- `remove_queue_lines`: bọc `io_.remove_lines` và tự động fallback sang `BACKOFF` nếu LittleFS lỗi I/O.
- `send_next`: kiểm tra giờ thực NTP (chuyển pha chờ `WAIT_TIME` tối đa `cfg_.time_wait_ms * 12 = 60000ms` nếu chưa có NTP), dọn chunk chỉ toàn dòng hỏng mà không tốn băng thông MQTT, và kết thúc về `IDLE` + gọi `request_config()` khi queue sạch.
- `publish_pending`: ước lượng `boot_started_at_estimate`, **khóa tiền tố `set_locked_prefix(pending_.lines_consumed)` trước khi publish** và xử lý mở khóa nếu `publish` thất bại.
- `retry_or_backoff`: mở khóa tiền tố, gửi lại cùng `chunk_seq_` nếu `attempts_ < max_attempts` hoặc nghỉ `BACKOFF` (`60000ms`) nếu vượt ngưỡng.

```cpp
private:
    // ========================================================================
    // CỤM 4: CÁC BIẾN TRẠNG THÁI NỘI BỘ (`private` FIELDS)
    // Móc nối: Duy trì ngữ cảnh giữa các lần gọi `tick()` và `on_message()` không đồng bộ.
    // ========================================================================

    // Tham chiếu tới đối tượng thực thi `SyncIo` (tiêm qua constructor) dùng để đọc/xóa queue, publish MQTT, lấy giờ và ghi log.
    SyncIo& io_;
    // Bản sao cấu hình tham số ngưỡng chunk và timeout (mặc định dùng giá trị khởi tạo trong `struct Config`).
    Config cfg_;
    // Biến lưu trạng thái hiện tại của máy trạng thái hữu hạn (`State::IDLE` khi mới khởi tạo).
    State state_ = State::IDLE;
    // Kế hoạch của chunk hiện đang chuẩn bị gửi hoặc đang nằm ở trạng thái `WAITING_ACK` chờ phản hồi từ Backend.
    ChunkPlan pending_;
    // Số thứ tự chunk hiện tại trong đợt đồng bộ đang chạy (bắt đầu từ `1` theo hợp đồng Mục 3.5).
    int chunk_seq_ = 1;
    // Tổng số chunk ước lượng ban đầu khi `on_connected()` bắt đầu đợt sync (tối thiểu là `1`).
    int total_chunks_ = 1;
    // Số lần đã thử gửi đối với `chunk_seq_` hiện tại; đạt `cfg_.max_attempts` (`3`) sẽ đẩy máy sang `BACKOFF`.
    int attempts_ = 0;
    // Bộ đếm tích lũy số lượng chunk nhận phản hồi NACK (`status != "ACCEPTED"`) để thống kê và kiểm chứng trong test.
    int rejected_chunks_ = 0;
    // Mốc `millis()` tại thời điểm vừa gọi `publish` thành công, làm gốc tính `ack_timeout_ms` (`10000` ms).
    uint64_t sent_at_ = 0;
    // Mốc `millis()` lúc máy chuyển vào trạng thái `BACKOFF`, làm gốc tính thời gian nghỉ `backoff_ms` (`60000` ms).
    uint64_t backoff_started_ = 0;
    // Trường giữ chỗ mốc thời gian thử kế tiếp (được reset về `0` trong `on_connected()`).
    uint64_t next_try_ms_ = 0;
    // Cờ đánh dấu máy đã bước vào pha phụ chờ đồng bộ giờ thực NTP (`WAIT_TIME`) hay chưa để chỉ ghi log và chốt `wait_began_` đúng 1 lần.
    bool wait_started_ = false;
    // Mốc `millis()` lúc bắt đầu pha chờ NTP (`WAIT_TIME`), dùng để so sánh với ngưỡng `cfg_.time_wait_ms * 12` (`60000` ms).
    uint64_t wait_began_ = 0;

    // ========================================================================
    // CỤM 5: CÁC HÀM HELPER NỘI BỘ (`elapsed`, `remove_queue_lines`, `estimate_total_chunks`, `send_next`, `publish_pending`, `retry_or_backoff`)
    // Móc nối: Phân tách rõ bước đo thời gian, xóa file an toàn, chờ NTP (`WAIT_TIME`), khóa tiền tố (`set_locked_prefix`) và cơ chế thử lại/nghỉ (`BACKOFF`).
    // ========================================================================

    // Tính khoảng thời gian đã trôi qua giữa `now` và `since`; dùng phép trừ số nguyên không dấu `uint64_t` nên vẫn chính xác ngay cả khi bộ đếm tràn số.
    static uint64_t elapsed(uint64_t now, uint64_t since) { return now - since; }

    // Hàm bọc `io_.remove_lines(count)` kèm xử lý lỗi I/O LittleFS: nếu xóa thất bại, chuyển sang `BACKOFF` thay vì vòng lặp vô tận gây treo hoặc gửi trùng.
    bool remove_queue_lines(size_t count) {
        // Gọi tầng I/O xóa `count` dòng đầu khỏi `/offline_queue.jsonl`; nếu thành công thì trả `true` ngay.
        if (io_.remove_lines(count)) return true;
        // Ghi log cảnh báo khi thao tác ghi/cắt tệp trên Flash thất bại (ví dụ hệ thống tệp bận hoặc lỗi tạm thời).
        io_.log("[Sync] Không thể dọn hàng đợi, tạm nghỉ trước khi thử lại.");
        // Ghi nhận mốc thời gian hiện tại làm điểm bắt đầu pha nghỉ `BACKOFF`.
        backoff_started_ = io_.millis();
        // Chuyển trạng thái sang `State::BACKOFF` để tạm nghỉ `backoff_ms` (60s) rồi thử đồng bộ lại sau.
        state_ = State::BACKOFF;
        // Trả về `false` báo cho `on_message` dừng xử lý chuyển chunk kế tiếp.
        return false;
    }

    // Ước lượng tổng số chunk cần gửi khi bắt đầu đợt sync bằng phép chia làm tròn lên `ceil(pending_lines / max_lines)`.
    int estimate_total_chunks() {
        // Lấy tổng số dòng hiện đang chờ trong hàng đợi thông qua `io_.pending_lines()`.
        size_t pending = io_.pending_lines();
        // Bảo vệ mẫu số bằng `1` nếu `cfg_.max_lines == 0` để tránh lỗi chia cho 0; ngược lại dùng `cfg_.max_lines` (mặc định `100`).
        size_t per = cfg_.max_lines == 0 ? 1 : cfg_.max_lines;
        // Thực hiện phép chia nguyên làm tròn lên `(pending + per - 1) / per` và ép sang `int`.
        int n = static_cast<int>((pending + per - 1) / per);
        // Đảm bảo giá trị trả về tối thiểu luôn là `1` (tránh `total_chunks = 0` khi hàng đợi trống hoặc mới bắt đầu).
        return n < 1 ? 1 : n;
    }

    // Thực thi pha `SENDING`: kiểm tra đồng bộ giờ thực NTP (chờ tối đa `time_wait_ms * 12`), đọc & gom chunk từ queue rồi chuyển sang `publish_pending`.
    void send_next(uint64_t now) {
        // Nếu chưa có giờ thực (NTP chưa đồng bộ), ESP32 không thể nội suy `boot_started_at_estimate` hợp lệ cho Backend → phải chờ NTP, tuyệt đối không gửi.
        // Đọc thời gian epoch UTC hiện tại (mili-giây) thông qua `io_.now_epoch_ms()`.
        const int64_t epoch = io_.now_epoch_ms();
        // Nếu `epoch <= 0` nghĩa là thiết bị chưa nhận được thời gian thực từ NTP (rơi vào pha phụ `WAIT_TIME`):
        if (epoch <= 0) {
            // Ở lượt đầu tiên chưa có giờ NTP (`!wait_started_`), bật cờ `wait_started_ = true`, lưu mốc `wait_began_ = now` và ghi log chờ đồng bộ NTP.
            if (!wait_started_) { wait_started_ = true; wait_began_ = now; io_.log("[Sync] Chờ đồng bộ giờ NTP..."); }
            // Nếu tổng thời gian chờ NTP (`WAIT_TIME`) đã vượt ngưỡng `cfg_.time_wait_ms * 12` (`5000 * 12 = 60000` ms ≈ 1 phút) mà vẫn chưa có giờ thực:
            if (elapsed(now, wait_began_) >= cfg_.time_wait_ms * 12) {
                // Ghi nhận mốc `now` làm thời điểm bắt đầu tạm nghỉ `BACKOFF` trước khi thử lại ở chu kỳ sau.
                backoff_started_ = now;
                // Chuyển trạng thái sang `State::BACKOFF` (sau `60000` ms sẽ quay lại `on_connected()` để thử lại).
                state_ = State::BACKOFF;
            }
            // Thoát sớm `send_next` khi chưa có giờ thực hợp lệ để không gửi chunk với mốc thời gian năm 1970.
            return;
        }

        // Khi đã có giờ thực NTP (`epoch > 0`), đọc tối đa `cfg_.max_lines` (100) dòng đầu từ hàng đợi và gọi `plan_chunk` gom thành 1 `ChunkPlan` không vượt `cfg_.max_bytes` (6500 byte).
        ChunkPlan plan = plan_chunk(io_.read_lines(cfg_.max_lines), cfg_.max_lines, cfg_.max_bytes);
        // Nếu `plan.lines_consumed == 0` nghĩa là hàng đợi offline đã hoàn toàn trống:
        if (plan.lines_consumed == 0) {
            // Ghi nhật ký thông báo đã đồng bộ sạch hàng đợi và chuẩn bị xin cấu hình/rules mới nhất từ Cloud.
            io_.log("[Sync] Hàng đợi đã sạch, yêu cầu config/rules mới nhất.");
            // Gửi yêu cầu đồng bộ cấu hình/rules mới nhất thông qua `io_.request_config()`.
            io_.request_config();
            // Đưa máy trạng thái về `State::IDLE` kết thúc hoàn toàn đợt Bulk Sync hiện tại.
            state_ = State::IDLE;
            // Thoát khỏi `send_next` sau khi chuyển về `IDLE`.
            return;
        }
        // Nếu có đọc được dòng (`lines_consumed > 0`) nhưng `plan.entries.empty()` (tức toàn bộ các dòng đầu đều hỏng/cắt cụt nên không tạo được entry hợp lệ nào):
        if (plan.entries.empty()) {
            // Gọi `remove_queue_lines` xóa luôn `plan.lines_consumed` dòng rác đó khỏi `/offline_queue.jsonl` mà không gửi gói rỗng vô ích lên MQTT.
            remove_queue_lines(plan.lines_consumed);
            // Thoát sớm để ở lượt `tick()` sau đọc tiếp phần dữ liệu sạch phía sau trong hàng đợi.
            return;
        }
        // Lưu `plan` hợp lệ vào `pending_` để giữ nguyên `session_id` và `lines_consumed` phục vụ đối chiếu và xóa hàng đợi khi nhận `SYNC_ACK`.
        pending_ = plan;
        // Chuyển sang bước đóng gói JSON, khóa tiền tố và publish chunk lên MQTT.
        publish_pending(now, epoch);
    }

    // Đóng gói JSON chunk, khóa tiền tố `pending_.lines_consumed` dòng đầu, gọi `io_.publish` và chuyển sang chờ `SYNC_ACK` (hoặc xử lý thử lại nếu publish lỗi).
    void publish_pending(uint64_t now, int64_t epoch) {
        // Kiểm tra `pending_.session_id` có trùng với `boot_session_id` hiện tại hay không để chọn công thức ước lượng thời điểm boot chính xác nhất.
        const bool is_current = pending_.session_id == io_.current_boot_session_id();
        // Gọi `estimate_boot_epoch_ms` tính mốc epoch boot của phiên (dùng `io_.millis()` nếu là phiên hiện tại, hoặc `pending_.max_offset_ms` nếu là phiên cũ).
        const int64_t boot_ms = estimate_boot_epoch_ms(is_current, epoch, io_.millis(), pending_.max_offset_ms);
        // Nếu số chunk thực tế vượt quá ước lượng ban đầu `total_chunks_` (do tách ranh giới `boot_session_id` hoặc giới hạn `max_bytes`), nâng `total` tối thiểu bằng `chunk_seq_` để `chunk_seq <= total_chunks`.
        const int total = total_chunks_ < chunk_seq_ ? chunk_seq_ : total_chunks_;
        // Gọi `build_chunk_json` kết hợp `pending_`, chuỗi ISO-8601 UTC của `boot_ms`, `chunk_seq_` và `total` thành payload JSON hoàn chỉnh.
        const std::string json = build_chunk_json(pending_, format_iso8601_utc(boot_ms), chunk_seq_, total);

        // Tăng bộ đếm số lần thử `attempts_` của chunk hiện tại lên 1 trước khi gọi publish.
        attempts_++;
        // Lưu thời điểm gửi `sent_at_ = now` để pha `WAITING_ACK` đo chính xác ngưỡng timeout `cfg_.ack_timeout_ms` (10s).
        sent_at_ = now;
        // Khóa tiền tố `pending_.lines_consumed` dòng đầu TRƯỚC khi gọi `publish` để nếu có lệnh ghi offline mới gây cắt tỉa hàng đợi cũng không xóa mất các dòng đang chờ ACK.
        io_.set_locked_prefix(pending_.lines_consumed);
        // Thực hiện gửi payload JSON lên topic `v1/controllers/{mac}/sync`; nếu tầng MQTT từ chối gửi (`!io_.publish(json)`):
        if (!io_.publish(json)) {
            // Mở khóa tiền tố ngay lập tức (`set_locked_prefix(0)`) vì gói tin thực chất chưa rời thiết bị sang trạng thái `WAITING_ACK`.
            io_.set_locked_prefix(0);
            // Ghi nhật ký báo gửi MQTT thất bại cho `chunk_seq_` hiện tại.
            io_.log("[Sync] Publish chunk " + std::to_string(chunk_seq_) + " thất bại");
            // Gọi `retry_or_backoff(now)` để quyết định thử gửi lại ở tick sau hay chuyển sang nghỉ `BACKOFF`.
            retry_or_backoff(now);
            // Thoát sớm để không chuyển sang trạng thái `WAITING_ACK`.
            return;
        }
        // Khi `publish` thành công, chuyển máy trạng thái sang `State::WAITING_ACK` (`WAIT_ACK`) để chờ `SYNC_ACK` từ Backend trong tối đa `ack_timeout_ms`.
        state_ = State::WAITING_ACK;
    }

    // Hàm quyết định thử gửi lại hay tạm nghỉ `BACKOFF` khi hết thời gian chờ ACK (`ack_timeout_ms`) hoặc lỗi `publish`.
    void retry_or_backoff(uint64_t now) {
        // Luôn mở khóa tiền tố (`set_locked_prefix(0)`) khi thoát khỏi pha gửi/chờ ACK để giải phóng cơ chế bảo vệ hàng đợi trong lúc thử lại hoặc nghỉ.
        io_.set_locked_prefix(0);
        // Nếu số lần thử `attempts_` đã chạm hoặc vượt ngưỡng `cfg_.max_attempts` (`3` lần cho 1 chunk):
        if (attempts_ >= cfg_.max_attempts) {
            // Ghi log thông báo tạm nghỉ `BACKOFF` và khẳng định dữ liệu chưa ACK vẫn được bảo toàn nguyên vẹn trong `/offline_queue.jsonl`.
            io_.log("[Sync] Quá số lần thử, tạm nghỉ — dữ liệu vẫn nằm trong hàng đợi.");
            // Ghi nhận mốc `now` làm thời điểm bắt đầu đếm ngược `cfg_.backoff_ms` (`60000` ms).
            backoff_started_ = now;
            // Chuyển máy trạng thái sang `State::BACKOFF` để tạm ngừng gửi trong 60 giây trước khi `tick()` gọi lại `on_connected()`.
            state_ = State::BACKOFF;
        // Ngược lại, nếu vẫn còn lượt thử (`attempts_ < cfg_.max_attempts`):
        } else {
            // Quay về `State::SENDING` để ở vòng `tick()` tiếp theo đọc lại hàng đợi, cập nhật mốc giờ thực mới nhất và gửi lại cùng `chunk_seq_`.
            state_ = State::SENDING;
        }
    }
};

// Đóng không gian tên `bulk_sync` sau khi hoàn tất định nghĩa `SyncIo` và `BulkSyncEngine`.
}

// Kết thúc khối include guard `BULK_SYNC_ENGINE_H` của tệp `bulk_sync_engine.h`.
#endif
```
