# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `lan_portal_html.h`

Tệp header C++ `firmware/src/lan_control/lan_portal_html.h` (638 dòng) chứa toàn bộ mã nguồn HTML, CSS và JavaScript của **Cổng Web Cứu Hộ Cục Bộ (Rescue Web Portal — Task E05, gia cố bảo mật `#68` & `#76`/`#78`, nâng cấp giao diện Bento Grid `#82`)**, được đóng gói thành một hằng chuỗi raw string literal `LOCAL_PORTAL_HTML[]` lưu trực tiếp trong bộ nhớ Flash (`PROGMEM`) của ESP32:
- **0 byte LittleFS & 0 byte copy trên RAM**: Nhờ lưu trong `PROGMEM` và được `LanServer::handle_portal()` phát trực tiếp qua `server.send_P(200, "text/html", LOCAL_PORTAL_HTML)`, giao diện cứu hộ không phụ thuộc hệ thống tệp `LittleFS` (vẫn mở được ngay cả khi phân vùng tệp bị lỗi hoặc chưa nạp) và không tiêu tốn heap RAM quý giá của ESP32 để sao chép chuỗi HTML tĩnh.
- **Hoạt động 100% ngoại tuyến ở cả L1 (LAN) và L2 (SoftAP `192.168.4.1`)**: Toàn bộ biến màu dark-mode, layout CSS, biểu tượng emoji và logic JavaScript đều tự đóng gói (self-contained), tuyệt đối không gọi bất kỳ CDN bên ngoài nào (Google Fonts, Tailwind CDN, icon CDN) nên chạy mượt mà ngay cả khi đứt cáp Internet hoặc điện thoại nối thẳng vào Wi-Fi cứu hộ `SoftAP`.
- **Tổng hợp đa phòng dạng Bento Grid (`#82`) — Cơ chế 4 (Client-side Peer Aggregation)**: Sau khi xác thực thành công với Gateway chủ tại `/local/status`, trình duyệt đọc mảng `peers[]` (danh bạ các Gateway hàng xóm nhận qua UDP LAN Bus) và tự động gọi song song `fetch("http://" + peer.ip + "/local/status")` (kèm timeout `2000ms` bằng `AbortController`) để dựng bảng điều khiển hợp nhất toàn nhà trong lưới `.rooms-grid` và thanh lọc theo phòng `#spaceFilterBar`.
- **Thuật toán SHA-256 thuần JS (Pure-JS Fallback) & tính `X-Local-Token`**: Do Web Portal phục vụ qua HTTP thuần (không phải HTTPS), API bảo mật trình duyệt `window.crypto.subtle` bị vô hiệu hóa ở ngữ cảnh không an toàn (non-secure context). Vì vậy tệp nhúng sẵn hàm `sha256(ascii)` viết bằng JS thuần để tính `X-Local-Token = sha256(pin + scope).substring(0, 16).toLowerCase()` ngay trên trình duyệt (`scope = "status"` khi gọi `GET /local/status`, `scope = deviceId` khi gọi `POST /local/command`), khớp chính xác với `TokenVerifier::generate_token()` trên ESP32 (tính trực tiếp inline tại `refreshAll()` và `sendCommand()`).
- **Ngăn chặn XSS từ dữ liệu mạng LAN (`#68`)**: Danh sách `peers[]` đến từ các thiết bị khác trong mạng LAN được xử lý theo nguyên tắc không tin cậy: địa chỉ `peer.ip` bắt buộc khớp regex IPv4 thuần túy (`/^\d{1,3}(\.\d{1,3}){3}$/`), còn tên phòng (`localRoomName`, `peerName`, `pData.space_name`), nhãn trạng thái peer và thông báo PIN/Toast đều được gán bằng thuộc tính DOM `.textContent` (không dùng nội suy HTML thô cho tên phòng) để vô hiệu hóa kịch bản chèn mã độc `<script>`/`onerror` qua tên không gian từ mạng LAN.

---

## 1. Khai báo `PROGMEM`, HTML `<head>` & Hệ thống CSS Bento Grid (`#82`)

Cụm đầu tiên (dòng `1–128`) định nghĩa include guard cho C++, khai báo chuỗi hằng `LOCAL_PORTAL_HTML[] PROGMEM` dùng cú pháp raw string literal `R"rawliteral(...)rawliteral"` (giúp nhúng nguyên văn HTML/CSS/JS mà không cần escape dấu ngoặc kép `"`), cùng toàn bộ CSS nội tuyến theo thiết kế Dark Mode Bento Grid: biến màu `:root`, header, banner thông báo P2P LAN Bus, lưới 4 thẻ KPI (`.grid-kpi`), thanh chip lọc phòng cuộn ngang (`.space-filters`), lưới thẻ phòng đáp ứng thiết bị di động (`.rooms-grid`), hàng thiết bị chấp hành/cảm biến, khung luật biên, thanh nhập PIN, toast thông báo và các tab tính năng yêu cầu Cloud ở chân trang.

