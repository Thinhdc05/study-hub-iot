# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `offline_telemetry_filter.h` & `offline_queue.cpp`

Hai tệp này tạo thành tầng lọc nhiễu và lưu trữ bền vững ngoại tuyến (Task **E03** kết hợp nâng cấp ở commit `#77`) trên **ESP32 Gateway**. Khi kết nối MQTT tới Broker bị gián đoạn, vòng lặp chính `main.cpp` không ghi mù mọi lần đọc cảm biến xuống bộ nhớ Flash (vốn có tuổi thọ ghi/xóa hữu hạn và dung lượng phân vùng LittleFS chỉ ~188 KiB), mà đưa mẫu đọc qua `OfflineTelemetryFilter` (`offline_telemetry_filter.h`) để lọc theo ngưỡng **Deadband** (Change-of-Value) và chỉ chèn **Heartbeat** mỗi 5 phút (`"hb":1`) khi giá trị đứng yên. Những mẫu vượt lọc cùng các bản ghi lệnh điều khiển (`action`) từ `RuleEngine` hoặc thao tác thủ công sẽ được `OfflineQueue` (`offline_queue.cpp`) tuần tự hóa qua `offline_record.h` và ghi nối theo định dạng **JSON Lines (`.jsonl`)** vào `/offline_queue.jsonl`, đi kèm cơ chế **khóa tiền tố (`locked_prefix`)** bảo vệ lô đang chờ `SYNC_ACK` từ `BulkSyncEngine` (Task **E04**) và thuật toán **cắt tỉa phân tầng (`evict_for_space`)** ưu tiên xóa heartbeat và telemetry cũ trước khi động đến `action` tính tiền điện.

---

## 1. `offline_telemetry_filter.h` — Include Guards, Thư viện & Cấu trúc dữ liệu lọc (`SampleDecision`, `TelemetryFilterConfig`, `MetricMap`)

Cụm đầu của `offline_telemetry_filter.h` thiết lập hàng rào chống nạp trùng lặp header, khai báo các thư viện chuẩn C++ tương thích chéo giữa ESP32 (`ARDUINO`) và môi trường unit test trên PC (`pio test -e native`), đồng thời định nghĩa 3 kiểu dữ liệu nền tảng: `SampleDecision` (3 trạng thái quyết định lọc), `TelemetryFilterConfig` (ngưỡng deadband cho từng đại lượng vật lý) và `MetricMap` (tách riêng metric số và metric chuỗi/boolean).

```cpp
// ============================================================================
// CỤM 1: INCLUDE GUARDS & CÁC THƯ VIỆN CHUẨN C++ / ARDUINOJSON CHO BỘ LỌC NGOẠI TUYẾN
// Móc nối: Cho phép biên dịch cùng một mã nguồn bộ lọc trên cả ESP32 (Arduino) và PC (Native Unit Test `pio test -e native`).
// ============================================================================
// Kiểm tra macro `OFFLINE_TELEMETRY_FILTER_H` chưa được định nghĩa để ngăn trình biên dịch nạp lại file header này nhiều lần trong cùng đơn vị biên dịch.
#ifndef OFFLINE_TELEMETRY_FILTER_H
// Định nghĩa macro đánh dấu `OFFLINE_TELEMETRY_FILTER_H` ngay lần nạp đầu tiên nhằm khóa mọi lần `#include "offline_telemetry_filter.h"` tiếp theo.
#define OFFLINE_TELEMETRY_FILTER_H

// Nạp thư viện toán học chuẩn `<cmath>` để sử dụng `std::fabs` (tính độ lệch tuyệt đối), `std::isnan` và `std::isinf` (lọc giá trị số hỏng từ cảm biến).
#include <cmath>
// Nạp thư viện `<cstdint>` để dùng các kiểu số nguyên có độ rộng bit cố định (`uint8_t`, `uint64_t`), đảm bảo kích thước nhất quán giữa ESP32 32-bit và PC 64-bit.
#include <cstdint>
// Nạp container `<map>` để lưu bảng ánh xạ có thứ tự (`std::map<std::string, ...>`) cho các cặp metric và trạng thái baseline theo từng `device_id`.
#include <map>
// Nạp `<string>` để dùng `std::string` làm kiểu khóa và chuỗi chuẩn C++, tránh phụ thuộc vào lớp `String` của Arduino ở phần lõi thuật toán lọc.
#include <string>

// Kiểm tra cờ tiền xử lý `ARDUINO` (chỉ được định nghĩa tự động khi biên dịch firmware cho ESP32, tắt hoàn toàn khi chạy unit test native trên PC):
#ifdef ARDUINO
// Nạp thư viện `ArduinoJson.h` để hỗ trợ hàm tiện ích `extract_metrics_from_json` trích xuất trực tiếp các trường dữ liệu từ `JsonObjectConst` của telemetry.
#include <ArduinoJson.h>
// Kết thúc nhánh biên dịch dành riêng cho môi trường `ARDUINO` (ESP32 Firmware); nhánh test `native` sẽ truyền trực tiếp `MetricMap` không qua JSON.
#endif

// Mở không gian tên `offline_queue` nhằm gom nhóm bộ lọc `OfflineTelemetryFilter` cùng `OfflineQueue` và `offline_record.h`, tránh xung đột tên toàn cục.
namespace offline_queue {

// ============================================================================
// CỤM 2: QUYẾT ĐỊNH LỌC (`SampleDecision`), NGƯỠNG DEADBAND (`TelemetryFilterConfig`) & `MetricMap`
// Móc nối: `main.cpp` gọi `evaluate()` nhận `SampleDecision`, nếu khác `SKIP` sẽ gọi `OfflineQueue::push_telemetry(..., is_heartbeat)`.
// ============================================================================
// Khai báo `enum class` kiểu nền `uint8_t` (chỉ chiếm đúng 1 byte RAM) biểu diễn 3 kết quả đánh giá có thể xảy ra cho một mẫu telemetry vừa đọc lúc offline:
enum class SampleDecision : uint8_t {
    // Giá trị `0` (`SKIP`): mọi metric đều nằm gọn trong ngưỡng deadband và chưa tới hạn heartbeat 5 phút -> bỏ qua hoàn toàn, KHÔNG ghi xuống Flash.
    SKIP = 0,
    // Giá trị `1` (`RECORD_EVENT`): có ít nhất 1 metric thay đổi vượt deadband, là mẫu đầu tiên của đợt offline, hoặc `force_event == true` -> ghi bình thường.
    RECORD_EVENT = 1,
    // Giá trị `2` (`RECORD_HEARTBEAT`): giá trị cảm biến đứng yên suốt `heartbeat_interval_ms` (5 phút) -> ghi kèm cờ `"hb":1` để sau này ưu tiên cắt tỉa trước.
    RECORD_HEARTBEAT = 2
};

// Cấu trúc chứa các tham số ngưỡng Deadband mặc định (5 minutes heartbeat + 7 ngưỡng cảm biến) cho hệ thống phần cứng UPJ Grad IoT:
struct TelemetryFilterConfig {
    // Khoảng thời gian tối đa `300000ULL` ms (5 phút = 300.000 ms) giữ im lặng; quá hạn này mà chưa ghi mẫu nào thì phát 1 heartbeat báo thiết bị vẫn sống.
    uint64_t heartbeat_interval_ms = 300000ULL;
    // Ngưỡng deadband cho nhiệt độ (`temperature`, đơn vị °C trên DHT22): độ lệch tích lũy so với baseline phải đạt tối thiểu `0.5`°C mới ghi xuống Flash.
    double   temp_deadband = 0.5;
    // Ngưỡng deadband cho độ ẩm không khí (`humidity`, đơn vị % trên DHT22): phải lệch tối thiểu `2.0`% nhằm lọc dao động nhiễu nhỏ liên tục của cảm biến ẩm.
    double   humidity_deadband = 2.0;
    // Ngưỡng deadband cho nồng độ khí gas quy đổi (`gas_ppm`, đơn vị ppm): phải lệch tối thiểu `20.0` ppm mới xem là biến động thực sự cần lưu ngoại tuyến.
    double   gas_deadband = 20.0;
    // Ngưỡng deadband cho giá trị ADC thô của cảm biến gas MQ (`gas_adc`, dải `0..4095`): lệch `20.0` đơn vị ADC để loại nhiễu lượng tử hóa ADC 12-bit ESP32.
    double   gas_adc_deadband = 20.0;
    // Ngưỡng deadband cho cường độ ánh sáng (`light_lux`, đơn vị lux trên BH1750/LDR): phải thay đổi ít nhất `50.0` lux so với baseline mới kích hoạt ghi mẫu.
    double   lux_deadband = 50.0;
    // Ngưỡng deadband cho giá trị ADC thô của quang trở (`light_adc`, dải `0..4095`, tương đương ~50 lux): lệch `200.0` đơn vị ADC mới đáng ghi xuống Flash.
    double   light_adc_deadband = 200.0;
    // Ngưỡng deadband dự phòng (`1.0`) áp dụng tự động cho mọi metric số lạ khác chưa cấu hình riêng (ví dụ `voltage`, `current` hoặc metric mở rộng sau này).
    double   default_numeric_deadband = 1.0;
};

// Cấu trúc `MetricMap` tách biệt rõ dữ liệu số liên tục và dữ liệu chuỗi/rời rạc để áp dụng đúng luật so sánh (deadband số học vs so khớp chuỗi chính xác):
struct MetricMap {
    // Bản đồ `nums` lưu các metric kiểu số thực (`double`) như `temperature`, `humidity`, `gas_ppm`, phục vụ phép tính độ lệch `std::fabs(now - base) >= deadband`.
    std::map<std::string, double> nums;
    // Bản đồ `strs` lưu các metric kiểu chuỗi hoặc boolean quy đổi (như PIR `"DETECTED"`/`"CLEAR"` hoặc `"true"`/`"false"`), mọi thay đổi đều ghi ngay lập tức.
    std::map<std::string, std::string> strs;
};

// Khối hàm trích xuất JSON chỉ biên dịch trên ESP32 (`ARDUINO`) vì môi trường unit test native truyền trực tiếp `MetricMap` mà không cần `ArduinoJson`:
#ifdef ARDUINO
// Hàm `inline` chuyển đổi toàn bộ cặp khóa/giá trị từ `JsonObjectConst obj` (payload telemetry) vào tham chiếu `MetricMap& out` để đưa vào `evaluate()`:
inline void extract_metrics_from_json(JsonObjectConst obj, MetricMap& out) {
    // Xóa sạch map `nums` trước khi nạp để đảm bảo an toàn tuyệt đối nếu caller tái sử dụng cùng một biến `MetricMap` qua nhiều chu kỳ đọc cảm biến.
    out.nums.clear();
    // Xóa sạch map `strs` tương ứng với `nums` nhằm tránh sót lại các khóa chuỗi cũ của một thiết bị khác từ lượt gọi trước.
    out.strs.clear();
    // Duyệt tuần tự từng cặp khóa-giá trị (`JsonPairConst kv`) có trong đối tượng JSON telemetry đầu vào từ cảm biến:
    for (JsonPairConst kv : obj) {
        // Lấy con trỏ chuỗi C thuần (`const char*`) của tên metric để kiểm tra hợp lệ và làm khóa chèn vào `std::map`.
        const char* key = kv.key().c_str();
        // Bỏ qua ngay nếu `key` là `nullptr` hoặc chuỗi rỗng `""` nhằm ngăn tạo phần tử rác vô nghĩa bên trong `MetricMap`.
        if (key == nullptr || key[0] == '\0') continue;
        // Lấy giá trị đa hình bất biến (`JsonVariantConst`) gắn với `key` hiện tại để phân loại đúng kiểu dữ liệu JSON (bool, số thực hay chuỗi).
        JsonVariantConst val = kv.value();
        // Nhánh 1: nếu giá trị JSON là kiểu luận lý `bool` (ví dụ trạng thái đóng/mở hoặc công tắc nhị phân):
        if (val.is<bool>()) {
            // Quy đổi `bool` thành chuỗi `"true"` hoặc `"false"` và lưu vào `strs` vì đây là biến cố rời rạc (mọi lần đảo bit đều phải ghi ngay).
            out.strs[key] = val.as<bool>() ? "true" : "false";
        // Nhánh 2: nếu giá trị JSON có thể đọc như số thực `double` (bao gồm cả các số nguyên `int`/`long` trong `ArduinoJson`):
        } else if (val.is<double>()) {
            // Ép kiểu `JsonVariantConst` sang `double` để chuẩn bị kiểm tra tính hữu hạn (`isnan`/`isinf`) trước khi lưu vào bản đồ số `nums`.
            double num = val.as<double>();
            // Kiểm tra số đọc được KHÔNG phải `NaN` (lỗi đọc cảm biến DHT/I2C) và KHÔNG phải `Infinity` (chia cho 0) trước khi đưa vào `out.nums`:
            if (!std::isnan(num) && !std::isinf(num)) {
                // Ghi cặp `(key, num)` hợp lệ vào `out.nums` để `OfflineTelemetryFilter::evaluate` đối chiếu theo ngưỡng deadband của `key`.
                out.nums[key] = num;
            }
        // Nhánh 3: nếu giá trị JSON là chuỗi ký tự (`const char*`, ví dụ trạng thái cảm biến chuyển động PIR `"DETECTED"` hoặc `"CLEAR"`):
        } else if (val.is<const char*>()) {
            // Trích xuất con trỏ chuỗi C từ `val`; `as<const char*>()` có thể trả `nullptr` nếu chuỗi nội bộ rỗng/lỗi nên cần kiểm tra bên dưới.
            const char* s = val.as<const char*>();
            // Gán chuỗi vào `out.strs[key]`, dùng chuỗi rỗng `""` làm giá trị dự phòng an toàn nếu `s == nullptr` để tránh crash `std::string(nullptr)`.
            out.strs[key] = (s != nullptr) ? s : "";
        }
    }
}
// Kết thúc phạm vi `#ifdef ARDUINO` bao quanh hàm tiện ích `extract_metrics_from_json`; trên môi trường `native`, caller tự điền `MetricMap`.
#endif
```

---

## 2. `offline_telemetry_filter.h` — Lớp `OfflineTelemetryFilter`: Đánh giá Deadband, Heartbeat 5 phút, `force_event` & Commit Baseline

Cụm này cài đặt toàn bộ logic lọc **Change-of-Value** có ghi nhớ trạng thái gốc (**baseline**). Điểm thiết kế then chốt là **tách đôi `evaluate()` (chỉ đọc `const`) và `commit()` (cập nhật baseline)**: nếu `OfflineQueue::push_telemetry()` ghi Flash thất bại (ví dụ hàng đợi toàn `action` và không thể cắt tỉa), `commit()` không được gọi nên baseline vẫn giữ nguyên giá trị cũ đã thực sự lưu trên Flash, không bị trôi sai.

```cpp
// ============================================================================
// CỤM 3: LỚP `OfflineTelemetryFilter` — ĐÁNH GIÁ MẪU (`evaluate`) & XÁC NHẬN BASELINE (`commit`)
// Móc nối: `evaluate()` nhận `force_event` từ `RuleEngine::process_reading()`; chỉ gọi `commit()` sau khi `OfflineQueue::push_telemetry()` trả `true`.
// ============================================================================
/**
 * @brief Bộ lọc Change-of-Value (Deadband) + Heartbeat trước khi ghi telemetry offline xuống Flash.
 *
 * So sánh mẫu hiện tại với MẪU ĐÃ GHI THÀNH CÔNG GẦN NHẤT (baseline) của cùng device_id,
 * nên hiện tượng trôi chậm (vd +0.1°C mỗi 5s) vẫn được ghi lại ngay khi độ lệch tích lũy
 * đạt ngưỡng deadband.
 */
// Khai báo lớp `OfflineTelemetryFilter` đóng gói cấu hình `cfg_` và bảng trạng thái baseline `baselines_` tách biệt theo từng `device_id`:
class OfflineTelemetryFilter {
// Bắt đầu vùng giao diện công khai (`public`) phục vụ `main.cpp` trên ESP32 và các bài unit test `test_offline_queue`:
public:
    // Hàm tạo `explicit` (ngăn ép kiểu ngầm) nhận cấu hình `TelemetryFilterConfig`, mặc định khởi tạo `TelemetryFilterConfig{}`:
    explicit OfflineTelemetryFilter(const TelemetryFilterConfig& cfg = TelemetryFilterConfig{})
        // Sao chép cấu hình `cfg` vào biến thành viên `cfg_` qua member initializer list (khởi tạo trực tiếp trước khi vào thân hàm tạo rỗng).
        : cfg_(cfg) {}

