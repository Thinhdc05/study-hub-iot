# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `useSystems.ts`

`useSystems` là Custom Hook quản lý toàn bộ trạng thái và vòng đời dữ liệu cho cột bên trái của màn `/systems` (`F03`): danh sách Hệ thống (`systems`), hệ thống đang chọn (`activeSystemId` và đối tượng dẫn xuất `activeSystem`), tìm kiếm theo tên, phân trang, cũng như các thao tác CRUD (`saveSystem`, `removeSystem`). Hook này đóng vai trò cầu nối giữa tầng API Client (`frontend/src/features/systems/api.ts`) với `SystemsPage.tsx`, đồng thời cung cấp `activeSystemId` làm đầu vào kích hoạt `useSpaces(activeSystemId)` ở cột bên phải.

## 1. Imports & Khai báo 8 State của Hook

```ts
// ============================================================================
// CỤM IMPORT: React Hooks, Axios Helper, API Client & TypeScript Contracts
// Kết nối trực tiếp tới tầng giao tiếp HTTP (`../api`) và bộ kiểu DTO (`../types`) khớp với Backend B04 (`/api/v1/systems`).
// ============================================================================
import { useState, useEffect, useCallback, useMemo } from 'react'; // Import 4 hooks cốt lõi của React: `useState` giữ trạng thái UI, `useEffect` đồng bộ API khi đổi trang/từ khóa, `useCallback` ổn định tham chiếu hàm truyền xuống `SystemsPage` và `useMemo` suy xuất `activeSystem` không dư thừa state.
import axios from 'axios'; // Import thư viện `axios` để tận dụng type-guard `axios.isAxiosError(err)` nhằm kiểm tra an toàn xem lỗi bắt được từ `try/catch` có phải lỗi HTTP từ Backend (chứa `err.response?.data?.message`) hay lỗi runtime/mạng thuần túy.
// Nhóm các hàm gọi REST API của phân hệ System từ `features/systems/api.ts` (đã tích hợp interceptor JWT và bóc `ApiResponse`):
import {
  getSystems, // Hàm gọi `GET /api/v1/systems` nhận `{ page, size, q }` và trả về `PageResponse<SystemResponse>` đã bóc lớp bọc `ApiResponse`.
  createSystem, // Hàm gọi `POST /api/v1/systems` gửi `CreateSystemRequest` lên Backend để tạo nhà/trang trại mới (tự sinh hoặc kiểm tra `rescuePin`).
  updateSystem, // Hàm gọi `PUT /api/v1/systems/{id}` gửi `UpdateSystemRequest` để cập nhật tên, mô tả, giá điện hoặc đổi `rescuePin` (kích hoạt đồng bộ Gateway ở Backend).
  deleteSystem, // Hàm gọi `DELETE /api/v1/systems/{id}` để xóa hệ thống; Backend sẽ kiểm tra ràng buộc phần cứng trước khi xóa và có thể trả `409 Conflict`.
} from '../api'; // Đường dẫn tương đối trỏ tới module API client của feature `systems`.
// Nhóm các kiểu TypeScript thuần (`import type`, bị xóa khi biên dịch sang JS) khớp 1-1 với DTO Backend B04:
import type {
  SystemResponse, // Kiểu dữ liệu trả về của một Hệ thống từ Backend (`id`, `ownerId`, `name`, `description`, `spacesCount`, `electricityPricePerKwh`, `rescuePin`, `createdAt`).
  CreateSystemRequest, // Kiểu payload đầu vào khi tạo mới Hệ thống trong `SystemFormModal` (`name` bắt buộc, các trường còn lại tùy chọn).
  UpdateSystemRequest, // Kiểu payload đầu vào khi chỉnh sửa Hệ thống đang có trong `SystemFormModal` (dùng chung giao diện form nhưng gọi `PUT`).
} from '../types'; // Đường dẫn tương đối trỏ tới file định nghĩa type của feature `systems`.

// ============================================================================
// CỤM 1: KHAI BÁO HOOK `useSystems()` & 8 STATE CỐT LÕI
// Toàn bộ trạng thái cột trái của `SystemsPage` được tập trung trong hook này để tách biệt hoàn toàn logic gọi API khỏi tầng JSX trình bày.
// ============================================================================
export function useSystems() {
  // Mảng các `SystemResponse` thuộc trang hiện tại do Backend trả về; `SystemsPage` lặp qua mảng này để dựng từng thẻ `SystemCard` ở cột trái.
  const [systems, setSystems] = useState<SystemResponse[]>([]);
  // ID của hệ thống đang được chọn (kiểu `string | null`); khởi tạo `null` khi chưa tải xong hoặc user chưa có nhà nào, và được truyền thẳng sang `useSpaces(activeSystemId)`.
  const [activeSystemId, setActiveSystemId] = useState<string | null>(null);
  // Cờ trạng thái đang tải danh sách hệ thống; khởi tạo `true` vì ngay khi `SystemsPage` mount lần đầu thì `useEffect` sẽ tự động bắn request `GET /api/v1/systems`.
  const [loading, setLoading] = useState<boolean>(true);
  // Chuỗi lưu thông báo lỗi khi tải danh sách thất bại (hoặc `null` khi bình thường), được `SystemsPage` dùng để hiển thị banner cảnh báo lỗi và nút thử lại.
  const [error, setError] = useState<string | null>(null);
  // Từ khóa tìm kiếm theo tên hệ thống đang áp dụng; mỗi lần đổi qua `searchSystems` sẽ kích hoạt `useEffect` gọi lại API kèm query param `?q=...`.
  const [searchQuery, setSearchQuery] = useState<string>('');
  // Chỉ số trang hiện tại theo quy ước đánh số từ `0` của Spring Data `Pageable` (khi render lên UI `SystemsPage`, giá trị hiển thị cho người dùng sẽ cộng thêm `1`).
  const [page, setPage] = useState<number>(0);
  // Tổng số trang hiện có từ `PageResponse.totalPages`; khởi tạo `1` để bộ điều khiển phân trang không bị chia cho 0 hoặc hiển thị `1 / 0` khi dữ liệu rỗng.
  const [totalPages, setTotalPages] = useState<number>(1);
  // Tổng số hệ thống khớp với từ khóa tìm kiếm trên tất cả các trang (`PageResponse.totalElements`), được `SystemsPage` hiển thị trên Bento Card "Tổng Hệ thống".
  const [totalElements, setTotalElements] = useState<number>(0);
```

