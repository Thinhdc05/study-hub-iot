# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `useSpaces.ts`

`useSpaces(activeSystemId)` là Custom Hook quản lý toàn bộ trạng thái và vòng đời dữ liệu cho cột bên phải của màn `/systems` (`F03`): nhận `activeSystemId` từ `useSystems`, tự động tải danh sách Không gian phòng (`spaces`) thuộc hệ thống đang chọn, xử lý tạo/đổi tên phòng (`saveSpace`), xóa phòng kèm cơ chế xử lý xung đột phần cứng `409 Conflict` (`removeSpace`), và điều khiển trạng thái hộp thoại cảnh báo an toàn phần cứng (`HardwareConflictModal`).

## 1. Imports & Khai báo 7 State của Hook

```ts
// ============================================================================
// CỤM IMPORT: React Hooks, Axios Helper, API Client & TypeScript Contracts
// Kết nối trực tiếp tới tầng giao tiếp HTTP (`../api`) và bộ kiểu DTO (`../types`) khớp với Backend B04 (`/api/v1/systems/{systemId}/spaces` và `/api/v1/spaces/{id}`).
// ============================================================================
import { useState, useEffect, useCallback } from 'react'; // Import 3 hooks cốt lõi của React: `useState` giữ danh sách phòng và trạng thái modal xung đột, `useEffect` tự động tải lại phòng mỗi khi `activeSystemId` đổi, và `useCallback` giữ ổn định tham chiếu hàm truyền xuống `SystemsPage`.
import axios from 'axios'; // Import `axios` để dùng type-guard `axios.isAxiosError(err)` bắt chính xác HTTP `409 Conflict` khi Backend chặn xóa phòng đang gắn Gateway/Thiết bị, đồng thời trích xuất `code` và `message` từ body lỗi.
// Nhóm các hàm gọi REST API thuộc phân hệ Space từ file `features/systems/api.ts` (đã qua interceptor JWT của `axiosClient`):
import {
  getSpacesBySystemId, // Hàm gọi `GET /api/v1/systems/{systemId}/spaces` nhận `systemId` và `{ page, size }` để lấy danh sách phòng thuộc một hệ thống cụ thể.
  createSpace, // Hàm gọi `POST /api/v1/systems/{systemId}/spaces` gửi `CreateSpaceRequest` tạo không gian mới gắn vào hệ thống đang chọn.
  updateSpace, // Hàm gọi `PUT /api/v1/spaces/{id}` gửi `UpdateSpaceRequest` đổi tên phòng; ở Backend nếu tên phòng thay đổi sẽ phát `ControllerConfigChangedEvent` đồng bộ xuống Gateway (#78).
  deleteSpace, // Hàm gọi `DELETE /api/v1/spaces/{id}` xóa phòng; Backend sẽ từ chối với `409` nếu phòng vẫn còn `Controller` hoặc `Device` đang hoạt động.
} from '../api'; // Đường dẫn tương đối trỏ tới module API client của feature `systems` để tái sử dụng cấu hình `axiosClient` chung.
// Nhóm các kiểu TypeScript thuần (`import type`, bị loại bỏ khi build JS) mô tả đúng hợp đồng DTO giữa Frontend và Backend B04:
import type {
  SpaceResponse, // Kiểu dữ liệu trả về của một Không gian từ Backend (`id`, `systemId`, `name`, `createdAt`, `controllersCount`, `devicesCount`).
  CreateSpaceRequest, // Kiểu payload đầu vào khi tạo mới Không gian trong `SpaceFormModal` (chứa trường bắt buộc `name`).
  UpdateSpaceRequest, // Kiểu payload đầu vào khi đổi tên Không gian đang có trong `SpaceFormModal` (chứa trường `name`).
} from '../types'; // Đường dẫn tương đối trỏ tới file định nghĩa type của feature `systems`.

// ============================================================================
// CỤM 1: KHAI BÁO HOOK `useSpaces(activeSystemId)` & 7 STATE CỐT LÕI
// Chia làm 2 nhóm state: (1) dữ liệu/tải danh sách phòng cột phải, và (2) điều khiển `HardwareConflictModal` khi xóa phòng bị chặn bởi ràng buộc phần cứng 409.
// ============================================================================
export function useSpaces(activeSystemId: string | null) {
  // Mảng các `SpaceResponse` thuộc hệ thống `activeSystemId` hiện hành; `SystemsPage` lặp qua mảng này để dựng các thẻ `SpaceCard` ở cột bên phải.
  const [spaces, setSpaces] = useState<SpaceResponse[]>([]);
  // Cờ đang tải danh sách phòng; khởi tạo `false` vì ban đầu `activeSystemId` có thể là `null` trước khi `useSystems` chọn được hệ thống đầu tiên.
  const [loading, setLoading] = useState<boolean>(false);
  // Chuỗi thông báo lỗi nếu API tải danh sách phòng thất bại (hoặc `null` khi bình thường), được `SystemsPage` render trên banner lỗi cột phải.
  const [error, setError] = useState<string | null>(null);

  // Trạng thái modal cảnh báo an toàn phần cứng (409 Conflict: SPACE_HAS_CONTROLLERS | SPACE_HAS_DEVICES)
  // Cờ đóng/mở hộp thoại `HardwareConflictModal` trong `SystemsPage` khi Backend từ chối lệnh xóa phòng vì vẫn còn phần cứng liên kết.
  const [conflictModalOpen, setConflictModalOpen] = useState<boolean>(false);
  // Lưu tên của phòng vừa bấm xóa nhưng bị từ chối để hiển thị rõ ngữ cảnh cho người dùng trong nội dung `HardwareConflictModal`.
  const [conflictedSpaceName, setConflictedSpaceName] = useState<string>('');
  // Mã nguyên nhân xung đột phần cứng do Backend trả về (`'SPACE_HAS_CONTROLLERS'` hoặc `'SPACE_HAS_DEVICES'`) để modal hiển thị đúng hướng dẫn tháo gỡ Gateway hay Thiết bị.
  const [conflictReason, setConflictReason] = useState<
    'SPACE_HAS_CONTROLLERS' | 'SPACE_HAS_DEVICES' // Kiểu union giới hạn chặt 2 mã lỗi 409 hợp lệ từ Backend để TypeScript kiểm soát đầy đủ nhánh hiển thị trong `HardwareConflictModal`.
  >('SPACE_HAS_CONTROLLERS'); // Giá trị khởi tạo mặc định trước khi có xung đột thực tế xảy ra.
  // Thông báo chi tiết trích từ `err.response.data.message` của Backend giải thích số lượng hoặc tình trạng phần cứng đang cản trở việc xóa phòng.
  const [conflictMessage, setConflictMessage] = useState<string>('');
```

