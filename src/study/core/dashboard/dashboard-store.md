# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `store.ts`

`store.ts` (`frontend/src/features/dashboard/store.ts`) là **Zustand Store** điều phối toàn bộ trạng thái dữ liệu và vòng đời giao diện của trang Dashboard (`stats`, `config`, `selectedSystemId`, `groupBySpace`, `visibleSections`, các cờ `isLoading` / `isSaving` / `error` / `isCustomizeModalOpen`). Điểm kiến trúc đắt giá nhất của file này là **3 chốt chặn chống Race Condition cấp module** (`dashboardRequestId`, `pendingDashboardRequest`, `configVersion`) kết hợp cùng cơ chế **cách ly bộ nhớ đệm `localStorage` theo `userId:systemId` và khóa `cachedAtStart`** bên `dashboardApi` (`frontend/src/features/dashboard/api.ts`), giúp ngăn triệt để lỗi ghi đè dữ liệu cũ khi chuyển nhà liên tục, lỗi xung đột giữa auto-polling 5 giây với thao tác ghim widget, và lỗi rò rỉ bố cục giữa các tài khoản khác nhau trên cùng trình duyệt.

## 1. Imports, Helper `resolveWidgetType` & Interface `DashboardState`

Phần đầu file nhập các thư viện cốt lõi (`zustand`, `dashboardApi`, `registerAuthCleanup`, `toast` và các kiểu TypeScript), định nghĩa hàm `resolveWidgetType` suy diễn chính xác loại thẻ widget từ `device.template.driver`, và khai báo giao diện kiểu `DashboardState` cho 9 trường state cùng 12 action.

