# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `systemValidation.ts`

`systemValidation.ts` chứa các hàm thuần (pure functions) kiểm tra hợp lệ dữ liệu đầu vào cho hai form `SystemFormModal` và `SpaceFormModal` trên màn `/systems` (`F03`) trước khi chuẩn hóa payload gửi lên Backend (`B04`). Vì không phụ thuộc DOM, React state hay Axios, module này có thể chạy unit test độc lập 100% ở Vitest/Jest; đặc biệt tập hợp `WEAK_RESCUE_PINS` được đồng bộ 1-1 với `RescuePinUtils.WEAK_PINS` ở Backend Java để chặn sớm mã PIN cứu hộ yếu ngay trên trình duyệt.

## 1. Interfaces lỗi, Danh sách PIN yếu & Kiểu kết quả

```ts
/**
 * System & Space Validation Pure Functions.
 * Không phụ thuộc DOM, đảm bảo kiểm thử độc lập 100%.
 */

// ============================================================================
// CỤM 1: KHAI BÁO KIỂU LỖI, TẬP PIN YẾU & KIỂU KẾT QUẢ CHUNG
// Định nghĩa hợp đồng dữ liệu giữa hàm kiểm tra thuần và state `errors` trong `SystemFormModal.tsx` / `SpaceFormModal.tsx`.
// ============================================================================

// Interface mô tả object chứa thông báo lỗi theo từng trường của form Hệ thống; thuộc tính nào hợp lệ sẽ không được gán key (giá trị `undefined`).
export interface SystemValidationErrors {
  name?: string; // Thông báo lỗi cho ô nhập tên hệ thống (trống, < 3 ký tự hoặc > 100 ký tự) hiển thị dưới `<Input>` tên nhà trong `SystemFormModal`.
  description?: string; // Thông báo lỗi cho ô mô tả hệ thống khi độ dài chuỗi vượt quá ngưỡng 255 ký tự.
  electricityPricePerKwh?: string; // Thông báo lỗi cho ô đơn giá điện (VNĐ/kWh) khi không phải số, `<= 0` hoặc vượt trần `500.000` đ/kWh.
  rescuePin?: string; // Thông báo lỗi cho ô mã PIN cứu hộ vật lý khi không đủ đúng 6 chữ số hoặc trùng danh sách PIN yếu `WEAK_RESCUE_PINS`.
}

// Tập hợp 14 mã PIN cứu hộ 6 chữ số yếu/dễ đoán bị cấm sử dụng; giữ cấu trúc `Set<string>` để tra cứu độ phức tạp O(1) và đồng bộ 1-1 với `RescuePinUtils.WEAK_PINS` ở Backend (#76).
const WEAK_RESCUE_PINS = new Set([
  '000000', // Chặn mã toàn số 0 vì đây là chuỗi thử đầu tiên khi ai đó đoán mã PIN trên tủ điều khiển vật lý.
  '111111', // Chặn mã toàn số 1 vì thói quen đặt mã PIN lặp cùng một chữ số rất dễ bị dò trúng.
  '222222', // Chặn mã toàn số 2 thuộc nhóm 10 chuỗi lặp đồng nhất trong `RescuePinUtils.WEAK_PINS`.
  '333333', // Chặn mã toàn số 3 để đảm bảo đồng bộ tập PIN cấm giữa client validation và Backend Java.
  '444444', // Chặn mã toàn số 4 nhằm buộc người dùng chọn mã PIN ngẫu nhiên an toàn hơn cho chế độ cứu hộ.
  '555555', // Chặn mã toàn số 5 thuộc nhóm chuỗi lặp 6 chữ số giống nhau rất dễ đoán mò.
  '666666', // Chặn mã toàn số 6 để ngăn lỗi `400 RESCUE_PIN_INVALID` khi gọi API tạo hoặc cập nhật hệ thống.
  '777777', // Chặn mã toàn số 7 thuộc danh sách đen cố định của hệ thống IoT cho khóa cứu hộ Gateway.
  '888888', // Chặn mã toàn số 8 vì người dùng thường chọn số đẹp lặp lại khiến độ an toàn của mã cứu hộ giảm mạnh.
  '999999', // Chặn mã toàn số 9 để hoàn tất việc chặn toàn bộ 10 chuỗi lặp một chữ số từ `000000` đến `999999`.
  '123456', // Chặn dãy số tăng tiến liên tiếp kinh điển `123456` vì đây là mã PIN phổ biến và kém an toàn nhất.
  '654321', // Chặn dãy số giảm dần liên tiếp `654321` vì mức độ dễ đoán tương đương chuỗi `123456`.
  '123123', // Chặn chuỗi lặp cặp ba chữ số `123123` thường dùng làm mật khẩu tạm và đã bị Backend đưa vào danh sách cấm.
  '112233', // Chặn chuỗi lặp theo cặp đối xứng `112233` để đảm bảo 100% mã PIN hợp lệ trên UI đều qua được `RescuePinUtils` ở Backend.
]);

// Interface mô tả object lỗi của form Không gian (`SpaceFormModal.tsx`); hiện tại phòng chỉ có duy nhất trường tên không gian (`name`).
export interface SpaceValidationErrors {
  name?: string; // Thông báo lỗi cho ô tên không gian (trống, < 2 ký tự hoặc > 50 ký tự sau khi `.trim()`).
}

// Interface tổng quát (`Generic`) dùng chung làm kiểu trả về cho cả `validateSystemForm` lẫn `validateSpaceForm`.
export interface ValidationResult<T> {
  isValid: boolean; // Cờ tổng hợp cho biết toàn bộ form đã hợp lệ chưa (`true` khi `errors` không chứa bất kỳ key lỗi nào).
  errors: T; // Object lỗi tương ứng với kiểu `T` (`SystemValidationErrors` hoặc `SpaceValidationErrors`) để modal truyền vào `setErrors(validation.errors)`.
}
```

