# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `store.ts` (Zustand Energy Store)

`frontend/src/features/energy/store.ts` là trung tâm quản lý toàn bộ trạng thái dùng chung cho tính năng Thống kê & Năng lượng (`F06`) tại trang `/energy` (`EnergyPage.tsx`, `EnergyHeader.tsx`, `EnergyStatsCards.tsx`, `EnergyUsageChart.tsx`, `DeviceUsageTable.tsx`). Store này kết nối trực tiếp với `api.ts` (gọi song song 3 endpoint `/summary`, `/devices`, `/daily` qua `Promise.all`), vận hành cơ chế **SWR (Stale-While-Revalidate)** kết hợp bộ đếm phiên bản `energyRequestId` để loại bỏ hoàn toàn race condition (thay cho `AbortController` ở tầng HTTP), chạy đồng hồ **tick từng giây tại chỗ (`tickLiveRuntime`)** trên RAM trình duyệt, và đăng ký callback dọn dẹp vào `authStore.ts` qua `registerAuthCleanup` khi người dùng đăng xuất hoặc hết phiên.

---

## 1. Imports, Helper tính ngày địa phương (`formatYMD`, `computeDates`) & Khai báo `EnergyState`

```ts
/**
 * Zustand Store cho Feature Energy (F06).
 * Quản lý trạng thái phân tích mức sử dụng thiết bị & năng lượng ước tính.
 */

// ============================================================================
// CỤM IMPORT: Thư viện Zustand, Hợp đồng kiểu `types.ts`, Tầng API B11, Tiện ích định dạng, Auth Cleanup & Toast
// Móc nối: Tạo thành trục dữ liệu hoàn chỉnh từ `api.ts` (HTTP) -> `store.ts` (State/SWR/Live Ticker) -> các Component trang `/energy`.
// ============================================================================
import { create } from 'zustand'; // Nhập hàm `create` từ thư viện Zustand để khởi tạo React store nhẹ dựa trên closure `(set, get)`, cho phép component subscribe chọn lọc từng field mà không cần bọc Context Provider.
import type { // Sử dụng `import type` (chỉ tồn tại lúc kiểm tra kiểu TypeScript, bị xóa sạch khi build JS) để nhập các kiểu dữ liệu của Feature Energy từ `./types`.
  EnergySummary, // DTO 14 trường (`total_runtime_seconds`, `formatted_runtime`, `total_kwh`, `estimated_cost`, `electricity_price_per_kwh`...) dùng để hiển thị 4 thẻ KPI tổng quan trong `EnergyStatsCards`.
  DeviceUsage, // DTO 17 trường cho từng dòng thiết bị (`effective_watts`, `is_currently_on`, `current_on_duration_seconds`, `max_on_minutes`, `is_over_runtime_alert`...) dùng cho bảng xếp hạng và bộ đếm `tickLiveRuntime`.
  DailyUsagePoint, // Cấu trúc 1 điểm dữ liệu theo ngày (`date`, `runtime_seconds`, `auto_runtime_seconds`, `manual_runtime_seconds`, `total_kwh`, `estimated_cost`) dùng để vẽ biểu đồ đường/vùng SVG.
  DateRangePreset, // Kiểu hợp (union type) `'7D' | '14D' | '30D' | 'THIS_MONTH' | 'CUSTOM'` đại diện cho 5 nút chọn nhanh khoảng ngày trên `EnergyHeader`.
  ChartMetric, // Kiểu hợp `'runtime' | 'kwh' | 'cost'` xác định trục tung của biểu đồ `EnergyUsageChart` đang vẽ theo thời gian chạy, điện năng kWh hay tiền điện VNĐ.
  ActiveTab, // Kiểu hợp `'analytics' | 'devices' | 'logs'` điều khiển tab đang mở trên `EnergyPage` (phân tích tổng quan hoặc nhật ký kiểm toán).
} from './types';
import { getEnergySummary, getDeviceUsages, getDailyUsages, recalculateEnergy } from './api'; // Nhập 4 hàm gọi API B11 từ `./api`: 3 hàm GET đọc thống kê (`/summary`, `/devices`, `/daily`) và 1 hàm POST ép tính toán lại `/recalculate`.
import { formatRuntimeSeconds } from './utils/energyUtils'; // Nhập hàm `formatRuntimeSeconds` để định dạng lại chuỗi `"Xh YYm ZZs"` ngay trên client khi `tickLiveRuntime` cộng thêm 1 giây, khớp 1-1 với `EnergyMetricSupport.formatRuntime` ở Java.
import { registerAuthCleanup } from '../../store/authStore'; // Nhập `registerAuthCleanup` từ `authStore` để đăng ký hàm `reset()` chạy tự động khi người dùng đăng xuất hoặc bị thu hồi token (401/403), tránh lộ số liệu của tài khoản trước.
import { toast } from '../../components/ui/Toast'; // Nhập đối tượng `toast` dùng chung toàn app để bật thông báo thành công/thất bại nổi trên màn hình sau khi gọi `triggerRecalculate`.

// ============================================================================
// CỤM HELPER XỬ LÝ NGÀY ĐỊA PHƯƠNG (`formatYMD`, `computeDates`) — CHUẨN HÓA `yyyy-MM-dd` CHO API B11
// Tại sao không dùng `d.toISOString().slice(0, 10)`: `toISOString()` chuyển thời gian về UTC+0, nên ở Việt Nam (UTC+7)
// trong khung 00:00..06:59 sáng sẽ bị lùi nhầm sang ngày hôm qua! Vì vậy bắt buộc đọc `getFullYear/getMonth/getDate` cục bộ.
// ============================================================================
function formatYMD(d: Date): string { // Khai báo hàm nội bộ chuyển đối tượng `Date` thành chuỗi ngày thuần `yyyy-MM-dd` theo múi giờ cục bộ của trình duyệt.
  const year = d.getFullYear(); // Lấy năm 4 chữ số theo giờ địa phương (ví dụ `2026`), tránh lệch năm vào sáng mùng 1 Tết dương lịch nếu dùng `getUTCFullYear()`.
  const month = String(d.getMonth() + 1).padStart(2, '0'); // `Date.prototype.getMonth()` đếm tháng từ `0..11` nên bắt buộc `+ 1`, sau đó ép chuỗi và dùng `padStart(2, '0')` để đệm số `0` (ví dụ `4` -> `'04'`).
  const day = String(d.getDate()).padStart(2, '0'); // Lấy ngày trong tháng (`1..31`) theo giờ cục bộ và đệm `0` phía trước thành 2 chữ số (ví dụ `9` -> `'09'`).
  return `${year}-${month}-${day}`; // Ghép thành định dạng chuẩn ISO Date `yyyy-MM-dd`, khớp hoàn toàn với `@DateTimeFormat(iso = DateTimeFormat.ISO.DATE)` ở `EnergyController` phía Backend.
}

// Hàm công khai tính cặp ngày `{ from, to }` cho từng preset lọc nhanh trên giao diện `EnergyHeader` (và được export để tái sử dụng hoặc unit test):
export function computeDates(preset: DateRangePreset): { from: string; to: string } {
  const now = new Date(); // Lấy mốc thời gian hiện tại theo đồng hồ cục bộ của trình duyệt tại thời điểm người dùng chọn hoặc reset bộ lọc.
  const to = formatYMD(now); // Mọi preset mặc định đều lấy ngày kết thúc `to` là ngày hôm nay theo giờ địa phương.

  // Nhánh `'7D'` (7 ngày gần nhất tính cả hôm nay): chỉ lùi về trước 6 ngày để tổng số ngày bao phủ `[today - 6, today]` bằng đúng 7 ngày:
  if (preset === '7D') {
    const d = new Date(); // Tạo một bản sao `Date` mới cho mốc `from` để không làm biến đổi (mutate) biến `now`.
    d.setDate(d.getDate() - 6); // Lùi lại 6 ngày lịch (JS tự xử lý việc lùi sang tháng trước hoặc năm trước nếu qua đầu tháng).
    return { from: formatYMD(d), to }; // Trả về cặp `{ from, to }` đã định dạng chuẩn `yyyy-MM-dd` để truyền trực tiếp vào API cho bộ lọc 7 ngày.
  }
  // Nhánh `'14D'` (14 ngày gần nhất tính cả hôm nay): lùi về trước 13 ngày để khoảng `[today - 13, today]` chứa đủ 14 ngày:
  if (preset === '14D') {
    const d = new Date(); // Khởi tạo đối tượng `Date` mới độc lập để tính mốc bắt đầu cho chu kỳ 2 tuần gần nhất mà không ảnh hưởng tới `now`.
    d.setDate(d.getDate() - 13); // Lùi đúng 13 ngày lịch so với hôm nay để khi cộng thêm ngày hôm nay sẽ bao phủ trọn vẹn 14 ngày liên tiếp.
    return { from: formatYMD(d), to }; // Trả về cặp `{ from, to }` đã chuẩn hóa `yyyy-MM-dd` cho preset lọc 14 ngày trên `EnergyHeader`.
  }
  // Nhánh `'30D'` (30 ngày gần nhất tính cả hôm nay): lùi 29 ngày để khớp 1-1 với logic mặc định `LocalDate.now().minusDays(29)` ở `EnergyServiceImpl` phía Java:
  if (preset === '30D') {
    const d = new Date(); // Khởi tạo đối tượng `Date` mới độc lập để tính mốc ngày đầu tiên của chu kỳ 30 ngày mặc định.
    d.setDate(d.getDate() - 29); // Lùi đúng 29 ngày (`29 + 1 ngày hôm nay = 30 ngày`) để số liệu Frontend và Backend khớp nhau hoàn toàn.
    return { from: formatYMD(d), to }; // Trả về cặp `{ from, to }` đã chuẩn hóa `yyyy-MM-dd` cho preset lọc 30 ngày mặc định của Store.
  }
  // Nhánh `'THIS_MONTH'` (Từ đầu tháng đến hiện tại): lấy ngày mùng 1 của tháng hiện tại làm mốc `from`:
  if (preset === 'THIS_MONTH') {
    const d = new Date(now.getFullYear(), now.getMonth(), 1); // Khởi tạo `Date` cố định vào ngày mùng `1` của năm và tháng hiện tại theo múi giờ cục bộ trình duyệt.
    return { from: formatYMD(d), to }; // Trả về cặp `{ from: 'yyyy-MM-01', to: hôm nay }` phục vụ đối chiếu tiền điện tháng đang chạy.
  }
  return { from: to, to }; // Nhánh fallback an toàn khi `preset === 'CUSTOM'` nhưng chưa truyền ngày tùy chỉnh, tạm trả về ngày hôm nay cho cả hai đầu.
}

// ============================================================================
// INTERFACE HỢP ĐỒNG STATE & ACTIONS CỦA `useEnergyStore` — MÔ TẢ TOÀN BỘ DỮ LIỆU VÀ HÀNH ĐỘNG
// Định nghĩa chặt chẽ toàn bộ dữ liệu phản ứng (reactive state) và các phương thức thao tác được phép gọi từ UI.
// ============================================================================
interface EnergyState {
  selectedSystemId: string | null; // UUID ngôi nhà (`System`) đang được chọn xem thống kê; giá trị `null` khi chưa chọn hoặc đã reset lúc logout.
  datePreset: DateRangePreset; // Preset thời gian đang được kích hoạt trên thanh công cụ (`'7D' | '14D' | '30D' | 'THIS_MONTH' | 'CUSTOM'`).
  fromDate: string; // Chuỗi ngày bắt đầu `yyyy-MM-dd` truyền trực tiếp vào query param `from` của 3 API B11.
  toDate: string; // Chuỗi ngày kết thúc `yyyy-MM-dd` truyền trực tiếp vào query param `to` của 3 API B11.
  summary: EnergySummary | null; // Dữ liệu tổng hợp cho 4 thẻ KPI (`EnergyStatsCards`); có giá trị `null` khi chưa tải xong lần đầu hoặc vừa chuyển sang nhà mới.
  deviceUsages: DeviceUsage[]; // Mảng danh sách các thiết bị tiêu thụ điện kèm xếp hạng, tổng kWh và trạng thái bật/tắt thời gian thực (`is_currently_on`).
  dailyUsages: DailyUsagePoint[]; // Chuỗi dữ liệu từng ngày dùng để vẽ biểu đồ đường/vùng SVG (`EnergyUsageChart`), sẽ được `tickLiveRuntime` cộng dồn ở điểm hôm nay.
  activeTab: ActiveTab; // Lưu tab đang hiển thị trên `EnergyPage` (`'analytics'` cho biểu đồ/bảng thiết bị hoặc `'logs'` cho nhật ký điều khiển/cảm biến).
  chartMetric: ChartMetric; // Lưu chỉ số đang được chọn vẽ trên biểu đồ (`'runtime'`, `'kwh'`, hoặc `'cost'`).
  isLoading: boolean; // Cờ bật skeleton tải trang; theo chuẩn SWR chỉ bật `true` khi lần đầu chưa có `summary` chứ không bật khi polling nền.
  isRecalculating: boolean; // Cờ trạng thái bận dành cho nút/luồng gọi `triggerRecalculate` để vô hiệu hóa thao tác trùng lặp khi Backend đang quét lại DB.
  error: string | null; // Thông báo lỗi hiển thị ở banner đỏ trên `EnergyPage` khi người dùng tải dữ liệu chủ động thất bại (`!isSilent`).

  // Cụm khai báo chữ ký (signature) của 8 Zustand Actions dùng để thay đổi state và điều phối gọi API/timer:
  setSelectedSystemId: (id: string | null) => void; // Đổi ngôi nhà đang xem; tự động xóa cache nhà cũ và kích hoạt `fetchEnergyData()` nếu `id` hợp lệ.
  setDatePreset: (preset: DateRangePreset, customFrom?: string, customTo?: string) => void; // Cập nhật bộ lọc khoảng ngày (preset nhanh hoặc `CUSTOM`) rồi gọi `fetchEnergyData()`.
  setChartMetric: (metric: ChartMetric) => void; // Chuyển đổi chỉ số hiển thị trên biểu đồ (`runtime` / `kwh` / `cost`) mà không cần gọi lại API.
  setActiveTab: (tab: ActiveTab) => void; // Chuyển đổi qua lại giữa tab Phân tích (`analytics` / `devices`) và tab Nhật ký (`logs`) trên trang `/energy` mà không làm mất cache.
  fetchEnergyData: (options?: { silent?: boolean }) => Promise<void>; // Tải song song 3 API thống kê; hỗ trợ `silent: true` cho cơ chế polling nền SWR mỗi 5 giây.
  triggerRecalculate: (date?: string, deviceId?: string) => Promise<void>; // Gọi API ép Backend tính toán lại dữ liệu điện năng từ `action_logs` rồi nạp lại store và hiện Toast.
  tickLiveRuntime: () => void; // Bộ đếm stopwatch 1 giây tại chỗ giúp số giây, kWh và tiền điện của thiết bị đang bật tăng mượt từng giây giữa các lần poll.
  reset: () => void; // Đưa toàn bộ store về trạng thái mặc định ban đầu và vô hiệu hóa mọi request đang bay khi người dùng đăng xuất.
}

// ============================================================================
// BIẾN NGOÀI REACT/STORE Ở CẤP MODULE (MODULE-SCOPE GUARDS CHỐNG RACE CONDITION)
// Móc nối: Vì nằm ngoài state của Zustand nên việc tăng `energyRequestId` hay gán `pendingEnergyRequest`
// không kích hoạt React re-render thừa, nhưng vẫn kiểm soát tuyệt đối thứ tự request trên toàn phiên.
// ============================================================================
const initialDates = computeDates('30D'); // Tính trước cặp `{ from, to }` cho mặc định 30 ngày ngay lúc file được nạp để khởi tạo `fromDate`/`toDate` đồng bộ.
let energyRequestId = 0; // Bộ đếm phiên bản tăng đơn điệu (stale request guard): mỗi lần gọi `fetchEnergyData` hoặc hủy phiên sẽ tăng biến này lên 1 để loại bỏ mọi response cũ về trễ.
let pendingEnergyRequest: number | null = null; // Lưu ID của request đang chạy dở trên mạng để ngăn cơ chế polling `silent` 5 giây gửi chồng nhiều đợt `Promise.all` lên nhau.
```

