# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — Bộ tính toán Năng lượng & Chi phí (`EnergyCostCalculator`, `EvnTariffCalculator`, `EnergyCommandClassifier`, `EnergyMetricSupport`, `ActionLogRuntimeCalculator`)

Bộ 5 lớp thuần logic thuộc module `telemetry.energy` hợp thành "động cơ tính toán" cốt lõi cho bài toán theo dõi tiêu thụ điện và chi phí ước tính:
- **`EnergyCostCalculator.java`** & **`EvnTariffCalculator.java`**: Tính tiền điện theo mô hình đơn giá phẳng (`Flat Tariff`) do chủ nhà cấu hình trên thực thể `System`, thay thế hoàn toàn mô hình bậc thang lũy tiến EVN cũ (giữ lại `EvnTariffCalculator` dạng `@Deprecated` để tương thích ngược).
- **`EnergyCommandClassifier.java`**: Phân tích `commandPayload` (JSONB của `ActionLog`) để nhận diện lệnh bật (`ON`), lệnh tắt (`OFF`) hoặc góc mở/đóng Servo (`angle`), đồng thời phân loại nguồn kích hoạt tự động (`AUTOMATED` / `RULE*`) so với thủ công (`MANUAL`).
- **`EnergyMetricSupport.java`**: Xác định công suất hiệu dụng (Watts) theo chuỗi ưu tiên 4 tầng, xác định đơn giá điện hiệu lực từ `System`, định dạng chuỗi thời gian chạy (`"2h 30m 05s"`), và quy đổi `runtimeSeconds` sang sản lượng `kWh` làm tròn 4 chữ số thập phân.
- **`ActionLogRuntimeCalculator.java`**: Động cơ domain thuần túy ghép cặp các phiên `ON → OFF` trong từng ngày, kế thừa phiên bật vắt qua nửa đêm (`hasPriorOn`), khử nhiễu bấm đúp cùng trạng thái, kẹp mốc mất kết nối Gateway (LWT Guard Cap), và tính chuỗi bật liên tục để phát hiện quên tắt thiết bị.

---

## 1. `EnergyCostCalculator.java` — Bộ tính chi phí điện theo đơn giá phẳng

```java
// ============================================================================
// CỤM PACKAGE & IMPORT: Khai báo không gian tên và các thư viện tính toán tài chính chính xác cho `EnergyCostCalculator`
// Móc nối: Lớp này được `EnergyMetricSupport` dùng chung hằng số `DEFAULT_UNIT_PRICE` và được `EvnTariffCalculator` cùng tầng Service gọi để tính tiền điện.
// ============================================================================
package com.iot.platform.modules.telemetry.energy; // Đặt lớp trong package gốc `telemetry.energy` để làm Spring Bean dùng chung cho cả luồng live và luồng tổng hợp cuối ngày.

import java.math.BigDecimal; // Nhập kiểu số thập phân chính xác `BigDecimal` để nhân sản lượng kWh với đơn giá VND/kWh mà không bị sai số dấu phẩy động như `double` hay `float`.
import java.math.RoundingMode; // Nhập enum `RoundingMode` để chỉ định quy tắc làm tròn `HALF_UP` (từ 0.5 làm tròn lên) khớp với chuẩn kế toán và hóa đơn tiền điện.

import org.springframework.stereotype.Component; // Nhập `@Component` để Spring Boot đăng ký `EnergyCostCalculator` thành một Singleton Bean có thể tiêm (`inject`) vào các Service và `EvnTariffCalculator`.

// ============================================================================
// CỤM KHAI BÁO LỚP, HẰNG SỐ ĐƠN GIÁ MẶC ĐỊNH & HÀM TÍNH CHI PHÍ (`calculateCost`)
// Móc nối: Thay thế biểu giá bậc thang EVN bằng phép nhân đơn giá phẳng cấu hình trên `System`, chuẩn hóa kết quả `scale = 2` khớp cột `NUMERIC(15, 2)` trong DB.
// ============================================================================
@Component // Đánh dấu `EnergyCostCalculator` là Spring Bean để IoC container quản lý vòng đời và tiêm tự động qua constructor ở các lớp tiêu thụ.
public class EnergyCostCalculator { // Khai báo lớp công khai thực hiện phép tính quy đổi từ sản lượng tiêu thụ (`totalKwh`) sang chi phí ước tính (`VND`).

    // Khai báo hằng số công khai `DEFAULT_UNIT_PRICE` mang giá trị `2500` VND/kWh; dùng `BigDecimal.valueOf(2500)` để tránh lỗi biểu diễn số thực và chia sẻ làm giá trị dự phòng cho `EnergyMetricSupport`.
    public static final BigDecimal DEFAULT_UNIT_PRICE = BigDecimal.valueOf(2500);

    /**
     * Tính toán chi phí ước tính dựa trên đơn giá phẳng (Flat Tariff).
     * Bỏ hoàn toàn bậc thang EVN và VAT theo định hướng phân tích mức sử dụng thiết bị (Task B11).
     *
     * @param totalKwh Sản lượng tiêu thụ (kWh)
     * @param unitPriceVnd Đơn giá điện người dùng cấu hình (VND/kWh). Nếu null, dùng mặc định 2500 VND.
     * @return Chi phí ước tính (VND)
     */
    // Khai báo hàm chính `calculateCost` nhận sản lượng `totalKwh` và đơn giá phẳng `unitPriceVnd` (VND/kWh), trả về số tiền `BigDecimal` đã chuẩn hóa 2 chữ số thập phân.
    public BigDecimal calculateCost(BigDecimal totalKwh, BigDecimal unitPriceVnd) {
        // Kiểm tra điều kiện biên đầu vào (`guard clause`): nếu `totalKwh` bị `null` hoặc nhỏ hơn hay bằng `0` (dùng `compareTo` thay cho `equals` vì `BigDecimal.equals` xét cả `scale`):
        if (totalKwh == null || totalKwh.compareTo(BigDecimal.ZERO) <= 0) {
            // Trả về `0.00` bằng cách gắn `setScale(2, RoundingMode.HALF_UP)` lên `BigDecimal.ZERO` để đầu ra luôn đồng nhất 2 chữ số thập phân với cột `NUMERIC(15, 2)` và DTO JSON.
            return BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP);
        }
        // Xác định đơn giá hiệu lực `price` theo nguyên tắc an toàn: chỉ chấp nhận `unitPriceVnd` khi khác `null` và lớn hơn hẳn `0` (tránh nhân ra số âm hoặc 0 do cấu hình thiếu):
        BigDecimal price = (unitPriceVnd != null && unitPriceVnd.compareTo(BigDecimal.ZERO) > 0)
                ? unitPriceVnd // Nếu đơn giá do chủ nhà cấu hình trên `System` hợp lệ (`> 0`), sử dụng trực tiếp đơn giá đó để phản ánh đúng chi phí từng hộ gia đình.
                : DEFAULT_UNIT_PRICE; // Ngược lại nếu `unitPriceVnd` là `null` hoặc `<= 0`, rơi về hằng số mặc định `DEFAULT_UNIT_PRICE` (`2500` VND/kWh) để phép tính không bị gián đoạn.
        // Thực hiện phép nhân chính xác `totalKwh.multiply(price)` và làm tròn tới 2 chữ số thập phân theo `RoundingMode.HALF_UP` rồi trả về cho tầng gọi.
        return totalKwh.multiply(price).setScale(2, RoundingMode.HALF_UP);
    }

    // Khai báo hàm nạp chồng (`overload`) chỉ nhận 1 tham số `totalKwh` dành cho các ngữ cảnh chưa có thông tin đơn giá của từng `System` (như hàm legacy ở `EvnTariffCalculator`):
    public BigDecimal calculateCost(BigDecimal totalKwh) {
        // Ủy thác toàn bộ logic kiểm tra biên và làm tròn về hàm 2 tham số `calculateCost(totalKwh, DEFAULT_UNIT_PRICE)` với đơn giá mặc định `2500` VND/kWh, tránh lặp code.
        return calculateCost(totalKwh, DEFAULT_UNIT_PRICE);
    }
}
```

