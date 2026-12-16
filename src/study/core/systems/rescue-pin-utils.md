# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `RescuePinUtils.java`

`RescuePinUtils` là lớp tiện ích thuần (`final` utility class) nằm trong `com.iot.platform.common.utils`, phục vụ cơ chế **mã PIN cứu hộ ngoại tuyến 6 chữ số ở cấp System** (`#76` / `E05`). Lớp này được `SystemServiceImpl` gọi ở cả hai luồng nghiệp vụ chính: tự sinh PIN ngẫu nhiên an toàn khi tạo nhà mới mà người dùng bỏ trống mã PIN (`resolveRescuePinOnCreate`), và kiểm tra định dạng cùng độ mạnh của mã PIN do người dùng tự nhập khi tạo mới hoặc cập nhật nhà (`isValidAndStrong`), đồng bộ hoàn toàn tập danh sách đen `WEAK_RESCUE_PINS` với `systemValidation.ts` ở Frontend và migration `V20261207154600__add_rescue_pin_to_systems.sql`.

## 1. Package, Imports & Khai báo lớp tiện ích

```java
// Khai báo package `com.iot.platform.common.utils` chứa các lớp tiện ích dùng chung (stateless) cho toàn bộ các module Backend.
package com.iot.platform.common.utils;

// ============================================================================
// CỤM IMPORT: Bộ sinh số ngẫu nhiên chuẩn mật mã, Tập hợp bất biến & Biểu thức chính quy biên dịch sẵn
// Móc nối: Bảo đảm mã PIN sinh ra khó đoán và được kiểm tra nhanh O(1) mỗi khi `SystemServiceImpl` tạo hoặc cập nhật `System`.
// ============================================================================
import java.security.SecureRandom; // Nhập `SecureRandom` — bộ sinh số ngẫu nhiên đạt chuẩn mật mã (CSPRNG); dùng thay cho `java.util.Random` để mã PIN cứu hộ không thể bị suy đoán từ seed thời gian hệ thống.
import java.util.Set; // Nhập interface `Set` dùng để khai báo tập bất biến `WEAK_PINS` chứa 14 mã PIN yếu, hỗ trợ kiểm tra `contains(...)` với độ phức tạp O(1).
import java.util.regex.Pattern; // Nhập `Pattern` để biên dịch sẵn biểu thức chính quy một lần duy nhất ở mức `static final`, tránh tốn chi phí compile regex lặp lại ở mỗi request.

/**
 * Tiện ích sinh và kiểm tra tính mạnh của mã PIN cứu hộ ngoại tuyến (E05, cấp System).
 */
// Khai báo lớp tiện ích `public final class RescuePinUtils`: `public` để các service (như `SystemServiceImpl`) gọi trực tiếp các hàm `static`, `final` để cấm kế thừa ghi đè hành vi bảo mật.
public final class RescuePinUtils {

    // Khởi tạo một instance `SecureRandom` dùng chung ở mức lớp (thread-safe trong JVM chuẩn) để tái sử dụng nguồn entropy của hệ điều hành mà không tốn chi phí tạo mới mỗi lần sinh PIN.
    private static final SecureRandom SECURE_RANDOM = new SecureRandom();
    // Biên dịch sẵn regex `^[0-9]{6}$`: bắt buộc chuỗi phải khớp từ đầu (`^`) đến cuối (`$`) với đúng 6 chữ số ASCII `'0'-'9'` (chặt hơn `\d` vì tránh nhận nhầm chữ số Unicode ở một số locale).
    private static final Pattern SIX_DIGITS_PATTERN = Pattern.compile("^[0-9]{6}$");

    // Khai báo tập danh sách đen bất biến `WEAK_PINS` bằng `Set.of(...)` gồm 14 mã PIN phổ biến quá dễ đoán (lặp cùng một chữ số, dãy tăng/giảm liên tiếp hoặc lặp cặp số):
    // Móc nối: Tập này được giữ đồng bộ 1-1 với hằng `WEAK_RESCUE_PINS` trong `frontend/src/features/systems/utils/systemValidation.ts` và điều kiện lọc trong `V20261207154600__add_rescue_pin_to_systems.sql`.
    private static final Set<String> WEAK_PINS = Set.of(
            "000000", "111111", "222222", "333333", "444444", "555555", "666666", "777777", "888888", "999999", // 10 mã PIN lặp cùng một chữ số từ 0 đến 9.
            "123456", "654321", "123123", "112233"); // 4 mã PIN theo quy luật tiến, lùi hoặc lặp cặp dễ bị kẻ xấu thử vét cạn đầu tiên.

    // Constructor `private` rỗng nhằm ngăn chặn tuyệt đối việc khởi tạo đối tượng `new RescuePinUtils()` vì toàn bộ phương thức đều là hàm tĩnh `static`.
    private RescuePinUtils() {}
```

