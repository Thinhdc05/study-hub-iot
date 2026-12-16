# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `spaceMeta.ts` & `overview.ts`

Hai file tiện ích thuần (pure functions, không phụ thuộc React hook hay Zustand state) đặt tại `frontend/src/features/dashboard/utils/` đảm nhiệm toàn bộ tầng xử lý và suy diễn dữ liệu cho Dashboard: `spaceMeta.ts` giải quyết bài toán phân giải tên Phòng (`spaceName`) & tên Ngôi nhà (`systemName`) theo **3 tầng dự phòng** (`spaces` -> `gateways` -> `fallback`) phục vụ modal tùy chỉnh (`CustomizeDashboardModal` / `CustomizeDevicesTab`); trong khi `overview.ts` đóng vai trò "bộ não" biến đổi dữ liệu thô (`devices`, `gateways`, `spaces`, `widgets`, `usages`, `daily`, `ota`) thành chuỗi ngày Việt Nam (`weekDates`), biểu đồ 7 ngày (`weeklyBars`), số đo cảm biến (`readings`), mô hình thiết bị thống nhất (`deviceRow` kèm suy diễn góc `servo`, trạng thái `stale`/`unknown`/`pending`), view-model toàn trang (`buildOverview`) và 5 sự kiện gần nhất (`recentEvents`).

## 1. `spaceMeta.ts` — Phân giải Phòng & Hệ thống theo 3 tầng dự phòng

Vì bảng `dashboard_widgets` ở Backend chỉ lưu `deviceId` (không lưu kèm `spaceName` hay `systemName`), hàm `resolveDeviceSpaceMeta` thực hiện chuỗi tra cứu 3 tầng từ `spaces`, `systems` và `gateways` để đảm bảo mỗi thiết bị luôn được gom nhóm đúng phòng và đúng ngôi nhà ngay cả khi một trong các danh sách chưa kịp tải đủ hoặc thiết bị chưa được gán phòng.

```ts
// ============================================================================
// CỤM IMPORT: Kiểu dữ liệu Thiết bị/Gateway, Phòng/Hệ thống và Kết quả `SpaceMeta`
// Móc nối: Nhận đầu vào từ `useDevicesStore` (`Device`, `Controller`) và `useDashboardOverview` (`SpaceResponse`, `SystemResponse`) để trả về `SpaceMeta` cho `CustomizeDevicesTab`.
// ============================================================================
import type { Controller, Device } from '../../devices/types'; // Nhập kiểu `Device` (chứa `spaceId` và `controllerId`) và `Controller` (chứa `id`, `spaceId` và `spaceName` đã enrich hoặc từ Backend).
import type { SpaceResponse, SystemResponse } from '../../systems/types'; // Nhập kiểu DTO `SpaceResponse` (chứa `id`, `name`, `systemId`) và `SystemResponse` (chứa `id`, `name`) đã tải từ phân hệ `systems`.
import type { SpaceMeta } from '../types'; // Nhập kiểu đầu ra `SpaceMeta` gồm 4 trường chuỗi bắt buộc: `{ spaceId, spaceName, systemId, systemName }`.

// ============================================================================
// HÀM `resolveDeviceSpaceMeta`: Chuỗi tra cứu 3 tầng (Space -> Gateway -> Fallback)
// ============================================================================
export function resolveDeviceSpaceMeta( // Khai báo và xuất hàm thuần `resolveDeviceSpaceMeta` nhận thiết bị mục tiêu cùng các danh sách tham chiếu để trả về `SpaceMeta`.
  device: Device, // Tham số 1: đối tượng thiết bị cần xác định tên phòng và tên ngôi nhà chủ quản.
  spaces: SpaceResponse[], // Tham số 2: danh sách toàn bộ phòng đã nạp từ API `/systems/{id}/spaces` (nguồn ưu tiên số 1).
  systems: SystemResponse[], // Tham số 3: danh sách toàn bộ ngôi nhà (`System`) dùng để tra tên nhà từ `systemId` hoặc fallback sang nhà đầu tiên.
  gateways: Controller[] = [] // Tham số 4: danh sách toàn bộ Gateway (`Controller`), mặc định mảng rỗng `[]` nếu caller không truyền, dùng làm tầng dự phòng số 2.
): SpaceMeta { // Khai báo kiểu trả về bắt buộc `SpaceMeta` để đảm bảo cả 3 nhánh trả về luôn đủ 4 trường.
  const spaceId = device.spaceId || 'unassigned'; // Lấy `device.spaceId`; nếu thiết bị mới claim hoặc độc lập chưa có phòng (`null`/`undefined`/`''`) thì gán khóa tạm `'unassigned'`.

  // --------------------------------------------------------------------------
  // TẦNG 1 (Ưu tiên cao nhất): Tra trực tiếp `spaceId` trong mảng `spaces` đã tải từ API `/systems/{id}/spaces`
  // --------------------------------------------------------------------------
  const foundSpace = spaces.find((s) => s.id === spaceId); // Tìm bản ghi phòng khớp chính xác `s.id === spaceId` trong danh sách `spaces`.
  if (foundSpace) { // Nếu tìm thấy phòng trong `spaces` (trường hợp chuẩn khi dữ liệu `systems` và `spaces` đã tải đầy đủ):
    const foundSys = systems.find((sys) => sys.id === foundSpace.systemId); // Từ `foundSpace.systemId`, tra ngược ngôi nhà tương ứng trong mảng `systems` để lấy tên nhà chính xác.
    return { // Trả về `SpaceMeta` đầy đủ thông tin chuẩn được phân giải trực tiếp từ Tầng 1 (`spaces` + `systems`):
      spaceId: foundSpace.id, // Giữ nguyên ID chính thức của phòng vừa tìm được trong danh sách `spaces` do API `/systems/{id}/spaces` trả về.
      spaceName: foundSpace.name, // Lấy tên phòng hiển thị trực tiếp cho người dùng trong giao diện tùy chỉnh (VD: `"Phòng khách"`, `"Phòng ngủ"`).
      systemId: foundSpace.systemId, // Lấy ID ngôi nhà chủ quản chứa phòng này để hỗ trợ gom nhóm các phòng theo từng ngôi nhà.
      systemName: foundSys?.name || systems[0]?.name || 'Hệ thống chính', // Ưu tiên tên ngôi nhà khớp `foundSys?.name`; nếu chưa thấy thì fallback sang tên nhà đầu tiên `systems[0]?.name` hoặc `'Hệ thống chính'`.
    };
  }

  // --------------------------------------------------------------------------
  // TẦNG 2 (Dự phòng qua Gateway): Khi `spaces` chưa có phòng khớp, tận dụng `ControllerResponse.spaceName` từ Gateway quản lý thiết bị
  // --------------------------------------------------------------------------
  const foundGw = gateways.find( // Tìm Gateway có liên quan tới thiết bị trong mảng `gateways` theo 1 trong 2 điều kiện:
    (g) => g.id === device.controllerId || (g.spaceId && g.spaceId === spaceId) // Khớp trực tiếp `g.id === device.controllerId` (Gateway chứa thiết bị) hoặc khớp gián tiếp qua cùng `spaceId` (khi `g.spaceId` khác rỗng).
  );
  if (foundGw?.spaceName) { // Nếu tìm được Gateway và Gateway đó có sẵn `spaceName` (do Backend `ControllerResponse` trả về hoặc `enrichController` gắn thêm):
    return { // Trả về `SpaceMeta` khôi phục tên phòng từ Tầng 2 dựa vào `spaceName` gắn trên Gateway:
      spaceId, // Giữ `spaceId` đã chuẩn hóa ở đầu hàm (hoặc `'unassigned'` nếu thiết bị thiếu `spaceId`).
      spaceName: foundGw.spaceName, // Dùng `spaceName` của Gateway làm tên phòng hiển thị để giao diện không bị lộ UUID thô.
      systemId: systems[0]?.id || 'default', // Vì `Controller` không giữ trực tiếp `systemId`, tạm gán ID của ngôi nhà đầu tiên hoặc `'default'`.
      systemName: systems[0]?.name || 'Hệ thống chính', // Tương tự `systemId`, tạm dùng tên của ngôi nhà đầu tiên trong `systems` hoặc chuỗi `'Hệ thống chính'` làm nhãn nhà.
    };
  }

  // --------------------------------------------------------------------------
  // TẦNG 3 (Fallback cuối cùng): Không tìm thấy tên phòng ở cả `spaces` lẫn `gateways`
  // --------------------------------------------------------------------------
  return { // Trả về cấu trúc `SpaceMeta` an toàn tuyệt đối để UI không bao giờ bị crash hoặc mất nhóm thiết bị:
    spaceId, // Giữ nguyên khóa nhóm `spaceId` (`'unassigned'` hoặc UUID phòng chưa tra được tên).
    spaceName: spaceId === 'unassigned' ? 'Chưa phân phòng' : spaceId, // Nếu khóa là `'unassigned'` thì hiển thị nhãn tiếng Việt `'Chưa phân phòng'`; ngược lại giữ tạm chuỗi `spaceId` để phân biệt các nhóm phòng khác nhau.
    systemId: systems[0]?.id || 'default', // Fallback `systemId` sang ngôi nhà đầu tiên trong `systems` hoặc chuỗi `'default'`.
    systemName: systems[0]?.name || 'Hệ thống chính', // Fallback `systemName` sang tên ngôi nhà đầu tiên trong danh sách `systems` hoặc nhãn mặc định `'Hệ thống chính'`.
  };
}
```