---

## 2. `EvnTariffCalculator.java` — Cầu nối tương thích ngược (`@Deprecated`)

```java
// ============================================================================
// CỤM PACKAGE & IMPORT: Khai báo package và các thành phần cần thiết cho lớp chuyển tiếp tương thích ngược `EvnTariffCalculator`
// Móc nối: Lớp này giữ lại chữ ký API biểu giá EVN cũ nhưng ủy thác phép tính thực tế sang `EnergyCostCalculator` (đơn giá phẳng).
// ============================================================================
package com.iot.platform.modules.telemetry.energy; // Nằm cùng package `telemetry.energy` với `EnergyCostCalculator` và các DTO phản hồi biểu giá.

import java.math.BigDecimal; // Nhập `BigDecimal` làm kiểu trả về cho phương thức legacy `calculateCost(BigDecimal totalKwh)` nhằm giữ nguyên hợp đồng kiểu dữ liệu với code cũ.
import java.util.Collections; // Nhập `Collections` để gọi `Collections.emptyList()` trả về danh sách bậc thang rỗng bất biến vì hệ thống đã bỏ hoàn toàn 6 bậc EVN.

import org.springframework.stereotype.Component; // Nhập `@Component` để `EvnTariffCalculator` vẫn được khởi tạo như một Spring Bean, tránh lỗi `NoSuchBeanDefinitionException` nếu nơi khác còn inject.

import com.iot.platform.modules.telemetry.energy.dto.EvnPricingResponse; // Nhập DTO `EvnPricingResponse` dùng để đóng gói thông tin mô tả biểu giá phẳng trả về cho endpoint legacy `/evn-pricing`.

import lombok.RequiredArgsConstructor; // Nhập `@RequiredArgsConstructor` của Lombok để tự động sinh constructor tiêm `EnergyCostCalculator` thông qua trường `private final`.

/**
 * @deprecated Đã chuyển đổi từ tính bậc thang EVN sang đơn giá phẳng cấu hình trong {@link EnergyCostCalculator}.
 */
// ============================================================================
// CỤM KHAI BÁO LỚP `EvnTariffCalculator`, PHỤ THUỘC & CÁC PHƯƠNG THỨC TƯƠNG THÍCH NGƯỢC
// Móc nối: Đánh dấu `@Deprecated` để cảnh báo trình biên dịch/IDE không dùng cho tính năng mới, nhưng vẫn duy trì hoạt động trơn tru cho endpoint cũ.
// ============================================================================
@Deprecated // Đánh dấu lớp đã lỗi thời (`deprecated`) vì nghiệp vụ đã chuyển từ biểu giá bậc thang EVN + VAT sang đơn giá phẳng cấu hình theo từng `System`.
@Component // Giữ annotation `@Component` để Spring Container đăng ký Bean, đảm bảo các endpoint hoặc test cũ vẫn có thể inject `EvnTariffCalculator`.
@RequiredArgsConstructor // Tự động sinh constructor 1 tham số nhận `energyCostCalculator` giúp Spring thực hiện Constructor Injection an toàn và bất biến.
public class EvnTariffCalculator { // Khai báo lớp công khai đóng vai trò Adapter chuyển đổi lời gọi biểu giá EVN cũ sang bộ tính đơn giá phẳng mới.

    // Khai báo dependency bất biến `energyCostCalculator` được Spring tiêm vào lúc khởi tạo để ủy thác mọi phép tính tiền điện thay vì tự giữ bảng giá EVN.
    private final EnergyCostCalculator energyCostCalculator;

    // Khai báo phương thức trả về siêu dữ liệu (`metadata`) của biểu giá hiện hành dưới dạng `EvnPricingResponse` để phục vụ endpoint cũ mà không làm gãy contract JSON:
    public EvnPricingResponse getEvnPricing() {
        // Khởi tạo đối tượng `EvnPricingResponse` bằng Builder pattern của Lombok với các thông số phản ánh mô hình đơn giá phẳng mới:
        return EvnPricingResponse.builder()
                .tariffName("Đơn giá điện phẳng cấu hình hệ thống (Flat Rate)") // Đặt tên biểu giá mô tả rõ hệ thống đang dùng đơn giá phẳng do từng ngôi nhà tự cấu hình thay cho bậc thang EVN.
                .unit("VND/kWh") // Chỉ định đơn vị tính tiền trên mỗi kilowatt-giờ là Việt Nam Đồng (`VND/kWh`) để client hiển thị đúng nhãn đơn vị.
                .vatRate(0.0) // Đặt thuế suất VAT bằng `0.0` vì đơn giá người dùng nhập vào cấu hình hệ thống đã là đơn giá cuối cùng, không cộng dồn thuế rời.
                .effectiveDate("2026-10-22") // Ghi nhận mốc ngày hiệu lực `2026-10-22` đánh dấu thời điểm chuyển đổi nghiệp vụ sang tính đơn giá phẳng (Task B11).
                .tiers(Collections.emptyList()) // Trả về danh sách các bậc lũy tiến rỗng bất biến (`Collections.emptyList()`) thay cho mảng 6 bậc EVN trước đây.
                .build(); // Hoàn tất dựng đối tượng DTO `EvnPricingResponse` và trả về cho tầng gọi.
    }

    // Khai báo phương thức legacy `calculateCost(totalKwh)` giữ nguyên chữ ký 1 tham số cho các nơi gọi cũ chưa truyền `unitPriceVnd`:
    public BigDecimal calculateCost(BigDecimal totalKwh) {
        // Chuyển tiếp trực tiếp lời gọi sang `energyCostCalculator.calculateCost(totalKwh)` (dùng `DEFAULT_UNIT_PRICE = 2500`) để bảo đảm kết quả nhất quán toàn hệ thống.
        return energyCostCalculator.calculateCost(totalKwh);
    }
}
```

---

## 3. `EnergyCommandClassifier.java` — Phân loại lệnh ON / OFF & nguồn kích hoạt

