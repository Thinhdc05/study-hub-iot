# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `useTelegramSettings.ts`

`useTelegramSettings` là custom hook quản lý toàn bộ luồng liên kết Telegram trên trang **Cài đặt thông báo** (`NotificationSettingsPage.tsx`): tải trạng thái cấu hình và liên kết hiện tại (`GET /api/v1/notifications/telegram`), tự động làm mới ngay khi người dùng chuyển từ app Telegram quay lại tab (`focus`), tạo deep-link một lần (`POST /api/v1/notifications/telegram/link`), **polling mỗi 4 giây chỉ trong lúc đang giữ mã chờ (`link !== undefined`)** để phát hiện ngay khi người dùng bấm `/start` bên Telegram, và ngắt liên kết (`DELETE /api/v1/notifications/telegram`).

## 1. Imports, Hằng số chu kỳ & Khai báo State / Ref dùng chung

```ts
// ============================================================================
// CỤM IMPORT: React Hooks, API client Telegram & Kiểu dữ liệu hợp đồng
// Móc nối: Kết nối trực tiếp tới 3 hàm API trong `api.ts` và các kiểu `TelegramStatus`/`TelegramLink` trong `types.ts` phục vụ `NotificationSettingsPage.tsx`.
// ============================================================================
import { useCallback, useEffect, useRef, useState } from 'react'; // Nhập 4 hook React: `useState` cho UI trạng thái/lỗi/deep-link, `useRef` giữ `AbortController` chung, `useCallback` ổn định `refresh`, và `useEffect` cho lifecycle + polling 4 giây.
import { createTelegramLink, getTelegramStatus, unlinkTelegram } from '../api'; // Nhập 3 hàm gọi API Telegram trong `features/notifications/api.ts`: `GET /telegram`, `POST /telegram/link` và `DELETE /telegram`, tất cả đều nhận `AbortSignal`.
import type { TelegramLink, TelegramStatus } from '../types'; // Nhập kiểu TypeScript thuần (`import type` bị loại bỏ lúc build): `TelegramStatus` (`available`, `linked`) và `TelegramLink` (`url`, `expiresAt`).

// Khai báo chu kỳ polling trạng thái liên kết Telegram là 4_000 mili-giây (4 giây); chỉ chạy khi người dùng đang giữ `link` chờ bấm `/start` ở app Telegram để phản hồi gần như tức thì mà không gây tải nền thường trực.
const STATUS_POLL_MS = 4_000;

// ============================================================================
// HOOK CHÍNH `useTelegramSettings()`: Quản lý state trạng thái bot, deep-link chờ xác nhận và điều phối chống race condition qua `active` ref
// Móc nối: Trả về bộ state và action `{ status, link, busy, loadError, actionError, refresh, changeLink }` cho `NotificationSettingsPage.tsx`.
// ============================================================================
export function useTelegramSettings() {
  // State `status` lưu `{ available, linked }` từ Backend (`GET /telegram`); khởi tạo `undefined` để UI nhận biết đang trong pha tải ban đầu trước khi có dữ liệu thật.
  const [status, setStatus] = useState<TelegramStatus>();
  // State `link` lưu đối tượng `{ url, expiresAt }` trả về sau khi bấm "Liên kết Telegram" / "Tạo liên kết mới"; khi `link` khác `undefined`, UI hiện hộp mở bot và Effect 2 bật polling 4 giây.
  const [link, setLink] = useState<TelegramLink>();
  // State `busy` đóng vai trò khóa thao tác trong lúc gửi `POST /telegram/link` hoặc `DELETE /telegram` để vô hiệu hóa nút bấm và ngăn gửi nhiều request song song.
  const [busy, setBusy] = useState(false);
  // State `loadError` đánh dấu lỗi khi gọi `GET /telegram` thất bại (mất mạng hoặc lỗi server), giúp trang hiển thị thông báo lỗi kèm nút "Thử lại" gọi `refresh`.
  const [loadError, setLoadError] = useState(false);
  // State `actionError` đánh dấu lỗi khi thao tác tạo link hoặc ngắt liên kết (`changeLink`) thất bại (ví dụ lỗi mạng hoặc `409 TELEGRAM_ALREADY_LINKED`), tách riêng khỏi `loadError`.
  const [actionError, setActionError] = useState(false);
  // Ref `active` giữ `AbortController | null` của request mới nhất (dùng chung cho cả `refresh` nền lẫn `changeLink` chủ động) để tránh race condition giữa polling 4s/focus và cú bấm nút của người dùng.
  const active = useRef<AbortController | null>(null);
```

