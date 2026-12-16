# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `authStore.ts`

`authStore.ts` là kho trạng thái xác thực trung tâm phía React (dùng Zustand kết hợp middleware `persist`). Ngoài việc lưu `accessToken`, `refreshToken` và thông tin rút gọn `user` xuống `localStorage['auth-storage']`, file này giải quyết ba bài toán kỹ thuật quan trọng:
1. Chống nháy redirect về `/login` lúc người dùng nhấn F5 bằng cờ `hasHydrated` (cố ý loại khỏi `partialize` để không lưu xuống `localStorage`).
2. Chống rò rỉ dữ liệu hoặc ghi đè token của phiên cũ khi chuyển tài khoản/đăng xuất đột ngột bằng bộ đếm `sessionVersion` (phối hợp chặt chẽ với `axiosClient.ts`).
3. Cho phép các feature store khác (như Dashboard, Energy, Devices) tự đăng ký hàm dọn cache thông qua cơ chế Pub/Sub nhẹ `registerAuthCleanup` mà không tạo phụ thuộc vòng (`circular dependency`) giữa các store.

---

## 1. Imports, Interfaces (`AuthUser`, `AuthState`) & Cơ chế `registerAuthCleanup`

Phần đầu định nghĩa kiểu dữ liệu phiên đăng nhập khớp với `UserSummary` trong `features/auth/types.ts` (và `LoginResponse.user` từ Backend), khai báo toàn bộ state/action của `AuthState`, và dựng sổ đăng ký callback dọn rác `authCleanupCallbacks`.

```ts
// ============================================================================
// CỤM IMPORT: Khai báo các hàm cốt lõi từ thư viện Zustand và middleware persist phục vụ quản lý trạng thái xác thực toàn cục
// ============================================================================
import { create } from 'zustand'; // Hàm khởi tạo store phản ứng (reactive) của Zustand; cho phép đọc state cả bên trong React component lẫn bên ngoài React qua `useAuthStore.getState()` trong `axiosClient.ts`.
import { persist } from 'zustand/middleware'; // Middleware tự động đồng bộ state xuống `localStorage` mỗi khi state thay đổi và khôi phục lại (rehydrate) khi người dùng tải lại hoặc mở tab mới.

// ============================================================================
// CỤM ĐỊNH NGHĨA KIỂU DỮ LIỆU: `AuthUser` và `AuthState` cho kho trạng thái xác thực dùng chung toàn Frontend
// ============================================================================
// Dung chung cho moi feature — chi module owner (F02) sua khung nay, nguoi sau chi dung.
// docs/04-contract.md muc 1 (response POST /auth/login, /auth/refresh-token).
// Khai báo interface `AuthUser` ánh xạ đúng cấu trúc `UserSummary` trả về trong `LoginResponse.user` (không bao gồm `email` để giảm payload; trang Profile gọi riêng `getMyProfile()`).
export interface AuthUser {
  id: string; // Định danh UUID duy nhất của người dùng do Backend cấp, dùng để phân biệt chủ sở hữu dữ liệu và hiển thị định danh trên UI.
  username: string; // Tên đăng nhập của tài khoản hiện tại, hiển thị ở thanh `AppHeader` và trang hồ sơ `ProfilePage`.
  role: 'SUPER_ADMIN' | 'USER'; // Vai trò phân quyền chặt chẽ bằng union type; quyết định người dùng có được truy cập route quản trị `AdminUsersPage` hay không.
}

// Khai báo interface `AuthState` quy định đầy đủ các trường dữ liệu phiên đăng nhập và các action thao tác trên `useAuthStore`:
interface AuthState {
  accessToken: string | null; // Chuỗi JWT Access Token ngắn hạn dùng để `axiosClient` gắn vào header `Authorization: Bearer ...` cho mọi request cần xác thực.
  refreshToken: string | null; // Chuỗi JWT Refresh Token dài hạn (7 ngày) dùng xin Access Token mới khi gặp HTTP 401 hoặc gửi kèm body `POST /api/v1/auth/logout`.
  user: AuthUser | null; // Đối tượng thông tin người dùng rút gọn hiện đang đăng nhập (`null` khi chưa đăng nhập hoặc đã gọi `clearAuth()`).
  sessionVersion: number; // Bộ đếm phiên tăng `+1` ở mỗi lần `setAuth` hoặc `clearAuth`; giúp `axiosClient` phát hiện request đang bay thuộc phiên cũ để hủy kịp thời.
  // zustand persist rehydrate tu localStorage bat dong bo (du la sync storage) — ProtectedRoute
  // phai doi co gia hasHydrated=true moi duoc phep redirect /login, tranh vang nguoi dung da
  // dang nhap sang /login luc F5 lai trang truoc khi rehydrate kip chay.
  hasHydrated: boolean; // Cờ trạng thái đánh dấu Zustand đã nạp xong dữ liệu từ `localStorage['auth-storage']` hay chưa, giúp `ProtectedRoute` không redirect nhầm lúc F5.
  setAuth: (accessToken: string, refreshToken: string, user: AuthUser) => void; // Action lưu phiên đăng nhập mới vào store (được gọi trong `useLogin.ts` ngay sau khi `POST /api/v1/auth/login` thành công).
  clearAuth: () => void; // Action xóa sạch token/user và dọn cache các store khác khi người dùng đăng xuất hoặc bị `axiosClient` đá ra do khóa tài khoản / hết hạn Refresh Token.
  setHasHydrated: (value: boolean) => void; // Action cập nhật cờ `hasHydrated`, được gọi tự động bên trong callback `onRehydrateStorage` của middleware `persist`.
}

// ============================================================================
// CỤM ĐĂNG KÝ CLEANUP CALLBACK GIỮA CÁC STORE (CƠ CHẾ PUB/SUB NHẸ TRÁNH CIRCULAR DEPENDENCY)
// Tại sao dùng Set callback thay vì import trực tiếp các feature store vào `authStore.ts`?
// Vì các feature store hoặc `axiosClient` đều import `authStore`, nếu `authStore` import ngược lại sẽ gây vòng lặp phụ thuộc (circular dependency).
// ============================================================================
const authCleanupCallbacks = new Set<() => void>(); // Khởi tạo `Set` lưu danh sách các hàm dọn cache không tham số; dùng `Set` giúp tránh đăng ký trùng cùng một tham chiếu hàm nếu module bị hot-reload.

// Xuất hàm `registerAuthCleanup` để các feature store khác gọi 1 lần ở top-level nhằm tự đăng ký hàm reset cache của mình mỗi khi phiên xác thực kết thúc hoặc đổi user:
export function registerAuthCleanup(callback: () => void): void {
  authCleanupCallbacks.add(callback); // Thêm hàm `callback` vào tập hợp `authCleanupCallbacks` để chờ kích hoạt khi `runAuthCleanups()` được gọi trong `setAuth` hoặc `clearAuth`.
}

// Hàm nội bộ thực thi lần lượt toàn bộ callback dọn cache đã đăng ký một cách an toàn tuyệt đối (fault-tolerant):
function runAuthCleanups(): void {
  // Duyệt qua từng callback `cb` hiện có trong `authCleanupCallbacks` bằng vòng lặp `.forEach(...)`:
  authCleanupCallbacks.forEach((cb) => {
    try {
      cb(); // Gọi trực tiếp hàm dọn cache của feature store tương ứng (ví dụ xóa state hệ thống, thiết bị hoặc biểu đồ năng lượng của user trước).
    } catch {
      // Ignore cleanup errors during logout transition
      // Chủ động nuốt ngoại lệ trong khối `catch` để lỗi ở một store phụ không thể làm gãy quy trình `clearAuth()` hoặc `setAuth()` chuyển phiên của người dùng.
    }
  });
}
```