```ts
// ====================================================================================================
// CỤM IMPORT 1: Thư viện Zustand, tầng API Dashboard (`api.ts`), dọn phiên Auth & Toast thông báo lỗi
// Móc nối: `dashboardApi` lo gọi REST `/stats` / `/config` và cô lập `localStorage` theo khóa `upj_dashboard_config_${userId}:${systemId || 'ALL'}` kèm biến `cachedAtStart`.
// ====================================================================================================
import { create } from 'zustand'; // Nhập hàm `create` của thư viện Zustand để khởi tạo React Store toàn cục cho phép đọc/ghi state cả bên trong lẫn bên ngoài vòng đời component.
import { dashboardApi } from './api'; // Nhập client API của feature Dashboard (`getStats`, `getConfig`, `saveConfig`) nơi xử lý gọi HTTP tới Backend B14 và đồng bộ cache `localStorage` theo `userId:systemId`.
import { registerAuthCleanup } from '../../store/authStore'; // Nhập hàm đăng ký callback từ `authStore` để tự động dọn sạch dữ liệu Dashboard trong RAM khi người dùng đăng xuất hoặc hết hạn phiên JWT.
import { toast } from '../../components/ui/Toast'; // Nhập tiện ích `toast` hiển thị thông báo nổi cho người dùng mỗi khi `persistConfig` gặp lỗi mạng và phải hoàn tác (rollback) giao diện.
  // Nhập nhóm kiểu TypeScript chỉ tồn tại lúc biên dịch (`import type` bị xóa khỏi bundle JS) mô tả cấu trúc hợp đồng dữ liệu Dashboard dùng chung với Backend:
import type {
  DashboardConfig, // Kiểu cấu hình bố cục Dashboard chứa `id`, `userId`, `systemId`, `layoutName`, `widgets` và `updatedAt` đồng bộ với Backend B14.
  DashboardStats, // Kiểu 10 chỉ số tổng quan KPI (`totalSystems`, `onlineDevices`, `offlineDevices`, `todayEnergyKwh`, `recentEvents`...) trả về từ `/stats`.
  DashboardVisibleSections, // Kiểu đối tượng chứa 3 cờ boolean bật/tắt các khối giao diện phụ (`gatewayHealth`, `energyAlert`, `recentEvents`) ở Frontend.
  DashboardWidget, // Kiểu một thẻ widget ghim (`id`, `widgetType`, `deviceId`, `title`, `orderIndex`, `colSpan`, `settings`) lưu trong cột `JSONB`.
} from './types'; // Đường dẫn tương đối tới tệp `types.ts` nội bộ của feature Dashboard nơi khai báo toàn bộ hợp đồng dữ liệu.
import type { Device } from '../devices/types'; // Nhập kiểu `Device` từ module `devices` để hàm `resolveWidgetType` đọc `template.type` và `template.driver` khi người dùng ghim thiết bị mới.

// ====================================================================================================
// HÀM HELPER: `resolveWidgetType(device)` — Phân loại chi tiết widget theo phần cứng thực tế
// Móc nối: Khác với Backend `DashboardConfigServiceImpl.generateDefaultWidgets` chỉ phân loại nhị phân (`ACTUATOR_SWITCH` / `SENSOR_CLIMATE`),
// Frontend đọc sâu `device.template.driver` để gán đúng `widgetType` chi tiết trước khi lưu vào cột `JSONB` `widgets`.
// ====================================================================================================
function resolveWidgetType(device: Device): string {
  let widgetType = 'ACTUATOR_SWITCH'; // Khởi tạo loại widget mặc định là công tắc chấp hành (`ACTUATOR_SWITCH`) cho đèn, quạt, máy bơm hoặc công tắc thông thường.
  // Kiểm tra xem thiết bị có thuộc nhóm cảm biến (`SENSOR`) hay không bằng optional chaining `device.template?.type` phòng trường hợp thiếu metadata template:
  if (device.template?.type === 'SENSOR') {
    const driver = (device.template.driver || '').toUpperCase(); // Lấy tên driver của cảm biến (rơi về chuỗi rỗng nếu null/undefined) rồi chuyển sang chữ hoa để so khớp không phân biệt hoa/thường.
    // Rẽ nhánh nhận diện cảm biến nhiệt độ - độ ẩm (`DHT11`, `DHT22`, `CLIMATE`, `TEMP`):
    if (driver.includes('DHT') || driver.includes('CLIMATE') || driver.includes('TEMP')) {
      widgetType = 'SENSOR_CLIMATE'; // Gán thẻ hiển thị đa thông số nhiệt độ (°C) và độ ẩm (%) cho nhóm cảm biến khí hậu.
    // Rẽ nhánh nhận diện cảm biến chuyển động hồng ngoại (`PIR`, `MOTION`):
    } else if (driver.includes('PIR') || driver.includes('MOTION')) {
      widgetType = 'SENSOR_MOTION'; // Gán thẻ cảnh báo trạng thái phát hiện chuyển động (`DETECTED` / `CLEAR`) cho cảm biến PIR.
    // Rẽ nhánh nhận diện cảm biến khí gas / khói (`GAS`, `MQ-2`, `MQ2`):
    } else if (driver.includes('GAS') || driver.includes('MQ')) {
      widgetType = 'SENSOR_GAS'; // Gán thẻ đo nồng độ khí gas/khói kèm ngưỡng cảnh báo trực quan cho cảm biến dòng MQ.
    // Rẽ nhánh nhận diện cảm biến ánh sáng quang trở (`LIGHT`, `LDR`):
    } else if (driver.includes('LIGHT') || driver.includes('LDR')) {
      widgetType = 'SENSOR_LIGHT'; // Gán thẻ hiển thị cường độ ánh sáng (`lux` hoặc mức sáng/tối) cho cảm biến quang trở LDR.
    // Nhánh dự phòng cho các loại cảm biến mới chưa có thẻ giao diện riêng:
    } else {
      widgetType = 'SENSOR_CLIMATE'; // Rơi về thẻ `SENSOR_CLIMATE` để luôn có giao diện hiển thị dữ liệu an toàn thay vì thẻ lỗi.
    }
  // Nếu không phải cảm biến (`ACTUATOR`) và `driver` có chứa từ khóa `BUZZER`, phân loại riêng thành thẻ còi báo động:
  } else if (device.template?.driver?.toUpperCase().includes('BUZZER')) {
    widgetType = 'ACTUATOR_BUZZER'; // Gán loại `ACTUATOR_BUZZER` để UI hiển thị nút kích hoạt còi kèm thời lượng (`durationMs`) thay vì công tắc gạt thông thường.
  }
  return widgetType; // Trả về chuỗi định danh `widgetType` chuẩn hóa để gắn vào `DashboardWidget` trước khi gửi lên Backend lưu JSONB.
}

// ====================================================================================================
// INTERFACE `DashboardState`: Hợp đồng chặt chẽ gồm 9 trường dữ liệu và 12 phương thức điều phối
// ====================================================================================================
interface DashboardState {
  stats: DashboardStats | null; // Dữ liệu thống kê tổng quan trả về từ `GET /api/v1/dashboard/stats`; mang giá trị `null` khi mới khởi tạo hoặc vừa chuyển nhà.
  config: DashboardConfig | null; // Cấu hình bố cục Dashboard hiện tại (`layoutName` và mảng `widgets`); mang giá trị `null` trước lần tải đầu tiên hoặc lúc vừa chuyển hệ thống.
  selectedSystemId: string; // Định danh ngôi nhà đang được chọn trên thanh lọc: `'ALL'` cho chế độ Toàn cục, hoặc chuỗi UUID của một `System` cụ thể.
  groupBySpace: boolean; // Tùy chọn giao diện gom nhóm các widget đã ghim theo tên phòng (`Space`); chỉ giữ trong RAM Frontend theo phiên làm việc.
  visibleSections: DashboardVisibleSections; // Trạng thái ẩn/hiện 3 khối thông tin (`gatewayHealth`, `energyAlert`, `recentEvents`) thuần Frontend.
  isLoading: boolean; // Cờ hiển thị trạng thái tải khung xương (`skeleton`) lần đầu; chỉ bật khi tải chủ động và chưa có `stats`.
  isSaving: boolean; // Cờ báo đang có lệnh `PUT /api/v1/dashboard/config` chạy ngầm, giúp vòng polling 5 giây biết đường bỏ qua `GET /config`.
  error: string | null; // Thông điệp lỗi tiếng Việt hiển thị banner cảnh báo khi `loadDashboard` gặp sự cố mạng/server.
  isCustomizeModalOpen: boolean; // Cờ điều khiển đóng/mở hộp thoại `CustomizeDashboardModal` cho phép ghim hàng loạt và sắp xếp thứ tự widget.

  loadDashboard: (systemId?: string, options?: { silent?: boolean }) => Promise<void>; // Hàm bất đồng bộ tải song song `/stats` và `/config` (tùy ngữ cảnh), hỗ trợ `silent: true` cho auto-polling.
  setSelectedSystem: (systemId: string) => void; // Đổi phạm vi `selectedSystemId`, xóa trắng `stats`/`config` nhà cũ, tăng `configVersion` và kích hoạt tải dữ liệu mới.
  setCustomizeModalOpen: (open: boolean) => void; // Cập nhật trạng thái đóng/mở của modal Tùy biến bố cục Dashboard.
  setGroupBySpace: (group: boolean) => void; // Bật hoặc tắt chế độ hiển thị widget ghim được phân nhóm theo từng phòng (`Space`).
  toggleSection: (section: keyof DashboardVisibleSections) => void; // Đảo ngược giá trị boolean ẩn/hiện của một khối trong `visibleSections` theo khóa hợp lệ.
  pinDevice: (device: Device) => Promise<void>; // Ghim thêm 1 thiết bị mới vào mảng `widgets` và gọi `persistConfig` đồng bộ ngay xuống Backend + localStorage.
  unpinWidget: (widgetId: string) => Promise<void>; // Xóa 1 thẻ widget khỏi mảng `widgets` theo `widgetId` và lưu cấu hình mới xuống Backend.
  pinMultipleDevices: (devices: Device[]) => Promise<void>; // Ghim hàng loạt nhiều thiết bị cùng lúc (loại trùng bằng `Set`) trong một lần gọi `PUT /config` duy nhất.
  unpinMultipleDevices: (deviceIds: string[]) => Promise<void>; // Bỏ ghim hàng loạt thiết bị theo danh sách `deviceIds` trong một lần lưu duy nhất.
  reorderWidgets: (widgets: DashboardWidget[]) => void; // Cập nhật cục bộ thứ tự mảng `widgets` trong store và tăng `configVersion` (chờ người dùng bấm Lưu mới gửi API).
  saveCurrentConfig: () => Promise<void>; // Gửi cấu hình `config` hiện hành trong store xuống Backend thông qua `persistConfig`.
  reset: () => void; // Đưa toàn bộ 9 state và 3 bộ đếm chống race condition về giá trị sạch ban đầu khi đăng xuất tài khoản.
}
```

