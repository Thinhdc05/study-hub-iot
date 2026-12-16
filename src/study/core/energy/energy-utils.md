# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `energyUtils.ts` & `formatAuditPayload.ts`

Hai module tiện ích thuần túy (pure functions, không có side-effect) trong `frontend/src/features/energy/utils/` đảm nhiệm toàn bộ tầng biến đổi và hiển thị dữ liệu của Feature Energy (`F06`):
- **`energyUtils.ts`** (`144` dòng): Định dạng thời gian chạy khớp 1-1 với Backend Java (`EnergyMetricSupport.formatRuntime`), định dạng thời lượng rút gọn và sản lượng kWh siêu nhỏ, lấp đầy các ngày có giá trị `0` trên chuỗi thời gian biểu đồ SVG (`fillDailyUsageTimeline`), và chuẩn hóa qua lại giữa DTO `camelCase` của module Nhật ký `B06` với model `snake_case` của `B11/F06`.
- **`formatAuditPayload.ts`** (`56` dòng): Dịch các object JSON kỹ thuật (`command_payload` / `payload`) sang các dòng tiếng Việt dễ hiểu cho người dùng cuối ở `AuditLogsTable.tsx`, khởi tạo bộ định dạng `Intl.DateTimeFormat` cố định múi giờ `Asia/Ho_Chi_Minh` (`UTC+7`), và phân biệt nguồn kích hoạt lệnh (`Luật tự động` vs `Thủ công` vs `Thủ công / thiết bị`).

---

## 1. `energyUtils.ts` — Định dạng thời gian, kWh, lấp chuỗi ngày & Chuẩn hóa DTO