## 2. Kiểm tra Form Hệ thống (`validateSystemForm`)

```ts
// ============================================================================
// CỤM 2: HÀM KIỂU THUẦN `validateSystemForm`
// Được gọi trong `SystemFormModal.tsx -> handleSubmit` ngay sau `e.preventDefault()` và trước khi đóng gói `CreateSystemRequest` gửi sang `useSystems.saveSystem`.
// Lưu ý thiết kế: Ngưỡng UI ở đây (tên 3..100 ký tự, giá điện trần 500.000) chủ động chặt hơn DTO Backend (tên max 255, giá max 1.000.000) để phản hồi lỗi tức thì cho người dùng mà không tốn round-trip HTTP.
// ============================================================================

/**
 * Validate form tạo/sửa Hệ thống (Nhà / Trang trại).
 * - name: Bắt buộc, độ dài từ 3 đến 100 ký tự (sau khi trim).
 * - description: Không bắt buộc, tối đa 255 ký tự nếu có.
 * - electricityPricePerKwh: Tùy chọn, nếu nhập phải là số dương (> 0).
 */
// Khai báo hàm export thuần `validateSystemForm` nhận 4 giá trị form từ `SystemFormModal` và trả về `ValidationResult<SystemValidationErrors>`.
export function validateSystemForm(
  name: string, // Giá trị thô từ ô nhập Tên hệ thống trong `SystemFormModal` (sẽ được `.trim()` trước khi kiểm tra độ dài).
  description?: string, // Giá trị tùy chọn từ ô nhập Mô tả hệ thống; có thể `undefined` hoặc chuỗi rỗng nếu người dùng bỏ qua.
  electricityPricePerKwh?: number | string | null, // Hỗ trợ cả `string` (từ `<input>` trên `SystemFormModal`), `number` (từ unit test) hoặc `null`/`undefined` (khi bỏ trống).
  rescuePin?: string | null // Mã PIN cứu hộ 6 chữ số tùy chọn: bỏ trống khi tạo để Backend tự sinh ngẫu nhiên, hoặc bỏ trống khi sửa để giữ nguyên PIN hiện tại.
): ValidationResult<SystemValidationErrors> { // Khai báo kiểu trả về gồm cờ `isValid` và map lỗi `SystemValidationErrors` tương ứng từng ô nhập liệu.
  // Khởi tạo object `errors` rỗng kiểu `SystemValidationErrors`; mỗi rule vi phạm bên dưới sẽ gán thêm đúng 1 key lỗi vào object này.
  const errors: SystemValidationErrors = {};
  // Kiểm tra phòng thủ nếu `name` là chuỗi rỗng/falsy và cắt bỏ khoảng trắng hai đầu bằng `.trim()` để không chấp nhận tên chỉ toàn dấu cách.
  const trimmedName = name ? name.trim() : '';

  // Nhánh 1: Kiểm tra tên hệ thống (`name`) — bắt buộc nhập và nằm trong khoảng 3..100 ký tự sau khi cắt khoảng trắng.
  if (!trimmedName) {
    // Nếu `trimmedName` rỗng (người dùng bỏ trống hoặc chỉ gõ toàn khoảng trắng) thì gán thông báo lỗi bắt buộc nhập.
    errors.name = 'Tên hệ thống không được để trống';
  // Kiểm tra độ dài tối thiểu: tên hệ thống quá ngắn (< 3 ký tự) không đủ rõ nghĩa để phân biệt nhà/trang trại trên `SystemCard`.
  } else if (trimmedName.length < 3) {
    // Ghi nhận thông báo lỗi yêu cầu tối thiểu 3 ký tự vào `errors.name`.
    errors.name = 'Tên hệ thống phải có ít nhất 3 ký tự';
  // Kiểm tra độ dài tối đa phía UI là 100 ký tự (vừa vặn layout cột trái `SystemsPage` và nằm an toàn dưới giới hạn 255 của Backend).
  } else if (trimmedName.length > 100) {
    // Ghi nhận thông báo lỗi vượt quá 100 ký tự vào `errors.name`.
    errors.name = 'Tên hệ thống không được vượt quá 100 ký tự';
  }

  // Nhánh 2: Kiểm tra mô tả (`description`) — trường không bắt buộc, nhưng nếu người dùng có nhập thì độ dài không được vượt quá 255 ký tự (khớp `@Size(max = 255)` ở Backend).
  if (description && description.length > 255) {
    // Gán thông báo lỗi quá độ dài cho phép vào `errors.description` để hiển thị dưới textarea/input mô tả.
    errors.description = 'Mô tả hệ thống không được vượt quá 255 ký tự';
  }

  // Nhánh 3: Kiểm tra đơn giá điện (`electricityPricePerKwh`) — tùy chọn (nếu bỏ trống khi tạo, Backend `SystemServiceImpl` tự gán mặc định `2500` VNĐ/kWh).
  // Chỉ chạy logic ép kiểu và kiểm tra khoảng giá trị khi người dùng thực sự truyền giá trị khác `undefined`, `null` và chuỗi rỗng `''`.
  if (
    electricityPricePerKwh !== undefined && // Bỏ qua validate nếu caller không truyền tham số `electricityPricePerKwh`.
    electricityPricePerKwh !== null && // Bỏ qua validate nếu giá trị đang là `null`.
    electricityPricePerKwh !== '' // Bỏ qua validate nếu ô nhập liệu trên form đang để trống hoàn toàn.
  ) { // Mở nhánh kiểm tra đơn giá điện sau khi xác nhận người dùng có nhập giá trị khác rỗng.
    // Chuẩn hóa giá trị đầu vào về kiểu `number`: nếu từ `<input>` dạng `string` thì `.trim()` rồi ép qua `Number(...)`; nếu đã là `number` thì giữ nguyên.
    const priceNum =
      typeof electricityPricePerKwh === 'string' // Phân biệt nguồn truyền là chuỗi từ UI form hay số trực tiếp từ test/code.
        ? Number(electricityPricePerKwh.trim()) // Chú ý: chuỗi toàn khoảng trắng `"   "` sau `.trim()` thành `""` sẽ cho `Number("") === 0` và bị chặn ngay ở điều kiện `priceNum <= 0` bên dưới.
        : electricityPricePerKwh; // Nếu đầu vào vốn là kiểu `number` thì giữ nguyên để kiểm tra tiếp `isNaN` và biên giá trị.

    // Kiểm tra tính hợp lệ số học: chặn `NaN` (nhập chữ cái) và chặn số `<= 0` vì đơn giá điện tính tiền kWh bắt buộc phải dương.
    if (isNaN(priceNum) || priceNum <= 0) {
      // Gán thông báo lỗi yêu cầu đơn giá điện là số dương lớn hơn 0 vào `errors.electricityPricePerKwh`.
      errors.electricityPricePerKwh = 'Đơn giá điện phải là số lớn hơn 0';
    // Kiểm tra ngưỡng trần hợp lý phía UI là `500.000` đ/kWh nhằm ngăn lỗi gõ nhầm thừa số 0 trước khi gọi API.
    } else if (priceNum > 500000) {
      // Gán thông báo lỗi vượt ngưỡng 500.000 đ/kWh vào `errors.electricityPricePerKwh`.
      errors.electricityPricePerKwh =
        'Đơn giá điện không được vượt quá 500.000 đ/kWh'; // Chuỗi thông báo giới hạn trần 500.000 đ/kWh hiển thị dưới ô nhập đơn giá điện trong `SystemFormModal`.
    }
  }

  // Nhánh 4: Kiểm tra mã PIN cứu hộ (`rescuePin`) — tùy chọn; chỉ kiểm tra định dạng và độ mạnh khi người dùng có nhập ký tự khác khoảng trắng.
  if (rescuePin !== undefined && rescuePin !== null && rescuePin.trim() !== '') {
    // Cắt khoảng trắng hai đầu của `rescuePin` trước khi kiểm tra regex 6 chữ số và tra cứu bảng PIN yếu `WEAK_RESCUE_PINS`.
    const trimmedPin = rescuePin.trim();
    // Dùng regex `/^[0-9]{6}$/` để đảm bảo mã PIN gồm chính xác 6 ký tự số ASCII (khớp `@Pattern(regexp = "^$|^[0-9]{6}$")` trên DTO Backend).
    if (!/^[0-9]{6}$/.test(trimmedPin)) {
      // Gán thông báo lỗi sai định dạng 6 chữ số vào `errors.rescuePin` để người dùng sửa ngay trên `SystemFormModal`.
      errors.rescuePin = 'Mã PIN cứu hộ phải gồm đúng 6 chữ số';
    // Nếu đã đủ 6 chữ số, tra cứu trong `WEAK_RESCUE_PINS` để chặn 14 mã PIN yếu dễ đoán (khớp `RescuePinUtils.isValidAndStrong` ở Backend).
    } else if (WEAK_RESCUE_PINS.has(trimmedPin)) {
      // Gán thông báo lỗi không được dùng mã PIN yếu vào `errors.rescuePin`.
      errors.rescuePin = 'Không dùng mã PIN yếu (như 123456, 000000)';
    }
  }

  // Trả về kết quả kiểm tra chuẩn `ValidationResult<SystemValidationErrors>` cho `SystemFormModal.handleSubmit`.
  return {
    isValid: Object.keys(errors).length === 0, // Form chỉ hợp lệ (`true`) khi mảng tên thuộc tính trong `errors` rỗng hoàn toàn (`length === 0`).
    errors, // Trả kèm object `errors` để modal cập nhật state `setErrors(validation.errors)` hiển thị từng lỗi ngay dưới mỗi ô nhập tương ứng.
  };
}
```

