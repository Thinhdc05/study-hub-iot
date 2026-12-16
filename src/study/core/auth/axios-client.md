# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `axiosClient.ts`

`axiosClient.ts` là HTTP client dùng chung cho toàn bộ các feature ở Frontend (`auth`, `systems`, `devices`, `energy`, `dashboard`, `notifications`, `ai`...). Nó đảm nhiệm ba cơ chế sống còn của phiên JWT phía trình duyệt:
1. Tự động đính kèm `Authorization: Bearer <accessToken>` và đóng dấu `_sessionVersion` cho mọi request đi ra, đồng thời hủy request lạc phiên bằng `CanceledError`.
2. Thực thi **Single-Flight Refresh Lock** (`pendingRefresh`) khi nhiều request trả `401` cùng lúc lúc Access Token hết hạn (chỉ gọi `/api/v1/auth/refresh-token` đúng 1 lần bằng `axios` gốc, giữ nguyên `refreshToken` cũ theo mô hình non-rotating).
3. Chặn nhánh refresh vô ích và đăng xuất tức thì kèm `toast.error` nếu Backend trả mã `401 AUTH_ACCOUNT_LOCKED`, hoặc nếu lỗi `401` đến từ `/auth/login` hay `/auth/refresh-token`.

---

## 1. Imports, Khởi tạo Instance & Request Interceptor (gắn Token + kiểm tra `sessionVersion`)

Phần đầu khởi tạo instance `axiosClient` trỏ tới `VITE_API_BASE_URL`, mở rộng `InternalAxiosRequestConfig` với 2 metadata nội bộ (`_retried`, `_sessionVersion`), và cài Request Interceptor để chặn request lạc phiên.

```ts
// ============================================================================
// CỤM IMPORT: Thư viện Axios, Store xác thực, Toast thông báo và kiểu ApiResponse dùng chung
// ============================================================================
import axios, { CanceledError, type AxiosError, type InternalAxiosRequestConfig } from 'axios'; // Nhập `axios` gốc (tạo instance & gọi refresh độc lập), `CanceledError` (hủy request lạc phiên) cùng các type của Axios.

import { useAuthStore } from '../store/authStore'; // Nhập `useAuthStore` để truy cập và cập nhật `accessToken`, `refreshToken`, `sessionVersion`, `clearAuth` bên ngoài React component.
import { toast } from '../components/ui/Toast'; // Nhập tiện ích `toast` để hiển thị thông báo lỗi nổi bật khi tài khoản bị quản trị viên khóa (`AUTH_ACCOUNT_LOCKED`).
import type { ApiResponse } from '../types/api'; // Nhập kiểu bọc chuẩn `{ success, data, message }` khớp với cấu trúc JSON trả về từ Backend Spring Boot.

// ============================================================================
// CỤM KHỞI TẠO AXIOS INSTANCE & MỞ RỘNG CẤU HÌNH REQUEST (`RetriableConfig`)
// ============================================================================
// Dung chung cho moi feature — chi Thinh (F02) sua khung nay, nguoi sau chi dung (docs/06 muc 1).
// Khởi tạo một instance Axios độc lập với `axios` toàn cục, cấu hình sẵn `baseURL` lấy từ biến môi trường Vite (`VITE_API_BASE_URL`):
const axiosClient = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL, // Gắn địa chỉ gốc của API server (ví dụ `http://localhost:8080`) để mọi lời gọi chỉ cần truyền đường dẫn tương đối như `/api/v1/...`.
});

// Mở rộng interface `InternalAxiosRequestConfig` của Axios để lưu metadata nội bộ theo từng vòng đời request phục vụ retry an toàn:
interface RetriableConfig extends InternalAxiosRequestConfig {
  _retried?: boolean; // Cờ boolean đánh dấu request này đã từng được retry sau lỗi `401` hay chưa nhằm chặn tuyệt đối vòng lặp vô hạn.
  _sessionVersion?: number; // Số phiên (`sessionVersion`) được đóng dấu vào request tại thời điểm khởi hành đầu tiên để phát hiện thay đổi phiên lúc retry.
}

