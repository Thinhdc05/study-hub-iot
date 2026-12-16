# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `offlineRescue.ts`

`offlineRescue.ts` là module tiện ích phía Frontend (`frontend/src/utils/offlineRescue.ts`) đóng vai trò cầu nối lưu trữ và định tuyến cho luồng **Cứu hộ Ngoại tuyến (Offline LAN Rescue — Task E05 / commit `#71` & `#78`)**. Khi ứng dụng Web còn kết nối Cloud, Zustand store (`features/devices/store.ts`) gọi `saveCachedGateways()` để trích xuất và lưu danh bạ rút gọn các ESP32 Gateway xuống `localStorage` dưới khóa `upj_cached_gateways`. Khi mất Internet, Cloud ngừng phản hồi hoặc người dùng mở hộp thoại **Cổng Cứu Hộ LAN Nội Bộ** (`OfflineRescueModal.tsx` từ `AppHeader.tsx`), giao diện sẽ gọi `loadCachedGateways()`, `resolveGatewayLanTarget()` và `resolveGatewayMdnsHostname()` để xác định địa chỉ đích ưu tiên **IP LAN trước — fallback mDNS (`.local`) sau**, giúp mở thẳng Web Portal cứu hộ trên cổng `80` của từng ESP32 ngay cả khi DHCP đổi IP động.

---

## 1. Hợp đồng dữ liệu `CachedGatewayItem` & Khóa lưu trữ `localStorage`

Phần đầu của tệp định nghĩa interface `CachedGatewayItem` làm kiểu dữ liệu rút gọn (slim projection) cho mỗi Gateway cần lưu ngoại tuyến, cùng hai hằng số khóa `localStorage`. Việc tách riêng interface tối giản này thay vì dump toàn bộ đối tượng `Controller` nặng nề của Zustand giúp giảm dung lượng lưu trữ trình duyệt, tránh lỗi `QuotaExceededError` và giữ cấu trúc JSON ổn định giữa các phiên bản frontend.

```ts
/**
 * Quản lý bộ nhớ đệm Cứu hộ Ngoại tuyến (Offline LAN Rescue E05).
 * Lưu danh sách Gateway ESP32, IP LAN và tên miền cố định mDNS (esp32-<6_hex_mac>.local)
 * vào localStorage để truy cập được ngay cả khi mất mạng Internet, sập Cloud hoặc DHCP đổi IP.
 */

// ============================================================================
// CỤM 1: HỢP ĐỒNG DỮ LIỆU `CachedGatewayItem` & HAI KHÓA LƯU TRỮ `localStorage`
// Móc nối: `features/devices/store.ts` ghi danh sách rút gọn thông qua `saveCachedGateways(...)`,
// còn `components/common/OfflineRescueModal.tsx` đọc lại qua `loadCachedGateways()` khi mất Cloud.
// ============================================================================

// Định nghĩa interface công khai `CachedGatewayItem` mô tả cấu trúc tối giản của một Gateway lưu offline trong `localStorage`:
export interface CachedGatewayItem {
  id: string; // Khóa chính UUID của `Controller` trong PostgreSQL (`controllers.id`), dùng làm định danh duy nhất khi render danh sách Gateway trong `OfflineRescueModal` và làm khóa trạng thái `pingStatus`.
  name: string; // Tên hiển thị thân thiện của Gateway do người dùng đặt (ví dụ `"Gateway Phòng Khách"`), giúp nhận diện nhanh thiết bị khi mất kết nối Cloud.
  macAddress: string; // Địa chỉ MAC phần cứng của ESP32 (ví dụ `"38:2B:78:01:A2:3C"`); dùng cả để người dùng đối chiếu nhãn phần cứng lẫn để tính toán tên miền mDNS fallback.
  ipAddress?: string; // Địa chỉ IP LAN gần nhất mà ESP32 báo lên Cloud qua MQTT BIRTH/status (tùy chọn vì Gateway mới claim có thể chưa kịp báo IP); có thể thay đổi nếu router DHCP cấp lại IP.
  localMdns?: string; // Tên miền mDNS cục bộ dạng `esp32-<6_hex_cuối_MAC>.local` (tùy chọn); cố định theo địa chỉ MAC phần cứng nên vẫn truy cập được trong mạng LAN kể cả khi IP động bị đổi.
  spaceName?: string; // Tên phòng/không gian (`Space`) gắn với Gateway (bổ sung ở commit `#78`), giúp chủ nhà chọn đúng phòng cần cứu hộ ngay trên giao diện `OfflineRescueModal`.
  currentVersion?: string; // Chuỗi phiên bản firmware hiện tại đang chạy trên ESP32 (tùy chọn), phục vụ hiển thị thông tin chẩn đoán nhanh trong bảng danh sách Gateway ngoại tuyến.
}