    // Khai báo hàm thành viên `evaluate(...) const` thuần chỉ đọc (không tự ý sửa `baselines_`), trả về `SampleDecision` cho mẫu vừa đọc:
    SampleDecision evaluate(const std::string& device_id, // Định danh duy nhất của thiết bị gửi telemetry để tra cứu đúng `DeviceBaseline` riêng biệt trong `baselines_`.
                            const MetricMap& metrics, // Tập hợp các metric số (`nums`) và chuỗi (`strs`) vừa trích xuất từ payload cảm biến ở chu kỳ đọc hiện tại.
                            uint64_t now_ms, // Mốc thời gian hiện tại (tính bằng millisecond, thường từ `millis()`/`offset_ms`) dùng để đối chiếu chu kỳ heartbeat 5 phút.
                            bool force_event = false) const { // Cờ ép ghi ngay (`true` khi `RuleEngine::process_reading()` vừa đổi trạng thái ngưỡng), mặc định là `false`.
        // Tra cứu `device_id` trong bảng `baselines_` để biết thiết bị này đã từng ghi mẫu nào thành công trong đợt mất mạng hiện tại chưa:
        auto it = baselines_.find(device_id);
        // Điều kiện 1: Nếu chưa có mục nào cho `device_id` hoặc cờ `has_recorded == false` (mẫu đầu tiên kể từ khi offline hoặc sau `reset()`):
        if (it == baselines_.end() || !it->second.has_recorded) {
            // Bắt buộc trả `RECORD_EVENT` để ghi lại mẫu đầu tiên làm điểm neo (`baseline`) cho các phép so sánh độ lệch deadband về sau.
            return SampleDecision::RECORD_EVENT;
        }
        // Điều kiện 2: Nếu `force_event == true` (Rule Engine cục bộ tại Gateway vừa kích hoạt hoặc chuyển trạng thái ngưỡng luật tự động):
        if (force_event) {
            // Ép trả `RECORD_EVENT` ngay lập tức (bất chấp deadband) để biểu đồ telemetry trên Cloud sau khi đồng bộ khớp đúng thời điểm với bản ghi `action`.
            return SampleDecision::RECORD_EVENT;
        }

        // Lấy tham chiếu hằng `base` tới `DeviceBaseline` của thiết bị này để rút gọn cú pháp và tránh sao chép `MetricMap` ở các vòng kiểm tra bên dưới:
        const DeviceBaseline& base = it->second;

        // Kiểm tra tất cả metric số (bất kỳ metric nào vượt deadband hoặc mới xuất hiện → RECORD_EVENT)
        // Duyệt tuần tự từng cặp `(tên_metric, giá_trị_hiện_tại)` trong bản đồ số `metrics.nums` của mẫu mới đọc:
        for (const auto& kv : metrics.nums) {
            // Tìm xem khóa `kv.first` (tên metric số) đã tồn tại trong `base.metrics.nums` của mẫu đã ghi thành công gần nhất hay chưa:
            auto bit = base.metrics.nums.find(kv.first);
            // Nếu metric số này mới xuất hiện lần đầu so với baseline trước đó (chưa có trong `base.metrics.nums`):
            if (bit == base.metrics.nums.end()) {
                // Trả `RECORD_EVENT` ngay lập tức để bổ sung đầy đủ trường dữ liệu mới xuất hiện của thiết bị xuống hàng đợi Flash.
                return SampleDecision::RECORD_EVENT;
            }
            // Tính trị tuyệt đối hiệu giữa giá trị hiện tại `kv.second` và giá trị baseline `bit->second`, đối chiếu với ngưỡng `deadband_for(kv.first)`:
            if (std::fabs(kv.second - bit->second) >= deadband_for(kv.first)) {
                // Nhờ so với baseline đã ghi (thay vì mẫu liền kề), hiện tượng trôi chậm (+0.1°C nhiều lần) sẽ tích lũy đủ ngưỡng và kích hoạt `RECORD_EVENT`.
                return SampleDecision::RECORD_EVENT;
            }
        }

        // Kiểm tra tất cả metric rời rạc / chuỗi (vd PIR motion "DETECTED" <-> "CLEAR")
        // Duyệt tuần tự từng cặp `(tên_metric, giá_trị_chuỗi)` trong bản đồ chuỗi `metrics.strs` của mẫu mới đọc:
        for (const auto& kv : metrics.strs) {
            // Tìm tên metric chuỗi tương ứng trong `base.metrics.strs` của lần ghi thành công gần nhất:
            auto bit = base.metrics.strs.find(kv.first);
            // Nếu đây là metric chuỗi mới xuất hiện HOẶC giá trị chuỗi hiện tại khác với giá trị ở baseline (`bit->second != kv.second`):
            if (bit == base.metrics.strs.end() || bit->second != kv.second) {
                // Mọi biến đổi rời rạc (ví dụ PIR chuyển trạng thái hoặc công tắc đảo chiều) đều là sự kiện quan trọng -> trả `RECORD_EVENT` ngay lập tức.
                return SampleDecision::RECORD_EVENT;
            }
        }

        // Nếu toàn bộ metric đều ổn định: kiểm tra `now_ms >= base.last_recorded_ms` (chống tràn/lệch ngược đồng hồ) và khoảng thời gian đã đạt 5 phút:
        if (now_ms >= base.last_recorded_ms &&
            // Tính hiệu thời gian trôi qua kể từ lần ghi thành công cuối cùng và đối chiếu với `cfg_.heartbeat_interval_ms` (300.000 ms = 5 phút):
            (now_ms - base.last_recorded_ms) >= cfg_.heartbeat_interval_ms) {
            // Trả `RECORD_HEARTBEAT` để `OfflineQueue` ghi một mẫu đánh dấu `"hb":1` báo Cloud thiết bị vẫn sống mà vẫn dễ bị cắt tỉa trước khi đầy.
            return SampleDecision::RECORD_HEARTBEAT;
        }

        // Nếu không vượt deadband, không có `force_event`, không đổi chuỗi và chưa tới hạn heartbeat -> trả `SKIP` để không ghi Flash vô ích.
        return SampleDecision::SKIP;
    }

    /** Chỉ gọi sau khi push_telemetry() ghi file thành công. */
    // Hàm `commit` cập nhật lại baseline của `device_id`; chỉ được phép gọi khi `OfflineQueue::push_telemetry()` thực sự ghi thành công xuống Flash:
    void commit(const std::string& device_id, const MetricMap& metrics, uint64_t now_ms) {
        // Truy cập (hoặc tạo mới nếu chưa có) bản ghi `DeviceBaseline` tương ứng với `device_id` trong bảng `baselines_`:
        DeviceBaseline& base = baselines_[device_id];
        // Đánh dấu thiết bị này đã có ít nhất 1 mẫu được lưu bền vững vào tệp `/offline_queue.jsonl` trên LittleFS.
        base.has_recorded = true;
        // Lưu lại mốc thời gian `now_ms` của lần ghi thành công này làm gốc tính chu kỳ `heartbeat_interval_ms` 5 phút tiếp theo.
        base.last_recorded_ms = now_ms;
        // Sao chép toàn bộ `metrics` vừa ghi thành công làm baseline mới cho các phép so sánh `evaluate()` ở các chu kỳ đọc cảm biến sau.
        base.metrics = metrics;
    }

    // Xóa toàn bộ `baselines_` của mọi thiết bị; được `main.cpp` gọi khi MQTT nối lại (hoặc sau sync) để đợt mất mạng tiếp theo bắt đầu mốc mới sạch sẽ:
    void reset() { baselines_.clear(); }

    // Xóa riêng baseline của một `device_id` cụ thể (hữu ích khi gỡ/thay đổi cấu hình cảm biến hoặc reset trạng thái riêng thiết bị đó):
    void reset_device(const std::string& device_id) { baselines_.erase(device_id); }

    // Hàm tra cứu ngưỡng deadband phù hợp theo tên trường `metric` từ cấu hình `cfg_` đang áp dụng cho bộ lọc:
    double deadband_for(const std::string& metric) const {
        // Nếu tên metric là `"temperature"` (cảm biến nhiệt độ DHT22), trả về `cfg_.temp_deadband` (mặc định `0.5` °C).
        if (metric == "temperature") return cfg_.temp_deadband;
        // Nếu tên metric là `"humidity"` (cảm biến độ ẩm DHT22), trả về `cfg_.humidity_deadband` (mặc định `2.0` %).
        if (metric == "humidity") return cfg_.humidity_deadband;
        // Nếu tên metric là `"gas_ppm"` (nồng độ khí gas quy đổi), trả về `cfg_.gas_deadband` (mặc định `20.0` ppm).
        if (metric == "gas_ppm") return cfg_.gas_deadband;
        // Nếu tên metric là `"gas_adc"` (giá trị ADC thô cảm biến MQ), trả về `cfg_.gas_adc_deadband` (mặc định `20.0` đơn vị ADC).
        if (metric == "gas_adc") return cfg_.gas_adc_deadband;
        // Nếu tên metric là `"light_lux"` (cường độ sáng đơn vị lux), trả về `cfg_.lux_deadband` (mặc định `50.0` lux).
        if (metric == "light_lux") return cfg_.lux_deadband;
        // Nếu tên metric là `"light_adc"` (giá trị ADC thô quang trở), trả về `cfg_.light_adc_deadband` (mặc định `200.0` đơn vị ADC).
        if (metric == "light_adc") return cfg_.light_adc_deadband;
        // Mọi tên metric số khác chưa định nghĩa riêng đều rơi về ngưỡng mặc định `cfg_.default_numeric_deadband` (`1.0`).
        return cfg_.default_numeric_deadband;
    }

    // Getter trả về tham chiếu hằng tới cấu hình `cfg_` hiện hành để module gọi ngoài có thể đọc ngưỡng deadband hoặc chu kỳ heartbeat đang dùng:
    const TelemetryFilterConfig& config() const { return cfg_; }

// Vùng dữ liệu nội bộ (`private`) giấu cấu trúc lưu trữ baseline khỏi caller bên ngoài, bảo đảm chỉ cập nhật qua `commit()`/`reset()`:
private:
    // Cấu trúc `DeviceBaseline` lưu trạng thái mẫu đã ghi thành công gần nhất của một thiết bị riêng lẻ trong đợt offline hiện tại:
    struct DeviceBaseline {
        // Cờ cho biết thiết bị đã từng ghi ít nhất 1 mẫu thành công chưa (`false` khi mới khởi động hoặc ngay sau khi gọi `reset()`).
        bool has_recorded = false;
        // Mốc thời gian `now_ms` của lần ghi thành công gần nhất (dùng làm gốc tính bộ đếm 5 phút `heartbeat_interval_ms`).
        uint64_t last_recorded_ms = 0;
        // Bản sao `MetricMap` chứa giá trị số và chuỗi của lần ghi thành công gần nhất để tính độ lệch tích lũy trong `evaluate()`.
        MetricMap metrics;
    };

    // Bản sao cấu hình các ngưỡng deadband và chu kỳ heartbeat truyền vào lúc khởi tạo `OfflineTelemetryFilter`.
    TelemetryFilterConfig cfg_;
    // Bảng ánh xạ `device_id -> DeviceBaseline` lưu trạng thái lọc độc lập cho từng cảm biến mà Gateway quản lý khi mất kết nối.
    std::map<std::string, DeviceBaseline> baselines_;
};

// Đóng không gian tên `offline_queue` bao bọc toàn bộ các kiểu dữ liệu `SampleDecision`, `TelemetryFilterConfig`, `MetricMap` và lớp `OfflineTelemetryFilter`.
}  // Đóng namespace `offline_queue` kết thúc phạm vi định nghĩa bộ lọc telemetry ngoại tuyến trong tệp header này.

// Kết thúc include guard `OFFLINE_TELEMETRY_FILTER_H`, đóng khối bảo vệ `#ifndef` ở đầu tệp để hoàn tất tệp `offline_telemetry_filter.h`.
#endif  // Đóng khối `#ifndef OFFLINE_TELEMETRY_FILTER_H` bảo vệ chống nạp trùng lặp tệp header bộ lọc telemetry ngoại tuyến.
```

---

## 3. `offline_queue.cpp` — Nhóm 1: Khai báo Include, Trích xuất Metadata JSONL (`parse_line_meta`) & Thuật toán Cắt tỉa Phân tầng (`compute_eviction_plan`)

Phần đầu của `offline_queue.cpp` định nghĩa các helper nội bộ trong `namespace` ẩn danh (chỉ thấy trong đơn vị biên dịch này). Điểm tinh tế ở đây là `parse_line_meta` dùng tìm chuỗi trực tiếp trên dòng JSONL thay vì parse cả `JsonDocument` cho 400 dòng (tránh phân mảnh Heap và hết RAM ESP32), sau đó `compute_eviction_plan` lập kế hoạch cắt tỉa 4 tầng bảo vệ tuyệt đối vùng `[0, locked_prefix)` đang chờ `SYNC_ACK` và bảo toàn bản ghi `action` dùng để tính tiền điện năng.

```cpp
// ============================================================================
// CỤM 1: INCLUDE HEADER `offline_queue.h`, STL & THƯ VIỆN FILE I/O ĐA NỀN TẢNG (LITTLEFS VS NATIVE)
// Móc nối: Hỗ trợ chạy trơn tru trên LittleFS (ESP32) lẫn filesystem PC (Windows/Linux cho unit test `pio test -e native`).
// ============================================================================
// Nạp header `offline_queue.h` khai báo lớp `OfflineQueue`, hằng `MAX_QUEUE_RECORDS = 400`, `TRIM_BATCH_SIZE = 50` và các hàm từ `offline_record.h`.
#include "offline_queue.h"