## 2. Hàm làm mới trạng thái `refresh` & Hai `useEffect` (Focus + Polling 4 giây)

```ts
  // ============================================================================
  // CỤM HÀM `refresh`: Kiểm tra trạng thái Telegram hiện tại từ Backend và tự dọn hộp deep-link khi liên kết hoàn tất
  // Móc nối: Bọc `useCallback(..., [])` vì chỉ đọc/ghi `active.current` và các setter ổn định của React, giúp Effect 1 và Effect 2 không bị đăng ký lại thừa.
  // ============================================================================
  const refresh = useCallback(async () => {
    // Nếu `active.current` đang tồn tại (đang có `refresh` khác hoặc người dùng đang bấm `changeLink`), thoát sớm để tuyệt đối không cắt ngang thao tác trực tiếp của người dùng.
    if (active.current) return;
    // Khởi tạo `AbortController` mới đại diện riêng cho lượt gọi `getTelegramStatus` lần này nhằm kiểm soát hủy an toàn khi unmount hoặc khi `changeLink` ưu tiên chen ngang.
    const request = new AbortController();
    // Ghi nhận `request` vào `active.current` để khóa không cho các lượt `refresh` khác chồng chéo và cho phép `changeLink` hoặc cleanup hủy nếu cần.
    active.current = request;
    // Mở khối `try` thực thi lời gọi `GET /api/v1/notifications/telegram` và cập nhật trạng thái liên kết.
    try {
      // Gọi `getTelegramStatus(request.signal)` truyền `AbortSignal` xuống `axiosClient` để trình duyệt có thể cắt kết nối HTTP ngay lập tức nếu bị abort.
      const next = await getTelegramStatus(request.signal);
      // Kiểm tra chốt chặn sau `await`: nếu `request` này đã bị hủy (do unmount hoặc người dùng bấm `changeLink`) trong lúc chờ phản hồi thì thoát ngay, không ghi state cũ.
      if (request.signal.aborted) return;
      // Cập nhật state `status` bằng dữ liệu `next` mới nhất (`{ available, linked }`) vừa nhận từ Backend.
      setStatus(next);
      // Nếu Backend báo `next.linked === true` (người dùng đã bấm `/start` trên bot và Backend đã `bindChat` thành công), xóa `link` về `undefined` để UI ẩn hộp deep-link và Effect 2 tự dừng timer 4 giây.
      if (next.linked) setLink(undefined);
      // Xóa cờ `loadError` về `false` để khôi phục giao diện bình thường nếu lần tải trước từng gặp lỗi mạng.
      setLoadError(false);
    // Mở khối `catch` xử lý trường hợp request `getTelegramStatus` bị lỗi hoặc bị abort.
    } catch {
      // Chỉ bật `setLoadError(true)` khi request thất bại do lỗi thật (không phải do bị chủ động `.abort()`), tránh hiện thông báo lỗi giả khi unmount hay lúc `changeLink` hủy polling nền.
      if (!request.signal.aborted) setLoadError(true);
    // Khối `finally` luôn chạy sau `try/catch` để giải phóng khóa `active.current`.
    } finally {
      // Chỉ đặt `active.current = null` nếu `active.current` vẫn đang trỏ đúng tới `request` của chính lượt này, tránh ghi đè `AbortController` mới mà `changeLink` vừa gán vào.
      if (active.current === request) active.current = null;
    }
  // Mảng phụ thuộc rỗng `[]` đảm bảo hàm `refresh` giữ nguyên tham chiếu suốt vòng đời component `NotificationSettingsPage`.
  }, []);

  // ============================================================================
  // EFFECT 1: Tải trạng thái lần đầu + Làm mới tức thì khi tab lấy lại `focus` + Cleanup khi unmount
  // Móc nối: Khi người dùng bấm link mở Telegram app/web rồi quay lại tab trình duyệt, sự kiện `focus` kích hoạt `refresh()` ngay lập tức mà không cần đợi hết 4 giây.
  // ============================================================================
  useEffect(() => {
    // Khai báo callback `onFocus` gọi `refresh()` (dùng `void` để bỏ qua Promise trả về hợp lệ theo ESLint) mỗi khi cần kiểm tra trạng thái mới nhất.
    const onFocus = () => void refresh();
    // Gọi `onFocus()` ngay lần đầu tiên mount hook để tải `TelegramStatus` khi người dùng vừa mở trang Cài đặt thông báo.
    onFocus();
    // Đăng ký lắng nghe sự kiện `focus` trên `window` để kiểm tra lại trạng thái liên kết ngay khoảnh khắc người dùng chuyển từ Telegram quay về trình duyệt.
    window.addEventListener('focus', onFocus);
    // Trả về hàm cleanup chạy khi rời khỏi trang Cài đặt thông báo: gỡ listener `focus`, hủy request đang bay và đặt lại `active.current = null`.
    return () => {
      // Gỡ bỏ listener `focus` với đúng tham chiếu `onFocus` nhằm tránh rò rỉ bộ nhớ và tránh gọi `refresh()` sau khi trang đã unmount.
      window.removeEventListener('focus', onFocus);
      // Gọi `active.current?.abort()` để hủy ngay mọi request HTTP (`refresh` hoặc `changeLink`) còn dang dở khi người dùng rời trang.
      active.current?.abort();
      // Đặt lại `active.current = null` để dọn sạch tham chiếu tới `AbortController` đã hủy.
      active.current = null;
    };
  // Phụ thuộc `[refresh]` (tham chiếu ổn định) nên Effect 1 chỉ chạy một lần khi mount và dọn dẹp khi unmount.
  }, [refresh]);

  // ============================================================================
  // EFFECT 2: Polling trạng thái mỗi 4 giây CHỈ KHI đang giữ deep-link chờ xác nhận (`link` khác `undefined`)
  // Móc nối: Khi `refresh()` thấy `next.linked === true` và gọi `setLink(undefined)`, React chạy cleanup xóa `timer` ngay lập tức, chấm dứt polling.
  // ============================================================================
  useEffect(() => {
    // Bảo vệ điều kiện chạy: nếu chưa tạo deep-link hoặc vừa liên kết xong (`!link`), thoát sớm và không tạo bộ đếm `setInterval` nào cả.
    if (!link) return;
    // Khi `link` đang tồn tại, thiết lập `window.setInterval` gọi `refresh()` mỗi `STATUS_POLL_MS` (4.000 ms) để tự phát hiện khi người dùng bấm Start ở thiết bị khác (ví dụ điện thoại).
    const timer = window.setInterval(() => void refresh(), STATUS_POLL_MS);
    // Trả về hàm cleanup hủy `timer` qua `window.clearInterval(timer)` ngay khi `link` đổi (tạo link mới / xóa link về `undefined`) hoặc component unmount.
    return () => window.clearInterval(timer);
  // Phụ thuộc `[link, refresh]`: Effect tự bật polling lúc có `link` và tự tắt polling ngay khi `link` biến mất.
  }, [link, refresh]);
```