## 2. Tải danh sách phòng chủ động & tự động (`fetchSpaces`, `useEffect`)

```ts
  // ============================================================================
  // CỤM 2: TẢI DANH SÁCH PHÒNG CHỦ ĐỘNG (`fetchSpaces`) & ĐỒNG BỘ TỰ ĐỘNG (`useEffect`)
  // `fetchSpaces(sysId)` phục vụ nút "Làm mới" (`refetch`) trên `SystemsPage`.
  // `useEffect` tự động kích hoạt mỗi khi `activeSystemId` thay đổi (do người dùng bấm chọn nhà khác ở cột trái, tạo nhà mới hoặc xóa hết nhà).
  // ============================================================================
  const fetchSpaces = useCallback(async (sysId: string) => {
    // Mở khối `try` bao quanh quá trình gửi HTTP request lấy danh sách phòng của hệ thống `sysId`.
    try {
      // Bật cờ `loading` để cột phải của `SystemsPage` hiển thị trạng thái đang tải và xoay icon nút "Làm mới".
      setLoading(true);
      // Xóa thông báo lỗi cũ (nếu có từ lần tải trước) về `null` trước khi gọi lại API.
      setError(null);
      // Gọi `getSpacesBySystemId` gửi `GET /api/v1/systems/{sysId}/spaces` lấy trang 0 với tối đa 50 phòng (đáp ứng dư dả quy mô phòng của một nhà/trang trại).
      const res = await getSpacesBySystemId(sysId, { page: 0, size: 50 });
      // Cập nhật state `spaces` bằng mảng `res.content` từ `PageResponse<SpaceResponse>` để render lại lưới `SpaceCard`.
      setSpaces(res.content);
    // Bắt mọi lỗi phát sinh khi tải danh sách phòng (ví dụ lỗi mạng, 403/404/500 từ Backend).
    } catch (err) {
      // Nếu là `AxiosError` thì ưu tiên lấy thông báo chi tiết từ `err.response?.data?.message` của Backend.
      if (axios.isAxiosError(err)) {
        // Cập nhật `error` bằng message server trả về hoặc câu thông báo tiếng Việt mặc định khi không đọc được payload lỗi.
        setError(
          err.response?.data?.message || 'Không thể tải danh sách không gian' // Ưu tiên lấy `message` từ JSON `ErrorResponse` của Backend; fallback về câu mặc định nếu mất trường `message`.
        );
      // Nhánh `else` cho các lỗi không phải từ Axios (như lỗi mạng cục bộ hoặc ngoại lệ runtime).
      } else {
        // Gán thông báo lỗi kết nối mặc định để `SystemsPage` hiển thị cho người dùng biết cần thử lại.
        setError('Lỗi kết nối khi tải danh sách không gian');
      }
    // Khối `finally` luôn chạy sau `try` hoặc `catch` bất kể kết quả thành công hay thất bại.
    } finally {
      // Tắt cờ `loading` về `false` để kết thúc trạng thái đang tải trên giao diện cột phải.
      setLoading(false);
    }
  }, []); // Dependency array rỗng `[]` đảm bảo `fetchSpaces` giữ nguyên tham chiếu giữa các lần render để truyền an toàn vào `refetch`.

  // Tự động đồng bộ danh sách phòng ở cột phải mỗi khi `activeSystemId` từ `useSystems` thay đổi.
  // Dùng biến cục bộ `isMounted` (closure flag) để chống race condition: nếu user click liên tiếp Nhà A -> Nhà B mà response Nhà A về chậm hơn Nhà B, kết quả Nhà A sẽ bị loại bỏ.
  useEffect(() => {
    // Khởi tạo cờ `isMounted = true` gắn riêng với lần chạy effect của `activeSystemId` hiện tại.
    let isMounted = true;

    // Định nghĩa hàm bất đồng bộ `loadSpacesData` bên trong `useEffect` để gọi API `getSpacesBySystemId(sysId)` theo đúng quy chuẩn React.
    async function loadSpacesData(sysId: string) {
      // Mở khối `try` cho lượt tải danh sách phòng tự động theo `sysId`.
      try {
        // Bật `loading = true` để `SystemsPage` hiển thị hiệu ứng đang tải danh sách phòng thuộc hệ thống mới chọn.
        setLoading(true);
        // Xóa lỗi cũ của hệ thống trước đó để không hiện nhầm banner lỗi khi chuyển sang hệ thống mới.
        setError(null);
        // Gọi API `getSpacesBySystemId` lấy tối đa 50 không gian thuộc `sysId`.
        const res = await getSpacesBySystemId(sysId, { page: 0, size: 50 });
        // Chốt chống race condition: nếu user đã chuyển sang hệ thống khác hoặc component unmount trước khi API trả về (`!isMounted`), thoát ngay không ghi đè `spaces`.
        if (!isMounted) return;
        // Cập nhật `spaces` bằng dữ liệu phòng mới nhất của hệ thống `sysId` đang còn hiệu lực.
        setSpaces(res.content);
      // Bắt lỗi nếu request `getSpacesBySystemId` thất bại.
      } catch (err) {
        // Nếu effect này đã bị thay thế hoặc unmount (`!isMounted`) thì bỏ qua lỗi của request cũ.
        if (!isMounted) return;
        // Kiểm tra `axios.isAxiosError(err)` để trích xuất `message` chuẩn từ `ErrorResponse` của Backend nếu có.
        if (axios.isAxiosError(err)) {
          // Ghi thông báo lỗi từ server (hoặc câu mặc định) vào state `error` để hiển thị trên cột phải của `SystemsPage`.
          setError(
            err.response?.data?.message || 'Không thể tải danh sách không gian' // Lấy chi tiết lỗi từ Backend `ErrorResponse.message` hoặc dùng thông báo tiếng Việt dự phòng.
          );
        // Nhánh `else` xử lý lỗi không thuộc Axios.
        } else {
          // Đặt thông báo lỗi kết nối mặc định vào `error`.
          setError('Lỗi kết nối khi tải danh sách không gian');
        }
      // Khối `finally` luôn chạy khi kết thúc lượt tải tự động.
      } finally {
        // Chỉ tắt `loading` nếu đây vẫn là effect mới nhất còn hiệu lực, tránh việc request cũ kết thúc sớm làm tắt spinner của request mới.
        if (isMounted) {
          // Đặt `loading` về `false` để hiển thị lưới `SpaceCard` hoặc trạng thái rỗng/lỗi.
          setLoading(false);
        }
      }
    }

    // Nếu đang có một `activeSystemId` hợp lệ thì kích hoạt `loadSpacesData(activeSystemId)` tải danh sách phòng từ Backend.
    if (activeSystemId) {
      // Gọi hàm tải phòng cho hệ thống đang chọn.
      loadSpacesData(activeSystemId);
    // Ngược lại, nếu `activeSystemId` là `null` (chưa chọn nhà, mới xóa hết nhà hoặc tìm kiếm không ra nhà nào):
    } else {
      // Tắt cảnh báo ESLint `set-state-in-effect` vì ở đây cần đồng bộ dọn rỗng danh sách `spaces` ngay lập tức khi không còn hệ thống nào được chọn.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSpaces([]);
    }

    // Hàm cleanup của `useEffect`: chạy ngay trước khi `activeSystemId` chuyển sang giá trị mới hoặc khi `SystemsPage` unmount.
    return () => {
      // Đánh dấu closure hiện tại hết hiệu lực để mọi câu lệnh sau `await` trong `loadSpacesData` bị bỏ qua an toàn.
      isMounted = false;
    };
  // Đăng ký dependency `[activeSystemId]`: mỗi lần hệ thống đang chọn đổi ID thì tự động tải lại đúng danh sách phòng của hệ thống đó.
  }, [activeSystemId]);
```

