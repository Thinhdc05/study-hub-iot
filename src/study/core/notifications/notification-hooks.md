# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `useNotificationInbox.ts` & `useNotificationBell.ts`

Hai custom hook này tạo thành **bộ não đồng bộ hộp thư thông báo trên Header** (`NotificationBell.tsx` trên `AppHeader.tsx`, gắn với `key={user.id}` để cô lập hoàn toàn trạng thái giữa các phiên đăng nhập). `useNotificationInbox` chịu trách nhiệm polling `GET /api/v1/notifications?page=0` mỗi 12 giây, phát hiện các mục chưa đọc mới xuất hiện bằng tập `seen` và lắng nghe sự kiện `upj:notification-read` trên `window`; trong khi `useNotificationBell` điều phối trạng thái UI của popover chuông, banner cảnh báo `WARN` (`NotificationBanner`), thông báo máy tính (`showDesktopNotifications`) và thao tác **Đọc tất cả** theo mốc `snapshotAt`.

## 1. `useNotificationInbox.ts` — Imports, Hằng số chu kỳ & Khai báo State nền

```ts
// ============================================================================
// CỤM IMPORT: React Hooks, API hộp thư, Kiểu dữ liệu & Tên sự kiện đồng bộ trạng thái đã đọc toàn ứng dụng
// Móc nối: Kết nối `getInbox` (api.ts) với `Inbox`/`NotificationItem` (types.ts) và hằng `INBOX_CHANGED` (utils/inboxEvents.ts).
// ============================================================================
import { useEffect, useState } from 'react'; // Nhập `useState` để lưu trang đầu `inbox` cùng cờ mất kết nối `offline`, và `useEffect` để thiết lập vòng đời polling 12 giây kèm các trình lắng nghe sự kiện `window`.
import { getInbox } from '../api'; // Nhập hàm `getInbox(page, signal)` gọi endpoint `GET /api/v1/notifications?page=0` qua `axiosClient` và có hỗ trợ `AbortSignal` để hủy request cũ khi unmount hoặc thay thế.
import type { Inbox, NotificationItem } from '../types'; // Nhập kiểu dữ liệu TypeScript thuần (`import type` bị xóa lúc biên dịch): `Inbox` chứa `{ items, unreadCount, hasMore, snapshotAt }` và `NotificationItem` mô tả từng thông báo.
import { INBOX_CHANGED } from '../utils/inboxEvents'; // Nhập hằng chuỗi `'upj:notification-read'` làm tên `CustomEvent`/`Event` phát ra từ `useNotificationDetail` hoặc `useNotificationBell` ngay sau khi đánh dấu đã đọc.

// Khai báo hằng số chu kỳ polling mặc định 12_000 mili-giây (12 giây); dùng dấu gạch dưới `12_000` theo chuẩn TypeScript/ES2021 để dễ đọc và cân bằng giữa độ trễ cập nhật chuông với tải HTTP lên Backend.
const POLL_MS = 12_000;

// ============================================================================
// HOOK CHÍNH `useNotificationInbox(onUpdate)`: Quản lý trạng thái hộp thư trang đầu (`inbox`, `offline`) và vòng lặp polling + lắng nghe sự kiện
// Móc nối: Được `useNotificationBell` gọi với callback `onUpdate` bọc `useCallback` nhằm tránh khởi tạo lại `useEffect` làm mất tập `seen`.
// ============================================================================
export function useNotificationInbox(
  // Tham số `onUpdate` là callback nhận `(inbox, newItems)` sau mỗi lần tải thành công; caller bắt buộc giữ tham chiếu ổn định bằng `useCallback` để không reset vòng polling và tập `seen`.
  onUpdate: (inbox: Inbox, newItems: NotificationItem[]) => void
) {
  // Khởi tạo state `inbox` với giá trị ban đầu `undefined` (chưa tải xong lần đầu) để UI chuông phân biệt được trạng thái đang tải lần đầu với hộp thư đã tải nhưng có 0 mục chưa đọc.
  const [inbox, setInbox] = useState<Inbox>();
  // Khởi tạo cờ `offline` mặc định là `false`; khi request polling gặp lỗi mạng (không phải do abort), cờ chuyển sang `true` để hiển thị cảnh báo mất kết nối mà vẫn giữ nguyên `inbox` cũ trên màn hình.
  const [offline, setOffline] = useState(false);
```

