# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `desktopNotifications.ts`, `inboxEvents.ts` & `formatNotification.ts`

Ba module tiện ích này đóng vai trò **hạ tầng dùng chung** cho toàn bộ phân hệ `features/notifications`: `desktopNotifications.ts` bao bọc Web Notifications API của trình duyệt kèm kiểm tra `window.isSecureContext` và giới hạn `.slice(0, 3)`; `inboxEvents.ts` cung cấp kênh đồng bộ nhẹ qua DOM `Event`/`CustomEvent` (`upj:notification-read`) trên `window` giữa trang chi tiết, nút "Đọc tất cả" và hook polling chuông; còn `formatNotification.ts` giữ bộ định dạng `Intl.DateTimeFormat` cố định múi giờ `Asia/Ho_Chi_Minh` (UTC+7) cùng bảng ánh xạ tiêu đề tiếng Việt kiểm tra chặt lúc biên dịch.

## 1. `desktopNotifications.ts` — Kiểm tra `window.isSecureContext` & Hiển thị tối đa 3 thông báo máy tính

File này được dùng bởi `useDesktopPermission.ts` (trên `NotificationSettingsPage.tsx` để xin quyền trình duyệt) và `useNotificationBell.ts` (bật thông báo hệ điều hành khi có tin chưa đọc mới trong lúc tab mất focus).

```ts
// ============================================================================
// CỤM IMPORT: Kiểu dữ liệu `NotificationItem` & Hàm dịch tiêu đề thông báo tiếng Việt
// Móc nối: Lấy kiểu dữ liệu chuẩn từ `types.ts` và tái sử dụng `notificationTitle` từ `formatNotification.ts` để tiêu đề Desktop Notification khớp hoàn toàn với UI chuông.
// ============================================================================
import type { NotificationItem } from '../types'; // Nhập kiểu `NotificationItem` (`import type` chỉ tồn tại lúc kiểm tra TypeScript) để định kiểu mảng `items` đầu vào và truy cập `systemName`, `subjectName`, `id`, `kind`.
import { notificationTitle } from './formatNotification'; // Nhập hàm `notificationTitle(item)` để chuyển enum `item.kind` (`RULE_TRIGGERED`, `GATEWAY_OFFLINE`, `GATEWAY_ONLINE`) thành tiêu đề tiếng Việt thống nhất.

// ============================================================================
// HÀM 1 `desktopPermission()`: Kiểm tra khả năng hỗ trợ Web Notification API và trạng thái cấp quyền hiện tại
// Móc nối: Được gọi bởi cả `useDesktopPermission.ts` (hiển thị trạng thái trên trang Cài đặt) lẫn `showDesktopNotifications` bên dưới trước khi tạo `new Notification(...)`.
// ============================================================================
export function desktopPermission() {
  // Kiểm tra đồng thời 2 điều kiện tiên quyết trước khi truy cập `Notification.permission`:
  // 1) `typeof Notification !== 'undefined'` đảm bảo trình duyệt/WebView có hỗ trợ Web Notifications API (tránh `ReferenceError` trên môi trường không hỗ trợ hoặc iOS Safari cũ chưa cài PWA).
  // 2) `window.isSecureContext` đảm bảo trang đang chạy trên ngữ cảnh bảo mật (`https://` hoặc `http://localhost`); nếu chạy qua HTTP LAN IP thường, trình duyệt khóa API nên hàm trả về `'unavailable'`.
  return typeof Notification !== 'undefined' && window.isSecureContext
    ? Notification.permission
    : 'unavailable';
}