## 2. Tải danh sách chủ động (`fetchSystems`)

```ts
  // ============================================================================
  // CỤM 2: HÀM TẢI DANH SÁCH CHỦ ĐỘNG `fetchSystems(currentPage = 0, query = '')`
  // Được gọi trực tiếp sau các thao tác làm thay đổi tổng số lượng hoặc thứ tự trang (`createSystem`, `deleteSystem`), và được xuất ra dưới tên `refetch` để `SystemsPage` gọi lại khi người dùng bấm nút "Làm mới" hoặc sau khi thêm/xóa Space (cần cập nhật `spacesCount`).
  // Bọc trong `useCallback(..., [])` để giữ tham chiếu hàm bất biến qua các lần re-render vì bên trong chỉ dùng các hàm `setState` ổn định của React.
  // ============================================================================
  const fetchSystems = useCallback(
    // Khai báo hàm bất đồng bộ nhận tham số mặc định `currentPage = 0` và `query = ''` để có thể gọi không tham số khi muốn nạp lại trang đầu mặc định.
    async (currentPage = 0, query = '') => {
      // Mở khối `try` bao trọn quá trình chuẩn bị state, gọi API `getSystems` và cập nhật danh sách để bắt mọi lỗi mạng hoặc HTTP status 4xx/5xx.
      try {
        // Bật cờ `loading` lên `true` ngay trước khi gửi HTTP request để `SystemsPage` hiển thị spinner tải lại và khóa nút "Làm mới" tránh bấm trùng.
        setLoading(true);
        // Xóa thông báo lỗi của lần gọi trước (nếu có) về `null` để giao diện không còn giữ banner lỗi cũ trong lúc đang thử tải lại.
        setError(null);
        // Gọi hàm `getSystems` từ `../api` gửi `GET /api/v1/systems` kèm `page`, `size` và `q`; `await` tạm dừng hàm cho tới khi Promise trả về `PageResponse<SystemResponse>`.
        const res = await getSystems({
          page: currentPage, // Truyền chỉ số trang cần lấy (bắt đầu từ 0) để Backend tạo `PageRequest` tương ứng.
          size: 10, // Cố định kích thước mỗi trang là 10 hệ thống để phù hợp mật độ hiển thị cột trái trên màn `SystemsPage`.
          q: query.trim() || undefined, // Cắt khoảng trắng thừa hai đầu của `query`; nếu rỗng thì gán `undefined` để Axios bỏ hẳn tham số `q` khỏi query string URL thay vì gửi `?q=`.
        });

        // Cập nhật state `systems` bằng mảng `res.content` do Backend trả về cho trang hiện tại để kích hoạt render lại danh sách `SystemCard`.
        setSystems(res.content);
        // Lưu tổng số trang từ `res.totalPages`; dùng toán tử `|| 1` phòng trường hợp danh sách rỗng khiến Spring Data trả `totalPages = 0`.
        setTotalPages(res.totalPages || 1);
        // Lưu tổng số hệ thống khớp bộ lọc từ `res.totalElements`; dùng `|| 0` để luôn đảm bảo giá trị số an toàn khi hiển thị trên Bento Stats Card.
        setTotalElements(res.totalElements || 0);
        // Đồng bộ lại state `page` theo `res.page` thực tế từ server trả về (hữu ích khi gọi `fetchSystems(0, ...)` lúc tạo mới để state `page` khớp trang 0).
        setPage(res.page);

        // Tự động chọn hệ thống đầu tiên nếu chưa chọn hoặc id không còn tồn tại
        if (res.content.length > 0) {
          // Dùng callback form `(prevId) => ...` của `setActiveSystemId` để đọc được `activeSystemId` mới nhất tại thời điểm hoàn tất API mà không cần đưa `activeSystemId` vào dependency array của `useCallback`.
          setActiveSystemId((prevId) => {
            // Kiểm tra xem hệ thống đang chọn trước đó (`prevId`) có còn nằm trong trang kết quả mới (`res.content`) hay không bằng `.some(...)`.
            const stillExists = res.content.some((s) => s.id === prevId);
            // Nếu `prevId` vẫn còn tồn tại thì giữ nguyên để không làm người dùng mất ngữ cảnh phòng đang xem; ngược lại fallback về `res.content[0].id` (hệ thống đầu tiên).
            return stillExists ? prevId : res.content[0].id;
          });
        // Nhánh `else` chạy khi trang kết quả trả về rỗng (`res.content.length === 0`, do chưa có hệ thống nào hoặc tìm kiếm không khớp):
        } else {
          // Đặt `activeSystemId` về `null` để `useSpaces(null)` tự động dọn sạch danh sách phòng ở cột bên phải của `SystemsPage`.
          setActiveSystemId(null);
        }
      // Bắt mọi ngoại lệ phát sinh trong khối `try` (lỗi HTTP 4xx/5xx từ Backend hoặc lỗi mất kết nối mạng).
      } catch (err) {
        // Kiểm tra xem `err` có phải `AxiosError` chuẩn hay không để ưu tiên trích xuất thông điệp nghiệp vụ từ JSON `ErrorResponse` của Backend.
        if (axios.isAxiosError(err)) {
          // Lấy `err.response?.data?.message` nếu server có trả về body lỗi tiếng Việt/chi tiết; nếu không có thì dùng câu thông báo fallback thân thiện.
          setError(
            err.response?.data?.message || 'Không thể tải danh sách hệ thống' // Ưu tiên hiển thị thông báo lỗi cụ thể từ `ErrorResponse` của Backend trước khi fallback về câu chung.
          );
        // Nhánh `else` xử lý trường hợp lỗi không phải từ Axios (ví dụ lỗi mạng cấp thấp hoặc lỗi JS không mong muốn).
        } else {
          // Gán thông báo lỗi kết nối mặc định để `SystemsPage` hiển thị cho người dùng biết thao tác tải lại đã thất bại.
          setError('Lỗi kết nối khi tải danh sách hệ thống');
        }
      // Khối `finally` luôn luôn thực thi sau `try` hoặc `catch` dù request thành công hay thất bại.
      } finally {
        // Tắt cờ `loading` về `false` để ẩn spinner tải và mở khóa các nút thao tác trên `SystemsPage`.
        setLoading(false);
      }
    },
    // Dependency array rỗng `[]` đảm bảo hàm `fetchSystems` chỉ được tạo một lần duy nhất trong suốt vòng đời component dùng hook.
    []
  );
```