## 2. Cơ chế 3 lớp chống Race Condition cấp Module & Helper `persistConfig`

Ba biến `let` nằm ngoài `create(...)` tồn tại ở cấp **module scope** để đồng bộ xuyên suốt giữa mọi lời gọi bất đồng bộ:
1. **Chốt chặn 1 — `dashboardRequestId`**: bộ đếm tăng đơn điệu theo từng lượt gọi `loadDashboard`. Nếu người dùng đổi nhà từ A sang B khi request của nhà A vẫn đang bay, lúc A về sau sẽ có `requestId !== dashboardRequestId` và bị vứt bỏ hoàn toàn (kể cả lỗi ở nhánh `catch`).
2. **Chốt chặn 2 — `pendingDashboardRequest`**: khóa chống chồng chéo polling (`in-flight lock`). Khi chu kỳ polling 5 giây (`silent: true`) kích hoạt trong lúc request trước vẫn chưa xong (`pendingDashboardRequest !== null`), lượt polling mới sẽ tự hủy sớm để không dồn hàng đợi HTTP khi mạng chậm.
3. **Chốt chặn 3 — `configVersion`**: bộ đếm phiên bản cấu hình cục bộ. Mỗi lần người dùng ghim, bỏ ghim, sắp xếp lại (`reorderWidgets`), đổi nhà (`setSelectedSystem`) hoặc `reset()`, `configVersion` tăng lên ngay lập tức — nhờ đó mọi response `GET /config` xuất phát trước đó sẽ bị loại bởi điều kiện `version === configVersion`.

Song song với 3 chốt chặn trong RAM của `store.ts`, tầng `dashboardApi` (`api.ts`) còn áp dụng thêm lớp bảo vệ **`userId:systemId` localStorage isolation** (`upj_dashboard_config_${userId}:${systemId || 'ALL'}`) và biến **`cachedAtStart`** (chỉ ghi đè `localStorage` bằng kết quả `GET /config` nếu `localStorage.getItem(key) === cachedAtStart`, ngăn `GET` cũ ghi đè lên bản `PUT` vừa được `saveConfig` lưu lạc quan trước đó).

```ts
// ====================================================================================================
// 3 CHỐT CHẶN CHỐNG RACE CONDITION CẤP MODULE (`dashboardRequestId`, `pendingDashboardRequest`, `configVersion`)
// ====================================================================================================
let dashboardRequestId = 0; // Lớp bảo vệ 1: Bộ đếm tăng đơn điệu cho mỗi lần `loadDashboard` khởi chạy; giúp loại bỏ mọi response hoặc error về trễ từ lượt tải cũ.
let pendingDashboardRequest: number | null = null; // Lớp bảo vệ 2: Lưu `requestId` đang bay trên mạng (`null` khi rảnh), giúp lượt polling `silent: true` nhường đường nếu request trước chưa xong.
let configVersion = 0; // Lớp bảo vệ 3: Phiên bản cấu hình cục bộ; tăng mỗi lần sửa `config` (`persistConfig`, `reorderWidgets`), chuyển nhà (`setSelectedSystem`) hoặc `reset()`.

// ====================================================================================================
// HÀM HELPER: `persistConfig(config, errorMessage)` — Optimistic UI + Bảo vệ Version + Rollback
// Móc nối: Gọi `dashboardApi.saveConfig(config)` (nơi ghi lạc quan vào khóa `localStorage` cô lập theo `${userId}:${systemId || 'ALL'}` rồi gửi `PUT /api/v1/dashboard/config`).
// ====================================================================================================
async function persistConfig(config: DashboardConfig, errorMessage: string): Promise<void> {
  const previousConfig = useDashboardStore.getState().config; // Chụp lại ảnh cấu hình trước khi sửa (`snapshot`) để phục hồi nguyên trạng nếu thao tác lưu xuống Backend thất bại.
  const version = ++configVersion; // Tăng `configVersion` trước khi cập nhật state nhằm vô hiệu hóa mọi lệnh `GET /config` đang bay từ trước và ghi nhận phiên bản của lệnh lưu này.
  useDashboardStore.setState({ config, isSaving: true }); // Cập nhật giao diện lạc quan (Optimistic UI) ngay lập tức cho người dùng thấy thẻ mới và bật `isSaving: true` để polling tạm bỏ qua `/config`.
  try { // Bọc lệnh gửi `PUT /api/v1/dashboard/config` trong khối `try/catch` để bắt lỗi bất ngờ và kích hoạt rollback UI nếu cần.
    // Gọi `dashboardApi.saveConfig(config)`: trong `api.ts`, hàm này ghi ngay `config` vào `localStorage` theo khóa `upj_dashboard_config_${userId}:${systemId || 'ALL'}` rồi gửi HTTP `PUT /api/v1/dashboard/config`:
    const saved = await dashboardApi.saveConfig(config);
    // Chỉ cập nhật `config` chính thức từ server và tắt `isSaving` nếu trong lúc chờ mạng không có thao tác sửa, đổi nhà hoặc `reset` nào mới hơn xen vào (`version === configVersion`):
    if (version === configVersion) {
      useDashboardStore.setState({ config: saved, isSaving: false }); // Ghi nhận bản `saved` (đã có `id` và `updatedAt` từ PostgreSQL) và giải phóng cờ `isSaving`.
    }
  } catch { // Nhánh bắt ngoại lệ bất ngờ khi lưu cấu hình thất bại hoàn toàn để hoàn tác lại giao diện trước đó.
    // Nếu `saveConfig` ném ngoại lệ không mong muốn (lưu ý `api.ts` đã fallback cục bộ khi lỗi HTTP, nhánh `catch` này bắt các lỗi ngoại lệ bất ngờ khác) và chưa có phiên bản mới hơn:
    if (version === configVersion) {
      useDashboardStore.setState({ config: previousConfig, isSaving: false }); // Hoàn tác (`rollback`) state `config` về đúng bản chụp `previousConfig` ban đầu và tắt `isSaving`.
      toast.error(errorMessage); // Hiển thị thông báo lỗi nổi (toast) bằng tiếng Việt giải thích thao tác không lưu được và đã hoàn tác.
    }
  }
}
```

## 3. Khởi tạo Store: `loadDashboard`, `setSelectedSystem` & các Action UI