// ============================================================================
// HÀM 2 `showDesktopNotifications(items, onOpen)`: Hiển thị tối đa 3 thông báo hệ điều hành cho tin chưa đọc mới
// Móc nối: Được `useNotificationBell.ts` gọi trong `onUpdate` với callback `onOpen = (id) => navigate(\`/notifications/\${id}\`)`.
// ============================================================================
export function showDesktopNotifications(items: NotificationItem[], onOpen: (id: string) => void) {
  // Điều kiện 1: Chỉ hiển thị thông báo máy tính khi người dùng đã cấp quyền `'granted'`; nếu là `'default'`, `'denied'` hoặc `'unavailable'` thì thoát sớm ngay để tránh lỗi bảo mật.
  if (desktopPermission() !== 'granted') return;
  // Điều kiện 2: Chỉ bật thông báo ngoài trình duyệt khi tab đang bị che/nền (`visibilityState !== 'visible'`) HOẶC mất tiêu điểm (`!document.hasFocus()`), vì khi đang nhìn thẳng tab IoT người dùng đã thấy chuông và banner.
  if (document.visibilityState === 'visible' && document.hasFocus()) return;

  // Lặp qua tối đa 3 phần tử đầu tiên bằng `items.slice(0, 3)` để tránh làm ngập khay thông báo của hệ điều hành nếu nhiều luật kích hoạt đồng loạt hoặc Edge vừa đồng bộ bù hàng loạt sự kiện cũ.
  for (const item of items.slice(0, 3)) {
    // Bọc lời gọi `new Notification(...)` trong `try/catch` riêng cho từng mục để một lỗi trình duyệt đơn lẻ không làm sập vòng lặp hoặc hỏng chu kỳ polling của `useNotificationBell`.
    try {
      // Khởi tạo thông báo hệ điều hành với tiêu đề tiếng Việt từ `notificationTitle(item)` và đối tượng tùy chọn chứa `body` cùng `tag` chống trùng lặp:
      const alert = new Notification(notificationTitle(item), {
        // Ghép `systemName` và `subjectName` ngăn cách bằng dấu chấm giữa (`·`) làm nội dung tóm tắt để người dùng biết ngay sự cố thuộc ngôi nhà và luật/gateway nào.
        body: `${item.systemName} · ${item.subjectName}`,
        // Gán `tag: item.id` để trình duyệt tự động khử trùng (replace/deduplicate) nếu cùng một ID thông báo vô tình được gọi hiển thị lại giữa các tab hoặc chu kỳ.
        tag: item.id,
      });
      // Gắn handler `alert.onclick` xử lý hành động khi người dùng nhấp chuột vào thông báo nổi của hệ điều hành:
      alert.onclick = () => {
        // Gọi `window.focus()` để đưa cửa sổ/tab ứng dụng web UPJ Grad IoT từ nền hoặc cửa sổ ẩn quay lại tiêu điểm màn hình.
        window.focus();
        // Gọi callback `onOpen(item.id)` để React Router điều hướng thẳng tới trang chi tiết `/notifications/${item.id}` (và tự động đánh dấu đã đọc ở `useNotificationDetail`).
        onOpen(item.id);
        // Chủ động đóng thông báo hệ điều hành bằng `alert.close()` sau khi người dùng đã nhấp vào để khay thông báo gọn gàng.
        alert.close();
      };
    // Mở khối `catch` để nuốt an toàn ngoại lệ nếu môi trường trình duyệt từ chối `new Notification(...)` trực tiếp từ trang.
    } catch {
      // Một số trình duyệt di động (như Android Chrome) bắt buộc gọi qua `ServiceWorkerRegistration.showNotification(...)` thay vì `new Notification(...)`, nên bỏ qua lỗi một cách im lặng để giữ ổn định app.
    }
  }
}
```

## 2. `inboxEvents.ts` — Event bus đồng bộ trạng thái đã đọc qua `upj:notification-read`

Thay vì phải dựng thêm một global state store (Redux/Zustand) riêng chỉ để báo cho chuông cập nhật số chưa đọc, module tận dụng cơ chế DOM Event chuẩn trên đối tượng `window` để nối `useNotificationDetail.ts` (khi mở trang chi tiết) và `useNotificationBell.ts` (khi bấm Đọc tất cả) thẳng về `useNotificationInbox.ts`.

```ts
// ============================================================================
// MODULE `inboxEvents.ts`: Kênh phát tín hiệu đồng bộ hộp thư toàn cục trên `window`
// Móc nối: `useNotificationDetail.ts` và `useNotificationBell.ts` gọi `notifyInboxChanged()`; `useNotificationInbox.ts` lắng nghe `INBOX_CHANGED` để gọi `refresh(true)`.
// ============================================================================
// Khai báo hằng số `INBOX_CHANGED = 'upj:notification-read'` làm tên sự kiện tùy chỉnh (`namespace:action` chuẩn `upj:`) dùng thống nhất ở cả bên phát lẫn bên lắng nghe để tránh gõ sai chuỗi.
export const INBOX_CHANGED = 'upj:notification-read';

// Định nghĩa hàm `notifyInboxChanged()` phát sự kiện `'upj:notification-read'` lên `window` ngay sau khi API đánh dấu đã đọc (`readNotification` hoặc `readInbox`) thành công trên Backend:
export function notifyInboxChanged() {
  // Gọi `window.dispatchEvent(new Event(INBOX_CHANGED))` để kích hoạt đồng bộ mọi listener đang gắn trên `window`, khiến `useNotificationInbox` hủy request polling cũ và tải lại trang 0 tức thì để giảm badge chuông.
  window.dispatchEvent(new Event(INBOX_CHANGED));
}
```

## 3. `formatNotification.ts` — Định dạng ngày giờ `Asia/Ho_Chi_Minh` (UTC+7) & Tiêu đề theo `kind`

Module khởi tạo sẵn một instance `Intl.DateTimeFormat` duy nhất ở cấp module (tránh cấp phát lại bộ định dạng tốn kém trong mỗi lần render danh sách) và bảng ánh xạ `Record<NotificationItem['kind'], string>` khớp hoàn toàn với switch-case bên `TelegramServiceImpl.java`.

```ts
// ============================================================================
// CỤM IMPORT: Kiểu dữ liệu `NotificationItem` để ràng buộc chặt kiểu `kind` lúc biên dịch
// Móc nối: Dùng chung ở toàn bộ component hiển thị thông báo (`NotificationBellView`, `NotificationBanner`, `NotificationListItem`, `NotificationDetailPage`, `NotificationSettingsPage` và `desktopNotifications.ts`).
// ============================================================================
import type { NotificationItem } from '../types'; // Nhập kiểu `NotificationItem` để lấy union type `NotificationItem['kind']` (`'RULE_TRIGGERED' | 'GATEWAY_OFFLINE' | 'GATEWAY_ONLINE'`) cho bảng ánh xạ tiêu đề bên dưới.