## 3. Đồng bộ tự động & Chống Race Condition (`useEffect`)

```ts
  // ============================================================================
  // CỤM 3: `useEffect` TỰ ĐỘNG TẢI DANH SÁCH KHI MOUNT HOẶC KHI `[page, searchQuery]` THAY ĐỔI
  // Tách riêng hàm `loadData()` bên trong `useEffect` kết hợp cờ cục bộ `isMounted` (closure flag) nhằm loại bỏ race condition: nếu người dùng bấm đổi trang hoặc gõ tìm kiếm liên tiếp, kết quả của request cũ trả về muộn sẽ bị hủy bỏ và không thể ghi đè lên state của request mới nhất.
  // ============================================================================
  useEffect(() => {
    // Khai báo biến cờ `isMounted` riêng cho lần chạy effect này; hàm cleanup bên dưới sẽ đổi biến này thành `false` khi unmount hoặc trước khi effect chạy lại.
    let isMounted = true;

    // Định nghĩa hàm `async` cục bộ `loadData` bên trong `useEffect` vì React không cho phép truyền trực tiếp `async () => ...` làm callback của `useEffect`.
    async function loadData() {
      // Mở khối `try` bao quanh luồng gọi API tự động mỗi khi `page` hoặc `searchQuery` thay đổi.
      try {
        // Bật `loading = true` để `SystemsPage` hiện trạng thái đang tải cho danh sách cột trái.
        setLoading(true);
        // Đặt `error = null` để dọn sạch lỗi cũ trước khi bắt đầu lượt truy vấn mới theo `page` và `searchQuery`.
        setError(null);
        // Gửi request `GET /api/v1/systems` với `page`, `size: 10` và `q` lấy trực tiếp từ state hiện hành của closure `useEffect`.
        const res = await getSystems({
          page, // Truyền chỉ số trang hiện tại từ state `page` (thay đổi khi người dùng bấm nút phân trang qua `changePage`).
          size: 10, // Giữ đồng nhất kích thước trang 10 phần tử giống hàm `fetchSystems`.
          q: searchQuery.trim() || undefined, // Cắt khoảng trắng từ khóa tìm kiếm; gửi `undefined` nếu rỗng để API trả toàn bộ hệ thống của chủ sở hữu.
        });

        // Kiểm tra chốt an toàn chống race condition/memory leak: nếu component đã unmount hoặc effect mới hơn đã được kích hoạt (`isMounted === false`) thì thoát ngay không cập nhật state.
        if (!isMounted) return;
        // Cập nhật mảng `systems` bằng danh sách mới nhận được từ Backend cho trang và từ khóa hiện tại.
        setSystems(res.content);
        // Cập nhật `totalPages` (tối thiểu là `1` nếu server trả `0`) để UI phân trang của `SystemsPage` tính đúng nút "Trang sau".
        setTotalPages(res.totalPages || 1);
        // Cập nhật `totalElements` để đồng bộ lại tổng số hệ thống hiển thị trên Bento Card thống kê.
        setTotalElements(res.totalElements || 0);

        // Nếu trang mới tải có ít nhất 1 hệ thống thì kiểm tra xem có cần giữ hay chuyển `activeSystemId` sang nhà đầu tiên.
        if (res.content.length > 0) {
          // Dùng callback form `(prevId) => ...` để so sánh an toàn với `activeSystemId` hiện tại mà không gây phụ thuộc vòng cho `useEffect`.
          setActiveSystemId((prevId) => {
            // Kiểm tra xem ID hệ thống đang chọn trước đó có còn xuất hiện trong trang dữ liệu mới (`res.content`) hay không.
            const stillExists = res.content.some((s) => s.id === prevId);
            // Giữ nguyên `prevId` nếu còn trong danh sách; nếu không (ví dụ chuyển sang trang 2 hoặc lọc từ khóa mới) thì chọn tự động phần tử đầu tiên `res.content[0].id`.
            return stillExists ? prevId : res.content[0].id;
          });
        // Nhánh `else` khi trang kết quả rỗng (ví dụ tìm kiếm không ra hệ thống nào khớp từ khóa `searchQuery`):
        } else {
          // Đặt `activeSystemId` về `null` để cột phải hiển thị trạng thái rỗng tương ứng thay vì giữ lại phòng của nhà cũ.
          setActiveSystemId(null);
        }
      // Bắt lỗi nếu API `getSystems` ném exception trong lúc đồng bộ tự động.
      } catch (err) {
        // Nếu effect này đã hết hiệu lực (`!isMounted`) thì bỏ qua luôn lỗi của request cũ để không hiển thị thông báo lỗi sai thời điểm.
        if (!isMounted) return;
        // Kiểm tra `axios.isAxiosError(err)` để lấy thông báo lỗi chi tiết từ `response.data.message` của Backend nếu có.
        if (axios.isAxiosError(err)) {
          // Cập nhật state `error` bằng thông điệp từ server hoặc câu mặc định khi không đọc được message.
          setError(
            err.response?.data?.message || 'Không thể tải danh sách hệ thống' // Trích xuất trường `message` từ body JSON lỗi của Backend để báo đúng nguyên nhân cho người dùng.
          );
        // Nhánh `else` cho các lỗi không thuộc `AxiosError` (như đứt kết nối hoàn toàn).
        } else {
          // Gán thông điệp lỗi kết nối để `SystemsPage` hiển thị banner lỗi và nút thử lại.
          setError('Lỗi kết nối khi tải danh sách hệ thống');
        }
      // Khối `finally` chạy sau khi `try` hoặc `catch` kết thúc.
      } finally {
        // Chỉ tắt spinner `loading` nếu `isMounted` vẫn còn là `true`, tránh việc một request cũ kết thúc sớm làm tắt `loading` của một request mới đang chạy.
        if (isMounted) {
          // Đặt `loading` về `false` để `SystemsPage` ngừng hiệu ứng loading và hiển thị dữ liệu hoặc thông báo lỗi.
          setLoading(false);
        }
      }
    }

    // Kích hoạt thực thi hàm bất đồng bộ `loadData()` ngay trong lượt chạy effect hiện tại.
    loadData();

    // Trả về hàm cleanup của `useEffect`: React tự động gọi hàm này trước khi chạy effect tiếp theo (khi `page`/`searchQuery` đổi) hoặc khi component unmount.
    return () => {
      // Đánh dấu lượt chạy effect này đã hết hiệu lực để mọi câu lệnh sau `await` trong `loadData` tự bỏ qua.
      isMounted = false;
    };
  // Đăng ký 2 dependency `[page, searchQuery]`: cứ mỗi lần đổi trang hoặc đổi từ khóa tìm kiếm thì tự động tải lại danh sách từ Backend.
  }, [page, searchQuery]);
```