// Nạp `<algorithm>` để sử dụng `std::min` (chặn `locked_prefix` không vượt quá số phần tử `n`) và `std::max` (đảm bảo `goal >= 1`).
#include <algorithm>
// Nạp `<map>` để thống kê số lượng telemetry hiện có theo từng `device_id` (`dev_tele_counts`), giúp bảo vệ mẫu cuối của cảm biến mất tín hiệu.
#include <map>

// Kiểm tra nếu đang biên dịch cho vi điều khiển ESP32 (`ARDUINO`) thì dùng hệ thống file Flash LittleFS:
#ifdef ARDUINO
// Nạp thư viện `LittleFS.h` để đọc/ghi/xóa/đổi tên tệp `/offline_queue.jsonl` trên phân vùng Flash 188 KiB của ESP32.
#include <LittleFS.h>
// Ngược lại, khi biên dịch trên máy tính (`native` environment để chạy unit test bằng GoogleTest/Unity):
#else
// Nạp `<fstream>` cung cấp `std::ifstream` và `std::ofstream` để đọc ghi file hàng đợi trên ổ đĩa PC tương đương LittleFS.
#include <fstream>
// Nạp `<cstdio>` để dùng `std::remove` và `std::rename` (trên POSIX/Linux) khi dọn file hoặc thay thế file `.tmp`.
#include <cstdio>
// Trên hệ điều hành Windows (`_WIN32`), `std::rename` sẽ thất bại nếu file đích đang tồn tại, nên cần nạp API Win32 riêng:
#ifdef _WIN32
// Nạp `<windows.h>` để dùng `MoveFileExA(..., MOVEFILE_REPLACE_EXISTING)` thay thế nguyên tử file `.tmp` đè lên file hàng đợi cũ trên Windows.
#include <windows.h>
// Kết thúc nhánh kiểm tra hệ điều hành Windows (`_WIN32`) dành cho hàm `MoveFileExA` trong nhánh `native`.
#endif
// Kết thúc nhánh `#ifdef ARDUINO` / `#else` phân tách thư viện File I/O giữa ESP32 LittleFS và PC filesystem.
#endif