## 2. `useNotificationInbox.ts` — Vòng đời `useEffect`, Hàm `refresh` & Dọn dẹp tài nguyên

```ts
  // ============================================================================
  // CỤM `useEffect`: Thiết lập biến cục bộ `request`/`seen`, hàm bất đồng bộ `refresh`, các listener trên `window` và hàm cleanup
  // Móc nối: Phụ thuộc duy nhất `[onUpdate]`; khi đổi tài khoản (`<NotificationBell key={user.id} />`), React hủy mount cũ và tạo instance mới với `seen` sạch hoàn toàn.
  // ============================================================================
  useEffect(() => {
    // Biến cục bộ `request` giữ `AbortController` của request `getInbox` đang chạy (nếu có) để ngăn gọi chồng chéo khi `replace = false` và cho phép hủy ngang khi `replace = true` hoặc unmount.
    let request: AbortController | undefined;
    // Biến cục bộ `seen` lưu tập `Set<string>` chứa các `id` đã thấy ở lần tải trước: ở lần đầu tiên `seen` là `undefined` nên không phát hiện `newItems`, tránh bật hàng loạt banner/desktop notification cho tin cũ khi vừa F5.
    let seen: Set<string> | undefined;

    // Định nghĩa hàm `refresh(replace = false)`: `replace = false` dùng cho polling 12s/`focus`/`online` (bỏ qua nếu đang có request chạy), còn `replace = true` dùng khi nhận `INBOX_CHANGED` để hủy request cũ và tải ngay dữ liệu mới nhất.
    const refresh = async (replace = false) => {
      // Nếu đang có request bay (`request` truthy) và đây không phải yêu cầu thay thế ưu tiên cao (`!replace`), thoát sớm ngay để tránh gửi nhiều request `GET /notifications` song song không cần thiết.
      if (request && !replace) return;
      // Nếu `replace === true` và đang có `request` cũ chưa xong, gọi `.abort()` qua optional chaining `?.` để hủy ngay request cũ, tránh response cũ ghi đè lên trạng thái mới sau khi vừa đọc tin.
      request?.abort();
      // Tạo một `AbortController` mới gắn riêng cho lượt gọi `getInbox` lần này nhằm tách biệt hoàn toàn tín hiệu hủy giữa các lượt request kế tiếp nhau.
      const active = new AbortController();
      // Gán `active` vào biến ngoài `request` để các lần gọi `refresh` kế tiếp hoặc hàm cleanup biết request nào đang là request mới nhất hiện hành.
      request = active;
      // Mở khối `try` để thực thi lời gọi API lấy hộp thư trang đầu và cập nhật các state React tương ứng.
      try {
        // Gọi `getInbox(0, active.signal)` luôn lấy trang `0` (20 thông báo mới nhất từ Backend) và truyền `active.signal` vào Axios để trình duyệt cắt kết nối ngay khi bị abort.
        const next = await getInbox(0, active.signal);
        // Kiểm tra chốt chặn sau `await`: nếu `active.signal.aborted` đã chuyển thành `true` trong lúc chờ mạng phản hồi thì dừng ngay, tuyệt đối không cập nhật state hoặc `seen`.
        if (active.signal.aborted) return;
        // Lưu tham chiếu tạm `previous = seen` trước khi ghi đè `seen` mới, phục vụ việc phân biệt lượt tải đầu tiên (`undefined`) với các lượt polling tiếp theo (`Set<string>`).
        const previous = seen;
        // Tính danh sách `newItems` cần thông báo nổi: chỉ khi `previous` đã tồn tại (từ lượt thứ 2 trở đi) mới lọc các mục vừa chưa đọc (`!item.readAt`) vừa chưa từng xuất hiện trong `previous` (`!previous.has(item.id)`).
        const newItems = previous
          ? next.items.filter((item) => !item.readAt && !previous.has(item.id))
          : [];
        // Cập nhật `seen` thành `Set` mới chứa toàn bộ `id` của trang 0 vừa nhận được để làm mốc so sánh cho lượt polling 12 giây tiếp theo (tránh báo lại các tin đã thấy).
        seen = new Set(next.items.map((item) => item.id));
        // Cập nhật state `inbox` bằng dữ liệu `next` mới nhất để chuông hiển thị `unreadCount` và danh sách mục mới cho `NotificationBellView`.
        setInbox(next);
        // Đặt lại `setOffline(false)` ngay khi tải thành công để xóa dòng cảnh báo mất kết nối nếu lượt polling trước từng rớt mạng.
        setOffline(false);
        // Gọi callback `onUpdate(next, newItems)` sang `useNotificationBell` để tự động cập nhật banner `WARN` và gọi `showDesktopNotifications` nếu có tin chưa đọc mới.
        onUpdate(next, newItems);
      // Mở khối `catch` để xử lý trường hợp `getInbox` bị từ chối do lỗi mạng, timeout hoặc do chủ động gọi `abort()`.
      } catch {
        // Chỉ bật `setOffline(true)` khi lỗi không xuất phát từ việc chủ động hủy request (`!active.signal.aborted`), tránh hiện cảnh báo ngoại tuyến giả lúc chuyển trang hay `replace = true`.
        if (!active.signal.aborted) setOffline(true);
      // Mở khối `finally` để dọn dẹp con trỏ `request` sau khi lượt gọi kết thúc (dù thành công hay thất bại).
      } finally {
        // Chỉ xóa `request = undefined` nếu `request` vẫn đang trỏ đúng tới `active` của lượt này, tránh trường hợp một lượt `replace = true` mới hơn đã gán `request` mới bị ghi đè mất.
        if (request === active) request = undefined;
      }
    };

    // Tạo wrapper `onReturn` gọi `refresh()` với `replace = false` (dùng toán tử `void` để bỏ qua Promise trả về một cách tường minh), phục vụ `setInterval`, sự kiện `focus` và `online`.
    const onReturn = () => void refresh();
    // Tạo wrapper `onRead` gọi `refresh(true)` với `replace = true` để hủy request polling cũ (nếu đang bay) và tải lại ngay lập tức khi nhận sự kiện `upj:notification-read`.
    const onRead = () => void refresh(true);
    // Kích hoạt lần tải dữ liệu đầu tiên ngay khi hook mount vào `AppHeader` mà không chờ hết chu kỳ 12 giây đầu tiên.
    void refresh();
    // Khởi tạo bộ đếm định kỳ `window.setInterval` gọi `onReturn` sau mỗi `POLL_MS` (12.000 ms) nhằm giữ số lượng chưa đọc và danh sách chuông luôn tươi mới.
    const timer = window.setInterval(onReturn, POLL_MS);
    // Lắng nghe sự kiện `focus` trên `window` để làm mới hộp thư ngay lập tức khi người dùng chuyển từ tab/cửa sổ khác (ví dụ tab Telegram) quay lại ứng dụng web.
    window.addEventListener('focus', onReturn);
    // Lắng nghe sự kiện `online` trên `window` để tự động đồng bộ lại hộp thư ngay khi trình duyệt khôi phục kết nối mạng thay vì chờ chu kỳ 12 giây kế tiếp.
    window.addEventListener('online', onReturn);
    // Lắng nghe custom event `INBOX_CHANGED` (`'upj:notification-read'`) trên `window` để giảm badge chuông tức thì sau khi `useNotificationDetail` hoặc `markAll` đánh dấu đọc xong.
    window.addEventListener(INBOX_CHANGED, onRead);
    // Trả về hàm cleanup cho `useEffect`: chạy khi `NotificationBell` unmount (đăng xuất, đổi user qua `key={user.id}`) hoặc trước khi `onUpdate` thay đổi.
    return () => {
      // Chủ động hủy request `getInbox` đang chạy (nếu còn) bằng `request?.abort()` để không cập nhật state trên component đã unmount và tiết kiệm băng thông.
      request?.abort();
      // Hủy bỏ `timer` interval 12 giây qua `window.clearInterval(timer)` nhằm ngăn bộ đếm tiếp tục chạy ngầm gây rò rỉ bộ nhớ (memory leak).
      window.clearInterval(timer);
      // Gỡ bỏ listener `focus` đã đăng ký với đúng tham chiếu hàm `onReturn` để giải phóng bộ nhớ khi unmount.
      window.removeEventListener('focus', onReturn);
      // Gỡ bỏ listener `online` đã đăng ký với `onReturn` để tránh gọi `refresh` trên instance hook cũ.
      window.removeEventListener('online', onReturn);
      // Gỡ bỏ listener `INBOX_CHANGED` đã đăng ký với `onRead` để hoàn tất dọn dẹp toàn bộ sự kiện toàn cục.
      window.removeEventListener(INBOX_CHANGED, onRead);
    };
  // Mảng phụ thuộc chỉ chứa `[onUpdate]`: vì `useNotificationBell` bọc `onUpdate` trong `useCallback(..., [navigate])`, effect chỉ chạy một lần suốt phiên đăng nhập của user.
  }, [onUpdate]);

  // Trả về đối tượng `{ inbox, offline }` để `useNotificationBell` dùng làm nguồn dữ liệu chính cho chuông, popover và trạng thái mất kết nối.
  return { inbox, offline };
}
```