// Khai báo hằng số khóa `STORAGE_KEY_CACHED_GATEWAYS` dùng để lưu mảng `CachedGatewayItem[]` đã serialize JSON trong `localStorage` (được đọc/ghi bởi `loadCachedGateways` và `saveCachedGateways`):
export const STORAGE_KEY_CACHED_GATEWAYS = 'upj_cached_gateways';
// Khai báo hằng số khóa `STORAGE_KEY_CONTROLLER_IPS` lưu bản đồ ánh xạ `macClean -> ipAddress` trong `localStorage`, đồng bộ cùng `features/devices/store.ts` để giữ lại IP LAN gần nhất của từng mạch.
export const STORAGE_KEY_CONTROLLER_IPS = 'upj_cached_controller_ips';
```

---

## 2. Giải mã tên miền mDNS, Đọc/Ghi Cache an toàn & Chọn đích kết nối LAN

Nhóm 4 hàm tiện ích bên dưới thực thi toàn bộ chu trình vòng đời của dữ liệu cứu hộ ngoại tuyến phía trình duyệt:
1. `resolveGatewayMdnsHostname`: Chuẩn hóa địa chỉ MAC và sinh tên miền `.local` khớp 100% với quy ước của firmware `MdnsManager::begin(...)` trên ESP32 (`esp32-<6_hex_cuối_MAC>.local`).
2. `loadCachedGateways`: Đọc và kiểm tra tính toàn vẹn kiểu mảng (`Array.isArray`) từ `localStorage` trong khối `try/catch` an toàn.
3. `saveCachedGateways`: Lập bản chiếu rút gọn đúng 7 trường (`slim`) và tính sẵn `localMdns` ngay thời điểm còn mạng trước khi ghi xuống `localStorage`.
4. `resolveGatewayLanTarget`: Áp dụng chiến lược **IP-first + mDNS fallback** (commit `#71`) để chọn địa chỉ kết nối nhanh và tương thích đa nền tảng nhất.

