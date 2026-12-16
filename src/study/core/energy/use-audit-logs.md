# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `useAuditLogs.ts`, `useTablePage.ts` & `useDeviceUsageTable.ts`

Ba custom hook trong `frontend/src/features/energy/hooks/` điều phối toàn bộ trạng thái, phân trang, chống race condition và chuẩn hóa dữ liệu cho hai bảng lớn tại trang `/energy`:
- **`useAuditLogs.ts`** (`331` dòng): Trái tim của tab *Nhật ký điều khiển & Cảm biến* (`AuditLogsTab.tsx`), phụ trách nạp thêm danh sách thiết bị `SENSOR` từ `spaces`/`devices`, tạo chữ ký ổn định chống re-fetch mỗi 1 giây từ `tickLiveRuntime()`, phân tách hai cơ chế phân trang (`ALL` gộp tối đa 10 thiết bị trên client vs 1 thiết bị phân trang trực tiếp trên server B06), khóa múi giờ `+07:00`, bảo vệ kết quả cũ bằng `requestVersion` / `cancelled` (thay cho `AbortController`), và polling ngầm mỗi 5 giây chỉ khi đang ở trang `0`.
- **`useTablePage.ts`** (`13` dòng): Hook phân trang dùng chung cho cả `useAuditLogs` và `useDeviceUsageTable`, tự động reset trang về `0` ngay khi `key` bộ lọc thay đổi và kẹp chỉ số trang trong khoảng hợp lệ `[0, totalPages - 1]`.
- **`useDeviceUsageTable.ts`** (`61` dòng): Hook tìm kiếm, lọc theo phòng, gắn thứ hạng `rank` toàn nhà trước khi lọc, đếm số cảnh báo quá thời gian bật, cắt trang `10` thiết bị/trang và định dạng sẵn chuỗi hiển thị cho `DeviceUsageTable.tsx`.

---

## 1. `useAuditLogs.ts` — Imports, Hằng số, Helper `loadAvailablePages` & State / Refs

```ts
// ============================================================================
// CỤM IMPORT: Tiện ích chuẩn hóa DTO, Hook phân trang, React Hooks, API B06/Hệ thống/Thiết bị & Types F06
// Móc nối: Kết nối chéo giữa 3 feature (`energy`, `systems`, `devices`) để lấy đủ cả ACTUATOR lẫn SENSOR cho tab Nhật ký.
// ============================================================================
import { normalizeActionLogItem, normalizeTelemetryLogItem } from '../utils/energyUtils'; // Nhập 2 hàm chuẩn hóa DTO từ `energyUtils.ts` để đồng bộ hóa tên khóa `camelCase` (Backend B06) sang `snake_case` (UI F06) khi nhận dữ liệu nhật ký.
import { useTablePage } from './useTablePage'; // Nhập custom hook phân trang dùng chung `useTablePage` để tự động đưa `page` về `0` mỗi khi chuỗi khóa bộ lọc `pageKey` thay đổi.
import { useState, useEffect, useCallback, useMemo, useRef } from 'react'; // Nhập 5 React hook cốt lõi: `useState` (state UI), `useEffect` (nạp inventory/tải log/polling), `useCallback` (ổn định `loadRealLogs`/`cancelRequest`), `useMemo` (tránh tính lại mảng lọc), `useRef` (giữ khóa và bộ đếm phiên bản không gây re-render).
import { getDeviceActionLogs, getDeviceTelemetryLogs } from '../api'; // Nhập 2 hàm gọi API LogQuery của module B06 (`GET /api/v1/devices/{id}/actions` và `/telemetry`) đã cấu hình sẵn tham số `page`, `size`, `sort` và bộ lọc ngày.
import { getSpacesBySystemId } from '../../systems/api'; // Nhập hàm lấy danh sách không gian (`Space`) thuộc `systemId` từ feature `systems` để làm bước trung gian tìm toàn bộ thiết bị trong ngôi nhà.
import { devicesApi } from '../../devices/api'; // Nhập đối tượng `devicesApi` từ feature `devices` để gọi `getDevices(spaceIds)` lấy cả thiết bị cảm biến (`SENSOR`) vốn không có trong `/energy/devices`.
import type { DeviceUsage, ActionLogItem, TelemetryLogItem } from '../types'; // Nhập các kiểu TypeScript (`import type`) cho dòng thiết bị tiêu thụ, bản ghi lệnh điều khiển và bản ghi đo đạc cảm biến.

// ============================================================================
// HẰNG SỐ CẤU HÌNH PHÂN TRANG & GIỚI HẠN CHẾ ĐỘ TỔNG HỢP (`ALL`) CHO `useAuditLogs`
// ============================================================================
export const AUDIT_LOG_PAGE_SIZE = 20; // Số dòng nhật ký hiển thị trên mỗi trang (20 dòng/trang), áp dụng thống nhất cho cả chế độ cắt trang client (`ALL`) và phân trang server (1 thiết bị).
export const AUDIT_LOG_OVERVIEW_DEVICE_LIMIT = 10; // Giới hạn tối đa 10 thiết bị được gọi API song song khi người dùng chọn `'ALL'`, nhằm tránh bùng nổ hàng chục HTTP request đồng thời gây nghẽn trình duyệt/server.

// Interface mô tả cấu trúc tối giản của một thiết bị đích có thể tra cứu nhật ký trong dropdown `AuditLogsTab`:
export interface LogTargetDevice {
  device_id: string; // UUID duy nhất của thiết bị dùng làm khóa định danh, khóa `Map` và tham số đường dẫn `/devices/{device_id}/actions|telemetry`.
  device_name: string; // Tên hiển thị của thiết bị (ví dụ `"Đèn phòng khách"`, `"Cảm biến nhiệt độ"`) để gắn vào dropdown lọc và cột Thiết bị trên bảng.
  space_name: string; // Tên phòng/không gian chứa thiết bị (ví dụ `"Phòng khách"` hoặc `'Chưa phân loại'`) giúp người dùng phân biệt các thiết bị cùng tên ở nhiều phòng.
  type: 'ACTUATOR' | 'SENSOR'; // Phân loại phần cứng: `'ACTUATOR'` (thiết bị chấp hành dùng cho tab Nhật ký điều khiển) hoặc `'SENSOR'` (cảm biến dùng cho tab Chỉ số cảm biến).
}

// ============================================================================
// HELPER `loadAvailablePages`: CHỊU LỖI TỪNG PHẦN BẰNG `Promise.allSettled` KHI GỌI NHIỀU THIẾT BỊ
// Tại sao không dùng `Promise.all`: Trong chế độ `ALL` (gọi tối đa 10 thiết bị), nếu 1 thiết bị vừa bị xóa mềm trả 404 hoặc timeout,
// `Promise.all` sẽ làm sập toàn bộ 9 thiết bị còn lại. `Promise.allSettled` giữ lại toàn bộ nhánh thành công và chỉ báo lỗi khi 100% thất bại.
// ============================================================================
async function loadAvailablePages<T>(requests: Promise<T>[]) { // Nhận mảng các Promise gọi API từng thiết bị và trả về `{ available, partial }` để biết có thiết bị nào lỗi hay không.
  const outcomes = await Promise.allSettled(requests); // Chờ tất cả Promise hoàn tất (dù `fulfilled` hay `rejected`) mà không ném ngoại lệ sớm như `Promise.all`.
  const available = outcomes.flatMap((outcome) => // Duyệt kết quả từng thiết bị và dùng `flatMap` để vừa lọc nhánh thành công vừa mở gói `.value` thành mảng 1 chiều `T[]`:
    outcome.status === 'fulfilled' ? [outcome.value] : [] // Nếu thành công giữ lại `[outcome.value]`, nếu lỗi trả `[]` để loại bỏ êm đẹp khỏi kết quả tổng hợp.
  );
  // Kiểm tra trường hợp toàn bộ các request đều thất bại (chỉ xét khi có ít nhất 1 thiết bị được gọi để tránh báo lỗi sai khi mảng đầu vào rỗng):
  if (outcomes.length > 0 && available.length === 0) {
    throw new Error('Không tải được nhật ký thiết bị.'); // Ném lỗi tổng quát để khối `catch` trong `loadRealLogs` bắt và hiển thị lên banner lỗi của tab Nhật ký.
  }
  return { available, partial: available.length < outcomes.length }; // Trả về danh sách kết quả hợp lệ kèm cờ `partial = true` nếu có ít nhất 1 thiết bị bị lỗi mạng/404.
}

// ============================================================================
// KHAI BÁO HOOK CHÍNH `useAuditLogs` — QUẢN LÝ BỘ LỌC, INVENTORY & PHÂN TRANG NHẬT KÝ B06
// Tham số `systemId`: UUID ngôi nhà hiện tại; `deviceUsages`: danh sách actuator từ Zustand store (lưu ý mảng này đổi tham chiếu mỗi 1s do `tickLiveRuntime`).
// ============================================================================
export function useAuditLogs(systemId: string | null | undefined, deviceUsages: DeviceUsage[]) {
  // Cụm state điều khiển các bộ lọc giao diện và siêu dữ liệu phân trang:
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('ALL'); // Lưu ID thiết bị đang lọc trong dropdown; mặc định `'ALL'` để xem tổng hợp toàn hệ thống.
  const [activeLogType, setActiveLogType] = useState<'ACTION' | 'TELEMETRY'>('ACTION'); // Chuyển đổi giữa chế độ xem Lệnh điều khiển (`'ACTION'`) và Chỉ số cảm biến (`'TELEMETRY'`).
  const [filterActionType, setFilterActionType] = useState<'ALL' | 'MANUAL' | 'AUTOMATED'>('ALL'); // Lọc nguồn kích hoạt lệnh (`Tất cả`, `Thủ công`, hoặc `Luật tự động`) gửi xuống API `/actions`.
  const [filterOfflineOnly, setFilterOfflineOnly] = useState(false); // Cờ checkbox lọc riêng các bản ghi được đồng bộ bù từ bộ nhớ Flash khi thiết bị mất mạng (`isSyncedFromOffline`).
  const [fromDate, setFromDate] = useState(''); // Chuỗi ngày bắt đầu `yyyy-MM-dd` lấy từ ô chọn ngày trên thanh lọc; rỗng nghĩa là không giới hạn cận dưới.
  const [toDate, setToDate] = useState(''); // Chuỗi ngày kết thúc `yyyy-MM-dd` lấy từ ô chọn ngày; rỗng nghĩa là không giới hạn cận trên.
  const [total, setTotal] = useState(0); // Tổng số bản ghi khớp bộ lọc (đếm theo mảng gộp nếu `'ALL'`, hoặc lấy `totalElements` từ server nếu chọn 1 thiết bị).
  const [totalPages, setTotalPages] = useState(0); // Tổng số trang tính được để truyền xuống component phân trang `TablePagination`.

  // Cụm state lưu trữ danh sách thiết bị, dữ liệu nhật ký và trạng thái tải bất đồng bộ:
  const [inventory, setInventory] = useState<{ systemId: string; devices: LogTargetDevice[] }>(); // Lưu kho thiết bị đầy đủ (gồm cả `SENSOR`) gắn chặt với `systemId` vừa nạp để tránh dùng nhầm kho của nhà cũ.
  const [actionLogs, setActionLogs] = useState<ActionLogItem[]>([]); // Mảng bản ghi Lệnh điều khiển đã chuẩn hóa và gắn thêm `device_name`/`space_name`.
  const [telemetryLogs, setTelemetryLogs] = useState<TelemetryLogItem[]>([]); // Mảng bản ghi Chỉ số cảm biến đã chuẩn hóa và gắn thêm `device_name`/`space_name`.
  const [isLoading, setIsLoading] = useState(false); // Chỉ bật `true` ở lần tải đầu tiên (`!hasLoadedOnceRef.current`) để hiện skeleton lớn, tránh chớp tắt bảng khi đổi bộ lọc.
  const [isRefreshing, setIsRefreshing] = useState(false); // Bật `true` ở các lần đổi lọc/đổi trang/bấm nút Tải lại sau lần đầu để chỉ xoay nhẹ icon Refresh mà vẫn giữ dữ liệu cũ trên màn hình.
  const [error, setError] = useState<string | null>(null); // Chuỗi thông báo lỗi toàn phần hoặc cảnh báo thiếu một phần thiết bị (`partial`) hiển thị phía trên bảng.

  // Cụm Ref kiểm soát vòng đời bất đồng bộ & Stale Request Guard (đóng vai trò hủy logic thay thế cho `AbortController`):
  const hasLoadedOnceRef = useRef(false); // Ghi nhớ qua suốt vòng đời hook xem bảng đã tải thành công ít nhất 1 lần chưa để phân biệt trạng thái `isLoading` vs `isRefreshing`.
  const fetching = useRef(false); // Khóa trạng thái đang có HTTP request chạy dở (`true`/`false`), dùng để chặn polling nền 5 giây bắn chồng lên request trước đó.
  const requestVersion = useRef(0); // Bộ đếm phiên bản tăng đơn điệu: mỗi lần khởi tạo request mới hoặc chạy cleanup sẽ tăng số này lên 1 để vô hiệu hóa kết quả trả về muộn của request cũ.
  const cancelRequest = useCallback(() => { // Hàm ổn định tham chiếu (nhờ `useCallback` với `[]`) dùng trong cleanup của `useEffect` để hủy logic request đang bay thay cho `AbortController.abort()`:
    requestVersion.current += 1; // Tăng phiên bản hiện hành lên 1 khiến mọi `await` của request cũ khi tỉnh dậy sẽ thấy `version !== requestVersion.current` và tự thoát ngay.
    fetching.current = false; // Mở khóa `fetching` ngay lập tức để đợt effect mới (ví dụ sau React 18 StrictMode remount hoặc đổi bộ lọc) không bị kẹt trạng thái đang tải.
  }, []);
```