```ts
/**
 * Pure utility functions for Feature Energy (F06):
 * - Sub-minute duration, live stopwatch & kWh formatting
 * - Continuous timeline zero-filling for Line/Area chart
 * - Normalization between Backend camelCase DTOs (B06) and Frontend snake_case models (F06)
 */
import type { ActionLogItem, DailyUsagePoint, TelemetryLogItem } from '../types'; // Nhập các kiểu TypeScript (`import type`, bị loại bỏ khi biên dịch JS) cho log hành động, điểm biểu đồ ngày và log cảm biến từ `../types`.

// ============================================================================
// NHÓM 1: ĐỊNH DẠNG THỜI GIAN HOẠT ĐỘNG & SẢN LƯỢNG ĐIỆN (`kWh`) CHO BẢNG, THẺ KPI & BIỂU ĐỒ SVG
// Móc nối: Được gọi bởi `store.ts` (`tickLiveRuntime`), `EnergyStatsCards.tsx`, `EnergyUsageChart.tsx` và `useDeviceUsageTable.ts`.
// ============================================================================

// Chuyển đổi tổng số giây chạy thành chuỗi `"0h 00m"`, `"2h 30m"` hoặc `"2h 30m 05s"`.
// Quy tắc này khớp từng ký tự với `EnergyMetricSupport.formatRuntime()` ở Backend Java để khi `tickLiveRuntime` cộng +1s trên RAM
// rồi 5 giây sau `fetchEnergyData({ silent: true })` lấy chuỗi từ server về hòa giải lại, giao diện không bị đổi định dạng đột ngột!
export function formatRuntimeSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds || 0)); // Chặn giá trị `NaN`/`undefined`/số âm về tối thiểu `0` và làm tròn xuống số nguyên giây.
  if (safe === 0) return '0h 00m'; // Quy ước hiển thị mặc định khi thiết bị chưa chạy giây nào (`0` giây -> `'0h 00m'`), khớp với Java Backend.
  const hours = Math.floor(safe / 3600); // Tính phần giờ nguyên bằng cách chia `safe` cho `3600` giây/giờ rồi lấy phần nguyên.
  const minutes = Math.floor((safe % 3600) / 60); // Lấy phần giây dư sau khi trừ giờ (`safe % 3600`) chia cho `60` để ra số phút nguyên (`0..59`).
  const secs = safe % 60; // Lấy phần giây lẻ còn lại (`0..59`) để quyết định có cần nối thêm hậu tố `XXs` hay không.
  const padMin = String(minutes).padStart(2, '0'); // Ép số phút sang chuỗi và đệm số `'0'` phía trước để luôn đủ 2 chữ số (ví dụ `5` -> `'05'`).
  // Nếu số giây lẻ bằng `0` (tròn phút), ẩn phần giây cho ngắn gọn; ngược lại hiển thị đầy đủ cả giây cho đồng hồ đếm sống động:
  if (secs === 0) {
    return `${hours}h ${padMin}m`; // Trả về dạng `"2h 30m"` khi tròn phút, giúp các ngày quá khứ trên biểu đồ/thẻ gọn gàng hơn.
  }
  const padSec = String(secs).padStart(2, '0'); // Ép số giây lẻ sang chuỗi và đệm ký tự `'0'` phía trước thành 2 chữ số (ví dụ `5` -> `'05'`).
  return `${hours}h ${padMin}m ${padSec}s`; // Trả về dạng đầy đủ `"2h 30m 05s"` phục vụ đồng hồ đếm từng giây `tickLiveRuntime` và thống kê dưới phút.
}

// Định dạng thời lượng rút gọn dùng cho thẻ phụ Tự động/Thủ công trong `EnergyStatsCards` và trục Y / tooltip của `EnergyUsageChart`:
export function formatSubDuration(sec: number): string {
  if (!sec || sec <= 0) return '0h'; // Nếu thời gian bằng `0`, âm hoặc `NaN` thì trả về `'0h'` để giữ nhãn trục/thẻ phụ sạch sẽ.
  if (sec < 60) return `${sec}s`; // Khi thời lượng nhỏ hơn 1 phút (< 60s), hiển thị trực tiếp theo giây (ví dụ `'45s'`) để tránh làm tròn thành `0h`.
  if (sec < 360) return `${Math.round(sec / 60)}p`; // Khi từ 1 phút đến dưới 6 phút (< 360s, tức < 0.1h), hiển thị theo phút làm tròn (`'4p'`) thay vì `'0.1h'` thiếu trực quan.
  return `${Math.round((sec / 3600) * 10) / 10}h`; // Từ 6 phút trở lên, đổi sang giờ và làm tròn đúng 1 chữ số thập phân (ví dụ `5400s` -> `'1.5h'`).
}

// Định dạng thời lượng bật liên tục cho huy hiệu `ON (...)` trong bảng `DeviceUsageTable` (được gọi qua `useDeviceUsageTable.ts`):
export function formatOnBadgeDuration(sec: number): string {
  const safeSec = sec || 0; // Đảm bảo `safeSec` luôn là số hợp lệ (`0` nếu `undefined`/`NaN`) trước khi so sánh.
  // Nếu thiết bị mới bật chưa đầy 1 phút (`0 < safeSec < 60`), hiển thị số giây chính xác (`'18s'`) để người dùng thấy bộ đếm đang chạy ngay lập tức:
  if (safeSec > 0 && safeSec < 60) {
    return `${safeSec}s`; // Trả về chuỗi giây (ví dụ `'18s'`) cho trạng thái mới bật dưới 1 phút.
  }
  return `${Math.round(safeSec / 60)}p`; // Khi bằng `0` hoặc từ `60s` trở lên, làm tròn về số phút (ví dụ `'0p'`, `'12p'`) để badge trên bảng luôn ngắn gọn.
}

// Định dạng chỉ số điện năng `kWh` thông minh: tránh các thiết bị công suất nhỏ (như đèn LED 5W bật 10 phút = `0.0008 kWh`) bị `.toFixed(2)` làm tròn oan thành `'0.00'`:
export function formatKwhDisplay(kwh: number, defaultDecimals = 2, smallThreshold = 0.01): string {
  // Nếu sản lượng dương nhưng nhỏ hơn ngưỡng `smallThreshold` (`0.01` cho thẻ KPI, `0.001` cho bảng thiết bị), tự động mở rộng lên `4` chữ số thập phân:
  if (kwh > 0 && kwh < smallThreshold) {
    return kwh.toFixed(4); // Trả về 4 chữ số thập phân (ví dụ `'0.0008'`) giúp người dùng vẫn thấy được lượng điện tiêu thụ nhỏ.
  }
  return kwh.toFixed(defaultDecimals); // Khi bằng `0` hoặc đạt từ ngưỡng `smallThreshold` trở lên, hiển thị theo số chữ số mặc định (`2` hoặc `3` chữ số lẻ).
}

// ============================================================================
// NHÓM 2: LẤP ĐẦY NGÀY TRỐNG TRÊN BIỂU ĐỒ ĐƯỜNG/VÙNG SVG (`fillDailyUsageTimeline`)
// Tại sao cần hàm này: API `/api/v1/energy/daily` chỉ trả về những ngày CÓ phát sinh bản ghi trong `daily_energy_usage` (hoặc live hôm nay).
// Nếu không chèn các ngày `0` vào giữa `[fromDate, toDate]`, đường nối SVG của `EnergyUsageChart` sẽ nối tắt xuyên qua các ngày tắt thiết bị gây hiểu nhầm!
// ============================================================================
export function fillDailyUsageTimeline(
  dailyUsages: DailyUsagePoint[], // Mảng các điểm dữ liệu thưa (chỉ gồm những ngày có hoạt động) nhận từ API `/api/v1/energy/daily`.
  fromDate?: string, // Chuỗi ngày bắt đầu của khoảng thời gian lọc (`yyyy-MM-dd`), truyền vào để làm cận dưới lấp ngày trống.
  toDate?: string // Chuỗi ngày kết thúc của khoảng thời gian lọc (`yyyy-MM-dd`), truyền vào để làm cận trên lấp ngày trống.
): DailyUsagePoint[] {
  // Nếu cả khoảng lọc không có bất kỳ ngày nào có dữ liệu (`dailyUsages` rỗng), trả về `[]` để `EnergyUsageChart` hiển thị Empty State thay vì vẽ 30 ngày toàn số 0:
  if (!dailyUsages || dailyUsages.length === 0) return [];
  if (!fromDate || !toDate) return dailyUsages; // Nếu thiếu một trong hai mốc ngày biên thì trả nguyên mảng gốc vì không xác định được dải cần lấp.

  // Nối `'T00:00:00'` (KHÔNG thêm `'Z'`) để `new Date(...)` phân giải theo giờ địa phương trình duyệt, khớp với `formatYMD` và tránh lệch sang ngày hôm trước ở UTC+7:
  const start = new Date(`${fromDate}T00:00:00`); // Khởi tạo mốc `Date` bắt đầu tại `00:00:00` theo múi giờ cục bộ trình duyệt.
  const end = new Date(`${toDate}T00:00:00`); // Khởi tạo mốc `Date` kết thúc tại `00:00:00` theo múi giờ cục bộ trình duyệt.
  // Kiểm tra tính hợp lệ của hai mốc ngày: nếu parse bị `Invalid Date` (`NaN`) hoặc ngày bắt đầu lớn hơn ngày kết thúc thì giữ nguyên mảng gốc:
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
    return dailyUsages; // Thoát an toàn với mảng gốc từ server nếu chuỗi `fromDate`/`toDate` đầu vào bị sai định dạng hoặc ngược chiều.
  }

  // Ngưỡng bảo vệ hiệu năng render DOM của SVG (`86400000 ms = 1 ngày`): nếu người dùng chọn khoảng quá dài (> 90 ngày),
  // không chèn thêm hàng trăm điểm `0` để tránh làm nặng SVG với quá nhiều node `<circle>`/`<rect>`:
  const diffDays = Math.round((end.getTime() - start.getTime()) / 86400000);
  if (diffDays > 90) {
    return dailyUsages; // Giữ nguyên mảng thưa từ server khi khoảng thời gian vượt quá 90 ngày để tránh quá tải DOM trên biểu đồ SVG.
  }

  // Đưa toàn bộ điểm có sẵn từ server vào `Map` khóa theo `point.date` (`yyyy-MM-dd`) để bước lặp bên dưới tra cứu trong O(1):
  const byDate = new Map<string, DailyUsagePoint>();
  for (const point of dailyUsages) {
    byDate.set(point.date, point); // Ánh xạ mỗi chuỗi ngày `yyyy-MM-dd` sang object `DailyUsagePoint` tương ứng để tra cứu O(1).
  }

  const result: DailyUsagePoint[] = []; // Khởi tạo mảng kết quả chứa đầy đủ từng ngày lịch liên tiếp từ `start` đến `end`.
  const cursor = new Date(start); // Tạo con trỏ ngày chạy từ `start` (dùng bản sao `Date` mới để không làm biến đổi mốc `start` gốc).
  // Duyệt qua từng ngày lịch liên tiếp bắt đầu từ `start` cho đến hết ngày `end` để dựng chuỗi thời gian liền mạch:
  while (cursor <= end) {
    const y = cursor.getFullYear(); // Lấy năm 4 chữ số theo giờ cục bộ tại vị trí ngày mà con trỏ `cursor` đang đứng.
    const m = String(cursor.getMonth() + 1).padStart(2, '0'); // Lấy tháng trong năm (`1..12`, cộng 1 vì JS đếm từ `0`) và đệm `'0'` thành 2 chữ số.
    const d = String(cursor.getDate()).padStart(2, '0'); // Lấy ngày trong tháng (`1..31`) theo giờ địa phương và đệm `'0'` thành 2 chữ số.
    const ymd = `${y}-${m}-${d}`; // Ghép thành chuỗi khóa chuẩn `yyyy-MM-dd` để tra cứu xem ngày này có dữ liệu từ server hay không.
    const existing = byDate.get(ymd); // Tra cứu trong `Map` `byDate` xem ngày `ymd` hiện tại đã có bản ghi thực từ Backend hay chưa.
    if (existing) {
      result.push(existing); // Nếu ngày này có phát sinh tiêu thụ trên server, đẩy nguyên điểm dữ liệu thực vào chuỗi kết quả.
    } else {
      // Nếu ngày này không có bản ghi (toàn bộ thiết bị tắt cả ngày), chèn một điểm `0` đầy đủ cấu trúc để đường biểu đồ hạ xuống đáy trục hoành liên tục:
      result.push({
        date: ymd, // Gắn đúng chuỗi ngày bị trống `yyyy-MM-dd` để trục hoành X của biểu đồ hiển thị đủ mốc ngày.
        runtime_seconds: 0, // Tổng số giây hoạt động trong ngày này bằng `0` vì không có thiết bị nào chạy.
        formatted_runtime: '0h 00m', // Chuỗi thời lượng định dạng hiển thị trên tooltip khi di chuột vào ngày trống bằng `'0h 00m'`.
        auto_runtime_seconds: 0, // Thời gian thiết bị chạy theo luật tự động trong ngày trống bằng `0` giây.
        manual_runtime_seconds: 0, // Thời gian thiết bị chạy do điều khiển thủ công trong ngày trống bằng `0` giây.
        total_kwh: 0, // Tổng sản lượng điện năng tiêu thụ ước tính trong ngày trống bằng `0` kWh.
        estimated_cost: 0, // Tổng chi phí tiền điện ước tính trong ngày trống bằng `0` VNĐ.
      });
    }
    cursor.setDate(cursor.getDate() + 1); // Tịnh tiến con trỏ sang ngày lịch kế tiếp (JS tự động xử lý chuyển tháng/năm và năm nhuận).
  }

  return result; // Trả về chuỗi thời gian đầy đủ, liên tục không đứt quãng để `EnergyUsageChart` vẽ đường/vùng SVG chính xác.
}

// ============================================================================
// NHÓM 3: CHUẨN HÓA DỮ LIỆU GIỮA BACKEND B06 (`camelCase`) VÀ FRONTEND F06 (`snake_case`)
// Vấn đề: Các endpoint nhật ký B06 (`/devices/{id}/actions` & `/telemetry`) trả JSON `camelCase` (`createdAt`, `actionType`, `commandPayload`, `isSyncedFromOffline`),
// trong khi toàn bộ model & UI F06 dùng `snake_case`. Hai hàm dưới đọc phòng thủ cả hai dạng rồi ghi đồng bộ CẢ HAI bộ khóa vào object trả về!
// ============================================================================
export function normalizeActionLogItem(
  item: ActionLogItem, // Bản ghi lệnh điều khiển thô nhận từ API B06 (hoặc đã có sẵn một phần khóa `snake_case`).
  fallbackDeviceId = '' // ID thiết bị dự phòng truyền từ ngữ cảnh gọi API phòng trường hợp payload log không chứa `deviceId`.
): ActionLogItem {
  // Đọc `action_type` hoặc `actionType` (fallback `'MANUAL'`) rồi chuẩn hóa chữ hoa để so sánh an toàn:
  const rawActionType = String(item.action_type || item.actionType || 'MANUAL').toUpperCase();
  // Quy mọi giá trị `'AUTOMATED'` hoặc bắt đầu bằng `'RULE'` (ví dụ `'RULE_TRIGGERED'` ở các phiên bản cũ) về `'AUTOMATED'`, còn lại là `'MANUAL'`:
  const normalizedActionType: 'MANUAL' | 'AUTOMATED' =
    rawActionType === 'AUTOMATED' || rawActionType.startsWith('RULE') ? 'AUTOMATED' : 'MANUAL';
  const devId = item.device_id || item.deviceId || fallbackDeviceId; // Ưu tiên đọc khóa `device_id` (`snake_case`), rồi tới `deviceId` (`camelCase`), cuối cùng mới dùng `fallbackDeviceId`.
  const trigBy = item.triggered_by ?? item.triggeredBy; // Dùng toán tử `??` giữ nguyên `undefined`/`null` khi lệnh bấm nút vật lý từ mạch, hoặc lấy `userId` nếu có.
  const cmdPayload = item.command_payload || item.commandPayload || {}; // Hợp nhất `command_payload` / `commandPayload`, fallback `{}` để `Object.entries` không bao giờ lỗi.
  const synced = Boolean(item.is_synced_from_offline ?? item.isSyncedFromOffline ?? false); // Chuẩn hóa cờ đồng bộ offline từ `is_synced_from_offline` hoặc `isSyncedFromOffline` về `boolean`.
  const created = item.created_at || item.createdAt || ''; // Lấy chuỗi thời gian ISO từ `created_at` hoặc `createdAt`, fallback `''` nếu thiếu.

  // Trả về object mới giữ lại các trường gốc (`...item`) và điền đồng bộ cả khóa `snake_case` lẫn `camelCase` để mọi consumer/test đều đọc được:
  return {
    ...item, // Bảo toàn các trường mở rộng khác đã gắn thêm như `id`, `device_name`, `space_name`.
    device_id: devId, // Ghi khóa định danh thiết bị chuẩn `snake_case` cho toàn bộ UI và hook của Feature F06.
    deviceId: devId, // Đồng bộ thêm khóa `camelCase` để giữ tương thích ngược nếu component hoặc test đọc theo DTO B06.
    triggered_by: trigBy, // Lưu ID người kích hoạt (dùng trong `formatAuditPayload.ts` để phân biệt `'Thủ công'` vs `'Thủ công / thiết bị'`).
    triggeredBy: trigBy, // Đồng bộ thêm khóa `camelCase` cho `triggeredBy` nhằm bảo toàn tương thích hai chiều.
    action_type: normalizedActionType, // Lưu nguồn kích hoạt lệnh đã chuẩn hóa chặt về `'MANUAL' | 'AUTOMATED'` cho UI F06.
    actionType: normalizedActionType, // Đồng bộ thêm khóa `camelCase` cho `actionType` sau khi đã quy các biến thể `RULE*` về `'AUTOMATED'`.
    command_payload: cmdPayload, // Lưu payload JSON lệnh điều khiển (ví dụ `{ power: "ON" }`) dưới khóa `snake_case`.
    commandPayload: cmdPayload, // Đồng bộ thêm khóa `camelCase` cho `commandPayload` để không bị mất dữ liệu khi truy cập chéo.
    is_synced_from_offline: synced, // Lưu cờ bản ghi được đẩy bù từ bộ nhớ Flash offline của ESP32 sau khi có mạng lại.
    isSyncedFromOffline: synced, // Đồng bộ thêm khóa `camelCase` cho `isSyncedFromOffline` dưới dạng boolean chuẩn.
    created_at: created, // Lưu timestamp tạo bản ghi dưới khóa `snake_case` để `useAuditLogs` sắp xếp và `auditRow` định dạng giờ.
    createdAt: created, // Đồng bộ thêm khóa `camelCase` cho `createdAt` khớp với trường gốc từ API B06.
  };
}

export function normalizeTelemetryLogItem(
  item: TelemetryLogItem, // Bản ghi chỉ số cảm biến thô nhận từ endpoint `GET /api/v1/devices/{id}/telemetry` của B06.
  fallbackDeviceId = '' // ID thiết bị dự phòng truyền từ ngữ cảnh gọi API phòng trường hợp payload thiếu trường `deviceId`.
): TelemetryLogItem {
  const devId = item.device_id || item.deviceId || fallbackDeviceId; // Hợp nhất khóa định danh thiết bị từ hai quy ước đặt tên (`snake_case`/`camelCase`) hoặc fallback.
  const synced = Boolean(item.is_synced_from_offline ?? item.isSyncedFromOffline ?? false); // Chuẩn hóa cờ đồng bộ bù từ bộ nhớ Flash offline về kiểu `boolean` chặt chẽ.
  const created = item.created_at || item.createdAt || ''; // Hợp nhất chuỗi thời gian ISO từ `created_at` hoặc `createdAt`, fallback về chuỗi rỗng `''`.

  // Trả về bản sao `TelemetryLogItem` đã đồng bộ song song cả `snake_case` và `camelCase`:
  return {
    ...item, // Giữ nguyên các trường mở rộng sẵn có trên object (`id`, `device_name`, `space_name`).
    device_id: devId, // Ghi khóa định danh thiết bị chuẩn `snake_case` để UI và hook của F06 đọc thống nhất.
    deviceId: devId, // Ghi thêm khóa định danh `camelCase` để bảo toàn tương thích với DTO gốc của B06.
    payload: item.payload || {}, // Đảm bảo `payload` luôn là một object hợp lệ (`{}` nếu server trả null) trước khi truyền vào `describeAuditPayload`.
    is_synced_from_offline: synced, // Cờ đồng bộ bù offline chuẩn `snake_case` dùng để hiển thị huy hiệu đồng bộ offline trên bảng.
    isSyncedFromOffline: synced, // Đồng bộ khóa `camelCase` `isSyncedFromOffline` dưới dạng giá trị boolean chuẩn.
    created_at: created, // Timestamp chuẩn `snake_case` dùng cho bước sắp xếp mới nhất lên đầu và hiển thị giờ VN.
    createdAt: created, // Đồng bộ thêm khóa `camelCase` `createdAt` để mọi consumer hoặc test đều đọc được nhất quán.
  };
}
```