// ============================================================================
// CỤM ĐỊNH DẠNG THỜI GIAN & BẢNG ÁNH XẠ TIÊU ĐỀ CẤP MODULE (Khởi tạo một lần duy nhất)
// Móc nối: `time` ép múi giờ `Asia/Ho_Chi_Minh` (UTC+7) theo chuẩn toàn hệ thống; `titles` đồng bộ ngữ nghĩa với mẫu tin nhắn bên Backend `TelegramServiceImpl`.
// ============================================================================
// Khởi tạo đối tượng `Intl.DateTimeFormat` một lần duy nhất ở phạm vi module với locale `'vi-VN'` nhằm tối ưu hiệu năng khi render hàng loạt mục thông báo trong popover và lịch sử:
const time = new Intl.DateTimeFormat('vi-VN', {
  // Dùng `dateStyle: 'short'` để hiển thị ngày/tháng/năm gọn theo định dạng Việt Nam (ví dụ `12/12/2026` hoặc `12/12/26` tùy engine Intl).
  dateStyle: 'short',
  // Dùng `timeStyle: 'medium'` để hiển thị đầy đủ giờ:phút:giây (`HH:mm:ss`), giúp người vận hành IoT đối chiếu chính xác từng giây lúc luật hoặc gateway đổi trạng thái.
  timeStyle: 'medium',
  // Ép cứng `timeZone: 'Asia/Ho_Chi_Minh'` (UTC+7) để thời gian hiển thị luôn nhất quán theo giờ Việt Nam bất kể máy tính người dùng đang đặt múi giờ hệ điều hành là UTC hay múi giờ khác.
  timeZone: 'Asia/Ho_Chi_Minh',
});

// Khai báo bảng ánh xạ `titles` kiểu `Record<NotificationItem['kind'], string>` để TypeScript báo lỗi biên dịch ngay nếu `types.ts` thêm giá trị `kind` mới mà quên khai báo nhãn tiếng Việt tương ứng:
const titles: Record<NotificationItem['kind'], string> = {
  // Ánh xạ `GATEWAY_OFFLINE` -> `'Gateway mất kết nối'` khi bộ điều khiển trung tâm mất heartbeat / bị đánh dấu ngoại tuyến.
  GATEWAY_OFFLINE: 'Gateway mất kết nối',
  // Ánh xạ `GATEWAY_ONLINE` -> `'Gateway đã kết nối'` khi bộ điều khiển trung tâm kết nối MQTT trở lại.
  GATEWAY_ONLINE: 'Gateway đã kết nối',
  // Ánh xạ `RULE_TRIGGERED` -> `'Luật được kích hoạt'` khi một luật tự động hóa (Cloud hoặc Edge) thỏa điều kiện và phát sự kiện.
  RULE_TRIGGERED: 'Luật được kích hoạt',
};

// ============================================================================
// CỤM HÀM TIỆN ÍCH EXPORT: `notificationTime(value)` & `notificationTitle(item)`
// Móc nối: Được gọi trực tiếp trong JSX của `NotificationBellView`, `NotificationBanner`, `NotificationListItem`, `NotificationDetailPage` và `NotificationSettingsPage` (cho `expiresAt`).
// ============================================================================
// Định nghĩa hàm `notificationTime(value)` nhận chuỗi thời gian chuẩn ISO-8601 từ API (`occurredAt`, `receivedAt`, `readAt`, hoặc `expiresAt` của Telegram link):
export function notificationTime(value: string) {
  // Chuyển chuỗi ISO `value` sang đối tượng `new Date(value)` và định dạng qua `time.format(...)` để trả về chuỗi ngày giờ tiếng Việt theo múi giờ `Asia/Ho_Chi_Minh`.
  return time.format(new Date(value));
}

// Định nghĩa hàm `notificationTitle(item)` nhận một đối tượng `NotificationItem` và trả về tiêu đề tiếng Việt tương ứng:
export function notificationTitle(item: NotificationItem) {
  // Tra cứu trực tiếp O(1) theo khóa `item.kind` trong bảng `titles` đã kiểm tra đủ trường bằng TypeScript `Record<...>`.
  return titles[item.kind];
}
```
