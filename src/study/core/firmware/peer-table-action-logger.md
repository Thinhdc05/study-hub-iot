# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `peer_gateway_table.h` & `lan_action_logger.h`

Hai tệp header gọn nhẹ này tạo thành **hai cầu nối dữ liệu cốt lõi** cho Cổng cứu hộ đa phòng (`E05`) và Hàng đợi lịch sử ngoại tuyến (`E03`):
- `PeerGatewayTable` (`firmware/src/lan_control/peer_gateway_table.h`) lưu danh bạ tối đa **8 Gateway hàng xóm** trong mạng LAN (`MAC`, `IP`, `space_name`, `last_seen_ms`), được `LanSensorBus` cập nhật mỗi khi nhận gói UDP `PING` hợp lệ (chu kỳ 10 giây) và được `LanServer::handle_status()` xuất ra mảng `peers[]` để trình duyệt trên Portal đa phòng tự fetch song song từng phòng. Bảng tự động hết hạn sau **30 giây (`DEFAULT_PEER_TTL_MS`)**, cập nhật IP mới khi DHCP đổi dựa trên khóa `mac`, và ưu tiên đẩy mục hết hạn trước rồi mới LRU.
- `LanActionLogger` (`firmware/src/lan_control/lan_action_logger.h`) áp dụng mẫu **Dependency Inversion (Tiêm phụ thuộc)** để tách rời `LanServer` (`E05`) khỏi `OfflineQueue` (`E03`): khi có mạng hoặc mất mạng mà người dùng bấm nút bật/tắt thiết bị trực tiếp trên LAN Portal (`POST /local/command`), `QueueLanActionLogger` tự động lấy `millis()` đóng dấu `offset_ms` và đẩy bản ghi `"action"` với `triggered_by = "LAN"` vào `OfflineQueue` để sau này tính tiền điện B11 không bị mất dấu vết thao tác cục bộ.

---

## 1. `peer_gateway_table.h` — Cấu trúc `PeerGateway`, Khởi tạo & Cập nhật Danh bạ Hàng xóm (`update_peer`)

Phần đầu của `peer_gateway_table.h` định nghĩa giới hạn tài nguyên cho vi điều khiển (8 peer, TTL 30 giây), struct `PeerGateway` kiểm tra trạng thái còn sống `is_active()`, và hàm `update_peer()` xử lý đủ 4 tình huống khi nhận gói `PING` từ `LanSensorBus`.

```cpp
// ============================================================================
// CỤM 1: KHAI BÁO `PeerGatewayTable`, KIỂM TRA TTL & CẬP NHẬT DANH BẠ (`peer_gateway_table.h`)
// Móc nối: `LanSensorBus::handle_packet()` gọi `peer_table_ref_->update_peer(...)` khi nhận gói `PING` hợp lệ; `LanServer::handle_status()` đọc danh sách qua `get_active_peers(...)`.
// ============================================================================

// Header guard ngăn nạp trùng file khi nhiều module (`lan_server.h`, `lan_sensor_bus.h`, `test_peer_gateway_table`) cùng include.
#ifndef PEER_GATEWAY_TABLE_H
#define PEER_GATEWAY_TABLE_H

// Nạp `<stdint.h>` cho `uint32_t`, `uint64_t` (tương thích 64-bit `esp_timer` / `millis()`), `<string>`, `<vector>` và `<cstddef>` (thuần C++ chạy được cả test native).
#include <stdint.h>
#include <string>
#include <vector>
#include <cstddef>

// Quản lý danh sách các ESP32 Gateway hàng xóm trong cùng mạng LAN phục vụ Web Portal đa phòng (E05).
class PeerGatewayTable {
public:
    // Thời hạn sống mặc định 30 giây (`30.000 ms`): vì mỗi Gateway phát `PING` mỗi 10 giây, quá 3 chu kỳ (30s) không thấy tin mới tức là Gateway hàng xóm đã mất nguồn hoặc rớt Wi-Fi.
    static constexpr uint32_t DEFAULT_PEER_TTL_MS = 30000;
    // Giới hạn cứng tối đa 8 hàng xóm trong RAM để kiểm soát dung lượng JSON `/local/status` và số kết nối fetch song song của trình duyệt.
    static constexpr size_t   MAX_PEER_GATEWAYS   = 8;

    // Bản ghi thông tin của một Gateway hàng xóm thu thập từ gói UDP `PING`.
    struct PeerGateway {
        std::string mac;          // Địa chỉ MAC 12 ký tự hex làm khóa định danh cố định (không đổi dù router DHCP cấp IP khác).
        std::string ip;           // Địa chỉ IPv4 LAN hiện tại để trình duyệt gọi `http://<ip>/local/status` và `/local/command`.
        std::string space_name;   // Tên phòng đã được lọc ký tự HTML/UTF-8 qua `lan_packet::ping_space_label()`.
        uint64_t    last_seen_ms; // Mốc thời gian gần nhất nhận được gói `PING` hợp lệ (tính theo đồng hồ đơn điệu ms).

        // Kiểm tra Gateway này còn hoạt động trong cửa sổ TTL hay đã hết hạn.
        bool is_active(uint64_t now_ms, uint32_t ttl_ms = DEFAULT_PEER_TTL_MS) const {
            // Chặn an toàn nếu `now_ms < last_seen_ms` (tránh tràn số không dấu `uint64_t` khi so sánh lệch đồng hồ).
            if (now_ms < last_seen_ms) return false;
            return (now_ms - last_seen_ms) <= ttl_ms;
        }
    };