## 3. Lưu Không gian (`saveSpace`)

```ts
  // ============================================================================
  // CỤM 3: HÀM LƯU KHÔNG GIAN `saveSpace(data, editId?)`
  // Dùng chung cho `SpaceFormModal` ở cả 2 chế độ Tạo mới (`POST`) và Đổi tên (`PUT`), tự cập nhật mảng `spaces` cục bộ để UI phản hồi tức thì mà không cần gọi lại API danh sách phòng.
  // Lưu ý: Lỗi nghiệp vụ như `409 SPACE_NAME_ALREADY_EXISTS` sẽ ném thẳng lên `SpaceFormModal.handleSubmit` để hiển thị `serverError` trong form.
  // ============================================================================
  const saveSpace = useCallback(
    // Nhận `data` (chứa `name` đã validate ở `SpaceFormModal`) và `editId` (chỉ có khi đang đổi tên phòng có sẵn).
    async (data: CreateSpaceRequest | UpdateSpaceRequest, editId?: string) => {
      // Kiểm tra chốt an toàn: bắt buộc phải có `activeSystemId` mới biết phòng thuộc hệ thống nào; nếu thiếu thì ném `Error` chặn gọi API sai.
      if (!activeSystemId) {
        // Ném lỗi mô tả rõ nguyên nhân để `SpaceFormModal` bắt ở `catch` và hiển thị lên `serverError`.
        throw new Error('Chưa chọn hệ thống để tạo không gian');
      }

      // Nếu có `editId` -> thực hiện luồng ĐỔI TÊN KHÔNG GIAN (`PUT /api/v1/spaces/{id}`):
      if (editId) {
        // Gọi `updateSpace(editId, data)` lên Backend (Backend sẽ kiểm tra trùng tên và phát `ControllerConfigChangedEvent` nếu tên phòng đổi); chờ nhận `SpaceResponse` mới.
        const updated = await updateSpace(editId, data);
        // Cập nhật lạc quan đúng phần tử có `id === editId` trong state `spaces` mà giữ nguyên các thẻ phòng khác và `controllersCount`/`devicesCount`.
        setSpaces((prev) =>
          // Duyệt mảng `prev`: phòng nào khớp `editId` thì trộn thuộc tính mới từ `updated`; các phòng khác giữ nguyên.
          prev.map((sp) => (sp.id === editId ? { ...sp, ...updated } : sp))
        );
        // Trả về `updated` cho `SpaceFormModal` để đóng modal sau khi lưu thành công.
        return updated;
      // Ngược lại, không có `editId` -> thực hiện luồng TẠO MỚI KHÔNG GIAN (`POST /api/v1/systems/{activeSystemId}/spaces`):
      } else {
        // Gọi `createSpace(activeSystemId, data)` để tạo phòng mới gắn vào hệ thống `activeSystemId` và nhận `SpaceResponse` mới tạo từ Backend.
        const created = await createSpace(activeSystemId, data);
        // Nối phòng vừa tạo (`created`) vào cuối danh sách `spaces` cục bộ; đồng thời `SystemsPage` sẽ gọi `refetchSystems()` để cập nhật số `spacesCount` ở cột trái.
        setSpaces((prev) => [...prev, created]);
        // Trả về `created` cho `SpaceFormModal` hoàn tất luồng tạo phòng.
        return created;
      }
    },
    // Phụ thuộc `[activeSystemId]` để nhánh tạo mới luôn gọi `createSpace` với đúng ID hệ thống đang chọn mới nhất.
    [activeSystemId]
  );
```