Phần đầu bên trong `create<DashboardState>((set, get) => ({ ... }))` thiết lập giá trị mặc định cho 9 trường state, cài đặt hàm `loadDashboard` tối ưu lưu lượng polling theo mô hình Stale-While-Revalidate (SWR) cùng 3 chốt chặn race condition, và cung cấp các action chuyển hệ thống hoặc bật/tắt tùy chọn hiển thị UI.

```ts
// ====================================================================================================
// KHỞI TẠO ZUSTAND STORE `useDashboardStore`
// ====================================================================================================
export const useDashboardStore = create<DashboardState>((set, get) => ({ // Khởi tạo và export hook `useDashboardStore` nhận `set` (cập nhật state) và `get` (đọc state hiện hành).
  stats: null, // Khởi tạo dữ liệu thống kê tổng quan là `null` trước khi gọi lần đầu tới `/api/v1/dashboard/stats` (dùng để quyết định hiện skeleton).
  config: null, // Khởi tạo cấu hình bố cục widget là `null` trước khi nạp từ `/api/v1/dashboard/config` hoặc fallback `localStorage`.
  selectedSystemId: 'ALL', // Mặc định mở chế độ Toàn cục (`'ALL'`) tổng hợp toàn bộ hệ thống IoT của người dùng trên cùng màn hình.
  groupBySpace: true, // Mặc định bật chế độ nhóm các widget ghim theo từng phòng (`Space`) để dễ quan sát thiết bị theo khu vực.
  // Khởi tạo trạng thái hiển thị mặc định cho 3 khối phụ trên trang Dashboard (tất cả đều bật `true`):
  visibleSections: { // Đối tượng chứa 3 cờ ẩn/hiện thuần giao diện cho phép người dùng thu gọn bớt các khối không cần thiết trên Dashboard.
    gatewayHealth: true, // Bật mặc định khối theo dõi tình trạng trực tuyến/mất kết nối của các ESP32 Gateway trong hệ thống.
    energyAlert: true, // Bật mặc định khối thống kê điện năng tiêu thụ hôm nay (kWh, VNĐ) và các cảnh báo sự cố liên quan.
    recentEvents: true, // Bật mặc định khối dòng thời gian hiển thị tối đa 10 sự kiện hợp nhất gần nhất (`UNION ALL`) từ Backend.
  },
  isLoading: false, // Ban đầu đặt cờ `isLoading` là `false` vì quá trình tải dữ liệu chỉ bắt đầu khi `DashboardPage` mount và gọi `loadDashboard()`.
  isSaving: false, // Ban đầu đặt cờ `isSaving` là `false` vì chưa có thao tác ghi cấu hình `PUT /api/v1/dashboard/config` nào đang chờ mạng.
  error: null, // Ban đầu đặt `error` là `null` vì chưa phát sinh bất kỳ lỗi mạng hay lỗi phản hồi API nào trong phiên làm việc.
  isCustomizeModalOpen: false, // Ban đầu đặt `isCustomizeModalOpen` là `false` để hộp thoại `CustomizeDashboardModal` luôn ở trạng thái đóng khi mới vào trang.

  // ==================================================================================================
  // ACTION `loadDashboard(systemId, options)`: Tải song song `/stats` & `/config` với 3 lớp bảo vệ & tối ưu polling
  // Móc nối: Khi gọi `dashboardApi.getConfig(targetSystem)`, `api.ts` đọc `cachedAtStart = localStorage.getItem(key)` với `key = upj_dashboard_config_${userId}:${systemId || 'ALL'}`
  // và chỉ cập nhật `localStorage` nếu `localStorage.getItem(key) === cachedAtStart`, ngăn phản hồi GET cũ ghi đè cache mới vừa được `saveConfig` lưu.
  // ==================================================================================================
  loadDashboard: async (systemId, options) => {
    const { selectedSystemId, stats: currentStats, config: currentConfig, isSaving } = get(); // Đọc ảnh chụp các state liên quan tại thời điểm bắt đầu gọi `loadDashboard`.
    const targetSystem = systemId ?? selectedSystemId; // Nếu không truyền `systemId` tường minh (như khi polling 5 giây), lấy `selectedSystemId` đang chọn trong store.
    const isSilent = options?.silent ?? false; // Xác định chế độ chạy ngầm (`silent: true` dùng cho auto-polling 5 giây để không làm nháy spinner).
    // Kiểm tra 2 điều kiện dừng sớm trước khi phát sinh request mạng:
    // (1) `targetSystem !== selectedSystemId`: người dùng đã chuyển sang nhà khác trước khi hàm kịp chạy -> hủy ngay;
    // (2) `isSilent && pendingDashboardRequest !== null`: đây là lượt polling ngầm nhưng vẫn còn request cũ đang bay -> nhường đường tránh dồn nghẽn.
    if (targetSystem !== selectedSystemId || (isSilent && pendingDashboardRequest !== null)) {
      return; // Thoát sớm, không tăng `dashboardRequestId` và không gọi API thừa.
    }

    const requestId = ++dashboardRequestId; // Cấp định danh tuần tự mới cho lượt tải hiện tại (Chốt chặn 1).
    pendingDashboardRequest = requestId; // Đánh dấu khóa đang có request bay trên mạng bằng chính `requestId` này (Chốt chặn 2).
    const version = configVersion; // Chụp lại giá trị `configVersion` tại thời điểm bắt đầu gọi API để đối chiếu sau khi mạng trả về (Chốt chặn 3).
    // Tối ưu hóa băng thông polling: chỉ gọi `GET /config` khi KHÔNG đang lưu (`!isSaving`) VÀ (đây là lần tải chủ động `!isSilent` HOẶC store chưa có `config` lần nào `currentConfig === null`).
    // Nhờ quy tắc này, các nhịp polling ngầm 5 giây chỉ gọi `/dashboard/stats` (trừ khi `config` vẫn null), giảm đáng kể truy vấn bảng `dashboard_configs`.
    const loadConfig = !isSaving && (!isSilent || currentConfig === null);

    // Áp dụng mô hình Stale-While-Revalidate (SWR): chỉ bật `isLoading = true` khi tải chủ động (`!isSilent`) và màn hình chưa có dữ liệu `stats` nào (`!currentStats`).
    if (!isSilent && !currentStats) {
      set({ isLoading: true, error: null }); // Hiện skeleton loading lần đầu và xóa thông báo lỗi cũ (nếu có).
    }

    try { // Bọc `Promise.all` gọi `/stats` và `/config` trong `try/catch/finally` để bảo đảm luôn dọn khóa `pendingDashboardRequest` dù thành công hay lỗi.
      // Chạy song song `getStats` và (nếu `loadConfig` bật) `getConfig` bằng `Promise.all` để rút ngắn tổng thời gian chờ xuống bằng request chậm nhất:
      const [stats, config] = await Promise.all([
        dashboardApi.getStats(targetSystem), // Luôn tải số liệu `/api/v1/dashboard/stats` mới nhất cho `targetSystem` (`'ALL'` bỏ query param `systemId`).
        loadConfig ? dashboardApi.getConfig(targetSystem) : undefined, // Khi `loadConfig` là `true`, gọi `getConfig` (có cơ chế `cachedAtStart` và fallback `localStorage` cô lập theo `userId:systemId` trong `api.ts`).
      ]);

      // CHỐT CHẶN 1: Nếu trong lúc chờ `Promise.all` đã có `loadDashboard` mới hơn hoặc `reset()` chạy, bỏ qua hoàn toàn kết quả lỗi thời này:
      if (requestId !== dashboardRequestId) return;

      // Ghi kết quả hợp lệ vào Zustand Store:
      set({
        stats, // Cập nhật bộ 10 chỉ số KPI và danh sách `recentEvents` mới nhất vừa nhận từ `/api/v1/dashboard/stats`.
        // CHỐT CHẶN 3: Chỉ ghi đè `config` nếu `getConfig` thực sự được gọi (`config` tồn tại) VÀ `configVersion` chưa bị tăng bởi thao tác ghim/sắp xếp/chuyển nhà chen ngang:
        ...(config && version === configVersion ? { config } : {}),
        isLoading: false, // Tắt cờ tải khung xương toàn trang (`isLoading = false`) sau khi đã có dữ liệu hiển thị cho người dùng.
        error: null, // Xóa sạch thông báo lỗi trước đó (nếu có) sau khi chu kỳ tải dữ liệu Dashboard hoàn tất thành công.
      });
    } catch (err: unknown) { // Bắt mọi lỗi bất đồng bộ phát sinh từ `getStats` hoặc `getConfig` để chuyển sang trạng thái lỗi có kiểm soát.
      // CHỐT CHẶN 1 (nhánh lỗi): Nếu request lỗi này thuộc về nhà cũ hoặc phiên trước (`requestId !== dashboardRequestId`), bỏ qua để không làm nháy banner lỗi oan:
      if (requestId !== dashboardRequestId) return;
      // Ghi nhận lỗi của lượt tải hiện hành và tắt `isLoading` để UI hiển thị trạng thái lỗi kèm nút thử lại:
      set({
        isLoading: false, // Kết thúc trạng thái đang tải dù gặp lỗi để giao diện chuyển sang hiển thị thẻ báo lỗi thay vì quay vô hạn.
        error: err instanceof Error ? err.message : 'Không thể tải dữ liệu dashboard', // Trích xuất `err.message` chuẩn hóa hoặc dùng thông báo tiếng Việt mặc định.
      });
    } finally { // Khối `finally` luôn chạy sau khi `try` hoặc `catch` kết thúc (kể cả khi `return` sớm vì race guard) để tránh treo khóa polling vĩnh viễn.
      // CHỐT CHẶN 2 (giải phóng khóa): Chỉ xóa `pendingDashboardRequest` về `null` nếu chính request này vẫn đang giữ khóa, tránh mở nhầm khóa của request mới hơn:
      if (pendingDashboardRequest === requestId) pendingDashboardRequest = null;
    }
  },

  // Chuyển đổi ngôi nhà/hệ thống đang theo dõi trên Dashboard (`'ALL'` hoặc UUID một `System`):
  setSelectedSystem: (systemId: string) => {
    // Chỉ xóa state cũ và tăng `configVersion` khi người dùng thực sự chọn sang một `systemId` khác với `selectedSystemId` hiện tại:
    if (systemId !== get().selectedSystemId) {
      configVersion++; // Tăng `configVersion` để vô hiệu hóa mọi phản hồi `GET /config` hoặc `PUT /config` của ngôi nhà cũ đang trên đường về.
      set({ selectedSystemId: systemId, stats: null, config: null, isSaving: false }); // Cập nhật `selectedSystemId` mới, xóa trắng `stats`/`config` nhà cũ để bật skeleton và reset `isSaving`.
    }
    get().loadDashboard(systemId); // Kích hoạt ngay một lượt tải chủ động (`silent: false`) cho `systemId` vừa chọn.
  },

  // Cập nhật trạng thái đóng/mở hộp thoại Tùy biến Dashboard (`CustomizeDashboardModal`):
  setCustomizeModalOpen: (open: boolean) => {
    set({ isCustomizeModalOpen: open }); // Ghi trực tiếp giá trị boolean `open` vào state `isCustomizeModalOpen`.
  },

  // Bật/tắt chế độ gom nhóm widget ghim theo từng phòng (`Space`):
  setGroupBySpace: (group: boolean) => {
    set({ groupBySpace: group }); // Ghi giá trị boolean `group` vào state `groupBySpace` để lưới widget tự sắp nhóm lại ngay lập tức.
  },

  // Đảo trạng thái ẩn/hiện của một khối giao diện cụ thể (`gatewayHealth`, `energyAlert`, hoặc `recentEvents`):
  toggleSection: (section: keyof DashboardVisibleSections) => {
    // Dùng callback `set((state) => ...)` để bảo đảm đọc chính xác `state.visibleSections` mới nhất khi người dùng bấm liên tiếp nhiều công tắc:
    set((state) => ({
      visibleSections: { // Tạo đối tượng `visibleSections` mới bất biến để React/Zustand nhận biết sự thay đổi tham chiếu và re-render đúng khối UI tương ứng.
        ...state.visibleSections, // Sao chép giữ nguyên trạng thái ẩn/hiện của hai khối còn lại.
        [section]: !state.visibleSections[section], // Đảo ngược giá trị boolean tại khóa động `section`.
      },
    }));
  },
```