---

## 2. `formatAuditPayload.ts` — Dịch JSON Nhật ký sang tiếng Việt & Định dạng giờ `UTC+7`

```ts
// ============================================================================
// FILE: frontend/src/features/energy/utils/formatAuditPayload.ts
// Móc nối: Được `AuditLogsTable.tsx` gọi qua `auditRow(log)` cho từng dòng trong bảng Nhật ký điều khiển & Cảm biến,
// biến payload JSON thô thành mô tả tiếng Việt thân thiện và khóa múi giờ hiển thị tại `Asia/Ho_Chi_Minh`.
// ============================================================================
import type { ActionLogItem, TelemetryLogItem } from '../types'; // Nhập hai kiểu dữ liệu nhật ký từ `../types` để hàm `auditRow` nhận union `ActionLogItem | TelemetryLogItem`.

// Từ điển ánh xạ tên khóa kỹ thuật của cảm biến/servo trong payload JSON sang cặp `[Nhãn tiếng Việt, Đơn vị đo]`:
const metrics: Record<string, [string, string]> = {
  temperature: ['Nhiệt độ', '°C'], // Cảm biến nhiệt độ DHT/DS18B20 -> hiển thị `"Nhiệt độ 29,5 °C"` kèm đơn vị độ C chuẩn.
  humidity: ['Độ ẩm', '%'], // Cảm biến độ ẩm không khí -> hiển thị `"Độ ẩm 72 %"` với dấu phẩy thập phân chuẩn Việt Nam.
  gas_ppm: ['Nồng độ khí gas', 'ppm'], // Cảm biến khí gas MQ-2 -> hiển thị `"Nồng độ khí gas 320 ppm"` phục vụ giám sát rò rỉ gas.
  light_lux: ['Độ rọi', 'lux'], // Cảm biến ánh sáng dùng khóa `light_lux` -> hiển thị `"Độ rọi 450 lux"` theo đơn vị cường độ sáng.
  lux: ['Độ rọi', 'lux'], // Hỗ trợ thêm biến thể khóa ngắn `lux` từ một số firmware/template cảm biến ánh sáng.
  angle: ['Góc quay', '°'], // Động cơ Servo (mở cửa/rèm) dùng góc quay -> hiển thị `"Góc quay 90 °"` theo đơn vị độ góc.
};

// Hàm dịch một object `payload` (`Record<string, unknown>`) thành mảng các dòng mô tả tiếng Việt dễ đọc cho người dùng cuối:
export function describeAuditPayload(payload: Record<string, unknown>): string[] {
  // Duyệt từng cặp `[key, value]` trong JSON payload và ánh xạ qua các nhánh quy tắc ưu tiên từ đặc thù đến tổng quát:
  return Object.entries(payload).map(([key, value]) => {
    if (key === 'power' && value === 'ON') return 'Bật thiết bị'; // Nhánh 1a: lệnh nguồn `{ power: "ON" }` (đèn, quạt, bơm, rơ-le) -> dịch thành `"Bật thiết bị"`.
    if (key === 'power' && value === 'OFF') return 'Tắt thiết bị'; // Nhánh 1b: lệnh nguồn `{ power: "OFF" }` -> dịch thành `"Tắt thiết bị"`.
    // Nhánh 2a: lệnh kích hoạt còi báo động (`BEEP`) có thể nằm ở nhiều khóa (`state`, `power`, `alert`, `sound`, `mode`) tùy template còi:
    if (['state', 'power', 'alert', 'sound', 'mode'].includes(key) && value === 'BEEP')
      return 'Bật còi'; // Dịch thống nhất mọi biến thể khóa mang giá trị `'BEEP'` thành `"Bật còi"`.
    // Nhánh 2b: lệnh tắt còi báo động (`SILENT`) trên cùng tập 5 khóa có thể gặp:
    if (['state', 'power', 'alert', 'sound', 'mode'].includes(key) && value === 'SILENT')
      return 'Tắt còi'; // Dịch thống nhất mọi biến thể khóa mang giá trị `'SILENT'` thành `"Tắt còi"`.
    // Nhánh 3a: cảm biến chuyển động PIR/Radar có thể gửi `'DETECTED'`, `true` hoặc số `1` khi có người:
    if (key === 'motion' && (value === 'DETECTED' || value === true || value === 1))
      return 'Phát hiện chuyển động'; // Chuẩn hóa cả 3 kiểu giá trị phát hiện chuyển động thành `"Phát hiện chuyển động"`.
    // Nhánh 3b: trạng thái hết chuyển động của cảm biến PIR/Radar có thể là `'CLEAR'`, `false` hoặc số `0`:
    if (key === 'motion' && (value === 'CLEAR' || value === false || value === 0))
      return 'Không có chuyển động'; // Chuẩn hóa cả 3 kiểu giá trị an toàn thành `"Không có chuyển động"`.
    const metric = metrics[key]; // Tra cứu từ điển `metrics` xem `key` có phải là thông số đo đạc đã biết (nhiệt độ, độ ẩm, gas, lux, góc quay) hay không.
    // Nhánh 4: Nếu khóa có trong từ điển `metrics` VÀ giá trị là số thực hữu hạn (`Number.isFinite` loại bỏ `NaN`/`Infinity`):
    if (metric && typeof value === 'number' && Number.isFinite(value)) {
      return metric[0] + ' ' + value.toLocaleString('vi-VN') + ' ' + metric[1]; // Định dạng số theo locale `'vi-VN'` (dấu phẩy thập phân, ví dụ `29,5`) kèm nhãn và đơn vị.
    }
    // Nhánh 5 (Fallback cho khóa lạ hoặc giá trị không phải số hữu hạn): xử lý riêng kiểu `object` để tránh hiển thị chuỗi vô nghĩa `"[object Object]"`:
    const readable =
      typeof value === 'object' // Kiểm tra xem `value` có phải kiểu `object` (bao gồm cả `null` trong JS) hay không:
        ? value === null // Vì `typeof null === 'object'` trong JavaScript, phải tách riêng trường hợp `value === null`:
          ? 'chưa có giá trị' // Nếu là `null`, hiển thị chữ tiếng Việt `'chưa có giá trị'` thay vì `'null'`.
          : 'xem chi tiết' // Nếu là object/mảng lồng nhau (ví dụ `{ r: 255, g: 0 }`), gợi ý `'xem chi tiết'` để người dùng bấm mở khối JSON thô `<details>`.
        : String(value); // Với chuỗi hoặc boolean chưa khớp nhánh trên, chuyển trực tiếp thành chuỗi bằng `String(value)`.
    return (metric?.[0] ?? key) + ' · ' + readable; // Dùng tên tiếng Việt nếu có trong `metrics` (trường hợp giá trị không phải number), ngược lại giữ tên khóa gốc nối với `readable`.
  });
}

// ============================================================================
// BỘ ĐỊNH DẠNG NGÀY GIỜ `Intl.DateTimeFormat` CỐ ĐỊNH MÚI GIỜ VIỆT NAM (`Asia/Ho_Chi_Minh`)
// Tại sao khởi tạo ở cấp module: Tạo `Intl.DateTimeFormat` tốn chi phí khởi tạo locale ICU; tạo 1 lần dùng chung cho mọi dòng bảng rất nhanh,
// đồng thời ép `timeZone: 'Asia/Ho_Chi_Minh'` đảm bảo giờ nhật ký luôn hiển thị đúng UTC+7 kể cả khi máy người dùng đặt sai múi giờ hệ điều hành.
// ============================================================================
const clock = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'medium', // Hiển thị ngày tháng gọn theo chuẩn Việt Nam (ví dụ `"15 thg 4, 2026"`).
  timeStyle: 'medium', // Hiển thị đầy đủ giờ:phút:giây (ví dụ `"14:32:05"`) để đối chiếu chính xác từng lệnh điều khiển.
  timeZone: 'Asia/Ho_Chi_Minh', // Khóa cứng múi giờ `UTC+7` đồng bộ với bộ lọc ngày `+07:00` trong `useAuditLogs.ts`.
});

// Hàm tổng hợp toàn bộ thông tin đã định dạng cho 1 dòng trong `AuditLogsTable.tsx` từ `ActionLogItem | TelemetryLogItem`:
export function auditRow(log: ActionLogItem | TelemetryLogItem) {
  const command = 'command_payload' in log; // Dùng toán tử `in` (TypeScript type guard) để phân biệt `ActionLogItem` (`command = true`) với `TelemetryLogItem` (`command = false`).
  const payload = command ? log.command_payload : log.payload; // Trích đúng object payload tương ứng (`command_payload` cho lệnh điều khiển, `payload` cho dữ liệu cảm biến).
  const date = new Date(log.created_at); // Chuyển chuỗi thời gian ISO `created_at` sang đối tượng `Date` để kiểm tra tính hợp lệ và định dạng.
  // Kiểm tra `Number.isFinite(date.getTime())` trước khi gọi `clock.format(date)` vì truyền `Invalid Date` vào `Intl.DateTimeFormat.format()` sẽ ném `RangeError`:
  const time = Number.isFinite(date.getTime()) ? clock.format(date) : 'Chưa rõ thời điểm';
  // Phân biệt 3 nguồn gốc kích hoạt cho dòng lệnh điều khiển (`command === true`; nếu là telemetry thì `source` mang giá trị `false` để UI ẩn cột Nguồn):
  const source =
    command && // Chỉ tính nhãn nguồn kích hoạt khi dòng hiện tại là `ActionLogItem` (nếu là `TelemetryLogItem` thì giữ `false` để UI ẩn badge Nguồn).
    (log.action_type === 'AUTOMATED' // Nhánh 1: nếu `action_type === 'AUTOMATED'`, lệnh do Rule tự động kích hoạt -> `'Luật tự động'`.
      ? 'Luật tự động'
      : log.triggered_by // Nhánh 2: nếu `action_type === 'MANUAL'` và có `triggered_by` (UUID người dùng bấm nút trên Web) -> `'Thủ công'`.
        ? 'Thủ công'
        : 'Thủ công / thiết bị'); // Nhánh 3: `MANUAL` nhưng `triggered_by` rỗng/null -> người dùng bấm nút vật lý trực tiếp trên mạch phần cứng -> `'Thủ công / thiết bị'`.
  // Trả về gói dữ liệu trình bày hoàn chỉnh cho một hàng của `AuditLogsTable`:
  return { command, payload, time, source, content: describeAuditPayload(payload) };
}
```