## 3. Hàm thao tác chính `changeLink` & Giá trị trả về

```ts
  // ============================================================================
  // CỤM HÀM THAO TÁC `changeLink()` & GIÁ TRỊ TRẢ VỀ CỦA HOOK
  // Móc nối: Xử lý cả hai nhánh nghiệp vụ dựa trên `status.linked`: đã liên kết -> gọi `unlinkTelegram`; chưa liên kết -> gọi `createTelegramLink` để lấy `{ url, expiresAt }`.
  // ============================================================================
  const changeLink = async () => {
    // Chặn bấm lặp hoặc thao tác khi dữ liệu ban đầu chưa sẵn sàng: nếu đang bận (`busy`) hoặc `status` còn `undefined` (`!status`), thoát sớm ngay.
    if (busy || !status) return;
    // Chủ động hủy request `refresh` nền (nếu đang chạy trong `active.current`) bằng `.abort()` để ưu tiên tuyệt đối cho hành động bấm nút của người dùng.
    active.current?.abort();
    // Khởi tạo `AbortController` mới cho thao tác `changeLink` lần này nhằm cô lập hoàn toàn với request `refresh` vừa bị hủy.
    const request = new AbortController();
    // Gán `request` vào `active.current` để chặn mọi lượt `refresh` định kỳ (4s hoặc `focus`) chen ngang trong lúc đang tạo link hoặc ngắt liên kết.
    active.current = request;
    // Bật `setBusy(true)` để khóa nút thao tác trên giao diện và hiển thị trạng thái đang xử lý.
    setBusy(true);
    // Đặt lại `setActionError(false)` nhằm xóa thông báo lỗi thao tác cũ trước khi bắt đầu lượt gọi API mới.
    setActionError(false);
    // Mở khối `try` thực hiện một trong hai thao tác API tùy thuộc trạng thái `status.linked` hiện tại.
    try {
      // Kiểm tra xem tài khoản hiện tại đã liên kết Telegram (`status.linked === true`) hay chưa:
      if (status.linked) {
        // Nhánh Đã liên kết: gọi `unlinkTelegram(request.signal)` gửi `DELETE /api/v1/notifications/telegram` để xóa `chat_id` trên Backend.
        await unlinkTelegram(request.signal);
        // Nếu request chưa bị abort trong lúc chờ phản hồi, cập nhật lạc quan `status` sang `{ ...status, linked: false }` (giữ nguyên cờ `available` từ server).
        if (!request.signal.aborted) setStatus({ ...status, linked: false });
      // Nhánh Chưa liên kết (`status.linked === false`): tạo mới hoặc tạo lại deep-link một lần để người dùng mở bot Telegram.
      } else {
        // Gọi `createTelegramLink(request.signal)` gửi `POST /api/v1/notifications/telegram/link` và nhận lại `{ url, expiresAt }`.
        const next = await createTelegramLink(request.signal);
        // Nếu request chưa bị abort, lưu `next` vào state `link` -> UI hiển thị nút mở link Telegram và Effect 2 tự động kích hoạt polling 4 giây.
        if (!request.signal.aborted) setLink(next);
      }
    // Mở khối `catch` xử lý khi thao tác liên kết hoặc ngắt liên kết gặp lỗi (lỗi mạng, bot chưa cấu hình, hoặc xung đột `409`).
    } catch {
      // Chỉ bật `setActionError(true)` khi lỗi không phải do người dùng rời trang làm abort request (`!request.signal.aborted`), giữ nguyên `status`/`link` cũ trên UI.
      if (!request.signal.aborted) setActionError(true);
    // Khối `finally` đảm bảo luôn giải phóng khóa `active.current` và mở lại nút `busy` sau khi thao tác hoàn tất.
    } finally {
      // Kiểm tra `active.current === request` để đảm bảo chỉ dọn dẹp và mở khóa `setBusy(false)` cho đúng request hiện hành của lượt gọi này.
      if (active.current === request) {
        // Giải phóng `active.current = null` để cho phép các lượt `refresh` (focus hoặc polling 4 giây) hoạt động trở lại bình thường.
        active.current = null;
        // Đặt `setBusy(false)` để mở khóa các nút bấm trên `NotificationSettingsPage.tsx`.
        setBusy(false);
      }
    }
  };

  // Trả về đầy đủ 5 state và 2 hàm điều khiển `{ status, link, busy, loadError, actionError, refresh, changeLink }` cho trang Cài đặt thông báo sử dụng.
  return { status, link, busy, loadError, actionError, refresh, changeLink };
}
```