// Mở không gian tên `offline_queue` chứa toàn bộ cài đặt các phương thức của lớp `OfflineQueue` và helper nội bộ.
namespace offline_queue {

// Mở không gian tên ẩn danh (`anonymous namespace`) để giới hạn phạm vi liên kết nội bộ (`internal linkage`) cho `LineMeta`, `parse_line_meta` và `compute_eviction_plan`.
namespace {

// ============================================================================
// CỤM 2: CẤU TRÚC `LineMeta` & HÀM `parse_line_meta` (TRÍCH XUẤT METADATA SIÊU NHẸ KHÔNG TỐN HEAP)
// Móc nối: Được `evict_for_space` gọi 1 lần cho mỗi dòng khi file chạm trần `MAX_QUEUE_RECORDS` (400 dòng).
// ============================================================================
// Cấu trúc tóm tắt 3 thông tin tối thiểu của một dòng JSONL để phục vụ thuật toán quyết định cắt tỉa mà không cần giữ 400 chuỗi JSON trong RAM:
struct LineMeta {
    // Cờ `true` nếu dòng này thuộc loại `"type":"action"` (bản ghi bật/tắt thiết bị cần bảo vệ tối đa vì liên quan tới tính hóa đơn điện).
    bool is_action = false;
    // Cờ `true` nếu dòng này là telemetry nhịp tim (`"hb":1`) được `OfflineTelemetryFilter` phát ra mỗi 5 phút lúc cảm biến đứng yên.
    bool is_heartbeat = false;
    // Chuỗi `device_id` trích ra từ dòng JSONL để đếm số telemetry còn lại của từng thiết bị (`dev_tele_counts`), bảo vệ mẫu cuối của sensor bị đứt.
    std::string device_id;
};

// Hàm phân tích chuỗi nhẹ: quét trực tiếp `std::string` để điền `LineMeta` thay vì khởi tạo `DynamicJsonDocument` gây phân mảnh heap trên ESP32:
LineMeta parse_line_meta(const std::string& line) {
    // Khởi tạo biến kết quả `meta` với các giá trị mặc định an toàn (`is_action = false`, `is_heartbeat = false`, `device_id = ""`).
    LineMeta meta;
    // Kiểm tra dòng có chứa chuỗi `"type":"action"` do `serialize_action_line()` sinh ra hay không để phân biệt `action` với `telemetry`.
    meta.is_action = (line.find("\"type\":\"action\"") != std::string::npos);
    // Chỉ telemetry mới có cờ `"hb":1`; kiểm tra thêm `!meta.is_action` để tránh nhận nhầm nếu payload của một `action` vô tình chứa chuỗi tương tự.
    meta.is_heartbeat = (!meta.is_action && line.find("\"hb\":1") != std::string::npos);
    // Khai báo chuỗi khóa tìm kiếm `"device_id":"` khớp chính xác định dạng JSON được xuất ra bởi `offline_record.h`.
    const std::string key = "\"device_id\":\"";
    // Tìm vị trí xuất hiện đầu tiên của khóa `"device_id":"` trong dòng JSONL hiện tại bằng `std::string::find`.
    const size_t pos = line.find(key);
    // Nếu tìm thấy khóa `device_id` trong dòng (`pos != std::string::npos`) thì tiến hành trích xuất giá trị chuỗi bên trong dấu ngoặc kép:
    if (pos != std::string::npos) {
        // Tính chỉ số bắt đầu của giá trị ID ngay sau dấu ngoặc kép mở của chuỗi khóa `"device_id":"`.
        const size_t start = pos + key.size();
        // Tìm dấu ngoặc kép đóng `"` tiếp theo kể từ vị trí `start` để xác định chính xác điểm kết thúc của `device_id`.
        const size_t end = line.find('"', start);
        // Nếu tìm thấy dấu ngoặc kép đóng hợp lệ (`end != std::string::npos`), cắt lấy phần ID bên trong:
        if (end != std::string::npos) {
            // Cắt lấy chuỗi con từ `start` với độ dài `end - start` và gán vào `meta.device_id` phục vụ đếm theo từng thiết bị.
            meta.device_id = line.substr(start, end - start);
        }
    }
    // Trả về cấu trúc `meta` gọn nhẹ cho `evict_for_space()` đưa vào `std::vector<LineMeta>`.
    return meta;
}

// ============================================================================
// CỤM 3: CẤU TRÚC `EvictionPlan` & THUẬT TOÁN CẮT TỈA PHÂN TẦNG (`compute_eviction_plan`)
// Móc nối: Bảo vệ vùng `[0, locked_prefix)` đang chờ `SYNC_ACK` và cắt theo 4 tầng: Tier 1a -> Tier 1b -> Tier 2a -> Tier 2b -> Tier 3.
// ============================================================================
// Cấu trúc kết quả lập kế hoạch cắt tỉa trả về từ `compute_eviction_plan` để `evict_for_space` thực thi ở lượt đọc file thứ 2:
struct EvictionPlan {
    // Mảng bit `drop` dài bằng số dòng file: `drop[i] == true` báo hiệu vòng chép file `.tmp` phải bỏ qua dòng thứ `i`.
    std::vector<bool> drop;
    // Tổng số dòng telemetry dự kiến sẽ bị xóa theo kế hoạch để cộng dồn vào bộ đếm thống kê `dropped_telemetry`.
    size_t telemetry_dropped = 0;
    // Tổng số dòng action dự kiến sẽ bị xóa theo kế hoạch để cộng dồn vào bộ đếm thống kê `dropped_actions`.
    size_t actions_dropped = 0;
    // Cờ xác nhận kế hoạch có giải phóng được ít nhất 1 chỗ cho bản ghi mới hay không (`false` nếu toàn bộ vùng mở khóa là `action` và incoming là `telemetry`).
    bool can_proceed = false;
};

// Hàm thuần tính toán kế hoạch cắt tỉa phân tầng trên danh sách `metas` đã thu thập từ tệp `/offline_queue.jsonl`:
EvictionPlan compute_eviction_plan(const std::vector<LineMeta>& metas, // Danh sách metadata của toàn bộ các dòng hiện có trong file hàng đợi từ đầu đến cuối.
                                   size_t locked_prefix, // Số dòng ở đầu file đang được `BulkSyncEngine` khóa cứng chờ `SYNC_ACK`, tuyệt đối không được cắt tỉa.
                                   size_t target_evict, // Số lượng bản ghi mục tiêu muốn giải phóng trong một đợt cắt tỉa (thường là `TRIM_BATCH_SIZE = 50`).
                                   bool incoming_is_action) { // Cờ `true` nếu bản ghi sắp đẩy vào là `action`, `false` nếu bản ghi sắp vào là `telemetry`.
    // Khởi tạo đối tượng `plan` mặc định (`telemetry_dropped = 0`, `actions_dropped = 0`, `can_proceed = false`).
    EvictionPlan plan;
    // Lưu tổng số dòng hiện có trong `metas` vào biến cục bộ `n` để dùng xuyên suốt các vòng lặp bên dưới.
    const size_t n = metas.size();
    // Khởi tạo vector `plan.drop` gồm `n` phần tử đều mang giá trị `false` (mặc định giữ lại mọi dòng nếu không bị chọn xóa).
    plan.drop.assign(n, false);
    // Tính chỉ số bắt đầu được phép xét cắt tỉa (`start_idx`), kẹp bởi `n` để tránh vượt biên nếu `locked_prefix > n`:
    const size_t start_idx = std::min(locked_prefix, n);
    // Nếu `start_idx >= n` tức là toàn bộ hàng đợi hiện tại đều nằm trong vùng khóa chờ `SYNC_ACK` từ Cloud:
    if (start_idx >= n) {
        // Không thể cắt bất kỳ dòng nào mà không làm lệch vị trí `SYNC_ACK` -> trả về `plan` với `can_proceed == false`.
        return plan;
    }

    // Tạo bảng đếm `dev_tele_counts` lưu tổng số bản ghi telemetry (cả trong vùng khóa lẫn mở khóa) của từng `device_id`:
    std::map<std::string, size_t> dev_tele_counts;
    // Duyệt toàn bộ `n` dòng để đếm chính xác tổng telemetry của mỗi thiết bị trước khi bước vào các vòng cắt tỉa:
    for (size_t i = 0; i < n; ++i) {
        // Chỉ tăng bộ đếm cho các dòng không phải `action` (bao gồm cả heartbeat `"hb":1` và telemetry biến động):
        if (!metas[i].is_action) {
            // Cộng 1 vào số lượng telemetry hiện tại của thiết bị `metas[i].device_id` trong hàng đợi.
            dev_tele_counts[metas[i].device_id]++;
        }
    }

    // Đặt mục tiêu số dòng cần dọn `goal` tối thiểu là `1` (phòng trường hợp caller truyền `target_evict == 0`).
    const size_t goal = std::max<size_t>(1, target_evict);

    // Tier 1a: Heartbeat ("hb":1) cũ nhất sau locked_prefix của device có > 1 telemetry trong queue
    // Quét từ `start_idx` (ngay sau vùng khóa) đến `n` cho tới khi đủ `goal` dòng telemetry bị đánh dấu xóa:
    for (size_t i = start_idx; i < n && plan.telemetry_dropped < goal; ++i) {
        // Chọn các dòng là heartbeat (`is_heartbeat`), không phải `action`, và thiết bị đó vẫn còn nhiều hơn 1 telemetry trong queue:
        if (!metas[i].is_action && metas[i].is_heartbeat &&
            // Bảo đảm giữ lại ít nhất 1 bản ghi telemetry cho `device_id` này trước khi xóa các bản ghi heartbeat dư thừa ở Tier 1a:
            dev_tele_counts[metas[i].device_id] > 1) {
            // Đánh dấu loại bỏ dòng heartbeat dư thừa thứ `i` ở bước chép file `.tmp`.
            plan.drop[i] = true;
            // Giảm bộ đếm telemetry của thiết bị này xuống 1 để bảo đảm giữ lại ít nhất 1 mẫu cuối cùng cho nó ở Tier 1a.
            dev_tele_counts[metas[i].device_id]--;
            // Tăng tổng số telemetry dự kiến xóa nhằm kiểm tra điều kiện dừng `plan.telemetry_dropped < goal`.
            plan.telemetry_dropped++;
        }
    }

    // Tier 1b: Heartbeat ("hb":1) còn lại sau vùng khóa `locked_prefix` (chấp nhận xóa cả heartbeat cuối cùng nếu vẫn thiếu chỗ)
    // Nếu sau Tier 1a vẫn chưa đạt `goal`, quét lại từ `start_idx` để xóa nốt các heartbeat duy nhất còn sót của thiết bị (vì heartbeat chỉ báo giá trị không đổi):
    for (size_t i = start_idx; i < n && plan.telemetry_dropped < goal; ++i) {
        // Chỉ xét dòng chưa bị đánh dấu drop ở Tier 1a, là telemetry và mang cờ heartbeat `"hb":1`:
        if (!plan.drop[i] && !metas[i].is_action && metas[i].is_heartbeat) {
            // Đánh dấu loại bỏ dòng heartbeat thứ `i` vì nó chỉ xác nhận trạng thái đứng yên, ít giá trị hơn telemetry biến động.
            plan.drop[i] = true;
            // Giảm bộ đếm telemetry còn lại của `device_id` tương ứng xuống 1.
            dev_tele_counts[metas[i].device_id]--;
            // Tăng tổng số telemetry dự kiến xóa lên 1 để tiến gần tới mục tiêu `goal`.
            plan.telemetry_dropped++;
        }
    }

    // Tier 2a: Telemetry biến động của device có > 1 telemetry trong queue (giữ lại mẫu cuối của sensor đứt tín hiệu)
    // Nếu đã hết heartbeat mà vẫn chưa đủ `goal`, bắt đầu cắt telemetry biến động cũ nhưng vẫn giữ mẫu cuối cùng của mỗi cảm biến:
    for (size_t i = start_idx; i < n && plan.telemetry_dropped < goal; ++i) {
        // Điều kiện `dev_tele_counts[...] > 1` giúp cảm biến bị hỏng/rút dây lâu vẫn giữ được bản ghi cuối cùng thay vì bị xóa sạch bởi sensor ồn hơn:
        if (!plan.drop[i] && !metas[i].is_action &&
            // Chỉ xóa telemetry biến động khi thiết bị đó còn nhiều hơn 1 telemetry trong hàng đợi, bảo vệ mẫu đo cuối cùng của thiết bị:
            dev_tele_counts[metas[i].device_id] > 1) {
            // Đánh dấu loại bỏ dòng telemetry biến động thứ `i` (chắc chắn không phải mẫu cuối cùng của thiết bị đó).
            plan.drop[i] = true;
            // Giảm số lượng telemetry còn lại của thiết bị này để vòng lặp dừng bảo vệ khi chỉ còn đúng 1 mẫu cuối cùng.
            dev_tele_counts[metas[i].device_id]--;
            // Tăng tổng số telemetry dự kiến xóa lên 1 nhằm tiến tới đạt đủ ngưỡng `goal` (mặc định 50 dòng).
            plan.telemetry_dropped++;
        }
    }

    // Tier 2b: Telemetry biến động còn lại sau vùng khóa `locked_prefix` (cắt nốt mẫu cuối cùng trước khi đụng tới `action`)
    // Nếu hàng đợi vẫn thiếu chỗ sau Tier 2a, buộc phải xóa nốt các mẫu telemetry cuối cùng sau `locked_prefix` trước khi đụng vào `action`:
    for (size_t i = start_idx; i < n && plan.telemetry_dropped < goal; ++i) {
        // Xét mọi dòng telemetry bất kỳ sau `start_idx` chưa bị đánh dấu xóa ở các tầng ưu tiên trước:
        if (!plan.drop[i] && !metas[i].is_action) {
            // Đánh dấu loại bỏ dòng telemetry thứ `i` để nhường chỗ cho dữ liệu mới.
            plan.drop[i] = true;
            // Giảm bộ đếm `dev_tele_counts` của thiết bị này về 0 vì mẫu cuối cùng cũng đã được đưa vào kế hoạch cắt bỏ.
            dev_tele_counts[metas[i].device_id]--;
            // Tăng tổng số telemetry dự kiến xóa lên 1 để đạt đủ số chỗ trống `goal` trước khi kết thúc Tier 2b.
            plan.telemetry_dropped++;
        }
    }

    // Nếu đã dọn được ít nhất 1 telemetry → tuyệt đối KHÔNG động vào action
    // Kiểm tra xem qua 4 tầng (1a, 1b, 2a, 2b) đã giải phóng được ít nhất 1 dòng telemetry hay chưa:
    if (plan.telemetry_dropped > 0) {
        // Bật `can_proceed = true` vì đã có chỗ trống mới mà vẫn bảo toàn nguyên vẹn toàn bộ bản ghi `action`.
        plan.can_proceed = true;
        // Trả về kế hoạch ngay lập tức, không bước xuống Tier 3 để tránh xóa nhầm bản ghi `action`.
        return plan;
    }

    // Tier 3: Không còn telemetry nào sau locked_prefix (toàn bộ đều là action)
    // Kiểm tra loại bản ghi mới đang xin vào hàng đợi: nếu là `telemetry` (`!incoming_is_action`):
    if (!incoming_is_action) {
        // Không bao giờ xóa bản ghi `action` (bật/tắt thiết bị tính tiền điện) chỉ để lấy chỗ cho một bản ghi telemetry mới
        // Từ chối hy sinh lịch sử `action` bật/tắt (tính tiền điện) chỉ để lưu một mẫu cảm biến; caller `push_telemetry` sẽ tăng `dropped_telemetry`.
        plan.can_proceed = false;
        // Trả về kế hoạch thất bại (`can_proceed == false`) để giữ nguyên toàn bộ `action` trong hàng đợi.
        return plan;
    }

    // Incoming cũng là action: buộc phải cắt action cũ nhất (sau locked_prefix)
    // Khi bản ghi mới cũng là `action` và vùng mở khóa toàn `action`, đành cắt từ dòng `action` cũ nhất sau `start_idx` cho đủ `goal`:
    for (size_t i = start_idx; i < n && plan.actions_dropped < goal; ++i) {
        // Xác nhận lại phần tử thứ `i` đúng là bản ghi `action` trước khi đánh dấu cắt bỏ:
        if (metas[i].is_action) {
            // Đánh dấu xóa bản ghi `action` cũ nhất ở vị trí `i` để nhường chỗ cho lệnh `action` mới nhất.
            plan.drop[i] = true;
            // Tăng bộ đếm số `action` bị loại bỏ để thống kê vào `dropped_actions`.
            plan.actions_dropped++;
        }
    }
    // Cho phép tiếp tục nếu đã dọn được ít nhất 1 `action` sau `locked_prefix` (ngăn trường hợp bất thường trả `true` khi 0 dòng bị xóa).
    plan.can_proceed = (plan.actions_dropped > 0);
    // Trả về kế hoạch `EvictionPlan` hoàn chỉnh cho `OfflineQueue::evict_for_space()` thực thi ở lượt đọc thứ 2.
    return plan;
}

// Đóng không gian tên ẩn danh sau khi kết thúc cụm helper nội bộ `LineMeta`, `parse_line_meta`, `EvictionPlan`, `compute_eviction_plan`.
}  // Đóng anonymous namespace giới hạn phạm vi liên kết nội bộ cho các cấu trúc và thuật toán cắt tỉa phân tầng.
```

---

## 4. `offline_queue.cpp` — Nhóm 2: Khởi tạo Hàng đợi, Đếm dòng & Ghi nối JSONL (`OfflineQueue`, `begin`, `count_lines_in_file`, `append_raw_line`)

Nhóm hàm này quản lý vòng đời khởi tạo của `OfflineQueue`: thiết lập giá trị ban đầu cho toàn bộ biến thành viên, sinh `boot_session_id` (UUID v4 chuẩn RFC 4122 dùng TRNG `esp_random()` trên ESP32) để phân biệt các lần mất điện/khởi động lại, dọn sạch tệp `.tmp` mồ côi nếu lần trước cúp điện đúng lúc rename, khôi phục bộ đếm `record_count` từ file hiện có trên Flash, và thực hiện thao tác ghi nối (`append`) tối ưu tuổi thọ Flash.

```cpp
// ============================================================================
// CỤM 4: CONSTRUCTOR `OfflineQueue::OfflineQueue()` & HÀM KHỞI TẠO `begin()` TRÊN LITTLEFS / NATIVE
// Móc nối: Gọi `generate_uuid_v4()` từ `offline_record.h` và khôi phục `record_count` bằng `count_lines_in_file()`.
// ============================================================================
// Khởi tạo đối tượng `OfflineQueue` với toàn bộ trạng thái sạch sẽ và an toàn trước khi caller gọi `begin()`:
OfflineQueue::OfflineQueue()
    // Gán đường dẫn file mặc định `DEFAULT_QUEUE_PATH` (`"/offline_queue.jsonl"`) trên phân vùng LittleFS của ESP32.
    : file_path(DEFAULT_QUEUE_PATH),
      // Khởi tạo chuỗi `boot_session_id` rỗng; sẽ được cấp UUID v4 ngẫu nhiên trong `begin()` nếu unit test chưa ép trước.
      boot_session_id(""),
      // Đặt bộ đếm số thứ tự tuần tự `current_seq` về `0`; mỗi lần push thành công trong phiên boot hiện tại sẽ tăng thêm 1.
      current_seq(0),
      // Đặt số lượng bản ghi ước lượng trong file `record_count` về `0` (sẽ được đồng bộ chính xác với file thực tế ở `begin()`).
      record_count(0),
      // Đặt độ dài tiền tố khóa `locked_prefix` về `0` (chưa có lô nào ở đầu file đang chờ `SYNC_ACK` từ `BulkSyncEngine`).
      locked_prefix(0),
      // Đặt bộ đếm thống kê tổng số bản ghi `action` bị buộc phải cắt bỏ khi tràn hàng đợi về `0` (cảnh báo mất lịch sử lệnh).
      dropped_actions(0),
      // Đặt bộ đếm thống kê tổng số bản ghi `telemetry` bị cắt hoặc bị từ chối khi tràn hàng đợi về `0` (phục vụ chẩn đoán).
      dropped_telemetry(0),
      // Đánh dấu hàng đợi chưa khởi tạo (`false`) để `push_telemetry`/`push_action` có thể tự động gọi `begin()` nếu caller quên.
      initialized(false) {}

// Khởi tạo hàng đợi tại `filepath` (mặc định `DEFAULT_QUEUE_PATH`), sinh `boot_session_id`, dọn tệp tạm `.tmp` và đếm bản ghi cũ:
bool OfflineQueue::begin(const char* filepath) {
    // Kiểm tra nếu caller truyền vào đường dẫn `filepath` hợp lệ (khác `nullptr` và không phải chuỗi rỗng `""`):
    if (filepath != nullptr && filepath[0] != '\0') {
        // Ghi đè `file_path` bằng đường dẫn tùy chỉnh (thường dùng trong unit test hoặc khi cấu hình phân vùng lưu trữ riêng).
        file_path = filepath;
    }

    // Chỉ sinh `boot_session_id` mới khi chuỗi đang rỗng (giữ nguyên nếu unit test đã gọi `set_boot_session_id(...)` trước `begin()`):
    if (boot_session_id.length() == 0) {
        // Gọi `generate_uuid_v4()` từ `offline_record.h` để tạo UUID v4 ngẫu nhiên làm định danh duy nhất cho phiên khởi động mới của ESP32.
        boot_session_id = String(generate_uuid_v4().c_str());
    }

// Khối dọn rác `.tmp` chỉ áp dụng trên ESP32 LittleFS nơi có thể xảy ra mất điện đột ngột giữa chu kỳ cắt tỉa hoặc `trim_oldest`:
#ifdef ARDUINO
    // Mất điện trước rename có thể để lại file tạm trong khi hàng đợi gốc vẫn nguyên.
    // Kiểm tra nếu tệp hàng đợi chính `file_path` vẫn tồn tại bình thường trên LittleFS sau khi ESP32 khởi động lại:
    if (LittleFS.exists(file_path.c_str())) {
        // Tạo đường dẫn tệp tạm `tmp_path` bằng cách nối thêm hậu tố `".tmp"` vào sau `file_path`.
        const String tmp_path = file_path + ".tmp";
        // Nếu tệp `.tmp` mồ côi tồn tại song song, xóa bỏ ngay để giải phóng dung lượng quý giá của phân vùng LittleFS 188 KiB:
        if (LittleFS.exists(tmp_path.c_str())) LittleFS.remove(tmp_path.c_str());
    }
// Kết thúc nhánh dọn rác tệp `.tmp` dành riêng cho môi trường `ARDUINO` (ESP32 LittleFS) khi khởi động lại sau mất điện.
#endif

    // Quét toàn bộ file trên Flash/đĩa để khôi phục chính xác số bản ghi đang tồn đọng từ các phiên hoạt động trước khi mất điện:
    record_count = count_lines_in_file();
    // Đánh dấu `OfflineQueue` đã sẵn sàng phục vụ các thao tác `push_telemetry`, `push_action`, `read_chunk`, `trim_oldest` và `clear`.
    initialized = true;

// Chỉ in thông báo khởi tạo ra cổng `Serial` khi chạy thực tế trên vi điều khiển ESP32 (`ARDUINO`):
#ifdef ARDUINO
    // Ghi log đường dẫn hàng đợi, `boot_session_id` vừa sinh và tổng số bản ghi còn tồn đọng trong Flash lên Serial Monitor:
    Serial.printf("[OfflineQueue] Đã khởi tạo hàng đợi tại '%s'. BootSession: %s, Bản ghi hiện có: %u\n",
                  // Truyền đường dẫn file, chuỗi UUID phiên boot và `record_count` ép sang `unsigned int` để khớp với định dạng `%u`.
                  file_path.c_str(), boot_session_id.c_str(), static_cast<unsigned int>(record_count));
// Kết thúc nhánh in log khởi tạo của `ARDUINO`; trên môi trường test `native`, giữ im lặng đầu ra console.
#endif

    // Trả về `true` báo hiệu `OfflineQueue` đã khởi tạo hoàn tất và sẵn sàng tiếp nhận bản ghi ngoại tuyến.
    return true;
}

// ============================================================================
// CỤM 5: ĐẾM SỐ DÒNG HỢP LỆ (`count_lines_in_file`) & GHI NỐI DÒNG (`append_raw_line`)
// Móc nối: `begin()` gọi `count_lines_in_file()` để đồng bộ `record_count`; `push_telemetry`/`push_action` gọi `append_raw_line()`.
// ============================================================================
// Hàm nội bộ đọc tệp hàng đợi từ đầu đến cuối để đếm số dòng JSONL hợp lệ (bỏ qua các dòng trống hoặc chỉ chứa khoảng trắng):
size_t OfflineQueue::count_lines_in_file() {
    // Khởi tạo biến đếm `count = 0` tích lũy số dòng JSONL có dữ liệu thực tế trong file hàng đợi.
    size_t count = 0;

// Nhánh 1: Đọc bằng API `LittleFS` khi biên dịch cho vi điều khiển ESP32 (`ARDUINO`):
#ifdef ARDUINO
    // Nếu tệp hàng đợi chưa từng được tạo trên LittleFS (lần chạy đầu tiên sau khi nạp firmware hoặc vừa bị `clear()`):
    if (!LittleFS.exists(file_path.c_str())) {
        // Trả về `0` ngay lập tức thay vì gọi `LittleFS.open` thất bại và gây cảnh báo lỗi VFS không cần thiết trên ESP32.
        return 0;
    }
    // Mở tệp hàng đợi ở chế độ chỉ đọc `"r"` để duyệt từng dòng JSONL từ đầu đến cuối tệp.
    File f = LittleFS.open(file_path.c_str(), "r");
    // Nếu không mở được file (lỗi phân vùng Flash hoặc hết file descriptor trên LittleFS):
    if (!f) {
        // Trả về `0` an toàn để tránh đọc từ handle không hợp lệ gây treo hoặc lỗi bộ nhớ.
        return 0;
    }

    // Lặp cho đến khi con trỏ đọc chạm cuối tệp (`f.available()` trả về `0`):
    while (f.available()) {
        // Đọc một dòng tính đến ký tự xuống dòng `'\n'` (mỗi bản ghi JSONL nằm trọn trên đúng 1 dòng).
        String line = f.readStringUntil('\n');
        // Loại bỏ khoảng trắng và ký tự `\r` thừa ở hai đầu chuỗi phòng trường hợp file có kết thúc dòng CRLF hoặc bị ngắt quãng.
        line.trim();
        // Chỉ tăng biến đếm nếu dòng sau khi `trim()` vẫn còn nội dung hợp lệ (bỏ qua hoàn toàn các dòng trống ở cuối file):
        if (!line.isEmpty()) {
            // Cộng thêm `1` vào tổng số bản ghi hợp lệ `count` tìm thấy trong tệp `/offline_queue.jsonl`.
            count++;
        }
    }
    // Đóng file `f` ngay sau khi đọc xong để giải phóng tài nguyên file handle vốn rất hạn chế của LittleFS trên ESP32.
    f.close();
// Nhánh 2: Đọc bằng `std::ifstream` của C++ chuẩn khi chạy unit test `native` trên PC:
#else
    // Mở tệp hàng đợi tại `file_path` bằng luồng đọc văn bản chuẩn `std::ifstream`.
    std::ifstream f(file_path);
    // Nếu file chưa tồn tại trên đĩa hoặc không thể mở được ở chế độ đọc:
    if (!f.is_open()) {
        // Trả về `0` bản ghi tương tự hành vi khi chưa có file trên phân vùng LittleFS.
        return 0;
    }
    // Khai báo chuỗi đệm `line` để đọc từng dòng văn bản qua `std::getline`.
    std::string line;
    // Đọc tuần tự từng dòng trong file cho đến khi gặp ký tự kết thúc tệp EOF:
    while (std::getline(f, line)) {
        // Kiểm tra dòng vừa không rỗng vừa có ít nhất một ký tự không phải khoảng trắng (`space`, `tab`, `\r`, `\n`):
        if (!line.empty() && line.find_first_not_of(" \t\r\n") != std::string::npos) {
            // Tăng bộ đếm `count` lên 1 cho mỗi bản ghi JSONL hợp lệ tìm thấy trong tệp.
            count++;
        }
    }
    // Đóng luồng file `std::ifstream` sau khi đã duyệt hết toàn bộ nội dung tệp.
    f.close();
// Kết thúc nhánh phân tách đọc đếm dòng giữa `ARDUINO` (LittleFS) và môi trường test `native` (PC filesystem).
#endif

    // Trả về tổng số dòng hợp lệ vừa đếm được để `begin()` khôi phục lại giá trị `record_count`.
    return count;
}

// Hàm nội bộ mở file ở chế độ nối cuối (`append`) và ghi nguyên 1 dòng JSONL kèm ký tự xuống dòng `'\n'`:
bool OfflineQueue::append_raw_line(const std::string& line) {
// Nhánh 1: Ghi nối file trên `LittleFS` của ESP32 (`ARDUINO`):
#ifdef ARDUINO
    // Mở file ở chế độ `"a"` (`append`): chỉ ghi thêm vào cuối tệp mà không phải viết lại phần đầu, giúp tối ưu tuổi thọ Flash.
    File f = LittleFS.open(file_path.c_str(), "a");
    // Kiểm tra nếu không mở được file để ghi nối (thường do phân vùng LittleFS chưa mount hoặc dung lượng Flash đã đầy):
    if (!f) {
        // In thông báo lỗi kèm đường dẫn file ra Serial Monitor để hỗ trợ kỹ sư chẩn đoán lỗi phần cứng LittleFS.
        Serial.printf("[OfflineQueue] ❌ Không thể mở file '%s' để ghi append!\n", file_path.c_str());
        // Trả về `false` để caller biết lượt ghi thất bại và không tăng `record_count` hay commit baseline trong bộ lọc.
        return false;
    }
    // Ghi nội dung chuỗi JSON của bản ghi vào cuối tệp đang mở trên Flash LittleFS.
    f.print(line.c_str());
    // Ghi tiếp ký tự xuống dòng `"\n"` để kết thúc bản ghi theo đúng chuẩn định dạng JSON Lines (`.jsonl`).
    f.print("\n");
    // Ép xả bộ đệm ghi (`flush`) xuống Flash LittleFS trước khi đóng để giảm rủi ro mất dòng vừa ghi nếu cúp điện ngay sau đó.
    f.flush();
    // Đóng file `f` nhằm giải phóng handle và buộc LittleFS cập nhật chính xác metadata kích thước tệp trên Flash.
    f.close();
    // Trả về `true` báo hiệu dòng JSONL đã được nối thành công vào cuối tệp hàng đợi ngoại tuyến.
    return true;
// Nhánh 2: Ghi nối file bằng `std::ofstream` khi chạy unit test trên PC (`native`):
#else
    // Mở file với cờ `std::ios::app` để mọi thao tác ghi luôn nối tiếp vào cuối tệp mà không ghi đè nội dung cũ.
    std::ofstream f(file_path, std::ios::app);
    // Nếu không mở được file trên hệ thống tệp máy tính (ví dụ thư mục cha không tồn tại hoặc thiếu quyền ghi):
    if (!f.is_open()) {
        // Trả về `false` báo hiệu thao tác ghi nối thất bại để caller không tăng `record_count` hay commit baseline.
        return false;
    }
    // Ghi nội dung dòng JSONL kèm ký tự xuống dòng `"\n"` vào luồng đầu ra `std::ofstream`.
    f << line << "\n";
    // Xả bộ đệm `std::ofstream` xuống hệ điều hành ngay lập tức để các lượt `read_chunk` kế tiếp đọc thấy dữ liệu mới.
    f.flush();
    // Đóng luồng file `std::ofstream` sau khi hoàn tất thao tác ghi nối.
    f.close();
    // Trả về `true` xác nhận ghi nối thành công trong môi trường unit test native.
    return true;
// Kết thúc nhánh phân tách `append_raw_line` giữa `ARDUINO` (LittleFS) và `native` (`std::ofstream`).
#endif
}
```

---

## 5. `offline_queue.cpp` — Nhóm 3: Đẩy bản ghi Telemetry & Action vào Hàng đợi (`push_telemetry`, `push_action`)

Hai hàm `push_telemetry` và `push_action` (kèm phiên bản overload nhận `JsonObjectConst` trên ESP32) là cửa ngõ ghi dữ liệu vào hàng đợi. Nếu số dòng chạm ngưỡng `MAX_QUEUE_RECORDS` (`400`), hàm gọi `evict_for_space(TRIM_BATCH_SIZE, incoming_is_action)` để cắt 50 dòng theo phân tầng ưu tiên trước khi tăng `current_seq` và nối dòng mới vào `/offline_queue.jsonl`.

```cpp
// ============================================================================
// CỤM 6: ĐẨY BẢN GHI TELEMETRY (`push_telemetry`) & ACTION (`push_action`) VÀO HÀNG ĐỢI JSONL
// Móc nối: Gọi `evict_for_space(TRIM_BATCH_SIZE, ...)` khi đầy 400 dòng và `serialize_telemetry_line`/`serialize_action_line` từ `offline_record.h`.
// ============================================================================
// Đẩy một bản ghi telemetry dạng chuỗi JSON vào hàng đợi; gắn thêm cờ `"hb":1` nếu `is_heartbeat == true` (từ `SampleDecision::RECORD_HEARTBEAT`):
bool OfflineQueue::push_telemetry(const String& device_id, const String& payload_json, uint64_t offset_ms, bool is_heartbeat) {
    // Tự động gọi `begin()` nếu caller quên khởi tạo `OfflineQueue` trước khi đẩy bản ghi telemetry đầu tiên:
    if (!initialized) {
        // Khởi tạo `boot_session_id`, dọn tệp tạm `.tmp` và khôi phục `record_count` từ Flash trước khi thực hiện thao tác ghi.
        begin();
    }

    // Kiểm tra tràn hàng đợi: cắt tỉa có phân tầng (bảo vệ locked_prefix và action)
    // Khi hàng đợi đạt trần `MAX_QUEUE_RECORDS` (400), gọi `evict_for_space(TRIM_BATCH_SIZE, false)` (`incoming_is_action = false` để không bao giờ xóa `action`):
    if (record_count >= MAX_QUEUE_RECORDS && !evict_for_space(TRIM_BATCH_SIZE, false)) {
        // Nếu không thể cắt tỉa (ví dụ toàn bộ vùng mở khóa là `action` hoặc toàn bộ queue đang bị khóa chờ `SYNC_ACK`), tăng bộ đếm telemetry bị rơi:
        dropped_telemetry++;
        // Trả về `false` để `main.cpp` KHÔNG gọi `OfflineTelemetryFilter::commit()`, giữ nguyên baseline cũ đã thực sự lưu trên Flash.
        return false;
    }

    // Chỉ tăng bộ đếm tuần tự `current_seq` sau khi chắc chắn hàng đợi còn chỗ trống (tránh tạo lỗ hổng `seq` khi bản ghi bị từ chối).
    current_seq++;

// Chuyển đổi chuỗi đầu vào sang `std::string` đồng nhất để truyền vào `serialize_telemetry_line(...)` trong `offline_record.h`:
#ifdef ARDUINO
    // Trích chuỗi C từ lớp `Arduino::String` của `device_id` sang `std::string` để truyền vào hàm serialize thuần C++.
    std::string dev_str = device_id.c_str();
    // Trích chuỗi C của JSON payload cảm biến từ `Arduino::String` sang `std::string`.
    std::string pay_str = payload_json.c_str();
    // Trích chuỗi UUID phiên boot `boot_session_id` hiện tại từ `Arduino::String` sang `std::string`.
    std::string boot_str = boot_session_id.c_str();
// Trên môi trường `native`, `String` đã được `using String = std::string;` định nghĩa sẵn trong `offline_queue.h`:
#else
    // Sao chép trực tiếp `std::string` của `device_id` trong môi trường unit test native.
    std::string dev_str = device_id;
    // Sao chép trực tiếp `std::string` của `payload_json` trong môi trường unit test native.
    std::string pay_str = payload_json;
    // Sao chép trực tiếp `std::string` của `boot_session_id` trong môi trường unit test native.
    std::string boot_str = boot_session_id;
// Kết thúc nhánh chuyển đổi kiểu chuỗi giữa `ARDUINO` (`Arduino::String`) và `native` (`std::string`).
#endif

    // Tuần tự hóa bản ghi thành 1 dòng JSONL chuẩn theo `docs/04-contract.md` (tự chèn `,"hb":1` nếu `is_heartbeat == true`):
    std::string line = serialize_telemetry_line(boot_str, current_seq, dev_str, pay_str, offset_ms, is_heartbeat);

    // Thực hiện ghi nối dòng JSONL vừa tạo xuống cuối file `/offline_queue.jsonl` trên Flash hoặc đĩa PC:
    if (append_raw_line(line)) {
        // Tăng `record_count` lên `1` chỉ khi thao tác ghi file thực sự thành công để phản ánh đúng số dòng trên đĩa.
        record_count++;
        // Trả về `true` báo cho `main.cpp` biết bản ghi đã lưu an toàn và có thể gọi `filter.commit(...)` để chốt baseline mới.
        return true;
    }

    // Trả về `false` nếu thao tác mở hoặc ghi file `append_raw_line` gặp lỗi I/O (ngăn `main.cpp` cập nhật nhầm baseline).
    return false;
}

// Phiên bản overload tiện ích chỉ có trên ESP32 (`ARDUINO`) nhận trực tiếp `JsonObjectConst` thay vì chuỗi JSON đã serialize:
#ifdef ARDUINO
// Định nghĩa hàm `push_telemetry` nhận `JsonObjectConst payload` giúp caller không phải tự gọi `serializeJson` lặp lại ở nhiều nơi:
bool OfflineQueue::push_telemetry(const String& device_id, JsonObjectConst payload, uint64_t offset_ms, bool is_heartbeat) {
    // Khai báo chuỗi `Arduino::String` tạm để chứa kết quả serialize từ đối tượng `JsonObjectConst`.
    String payload_str;
    // Tuần tự hóa `payload` thành chuỗi JSON gọn trên 1 dòng duy nhất không chứa xuống dòng.
    serializeJson(payload, payload_str);
    // Ủy quyền toàn bộ bước kiểm tra tràn, cắt tỉa và ghi file cho hàm `push_telemetry` phiên bản nhận `const String&` ở trên.
    return push_telemetry(device_id, payload_str, offset_ms, is_heartbeat);
}
// Kết thúc nhánh `#ifdef ARDUINO` cho overload `push_telemetry(JsonObjectConst)`.
#endif

// Đẩy một bản ghi lệnh điều khiển (`action`) kèm `triggered_by` (ví dụ `"RULE"`, `"MANUAL"`, `"RESCUE"`) vào hàng đợi:
bool OfflineQueue::push_action(const String& device_id, const String& command_json, uint64_t offset_ms, const String& triggered_by) {
    // Tự động khởi tạo hàng đợi nếu caller gọi `push_action` trước khi gọi `begin()`:
    if (!initialized) {
        // Gọi `begin()` để sinh `boot_session_id`, dọn `.tmp` và khôi phục `record_count` từ Flash.
        begin();
    }

    // Khi hàng đợi đầy (`>= 400`), gọi `evict_for_space(TRIM_BATCH_SIZE, true)` với `incoming_is_action = true` (cho phép cắt `action` cũ nhất nếu hết telemetry):
    if (record_count >= MAX_QUEUE_RECORDS && !evict_for_space(TRIM_BATCH_SIZE, true)) {
        // Nếu vẫn không thể dọn (ví dụ toàn bộ queue nằm trong vùng `locked_prefix` chờ `SYNC_ACK`), tăng bộ đếm `dropped_actions`:
        dropped_actions++;
        // Trả về `false` báo hiệu không thể lưu thêm bản ghi `action` này vì hàng đợi đã kẹt cứng trong vùng khóa.
        return false;
    }

    // Tăng số thứ tự `current_seq` cho bản ghi `action` sắp được ghi xuống Flash (chỉ tăng khi đã chắc chắn còn chỗ).
    current_seq++;

// Chuyển đổi các tham số `String` sang `std::string` đồng nhất cho hàm `serialize_action_line(...)` trong `offline_record.h`:
#ifdef ARDUINO
    // Chuyển `device_id` từ `Arduino::String` sang `std::string` để truyền vào `serialize_action_line`.
    std::string dev_str = device_id.c_str();
    // Chuyển chuỗi JSON lệnh điều khiển (`command_json`) từ `Arduino::String` sang `std::string`.
    std::string cmd_str = command_json.c_str();
    // Chuyển nguồn kích hoạt lệnh (`triggered_by`, mặc định `"MANUAL"` nếu rỗng) sang `std::string`.
    std::string trig_str = triggered_by.c_str();
    // Chuyển `boot_session_id` từ `Arduino::String` sang `std::string`.
    std::string boot_str = boot_session_id.c_str();
// Nhánh `native` dùng trực tiếp `std::string` không cần `.c_str()`:
#else
    // Sao chép `device_id` sang `std::string` trong môi trường test native.
    std::string dev_str = device_id;
    // Sao chép `command_json` sang `std::string` trong môi trường test native.
    std::string cmd_str = command_json;
    // Sao chép `triggered_by` sang `std::string` trong môi trường test native.
    std::string trig_str = triggered_by;
    // Sao chép `boot_session_id` sang `std::string` trong môi trường test native.
    std::string boot_str = boot_session_id;
// Kết thúc nhánh chuyển đổi chuỗi cho `push_action` giữa `ARDUINO` và `native`.
#endif

    // Tuần tự hóa thành dòng JSONL chuẩn loại `"type":"action"` thông qua `serialize_action_line(...)` trong `offline_record.h`:
    std::string line = serialize_action_line(boot_str, current_seq, dev_str, cmd_str, offset_ms, trig_str);

    // Ghi nối dòng `action` vừa tạo vào cuối tệp `/offline_queue.jsonl` trên LittleFS hoặc đĩa PC:
    if (append_raw_line(line)) {
        // Tăng tổng số bản ghi hiện có `record_count` lên 1 sau khi ghi thành công.
        record_count++;
        // Trả về `true` xác nhận bản ghi `action` (liên quan tính tiền điện) đã được lưu bền vững.
        return true;
    }

    // Trả về `false` nếu việc mở hoặc ghi file gặp lỗi I/O (ngăn caller ghi nhận nhầm `action` đã lưu thành công).
    return false;
}

// Phiên bản overload tiện ích chỉ có trên ESP32 (`ARDUINO`) nhận trực tiếp `JsonObjectConst command`:
#ifdef ARDUINO
// Định nghĩa hàm `push_action` nhận `JsonObjectConst command` cho `RuleEngine` hoặc `MqttClient` gọi trực tiếp không cần serialize thủ công:
bool OfflineQueue::push_action(const String& device_id, JsonObjectConst command, uint64_t offset_ms, const String& triggered_by) {
    // Khai báo chuỗi tạm `cmd_str` để nhận JSON đã tuần tự hóa từ đối tượng `command`.
    String cmd_str;
    // Chuyển đổi `JsonObjectConst command` thành chuỗi JSON gọn nhẹ trên 1 dòng.
    serializeJson(command, cmd_str);
    // Gọi lại hàm `push_action` phiên bản chuỗi ở trên để kiểm tra tràn, cắt tỉa phân tầng và ghi file.
    return push_action(device_id, cmd_str, offset_ms, triggered_by);
}
// Kết thúc nhánh `#ifdef ARDUINO` cho overload `push_action(JsonObjectConst)`.
#endif
```

---

## 6. `offline_queue.cpp` — Nhóm 4: Thực thi Cắt tỉa Phân tầng & Cắt đầu file sau `SYNC_ACK` (`evict_for_space`, `trim_oldest`)

Nhóm này chứa hai thao tác viết lại file an toàn chống mất điện:
1. **`evict_for_space`** chạy **2 lượt đọc tuần tự**: lượt 1 chỉ thu thập `LineMeta` nhẹ để nạp vào `compute_eviction_plan(...)` (nhờ vậy không bao giờ phải giữ cả 400 chuỗi JSON dài trong RAM cùng lúc), lượt 2 chép các dòng được giữ lại sang `.tmp`, đóng file rồi **đối chiếu kích thước byte thực tế (`staged.size() == expected_bytes`)** trước khi `LittleFS.rename()` đè lên file gốc.
2. **`trim_oldest`** được `ArduinoSyncIo::remove_lines(n)` gọi sau khi Backend gửi `SYNC_ACK` xác nhận đã lưu thành công `n` dòng đầu tiên, đồng thời **tịnh tiến `locked_prefix`** đi đúng `skipped` dòng để không làm lệch chỉ số khóa cho lô kế tiếp.

```cpp
// ============================================================================
// CỤM 7: THỰC THI CẮT TỈA PHÂN TẦNG AN TOÀN (`evict_for_space`) BẰNG CHIẾN LƯỢC ĐỌC 2 LƯỢT & FILE TẠM `.tmp`
// Móc nối: Gọi `parse_line_meta` & `compute_eviction_plan` ở Cụm 2-3; kiểm tra kích thước byte sau khi đóng `.tmp` trước khi `rename`.
// ============================================================================
// Giải phóng tối đa `target_evict` chỗ trống trong hàng đợi theo chiến lược phân tầng mà vẫn bảo vệ tuyệt đối vùng `locked_prefix`:
bool OfflineQueue::evict_for_space(size_t target_evict, bool incoming_is_action) {
    // Nếu hàng đợi hiện đang rỗng (`record_count == 0`), chắc chắn còn chỗ trống nên trả về `true` ngay lập tức:
    if (record_count == 0) {
        // Thoát sớm không cần mở file I/O trên Flash vô ích vì chưa có bất kỳ bản ghi nào cần cắt bỏ.
        return true;
    }

    // Khai báo vector `metas` chỉ chứa metadata siêu nhẹ (`is_action`, `is_heartbeat`, `device_id`) cho từng dòng trong file:
    std::vector<LineMeta> metas;
    // Cấp phát sẵn bộ nhớ đủ cho `record_count` phần tử nhằm tránh cấp phát lại nhiều lần (`reallocation`) gây phân mảnh Heap ESP32.
    metas.reserve(record_count);

// Lượt đọc 1: Quét toàn bộ tệp hàng đợi để trích xuất `LineMeta` cho từng dòng hợp lệ mà không giữ nguyên văn JSON trong RAM:
#ifdef ARDUINO
    // Nếu tệp hàng đợi không tồn tại trên LittleFS (trường hợp hiếm bị xóa ngoài luồng hoặc lệch trạng thái):
    if (!LittleFS.exists(file_path.c_str())) {
        // Đồng bộ lại `record_count = 0` khớp với trạng thái file chưa tồn tại trên Flash.
        record_count = 0;
        // Đặt lại `locked_prefix = 0` vì không còn dòng nào ở đầu file đang chờ `SYNC_ACK`.
        locked_prefix = 0;
        // Trả về `true` để caller có thể tiếp tục ghi bản ghi mới vào một tệp hàng đợi mới.
        return true;
    }
    // Mở khối scope cục bộ `{ ... }` để bảo đảm đối tượng `File scan` được giải phóng gọn gàng ngay sau lượt quét 1:
    {
        // Mở file hàng đợi ở chế độ chỉ đọc `"r"` cho lượt quét metadata đầu tiên.
        File scan = LittleFS.open(file_path.c_str(), "r");
        // Nếu không mở được file để đọc (lỗi Flash hoặc hết file descriptor), trả về `false` báo cắt tỉa thất bại:
        if (!scan) return false;
        // Lặp đọc từng dòng JSONL từ đầu đến cuối tệp cho đến khi hết dữ liệu (`scan.available() == 0`):
        while (scan.available()) {
            // Đọc 1 dòng JSONL từ file trên LittleFS tính đến ký tự xuống dòng `'\n'` (mỗi dòng là 1 bản ghi độc lập).
            String line = scan.readStringUntil('\n');
            // Loại bỏ khoảng trắng và `\r` thừa ở hai đầu chuỗi để nhận diện chính xác các dòng trống.
            line.trim();
            // Bỏ qua dòng trống nếu có để chỉ số phần tử trong `metas` khớp 1-1 tuyệt đối với lượt chép file thứ 2:
            if (line.isEmpty()) continue;
            // Trích xuất `LineMeta` từ dòng JSONL và đẩy vào cuối vector `metas` phục vụ `compute_eviction_plan`.
            metas.push_back(parse_line_meta(std::string(line.c_str())));
        }
        // Đóng handle `scan` ngay sau khi kết thúc lượt đọc 1 để giải phóng file descriptor khan hiếm trên LittleFS.
        scan.close();
    }
// Nhánh `native` thực hiện lượt đọc 1 bằng `std::ifstream` trên hệ thống tệp máy tính (PC):
#else
    // Mở khối scope cục bộ cho luồng đọc `scan` trên hệ thống tệp PC để tự động đóng/giải phóng khi ra khỏi khối:
    {
        // Mở file hàng đợi `/offline_queue.jsonl` bằng `std::ifstream` ở chế độ đọc văn bản để quét metadata lượt 1.
        std::ifstream scan(file_path);
        // Nếu file chưa tồn tại hoặc không mở được, xem như hàng đợi đang rỗng và cho phép ghi tiếp:
        if (!scan.is_open()) {
            // Đặt `record_count = 0` về trạng thái sạch đồng bộ với đĩa vì không có tệp hàng đợi nào tồn tại.
            record_count = 0;
            // Đặt `locked_prefix = 0` tương ứng vì không có dòng nào bị khóa.
            locked_prefix = 0;
            // Trả về `true` cho phép `push_telemetry`/`push_action` ghi bản ghi mới vào file mới.
            return true;
        }
        // Khai báo chuỗi đệm `line` để đọc từng dòng JSONL qua `std::getline`.
        std::string line;
        // Đọc tuần tự từng dòng JSONL bằng `std::getline` cho đến cuối tệp để trích xuất `LineMeta`:
        while (std::getline(scan, line)) {
            // Bỏ qua mọi dòng trống hoặc chỉ gồm ký tự trắng để giữ đồng bộ chỉ số 1-1 với lượt chép file thứ 2:
            if (line.empty() || line.find_first_not_of(" \t\r\n") == std::string::npos) continue;
            // Phân tích `LineMeta` của dòng hiện tại và thêm vào cuối vector `metas`.
            metas.push_back(parse_line_meta(line));
        }
        // Đóng luồng đọc `scan` sau khi thu thập xong toàn bộ metadata ở lượt quét 1.
        scan.close();
    }
// Kết thúc nhánh lượt đọc 1 phân tách giữa `ARDUINO` (LittleFS) và môi trường test `native` (PC).
#endif

    // Nếu thực tế file không chứa dòng hợp lệ nào (`metas.empty()` dù `record_count` trước đó khác 0):
    if (metas.empty()) {
        // Đặt lại `record_count = 0` khớp với nội dung file rỗng thực tế.
        record_count = 0;
        // Đặt lại `locked_prefix = 0` về trạng thái an toàn không có dòng khóa.
        locked_prefix = 0;
        // Trả về `true` vì hàng đợi thực chất đã trống sẵn, không cần cắt tỉa thêm.
        return true;
    }

    // Gọi thuật toán `compute_eviction_plan` để lập danh sách bit `plan.drop` dựa trên `locked_prefix` và loại bản ghi sắp vào:
    EvictionPlan plan = compute_eviction_plan(metas, locked_prefix, target_evict, incoming_is_action);
    // Nếu kế hoạch kết luận không thể dọn (toàn bộ bị khóa `SYNC_ACK` hoặc toàn `action` trong khi incoming là `telemetry`):
    if (!plan.can_proceed) {
        // Trả về `false` giữ nguyên file gốc; caller (`push_telemetry`/`push_action`) sẽ tăng bộ đếm dropped tương ứng.
        return false;
    }

// Lượt đọc 2: Chép các dòng được giữ lại (`plan.drop[idx] == false`) sang tệp tạm `.tmp`, kiểm chứng kích thước rồi đổi tên đè file gốc:
#ifdef ARDUINO
    // Tạo đường dẫn tệp tạm `.tmp` nằm cùng phân vùng LittleFS với `file_path` để đảm bảo `rename` hoạt động trong cùng filesystem.
    String tmp_path = file_path + ".tmp";
    // Mở tệp hàng đợi gốc ở chế độ đọc `"r"` trên LittleFS cho lượt chép dữ liệu giữ lại sang tệp tạm `.tmp`.
    File src = LittleFS.open(file_path.c_str(), "r");
    // Nếu không mở được tệp gốc `src`, hủy thao tác và trả về `false` để bảo toàn dữ liệu hiện có:
    if (!src) return false;
    // Mở tệp tạm `.tmp` ở chế độ ghi mới `"w"` (tạo mới hoặc cắt rỗng nếu còn tồn tại từ trước).
    File dst = LittleFS.open(tmp_path.c_str(), "w");
    // Kiểm tra nếu không mở được tệp tạm `dst` (ví dụ phân vùng Flash đã cạn dung lượng hoàn toàn không đủ tạo `.tmp`):
    if (!dst) {
        // Phải đóng ngay tệp nguồn `src` trước khi thoát để tránh rò rỉ file handle trên LittleFS.
        src.close();
        // Trả về `false` giữ nguyên tệp gốc không bị hư hại chút nào, để `push_telemetry`/`push_action` biết cắt tỉa thất bại.
        return false;
    }

    // Khởi tạo `idx = 0` làm chỉ số dòng hiện hành đối chiếu 1-1 vào mảng `plan.drop`.
    size_t idx = 0;
    // Khởi tạo `kept = 0` để đếm chính xác số dòng thực sự được giữ lại và ghi xuống tệp mới sau cắt tỉa.
    size_t kept = 0;
    // Khởi tạo `expected_bytes = 0` tích lũy tổng số byte dự kiến phải có trong `.tmp` để đối chiếu sau khi đóng file.
    size_t expected_bytes = 0;
    // Khởi tạo cờ `written = true` theo dõi xem toàn bộ quá trình ghi từng dòng xuống `.tmp` có trọn vẹn không.
    bool written = true;
    // Duyệt lại từng dòng trong tệp nguồn `src` từ đầu đến hết tệp để lọc theo kế hoạch `plan.drop`:
    while (src.available()) {
        // Đọc từng dòng JSONL trên LittleFS tính đến ký tự xuống dòng `'\n'` tương tự lượt quét 1.
        String line = src.readStringUntil('\n');
        // Cắt khoảng trắng và `\r` giống hệt lượt quét 1 để bảo đảm `idx` khớp 100% với vị trí phần tử trong `metas`.
        line.trim();
        // Bỏ qua dòng trống giống hệt lượt quét 1 (tuyệt đối không tăng `idx` để giữ đồng bộ chỉ số).
        if (line.isEmpty()) continue;

        // Nếu dòng thứ `idx` nằm trong danh sách bị loại (`plan.drop[idx] == true`):
        if (idx < plan.drop.size() && plan.drop[idx]) {
            // Tăng `idx` sang dòng kế tiếp để khớp chỉ số với phần tử tiếp theo trong `plan.drop`.
            idx++;
            // Nhảy qua bước ghi sang `dst`, tức là loại bỏ dòng này khỏi bản sao hàng đợi mới.
            continue;
        }
        // Tăng `idx` cho dòng được giữ lại trước khi thực hiện ghi nội dung dòng đó xuống tệp tạm `dst`.
        idx++;
        // Ghi nội dung `line` và `"\n"` vào `dst`, đồng thời kiểm tra số byte trả về có khớp hoàn toàn độ dài mong đợi hay không:
        if (dst.print(line) != line.length() || dst.print("\n") != 1) {
            // Nếu LittleFS ghi thiếu byte (dấu hiệu đầy Flash giữa chừng), đánh dấu `written = false` ngay lập tức:
            written = false;
            // Thoát ngay khỏi vòng lặp ghi để bảo vệ tệp gốc và dọn tệp tạm hỏng ở bước sau.
            break;
        }
        // Cộng dồn chiều dài dòng cộng 1 byte ký tự xuống dòng `'\n'` vào `expected_bytes` để xác minh sau khi đóng file.
        expected_bytes += line.length() + 1;
        // Tăng bộ đếm số dòng được giữ lại `kept` lên 1 để cập nhật cho `record_count` khi hoàn tất.
        kept++;
    }

    // Đóng tệp nguồn `src` sau khi đọc xong toàn bộ dữ liệu gốc để giải phóng file handle trên LittleFS.
    src.close();
    // Xả bộ đệm ghi của `dst` xuống bộ nhớ Flash LittleFS trước khi đóng tệp để bảo đảm toàn bộ byte được đẩy xuống đĩa.
    dst.flush();
    // Đóng tệp tạm `dst` để hệ thống tệp LittleFS hoàn tất cập nhật metadata kích thước file trên Flash.
    dst.close();

    // Vì `File::flush()`/`close()` của Arduino không trả mã lỗi, mở lại `.tmp` để xác minh kích thước file đúng bằng `expected_bytes`:
    if (written) {
        // Mở tệp tạm `tmp_path` ở chế độ đọc `"r"` để kiểm tra thuộc tính `size()` thực tế trên Flash.
        File staged = LittleFS.open(tmp_path.c_str(), "r");
        // Xác nhận tệp tạm mở được và tổng dung lượng byte trên Flash khớp tuyệt đối với `expected_bytes`.
        written = staged && staged.size() == expected_bytes;
        // Nếu mở được `staged`, đóng file ngay để có thể thực hiện `LittleFS.rename()` ở bước kế tiếp mà không bị khóa handle.
        if (staged) staged.close();
    }
    // Thực hiện đổi tên nguyên tử `tmp_path` đè lên `file_path`; nếu bước ghi thiếu byte hoặc rename thất bại:
    if (!written || !LittleFS.rename(tmp_path.c_str(), file_path.c_str())) {
        // Xóa bỏ tệp tạm `.tmp` bị lỗi để không chiếm dung lượng Flash; tệp gốc `/offline_queue.jsonl` vẫn nguyên vẹn 100%.
        LittleFS.remove(tmp_path.c_str());
        // In thông báo lỗi cắt tỉa phân tầng lên Serial Monitor để phục vụ chẩn đoán sự cố Flash đầy/lỗi ghi.
        Serial.println("[OfflineQueue] ❌ Không thể lưu hàng đợi sau khi cắt tỉa phân tầng.");
        // Trả về `false` báo hiệu cắt tỉa thất bại, không thay đổi `record_count` hay bộ đếm thống kê dropped.
        return false;
    }
// Nhánh `native` thực hiện lượt chép 2 bằng `std::ifstream` / `std::ofstream` và thay thế file theo hệ điều hành:
#else
    // Tạo đường dẫn tệp tạm `.tmp` trên ổ đĩa PC nằm cùng thư mục với `file_path`.
    std::string tmp_path = file_path + ".tmp";
    // Mở tệp nguồn `src` trên ổ đĩa PC để đọc lại toàn bộ các dòng từ đầu tệp trong lượt chép 2.
    std::ifstream src(file_path);
    // Nếu không mở được `src` để đọc cho lượt chép 2, trả về `false` ngay lập tức:
    if (!src.is_open()) return false;
    // Mở tệp tạm `dst` để ghi các dòng được giữ lại sau khi áp dụng `plan.drop`.
    std::ofstream dst(tmp_path);
    // Nếu không tạo được tệp tạm `dst` (ví dụ lỗi quyền ghi hoặc đầy đĩa cứng trên máy tính):
    if (!dst.is_open()) {
        // Đóng `src` trước khi thoát sớm để tránh rò rỉ handle file mở trên hệ điều hành.
        src.close();
        // Trả về `false` báo hiệu không thể tạo tệp tạm `.tmp`, giữ nguyên hàng đợi gốc an toàn.
        return false;
    }

    // Khởi tạo chỉ số dòng `idx = 0` khớp 1-1 với mảng `plan.drop` ở lượt quét 1.
    size_t idx = 0;
    // Khởi tạo bộ đếm `kept = 0` đếm số dòng thực sự được giữ lại trong file mới.
    size_t kept = 0;
    // Khai báo chuỗi đệm `line` để đọc từng dòng bằng `std::getline`.
    std::string line;
    // Đọc từng dòng trong `src` cho đến EOF (kết thúc tệp hàng đợi trên PC):
    while (std::getline(src, line)) {
        // Bỏ qua dòng trống hoặc chỉ chứa khoảng trắng giống hệt lượt quét 1 để không làm lệch `idx`:
        if (line.empty() || line.find_first_not_of(" \t\r\n") == std::string::npos) continue;
        // Nếu dòng thứ `idx` bị đánh dấu loại bỏ trong `plan.drop`:
        if (idx < plan.drop.size() && plan.drop[idx]) {
            // Tăng `idx` sang chỉ số của dòng tiếp theo trong `plan.drop`.
            idx++;
            // Chuyển sang dòng tiếp theo mà không ghi dòng bị cắt vào tệp tạm `dst`.
            continue;
        }
        // Tăng `idx` cho dòng hợp lệ được giữ lại trước khi ghi sang `dst`.
        idx++;
        // Ghi dòng giữ lại kèm ký tự xuống dòng `"\n"` vào tệp tạm `dst`.
        dst << line << "\n";
        // Tăng số lượng dòng giữ lại `kept` lên 1 để cập nhật lại `record_count`.
        kept++;
    }

    // Đóng tệp nguồn `src` sau khi đọc xong lượt 2 trên PC để giải phóng tài nguyên hệ điều hành.
    src.close();
    // Xả bộ đệm `dst` xuống hệ điều hành trước khi đóng file tạm nhằm đảm bảo dữ liệu đã được đẩy ra đĩa đầy đủ.
    dst.flush();
    // Đóng tệp tạm `dst` để hệ điều hành giải phóng khóa file trước khi gọi API đổi tên đè lên file gốc.
    dst.close();

// Trên Windows, dùng `MoveFileExA` với cờ `MOVEFILE_REPLACE_EXISTING` để ghi đè nguyên tử tệp đang tồn tại:
#ifdef _WIN32
    // Kiểm tra trạng thái luồng `dst` vẫn tốt (không lỗi ghi) và gọi `MoveFileExA` thay thế `file_path` bằng `tmp_path`:
    const bool replaced = dst && MoveFileExA(tmp_path.c_str(), file_path.c_str(), MOVEFILE_REPLACE_EXISTING);
// Nhánh POSIX (Linux/macOS): `std::rename` tự động ghi đè nguyên tử tệp đích nằm trong cùng thư mục:
#else
    // Kiểm tra luồng `dst` không có cờ lỗi I/O và `std::rename(...) == 0` để thay thế file gốc:
    const bool replaced = dst && std::rename(tmp_path.c_str(), file_path.c_str()) == 0;
// Kết thúc nhánh thay thế file giữa hệ điều hành Windows (`_WIN32`) và POSIX.
#endif
    // Nếu bước ghi xuống `.tmp` hoặc thao tác thay thế tệp tạm đè lên tệp gốc thất bại:
    if (!replaced) {
        // Xóa tệp tạm `.tmp` rác và giữ nguyên tệp hàng đợi gốc không thay đổi.
        std::remove(tmp_path.c_str());
        // Trả về `false` báo hiệu quá trình cắt tỉa phân tầng thất bại.
        return false;
    }
// Kết thúc nhánh lượt chép 2 phân tách giữa `ARDUINO` (LittleFS) và `native` (PC filesystem).
#endif

    // Cập nhật chính xác `record_count` bằng số dòng thực tế `kept` vừa chép sang file mới.
    record_count = kept;
    // Cộng dồn số dòng telemetry đã bị cắt vào thống kê `dropped_telemetry` (ép kiểu sang `uint32_t`).
    dropped_telemetry += static_cast<uint32_t>(plan.telemetry_dropped);
    // Cộng dồn số dòng action đã bị cắt vào thống kê `dropped_actions` (chỉ tăng khi rơi vào Tier 3).
    dropped_actions += static_cast<uint32_t>(plan.actions_dropped);
    // Trả về `true` xác nhận đã giải phóng thành công chỗ trống cho bản ghi mới.
    return true;
}

// ============================================================================
// CỤM 8: CẮT `count` DÒNG CŨ NHẤT Ở ĐẦU FILE SAU KHI NHẬN `SYNC_ACK` (`trim_oldest`)
// Móc nối: Được `ArduinoSyncIo::remove_lines(n)` gọi sau khi Cloud/Backend xác nhận đã lưu `n` bản ghi đầu; tịnh tiến `locked_prefix`.
// ============================================================================
// Xóa `count` dòng đầu tiên của hàng đợi theo thứ tự FIFO sau khi `BulkSyncEngine` nhận được `SYNC_ACK` hợp lệ từ Backend:
bool OfflineQueue::trim_oldest(size_t count) {
    // Nếu `count == 0` (không có dòng nào cần xóa), trả về `true` ngay lập tức mà không chạm vào bộ nhớ Flash:
    if (count == 0) {
        // Thoát sớm an toàn vì không có dòng đầu nào cần cắt bỏ khỏi hàng đợi.
        return true;
    }

// Nhánh 1: Cắt đầu file bằng tệp tạm `.tmp` trên `LittleFS` của ESP32 (`ARDUINO`):
#ifdef ARDUINO
    // Tạo đường dẫn tệp tạm `.tmp` trên LittleFS để chép phần đuôi còn lại của hàng đợi chưa đồng bộ.
    String tmp_path = file_path + ".tmp";
    // Nếu tệp hàng đợi không tồn tại (có thể đã bị xóa sạch trước đó), xem như thành công và trả về `true`:
    if (!LittleFS.exists(file_path.c_str())) {
        // Thoát sớm an toàn vì tệp hàng đợi không còn tồn tại để cắt đầu file.
        return true;
    }

    // Mở tệp hàng đợi hiện tại ở chế độ đọc `"r"` để duyệt bỏ qua `count` dòng đầu.
    File src = LittleFS.open(file_path.c_str(), "r");
    // Nếu không mở được tệp gốc `src` trên LittleFS (lỗi phần cứng Flash hoặc hết file descriptor):
    if (!src) {
        // Trả về `false` báo hiệu lỗi I/O để `BulkSyncEngine` giữ nguyên trạng thái và thử lại ở chu kỳ sau.
        return false;
    }

    // Mở tệp tạm `.tmp` ở chế độ ghi mới `"w"` để lưu các dòng còn lại sau `count` dòng đầu.
    File dst = LittleFS.open(tmp_path.c_str(), "w");
    // Nếu không tạo được tệp tạm `dst` (ví dụ thiếu dung lượng Flash trống để tạo file `.tmp` trên LittleFS):
    if (!dst) {
        // Đóng tệp `src` để tránh rò rỉ file handle LittleFS trước khi trả về `false`.
        src.close();
        // Trả về `false` giữ nguyên toàn bộ hàng đợi gốc trên Flash để không làm mất dữ liệu chờ đồng bộ.
        return false;
    }

    // Khởi tạo `skipped = 0` đếm số dòng đầu tiên đã bỏ qua thực tế (có thể nhỏ hơn `count` nếu file ít dòng hơn).
    size_t skipped = 0;
    // Khởi tạo `expected_bytes = 0` tính tổng số byte dự kiến ghi vào `.tmp` để kiểm chứng sau khi đóng file.
    size_t expected_bytes = 0;
    // Khởi tạo cờ `written = true` theo dõi toàn vẹn quá trình chép phần đuôi còn lại sang `.tmp`.
    bool written = true;
    // Đọc lần lượt từng dòng trong tệp gốc `src` cho đến cuối tệp:
    while (src.available()) {
        // Đọc một dòng JSONL trên LittleFS tính đến ký tự xuống dòng `'\n'` để chuẩn bị bỏ qua hoặc chép sang `.tmp`.
        String line = src.readStringUntil('\n');
        // Loại bỏ khoảng trắng và `\r` thừa ở hai đầu chuỗi để nhận diện đúng dòng hợp lệ.
        line.trim();
        // Bỏ qua các dòng trống để không đếm nhầm vào `skipped` hoặc chép dòng rỗng sang `.tmp`:
        if (line.isEmpty()) continue;

        // Nếu chưa bỏ qua đủ `count` dòng đầu tiên đã được Backend xác nhận qua `SYNC_ACK`:
        if (skipped < count) {
            // Tăng bộ đếm số dòng đã cắt bỏ `skipped` lên 1 để đánh dấu đã loại bỏ xong một dòng được ACK.
            skipped++;
            // Bỏ qua `count` dòng đầu tiên, không ghi dòng này sang tệp tạm `.tmp`.
            continue;
        }

        // Ghi phần dòng còn lại chưa đồng bộ sang `.tmp` và kiểm tra độ dài byte ghi ra có trọn vẹn không:
        if (dst.print(line) != line.length() || dst.print("\n") != 1) {
            // Đánh dấu `written = false` nếu ghi bị thiếu byte do lỗi Flash hoặc đầy phân vùng LittleFS.
            written = false;
            // Dừng vòng lặp ghi ngay lập tức để bảo toàn tệp gốc và dọn tệp tạm lỗi.
            break;
        }
        // Cộng dồn số byte dòng vừa ghi cộng 1 byte `'\n'` vào `expected_bytes` phục vụ kiểm tra kích thước.
        expected_bytes += line.length() + 1;
    }

    // Đóng tệp nguồn `src` sau khi đã đọc xong toàn bộ tệp gốc trên LittleFS.
    src.close();
    // Xả bộ đệm `dst` xuống bộ nhớ Flash LittleFS trước khi đóng tệp để tránh thiếu byte khi kiểm chứng.
    dst.flush();
    // Đóng tệp tạm `dst` để cập nhật kích thước thực tế trên hệ thống tệp trước khi kiểm tra `staged.size()`.
    dst.close();

    // Kiểm tra kích thước thực tế của `.tmp` sau khi đóng file để phát hiện lỗi ghi âm thầm trên LittleFS:
    if (written) {
        // File::flush/close không trả lỗi. Đọc lại kích thước sau khi đóng trước khi thay file gốc.
        File staged = LittleFS.open(tmp_path.c_str(), "r");
        // Xác nhận tệp tạm mở được và dung lượng byte thực tế khớp hoàn toàn `expected_bytes`.
        written = staged && staged.size() == expected_bytes;
        // Đóng handle `staged` trước khi gọi `LittleFS.rename` đè lên tệp gốc.
        if (staged) staged.close();
    }
    // LittleFS rename ghi đè đích bằng một thao tác, nên file cũ còn nguyên khi thay thất bại.
    if (!written || !LittleFS.rename(tmp_path.c_str(), file_path.c_str())) {
        // Xóa tệp tạm `.tmp` lỗi nếu ghi thiếu byte hoặc rename thất bại để không lãng phí Flash.
        LittleFS.remove(tmp_path.c_str());
        // Ghi log báo lỗi cắt tỉa lên Serial Monitor để kỹ sư biết thao tác `trim_oldest` không thành công.
        Serial.println("[OfflineQueue] ❌ Không thể lưu hàng đợi sau khi cắt tỉa.");
        // Trả về `false` để `BulkSyncEngine` biết `count` dòng đầu chưa bị xóa khỏi Flash.
        return false;
    }

    // Giảm `record_count` đi đúng `skipped` dòng vừa xóa (dùng phép kẹp chống underflow xuống âm).
    record_count = (record_count > skipped) ? (record_count - skipped) : 0;
    // Tịnh tiến `locked_prefix` đi đúng `skipped` dòng vừa cắt ở đầu file để chỉ số khóa luôn khớp với phần còn lại của hàng đợi:
    locked_prefix = (locked_prefix > skipped) ? (locked_prefix - skipped) : 0;
    // In thông báo Serial xác nhận số dòng cũ nhất đã được dọn và số bản ghi hiện còn lại trong hàng đợi:
    Serial.printf("[OfflineQueue] Đã cắt tỉa %u dòng cũ nhất. Bản ghi còn lại: %u\n",
                  // Ép kiểu `skipped` và `record_count` sang `unsigned int` để khớp định dạng `%u`.
                  static_cast<unsigned int>(skipped), static_cast<unsigned int>(record_count));
    // Trả về `true` báo hiệu `trim_oldest` hoàn tất an toàn và `record_count`/`locked_prefix` đã đồng bộ.
    return true;
// Nhánh 2: Cắt `count` dòng đầu trên hệ thống tệp PC khi chạy unit test `native`:
#else
    // Tạo đường dẫn tệp tạm `.tmp` nằm cùng thư mục với `file_path` trên máy tính.
    std::string tmp_path = file_path + ".tmp";
    // Mở tệp gốc `src` bằng `std::ifstream` để đọc các dòng hiện có.
    std::ifstream src(file_path);
    // Nếu file chưa tồn tại hoặc không mở được, xem như không có dòng nào cần cắt và trả về `true`:
    if (!src.is_open()) {
        // Thoát sớm an toàn vì chưa có tệp hàng đợi trên đĩa để thực hiện cắt đầu file.
        return true;
    }

    // Mở tệp tạm `dst` bằng `std::ofstream` để ghi lại phần đuôi còn lại của hàng đợi.
    std::ofstream dst(tmp_path);
    // Nếu không mở được tệp tạm `dst` trên hệ thống tệp máy tính (ví dụ đầy đĩa hoặc thiếu quyền):
    if (!dst.is_open()) {
        // Đóng tệp nguồn `src` trước khi thoát sớm để tránh giữ handle mở trên hệ điều hành.
        src.close();
        // Trả về `false` báo hiệu lỗi không thể tạo file tạm `.tmp`, giữ nguyên tệp gốc.
        return false;
    }

    // Khởi tạo `skipped = 0` để đếm chính xác số dòng hợp lệ ở đầu file đã bị bỏ qua.
    size_t skipped = 0;
    // Khai báo chuỗi đệm `line` để đọc từng dòng qua `std::getline`.
    std::string line;
    // Đọc từng dòng trong `src` cho tới EOF để bỏ qua `count` dòng đầu và chép phần còn lại:
    while (std::getline(src, line)) {
        // Bỏ qua dòng trống hoặc chỉ chứa khoảng trắng để không tính vào `skipped`:
        if (line.empty() || line.find_first_not_of(" \t\r\n") == std::string::npos) {
            // Tiếp tục sang dòng tiếp theo mà không tăng bộ đếm `skipped`.
            continue;
        }

        // Bỏ qua `count` dòng hợp lệ đầu tiên ở đầu tệp vì chúng đã được Backend xác nhận `SYNC_ACK`:
        if (skipped < count) {
            // Tăng số dòng đã cắt bỏ `skipped` lên 1 để kiểm soát đủ số dòng cần xóa.
            skipped++;
            // Không ghi dòng này vào tệp tạm `dst`, tiếp tục vòng đọc dòng kế tiếp.
            continue;
        }

        // Ghi các dòng còn lại vào tệp tạm `dst` kèm ký tự xuống dòng `"\n"`.
        dst << line << "\n";
    }

    // Đóng tệp nguồn `src` sau khi đọc xong toàn bộ dòng từ file gốc.
    src.close();
    // Xả bộ đệm `dst` xuống ổ đĩa hệ điều hành trước khi đóng file tạm.
    dst.flush();
    // Đóng tệp tạm `dst` để giải phóng khóa file trước khi thực hiện đổi tên đè lên file gốc.
    dst.close();

// Thay thế nguyên tử tệp gốc bằng tệp tạm `.tmp` tùy theo hệ điều hành Windows (`_WIN32`) hay POSIX:
#ifdef _WIN32
    // Trên Windows, dùng `MoveFileExA` với `MOVEFILE_REPLACE_EXISTING` để ghi đè `file_path` bằng `tmp_path`.
    const bool replaced = dst && MoveFileExA(tmp_path.c_str(), file_path.c_str(), MOVEFILE_REPLACE_EXISTING);
// Nhánh POSIX (Linux/macOS) dùng hàm chuẩn `std::rename` thay thế trực tiếp file đích:
#else
    // Trên POSIX, kiểm tra luồng `dst` hợp lệ và `std::rename` trả về `0` khi thay thế `file_path` bằng `tmp_path`.
    const bool replaced = dst && std::rename(tmp_path.c_str(), file_path.c_str()) == 0;
// Kết thúc nhánh thay thế file theo hệ điều hành Windows / POSIX.
#endif
    // Nếu ghi lỗi hoặc thay thế file thất bại (không thể ghi đè file hàng đợi gốc):
    if (!replaced) {
        // Xóa tệp tạm `.tmp` để tránh rác và giữ nguyên tệp hàng đợi gốc.
        std::remove(tmp_path.c_str());
        // Trả về `false` báo hiệu thao tác `trim_oldest` thất bại để `BulkSyncEngine` giữ nguyên trạng thái và thử lại sau.
        return false;
    }

    // Cập nhật `record_count` trừ đi số dòng đã cắt `skipped` (tránh underflow nếu `skipped >= record_count`).
    record_count = (record_count > skipped) ? (record_count - skipped) : 0;
    // Tịnh tiến `locked_prefix` tương ứng theo số dòng đầu vừa xóa để không lệch vùng khóa trên native test.
    locked_prefix = (locked_prefix > skipped) ? (locked_prefix - skipped) : 0;
    // Trả về `true` xác nhận cắt bỏ `skipped` dòng đầu thành công trên môi trường `native`.
    return true;
// Kết thúc nhánh biên dịch phân tách `ARDUINO` (LittleFS) và `native` (PC filesystem) của hàm `trim_oldest`.
#endif
}
```

---

## 7. `offline_queue.cpp` — Nhóm 5: Đọc Lô Dữ liệu cho Bulk Sync & Xóa sạch Hàng đợi (`read_chunk`, `clear`)

Hai hàm cuối cùng phục vụ trực tiếp cho `BulkSyncEngine` (Task **E04**): `read_chunk(max_records, skip_records)` đọc từng lô tối đa `100` dòng theo kiểu phân trang (`skip_records` bỏ qua những dòng đầu đang chờ hoặc giữ lại để đồng bộ theo batch mà không nạp hết cả file vào RAM), còn `clear()` xóa hẳn tệp `/offline_queue.jsonl` và đưa `record_count` cùng `locked_prefix` về `0` khi hàng đợi được dọn sạch hoàn toàn.

```cpp
// ============================================================================
// CỤM 9: ĐỌC LÔ DỮ LIỆU (`read_chunk`) & XÓA SẠCH HÀNG ĐỢI (`clear`) PHỤC VỤ `BulkSyncEngine`
// Móc nối: `ArduinoSyncIo` gọi `read_chunk(100, skip)` để gửi `SYNC_BATCH` qua MQTT và gọi `clear()` khi dọn sạch toàn bộ.
// ============================================================================
// Đọc tối đa `max_records` bản ghi JSONL (sau khi bỏ qua `skip_records` dòng đầu) để gửi một lô đồng bộ `SYNC_BATCH`:
std::vector<String> OfflineQueue::read_chunk(size_t max_records, size_t skip_records) {
    // Khai báo vector kết quả `chunk` chứa tối đa `max_records` chuỗi dòng JSONL để trả về cho `BulkSyncEngine`.
    std::vector<String> chunk;
    // Nếu caller yêu cầu `max_records == 0`, trả về vector rỗng ngay lập tức để tránh mở file Flash không cần thiết:
    if (max_records == 0) {
        // Trả về `chunk` rỗng ngay lập tức vì caller không yêu cầu lấy bản ghi nào.
        return chunk;
    }

// Nhánh 1: Đọc lô dữ liệu theo phân trang từ `LittleFS` trên ESP32 (`ARDUINO`):
#ifdef ARDUINO
    // Nếu tệp hàng đợi chưa tồn tại trên LittleFS, trả về `chunk` rỗng:
    if (!LittleFS.exists(file_path.c_str())) {
        // Không có tệp dữ liệu ngoại tuyến nào trên Flash để đồng bộ -> trả về vector rỗng.
        return chunk;
    }

    // Mở tệp hàng đợi ở chế độ chỉ đọc `"r"` để trích xuất lô bản ghi từ vị trí `skip_records`.
    File f = LittleFS.open(file_path.c_str(), "r");
    // Nếu mở tệp thất bại, trả về `chunk` rỗng để `BulkSyncEngine` thử lại ở chu kỳ đồng bộ sau:
    if (!f) {
        // Trả về `chunk` rỗng do không thể mở file hàng đợi trên LittleFS.
        return chunk;
    }

    // Khởi tạo bộ đếm số dòng hợp lệ đã bỏ qua `skipped = 0` nhằm định vị đúng điểm bắt đầu của lô `chunk`.
    size_t skipped = 0;
    // Đọc từng dòng cho đến khi hết file HOẶC đã gom đủ `max_records` phần tử vào `chunk`:
    while (f.available() && chunk.size() < max_records) {
        // Đọc một dòng JSONL từ tệp trên LittleFS tính đến ký tự xuống dòng `'\n'`.
        String line = f.readStringUntil('\n');
        // Cắt khoảng trắng và `\r` thừa ở hai đầu dòng để kiểm tra dòng trống chính xác.
        line.trim();
        // Bỏ qua dòng trống để không tính vào `skip_records` và không đẩy chuỗi rỗng vào lô gửi MQTT:
        if (line.isEmpty()) continue;

        // Nếu chưa bỏ qua đủ `skip_records` dòng đầu theo yêu cầu phân trang:
        if (skipped < skip_records) {
            // Tăng `skipped` lên 1 và bỏ qua dòng hiện tại vì dòng này thuộc các lô trước hoặc vùng đã đọc.
            skipped++;
            // Tiếp tục đọc dòng kế tiếp từ LittleFS mà chưa thêm dòng hiện tại vào `chunk`.
            continue;
        }

        // Thêm dòng JSONL hợp lệ vào cuối vector `chunk` để gửi lên Cloud trong gói `SYNC_BATCH`.
        chunk.push_back(line);
    }
    // Đóng file `f` sau khi đọc đủ lô hoặc hết tệp để giải phóng file descriptor LittleFS.
    f.close();
// Nhánh 2: Đọc lô dữ liệu bằng `std::ifstream` trên môi trường unit test `native`:
#else
    // Mở tệp hàng đợi tại `file_path` bằng `std::ifstream` để đọc tuần tự từng dòng JSONL.
    std::ifstream f(file_path);
    // Nếu không mở được file (chưa có dữ liệu ngoại tuyến trên đĩa), trả về `chunk` rỗng:
    if (!f.is_open()) {
        // Thoát sớm với vector `chunk` rỗng vì chưa tồn tại tệp hàng đợi.
        return chunk;
    }

    // Khởi tạo `skipped = 0` đếm số dòng hợp lệ đã bỏ qua ở đầu file theo tham số `skip_records`.
    size_t skipped = 0;
    // Khai báo chuỗi đệm `line` để nhận kết quả từng dòng từ `std::getline`.
    std::string line;
    // Lặp đọc từng dòng cho đến EOF hoặc đến khi `chunk` đạt đủ `max_records` dòng:
    while (std::getline(f, line) && chunk.size() < max_records) {
        // Bỏ qua dòng trống hoặc toàn ký tự trắng để chỉ đếm dòng JSONL thực sự:
        if (line.empty() || line.find_first_not_of(" \t\r\n") == std::string::npos) {
            // Tiếp tục đọc dòng tiếp theo trên đĩa mà không tăng bộ đếm `skipped`.
            continue;
        }

        // Nếu chưa vượt qua đủ `skip_records` dòng đầu (bỏ qua các bản ghi thuộc phần đầu):
        if (skipped < skip_records) {
            // Tăng bộ đếm `skipped` lên 1 cho dòng hợp lệ vừa bỏ qua trong quá trình phân trang đọc file.
            skipped++;
            // Bỏ qua dòng này trong quá trình phân trang, chưa đưa vào vector `chunk`.
            continue;
        }

        // Đẩy dòng JSONL hợp lệ vào `chunk` (trên môi trường `native`, `String` chính là `std::string`).
        chunk.push_back(line);
    }
    // Đóng luồng file `std::ifstream` sau khi thu thập xong lô dữ liệu cần đồng bộ.
    f.close();
// Kết thúc nhánh biên dịch phân tách `ARDUINO` (LittleFS) và `native` (PC filesystem) của hàm `read_chunk`.
#endif

    // Trả về vector `chunk` chứa tối đa `max_records` bản ghi JSONL sẵn sàng cho `BulkSyncEngine`.
    return chunk;
}

// Xóa hoàn toàn tệp hàng đợi khỏi Flash/đĩa và đặt lại toàn bộ bộ đếm trạng thái về 0:
bool OfflineQueue::clear() {
// Nhánh `ARDUINO`: xóa tệp trên phân vùng LittleFS nếu đang tồn tại:
#ifdef ARDUINO
    // Kiểm tra sự tồn tại của `file_path` trước khi gọi `remove` để tránh cảnh báo không cần thiết từ LittleFS:
    if (LittleFS.exists(file_path.c_str())) {
        // Xóa vĩnh viễn tệp `/offline_queue.jsonl` khỏi phân vùng Flash LittleFS.
        LittleFS.remove(file_path.c_str());
    }
// Nhánh `native`: xóa tệp hàng đợi trên hệ thống tệp PC bằng `std::remove`:
#else
    // Gọi `std::remove` xóa file tại `file_path` (bỏ qua an toàn nếu file không tồn tại).
    std::remove(file_path.c_str());
// Kết thúc nhánh xóa file giữa `ARDUINO` (LittleFS) và `native` (`std::remove`).
#endif
    // Đặt lại số bản ghi hiện có `record_count` về `0` sau khi đã dọn sạch file.
    record_count = 0;
    // Đặt lại độ dài vùng khóa `locked_prefix` về `0` vì toàn bộ hàng đợi đã được dọn sạch hoàn toàn.
    locked_prefix = 0;
    // Trả về `true` báo hiệu đã xóa sạch toàn bộ tệp hàng đợi và đưa trạng thái `OfflineQueue` về rỗng thành công.
    return true;
}

// Đóng không gian tên `offline_queue` kết thúc toàn bộ phần cài đặt của `offline_queue.cpp`.
} // Đóng namespace `offline_queue` kết thúc phần cài đặt hàng đợi ngoại tuyến trong `offline_queue.cpp`.
```