---

## 2. Khởi tạo Store, Đổi System, Đổi Preset & `fetchEnergyData` (SWR + Chống Race Condition)

```ts
// ============================================================================
// KHỞI TẠO ZUSTAND STORE `useEnergyStore` — QUẢN LÝ TOÀN BỘ VÒNG ĐỜI STATE ENERGY F06
// Tham số `(set, get)` cho phép các action đọc trạng thái mới nhất tại thời điểm thực thi qua `get()`
// và cập nhật từng phần state bất biến qua `set(...)` mà không bị lệ thuộc vào stale closure của React.
// ============================================================================
export const useEnergyStore = create<EnergyState>((set, get) => ({
  selectedSystemId: null, // Mặc định chưa chọn ngôi nhà nào cho tới khi `useEnergySystems` nạp xong danh sách nhà và đồng bộ vào store.
  datePreset: '30D', // Khởi tạo bộ lọc thời gian mặc định là `'30D'` (30 ngày gần nhất), khớp với mặc định của Backend B11.
  fromDate: initialDates.from, // Gán mốc ngày bắt đầu mặc định đã tính sẵn ở cấp module (`today - 29 ngày`) theo định dạng `yyyy-MM-dd`.
  toDate: initialDates.to, // Gán mốc ngày kết thúc mặc định là ngày hôm nay theo giờ địa phương (`yyyy-MM-dd`).
  summary: null, // Khởi tạo dữ liệu tổng quan KPI là `null` để UI nhận biết chưa có dữ liệu cache lần đầu (hiển thị skeleton khi `isLoading = true`).
  deviceUsages: [], // Khởi tạo mảng rỗng cho bảng xếp hạng thiết bị để tránh lỗi `.map`/`.filter` trước khi API trả về.
  dailyUsages: [], // Khởi tạo mảng rỗng cho biểu đồ sử dụng theo ngày trước khi có dữ liệu từ `/api/v1/energy/daily`.
  activeTab: 'analytics', // Mặc định mở tab `'analytics'` (Tổng quan & Biểu đồ) khi người dùng truy cập `/energy`.
  chartMetric: 'runtime', // Mặc định vẽ biểu đồ theo thời gian hoạt động (`'runtime'`) thay vì kWh hay tiền điện.
  isLoading: false, // Tắt trạng thái skeleton lúc mới khởi tạo; chỉ bật khi `fetchEnergyData()` chạy lần đầu mà chưa có `summary`.
  isRecalculating: false, // Tắt cờ tính toán lại mặc định cho tới khi `triggerRecalculate()` được kích hoạt.
  error: null, // Khởi tạo chuỗi lỗi bằng `null` để không hiển thị banner cảnh báo đỏ trên trang `/energy` lúc mới vào.

  // ==========================================================================
  // ACTION 1: `setSelectedSystemId` — Đổi ngôi nhà đang xem, Dọn cache nhà cũ & Nạp dữ liệu mới
  // Móc nối: Khi người dùng đổi sang ngôi nhà khác, phải xóa ngay `summary/deviceUsages/dailyUsages` cũ để tránh lóe dữ liệu sai nhà.
  // ==========================================================================
  setSelectedSystemId: (id) => {
    // Kiểm tra xem `id` truyền vào có khác với ngôi nhà hiện tại để quyết định xóa cache cũ và bật skeleton hay giữ cache SWR:
    const isNew = id !== get().selectedSystemId; // So sánh `id` mới truyền vào với `selectedSystemId` hiện tại qua `get()` để biết có thực sự chuyển sang nhà khác hay không.
    if (isNew) {
      // Nếu đúng là chọn ngôi nhà khác: lập tức xóa sạch cache cũ (`summary: null`, mảng rỗng) để ép `fetchEnergyData` bật skeleton mới và không hiển thị nhầm số liệu của nhà cũ.
      set({ selectedSystemId: id, summary: null, deviceUsages: [], dailyUsages: [] });
    } else {
      // Nếu `id` trùng với nhà hiện tại (ví dụ đồng bộ lại từ hook): giữ nguyên cache hiện có để đạt hiệu ứng SWR mượt mà, chỉ cập nhật `selectedSystemId`.
      set({ selectedSystemId: id });
    }
    // Rẽ nhánh theo tính hợp lệ của `id` sau khi đã cập nhật state để quyết định gọi API mới hay hủy request cũ:
    if (id) {
      get().fetchEnergyData(); // Nếu có `id` hợp lệ, lập tức gọi `fetchEnergyData()` thông qua `get()` để tải bộ 3 API thống kê cho ngôi nhà mới.
    } else {
      // Nếu `id` là `null` (người dùng không có nhà hoặc bỏ chọn): hủy hiệu lực mọi request đang bay trên mạng bằng cách tăng `energyRequestId` và mở khóa `pendingEnergyRequest`.
      energyRequestId++; // Tăng bộ đếm phiên bản để mọi response cũ đang chờ từ nhà trước sẽ bị chặn ở bước `if (requestId !== energyRequestId) return`.
      pendingEnergyRequest = null; // Giải phóng khóa request đang chờ để lần chọn nhà tiếp theo không bị kẹt nhánh silent.
      set({ isLoading: false, error: null }); // Tắt ngay vòng quay loading và xóa thông báo lỗi cũ vì hiện không còn hệ thống nào được chọn.
    }
  },

  // ==========================================================================
  // ACTION 2: `setDatePreset` — Thay đổi khoảng thời gian lọc (`7D`/`14D`/`30D`/`THIS_MONTH`/`CUSTOM`) & Gọi lại dữ liệu
  // ==========================================================================
  setDatePreset: (preset, customFrom, customTo) => {
    // Kiểm tra xem người dùng có chọn chế độ `'CUSTOM'` kèm đầy đủ cả hai mốc `customFrom` và `customTo` hay không:
    if (preset === 'CUSTOM' && customFrom && customTo) {
      // Nếu là khoảng ngày tùy chỉnh hợp lệ: lưu trực tiếp hai chuỗi ngày người dùng đã chọn vào store.
      set({ datePreset: preset, fromDate: customFrom, toDate: customTo });
    } else {
      const dates = computeDates(preset); // Nếu là preset nhanh (`7D`, `14D`, `30D`, `THIS_MONTH`), tính cặp `{ from, to }` tương ứng theo giờ địa phương.
      set({ datePreset: preset, fromDate: dates.from, toDate: dates.to }); // Cập nhật đồng thời `datePreset`, `fromDate` và `toDate` mới vào Zustand store trước khi gọi API.
    }
    get().fetchEnergyData(); // Sau khi cập nhật bộ lọc ngày, giữ lại `summary` cũ (SWR) và kích hoạt `fetchEnergyData()` để nạp số liệu mới.
  },

  setChartMetric: (metric) => set({ chartMetric: metric }), // Action thuần cập nhật loại chỉ số đang vẽ trên biểu đồ (`'runtime' | 'kwh' | 'cost'`) mà không cần gọi lại API.
  setActiveTab: (tab) => set({ activeTab: tab }), // Action thuần chuyển tab hiển thị giữa `'analytics'` (hoặc `'devices'`) và `'logs'` trên `EnergyPage`.

  // ==========================================================================
  // ACTION 3: `fetchEnergyData` — Tải song song 3 API B11 với cơ chế SWR & Chống Race Condition
  // - `options.silent = true`: Chế độ polling nền mỗi 5 giây hoặc khi focus lại tab (không bật skeleton, không đè banner lỗi đỏ).
  // - Thay cho `AbortController`, hàm dùng `energyRequestId` (stale guard) + `pendingEnergyRequest` (in-flight dedup) để xử lý đồng thời.
  // ==========================================================================
  fetchEnergyData: async (options?: { silent?: boolean }) => {
    const { selectedSystemId, fromDate, toDate, summary } = get(); // Đọc snapshot mới nhất của bộ lọc hiện tại và dữ liệu `summary` đang cache trong store.
    if (!selectedSystemId) return; // Guard clause: nếu chưa chọn ngôi nhà (`selectedSystemId === null/''`) thì thoát sớm, tuyệt đối không gọi API thiếu `systemId`.

    const isSilent = options?.silent ?? false; // Xác định chế độ chạy ngầm (`silent`); mặc định là `false` khi người dùng chủ động đổi nhà, đổi ngày hoặc bấm Làm mới.
    // Chống polling chồng chéo: nếu đây là lượt poll im lặng nhưng vẫn còn 1 request trước chưa chạy xong (`pendingEnergyRequest !== null`), nhường đường và bỏ qua lượt này.
    if (isSilent && pendingEnergyRequest !== null) return;

    const requestId = ++energyRequestId; // Cấp một mã phiên tăng dần duy nhất cho lượt gọi API lần này, vô hiệu hóa ngầm mọi lượt gọi cũ hơn nếu vẫn đang chạy.
    pendingEnergyRequest = requestId; // Đánh dấu request hiện tại đang giữ khóa thực thi (in-flight) để ngăn các lượt `silent` poll tiếp theo bắn trùng.
    // Kiểm tra cache SWR (Stale-While-Revalidate): chỉ bật skeleton `isLoading: true` khi tải chủ động (`!isSilent`) VÀ trong store chưa có dữ liệu `summary` (`!summary`).
    // Nhờ điều kiện `!summary` này, khi đổi khoảng ngày trên cùng một nhà, số liệu cũ vẫn hiển thị ổn định trong lúc chờ số liệu mới về.
    if (!isSilent && !summary) {
      set({ isLoading: true, error: null }); // Bật skeleton tải lần đầu (`isLoading: true`) và xóa banner lỗi cũ trước khi bắn 3 request song song xuống Backend.
    }

    try {
      const filters = { systemId: selectedSystemId, from: fromDate, to: toDate }; // Gom bộ 3 tham số truy vấn chuẩn `EnergyFilters` để truyền đồng nhất cho cả 3 endpoint B11.
      // Bắn song song 3 HTTP GET độc lập bằng `Promise.all` để tổng thời gian chờ rút ngắn xuống chỉ bằng API chậm nhất thay vì cộng dồn tuần tự:
      const [newSummary, devices, daily] = await Promise.all([
        getEnergySummary(filters), // Gọi `GET /api/v1/energy/summary` lấy 4 thẻ KPI tổng quan và đơn giá điện `electricity_price_per_kwh`.
        getDeviceUsages(filters), // Gọi `GET /api/v1/energy/devices` lấy danh sách xếp hạng thiết bị, công suất hiệu dụng và cờ `is_currently_on`.
        getDailyUsages(filters), // Gọi `GET /api/v1/energy/daily` lấy chuỗi thống kê từng ngày phục vụ vẽ biểu đồ SVG.
      ]);

      // Stale Request Guard: kiểm tra lại sau khi `await Promise.all` hoàn tất — nếu `requestId !== energyRequestId` nghĩa là người dùng đã đổi nhà/đổi ngày hoặc logout trong lúc chờ,
      // nên kết quả cũ này phải bị hủy bỏ ngay lập tức, tuyệt đối không ghi đè dữ liệu mới hơn!
      if (requestId !== energyRequestId) return;

      // Ghi đồng bộ toàn bộ 3 khối dữ liệu mới vừa nhận về vào store trong một lần `set(...)` duy nhất để React render gom (batch) sạch sẽ:
      set({
        summary: newSummary, // Cập nhật dữ liệu 4 thẻ KPI tổng quan từ server (hòa giải lại phần số `tickLiveRuntime` đã ước tính tạm trên RAM).
        deviceUsages: devices, // Cập nhật danh sách xếp hạng thiết bị mới nhất và trạng thái đang bật/tắt chuẩn từ Backend.
        dailyUsages: daily, // Cập nhật chuỗi điểm biểu đồ ngày chuẩn từ Backend để `EnergyUsageChart` vẽ lại chuỗi dữ liệu chính xác.
        isLoading: false, // Tắt trạng thái skeleton loading sau khi toàn bộ 3 API đã trả về dữ liệu mới nhất.
        error: null, // Xóa sạch thông báo lỗi cũ trong store nếu các lần tải trước đó từng gặp sự cố mạng.
      });
    } catch (err: unknown) {
      if (requestId !== energyRequestId) return; // Stale Request Guard cho nhánh lỗi: nếu request cũ này bị thay thế bởi thao tác mới hơn thì bỏ qua cả lỗi của nó.
      const message = err instanceof Error ? err.message : 'Lỗi tải dữ liệu thống kê năng lượng'; // Trích xuất thông điệp lỗi an toàn từ `unknown` (thu hẹp kiểu với `instanceof Error`).
      // Chỉ hiện banner lỗi đỏ khi người dùng chủ động thao tác (`!isSilent`); nếu poll ngầm bị rớt mạng thoáng qua thì giữ nguyên dữ liệu cũ (SWR) tránh làm giật giao diện.
      if (!isSilent) {
        set({ error: message }); // Lưu thông báo lỗi vào store để `EnergyPage` hiển thị `<Notice>` cảnh báo đỏ kèm nút thử lại cho người dùng.
      }
      set({ isLoading: false }); // Đảm bảo luôn tắt cờ `isLoading` dù request thất bại để màn hình không bị treo vĩnh viễn ở trạng thái skeleton.
    } finally {
      // Chỉ giải phóng khóa `pendingEnergyRequest` nếu chính `requestId` này đang giữ khóa (tránh request cũ vừa xong lại xóa nhầm khóa của request mới hơn).
      if (pendingEnergyRequest === requestId) pendingEnergyRequest = null;
    }
  },
```