---

## 2. `useAuditLogs.ts` — Nạp `inventory` (gồm `SENSOR`), ổn định chữ ký `signature` & phân trang 2 chế độ

```ts
  // ============================================================================
  // EFFECT 1: NẠP DANH SÁCH ĐẦY ĐỦ THIẾT BỊ (`ACTUATOR` + `SENSOR`) THEO `systemId`
  // Lý do: API `/energy/devices` truyền vào qua `deviceUsages` chỉ thống kê thiết bị tiêu thụ điện (`ACTUATOR`).
  // Để xem được nhật ký cảm biến (`TELEMETRY`), ta phải tự gọi `getSpacesBySystemId` -> `devicesApi.getDevices` để lấy cả `SENSOR`.
  // ============================================================================
  useEffect(() => {
    let cancelled = false; // Cờ hủy cục bộ cho closure `useEffect` (tương đương logic `AbortController.signal.aborted` khi `systemId` đổi hoặc component unmount).
    if (!systemId) {
      return; // Nếu chưa có `systemId` hợp lệ thì thoát sớm, không gọi API thừa.
    }

    // Dùng IIFE `async` bên trong `useEffect` vì React không cho phép truyền trực tiếp hàm `async` làm callback của `useEffect`:
    (async () => {
      try {
        const spacesRes = await getSpacesBySystemId(systemId, { size: 100 }); // Gọi API lấy tối đa 100 phòng (`Space`) thuộc ngôi nhà `systemId` hiện tại.
        const spaces = spacesRes?.content || []; // Trích xuất mảng phòng từ `PageResponse.content`, fallback về mảng rỗng nếu response thiếu trường.
        if (spaces.length === 0 || cancelled) return; // Nếu ngôi nhà chưa có phòng nào hoặc effect đã bị hủy trong lúc chờ mạng thì dừng ngay.

        const spaceMap = new Map<string, string>(); // Khởi tạo bảng tra cứu `spaceId -> spaceName` có độ phức tạp O(1) để gắn tên phòng cho từng thiết bị ở bước sau.
        for (const sp of spaces) {
          spaceMap.set(sp.id, sp.name); // Đưa từng cặp `{ id, name }` của không gian vào `spaceMap`.
        }

        const rawDevices = await devicesApi.getDevices(spaces.map((s) => s.id)); // Gọi API lấy toàn bộ thiết bị nằm trong danh sách `spaceIds` vừa thu được.
        if (cancelled || !Array.isArray(rawDevices)) return; // Kiểm tra lại cờ `cancelled` sau khi `await` và xác nhận dữ liệu trả về là mảng hợp lệ trước khi biến đổi.

        // Ánh xạ DTO thô của module `devices` sang cấu trúc thống nhất `LogTargetDevice`:
        const mapped: LogTargetDevice[] = rawDevices.map((d) => ({
          device_id: d.id, // Gán UUID định danh duy nhất của thiết bị từ module `devices` làm khóa chuẩn `device_id`.
          device_name: d.name, // Gán tên hiển thị hiện tại của thiết bị làm `device_name` phục vụ dropdown lọc và cột tên bảng.
          space_name: (d.spaceId && spaceMap.get(d.spaceId)) || 'Chưa phân loại', // Tra tên phòng từ `spaceMap` theo `d.spaceId`; fallback `'Chưa phân loại'` nếu thiết bị chưa gắn phòng.
          type: (d.type || d.template?.type || 'ACTUATOR') === 'SENSOR' ? 'SENSOR' : 'ACTUATOR', // Đọc loại thiết bị từ `d.type` hoặc `d.template.type` và chuẩn hóa chặt về `'SENSOR'` hoặc `'ACTUATOR'`.
        }));
        setInventory({ systemId, devices: mapped }); // Lưu kho thiết bị gắn kèm `systemId` để bước gộp bên dưới đảm bảo không lấy nhầm kho của ngôi nhà trước đó.
      } catch {
        // Fallback safely to deviceUsages when offline or in unit tests
      }
    })();

    return () => {
      cancelled = true; // Hàm dọn dẹp của `useEffect`: bật `cancelled = true` khi `systemId` thay đổi hoặc component unmount để ngăn `setInventory` trên closure cũ.
    };
  }, [systemId]); // Chỉ chạy lại effect nạp `inventory` khi người dùng chuyển sang một `systemId` khác.

  // ============================================================================
  // CỤM CHỐNG RE-FETCH MỖI 1 GIÂY DO ĐỒNG HỒ `tickLiveRuntime()`
  // Vấn đề: `EnergyPage` truyền `deviceUsages` từ Zustand vào đây, nhưng `tickLiveRuntime()` tạo mảng `deviceUsages` mới mỗi 1000ms!
  // Giải pháp: Chỉ trích 4 trường định danh bất biến (`device_id`, `device_name`, `space_name`, `'ACTUATOR'`), sort theo `device_id` rồi stringify thành `signature`.
  // Khi số giây/kWh nhảy liên tục, `signature` vẫn y hệt -> `useMemo` giữ nguyên tham chiếu `stableUsageDevices` -> `loadRealLogs` KHÔNG bị kích hoạt lại!
  // ============================================================================
  // Runtime changes every second. Only inventory changes should invalidate the log query.
  const signature = JSON.stringify(
    deviceUsages
      .map((device) => ({ // Biến đổi mỗi `DeviceUsage` thành object 4 trường tĩnh, loại bỏ hoàn toàn các trường biến thiên từng giây như `runtime_seconds` hay `total_kwh`.
        device_id: device.device_id, // Giữ lại UUID thiết bị để định danh và sắp xếp ổn định.
        device_name: device.device_name, // Giữ lại tên thiết bị phòng trường hợp người dùng vừa đổi tên thiết bị.
        space_name: device.space_name || 'Chưa phân loại', // Giữ lại tên phòng hiện tại, chuẩn hóa giá trị rỗng thành `'Chưa phân loại'`.
        type: 'ACTUATOR', // Mọi thiết bị từ API `/energy/devices` đều là thiết bị tiêu thụ điện nên cố định nhãn `'ACTUATOR'`.
      }))
      .sort((a, b) => a.device_id.localeCompare(b.device_id)) // Sắp xếp theo `device_id` để `signature` bất biến kể cả khi thứ hạng kWh của các thiết bị đảo vị trí cho nhau!
  );
  const stableUsageDevices = useMemo<LogTargetDevice[]>(() => JSON.parse(signature), [signature]); // Chỉ tạo lại mảng object khi chuỗi `signature` thực sự thay đổi (tức khi thêm/bớt/đổi tên thiết bị).

  // Hợp nhất danh sách thiết bị từ `stableUsageDevices` (giữ cả thiết bị đã xóa mềm nếu vẫn còn lịch sử tiêu thụ) và `inventory` (bổ sung các `SENSOR`):
  const allTargetDevices = useMemo<LogTargetDevice[]>(() => {
    const map = new Map<string, LogTargetDevice>(); // Dùng `Map` theo `device_id` để khử trùng lặp và cho phép `inventory` ghi đè thông tin mới nhất.
    for (const d of stableUsageDevices) {
      map.set(d.device_id, d); // Đưa toàn bộ thiết bị chấp hành từ thống kê năng lượng vào `map` làm nền.
    }
    // Chỉ hợp nhất `inventory` nếu `inventory.systemId` khớp đúng với `systemId` đang xem, tránh trộn thiết bị của nhà cũ trong lúc nhà mới đang tải:
    if (inventory?.systemId === systemId && inventory) {
      for (const d of inventory.devices) {
        map.set(d.device_id, d); // Ghi đè thông tin mới nhất và bổ sung toàn bộ thiết bị `SENSOR` vào `map`.
      }
    }
    return Array.from(map.values()); // Trả về mảng giá trị duy nhất gồm cả `ACTUATOR` và `SENSOR`.
  }, [stableUsageDevices, inventory, systemId]); // Chỉ tính lại khi danh sách thiết bị ổn định, kho thiết bị hoặc `systemId` thay đổi.

  // Lọc danh sách thiết bị hiển thị trong dropdown tùy theo tab Nhật ký đang mở (`ACTION` hay `TELEMETRY`):
  const selectableDevices = useMemo<LogTargetDevice[]>(() => {
    if (activeLogType === 'TELEMETRY') {
      const sensors = allTargetDevices.filter((d) => d.type === 'SENSOR'); // Ở tab Chỉ số cảm biến (`TELEMETRY`), ưu tiên lọc riêng các thiết bị loại `'SENSOR'`.
      return sensors.length > 0 ? sensors : allTargetDevices; // Nếu nhà có ít nhất 1 cảm biến thì chỉ hiện danh sách cảm biến; ngược lại fallback về toàn bộ thiết bị để tránh dropdown trống.
    }
    const actuators = allTargetDevices.filter((d) => d.type === 'ACTUATOR'); // Ở tab Nhật ký điều khiển (`ACTION`), ưu tiên lọc riêng các thiết bị chấp hành `'ACTUATOR'`.
    return actuators.length > 0 ? actuators : allTargetDevices; // Trả về danh sách actuator nếu có, hoặc fallback về toàn bộ thiết bị.
  }, [allTargetDevices, activeLogType]);

  // Bảo vệ tính hợp lệ của `selectedDeviceId`: nếu người dùng đang lọc 1 bóng đèn ở tab `ACTION` rồi bấm sang tab `TELEMETRY`
  // (nơi bóng đèn không còn trong `selectableDevices`), tự động quy về `'ALL'` thay vì gọi API sai loại thiết bị:
  const effectiveSelectedDeviceId = useMemo(() => {
    if (
      selectedDeviceId !== 'ALL' && // Chỉ kiểm tra khi người dùng đang chọn một thiết bị cụ thể chứ không phải `'ALL'`.
      !selectableDevices.some((d) => d.device_id === selectedDeviceId) // Kiểm tra thiết bị đang chọn có còn tồn tại trong danh sách hợp lệ `selectableDevices` hay không.
    ) {
      return 'ALL'; // Rơi an toàn về chế độ `'ALL'` khi thiết bị đang chọn không phù hợp với tab hoặc vừa bị xóa khỏi nhà.
    }
    return selectedDeviceId; // Giữ nguyên ID thiết bị người dùng đã chọn nếu vẫn hợp lệ.
  }, [selectableDevices, selectedDeviceId]);

  // ============================================================================
  // CỤM ĐỒNG BỘ PHÂN TRANG HAI CHẾ ĐỘ (`ALL` vs 1 THIẾT BỊ) & CHỐNG HIỂN THỊ DỮ LIỆU CŨ (`loadedQuery`)
  // ============================================================================
  const pageKey = JSON.stringify([ // Gom toàn bộ 7 yếu tố bộ lọc thành một chuỗi khóa duy nhất; bất kỳ phần tử nào thay đổi đều ép `useTablePage` reset `page` về `0`:
    systemId, // Khi đổi sang ngôi nhà (`systemId`) khác -> khóa `pageKey` thay đổi, lập tức reset phân trang về trang `0`.
    effectiveSelectedDeviceId, // Đổi thiết bị chọn (hoặc chuyển giữa `'ALL'` và 1 thiết bị) -> reset về trang `0`.
    activeLogType, // Đổi tab giữa `'ACTION'` và `'TELEMETRY'` -> reset về trang `0`.
    fromDate, // Khi thay đổi mốc ngày bắt đầu lọc -> khóa `pageKey` đổi để reset phân trang về trang `0`.
    toDate, // Khi thay đổi mốc ngày kết thúc lọc -> khóa `pageKey` đổi để reset phân trang về trang `0`.
    filterActionType, // Đổi bộ lọc nguồn (`ALL`/`MANUAL`/`AUTOMATED`) -> reset về trang `0`.
    filterOfflineOnly, // Bật/tắt lọc bản ghi đồng bộ từ bộ nhớ offline -> reset về trang `0`.
  ]);
  const overview = effectiveSelectedDeviceId === 'ALL'; // Cờ phân biệt 2 chế độ: `true` = xem tổng hợp tối đa 10 thiết bị (`ALL`), `false` = xem chi tiết 1 thiết bị cụ thể.
  const { page, setPage } = useTablePage(pageKey, totalPages); // Gắn chặt số trang hiện tại với `pageKey` và tổng số trang `totalPages` để tự reset và kẹp biên hợp lệ.
  // Khác biệt cốt lõi giữa 2 chế độ phân trang (`ALL` tổng hợp client vs 1 thiết bị phân trang server):
  // - Khi `overview === true` (`ALL`): luôn gửi `serverPage = 0` (`size = 20`) tới tối đa 10 thiết bị rồi gộp mảng, sort và cắt trang trên client bằng `.slice(start, start + 20)`.
  // - Khi `overview === false` (1 thiết bị): gửi đúng `page` thật lên server B06 để PostgreSQL phân trang toàn bộ lịch sử dài hạn của thiết bị đó!
  const serverPage = overview ? 0 : page;
  const start = page * AUDIT_LOG_PAGE_SIZE; // Tính chỉ số bắt đầu cắt mảng trên client khi đang ở chế độ `overview` (`ALL`).
  const query = JSON.stringify([pageKey, serverPage]); // Khóa truy vấn hoàn chỉnh kết hợp bộ lọc `pageKey` và `serverPage` để nhận biết dữ liệu hiện tại có khớp bộ lọc đang chọn hay không.
  const [loadedQuery, setLoadedQuery] = useState(''); // Lưu chuỗi `query` của lần tải dữ liệu thành công gần nhất.
  const current = loadedQuery === query; // Chỉ bằng `true` khi dữ liệu đang nằm trong `actionLogs`/`telemetryLogs` khớp 100% với bộ lọc và trang hiện tại; giúp tránh chớp dữ liệu cũ lúc chuyển lọc.
```

