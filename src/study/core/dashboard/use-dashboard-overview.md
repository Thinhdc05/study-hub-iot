# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `useDashboardOverview.ts` & `useDashboardInsights.ts`

Cặp custom hook `useDashboardOverview.ts` và `useDashboardInsights.ts` (đặt tại `frontend/src/features/dashboard/hooks/`) đóng vai trò tầng điều phối dữ liệu trung tâm cho trang tổng quan `DashboardOverviewPage.tsx` (sau đợt tách hook `#72` và tái thiết kế `#82`). `useDashboardOverview` kết nối đồng thời 4 nguồn dữ liệu (`useAuthStore`, `useDashboardStore`, `useDevicesStore`, `systems/api`), duy trì vòng polling 5 giây (đồng bộ Gateways, Stats và Device Shadow), gọi `buildOverview()` để dựng toàn bộ view-model của trang, quản lý khóa gửi lệnh theo từng thiết bị (`sending`) và cung cấp cấu trúc `Overview` chặt chẽ cho mọi component con; trong khi `useDashboardInsights` chạy chu kỳ 30 giây tải song song điện năng 7 ngày, công suất định mức/cảnh báo quá giờ và phiên bản firmware OTA mới nhất kèm chốt khóa phạm vi `key` chống rò rỉ dữ liệu giữa các ngôi nhà.

## 1. `useDashboardOverview.ts` — Imports, Store & State khởi tạo

Phần đầu của `useDashboardOverview.ts` nạp các hook React, các Zustand store dùng chung, API lấy danh sách ngôi nhà/phòng/Gateway, bộ biến đổi thuần `overview.ts` và hook phụ trợ `useDashboardInsights`, rồi khai báo toàn bộ state UI cục bộ của trang `/`.

```ts
// ============================================================================
// CỤM IMPORT 1: Các React Hook lõi (`useEffect`, `useMemo`, `useState`) phục vụ vòng đời tải/polling dữ liệu, ghi nhớ view-model và quản lý state UI cục bộ
// Móc nối: Tách biệt logic đồng bộ bất đồng bộ khỏi `DashboardOverviewPage.tsx` để component trang chỉ làm nhiệm vụ trình bày JSX.
// ============================================================================
import { useEffect, useMemo, useState } from 'react'; // Nhập 3 hook chuẩn của React: `useEffect` chạy luồng nạp ban đầu + vòng lặp polling 5s, `useMemo` tránh tính lại `buildOverview` khi state không liên quan (như `roomId`/`expanded`/`sending`) thay đổi, và `useState` lưu state cục bộ của trang.

// ============================================================================
// CỤM IMPORT 2: Kết nối 3 Zustand Store toàn cục/tính năng (`Auth`, `Dashboard`, `Devices`) và API lấy danh sách Gateway / System / Space
// Móc nối: Tạo thành 4 nguồn dữ liệu hợp nhất cho Dashboard: User đăng nhập + Dashboard Stats/Config + Devices/Gateways Shadow + Danh sách Hệ thống/Phòng.
// ============================================================================
import { useAuthStore } from '../../../store/authStore'; // Nhập store xác thực toàn cục để lấy đối tượng `user` hiện tại (cung cấp `user?.username` cho lời chào ở phần `header`).
import { useDashboardStore } from '../store'; // Nhập Zustand store nội bộ của feature `dashboard`, quản lý `selectedSystemId`, `stats`, `config` (danh sách widget đã ghim), `groupBySpace`, `visibleSections` và các action như `loadDashboard`, `setSelectedSystem`, `setCustomizeModalOpen`.
import { useDevicesStore } from '../../devices/store'; // Nhập Zustand store của feature `devices`, giữ danh sách `devices`, `gateways` và cung cấp `loadData`, `refreshDevicesOnly` và `executeDeviceCommand` (hỗ trợ cả LAN Direct lẫn Cloud API + tự rollback khi lỗi).
import { devicesApi } from '../../devices/api'; // Nhập đối tượng `devicesApi` để gọi trực tiếp `devicesApi.getGateways()` trong vòng polling 5 giây nhằm làm mới trạng thái online/offline và phiên bản firmware của các Gateway.
import { getSystems, getSpacesBySystemId } from '../../systems/api'; // Nhập 2 hàm API phân hệ `systems` để lấy danh sách các ngôi nhà (`System`) và gọi song song lấy danh sách phòng (`Space`) thuộc từng ngôi nhà.
import type { SystemResponse, SpaceResponse } from '../../systems/types'; // Nhập các kiểu dữ liệu TypeScript thuần (`import type` bị xóa sạch khi biên dịch JS) định nghĩa cấu trúc DTO ngôi nhà và phòng từ Backend.

// ============================================================================
// CỤM IMPORT 3: Bộ hàm thuần biến đổi dữ liệu Dashboard (`overview.ts`) và Hook tải dữ liệu phụ trợ 30 giây (`useDashboardInsights`)
// Móc nối: Kết quả trả về của `useDashboardInsights` được truyền trực tiếp vào `buildOverview` để tính công suất tức thời, cảnh báo quá giờ, OTA và biểu đồ 7 ngày.
// ============================================================================
import { buildOverview, recentEvents, type DeviceRow } from '../utils/overview'; // Nhập `buildOverview` (hợp nhất devices/gateways/spaces/widgets/usages thành `rooms`, `pinned`, `attention`, `running`, `watts`), `recentEvents` (cắt top 5 sự kiện & đổi giờ UTC+7) và kiểu `DeviceRow` cho hàm `send`.
import { useDashboardInsights } from './useDashboardInsights'; // Nhập hook `useDashboardInsights` chạy song song ở chu kỳ 30 giây để lấy cột điện năng 7 ngày (`bars`), danh sách `DeviceUsage` và tag firmware `latest`.

// ============================================================================
// KHAI BÁO HOOK CHÍNH `useDashboardOverview`: Đọc Store dùng chung, State cục bộ UI & Hook `insights`
// ============================================================================
export function useDashboardOverview() { // Khai báo và xuất hook `useDashboardOverview()` làm điểm vào duy nhất cung cấp dữ liệu & hành động cho `DashboardOverviewPage.tsx`.
  const user = useAuthStore((s) => s.user); // Dùng selector `(s) => s.user` để chỉ subscribe đúng trường `user` từ `useAuthStore`, tránh render lại trang nếu các cờ khác trong `authStore` thay đổi.
  const dashboard = useDashboardStore(); // Lấy toàn bộ state & action của `useDashboardStore` để vừa bóc tách các trường dùng nội bộ, vừa rải (`...dashboard`) vào object trả về cho UI dùng tiếp (như `toggleSection`, `setGroupBySpace`, `isCustomizeModalOpen`).
  const { selectedSystemId, setSelectedSystem, config, groupBySpace, stats } = dashboard; // Giải cấu trúc các trường thường xuyên đọc/truyền vào `useMemo` và `useEffect`: hệ thống đang chọn, hàm đổi hệ thống, cấu hình widget ghim, cờ nhóm theo phòng và thống kê tổng hợp.
  const { devices, gateways, loadData, executeDeviceCommand } = useDevicesStore(); // Lấy danh sách `devices`, `gateways`, hàm `loadData` (nạp đầy đủ templates/spaces/gateways/devices) và `executeDeviceCommand` (gửi lệnh điều khiển có LAN fallback & rollback).

  // --------------------------------------------------------------------------
  // CỤM STATE CỤC BỘ (`useState`): Lưu trữ danh sách nhà/phòng đã chuẩn hóa, cờ sẵn sàng/lỗi và trạng thái tương tác trên trang
  // --------------------------------------------------------------------------
  const [systems, setSystems] = useState<SystemResponse[]>([]); // Lưu mảng toàn bộ ngôi nhà (`SystemResponse[]`) của người dùng để vừa đổ vào bộ lọc header, vừa truyền vào `useDashboardInsights` và `buildOverview`.
  const [spaces, setSpaces] = useState<SpaceResponse[]>([]); // Lưu mảng toàn bộ phòng (`SpaceResponse[]`) đã gộp phẳng và khử trùng từ mọi ngôi nhà để ánh xạ sang thẻ phòng và widget ghim.
  const [revision, setRevision] = useState(0); // Bộ đếm nguyên khởi tạo bằng `0`, tăng thêm `1` mỗi lần người dùng bấm nút "Làm mới" (`refresh`) để kích hoạt chạy lại cả `EFFECT 1` (tải nền), `EFFECT 2` (reset timer 5s) và `useDashboardInsights`.
  const [ready, setReady] = useState(false); // Cờ đánh dấu lần tải dữ liệu nền đầu tiên đã hoàn tất (`true`), giúp UI chưa vội hiện trạng thái rỗng giả và chặn vòng polling 5s chạy đè trước khi dữ liệu gốc về đủ.
  const [failed, setFailed] = useState(false); // Cờ báo lỗi khi nạp `systems`/`spaces`/`loadData` thất bại; `DashboardOverviewPage` dùng cờ này để hiện màn hình lỗi (nếu `!ready`) hoặc banner cảnh báo dữ liệu cũ (nếu đã `ready` nhưng refresh lỗi).
  const [roomId, setRoomId] = useState(''); // Lưu ID của phòng đang được mở trong ngăn kéo chi tiết `RoomDrawer`; chuỗi rỗng `''` biểu thị ngăn kéo đang đóng.
  const [expanded, setExpanded] = useState(false); // Cờ mở rộng danh sách thẻ phòng ở khu vực "Không gian của bạn": `false` chỉ hiện tối đa 6 phòng đầu, `true` hiện toàn bộ `overview.rooms`.
  const [sending, setSending] = useState<string[]>([]); // Mảng chứa danh sách `device.id` đang chờ API gửi lệnh điều khiển hoàn tất, dùng để khóa nút bấm tránh người dùng double-click gửi trùng lệnh.
  const insights = useDashboardInsights(systems, selectedSystemId, revision); // Gọi hook phụ trợ với `(systems, selectedSystemId, revision)` để tải biểu đồ 7 ngày (`bars`), `usages` và `latest` firmware theo chu kỳ 30 giây (trả `undefined` khi chưa khớp phạm vi).
```