```ts
// ============================================================================
// CỤM 2: HÀM GIẢI MÃ TÊN MIỀN mDNS (`resolveGatewayMdnsHostname`)
// Khớp 100% với quy ước bên firmware `MdnsManager::begin(mac_no_colons, true)`
// trong `firmware/src/lan_control/mdns_manager.cpp`: `"esp32-" + 6 ký tự hex cuối của MAC + ".local"`.
// ============================================================================

// Khai báo hàm công khai `resolveGatewayMdnsHostname`, nhận `macAddress` và `localMdns` tùy chọn, trả về chuỗi hostname mDNS chuẩn để truy cập Gateway qua mạng LAN:
export function resolveGatewayMdnsHostname(macAddress?: string, localMdns?: string): string {
  // Kiểm tra ưu tiên: nếu đối tượng Gateway đã lưu sẵn trường `localMdns` khác `undefined` và sau khi `.trim()` vẫn còn nội dung hợp lệ thì trả về ngay giá trị đó:
  if (localMdns && localMdns.trim()) return localMdns.trim();
  // Chuẩn hóa `macAddress` về chuỗi hex thuần: ép kiểu an toàn `(macAddress || '')` tránh `undefined`, chuyển toàn bộ sang chữ thường `.toLowerCase()` và xóa sạch ký tự phân tách `:` hoặc `-`:
  const macClean = (macAddress || '').toLowerCase().replace(/[:-]/g, '');
  // Nếu `macClean` có đủ ít nhất 6 ký tự hex thì cắt 6 ký tự cuối (`slice(-6)`) ghép thành `esp32-<6_hex>.local`; ngược lại nếu thiếu MAC thì trả fallback chung `'esp32-gateway.local'`:
  return macClean.length >= 6 ? `esp32-${macClean.slice(-6)}.local` : 'esp32-gateway.local';
}

// ============================================================================
// CỤM 3: HÀM ĐỌC DANH SÁCH GATEWAY TỪ `localStorage` (`loadCachedGateways`)
// Móc nối: Được `OfflineRescueModal.tsx` gọi trong `useEffect` mỗi khi người dùng mở hộp thoại Cứu hộ LAN.
// ============================================================================

// Khai báo hàm công khai `loadCachedGateways` đọc danh bạ `CachedGatewayItem[]` đã lưu trong `localStorage`; luôn đảm bảo trả về mảng (không bao giờ ném lỗi ra UI):
export function loadCachedGateways(): CachedGatewayItem[] {
  // Bao bọc toàn bộ thao tác đọc Storage và parse JSON trong `try/catch` để ứng dụng không bị trắng trang khi `localStorage` bị chặn hoặc dữ liệu bị hỏng:
  try {
    // Đọc chuỗi JSON thô từ `localStorage` theo khóa `STORAGE_KEY_CACHED_GATEWAYS` (`'upj_cached_gateways'`); trả về `null` nếu trình duyệt chưa từng cache trước đó:
    const raw = localStorage.getItem(STORAGE_KEY_CACHED_GATEWAYS);
    // Chỉ tiến hành giải mã JSON khi `raw` khác `null` và khác chuỗi rỗng để tránh gọi `JSON.parse(null)` hoặc ném `SyntaxError` vô ích:
    if (raw) {
      // Giải mã chuỗi JSON `raw` thành cấu trúc dữ liệu JavaScript; bước này có thể ném `SyntaxError` nếu chuỗi trong `localStorage` bị sửa tay hoặc cắt cụt:
      const parsed = JSON.parse(raw);
      // Xác minh kiểu bằng `Array.isArray(parsed)` trước khi trả về nhằm chống lỗi runtime `gateways.map is not a function` nếu giá trị lưu nhầm là object hoặc số:
      if (Array.isArray(parsed)) return parsed;
    }
  } catch { // Bắt mọi ngoại lệ phát sinh từ `localStorage.getItem` hoặc `JSON.parse` (như `SecurityError` hoặc `SyntaxError`) để không làm trắng giao diện khi mở modal cứu hộ.
    // Bỏ qua các ngoại lệ từ trình duyệt như `SecurityError` (Safari Private Mode chặn `localStorage`) hoặc `SyntaxError` (JSON hỏng) và rơi xuống trả về mảng rỗng `[]` ở cuối hàm.
  }
  // Trả về mảng rỗng `[]` mặc định khi chưa có dữ liệu cache trong `localStorage`, dữ liệu không phải mảng hợp lệ hoặc vừa bắt được lỗi đọc/parse:
  return [];
}

// ============================================================================
// CỤM 4: HÀM LƯU DANH BẠ RÚT GỌN XUỐNG `localStorage` (`saveCachedGateways`)
// Móc nối: Được `features/devices/store.ts` (`loadData`) gọi ngay sau khi tải danh sách Gateway từ Cloud thành công.
// ============================================================================

// Khai báo hàm công khai `saveCachedGateways`, nhận mảng `gateways` từ Zustand store và ghi bản rút gọn xuống `localStorage` để dùng khi mất mạng:
export function saveCachedGateways(gateways: CachedGatewayItem[]): void {
  // Bao bọc thao tác ghi `localStorage` trong `try/catch` để không làm gián đoạn luồng `loadData()` chính nếu bộ nhớ trình duyệt đầy hoặc bị khóa:
  try {
    // Biến đổi mảng đầu vào thành mảng `slim` chỉ giữ đúng 7 trường cần thiết cho Cứu hộ Offline, loại bỏ các metadata thừa của Cloud để tiết kiệm dung lượng `localStorage`:
    const slim: CachedGatewayItem[] = gateways.map((g) => ({
      id: g.id, // Giữ nguyên UUID của Gateway (`controllers.id`) để đồng bộ định danh khi hiển thị danh sách và kiểm tra trạng thái ping trong `OfflineRescueModal`.
      name: g.name, // Giữ lại tên hiển thị của Gateway để người dùng phân biệt các mạch trong nhà khi giao diện không còn tải được từ API Cloud.
      macAddress: g.macAddress, // Giữ lại địa chỉ MAC gốc nhằm hiển thị đối chiếu vật lý và làm đầu vào tính hostname mDNS nếu cần.
      ipAddress: g.ipAddress, // Giữ lại địa chỉ IP LAN mới nhất đã được làm giàu từ `enrichController` (từ MQTT BIRTH hoặc `upj_cached_controller_ips`).
      localMdns: resolveGatewayMdnsHostname(g.macAddress, g.localMdns), // Tính toán và điền sẵn hostname mDNS chuẩn ngay tại thời điểm lưu cache để khi offline UI luôn có sẵn giá trị `.local` hợp lệ.
      spaceName: g.spaceName, // Giữ lại tên phòng/không gian (`spaceName`, đồng bộ từ commit `#78`) giúp chủ nhà chọn đúng Gateway của từng phòng khi mất mạng.
      currentVersion: g.currentVersion, // Giữ lại phiên bản firmware hiện tại (`currentVersion`) để hiển thị thông tin kiểm tra nhanh trên thẻ Gateway trong chế độ cứu hộ.
    })); // Hoàn tất phép biến đổi `.map(...)` thu về mảng `CachedGatewayItem[]` rút gọn (`slim`) chỉ giữ đúng 7 thuộc tính cần thiết cho Cứu hộ Offline.
    // Chuyển mảng `slim` thành chuỗi JSON bằng `JSON.stringify(slim)` và ghi đè xuống `localStorage` dưới khóa `'upj_cached_gateways'`:
    localStorage.setItem(STORAGE_KEY_CACHED_GATEWAYS, JSON.stringify(slim));
  } catch { // Bắt mọi ngoại lệ phát sinh khi ghi xuống `localStorage` (như `QuotaExceededError` hoặc chế độ ẩn danh) để không làm gián đoạn luồng tải dashboard chính.
    // Nuốt lỗi an toàn (ví dụ `QuotaExceededError` khi `localStorage` đầy 5MB hoặc bị chặn ở chế độ ẩn danh) để luồng tải dashboard chính vẫn tiếp tục hoạt động bình thường.
  }
}