// ============================================================================
// REQUEST INTERCEPTOR: Kiểm tra rò rỉ phiên (`sessionVersion`), đóng dấu phiên và gắn `Authorization: Bearer`
// Interceptor này chạy tự động trước mọi request đi ra (bao gồm cả lần gửi gốc và lần gửi lại sau khi làm mới Access Token).
// ============================================================================
axiosClient.interceptors.request.use((config: RetriableConfig) => {
  const { accessToken, sessionVersion } = useAuthStore.getState(); // Đọc snapshot `accessToken` và `sessionVersion` mới nhất từ `useAuthStore` tại thời điểm request chuẩn bị rời trình duyệt.
  // Kiểm tra nếu `config._sessionVersion` đã tồn tại từ lần gửi trước (tức đây là lần retry), nhưng `sessionVersion` trong store đã thay đổi do user logout hoặc đổi tài khoản:
  if (config._sessionVersion !== undefined && config._sessionVersion !== sessionVersion) {
    throw new CanceledError('Authentication session changed'); // Chủ động hủy request bằng `CanceledError` để tuyệt đối không gửi nhầm request của phiên cũ kèm token của phiên mới.
  }
  config._sessionVersion = sessionVersion; // Đóng dấu `sessionVersion` hiện tại lên `config` (giữ nguyên ở lần retry tiếp theo để đối chiếu khi nhận response hoặc gửi lại).
  // Nếu trong store đang có `accessToken` hợp lệ, đính kèm token vào header `Authorization` theo chuẩn Bearer Authentication:
  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`; // Ghi đè header `Authorization` bằng `accessToken` mới nhất (khi retry sau refresh, bước này tự động thay token hết hạn bằng token mới).
  }
  return config; // Trả về đối tượng `config` đã hoàn thiện để Axios tiếp tục thực thi lời gọi HTTP xuống mạng.
});
```

---

## 2. Single-Flight Refresh (`pendingRefresh` & `refreshAccessToken`)

Hàm `refreshAccessToken` gọi thẳng `axios.post(...)` (không đi qua `axiosClient` để tránh vòng lặp interceptor) nhằm xin Access Token mới, và chỉ cập nhật store nếu `sessionVersion` lúc phản hồi về vẫn khớp với lúc bắt đầu gọi.

```ts
// ============================================================================
// CỤM SINGLE-FLIGHT REFRESH: Biến khóa `pendingRefresh` & Hàm `refreshAccessToken`
// Đảm bảo nếu nhiều API bắn song song cùng nhận HTTP 401, trình duyệt chỉ gọi `/api/v1/auth/refresh-token` đúng 1 lần duy nhất cho phiên đó.
// ============================================================================
let pendingRefresh: { sessionVersion: number; promise: Promise<void> } | null = null; // Lưu cặp `{ sessionVersion, promise }` của tiến trình refresh đang chạy (`null` khi không có tiến trình nào đang đợi).

// Hàm bất đồng bộ thực hiện gọi API làm mới Access Token và cập nhật an toàn vào `useAuthStore`:
async function refreshAccessToken(sessionVersion: number): Promise<void> {
  const { refreshToken, user } = useAuthStore.getState(); // Đọc `refreshToken` và `user` hiện có trong store để xác minh trạng thái phiên còn hợp lệ trước khi gọi mạng.
  // Nếu thiếu `refreshToken` hoặc thiếu thông tin `user` trong store thì không thể làm mới phiên:
  if (!refreshToken || !user) {
    throw new Error('No refresh token or user in store — invalid auth state'); // Ném lỗi ngay để nhánh `catch` ở Response Interceptor dọn sạch phiên mà không tốn 1 request vô ích lên server.
  }

  // Dùng trực tiếp `axios.post` (instance gốc không gắn interceptor của `axiosClient`) để nếu `/auth/refresh-token` lỗi 401 sẽ không tự kích hoạt lại chính interceptor này:
  const response = await axios.post<
    ApiResponse<{ accessToken: string; expiresIn: number }> // Khai báo kiểu generic kỳ vọng từ Backend: `ApiResponse` bọc `{ accessToken, expiresIn }` theo mô hình Refresh Token tĩnh.
  >(`${import.meta.env.VITE_API_BASE_URL}/api/v1/auth/refresh-token`, { // Ghép URL đầy đủ tới endpoint làm mới token vì `axios` gốc không có sẵn `baseURL` như `axiosClient`.
    refreshToken, // Gửi kèm `refreshToken` hiện tại trong body JSON để Backend kiểm tra chữ ký JWT và trạng thái thu hồi trong DB.
  });

  // Kiểm tra lại `sessionVersion` sau khi `await` xong: chỉ cập nhật token nếu trong thời gian chờ server, người dùng chưa đăng xuất hoặc đổi sang tài khoản khác:
  if (useAuthStore.getState().sessionVersion === sessionVersion) {
    // Refresh không mở phiên mới. Giữ user và refreshToken hiện tại.
    // Gọi `useAuthStore.setState(...)` thay vì `setAuth(...)` để không làm tăng `sessionVersion` và không kích hoạt `runAuthCleanups()` xóa cache các màn hình đang mở:
    useAuthStore.setState({ accessToken: response.data.data.accessToken });
  }
}
```

---

## 3. Response Interceptor — Xử lý `401`, `AUTH_ACCOUNT_LOCKED` & Retry tối đa 1 lần

Response Interceptor phân luồng chặt chẽ mọi lỗi `401` theo thứ tự ưu tiên: bỏ qua nếu không phải `401` hoặc đã retry -> hủy nếu lệch `sessionVersion` -> khóa tài khoản đá ra ngay nếu `AUTH_ACCOUNT_LOCKED` -> không refresh nếu lỗi đến từ `/auth/login` hoặc `/auth/refresh-token` -> dùng lại `accessToken` mới nếu request khác đã refresh xong -> dùng khóa `pendingRefresh` để refresh rồi gửi lại request gốc.

```ts
// ============================================================================
// RESPONSE INTERCEPTOR: Bắt `401 Unauthorized`, xử lý khóa tài khoản & tự động làm mới Access Token
// ============================================================================
// 401 -> goi /auth/refresh-token -> retry request goc, chi 1 lan (docs/06 muc 1).
axiosClient.interceptors.response.use(
  (response) => response, // Nhánh thành công (HTTP 2xx): trả thẳng đối tượng `response` về cho caller mà không cần biến đổi thêm.
  // Nhánh xử lý lỗi HTTP hoặc lỗi mạng bất đồng bộ:
  async (error: AxiosError) => {
    const originalRequest = error.config as RetriableConfig | undefined; // Lấy cấu hình request gốc từ `error.config` và ép kiểu sang `RetriableConfig` để đọc `_retried` và `_sessionVersion`.

    // Điều kiện thoát sớm: không phải lỗi 401, hoặc không có `originalRequest`, hoặc request này đã từng retry 1 lần (`_retried === true`):
    if (error.response?.status !== 401 || !originalRequest || originalRequest._retried) {
      return Promise.reject(error); // Trả nguyên lỗi về cho caller (`hook` hoặc `component`) tự xử lý (ví dụ lỗi 400/403/404/409/500 hoặc lỗi mạng).
    }

    const { accessToken, sessionVersion, clearAuth } = useAuthStore.getState(); // Đọc snapshot trạng thái xác thực hiện tại từ `useAuthStore` để đối chiếu phiên và lấy hàm `clearAuth`.
    // Nếu trong thời gian request bay trên mạng mà `sessionVersion` đã đổi (người dùng vừa logout hoặc đăng nhập tài khoản khác):
    if (originalRequest._sessionVersion !== sessionVersion) {
      return Promise.reject(error); // Từ chối ngay lỗi 401 thuộc phiên cũ này, tuyệt đối không kích hoạt refresh hoặc gọi `clearAuth()` làm ảnh hưởng tới phiên mới.
    }

    // Ép kiểu `error.response?.data` để đọc `code` và `message` theo chuẩn `ErrorResponse` JSON từ Backend (`JwtAuthenticationEntryPoint` / `AuthController`):
    const errorData = error.response?.data as { code?: string; message?: string } | undefined;
    // Nhánh đặc biệt: nếu Backend trả mã `AUTH_ACCOUNT_LOCKED` (tài khoản vừa bị SuperAdmin khóa hoặc xóa):
    if (errorData?.code === 'AUTH_ACCOUNT_LOCKED') {
      clearAuth(); // Xóa sạch token, user và dọn cache các store ngay lập tức vì Refresh Token của user này cũng đã bị thu hồi ở Backend.
      // Hiển thị thông báo toast màu đỏ cho người dùng biết nguyên nhân bị đăng xuất cưỡng bức (ưu tiên message từ server hoặc fallback tiếng Việt):
      toast.error(
        errorData.message || 'Tài khoản của bạn đã bị khóa bởi quản trị viên.', // Lấy `errorData.message` từ Backend nếu có, hoặc dùng thông điệp mặc định rõ ràng cho người dùng cuối.
      );
      return Promise.reject(error); // Trả về rejected Promise để caller dừng xử lý và `ProtectedRoute` điều hướng người dùng về `/login`.
    }

    // Kiểm tra nếu lỗi 401 phát sinh từ chính endpoint `/auth/refresh-token` hoặc `/auth/login`:
    if (
      originalRequest.url?.includes('/auth/refresh-token') || // Lỗi 401 từ `/auth/refresh-token` nghĩa là Refresh Token đã hết hạn hoặc bị thu hồi, không thể tự cứu nữa.
      originalRequest.url?.includes('/auth/login') // Lỗi 401 từ `/auth/login` là do người dùng nhập sai mật khẩu (hoặc chưa có token), không được phép gọi refresh.
    ) {
      clearAuth(); // Dọn sạch mọi tàn dư phiên cũ (nếu có) trong `useAuthStore` và `localStorage`.
      return Promise.reject(error); // Trả lỗi 401 về cho `useLogin` hiển thị thông báo sai thông tin đăng nhập.
    }

    originalRequest._retried = true; // Đánh dấu request này đã sử dụng lượt retry duy nhất để nếu lần gửi lại vẫn gặp 401 thì điều kiện thoát sớm ở trên sẽ chặn lại.
    // Một request 401 có thể về sau khi request khác trong cùng phiên đã refresh xong.
    // Kiểm tra nếu trong store đã có `accessToken` mới khác với header `Authorization` cũ từng gắn trên `originalRequest`:
    if (accessToken && originalRequest.headers.get('Authorization') !== `Bearer ${accessToken}`) {
      return axiosClient(originalRequest); // Bỏ qua bước gọi `/auth/refresh-token` dư thừa và gửi lại `originalRequest` ngay (Request Interceptor sẽ gắn token mới).
    }

    // Khối `try/catch` điều phối khóa Single-Flight `pendingRefresh` và đợi quá trình làm mới token hoàn tất:
    try {
      // Nếu chưa có `pendingRefresh` nào đang chạy cho đúng `sessionVersion` hiện tại thì request đầu tiên sẽ khởi tạo Promise dùng chung:
      if (pendingRefresh?.sessionVersion !== sessionVersion) {
        // Tạo Promise gọi `refreshAccessToken(sessionVersion)` kèm `.finally(...)` để giải phóng biến khóa ngay khi hoàn tất (dù thành công hay thất bại):
        const promise = refreshAccessToken(sessionVersion).finally(() => {
          if (pendingRefresh?.promise === promise) pendingRefresh = null; // Chỉ đặt lại `pendingRefresh = null` nếu biến toàn cục vẫn đang trỏ tới chính `promise` này, tránh xóa nhầm khóa của phiên mới hơn.
        });
        pendingRefresh = { sessionVersion, promise }; // Lưu `sessionVersion` và `promise` vào `pendingRefresh` để các request 401 đến sau trong cùng lúc cùng chờ chung.
      }
      await pendingRefresh.promise; // Tất cả các request 401 đồng thời đều dừng tại đây cho tới khi Promise refresh duy nhất hoàn tất.
    } catch (refreshError) {
      // Nếu quá trình làm mới token thất bại (ví dụ Refresh Token hết hạn 7 ngày hoặc đã bị `revoked = true`), kiểm tra phiên có còn trùng khớp trước khi dọn:
      if (useAuthStore.getState().sessionVersion === sessionVersion) {
        clearAuth(); // Chỉ gọi `clearAuth()` khi phiên vẫn chưa bị người dùng tự đăng nhập lại/thay đổi, tránh xóa nhầm phiên mới.
      }
      return Promise.reject(refreshError); // Đẩy lỗi refresh ra ngoài cho các caller đang chờ để hủy thao tác và để `ProtectedRoute` chuyển hướng về `/login`.
    }
    return axiosClient(originalRequest); // Khi `accessToken` mới đã được nạp vào `useAuthStore`, gọi lại `axiosClient(originalRequest)` để Request Interceptor gắn token mới và hoàn tất request ban đầu.
  },
);

export default axiosClient; // Xuất mặc định instance `axiosClient` để toàn bộ các file `api.ts` của mọi feature dùng chung.
```