---

## 3. `useAuditLogs.ts` — Hàm `loadRealLogs`, Effects tải/polling & Giá trị trả về

```ts
  // ============================================================================
  // HÀM CHÍNH `loadRealLogs`: GỌI API NHẬT KÝ B06 CÓ LỌC NGÀY UTC+7, NGUỒN & OFFLINE
  // ============================================================================
  const loadRealLogs = useCallback(
    async (options?: { silent?: boolean }) => { // Hỗ trợ `silent: true` cho polling ngầm mỗi 5 giây (không bật loading/refreshing, không ghi đè lỗi).
      // Hàm con nội bộ tính lại `total` và `totalPages` phù hợp theo chế độ `overview` (`ALL`) hay 1 thiết bị:
      function updateTotals(count: number, response?: { total: number; pages: number }) {
        setTotal(overview ? count : (response?.total ?? 0)); // Nếu `ALL`, tổng số dòng là `combined.length` trên client; nếu 1 thiết bị, dùng `totalElements` từ server.
        setTotalPages(overview ? Math.ceil(count / AUDIT_LOG_PAGE_SIZE) : (response?.pages ?? 0)); // Nếu `ALL`, tự chia trần theo 20 dòng/trang; nếu 1 thiết bị, dùng `totalPages` từ server.
      }
      const isSilent = options?.silent ?? false; // Xác định cờ chạy ngầm; mặc định là `false` khi người dùng đổi bộ lọc, chuyển trang hoặc bấm nút Làm mới.
      if (isSilent && fetching.current) return; // Chặn polling nền 5 giây bắn chồng lên một request đang chạy dở trên mạng.
      const version = ++requestVersion.current; // Tăng `requestVersion` lên 1 và giữ bản sao cục bộ `version` để phát hiện nếu request này bị thay thế trước khi hoàn tất.
      // Nhánh bảo vệ khi hệ thống hiện tại chưa có thiết bị nào phù hợp (`selectableDevices` rỗng): dọn sạch dữ liệu bảng và thoát sớm, không gọi API vô ích:
      if (selectableDevices.length === 0) {
        setActionLogs([]); // Xóa rỗng danh sách nhật ký điều khiển hiện tại để không hiển thị dữ liệu sót từ ngôi nhà trước.
        setTelemetryLogs([]); // Xóa rỗng danh sách nhật ký cảm biến hiện tại để đảm bảo bảng trống nhất quán.
        setTotal(0); // Đặt tổng số bản ghi về `0` khi hệ thống chưa có thiết bị hợp lệ để truy vấn nhật ký.
        setTotalPages(0); // Đặt tổng số trang phân trang về `0` để ẩn thanh chuyển trang khi không có dữ liệu.
        setError(null); // Xóa thông báo lỗi (nếu có) để hiển thị trạng thái trống sạch sẽ cho người dùng.
        setIsLoading(false); // Tắt trạng thái skeleton tải lần đầu để giao diện thoát khỏi màn hình chờ.
        setIsRefreshing(false); // Tắt icon xoay tải lại trên thanh công cụ bộ lọc của tab Nhật ký.
        return; // Kết thúc hàm `loadRealLogs` sớm vì không có thiết bị nào để gửi request xuống Backend.
      }
      // Kiểm tra hợp lệ khoảng ngày ngay tại Frontend trước khi gửi xuống Backend (tránh nhận lỗi `400 LOG_RANGE_INVALID` từ Java):
      if (fromDate && toDate && fromDate > toDate) {
        setActionLogs([]); // Xóa dữ liệu cũ của bảng điều khiển vì khoảng ngày lọc đang chọn không hợp lệ (`from > to`).
        setTelemetryLogs([]); // Xóa dữ liệu cũ của bảng cảm biến để không gây nhầm lẫn với khoảng ngày đang báo lỗi.
        setTotal(0); // Đặt tổng số bản ghi về `0` vì khoảng ngày lọc bị sai logic đầu-cuối.
        setTotalPages(0); // Đặt tổng số trang phân trang về `0` khi truy vấn bị chặn ngay ở bước kiểm tra đầu vào.
        setError('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.'); // Hiện thông báo lỗi tiếng Việt rõ ràng ngay cho người dùng sửa lại ngày.
        setIsLoading(false); // Đảm bảo tắt trạng thái skeleton loading nếu người dùng vừa đổi ngày ngay lần tải đầu.
        setIsRefreshing(false); // Đảm bảo tắt icon xoay refresh trên thanh công cụ để người dùng chỉnh lại ngày lọc.
        return; // Dừng hàm ngay lập tức, không gửi HTTP request sai khoảng ngày xuống server B06.
      }

      fetching.current = true; // Đánh dấu đang có lượt tải dữ liệu thực sự chạy trên mạng.
      // Phân tách UX lần đầu vs các lần lọc sau (tránh nhấp nháy skeleton):
      if (!isSilent && !hasLoadedOnceRef.current) {
        setIsLoading(true); // Chỉ bật skeleton lớn ở lần tải đầu tiên khi chưa có dữ liệu (`!hasLoadedOnceRef.current`).
      } else if (!isSilent) {
        setIsRefreshing(true); // Từ lần thứ hai trở đi (đổi bộ lọc, đổi trang, bấm Làm mới), chỉ bật spinner nhỏ `isRefreshing`.
      }
      if (!isSilent) {
        setError(null); // Khi tải chủ động (`!isSilent`), xóa thông báo lỗi cũ trước khi thử gọi API mới.
      }

      try {
        // Xác định danh sách thiết bị đích cần gọi API:
        const targetDevices =
          effectiveSelectedDeviceId === 'ALL' // Nếu đang chọn `'ALL'`, cắt tối đa `AUDIT_LOG_OVERVIEW_DEVICE_LIMIT` (`10`) thiết bị đầu tiên để giới hạn số lượng request song song;
            ? selectableDevices.slice(0, AUDIT_LOG_OVERVIEW_DEVICE_LIMIT)
            : selectableDevices.filter((d) => d.device_id === effectiveSelectedDeviceId); // ngược lại chỉ giữ đúng 1 thiết bị có `device_id` trùng với bộ lọc đang chọn.
        // Đóng gói tham số lọc thời gian & offline gửi qua query string Axios:
        const range = {
          offlineOnly: filterOfflineOnly || undefined, // Chuyển `false` thành `undefined` để Axios tự lược bỏ param khỏi URL khi checkbox chưa được tick.
          from: fromDate ? `${fromDate}T00:00:00+07:00` : undefined, // Nối tường minh mốc đầu ngày `00:00:00` kèm múi giờ Việt Nam `+07:00` để Backend `OffsetDateTime` lọc chính xác theo giờ VN.
          to: toDate ? `${toDate}T23:59:59.999999+07:00` : undefined, // Nối tường minh mốc cuối ngày `23:59:59.999999+07:00` (độ chính xác microsecond của PostgreSQL) để không bỏ sót log cuối ngày.
        };

        // Gọi song song API cho toàn bộ `targetDevices` thông qua helper chịu lỗi từng phần `loadAvailablePages`:
        const { available, partial } = await loadAvailablePages(
          targetDevices.map(async (dev) => {
            // Rẽ nhánh gọi endpoint `actions` hoặc `telemetry` tùy theo tab đang mở (`activeLogType`):
            const response =
              activeLogType === 'ACTION'
                ? await getDeviceActionLogs(dev.device_id, serverPage, AUDIT_LOG_PAGE_SIZE, { // Gọi `GET /api/v1/devices/{id}/actions` với `serverPage`, `20` dòng và bộ lọc `range` + `actionType`.
                    ...range, // Giải nén truyền tiếp các tham số lọc thời gian và trạng thái offline (`offlineOnly`, `from`, `to`) vào query string Axios.
                    actionType: filterActionType, // Truyền thêm `actionType` (`'ALL' | 'MANUAL' | 'AUTOMATED'`) chỉ dành riêng cho log điều khiển.
                  })
                : await getDeviceTelemetryLogs( // Nếu đang ở tab `'TELEMETRY'`, gọi `GET /api/v1/devices/{id}/telemetry` với các tham số phân trang và khoảng thời gian:
                    dev.device_id, // Truyền UUID thiết bị cảm biến (hoặc thiết bị đích) vào tham số đường dẫn `{id}` của API B06.
                    serverPage, // Truyền `0` nếu đang ở chế độ tổng hợp `ALL`, hoặc truyền số trang thật `page` khi xem 1 thiết bị.
                    AUDIT_LOG_PAGE_SIZE, // Giới hạn cố định `20` bản ghi đo đạc cảm biến trên mỗi trang phản hồi từ server.
                    range // Truyền bộ lọc `offlineOnly`, `from` (`+07:00`) và `to` (`+07:00`) xuống query string Axios.
                  );
            // Chuẩn hóa từng dòng log về model F06 và gắn bổ sung `device_name`, `space_name` để bảng hiển thị ngay ở chế độ tổng hợp `ALL`:
            const items: (ActionLogItem | TelemetryLogItem)[] = (response?.content ?? []).map(
              (item) => ({
                ...('payload' in item // Dùng toán tử `'payload' in item` (type narrowing) để phân biệt log cảm biến vs log điều khiển:
                  ? normalizeTelemetryLogItem(item, dev.device_id) // Nếu có khóa `payload`, chạy `normalizeTelemetryLogItem` để đồng bộ cả `camelCase` và `snake_case`.
                  : normalizeActionLogItem(item, dev.device_id)), // Ngược lại là log điều khiển, chạy `normalizeActionLogItem` để chuẩn hóa `action_type` và `command_payload`.
                device_name: dev.device_name, // Đính kèm tên thiết bị từ `LogTargetDevice` vì API B06 theo từng device không lặp lại tên thiết bị trong mỗi dòng log.
                space_name: dev.space_name, // Đính kèm tên phòng để người dùng biết thiết bị thuộc phòng nào ngay trên bảng nhật ký.
              })
            );
            return {
              items, // Mảng tối đa 20 dòng log đã được chuẩn hóa của thiết bị `dev`.
              total: response?.totalElements ?? items.length, // Tổng số bản ghi trên DB của riêng thiết bị này (dùng khi đang xem chế độ 1 thiết bị).
              pages: response?.totalPages ?? 0, // Tổng số trang trên server của riêng thiết bị này (dùng cho phân trang server khi chọn 1 thiết bị).
            };
          })
        );
        // Stale Request Guard: nếu trong lúc chờ mạng đã có `requestVersion` mới hơn được kích hoạt (hoặc component unmount), vứt bỏ kết quả cũ ngay!
        if (version !== requestVersion.current) return;
        // Nếu tải được một phần thiết bị (`partial === true`), đặt cảnh báo nhẹ nhưng vẫn tiếp tục cập nhật dữ liệu của các thiết bị thành công lên bảng:
        setError(partial ? 'Chưa tải được nhật ký của một số thiết bị.' : null);
        // Gộp phẳng các mảng `items` từ tất cả thiết bị thành công và sắp xếp giảm dần theo `created_at` (mới nhất lên đầu):
        const combined = available
          .flatMap((result) => result.items) // Trải phẳng mảng 2 chiều kết quả từng thiết bị thành một danh sách log thống nhất.
          .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)); // Chuyển ISO timestamp sang epoch ms bằng `Date.parse` để sắp xếp chính xác theo thời gian giảm dần.
        updateTotals(combined.length, available[0]); // Cập nhật `total` và `totalPages` theo chế độ tổng hợp (`combined.length`) hoặc đơn thiết bị (`available[0]`).
        setActionLogs(combined.filter((row): row is ActionLogItem => 'command_payload' in row)); // Dùng type predicate lọc đúng các dòng `ActionLogItem` (có `command_payload`) vào state `actionLogs`.
        setTelemetryLogs(combined.filter((row): row is TelemetryLogItem => 'payload' in row)); // Dùng type predicate lọc đúng các dòng `TelemetryLogItem` (có `payload`) vào state `telemetryLogs`.
        setLoadedQuery(query); // Ghi dấu `query` hiện tại đã tải xong thành công, giúp `current = (loadedQuery === query)` chuyển thành `true` để mở hiển thị bảng.
        hasLoadedOnceRef.current = true; // Đánh dấu đã tải thành công ít nhất 1 lần để các lần đổi lọc sau chỉ xoay icon `isRefreshing` thay vì hiện skeleton.
      } catch (err: unknown) {
        // Chỉ ghi nhận lỗi vào state nếu request thất bại này vẫn là phiên bản mới nhất (`version === requestVersion.current`):
        if (version === requestVersion.current) {
          setError(err instanceof Error ? err.message : 'Lỗi tải nhật ký từ máy chủ'); // Trích xuất thông điệp lỗi an toàn từ `unknown` để hiện lên banner đỏ.
        }
      } finally {
        // Chỉ giải phóng khóa `fetching` và tắt các cờ loading nếu chính request phiên bản hiện tại vừa kết thúc:
        if (version === requestVersion.current) {
          fetching.current = false; // Mở khóa `fetching` để các lượt polling nền 5 giây tiếp theo hoặc thao tác lọc mới được phép chạy.
          setIsLoading(false); // Tắt trạng thái skeleton tải lần đầu sau khi luồng tải dữ liệu đã kết thúc hoàn toàn.
          setIsRefreshing(false); // Tắt icon xoay tải lại trên thanh công cụ sau khi request hiện hành đã hoàn tất hoặc gặp lỗi.
        }
      }
    },
    [ // Mảng dependency của `useCallback`: hàm `loadRealLogs` chỉ tạo tham chiếu mới khi bộ lọc, trang server hoặc danh sách thiết bị ổn định thay đổi.
      selectableDevices, // Danh sách thiết bị hợp lệ cho tab hiện tại (`ACTUATOR` hoặc `SENSOR`), đã được ổn định tham chiếu qua `signature`.
      effectiveSelectedDeviceId, // ID thiết bị đang chọn có hiệu lực (`'ALL'` hoặc UUID của một thiết bị nằm trong `selectableDevices`).
      activeLogType, // Loại nhật ký đang xem (`'ACTION'` cho lệnh điều khiển hoặc `'TELEMETRY'` cho chỉ số cảm biến).
      fromDate, // Chuỗi ngày bắt đầu lọc `yyyy-MM-dd` từ ô chọn ngày trên thanh công cụ bộ lọc.
      toDate, // Chuỗi ngày kết thúc lọc `yyyy-MM-dd` từ ô chọn ngày trên thanh công cụ bộ lọc.
      serverPage, // Số trang gửi lên API server (`0` nếu đang ở chế độ `ALL`, hoặc `page` thật nếu đang xem chi tiết 1 thiết bị).
      overview, // Cờ boolean xác định đang ở chế độ tổng hợp `ALL` hay xem chi tiết 1 thiết bị cụ thể.
      query, // Chuỗi khóa `[pageKey, serverPage]` dùng để ghi vào `loadedQuery` sau khi tải xong, đồng bộ hiển thị bảng.
      filterActionType, // Bộ lọc nguồn kích hoạt lệnh (`'ALL' | 'MANUAL' | 'AUTOMATED'`) truyền cho API `/actions`.
      filterOfflineOnly, // Cờ boolean lọc riêng các bản ghi được thiết bị đồng bộ bù từ bộ nhớ Flash offline.
    ]
  );

  // ============================================================================
  // EFFECT 2: TỰ ĐỘNG TẢI NHẬT KÝ KHI `loadRealLogs` THAY ĐỔI & TƯƠNG THÍCH REACT 18 STRICTMODE
  // Mẹo `setTimeout(..., 0)` + `cancelRequest()` trong cleanup: khi React 18 StrictMode mount -> unmount -> remount tức thì trong dev,
  // lần mount đầu bị `clearTimeout` hủy trước khi kịp gọi API, chỉ lần mount thật thứ 2 mới bắn request!
  // ============================================================================
  // Chỉ tải lại khi danh sách thiết bị, thiết bị được chọn hoặc loại log thay đổi
  useEffect(() => {
    const timer = setTimeout(() => { // Đẩy `loadRealLogs()` xuống macrotask kế tiếp để cleanup của StrictMode kịp hủy nếu component bị remount ngay lập tức.
      void loadRealLogs(); // Gọi `loadRealLogs()` ở chế độ chủ động (`silent = false`), dùng `void` để chỉ rõ không cần await trong callback `setTimeout`.
    }, 0);
    return () => {
      clearTimeout(timer); // Hủy timer nếu `loadRealLogs` đổi hoặc component unmount trước khi macrotask chạy.
      cancelRequest(); // Tăng `requestVersion` và mở khóa `fetching` để hủy bỏ kết quả của request cũ đang bay trên mạng.
    };
  }, [loadRealLogs, cancelRequest]);

  // ============================================================================
  // EFFECT 3: POLLING NGẦM MỖI 5 GIÂY (CHỈ CHẠY KHI `page === 0` VÀ TAB ĐANG HIỂN THỊ)
  // Tại sao dừng polling khi `page !== 0`: Nếu người dùng đang lật sang trang 2, 3 để đọc lịch sử cũ,
  // việc tự động nạp log mới mỗi 5s ở trang 0 sẽ làm xê dịch vị trí các dòng cũ đang đọc!
  // ============================================================================
  // Đồng bộ ngầm nhật ký mỗi 5 giây mà KHÔNG bật loading skeleton (tránh nhấp nháy UI)
  useEffect(() => {
    if (page !== 0) return; // Chỉ bật bộ đếm polling khi người dùng đang đứng ở trang đầu tiên (`page === 0`) để theo dõi luồng sự kiện mới nhất.
    const interval = setInterval(() => {
      // Chỉ gửi request ngầm khi tab trình duyệt đang được người dùng mở xem (`visibilityState === 'visible'`), tránh lãng phí băng thông khi chạy nền:
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void loadRealLogs({ silent: true }); // Gọi ở chế độ `silent: true` để không nhấp nháy skeleton/spinner và không ghi đè banner lỗi.
      }
    }, 5000); // Chu kỳ đồng bộ 5000ms (5 giây), khớp với chu kỳ polling của trang `EnergyPage`.
    return () => {
      clearInterval(interval); // Dọn sạch `setInterval` mỗi khi người dùng lật sang trang > 0, đổi bộ lọc hoặc rời khỏi tab Nhật ký.
      if (overview && fetching.current) { // Nếu đang trong chế độ tổng hợp `ALL` (bắn nhiều request) mà vẫn còn request đang chạy lúc cleanup, hủy logic request đó ngay.
        cancelRequest(); // Tăng `requestVersion` và reset `fetching.current` để tránh request tổng hợp cũ ghi đè state mới.
      }
    };
  }, [loadRealLogs, page, overview, cancelRequest]);

  // ============================================================================
  // GIÁ TRỊ TRẢ VỀ CHO `AuditLogsTab.tsx` — ĐỒNG BỘ TRẠNG THÁI BỘ LỌC, PHÂN TRANG & DỮ LIỆU ĐÃ CẮT TRANG
  // Bảo vệ tính nhất quán UI bằng biến `current`: khi bộ lọc vừa đổi nhưng dữ liệu mới chưa về (`!current`),
  // trả mảng rỗng và `total = 0` thay vì hiển thị nhầm dữ liệu cũ của bộ lọc trước.
  // ============================================================================
  return {
    selectedDeviceId: effectiveSelectedDeviceId, // Trả về ID thiết bị hiệu lực (`'ALL'` hoặc UUID hợp lệ) để đồng bộ thẻ `<select>` trên UI.
    setSelectedDeviceId, // Setter thay đổi thiết bị đang lọc trong dropdown (kích hoạt tính lại `pageKey` và reset trang về `0`).
    activeLogType, // Loại nhật ký hiện hành (`'ACTION'` hoặc `'TELEMETRY'`) dùng để chuyển đổi giao diện hai bảng trên `AuditLogsTab`.
    setActiveLogType, // Setter chuyển qua lại giữa tab Lệnh điều khiển và tab Chỉ số cảm biến.
    filterActionType, // Bộ lọc nguồn kích hoạt hiện tại (`'ALL' | 'MANUAL' | 'AUTOMATED'`) cho thanh chọn nguồn lệnh.
    setFilterActionType, // Setter cập nhật bộ lọc nguồn kích hoạt (`Tất cả`, `Thủ công`, `Luật tự động`).
    filterOfflineOnly, // Trạng thái boolean của checkbox chỉ xem các bản ghi được đồng bộ bù từ bộ nhớ offline.
    setFilterOfflineOnly, // Setter bật/tắt chế độ chỉ lọc các bản ghi đồng bộ bù khi mất kết nối mạng.
    fromDate, // Chuỗi ngày bắt đầu `yyyy-MM-dd` đang gắn vào ô nhập `<input type="date">` trên thanh lọc.
    toDate, // Chuỗi ngày kết thúc `yyyy-MM-dd` đang gắn vào ô nhập `<input type="date">` trên thanh lọc.
    setFromDate, // Setter cập nhật mốc ngày bắt đầu lọc nhật ký theo định dạng `yyyy-MM-dd` khi người dùng chọn lịch.
    setToDate, // Setter cập nhật mốc ngày kết thúc lọc nhật ký theo định dạng `yyyy-MM-dd` khi người dùng chọn lịch.
    page, // Chỉ số trang hiện tại (bắt đầu từ `0`) đã được kiểm soát và kẹp biên hợp lệ bởi `useTablePage`.
    totalPages: current ? totalPages : 0, // Chỉ trả tổng số trang thật khi `current === true` (dữ liệu đã khớp bộ lọc mới), ngược lại tạm trả `0`.
    total: current ? total : 0, // Chỉ trả tổng số bản ghi khi `current === true` để thanh thống kê không hiển thị số lượng lệch bộ lọc.
    setPage, // Hàm chuyển trang (`setPage(next)`) đã bọc kiểm tra biên `[0, last]`, truyền xuống `TablePagination`.
    selectableDevices, // Danh sách thiết bị hợp lệ (`ACTUATOR` hoặc `SENSOR`) cho dropdown lọc thiết bị của tab hiện hành.
    // Tách dữ liệu trả về cho bảng Lệnh điều khiển theo 2 chế độ:
    filteredActionLogs: !current // Nếu dữ liệu đang giữ chưa khớp `query` hiện tại -> tạm trả mảng rỗng `[]` để tránh lóe dữ liệu cũ;
      ? [] // Mảng rỗng tạm thời trong lúc chờ kết quả của bộ lọc hoặc trang mới trả về.
      : overview // nếu đang ở chế độ `ALL` (`overview === true`) -> tự cắt trang 20 dòng trên client bằng `.slice(start, start + 20)`;
        ? actionLogs.slice(start, start + AUDIT_LOG_PAGE_SIZE) // Cắt đúng 20 dòng thuộc trang `page` hiện tại từ mảng tổng hợp đa thiết bị.
        : actionLogs, // ngược lại (đang chọn 1 thiết bị) -> trả nguyên trang 20 dòng đã được PostgreSQL cắt sẵn từ server.
    // Tách dữ liệu trả về cho bảng Chỉ số cảm biến theo đúng quy tắc 2 chế độ tương tự như trên:
    filteredTelemetryLogs: !current // Nếu dữ liệu chưa khớp `query` mới -> trả mảng rỗng `[]` tránh chớp dữ liệu cũ của bộ lọc trước;
      ? [] // Mảng rỗng tạm thời khi người dùng vừa đổi bộ lọc hoặc vừa lật trang mới.
      : overview // chế độ `ALL` -> cắt 20 dòng từ mảng tổng hợp `telemetryLogs` theo vị trí `start`;
        ? telemetryLogs.slice(start, start + AUDIT_LOG_PAGE_SIZE) // Cắt đúng 20 dòng dữ liệu cảm biến thuộc trang `page` trên client.
        : telemetryLogs, // chế độ 1 thiết bị -> trả nguyên trang dữ liệu cảm biến từ server.
    isLoading, // Cờ bật skeleton toàn bảng (chỉ `true` ở lần tải đầu tiên khi `hasLoadedOnceRef.current === false`).
    isRefreshing, // Cờ bật trạng thái xoay nhẹ icon nút Làm mới khi đang lọc lại hoặc đổi trang sau lần tải đầu.
    error, // Thông báo lỗi toàn phần hoặc cảnh báo thiếu một phần thiết bị (`partial`) để hiển thị banner phía trên bảng.
    loadRealLogs: () => loadRealLogs({ silent: false }), // Bọc hàm `loadRealLogs` với `silent: false` cho nút "Làm mới" thủ công trên giao diện.
  };
}
```