## 2. `overview.ts` (Phần A) — Chuỗi ngày `weekDates`, Biểu đồ `weeklyBars` & Đọc số đo `readings`

Nửa đầu của `overview.ts` nhập các kiểu dữ liệu & hàm hỗ trợ liên phân hệ, tạo dải 7 ngày gần nhất theo múi giờ Việt Nam (`Asia/Ho_Chi_Minh`), tổng hợp chiều cao cột biểu đồ điện năng 7 ngày (bảo toàn giá trị `null` khi thiếu dữ liệu thay vì giả `0`) và trích xuất danh sách chuỗi số đo cảm biến từ `state.reported` của Device Shadow.

```ts
// ============================================================================
// CỤM IMPORT: Kiểu dữ liệu Devices, Energy, OTA, Systems, Dashboard & Helper định dạng/OTA
// Móc nối: Kết nối giữa dữ liệu thô của 4 module (`devices`, `energy`, `ota`, `systems`) và giao diện `DashboardOverviewPage`.
// ============================================================================
import type { Controller, Device } from '../../devices/types'; // Nhập kiểu `Controller` (Gateway kèm `isOnline`, `currentVersion`, `spaceId`) và `Device` (kèm `state.reported`, `state.desired`, `driver`, `effectiveAttributes`).
import type { DailyUsagePoint, DeviceUsage } from '../../energy/types'; // Nhập kiểu `DailyUsagePoint` (sản lượng `total_kwh` theo ngày) và `DeviceUsage` (chứa `effective_watts`, `is_over_runtime_alert`, `current_on_duration_seconds`).
import { formatOnBadgeDuration } from '../../energy/utils/energyUtils'; // Nhập hàm định dạng thời lượng bật liên tục (VD: `"15 phút"`, `"2 giờ 10 phút"`) dùng cho thông điệp cảnh báo bật quá giờ.
import { isUpgrade } from '../../ota/versions'; // Nhập hàm so sánh phiên bản SemVer `isUpgrade(current, target)` trả về `true` nếu bản firmware `latest` mới hơn `hub.currentVersion`.
import type { SpaceResponse, SystemResponse } from '../../systems/types'; // Nhập kiểu `SpaceResponse` và `SystemResponse` để lọc phòng theo hệ thống và lấy tên ngôi nhà.
import type { DashboardStats, DashboardWidget } from '../types'; // Nhập kiểu `DashboardStats` (lấy kiểu `recentEvents`) và `DashboardWidget` (lấy danh sách thiết bị được ghim).

// ============================================================================
// HÀM 1: `weekDates(now)` — Sinh mảng 7 ngày `YYYY-MM-DD` theo múi giờ Việt Nam (`Asia/Ho_Chi_Minh`)
// Móc nối: Được `useDashboardInsights` gọi để làm tham số `from`/`to` cho `getDailyUsages` và truyền vào `weeklyBars`.
// ============================================================================
export function weekDates(now = Date.now()) { // Khai báo và xuất hàm `weekDates`, nhận mốc thời gian `now` (mặc định là `Date.now()` giúp dễ truyền giá trị cố định khi viết unit test).
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }); // Dùng locale Thụy Điển `'sv-SE'` vì chuẩn locale này định dạng ngày chính xác theo mẫu ISO `YYYY-MM-DD`, kết hợp ép múi giờ `Asia/Ho_Chi_Minh` (`UTC+7`) để tránh lệch ngày lúc 0h–7h sáng.
  return Array.from({ length: 7 }, (_, i) => date.format(now - (6 - i) * 86400000)); // Tạo mảng 7 phần tử với `i` từ `0` đến `6`, lùi từ `now - 6 ngày` (`86400000` ms/ngày) tới `now` để trả về `[ngày - 6, ..., hôm nay]`.
}

// ============================================================================
// HÀM 2: `weeklyBars(days, series)` — Tổng hợp cột biểu đồ điện năng 7 ngày cho một hoặc nhiều ngôi nhà
// Móc nối: Được `useDashboardInsights` gọi ngay khi nhận kết quả `getDailyUsages` của tất cả nhà trong phạm vi.
// ============================================================================
export function weeklyBars(days: string[], series: DailyUsagePoint[][]) { // Khai báo và xuất hàm `weeklyBars` nhận mảng 7 ngày `days` và mảng 2 chiều `series` (mỗi phần tử là dữ liệu ngày của 1 ngôi nhà).
  const points = days.map((day) => { // Duyệt qua từng ngày `day` (`YYYY-MM-DD`) trong 7 ngày để tính tổng kWh của ngày đó trên toàn bộ các nhà đang chọn:
    const values = series.map((rows) => rows.find((row) => row.date === day)?.total_kwh); // Với mỗi ngôi nhà `rows` trong `series`, tìm điểm dữ liệu khớp `row.date === day` và lấy trường `total_kwh` (có thể `undefined`).
    // Chỉ cộng tổng khi TẤT CẢ ngôi nhà trong phạm vi đều có số `total_kwh` hợp lệ (`typeof v === 'number' && Number.isFinite(v)`):
    // nếu dù chỉ 1 ngôi nhà thiếu dữ liệu ngày đó -> gán `null` thay vì cộng thiếu gây hiểu nhầm sản lượng giảm giả.
    const value = values.every((v) => typeof v === 'number' && Number.isFinite(v))
      ? values.reduce<number>((sum, v) => sum + Number(v), 0) // Cộng dồn toàn bộ `total_kwh` hợp lệ của các ngôi nhà trong phạm vi cho ngày `day` bằng `Array.prototype.reduce`.
      : null; // Trả `null` nếu có ít nhất 1 ngôi nhà chưa có số liệu hợp lệ trong ngày `day`.
    return { day, label: day.slice(5).split('-').reverse().join('/'), value }; // Trả về điểm ngày gồm chuỗi gốc `day`, nhãn trục X gọn `DD/MM` (cắt `YYYY-`, tách `MM-DD`, đảo ngược và nối `'/'`) và tổng `value`.
  });
  const peak = Math.max(...points.map((point) => point.value ?? 0)); // Tìm giá trị lớn nhất `peak` trong 7 ngày (coi `null` như `0` khi tìm max) để làm chuẩn quy đổi chiều cao phần trăm cột (`100%`).
  return points.map((point) => ({ // Ánh xạ lại từng điểm ngày để bổ sung phần trăm chiều cao `height` và chuỗi hiển thị `display`:
    ...point, // Giữ nguyên toàn bộ thuộc tính gốc `{ day, label, value }` của điểm ngày vừa tổng hợp.
    height: peak ? (100 * (point.value ?? 0)) / peak : 0, // Nếu `peak > 0`, quy đổi tỷ lệ `(100 * value) / peak` ra `%`; nếu tất cả đều `0` hoặc `null` (`peak === 0`) thì gán `0` để tránh lỗi chia cho 0 (`NaN`).
    display: point.value?.toLocaleString('vi-VN', { maximumFractionDigits: 3 }) ?? '—', // Định dạng số kWh tối đa 3 chữ số thập phân theo locale Việt Nam; nếu `point.value` là `null` thì hiển thị `'—'`.
  }));
}

// ============================================================================
// HÀM 3: `readings(data)` — Đọc & chuẩn hóa danh sách số đo cảm biến từ `state.reported` của Device Shadow
// Móc nối: Luôn dùng `typeof ... === 'number'` để giữ nguyên giá trị `0` hợp lệ (VD: `0°C`, `0%`, `0 ADC`) thay vì kiểm tra truthy bị bỏ sót số 0.
// ============================================================================
function readings(data: Record<string, unknown> = {}) { // Khai báo hàm nội bộ `readings` nhận object `state.reported` (mặc định `{}` nếu thiết bị chưa từng báo cáo trạng thái).
  const values: string[] = []; // Khởi tạo mảng chuỗi kết quả `values` chứa các số đo đọc được từ cảm biến (một thiết bị như DHT11/DHT22 có thể đẩy cả nhiệt độ lẫn độ ẩm).
  if (typeof data.temperature === 'number') values.push(`${data.temperature}°C`); // Nếu có trường số `temperature` (cảm biến DHT), thêm chuỗi dạng `"28.5°C"` vào mảng `values`.
  if (typeof data.humidity === 'number') values.push(`${data.humidity}% RH`); // Nếu có trường số `humidity` (cảm biến DHT), thêm chuỗi độ ẩm tương đối dạng `"65% RH"`.
  if (typeof data.light_adc === 'number') values.push(`LDR ${data.light_adc} ADC`); // Cảm biến ánh sáng LDR: ưu tiên đọc giá trị ADC thô `light_adc` (12-bit trên ESP32) và hiển thị dạng `"LDR 1850 ADC"`.
  else if (typeof data.light_lux === 'number') // Nếu firmware/mock chỉ gửi trường `light_lux` mà không gửi kèm giá trị ADC thô `light_adc`:
    values.push(`LDR ${Math.round(data.light_lux / 10)}%`); // Quy đổi xấp xỉ `light_lux / 10` làm tròn sang phần trăm ánh sáng `"LDR XX%"`.
  if (typeof data.gas_adc === 'number') values.push(`MQ-2 ${data.gas_adc} ADC`); // Cảm biến khí gas/khói MQ-2: ưu tiên giá trị thô `gas_adc` và hiển thị dạng `"MQ-2 420 ADC"`.
  else if (typeof data.gas_ppm === 'number') values.push(`MQ-2 ${Math.round(data.gas_ppm / 100)}%`); // Nếu không có `gas_adc` mà có `gas_ppm`, quy đổi `gas_ppm / 100` làm tròn sang phần trăm `"MQ-2 XX%"`.
  if (data.motion === 'DETECTED' || data.motion === true || data.motion === 1) // Hỗ trợ đa dạng kiểu payload cảm biến chuyển động PIR (`'DETECTED'`, boolean `true`, hoặc số `1`):
    values.push('Có chuyển động'); // Đẩy nhãn tiếng Việt `'Có chuyển động'` vào mảng kết quả khi cảm biến PIR phát hiện có người di chuyển.
  if (data.motion === 'CLEAR' || data.motion === false || data.motion === 0) // Tương tự cho trạng thái không chuyển động (`'CLEAR'`, boolean `false`, hoặc số `0` — xử lý tường minh số `0`):
    values.push('Không chuyển động'); // Đẩy nhãn tiếng Việt `'Không chuyển động'` vào mảng kết quả khi vùng quét của cảm biến PIR yên tĩnh.
  return values; // Trả về mảng các chuỗi số đo đã chuẩn hóa để hàm `deviceRow` ghép nối bằng dấu `' · '`.
}
```

