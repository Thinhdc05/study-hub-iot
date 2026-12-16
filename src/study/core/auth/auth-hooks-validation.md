# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — Auth Hooks & Validation (`useLogin.ts`, `useRegister.ts`, `registerValidation.ts`, `passwordValidation.ts`)

Bộ 4 file này thuộc `frontend/src/features/auth/`, tách hoàn toàn logic trạng thái form, điều hướng và kiểm tra dữ liệu khỏi JSX của `LoginPage`, `RegisterPage` và `ChangePasswordForm` (theo nguyên tắc Single Responsibility Principle — cho phép viết unit test độc lập không cần mount DOM phức tạp).

---

## 1. `useLogin.ts` — Quản lý form đăng nhập, điều hướng sâu & phân loại lỗi mạng

`useLogin` kết nối `validateLoginForm`, `api.login`, `useAuthStore.setAuth` và `getAuthRequestErrorKind`. Đáng chú ý nhất là quy tắc điều hướng sau đăng nhập (giữ nguyên URL chi tiết thông báo khớp UUID `/notifications/<uuid>`, các trang khác về `/`) và phân loại `AuthRequestError` để `<AuthError />` hiển thị đúng nút *Thử lại* hoặc thông báo lỗi phù hợp.

```ts
// ============================================================================
// CỤM IMPORT: React Hook, React Router, Store xác thực, API đăng nhập & Tiện ích validation/lỗi phục vụ luồng đăng nhập
// ============================================================================
import { useState } from 'react'; // Nhập `useState` của React để quản lý các trạng thái cục bộ của form đăng nhập (`form`, `errors`, `serverError`, `isLoading`).
import { useLocation, useNavigate } from 'react-router-dom'; // Nhập `useLocation` (đọc `state.from` do `ProtectedRoute` truyền sang) và `useNavigate` (điều hướng sau đăng nhập thành công).

import { useAuthStore } from '../../../store/authStore'; // Nhập `useAuthStore` để lấy action `setAuth` ghi `accessToken`, `refreshToken`, `user` và tăng `sessionVersion`.
import { login } from '../api'; // Nhập hàm `login` gọi `POST /api/v1/auth/login` thông qua `axiosClient` (trong đó cũng tự `.trim()` `username` để chống khoảng trắng vô tình).
import type { LoginRequest } from '../types'; // Nhập interface `LoginRequest` (`{ username: string; password: string }`) khớp với DTO đầu vào của Backend Spring Boot.
import { validateLoginForm, type LoginFormErrors } from '../utils/loginValidation'; // Nhập hàm thuần `validateLoginForm` và kiểu `LoginFormErrors` để kiểm tra rỗng trước khi gọi API mạng.
// Khối import các tiện ích phân loại lỗi mạng/HTTP từ `authRequestError.ts` dùng chung cho cả đăng nhập và đăng ký:
import {
  connectionErrorMessage, // Nhập chuỗi thông báo chuẩn hóa bằng tiếng Việt khi trình duyệt mất kết nối tới server hoặc gặp timeout.
  getAuthRequestErrorKind, // Nhập hàm phân loại lỗi Axios thành `'connection'` (lỗi mạng), `'temporary'` (HTTP 5xx) hoặc `'other'` (HTTP 4xx).
  type AuthRequestError, // Nhập kiểu `{ message: string; kind: 'connection' | 'temporary' | 'other' }` truyền xuống component `<AuthError />` để chọn giao diện hiển thị.
} from '../utils/authRequestError'; // Kết thúc khối import các hàm và kiểu tiện ích phân loại lỗi từ module `../utils/authRequestError`.

// ============================================================================
// CUSTOM HOOK: `useLogin` — Đóng gói toàn bộ state, validation, submit API và điều hướng cho màn hình `LoginPage`
// ============================================================================
export function useLogin() {
  const navigate = useNavigate(); // Khởi tạo hàm `navigate` của React Router để chuyển hướng người dùng sau khi đăng nhập thành công.
  const location = useLocation(); // Lấy đối tượng `location` hiện tại để đọc `location.state?.from` xem trước đó người dùng đang cố truy cập đường dẫn nào.
  const { setAuth } = useAuthStore(); // Trích xuất action `setAuth` từ Zustand store để lưu thông tin phiên đăng nhập và kích hoạt dọn cache nếu đổi user.

  const [form, setForm] = useState<LoginRequest>({ username: '', password: '' }); // Khởi tạo state `form` lưu giá trị 2 ô nhập `username` và `password` (ban đầu rỗng để dùng làm controlled input).
  const [errors, setErrors] = useState<LoginFormErrors>({}); // Khởi tạo state `errors` lưu thông báo lỗi validation theo từng trường (`errors.username`, `errors.password`).
  const [serverError, setServerError] = useState<AuthRequestError | null>(null); // Khởi tạo state `serverError` lưu lỗi trả về từ Backend hoặc lỗi mạng để hiển thị banner cảnh báo.
  const [isLoading, setIsLoading] = useState(false); // Khởi tạo cờ `isLoading` khóa nút submit và hiển thị trạng thái đang tải trong lúc chờ API `POST /auth/login`.

  // Hàm `updateField` cập nhật giá trị một trường trong `form` và tự xóa thông báo lỗi cũ của chính trường đó khi người dùng gõ sửa lại:
  const updateField = (field: keyof LoginRequest, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value })); // Cập nhật bất biến state `form` bằng callback `prev => ...`, chỉ thay đổi đúng thuộc tính `[field]` được truyền vào.
    // Kiểm tra nếu trường đang sửa hiện đang hiển thị thông báo lỗi validation ở bên dưới ô nhập liệu:
    if (errors[field]) {
      setErrors((prev) => ({ ...prev, [field]: undefined })); // Xóa lỗi riêng của `[field]` về `undefined` để giao diện phản hồi tức thì, không làm mất lỗi ở các ô khác.
    }
  };

  // Hàm bất đồng bộ `handleSubmit` xử lý sự kiện gửi form đăng nhập từ `LoginPage` (validation client -> gọi API -> lưu store -> điều hướng):
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault(); // Ngăn hành vi submit mặc định của thẻ `<form>` HTML làm tải lại toàn bộ trang web và mất state React.
    setServerError(null); // Xóa thông báo lỗi server của lần đăng nhập trước để người dùng không nhầm lẫn với kết quả lần thử mới.

    const validationErrors = validateLoginForm(form); // Chạy hàm thuần `validateLoginForm(form)` kiểm tra `username` (sau `.trim()`) và `password` có bị bỏ trống hay không.
    // Nếu object `validationErrors` có ít nhất một trường lỗi thì dừng luồng submit ngay tại client, không gửi request thừa:
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors); // Đưa toàn bộ lỗi vừa kiểm tra vào state `errors` để UI tô đỏ và hiện thông báo dưới các ô nhập tương ứng.
      return; // Thoát sớm khỏi hàm `handleSubmit` để tránh gửi request rỗng hoặc không hợp lệ lên Backend.
    }

    setIsLoading(true); // Bật cờ loading trước khi vào khối `try` gọi API mạng để vô hiệu hóa thao tác bấm gửi trùng lặp.
    // Mở khối `try/catch/finally` bao bọc lời gọi `POST /api/v1/auth/login` nhằm đảm bảo bắt mọi lỗi mạng/HTTP và luôn tắt `isLoading` ở cuối:
    try {
      // Gọi API `login(...)` gửi `POST /api/v1/auth/login` với `username` đã `.trim()` và `password` giữ nguyên bản:
      const data = await login({
        username: form.username.trim(), // Cắt khoảng trắng vô tình ở đầu/cuối `username` (Edge Case #7) trước khi gửi payload lên server xác thực.
        password: form.password, // Giữ nguyên `form.password` (tuyệt đối không `.trim()` vì khoảng trắng có thể là một phần hợp lệ của mật khẩu).
      });
      setAuth(data.accessToken, data.refreshToken, data.user); // Lưu cặp token và thông tin rút gọn `user` vào `useAuthStore` + `localStorage`, đồng thời tăng `sessionVersion + 1`.
      const from = location.state?.from; // Đọc đường dẫn nguồn `from` (nếu có) được `ProtectedRoute` lưu lại trước khi chuyển người dùng sang `/login`.
      // Kiểm tra `from` có phải đường dẫn chi tiết một thông báo khớp định dạng UUID `/notifications/<uuid>` hay không:
      const detailPath = typeof from === 'string' && /^\/notifications\/[0-9a-f-]{36}$/i.test(from);
      navigate(detailPath ? from : '/', { replace: true }); // Chỉ giữ deep-link tới trang chi tiết thông báo nếu khớp regex; các trường hợp khác điều hướng về `'/'` với `replace: true` để nút Back không quay lại `/login`.
    } catch (err: unknown) {
      // Ép kiểu `err` về cấu trúc lỗi Axios tối giản có thể có `response.status`, `response.data.message` và `code`:
      const axiosErr = err as {
        response?: { status?: number; data?: { message?: string } }; // Chứa mã trạng thái HTTP (`401`, `500`...) và thông điệp JSON từ `GlobalExceptionHandler` của Backend.
        code?: string; // Chứa mã lỗi tầng mạng của Axios/trình duyệt như `'ERR_NETWORK'`, `'ECONNABORTED'`, `'ETIMEDOUT'`.
      } | null; // Cho phép giá trị `null` trong trường hợp ngoại lệ ném ra không phải object lỗi chuẩn của Axios.

      const kind = getAuthRequestErrorKind(axiosErr); // Phân loại lỗi thành `'connection'` (mất mạng/timeout), `'temporary'` (HTTP 5xx) hoặc `'other'` (sai mật khẩu, tài khoản bị khóa).
      // Cập nhật `serverError` để component `<AuthError />` render banner phù hợp (hiện nút thử lại nếu lỗi kết nối/tạm thời):
      setServerError({
        kind, // Gắn phân loại lỗi vừa tính được để UI quyết định mức độ nghiêm trọng và hành động gợi ý cho người dùng.
        message:
          kind === 'connection' // Nếu là lỗi kết nối mạng thì ưu tiên dùng câu thông báo chuẩn hóa `connectionErrorMessage` để dễ hiểu.
            ? connectionErrorMessage // Dùng thông báo mất kết nối tới máy chủ được định nghĩa tập trung trong `authRequestError.ts` thay cho lỗi kỹ thuật khó hiểu.
            : axiosErr?.response?.data?.message || 'Đăng nhập thất bại. Vui lòng thử lại.', // Ngược lại lấy `message` chi tiết từ Backend (ví dụ sai tên/mật khẩu) hoặc fallback tiếng Việt mặc định.
      });
    // Khối `finally` luôn được thực thi bất kể quá trình đăng nhập thành công hay ném lỗi vào `catch`:
    } finally {
      setIsLoading(false); // Luôn tắt trạng thái `isLoading` trong khối `finally` dù API thành công hay thất bại để form không bị kẹt khóa vĩnh viễn.
    }
  };

  // Trả về các state và handler cần thiết để `LoginPage.tsx` gắn trực tiếp vào các trường input và nút submit:
  return {
    form, // Giá trị hiện tại của các ô nhập liệu (`username`, `password`) dùng cho controlled inputs trên `LoginPage`.
    errors, // Map thông báo lỗi validation theo từng trường để hiển thị chữ đỏ ngay dưới mỗi ô input tương ứng.
    serverError, // Đối tượng lỗi server/mạng (`null` nếu không có lỗi) truyền vào component `<AuthError />` để hiển thị banner cảnh báo.
    isLoading, // Cờ đang gửi request đăng nhập giúp vô hiệu hóa nút bấm và hiển thị trạng thái tải trên `LoginPage`.
    updateField, // Hàm cập nhật giá trị từng ô nhập liệu kèm cơ chế tự xóa lỗi validation cũ của chính ô đó khi gõ lại.
    handleSubmit, // Hàm xử lý submit form gắn trực tiếp vào thuộc tính `onSubmit` của thẻ `<form>` trên trang `LoginPage`.
  };
}
```