---

## 3. `triggerRecalculate`, Bộ đếm 1 giây `tickLiveRuntime` & `reset` / `registerAuthCleanup`

```ts
  // ==========================================================================
  // ACTION 4: `triggerRecalculate` — Kích hoạt Backend tính toán lại dữ liệu điện năng
  // Móc nối: Gọi `POST /api/v1/energy/recalculate`, chờ xử lý xong rồi gọi `fetchEnergyData()` đồng bộ lại UI và báo Toast.
  // ==========================================================================
  triggerRecalculate: async (date, deviceId) => {
    set({ isRecalculating: true }); // Bật cờ bận `isRecalculating` ngay khi bắt đầu để UI khóa nút bấm tránh người dùng nhấn liên tiếp.
    try {
      await recalculateEnergy(date, deviceId); // Gửi yêu cầu POST xuống Backend để quét lại `action_logs` và tổng hợp lại bảng `daily_energy_usage` cho ngày/thiết bị chỉ định.
      await get().fetchEnergyData(); // Sau khi Backend tính lại xong, gọi `fetchEnergyData()` (chế độ chủ động) để kéo toàn bộ số liệu mới nhất về store.
      toast.success('Đã tính toán và đồng bộ lại dữ liệu điện năng.'); // Hiển thị thông báo xanh xác nhận quá trình tính toán lại và đồng bộ đã hoàn tất.
    } catch (err: unknown) {
      // Nếu quá trình gọi `/recalculate` hoặc nạp lại dữ liệu gặp lỗi, bật Toast đỏ báo lý do cụ thể cho người dùng:
      toast.error(
        err instanceof Error // Kiểm tra xem đối tượng lỗi bắt được có phải `instanceof Error` để truy cập `.message` an toàn kiểu TypeScript hay không.
          ? err.message // Trích xuất trực tiếp chuỗi thông điệp lỗi chi tiết từ lớp mạng hoặc từ `Error` do Axios interceptor ném ra.
          : 'Không thể tính toán lại dữ liệu điện năng.', // Fallback thông báo tiếng Việt thân thiện nếu lỗi không phải instance của `Error`.
      );
    } finally {
      set({ isRecalculating: false }); // Luôn giải phóng cờ `isRecalculating` trong khối `finally` dù thành công hay thất bại.
    }
  },

  // ==========================================================================
  // ACTION 5: BỘ ĐẾM STOPWATCH 1 GIÂY TẠI CHỖ (`tickLiveRuntime`) — CHẠY MỖI 1000MS TRÊN RAM TRÌNH DUYỆT
  // Móc nối: Được `EnergyPage.tsx` gọi mỗi 1000ms khi `hasActiveDevice === true` (`is_currently_on`).
  // Cộng tạm +1 giây runtime, kWh và tiền điện ngay trên RAM trình duyệt để số nhảy mượt từng giây,
  // sau đó cứ mỗi 5 giây `fetchEnergyData({ silent: true })` lấy số liệu chuẩn xác từ Backend về hòa giải lại.
  // ==========================================================================
  tickLiveRuntime: () => {
    const { deviceUsages, summary, dailyUsages } = get(); // Đọc đồng thời danh sách thiết bị, tổng quan KPI và chuỗi ngày hiện tại trong store.
    const activeDevices = deviceUsages.filter((d) => d.is_currently_on); // Lọc ra danh sách các thiết bị đang ở trạng thái bật (`is_currently_on === true`).
    if (activeDevices.length === 0) return; // Guard clause: nếu không có thiết bị nào đang bật thì thoát sớm ngay, không tạo object mới gây re-render thừa.

    const unitPrice = summary?.electricity_price_per_kwh ?? 2500; // Lấy đơn giá điện VNĐ/kWh của ngôi nhà hiện tại từ `summary`, fallback về `2500` nếu `summary` chưa sẵn sàng.
    let deltaKwhTotal = 0; // Biến tích lũy tổng sản lượng kWh tăng thêm trong 1 giây này trên toàn bộ các thiết bị đang bật để cộng vào `summary` và `dailyUsages`.
    let deltaCostTotal = 0; // Biến tích lũy tổng chi phí tiền điện (VNĐ) tăng thêm trong 1 giây này để cộng vào `summary` và `dailyUsages`.
    let autoTickCount = 0; // Đếm số thiết bị đang bật được cộng 1 giây vào nhánh Tự động (`auto_runtime_seconds`) để cập nhật khớp tổng vào `summary`.

    // Bước 1: Duyệt từng thiết bị trong `deviceUsages` để cộng +1s chỉ cho những thiết bị đang bật:
    const nextDeviceUsages = deviceUsages.map((dev) => {
      if (!dev.is_currently_on) return dev; // Thiết bị đang tắt giữ nguyên tham chiếu object cũ để tối ưu bộ nhớ và giúp React memo bỏ qua re-render dòng đó.
      const nextRuntime = dev.runtime_seconds + 1; // Tăng tổng thời gian chạy lũy kế của thiết bị trong khoảng ngày đang lọc thêm đúng 1 giây.
      const nextOnStreak = dev.current_on_duration_seconds + 1; // Tăng thời lượng chuỗi bật liên tục hiện tại thêm 1 giây phục vụ huy hiệu `ON (...)` và kiểm tra quên tắt.
      // Quy đổi công suất (Watt) sang điện năng tiêu thụ trong 1 giây: vì `1 kWh = 1.000 W * 3.600 s = 3.600.000 W·s` nên `deltaKwh = effective_watts / 3600000`:
      const deltaKwh = (dev.effective_watts || 0) / 3600000;
      const deltaCost = deltaKwh * unitPrice; // Tính tiền điện phát sinh trong 1 giây bằng cách nhân lượng kWh tăng thêm với đơn giá `unitPrice`.
      deltaKwhTotal += deltaKwh; // Cộng dồn sản lượng điện kWh tăng thêm trong 1 giây của thiết bị này vào tổng tích lũy `deltaKwhTotal` của ngôi nhà.
      deltaCostTotal += deltaCost; // Cộng dồn chi phí tiền điện tăng thêm trong 1 giây của thiết bị này vào tổng tích lũy `deltaCostTotal` của ngôi nhà.

      // Bảo toàn tỷ lệ Tự động/Thủ công hiện hành giữa các chu kỳ poll 4s để tránh hiện tượng giật số (chu kỳ poll thực tế ở `EnergyPage.tsx` là 5s):
      const isPredominantlyAuto = // Xác định xem thiết bị này đang nghiêng về chế độ chạy Tự động hay Thủ công dựa trên số liệu lũy kế từ server:
        dev.auto_runtime_seconds > 0 && // Điều kiện 1: thiết bị phải từng có lịch sử thời gian chạy Tự động lớn hơn `0` giây trong kỳ lọc hiện tại.
        dev.auto_runtime_seconds >= dev.manual_runtime_seconds; // Điều kiện 2: tổng thời gian chạy Tự động hiện đang chiếm ưu thế (>= Thủ công) trên thiết bị này.
      const nextAutoRuntime = isPredominantlyAuto // Nếu đang nghiêng về Tự động thì cộng +1s tạm thời vào `auto_runtime_seconds`, ngược lại giữ nguyên để phần +1s rơi vào Thủ công:
        ? dev.auto_runtime_seconds + 1 // Cộng +1 giây tạm thời vào bộ đếm Tự động của thiết bị để giữ ổn định tỷ lệ giữa các lần poll.
        : dev.auto_runtime_seconds; // Giữ nguyên số giây Tự động hiện tại (giây mới này sẽ được tính là Thủ công ở phép trừ bên dưới).
      // Nếu giây hiện tại của thiết bị được phân loại vào nhánh Tự động thì tăng biến đếm `autoTickCount` lên 1 để cộng đồng bộ vào thẻ KPI `summary`:
      if (isPredominantlyAuto) {
        autoTickCount += 1; // Tăng bộ đếm `autoTickCount` thêm 1 giây Tự động để cập nhật đồng nhất lên thẻ KPI tổng quan `summary`.
      }

      // Kiểm tra tức thì ngưỡng cảnh báo bật quên (`max_on_minutes`) ngay tại giây thiết bị vượt ngưỡng mà không phải chờ 5s tới kỳ poll tiếp theo:
      const isOverAlert =
        Boolean(dev.max_on_minutes && dev.max_on_minutes > 0) && // Kiểm tra thiết bị có được cấu hình ngưỡng cảnh báo quên tắt hợp lệ (`max_on_minutes > 0`) hay không.
        nextOnStreak > (dev.max_on_minutes || 0) * 60; // Thời lượng bật liên tục mới (`nextOnStreak`) đã vượt quá số phút cho phép đổi sang giây (`max_on_minutes * 60`).

      // Trả về bản sao object `DeviceUsage` mới với toàn bộ các trường dẫn xuất đã được cập nhật đồng bộ:
      return {
        ...dev, // Giữ nguyên các trường tĩnh (`device_id`, `device_name`, `space_name`, `effective_watts`, `max_on_minutes`...).
        runtime_seconds: nextRuntime, // Cập nhật tổng số giây hoạt động mới của thiết bị sau khi cộng thêm 1 giây trên RAM.
        formatted_runtime: formatRuntimeSeconds(nextRuntime), // Định dạng lại chuỗi `"Xh YYm ZZs"` khớp 1-1 với Backend để con số trên bảng nhảy mượt từng giây.
        auto_runtime_seconds: nextAutoRuntime, // Cập nhật số giây Tự động ước tính tạm thời cho thiết bị giữa hai chu kỳ đồng bộ với server.
        manual_runtime_seconds: Math.max(0, nextRuntime - nextAutoRuntime), // Tính phần Thủ công bằng phần bù `nextRuntime - nextAutoRuntime` và kẹp >= 0 để đảm bảo `auto + manual === total`.
        current_on_duration_seconds: nextOnStreak, // Cập nhật chuỗi giây bật liên tục mới để huy hiệu `ON (...)` trong `DeviceUsageTable` nhảy mượt từng giây.
        total_kwh: dev.total_kwh + deltaKwh, // Cộng dồn sản lượng điện kWh tiêu thụ được trong 1 giây vừa qua vào tổng của thiết bị.
        estimated_cost: dev.estimated_cost + deltaCost, // Cộng dồn chi phí tiền điện VNĐ ước tính phát sinh trong 1 giây vừa qua vào tổng của thiết bị.
        is_over_runtime_alert: isOverAlert, // Bật ngay cờ cảnh báo đỏ (`is_over_runtime_alert`) ngay tại giây thiết bị vừa vượt ngưỡng `max_on_minutes`.
      };
    });

    // Bước 2: Cập nhật 4 thẻ KPI tổng quan `summary` (nếu dữ liệu `summary` đã được nạp xong từ Backend):
    const activeCount = activeDevices.length; // Mỗi thiết bị đang bật đóng góp +1 giây vào tổng runtime toàn nhà, nên tổng cộng tăng thêm `activeCount` giây trong 1 giây đồng hồ.
    const nextSummary = summary
      ? (() => { // Dùng IIFE (hàm tự gọi ngay) để tính gọn các biến trung gian cho `nextSummary` khi `summary !== null`:
          const nextTotalRuntime = summary.total_runtime_seconds + activeCount; // Tổng thời gian hoạt động toàn nhà tăng thêm đúng bằng số thiết bị đang bật.
          const nextAutoRuntime = summary.auto_runtime_seconds + autoTickCount; // Tổng thời gian Tự động tăng thêm `autoTickCount` giây.
          const nextManualRuntime = Math.max(0, nextTotalRuntime - nextAutoRuntime); // Phần Thủ công là phần bù còn lại, đảm bảo luôn không âm và khớp tổng.
          // Giữ ổn định `auto_runtime_percentage` của server giữa 2 lần poll để tránh phần trăm nhảy lẻ liên tục gây rối mắt:
          return {
            ...summary, // Sao chép giữ nguyên metadata hệ thống (`system_id`, `system_name`, `auto_runtime_percentage`, `currency`...).
            total_runtime_seconds: nextTotalRuntime, // Cập nhật tổng số giây mới cho thẻ KPI Thời gian hoạt động.
            formatted_runtime: formatRuntimeSeconds(nextTotalRuntime), // Cập nhật chuỗi hiển thị `"Xh YYm ZZs"` khớp với tổng số giây mới.
            auto_runtime_seconds: nextAutoRuntime, // Cập nhật tổng số giây chạy Tự động trên thẻ phụ.
            manual_runtime_seconds: nextManualRuntime, // Cập nhật tổng số giây chạy Thủ công trên thẻ phụ.
            total_kwh: summary.total_kwh + deltaKwhTotal, // Cộng tổng sản lượng `deltaKwhTotal` của mọi thiết bị đang bật vào thẻ KPI Điện năng tiêu thụ.
            estimated_cost: summary.estimated_cost + deltaCostTotal, // Cộng tổng chi phí `deltaCostTotal` vào thẻ KPI Chi phí ước tính.
          };
        })()
      : null; // Nếu `summary` đang là `null` thì giữ nguyên `null`.

    // Bước 3: Cập nhật điểm dữ liệu của ngày hôm nay (`todayStr`) trong mảng `dailyUsages` cho biểu đồ SVG:
    const todayStr = formatYMD(new Date()); // Lấy chuỗi `yyyy-MM-dd` của ngày hôm nay theo giờ cục bộ để tìm đúng điểm cuối cùng trên biểu đồ.
    const nextDailyUsages = dailyUsages.map((pt) => {
      if (pt.date !== todayStr) return pt; // Các ngày quá khứ giữ nguyên tham chiếu object cũ vì không còn phát sinh tiêu thụ mới.
      const nextPtRuntime = pt.runtime_seconds + activeCount; // Điểm ngày hôm nay tăng thêm `activeCount` giây tổng hợp từ các thiết bị đang bật.
      return {
        ...pt, // Giữ nguyên `date` và `auto_runtime_seconds` của điểm ngày hôm nay.
        runtime_seconds: nextPtRuntime, // Cập nhật tổng giây hoạt động của ngày hôm nay.
        formatted_runtime: formatRuntimeSeconds(nextPtRuntime), // Cập nhật chuỗi định dạng cho tooltip biểu đồ khi di chuột vào cột/điểm hôm nay.
        manual_runtime_seconds: Math.max(0, nextPtRuntime - pt.auto_runtime_seconds), // Tạm dồn phần giây cộng thêm vào `manual_runtime_seconds`; 5 giây sau poll sẽ ghi đè số chuẩn từ server.
        total_kwh: pt.total_kwh + deltaKwhTotal, // Cộng thêm kWh phát sinh trong 1 giây vào điểm biểu đồ ngày hôm nay.
        estimated_cost: pt.estimated_cost + deltaCostTotal, // Cộng thêm chi phí phát sinh trong 1 giây vào điểm biểu đồ ngày hôm nay.
      };
    });

    // Ghi đồng thời 3 mảng/object đã cập nhật vào Zustand store để toàn bộ KPI, Bảng thiết bị và Biểu đồ cùng nhảy số đồng bộ trong 1 frame:
    set({
      deviceUsages: nextDeviceUsages, // Cập nhật danh sách thiết bị với số giây, kWh, tiền điện và cờ cảnh báo mới.
      summary: nextSummary, // Cập nhật 4 thẻ KPI tổng quan với số giây, kWh và chi phí mới.
      dailyUsages: nextDailyUsages, // Cập nhật điểm ngày hôm nay trên biểu đồ SVG.
    });
  },

  // ==========================================================================
  // ACTION 6: `reset` — Khôi phục toàn bộ Store về trạng thái sạch ban đầu khi Logout hoặc thu hồi phiên
  // ==========================================================================
  reset: () => {
    energyRequestId++; // Tăng `energyRequestId` để hủy hiệu lực mọi request đang bay của phiên đăng nhập cũ trước khi xóa state.
    pendingEnergyRequest = null; // Giải phóng khóa `pendingEnergyRequest` để phiên đăng nhập tiếp theo có thể gọi API ngay lập tức.
    const dates = computeDates('30D'); // Tính lại cặp ngày mặc định 30 ngày tính đến thời điểm reset (phòng trường hợp app mở qua nửa đêm).
    set({
      selectedSystemId: null, // Xóa ID ngôi nhà đã chọn của người dùng cũ để tài khoản đăng nhập sau không bị dính state cũ.
      datePreset: '30D', // Đưa preset bộ lọc thời gian về giá trị mặc định ban đầu `'30D'`.
      fromDate: dates.from, // Đặt lại mốc `fromDate` mới tính cho chu kỳ 30 ngày tính đến thời điểm reset.
      toDate: dates.to, // Đặt lại mốc `toDate` về ngày hiện tại theo giờ địa phương.
      summary: null, // Xóa sạch dữ liệu KPI `summary` đang cache trong Zustand store.
      deviceUsages: [], // Xóa sạch danh sách thiết bị tiêu thụ đang cache trong Zustand store.
      dailyUsages: [], // Xóa sạch chuỗi điểm dữ liệu biểu đồ ngày đang cache trong Zustand store.
      activeTab: 'analytics', // Đưa tab đang mở về mặc định `'analytics'` cho lần truy cập trang `/energy` tiếp theo.
      chartMetric: 'runtime', // Đưa chỉ số đang vẽ trên biểu đồ về mặc định `'runtime'`.
      isLoading: false, // Tắt cờ skeleton loading để không bị kẹt trạng thái đang tải sau khi đăng xuất.
      isRecalculating: false, // Tắt cờ đang tính toán lại dữ liệu điện năng về `false`.
      error: null, // Xóa sạch mọi thông báo lỗi cũ còn sót lại trong banner trang `/energy`.
    });
  },
}));

// ============================================================================
// ĐĂNG KÝ DỌN DẸP PHIÊN ĐĂNG NHẬP (`registerAuthCleanup`)
// Móc nối: Khi `authStore` thực hiện `logout()` hoặc nhận 401/403 thu hồi phiên, callback này chạy tự động
// để gọi `useEnergyStore.getState().reset()`, ngăn rò rỉ dữ liệu điện năng sang tài khoản đăng nhập kế tiếp.
// ============================================================================
registerAuthCleanup(() => {
  useEnergyStore.getState().reset(); // Truy cập store ngoài React component qua `.getState()` và gọi `reset()` dọn sạch toàn bộ trạng thái Energy.
});
```