private:
    // Danh sách peer lưu liên tiếp trong RAM; dùng `reserve(8)` trong constructor để không tái cấp phát heap lắt nhắt.
    std::vector<PeerGateway> peers;

public:
    PeerGatewayTable() {
        peers.reserve(MAX_PEER_GATEWAYS);
    }

    // Thêm mới hoặc cập nhật một Gateway hàng xóm khi nhận được gói `PING` hợp lệ từ `LanSensorBus`.
    bool update_peer(const std::string& mac, const std::string& ip,
                     const std::string& space_name, uint64_t now_ms) {
        // Từ chối bản tin thiếu định danh MAC hoặc địa chỉ IP.
        if (mac.empty() || ip.empty()) {
            return false;
        }

        // Bước 1: Nếu MAC đã tồn tại -> cập nhật IP mới (xử lý đổi IP do DHCP), cập nhật `space_name` (nếu không rỗng) và làm mới mốc `last_seen_ms`.
        for (auto& peer : peers) {
            if (peer.mac == mac) {
                peer.ip = ip;
                if (!space_name.empty()) {
                    peer.space_name = space_name;
                }
                peer.last_seen_ms = now_ms;
                return true;
            }
        }

        // Bước 2: Nếu là MAC mới và bảng chưa đạt trần 8 phần tử -> chèn thêm vào cuối danh sách.
        if (peers.size() < MAX_PEER_GATEWAYS) {
            peers.push_back({mac, ip, space_name, now_ms});
            return true;
        }

        // Bước 3: Nếu bảng đã đủ 8 phần tử -> ưu tiên tìm mục ĐÃ HẾT HẠN (`!is_active`) có `last_seen_ms` nhỏ nhất (cũ nhất) để ghi đè trước.
        size_t oldest_inactive_idx = MAX_PEER_GATEWAYS;
        uint64_t oldest_inactive_time = UINT64_MAX;

        for (size_t i = 0; i < peers.size(); ++i) {
            if (!peers[i].is_active(now_ms)) {
                if (peers[i].last_seen_ms < oldest_inactive_time) {
                    oldest_inactive_time = peers[i].last_seen_ms;
                    oldest_inactive_idx = i;
                }
            }
        }

        if (oldest_inactive_idx < peers.size()) {
            peers[oldest_inactive_idx] = {mac, ip, space_name, now_ms};
            return true;
        }

        // Bước 4: Nếu cả 8 hàng xóm đều đang active -> thay thế mục hoạt động cũ nhất (chính sách LRU — Least Recently Used).
        size_t oldest_idx = 0;
        uint64_t oldest_time = peers[0].last_seen_ms;
        for (size_t i = 1; i < peers.size(); ++i) {
            if (peers[i].last_seen_ms < oldest_time) {
                oldest_time = peers[i].last_seen_ms;
                oldest_idx = i;
            }
        }
        peers[oldest_idx] = {mac, ip, space_name, now_ms};
        return true;
    }
```

---

## 2. `peer_gateway_table.h` — Truy vấn Danh sách Active, Đếm & Dọn Bảng

Các hàm dưới đây được `LanServer` và bộ test `test_peer_gateway_table` gọi để trích xuất chỉ những Gateway đang còn sống trong vòng 30 giây gần nhất mà không làm biến đổi mảng gốc.

```cpp
// ============================================================================
// CỤM 2: TRUY VẤN PEER CÒN HOẠT ĐỘNG & TIỆN ÍCH (`peer_gateway_table.h`)
// Móc nối: `LanServer::handle_status()` gọi `get_active_peers(now_ms)` để xuất mảng `peers[]` cho `lan_portal_html.h`.
// ============================================================================

    // Trả về danh sách các Gateway hàng xóm đang còn hạn (`now_ms - last_seen_ms <= ttl_ms`) để gắn vào JSON `/local/status`.
    std::vector<PeerGateway> get_active_peers(uint64_t now_ms, uint32_t ttl_ms = DEFAULT_PEER_TTL_MS) const {
        std::vector<PeerGateway> result;
        for (const auto& peer : peers) {
            if (peer.is_active(now_ms, ttl_ms)) {
                result.push_back(peer);
            }
        }
        return result;
    }

    // Đếm nhanh số hàng xóm đang hoạt động (phục vụ chẩn đoán / unit test mà không cần copy vector kết quả).
    size_t count_active(uint64_t now_ms, uint32_t ttl_ms = DEFAULT_PEER_TTL_MS) const {
        size_t count = 0;
        for (const auto& peer : peers) {
            if (peer.is_active(now_ms, ttl_ms)) {
                count++;
            }
        }
        return count;
    }

    // Xóa sạch danh sách peer (ví dụ khi reset trạng thái mạng trong kiểm thử).
    void clear() {
        peers.clear();
    }

    // Trả về tham chiếu hằng tới toàn bộ vector nội bộ (kể cả peer đã hết hạn) cho unit test kiểm tra logic LRU.
    const std::vector<PeerGateway>& get_all_peers() const {
        return peers;
    }
};