---

## 2. Khởi tạo `useAuthStore` & Cấu hình `persist` (`partialize` + `onRehydrateStorage`)

Phần thân store cài đặt 3 action (`setAuth`, `clearAuth`, `setHasHydrated`) và cấu hình `persist` chỉ lưu 3 trường cần thiết (`accessToken`, `refreshToken`, `user`) xuống `localStorage['auth-storage']`, cố ý loại bỏ `sessionVersion` và `hasHydrated`.

```ts
// ============================================================================
// CỤM KHỞI TẠO STORE ZUSTAND + MIDDLEWARE PERSIST (`useAuthStore`)
// Cú pháp curried `create<AuthState>()(...)` là chuẩn TypeScript bắt buộc của Zustand v4+ khi kết hợp với middleware như `persist` để suy luận kiểu chính xác.
// ============================================================================
export const useAuthStore = create<AuthState>()(
  // Bọc hàm khởi tạo store bằng middleware `persist` để tự động đồng bộ trạng thái đăng nhập xuống `window.localStorage`:
  persist(
    // Hàm factory nhận `(set, get)` của Zustand để định nghĩa giá trị state khởi tạo và các action cập nhật state:
    (set, get) => ({
      accessToken: null, // Khởi tạo `accessToken` là `null` trước khi người dùng đăng nhập hoặc trước khi `persist` đọc xong dữ liệu từ `localStorage`.
      refreshToken: null, // Khởi tạo `refreshToken` là `null` ở trạng thái chưa xác thực ban đầu.
      user: null, // Khởi tạo thông tin `user` là `null` khi chưa có phiên đăng nhập hoạt động.
      sessionVersion: 0, // Khởi tạo bộ đếm `sessionVersion` bằng `0` mỗi khi mở tab hoặc tải lại trang (không lưu xuống storage để phiên mới luôn có mốc đếm sạch).
      hasHydrated: false, // Khởi tạo `hasHydrated` bằng `false` để `ProtectedRoute`, `LoginPage` và `RegisterPage` biết cần chờ bước rehydrate hoàn tất.

      // Khai báo action `setAuth` dùng để ghi phiên đăng nhập mới (được `useLogin.ts` gọi ngay sau khi `login(...)` trả về token và thông tin user):
      setAuth: (accessToken, refreshToken, user) => {
        const previous = get(); // Đọc snapshot state hiện tại qua `get()` trước khi ghi đè nhằm kiểm tra xem có phiên cũ tồn tại hay không và lấy `previous.sessionVersion`.
        // Kiểm tra nếu trước đó đã có một `previous.user` đang tồn tại trong store (ví dụ chuyển thẳng tài khoản mới mà chưa qua bước `clearAuth`):
        if (previous.user) {
          runAuthCleanups(); // Kích hoạt toàn bộ cleanup callback để xóa sạch cache của người dùng trước, tránh rò rỉ dữ liệu sang tài khoản mới.
        }
        // Cập nhật đồng bộ `accessToken`, `refreshToken`, `user` mới và tăng `sessionVersion` lên `+1` để vô hiệu hóa mọi request đang bay từ phiên cũ ở `axiosClient`:
        set({ accessToken, refreshToken, user, sessionVersion: previous.sessionVersion + 1 });
      },

      // Khai báo action `clearAuth` dùng để xóa sạch phiên đăng nhập (được gọi khi bấm Đăng xuất hoặc trong `axiosClient` khi bị khóa tài khoản / refresh token thất bại):
      clearAuth: () => {
        runAuthCleanups(); // Dọn cache của mọi feature store đã đăng ký trước khi xóa thông tin xác thực nhằm đảm bảo giao diện không giữ lại dữ liệu nhạy cảm.
        // Dùng updater function `set((state) => ...)` để đặt các trường xác thực về `null` và tăng `sessionVersion` lên `+1` nhằm chặn response/refresh dở dang ghi đè lại token:
        set((state) => ({
          accessToken: null, // Xóa `accessToken` khỏi bộ nhớ và đồng bộ xóa khỏi `localStorage['auth-storage']` thông qua middleware `persist`.
          refreshToken: null, // Xóa `refreshToken` khỏi bộ nhớ và storage để ngăn mọi nỗ lực làm mới token sau khi đã đăng xuất.
          user: null, // Xóa thông tin `user` hiện tại để các route guard (`ProtectedRoute`) nhận diện trạng thái chưa đăng nhập và chuyển về `/login`.
          sessionVersion: state.sessionVersion + 1, // Tăng `sessionVersion` thêm `1` ngay cả khi logout để `refreshAccessToken` hoặc interceptor đang chờ biết phiên đã thay đổi.
        }));
      },

      // Khai báo action `setHasHydrated` cập nhật cờ `hasHydrated` sau khi middleware `persist` đọc xong dữ liệu từ `localStorage`:
      setHasHydrated: (value) => set({ hasHydrated: value }),
    }),
    // Đối tượng cấu hình thứ hai truyền cho middleware `persist` (tên khóa lưu trữ, chọn trường lưu và hook sau khi rehydrate):
    {
      name: 'auth-storage', // Đặt tên khóa trong `window.localStorage` là `'auth-storage'`, nơi Zustand lưu JSON của state đã qua `partialize`.
      // hasHydrated khong duoc luu xuong localStorage — neu khong, lan load sau se doc lai
      // hasHydrated=true tu storage truoc khi rehydrate that su xong, lam mat tac dung cua co.
      // Hàm `partialize` lọc lấy duy nhất 3 trường cần tồn tại qua F5 (`accessToken`, `refreshToken`, `user`), cố ý loại `hasHydrated` và `sessionVersion`:
      partialize: (state) => ({
        accessToken: state.accessToken, // Lưu `accessToken` hiện tại xuống `localStorage` để giữ phiên làm việc khi người dùng tải lại trang.
        refreshToken: state.refreshToken, // Lưu `refreshToken` xuống `localStorage` để có thể tự động xin Access Token mới sau khi F5 nếu Access Token cũ đã hết hạn.
        user: state.user, // Lưu thông tin rút gọn `user` (`id`, `username`, `role`) giúp hiển thị ngay `AppHeader` và kiểm tra quyền route mà không cần gọi lại API login.
      }),
      // Callback `onRehydrateStorage` trả về một listener chạy ngay sau khi Zustand khôi phục xong state từ `localStorage['auth-storage']`:
      onRehydrateStorage: () => (state) => {
        state?.setHasHydrated(true); // Dùng optional chaining `state?.setHasHydrated(true)` để bật cờ `hasHydrated = true` an toàn (ngay cả khi `state` undefined nếu storage lỗi).
      },
    },
  ),
);
```