## 3. `overview.ts` (Phần B) — Mô hình `deviceRow` (Suy diễn Servo, Stale, Pending) & `buildOverview`

Phần trọng tâm của `overview.ts` chuẩn hóa mọi loại thiết bị (`sensor`, `buzzer`, `servo`, `switch`) thành một cấu trúc `DeviceRow` thống nhất (bao gồm cả suy diễn trạng thái `on` của `servo` từ góc `reported.angle` so với `closeAngle` khi chưa có `reported.power`, phát hiện `stale`/`unknown`/`pending` và tính `disabled` / `action`), sau đó `buildOverview` gom toàn bộ dữ liệu vào `rooms`, `pinned`, `attention`, `running`, `watts`, `total`, `online`.

```ts
// ============================================================================
// HÀM 4: `deviceRow(device, gateway, room)` — Biến đổi `Device` thành mô hình hàng điều khiển thống nhất `DeviceRow`
// Móc nối: Được `buildOverview` gọi cho từng thiết bị trong phạm vi lọc; kiểu trả về `DeviceRow` được xuất cho `useDashboardOverview`, `ControlRows` và `RoomDrawer`.
// ============================================================================
function deviceRow(device: Device, gateway: Controller | undefined, room: string) { // Khai báo hàm nội bộ `deviceRow` nhận `Device`, `Controller` quản lý (có thể `undefined`) và tên phòng `room`.
  const driver = (device.driver || device.template?.driver || '').toUpperCase(); // Lấy mã driver của thiết bị (ưu tiên `device.driver`, fallback sang `device.template?.driver`), chuẩn hóa chữ HOA để kiểm tra từ khóa không lệ thuộc casing.
  const sensor = (device.type ?? device.template?.type) === 'SENSOR'; // Xác định thiết bị là cảm biến (`true`) hay thiết bị chấp hành (`false`), ưu tiên `device.type` rồi mới tới `device.template?.type`.
  // Phân loại chính xác thiết bị vào 1 trong 4 kiểu hành vi UI (`'sensor' | 'buzzer' | 'servo' | 'switch'`):
  const kind: 'sensor' | 'buzzer' | 'servo' | 'switch' = sensor
    ? 'sensor' // Nhánh 1: nếu `type === 'SENSOR'` -> `'sensor'` (chỉ hiển thị số đo, không có nút bật/tắt).
    : driver.includes('BUZZER') // Nhánh 2: nếu driver chứa `'BUZZER'` -> `'buzzer'` (còi báo kích xung, nút hiện "Kêu còi").
      ? 'buzzer' // Trả về loại thiết bị `'buzzer'` để gửi xung bật 1 giây và không kiểm tra trạng thái lệch `pending`/`unknown`.
      : driver.includes('SERVO') // Nhánh 3: nếu driver chứa `'SERVO'` -> `'servo'` (động cơ đóng/mở theo góc, nút hiện "Đóng"/"Mở").
        ? 'servo' // Trả về loại thiết bị `'servo'` để kích hoạt logic suy diễn góc `reported.angle` và nhãn nút `'Đóng'`/`'Mở'`.
        : 'switch'; // Nhánh 4 (mặc định): công tắc/relay thông thường (`'switch'`, nút hiện "Tắt"/"Bật").
  const power = device.state?.reported?.power; // Đọc trạng thái nguồn thực tế `reported.power` (`'ON'` / `'OFF'` / `undefined`) từ Device Shadow.
  const angle = device.state?.reported?.angle; // Đọc góc hiện tại `reported.angle` từ Device Shadow (dành cho thiết bị `servo`).
  const rawCloseAngle = Number(device.effectiveAttributes?.closeAngle ?? device.attributes?.closeAngle ?? 0); // Đọc cấu hình góc đóng `closeAngle` (ưu tiên `effectiveAttributes` đã hợp nhất từ template, fallback sang `attributes` rồi `0`) và ép sang kiểu số.
  const closeAngle = Number.isFinite(rawCloseAngle) ? rawCloseAngle : 0; // Bảo vệ khỏi `NaN`/`Infinity` nếu cấu hình `closeAngle` bị nhập chuỗi hỏng: fallback về `0` độ.
  const hasAngle = kind === 'servo' && typeof angle === 'number' && Number.isFinite(angle); // Xác nhận thiết bị là `'servo'` và đang có số đo góc `reported.angle` hợp lệ (`number` hữu hạn) để suy diễn trạng thái đóng/mở.
  // Suy diễn trạng thái đang bật/mở (`on`) từ `reported.power` hoặc từ góc `reported.angle` của động cơ servo:
  // Nếu `reported.power === 'ON'` thì chắc chắn thiết bị đang bật (`true`), ngược lại với servo chưa báo `'OFF'` sẽ so sánh `angle > closeAngle`.
  const on = power === 'ON' || (power !== 'OFF' && hasAngle && angle > closeAngle);
  const stale = !gateway?.isOnline || device.status === 'INACTIVE'; // Dữ liệu bị coi là cũ/không tin cậy (`stale`) nếu Gateway quản lý đang ngoại tuyến (`!gateway?.isOnline`) hoặc thiết bị bị vô hiệu hóa (`device.status === 'INACTIVE'`).
  const unknown = power !== 'ON' && power !== 'OFF' && !hasAngle; // Thiết bị có trạng thái chưa rõ (`unknown`) khi chưa từng báo cáo `reported.power` hợp lệ (`'ON'`/`'OFF'`) lẫn `reported.angle` hợp lệ (VD: thiết bị mới tạo).
  const reportedPower = power ?? (hasAngle ? (on ? 'ON' : 'OFF') : undefined); // Chuẩn hóa `reportedPower`: giữ `power` nếu có; nếu là `servo` chỉ báo `angle` thì quy đổi `on` thành `'ON'`/`'OFF'` để đối chiếu đồng bộ với `desired.power`.
  // Xác định trạng thái đang chờ phần cứng xác nhận (`pending` — `desired` đã gửi khác `reported` hiện tại):
  const pending =
    !sensor && // Cảm biến không nhận lệnh điều khiển nên không bao giờ ở trạng thái `pending`.
    kind !== 'buzzer' && // Còi bấm xung không giữ trạng thái `ON`/`OFF` lâu dài nên bỏ qua kiểm tra lệch Shadow `pending`.
    !!device.state?.desired?.power && // Thiết bị phải đang có giá trị lệnh mong muốn `desired.power` khác rỗng/undefined trước khi so sánh.
    device.state.desired.power !== reportedPower; // Và `desired.power` phải thực sự khác `reportedPower` (nếu mạch đã ACK khớp nhau thì hết `pending`).
  // Tạo payload lệnh mặc định khi người dùng bấm nút hành động trên hàng thiết bị:
  const command =
    kind === 'buzzer' ? { power: 'ON', durationMs: 1000 } : { power: on ? 'OFF' : 'ON' }; // Còi luôn phát xung bật 1000 ms (1 giây); công tắc và servo gửi lệnh đảo chiều trạng thái `on` hiện tại.
  return { // Trả về object `DeviceRow` đã chuẩn hóa toàn bộ cờ trạng thái, lệnh và nhãn hiển thị cho UI:
    id: device.id, // Định danh duy nhất của thiết bị dùng làm React `key` và tham số gọi `executeDeviceCommand`.
    name: device.name, // Tên hiển thị của thiết bị do người dùng đặt trong hệ thống (VD: `"Đèn phòng khách"` hoặc `"Cửa cuốn"`).
    room, // Tên phòng đã phân giải (hoặc `'Chưa phân phòng'`), dùng hiển thị phụ chú và sắp xếp theo phòng khi `groupBySpace === true`.
    driver, // Mã driver chuẩn hóa chữ HOA để nhận diện phần cứng (VD: `"RELAY_DIGITAL"`, `"SERVO_SG90"`, `"DHT22"`).
    sensor, // Cờ boolean cho biết thiết bị là cảm biến (`true`) hay thiết bị chấp hành (`false`).
    kind, // Loại chi tiết `'sensor' | 'buzzer' | 'servo' | 'switch'` để chọn icon và nhãn nút phù hợp.
    on, // Trạng thái bật/mở hiện tại đã được suy diễn chính xác (kể cả suy diễn từ góc `angle > closeAngle` của servo).
    stale, // Cờ dữ liệu cũ (`true` nếu Gateway offline hoặc thiết bị `INACTIVE`), UI sẽ làm mờ và không cộng vào thiết bị đang bật.
    unknown, // Cờ chưa rõ trạng thái (`true` nếu thiếu cả `reported.power` lẫn `reported.angle`).
    pending, // Cờ đang chờ mạch xác nhận (`desired.power !== reportedPower`), UI hiện trạng thái chờ và khóa bấm trùng.
    command, // Payload lệnh sẵn sàng truyền cho `executeDeviceCommand` khi người dùng bấm nút.
    disabled: stale || pending || (kind !== 'buzzer' && unknown), // Khóa nút điều khiển nếu `stale` (mất mạng/vô hiệu), đang `pending` (chờ ACK), hoặc chưa rõ trạng thái (`unknown`, ngoại trừ `buzzer` cho phép bấm kêu còi).
    reading: readings(device.state?.reported).join(' · '), // Gom tất cả số đo cảm biến từ `state.reported` và nối lại bằng ký tự `' · '` (VD: `"28°C · 65% RH"`).
    action: // Nhãn hành động hiển thị động trên nút bấm điều khiển tùy thuộc vào `kind` và trạng thái `on`:
      kind === 'buzzer' ? 'Kêu còi' : kind === 'servo' ? (on ? 'Đóng' : 'Mở') : on ? 'Tắt' : 'Bật', // Quy ước nhãn nút: Còi bấm xung -> `'Kêu còi'`; Động cơ Servo -> `'Đóng'`/`'Mở'`; Công tắc thường -> `'Tắt'`/`'Bật'`.
  };
}
export type DeviceRow = ReturnType<typeof deviceRow>; // Xuất kiểu `DeviceRow` suy diễn tự động từ kết quả hàm `deviceRow` để đồng bộ kiểu giữa `overview.ts`, `useDashboardOverview` và các UI component.

// ============================================================================
// CÁC INTERFACE PHỤC VỤ `buildOverview`: `Attention` (Mục cần chú ý) & `Inventory` (Đầu vào hợp nhất)
// ============================================================================
export interface Attention { // Khai báo và xuất interface `Attention` mô tả một dòng cảnh báo trong khối "Cần chú ý" trên Dashboard.
  id: string; // ID duy nhất của mục cảnh báo (trùng `device.id` hoặc `gateway.id`) dùng làm khóa danh sách React.
  text: string; // Nội dung mô tả sự cố/cảnh báo tiếng Việt (VD: `"Máy bơm đã bật 2 giờ"`, `"Hub Tầng 1 ngoại tuyến"`, `"Hub Tầng 1 có firmware v1.2.0"`).
  action: string; // Nhãn nút hành động đi kèm cảnh báo (`"Tắt ngay"`, `"Kiểm tra"`, hoặc `"Cập nhật"`).
  href?: string; // Đường dẫn điều hướng (dùng cho cảnh báo Gateway offline hoặc cập nhật OTA).
  device?: DeviceRow; // Tham chiếu `DeviceRow` (chỉ có ở cảnh báo thiết bị bật quá giờ để nút `"Tắt ngay"` gửi `{ power: 'OFF' }` trực tiếp và lọc theo `sections.energyAlert`).
}

interface Inventory { // Khai báo interface nội bộ `Inventory` gom đủ 9 tham số đầu vào truyền vào `buildOverview`.
  systems: SystemResponse[]; // Danh sách toàn bộ ngôi nhà (`SystemResponse[]`) dùng để gắn tên nhà cho thẻ phòng khi xem `'ALL'`.
  spaces: SpaceResponse[]; // Danh sách toàn bộ phòng (`SpaceResponse[]`) đã khử trùng từ các ngôi nhà để lọc phạm vi và dựng `rooms`.
  gateways: Controller[]; // Danh sách toàn bộ bộ điều khiển trung tâm (`Controller[]`) để xác định kết nối phòng và cảnh báo OTA/offline.
  devices: Device[]; // Danh sách toàn bộ thiết bị (`Device[]`) kèm Device Shadow (`reported`/`desired`) lấy từ `useDevicesStore`.
  selected: string; // Phạm vi ngôi nhà đang chọn trên header (`'ALL'` để xem gộp toàn bộ, hoặc UUID `systemId` của 1 ngôi nhà).
  widgets: DashboardWidget[]; // Danh sách các widget được người dùng ghim từ `DashboardConfig` (lưu `deviceId` và thứ tự `orderIndex`).
  usages: DeviceUsage[]; // Danh sách thống kê công suất & thời gian bật liên tục từ `useDashboardInsights`.
  latest?: string; // Tag phiên bản firmware mới nhất (`isLatest === true`) lấy từ `otaApi.getFirmwares()`, có thể `undefined` nếu chưa tải xong.
  group: boolean; // Cờ `groupBySpace`: `true` thì sắp xếp widget ghim theo tên phòng tiếng Việt.
}

// ============================================================================
// HÀM 5: `buildOverview(input)` — Bộ não hợp nhất toàn bộ dữ liệu thành View-Model của Dashboard
// ============================================================================
export function buildOverview(input: Inventory) { // Khai báo và xuất hàm thuần `buildOverview` nhận `Inventory` và trả về `{ rooms, pinned, attention, running, watts, total, online }`.
  const { systems, spaces, devices, gateways, selected, widgets, usages, latest, group } = input; // Giải cấu trúc toàn bộ 9 trường từ `input` thành các biến cục bộ để truy cập ngắn gọn trong các bước tổng hợp bên dưới.
  const all = selected === 'ALL'; // Biến boolean đánh dấu chế độ xem gộp tất cả ngôi nhà (`true` khi `selected === 'ALL'`).
  const scope = spaces.filter((space) => all || space.systemId === selected); // Lọc danh sách phòng thuộc phạm vi đang xem: giữ hết nếu `all`, ngược lại chỉ giữ phòng có `space.systemId === selected`.
  const names = new Map(scope.map((space) => [space.id, space.name])); // Tạo `Map` ánh xạ `spaceId -> spaceName` cho các phòng trong `scope` để tra cứu tên phòng và kiểm tra thuộc phạm vi trong O(1).
  const hubs = gateways.filter((g) => all || names.has(g.spaceId ?? '')); // Lọc danh sách Gateway nằm trong phạm vi: giữ hết nếu xem `'ALL'`, hoặc chỉ giữ Gateway có `spaceId` thuộc `names` (Gateway chưa gán phòng sẽ bị loại khi lọc 1 nhà cụ thể).
  const byHub = new Map(hubs.map((hub) => [hub.id, hub])); // Tạo `Map` ánh xạ `gateway.id -> Controller` để mỗi thiết bị tìm nhanh Gateway quản lý trong O(1).
  const rows = new Map<string, DeviceRow>(); // Khởi tạo `Map` lưu toàn bộ `DeviceRow` trong phạm vi theo khóa `device.id` (dùng cho bước ánh xạ `pinned` widgets và đếm `active`).
  const byRoom = new Map<string, DeviceRow[]>(); // Khởi tạo `Map` gom mảng `DeviceRow[]` theo khóa `spaceId` để dựng thẻ phòng ở Bước 2.

  // --------------------------------------------------------------------------
  // BƯỚC 1: Chuẩn hóa từng `Device` trong phạm vi thành `DeviceRow` và gom vào `rows` & `byRoom`
  // --------------------------------------------------------------------------
  for (const device of devices) { // Duyệt qua từng thiết bị trong mảng `devices` lấy từ `useDevicesStore` để chuẩn hóa và phân nhóm theo phòng:
    const gateway = byHub.get(device.controllerId ?? ''); // Tra cứu Gateway cha theo `device.controllerId` trong bảng `byHub` (trả `undefined` nếu Gateway ngoài phạm vi hoặc chưa có).
    const id = device.spaceId ?? gateway?.spaceId ?? ''; // Xác định `spaceId` của thiết bị: ưu tiên `device.spaceId`, nếu thiếu thì kế thừa `gateway?.spaceId`, cuối cùng là `''`.
    if (!all && !names.has(id)) continue; // Nếu đang lọc 1 ngôi nhà cụ thể (`!all`) và phòng `id` không nằm trong `names` của nhà đó thì bỏ qua thiết bị này.
    const row = deviceRow(device, gateway, names.get(id) ?? 'Chưa phân phòng'); // Gọi `deviceRow(...)` dựng mô hình hàng chuẩn hóa với tên phòng từ `names.get(id)` (fallback `'Chưa phân phòng'`).
    rows.set(device.id, row); // Lưu `row` vào `rows` theo `device.id` để phục vụ tra cứu nhanh khi dựng `pinned`.
    const list = byRoom.get(id) ?? []; // Lấy mảng thiết bị hiện có của phòng `id` trong `byRoom` (hoặc tạo mảng mới `[]` nếu chưa có).
    list.push(row); // Đẩy `row` vừa chuẩn hóa vào danh sách thiết bị thuộc phòng `id` để hiển thị trong thẻ phòng và `RoomDrawer`.
    byRoom.set(id, list); // Cập nhật lại mảng `list` vào `Map` `byRoom` theo khóa `id` để hoàn tất gom nhóm thiết bị theo phòng.
  }

  // --------------------------------------------------------------------------
  // BƯỚC 2: Dựng tóm tắt từng thẻ phòng (`rooms`) cho khu vực "Không gian của bạn"
  // --------------------------------------------------------------------------
  const rooms = scope.map((space) => { // Biến đổi mỗi phòng `space` trong phạm vi `scope` thành object tóm tắt thẻ phòng:
    const controllers = hubs.filter((hub) => hub.spaceId === space.id); // Tìm tất cả các Gateway (`Controller`) được gắn trực tiếp vào phòng `space.id` hiện tại.
    const online = controllers.filter((hub) => hub.isOnline).length; // Đếm số lượng Gateway đang trực tuyến (`isOnline === true`) trong số các Gateway thuộc phòng đó.
    // Tính nhãn trạng thái kết nối của phòng dựa trên số lượng Gateway gắn phòng và số Gateway đang online:
    const status = !controllers.length
      ? 'Chưa kết nối' // Trường hợp phòng chưa được gắn bộ điều khiển Gateway nào (`controllers.length === 0`).
      : !online
        ? 'Ngoại tuyến' // Trường hợp phòng có gắn Gateway nhưng không có Gateway nào đang online (`online === 0`).
        : online < controllers.length
          ? 'Kết nối một phần' // Có nhiều Gateway và một số online, một số offline (`0 < online < controllers.length`).
          : 'Trực tuyến'; // Tất cả Gateway trong phòng đều đang online (`online === controllers.length`).
    const items = byRoom.get(space.id) ?? []; // Lấy toàn bộ `DeviceRow` (gồm cả cảm biến và thiết bị chấp hành) thuộc phòng `space.id`.
    const actuators = items.filter((row) => !row.sensor); // Lọc riêng nhóm thiết bị chấp hành (`!row.sensor`) để đếm số thiết bị đang bật và đã xác nhận trạng thái.
    const running = actuators.filter((row) => row.on && !row.stale).length; // Đếm số thiết bị chấp hành đang bật (`row.on`) và không bị `stale` (Gateway còn online, thiết bị `ACTIVE`).
    const confirmed = actuators.filter((row) => !row.stale && !row.unknown).length; // Đếm số thiết bị chấp hành có trạng thái tin cậy đã xác nhận (`!stale && !unknown`).
    return { // Trả về object mô tả đầy đủ 1 thẻ phòng và dữ liệu chi tiết cho `RoomDrawer`:
      id: space.id, // ID phòng dùng làm key và kích hoạt `setRoomId(room.id)` khi bấm vào thẻ phòng.
      name: space.name, // Tên phòng hiển thị trên tiêu đề thẻ phòng và phần đầu của ngăn kéo `RoomDrawer`.
      system: all ? systems.find((sys) => sys.id === space.systemId)?.name : '', // Chỉ hiển thị phụ đề tên ngôi nhà khi đang xem chế độ gộp `'ALL'` để tránh thừa thông tin khi đã lọc 1 nhà.
      items, // Toàn bộ danh sách `DeviceRow` trong phòng (truyền cho `RoomDrawer` để điều khiển từng thiết bị trong phòng).
      status, // Nhãn trạng thái kết nối phòng (`'Trực tuyến'`, `'Kết nối một phần'`, `'Ngoại tuyến'`, hoặc `'Chưa kết nối'`).
      connected: online > 0 && online === controllers.length, // Cờ boolean tô màu xanh (`teal`) trên thẻ phòng: chỉ `true` khi phòng có ít nhất 1 Gateway và toàn bộ đều online.
      stale: items.some((row) => row.stale), // Cờ đánh dấu `true` nếu trong phòng có ít nhất 1 thiết bị mang dữ liệu cũ (`stale`).
      metrics: items // Tạo mảng chuỗi số đo cảm biến hiển thị tóm tắt trực tiếp ngay trên mặt thẻ phòng:
        .filter((row) => row.sensor && !row.stale && row.reading) // Chỉ lấy cảm biến còn dữ liệu tươi (`!row.stale`) và có giá trị đọc được (`row.reading` khác rỗng) để tránh hiện số liệu cũ sai lệch.
        .map((row) => row.reading), // Trích xuất chuỗi `reading` đã ghép sẵn dấu `' · '` của từng cảm biến (VD: `"28°C · 65% RH"`).
      summary: !actuators.length // Tạo dòng tóm tắt trạng thái tổng quan các thiết bị trong phòng để hiển thị ngay trên thẻ phòng:
        ? `${items.length} thiết bị` // Nếu phòng chỉ có cảm biến hoặc trống (không có actuator), hiển thị tổng số thiết bị (VD: `"2 thiết bị"`).
        : confirmed === actuators.length // Khi toàn bộ thiết bị chấp hành trong phòng đều còn online và đã rõ trạng thái (`confirmed === actuators.length`):
          ? `${running} / ${confirmed} đang bật` // Hiển thị tỷ lệ gọn `"X / Y đang bật"` thể hiện số thiết bị đang chạy trên tổng số đã xác nhận.
          : `${running} bật · ${actuators.length - confirmed} chưa rõ`, // Nếu có actuator bị `stale` hoặc `unknown`, tách rõ số lượng đang bật và số thiết bị chưa rõ trạng thái.
    };
  });

  // --------------------------------------------------------------------------
  // BƯỚC 3: Ánh xạ các widget ghim (`widgets`) sang `DeviceRow` và sắp xếp theo cấu hình
  // --------------------------------------------------------------------------
  const pinned = [...widgets] // Sao chép mảng `widgets` bằng spread `[...widgets]` để không mutate trực tiếp mảng gốc trong store khi gọi `.sort(...)`.
    .sort((a, b) => a.orderIndex - b.orderIndex) // Sắp xếp các widget ghim theo đúng thứ tự `orderIndex` người dùng đã bố trí từ nhỏ đến lớn.
    .flatMap((widget) => rows.get(widget.deviceId ?? '') ?? []); // Ánh xạ `widget.deviceId` sang `DeviceRow` trong `rows`; dùng `flatMap` với fallback `[]` giúp tự động loại bỏ các widget có thiết bị đã bị xóa hoặc nằm ngoài ngôi nhà đang lọc.
  if (group) pinned.sort((a, b) => a.room.localeCompare(b.room, 'vi')); // Nếu bật tùy chọn `groupBySpace` (`group === true`), sắp xếp lại danh sách `pinned` theo tên phòng tiếng Việt chuẩn dấu (`localeCompare(..., 'vi')`).

  // --------------------------------------------------------------------------
  // BƯỚC 4: Tổng hợp danh sách thiết bị đang chạy (`active`) và danh sách cảnh báo (`attention`)
  // --------------------------------------------------------------------------
  const active = [...rows.values()].filter((row) => !row.sensor && !row.stale && row.on); // Lấy tất cả thiết bị chấp hành trong phạm vi đang bật thực sự (`!row.sensor && !row.stale && row.on`).
  const usageById = new Map(usages.map((item) => [item.device_id, item])); // Tạo `Map` ánh xạ `device_id -> DeviceUsage` từ `insights.usages` để tra cứu công suất và cảnh báo quá giờ trong O(1).
  const attention: Attention[] = []; // Khởi tạo mảng cảnh báo `attention` (theo thứ tự ưu tiên: thiết bị bật quá giờ trước, rồi đến Gateway lỗi/OTA).
  for (const row of active) { // Duyệt từng thiết bị đang chạy `active` để kiểm tra cảnh báo bật vượt ngưỡng thời gian an toàn:
    const usage = usageById.get(row.id); // Tra cứu nhanh bản ghi thống kê `DeviceUsage` tương ứng của thiết bị `row.id` trong `Map` `usageById`.
    if (usage?.is_over_runtime_alert) // Nếu Backend Energy (`B11`) đánh dấu `is_over_runtime_alert === true` (vượt `max_on_minutes`):
      attention.push({ // Đẩy một mục cảnh báo thiết bị bật quá giờ vào mảng `attention` kèm nút tắt nhanh:
        id: row.id, // Dùng `row.id` của thiết bị làm khóa định danh duy nhất cho mục cảnh báo này.
        text: `${row.name} đã bật ${formatOnBadgeDuration(usage.current_on_duration_seconds)}`, // Định dạng câu cảnh báo thân thiện (VD: `"Bình nóng lạnh đã bật 1 giờ 20 phút"`).
        action: 'Tắt ngay', // Đặt nhãn nút thao tác nhanh `'Tắt ngay'` để người dùng tắt thiết bị ngay tại banner cảnh báo.
        device: row, // Đính kèm đối tượng `row` để `DashboardOverviewPage` gọi `send(item.device, true)` và lọc theo `sections.energyAlert`.
      });
  }
  for (const hub of hubs) { // Duyệt qua từng Gateway trong phạm vi `hubs` (mỗi Gateway chỉ tạo tối đa 1 mục ưu tiên):
    if (!hub.isOnline) // Kiểm tra ưu tiên 1 cho Gateway: nếu Gateway hiện đang ngoại tuyến (`!hub.isOnline`):
      attention.push({ // Đẩy cảnh báo mất kết nối Gateway vào `attention` để người dùng kịp thời kiểm tra mạng/nguồn:
        id: hub.id, // Dùng `hub.id` của Gateway làm khóa định danh duy nhất trong danh sách cảnh báo.
        text: `${hub.name} ngoại tuyến`, // Hiển thị tên Gateway bị mất kết nối kèm trạng thái ngoại tuyến (VD: `"ESP32 Tầng 1 ngoại tuyến"`).
        action: 'Kiểm tra', // Đặt nhãn nút điều hướng `'Kiểm tra'` dẫn sang trang cấu hình/chẩn đoán Gateway.
        href: `/gateways/${hub.id}`, // Liên kết tới trang chi tiết Gateway `/gateways/:id` để kiểm tra mạng/PIN cứu hộ.
      });
    else if (latest && isUpgrade(hub.currentVersion, latest)) // Ưu tiên 2 cho Gateway: nếu đang online, đã có `latest` và SemVer xác nhận `latest` mới hơn `hub.currentVersion`:
      attention.push({ // Đẩy thông báo có bản cập nhật OTA mới vào `attention` khi Gateway đang online:
        id: hub.id, // Dùng `hub.id` của Gateway làm khóa định danh duy nhất trong danh sách cảnh báo.
        text: `${hub.name} có firmware ${latest}`, // Hiển thị phiên bản firmware mới có thể cập nhật (VD: `"ESP32 Tầng 1 có firmware v1.2.0"`).
        action: 'Cập nhật', // Đặt nhãn nút điều hướng `'Cập nhật'` để người dùng bấm chuyển thẳng sang màn hình cập nhật OTA.
        href: `/gateways/${hub.id}?tab=ota`, // Mở thẳng tab OTA của trang chi tiết Gateway `/gateways/:id?tab=ota` để tiến hành đẩy firmware.
      });
  }

  // --------------------------------------------------------------------------
  // BƯỚC 5: Tính tổng công suất tức thời (`watts`) & Đóng gói kết quả `buildOverview`
  // --------------------------------------------------------------------------
  const watts = active.map((row) => usageById.get(row.id)?.effective_watts); // Trích xuất mảng `effective_watts` của tất cả thiết bị đang chạy `active` (có thể chứa `undefined` hoặc `0`).
  return { // Trả về toàn bộ view-model tổng hợp gồm phòng, ghim, cảnh báo và KPI cho `useDashboardOverview`:
    rooms, // Mảng các thẻ phòng đã tóm tắt trạng thái kết nối, số đo cảm biến và bộ đếm thiết bị.
    pinned, // Mảng các thiết bị ghim (`DeviceRow[]`) đã lọc theo phạm vi và sắp xếp theo thứ tự/nhóm phòng.
    attention, // Danh sách toàn bộ cảnh báo thiết bị quá giờ, Gateway offline và Gateway có bản OTA mới.
    running: active.length, // Tổng số thiết bị chấp hành đang bật thực tế (đã loại cảm biến và thiết bị `stale`).
    watts: watts.every((w) => typeof w === 'number' && w > 0) // Chỉ tính tổng Watt khi MỌI thiết bị đang chạy đều có `effective_watts` là số dương (`> 0`):
      ? watts.reduce<number>((sum, w) => sum + Number(w), 0) // Cộng dồn công suất `effective_watts` của các thiết bị đang chạy thành tổng Watt tức thời.
      : null, // Nếu dù chỉ 1 thiết bị đang bật thiếu công suất định mức -> trả `null` để thẻ KPI báo `"Thiếu công suất định mức"` thay vì cộng thiếu.
    total: hubs.length, // Tổng số Gateway hiện có thuộc phạm vi ngôi nhà đang lọc trên Dashboard (hiển thị mẫu số KPI).
    online: hubs.filter((hub) => hub.isOnline).length, // Đếm số lượng Gateway đang trực tuyến (`isOnline === true`) trong phạm vi đang chọn.
  };
}
```