## 3. `useNotificationBell.ts` — Imports, State UI, Refs & Callback `onUpdate`

```ts
// ============================================================================
// CỤM IMPORT: React Hooks, Điều hướng Router, API đọc tất cả, Kiểu dữ liệu & Các tiện ích thông báo
// Móc nối: Liên kết `useNotificationInbox` (polling), `readInbox` (POST /read), `showDesktopNotifications` và `notifyInboxChanged` để điều phối toàn bộ `NotificationBell.tsx`.
// ============================================================================
import { useCallback, useEffect, useRef, useState } from 'react'; // Nhập 4 hook React: `useState` cho UI popover/banner/đọc tất cả, `useRef` cho DOM panel & nút chuông, `useCallback` ổn định `onUpdate`, `useEffect` bắt click ngoài & phím `Escape`.
import { useNavigate } from 'react-router-dom'; // Nhập `useNavigate` của React Router để chuyển hướng trực tiếp tới `/notifications/${id}` khi người dùng nhấp vào Desktop Notification.
import { readInbox } from '../api'; // Nhập hàm `readInbox(snapshotAt)` gọi `POST /api/v1/notifications/read` nhằm đánh dấu đã đọc toàn bộ thông báo từ mốc `snapshotAt` trở về trước.
import type { Inbox, NotificationItem } from '../types'; // Nhập kiểu `Inbox` và `NotificationItem` để định kiểu chính xác cho tham số `onUpdate` và state `banner`.
import { showDesktopNotifications } from '../utils/desktopNotifications'; // Nhập hàm tiện ích hiển thị tối đa 3 thông báo máy tính khi người dùng đã cấp quyền và tab đang ở nền hoặc mất focus.
import { notifyInboxChanged } from '../utils/inboxEvents'; // Nhập hàm phát sự kiện `'upj:notification-read'` lên `window` giúp `useNotificationInbox` làm mới lại badge chuông ngay lập tức sau `readInbox`.
import { useNotificationInbox } from './useNotificationInbox'; // Nhập hook nền `useNotificationInbox` phụ trách polling 12 giây, phát hiện `newItems` và trạng thái `offline`.

// ============================================================================
// HOOK CHÍNH `useNotificationBell()`: Quản lý trạng thái hiển thị chuông, banner `WARN` và thao tác người dùng
// Móc nối: Được `NotificationBell.tsx` gọi và truyền thẳng kết quả trả về xuống component trình bày `NotificationBellView` và `NotificationBanner`.
// ============================================================================
export function useNotificationBell() {
  // State `open` điều khiển đóng/mở popover danh sách thông báo bên dưới nút chuông (mặc định `false` để gọn giao diện Header).
  const [open, setOpen] = useState(false);
  // State `reading` đóng vai trò khóa chống bấm lặp (`double-click`) cho nút "Đọc tất cả" trong lúc request `POST /api/v1/notifications/read` đang xử lý.
  const [reading, setReading] = useState(false);
  // State `readError` bật `true` nếu thao tác "Đọc tất cả" gặp lỗi API/mạng, giúp popover hiện thông báo lỗi nhỏ để người dùng thử lại.
  const [readError, setReadError] = useState(false);
  // State `banner` giữ đối tượng `NotificationItem` có `severity === 'WARN'` đang hiển thị nổi trên màn hình qua `NotificationBanner`, hoặc `undefined` khi không có banner.
  const [banner, setBanner] = useState<NotificationItem>();
  // Ref `panel` trỏ tới thẻ `<div ref={panel}>` bao bọc cả nút chuông lẫn popover, dùng để kiểm tra cú click `pointerdown` có nằm ngoài vùng hộp thư hay không.
  const panel = useRef<HTMLDivElement>(null);
  // Ref `trigger` trỏ tới nút `<button ref={trigger}>` của chuông, dùng để trả lại focus bàn phím sau khi đóng popover bằng phím `Escape` theo chuẩn Accessibility (A11y).
  const trigger = useRef<HTMLButtonElement>(null);
  // Lấy hàm `navigate` từ `useNavigate()` (tham chiếu ổn định trong React Router) để điều hướng sang trang chi tiết khi click Desktop Notification.
  const navigate = useNavigate();

  // Định nghĩa callback `onUpdate` truyền cho `useNotificationInbox`, bọc trong `useCallback` với dependency `[navigate]` để giữ tham chiếu bất biến giữa các lần render.
  const onUpdate = useCallback(
    // Callback nhận `inbox` mới nhất và mảng `newItems` (các tin chưa đọc mới xuất hiện từ lần polling này).
    (inbox: Inbox, newItems: NotificationItem[]) => {
      // Tìm phần tử đầu tiên trong `newItems` có mức độ nghiêm trọng `severity === 'WARN'` (ví dụ `RULE_TRIGGERED` hoặc `GATEWAY_OFFLINE`) để bật banner cảnh báo nổi.
      const warning = newItems.find((item) => item.severity === 'WARN');
      // Cập nhật `banner` theo dạng functional state update để truy cập an toàn `current` hiện tại mà không phải đưa `banner` vào dependency của `useCallback`.
      setBanner((current) => {
        // Nếu đợt polling này vừa phát hiện một cảnh báo `WARN` mới (`warning` khác `undefined`), ưu tiên hiển thị ngay cảnh báo mới đó trên banner.
        if (warning) return warning;
        // Nếu không có `WARN` mới, kiểm tra xem banner `current` đang hiển thị đã được đánh dấu đọc (`item.readAt` truthy) ở nơi khác (ví dụ trang chi tiết) trong `inbox.items` chưa để tự động ẩn đi; ngược lại giữ nguyên `current`.
        return inbox.items.some((item) => item.id === current?.id && item.readAt)
          ? undefined
          : current;
      });
      // Gọi `showDesktopNotifications` để thử hiển thị tối đa 3 thông báo hệ điều hành cho `newItems`, truyền callback mở route `/notifications/${id}` khi người dùng click vào thông báo.
      showDesktopNotifications(newItems, (id) => navigate(`/notifications/${id}`));
    },
    // Chỉ phụ thuộc `[navigate]` vì `setBanner` được React bảo đảm ổn định danh tính suốt vòng đời component.
    [navigate]
  );
  // Kết nối `onUpdate` vào `useNotificationInbox` để nhận về dữ liệu trang đầu `inbox` và cờ mất kết nối `offline`.
  const { inbox, offline } = useNotificationInbox(onUpdate);
```