```java
// ============================================================================
// CỤM PACKAGE & IMPORT: Khai báo package `support` và các cấu trúc dữ liệu chuẩn cho bộ phân loại lệnh điều khiển
// Móc nối: Lớp thuần Java (`pure utility`, không phụ thuộc Spring/DB) được gọi trực tiếp bởi `ActionLogRuntimeCalculator` khi duyệt từng `ActionLog`.
// ============================================================================
package com.iot.platform.modules.telemetry.energy.support; // Đặt trong gói `telemetry.energy.support` chứa các hàm tiện ích domain thuần túy, dễ viết Unit Test cô lập.

import java.util.Map; // Nhập interface `Map` để đọc dữ liệu `commandPayload` dạng cặp khóa-giá trị (`Map<String, Object>`) được giải mã từ cột `JSONB` của bảng `action_logs`.
import java.util.Set; // Nhập interface `Set` để khai báo các tập từ khóa và giá trị chuẩn hóa bất biến (`Set.of(...)`) cho phép tra cứu trạng thái trong độ phức tạp `O(1)`.

/**
 * Pure utility for classifying actuator commands (ON vs OFF) and action sources (AUTOMATED vs MANUAL).
 * Supports Relay (ON/OFF, TRUE/FALSE, 1/0), Buzzer (BEEP/SILENT, alert), and Servo (OPEN/CLOSE, angle).
 */
// ============================================================================
// CỤM KHAI BÁO LỚP `EnergyCommandClassifier`, BỘ TỪ ĐIỂN TRẠNG THÁI & CONSTRUCTOR RIÊNG TƯ
// Móc nối: Chuẩn hóa sự đa dạng payload từ nhiều loại thiết bị chấp hành khác nhau (Relay, Buzzer, Servo) về hai trạng thái nhị phân ON/OFF.
// ============================================================================
public final class EnergyCommandClassifier { // Khai báo lớp `final` không cho phép kế thừa vì đây là lớp tiện ích chỉ chứa các hằng số và phương thức `static`.

    // Tập hợp tên khóa JSON phổ biến chứa trạng thái nguồn của thiết bị chấp hành (công tắc/relay dùng `power`/`state`/`status`/`switch`, còi báo dùng `alert`).
    private static final Set<String> POWER_KEYS = Set.of("power", "state", "status", "switch", "alert");
    // Tập hợp các giá trị chuỗi (sau khi cắt khoảng trắng và viết hoa) biểu thị trạng thái ĐANG BẬT / KÍCH HOẠT cho Relay (`ON`, `TRUE`, `1`), Buzzer (`BEEP`), Servo (`OPEN`) và chung (`ACTIVE`).
    private static final Set<String> ON_VALUES = Set.of("ON", "TRUE", "1", "BEEP", "OPEN", "ACTIVE");
    // Tập hợp các giá trị chuỗi (sau khi chuẩn hóa) biểu thị trạng thái ĐANG TẮT / ĐÓNG cho Relay (`OFF`, `FALSE`, `0`), Buzzer (`SILENT`), Servo (`CLOSE`, `CLOSED`) và chung (`INACTIVE`).
    private static final Set<String> OFF_VALUES = Set.of("OFF", "FALSE", "0", "SILENT", "CLOSE", "CLOSED", "INACTIVE");

    // Khai báo constructor `private` rỗng để ngăn chặn tuyệt đối việc khởi tạo instance `new EnergyCommandClassifier()`, ép buộc gọi qua tên lớp `EnergyCommandClassifier.*`.
    private EnergyCommandClassifier() {}

    // ========================================================================
    // CỤM HÀM PHÂN LOẠI LỆNH BẬT (`isPowerOnCommand`), LỆNH TẮT (`isPowerOffCommand`) & NGUỒN TỰ ĐỘNG (`isAutomated`)
    // ========================================================================

    // Kiểm tra xem `payload` của một bản ghi `ActionLog` có đại diện cho lệnh BẬT thiết bị (hoặc mở góc Servo > 0) hay không:
    public static boolean isPowerOnCommand(Map<String, Object> payload) {
        // Guard clause: nếu `payload` bị `null` hoặc map rỗng không chứa cặp khóa-giá trị nào thì không có căn cứ xác định lệnh bật, trả về `false` ngay.
        if (payload == null || payload.isEmpty()) {
            return false; // Thoát sớm trả về `false` để tránh `NullPointerException` ở các bước tra cứu `payload.get(...)` bên dưới.
        }
        // Duyệt tuần tự qua từng khóa chuẩn trong `POWER_KEYS` (`power`, `state`, `status`, `switch`, `alert`) để tìm giá trị trạng thái:
        for (String key : POWER_KEYS) {
            Object val = payload.get(key); // Lấy giá trị thô gắn với khóa `key` (có thể là `String`, `Boolean`, `Integer` hoặc `null` nếu payload không dùng khóa này).
            // Chỉ xử lý khi khóa `key` thực sự tồn tại và có giá trị khác `null` trong map `payload`:
            if (val != null) {
                // Chuyển đổi an toàn giá trị bất kỳ (`Boolean`, `Number`, `String`) sang chuỗi, xóa khoảng trắng thừa bằng `.trim()` và đưa về chữ HOA để khớp `ON_VALUES`.
                String str = String.valueOf(val).trim().toUpperCase();
                // Kiểm tra chuỗi đã chuẩn hóa có nằm trong tập `ON_VALUES` (`ON`, `TRUE`, `1`, `BEEP`, `OPEN`, `ACTIVE`) hay không:
                if (ON_VALUES.contains(str)) {
                    return true; // Chỉ cần một khóa khớp tập giá trị BẬT là kết luận ngay đây là lệnh BẬT và trả về `true`.
                }
            }
        }
        // Trường hợp đặc biệt cho thiết bị Servo (cửa, rèm, van xoay) không dùng từ khóa ON/OFF mà truyền góc quay qua khóa `"angle"`:
        Object angleVal = payload.get("angle");
        // Nếu payload có chứa khóa `"angle"` với giá trị khác `null`, thử phân tích thành số thực để xác định góc mở:
        if (angleVal != null) {
            try { // Bọc khối `Double.parseDouble` trong `try-catch` để dữ liệu JSON lỗi định dạng (ví dụ `"angle": "abc"`) không làm sập toàn bộ job tính năng lượng.
                // Cắt khoảng trắng rồi ép kiểu sang `double`; nếu góc quay lớn hơn `0` độ (ví dụ 45, 90, 180) thì coi như thiết bị đang được mở/hoạt động (`ON`):
                if (Double.parseDouble(String.valueOf(angleVal).trim()) > 0) {
                    return true; // Trả về `true` xác nhận lệnh mở Servo tương đương trạng thái BẬT.
                }
            } catch (NumberFormatException ignored) { // Bắt và bỏ qua ngoại lệ `NumberFormatException` khi giá trị `"angle"` không thể chuyển thành số hợp lệ, tiếp tục trả về `false` bên dưới.
            }
        }
        // Nếu đã kiểm tra hết mọi khóa trong `POWER_KEYS` và khóa `"angle"` mà không khớp dấu hiệu bật nào, trả về `false`.
        return false;
    }

    // Kiểm tra xem `payload` của một bản ghi `ActionLog` có đại diện cho lệnh TẮT thiết bị (hoặc đóng góc Servo <= 0) hay không:
    public static boolean isPowerOffCommand(Map<String, Object> payload) {
        // Guard clause: payload `null` hoặc rỗng không thể là lệnh tắt hợp lệ, trả về `false` ngay lập tức.
        if (payload == null || payload.isEmpty()) {
            return false; // Ngăn truy cập vào map rỗng và thoát sớm khỏi hàm phân loại lệnh tắt.
        }
        // Duyệt qua toàn bộ 5 khóa trạng thái trong `POWER_KEYS` tương tự hàm `isPowerOnCommand` để phát hiện tín hiệu tắt:
        for (String key : POWER_KEYS) {
            Object val = payload.get(key); // Tra cứu giá trị tương ứng với khóa `key` trong `commandPayload`.
            // Bỏ qua các khóa không có mặt hoặc mang giá trị `null`:
            if (val != null) {
                // Chuyển giá trị sang chuỗi chuẩn hóa (`.trim().toUpperCase()`) để đối chiếu không phân biệt kiểu chữ (`"off"`, `false`, `0`...).
                String str = String.valueOf(val).trim().toUpperCase();
                // Nếu chuỗi chuẩn hóa nằm trong tập `OFF_VALUES` (`OFF`, `FALSE`, `0`, `SILENT`, `CLOSE`, `CLOSED`, `INACTIVE`):
                if (OFF_VALUES.contains(str)) {
                    return true; // Xác nhận đây là lệnh TẮT để `ActionLogRuntimeCalculator` đóng chu kỳ chạy đang mở.
                }
            }
        }
        // Kiểm tra thêm khóa `"angle"` dành cho thiết bị Servo để nhận diện lệnh đóng hoàn toàn (góc quay về `0` hoặc nhỏ hơn `0`):
        Object angleVal = payload.get("angle");
        // Nếu tồn tại khóa `"angle"` khác `null`, tiến hành ép kiểu sang `double`:
        if (angleVal != null) {
            try { // Bảo vệ phép ép kiểu số thực bằng `try-catch` nhằm cô lập lỗi dữ liệu bẩn của một bản ghi log đơn lẻ.
                // Nếu giá trị góc quay `<= 0` (ví dụ `angle = 0` khi đóng cửa/van), coi đây là lệnh đưa thiết bị về trạng thái nghỉ (`OFF`):
                if (Double.parseDouble(String.valueOf(angleVal).trim()) <= 0) {
                    return true; // Trả về `true` xác nhận lệnh đóng Servo tương đương lệnh TẮT.
                }
            } catch (NumberFormatException ignored) { // Bỏ qua an toàn nếu `"angle"` chứa chuỗi không phải số hợp lệ để không làm gián đoạn vòng lặp duyệt log.
            }
        }
        // Không phát hiện dấu hiệu tắt nào từ `POWER_KEYS` lẫn `"angle"`, trả về `false`.
        return false;
    }

    // Phân loại nguồn gốc hành động (`actionType`) xem có phải do hệ thống tự động hóa (Rule Engine) kích hoạt hay không:
    public static boolean isAutomated(String actionType) {
        // Nếu `actionType` bị `null` (ví dụ log thiếu metadata nguồn), mặc định coi là không phải tự động (`false`) để tránh thống kê nhầm vào `autoRuntimeSeconds`.
        if (actionType == null) {
            return false; // Trả về `false` an toàn trước khi gọi `.trim().toUpperCase()` nhằm tránh `NullPointerException`.
        }
        // Chuẩn hóa chuỗi `actionType` bằng cách cắt khoảng trắng và chuyển thành chữ HOA (xử lý đồng nhất `"automated"`, `"AUTOMATED"`, `"rule_engine"`...).
        String normalized = actionType.trim().toUpperCase();
        // Trả về `true` nếu chuỗi bằng `"AUTOMATED"` hoặc bắt đầu bằng tiền tố `"RULE"` (bao phủ các biến thể như `RULE`, `RULE_ENGINE`), ngược lại trả về `false` (`MANUAL`).
        return "AUTOMATED".equals(normalized) || normalized.startsWith("RULE");
    }
}
```