## 4. Xóa Không gian & Xử lý xung đột 409 (`removeSpace`, `closeConflictModal`)

```ts
  // ============================================================================
  // CỤM 4: XÓA KHÔNG GIAN (`removeSpace`) & ĐÓNG MODAL XUNG ĐỘT (`closeConflictModal`)
  // Hợp đồng trả về 3 nhánh rõ ràng cho `SystemsPage.handleConfirmDelete`:
  //   1. Trả `true`: Backend trả 204 -> đã lọc bỏ phòng khỏi `spaces`; `SystemsPage` hiện toast thành công và gọi `refetchSystems()` để giảm `spacesCount`.
  //   2. Trả `false`: Backend trả `409 Conflict` (`SPACE_HAS_CONTROLLERS` | `SPACE_HAS_DEVICES`) -> không xóa được, mở `HardwareConflictModal` hướng dẫn gỡ phần cứng và KHÔNG hiện toast lỗi trùng.
  //   3. Ném lỗi (`throw err`): Lỗi ngoài 409 (403, 404, 500, mất mạng) -> `SystemsPage` bắt và hiện `toast.error`.
  // ============================================================================
  const removeSpace = useCallback(
    // Nhận toàn bộ object `space: SpaceResponse` thay vì chỉ `id` để lấy được `space.name` hiển thị trong `HardwareConflictModal` nếu gặp lỗi 409.
    async (space: SpaceResponse): Promise<boolean> => {
      // Mở khối `try` thực thi thao tác xóa phòng và lọc state cục bộ.
      try {
        // Gọi `deleteSpace(space.id)` gửi `DELETE /api/v1/spaces/{id}` xuống Backend kiểm tra ràng buộc và xóa mềm/xóa phòng.
        await deleteSpace(space.id);
        // Nếu Backend xóa thành công (204 No Content), lọc bỏ phần tử có `sp.id === space.id` khỏi state `spaces` ngay lập tức.
        setSpaces((prev) => prev.filter((sp) => sp.id !== space.id));
        // Trả về `true` để `SystemsPage.handleConfirmDelete` biết thao tác xóa thành công và tiếp tục gọi `refetchSystems()`.
        return true;
      // Bắt lỗi trả về từ `deleteSpace` để phân tách riêng trường hợp `409 Conflict` phần cứng với các lỗi hệ thống khác.
      } catch (err) {
        // Kiểm tra xem lỗi có phải `AxiosError` với HTTP status `409` (xung đột phần cứng do phòng còn Gateway hoặc Thiết bị) hay không.
        if (axios.isAxiosError(err) && err.response?.status === 409) {
          // Ép kiểu an toàn payload `err.response?.data` sang object có thể chứa `code` và `message` theo chuẩn `ErrorResponse` của Backend.
          const respData = err.response?.data as
            | { code?: string; message?: string } // Khai báo cấu trúc payload lỗi JSON mà Backend B04 trả về kèm HTTP status `409 Conflict`.
            | undefined; // Dự phòng trường hợp phản hồi 409 không có body JSON (ví dụ bị proxy chặn giữa đường).
          // Phân loại chính xác mã nguyên nhân xung đột: nếu `code === 'SPACE_HAS_DEVICES'` thì gán nhánh thiết bị, ngược lại mặc định vào `'SPACE_HAS_CONTROLLERS'`.
          const code =
            respData?.code === 'SPACE_HAS_DEVICES' // Kiểm tra xem Backend có trả mã lỗi `SPACE_HAS_DEVICES` (phòng còn thiết bị IoT chưa xóa mềm) hay không.
              ? 'SPACE_HAS_DEVICES' // Nhánh thiết bị: `HardwareConflictModal` sẽ hướng dẫn người dùng sang trang Thiết bị (`F04`) để gỡ/xóa thiết bị trước.
              : 'SPACE_HAS_CONTROLLERS'; // Nhánh mặc định: phòng vẫn còn Gateway ESP32 gắn vào (`SPACE_HAS_CONTROLLERS`), modal sẽ hướng dẫn gỡ Gateway trước.
          // Cập nhật `conflictReason` để `HardwareConflictModal` chọn icon, tiêu đề và hướng dẫn xử lý đúng cho Gateway hoặc Thiết bị.
          setConflictReason(code);
          // Lưu thông báo chi tiết từ Backend (`respData?.message`) hoặc chuỗi rỗng nếu thiếu để modal hiển thị cho người dùng đọc.
          setConflictMessage(respData?.message || '');
          // Lưu tên phòng đang xóa (`space.name`) để modal nêu rõ phòng nào đang bị khóa bởi phần cứng.
          setConflictedSpaceName(space.name);
          // Mở `HardwareConflictModal` lên giao diện `SystemsPage`.
          setConflictModalOpen(true);
          // Trả về `false` để `SystemsPage` đóng modal xác nhận xóa nhưng KHÔNG kích hoạt `toast.error` chồng lên `HardwareConflictModal`.
          return false;
        }
        // Với mọi lỗi khác ngoài HTTP 409 (như 403 Forbidden, 404 Not Found, 500 hoặc mất mạng), ném tiếp `err` lên `SystemsPage.handleConfirmDelete` xử lý.
        throw err;
      }
    },
    // Dependency array rỗng `[]` vì hàm chỉ dùng `space` truyền vào, `deleteSpace` từ module ngoài và các state setter ổn định.
    []
  );

  // Đóng `HardwareConflictModal` và dọn sạch dữ liệu xung đột cũ:
  const closeConflictModal = useCallback(() => {
    // Tắt cờ hiển thị `HardwareConflictModal`.
    setConflictModalOpen(false);
    // Xóa tên phòng xung đột cũ về chuỗi rỗng để tránh nhấp nháy nội dung cũ ở lần mở modal sau.
    setConflictedSpaceName('');
    // Xóa thông báo lỗi xung đột cũ về chuỗi rỗng.
    setConflictMessage('');
  }, []); // Dependency array rỗng `[]` vì hàm chỉ gọi 3 state setter ổn định của React để reset UI modal.
```