## 2. Vòng đời tải nền (`EFFECT 1`), Polling 5 giây (`EFFECT 2`) & Tính toán `overview`

Hai khối `useEffect` dưới đây tách bạch rõ hai pha: pha tải nền đầy đủ (chỉ chạy lúc mount hoặc khi người dùng bấm Làm mới tăng `revision`) và pha auto-polling 5 giây nhẹ nhàng (chỉ làm mới Gateway, Stats và Device Shadow khi tab đang mở và `ready === true`).

```ts
  // ============================================================================
  // EFFECT 1: Tải dữ liệu nền tảng ban đầu (`systems`, `spaces`, `devices`, `gateways`) và tự chọn ngôi nhà mặc định
  // Móc nối: Chỉ phụ thuộc `[revision, loadData, setSelectedSystem]`; `loadData` và `setSelectedSystem` là action tham chiếu ổn định của Zustand nên effect chỉ chạy lại khi bấm Làm mới (`revision` tăng).
  // ============================================================================
  useEffect(() => { // Khởi chạy side-effect tải toàn bộ dữ liệu gốc cần thiết cho Dashboard mỗi khi component mount hoặc `revision` thay đổi.
    let cancelled = false; // Biến cờ cục bộ theo từng lần chạy effect, ngăn không cho gọi `setState` sau khi component unmount hoặc khi có lượt tải `revision` mới hơn đã bắt đầu.
    async function load() { // Định nghĩa hàm bất đồng bộ `load()` bên trong `useEffect` vì bản thân callback của `useEffect` không được phép trả về `Promise`.
      try { // Bọc toàn bộ chuỗi gọi API trong khối `try/catch` để bắt lỗi mạng/HTTP và bật cờ `failed` cho giao diện hiển thị nút Thử lại.
        // Chạy song song 2 nhánh độc lập để giảm tổng thời gian chờ (latency): lấy danh sách nhà (`size: 100`) và gọi `loadData()` nạp templates/gateways/devices vào `useDevicesStore`.
        const [page] = await Promise.all([getSystems({ size: 100 }), loadData()]);
        if (cancelled) return; // Kiểm tra ngay sau `await`: nếu effect đã bị cleanup trong lúc chờ API thì thoát sớm, tránh ghi đè dữ liệu lỗi thời.
        // Sau khi có danh sách `page.content` (các ngôi nhà), gọi song song `getSpacesBySystemId` cho từng `sys.id` (tối đa 100 phòng/nhà) để lấy đủ danh sách phòng thô chưa ghép tên nhà.
        const results = await Promise.all(
          page.content.map((sys) => getSpacesBySystemId(sys.id, { size: 100 })) // Ánh xạ mỗi ngôi nhà `sys` thành một Promise gọi API `/systems/{id}/spaces`.
        ); // Chờ tất cả các Promise lấy phòng của mọi ngôi nhà hoàn tất cùng lúc.
        if (cancelled) return; // Kiểm tra lại cờ `cancelled` sau đợt `await` thứ hai để đảm bảo an toàn bộ nhớ và tránh race condition.
        const rooms = results.flatMap((result) => result.content); // Gộp phẳng (`flatMap`) mảng `content` từ từng trang kết quả theo ngôi nhà thành một danh sách phòng duy nhất.
        setSpaces([...new Map(rooms.map((room) => [room.id, room])).values()]); // Đưa các phòng vào `Map` khóa theo `room.id` để khử trùng lặp an toàn rồi rải `.values()` thành mảng mới lưu vào state `spaces`.
        setSystems(page.content); // Cập nhật danh sách ngôi nhà vào state `systems`, đồng thời kích hoạt `useDashboardInsights` tính lại `key` và tải dữ liệu năng lượng/OTA.
        const current = useDashboardStore.getState().selectedSystemId; // Đọc trực tiếp `selectedSystemId` mới nhất từ Zustand store (tránh closure cũ) để quyết định giữ lại hay chọn mặc định.
        // Quy tắc giữ hệ thống đang chọn: chỉ giữ `current` khi người dùng bấm Làm mới (`revision > 0`) và `current` là `'ALL'` hoặc ID đó vẫn còn tồn tại trong `page.content` mới tải về.
        const keep =
          revision > 0 && (current === 'ALL' || page.content.some((s) => s.id === current));
        setSelectedSystem(keep ? current : (page.content[0]?.id ?? 'ALL')); // Lần đầu vào trang (`revision === 0`) tự chọn ngôi nhà đầu tiên (`page.content[0]?.id`) để Dashboard tập trung ngay; nếu chưa có nhà nào thì fallback `'ALL'`, đồng thời gọi `loadDashboard(systemId)`.
        setReady(true); // Bật cờ `ready = true` để `DashboardOverviewPage` chuyển từ skeleton sang giao diện chính và kích hoạt vòng polling 5 giây ở `EFFECT 2`.
        setFailed(false); // Xóa cờ lỗi `failed` (nếu trước đó lần tải đầu hoặc lần refresh trước bị lỗi) sau khi nạp thành công toàn bộ dữ liệu.
      } catch { // Bắt bất kỳ lỗi nào phát sinh từ `getSystems` hoặc `getSpacesBySystemId` (lưu ý `loadData()` bên trong tự bắt lỗi từng nhánh).
        if (!cancelled) setFailed(true); // Chỉ bật `failed = true` khi effect chưa bị hủy, để UI hiện thông báo lỗi hoặc cảnh báo dữ liệu chưa cập nhật.
      }
    }
    void load(); // Thực thi ngay hàm `load()`; dùng toán tử `void` để chỉ rõ cố ý bỏ qua giá trị `Promise` trả về (đã xử lý lỗi bên trong).
    return () => { // Trả về hàm cleanup cho `useEffect`, được React gọi khi unmount hoặc trước khi `revision` kích hoạt lượt chạy mới.
      cancelled = true; // Bật cờ `cancelled = true` để hủy bỏ mọi lời gọi `setSpaces`/`setSystems`/`setReady`/`setFailed` từ lượt tải cũ đang treo.
    };
  }, [revision, loadData, setSelectedSystem]); // Mảng dependency gồm `revision` (tăng khi bấm Làm mới) và 2 action Zustand ổn định (`loadData`, `setSelectedSystem`).

  // ============================================================================
  // EFFECT 2: Vòng lặp Auto-Polling mỗi 5 giây đồng bộ Gateways, Dashboard Stats & Device Shadow
  // Móc nối: Chỉ kích hoạt khi `ready === true`; reset lại chu kỳ 5s mỗi khi `revision` tăng (bấm Làm mới thủ công) để không bị polling trùng ngay sau đó.
  // ============================================================================
  useEffect(() => { // Khởi tạo bộ đếm định kỳ 5 giây giữ cho trạng thái thiết bị, cảnh báo và Gateway luôn tươi mới gần thời gian thực.
    if (!ready) return; // Thoát sớm nếu lần tải dữ liệu nền ở `EFFECT 1` chưa hoàn tất (`ready === false`), tránh polling khi chưa có `systems`/`spaces`.
    let cancelled = false; // Cờ hủy của `EFFECT 2` để ngăn cập nhật `useDevicesStore` nếu hook đã unmount trong lúc 3 API polling đang chờ phản hồi.
    let busy = false; // Khóa chống chồng lấn (`mutex` đơn giản): nếu chu kỳ 5s trước mạng chậm chưa chạy xong thì lượt tick tiếp theo sẽ bỏ qua ngay.
    const timer = setInterval(async () => { // Đăng ký hàm callback bất đồng bộ chạy lặp lại mỗi `5000` mili-giây qua `setInterval`.
      if (document.hidden || busy) return; // Tiết kiệm tài nguyên & băng thông: tạm ngưng polling nếu người dùng chuyển sang tab khác (`document.hidden`) hoặc lượt trước vẫn đang `busy`.
      busy = true; // Khóa cờ `busy` trước khi phát đi 3 yêu cầu mạng song song để các tick sau không bắn dồn API.
      // Chạy song song 3 tác vụ cập nhật nhẹ nhằm giữ UI tươi mới mỗi 5 giây mà không tải lại dữ liệu tĩnh:
      // (1) `devicesApi.getGateways()` lấy lại danh sách Gateway mới nhất (bắt lỗi êm về `null` để 1 API lỗi không làm gãy 2 API còn lại).
      // (2) `loadDashboard(undefined, { silent: true })` chỉ tải lại `/dashboard/stats` (bỏ qua `/config` và không bật spinner `isLoading`).
      // (3) `refreshDevicesOnly()` cập nhật trạng thái `reported`/`desired` và `status` của thiết bị trong `useDevicesStore`.
      const [latest] = await Promise.all([
        devicesApi.getGateways().catch(() => null), // Gọi API lấy trạng thái online/offline & `currentVersion` của toàn bộ Gateway; nếu lỗi trả `null` để giữ nguyên dữ liệu cũ.
        useDashboardStore.getState().loadDashboard(undefined, { silent: true }), // Gọi `loadDashboard` ở chế độ `silent: true` với hệ thống đang chọn hiện tại (`undefined` -> lấy `selectedSystemId` trong store).
        useDevicesStore.getState().refreshDevicesOnly(), // Làm mới mảng `devices` trong `useDevicesStore` mà không gọi lại API templates/spaces/systems nặng nề.
      ]); // Đợi cả 3 tác vụ polling hoàn tất trước khi hợp nhất Gateway và nhả khóa `busy`.
      if (!cancelled && latest) { // Chỉ cập nhật Gateway vào store khi effect chưa bị hủy (`!cancelled`) và `devicesApi.getGateways()` trả về mảng hợp lệ (`latest !== null`).
        const updates = new Map(latest.map((g) => [g.id, g])); // Lập `Map` ánh xạ `gateway.id -> Controller` mới để tra cứu từng phần tử trong O(1) thay vì `.find()` lồng nhau.
        useDevicesStore.setState((state) => ({ // Cập nhật trực tiếp lát cắt `gateways` trong `useDevicesStore` theo dạng immutable update.
          gateways: state.gateways.map((g) => ({ ...g, ...updates.get(g.id) })), // Trộn (`spread`) các trường mới (như `isOnline`, `lastSeenAt`, `currentVersion`) vào từng Gateway hiện có mà vẫn giữ các trường đã enrich ở client (như `ipAddress`, `spaceName`).
        })); // Kết thúc hàm callback cập nhật state của `useDevicesStore.setState`.
      }
      busy = false; // Mở khóa `busy` sau khi toàn bộ lượt polling đã xong (kể cả khi `getGateways` trả `null`), sẵn sàng cho chu kỳ 5 giây kế tiếp.
    }, 5000); // Đặt chu kỳ lặp `5000` mili-giây (5 giây) cho vòng polling đồng bộ trạng thái gần thời gian thực.
    return () => { // Trả về hàm dọn dẹp cho `EFFECT 2` khi unmount hoặc khi `ready`/`revision` thay đổi.
      cancelled = true; // Đánh dấu lượt polling hiện tại đã bị hủy để không ghi đè store sau cleanup.
      clearInterval(timer); // Hủy `setInterval` nhằm tránh rò rỉ bộ nhớ và ngăn timer chạy ngầm sau khi rời trang Dashboard.
    };
  }, [ready, revision]); // Chạy lại effect khi `ready` chuyển sang `true` hoặc khi người dùng bấm Làm mới (`revision` tăng, giúp đồng bộ lại nhịp 5s).

  // ============================================================================
  // GHI NHỚ MÔ HÌNH TỔNG QUAN QUA `useMemo` + `buildOverview()`
  // Móc nối: Hợp nhất 9 đầu vào từ 4 nguồn thành cấu trúc `{ rooms, pinned, attention, running, watts, total, online }`.
  // ============================================================================
  const overview = useMemo( // Dùng `useMemo` để cache kết quả tính toán nặng của `buildOverview`, tránh chạy lại vòng lặp thiết bị/phòng khi chỉ đổi `roomId` (mở drawer) hay `sending`.
    () => // Hàm factory trả về giá trị đã tính của `buildOverview`.
      buildOverview({ // Truyền đối tượng `Inventory` tổng hợp đầy đủ dữ liệu hiện tại vào hàm thuần `buildOverview`.
        systems, // Danh sách toàn bộ ngôi nhà (`SystemResponse[]`) dùng để gắn tên nhà cho từng phòng khi đang xem `'ALL'`.
        spaces, // Danh sách toàn bộ phòng (`SpaceResponse[]`) để lọc theo phạm vi `selectedSystemId` và dựng thẻ phòng.
        devices, // Mảng toàn bộ thiết bị kèm Device Shadow (`reported`/`desired`) từ `useDevicesStore`.
        gateways, // Mảng toàn bộ Gateway (`Controller[]`) để biết trạng thái trực tuyến và kiểm tra bản cập nhật OTA.
        selected: selectedSystemId, // ID ngôi nhà đang chọn (`'ALL'` hoặc UUID một ngôi nhà cụ thể).
        widgets: config?.widgets ?? [], // Danh sách các widget được người dùng ghim từ `DashboardConfig`; fallback mảng rỗng `[]` nếu `config` chưa tải xong.
        usages: insights?.usages ?? [], // Danh sách thống kê điện năng & thời lượng bật liên tục (`DeviceUsage[]`) từ `useDashboardInsights`; fallback `[]` khi chưa có.
        latest: insights?.latest, // Tag phiên bản firmware OTA mới nhất (VD: `"v1.2.0"`), có thể là `undefined` nếu API OTA chưa xong hoặc lỗi.
        group: groupBySpace, // Cờ boolean bật/tắt việc sắp xếp các widget ghim theo nhóm tên phòng tiếng Việt.
      }),
    [systems, spaces, devices, gateways, selectedSystemId, config, insights, groupBySpace] // Danh sách 8 dependency: `overview` chỉ tính lại khi một trong các dữ liệu nguồn hoặc bộ lọc/bố cục này thay đổi.
  );
```