## 4. `useNotificationBell.ts` — Đóng Popover A11y, `markAll`, `openItem` & Giá trị trả về

```ts
  // ============================================================================
  // CỤM `useEffect`: Đóng popover khi click ra ngoài (`pointerdown`) hoặc nhấn `Escape` (A11y)
  // Móc nối: Chỉ gắn listener lên `document` trong khoảng thời gian `open === true` nhằm tránh tốn chi phí xử lý sự kiện khi popover đang đóng.
  // ============================================================================
  useEffect(() => {
    // Nếu popover đang đóng (`!open`), thoát sớm ngay và không gắn bất kỳ listener nào lên `document`.
    if (!open) return;
    // Khai báo handler `outside(event)` lắng nghe `pointerdown`: kiểm tra `event.target` là `Node` hợp lệ và không nằm trong cây DOM `panel.current` thì đóng popover (`setOpen(false)`).
    const outside = (event: PointerEvent) => {
      // Dùng `!panel.current?.contains(event.target)` để bao gồm cả trường hợp bấm vào chính nút chuông hay item bên trong popover sẽ không bị coi là click ngoài.
      if (event.target instanceof Node && !panel.current?.contains(event.target)) setOpen(false);
    };
    // Khai báo handler `escape(event)` lắng nghe `keydown`: khi người dùng nhấn phím `'Escape'`, đóng popover và đưa focus bàn phím quay lại nút chuông `trigger.current`.
    const escape = (event: KeyboardEvent) => {
      // Bỏ qua mọi phím khác không phải `'Escape'` để không ảnh hưởng thao tác gõ phím bình thường của người dùng.
      if (event.key !== 'Escape') return;
      // Đóng popover danh sách thông báo ngay lập tức khi nhấn `Escape`.
      setOpen(false);
      // Trả focus về nút chuông qua `trigger.current?.focus()` để người dùng điều hướng bằng bàn phím (`Tab`/`Enter`) không bị mất vị trí.
      trigger.current?.focus();
    };
    // Đăng ký lắng nghe `pointerdown` trên toàn `document` (bắt cả thao tác chuột, chạm cảm ứng và bút trước khi `click` xảy ra).
    document.addEventListener('pointerdown', outside);
    // Đăng ký lắng nghe `keydown` trên toàn `document` để bắt phím `Escape` dù focus đang nằm ở bất kỳ đâu trong popover.
    document.addEventListener('keydown', escape);
    // Trả về hàm cleanup khi `open` chuyển về `false` hoặc component unmount nhằm gỡ bỏ cả hai listener trên `document`.
    return () => {
      // Gỡ listener `pointerdown` với đúng tham chiếu `outside` khi popover đóng.
      document.removeEventListener('pointerdown', outside);
      // Gỡ listener `keydown` với đúng tham chiếu `escape` khi popover đóng.
      document.removeEventListener('keydown', escape);
    };
  // Mảng phụ thuộc `[open]` bảo đảm listener chỉ tồn tại đúng lúc popover đang mở.
  }, [open]);

  // ============================================================================
  // CỤM HÀM HÀNH ĐỘNG & GIÁ TRỊ TRẢ VỀ: `markAll()`, `openItem(id)` và API của hook cho `NotificationBell`
  // Móc nối: `markAll` gọi `readInbox(inbox.snapshotAt)` rồi phát `notifyInboxChanged()`, đồng thời dọn `banner` nếu nằm trong mốc `snapshotAt`.
  // ============================================================================
  // Khai báo hàm bất đồng bộ `markAll` gắn với nút "Đọc tất cả" trong popover `NotificationBellView`.
  const markAll = async () => {
    // Kiểm tra bảo vệ: nếu chưa tải xong `inbox` hoặc đang trong tiến trình gửi request (`reading === true`) thì thoát ngay để tránh lỗi null hoặc gửi trùng request.
    if (!inbox || reading) return;
    // Bật cờ `reading = true` để khóa nút "Đọc tất cả" và hiển thị trạng thái đang xử lý trên UI.
    setReading(true);
    // Xóa cờ lỗi `readError` từ lần bấm thất bại trước (nếu có) trước khi thử gọi API lần mới.
    setReadError(false);
    // Bọc lời gọi `readInbox` trong `try/catch/finally` để xử lý dứt điểm trạng thái tải và lỗi.
    try {
      // Gửi mốc thời gian `inbox.snapshotAt` lên `POST /api/v1/notifications/read` để Backend chỉ đánh dấu đã đọc các tin từ mốc này trở về trước, tránh nuốt mất tin mới vừa sinh sau lúc tải chuông.
      await readInbox(inbox.snapshotAt);
      // Phát sự kiện `upj:notification-read` lên `window` qua `notifyInboxChanged()` để `useNotificationInbox` hủy request cũ (nếu có) và tải lại ngay badge số chưa đọc về 0.
      notifyInboxChanged();
      // Kiểm tra xem `banner` hiện tại (nếu đang mở) có thời điểm nhận `receivedAt <= snapshotAt` hay không; nếu đúng thì ẩn luôn banner vì nó vừa được đánh dấu đã đọc.
      setBanner((current) =>
        // So sánh timestamp bằng `Date.parse(...)`: chỉ giữ lại `current` nếu đây là cảnh báo mới xuất hiện sau `inbox.snapshotAt`, ngược lại trả về `undefined` để đóng banner.
        current && Date.parse(current.receivedAt) <= Date.parse(inbox.snapshotAt)
          ? undefined
          : current
      );
    // Bắt lỗi nếu `readInbox` thất bại (ví dụ mất mạng hoặc lỗi 5xx từ Backend).
    } catch {
      // Bật `setReadError(true)` để popover hiển thị thông báo lỗi nhẹ cho người dùng biết thao tác "Đọc tất cả" chưa thành công.
      setReadError(true);
    // Luôn chạy `finally` dù API thành công hay lỗi để mở khóa lại nút "Đọc tất cả".
    } finally {
      // Đặt lại `setReading(false)` cho phép người dùng thao tác lại nếu cần.
      setReading(false);
    }
  };

  // Khai báo hàm `openItem(id)` gọi khi người dùng nhấp chọn một thông báo trong danh sách popover để đi tới trang chi tiết.
  const openItem = (id: string) => {
    // Đóng ngay popover danh sách thông báo khi người dùng điều hướng sang `/notifications/${id}`.
    setOpen(false);
    // Nếu `banner` đang hiển thị chính là thông báo có `id` vừa được bấm mở, ẩn luôn banner (`undefined`) để không chắn màn hình chi tiết.
    setBanner((current) => (current?.id === id ? undefined : current));
  };

  // Trả về đối tượng chứa toàn bộ state, refs và hàm thao tác cho `NotificationBell.tsx` truyền xuống `NotificationBellView` và `NotificationBanner`:
  return {
    // Trả `banner` (`NotificationItem | undefined`) cho `NotificationBanner` hiển thị cảnh báo `WARN` nổi góc màn hình.
    banner,
    // Trả `inbox` (`Inbox | undefined`) cung cấp danh sách trang 0, `unreadCount`, `hasMore` và `snapshotAt` cho nút chuông & popover.
    inbox,
    // Trả `offline` (`boolean`) để popover hiển thị trạng thái mất kết nối tạm thời khi polling bị lỗi mạng.
    offline,
    // Trả `open` (`boolean`) cho biết popover danh sách chuông đang mở hay đóng (cũng dùng cho thuộc tính `aria-expanded`).
    open,
    // Trả ref `panel` gắn vào container bọc nút chuông và popover để phát hiện click bên ngoài.
    panel,
    // Trả `reading` (`boolean`) để vô hiệu hóa nút "Đọc tất cả" trong lúc đang gửi API `readInbox`.
    reading,
    // Trả `readError` (`boolean`) để hiển thị thông báo lỗi trong popover khi thao tác "Đọc tất cả" thất bại.
    readError,
    // Trả ref `trigger` gắn vào nút chuông để phục vụ trả focus bàn phím khi đóng popover bằng phím `Escape`.
    trigger,
    // Trả hàm `markAll` gắn vào sự kiện `onClick` của nút "Đọc tất cả".
    markAll,
    // Trả hàm `openItem` gắn vào sự kiện chọn từng mục thông báo trong danh sách chuông.
    openItem,
    // Tạo helper `togglePanel` đảo ngược giá trị `open` hiện tại (`!value`) dùng cho `onClick` trên nút chuông.
    togglePanel: () => setOpen((value) => !value),
    // Tạo helper `closePanel` đặt `open` về `false` khi người dùng bấm đóng hoặc chuyển tới trang lịch sử/cài đặt.
    closePanel: () => setOpen(false),
    // Tạo helper `dismissBanner` đặt `banner` về `undefined` khi người dùng bấm nút đóng (`X`) trên `NotificationBanner`.
    dismissBanner: () => setBanner(undefined),
  };
}
```