```cpp
// ============================================================================
// CỤM 1: INCLUDE GUARD, KHAI BÁO `PROGMEM`, `<head>` & BỘ CSS BENTO GRID (#82)
// Móc nối: `lan_server.cpp` gọi `server.send_P(200, "text/html", LOCAL_PORTAL_HTML)`
// để truyền trực tiếp nội dung từ Flash ra socket TCP mà không tốn RAM heap.
// ============================================================================
#ifndef LAN_PORTAL_HTML_H // Kiểm tra macro bảo vệ tránh nạp trùng lặp header `lan_portal_html.h` nhiều lần trong một đơn vị biên dịch.
#define LAN_PORTAL_HTML_H // Định nghĩa macro đánh dấu tệp header `LAN_PORTAL_HTML_H` đã được nạp vào bộ tiền xử lý C++.

#include <Arduino.h> // Nhập thư viện lõi Arduino/ESP32 để có sẵn từ khóa `PROGMEM` đặt hằng dữ liệu vào phân vùng Flash (`.irom0.text` / `.rodata`).

/**
 * @brief Giao diện Web Cứu hộ Cục bộ (Rescue Web Portal) Đa Phòng (Multi-Room Bento Grid)
 * Lưu trữ trong bộ nhớ Flash (PROGMEM) — Không chiếm RAM, không phụ thuộc LittleFS,
 * không cần CDN ngoài (chạy 100% offline cả khi đứt cáp hoặc mất router SoftAP).
 *
 * Hỗ trợ Cơ chế 4: Client-side Peer Aggregation — Trình duyệt tự gọi song song tới các
 * Gateway hàng xóm (peers) trong mạng LAN để hiển thị bảng điều khiển hợp nhất toàn nhà.
 * Căn cứ: docs/04-contract.md Mục 3.5 & Task E05.
 */
// Khai báo mảng ký tự tĩnh `LOCAL_PORTAL_HTML[]` gắn thuộc tính `PROGMEM` (nằm hoàn toàn trên Flash) bằng C++11 raw string literal `R"rawliteral(...)rawliteral"`:
static const char LOCAL_PORTAL_HTML[] PROGMEM = R"rawliteral(<!DOCTYPE html>
<html lang="vi"> <!-- Khai báo thẻ gốc HTML5 với ngôn ngữ tiếng Việt (`vi`) giúp trình duyệt nhận diện đúng bảng mã và hỗ trợ đọc màn hình. -->
<head>
<meta charset="UTF-8"> <!-- Chỉ định bộ mã ký tự UTF-8 để hiển thị đầy đủ dấu tiếng Việt và biểu tượng emoji nội tuyến không cần font ngoài. -->
<meta name="viewport" content="width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no"> <!-- Khóa tỷ lệ khung nhìn 1:1 trên điện thoại khi cứu hộ qua SoftAP, tránh phóng to ngoài ý muốn khi bấm nhanh nút công tắc. -->
<title>UPJ IoT Gateway — Rescue Portal</title> <!-- Tiêu đề hiển thị trên tab trình duyệt khi truy cập IP Gateway hoặc `192.168.4.1`. -->
<style>
/* Khai báo các biến CSS tùy chỉnh (Custom Properties) định nghĩa bảng màu Dark Mode, bo góc và đổ bóng dùng chung toàn Portal: */
:root {
  --bg: #0b0f19; /* Màu nền chính xanh đen đậm giúp dễ đọc trong môi trường tối hoặc lúc mất điện lưới phải dùng điện thoại cứu hộ. */
  --surface: #131b2e; /* Màu nền cấp 1 cho các khối bao lớn: thẻ phòng `.room-card`, thẻ `.kpi-card`, khung nhập PIN và khung luật biên. */
  --card: #1e293b; /* Màu nền cấp 2 cho từng mục thiết bị chấp hành `.actuator-item`, ô cảm biến `.sensor-box` và ô input PIN. */
  --card-hover: #24344d; /* Màu nền nổi bật hơn một bậc khi di chuột qua từng dòng thiết bị chấp hành để phản hồi tương tác. */
  --border: #334155; /* Màu đường viền xám xanh dịu tạo ranh giới rõ giữa các khối Bento mà không gây chói mắt. */
  --border-focus: #3b82f6; /* Màu viền xanh dương khi phần tử nhận tiêu điểm (focus). */
  --text: #f8fafc; /* Màu chữ chính trắng ngà có độ tương phản cao trên nền tối `--bg` và `--surface`. */
  --muted: #94a3b8; /* Màu chữ phụ xám nhạt dùng cho mô tả, nhãn phụ đề, `device_id` và thông số chân GPIO. */
  --blue: #3b82f6; /* Màu chủ đạo xanh dương cho nút Mở Khóa, chip lọc phòng đang chọn và điểm nhấn thương hiệu. */
  --blue-light: #60a5fa; /* Màu xanh dương sáng dùng cho badge LAN, nhãn tiêu đề luật và liên kết nổi bật trên nền tối. */
  --green: #10b981; /* Màu xanh ngọc biểu thị trạng thái BẬT (`ON`), peer trực tuyến (`ONLINE`) và thao tác thành công. */
  --green-bg: rgba(16,185,129,0.15); /* Nền xanh ngọc bán trong suốt cho các thành phần trạng thái tích cực. */
  --amber: #f59e0b; /* Màu hổ phách cảnh báo dùng cho chế độ SoftAP cứu hộ và lưu ý AP Isolation. */
  --amber-bg: rgba(245,158,11,0.15); /* Nền hổ phách dịu 15% độ mờ dành cho badge chế độ SoftAP (`192.168.4.1`). */
  --red: #ef4444; /* Màu đỏ cảnh báo dùng khi peer mất kết nối hoặc phát sinh lỗi xác thực. */
  --red-bg: rgba(239,68,68,0.15); /* Nền đỏ bán trong suốt dùng cho vùng nhấn mạnh trạng thái lỗi. */
  --purple: #8b5cf6; /* Biến màu tím dự phòng cho các phần mở rộng giao diện trên hệ thống màu thống nhất. */
  --radius: 12px; /* Bán kính bo góc chuẩn `12px` tạo cảm giác thẻ Bento hiện đại, đồng bộ giữa các khối chính. */
  --shadow: 0 4px 12px rgba(0,0,0,0.3); /* Đổ bóng mềm tạo chiều sâu phân lớp cho từng thẻ phòng `.room-card`. */
}
/* Reset khoảng cách mặc định và dùng font hệ thống (System Font Stack) để tải tức thì 0ms khi không có Internet: */
* { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
/* Định dạng phần thân trang: giới hạn chiều rộng tối đa `1200px`, căn giữa màn hình lớn và chừa lề `16px` cho màn hình điện thoại: */
body { background: var(--bg); color: var(--text); padding: 16px; max-width: 1200px; margin: 0 auto; line-height: 1.5; }

/* Header */
/* Thanh đầu trang dùng Flexbox giãn hai đầu, tự xuống dòng (`flex-wrap: wrap`) trên màn hình hẹp kèm gạch chân phân tách: */
header { display: flex; align-items: center; justify-content: space-between; padding-bottom: 16px; border-bottom: 1px solid var(--border); margin-bottom: 16px; flex-wrap: wrap; gap: 12px; }
/* Nhóm logo và tiêu đề thương hiệu căn ngang với khoảng cách `12px`: */
.brand { display: flex; align-items: center; gap: 12px; }
/* Ô vuông logo `40x40px` dùng gradient xanh dương và bóng phát sáng nhẹ thay thế cho ảnh PNG/SVG ngoài: */
.logo { width: 40px; height: 40px; background: linear-gradient(135deg, #3b82f6, #1d4ed8); border-radius: 10px; display: flex; align-items: center; justify-content: center; font-weight: bold; font-size: 20px; box-shadow: 0 2px 8px rgba(59,130,246,0.4); }
/* Nhóm nhãn bên phải header hiển thị IP host hiện tại và huy hiệu chế độ kết nối (`LAN` / `SOFTAP`): */
.header-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
/* Kiểu chung cho huy hiệu trạng thái hình viên thuốc (`border-radius: 20px`) chữ in hoa gọn gàng: */
.badge { padding: 5px 10px; border-radius: 20px; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; display: inline-flex; align-items: center; gap: 5px; }
/* Biến thể huy hiệu chế độ mạng nội bộ LAN (tông xanh dương): */
.badge-lan { background: rgba(59,130,246,0.15); color: var(--blue-light); border: 1px solid rgba(59,130,246,0.3); }
/* Biến thể huy hiệu chế độ SoftAP cứu hộ `192.168.4.1` (tông vàng hổ phách nổi bật để người dùng biết đang nối trực tiếp ESP32): */
.badge-softap { background: var(--amber-bg); color: #fbbf24; border: 1px solid rgba(245,158,11,0.3); }
/* Chấm tròn nhỏ `7x7px` kế thừa màu chữ `currentColor` của badge tạo điểm chỉ thị trạng thái: */
.badge-dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }

/* Banner */
/* Khối thông báo ngữ cảnh chế độ cứu hộ đa không gian ngay dưới header: */
.banner { background: rgba(59,130,246,0.08); border: 1px solid rgba(59,130,246,0.25); border-radius: var(--radius); padding: 12px 16px; margin-bottom: 16px; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
/* Nhóm icon khiên và văn bản mô tả trong banner: */
.banner-content { display: flex; align-items: center; gap: 12px; font-size: 13px; }
/* Nhãn nhỏ gắn bên phải banner thông báo giao thức P2P LAN Bus cổng 5055: */
.banner-badge { font-size: 11px; background: rgba(59,130,246,0.2); color: var(--blue-light); padding: 2px 8px; border-radius: 6px; font-weight: 600; }

/* KPI Grid */
/* Lưới 4 thẻ KPI tự động chia cột (`minmax(180px, 1fr)`) thu gọn mượt từ 4 cột trên desktop xuống 1-2 cột trên di động: */
.grid-kpi { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-bottom: 20px; }
/* Kiểu thẻ KPI đơn lẻ dùng nền `--surface` và viền `--border`: */
.kpi-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 14px; position: relative; overflow: hidden; }
/* Tiêu đề nhỏ viết hoa của mỗi ô KPI: */
.kpi-title { font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 6px; }
/* Số liệu chính nổi bật cỡ `20px` in đậm bên trong thẻ KPI: */
.kpi-val { font-size: 20px; font-weight: 700; color: var(--text); }
/* Dòng mô tả phụ nằm dưới số liệu KPI (ví dụ Uptime, số Gateway hàng xóm, chi tiết công tắc/cảm biến): */
.kpi-sub { font-size: 11px; color: var(--muted); margin-top: 4px; }

/* Space Navigation Filters */
/* Thanh chip lọc theo phòng cho phép cuộn ngang trên màn hình nhỏ mà không vỡ bố cục: */
.space-filters { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 12px; margin-bottom: 16px; scrollbar-width: none; }
/* Ẩn thanh cuộn trên trình duyệt WebKit (Chrome/Safari) để giao diện thanh chip gọn gàng: */
.space-filters::-webkit-scrollbar { display: none; }
/* Nút chip lọc từng phòng (`Tất Cả Phòng`, `LOCAL`, hoặc từng `PEER_...`): */
.filter-chip { background: var(--surface); border: 1px solid var(--border); color: var(--muted); padding: 6px 14px; border-radius: 20px; font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap; transition: all 0.2s; }
/* Trạng thái chip đang được chọn (`.active`) hoặc khi hover chuyển nền xanh dương chữ trắng: */
.filter-chip.active, .filter-chip:hover { background: var(--blue); border-color: var(--blue); color: #fff; }

/* Rooms Bento Grid */
/* Lưới Bento chính chứa thẻ các phòng: mỗi cột tối thiểu `360px` và tự chia đều không gian khả dụng trên màn hình lớn: */
.rooms-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 16px; margin-bottom: 24px; }
/* Media query cho màn hình điện thoại nhỏ hơn `480px`: ép về đúng 1 cột `1fr` tránh tràn ngang do `minmax(360px, 1fr)`: */
@media (max-width: 480px) {
  .rooms-grid { grid-template-columns: 1fr; }
}

/* Thẻ Bento của một phòng (Gateway cục bộ hoặc một Gateway hàng xóm), xếp dọc các vùng thiết bị chấp hành & cảm biến: */
.room-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 16px; display: flex; flex-direction: column; gap: 14px; box-shadow: var(--shadow); }
/* Phần đầu thẻ phòng chứa tên phòng bên trái và badge `CỤC BỘ` / `ONLINE: <ip>` bên phải: */
.room-header { display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid var(--border); padding-bottom: 10px; }
/* Tiêu đề tên phòng có icon và tên không gian: */
.room-title { font-size: 15px; font-weight: 700; display: flex; align-items: center; gap: 8px; }
/* Kiểu chữ phụ monospace cho thông tin kỹ thuật phòng (nếu dùng): */
.room-meta { font-size: 11px; color: var(--muted); font-family: monospace; }

/* Subsections inside room card */
/* Nhãn tiêu đề phụ cho hai khu vực con trong mỗi thẻ phòng ("Công tắc & Thiết bị Chấp hành" và "Cảm biến Thời gian thực"): */
.card-subhead { font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 8px; display: flex; align-items: center; justify-content: space-between; }

/* Actuator Rows */
/* Danh sách dọc chứa các hàng thiết bị chấp hành (Relay, Buzzer, Servo): */
.actuator-list { display: flex; flex-direction: column; gap: 8px; }
/* Một hàng thiết bị chấp hành gồm tên/chân GPIO/`device_id` ở bên trái và nút gạt Bật/Tắt ở bên phải: */
.actuator-item { display: flex; align-items: center; justify-content: space-between; padding: 10px 12px; background: var(--card); border: 1px solid var(--border); border-radius: 8px; transition: background 0.2s; }
/* Hiệu ứng sáng nhẹ hàng thiết bị khi rê chuột qua: */
.actuator-item:hover { background: var(--card-hover); }
/* Tên loại thiết bị chấp hành (ví dụ `RELAY_DIGITAL`, `SERVO`, `BUZZER`): */
.actuator-name { font-size: 13px; font-weight: 600; }
/* Dòng mô tả phụ hiển thị `device_id` bằng font monospace để dễ đối chiếu: */
.actuator-desc { font-size: 11px; color: var(--muted); font-family: monospace; }
/* Nút bấm điều khiển trạng thái ON/OFF trên từng thiết bị chấp hành: */
.btn-toggle { padding: 8px 16px; border: none; border-radius: 8px; font-weight: 700; font-size: 12px; cursor: pointer; transition: all 0.2s; display: inline-flex; align-items: center; gap: 6px; }
/* Trạng thái nút khi thiết bị đang BẬT (`ON`): nền xanh ngọc nổi bật kèm đổ bóng nhẹ: */
.btn-on { background: var(--green); color: #fff; box-shadow: 0 2px 6px rgba(16,185,129,0.3); }
/* Trạng thái nút khi thiết bị đang TẮT (`OFF`): nền xám đá dịu mắt: */
.btn-off { background: #475569; color: #cbd5e1; }
/* Vô hiệu hóa trực quan nút bấm trong lúc đang gửi lệnh HTTP `POST /local/command` chờ ESP32 phản hồi: */
.btn-toggle:disabled { opacity: 0.5; cursor: not-allowed; }

/* Sensor Grid */
/* Lưới ô vuông nhỏ hiển thị các cảm biến bên trong thẻ phòng (`minmax(100px, 1fr)`): */
.sensor-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(100px, 1fr)); gap: 8px; }
/* Thẻ hiển thị giá trị của một cảm biến (DHT22, PIR, LDR, MQ-2): */
.sensor-box { background: var(--card); border: 1px solid var(--border); border-radius: 8px; padding: 10px; text-align: center; }
/* Giá trị đo chính cỡ lớn màu xanh lơ sáng (`#38bdf8`) giúp đọc nhanh chỉ số nhiệt độ/độ ẩm/ADC: */
.sensor-metric { font-size: 18px; font-weight: 700; color: #38bdf8; margin: 4px 0; }
/* Nhãn loại cảm biến phía trên ô số liệu: */
.sensor-label { font-size: 10px; color: var(--muted); text-transform: uppercase; }

/* Rules Section */
/* Khung danh sách các luật tự động tại biên (Edge Rule Engine) đọc từ `/rules.json` trên LittleFS: */
.rules-container { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 16px; margin-bottom: 24px; }
/* Thẻ hiển thị chi tiết từng luật tự động (điều kiện cảm biến -> hành động chấp hành): */
.rule-item { background: var(--card); border: 1px solid var(--border); border-radius: 8px; padding: 10px 14px; font-size: 12px; margin-bottom: 8px; }
/* Hàng tiêu đề của mỗi luật gồm `rule_id` và nhãn `Tự Động`: */
.rule-item-head { display: flex; justify-content: space-between; color: var(--blue-light); font-weight: 600; margin-bottom: 4px; }

/* PIN Modal / Bar */
/* Thanh nhập mã PIN cứu hộ cấp System đặt phía trên bảng điều khiển để mở khóa Portal: */
.pin-panel { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 14px 16px; margin-bottom: 20px; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; }
/* Nhóm chứa ô nhập PIN 6 số và nút bấm "Mở Khóa": */
.pin-inputs { display: flex; gap: 8px; align-items: center; }
/* Ô nhập mã PIN dạng password có giãn cách ký tự (`letter-spacing: 2px`) cho 6 chữ số: */
.pin-inputs input { background: var(--card); border: 1px solid var(--border); border-radius: 8px; padding: 8px 12px; color: #fff; font-size: 14px; width: 140px; font-weight: 600; letter-spacing: 2px; }
/* Đổi màu viền sang xanh dương khi người dùng bấm vào ô nhập PIN: */
.pin-inputs input:focus { border-color: var(--blue); outline: none; }
/* Nút chính màu xanh dương dùng cho thao tác "Mở Khóa" PIN: */
.btn-primary { background: var(--blue); color: #fff; border: none; border-radius: 8px; padding: 8px 16px; font-weight: 600; font-size: 12px; cursor: pointer; transition: background 0.2s; }
/* Hiệu ứng đậm màu hơn khi rê chuột vào nút chính: */
.btn-primary:hover { background: #2563eb; }

/* Toast */
/* Hộp thông báo nổi cố định ở đáy màn hình, mặc định ẩn (`display: none`) và chỉ hiện `3.5s` khi `showToast()` được gọi: */
.toast { position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%); padding: 10px 20px; border-radius: 20px; font-size: 13px; font-weight: 600; box-shadow: 0 10px 25px rgba(0,0,0,0.5); z-index: 999; display: none; }
/* Biến thể toast thành công (nền xanh đậm, chữ xanh nhạt): */
.toast-success { background: #065f46; color: #a7f3d0; border: 1px solid #059669; }
/* Biến thể toast báo lỗi (nền đỏ rượu đậm, chữ hồng nhạt): */
.toast-error { background: #881337; color: #fecdd3; border: 1px solid #be123c; }

/* Footer tabs */
/* Hàng các thẻ tính năng chỉ khả dụng khi có Cloud đặt ở cuối trang để giải thích rõ phạm vi chế độ Ngoại Tuyến: */
.footer-tabs { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; margin-top: 24px; padding-top: 16px; border-top: 1px solid var(--border); }
/* Thẻ nút viền nét đứt biểu thị tính năng bị vô hiệu hóa ở chế độ Offline Core: */
.cloud-tab { background: transparent; border: 1px dashed var(--border); border-radius: 8px; padding: 12px; color: var(--muted); font-size: 12px; cursor: pointer; text-align: center; }
/* Khi rê chuột vào thẻ Cloud tab sẽ đổi màu viền xanh nhắc người dùng có thể bấm để xem thông báo: */
.cloud-tab:hover { border-color: var(--blue); color: var(--blue-light); }
</style>
</head>
```

---

## 2. Cấu trúc HTML `<body>`: Header, Thanh PIN, KPI, Lưới Phòng, Luật Biên & Toast

Phần thân HTML (dòng `129–250`) phân tách giao diện thành 2 trạng thái khóa/mở rõ ràng để đồng bộ với lớp bảo mật PIN trên ESP32:
- **Vùng luôn hiển thị**: `<header>` (logo + `#gatewayHostBadge` + `#connBadge`), `.banner` thông báo chế độ cứu hộ, `.pin-panel` chứa ô `#txtPin` (`inputmode="numeric"`, `maxlength="6"`) + nút `savePin()`, và `#pinGateNotice` (màn hình chắn mặc định trước khi xác thực PIN thành công với `/local/status`).
- **Vùng được bảo vệ `#portalContent` (`style="display:none"`)**: Chỉ mở ra khi `refreshAll()` nhận được HTTP `200 OK` từ `GET /local/status`. Bên trong chứa 4 thẻ KPI (`#kpiNetMode`, `#kpiQueue`, `#kpiVersions`, `#kpiDevicesTotal`), thanh lọc không gian `#spaceFilterBar`, lưới phòng `#roomsContainer` (khởi tạo sẵn thẻ `#localRoomCard` cho Gateway cục bộ), cảnh báo `#apIsolationNotice` khi `peers.length === 0`, và khung `#rulesList` hiển thị các luật tự động ngoại tuyến.
- **Chân trang & Toast**: 3 thẻ `.footer-tabs` thông báo các tính năng cần Cloud (`Thống kê Điện Năng`, `Bản Đồ Không Gian`, `Trợ Lý Thiết Lập AI`) và `#toast` dùng chung toàn trang. Lưu ý giá trị placeholder HTML ban đầu của `#kpiQueue` là `-- / 400`, sau đó `refreshAll()` sẽ ghi đè động bằng `d.max_queue_size` do firmware trả về.

```cpp
<!-- ======================================================================== -->
<!-- CỤM 2: CẤU TRÚC HTML BODY (HEADER, PIN GATE, KPI, BENTO GRID, RULES)  -->
<!-- ======================================================================== -->
<body>

<!-- Thanh đầu trang hiển thị nhận diện Gateway và huy hiệu trạng thái kết nối mạng -->
<header>
  <div class="brand">
    <div class="logo">⚡</div> <!-- Icon tia sét làm logo nhận diện nhanh không phụ thuộc file ảnh ngoài -->
    <div>
      <h1 style="font-size:16px;font-weight:700">UPJ IoT Edge-Cloud Gateway</h1>
      <p style="font-size:11px;color:var(--muted)">Cổng Điều Khiển Cục Bộ (LAN / SoftAP)</p>
    </div>
  </div>
  <div class="header-actions">
    <!-- Hiển thị `window.location.host` (cập nhật động trong `refreshAll()`, mặc định fallback `127.0.0.1`) -->
    <span id="gatewayHostBadge" style="font-size:11px;font-family:monospace;color:var(--muted)">127.0.0.1</span>
    <!-- Badge tự động chuyển giữa `MẠNG NỘI BỘ LAN` và `SOFTAP CỨU HỘ (192.168.4.1)` theo `d.connectivity_mode` -->
    <span id="connBadge" class="badge badge-lan"><span class="badge-dot"></span> ĐANG QUÉT MẠNG...</span>
  </div>
</header>

<!-- Banner giải thích khả năng phát hiện Gateway đa phòng và hàng đợi đồng bộ LittleFS -->
<div class="banner">
  <div class="banner-content">
    <span style="font-size:22px">🛡️</span>
    <div>
      <strong>Chế Độ Cứu Hộ Cục Bộ — Điều Khiển Đa Không Gian</strong>
      <p style="color:var(--muted);font-size:12px">Tự động phát hiện các Gateway khác trong LAN và đồng bộ hàng đợi ngoại tuyến trên LittleFS.</p>
    </div>
  </div>
  <span class="banner-badge">P2P LAN Bus 5055</span> <!-- Nhãn chỉ thị kênh phát hiện peer trên mạng LAN -->
</div>

<!-- Thanh nhập mã PIN cứu hộ 6 số cấp System: người dùng nhập xong bấm "Mở Khóa" để gọi `savePin()` -->
<div class="pin-panel">
  <div>
    <strong style="font-size:13px">🔒 Mã PIN Cứu Hộ Ngoại Tuyến (Cấp System)</strong>
    <p id="pinGateStatus" style="font-size:11px;color:var(--muted)">Nhập mã PIN 6 chữ số của System (xem/đổi tại trang Hệ thống khi online) để mở khóa giao diện và điều khiển.</p>
  </div>
  <div class="pin-inputs">
    <!-- Input type="password" kèm `inputmode="numeric"` để điện thoại bật bàn phím số nhưng vẫn che ký tự PIN -->
    <input type="password" id="txtPin" inputmode="numeric" pattern="[0-9]*" maxlength="6" placeholder="Nhập PIN 6 số..." />
    <button class="btn-primary" onclick="savePin()">Mở Khóa</button>
  </div>
</div>

<!-- Khối thông báo chắn cổng (`#pinGateNotice`): hiển thị khi chưa có PIN, PIN sai (401), chưa cấu hình PIN (403) hoặc bị khóa (429) -->
<div id="pinGateNotice" style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:24px;text-align:center;margin-bottom:20px">
  <div style="font-size:28px;margin-bottom:8px">🔐</div>
  <strong style="font-size:14px">Cổng cứu hộ đang được bảo vệ bằng mã PIN</strong>
  <p id="pinGateNoticeMsg" style="font-size:12px;color:var(--muted);margin-top:6px">Vui lòng nhập mã PIN 6 chữ số của System ở phía trên và nhấn <strong>Mở Khóa</strong> để xem trạng thái và điều khiển thiết bị.</p>
</div>

<!-- Khối nội dung chính `#portalContent`: ẩn mặc định (`display:none`), chỉ hiện sau khi `/local/status` xác thực thành công -->
<div id="portalContent" style="display:none">
<!-- Hàng 4 thẻ KPI tổng quan toàn Gateway và hệ thống đa phòng -->
<div class="grid-kpi">
  <div class="kpi-card">
    <div class="kpi-title">Mạng & Kết Nối</div>
    <div id="kpiNetMode" class="kpi-val">LAN</div> <!-- Cập nhật thành `"LAN"` hoặc `"SOFTAP"` -->
    <div id="kpiPeersCount" class="kpi-sub">0 Gateway Hàng Xóm</div> <!-- Đếm số Gateway trong `d.peers` -->
  </div>
  <div class="kpi-card">
    <div class="kpi-title">Hàng Đợi Ngoại Tuyến</div>
    <div id="kpiQueue" class="kpi-val">-- / 400</div> <!-- Placeholder ban đầu; sẽ cập nhật theo `queue_pending_count / max_queue_size` -->
    <div class="kpi-sub">Bản ghi chờ đồng bộ Cloud</div>
  </div>
  <div class="kpi-card">
    <div class="kpi-title">Phiên Bản (Config / Rules)</div>
    <div id="kpiVersions" class="kpi-val">v-- / v--</div> <!-- Hiển thị `config_version` và `rules_version` của Gateway cục bộ -->
    <div id="kpiUptime" class="kpi-sub">Uptime: --s</div> <!-- Thời gian hoạt động liên tục đã format qua `formatUptime()` -->
  </div>
  <div class="kpi-card">
    <div class="kpi-title">Tổng Thiết Bị Khả Dụng</div>
    <div id="kpiDevicesTotal" class="kpi-val">--</div> <!-- Cộng dồn từ Gateway cục bộ và các Peer đã phản hồi -->
    <div id="kpiDevicesBreakdown" class="kpi-sub">0 công tắc, 0 cảm biến</div>
  </div>
</div>

<!-- Lọc theo phòng -->
<!-- Thanh chip lọc theo phòng; `updateFilterBar()` sẽ dựng lại động các nút tương ứng với `knownRooms` -->
<div class="space-filters" id="spaceFilterBar">
  <button class="filter-chip active" onclick="filterSpace('ALL', this)">🏠 Tất Cả Phòng</button>
</div>

<!-- Grid chứa các thẻ phòng -->
<!-- Lưới Bento chứa thẻ phòng cục bộ (`#localRoomCard`) và các thẻ phòng hàng xóm (`#PEER_...`) được JS chèn thêm động -->
<div class="rooms-grid" id="roomsContainer">
  <div class="room-card" id="localRoomCard">
    <div class="room-header">
      <div class="room-title">
        <span>🏠</span>
        <span id="localRoomName">Chưa gán phòng (Gateway này)</span> <!-- Ghi đè bằng `.textContent = d.space_name` -->
      </div>
      <span class="badge badge-lan">CỤC BỘ</span>
    </div>
    <div>
      <div class="card-subhead">⚡ Công tắc & Thiết bị Chấp hành</div>
      <div id="localActuatorList" class="actuator-list">
        <p style="font-size:12px;color:var(--muted);padding:8px">Đang tải thiết bị...</p>
      </div>
    </div>
    <div>
      <div class="card-subhead">📡 Cảm biến Thời gian thực</div>
      <div id="localSensorList" class="sensor-list">
        <p style="font-size:12px;color:var(--muted)">Đang đọc dữ liệu...</p>
      </div>
    </div>
  </div>
</div>

<!-- Banner nhắc nhở AP Isolation: chỉ bật `display:block` khi `peers.length === 0` -->
<div id="apIsolationNotice" style="display:none;background:rgba(245,158,11,0.1);border:1px solid rgba(245,158,11,0.3);border-radius:10px;padding:10px 14px;margin-bottom:16px;font-size:12px;color:#fcd34d">
  ⚠️ <strong>Lưu ý mạng LAN:</strong> Chưa thấy Gateway phòng khác. Nếu các phòng khác đã cắm nguồn, vui lòng kiểm tra và tắt tính năng <em>AP Isolation / Mạng khách</em> trên Router Wi-Fi.
</div>

<!-- Luật Tự Động Edge -->
<!-- Khung hiển thị danh sách luật tự động hóa tại biên (`d.active_rules`) đang chạy trên Gateway cục bộ -->
<div class="rules-container">
  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
    <strong style="font-size:14px">⚡ Luật Tự Động Tại Biên (Edge Rule Engine)</strong>
    <span id="rulesCountBadge" style="font-size:12px;color:var(--blue-light);font-weight:600">0 luật</span>
  </div>
  <div id="rulesList">
    <p style="font-size:12px;color:var(--muted)">Chưa có luật tự động nào nạp vào LittleFS.</p>
  </div>
</div>
</div>

<!-- Chân trang liệt kê các nhóm chức năng thuộc tầng Cloud để người dùng phân biệt với phạm vi Offline Core -->
<div class="footer-tabs">
  <div class="cloud-tab" onclick="showCloudNotice('Thống kê Điện Năng')">📊 Thống kê Điện Năng<br><span style="font-size:10px;opacity:0.7">Yêu cầu Cloud</span></div>
  <div class="cloud-tab" onclick="showCloudNotice('Bản Đồ Không Gian')">🏠 Bản Đồ Không Gian<br><span style="font-size:10px;opacity:0.7">Yêu cầu Cloud</span></div>
  <div class="cloud-tab" onclick="showCloudNotice('Trợ Lý Thiết Lập AI')">🤖 Trợ Lý Thiết Lập AI<br><span style="font-size:10px;opacity:0.7">Yêu cầu Cloud</span></div>
</div>

<!-- Phần tử toast dùng chung cho mọi thông báo kết quả gửi lệnh hoặc nhập sai PIN -->
<div id="toast" class="toast"></div>
```

---

## 3. Khối `<script>` — Nhóm 1: Pure-JS SHA-256 Fallback, Quản lý PIN & Trạng thái Giao diện

Cụm JavaScript đầu tiên (dòng `251–337`) cung cấp nền tảng mật mã học và quản lý trạng thái giao diện hoàn toàn không phụ thuộc thư viện ngoài:
1. **Hàm `sha256(ascii)`**: Cài đặt đầy đủ chuẩn FIPS 180-4 SHA-256 bằng phép toán bitwise 32-bit trong JavaScript thuần. Lý do bắt buộc phải tự viết thay vì gọi `window.crypto.subtle.digest`: Web Crypto API bị mọi trình duyệt hiện đại chặn trên các trang HTTP không mã hóa (`http://192.168.x.x` hoặc `http://192.168.4.1`) do không thỏa điều kiện Secure Context (`https://` hoặc `localhost`). Để tiết kiệm tối đa dung lượng Flash, hàm tự tính 8 giá trị băm khởi tạo `h[0..7]` (phần thập phân của căn bậc hai 8 số nguyên tố đầu) và 64 hằng số vòng `k[0..63]` (phần thập phân của căn bậc ba 64 số nguyên tố đầu) bằng phép sàng số nguyên tố gọn trong 1 dòng.
2. **Biến trạng thái toàn cục**: `currentFilter` (lưu `spaceId` đang chọn trên thanh lọc, mặc định `"ALL"`) và `knownRooms` (bản đồ ánh xạ `room_id -> { name, ip, isLocal }`).
3. **Quản lý PIN (`getPin`, `savePin`)**: Hỗ trợ đọc nhanh PIN từ URL hash (`#pin=123456`, thuận tiện khi ứng dụng Web Frontend mở tab cứu hộ LAN trực tiếp), đồng bộ vào `sessionStorage` dưới khóa `"upj_secret_code"` (tự xóa khi đóng tab, an toàn hơn `localStorage`), và kiểm tra đúng 6 chữ số `/^[0-9]{6}$/` trước khi gọi `refreshAll()`.
4. **Điều phối UI (`showLockedView`, `showUnlockedView`, `showToast`, `showCloudNotice`, `formatUptime`)**: Ẩn/hiện `#portalContent` vs `#pinGateNotice`, gán thông báo bằng `.textContent` để an toàn XSS, hiển thị toast tự tắt sau `3500ms`, và chuyển đổi `uptime_ms` thành chuỗi `Xh Ym` / `Xm Ys` / `Xs`.

```cpp
// ============================================================================
// CỤM 3: JAVASCRIPT — NHÓM 1: PURE-JS SHA-256 FALLBACK, QUẢN LÝ PIN & UI HELPERS
// Lý do cần pure-JS SHA-256: HTTP LAN / SoftAP (192.168.4.1) không phải Secure Context,
// nên `window.crypto.subtle` bị trình duyệt chặn -> tự cài đặt SHA-256 chuẩn để tính `X-Local-Token`.
// ============================================================================
<script>
// SHA-256 thuần JS (~40 dòng) — An toàn tuyệt đối không cần HTTPS
// Hàm `sha256(ascii)` nhận chuỗi ASCII đầu vào (cụ thể `pin + scope_id`) và trả về chuỗi hex 64 ký tự chữ thường:
function sha256(ascii){
  // Hàm phụ `rRot(v, a)` thực hiện xoay vòng phải (rotate right) 32-bit không dấu trên từ `v` sang phải `a` bit:
  function rRot(v,a){return(v>>>a)|(v<<(32-a))}
  // Khai báo `p = Math.pow`, `maxW = 2^32`, mảng từ 32-bit `w`, chuỗi kết quả `res`, và độ dài thông điệp tính bằng bit `aL = ascii.length * 8`:
  var p=Math.pow,maxW=p(2,32),w=[],res="",aL=ascii.length*8;
  // Khai báo mảng 8 thanh ghi băm khởi tạo `h`, mảng 64 hằng số vòng `k`, bộ đếm số nguyên tố `pC` và bảng sàng hợp số `comp`:
  var h=[],k=[],pC=0,comp={};
  // Sàng tìm 64 số nguyên tố đầu tiên (`c` từ 2 tới 311) để sinh tự động `h[0..7]` = frac(sqrt(c)) * 2^32 và `k[0..63]` = frac(cbrt(c)) * 2^32 (tiết kiệm Flash hơn hardcode 72 hằng số):
  for(var c=2;pC<64;c++){if(!comp[c]){for(var i=0;i<313;i+=c)comp[i]=c;h[pC]=(p(c,.5)*maxW)|0;k[pC++]=(p(c,1/3)*maxW)|0}}
  // Bước đệm chuẩn SHA-256: nối byte `0x80` vào cuối chuỗi rồi đệm các byte `0x00` cho tới khi độ dài đồng dư 56 (mod 64 byte):
  ascii+='\x80';while(ascii.length%64-56)ascii+='\x00';
  // Đóng gói từng byte của chuỗi đã đệm vào mảng từ 32-bit big-endian `w[]`:
  for(var i=0;i<ascii.length;i++){var j=ascii.charCodeAt(i);w[i>>2]|=j<<((3-i)%4)*8}
  // Nối độ dài thông điệp 64-bit theo thứ tự big-endian (32 bit cao trước, 32 bit thấp `aL` sau) vào cuối mảng `w`:
  w[w.length]=((aL/maxW)|0);w[w.length]=aL;
  // Lặp xử lý từng khối 512-bit (16 từ 32-bit mỗi lần tăng `j += 16`):
  for(var j=0;j<w.length;){
    // Cắt 16 từ của khối hiện tại vào `subW`, lưu bản sao `oldH` và giới hạn mảng làm việc `h` về đúng 8 thanh ghi `a..h`:
    var subW=w.slice(j,j+=16),oldH=h;h=h.slice(0,8);
    // Thực thi đủ 64 vòng nén SHA-256 cho khối 512-bit hiện tại:
    for(var i=0;i<64;i++){
      // Lấy 2 từ phục vụ mở rộng lịch thông điệp (`w[i-15]` và `w[i-2]`) cùng 2 thanh ghi `a = h[0]`, `e = h[4]`:
      var w15=subW[i-15],w2=subW[i-2],a=h[0],e=h[4];
      // Tính `t1 = h + Sigma1(e) + Ch(e,f,g) + k[i] + W[i]` (đồng thời mở rộng `subW[i]` cho `i >= 16` bằng `sigma0(w15)` và `sigma1(w2)`):
      var t1=h[7]+(rRot(e,6)^rRot(e,11)^rRot(e,25))+((e&h[5])^((~e)&h[6]))+k[i]+(subW[i]=(i<16)?subW[i]:(subW[i-16]+(rRot(w15,7)^rRot(w15,18)^(w15>>>3))+subW[i-7]+(rRot(w2,17)^rRot(w2,19)^(w2>>>10)))|0);
      // Tính `t2 = Sigma0(a) + Maj(a,b,c)` để cập nhật thanh ghi đầu mới:
      var t2=(rRot(a,2)^rRot(a,13)^rRot(a,22))+((a&h[1])^(a&h[2])^(h[1]&h[2]));
      // Dịch 8 thanh ghi xuống 1 bậc với `h[0] = (t1 + t2)|0`, rồi cộng dồn `t1` vào thanh ghi `e` (`h[4]`):
      h=[(t1+t2)|0].concat(h);h[4]=(h[4]+t1)|0;
    }
    // Cộng trạng thái nén của khối hiện tại trở lại vào `h[0..7]` ban đầu (`oldH[i]`):
    for(var i=0;i<8;i++)h[i]=(h[i]+oldH[i])|0;
  }
  // Xuất 8 từ `h[0..7]` theo thứ tự big-endian từng byte (4 byte mỗi từ), chuyển mỗi byte thành đúng 2 ký tự hex chữ thường:
  for(var i=0;i<8;i++){for(var j=3;j+1;j--){var b=(h[i]>>(j*8))&255;res+=((b<16)?0:'')+b.toString(16)}}
  // Trả về chuỗi digest SHA-256 64 ký tự hex hoàn chỉnh:
  return res;
}

// Biến toàn cục lưu ID phòng đang được lọc hiển thị (`"ALL"`, `"LOCAL"`, hoặc `"PEER_192_168_..."`):
var currentFilter = "ALL";
// Bảng ánh xạ danh sách các phòng đã phát hiện: `room_id -> { name, ip, isLocal }` dùng để dựng thanh filter chip:
var knownRooms = {}; // map room_id -> { name, ip, isLocal, data }

// Hàm lấy mã PIN cứu hộ: ưu tiên đọc từ URL hash `#pin=...` (khi chuyển từ Web App sang), sau đó lưu và đọc lại từ `sessionStorage`:
function getPin(){
  var hash = window.location.hash; // Đọc phần `#...` trên thanh địa chỉ trình duyệt (không gửi lên server trong HTTP request).
  if(hash && hash.indexOf("pin=") !== -1){
    var p = hash.split("pin=")[1].split("&")[0].trim(); // Trích giá trị sau `pin=` và cắt trước dấu `&` nếu có tham số hash khác.
    if(p){
      sessionStorage.setItem("upj_secret_code", p); // Lưu tạm PIN vào `sessionStorage` trong phiên tab hiện tại để các lần poll sau tiếp tục dùng.
      return p; // Trả ngay PIN vừa trích xuất từ URL hash.
    }
  }
  return sessionStorage.getItem("upj_secret_code") || ""; // Fallback đọc từ `sessionStorage`, trả `""` nếu người dùng chưa nhập PIN.
}

// Hàm xử lý khi người dùng nhấn nút "Mở Khóa" trên thanh PIN:
function savePin(){
  var val = document.getElementById("txtPin").value.trim(); // Lấy chuỗi PIN trong ô `#txtPin` và loại bỏ khoảng trắng thừa hai đầu.
  if(!/^[0-9]{6}$/.test(val)){ // Kiểm tra bắt buộc PIN phải gồm đúng 6 chữ số `0-9` theo quy định mã PIN cấp System.
    showToast("Vui lòng nhập mã PIN gồm đúng 6 chữ số!", false); // Báo lỗi định dạng nếu PIN ngắn hơn/dài hơn 6 số hoặc chứa ký tự lạ.
    return; // Dừng lại không lưu vào `sessionStorage` và không gửi request làm tốn lượt thử Rate Limit trên ESP32.
  }
  sessionStorage.setItem("upj_secret_code", val); // Lưu mã PIN hợp lệ về định dạng vào `sessionStorage` của tab trình duyệt.
  showToast("Đang xác thực mã PIN cứu hộ...", true); // Hiển thị phản hồi tức thì cho người dùng trong lúc chờ HTTP `/local/status`.
  refreshAll(); // Kích hoạt quét ngay `/local/status` với `X-Local-Token = sha256(pin + "status")[0..15]` để mở khóa giao diện.
}

// Hàm đưa giao diện về trạng thái khóa (`#portalContent` ẩn, `#pinGateNotice` hiện kèm lý do cụ thể):
function showLockedView(msg){
  var content = document.getElementById("portalContent"); // Truy vấn vùng nội dung bảng điều khiển chính.
  var notice = document.getElementById("pinGateNotice"); // Truy vấn hộp thông báo chắn cổng PIN.
  var noticeMsg = document.getElementById("pinGateNoticeMsg"); // Truy vấn thẻ `<p>` hiển thị thông điệp lỗi/hướng dẫn.
  if(content) content.style.display = "none"; // Ẩn toàn bộ KPI, thiết bị và luật biên khi chưa xác thực hoặc bị từ chối (401/403/429).
  if(notice) notice.style.display = "block"; // Hiện khung thông báo yêu cầu mở khóa bằng mã PIN.
  if(noticeMsg && msg) noticeMsg.textContent = msg; // Cập nhật văn bản thông báo an toàn qua `.textContent` (không phân tích thẻ HTML).
}

// Hàm mở khóa bảng điều khiển chính sau khi `GET /local/status` trả về `200 OK` và `d.success === true`:
function showUnlockedView(){
  var content = document.getElementById("portalContent"); // Truy vấn vùng nội dung chính chứa KPI, lưới phòng và luật biên.
  var notice = document.getElementById("pinGateNotice"); // Truy vấn hộp thông báo chắn cổng PIN.
  if(notice) notice.style.display = "none"; // Ẩn thông báo khóa cổng vì phiên làm việc đã xác thực thành công.
  if(content) content.style.display = "block"; // Hiển thị toàn bộ Bento Grid điều khiển thiết bị và giám sát cảm biến.
}

// Hàm hiển thị thông báo nổi ngắn hạn ở đáy màn hình (`ok = true` màu xanh, `ok = false` màu đỏ):
function showToast(msg, ok){
  var t = document.getElementById("toast"); // Lấy phần tử `#toast` duy nhất trong DOM.
  t.textContent = msg; // Gán nội dung thông báo bằng `.textContent` tránh tiêm HTML.
  t.className = "toast " + (ok ? "toast-success" : "toast-error"); // Gắn lớp CSS màu sắc tương ứng trạng thái thành công hay thất bại.
  t.style.display = "block"; // Bật hiển thị hộp toast.
  setTimeout(function(){ t.style.display = "none"; }, 3500); // Tự động ẩn hộp toast sau `3500ms` (3,5 giây).
}

// Hàm thông báo khi người dùng bấm vào các tab tính năng thuộc tầng Cloud ở chân trang:
function showCloudNotice(feature){
  alert("Tính năng [" + feature + "] chỉ hoạt động khi Gateway kết nối Cloud. Hiện tại đang chạy chế độ Ngoại Tuyến (Offline Core).");
}

// Hàm định dạng `uptime_ms` (mili-giây từ ESP32 `millis()`) sang chuỗi dễ đọc `Xh Ym`, `Xm Ys` hoặc `Xs`:
function formatUptime(ms){
  var s = Math.floor(ms/1000); // Quy đổi tổng mili-giây sang số giây nguyên.
  var m = Math.floor(s/60); // Quy đổi tổng giây sang số phút nguyên.
  var h = Math.floor(m/60); // Quy đổi tổng phút sang số giờ nguyên.
  if(h > 0) return h + "h " + (m%60) + "m"; // Nếu đã chạy từ 1 giờ trở lên thì hiển thị dạng giờ + phút dư.
  if(m > 0) return m + "m " + (s%60) + "s"; // Nếu từ 1 phút đến dưới 1 giờ thì hiển thị dạng phút + giây dư.
  return s + "s"; // Nếu mới khởi động dưới 1 phút thì chỉ hiển thị số giây.
}
```

---

## 4. Khối `<script>` — Nhóm 2: Điều khiển `POST /local/command`, Render Thẻ Thiết Bị & Bộ Lọc Phòng

Cụm thứ hai (dòng `338–470`) đảm nhiệm hai vai trò cốt lõi là gửi lệnh điều khiển phần cứng và hiển thị danh sách thiết bị của từng phòng:
- **`sendCommand(deviceId, cmdPayload, targetHost)`**: Tính token cục bộ theo phạm vi từng thiết bị `sha256(pin + deviceId).substring(0, 16).toLowerCase()` (khớp với `TokenVerifier::verify_token(..., device_id)` trong `lan_server.cpp`), vô hiệu hóa tạm thời các nút `button[data-device='...']` để chống bấm đúp, rồi gửi `POST` tới `/local/command` (nếu `targetHost` khác rỗng thì gọi trực tiếp `http://<peer-ip>/local/command` sang Gateway hàng xóm nhờ CORS `*`). Sau đó phân nhánh xử lý rõ ràng mã `401` (sai PIN), `429` (khóa Rate Limit 60s), lỗi HTTP khác và `200 OK` (`data.reported` -> gọi ngay `refreshAll()` đồng bộ UI).
- **`renderRoomDevices(containerActId, containerSenId, devices, hostIp)`**: Tách mảng `devices` thành hai nhóm:
  - **Thiết bị chấp hành (`dev.is_actuator`)** như Relay, Buzzer, Servo: đọc `dev.reported.power` (`ON`/`1`/`TRUE`), hiển thị kèm chân GPIO `[P<pin>]` và góc quay `· <angle>°` (nếu là Servo có `reported.angle`), đồng thời tạo nút toggle gửi lệnh đảo trạng thái `{power:"OFF"}` hoặc `{power:"ON"}`.
  - **Cảm biến (`!dev.is_actuator`)**: Hỗ trợ đầy đủ 4 họ cảm biến trong hệ sinh thái UPJ IoT: **DHT22** (`temperature °C`, `humidity %`), **PIR** (`motion` -> `"CÓ NGƯỜI"` / `"TRỐNG"`), **LDR** (`light_adc` hoặc quy đổi `light_lux / 10 %`), **MQ-2** (`gas_adc` hoặc quy đổi `gas_ppm / 100 %`), và fallback `JSON.stringify(rep)` nếu gặp loại telemetry khác.
- **`updateFilterBar()` & `filterSpace(spaceId, btn)`**: Tạo các nút chip lọc không gian bằng `document.createElement("button")` + `.textContent` và ẩn/hiện các `.room-card` theo thuộc tính `data-room-id`.

```cpp
// ============================================================================
// CỤM 4: JAVASCRIPT — NHÓM 2: ĐIỀU KHIỂN `POST /local/command`, RENDER THIẾT BỊ & LỌC PHÒNG
// ============================================================================

// Hàm gửi lệnh điều khiển thiết bị chấp hành cục bộ hoặc sang Gateway hàng xóm (`targetHost`):
function sendCommand(deviceId, cmdPayload, targetHost){
  var pin = getPin(); // Đọc mã PIN 6 số hiện tại từ `sessionStorage` (hoặc URL hash).
  var rawHash = sha256(pin + deviceId); // Băm chuỗi nối `pin + deviceId` (ở đây `scope_id = deviceId` để cô lập token theo từng thiết bị).
  var localToken = rawHash.substring(0, 16).toLowerCase(); // Lấy đúng 16 ký tự hex chữ thường đầu tiên làm giá trị header `X-Local-Token`.

  var baseUrl = targetHost ? ("http://" + targetHost) : ""; // Nếu có `targetHost` (thiết bị thuộc peer phòng khác) thì gọi cross-origin tới `http://<ip>`, ngược lại dùng đường dẫn tương đối trên Gateway hiện tại.
  var url = baseUrl + "/local/command"; // Ghép endpoint đích `POST /local/command`.

  var btns = document.querySelectorAll("button[data-device='" + deviceId + "']"); // Tìm tất cả nút điều khiển gắn `data-device` trùng với `deviceId`.
  btns.forEach(function(b){ b.disabled = true; }); // Khóa tạm thời nút bấm trong lúc chờ ESP32 thực thi GPIO và phản hồi nhằm tránh gửi trùng lệnh.

  // Gửi yêu cầu HTTP POST kèm header `X-Local-Token` và payload `{ device_id, command }`:
  fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Local-Token": localToken
    },
    body: JSON.stringify({ device_id: deviceId, command: cmdPayload })
  })
  .then(function(res){
    btns.forEach(function(b){ b.disabled = false; }); // Mở lại trạng thái bấm được của nút ngay khi nhận phản hồi HTTP từ Gateway.
    if(res.status === 401){ // Trường hợp `TokenVerifier::verify_token` từ chối token do PIN không khớp:
      showToast("Mã PIN không đúng (401)! Thử lại hoặc đổi PIN.", false);
      return;
    }
    if(res.status === 429){ // Trường hợp IP hoặc toàn Gateway vừa bị khóa 60s bởi Rate Limit 2 tầng (`LanServer::is_ip_locked`):
      showToast("Tạm khóa 60s do thử sai quá 5 lần (429 Rate Limit)!", false);
      return;
    }
    if(!res.ok){ // Bắt các mã lỗi còn lại như `403`, `404 DEVICE_NOT_FOUND`, `422 SENSOR_CANNOT_RECEIVE_COMMAND`, `500`:
      showToast("Lỗi điều khiển (" + res.status + ")", false);
      return;
    }
    return res.json(); // Phân tích thân JSON phản hồi (`{ device_id, reported }`) khi HTTP `200 OK`.
  })
  .then(function(data){
    if(data && data.reported){ // Xác nhận phần cứng đã cập nhật và trả về trạng thái `reported` mới nhất:
      showToast("Đã gửi lệnh thành công! Đã ghi log ngoại tuyến.", true); // Báo thành công (lệnh đã được đẩy vào `/offline_queue.jsonl` qua logger hook).
      refreshAll(); // Gọi làm mới toàn bộ trạng thái để cập nhật ngay nút công tắc và bộ đếm hàng đợi `kpiQueue`.
    }
  })
  .catch(function(err){
    btns.forEach(function(b){ b.disabled = false; }); // Đảm bảo nút không bị kẹt ở trạng thái `disabled` nếu rớt mạng giữa chừng.
    showToast("Mất kết nối tới Gateway!", false); // Báo lỗi mạng khi không thể chạm tới IP Gateway mục tiêu.
  });
}

// Render danh sách thiết bị của 1 phòng
// Hàm dựng HTML danh sách thiết bị chấp hành và cảm biến vào hai container DOM của một thẻ phòng, trả về `{ actCount, senCount }`:
function renderRoomDevices(containerActId, containerSenId, devices, hostIp){
  var actHtml = ""; // Chuỗi HTML tích lũy cho danh sách công tắc / thiết bị chấp hành.
  var senHtml = ""; // Chuỗi HTML tích lũy cho lưới ô hiển thị cảm biến.
  var actCount = 0; // Bộ đếm số lượng thiết bị chấp hành trong phòng.
  var senCount = 0; // Bộ đếm số lượng cảm biến trong phòng.

  // Duyệt qua từng phần tử thiết bị `dev` trong mảng `devices` trả về từ `/local/status`:
  devices.forEach(function(dev){
    if(dev.is_actuator){ // Nhánh 1: Thiết bị chấp hành (Relay, Buzzer, Servo...):
      actCount++; // Tăng bộ đếm actuator của phòng lên 1.
      var pwr = (dev.reported && dev.reported.power) ? dev.reported.power.toUpperCase() : "OFF"; // Chuẩn hóa trường `reported.power` về chữ hoa, mặc định `"OFF"`.
      var isOn = (pwr === "ON" || pwr === "1" || pwr === "TRUE"); // Coi là đang bật nếu giá trị là `"ON"`, `"1"` hoặc `"TRUE"`.
      var nextCmd = isOn ? {power:"OFF"} : {power:"ON"}; // Chuẩn bị payload đảo trạng thái cho lần bấm kế tiếp của người dùng.
      var angleBadge = (dev.reported && dev.reported.angle !== undefined) ? (' · ' + dev.reported.angle + '°') : ''; // Nếu thiết bị là Servo có góc quay `reported.angle` thì ghép thêm nhãn góc `· <angle>°`.
      // Lắp ráp hàng HTML hiển thị loại thiết bị, chân GPIO `[P<pin>]`, `device_id` và nút toggle gọi `sendCommand(...)`:
      actHtml += '<div class="actuator-item">' +
        '<div>' +
          '<div class="actuator-name">' + (dev.type || 'Thiết bị') + ' <span style="font-size:10px;color:var(--muted)">[P' + (dev.pin || 0) + angleBadge + ']</span></div>' +
          '<div class="actuator-desc">' + dev.id + '</div>' +
        '</div>' +
        '<button class="btn-toggle ' + (isOn ? 'btn-on' : 'btn-off') + '" data-device="' + dev.id + '" onclick=\'sendCommand("' + dev.id + '",' + JSON.stringify(nextCmd) + ',"' + (hostIp || '') + '")\'>' +
          (isOn ? 'ĐANG BẬT (ON)' : 'ĐANG TẮT (OFF)') +
        '</button>' +
      '</div>';
    } else { // Nhánh 2: Cảm biến (DHT22, PIR, LDR, MQ-2...):
      senCount++; // Tăng bộ đếm cảm biến của phòng lên 1.
      var rep = dev.reported || {}; // Lấy object `reported` chứa các thông số đo mới nhất từ `driver->read_telemetry()`.
      var parts = []; // Mảng chứa các chuỗi chỉ số đã định dạng của cảm biến (một cảm biến đa trị như DHT22 có thể góp cả nhiệt độ & độ ẩm).
      if(rep.temperature !== undefined) parts.push(rep.temperature + "°C"); // Định dạng nhiệt độ của cảm biến DHT22.
      if(rep.humidity !== undefined) parts.push(rep.humidity + "%"); // Định dạng độ ẩm tương đối của cảm biến DHT22.
      if(rep.motion !== undefined) { // Định dạng trạng thái phát hiện chuyển động của cảm biến PIR:
        var hasMotion = (rep.motion === "DETECTED" || rep.motion === true || rep.motion === 1 || rep.motion === "1"); // Chấp nhận nhiều kiểu biểu diễn có người từ driver/mock.
        parts.push(hasMotion ? "CÓ NGƯỜI" : "TRỐNG"); // Hiển thị nhãn tiếng Việt trực quan thay cho raw boolean/chuỗi.
      }
      if(rep.light_adc !== undefined) parts.push("LDR ADC " + rep.light_adc); // Ưu tiên hiển thị giá trị ADC thô của cảm biến ánh sáng LDR nếu có.
      else if(rep.light_lux !== undefined) parts.push("LDR " + Math.round(rep.light_lux / 10) + "%"); // Fallback quy đổi `light_lux` sang phần trăm làm tròn nếu driver trả theo lux.
      if(rep.gas_adc !== undefined) parts.push("MQ-2 ADC " + rep.gas_adc); // Ưu tiên hiển thị giá trị ADC thô của cảm biến khí gas MQ-2 nếu có.
      else if(rep.gas_ppm !== undefined) parts.push("MQ-2 " + Math.round(rep.gas_ppm / 100) + "%"); // Fallback quy đổi `gas_ppm` sang phần trăm nếu driver trả theo ppm.
      var valText = parts.length > 0 ? parts.join(" · ") : JSON.stringify(rep); // Ghép nhiều chỉ số bằng dấu chấm giữa `·`, hoặc fallback chuỗi JSON nếu là cảm biến lạ.

      // Lắp ráp ô lưới `.sensor-box` hiển thị loại cảm biến, giá trị đo và số chân GPIO:
      senHtml += '<div class="sensor-box">' +
        '<div class="sensor-label">' + (dev.type || 'Sensor') + '</div>' +
        '<div class="sensor-metric">' + valText + '</div>' +
        '<div style="font-size:9px;color:var(--muted)">Chân ' + (dev.pin || 0) + '</div>' +
      '</div>';
    }
  });

  var actEl = document.getElementById(containerActId); // Tìm phần tử DOM danh sách actuator của phòng mục tiêu.
  var senEl = document.getElementById(containerSenId); // Tìm phần tử DOM lưới cảm biến của phòng mục tiêu.
  if(actEl) actEl.innerHTML = actCount > 0 ? actHtml : '<p style="font-size:12px;color:var(--muted);padding:4px">Không có thiết bị chấp hành.</p>'; // Render danh sách hoặc thông báo rỗng nếu phòng chưa có công tắc nào.
  if(senEl) senEl.innerHTML = senCount > 0 ? senHtml : '<p style="font-size:12px;color:var(--muted);padding:4px">Không có cảm biến.</p>'; // Render lưới cảm biến hoặc thông báo rỗng nếu phòng chưa gắn cảm biến.

  return { actCount: actCount, senCount: senCount }; // Trả về số lượng để `refreshAll()` cộng dồn lên thẻ KPI tổng thiết bị toàn nhà.
}

// Cập nhật thanh lọc không gian
// Hàm dựng lại toàn bộ các nút chip trên `#spaceFilterBar` dựa trên bản đồ `knownRooms`:
function updateFilterBar(){
  var bar = document.getElementById("spaceFilterBar"); // Lấy thanh chứa các nút lọc không gian.
  bar.textContent = ""; // Xóa sạch các nút cũ một cách an toàn trước khi tạo lại.
  // Hàm nội bộ tạo từng nút `<button class="filter-chip">`: dùng `.textContent` để tên phòng từ peer LAN không thể tiêm HTML/XSS:
  function addRoom(id, name){
    var btn = document.createElement("button"); // Tạo thẻ button DOM sạch thay vì nối chuỗi HTML.
    btn.className = "filter-chip" + (currentFilter === id ? " active" : ""); // Giữ trạng thái `.active` nếu phòng này đang được chọn lọc.
    btn.textContent = name; // Gán tên phòng bằng `.textContent` (an toàn XSS tuyệt đối).
    btn.onclick = function(){ filterSpace(id, btn); }; // Gắn sự kiện click lọc thẻ phòng tương ứng.
    bar.appendChild(btn); // Gắn nút chip vào thanh điều hướng không gian.
  }
  addRoom("ALL", "🏠 Tất Cả Phòng"); // Luôn đặt chip "Tất Cả Phòng" ở vị trí đầu tiên.
  Object.keys(knownRooms).forEach(function(id){ addRoom(id, knownRooms[id].name); }); // Tạo tiếp chip cho Gateway `LOCAL` và từng `PEER_...`.
}

// Hàm lọc hiển thị thẻ `.room-card` trong Bento Grid theo `spaceId` được chọn:
function filterSpace(spaceId, btn){
  currentFilter = spaceId; // Lưu `spaceId` đang lọc để các lần `updateFilterBar()` sau không làm mất trạng thái đang chọn.
  var chips = document.querySelectorAll(".filter-chip"); // Lấy toàn bộ chip lọc hiện có trên thanh điều hướng.
  chips.forEach(function(c){ c.classList.remove("active"); }); // Gỡ lớp `.active` khỏi mọi chip trước khi kích hoạt chip vừa bấm.
  if(btn) btn.classList.add("active"); // Đánh dấu `.active` cho nút chip vừa được chọn.

  var cards = document.querySelectorAll(".room-card"); // Lấy toàn bộ các thẻ phòng trong `#roomsContainer`.
  cards.forEach(function(card){
    // Hiện thẻ nếu đang chọn `"ALL"` hoặc thuộc tính `data-room-id` của thẻ khớp đúng `spaceId`, ngược lại ẩn đi:
    if(spaceId === "ALL" || card.getAttribute("data-room-id") === spaceId){
      card.style.display = "flex";
    } else {
      card.style.display = "none";
    }
  });
}

```

---

## 5. Khối `<script>` — Nhóm 3: Tổng Hợp Đa Phòng (`peers[]` Parallel Fetch), Bảo Vệ XSS (`#68`) & Vòng Lặp Khởi Chạy

Cụm cuối cùng (dòng `471–638`) hiện thực **Cơ chế 4: Client-side Peer Aggregation** và vòng đời cập nhật tự động mỗi 3 giây:
1. **Xác thực Gateway gốc (`refreshAll()`)**: Lấy `pin = getPin()`, nếu rỗng thì khóa UI ngay bằng `showLockedView(...)`. Nếu có PIN, tính `statusToken = sha256(pin + "status").substring(0, 16).toLowerCase()` và gọi `fetch("/local/status", { headers: { "X-Local-Token": statusToken } })`. Các mã lỗi `401`, `403`, `429` đều được ánh xạ trực tiếp sang thông báo tiếng Việt rõ ràng trên `#pinGateNotice` (riêng `401` xóa ngay PIN sai khỏi `sessionStorage`).
2. **Cập nhật KPI, Badge kết nối & Luật biên (`active_rules`)**: Điền `kpiUptime`, `kpiQueue`, `kpiVersions`, chuyển badge sang `SOFTAP CỨU HỘ (192.168.4.1)` hoặc `MẠNG NỘI BỘ LAN`, render phòng cục bộ (`LOCAL`) và danh sách luật trong `/rules.json`.
3. **Quét song song Gateway hàng xóm (`peers.forEach`) & Gia cố XSS `#68`**:
   - Nếu `peers.length === 0`, bật cảnh báo `#apIsolationNotice` nhắc tắt AP Isolation trên router.
   - Với mỗi `peer` nhận từ mạng LAN, dòng `if(!/^\d{1,3}(\.\d{1,3}){3}$/.test(String(peer.ip || ""))) return;` chặn triệt để trường hợp `peer.ip` chứa ký tự độc hại để chèn thuộc tính hoặc đổi hướng URL.
   - Tạo thẻ `.room-card` mới theo `peerId = "PEER_" + peer.ip.replace(/\./g, "_")` nếu chưa tồn tại, nhưng để trống thẻ tên `<span id="..._name"></span>` rồi mới gán tên phòng qua `.textContent = peerName` (chống XSS).
   - Dùng `AbortController` với `setTimeout(..., 2000)` để ép timeout sau `2 giây` cho mỗi `fetch("http://" + peer.ip + "/local/status")`, tránh trường hợp một phòng bị rút nguồn làm treo cả giao diện; khi peer phản hồi thành công, cộng dồn số thiết bị lên KPI tổng nhà và đổi badge sang `ONLINE: <ip>` (hoặc `MẤT KẾT NỐI: <ip>` trong `.catch`).
4. **Khởi chạy (`lines 629–638`)**: Nạp sẵn `getPin()` vào `#txtPin`, gọi `refreshAll()` ngay lập tức và đặt chu kỳ `setInterval(refreshAll, 3000)` mỗi 3 giây, kết thúc chuỗi raw string literal `)rawliteral";` và `#endif // LAN_PORTAL_HTML_H`.

```cpp
// ============================================================================
// CỤM 5: JAVASCRIPT — NHÓM 3: `refreshAll()`, CLIENT-SIDE PEER AGGREGATION,
// BẢO VỆ XSS (#68) & VÒNG LẶP POLLING 3 GIÂY + KẾT THÚC HEADER C++
// ============================================================================
// Quét toàn bộ: Gateway cục bộ + song song các Gateway hàng xóm (peers)
// Hàm trung tâm làm mới dữ liệu toàn nhà: gọi `/local/status` của Gateway hiện tại rồi quạt song song tới từng peer trong `d.peers`:
function refreshAll(){
  document.getElementById("gatewayHostBadge").textContent = window.location.host || "127.0.0.1"; // Cập nhật địa chỉ IP/host hiện tại lên góc phải header.
  var pin = getPin(); // Lấy mã PIN cứu hộ từ URL hash hoặc `sessionStorage`.
  if(!pin){ // Nếu chưa có PIN -> giữ giao diện ở trạng thái khóa, không gửi request thừa lên ESP32:
    showLockedView("Vui lòng nhập mã PIN 6 chữ số của System ở phía trên và nhấn Mở Khóa để xem trạng thái và điều khiển thiết bị.");
    return;
  }
  // Tính token đọc trạng thái: `SHA256(pin + "status")[0..15]` chữ thường, khớp với `scope_id = "status"` trong `LanServer::handle_status()`:
  var statusToken = sha256(pin + "status").substring(0, 16).toLowerCase();

  // Gọi HTTP GET tới `/local/status` trên chính Gateway đang phục vụ trang Portal này:
  fetch("/local/status", { headers: { "X-Local-Token": statusToken } })
  .then(function(res){
    if(res.status === 401){ // PIN sai -> xóa PIN hỏng trong `sessionStorage` và khóa lại giao diện:
      sessionStorage.removeItem("upj_secret_code");
      showLockedView("Mã PIN không hợp lệ. Vui lòng nhập lại đúng mã PIN của System.");
      return null;
    }
    if(res.status === 403){ // Chốt `403 RESCUE_PIN_NOT_CONFIGURED` khi Gateway chưa từng đồng bộ PIN từ System:
      showLockedView("Gateway chưa được đồng bộ mã PIN cứu hộ từ System. Vui lòng kiểm tra kết nối Cloud.");
      return null;
    }
    if(res.status === 429){ // Khóa Rate Limit 60s khi IP hoặc toàn cục vượt quá ngưỡng thử sai cho phép:
      showLockedView("Tạm khóa 60 giây do nhập sai mã PIN quá số lần cho phép.");
      return null;
    }
    return res.json(); // Phân tích dữ liệu JSON hợp lệ khi HTTP `200 OK`.
  })
  .then(function(d){
    if(!d || !d.success) return; // Thoát sớm nếu các nhánh lỗi trên đã trả `null` hoặc payload báo `success: false`.
    showUnlockedView(); // Mở khóa `#portalContent` ngay khi nhận được dữ liệu trạng thái hợp lệ.

    // Cập nhật KPI chung
    document.getElementById("kpiUptime").textContent = "Uptime: " + formatUptime(d.uptime_ms || 0); // Hiển thị thời gian chạy liên tục đã format.
    document.getElementById("kpiQueue").textContent = (d.queue_pending_count || 0) + " / " + (d.max_queue_size || 1000); // Cập nhật số bản ghi pending trên tổng dung lượng hàng đợi vòng E03.
    document.getElementById("kpiVersions").textContent = "v" + (d.config_version || 0) + " / v" + (d.rules_version || 0); // Hiển thị phiên bản config phần cứng và phiên bản bộ luật hiện hành.

    var badge = document.getElementById("connBadge"); // Lấy badge chế độ mạng trên header.
    var mode = d.connectivity_mode || "LAN"; // Đọc chế độ mạng (`"LAN"` hoặc `"SOFTAP"`).
    document.getElementById("kpiNetMode").textContent = mode; // Cập nhật chữ chế độ mạng vào thẻ KPI đầu tiên.
    if(mode === "SOFTAP"){ // Nếu Gateway đang phát điểm truy cập cứu hộ `192.168.4.1`:
      badge.innerHTML = '<span class="badge-dot"></span> SOFTAP CỨU HỘ (192.168.4.1)';
      badge.className = "badge badge-softap";
    } else { // Mặc định đang kết nối qua router mạng nội bộ LAN:
      badge.innerHTML = '<span class="badge-dot"></span> MẠNG NỘI BỘ LAN';
      badge.className = "badge badge-lan";
    }

    var localRoomName = d.space_name || "Chưa gán phòng (Gateway này)"; // Đọc tên không gian đã lưu từ `/config.json` (`#78`).
    document.getElementById("localRoomName").textContent = localRoomName; // Gán tên phòng cục bộ an toàn qua `.textContent`.
    document.getElementById("localRoomCard").setAttribute("data-room-id", "LOCAL"); // Đánh dấu khóa lọc `"LOCAL"` cho thẻ phòng đầu tiên.

    knownRooms["LOCAL"] = { name: localRoomName, isLocal: true }; // Đăng ký phòng cục bộ vào từ điển `knownRooms`.

    var localCounts = renderRoomDevices("localActuatorList", "localSensorList", d.devices || [], ""); // Render toàn bộ thiết bị của Gateway cục bộ (truyền `hostIp = ""` để gọi relative URL).
    var totalAct = localCounts.actCount; // Khởi tạo tổng số công tắc toàn nhà bằng số công tắc cục bộ.
    var totalSen = localCounts.senCount; // Khởi tạo tổng số cảm biến toàn nhà bằng số cảm biến cục bộ.

    // Hiển thị danh sách Edge Rules
    var rules = d.active_rules || []; // Lấy mảng luật tự động tại biên đọc từ `/rules.json` trên LittleFS.
    document.getElementById("rulesCountBadge").textContent = rules.length + " luật"; // Cập nhật tổng số luật đang chạy trên badge góc phải.
    if(rules.length > 0){
      var rHtml = ""; // Chuỗi HTML chứa từng thẻ luật tự động.
      rules.forEach(function(r){
        rHtml += '<div class="rule-item">' +
          '<div class="rule-item-head">' +
            '<span>Luật: ' + (r.rule_id || 'EDGE-RULE') + '</span>' +
            '<span style="color:var(--green)">⚡ Tự Động</span>' +
          '</div>' +
          '<div>Nếu <strong>' + r.condition_device_id + '</strong> (' + r.metric + ' ' + r.operator + ' ' + r.threshold + ') → <strong>' + r.action_device_id + '</strong>: ' + JSON.stringify(r.command) + '</div>' +
        '</div>';
      });
      document.getElementById("rulesList").innerHTML = rHtml; // Đổ danh sách luật biên vào `#rulesList`.
    } else {
      document.getElementById("rulesList").innerHTML = '<p style="font-size:12px;color:var(--muted)">Chưa có luật tự động nào được đồng bộ.</p>'; // Hiển thị thông báo khi chưa có luật nào nạp xuống ESP32.
    }

    // Cơ chế 4: Quét song song các Gateway hàng xóm (Peers)
    var peers = d.peers || []; // Đọc danh sách Gateway hàng xóm phát hiện qua UDP LAN Bus (`PeerGatewayTable`).
    document.getElementById("kpiPeersCount").textContent = peers.length + " Gateway Hàng Xóm"; // Cập nhật số lượng peer trên thẻ KPI mạng.
    var isolationNotice = document.getElementById("apIsolationNotice"); // Lấy banner nhắc nhở AP Isolation.
    if(isolationNotice){
      isolationNotice.style.display = (peers.length === 0) ? "block" : "none"; // Chỉ hiện cảnh báo AP Isolation khi chưa phát hiện thêm Gateway nào khác.
    }

    var container = document.getElementById("roomsContainer"); // Lấy phần tử lưới Bento chứa toàn bộ các thẻ phòng.

    // Duyệt từng Gateway hàng xóm và gọi song song `/local/status` tới IP LAN của nó:
    peers.forEach(function(peer){
      // [B08] Dữ liệu hàng xóm đến từ mạng LAN → chỉ nhận IPv4, hiển thị tên phòng bằng textContent
      // Chốt bảo mật XSS & URL injection (#68): từ chối ngay nếu `peer.ip` không đúng định dạng 4 cụm số IPv4:
      if(!/^\d{1,3}(\.\d{1,3}){3}$/.test(String(peer.ip || ""))) return;
      var peerId = "PEER_" + peer.ip.replace(/\./g, "_"); // Tạo ID DOM hợp lệ cho thẻ phòng của peer (ví dụ `"PEER_192_168_1_55"`).
      var peerName = peer.space_name || ("Phòng (" + peer.ip + ")"); // Lấy tên phòng từ danh bạ peer hoặc fallback theo IP.
      knownRooms[peerId] = { name: peerName, ip: peer.ip, isLocal: false }; // Ghi nhận peer vào `knownRooms` để hiển thị trên thanh chip lọc phòng.

      // Tìm hoặc tạo thẻ phòng cho peer
      var card = document.getElementById(peerId); // Kiểm tra thẻ `.room-card` của peer này đã tồn tại từ chu kỳ poll trước chưa để tái sử dụng DOM.
      if(!card){
        card = document.createElement("div"); // Tạo mới thẻ phòng Bento cho Gateway hàng xóm.
        card.id = peerId;
        card.className = "room-card";
        card.setAttribute("data-room-id", peerId); // Gắn `data-room-id` để `filterSpace()` có thể ẩn/hiện đồng bộ.
        // Dựng khung HTML của thẻ peer với `<span id="..._name"></span>` để trống (tên phòng sẽ gán riêng bằng `.textContent` chống XSS):
        card.innerHTML = '<div class="room-header">' +
          '<div class="room-title"><span>🏠</span> <span id="' + peerId + '_name"></span></div>' +
          '<span class="badge badge-lan" id="' + peerId + '_badge">LAN: ' + peer.ip + '</span>' +
        '</div>' +
        '<div>' +
          '<div class="card-subhead">⚡ Công tắc & Thiết bị Chấp hành</div>' +
          '<div id="' + peerId + '_actuators" class="actuator-list"><p style="font-size:12px;color:var(--muted)">Đang kết nối...</p></div>' +
        '</div>' +
        '<div>' +
          '<div class="card-subhead">📡 Cảm biến Thời gian thực</div>' +
          '<div id="' + peerId + '_sensors" class="sensor-list"><p style="font-size:12px;color:var(--muted)">Đang đọc...</p></div>' +
        '</div>';
        container.appendChild(card); // Chèn thẻ phòng mới vào lưới `#roomsContainer`.
      }

      document.getElementById(peerId + "_name").textContent = peerName; // Gán tên phòng bằng `.textContent` để vô hiệu hóa mọi thẻ HTML/JS độc hại nếu có từ peer LAN.

      // Gọi song song tới peer qua mạng LAN (Timeout 2000ms để không treo UI)
      var controller = new AbortController(); // Tạo `AbortController` riêng cho từng request peer nhằm ngắt kết nối treo.
      var timeoutId = setTimeout(function(){ controller.abort(); }, 2000); // Hủy yêu cầu `fetch` nếu peer không trả lời sau 2 giây.

      // Gọi trực tiếp `GET http://<peer.ip>/local/status` dùng chung mã PIN cấp System (`statusToken`):
      fetch("http://" + peer.ip + "/local/status", {
        signal: controller.signal,
        headers: { "X-Local-Token": statusToken }
      })
      .then(function(r){ clearTimeout(timeoutId); return r.json(); }) // Xóa bộ đếm timeout ngay khi nhận header phản hồi và parse JSON.
      .then(function(pData){
        if(!pData.success) return; // Bỏ qua nếu peer từ chối (ví dụ khác PIN System hoặc đang bị lỗi).
        if(pData.space_name){ // Nếu peer trả về `space_name` mới nhất thì cập nhật lại tên phòng và thanh lọc chip:
          knownRooms[peerId].name = pData.space_name;
          document.getElementById(peerId + "_name").textContent = pData.space_name; // Tiếp tục gán an toàn qua `.textContent`.
          updateFilterBar();
        }
        // Render toàn bộ actuator và cảm biến của peer; truyền `peer.ip` làm `targetHost` để nút bấm gọi thẳng tới IP peer đó:
        var pCounts = renderRoomDevices(peerId + "_actuators", peerId + "_sensors", pData.devices || [], peer.ip);
        totalAct += pCounts.actCount; // Cộng dồn số công tắc của peer vào tổng toàn nhà.
        totalSen += pCounts.senCount; // Cộng dồn số cảm biến của peer vào tổng toàn nhà.
        document.getElementById("kpiDevicesTotal").textContent = (totalAct + totalSen) + " thiết bị"; // Cập nhật lại thẻ KPI tổng thiết bị theo thời gian thực khi từng peer trả lời về.
        document.getElementById("kpiDevicesBreakdown").textContent = totalAct + " công tắc, " + totalSen + " cảm biến"; // Cập nhật chi tiết số công tắc và cảm biến hợp nhất.
        var b = document.getElementById(peerId + "_badge");
        if(b) { b.textContent = "ONLINE: " + peer.ip; b.style.color = "var(--green)"; } // Đổi badge peer sang màu xanh `ONLINE: <ip>` bằng `.textContent`.
      })
      .catch(function(err){
        clearTimeout(timeoutId); // Dọn bộ đếm timeout khi gặp lỗi mạng hoặc quá hạn 2000ms.
        var b = document.getElementById(peerId + "_badge");
        if(b) { b.textContent = "MẤT KẾT NỐI: " + peer.ip; b.style.color = "var(--red)"; } // Đánh dấu badge màu đỏ `MẤT KẾT NỐI` nếu peer mất điện hoặc rớt Wi-Fi.
      });
    });

    // Cập nhật ngay KPI thiết bị của Gateway cục bộ trước khi các request peer hoàn tất bất đồng bộ:
    document.getElementById("kpiDevicesTotal").textContent = (totalAct + totalSen) + " thiết bị";
    document.getElementById("kpiDevicesBreakdown").textContent = totalAct + " công tắc, " + totalSen + " cảm biến";

    updateFilterBar(); // Dựng lại thanh chip lọc phòng sau khi đã thu thập đầy đủ `LOCAL` và `peers[]`.
  })
  .catch(function(err){
    console.warn("Poll status error", err); // Ghi cảnh báo nhẹ ra console nếu chu kỳ poll tạm thời rớt gói tin, chờ chu kỳ 3s tiếp theo tự hồi phục.
  });
}

// Khởi chạy khi load trang
document.getElementById("txtPin").value = getPin(); // Tự động điền sẵn PIN nếu người dùng mở trang kèm `#pin=...` hoặc vừa lưu trong `sessionStorage`.
refreshAll(); // Gọi làm mới trạng thái lần đầu ngay khi trình duyệt tải xong trang.
setInterval(refreshAll, 3000); // Thiết lập vòng lặp tự động cập nhật trạng thái thiết bị, cảm biến và peer mỗi `3000ms` (3 giây).
</script>
</body>
</html>
)rawliteral"; // Đóng chuỗi raw string literal `LOCAL_PORTAL_HTML[]` lưu trong bộ nhớ Flash `PROGMEM`.

#endif // LAN_PORTAL_HTML_H // Kết thúc include guard của tệp header `lan_portal_html.h`.
```