---

## 4. `EnergyMetricSupport.java` — Công suất 4 tầng, Đơn giá, Format giờ & kWh

```java
// ============================================================================
// CỤM PACKAGE & IMPORT: Khai báo package `support` và các Entity/hằng số cần thiết để quy đổi chỉ số năng lượng
// Móc nối: Liên kết Entity `Device`, `DeviceTemplate`, `System` với `EnergyCostCalculator.DEFAULT_UNIT_PRICE` để chuẩn hóa cách tính Watts, giá điện, kWh và chuỗi hiển thị.
// ============================================================================
package com.iot.platform.modules.telemetry.energy.support; // Đặt trong package `telemetry.energy.support` làm bộ hàm thuần dùng chung cho toàn module năng lượng.

import java.math.BigDecimal; // Nhập `BigDecimal` để biểu diễn chính xác công suất (W), đơn giá điện (VND/kWh) và sản lượng tiêu thụ (kWh).
import java.math.RoundingMode; // Nhập `RoundingMode` để làm tròn `HALF_UP` tới 4 chữ số thập phân khi quy đổi sang kWh.
import java.util.List; // Nhập `List` để lưu danh sách khóa JSON theo đúng thứ tự ưu tiên tìm kiếm bên trong `Device.attributes`.

import com.iot.platform.modules.device.device.Device; // Nhập Entity `Device` để đọc trường `powerOverrideWatts` (tầng 1) và map JSONB `attributes` (tầng 2).
import com.iot.platform.modules.device.template.DeviceTemplate; // Nhập Entity `DeviceTemplate` để đọc công suất định mức mặc định `ratedPowerWatts` (tầng 3).
import com.iot.platform.modules.system.system.System; // Nhập Entity `System` (lưu ý trùng tên `java.lang.System`) để đọc đơn giá điện `electricityPricePerKwh` của ngôi nhà.
import com.iot.platform.modules.telemetry.energy.EnergyCostCalculator; // Nhập `EnergyCostCalculator` để tái sử dụng hằng số đơn giá mặc định `DEFAULT_UNIT_PRICE` (`2500`).

/**
 * Pure helper methods for formatting runtime, resolving effective device power (Watts),
 * resolving system electricity unit price, and converting runtime seconds to kWh.
 */
// ============================================================================
// CỤM KHAI BÁO LỚP `EnergyMetricSupport`, DANH SÁCH KHÓA CÔNG SUẤT & CONSTRUCTOR RIÊNG TƯ
// Móc nối: Gom toàn bộ quy tắc chuyển đổi đơn vị đo lường và chuỗi hiển thị về một nguồn chân lý duy nhất (Single Source of Truth).
// ============================================================================
public final class EnergyMetricSupport { // Khai báo lớp `final` chứa thuần các phương thức `static` xử lý công suất, đơn giá, định dạng giờ và tính kWh.

    // Khai báo danh sách bất biến `ATTRIBUTE_POWER_KEYS` theo thứ tự ưu tiên từ camelCase chuẩn mới đến snake_case/tên ngắn cũ trong JSONB `Device.attributes`:
    private static final List<String> ATTRIBUTE_POWER_KEYS =
            List.of("ratedPowerWatts", "rated_power_watts", "powerWatts", "power"); // Lần lượt thử camelCase chuẩn, snake_case từ DB/firmware, rồi tên viết tắt để tương thích mọi thế hệ template thiết bị.

    // Khai báo constructor `private` rỗng để ngăn khởi tạo đối tượng `EnergyMetricSupport`, vì toàn bộ phương thức đều là hàm thuần `static`.
    private EnergyMetricSupport() {}

    // ========================================================================
    // CỤM HÀM 1: ĐỊNH DẠNG THỜI GIAN CHẠY (`formatRuntime`) KHỚP 1-1 VỚI FRONTEND
    // ========================================================================

    // Định dạng tổng số giây `seconds` thành chuỗi `"Xh YYm"` (nếu tròn phút) hoặc `"Xh YYm ZZs"` (nếu có lẻ giây) để khớp 100% với bộ đếm live ở Frontend:
    public static String formatRuntime(Long seconds) {
        // Nếu tham số `seconds` bị `null` hoặc `<= 0L` (thiết bị chưa chạy giây nào trong kỳ), trả về chuỗi chuẩn `"0h 00m"` ngay lập tức:
        if (seconds == null || seconds <= 0L) {
            return "0h 00m"; // Chuỗi mặc định thống nhất hiển thị cho thiết bị không hoạt động, tránh trả về `"0h 00m 00s"` gây rối mắt.
        }
        long hours = seconds / 3600L; // Chia lấy nguyên cho `3600L` (số giây trong 1 giờ) để lấy tổng số giờ (có thể > 24h nếu cộng dồn nhiều ngày/tháng).
        long minutes = (seconds % 3600L) / 60L; // Lấy phần dư của phép chia giờ (`seconds % 3600L`) rồi chia nguyên cho `60L` để ra số phút trong khoảng `0..59`.
        long secs = seconds % 60L; // Lấy phần dư chia cho `60L` để ra số giây lẻ còn lại trong khoảng `0..59`.
        // Nếu số giây lẻ bằng `0` (tròn phút, hoặc dữ liệu lịch sử tính theo phút), bỏ phần `ZZs` cho gọn theo định dạng `"%dh %02dm"`:
        if (secs == 0L) {
            return String.format("%dh %02dm", hours, minutes); // Dùng `%02dm` để luôn đệm số `0` phía trước khi `minutes < 10` (ví dụ `"2h 05m"`).
        }
        // Khi có giây lẻ (`secs > 0`), định dạng đầy đủ cả giờ, phút và giây (`"%dh %02dm %02ds"`) để phản ánh chính xác thời gian bật từng giây:
        return String.format("%dh %02dm %02ds", hours, minutes, secs);
    }

    // ========================================================================
    // CỤM HÀM 2: XÁC ĐỊNH CÔNG SUẤT HIỆU DỤNG THEO 4 TẦNG ƯU TIÊN (`resolveEffectiveWatts`)
    // ========================================================================

    // Tìm công suất thực tế (đơn vị Watts) của một thiết bị `dev` kèm mẫu `tmpl` theo chuỗi fallback 4 tầng ưu tiên:
    public static BigDecimal resolveEffectiveWatts(Device dev, DeviceTemplate tmpl) {
        // Tầng ưu tiên 1: Kiểm tra trường `powerOverrideWatts` ghi đè trực tiếp trên Entity `Device`; chỉ dùng khi khác `null` và lớn hơn `0`:
        if (dev.getPowerOverrideWatts() != null && dev.getPowerOverrideWatts().compareTo(BigDecimal.ZERO) > 0) {
            return dev.getPowerOverrideWatts(); // Trả về ngay giá trị override do chủ nhà tự đo/nhập riêng cho thiết bị thực tế (ví dụ bóng đèn thay loại khác công suất mẫu).
        }
        // Tầng ưu tiên 2: Nếu không có `powerOverrideWatts` hợp lệ, kiểm tra trong map JSONB `dev.getAttributes()` (hỗ trợ cấu hình động từ onboarding/AI):
        if (dev.getAttributes() != null) {
            // Duyệt qua từng khóa trong `ATTRIBUTE_POWER_KEYS` theo thứ tự ưu tiên cố định (`ratedPowerWatts` -> `rated_power_watts` -> `powerWatts` -> `power`):
            for (String key : ATTRIBUTE_POWER_KEYS) {
                Object val = dev.getAttributes().get(key); // Lấy giá trị thô gắn với khóa `key` trong JSONB `attributes` (có thể là `Number` hoặc `String`).
                // Chỉ thử phân tích khi giá trị tồn tại và khác `null`:
                if (val != null) {
                    try { // Bọc `new BigDecimal(...)` trong `try-catch` để đề phòng trường hợp dữ liệu JSON trong `attributes` chứa chuỗi không phải số.
                        BigDecimal parsed = new BigDecimal(String.valueOf(val).trim()); // Ép sang chuỗi, xóa khoảng trắng rồi khởi tạo `BigDecimal` giữ nguyên độ chính xác thập phân.
                        // Chỉ chấp nhận công suất dương (`> 0`), tránh lấy nhầm giá trị `0` hoặc số âm do dữ liệu cấu hình lỗi:
                        if (parsed.compareTo(BigDecimal.ZERO) > 0) {
                            return parsed; // Trả về ngay công suất hợp lệ đầu tiên tìm thấy theo thứ tự khóa ưu tiên.
                        }
                    } catch (Exception ignored) { // Bỏ qua mọi ngoại lệ parse số (`NumberFormatException`...) để tiếp tục thử khóa kế tiếp hoặc rơi xuống Tầng 3.
                    }
                }
            }
        }
        // Tầng ưu tiên 3: Nếu cả `powerOverrideWatts` và `attributes` đều không có số dương, rơi về công suất định mức chuẩn của `DeviceTemplate` (khi `tmpl` và `ratedPowerWatts > 0`):
        if (tmpl != null
                && tmpl.getRatedPowerWatts() != null // Đảm bảo mẫu thiết bị có khai báo trường `ratedPowerWatts` khác `null`.
                && tmpl.getRatedPowerWatts().compareTo(BigDecimal.ZERO) > 0) { // Đảm bảo công suất định mức của template lớn hơn `0` W.
            return tmpl.getRatedPowerWatts(); // Trả về công suất định mức từ `DeviceTemplate`.
        }
        // Tầng ưu tiên 4 (mặc định an toàn): Nếu không xác định được công suất từ cả 3 nguồn trên, trả về `BigDecimal.ZERO` (0 W) để tính ra 0 kWh thay vì gây `NullPointerException`.
        return BigDecimal.ZERO;
    }

    // ========================================================================
    // CỤM HÀM 3: XÁC ĐỊNH ĐƠN GIÁ ĐIỆN (`resolveUnitPrice`) & QUY ĐỔI KWH (`calculateKwh`)
    // ========================================================================

    // Lấy đơn giá điện hiệu lực (VND/kWh) từ thực thể `System`; nếu thiếu hoặc không hợp lệ thì dùng hằng số mặc định `2500` VND/kWh:
    public static BigDecimal resolveUnitPrice(System system) {
        // Kiểm tra `system` khác `null`, trường `electricityPricePerKwh` khác `null` và có giá trị dương (`> 0`):
        if (system != null
                && system.getElectricityPricePerKwh() != null // Tránh `NullPointerException` khi ngôi nhà legacy chưa thiết lập đơn giá điện.
                && system.getElectricityPricePerKwh().compareTo(BigDecimal.ZERO) > 0) { // Chỉ nhận đơn giá dương, bỏ qua giá trị 0 hoặc âm.
            return system.getElectricityPricePerKwh(); // Trả về đơn giá điện phẳng riêng của `System` này.
        }
        // Nếu `system == null` hoặc đơn giá chưa cài đặt/`<= 0`, trả về `EnergyCostCalculator.DEFAULT_UNIT_PRICE` (`2500` VND/kWh).
        return EnergyCostCalculator.DEFAULT_UNIT_PRICE;
    }

    // Quy đổi tổng thời gian bật (`runtimeSeconds`) và công suất (`effectiveWatts`) thành sản lượng điện tiêu thụ `kWh` (làm tròn 4 chữ số thập phân):
    public static BigDecimal calculateKwh(long runtimeSeconds, BigDecimal effectiveWatts) {
        // Guard clause: nếu thời gian chạy `<= 0` hoặc công suất bị `null` hay `<= 0` thì sản lượng điện chắc chắn bằng `0`:
        if (runtimeSeconds <= 0L || effectiveWatts == null || effectiveWatts.compareTo(BigDecimal.ZERO) <= 0) {
            return BigDecimal.ZERO.setScale(4, RoundingMode.HALF_UP); // Chuẩn hóa `0.0000` (4 chữ số thập phân) khớp cột `total_kwh NUMERIC(12, 4)` trong DB.
        }
        double hoursOn = runtimeSeconds / 3600.0; // Chia cho `3600.0` (số thực) để quy đổi tổng số giây chạy sang số giờ chạy chính xác (ví dụ `1800s -> 0.5h`).
        // Áp dụng công thức vật lý `kWh = (giờ * Watt) / 1000.0`, bọc kết quả vào `BigDecimal.valueOf(...)` và làm tròn 4 chữ số thập phân theo `HALF_UP`:
        return BigDecimal.valueOf((hoursOn * effectiveWatts.doubleValue()) / 1000.0)
                .setScale(4, RoundingMode.HALF_UP); // Giữ độ chính xác tới 0.0001 kWh (tức 0.1 Wh) để thiết bị công suất nhỏ chạy vài phút vẫn không bị làm tròn về 0 quá sớm.
    }
}
```