---

## 4. `useTablePage.ts` — Hook phân trang dùng chung gắn với khóa bộ lọc

```ts
// ============================================================================
// FILE: frontend/src/features/energy/hooks/useTablePage.ts
// Hook nhỏ gọn nhưng cực kỳ quan trọng: giữ chỉ số `page` luôn gắn với chuỗi `key` của bộ lọc,
// tự động reset về trang `0` ngay khi `key` đổi và kẹp chặt `page` trong biên hợp lệ `[0, totalPages - 1]`.
// ============================================================================
import { useState } from 'react'; // Nhập `useState` từ React để lưu cặp trạng thái `{ key, page }` gắn liền nhau trong cùng 1 state.

export function useTablePage(key: string, totalPages: number) { // Nhận `key` (chuỗi JSON đại diện toàn bộ bộ lọc) và `totalPages` (tổng số trang hiện có).
  const [selection, setSelection] = useState({ key, page: 0 }); // Lưu đồng thời `key` lúc chọn trang và `page` tương ứng, giúp phát hiện `key` đổi ngay trong pha render mà không cần `useEffect` trễ 1 nhịp.
  const last = Math.max(0, totalPages - 1); // Tính chỉ số trang cuối cùng hợp lệ (`totalPages - 1`), dùng `Math.max(0, ...)` để không bao giờ âm khi `totalPages === 0`.
  // Nếu `selection.key === key` (bộ lọc không đổi) -> giữ `selection.page` nhưng kẹp không vượt quá `last`; nếu bộ lọc đã đổi -> lập tức trả `0`:
  const page = selection.key === key ? Math.min(selection.page, last) : 0;
  // Đồng bộ lại state `selection` ngay trong thân render (React derived-state pattern) nếu `key` vừa đổi hoặc `page` vừa bị kẹp xuống `last`:
  if (selection.key !== key || selection.page !== page) setSelection({ key, page });
  return {
    page, // Trả về chỉ số trang hiện tại đã được bảo vệ hợp lệ (`0 <= page <= last`).
    totalPages, // Truyền tiếp `totalPages` ra ngoài để component phân trang biết tổng số trang cần vẽ.
    setPage: (next: number) => setSelection({ key, page: Math.max(0, Math.min(last, next)) }), // Hàm đổi trang an toàn: luôn kẹp `next` trong `[0, last]` và gắn kèm `key` hiện tại.
  };
}
```