// ============================================================================
// CỤM 5: HÀM CHỌN ĐÍCH KẾT NỐI LAN ƯU TIÊN (`resolveGatewayLanTarget`)
// Chiến lược IP-first + mDNS fallback (commit `#71`): ưu tiên IP LAN trực tiếp vì nhanh và ổn định
// trên mọi hệ điều hành (Android cũ/một số router chặn phân giải `.local`); chỉ fallback sang mDNS khi thiếu IP.
// ============================================================================

// Khai báo hàm công khai `resolveGatewayLanTarget`, nhận một `CachedGatewayItem` và trả về địa chỉ đích (IP LAN hoặc hostname `.local`) để ping hoặc mở HTTP Portal:
export function resolveGatewayLanTarget(gw: CachedGatewayItem): string {
  // Nhánh ưu tiên 1 (IP-first): nếu `gw.ipAddress` tồn tại và không rỗng sau khi `.trim()`, trả về ngay IP đã cắt khoảng trắng để kết nối trực tiếp không qua bước phân giải mDNS:
  if (gw.ipAddress && gw.ipAddress.trim()) return gw.ipAddress.trim();
  // Nhánh fallback (mDNS): khi Gateway chưa kịp báo IP LAN lên Cloud (`ipAddress` rỗng hoặc `undefined`), tự động gọi `resolveGatewayMdnsHostname(...)` để trả về `esp32-<6_hex>.local`:
  return resolveGatewayMdnsHostname(gw.macAddress, gw.localMdns);
}
```