---

## 2. `useRegister.ts` — Quản lý form đăng ký & bắt lỗi `409 Conflict` theo từng ô

`useRegister` xử lý luồng tạo tài khoản mới: kiểm tra qua `validateRegisterForm`, chuẩn hóa dữ liệu (`username.trim()`, `email.trim().toLowerCase()`, `fullName.trim() || undefined`), gửi lên `POST /api/v1/auth/register`, không tự động đăng nhập luôn mà bật `isSuccess` + lưu `registeredUser` để `RegisterPage` hiển thị màn hình chúc mừng kèm link chuyển sang `/login`. Đặc biệt, nếu Backend trả HTTP `409`, hook tách lỗi vào đúng ô `errors.username` hoặc `errors.email`.

```ts
// ============================================================================
// CỤM IMPORT: React Hook, API đăng ký, DTO phản hồi & Tiện ích validation/phân loại lỗi cho luồng đăng ký
// ============================================================================
import { useState } from 'react'; // Nhập `useState` để quản lý giá trị 5 trường form, lỗi từng ô, lỗi server, trạng thái loading và kết quả đăng ký thành công.

import { register } from '../api'; // Nhập hàm `register` gọi endpoint `POST /api/v1/auth/register` thông qua `axiosClient` để tạo tài khoản mới.
import type { UserProfileResponse } from '../types'; // Nhập kiểu `UserProfileResponse` (`id`, `username`, `email`, `role`) trả về khi Backend tạo tài khoản thành công (HTTP 201).
// Khối import các hằng số, hàm phân loại và kiểu lỗi mạng/HTTP từ `authRequestError.ts` dùng cho `<AuthError />`:
import {
  connectionErrorMessage, // Nhập chuỗi thông báo chuẩn hóa bằng tiếng Việt khi trình duyệt mất kết nối mạng hoặc hết thời gian chờ tới server.
  getAuthRequestErrorKind, // Nhập hàm phân loại lỗi Axios thành `'connection'`, `'temporary'` (HTTP 5xx) hoặc `'other'` (HTTP 4xx).
  type AuthRequestError, // Nhập kiểu đối tượng lỗi `{ message, kind }` truyền cho component `<AuthError />` trên `RegisterPage`.
} from '../utils/authRequestError'; // Kết thúc khối import các tiện ích xử lý lỗi mạng và lỗi HTTP từ module `../utils/authRequestError`.
// Khối import hàm thuần và các kiểu dữ liệu validation đăng ký từ `registerValidation.ts` để dùng trong `useRegister`:
import {
  validateRegisterForm, // Nhập hàm thuần kiểm tra hợp lệ toàn bộ 5 trường của form đăng ký theo các ràng buộc OpenAPI của Backend.
  type RegisterFormData, // Nhập interface dữ liệu form đăng ký gồm 5 trường (trong đó `confirmPassword` chỉ kiểm tra ở phía client).
  type RegisterFormErrors, // Nhập kiểu map ánh xạ từng trường của `RegisterFormData` sang thông báo lỗi hiển thị dưới ô input.
} from '../utils/registerValidation'; // Kết thúc khối import hàm validation và các kiểu dữ liệu form đăng ký từ `../utils/registerValidation`.

// ============================================================================
// CUSTOM HOOK: `useRegister` — Điều phối logic form đăng ký, chuẩn hóa payload và phân tách lỗi 409 Conflict
// ============================================================================
export function useRegister() {
  // Khởi tạo state `form` với đầy đủ 5 trường chuỗi rỗng (lưu ý `confirmPassword` chỉ dùng xác nhận tại client, không gửi lên API):
  const [form, setForm] = useState<RegisterFormData>({
    username: '', // Khởi tạo tên đăng nhập rỗng (hợp lệ từ 3-50 ký tự, chỉ gồm chữ cái, số, dấu chấm, gạch dưới và gạch ngang).
    email: '', // Khởi tạo địa chỉ email rỗng (sẽ được chuẩn hóa `.trim().toLowerCase()` trước khi gửi lên Backend).
    password: '', // Khởi tạo mật khẩu đăng ký rỗng (yêu cầu độ dài từ 8 đến tối đa 72 ký tự theo giới hạn băm BCrypt).
    confirmPassword: '', // Khởi tạo ô nhập lại mật khẩu rỗng để kiểm tra khớp ở client trước khi gửi tạo tài khoản lên server.
    fullName: '', // Khởi tạo họ và tên tùy chọn rỗng (nếu nhập thì sau khi `.trim()` tối đa 100 ký tự khớp DB).
  });
  const [errors, setErrors] = useState<RegisterFormErrors>({}); // Khởi tạo state `errors` chứa thông báo lỗi chi tiết dưới từng ô nhập liệu (validation hoặc lỗi 409).
  const [serverError, setServerError] = useState<AuthRequestError | null>(null); // Khởi tạo state `serverError` chứa lỗi mạng hoặc lỗi tổng quát từ server (không gắn riêng vào một ô cụ thể).
  const [isLoading, setIsLoading] = useState(false); // Khởi tạo cờ `isLoading` để khóa nút Đăng ký và hiện hiệu ứng đang xử lý trong lúc chờ phản hồi từ server.
  const [isSuccess, setIsSuccess] = useState(false); // Khởi tạo cờ `isSuccess` để `RegisterPage` chuyển từ giao diện form sang màn hình chúc mừng đăng ký thành công.
  const [registeredUser, setRegisteredUser] = useState<UserProfileResponse | null>(null); // Lưu hồ sơ người dùng vừa tạo trả về từ API nhằm hiển thị tên tài khoản trên màn hình thành công.

  // Hàm `updateField` cập nhật giá trị ô nhập, đồng thời dọn cả lỗi riêng của ô đó lẫn banner `serverError` (nếu đang hiện) khi người dùng chỉnh sửa:
  const updateField = (field: keyof RegisterFormData, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value })); // Cập nhật bất biến đúng thuộc tính `[field]` trong state `form` và giữ nguyên giá trị các trường còn lại.
    // Nếu trường người dùng đang sửa có lỗi validation hoặc lỗi trùng lặp 409 cũ thì xóa thông báo lỗi của trường đó:
    if (errors[field]) {
      setErrors((prev) => ({ ...prev, [field]: undefined })); // Xóa riêng lỗi ở `[field]` về `undefined` để thông báo đỏ biến mất ngay khi người dùng gõ sửa lại.
    }
    // Nếu banner lỗi chung `serverError` đang hiển thị từ lần submit trước thì xóa đi để giao diện sạch sẽ khi người dùng thử sửa thông tin:
    if (serverError) {
      setServerError(null); // Đặt `serverError` về `null` để ẩn banner lỗi chung, tránh gây nhiễu cho người dùng khi đang nhập lại dữ liệu mới.
    }
  };

  // Hàm bất đồng bộ `handleSubmit` kiểm tra dữ liệu, chuẩn hóa payload và gọi API đăng ký tài khoản:
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault(); // Chặn hành vi submit mặc định của thẻ `<form>` HTML nhằm tránh trình duyệt reload trang và làm mất state React.
    setServerError(null); // Xóa banner lỗi server cũ trước khi bắt đầu lượt kiểm tra hợp lệ và gửi request đăng ký mới.

    const validationErrors = validateRegisterForm(form); // Gọi hàm thuần `validateRegisterForm(form)` kiểm tra toàn bộ quy tắc của cả 5 trường ngay tại client.
    // Nếu phát hiện bất kỳ lỗi validation nào ở client thì dừng lại và hiển thị ngay lên từng ô nhập:
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors); // Gán toàn bộ map lỗi vừa kiểm tra vào state `errors` để giao diện báo lỗi chi tiết dưới từng ô nhập.
      return; // Thoát sớm khỏi hàm `handleSubmit` tại đây, tuyệt đối không gửi request chưa hợp lệ lên `POST /api/v1/auth/register`.
    }

    setIsLoading(true); // Bật cờ `isLoading` trước khi vào khối `try` nhằm vô hiệu hóa nút submit trong lúc chờ API mạng.
    // Mở khối `try/catch/finally` thực thi request đăng ký và phân tách các tình huống lỗi mạng hoặc lỗi nghiệp vụ 409:
    try {
      // Gọi API `register(...)` với các trường đã được chuẩn hóa (loại bỏ `confirmPassword` khỏi payload):
      const data = await register({
        username: form.username.trim(), // Cắt khoảng trắng đầu/cuối `username` trước khi gửi lên server để khớp với quy tắc `@Pattern` ở Backend.
        email: form.email.trim().toLowerCase(), // Cắt khoảng trắng và chuyển email về chữ thường để khớp với chuẩn hóa trong `AuthServiceImpl.register`.
        password: form.password, // Giữ nguyên mật khẩu gốc người dùng đã nhập (tuyệt đối không `.trim()` vì khoảng trắng có thể là chủ ý).
        fullName: form.fullName?.trim() || undefined, // Cắt khoảng trắng ở `fullName`; nếu rỗng thì truyền `undefined` để `JSON.stringify` loại bỏ khỏi payload.
      });

      setRegisteredUser(data); // Lưu thông tin tài khoản vừa tạo (`UserProfileResponse`) vào state để hiển thị lời chào trên màn hình thành công.
      setIsSuccess(true); // Bật `isSuccess = true` báo hiệu cho `RegisterPage` chuyển sang view hoàn tất đăng ký và gợi ý chuyển sang `/login`.
    // Bắt mọi lỗi xảy ra trong quá trình gọi `register(...)` để phân loại thành lỗi mạng, lỗi trùng 409 theo ô hoặc lỗi server chung:
    } catch (err: unknown) {
      // Ép kiểu `err` về cấu trúc lỗi Axios tối giản chứa `status`, `data.message`, `data.code` và `code` tầng mạng để đọc an toàn:
      const axiosErr = err as {
        response?: {
          status?: number; // Mã trạng thái HTTP như `400`, `409`, `500` trả về từ Backend Spring Boot qua `axiosClient`.
          // Khai báo kiểu cho phần `data` của `ErrorResponse` JSON từ Backend chứa thông điệp và mã lỗi nghiệp vụ:
          data?: {
            message?: string; // Thông điệp mô tả lỗi từ Backend `ErrorResponse` dùng để hiển thị hoặc dò từ khóa fallback.
            code?: string; // Mã lỗi nghiệp vụ từ `ErrorCode` như `'USERNAME_ALREADY_EXISTS'`, `'EMAIL_ALREADY_EXISTS'` hoặc `'CONFLICT'`.
          };
        };
        code?: string; // Mã lỗi kết nối tầng Axios/mạng như `'ERR_NETWORK'`, `'ECONNABORTED'` hoặc `'ETIMEDOUT'`.
      } | null; // Cho phép giá trị `null` trong trường hợp ngoại lệ bắt được không phải object lỗi chuẩn của Axios.

      const kind = getAuthRequestErrorKind(axiosErr); // Phân loại lỗi thành `'connection'`, `'temporary'` hoặc `'other'` để `<AuthError />` chọn cách hiển thị phù hợp.
      // Nếu lỗi thuộc nhóm mất kết nối mạng (`'connection'`) thì gán banner lỗi chuẩn hóa và dừng xử lý nhánh HTTP bên dưới:
      if (kind === 'connection') {
        setServerError({ kind, message: connectionErrorMessage }); // Hiển thị thông báo mất kết nối chuẩn hóa kèm nút *Thử lại* thông qua component `<AuthError />`.
        return; // Thoát sớm khỏi khối `catch` (lưu ý khối `finally` bên dưới vẫn luôn tự động chạy để tắt cờ `isLoading`).
      }

      const status = axiosErr?.response?.status; // Đọc mã trạng thái HTTP từ phản hồi của server (nếu response tồn tại).
      const respData = axiosErr?.response?.data; // Đọc phần thân `data` từ JSON lỗi của Backend để lấy `code` và `message`.
      const message = respData?.message || ''; // Lấy chuỗi `message` từ server hoặc mặc định chuỗi rỗng để kiểm tra dự phòng.

      // Xử lý riêng HTTP `409 Conflict` (trùng tên đăng nhập hoặc email đã tồn tại trong cơ sở dữ liệu):
      if (status === 409) {
        // Nếu mã lỗi là `USERNAME_ALREADY_EXISTS` hoặc thông điệp nhắc tới `'Tên đăng nhập'`, gắn lỗi thẳng xuống ô `username`:
        if (respData?.code === 'USERNAME_ALREADY_EXISTS' || message.includes('Tên đăng nhập')) {
          setErrors({ username: 'Tên đăng nhập đã tồn tại trong hệ thống.' }); // Hiển thị lỗi ngay dưới ô `username` để người dùng biết cần đổi tên đăng nhập khác.
        } else if (respData?.code === 'EMAIL_ALREADY_EXISTS' || message.includes('Email')) { // Nếu mã lỗi là `EMAIL_ALREADY_EXISTS` hoặc thông điệp nhắc tới `'Email'`, gắn lỗi xuống ô `email`.
          setErrors({ email: 'Email này đã được sử dụng bởi tài khoản khác.' }); // Hiển thị lỗi ngay dưới ô `email` để người dùng nhập email khác.
        // Nhánh `else` dự phòng khi server trả 409 `CONFLICT` tổng quát (ví dụ race condition từ `saveAndFlush`) không gắn riêng vào username hay email:
        } else {
          // Đẩy thông báo trùng lặp tổng quát lên banner `serverError`:
          setServerError({
            kind, // Giữ phân loại lỗi `'other'` từ `getAuthRequestErrorKind`.
            message: message || 'Thông tin đăng ký đã tồn tại trong hệ thống.', // Dùng `message` từ Backend nếu có, hoặc thông báo trùng lặp chung bằng tiếng Việt.
          });
        }
      // Nhánh `else` xử lý mọi mã lỗi HTTP khác ngoài `409` (ví dụ `400 Bad Request` do validation phía Backend hoặc `500 Internal Server Error`):
      } else {
        setServerError({ kind, message: message || 'Đăng ký thất bại. Vui lòng thử lại sau.' }); // Đưa thông báo lỗi chi tiết từ Backend hoặc thông điệp fallback tiếng Việt ra banner `<AuthError />`.
      }
    // Khối `finally` luôn chạy sau khi `try` hoặc `catch` kết thúc (kể cả khi `catch` gặp `return` ở nhánh `'connection'`):
    } finally {
      setIsLoading(false); // Luôn tắt trạng thái loading dù đăng ký thành công, lỗi validation 409 hay thoát sớm ở nhánh `'connection'`.
    }
  };

  // Trả về đầy đủ state và handler để `RegisterPage.tsx` điều khiển form đăng ký và chuyển sang màn hình chúc mừng:
  return {
    form, // Giá trị 5 trường hiện tại của form đăng ký dùng làm giá trị controlled cho các ô nhập trên `RegisterPage`.
    errors, // Map lỗi theo từng ô nhập liệu (bao gồm cả lỗi validation client lẫn lỗi 409 tách theo ô từ server).
    serverError, // Lỗi chung từ server hoặc lỗi mạng không thuộc riêng ô nào (`null` khi không có lỗi để ẩn banner `<AuthError />`).
    isLoading, // Cờ đang gửi request đăng ký giúp khóa nút bấm và hiển thị trạng thái đang tải trên giao diện.
    isSuccess, // Cờ cho biết đã tạo tài khoản thành công, giúp `RegisterPage` chuyển từ form sang màn hình thông báo.
    registeredUser, // Dữ liệu tài khoản vừa tạo (`UserProfileResponse`) dùng hiển thị lời chào trên màn hình thành công.
    updateField, // Hàm cập nhật ô nhập và xóa cả lỗi của chính ô đó lẫn banner `serverError` ngay khi người dùng gõ sửa.
    handleSubmit, // Hàm xử lý sự kiện gửi form gắn trực tiếp vào thuộc tính `onSubmit` của thẻ `<form>` đăng ký.
  };
}
```