## 5. Giá trị trả về của Hook (`return`)

```ts
  // ============================================================================
  // CỤM 5: GIÁ TRỊ TRẢ VỀ CỦA HOOK `useSpaces` CHO COMPONENT ĐIỀU PHỐI `SystemsPage`
  // Xuất toàn bộ state danh sách phòng, trạng thái `HardwareConflictModal` và các action CRUD để `SystemsPage` kết nối với `SpaceCard`, `SpaceFormModal` và `HardwareConflictModal`.
  // ============================================================================
  return {
    spaces, // Mảng danh sách không gian thuộc hệ thống đang chọn (`activeSystemId`) để render các thẻ `SpaceCard` ở cột phải.
    loading, // Cờ đang tải danh sách phòng dùng để hiển thị trạng thái loading cột phải và kết hợp disable nút "Làm mới" trên `SystemsPage`.
    error, // Thông báo lỗi tải danh sách phòng (nếu có) hiển thị trên banner lỗi cột phải.
    conflictModalOpen, // Cờ điều khiển đóng/mở `HardwareConflictModal` khi xóa phòng bị Backend chặn bởi HTTP 409.
    conflictedSpaceName, // Tên phòng bị vướng phần cứng truyền vào `HardwareConflictModal` để hiển thị rõ ngữ cảnh.
    conflictReason, // Lý do xung đột (`'SPACE_HAS_CONTROLLERS'` hoặc `'SPACE_HAS_DEVICES'`) giúp modal chỉ dẫn đúng trang gỡ Gateway hoặc Thiết bị.
    conflictMessage, // Thông báo chi tiết từ Backend giải thích cụ thể nguyên nhân không thể xóa phòng.
    saveSpace, // Hàm callback tạo mới hoặc đổi tên phòng truyền vào `onSave` của `SpaceFormModal`.
    removeSpace, // Hàm callback xóa phòng trả về `Promise<boolean>` truyền vào `handleConfirmDelete` của `SystemsPage`.
    closeConflictModal, // Hàm callback đóng và reset trạng thái `HardwareConflictModal`.
    // Hàm `refetch` cho phép `SystemsPage` tải lại danh sách phòng khi bấm nút "Làm mới"; dùng toán tử `&&` để chỉ gọi `fetchSpaces` khi `activeSystemId` khác `null`.
    refetch: () => activeSystemId && fetchSpaces(activeSystemId),
  };
}
```