## 4. Các Action Ghim / Bỏ ghim / Sắp xếp Widget, `reset` & Dọn phiên Auth

Nửa cuối của `useDashboardStore` cài đặt đầy đủ các thao tác biến đổi mảng `widgets`:
- `pinDevice` & `pinMultipleDevices`: ghim đơn lẻ hoặc hàng loạt thiết bị (chống trùng bằng `some` / `Set`), tự gắn ID tiền tố `w-${device.id}`, suy diễn `widgetType` chi tiết qua `resolveWidgetType`, rồi lưu ngay qua `persistConfig`.
- `unpinWidget` & `unpinMultipleDevices`: lọc bỏ widget đơn lẻ theo `widgetId` hoặc hàng loạt theo `deviceIds` rồi lưu ngay qua `persistConfig`.
- `reorderWidgets` & `saveCurrentConfig`: cho phép kéo-thả/sắp xếp lại thứ tự trong RAM (tăng `configVersion` để polling không ghi đè mất thứ tự vừa kéo) trước khi người dùng bấm Lưu gọi `saveCurrentConfig`.
- `reset` & `registerAuthCleanup`: đặt lại toàn bộ 9 state và 3 chốt chặn race condition khi đăng xuất, kết hợp với việc `api.ts` cô lập `localStorage` theo khóa `upj_dashboard_config_${userId}:${systemId || 'ALL'}` để tài khoản đăng nhập kế tiếp không bao giờ nhìn thấy dữ liệu hay bố cục của tài khoản trước.