## 3. Kiểm tra Form Không gian (`validateSpaceForm`)

```ts
// ============================================================================
// CỤM 3: HÀM KIỂU THUẦN `validateSpaceForm`
// Được gọi trong `SpaceFormModal.tsx -> handleSubmit` khi người dùng tạo Không gian phòng mới hoặc đổi tên Không gian phòng đã có.
// Lưu ý phân tách trách nhiệm: kiểm tra định dạng/độ dài thực hiện ở đây, còn kiểm tra trùng tên phòng trong cùng System do Backend (`SpaceServiceImpl`) truy vấn DB và trả về `409 SPACE_NAME_ALREADY_EXISTS`.
// ============================================================================

/**
 * Validate form tạo/sửa Không gian (Phòng / Khu vực).
 * - name: Bắt buộc, độ dài từ 2 đến 50 ký tự (sau khi trim).
 */
// Khai báo hàm export thuần `validateSpaceForm` dùng riêng cho form tạo mới hoặc đổi tên Không gian trong `SpaceFormModal.tsx`.
export function validateSpaceForm(
  name: string // Giá trị thô từ ô nhập Tên không gian trong `SpaceFormModal.tsx` (sẽ được `.trim()` trước khi đánh giá độ dài).
): ValidationResult<SpaceValidationErrors> { // Trả về `ValidationResult<SpaceValidationErrors>` với `errors.name` nếu tên phòng không hợp lệ.
  // Khởi tạo object `errors` rỗng kiểu `SpaceValidationErrors` cho lượt validate hiện tại.
  const errors: SpaceValidationErrors = {};
  // Cắt khoảng trắng hai đầu của `name` (hoặc gán `''` nếu falsy) nhằm từ chối tên không gian chỉ gồm dấu cách.
  const trimmedName = name ? name.trim() : '';

  // Kiểm tra tên không gian không được rỗng sau khi `.trim()`.
  if (!trimmedName) {
    // Gán thông báo lỗi bắt buộc nhập tên phòng vào `errors.name`.
    errors.name = 'Tên không gian không được để trống';
  // Kiểm tra độ dài tối thiểu 2 ký tự (cho phép đặt tên phòng ngắn gọn như `"WC"`, `"P1"` nhưng chặn 1 ký tự đơn lẻ).
  } else if (trimmedName.length < 2) {
    // Gán thông báo lỗi yêu cầu ít nhất 2 ký tự vào `errors.name`.
    errors.name = 'Tên không gian phải có ít nhất 2 ký tự';
  // Kiểm tra độ dài tối đa 50 ký tự để tên phòng hiển thị gọn đẹp trên `SpaceCard` và các dropdown chọn phòng ở F04/F05.
  } else if (trimmedName.length > 50) {
    // Gán thông báo lỗi vượt quá 50 ký tự vào `errors.name`.
    errors.name = 'Tên không gian không được vượt quá 50 ký tự';
  }

  // Trả về `ValidationResult<SpaceValidationErrors>` cho `SpaceFormModal.handleSubmit` quyết định dừng hay tiếp tục gọi `onSave`.
  return {
    isValid: Object.keys(errors).length === 0, // Hợp lệ (`true`) chỉ khi `errors` không có key lỗi nào.
    errors, // Trả kèm object `errors` để `SpaceFormModal` gọi `setErrors(validation.errors)` hiển thị lỗi dưới ô nhập tên phòng.
  };
}
```