## 3. Gửi lệnh điều khiển (`send`), Chuẩn bị 4 thẻ KPI (`metrics`) & Giá trị trả về

Phần cuối của `useDashboardOverview.ts` xử lý thao tác bấm nút điều khiển an toàn (chặn bấm trùng và tự dọn khóa `sending` trong `finally`), tính lời chào theo giờ địa phương, tạo URL giữ ngữ cảnh `?systemId=...`, dựng 4 thẻ KPI và đóng gói đối tượng `Overview` trả về cho `DashboardOverviewPage.tsx`.

```ts
  // ============================================================================
  // HÀM `send(row, off)`: Gửi lệnh điều khiển thiết bị từ `ControlRows` hoặc nút `Tắt ngay` trên Banner cảnh báo
  // Móc nối: Gọi `useDevicesStore.executeDeviceCommand` (tự xử lý LAN Direct -> mDNS fallback -> Cloud API + rollback `desired` nếu lỗi).
  // ============================================================================
  async function send(row: DeviceRow, off = false) { // Khai báo hàm bất đồng bộ nhận `row` kiểu `DeviceRow` và tham số tùy chọn `off` (mặc định `false`; `true` khi gọi từ nút "Tắt ngay" của cảnh báo bật quá giờ).
    if (sending.includes(row.id) || row.disabled) return; // Chốt an toàn kép: bỏ qua nếu thiết bị đang có lệnh bay (`sending.includes(row.id)`) hoặc đang bị khóa (`row.disabled`: `stale`, `pending`, hay `unknown`).
    setSending((previous) => [...previous, row.id]); // Thêm `row.id` vào mảng `sending` theo kiểu immutable để giao diện chuyển nút của thiết bị này sang trạng thái đang chờ gửi.
    try { // Bọc lời gọi `executeDeviceCommand` trong `try/catch/finally` để luôn giải phóng `row.id` khỏi `sending` sau khi xong.
      await executeDeviceCommand(row.id, off ? { power: 'OFF' } : row.command); // Nếu `off === true` (từ banner cảnh báo) thì ép gửi `{ power: 'OFF' }`; ngược lại dùng `row.command` đã tính sẵn trong `deviceRow` (đảo `ON`/`OFF` hoặc xung còi `1000ms`).
    } catch { // Bắt lỗi ném ra từ `executeDeviceCommand` để không tạo unhandled promise rejection trên UI.
      // Không cần hiển thị toast hay rollback tại hook vì `useDevicesStore.executeDeviceCommand` đã tự hoàn tác `desired` và hiện `toast.error(...)` ở store.
      // The device store rolls back desired state and shows the failure.
    } finally { // Khối `finally` luôn chạy bất kể lệnh gửi thành công hay thất bại.
      setSending((previous) => previous.filter((id) => id !== row.id)); // Gỡ `row.id` khỏi mảng `sending` bằng `.filter(...)` để mở khóa nút điều khiển của thiết bị đó trên giao diện.
    }
  }

  // ============================================================================
  // CỤM TÍNH TOÁN PHỤ TRỢ HEADER, ĐIỀU HƯỚNG & 4 THẺ KPI (`metrics`)
  // ============================================================================
  const hour = new Date().getHours(); // Lấy giờ hiện tại (0–23) theo đồng hồ máy người dùng để chọn câu chào phù hợp trong ngày.
  const greeting = hour < 12 ? 'Chào buổi sáng' : hour < 18 ? 'Chào buổi chiều' : 'Chào buổi tối'; // Ánh xạ khung giờ sang lời chào tiếng Việt: trước 12h là sáng, từ 12h đến trước 18h là chiều, từ 18h trở đi là tối.
  const select = (id: string) => { // Định nghĩa callback `onSelectSystem` truyền cho `DashboardHeader` khi người dùng đổi ngôi nhà trên thanh chọn.
    setRoomId(''); // Đóng ngay `RoomDrawer` đang mở (nếu có) để tránh hiển thị chi tiết phòng của ngôi nhà cũ.
    setExpanded(false); // Thu gọn danh sách thẻ phòng về mặc định tối đa 6 thẻ khi chuyển sang ngữ cảnh ngôi nhà mới.
    setSelectedSystem(id); // Gọi action của `useDashboardStore` để đổi `selectedSystemId`, xóa `stats`/`config` cũ và tải lại dữ liệu cho nhà `id`.
  };
  const openCustomize = () => dashboard.setCustomizeModalOpen(true); // Tạo callback mở modal tùy chỉnh Dashboard (`CustomizeDashboardModal`) thông qua action của `useDashboardStore`.
  const refresh = () => setRevision((value) => value + 1); // Tạo callback cho nút "Làm mới": tăng `revision` lên 1 để tái kích hoạt cả `EFFECT 1`, `EFFECT 2` và `useDashboardInsights`.
  const query = selectedSystemId === 'ALL' ? '' : `&systemId=${selectedSystemId}`; // Tạo hậu tố query string `&systemId=...` khi đang lọc một ngôi nhà cụ thể (trả `''` nếu đang xem `'ALL'`) để giữ đúng ngữ cảnh khi điều hướng.
  const energyUrl = `/energy?tab=analytics${query}`; // Tạo đường dẫn sang tab phân tích điện năng của trang `/energy`, giữ nguyên ngôi nhà đang chọn qua `query`.
  const logsUrl = `/energy?tab=logs${query}`; // Tạo đường dẫn sang tab nhật ký hoạt động/telemetry của trang `/energy`, giữ nguyên ngôi nhà đang chọn qua `query`.

  // Khai báo mảng 4 thẻ KPI truyền xuống `DashboardKpiGrid.tsx` (hiển thị 4 chỉ số sống còn ngay đầu trang):
  const metrics = [ // Bắt đầu mảng `metrics` gồm 4 object có cấu trúc `{ title, value, note, href }`.
    { // Thẻ KPI 1: Số lượng thiết bị chấp hành đang bật và tổng công suất tức thời ước tính.
      title: 'Đang bật', // Nhãn tiêu đề tiếng Việt cho thẻ KPI thứ nhất (thống kê số thiết bị chấp hành đang hoạt động).
      value: `${overview.running} thiết bị`, // Số lượng thiết bị chấp hành đang bật và còn online (`overview.running`) kèm đơn vị `'thiết bị'`.
      note: // Dòng phụ chú hiển thị tổng công suất tức thời (Watt) của các thiết bị đang chạy.
        overview.watts === null // Kiểm tra xem `buildOverview` có trả về `null` (do có ít nhất 1 thiết bị đang chạy bị thiếu `effective_watts`) hay không.
          ? 'Thiếu công suất định mức' // Nếu thiếu công suất định mức của dù chỉ 1 thiết bị đang bật, báo rõ cho người dùng thay vì hiển thị tổng W bị thiếu hụt gây hiểu nhầm.
          : `Ước tính ${overview.watts.toLocaleString('vi-VN')} W`, // Nếu đủ công suất mọi thiết bị đang chạy, định dạng số Watt theo chuẩn Việt Nam (dấu phân cách hàng nghìn).
      href: `/devices?power=ON${query}`, // Đường dẫn khi bấm vào thẻ: mở trang danh sách thiết bị được lọc sẵn các thiết bị đang `ON` trong cùng ngôi nhà.
    },
    { // Thẻ KPI 2: Sản lượng điện tiêu thụ trong ngày hôm nay (kWh) và tiền điện ước tính (VNĐ).
      title: 'Điện hôm nay', // Nhãn tiêu đề tiếng Việt cho thẻ KPI thứ hai (tổng điện năng và tiền điện ước tính trong ngày).
      value: stats ? `${stats.todayEnergyKwh} kWh` : '—', // Nếu `stats` từ `/dashboard/stats` đã về thì hiển thị `todayEnergyKwh` kèm `'kWh'`, ngược lại hiển thị gạch ngang `'—'`.
      note: stats // Dòng phụ chú hiển thị chi phí điện ước tính trong ngày hôm nay.
        ? `Ước tính ${Math.round(stats.todayCostVnd).toLocaleString('vi-VN')} đ` // Làm tròn số tiền `todayCostVnd` về số nguyên và định dạng dấu phân cách Việt Nam kèm `'đ'`.
        : 'Chưa có số liệu', // Khi `stats` còn `null` (đang tải hoặc lỗi) thì hiện `'Chưa có số liệu'`.
      href: energyUrl, // Khi bấm vào thẻ sẽ điều hướng sang trang phân tích năng lượng `/energy?tab=analytics...`.
    },
    { // Thẻ KPI 3: Tỷ lệ Gateway đang trực tuyến trên tổng số Gateway trong phạm vi đang xem.
      title: 'Gateway kết nối', // Nhãn tiêu đề tiếng Việt cho thẻ KPI thứ ba (giám sát tỷ lệ Gateway ESP32 đang kết nối).
      value: `${overview.online} / ${overview.total}`, // Hiển thị dạng `số online / tổng số` Gateway (đã lọc theo `selectedSystemId`).
      note: !overview.total // Phân nhánh câu chú thích dựa trên tổng số Gateway và số lượng đang trực tuyến.
        ? 'Chưa có gateway' // Nếu phạm vi đang chọn chưa có Gateway nào (`total === 0`), hiện `'Chưa có gateway'`.
        : overview.total === overview.online // Trường hợp tất cả Gateway trong phạm vi đang chọn đều kết nối trực tuyến (`total === online`):
          ? 'Tất cả trực tuyến' // Báo trạng thái kết nối khỏe mạnh `'Tất cả trực tuyến'` khi không có Gateway nào ngoại tuyến.
          : `${overview.total - overview.online} ngoại tuyến`, // Nếu có Gateway mất kết nối, tính chính xác hiệu `total - online` và báo số lượng đang ngoại tuyến.
      href: '/gateways', // Khi bấm vào thẻ sẽ chuyển tới trang quản lý danh sách Gateway `/gateways`.
    },
    { // Thẻ KPI 4: Tổng số mục cần chú ý (thiết bị bật quá giờ, Gateway ngoại tuyến, Gateway có bản OTA mới).
      title: 'Cần chú ý', // Nhãn tiêu đề tiếng Việt cho thẻ KPI thứ tư (tổng hợp cảnh báo quá giờ, Gateway offline và OTA mới).
      value: // Giá trị hiển thị số mục cảnh báo, có chốt tránh báo nhầm `0 mục` khi dữ liệu insights chưa tải xong hoặc lỗi.
        !overview.attention.length && (!insights || insights.incomplete) // Nếu hiện tại mảng `attention` đang rỗng nhưng `insights` chưa tải xong (`!insights`) hoặc bị thiếu một phần dữ liệu (`insights.incomplete`):
          ? '—' // Hiển thị `'—'` thay vì `'0 mục'` để tránh tạo cảm giác an toàn giả khi API `DeviceUsage` hoặc `OTA` chưa về đủ.
          : `${overview.attention.length} mục`, // Ngược lại hiển thị chính xác tổng số mục cần chú ý (`X mục`).
      note: insights?.incomplete ? 'Thiếu một phần dữ liệu' : 'Xem thông báo', // Nếu có ít nhất 1 API trong `useDashboardInsights` thất bại (`incomplete`), cảnh báo `'Thiếu một phần dữ liệu'`; ngược lại hiện `'Xem thông báo'`.
      href: '/notifications', // Khi bấm vào thẻ sẽ mở trang thông báo chi tiết `/notifications`.
    },
  ];

  // ============================================================================
  // LỌC CẢNH BÁO THEO CÀI ĐẶT HIỂN THỊ & ĐÓNG GÓI KẾT QUẢ TRẢ VỀ CỦA HOOK
  // ============================================================================
  const sections = dashboard.visibleSections; // Lấy đối tượng cờ ẩn/hiện các khu vực `{ gatewayHealth, energyAlert, recentEvents }` do người dùng cấu hình trong tab Bố cục.
  return { // Trả về toàn bộ dữ liệu đã xử lý, các cờ trạng thái và các callback điều khiển cho `DashboardOverviewPage.tsx`.
    ...overview, // Rải toàn bộ các trường của `buildOverview`: `rooms`, `pinned`, `attention`, `running`, `watts`, `total`, `online`.
    ...dashboard, // Rải toàn bộ state & action từ `useDashboardStore`: `stats`, `config`, `selectedSystemId`, `groupBySpace`, `visibleSections`, `isLoading`, `isSaving`, `error`, `isCustomizeModalOpen`, `toggleSection`, `setGroupBySpace`, v.v.
    systems, // Truyền danh sách ngôi nhà `systems` đã nạp để phục vụ render empty state / header / modal tùy chỉnh.
    spaces, // Truyền danh sách phòng `spaces` đã khử trùng để modal tùy chỉnh (`CustomizeDevicesTab`) phân loại thiết bị theo phòng.
    ready, // Truyền cờ `ready` để `DashboardOverviewPage` biết đã qua lần tải nền đầu tiên hay chưa.
    failed, // Truyền cờ `failed` để hiển thị màn hình lỗi hoặc banner cảnh báo khi API nạp nền gặp sự cố.
    metrics, // Truyền mảng 4 thẻ KPI `metrics` trực tiếp xuống `DashboardKpiGrid`.
    energyUrl, // Truyền đường dẫn đã gắn `systemId` tới tab phân tích năng lượng.
    logsUrl, // Truyền đường dẫn đã gắn `systemId` tới tab nhật ký hoạt động/telemetry.
    controls: { sending, send }, // Gom trạng thái `sending` và hàm `send` vào object `controls` truyền cho `PinnedWidgetsSection`, `RoomDrawer` và banner cảnh báo.
    openCustomize, // Xuất callback `openCustomize` mở modal tùy chỉnh bố cục & thiết bị ghim.
    refresh, // Xuất callback `refresh` (tăng `revision`) để component con hoặc nút Refresh trên header kích hoạt làm mới toàn trang.
    expanded, // Xuất trạng thái `expanded` cho nút "Xem thêm phòng" / "Thu gọn" ở danh sách phòng.
    setExpanded, // Xuất hàm cập nhật `expanded` để người dùng bật/tắt xem toàn bộ phòng.
    setRoomId, // Xuất hàm `setRoomId` để mở (`setRoomId(room.id)`) hoặc đóng (`setRoomId('')`) ngăn kéo `RoomDrawer`.
    visibleRooms: expanded ? overview.rooms : overview.rooms.slice(0, 6), // Cắt danh sách phòng hiển thị: nếu `expanded === true` hiện tất cả, ngược lại chỉ lấy tối đa 6 phòng đầu cho gọn bố cục lưới.
    room: overview.rooms.find((item) => item.id === roomId), // Tìm đối tượng phòng đang khớp với `roomId` để truyền trực tiếp vào `RoomDrawer` (trả `undefined` khi `roomId === ''` tức drawer đang đóng).
    alerts: overview.attention.filter((item) => // Lọc danh sách cảnh báo `overview.attention` theo cấu hình bật/tắt mục hiển thị (`visibleSections`):
      item.device ? sections.energyAlert : sections.gatewayHealth // Quy ước: cảnh báo gắn `item.device` (bật quá giờ) phụ thuộc `sections.energyAlert`, còn cảnh báo hạ tầng không gắn `device` (Gateway offline/OTA mới) phụ thuộc `sections.gatewayHealth`.
    ),
    bars: insights?.bars ?? [], // Lấy mảng 7 cột biểu đồ `Điện năng 7 ngày · kWh` từ `insights`; fallback mảng rỗng `[]` khi `insights` chưa tải xong hoặc đã đổi phạm vi.
    hasBars: insights?.bars.some((bar) => bar.value !== null), // Kiểm tra có ít nhất 1 ngày trong 7 ngày có giá trị số hợp lệ (`!== null`) để quyết định vẽ biểu đồ cột hay hiện trạng thái trống.
    events: recentEvents(stats?.recentEvents), // Chuyển đổi mảng `stats?.recentEvents` qua hàm `recentEvents()` để lấy tối đa 5 sự kiện mới nhất đã định dạng giờ `UTC+7` và lớp màu `tone`.
    header: { // Gom toàn bộ props cần thiết cho component `DashboardHeader` thành một object `header` gọn gàng.
      greeting, // Lời chào theo khung giờ (`Chào buổi sáng` / `Chào buổi chiều` / `Chào buổi tối`).
      username: user?.username, // Tên tài khoản của người dùng đang đăng nhập lấy từ `useAuthStore`.
      systems, // Danh sách các ngôi nhà để hiển thị trong bộ chọn phạm vi hệ thống (`System` selector).
      selectedSystemId, // ID ngôi nhà đang chọn hiện tại (`'ALL'` hoặc UUID của một ngôi nhà cụ thể để hiển thị trên selector).
      isLoading: dashboard.isLoading, // Cờ đang tải của `useDashboardStore` để hiển thị trạng thái bận trên nút làm mới hoặc header.
      onSelectSystem: select, // Callback `select` khi người dùng chọn ngôi nhà khác (đóng drawer, thu gọn phòng và gọi `setSelectedSystem`).
      onOpenCustomize: openCustomize, // Callback mở modal tùy chỉnh Dashboard khi bấm nút Tùy chỉnh ở header.
      onRefresh: refresh, // Callback làm mới toàn bộ dữ liệu khi bấm nút Làm mới ở header.
    },
  };
}

// Xuất kiểu `Overview` suy diễn tự động từ kiểu trả về của `useDashboardOverview` (`ReturnType<typeof ...>`),
// giúp các component con (`DashboardKpiGrid`, `PinnedWidgetsSection`, `RoomDrawer`, `RecentEventsSection`) dùng `Pick<Overview, ...>` đồng bộ 100% mà không phải khai báo interface trùng lặp thủ công.
export type Overview = ReturnType<typeof useDashboardOverview>;
```