---

## 3. `registerValidation.ts` — Pure Validation Đăng ký (khớp trần 72 byte của BCrypt)

Hàm thuần `validateRegisterForm` kiểm tra đủ 5 trường của form đăng ký, bám sát các ràng buộc `@NotBlank`, `@Size`, `@Pattern`, `@Email` trên `RegisterRequest.java` — bao gồm cả giới hạn tối đa `72` ký tự bảo vệ thuật toán băm BCrypt (BCrypt chuẩn chỉ xử lý tối đa 72 bytes đầu tiên).

```ts
// ============================================================================
// CỤM ĐỊNH NGHĨA KIỂU & REGEX CHUẨN HÓA ĐẦU VÀO ĐĂNG KÝ (`RegisterFormData`, `RegisterFormErrors`)
// ============================================================================
// Khai báo interface `RegisterFormData` mô tả đầy đủ dữ liệu người dùng nhập trên form đăng ký (gồm cả `confirmPassword` ở client):
export interface RegisterFormData {
  username: string; // Tên đăng nhập cần kiểm tra không rỗng, đạt độ dài 3-50 ký tự và chỉ chứa ký tự hợp lệ theo `USERNAME_REGEX`.
  email: string; // Địa chỉ email cần kiểm tra không rỗng, không vượt quá 100 ký tự và đúng định dạng cơ bản theo `EMAIL_REGEX`.
  password: string; // Mật khẩu đăng ký cần đạt độ dài từ tối thiểu 8 đến tối đa 72 ký tự để khớp giới hạn đầu vào của BCrypt.
  confirmPassword: string; // Mật khẩu nhập lại ở client, bắt buộc không rỗng và phải trùng khớp 100% với giá trị của `password`.
  fullName?: string; // Họ và tên tùy chọn (`optional`), nếu người dùng có nhập thì sau khi `.trim()` không được vượt quá 100 ký tự.
}

export type RegisterFormErrors = Partial<Record<keyof RegisterFormData, string>>; // Kiểu ánh xạ tùy chọn từ tên mỗi trường trong `RegisterFormData` sang chuỗi thông báo lỗi tiếng Việt.

const USERNAME_REGEX = /^[A-Za-z0-9._-]+$/; // Biểu thức chính quy khớp 1-1 với `@Pattern(regexp = "^[A-Za-z0-9._-]+$")` ở `RegisterRequest.java` của Backend.
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/; // Biểu thức chính quy kiểm tra cấu trúc email cơ bản (`local@domain.tld`, không chứa khoảng trắng) trước khi gửi lên `@Email`.

/**
 * Pure function validate thông tin đăng ký tài khoản.
 * Độc lập 100% với React DOM, khớp với ràng buộc backend OpenAPI.
 */
// ============================================================================
// HÀM THUẦN: `validateRegisterForm` — Kiểm tra toàn bộ 5 trường đăng ký đồng bộ với ràng buộc OpenAPI / Bean Validation
// ============================================================================
export function validateRegisterForm(form: RegisterFormData): RegisterFormErrors {
  const errors: RegisterFormErrors = {}; // Khởi tạo object `errors` rỗng ban đầu để tích lũy thông báo lỗi cho từng trường không đạt chuẩn.

  // Cụm 1: Kiểm tra `username` sau khi cắt khoảng trắng ở hai đầu bằng `.trim()` để khớp `@NotBlank` và `@Size` ở Backend:
  const trimmedUsername = form.username ? form.username.trim() : ''; // Lấy `form.username` đã `.trim()`, fallback về chuỗi rỗng `''` nếu trường chưa có giá trị.
  if (!trimmedUsername) {
    errors.username = 'Tên đăng nhập không được để trống.'; // Báo lỗi rỗng nếu người dùng không nhập gì hoặc chỉ nhập toàn khoảng trắng (khớp `@NotBlank`).
  // Kiểm tra độ dài `trimmedUsername` phải nằm trong khoảng `3..50` ký tự khớp với `@Size(min = 3, max = 50)` ở Backend và cột `VARCHAR(50)`:
  } else if (trimmedUsername.length < 3 || trimmedUsername.length > 50) {
    errors.username = 'Tên đăng nhập phải từ 3 đến 50 ký tự.'; // Thông báo yêu cầu độ dài tên đăng nhập hợp lệ từ 3 đến 50 ký tự trước khi gọi API.
  // Kiểm tra ký tự hợp lệ của `trimmedUsername` bằng `USERNAME_REGEX` sau khi đã đạt yêu cầu không rỗng và độ dài:
  } else if (!USERNAME_REGEX.test(trimmedUsername)) {
    errors.username = 'Tên đăng nhập chỉ được chứa chữ cái, số, dấu chấm, gạch dưới và gạch ngang.'; // Chặn ký tự đặc biệt hoặc tiếng Việt có dấu không khớp `USERNAME_REGEX`.
  }

  // Cụm 2: Kiểm tra `email` sau khi cắt khoảng trắng ở hai đầu bằng `.trim()` để tránh tính khoảng trắng thừa vào độ dài:
  const trimmedEmail = form.email ? form.email.trim() : ''; // Chuẩn hóa `trimmedEmail` bằng `.trim()` tương tự `username`, fallback về `''` nếu đầu vào rỗng.
  if (!trimmedEmail) {
    errors.email = 'Email không được để trống.'; // Báo lỗi rỗng nếu người dùng bỏ trống trường email hoặc chỉ gõ toàn dấu cách (khớp `@NotBlank`).
  // Kiểm tra độ dài tối đa 100 ký tự của `trimmedEmail` khớp với `@Size(max = 100)` và cột `users.email VARCHAR(100)` trong DB:
  } else if (trimmedEmail.length > 100) {
    errors.email = 'Email không được vượt quá 100 ký tự.'; // Thông báo vượt quá trần 100 ký tự cho phép của trường email trong cơ sở dữ liệu.
  // Kiểm tra định dạng email cơ bản bằng `EMAIL_REGEX` (`local@domain.tld`, không chứa khoảng trắng):
  } else if (!EMAIL_REGEX.test(trimmedEmail)) {
    errors.email = 'Định dạng email không hợp lệ.'; // Báo lỗi khi email thiếu `@`, thiếu tên miền hoặc chứa khoảng trắng bên trong chuỗi.
  }

  // Cụm 3: Kiểm tra `password` (kiểm tra rỗng qua `.trim()`, nhưng kiểm tra độ dài `8..72` trên chuỗi gốc để tôn trọng khoảng trắng và giới hạn BCrypt 72-byte):
  if (!form.password || !form.password.trim()) {
    errors.password = 'Mật khẩu không được để trống.'; // Chặn mật khẩu rỗng hoặc chỉ gồm toàn khoảng trắng (khớp với `@NotBlank` trên `RegisterRequest`).
  } else if (form.password.length < 8) {
    errors.password = 'Mật khẩu phải có tối thiểu 8 ký tự.'; // Đảm bảo độ dài tối thiểu 8 ký tự nhằm đáp ứng chính sách an toàn cơ bản của tài khoản.
  // Kiểm tra trần tối đa 72 ký tự khớp `@Size(max = 72)` ở `RegisterRequest.java` nhằm ngăn hiện tượng BCrypt âm thầm cắt cụt mật khẩu vượt 72 byte:
  } else if (form.password.length > 72) {
    errors.password = 'Mật khẩu không được vượt quá 72 ký tự.'; // Thông báo độ dài mật khẩu vượt ngưỡng tối đa 72 ký tự mà thuật toán BCrypt hỗ trợ.
  }

  // Cụm 4: Kiểm tra `confirmPassword` phải được nhập đầy đủ và trùng khớp tuyệt đối với `form.password`:
  if (!form.confirmPassword || !form.confirmPassword.trim()) {
    errors.confirmPassword = 'Vui lòng xác nhận lại mật khẩu.'; // Yêu cầu người dùng nhập lại mật khẩu xác nhận, không được bỏ trống hoặc chỉ gõ dấu cách.
  } else if (form.password && form.confirmPassword !== form.password) {
    errors.confirmPassword = 'Mật khẩu xác nhận không khớp.'; // So sánh chính xác `!==` với `form.password` (khi `form.password` có giá trị) để phát hiện gõ sai mật khẩu xác nhận.
  }

  // Cụm 5: Kiểm tra `fullName` là trường tùy chọn nên chỉ kiểm tra trần độ dài tối đa khi người dùng có nhập dữ liệu:
  if (form.fullName && form.fullName.trim().length > 100) {
    errors.fullName = 'Họ và tên không được vượt quá 100 ký tự.'; // Giới hạn 100 ký tự sau `.trim()` khớp với cột `users.full_name VARCHAR(100)` và `@Size(max = 100)` ở Backend.
  }

  return errors; // Trả về object `errors`; nếu rỗng `{}` nghĩa là toàn bộ 5 trường đều hợp lệ để `useRegister` gửi request lên server.
}
```