---

## 5. `ActionLogRuntimeCalculator.java` — Thuật toán ghép cặp `ON → OFF` & kẹp LWT

```java
// ============================================================================
// CỤM PACKAGE & IMPORT: Khai báo package `support`, các kiểu thời gian SQL/Java và Entity `ActionLog`
// Móc nối: Lớp động cơ thuần domain (`pure domain engine`), nhận dữ liệu đã truy vấn từ `ActionLogRepository` và trả về `DayRuntimeResult` cho tầng Service.
// ============================================================================
package com.iot.platform.modules.telemetry.energy.support; // Đặt cùng package `telemetry.energy.support` với `EnergyCommandClassifier` để gọi trực tiếp các hàm phân loại lệnh.

import java.sql.Timestamp; // Nhập `java.sql.Timestamp` khớp kiểu cột `created_at` của `ActionLog`, dùng chuyển đổi `LocalDate` sang mốc mili-giây `00:00:00` đầu và cuối ngày.
import java.time.LocalDate; // Nhập `LocalDate` đại diện cho một ngày dương lịch cần tính toán (ví dụ hôm nay cho thống kê live hoặc hôm qua cho cronjob tổng hợp).
import java.util.List; // Nhập `List` chứa danh sách các bản ghi `ActionLog` phát sinh trong ngày `date` (đã sắp xếp tăng dần theo `createdAt`).
import java.util.Optional; // Nhập `Optional` bọc `lastPriorLog` (log cuối trước `00:00:00`) và `fallbackLastLogOpt` (log mới nhất toàn lịch sử cho kịch bản fallback).

import com.iot.platform.modules.telemetry.actionlog.ActionLog; // Nhập Entity `ActionLog` chứa `commandPayload`, `actionType` và `createdAt` làm đầu vào cho thuật toán ghép cặp.

/**
 * Pure domain calculation engine that pairs ON -> OFF ActionLog intervals within a day.
 * Handles:
 * - Multiple completed ON -> OFF cycles within the day (with debouncing of duplicate commands).
 * - Cross-midnight ON sessions inherited from the previous day.
 * - Currently open ON sessions up to min(nowMillis, endOfDay).
 * - Continuous ON streak duration for over-runtime alert detection.
 */
// ============================================================================
// CỤM KHAI BÁO LỚP `ActionLogRuntimeCalculator`, HẰNG SỐ NGÀY, CONSTRUCTOR & RECORD KẾT QUẢ `DayRuntimeResult`
// Móc nối: Xử lý 4 bài toán hóc búa của IoT thực tế: vắt qua nửa đêm, khử nhiễu bấm đúp, kẹp offline LWT và đếm chuỗi bật liên tục cảnh báo quên tắt.
// ============================================================================
public final class ActionLogRuntimeCalculator { // Khai báo lớp `final` thuần logic, không giữ trạng thái hay dependency Spring/Repository nào.

    // Hằng số trần số giây tối đa trong một ngày (`24 * 3600 = 86400L`), dùng để kẹp biên bảo vệ tổng thời gian chạy trong 1 ngày không bao giờ vượt quá 24 giờ.
    private static final long MAX_SECONDS_PER_DAY = 86400L;

    // Khai báo constructor `private` rỗng ngăn khởi tạo đối tượng vì mọi phương thức đều là `static`.
    private ActionLogRuntimeCalculator() {}

    // Khai báo Java `record` bất biến `DayRuntimeResult` đóng gói toàn bộ 5 chỉ số đầu ra cho một thiết bị trong một ngày:
    public record DayRuntimeResult(
            long runtimeSeconds, // Tổng số giây thiết bị bật trong riêng khung giờ `[00:00, 24:00)` của ngày `date` (đã kẹp trần 86.400s).
            long autoRuntimeSeconds, // Số giây nằm trong `runtimeSeconds` mà chu kỳ bật được kích hoạt bởi nguồn tự động (`AUTOMATED` / `RULE*`).
            boolean isCurrentlyOn, // Cờ báo thiết bị hiện tại còn đang bật hay không (bị hạ xuống `false` nếu Gateway đang offline để UI không chạy đồng hồ live ảo).
            long currentOnDurationSeconds, // Tổng số giây của chuỗi bật liên tục hiện tại (có thể cộng dồn qua nhiều ngày) để đối chiếu ngưỡng cảnh báo `max_on_minutes`.
            boolean hasActivity) {} // Cờ cho biết ngày `date` có ghi nhận hoạt động bật/log nào hay không, giúp tầng Service quyết định có cần lưu/hiển thị thiết bị hay không.

    // ========================================================================
    // CỤM HÀM `pairDayLogs`: OVERLOAD TƯƠNG THÍCH CŨ (5 THAM SỐ) & HÀM CHÍNH ĐẦY ĐỦ NGỮ CẢNH GATEWAY (7 THAM SỐ)
    // ========================================================================

    // Overload 5 tham số giữ nguyên chữ ký cũ (chủ yếu cho unit test không mô phỏng trạng thái Gateway), mặc định Gateway đang online (`true`) và không có mốc `lastActive` (`null`):
    public static DayRuntimeResult pairDayLogs(
            LocalDate date, // Ngày cần tính toán thống kê thời gian chạy.
            Optional<ActionLog> lastPriorLog, // Bản ghi log gần nhất trước `00:00:00` của ngày `date` (dùng kiểm tra phiên bật vắt qua nửa đêm).
            List<ActionLog> dayLogs, // Danh sách log trong ngày `date` theo thứ tự thời gian tăng dần (`createdAt ASC`).
            Optional<ActionLog> fallbackLastLogOpt, // Bản ghi log mới nhất dự phòng dùng khi cả `dayLogs` và `lastPriorLog` đều rỗng.
            long nowMillis) { // Mốc thời gian hiện tại (epoch milliseconds) dùng đóng phiên đang mở cho ngày hôm nay.
        // Ủy thác toàn bộ về hàm 7 tham số với `controllerOnline = true` và `controllerLastActiveMillis = null` để tránh nhân đôi thuật toán.
        return pairDayLogs(date, lastPriorLog, dayLogs, fallbackLastLogOpt, nowMillis, true, null);
    }

    // Hàm ghép cặp chính thức nhận đầy đủ trạng thái kết nối của ESP32 Gateway (`controllerOnline`, `controllerLastActiveMillis`) để áp dụng LWT Guard Cap:
    public static DayRuntimeResult pairDayLogs(
            LocalDate date, // Ngày dương lịch cần tính toán `[startOfDay, endOfDay)`.
            Optional<ActionLog> lastPriorLog, // Bản ghi `ActionLog` cuối cùng có `createdAt < startOfDay` (nếu có) để kế thừa trạng thái qua nửa đêm.
            List<ActionLog> dayLogs, // Toàn bộ `ActionLog` phát sinh trong ngày `date`, bắt buộc đã sort tăng dần theo `createdAt`.
            Optional<ActionLog> fallbackLastLogOpt, // Tùy chọn log mới nhất toàn lịch sử dùng cho nhánh fallback khi không có `lastPriorLog` lẫn `dayLogs`.
            long nowMillis, // Mốc thời gian hiện tại (epoch ms) dùng chặn trên cho phiên bật còn đang mở.
            boolean controllerOnline, // Trạng thái online/offline hiện tại của Controller/Gateway quản lý thiết bị (cập nhật qua MQTT LWT/heartbeat).
            Long controllerLastActiveMillis) { // Mốc thời gian `lastActive` cuối cùng của Gateway trước khi mất kết nối (có thể `null` nếu chưa từng ghi nhận).

        // Quy đổi `00:00:00` của ngày `date` và `00:00:00` của ngày `date + 1` sang `Timestamp` theo múi giờ JVM để lấy biên mili-giây chính xác:
        Timestamp startOfDay = Timestamp.valueOf(date.atStartOfDay()); // Mốc bắt đầu ngày `date` (ví dụ `2026-10-22 00:00:00.000`).
        Timestamp endOfDay = Timestamp.valueOf(date.plusDays(1).atStartOfDay()); // Mốc kết thúc ngày `date` (tức `00:00:00.000` ngày hôm sau).

        // Kiểm tra xem ngay trước `00:00:00` thiết bị có đang ở trạng thái BẬT sẵn từ ngày hôm trước hay không:
        boolean hasPriorOn = lastPriorLog.isPresent() // Đảm bảo tồn tại ít nhất một bản ghi log trước thời điểm `startOfDay`.
                && EnergyCommandClassifier.isPowerOnCommand(lastPriorLog.get().getCommandPayload()); // Chỉ thừa kế phiên qua đêm nếu bản ghi cuối cùng trước nửa đêm là lệnh BẬT.

        // NHÁNH CHÍNH: Thực thi thuật toán quét dòng thời gian khi trong ngày có ít nhất 1 log HOẶC thiết bị đang bật sẵn từ trước nửa đêm (`hasPriorOn`):
        if ((dayLogs != null && !dayLogs.isEmpty()) || hasPriorOn) {
            boolean currentlyOn = false; // Biến trạng thái máy hữu hạn (state machine) theo dõi tại điểm thời gian đang duyệt thiết bị đang BẬT (`true`) hay TẮT (`false`).
            String currentActionType = "MANUAL"; // Lưu nguồn kích hoạt (`MANUAL`/`AUTOMATED`) của phiên bật hiện tại để cộng đúng vào `totalAutoRuntimeSeconds` khi đóng phiên.
            long currentSegmentStartMillis = startOfDay.getTime(); // Mốc bắt đầu của đoạn bật TRONG NGÀY `date` (mặc định là `00:00:00` nếu thừa kế từ hôm qua).
            long continuousOnStartMillis = startOfDay.getTime(); // Mốc bắt đầu của chuỗi bật LIÊN TỤC (có thể lùi về hôm qua hoặc nhiều ngày trước để phục vụ cảnh báo quên tắt).

            // Nếu lúc `00:00:00` thiết bị đang bật sẵn từ ngày trước (`hasPriorOn == true`), khởi tạo trạng thái mở đầu ngày là đang BẬT:
            if (hasPriorOn) {
                currentlyOn = true; // Đánh dấu thiết bị đã đang chạy ngay từ giây đầu tiên `00:00:00` của ngày `date`.
                currentActionType = lastPriorLog.get().getActionType(); // Kế thừa loại nguồn (`MANUAL` hay `AUTOMATED`/`RULE`) từ chính lệnh bật gốc của ngày hôm trước.
                // Nếu bản ghi `lastPriorLog` có `createdAt` hợp lệ, giữ nguyên timestamp bật gốc đó cho `continuousOnStartMillis` để chuỗi bật liên tục không bị reset về 0 lúc nửa đêm:
                if (lastPriorLog.get().getCreatedAt() != null) {
                    continuousOnStartMillis = lastPriorLog.get().getCreatedAt().getTime(); // Ví dụ bật từ 22:00 hôm qua -> lúc 01:00 sáng nay chuỗi liên tục là 3 tiếng, còn trong ngày hôm nay là 1 tiếng.
                }
            }

            long totalRuntimeSeconds = 0L; // Biến tích lũy tổng số giây chạy của tất cả các chu kỳ trong ngày `date`.
            long totalAutoRuntimeSeconds = 0L; // Biến tích lũy tổng số giây chạy của riêng các chu kỳ do Rule tự động kích hoạt trong ngày `date`.

            // Duyệt tuần tự từng bản ghi `ActionLog` trong `dayLogs` (nếu danh sách khác `null`) để ghép cặp `ON -> OFF`:
            if (dayLogs != null) {
                for (ActionLog logEntry : dayLogs) { // Lặp qua từng sự kiện điều khiển phát sinh trong ngày theo đúng thứ tự thời gian tăng dần.
                    // Bỏ qua an toàn nếu gặp bản ghi dữ liệu bất thường không có `createdAt`, tránh `NullPointerException` khi gọi `.getTime()`:
                    if (logEntry.getCreatedAt() == null) {
                        continue; // Chuyển sang bản ghi kế tiếp trong danh sách `dayLogs`.
                    }
                    boolean isTurnOn = EnergyCommandClassifier.isPowerOnCommand(logEntry.getCommandPayload()); // Phân loại xem log này có phải lệnh BẬT (`ON`) hay không.
                    boolean isTurnOff = EnergyCommandClassifier.isPowerOffCommand(logEntry.getCommandPayload()); // Phân loại xem log này có phải lệnh TẮT (`OFF`) hay không.
                    long logMillis = logEntry.getCreatedAt().getTime(); // Trích xuất mốc thời gian xảy ra lệnh ở đơn vị epoch milliseconds.

                    // Trường hợp 1: Thiết bị đang BẬT (`currentlyOn == true`) và gặp lệnh TẮT (`isTurnOff == true`) -> Hoàn tất 1 cặp `ON -> OFF`:
                    if (currentlyOn && isTurnOff) {
                        long segmentEndMillis = Math.min(logMillis, endOfDay.getTime()); // Kẹp điểm kết thúc không vượt quá `endOfDay` đề phòng trường hợp biên thời gian.
                        long segSeconds = Math.max(0L, (segmentEndMillis - currentSegmentStartMillis) / 1000L); // Tính thời lượng đoạn (giây), chặn dưới `0L` đề phòng lệch đồng hồ nhẹ.
                        totalRuntimeSeconds += segSeconds; // Cộng dồn thời lượng đoạn vừa đóng vào tổng thời gian chạy trong ngày.
                        // Nếu chu kỳ bật vừa đóng được khởi phát từ nguồn tự động (`AUTOMATED` hoặc `RULE*`), cộng dồn luôn vào `totalAutoRuntimeSeconds`:
                        if (EnergyCommandClassifier.isAutomated(currentActionType)) {
                            totalAutoRuntimeSeconds += segSeconds; // Phân tách chính xác tỷ lệ thời gian chạy tự động vs thủ công cho biểu đồ Dashboard.
                        }
                        currentlyOn = false; // Đóng phiên bật hiện tại; nếu sau đó gặp thêm lệnh `OFF` trùng lặp (debounce), điều kiện `currentlyOn && isTurnOff` sẽ là `false` nên tự động bỏ qua.
                    } else if (!currentlyOn && isTurnOn) { // Trường hợp 2: Thiết bị đang TẮT (`!currentlyOn`) và gặp lệnh BẬT (`isTurnOn`) -> Mở chu kỳ bật mới (nếu đang bật mà gặp `ON` trùng sẽ tự động bỏ qua -> debounce!):
                        currentlyOn = true; // Chuyển trạng thái máy hữu hạn sang ĐANG BẬT.
                        currentSegmentStartMillis = Math.max(logMillis, startOfDay.getTime()); // Ghi nhận mốc bắt đầu trong ngày (kẹp dưới tại `startOfDay` cho an toàn tuyệt đối).
                        continuousOnStartMillis = logMillis; // Bắt đầu đếm một chuỗi bật liên tục mới từ đúng thời điểm nhấn bật.
                        currentActionType = logEntry.getActionType(); // Lưu nguồn điều khiển của lệnh bật mới này để lát nữa khi đóng cặp biết có tính vào `autoRuntimeSeconds` hay không.
                    }
                }
            }

            // Sau khi duyệt hết `dayLogs`, xử lý trường hợp thiết bị VẪN CÒN ĐANG BẬT (`currentlyOn == true`, tức chưa có lệnh `OFF` đóng lại trong ngày):
            long currentOnDurationSeconds = 0L; // Khởi tạo thời lượng chuỗi bật liên tục hiện tại bằng `0L` (chỉ > 0 nếu đang bật và Gateway online).
            // Nếu sau khi duyệt hết log trong ngày mà thiết bị vẫn đang ở trạng thái BẬT (`currentlyOn == true`), đóng tạm phiên mở tại mốc hiệu lực:
            if (currentlyOn) {
                // Áp dụng LWT Guard Cap: nếu Gateway đang OFFLINE và có mốc `controllerLastActiveMillis`, kẹp thời điểm kết thúc phiên mở tại `min(nowMillis, controllerLastActiveMillis)` để không tính oan giờ chạy ảo khi Gateway mất điện/rớt mạng:
                long effectiveOpenEndMillis = (!controllerOnline && controllerLastActiveMillis != null)
                        ? Math.min(nowMillis, controllerLastActiveMillis) // Lấy mốc nhỏ hơn giữa hiện tại và lần cuối Gateway còn sống (`lastActive`).
                        : nowMillis; // Nếu Gateway vẫn đang online (hoặc chưa có mốc `lastActive`), cho phép tính phiên mở kéo dài tới `nowMillis`.
                // Kẹp tiếp điểm kết thúc với `endOfDay`: với ngày quá khứ (`yesterday`), `nowMillis > endOfDay` nên đoạn phải dừng đúng lúc `24:00:00` để phần sang ngày mới được tính cho ngày hôm sau:
                long segmentEndMillis = Math.min(effectiveOpenEndMillis, endOfDay.getTime());
                // Chỉ cộng thêm thời lượng nếu điểm kết thúc hiệu lực thực sự nằm sau điểm bắt đầu đoạn:
                if (segmentEndMillis > currentSegmentStartMillis) {
                    long segSeconds = (segmentEndMillis - currentSegmentStartMillis) / 1000L; // Quy đổi phần thời gian phiên mở trong ngày từ mili-giây sang giây nguyên.
                    totalRuntimeSeconds += segSeconds; // Cộng dồn vào tổng số giây chạy của ngày `date`.
                    // Tương tự cặp đã đóng, kiểm tra nguồn khởi phát của phiên đang mở có phải Rule tự động không để cộng vào `totalAutoRuntimeSeconds`:
                    if (EnergyCommandClassifier.isAutomated(currentActionType)) {
                        totalAutoRuntimeSeconds += segSeconds; // Đảm bảo cả phiên chưa tắt vẫn được thống kê đúng vào tỷ trọng tự động.
                    }
                }
                // Chỉ báo `isCurrentlyOn = true` và tính `currentOnDurationSeconds` khi Gateway đang thực sự ONLINE:
                if (controllerOnline) {
                    currentOnDurationSeconds = Math.max(0L, (nowMillis - continuousOnStartMillis) / 1000L); // Tính chuỗi bật liên tục từ `continuousOnStartMillis` (có thể từ hôm qua) tới `nowMillis` để kiểm tra ngưỡng cảnh báo quên tắt.
                } else {
                    currentlyOn = false; // Nếu Gateway đang offline (LWT), hạ cờ `currentlyOn = false` để UI dừng đồng hồ đếm trực tiếp và không bắn cảnh báo giả.
                }
            }

            // Kẹp biên an toàn lần cuối: tổng thời gian trong 1 ngày không bao giờ vượt quá 86.400 giây (24h) và không âm:
            totalRuntimeSeconds = Math.min(MAX_SECONDS_PER_DAY, Math.max(0L, totalRuntimeSeconds));
            // Kẹp `totalAutoRuntimeSeconds` nằm trong khoảng `[0, totalRuntimeSeconds]` để bảo đảm tính nhất quán toán học (`auto <= total`):
            totalAutoRuntimeSeconds = Math.min(totalRuntimeSeconds, Math.max(0L, totalAutoRuntimeSeconds));

            // Đóng gói kết quả cuối cùng của nhánh chính với `hasActivity = true` (vì trong ngày có log hoặc có phiên kế thừa từ trước nửa đêm):
            return new DayRuntimeResult(
                    totalRuntimeSeconds, totalAutoRuntimeSeconds, currentlyOn, currentOnDurationSeconds, true); // Đủ 5 trường: tổng giây trong ngày, giây tự động, cờ đang bật trực tiếp, chuỗi bật liên tục và cờ có hoạt động.
        }

        // NHÁNH DỰ PHÒNG (`fallbackLastLogOpt`): Chỉ chạy khi cả `dayLogs` lẫn `lastPriorLog` đều rỗng, nhưng nơi gọi truyền vào bản ghi log mới nhất tìm được để kiểm tra phiên đang mở đặc biệt:
        if (fallbackLastLogOpt != null
                && fallbackLastLogOpt.isPresent() // Kiểm tra `Optional` có chứa bản ghi log dự phòng hay không.
                && fallbackLastLogOpt.get().getCreatedAt() != null // Bảo đảm bản ghi dự phòng có timestamp hợp lệ trước khi gọi `.getTime()`.
                // Kiểm tra tiếp xem bản ghi dự phòng này có phải là lệnh BẬT (`ON`) thông qua `EnergyCommandClassifier.isPowerOnCommand(...)`:
                && EnergyCommandClassifier.isPowerOnCommand(
                        fallbackLastLogOpt.get().getCommandPayload())) { // Chỉ xử lý nếu bản ghi dự phòng này là một lệnh BẬT (`ON`).
            long logMillis = fallbackLastLogOpt.get().getCreatedAt().getTime(); // Lấy mốc thời gian của lệnh bật dự phòng (epoch ms).
            // Vẫn áp dụng nguyên tắc LWT Guard Cap kẹp theo `controllerLastActiveMillis` nếu Gateway đang mất kết nối:
            long effectiveOpenEndMillis = (!controllerOnline && controllerLastActiveMillis != null)
                    ? Math.min(nowMillis, controllerLastActiveMillis) // Kẹp tại thời điểm Gateway mất kết nối cuối cùng để tránh cộng dồn thời gian offline.
                    : nowMillis; // Dùng thời điểm hiện tại nếu Gateway vẫn online.
            long runtimeSec = Math.max(0L, (effectiveOpenEndMillis - logMillis) / 1000L); // Tính khoảng thời gian chạy từ lúc bật đến mốc kết thúc hiệu lực (chặn dưới `0L`).
            // Nếu lệnh bật dự phòng xuất phát từ Rule tự động thì toàn bộ `runtimeSec` được tính vào `autoSec`, ngược lại bằng `0L`:
            long autoSec =
                    EnergyCommandClassifier.isAutomated(fallbackLastLogOpt.get().getActionType()) ? runtimeSec : 0L; // Gán toàn bộ `runtimeSec` cho `autoSec` khi `actionType` là `AUTOMATED`/`RULE*`, ngược lại giữ `0L`.
            boolean isLiveOn = controllerOnline; // Chỉ coi là đang bật trực tiếp (`isLiveOn`) khi Gateway còn online.
            long streakSec = isLiveOn ? runtimeSec : 0L; // Nếu đang bật trực tiếp thì chuỗi liên tục bằng `runtimeSec`, ngược lại bằng `0L`.
            return new DayRuntimeResult(runtimeSec, autoSec, isLiveOn, streakSec, runtimeSec > 0 || isLiveOn); // Trả kết quả của nhánh dự phòng, đánh dấu `hasActivity = true` nếu có thời gian chạy hoặc đang bật.
        }

        // Nhánh mặc định khi thiết bị hoàn toàn không có `lastPriorLog`, không có `dayLogs` và không có `fallbackLastLogOpt` là lệnh BẬT:
        return new DayRuntimeResult(0L, 0L, false, 0L, false); // Trả về toàn bộ chỉ số bằng `0` và các cờ bằng `false` (`hasActivity = false`).
    }
}
```