---

## 5. `useDeviceUsageTable.ts` — Bảng xếp hạng, tìm kiếm, lọc phòng & định dạng thiết bị

```ts
// ============================================================================
// FILE: frontend/src/features/energy/hooks/useDeviceUsageTable.ts
// Móc nối: Nhận `deviceUsages` từ Zustand store (`EnergyPage` -> `DeviceUsageTable`),
// thực hiện xếp hạng, tìm kiếm, lọc không gian, đếm cảnh báo quên tắt, phân trang 10 dòng và định dạng chuỗi hiển thị.
// ============================================================================
import { useMemo, useState } from 'react'; // Nhập `useMemo` (tránh lọc/tính lại khi state khác đổi) và `useState` (lưu chuỗi tìm kiếm và phòng đang chọn).
import { useTablePage } from './useTablePage'; // Nhập hook phân trang dùng chung để tự reset bảng về trang `0` khi người dùng gõ tìm kiếm hoặc đổi phòng.
import type { DeviceUsage } from '../types'; // Nhập kiểu `DeviceUsage` (17 trường) mô tả số liệu tiêu thụ của từng thiết bị từ `./types`.
import { formatOnBadgeDuration, formatKwhDisplay } from '../utils/energyUtils'; // Nhập 2 hàm định dạng thuần từ `energyUtils.ts`: hiển thị thời lượng bật liên tục (`18s`/`12p`) và hiển thị kWh thông minh (3-4 chữ số lẻ).

const PAGE_SIZE = 10; // Cố định hiển thị 10 thiết bị trên mỗi trang trong bảng xếp hạng `DeviceUsageTable` (khác với 20 dòng/trang của bảng Nhật ký).

export function useDeviceUsageTable(deviceUsages: DeviceUsage[]) { // Nhận mảng `deviceUsages` đã được Backend B11 sắp xếp sẵn theo mức tiêu thụ kWh giảm dần.
  const [search, setSearch] = useState(''); // State lưu từ khóa người dùng gõ vào ô tìm kiếm theo tên thiết bị hoặc tên phòng.
  const [selectedSpace, setSelectedSpace] = useState<string>('ALL'); // State lưu tên phòng đang được lọc trong dropdown (`'ALL'` là xem tất cả các phòng).

  // Tạo danh sách các tùy chọn phòng cho dropdown `<select>`, tự động trích xuất từ `deviceUsages` và khử trùng bằng `Set`:
  const spaces = useMemo(() => {
    const list = Array.from(new Set(deviceUsages.map((d) => d.space_name).filter(Boolean))); // Lấy các `space_name` khác rỗng/null, loại trùng bằng `Set` rồi chuyển về mảng.
    return ['ALL', ...list]; // Đưa `'ALL'` lên vị trí đầu tiên của danh sách lựa chọn để người dùng dễ quay lại chế độ xem toàn nhà.
  }, [deviceUsages]);

  // Gắn số thứ tự `rank` theo thứ tự gốc từ Backend TRƯỚC khi gọi `.filter(...)`:
  // Tại sao làm vậy: Để dù người dùng gõ tìm kiếm hay lọc riêng "Phòng ngủ", thiết bị top 1 toàn nhà vẫn giữ nguyên huy hiệu `#1` chứ không bị đánh số lại thành `#1` giả!
  const filteredDevices = useMemo(() => {
    return deviceUsages
      .map((device, index) => ({ ...device, rank: index + 1 })) // Gắn `rank = index + 1` cố định theo thứ tự kWh giảm dần toàn hệ thống.
      .filter((d) => {
        const matchSearch = // Kiểm tra từ khóa tìm kiếm (không phân biệt hoa/thường) có khớp tên thiết bị hoặc tên phòng hay không:
          d.device_name.toLowerCase().includes(search.toLowerCase()) || // So khớp chuỗi tìm kiếm (đã chuẩn hóa chữ thường) với tên thiết bị (`device_name`).
          d.space_name.toLowerCase().includes(search.toLowerCase()); // Hoặc so khớp chuỗi tìm kiếm với tên phòng/không gian chứa thiết bị (`space_name`).
        const matchSpace = selectedSpace === 'ALL' || d.space_name === selectedSpace; // Kiểm tra điều kiện lọc phòng: luôn đúng nếu chọn `'ALL'`, ngược lại phải trùng `space_name`.
        return matchSearch && matchSpace; // Thiết bị chỉ xuất hiện khi thỏa mãn đồng thời cả ô tìm kiếm và dropdown phòng.
      });
  }, [deviceUsages, search, selectedSpace]);

  // Đếm tổng số thiết bị toàn nhà đang bật vượt quá ngưỡng `max_on_minutes` (`is_over_runtime_alert === true`) để hiển thị banner cảnh báo đỏ trên đầu bảng:
  const alertCount = useMemo(() => {
    return deviceUsages
      .map((device, index) => ({ ...device, rank: index + 1 })) // Duyệt trên toàn bộ `deviceUsages` (không phụ thuộc bộ lọc tìm kiếm/phòng) để không bỏ sót cảnh báo quên tắt ở phòng khác.
      .filter((d) => d.is_over_runtime_alert).length; // Đếm số thiết bị có cờ `is_over_runtime_alert === true`.
  }, [deviceUsages]);

  const total = filteredDevices.length; // Tổng số thiết bị sau khi lọc theo từ khóa và phòng, dùng để tính tổng số trang và hiển thị bộ đếm kết quả.
  const pagination = useTablePage( // Khởi tạo phân trang gắn với khóa `[search, selectedSpace]` để tự động quay về trang `0` khi người dùng gõ tìm kiếm hoặc đổi phòng:
    JSON.stringify([search, selectedSpace]), // Chuỗi hóa bộ lọc hiện tại làm khóa nhận diện cho `useTablePage`.
    Math.ceil(total / PAGE_SIZE) // Tính tổng số trang dựa trên `PAGE_SIZE = 10` thiết bị/trang.
  );
  const start = pagination.page * PAGE_SIZE; // Tính chỉ số bắt đầu trong mảng `filteredDevices` cho trang hiện tại (`page * 10`) để cắt dữ liệu hiển thị.
  // Chỉ cắt 10 thiết bị thuộc trang đang xem (`slice(start, start + 10)`) rồi mới tính và định dạng các chuỗi hiển thị để tối ưu hiệu năng:
  const rows = filteredDevices.slice(start, start + PAGE_SIZE).map((device) => ({
    ...device, // Giữ toàn bộ các trường gốc của `DeviceUsage` kèm `rank` đã gắn ở trên.
    onDurationLabel: formatOnBadgeDuration(device.current_on_duration_seconds), // Định dạng thời lượng bật liên tục thành `"18s"` (nếu < 60s) hoặc `"12p"` cho huy hiệu trạng thái `ON`.
    kwhLabel: formatKwhDisplay(device.total_kwh, 3, 0.001), // Định dạng điện năng tiêu thụ với 3 chữ số thập phân (hoặc 4 chữ số nếu `0 < kwh < 0.001`) cho bảng chi tiết.
    autoPercent: Math.round( // Tính phần trăm thời gian chạy Tự động làm tròn số nguyên (0..100%) để vẽ thanh tiến trình tỷ lệ Tự động/Thủ công:
      (device.auto_runtime_seconds / Math.max(1, device.runtime_seconds)) * 100 // Dùng `Math.max(1, device.runtime_seconds)` làm mẫu số để chặn tuyệt đối lỗi chia cho `0` (`NaN`) khi thiết bị chưa chạy giây nào.
    ),
    cost: Math.round(device.estimated_cost).toLocaleString('vi-VN'), // Làm tròn chi phí ước tính về đồng nguyên và định dạng dấu chấm phân cách hàng nghìn chuẩn Việt Nam (`vi-VN`).
  }));
  // Trả về toàn bộ dữ liệu đã định dạng, state bộ lọc và đối tượng phân trang cho `DeviceUsageTable.tsx`:
  return {
    rows, // Mảng tối đa 10 dòng thiết bị thuộc trang hiện tại đã được gắn sẵn `rank`, `onDurationLabel`, `kwhLabel`, `autoPercent` và `cost`.
    search, // Giá trị chuỗi tìm kiếm hiện tại đang nhập để binding hai chiều vào ô `<input>` trên thanh công cụ.
    setSearch, // Setter cập nhật từ khóa tìm kiếm theo tên thiết bị hoặc tên phòng (tự động reset trang về `0`).
    selectedSpace, // Tên phòng đang lọc hiện tại (`'ALL'` hoặc tên một không gian cụ thể trong ngôi nhà).
    setSelectedSpace, // Setter cập nhật lựa chọn phòng đang lọc (tự động kéo `useTablePage` quay về trang `0`).
    spaces, // Danh sách toàn bộ tên phòng khả dụng (luôn đặt `'ALL'` ở vị trí đầu tiên) để render các `<option>` của dropdown.
    alertCount, // Tổng số thiết bị toàn nhà đang bật vượt quá ngưỡng `max_on_minutes` (`is_over_runtime_alert === true`).
    total, // Tổng số thiết bị khớp điều kiện tìm kiếm và phòng hiện tại dùng cho bộ đếm kết quả và phân trang.
    pagination, // Đối tượng phân trang `{ page, totalPages, setPage }` trả ra từ `useTablePage` cho component `TablePagination`.
  };
}
```