## 4. `useDashboardInsights.ts` — Tải dữ liệu Năng lượng 7 ngày, Công suất & OTA mỗi 30 giây

Hook `useDashboardInsights` chạy song song phía sau `useDashboardOverview` với chu kỳ làm mới nhẹ hơn (30 giây thay vì 5 giây) để lấy 3 nguồn dữ liệu nặng hơn: chuỗi điện năng 7 ngày (`getDailyUsages`), thống kê công suất & bật quá giờ từng thiết bị (`getDeviceUsages`) và danh sách firmware phát hành (`otaApi.getFirmwares`). Cơ chế khóa phạm vi `key` đảm bảo tuyệt đối không hiển thị nhầm biểu đồ hay công suất của ngôi nhà cũ trong lúc đang chuyển sang ngôi nhà mới.

```ts
// ============================================================================
// CỤM IMPORT: React hooks (`useEffect`, `useState`), API Energy, API OTA, Utils biểu đồ & Kiểu dữ liệu
// Móc nối: Kết nối dữ liệu từ module `energy` (`B11`) và `ota` vào luồng tổng hợp của `useDashboardOverview` và `buildOverview`.
// ============================================================================
import { useEffect, useState } from 'react'; // Nhập `useEffect` (quản lý chu kỳ polling 30s) và `useState` (lưu gói dữ liệu `Insights` đã gắn khóa `key`).
import { getDailyUsages, getDeviceUsages } from '../../energy/api'; // Nhập 2 API của phân hệ Energy: `getDailyUsages` (sản lượng điện từng ngày vẽ biểu đồ 7 ngày) và `getDeviceUsages` (lấy `effective_watts`, `is_over_runtime_alert`, `current_on_duration_seconds`).
import { otaApi } from '../../ota/api'; // Nhập `otaApi` để gọi `getFirmwares()` lấy danh sách bản phát hành firmware (đã được đánh dấu `isLatest` bằng SemVer ở client).
import { weekDates, weeklyBars } from '../utils/overview'; // Nhập `weekDates` (sinh 7 ngày `YYYY-MM-DD` theo `Asia/Ho_Chi_Minh`) và `weeklyBars` (gộp nhiều ngôi nhà và tính % chiều cao cột).
import type { SystemResponse } from '../../systems/types'; // Nhập kiểu `SystemResponse` để lọc danh sách ID các ngôi nhà theo bộ lọc `selected`.
import type { DeviceUsage } from '../../energy/types'; // Nhập kiểu `DeviceUsage` định nghĩa cấu trúc thống kê từng thiết bị trả về từ Backend.

// ============================================================================
// ĐỊNH NGHĨA KIỂU DỮ LIỆU ĐÓNG GÓI `Insights` CHO DỮ LIỆU NĂNG LƯỢNG & OTA
// Móc nối: Trường `key` đóng vai trò chữ ký phạm vi để đối chiếu khi trả kết quả ra khỏi hook, triệt tiêu lỗi hiển thị nhầm dữ liệu nhà cũ (stale scope).
// ============================================================================
interface Insights { // Khai báo interface nội bộ `Insights` mô tả cấu trúc trạng thái dữ liệu phụ trợ lưu trong `useState`.
  key: string; // Chuỗi JSON tuần tự hóa mảng các `systemId` (VD: `'["sys-1"]'` hoặc `'["sys-1","sys-2"]'`), dùng đối chiếu với `key` hiện tại trước khi trả về.
  latest?: string; // Tag phiên bản firmware mới nhất có `isLatest === true` (VD: `'v1.2.0'`), để `undefined` nếu API OTA lỗi hoặc chưa có bản firmware nào.
  usages: DeviceUsage[]; // Mảng gộp phẳng (`flat()`) các bản ghi `DeviceUsage` của toàn bộ ngôi nhà nằm trong phạm vi `ids`.
  bars: ReturnType<typeof weeklyBars>; // Mảng 7 phần tử biểu diễn 7 cột điện năng trong tuần gần nhất, kiểu suy diễn tự động từ giá trị trả về của `weeklyBars`.
  incomplete: boolean; // Cờ đánh dấu `true` nếu có ít nhất 1 trong 3 luồng API (`devices`, `daily`, `firmware`) trả về `null` do lỗi mạng/server, giúp KPI "Cần chú ý" biết dữ liệu chưa trọn vẹn.
}

// ============================================================================
// HOOK `useDashboardInsights(systems, selected, revision)`: Tải song song 3 luồng & Polling 30 giây
// ============================================================================
export function useDashboardInsights( // Khai báo và xuất hook `useDashboardInsights` nhận vào danh sách nhà, nhà đang chọn và bộ đếm `revision`.
  systems: SystemResponse[], // Tham số 1: danh sách tất cả ngôi nhà của người dùng (lấy từ state `systems` của `useDashboardOverview`).
  selected: string, // Tham số 2: phạm vi đang lọc (`'ALL'` để xem gộp mọi nhà, hoặc UUID của 1 ngôi nhà cụ thể).
  revision: number // Tham số 3: bộ đếm làm mới từ nút Refresh; mỗi lần tăng sẽ buộc `useEffect` gọi lại `refresh()` ngay lập tức.
) {
  const [data, setData] = useState<Insights>(); // Khai báo state `data` kiểu `Insights | undefined` (khởi tạo `undefined` khi chưa tải xong lần nào).
  // Tạo khóa `key` ổn định bằng `JSON.stringify`: lọc ra các ngôi nhà khớp với `selected` rồi chỉ lấy mảng `s.id`.
  // Việc tuần tự hóa thành chuỗi nguyên thủy giúp `useEffect` phía dưới không bị re-run vô ích nếu `systems` bị tạo mảng mới nhưng danh sách ID bên trong không đổi.
  const key = JSON.stringify(
    systems.filter((s) => selected === 'ALL' || s.id === selected).map((s) => s.id) // Lọc các `System` thuộc phạm vi đang xem và ánh xạ sang chuỗi `id`.
  );

  useEffect(() => { // Khởi tạo effect tải dữ liệu lần đầu và thiết lập vòng polling mỗi 30 giây cho phạm vi `key`.
    const ids: string[] = JSON.parse(key); // Giải mã ngược `key` thành mảng `ids: string[]` để biết chính xác danh sách `systemId` cần gọi API.
    if (!ids.length) return; // Nếu người dùng chưa có ngôi nhà nào (`ids` rỗng) hoặc `systems` chưa nạp xong thì thoát sớm, không gửi API vô nghĩa.
    let cancelled = false; // Cờ hủy của lượt `useEffect` này, chặn `setData` nếu người dùng đã chuyển sang nhà khác hoặc unmount component.
    let busy = false; // Khóa chống gọi chồng lấn giữa các chu kỳ 30 giây nếu lần tải trước vẫn chưa phản hồi.

    async function refresh() { // Hàm bất đồng bộ thực hiện một lượt nạp đầy đủ cả 3 nguồn dữ liệu Energy + OTA.
      if (busy || document.hidden) return; // Bỏ qua lượt tải nếu tab trình duyệt đang bị ẩn (`document.hidden`) hoặc đang có request trước chưa xong (`busy`).
      busy = true; // Bật khóa `busy` trước khi khởi chạy `Promise.all` để các tick kế tiếp không bắn request chồng lên nhau.
      const days = weekDates(); // Tính mảng 7 ngày liên tiếp `[ngày - 6, ..., hôm nay]` theo định dạng `YYYY-MM-DD` của múi giờ `Asia/Ho_Chi_Minh`.
      const filters = ids.map((systemId) => ({ systemId, from: days[0], to: days[6] })); // Tạo mảng bộ lọc `{ systemId, from, to }` cho từng ngôi nhà trong `ids` với khoảng thời gian trọn vẹn 7 ngày vừa tính.
      // Gọi song song 3 luồng API độc lập; mỗi luồng tự gắn `.catch(() => null)` riêng để một API bị lỗi không làm sập 2 luồng còn lại:
      const [daily, devices, firmware] = await Promise.all([
        Promise.all(filters.map(getDailyUsages)).catch(() => null), // Luồng 1: gọi `getDailyUsages` cho từng nhà trong `filters` để lấy sản lượng kWh mỗi ngày; lỗi trả `null`.
        Promise.all(filters.map(getDeviceUsages)).catch(() => null), // Luồng 2: gọi `getDeviceUsages` cho từng nhà trong `filters` để lấy công suất & cảnh báo bật quá giờ; lỗi trả `null`.
        otaApi.getFirmwares().catch(() => null), // Luồng 3: gọi `otaApi.getFirmwares()` (dùng chung toàn hệ thống, không cần lọc theo `systemId`); lỗi trả `null`.
      ]); // Chờ cả 3 luồng hoàn tất (hoặc fallback `null`) cùng lúc.
      busy = false; // Mở khóa `busy` ngay sau khi `Promise.all` kết thúc để chu kỳ 30 giây sau có thể chạy bình thường.
      if (!cancelled) // Kiểm tra cờ hủy trước khi gọi `setData`, đảm bảo không ghi đè dữ liệu của phạm vi mới.
        setData({ // Cập nhật state `data` với gói `Insights` mới gắn đúng chữ ký `key` của lượt chạy này:
          key, // Lưu lại `key` đã dùng để gọi API, phục vụ bước đối chiếu `data?.key === key` ở câu lệnh `return`.
          usages: devices?.flat() ?? [], // Nếu `devices` khác `null`, gộp phẳng mảng 2 chiều `DeviceUsage[][]` của nhiều nhà thành `DeviceUsage[]`; nếu lỗi trả `[]`.
          latest: firmware?.find((f) => f.isLatest)?.versionTag, // Tìm bản firmware được gắn cờ `isLatest === true` và trích xuất `versionTag` (VD: `'v1.2.0'`).
          bars: daily ? weeklyBars(days, daily) : [], // Nếu `daily` có dữ liệu, gọi `weeklyBars(days, daily)` dựng 7 cột biểu đồ; nếu API ngày lỗi trả mảng rỗng `[]`.
          incomplete: !devices || !daily || !firmware, // Đánh dấu `incomplete = true` nếu có bất kỳ luồng nào trong 3 luồng (`devices`, `daily`, `firmware`) trả về `null`.
        });
    }

    void refresh(); // Chạy ngay lần đầu tiên ngay khi `key` hợp lệ hoặc `revision` thay đổi (không phải chờ hết 30 giây đầu tiên).
    const timer = setInterval(refresh, 30000); // Đăng ký tự động gọi lại `refresh` mỗi `30000` ms (30 giây) để cập nhật số liệu năng lượng & OTA định kỳ.
    return () => { // Hàm cleanup của `useEffect`, chạy khi `key` đổi (chuyển nhà), `revision` tăng (bấm Làm mới) hoặc component unmount.
      cancelled = true; // Đánh dấu lượt effect cũ đã hủy để chặn mọi `setData` đến muộn.
      clearInterval(timer); // Xóa bỏ bộ đếm `setInterval` 30 giây của lượt effect cũ.
    };
  }, [key, revision]); // Phụ thuộc vào `key` (thay đổi khi chọn nhà khác hoặc danh sách `systems` thay đổi ID) và `revision` (tăng khi người dùng bấm Làm mới).

  // Chốt chống hiển thị nhầm dữ liệu giữa các ngôi nhà (`stale scope guard`):
  // chỉ trả về `data` khi `data.key` khớp chính xác với `key` hiện tại; nếu người dùng vừa đổi ngôi nhà mà dữ liệu nhà mới chưa về kịp, lập tức trả `undefined` thay vì lộ biểu đồ/công suất của nhà cũ.
  return data?.key === key ? data : undefined;
}
```