## 2. Sinh mã PIN cứu hộ ngẫu nhiên (`generateRandomPin`)

```java
    // ========================================================================
    // HÀM TĨNH `generateRandomPin()`: Sinh mã PIN ngẫu nhiên an toàn gồm 6 chữ số không trùng danh sách PIN yếu
    // Móc nối: Được `SystemServiceImpl.resolveRescuePinOnCreate(...)` gọi khi người dùng tạo `System` mới nhưng để trống trường `rescuePin`.
    // ========================================================================

    /** Sinh mã PIN ngẫu nhiên gồm đúng 6 chữ số và không thuộc danh sách PIN yếu. */
    // Khai báo phương thức tĩnh `generateRandomPin()` trả về chuỗi 6 chữ số an toàn mà không cần tham số đầu vào:
    public static String generateRandomPin() {
        // Mở vòng lặp vô hạn có điều kiện thoát `while (true)` để tự động quay lại chọn số khác nếu xác suất cực nhỏ (14 / 1.000.000) rơi trúng một mã trong `WEAK_PINS`:
        while (true) {
            int value = SECURE_RANDOM.nextInt(1_000_000); // Sinh một số nguyên ngẫu nhiên an toàn mật mã nằm trong nửa khoảng `[0, 999999]` (tương ứng 1.000.000 tổ hợp 6 chữ số).
            String candidate = String.format("%06d", value); // Định dạng số nguyên `value` thành chuỗi có độ dài cố định 6 ký tự, tự động đệm các chữ số `'0'` ở đầu nếu `value < 100000` (ví dụ `42` thành `"000042"`).
            // Kiểm tra ứng viên `candidate` vừa tạo không nằm trong tập danh sách đen `WEAK_PINS`:
            if (!WEAK_PINS.contains(candidate)) {
                return candidate; // Mã PIN đạt chuẩn 6 chữ số và không thuộc danh sách yếu -> trả về ngay cho `SystemServiceImpl` gán vào `System`.
            }
        }
    }
```

## 3. Kiểm tra định dạng & độ mạnh mã PIN (`isValidAndStrong`)

```java
    // ========================================================================
    // HÀM TĨNH `isValidAndStrong(String pin)`: Kiểm tra định dạng 6 chữ số ASCII và đối chiếu tập danh sách đen PIN yếu
    // Móc nối: Được `SystemServiceImpl.resolveRescuePinOnCreate(...)` và `SystemServiceImpl.update(...)` gọi; nếu trả `false`, service sẽ ném `AppException(ErrorCode.RESCUE_PIN_INVALID)` (HTTP 400).
    // ========================================================================

    /** Kiểm tra mã PIN có đúng 6 chữ số và không thuộc danh sách PIN yếu. */
    // Khai báo phương thức tĩnh `isValidAndStrong(String pin)` trả về `true` nếu chuỗi PIN hợp lệ và đủ mạnh, ngược lại trả về `false`:
    public static boolean isValidAndStrong(String pin) {
        // Kiểm tra phòng thủ nếu tham số `pin` truyền vào bị `null` (tránh lỗi `NullPointerException` khi gọi `.trim()` ở dòng kế tiếp):
        if (pin == null) {
            return false; // Chuỗi `null` chắc chắn không phải là mã PIN hợp lệ nên trả về `false` ngay lập tức (`early return`).
        }
        String trimmed = pin.trim(); // Cắt bỏ toàn bộ khoảng trắng dư thừa ở đầu và cuối chuỗi `pin` trước khi đối chiếu regex và tập `WEAK_PINS` (đồng bộ với bước `.trim()` bên Frontend và Service).
        // Đánh giá đồng thời hai điều kiện bằng toán tử `&&`: (1) `trimmed` khớp hoàn toàn regex `SIX_DIGITS_PATTERN` (`^[0-9]{6}$`), VÀ (2) `trimmed` không nằm trong 14 mã PIN yếu của `WEAK_PINS`:
        return SIX_DIGITS_PATTERN.matcher(trimmed).matches() && !WEAK_PINS.contains(trimmed);
    }
}
```