---

## 4. `passwordValidation.ts` — Pure Validation Đổi mật khẩu (và đối chiếu độ lệch với BE)

Hàm thuần `validateChangePassword` được `useChangePassword` gọi trước khi mở `ConfirmDialog`. Cần nắm rõ 2 điểm khác biệt có thật giữa hàm này và Backend (`ChangePasswordRequest.java` / `UserServiceImpl.changePassword`): ở đây **chặn `newPassword === oldPassword`** (Backend không chặn) nhưng **chưa kiểm tra trần tối đa `72` ký tự** cho BCrypt (Backend có `@Size(max = 72)`).

```ts
/**
 * Pure validation logic cho quy trình đổi mật khẩu.
 * Tách biệt hoàn toàn khỏi React component để đạt Single Responsibility Principle (SRP)
 * và cho phép unit test độc lập mà không cần mount DOM.
 */

// ============================================================================
// CỤM ĐỊNH NGHĨA KIỂU KẾT QUẢ: `PasswordValidationResult` cho quy trình đổi mật khẩu ở trang Profile
// ============================================================================
// Khai báo interface `PasswordValidationResult` trả về cả cờ tổng hợp `isValid` lẫn object `errors` chi tiết cho từng ô nhập mật khẩu:
export interface PasswordValidationResult {
  isValid: boolean; // Bằng `true` khi không có bất kỳ lỗi nào trong `errors`, giúp hook `useChangePassword` quyết định có mở hộp thoại xác nhận hay không.
  errors: {
    oldPassword?: string; // Thông báo lỗi hiển thị dưới ô nhập mật khẩu hiện tại khi người dùng bỏ trống hoặc chỉ gõ khoảng trắng.
    newPassword?: string; // Thông báo lỗi dưới ô nhập mật khẩu mới (khi trống, ngắn hơn 8 ký tự hoặc trùng với mật khẩu cũ).
    confirmPassword?: string; // Thông báo lỗi dưới ô xác nhận mật khẩu mới (khi bỏ trống hoặc không khớp với `newPassword`).
  };
}

// ============================================================================
// HÀM THUẦN: `validateChangePassword` — Kiểm tra `oldPassword`, `newPassword` và `confirmPassword` trước khi gọi PUT /users/me/password
// ============================================================================
export function validateChangePassword(
  oldPassword: string, // Giá trị mật khẩu hiện tại người dùng đang sử dụng để Backend đối chiếu với hash BCrypt đang lưu.
  newPassword: string, // Giá trị mật khẩu mới mà người dùng muốn thiết lập thay thế cho mật khẩu hiện tại.
  confirmPassword: string, // Giá trị nhập lại mật khẩu mới ở client để đảm bảo người dùng không gõ sai trước khi xác nhận.
): PasswordValidationResult { // Khai báo kiểu trả về tường minh là `PasswordValidationResult` gồm cờ `isValid` và object `errors`.
  const errors: PasswordValidationResult['errors'] = {}; // Khởi tạo object `errors` dùng chung kiểu `PasswordValidationResult['errors']` để tích lũy lỗi từng ô.

  // Cụm 1: Kiểm tra mật khẩu hiện tại (`oldPassword`) không được bỏ trống hoặc chỉ chứa khoảng trắng:
  if (!oldPassword.trim()) {
    errors.oldPassword = 'Vui lòng nhập mật khẩu hiện tại'; // Gán thông báo lỗi yêu cầu nhập mật khẩu hiện tại khi chuỗi rỗng hoặc toàn khoảng trắng.
  }

  // Cụm 2: Kiểm tra mật khẩu mới (`newPassword`) — lưu ý hàm này chặn trùng `oldPassword` nhưng chưa kiểm tra `length > 72` như `registerValidation.ts`:
  if (!newPassword.trim()) {
    errors.newPassword = 'Vui lòng nhập mật khẩu mới'; // Chặn trường hợp người dùng bỏ trống hoặc chỉ nhập khoảng trắng ở ô mật khẩu mới.
  } else if (newPassword.length < 8) {
    errors.newPassword = 'Mật khẩu mới phải có tối thiểu 8 ký tự'; // Bắt buộc mật khẩu mới có ít nhất 8 ký tự theo chính sách bảo mật tài khoản của hệ thống.
  // Quy tắc bổ sung phía Frontend nhằm nhắc người dùng chọn mật khẩu khác với mật khẩu đang dùng (Backend hiện không chặn điều kiện này):
  } else if (newPassword === oldPassword) {
    errors.newPassword = 'Mật khẩu mới không được trùng với mật khẩu hiện tại'; // Gán thông báo lỗi khi `newPassword` giống hệt `oldPassword` để tránh đổi mật khẩu vô nghĩa.
  }

  // Cụm 3: Kiểm tra mật khẩu xác nhận (`confirmPassword`) không rỗng và phải trùng khớp hoàn toàn với `newPassword`:
  if (!confirmPassword.trim()) {
    errors.confirmPassword = 'Vui lòng xác nhận mật khẩu mới'; // Yêu cầu người dùng nhập lại mật khẩu mới để xác nhận trước khi gửi API `PUT /api/v1/users/me/password`.
  } else if (confirmPassword !== newPassword) {
    errors.confirmPassword = 'Mật khẩu xác nhận không khớp với mật khẩu mới'; // Báo lỗi khi chuỗi xác nhận không khớp với `newPassword` vừa nhập ở trên.
  }

  // Trả về đối tượng `PasswordValidationResult` gồm cờ `isValid` tổng hợp và map `errors` chi tiết cho từng trường:
  return {
    isValid: Object.keys(errors).length === 0, // Tính `isValid = true` chỉ khi `errors` không chứa bất kỳ key lỗi nào sau khi kiểm tra cả 3 ô.
    errors, // Trả kèm object `errors` để hook `useChangePassword` cập nhật UI hiển thị lỗi ngay dưới các ô input tương ứng.
  };
}
```