## 4. Các Handler tương tác & CRUD (`selectSystem`, `searchSystems`, `changePage`, `saveSystem`, `removeSystem`)

```ts
  // ============================================================================
  // CỤM 4: CÁC HANDLER TƯƠNG TÁC GIAO DIỆN & THAO TÁC CRUD
  // Mỗi handler đều được bọc `useCallback` để giữ ổn định tham chiếu hàm khi truyền xuống `SystemsPage`, `SystemCard` và `SystemFormModal`.
  // ============================================================================

  // Handler chọn một hệ thống khi người dùng click vào thẻ `SystemCard` ở cột trái; cập nhật `activeSystemId` sẽ lập tức kích hoạt `useEffect` bên trong `useSpaces(activeSystemId)` để tải danh sách phòng của nhà đó.
  const selectSystem = useCallback((id: string) => {
    // Lưu `id` của hệ thống vừa bấm vào state `activeSystemId` để làm nổi bật thẻ đang chọn và đồng bộ cột bên phải.
    setActiveSystemId(id);
  }, []); // Dependency array rỗng `[]` vì `setActiveSystemId` là state setter bất biến của React.

  // Handler xử lý khi người dùng nhập/thay đổi từ khóa tìm kiếm trên ô Search của `SystemsPage`.
  const searchSystems = useCallback((q: string) => {
    // Cập nhật `searchQuery` bằng chuỗi `q` mới để `useEffect` chạy lại với tham số tìm kiếm mới.
    setSearchQuery(q);
    // Luôn đặt lại `page` về `0` khi đổi từ khóa tìm kiếm để tránh tình trạng đang đứng ở trang 2 nhưng kết quả lọc mới chỉ có 1 trang dẫn tới màn hình trống.
    setPage(0);
  }, []); // Dependency array rỗng `[]` giúp giữ tham chiếu `searchSystems` ổn định khi truyền vào `onChange` của ô tìm kiếm.

  // Handler chuyển trang khi người dùng bấm nút "Trang trước" hoặc "Trang sau" trên thanh phân trang của `SystemsPage`.
  const changePage = useCallback((newPage: number) => {
    // Cập nhật state `page` sang `newPage`; sự thay đổi này sẽ kích hoạt `useEffect([page, searchQuery])` tự động gọi API lấy dữ liệu trang mới.
    setPage(newPage);
  }, []); // Dependency array rỗng `[]` vì hàm chỉ gọi setter `setPage` ổn định.

  // Handler lưu hệ thống dùng chung cho `SystemFormModal` ở cả hai chế độ Tạo mới (`POST`) và Chỉnh sửa (`PUT`).
  // Lưu ý: Hàm này không bắt `try/catch` mà để lỗi (như `409 SYSTEM_NAME_ALREADY_EXISTS` hoặc `400 RESCUE_PIN_INVALID`) ném thẳng về `SystemFormModal.handleSubmit` hiển thị `serverError` ngay trong modal.
  const saveSystem = useCallback(
    // Nhận `data` (chứa `name`, `description`, `electricityPricePerKwh`, tùy chọn `rescuePin`) và `editId` (chỉ có khi đang ở chế độ chỉnh sửa).
    async (data: CreateSystemRequest | UpdateSystemRequest, editId?: string) => {
      // Nếu có `editId` -> thực hiện luồng CẬP NHẬT hệ thống đã tồn tại (`PUT /api/v1/systems/{id}`):
      if (editId) {
        // Gọi API `updateSystem(editId, data)` và chờ Backend trả về `SystemResponse` mới nhất (bao gồm `rescuePin` mới nếu người dùng có đổi mã PIN).
        const updated = await updateSystem(editId, data);
        // Cập nhật lạc quan vào mảng `systems` cục bộ bằng `.map(...)` mà không cần gọi lại API `getSystems`, giúp giữ nguyên vị trí cuộn và trang hiện tại.
        setSystems((prev) =>
          // Duyệt từng hệ thống `s`: nếu khớp `editId` thì trộn các trường mới từ `updated` đè lên `s`; các hệ thống khác giữ nguyên tham chiếu.
          prev.map((s) => (s.id === editId ? { ...s, ...updated } : s))
        );
        // Trả đối tượng `updated` về cho `SystemFormModal` hoàn tất Promise và đóng modal.
        return updated;
      // Ngược lại, không có `editId` -> thực hiện luồng TẠO MỚI hệ thống (`POST /api/v1/systems`):
      } else {
        // Gọi API `createSystem(data)` gửi payload lên Backend (`201 Created`) và nhận lại `SystemResponse` vừa tạo (có `id` và `rescuePin` do server sinh nếu bỏ trống).
        const created = await createSystem(data);
        // Chủ động gọi `fetchSystems(0, searchQuery)` để nạp lại trang đầu tiên từ server, đảm bảo `totalElements`, `totalPages` và thứ tự sắp xếp mới nhất được đồng bộ.
        await fetchSystems(0, searchQuery);
        // Tự động chuyển `activeSystemId` sang `created.id` để ngay khi modal đóng lại, cột bên phải của `SystemsPage` hiển thị luôn không gian của nhà mới tạo.
        setActiveSystemId(created.id);
        // Trả đối tượng `created` về cho caller hoàn tất luồng tạo mới.
        return created;
      }
    },
    // Phụ thuộc `[fetchSystems, searchQuery]` để nhánh tạo mới luôn gọi `fetchSystems(0, searchQuery)` với đúng từ khóa lọc đang áp dụng.
    [fetchSystems, searchQuery]
  );

  // Handler xóa một hệ thống theo `id`; được gọi từ `SystemsPage.handleConfirmDelete` sau khi người dùng xác nhận trong modal xóa.
  // Nếu Backend từ chối (ví dụ `409` khi còn controller/device hoặc `403/404`), lỗi sẽ nổi lên `handleConfirmDelete` để hiện `toast.error`.
  const removeSystem = useCallback(
    // Nhận `id` của hệ thống cần xóa và thực hiện tuần tự 2 bước bất đồng bộ: xóa trên server rồi nạp lại danh sách trang hiện tại.
    async (id: string) => {
      // Gọi `deleteSystem(id)` để gửi `DELETE /api/v1/systems/{id}` xuống Backend xóa hệ thống (và cascade các `Space` rỗng nếu hợp lệ).
      await deleteSystem(id);
      // Tải lại đúng `page` và `searchQuery` hiện tại để cập nhật `systems`, `totalElements`, đồng thời tự động chọn sang hệ thống khác nếu nhà vừa xóa là `activeSystemId`.
      await fetchSystems(page, searchQuery);
    },
    // Phụ thuộc `[fetchSystems, page, searchQuery]` để luôn làm mới đúng trang và bộ lọc mà người dùng đang đứng trước khi xóa.
    [fetchSystems, page, searchQuery]
  );
```