```ts
  // ==================================================================================================
  // NHÓM ACTION CHỈNH SỬA WIDGET GHIM (GỌI `persistConfig` CHO OPTIMISTIC UI + LƯU DB + CACHE)
  // ==================================================================================================

  // Ghim thêm 1 thiết bị mới vào lưới Dashboard hiện tại và lưu ngay xuống Backend:
  pinDevice: async (device: Device) => {
    const currentConfig = get().config; // Đọc cấu hình Dashboard hiện hành từ store (có thể đang là `null` nếu chưa tải xong).
    const currentWidgets = currentConfig?.widgets ? [...currentConfig.widgets] : []; // Tạo bản sao nông mảng `widgets` hiện tại (hoặc mảng rỗng `[]`) để không làm biến đổi (mutate) state gốc.

    // Kiểm tra trùng lặp: nếu `device.id` đã có mặt trong danh sách widget hiện hành thì bỏ qua để tránh tạo hai thẻ điều khiển cho cùng một thiết bị:
    if (currentWidgets.some((w) => w.deviceId === device.id)) {
      return; // Thoát sớm ngay lập tức, không gọi `persistConfig` để tránh gửi request `PUT /config` dư thừa lên Backend.
    }

    // Dựng đối tượng `DashboardWidget` mới với ID tiền tố `w-` (phân biệt với `widget-` tự sinh ở Backend) và `widgetType` chi tiết từ `resolveWidgetType`:
    const newWidget: DashboardWidget = {
      id: `w-${device.id}`, // Tạo định danh duy nhất có tiền tố `w-` gắn với `device.id` để UI và Backend nhận diện thẻ ghim thủ công.
      widgetType: resolveWidgetType(device), // Phân loại chi tiết (`ACTUATOR_SWITCH`, `ACTUATOR_BUZZER`, `SENSOR_CLIMATE`, `SENSOR_GAS`...) dựa trên `device.template.driver`.
      deviceId: device.id, // Khóa liên kết tới thiết bị thực tế để thẻ widget hiển thị telemetry và gửi lệnh điều khiển.
      title: device.name, // Lấy tên thiết bị hiện tại làm tiêu đề ban đầu hiển thị trên thẻ widget.
      orderIndex: currentWidgets.length, // Đặt vị trí sắp xếp ở cuối danh sách hiện tại (chỉ số bắt đầu từ `0`) để không làm xáo trộn vị trí các thẻ cũ.
      colSpan: 1, // Mặc định mỗi thẻ widget mới ghim chiếm 1 cột trên lưới hiển thị Dashboard (`colSpan = 1`).
      settings: {}, // Khởi tạo đối tượng cấu hình mở rộng rỗng `{}` khớp cấu trúc JSONB của Backend.
    };

    const updatedWidgets = [...currentWidgets, newWidget]; // Tạo mảng `widgets` mới bất biến gồm toàn bộ các thẻ cũ nối thêm `newWidget` vừa tạo ở cuối.
    // Đóng gói `DashboardConfig` mới chuẩn bị lưu (lưu ý quy đổi `'ALL'` -> `undefined` để Backend lưu vào bản ghi Global `system_id IS NULL`):
    const newConfig: DashboardConfig = {
      layoutName: currentConfig?.layoutName || 'Default Dashboard', // Giữ tên bố cục hiện tại, hoặc dùng `"Default Dashboard"` nếu chưa có cấu hình trước đó.
      systemId: get().selectedSystemId !== 'ALL' ? get().selectedSystemId : undefined, // Truyền UUID nhà nếu đang xem 1 nhà cụ thể, hoặc `undefined` nếu đang xem Toàn cục `'ALL'`.
      widgets: updatedWidgets, // Gán danh sách `widgets` đã bổ sung `newWidget` vào đối tượng cấu hình mới chuẩn bị gửi xuống Backend.
    };

    await persistConfig(newConfig, 'Không thể lưu cấu hình ghim thiết bị. Đã hoàn tác thay đổi.'); // Gọi `persistConfig` để cập nhật Optimistic UI, lưu `localStorage` + `PUT /config`, và rollback kèm toast nếu lỗi.
  },

  // Bỏ ghim 1 thẻ widget khỏi Dashboard theo `widgetId` và lưu cấu hình mới xuống Backend:
  unpinWidget: async (widgetId: string) => {
    const currentConfig = get().config; // Đọc cấu hình Dashboard hiện tại đang lưu trong store (trả về `DashboardConfig | null`).
    if (!currentConfig) return; // Thoát an toàn nếu `config` chưa được nạp (`null`) để tránh lỗi truy cập `currentConfig.widgets`.

    const updatedWidgets = currentConfig.widgets.filter((w) => w.id !== widgetId); // Lọc giữ lại toàn bộ các thẻ có `id` khác với `widgetId` cần bỏ ghim khỏi Dashboard.
    // Tạo bản sao cấu hình mới giữ nguyên `systemId`, `layoutName` và thay mảng `widgets` vừa lọc:
    const newConfig: DashboardConfig = {
      ...currentConfig, // Kế thừa toàn bộ siêu dữ liệu (`id`, `userId`, `systemId`, `layoutName`, `updatedAt`) từ `currentConfig`.
      widgets: updatedWidgets, // Thay mảng `widgets` cũ bằng danh sách mới sau khi đã loại bỏ thẻ có mã `widgetId`.
    };

    await persistConfig(newConfig, 'Không thể bỏ ghim thiết bị. Đã hoàn tác thay đổi.'); // Cập nhật Optimistic UI ngay lập tức, đồng bộ DB + localStorage và tự hoàn tác nếu gặp sự cố.
  },

  // Ghim hàng loạt nhiều thiết bị cùng lúc (dùng cho nút "Ghim cả phòng" hoặc "Ghim tất cả" trong Modal Tùy biến):
  pinMultipleDevices: async (devicesToPin: Device[]) => {
    const currentConfig = get().config; // Đọc cấu hình bố cục hiện hành từ Zustand store để làm nền bổ sung thêm widget mới.
    const currentWidgets = currentConfig?.widgets ? [...currentConfig.widgets] : []; // Tạo bản sao nông mảng `widgets` hiện tại (hoặc mảng rỗng nếu chưa có `config`) tránh mutate state gốc.
    const existingIds = new Set(currentWidgets.map((w) => w.deviceId)); // Đưa các `deviceId` đã ghim vào `Set` để kiểm tra trùng lặp trong O(1) thay vì O(n) mỗi vòng lặp.

    const addedWidgets: DashboardWidget[] = []; // Mảng tạm chứa các widget thực sự được tạo mới trong đợt ghim hàng loạt này.
    // Duyệt tuần tự từng thiết bị trong danh sách `devicesToPin` được người dùng chọn để ghim hàng loạt:
    for (const dev of devicesToPin) {
      // Chỉ khởi tạo thẻ widget mới nếu `dev.id` chưa có mặt trong tập `existingIds` các thiết bị đã ghim:
      if (!existingIds.has(dev.id)) {
        existingIds.add(dev.id); // Bổ sung ngay `dev.id` vào `Set` để ngăn ghim trùng nếu mảng đầu vào `devicesToPin` vô tình chứa phần tử lặp.
        // Khởi tạo `DashboardWidget` mới cho thiết bị `dev` và đẩy vào mảng tạm `addedWidgets`:
        addedWidgets.push({
          id: `w-${dev.id}`, // Sinh ID tiền tố `w-` gắn với `dev.id` để phân biệt thẻ được ghim thủ công với thẻ mặc định từ Backend.
          widgetType: resolveWidgetType(dev), // Suy diễn chính xác loại thẻ widget theo `dev.template.type` và `dev.template.driver`.
          deviceId: dev.id, // Liên kết khóa `deviceId` của thẻ widget tới `UUID` của thiết bị `dev` để đọc telemetry và gửi lệnh điều khiển.
          title: dev.name, // Lấy tên thiết bị hiện tại làm tiêu đề mặc định hiển thị trên đầu thẻ widget.
          orderIndex: currentWidgets.length + addedWidgets.length, // Đánh số thứ tự liên tiếp nối ngay sau phần tử cuối của `currentWidgets`.
          colSpan: 1, // Mặc định mỗi thẻ widget mới ghim chiếm 1 cột trên lưới hiển thị Dashboard.
          settings: {}, // Khởi tạo đối tượng cấu hình bổ sung rỗng `{}` khớp với kiểu `JSONB` bên Backend.
        });
      }
    }

    if (addedWidgets.length === 0) return; // Nếu toàn bộ `devicesToPin` đều đã được ghim từ trước thì thoát sớm, tiết kiệm 1 lượt `PUT /dashboard/config`.

    const updatedWidgets = [...currentWidgets, ...addedWidgets]; // Nối danh sách các widget vừa được tạo mới vào cuối mảng `currentWidgets` hiện có.
    // Đóng gói đối tượng `DashboardConfig` tổng hợp chuẩn bị gửi đồng bộ xuống Backend thông qua `persistConfig`:
    const newConfig: DashboardConfig = {
      layoutName: currentConfig?.layoutName || 'Default Dashboard', // Giữ nguyên tên bố cục hiện tại hoặc rơi về mặc định `"Default Dashboard"` nếu chưa có.
      systemId: get().selectedSystemId !== 'ALL' ? get().selectedSystemId : undefined, // Ánh xạ `'ALL'` thành `undefined` để Backend lưu đúng bản ghi Toàn cục (`system_id IS NULL`).
      widgets: updatedWidgets, // Gán danh sách `widgets` tổng hợp mới gồm cả thẻ cũ và các thẻ vừa ghim hàng loạt.
    };

    await persistConfig(newConfig, 'Không thể ghim hàng loạt thiết bị. Đã hoàn tác thay đổi.'); // Lưu đồng bộ toàn bộ thay đổi chỉ trong 1 API call duy nhất kèm Optimistic UI & rollback.
  },

  // Bỏ ghim hàng loạt nhiều thiết bị theo danh sách `deviceIds` trong một lần lưu duy nhất:
  unpinMultipleDevices: async (deviceIds: string[]) => {
    const currentConfig = get().config; // Đọc cấu hình Dashboard hiện tại đang giữ trong Zustand store.
    if (!currentConfig) return; // Thoát sớm ngay nếu `config` chưa được nạp (`null`) để tránh truy cập thuộc tính trên null.

    const removeSet = new Set(deviceIds); // Chuyển danh sách `deviceIds` cần xóa sang `Set` để tra cứu trong O(1).
    // Giữ lại các widget không gắn `deviceId` hoặc có `deviceId` không nằm trong tập cần xóa `removeSet`:
    const updatedWidgets = currentConfig.widgets.filter(
      (w) => !w.deviceId || !removeSet.has(w.deviceId) // Điều kiện lọc giữ lại widget an toàn ngay cả khi có widget tùy biến không gắn `deviceId`.
    );
    // Đóng gói đối tượng `DashboardConfig` mới với mảng `widgets` đã loại bỏ các thiết bị cần xóa:
    const newConfig: DashboardConfig = {
      ...currentConfig, // Giữ nguyên `id`, `userId`, `systemId`, `layoutName` của cấu hình hiện hành.
      widgets: updatedWidgets, // Gán danh sách `widgets` còn lại sau khi bỏ ghim hàng loạt theo `removeSet`.
    };

    await persistConfig(newConfig, 'Không thể bỏ ghim thiết bị. Đã hoàn tác thay đổi.'); // Lưu ngay xuống Backend + localStorage theo cơ chế Optimistic UI và tự hoàn tác nếu thất bại.
  },

  // Cập nhật thứ tự mảng `widgets` cục bộ trong RAM khi người dùng kéo-thả/đổi chỗ trong Modal (chưa gửi API ngay):
  reorderWidgets: (widgets: DashboardWidget[]) => {
    const currentConfig = get().config; // Đọc cấu hình bố cục hiện hành đang lưu trong Zustand store.
    if (!currentConfig) return; // Bỏ qua thao tác sắp xếp nếu `config` chưa được tải (`null`).
    configVersion++; // Tăng `configVersion` để ngăn các lượt `GET /config` đang bay trên mạng ghi đè làm mất thứ tự người dùng vừa sắp xếp trong RAM.
    // Cập nhật mảng `widgets` đã sắp xếp vào store và đảm bảo cờ `isSaving` ở trạng thái `false`:
    set({
      // Thay thế trường `widgets` trong `config` bằng mảng mới có thứ tự vừa được kéo-thả trên Modal:
      config: {
        ...currentConfig, // Giữ nguyên toàn bộ siêu dữ liệu và thuộc tính khác của `currentConfig`.
        widgets, // Ghi nhận danh sách `widgets` mới với thứ tự (`orderIndex`) đã cập nhật trên UI.
      },
      isSaving: false, // Đặt `isSaving: false` vì đây chỉ là chỉnh sửa nháp cục bộ trước khi người dùng nhấn nút "Lưu bố cục".
    });
  },

  // Lưu toàn bộ cấu hình `config` hiện đang giữ trong store (ví dụ sau khi gọi `reorderWidgets`) xuống Backend B14:
  saveCurrentConfig: async () => {
    const currentConfig = get().config; // Đọc bản `config` hiện tại đang lưu trong Zustand store.
    if (!currentConfig) return; // Không thực hiện gọi API lưu nếu `config` đang là `null`.

    // Gọi `persistConfig` với payload chuẩn hóa gửi lên `PUT /api/v1/dashboard/config`:
    await persistConfig(
      {
        systemId: get().selectedSystemId !== 'ALL' ? get().selectedSystemId : undefined, // Chuyển `'ALL'` thành `undefined` để Backend khớp đúng bản ghi Global (`system_id IS NULL`).
        layoutName: currentConfig.layoutName, // Gửi kèm `layoutName` hiện hành của bố cục để bảo toàn tên người dùng đã đặt.
        widgets: currentConfig.widgets, // Gửi toàn bộ mảng `widgets` đã sắp xếp hoặc chỉnh sửa trong store xuống cột JSONB.
      },
      'Không thể lưu cấu hình bố cục Dashboard.', // Chuỗi thông báo lỗi hiển thị trên toast nếu quá trình lưu cấu hình xuống Backend gặp sự cố.
    );
  },

  // Đặt lại toàn bộ trạng thái Store và 3 biến chốt chặn race condition về mặc định sạch ban đầu khi đăng xuất:
  reset: () => {
    dashboardRequestId++; // Tăng `dashboardRequestId` để vô hiệu hóa mọi `loadDashboard` của phiên đăng nhập cũ còn đang chờ mạng.
    pendingDashboardRequest = null; // Giải phóng khóa `pendingDashboardRequest` để phiên đăng nhập mới có thể polling ngay lập tức.
    configVersion++; // Tăng `configVersion` để vô hiệu hóa mọi `GET /config` hay `PUT /config` của tài khoản cũ đang bay.
    // Đặt lại toàn bộ 9 trường dữ liệu của `DashboardState` về đúng trạng thái khởi tạo ban đầu:
    set({
      stats: null, // Xóa sạch số liệu KPI và sự kiện của tài khoản cũ để tránh hiển thị nhầm sang phiên kế tiếp.
      config: null, // Xóa sạch danh sách widget của tài khoản cũ (tránh lộ sang tài khoản mới; `localStorage` cũng đã được `api.ts` cô lập riêng theo `userId:systemId`).
      selectedSystemId: 'ALL', // Đưa bộ lọc hệ thống đang chọn về giá trị mặc định Toàn cục `'ALL'`.
      groupBySpace: true, // Khôi phục tùy chọn hiển thị gom nhóm các thẻ widget theo từng phòng về mặc định `true`.
      // Khôi phục trạng thái hiển thị cả 3 khối thông tin phụ trên trang Dashboard về mặc định `true`:
      visibleSections: { // Đặt lại toàn bộ 3 cờ ẩn/hiện khối giao diện về trạng thái hiển thị mặc định (`true`) cho phiên đăng nhập mới:
        gatewayHealth: true, // Bật lại khối theo dõi sức khỏe kết nối của các ESP32 Gateway về mặc định `true`.
        energyAlert: true, // Bật lại khối thống kê điện năng tiêu thụ hôm nay và cảnh báo sự cố về mặc định `true`.
        recentEvents: true, // Bật lại khối danh sách 10 sự kiện hoạt động gần đây về mặc định `true`.
      },
      isLoading: false, // Đặt lại cờ `isLoading` về `false` để màn hình phiên đăng nhập mới không bị kẹt ở trạng thái loading.
      isSaving: false, // Đặt lại cờ `isSaving` về `false` để không chặn lượt `GET /config` đầu tiên của tài khoản kế tiếp.
      error: null, // Xóa sạch thông báo lỗi của tài khoản cũ để không hiển thị nhầm banner lỗi ở phiên đăng nhập mới.
      isCustomizeModalOpen: false, // Đảm bảo hộp thoại `CustomizeDashboardModal` luôn được đóng lại sạch sẽ khi đổi phiên đăng nhập.
    });
  },
}));

// Đăng ký callback dọn dẹp vào `authStore`: mỗi khi người dùng đăng xuất hoặc token hết hạn bị buộc logout,
// `authStore` tự động gọi `useDashboardStore.getState().reset()` để xóa sạch state và vô hiệu hóa mọi request/polling đang bay của phiên cũ.
registerAuthCleanup(() => {
  useDashboardStore.getState().reset(); // Gọi hành động `reset()` trực tiếp từ store ngoài React component thông qua `getState()`.
});
```