## 4. `overview.ts` (Phần C) — Định dạng 5 Sự kiện gần nhất (`recentEvents`)

Hàm cuối cùng của `overview.ts` định dạng thời gian ISO-8601 UTC từ truy vấn `UNION ALL` ở Backend sang múi giờ Việt Nam (`Asia/Ho_Chi_Minh`), cắt lấy tối đa 5 sự kiện mới nhất để khối *Hoạt động gần đây* gọn gàng trên Dashboard và gắn lớp màu Tailwind (`tone`) tương ứng theo mức độ sự kiện.

```ts
// ============================================================================
// CẤU HÌNH ĐỊNH DẠNG THỜI GIAN CHUẨN VIỆT NAM (`UTC+7`) CHO DANH SÁCH SỰ KIỆN
// Móc nối: Khởi tạo một instance `Intl.DateTimeFormat` duy nhất ở cấp module để tái sử dụng hiệu quả, tránh cấp phát lại mỗi lần gọi `recentEvents`.
// ============================================================================
const timeFormat = new Intl.DateTimeFormat('vi-VN', { // Tạo một instance `Intl.DateTimeFormat` theo locale `'vi-VN'` dùng chung cho toàn module.
  dateStyle: 'short', // Hiển thị ngày ngắn gọn theo chuẩn Việt Nam (VD: `"12/12/2026"` hoặc `"12/12/26"`).
  timeStyle: 'short', // Hiển thị giờ và phút ngắn gọn không kèm giây (VD: `"14:30"`) để danh sách sự kiện dễ đọc.
  timeZone: 'Asia/Ho_Chi_Minh', // Ép chuyển từ UTC về múi giờ Việt Nam (`UTC+7`) bất kể trình duyệt người dùng đặt múi giờ nào.
});

// ============================================================================
// HÀM 6: `recentEvents(events)` — Cắt top 5 sự kiện gần nhất, gán lớp màu `tone` & chuẩn hóa giờ `UTC+7`
// ============================================================================
export function recentEvents(events: DashboardStats['recentEvents'] = []) { // Khai báo và xuất hàm `recentEvents` nhận mảng sự kiện từ `stats?.recentEvents` (mặc định `[]` nếu `stats` chưa tải xong).
  return events.slice(0, 5).map((event) => { // Chỉ cắt lấy tối đa 5 phần tử đầu tiên (mới nhất) để giữ khối *Hoạt động gần đây* gọn gàng rồi biến đổi từng phần tử:
    const date = new Date(event.time); // Phân tích chuỗi thời gian ISO-8601 từ Backend (VD: `"2026-12-03T07:15:00Z"`) thành đối tượng `Date`.
    // Gán lớp màu CSS Tailwind (`tone`) theo mức độ nghiêm trọng và loại sự kiện:
    // - Màu đỏ (`text-rose-600`) khi trạng thái lỗi (`ERROR`) hoặc Gateway mất kết nối (`GATEWAY_OFFLINE`).
    // - Màu vàng hổ phách (`text-amber-600`) khi sự kiện phát sinh từ luật tự động (`RULE_TRIGGERED`).
    // - Màu xanh ngọc (`text-teal-600`) cho thao tác điều khiển thủ công (`ACTION`) hoặc Gateway kết nối lại (`GATEWAY_ONLINE`).
    const tone =
      event.status === 'ERROR' || event.kind === 'GATEWAY_OFFLINE' // Kiểm tra xem sự kiện có phải trạng thái lỗi hoặc mất kết nối Gateway hay không.
        ? 'text-rose-600' // Gán lớp màu đỏ cảnh báo (`text-rose-600`) để làm nổi bật các sự cố cần người dùng chú ý.
        : event.kind === 'RULE_TRIGGERED' // Nếu không phải lỗi thì kiểm tra tiếp xem sự kiện có xuất phát từ luật tự động không.
          ? 'text-amber-600' // Gán lớp màu vàng hổ phách (`text-amber-600`) để phân biệt sự kiện tự động hóa với thao tác tay.
          : 'text-teal-600'; // Mặc định các sự kiện bình thường còn lại (`ACTION`, `GATEWAY_ONLINE`) mang màu xanh ngọc (`text-teal-600`).
    return { // Trả về object sự kiện mới sau khi đã gắn lớp màu `tone` và chuẩn hóa thời gian sang múi giờ Việt Nam:
      ...event, // Giữ nguyên toàn bộ các trường gốc (`id`, `text`, `kind`, `receivedOnly`, `status`).
      tone, // Gắn lớp CSS màu vừa phân loại để component `RecentEventsSection` tô màu chấm tròn và biểu tượng trạng thái.
      time: Number.isFinite(date.getTime()) ? timeFormat.format(date) : event.time, // Nếu `event.time` phân tích ra timestamp hợp lệ (`Number.isFinite(date.getTime())`) thì định dạng sang `UTC+7`; ngược lại giữ nguyên chuỗi gốc `event.time` để tránh hiển thị `"Invalid Date"`.
    };
  });
}
```