## 5. Dữ liệu dẫn xuất & Giá trị trả về (`activeSystem`, `return`)

```ts
  // ============================================================================
  // CỤM 5: DỮ LIỆU DẪN XUẤT (`useMemo`) & API TRẢ RA CHO `SystemsPage`
  // Thay vì lưu thêm một state `activeSystem` riêng dễ gây lệch dữ liệu khi `saveSystem` sửa tên nhà, ta suy xuất trực tiếp từ `systems` và `activeSystemId`.
  // ============================================================================

  // Ghi nhớ đối tượng `SystemResponse` tương ứng với `activeSystemId`; chỉ tính lại khi mảng `systems` hoặc `activeSystemId` thay đổi.
  const activeSystem = useMemo(() => {
    // Tìm phần tử đầu tiên trong `systems` có `s.id === activeSystemId`; nếu không tìm thấy (chưa tải xong hoặc `activeSystemId === null`) thì trả về `null`.
    return systems.find((s) => s.id === activeSystemId) || null;
  }, [systems, activeSystemId]); // Chỉ tính lại `activeSystem` khi mảng `systems` hoặc `activeSystemId` thay đổi, tránh duyệt mảng dư thừa mỗi lần re-render.

  // Trả về object chứa toàn bộ state, dữ liệu dẫn xuất và các action handler để `SystemsPage.tsx` destructure và điều phối xuống các component con.
  return {
    systems, // Mảng danh sách hệ thống trên trang hiện tại dùng để render cột trái (`SystemCard`).
    activeSystemId, // ID hệ thống đang được chọn, dùng để highlight `SystemCard` và truyền làm tham số cho `useSpaces(activeSystemId)`.
    activeSystem, // Đối tượng đầy đủ của hệ thống đang chọn (tên, mô tả, giá điện, `rescuePin`, `spacesCount`) hiển thị ở Bento Card và header cột phải.
    loading, // Cờ đang tải danh sách hệ thống dùng để hiển thị skeleton/spinner và disable nút "Làm mới".
    error, // Thông báo lỗi tải danh sách hệ thống (nếu có) để `SystemsPage` render hộp thông báo lỗi.
    searchQuery, // Giá trị từ khóa tìm kiếm hiện tại liên kết với ô `<Input>` tìm kiếm hệ thống.
    page, // Chỉ số trang hiện tại (bắt đầu từ 0) dùng cho thanh điều hướng phân trang.
    totalPages, // Tổng số trang hiện có để quyết định có hiển thị thanh phân trang hay không và vô hiệu hóa nút "Trang sau" ở trang cuối.
    totalElements, // Tổng số hệ thống khớp điều kiện lọc, hiển thị trên Bento Stats Card "Tổng Hệ thống".
    selectSystem, // Hàm callback chọn hệ thống khi người dùng bấm vào một `SystemCard`.
    searchSystems, // Hàm callback cập nhật từ khóa tìm kiếm và tự reset trang về `0`.
    changePage, // Hàm callback chuyển sang trang `newPage`.
    saveSystem, // Hàm callback tạo mới hoặc cập nhật hệ thống truyền vào `onSave` của `SystemFormModal`.
    removeSystem, // Hàm callback xóa hệ thống theo `id` truyền vào `handleConfirmDelete` của `SystemsPage`.
    refetch: fetchSystems, // Đổi tên `fetchSystems` thành `refetch` để đồng bộ quy ước đặt tên API trả về với hook `useSpaces`.
  };
}
```