#endif // PEER_GATEWAY_TABLE_H
```

---

## 3. `lan_action_logger.h` — Cầu nối Dependency Inversion giữa Cổng Cứu Hộ (E05) và Hàng Đợi Offline (E03)

Nếu `LanServer` (`E05`) gọi thẳng vào `OfflineQueue` (`E03`), hai module sẽ bị cột chặt với nhau: lúc nhóm phát triển E05 trước khi E03 hoàn thiện (hoặc khi chạy test riêng `LanServer`), code sẽ không biên dịch được. Bằng cách định nghĩa interface trừu tượng `LanActionLogger`, `LanServer` chỉ cần gọi `action_logger->log_action(device_id, command)` sau khi điều khiển phần cứng thành công. Trong `main.cpp` (`setup()`), firmware tiêm `QueueLanActionLogger(offline_queue)` vào `LanServer` để mọi lệnh từ LAN Portal đều đi thẳng xuống `/offline_queue.jsonl` với dấu thời gian `offset_ms = millis()` và nguồn `triggered_by = "LAN"`.

```cpp
// ============================================================================
// CỤM 3: INTERFACE `LanActionLogger` & CẦU NỐI `QueueLanActionLogger` (`lan_action_logger.h`)
// Móc nối: `LanServer::handle_command()` gọi `action_logger->log_action(...)` sau khi `DriverRegistry::execute_command()` thành công; `main.cpp` gắn `QueueLanActionLogger(offline_queue)` trong `setup()`.
// ============================================================================

#ifndef LAN_ACTION_LOGGER_H
#define LAN_ACTION_LOGGER_H

#include <Arduino.h>
#include <ArduinoJson.h>

// Hợp đồng trừu tượng tách rời tầng WebServer LAN (E05) khỏi tầng lưu trữ Flash (E03).
class LanActionLogger {
public:
    // Destructor ảo bắt buộc để hủy an toàn đối tượng lớp con thông qua `std::shared_ptr<LanActionLogger>` trong `LanServer`.
    virtual ~LanActionLogger() = default;

    // Ghi nhận một thao tác điều khiển thiết bị qua mạng LAN thành công kèm `device_id` và JSON lệnh `command`.
    virtual void log_action(const String& device_id, const JsonObjectConst& command) = 0;
};

// Bản cài đặt mặc định nhẹ nhất (dùng khi khởi tạo `LanServer` trước khi nối `OfflineQueue` hoặc khi test E05 độc lập): chỉ in audit log ra cổng Serial.
class DefaultLanActionLogger : public LanActionLogger {
public:
    void log_action(const String& device_id, const JsonObjectConst& command) override {
        String cmd_str;
        serializeJson(command, cmd_str);
        Serial.printf("[LAN-Audit] Đã thực thi lệnh LAN cho thiết bị '%s': %s\n",
                      device_id.c_str(), cmd_str.c_str());
    }
};

// Nạp khai báo `OfflineQueue` để tạo lớp cầu nối ghi thẳng lịch sử thao tác LAN xuống Flash LittleFS.
#include "../offline/offline_queue.h"

// Bản cài đặt chính thức dùng trên firmware thật: nhận lệnh từ `LanServer::handle_command()` và đẩy xuống `OfflineQueue` để Bulk Sync gửi bù về Backend tính giờ chạy và kWh.
class QueueLanActionLogger : public LanActionLogger {
public:
    // Giữ tham chiếu tới thực thể `offline_queue` duy nhất được tạo trong `main.cpp` (dùng `explicit` tránh ép kiểu ngầm).
    explicit QueueLanActionLogger(offline_queue::OfflineQueue& queue)
        : queue_ref(queue) {}

    // Đọc đồng hồ `millis()` tại thời điểm thao tác làm `offset_ms` và đẩy bản ghi action với nhãn `triggered_by = "LAN"` xuống `/offline_queue.jsonl`.
    void log_action(const String& device_id, const JsonObjectConst& command) override {
        uint64_t now_ms = millis();
        queue_ref.push_action(device_id, command, now_ms, "LAN");
    }

private:
    offline_queue::OfflineQueue& queue_ref;
};

#endif // LAN_ACTION_LOGGER_H
```
