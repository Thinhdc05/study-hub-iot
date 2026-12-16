# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `EnergyServiceImpl.java`

`EnergyServiceImpl` là lớp nghiệp vụ trung tâm của module **Phân tích Năng lượng (B11)** (`backend/src/main/java/com/iot/platform/modules/telemetry/energy/service/impl/EnergyServiceImpl.java`, 976 dòng). Lớp này làm cầu nối giữa `EnergyController` (tầng HTTP/REST cho người dùng) và `EdgeSyncServiceImpl` (luồng đồng bộ log offline từ Gateway) với 6 tầng kho dữ liệu (`DailyEnergyUsageRepository`, `ActionLogRepository`, `DeviceRepository`, `DeviceTemplateRepository`, `SpaceRepository`, `SystemRepository`, `ControllerRepository`). Toàn bộ phép tính thuần không phụ thuộc CSDL (nhận diện lệnh ON/OFF, phân loại `AUTOMATED`/`MANUAL`, ghép cặp phiên chạy trong ngày có kẹp LWT, tính Watt hiệu dụng và quy đổi kWh) được ủy thác cho bộ `support/*` (`ActionLogRuntimeCalculator`, `EnergyMetricSupport`, `EnergyCommandClassifier`) cùng `EnergyCostCalculator` / `EvnTariffCalculator`; trong khi các thao tác CRUD bảng `daily_energy_usage` dành cho `SUPER_ADMIN` được tách sang `DailyEnergyUsageServiceImpl`.

---

## 1. Package, Imports, Khai báo lớp, Dependencies & Bảo vệ quyền sở hữu / Xóa mềm / Tính giá động

```java
// Khai báo package tầng cài đặt (`impl`) của dịch vụ phân tích năng lượng (`telemetry.energy.service.impl`), tách biệt phần cài đặt nghiệp vụ khỏi interface `EnergyService`, các repository và các lớp tính toán thuần trong `support` (như `ActionLogRuntimeCalculator`, `EnergyMetricSupport`, `EnergyCommandClassifier`).
package com.iot.platform.modules.telemetry.energy.service.impl;

// ============================================================================
// CỤM IMPORT 1: Các lớp chuẩn Java (`java.math.*`, `java.sql.*`, `java.time.*`, `java.util.*`) phục vụ tính toán tài chính chính xác, cấu trúc dữ liệu lô và cắt ranh giới ngày giờ
// Móc nối: BigDecimal/RoundingMode đảm bảo phép tính kWh và tiền VND không bị sai số nhị phân; Timestamp & LocalDate cắt ranh giới 00:00 ngày; Map/Set phục vụ batch load chống N+1 query.
// ============================================================================
import java.math.BigDecimal; // Nhập kiểu số thập phân chính xác `BigDecimal` để lưu sản lượng điện (`totalKwh`), công suất (`Watts`), đơn giá điện và chi phí (`estimatedCost`), tránh hoàn toàn sai số làm tròn của `double`/`float`.
import java.math.RoundingMode; // Nhập enum `RoundingMode` để áp dụng chuẩn làm tròn `HALF_UP` (4 chữ số thập phân cho kWh, 2 chữ số thập phân cho tiền VND và tỷ lệ phần trăm `%`).
import java.sql.Timestamp; // Nhập `java.sql.Timestamp` để chuyển đổi mốc `00:00:00` đầu ngày và cuối ngày (`targetDate.atStartOfDay()`) làm tham số truy vấn cột `created_at` trong bảng `action_logs`.
import java.time.LocalDate; // Nhập `LocalDate` biểu diễn ngày thuần (`yyyy-MM-dd`) theo múi giờ JVM (`Asia/Ho_Chi_Minh`) làm khóa phân ngày trong `daily_energy_usage` và bộ lọc `from`/`to`.
import java.time.YearMonth; // Nhập `YearMonth` để xác định chính xác ngày đầu tháng (`atDay(1)`) và ngày cuối tháng (`atEndOfMonth()`, kể cả năm nhuận) cho 2 hàm tương thích ngược theo tháng (`getDeviceEnergy`, `getSystemEnergy`).
import java.util.ArrayList; // Nhập `ArrayList` để khởi tạo danh sách động có thể thêm/xóa/sắp xếp cho bảng xếp hạng `DeviceUsageResponse` và chuỗi điểm ngày `DailyUsagePoint`.
import java.util.Collections; // Nhập `Collections` để gọi `Collections.emptyList()` / `Collections.emptyMap()` trả về collection rỗng bất biến khi ngôi nhà chưa có `Space` hoặc `ACTUATOR`, tránh cấp phát thừa và `NullPointerException`.
import java.util.HashMap; // Nhập `HashMap` để gom tổng sản lượng `kWh` theo từng `deviceId` và từng `recordDate` thông qua `Map.merge(..., BigDecimal::add)` trong hàm legacy `getSystemEnergy`.
import java.util.List; // Nhập interface `List` đại diện cho danh sách có thứ tự các `Space`, `Device`, `ActionLog`, `DailyEnergyUsage` và danh sách DTO trả về cho tầng Controller.
import java.util.Map; // Nhập interface `Map` làm kiểu ánh xạ tra cứu nhanh O(1) cho `templateMap`, `controllerMap`, `spaceNameMap` và bảng tổng hợp theo thiết bị/ngày.
import java.util.Objects; // Nhập `Objects` để truyền tham chiếu hàm `Objects::nonNull` vào `.filter(...)`, loại bỏ an toàn các `templateId`, `controllerId` hoặc `totalKwh` bị `null` trước khi thu thập hoặc cộng dồn.
import java.util.Optional; // Nhập `Optional` để hứng kết quả có-hoặc-không từ các truy vấn đơn lẻ (`findByDeviceIdAndRecordDate`, `findFirstByDeviceIdAndCreatedAtLessThanOrderByCreatedAtDesc`).
import java.util.Set; // Nhập `Set` để thu thập tập hợp `UUID` không trùng lặp của `DeviceTemplate` và `Controller`, phục vụ nạp hàng loạt (`findAllById`) tránh lặp query trong vòng lặp thiết bị.
import java.util.UUID; // Nhập `UUID` (128-bit) làm kiểu định danh khóa chính cho `systemId`, `spaceId`, `deviceId`, `templateId` và `controllerId`, khớp đồng bộ với cột `uuid` trong PostgreSQL.
import java.util.stream.Collectors; // Nhập `Collectors` để dùng `.toMap(...)` và `.toSet()` chuyển đổi Stream sang `Map` tra cứu hoặc `Set` ID duy nhất một cách ngắn gọn.

// ============================================================================
// CỤM IMPORT 2: Spring Scheduling, Service Bean & Transaction Management (Quản lý lịch chạy nền và ranh giới giao dịch CSDL)
// Móc nối: @Scheduled kích hoạt job 00:05 sáng mỗi ngày; @Service đăng ký bean nghiệp vụ cho EnergyController & EdgeSyncServiceImpl; @Transactional kiểm soát ranh giới đọc/ghi DB.
// ============================================================================
import org.springframework.scheduling.annotation.Scheduled; // Nhập `@Scheduled` của Spring Task để đánh dấu `scheduleDailyEnergyCalculation()` tự động chạy theo biểu thức cron `"0 5 0 * * *"` lúc 00:05 sáng hằng ngày.
import org.springframework.stereotype.Service; // Nhập `@Service` để đăng ký `EnergyServiceImpl` là một Spring Service Bean trong ApplicationContext, cho phép `EnergyController` và `EdgeSyncServiceImpl` inject qua `EnergyService`.
import org.springframework.transaction.annotation.Transactional; // Nhập `@Transactional` để phân tách rõ transaction chỉ đọc (`readOnly = true`) cho các API thống kê và transaction đọc-ghi cho các hàm tính chốt/backfill `daily_energy_usage`.

// ============================================================================
// CỤM IMPORT 3: Enum, Ngoại lệ chuẩn & các Module lân cận (`device`, `system`, `telemetry.actionlog`, `telemetry.energy`) phục vụ tổng hợp đa tầng và kẹp LWT
// Móc nối: Kết nối dữ liệu phân cấp `System -> Space -> Device -> ActionLog -> DailyEnergyUsage` cùng trạng thái `Controller` (LWT) và `DeviceTemplate` (công suất định mức).
// ============================================================================
import com.iot.platform.common.enums.DeviceType; // Nhập enum `DeviceType` để lọc chỉ giữ `DeviceType.ACTUATOR` (đèn, quạt, bơm, còi, servo), loại bỏ cảm biến (`SENSOR`) khỏi bài toán tính sản lượng điện tiêu thụ.
import com.iot.platform.common.exception.AppException; // Nhập lớp ngoại lệ nghiệp vụ thống nhất `AppException` để `GlobalExceptionHandler` bắt và chuyển đổi sang mã lỗi HTTP JSON chuẩn.
import com.iot.platform.common.exception.ErrorCode; // Nhập enum `ErrorCode` cung cấp các mã lỗi chuẩn `SYSTEM_NOT_FOUND` (404), `DEVICE_NOT_FOUND` (404) và `FORBIDDEN` (403 chống IDOR).
import com.iot.platform.modules.device.controller.Controller; // Nhập Entity `Controller` đại diện cho ESP32 Gateway, dùng để đọc hai trường `isOnline` và `lastActive` phục vụ kẹp LWT (MT-01) khi Gateway mất kết nối.
import com.iot.platform.modules.device.controller.ControllerRepository; // Nhập `ControllerRepository` để nạp hàng loạt trạng thái `Controller` theo `Set<UUID>` (`findAllById`) hoặc nạp đơn lẻ trong hàm tính chốt 1 thiết bị.
import com.iot.platform.modules.device.device.Device; // Nhập Entity `Device` chứa `powerOverrideWatts`, `attributes`, `maxOnMinutes`, `templateId`, `controllerId`, `spaceId` và `deletedAt` phục vụ cả báo cáo lịch sử lẫn cảnh báo bật quên.
import com.iot.platform.modules.device.device.DeviceRepository; // Nhập `DeviceRepository` cung cấp cả truy vấn chuẩn và native SQL `findBySpaceIdInIncludeDeleted` để giữ lại dữ liệu tiêu thụ điện của thiết bị đã xóa mềm.
import com.iot.platform.modules.device.template.DeviceTemplate; // Nhập Entity `DeviceTemplate` lưu thông số chuẩn theo loại thiết bị, đặc biệt là `ratedPowerWatts` làm công suất mặc định khi thiết bị không đặt `powerOverrideWatts`.
import com.iot.platform.modules.device.template.DeviceTemplateRepository; // Nhập `DeviceTemplateRepository` để truy vấn hàng loạt các `DeviceTemplate` qua `findAllById(templateIds)` hoặc `findById(...)`.
import com.iot.platform.modules.system.space.Space; // Nhập Entity `Space` đại diện cho phòng/khu vực thuộc một `System`, dùng để lấy `spaceName` hiển thị bảng xếp hạng và gom danh sách `spaceIds`.
import com.iot.platform.modules.system.space.SpaceRepository; // Nhập `SpaceRepository` cung cấp `findAllBySystemIdIncludeDeleted` (bỏ qua `@SQLRestriction("deleted_at IS NULL")`) để không làm mất dữ liệu lịch sử của các phòng đã xóa mềm.
import com.iot.platform.modules.system.system.System; // Nhập Entity `System` (lưu ý trùng tên với `java.lang.System`, nên khi gọi `currentTimeMillis()` bên dưới phải viết tường minh `java.lang.System.currentTimeMillis()`).
import com.iot.platform.modules.system.system.SystemRepository; // Nhập `SystemRepository` để tìm ngôi nhà theo `systemId` và lấy `ownerId` (kiểm tra quyền) cùng `electricityPricePerKwh` (tính tiền động).
import com.iot.platform.modules.telemetry.actionlog.ActionLog; // Nhập Entity `ActionLog` lưu từng lệnh bật/tắt thô (`commandPayload`, `actionType`, `createdAt`) làm nguyên liệu đầu vào cho thuật toán ghép cặp `ON -> OFF`.
import com.iot.platform.modules.telemetry.actionlog.ActionLogRepository; // Nhập `ActionLogRepository` để truy vấn `lastPriorLog` (trước 00:00), `dayLogs` (trong ngày) và `fallbackLastLogOpt` (log gần nhất toàn lịch sử).
import com.iot.platform.modules.telemetry.energy.DailyEnergyUsage; // Nhập Entity `DailyEnergyUsage` ánh xạ tới bảng tổng hợp theo ngày `daily_energy_usage` (`deviceId`, `recordDate`, `runtimeSeconds`, `autoRuntimeSeconds`, `totalKwh`, `estimatedCost`).
import com.iot.platform.modules.telemetry.energy.DailyEnergyUsageRepository; // Nhập `DailyEnergyUsageRepository` để chạy các câu JPQL `SUM(...)` trả về 3 Interface Projection và thực hiện upsert bản ghi `DailyEnergyUsage`.
import com.iot.platform.modules.telemetry.energy.EnergyCostCalculator; // Nhập component `EnergyCostCalculator` thực hiện phép tính tiền điện theo đơn giá phẳng (`Flat Tariff`, mặc định `DEFAULT_UNIT_PRICE = 2500` VND/kWh).
import com.iot.platform.modules.telemetry.energy.EvnTariffCalculator; // Nhập component `@Deprecated` `EvnTariffCalculator` chỉ giữ lại để phục vụ endpoint tương thích ngược `/api/v1/energy/evn-pricing`.
import com.iot.platform.modules.telemetry.energy.dto.DailyEnergyPoint; // Nhập DTO điểm dữ liệu theo ngày legacy (`date`, `totalKwh`, `estimatedCost`) trả về trong `DeviceEnergyResponse` và `SystemEnergyResponse`.
import com.iot.platform.modules.telemetry.energy.dto.DailyUsagePoint; // Nhập DTO điểm chuỗi thời gian theo ngày B11 (`snake_case` qua `@JsonProperty`) trả về cho biểu đồ SVG trên Frontend.
import com.iot.platform.modules.telemetry.energy.dto.DeviceEnergyResponse; // Nhập DTO phản hồi thống kê theo tháng của 1 thiết bị cho endpoint legacy `/devices/{id}/energy`.
import com.iot.platform.modules.telemetry.energy.dto.DeviceEnergySummary; // Nhập DTO tóm tắt tỷ trọng kWh của từng thiết bị trong tháng cho endpoint legacy `/systems/{systemId}/energy`.
import com.iot.platform.modules.telemetry.energy.dto.DeviceUsageResponse; // Nhập DTO 17 trường cho bảng xếp hạng thiết bị B11 (bao gồm công suất định mức/override/hiệu dụng, live status và cờ cảnh báo `isOverRuntimeAlert`).
import com.iot.platform.modules.telemetry.energy.dto.EnergySummaryResponse; // Nhập DTO 14 trường cho 4 thẻ KPI tổng quan B11 (tổng giờ chạy, tỷ lệ tự động %, tổng kWh và chi phí ước tính VND).
import com.iot.platform.modules.telemetry.energy.dto.EvnPricingResponse; // Nhập DTO mô tả cấu hình biểu giá phẳng (`Flat Rate`, `vatRate = 0.0`, `tiers = []`) cho API legacy `getEvnPricing()`.
import com.iot.platform.modules.telemetry.energy.dto.SystemEnergyResponse; // Nhập DTO phản hồi thống kê cả nhà theo tháng cho endpoint legacy `/systems/{systemId}/energy`.
import com.iot.platform.modules.telemetry.energy.service.EnergyService; // Nhập interface `EnergyService` định nghĩa hợp đồng nghiệp vụ mà `EnergyServiceImpl` bắt buộc phải triển khai.
import com.iot.platform.modules.telemetry.energy.support.ActionLogRuntimeCalculator; // Nhập lớp tiện ích thuần `ActionLogRuntimeCalculator` chứa động cơ `pairDayLogs(...)` ghép cặp `ON -> OFF`, vắt qua 00:00 và kẹp LWT.
import com.iot.platform.modules.telemetry.energy.support.ActionLogRuntimeCalculator.DayRuntimeResult; // Nhập record `DayRuntimeResult` đóng gói 5 kết quả tính trong ngày (`runtimeSeconds`, `autoRuntimeSeconds`, `isCurrentlyOn`, `currentOnDurationSeconds`, `hasActivity`).
import com.iot.platform.modules.telemetry.energy.support.EnergyMetricSupport; // Nhập lớp tiện ích thuần `EnergyMetricSupport` xử lý định dạng giờ chạy, chọn Watt hiệu dụng 3 tầng ưu tiên, chọn đơn giá và quy đổi kWh.

// ============================================================================
// CỤM IMPORT 4: Lombok hỗ trợ Constructor Injection và SLF4J Logger lúc biên dịch (giảm boilerplate và bảo đảm bất biến dependency)
// Móc nối: `@RequiredArgsConstructor` sinh constructor 8 tham số chuẩn cho cả Spring IoC lẫn unit test cũ; `@Slf4j` tạo logger ghi dấu cronjob ban đêm và startup backfill.
// ============================================================================
import lombok.RequiredArgsConstructor; // Nhập `@RequiredArgsConstructor` để Lombok tự động sinh constructor chứa toàn bộ 8 trường `private final`, phục vụ cả Spring IoC lẫn unit test khởi tạo thủ công.
import lombok.extern.slf4j.Slf4j; // Nhập `@Slf4j` để Lombok tự động tạo biến `log` kiểu `org.slf4j.Logger` gắn với lớp `EnergyServiceImpl` phục vụ ghi log cronjob và startup catch-up.

// ============================================================================
// KHAI BÁO CLASS `EnergyServiceImpl`, DEPENDENCIES & CÁC HELPER BẢO VỆ / TRUY VẤN LỊCH SỬ
// Móc nối: Trung tâm điều phối báo cáo KPI B11, xếp hạng thiết bị, chuỗi thời gian ngày, cronjob 00:05 và startup backfill 7 ngày.
// ============================================================================
@Service // Đánh dấu `EnergyServiceImpl` là Spring Service Bean để `EnergyController`, `EdgeSyncServiceImpl` và Spring Scheduler quản lý vòng đời.
@RequiredArgsConstructor // Tự động sinh constructor 8 tham số ứng với 8 trường `private final`; đảm bảo tính bất biến (`final`) và giữ tương thích với các unit test khởi tạo `new EnergyServiceImpl(...)` bằng tay.
@Slf4j // Tự động sinh hằng `private static final Logger log = LoggerFactory.getLogger(EnergyServiceImpl.class);` để ghi nhật ký ở mức `info` (cronjob) và `warn`/`error` (lỗi từng thiết bị).
public class EnergyServiceImpl implements EnergyService { // Khai báo lớp nghiệp vụ công khai `EnergyServiceImpl` triển khai đầy đủ 7 phương thức hợp đồng của `EnergyService`.

    // ------------------------------------------------------------------------
    // CỤM 8 DEPENDENCY BẮT BUỘC (`private final`): Được tiêm qua constructor do `@RequiredArgsConstructor` sinh ra.
    // ------------------------------------------------------------------------
    private final DailyEnergyUsageRepository dailyEnergyUsageRepository; // Kho dữ liệu thao tác với bảng tổng hợp `daily_energy_usage` (chạy JPQL `SUM(...)` theo thiết bị/ngày và upsert bản ghi đã chốt).
    private final ActionLogRepository actionLogRepository; // Kho dữ liệu đọc nhật ký bật/tắt thô từ bảng `action_logs` để tính số liệu live hôm nay, chạy cronjob 00:05 và catch-up 7 ngày.
    private final DeviceRepository deviceRepository; // Kho dữ liệu truy vấn thiết bị (bao gồm hàm native SQL lấy cả thiết bị đã xóa mềm để không mất lịch sử kWh trong báo cáo quá khứ).
    private final DeviceTemplateRepository deviceTemplateRepository; // Kho dữ liệu đọc công suất định mức (`ratedPowerWatts`) của mẫu thiết bị làm fallback khi thiết bị chưa cấu hình công suất riêng.
    private final SpaceRepository spaceRepository; // Kho dữ liệu đọc danh sách phòng thuộc `System` (bao gồm cả phòng đã xóa mềm để giữ tên phòng và không đứt gãy chuỗi thiết bị cũ).
    private final SystemRepository systemRepository; // Kho dữ liệu đọc thông tin ngôi nhà (`System`) để xác thực `ownerId` chống IDOR và lấy đơn giá điện `electricityPricePerKwh`.
    private final EnergyCostCalculator energyCostCalculator; // Thành phần tính tiền điện theo đơn giá phẳng (`kwh * unitPrice` làm tròn 2 chữ số `HALF_UP`, fallback về `2500` VND/kWh).
    private final EvnTariffCalculator evnTariffCalculator; // Thành phần `@Deprecated` chỉ giữ lại để trả thông tin biểu giá phẳng cho endpoint tương thích ngược `getEvnPricing()`.

    // Hai dependency tùy chọn (`@Autowired(required = false)`) kèm setter công khai:
    // Lý do thiết kế: giữ nguyên constructor 8 tham số của `@RequiredArgsConstructor` để các Unit Test cũ không bị gãy compile, đồng thời khi chạy thật Spring vẫn tự inject đầy đủ qua field.
    @org.springframework.beans.factory.annotation.Autowired(required = false) // Yêu cầu Spring tiêm `ControllerRepository` nếu Bean tồn tại trong Context mà không ép buộc phải có trong constructor.
    private ControllerRepository controllerRepository; // Kho dữ liệu `Controller` (ESP32 Gateway) dùng để đọc `isOnline` và `lastActive` cho cơ chế kẹp LWT (MT-01).

    // Tiêm tùy chọn `CurrentUserProvider` để kiểm tra chủ sở hữu `System` trong HTTP request mà không làm vỡ constructor test cũ.
    @org.springframework.beans.factory.annotation.Autowired(required = false) // Cho phép field `currentUserProvider` có thể `null` trong ngữ cảnh test cô lập hoặc Spring tự tiêm khi ứng dụng chạy thật.
    private com.iot.platform.common.security.CurrentUserProvider currentUserProvider; // Thành phần trích xuất `userId` từ JWT `SecurityContext` phục vụ kiểm tra chống IDOR (`verifySystemOwnership`).

    // Setter công khai cho phép unit test chủ động tiêm mock `ControllerRepository` để kiểm thử nhánh LWT Guard Cap khi Gateway offline.
    public void setControllerRepository(ControllerRepository controllerRepository) { // Phương thức setter tùy chọn cho phép Mockito/JUnit tiêm `ControllerRepository` mà không cần đổi constructor 8 tham số.
        this.controllerRepository = controllerRepository; // Gán trực tiếp `controllerRepository` vào field nội bộ để test điều khiển trạng thái `isOnline`/`lastActive` của Gateway.
    }

    // Setter công khai cho phép unit test chủ động tiêm mock `CurrentUserProvider` để kiểm thử kịch bản 403 FORBIDDEN (MT-03).
    public void setCurrentUserProvider(com.iot.platform.common.security.CurrentUserProvider currentUserProvider) { // Phương thức setter tùy chọn cho phép test tiêm `CurrentUserProvider` để giả lập người dùng JWT khác chủ sở hữu.
        this.currentUserProvider = currentUserProvider; // Gán trực tiếp `currentUserProvider` vào field nội bộ phục vụ kiểm thử bảo vệ quyền sở hữu hệ thống.
    }

    // Giới hạn độ dài khoảng ngày truy vấn tối đa là 366 ngày (1 năm nhuận) để ngăn client truyền `from`/`to` cách nhau hàng chục năm gây quét DB quá rộng và chậm API.
    private static final long MAX_QUERY_RANGE_DAYS = 366L; // Khóa cứng ngưỡng tối đa 366 ngày (1 năm nhuận) để chặn client gửi `from`/`to` quá rộng gây chậm PostgreSQL.

    /**
     * MT-03: Bảo vệ chống IDOR cho toàn bộ API năng lượng (chỉ Chủ sở hữu System mới được xem dữ liệu).
     * Khi chạy trong ngữ cảnh Scheduled job không có JWT, CurrentUserProvider ném lỗi hoặc trả null thì bỏ qua an toàn.
     */
    // Hàm bảo vệ quyền sở hữu `System` (chống tấn công IDOR khi người dùng A cố truyền `systemId` hoặc `deviceId` của người dùng B):
    private void verifySystemOwnership(System system) { // Hàm bảo vệ quyền sở hữu `System` (chống IDOR MT-03) cho toàn bộ API thống kê và tính lại năng lượng.
        // Bỏ qua an toàn nếu chạy trong unit test chưa tiêm `currentUserProvider`, hoặc `system` bị null, hoặc bản ghi `system` thiếu `ownerId`:
        if (currentUserProvider == null || system == null || system.getOwnerId() == null) { // Kiểm tra ngữ cảnh hợp lệ trước khi trích xuất `userId` từ `SecurityContext`.
            return; // Thoát sớm hàm kiểm tra quyền vì không đủ ngữ cảnh xác thực để đối chiếu chủ sở hữu (ví dụ trong unit test cô lập).
        }
        UUID currentUserId; // Khai báo biến tạm lưu `UUID` của người dùng đang đăng nhập trích xuất từ JWT `SecurityContext`.
        try { // Mở khối `try` vì `CurrentUserProvider.getRequiredUserId()` sẽ ném `AppException` khi chạy trong tiến trình nền không có HTTP JWT (Cronjob/Startup).
            currentUserId = currentUserProvider.getRequiredUserId(); // Yêu cầu `CurrentUserProvider` trích xuất `userId` của request HTTP hiện tại từ JWT token.
        } catch (AppException ignored) { // Bắt và bỏ qua ngoại lệ thiếu JWT khi hàm đang chạy trong ngữ cảnh Scheduled Job 00:05 hoặc Startup Catch-up 7 ngày.
            // Khi hàm này được gọi từ Cronjob 00:05 hoặc Startup Catch-up 7 ngày (vốn chạy nền không có HTTP JWT), `getRequiredUserId()` sẽ ném `AppException` -> bắt và bỏ qua an toàn.
            return; // Cho phép tiến trình nền của hệ thống tiếp tục tính toán mà không bị chặn bởi thiếu ngữ cảnh HTTP JWT.
        }
        // Nếu trích xuất được `currentUserId` hợp lệ nhưng khác với `system.getOwnerId()`, người dùng đang truy cập trái phép tài nguyên của người khác:
        if (currentUserId != null && !currentUserId.equals(system.getOwnerId())) { // Đối chiếu `currentUserId` từ JWT với `ownerId` của ngôi nhà đang truy vấn.
            throw new AppException(ErrorCode.FORBIDDEN); // Ném ngoại lệ `AppException(ErrorCode.FORBIDDEN)` để trả về HTTP 403 Forbidden ngay lập tức chặn IDOR.
        }
    }

    // Lấy toàn bộ `Space` thuộc `systemId`, BAO GỒM CẢ PHÒNG ĐÃ XÓA MỀM (`deleted_at IS NOT NULL`) thông qua native SQL:
    // Lý do: trên Hibernate Entity thường gắn `@SQLRestriction("deleted_at IS NULL")`; nếu dùng query chuẩn sẽ làm mất lịch sử điện năng của các phòng cũ đã xóa.
    private List<Space> findSpacesForEnergyReport(UUID systemId) { // Hàm truy vấn danh sách phòng phục vụ báo cáo năng lượng, cố tình giữ lại cả các phòng đã xóa mềm.
        List<Space> allSpaces = spaceRepository.findAllBySystemIdIncludeDeleted(systemId); // Gọi câu native SQL bỏ qua bộ lọc `@SQLRestriction` để lấy cả phòng đang hoạt động lẫn phòng đã xóa mềm.
        // Nếu câu native SQL trả về danh sách có dữ liệu (khác `null` và không rỗng), ưu tiên dùng ngay danh sách đầy đủ này:
        if (allSpaces != null && !allSpaces.isEmpty()) { // Kiểm tra danh sách trả về từ native SQL có phần tử thực sự hay không trước khi ưu tiên sử dụng.
            return allSpaces; // Trả toàn bộ `Space` (bao gồm cả phòng cũ đã xóa mềm) làm cơ sở gom `spaceIds` và `spaceNameMap`.
        }
        // Nhánh dự phòng (fallback): trong một số unit test cũ chỉ stub `findBySystemId(...)` mà không stub `findAllBySystemIdIncludeDeleted(...)`, ta gọi lại `findBySystemId(systemId)`.
        return spaceRepository.findBySystemId(systemId); // Fallback về truy vấn JPA chuẩn theo `systemId` để giữ tương thích hoàn toàn với các bộ unit test cũ.
    }

    // Lấy toàn bộ `Device` thuộc danh sách `spaceIds`, BAO GỒM CẢ THIẾT BỊ ĐÃ XÓA MỀM (`deleted_at IS NOT NULL`):
    // Nhờ giữ lại thiết bị cũ đã gỡ bỏ, tổng kWh và tiền điện trong quá khứ (tháng trước/tuần trước) của ngôi nhà luôn chính xác, không bị hụt số liệu.
    private List<Device> findDevicesForEnergyReport(List<UUID> spaceIds) { // Hàm truy vấn danh sách thiết bị phục vụ báo cáo năng lượng, cố tình giữ lại cả thiết bị đã xóa mềm.
        List<Device> allDevices = deviceRepository.findBySpaceIdInIncludeDeleted(spaceIds); // Gọi native SQL bỏ qua `@SQLRestriction` để lấy cả thiết bị đang sống và thiết bị đã xóa mềm.
        // Nếu truy vấn native SQL có kết quả thực tế (tránh trường hợp mock test mặc định trả danh sách rỗng):
        if (allDevices != null && !allDevices.isEmpty()) { // Kiểm tra kết quả native SQL khác `null` và không rỗng trước khi trả về cho các hàm thống kê.
            return allDevices; // Trả về đầy đủ danh sách `Device` (gồm cả thiết bị cũ) để phục vụ thống kê lịch sử tiêu thụ năng lượng.
        }
        // Fallback cho các unit test cũ chỉ mock `deviceRepository.findBySpaceIdIn(spaceIds)`.
        return deviceRepository.findBySpaceIdIn(spaceIds); // Fallback về truy vấn JPA chuẩn theo `spaceIds` cho các unit test cũ chỉ stub `findBySpaceIdIn`.
    }

    // Tính chi phí ĐỘNG theo đơn giá hiện hành của `System` (`unitPrice`) thay vì tin mù quáng vào cột `estimated_cost` đã lưu cứng trong DB:
    // Lợi ích: khi chủ nhà thay đổi giá điện ở màn hình cấu hình `System` (ví dụ từ 2.500 lên 3.000 VND/kWh), toàn bộ báo cáo lịch sử tự động cập nhật theo giá mới.
    private BigDecimal resolveDynamicEstimatedCost(BigDecimal totalKwh, BigDecimal unitPrice, BigDecimal storedCost) {
        // Chỉ nhân lại `totalKwh * unitPrice` khi cả sản lượng điện (`totalKwh`) và đơn giá (`unitPrice`) đều tồn tại và lớn hơn 0:
        if (totalKwh != null // Kiểm tra sản lượng điện `totalKwh` khác `null` trước khi gọi `compareTo` để tránh `NullPointerException`.
                && totalKwh.compareTo(BigDecimal.ZERO) > 0 // Đảm bảo sản lượng điện thực sự dương (`> 0 kWh`) mới cần nhân lại với đơn giá hiện hành.
                && unitPrice != null // Kiểm tra đơn giá hiện hành của `System` khác `null` trước khi thực hiện phép nhân tài chính.
                && unitPrice.compareTo(BigDecimal.ZERO) > 0) { // Chỉ áp dụng tính giá động khi đơn giá dương (> 0 VND/kWh), tránh ghi đè 0 đồng lên dữ liệu cũ.
            return totalKwh.multiply(unitPrice).setScale(2, RoundingMode.HALF_UP); // Nhân chính xác bằng `BigDecimal.multiply` và làm tròn 2 chữ số thập phân theo chuẩn `HALF_UP`.
        }
        // Nếu `totalKwh <= 0` hoặc `unitPrice` không hợp lệ, trả về `storedCost` đã chuẩn hóa 2 chữ số thập phân, hoặc `0.00` nếu `storedCost` cũng `null`:
        // Kiểm tra xem tổng kWh cả nhà và chi phí đã lưu có hợp lệ để tính giá động hay không:
        return storedCost != null // Kiểm tra xem bản ghi lịch sử có mang sẵn chi phí đã lưu trong cột `estimated_cost` của bảng `daily_energy_usage` hay không.
                ? storedCost.setScale(2, RoundingMode.HALF_UP) // Chuẩn hóa chi phí đã lưu từ bảng `daily_energy_usage` về đúng 2 chữ số thập phân (VND) theo chuẩn `HALF_UP`.
                : BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP); // Trả về `0.00` VND nếu không có chi phí nào để tránh trả `null` cho Frontend.
    }

    // Record nội bộ bất biến dùng để truyền gói kết quả tính LIVE trong ngày hôm nay của 1 thiết bị từ `computeTodayLiveStats(...)` ra các hàm tổng hợp (`Summary`, `DeviceUsages`, `DailyUsages`).
    private record TodayLiveStats( // Khai báo `Java Record` bất biến đóng gói 7 chỉ số hoạt động trong ngày hôm nay của một thiết bị chấp hành.
            long runtimeSeconds, // Tổng số giây thiết bị đã chạy tính từ 00:00 hôm nay đến `nowMillis` (hoặc đến mốc `lastActive` LWT nếu Gateway offline).
            long autoRuntimeSeconds, // Số giây chạy tự động (bắt nguồn từ Rule/Schedule với `AUTOMATED`/`RULE`) trong ngày hôm nay để tách riêng phần `AUTO` và `MANUAL`.
            BigDecimal kwh, // Sản lượng điện ước tính (`kWh`, scale 4) tiêu thụ trong ngày hôm nay dựa trên `runtimeSeconds` và công suất `effectiveWatts`.
            BigDecimal cost, // Chi phí tiền điện ước tính (`VND`, scale 2) trong ngày hôm nay dựa trên `kwh` và đơn giá hiện hành `unitPrice`.
            boolean isCurrentlyOn, // Cờ cho biết tại thời điểm hiện tại thiết bị có đang thực sự bật hay không (luôn tự động chuyển về `false` nếu Gateway mất mạng).
            long currentOnDurationSeconds, // Thời lượng chuỗi bật liên tục hiện tại (tính từ lệnh ON mở chuỗi gần nhất, có thể vắt qua nhiều ngày) để xét cảnh báo quên tắt.
            boolean hasLiveActivity) {} // Cờ xác nhận thiết bị thực sự có nhật ký hoạt động hôm nay hoặc trạng thái đang bật vắt qua từ trước 00:00.
```

---

## 2. `getEnergySummary()` — Tổng quan 4 thẻ KPI cả nhà (`GET /api/v1/energy/summary`)

```java
    // =========================================================================
    // 1. TỔNG QUAN NĂNG LƯỢNG & MỨC SỬ DỤNG (SUMMARY — PHỤC VỤ 4 THẺ KPI TRÊN ENERGY DASHBOARD)
    // Móc nối: Cộng tổng lịch sử từ `DailyEnergyUsageRepository.aggregateSummaryByDeviceIds`, hợp nhất phần live hôm nay qua `computeTodayLiveStats` (có chống tính đúp) và nhân giá động.
    // =========================================================================
    @Override // Đánh dấu ghi đè phương thức `getEnergySummary` từ interface `EnergyService` để trình biên dịch kiểm tra chặt chẽ chữ ký hàm.
    @Transactional(readOnly = true) // Đặt transaction chỉ đọc (`readOnly = true`) vì hàm chỉ đọc dữ liệu lịch sử `daily_energy_usage` và `action_logs`, không ghi DB.
    public EnergySummaryResponse getEnergySummary(UUID systemId, LocalDate from, LocalDate to) { // Điểm vào API `GET /api/v1/energy/summary`: tổng hợp 4 thẻ KPI năng lượng cho toàn bộ ngôi nhà `systemId` trong khoảng `[from, to]`.
        // Bước 1: Tìm bản ghi `System` theo `systemId`; nếu không tồn tại ném `404 SYSTEM_NOT_FOUND`, sau đó kiểm tra chủ sở hữu chống IDOR (MT-03).
        System system = // Gọi `systemRepository.findById(systemId)` để tải thông tin ngôi nhà làm gốc xác thực `ownerId` và lấy đơn giá điện.
                systemRepository.findById(systemId).orElseThrow(() -> new AppException(ErrorCode.SYSTEM_NOT_FOUND)); // Nếu `systemId` không tồn tại trong bảng `systems` thì ném `AppException(ErrorCode.SYSTEM_NOT_FOUND)` (HTTP 404).
        verifySystemOwnership(system); // Xác thực người dùng JWT hiện tại đúng là `ownerId` của `system`, nếu khác sẽ ném `403 FORBIDDEN` chống IDOR.

        // Bước 2: Chuẩn hóa khoảng ngày `[startDate, endDate]`: nếu bỏ trống `from`/`to` thì mặc định lấy 30 ngày gần nhất (`today - 29` đến `today`).
        LocalDate startDate = (from != null) ? from : LocalDate.now().minusDays(29); // Gán `startDate` từ `from` hoặc lùi 29 ngày so với hôm nay (tính cả hôm nay là đủ 30 ngày lịch sử).
        LocalDate endDate = (to != null) ? to : LocalDate.now(); // Gán `endDate` từ `to` hoặc mặc định lấy ngày hôm nay theo múi giờ máy chủ (`Asia/Ho_Chi_Minh`).
        // Nếu người dùng truyền ngược `from > to`, tự động hoán đổi hai đầu mút để câu truy vấn SQL `BETWEEN` luôn hợp lệ thay vì trả về rỗng vô lý:
        if (startDate.isAfter(endDate)) {
            LocalDate tmp = startDate; // Lưu tạm mốc `startDate` vào biến `tmp` để thực hiện phép hoán đổi hai đầu mút ngày cho hợp lệ.
            startDate = endDate; // Đưa mốc nhỏ hơn (`endDate`) về làm `startDate` nhằm đảm bảo biên thời gian tăng dần.
            endDate = tmp; // Đưa mốc lớn hơn (`tmp`) về làm `endDate` để câu SQL `BETWEEN` luôn trả về kết quả hợp lệ.
        }
        // Kẹp khoảng thời gian tối đa không vượt quá `MAX_QUERY_RANGE_DAYS` (366 ngày) nhằm bảo vệ hiệu năng PostgreSQL trước truy vấn quá dài:
        if (java.time.temporal.ChronoUnit.DAYS.between(startDate, endDate) > MAX_QUERY_RANGE_DAYS) {
            startDate = endDate.minusDays(MAX_QUERY_RANGE_DAYS); // Kéo `startDate` lùi tối đa 366 ngày tính từ `endDate` để giới hạn phạm vi quét DB.
        }

        // Bước 3: Lấy đơn giá điện hiệu dụng của `System` thông qua `EnergyMetricSupport.resolveUnitPrice` (dùng giá cài đặt > 0 hoặc mặc định `2500` VND/kWh).
        BigDecimal price = EnergyMetricSupport.resolveUnitPrice(system); // Gọi helper thuần `EnergyMetricSupport.resolveUnitPrice` để chọn giá cấu hình trên `System` hoặc fallback về `2500` VND/kWh.

        // Bước 4: Nạp tất cả `Space` của ngôi nhà (bao gồm cả phòng đã xóa mềm); nếu chưa có phòng nào thì trả về bản tóm tắt toàn 0 ngay lập tức (`early return`).
        List<Space> spaces = findSpacesForEnergyReport(systemId); // Dùng `findSpacesForEnergyReport` (native SQL) để giữ lịch sử các phòng đã xóa mềm nhằm bảo toàn số liệu quá khứ.
        if (spaces.isEmpty()) { // Nếu ngôi nhà chưa từng có phòng nào thì không thể có thiết bị tiêu thụ điện nên trả về tóm tắt rỗng ngay lập tức.
            return buildEmptySummary(system, startDate, endDate, price); // Trả về `EnergySummaryResponse` với toàn bộ chỉ số bằng 0 nhưng vẫn giữ metadata `systemName`, `fromDate`, `toDate`, `price`.
        }

        // Trích xuất danh sách `spaceIds` và lấy toàn bộ thiết bị thuộc các phòng đó (gồm cả thiết bị đã xóa mềm), rồi lọc chỉ giữ thiết bị chấp hành (`ACTUATOR`):
        List<UUID> spaceIds = spaces.stream().map(Space::getId).toList(); // Gom tất cả `UUID` của `Space` (bao gồm phòng cũ) để làm đầu vào cho truy vấn thiết bị theo lô.
        List<Device> devices = findDevicesForEnergyReport(spaceIds).stream() // Tải toàn bộ thiết bị (gồm cả đã xóa mềm) và mở Stream để lọc theo loại hiệu dụng.
                .filter(d -> d.getEffectiveType() == DeviceType.ACTUATOR) // Loại bỏ cảm biến (`SENSOR`) vì cảm biến không tính giờ bật/tắt tiêu thụ điện như đèn/quạt/bơm.
                .toList(); // Thu về danh sách `ACTUATOR` bất biến phục vụ gom `deviceIds` truy vấn bảng tổng hợp.
        // Nếu ngôi nhà chưa có thiết bị `ACTUATOR` nào thì trả về bản tóm tắt toàn 0 ngay lập tức để tránh chạy câu `IN ()` rỗng xuống DB:
        if (devices.isEmpty()) { // Kiểm tra rỗng sau khi lọc `ACTUATOR` (trường hợp ngôi nhà chỉ mới gắn cảm biến `SENSOR`, chưa có thiết bị chấp hành).
            return buildEmptySummary(system, startDate, endDate, price); // Trả về DTO KPI toàn 0 thay vì gửi mệnh đề `IN ()` rỗng gây lỗi cú pháp SQL xuống PostgreSQL.
        }

        // Bước 5: Gom danh sách `deviceIds` và gọi 1 câu JPQL `SUM(...)` trên bảng `daily_energy_usage` để lấy tổng số liệu lịch sử đã chốt trong `[startDate, endDate]`.
        List<UUID> deviceIds = devices.stream().map(Device::getId).toList(); // Trích xuất danh sách `UUID` của các `ACTUATOR` để truyền vào mệnh đề `IN :deviceIds` trong câu JPQL tổng hợp.
        DailyEnergyUsageRepository.UsageSummaryProjection summary = // Gọi truy vấn JPQL `SUM(...)` cấp DB để tính tổng `runtimeSeconds`, `autoRuntimeSeconds`, `totalKwh`, `estimatedCost` cho cả nhà.
                dailyEnergyUsageRepository.aggregateSummaryByDeviceIds(deviceIds, startDate, endDate); // Chạy 1 câu JPQL `SUM(...)` duy nhất trên `daily_energy_usage` thay vì kéo toàn bộ bảng lên RAM.

        // Đọc an toàn `totalRuntime` và `autoRuntime` từ Interface Projection (trả về `0L` nếu DB chưa có bản ghi nào hoặc giá trị tổng là `null`):
        long totalRuntime = (summary != null && summary.getRuntimeSeconds() != null) ? summary.getRuntimeSeconds() : 0L; // Tổng giây chạy lịch sử đã chốt trong bảng `daily_energy_usage` (mặc định `0L` nếu null).
        long autoRuntime = // Khai báo biến lưu tổng giây chạy tự động (`AUTOMATED`/`RULE`) lịch sử từ bảng `daily_energy_usage`.
                (summary != null && summary.getAutoRuntimeSeconds() != null) ? summary.getAutoRuntimeSeconds() : 0L; // Chống `NullPointerException` khi câu `SUM(...)` trả về `null` trên tập bản ghi rỗng.

        // Chuẩn hóa `totalKwh` về 4 chữ số thập phân (`HALF_UP`), mặc định `0.0000` nếu chưa có sản lượng lịch sử:
        BigDecimal totalKwh = (summary != null && summary.getTotalKwh() != null) // Kiểm tra xem `UsageSummaryProjection` trả về từ DB có chứa tổng kWh hợp lệ hay không.
                ? summary.getTotalKwh().setScale(4, RoundingMode.HALF_UP) // Chuẩn hóa tổng kWh lịch sử về đúng 4 chữ số thập phân theo quy ước `HALF_UP`.
                : BigDecimal.ZERO.setScale(4, RoundingMode.HALF_UP); // Nếu chưa có dữ liệu lịch sử trong `daily_energy_usage` thì khởi tạo giá trị `"0.0000"` kWh.

        // Lấy `storedCost` từ DB làm dự phòng và gọi `resolveDynamicEstimatedCost` để tính lại tiền điện theo đơn giá `price` hiện hành của `System`:
        BigDecimal storedCost = summary != null ? summary.getEstimatedCost() : null; // Lấy chi phí đã lưu sẵn trong DB (chỉ dùng làm fallback khi đơn giá hiện hành `<= 0` hoặc `null`).
        BigDecimal estimatedCost = resolveDynamicEstimatedCost(totalKwh, price, storedCost); // Luôn nhân lại `totalKwh * price` (2 chữ số `HALF_UP`) để phản ánh ngay đơn giá điện mới nhất của `System`.

        // Bước 6: Kiểm tra xem khoảng ngày `[startDate, endDate]` có bao gồm ngày HÔM NAY (`today`) hay không để quyết định có hợp nhất dữ liệu LIVE hay không:
        LocalDate today = LocalDate.now(); // Lấy ngày hiện tại để kiểm tra ranh giới hợp nhất dữ liệu thời gian thực.
        boolean includesToday = !startDate.isAfter(today) && !endDate.isBefore(today); // Chỉ trả về `true` khi ngày hôm nay thực sự nằm trong đoạn `[startDate, endDate]`.
        if (includesToday) { // Chỉ chạy khối tính LIVE hôm nay khi khoảng người dùng chọn thực sự bao trùm ngày hiện tại.
            // Chỉ tính LIVE từ `action_logs` cho các thiết bị còn đang hoạt động (`deletedAt == null`), vì thiết bị đã xóa mềm không thể có hoạt động live mới:
            List<Device> activeDevices = // Lọc giữ danh sách các `ACTUATOR` còn tồn tại (`deletedAt == null`) để tính dữ liệu live hôm nay.
                    devices.stream().filter(d -> d.getDeletedAt() == null).toList(); // Loại thiết bị đã gỡ bỏ khỏi vòng lặp truy vấn `action_logs` hôm nay để tiết kiệm query.
            long nowMillis = java.lang.System.currentTimeMillis(); // Chốt cùng 1 mốc thời gian `nowMillis` cho toàn bộ vòng lặp để các thiết bị trong nhà đồng bộ thời điểm đo.
            Map<UUID, DeviceTemplate> templateMap = loadTemplateMap(activeDevices); // Nạp hàng loạt `DeviceTemplate` theo lô để lấy `ratedPowerWatts` mà không lặp query trong vòng `for`.
            Map<UUID, Controller> controllerMap = loadControllerMap(activeDevices); // Nạp hàng loạt `Controller` theo lô để kiểm tra `isOnline`/`lastActive` cho kẹp LWT (MT-01).

            // Duyệt từng thiết bị đang hoạt động để tính phần live hôm nay và hòa giải với bản ghi `today` (nếu đã có sẵn trong DB):
            for (Device dev : activeDevices) { // Lặp qua từng `ACTUATOR` đang hoạt động để ghép cặp `ActionLog` hôm nay và hòa giải số liệu với DB.
                DeviceTemplate tmpl = dev.getTemplateId() != null ? templateMap.get(dev.getTemplateId()) : null; // Tra cứu template tương ứng từ `templateMap` trong O(1) để lấy công suất mặc định.
                Controller ctrl = dev.getControllerId() != null ? controllerMap.get(dev.getControllerId()) : null; // Tra cứu `Controller` từ `controllerMap` trong O(1) để kiểm tra `isOnline`/`lastActive` cho kẹp LWT.
                BigDecimal effectiveWatts = EnergyMetricSupport.resolveEffectiveWatts(dev, tmpl); // Xác định công suất hiệu dụng (Watts) theo thứ tự 3 tầng ưu tiên: `powerOverrideWatts` -> `attributes` -> `template.ratedPowerWatts`.
                TodayLiveStats liveStats = // Gọi `computeTodayLiveStats` để ghép cặp `ActionLog` hôm nay từ 00:00 đến `nowMillis` (có kẹp LWT qua `Controller` nếu Gateway offline).
                        computeTodayLiveStats(dev.getId(), today, effectiveWatts, price, nowMillis, ctrl); // Ghép cặp `ActionLog` hôm nay bằng `ActionLogRuntimeCalculator` để ra giây chạy live, kWh live và tiền live.

                // Nếu thiết bị có hoạt động live hôm nay (hoặc đang bật vắt qua từ hôm qua):
                // Chống tính đúp (Double-counting Guard): nếu bảng `daily_energy_usage` ĐÃ có bản ghi cho ngày `today` (do sync offline hoặc user bấm recalculate trước đó),
                // ta phải TRỪ số liệu của dòng DB ngày `today` ra khỏi `totalRuntime`, `autoRuntime`, `totalKwh` trước, rồi mới CỘNG `liveStats` mới nhất vào!
                if (liveStats.hasLiveActivity()) { // Chỉ thực hiện hòa giải trừ DB hôm nay và cộng phần live khi thiết bị có hoạt động live trong ngày hôm nay.
                    Optional<DailyEnergyUsage> existingTodayOpt = // Tìm bản ghi `daily_energy_usage` của chính ngày `today` (nếu có do đồng bộ offline hoặc recalc trước đó).
                            dailyEnergyUsageRepository.findByDeviceIdAndRecordDate(dev.getId(), today); // Kiểm tra xem trong `daily_energy_usage` đã tồn tại bản ghi của chính ngày `today` cho thiết bị này chưa.
                    if (existingTodayOpt.isPresent()) { // Nếu ngày `today` đã lỡ có dòng chốt sẵn trong DB thì phải khấu trừ dòng đó trước khi cộng phần live.
                        DailyEnergyUsage existingToday = existingTodayOpt.get(); // Lấy bản ghi `today` cũ trong DB để khấu trừ phần đã nằm sẵn trong kết quả `SUM(...)` ở Bước 5.
                        totalRuntime = Math.max( // Khấu trừ phần `runtimeSeconds` của ngày `today` đã nằm sẵn trong `SUM(...)` để không bị cộng đúp.
                                0L, // Kẹp sàn không âm (`>= 0L`) đề phòng chênh lệch giữa bảng tổng hợp và `action_logs` làm tổng giây chạy âm.
                                totalRuntime // Giá trị tổng giây chạy lịch sử lấy từ `aggregateSummaryByDeviceIds` đang bao gồm cả dòng `today` cũ.
                                        - (existingToday.getRuntimeSeconds() != null // Kiểm tra null-safe cho `runtimeSeconds` của bản ghi `today` cũ trước khi trừ.
                                                ? existingToday.getRuntimeSeconds() // Trừ đúng số giây chạy đã chốt sẵn trong bản ghi `today` của bảng `daily_energy_usage`.
                                                : 0L)); // Nếu cột `runtime_seconds` trong bản ghi `today` bị `null` thì khấu trừ `0L` cho an toàn.
                        autoRuntime = Math.max( // Khấu trừ phần `autoRuntimeSeconds` của ngày `today` đã nằm sẵn trong `SUM(...)` tránh tính đúp.
                                0L, // Kẹp sàn không âm (`>= 0L`) cho tổng thời gian chạy tự động sau khi khấu trừ bản ghi `today`.
                                autoRuntime // Giá trị tổng thời gian chạy tự động lấy từ DB đang bao gồm cả phần của dòng `today` cũ.
                                        - (existingToday.getAutoRuntimeSeconds() != null // Kiểm tra null-safe cho `autoRuntimeSeconds` của bản ghi `today` cũ.
                                                ? existingToday.getAutoRuntimeSeconds() // Trừ đúng phần tự động đã nằm sẵn trong bản ghi `today` của bảng `daily_energy_usage`.
                                                : 0L)); // Nếu cột `auto_runtime_seconds` trong bản ghi `today` bị `null` thì khấu trừ `0L` cho an toàn.
                        if (existingToday.getTotalKwh() != null) { // Nếu bản ghi `today` cũ trong DB có lưu `totalKwh`, tiến hành trừ khỏi `totalKwh` trước khi cộng phần live.
                            // Trừ lượng `totalKwh` của bản ghi `today` cũ trong DB, đảm bảo không âm (`.max(BigDecimal.ZERO)`) và giữ scale 4 chữ số thập phân.
                            totalKwh = totalKwh.subtract(existingToday.getTotalKwh()) // Khấu trừ lượng kWh của bản ghi `today` đã có sẵn trong DB để tránh cộng đúp với live.
                                    .max(BigDecimal.ZERO) // Kẹp sàn không âm (`>= 0`) bằng `BigDecimal.ZERO` để tránh chênh lệch làm tổng kWh thành âm.
                                    .setScale(4, RoundingMode.HALF_UP); // Giữ chuẩn scale 4 chữ số thập phân cho kWh trước khi cộng phần live mới nhất.
                        }
                    }

                    totalRuntime += liveStats.runtimeSeconds(); // Cộng phần tổng giây chạy LIVE tính đến `nowMillis` của ngày hôm nay vào tổng toàn kỳ.
                    autoRuntime += liveStats.autoRuntimeSeconds(); // Cộng phần giây chạy tự động (`AUTOMATED`/`RULE`) LIVE của ngày hôm nay vào tổng toàn kỳ.
                    totalKwh = totalKwh.add(liveStats.kwh()).setScale(4, RoundingMode.HALF_UP); // Cộng phần sản lượng kWh LIVE của hôm nay vào tổng kWh và chuẩn hóa 4 chữ số thập phân.
                }
            }
            // Sau khi hoàn tất hợp nhất dữ liệu LIVE hôm nay cho tất cả thiết bị, tính lại tổng tiền điện động trên `totalKwh` cuối cùng:
            estimatedCost = resolveDynamicEstimatedCost(totalKwh, price, estimatedCost); // Cập nhật lại tổng chi phí ước tính (VND) theo đơn giá hiện hành của `System` sau khi đã cộng phần kWh live hôm nay.
        }

        // Bước 7: Suy ra `manualRuntime` (thời gian bật thủ công = tổng - tự động, kẹp >= 0) và tính tỷ lệ `%` do Rule tự động vận hành:
        long manualRuntime = Math.max(0L, totalRuntime - autoRuntime); // Tính tổng số giây bật thủ công từ phần còn lại `totalRuntime - autoRuntime`, luôn kẹp `>= 0L`.
        double autoPct = (totalRuntime > 0) // Chỉ tính tỷ lệ phần trăm tự động khi tổng thời gian chạy dương để tránh chia cho 0.
                ? BigDecimal.valueOf((autoRuntime * 100.0) / totalRuntime) // Tính phần trăm `(autoRuntime * 100) / totalRuntime` khi có thời gian chạy > 0.
                        .setScale(2, RoundingMode.HALF_UP) // Làm tròn tỷ lệ phần trăm chạy tự động tới đúng 2 chữ số thập phân (ví dụ `64.25%`).
                        .doubleValue() // Chuyển `BigDecimal` về kiểu `double` khớp với trường `autoRuntimePercentage` của DTO.
                : 0.0; // Nếu tổng thời gian chạy bằng 0 thì trả về `0.0%` để tránh phép chia cho 0 (`NaN`).

        // Đóng gói toàn bộ chỉ số vào DTO `EnergySummaryResponse` (`@JsonProperty` snake_case) trả về cho `EnergyController`:
        return EnergySummaryResponse.builder()
                .systemId(system.getId()) // Gắn khóa chính `UUID` của ngôi nhà đang thống kê vào trường `system_id` trên JSON phản hồi.
                .systemName(system.getName()) // Gắn tên hiển thị của ngôi nhà (`system_name`) để Frontend trình bày ngữ cảnh trên dashboard.
                .fromDate(startDate) // Trả lại mốc `from_date` thực tế sau khi đã chuẩn hóa mặc định 30 ngày, hoán đổi hoặc kẹp 366 ngày.
                .toDate(endDate) // Trả lại mốc `to_date` thực tế làm biên kết thúc của kỳ báo cáo năng lượng.
                .totalRuntimeSeconds(totalRuntime) // Tổng số giây thiết bị chạy trong toàn kỳ (đã hợp nhất số liệu live hôm nay nếu `includesToday`).
                .formattedRuntime(EnergyMetricSupport.formatRuntime(totalRuntime)) // Chuỗi hiển thị thân thiện dạng `"Xh YYm"` hoặc `"Xh YYm ZZs"` từ `EnergyMetricSupport`.
                .autoRuntimeSeconds(autoRuntime) // Tổng số giây thiết bị chạy tự động bởi Rule/Schedule (`AUTOMATED` hoặc bắt đầu bằng `RULE`).
                .manualRuntimeSeconds(manualRuntime) // Tổng số giây thiết bị chạy do người dùng bật thủ công (suy ra từ `totalRuntime - autoRuntime`).
                .autoRuntimePercentage(autoPct) // Tỷ lệ phần trăm thời gian chạy tự động trên tổng thời gian chạy để vẽ thanh tiến trình KPI.
                .totalKwh(totalKwh) // Tổng điện năng tiêu thụ ước tính của cả ngôi nhà trong kỳ (đơn vị kWh, chuẩn hóa 4 chữ số thập phân).
                .estimatedCost(estimatedCost) // Tổng tiền điện ước tính (VND, 2 chữ số thập phân) luôn nhân động theo đơn giá hiện hành của `System`.
                .electricityPricePerKwh(price) // Đơn giá điện đang áp dụng (VND/kWh) để UI hiển thị chú thích minh bạch cho người dùng.
                .currency("VND") // Đơn vị tiền tệ cố định là `"VND"` đồng bộ hoàn toàn với đơn giá điện Việt Nam Đồng trên cấu hình `System`.
                .isEstimated(true) // Cờ xác nhận đây là số liệu ước tính từ công suất định mức và nhật ký bật/tắt (không phải công tơ vật lý).
                .build(); // Hoàn tất dựng đối tượng `EnergySummaryResponse` bất biến (14 trường) trả về cho `EnergyController`.
    }
```

---

## 3. `getDeviceUsages()` — Bảng xếp hạng thiết bị & Cảnh báo quên tắt (`GET /api/v1/energy/devices`)

```java
    // =========================================================================
    // 2. THỐNG KÊ CHI TIẾT THEO THIẾT BỊ (DEVICE RANKING & ALERTS — XẾP HẠNG TIÊU THỤ & CẢNH BÁO BẬT QUÊN)
    // Móc nối: Gom lịch sử theo thiết bị qua `aggregateDeviceUsageByDeviceIds`, nạp lô `DeviceTemplate`/`Controller`, luôn chạy `computeTodayLiveStats` để bắt cờ `isOverRuntimeAlert`.
    // =========================================================================
    @Override // Ghi đè phương thức `getDeviceUsages` từ interface `EnergyService` để trình biên dịch kiểm tra chữ ký hàm.
    @Transactional(readOnly = true) // Transaction chỉ đọc (`readOnly = true`) vì chỉ tổng hợp báo cáo từ DB và `ActionLog`, không sửa đổi dữ liệu.
    public List<DeviceUsageResponse> getDeviceUsages(UUID systemId, LocalDate from, LocalDate to) { // Điểm vào API `GET /api/v1/energy/devices`: trả bảng xếp hạng thiết bị tiêu thụ điện và cảnh báo quên tắt.
        // Bước 1: Tìm `System` theo `systemId` (không thấy -> 404) và kiểm tra quyền sở hữu chống IDOR (403).
        System system = // Gọi `systemRepository.findById(systemId)` để tải ngôi nhà làm gốc xác thực và lấy đơn giá điện.
                systemRepository.findById(systemId).orElseThrow(() -> new AppException(ErrorCode.SYSTEM_NOT_FOUND)); // Nếu `systemId` không tồn tại trong DB thì ném ngoại lệ `404 SYSTEM_NOT_FOUND`.
        verifySystemOwnership(system); // Chặn mọi yêu cầu truy cập chéo ngôi nhà của người dùng khác bằng mã lỗi `403 FORBIDDEN` (MT-03).

        // Bước 2: Chuẩn hóa khoảng ngày `[startDate, endDate]`: mặc định 30 ngày gần nhất, tự hoán đổi nếu `from > to`, kẹp tối đa 366 ngày:
        LocalDate startDate = (from != null) ? from : LocalDate.now().minusDays(29); // Lấy ngày bắt đầu `from` do client truyền, hoặc mặc định lùi 29 ngày tính từ hôm nay.
        LocalDate endDate = (to != null) ? to : LocalDate.now(); // Lấy ngày kết thúc `to` do client truyền, hoặc mặc định là ngày hôm nay theo giờ máy chủ.
        if (startDate.isAfter(endDate)) { // Kiểm tra nếu người dùng truyền ngược ngày bắt đầu lớn hơn ngày kết thúc thì tự động hoán đổi.
            LocalDate tmp = startDate; // Lưu tạm `startDate` vào biến tạm để thực hiện phép hoán đổi hai đầu mút ngày.
            startDate = endDate; // Gán mốc ngày nhỏ hơn làm `startDate` để truy vấn SQL `BETWEEN` luôn hợp lệ.
            endDate = tmp; // Gán mốc ngày lớn hơn làm `endDate` hoàn tất việc chuẩn hóa thứ tự khoảng thời gian.
        }
        if (java.time.temporal.ChronoUnit.DAYS.between(startDate, endDate) > MAX_QUERY_RANGE_DAYS) { // Kiểm tra nếu khoảng ngày vượt quá 366 ngày thì kẹp lại để bảo vệ hiệu năng DB.
            startDate = endDate.minusDays(MAX_QUERY_RANGE_DAYS); // Giới hạn khoảng thời gian truy vấn tối đa 366 ngày tính ngược từ `endDate` để bảo vệ DB.
        }

        // Bước 3: Lấy đơn giá điện hiện hành của `System` để tính chi phí động cho từng thiết bị.
        BigDecimal unitPrice = EnergyMetricSupport.resolveUnitPrice(system); // Chọn đơn giá điện cấu hình trên `System` hoặc fallback `2500` VND/kWh qua `EnergyMetricSupport`.

        // Bước 4: Lấy tất cả `Space` của ngôi nhà (bao gồm phòng đã xóa mềm); nếu rỗng thì trả về danh sách rỗng bất biến:
        List<Space> spaces = findSpacesForEnergyReport(systemId); // Dùng native SQL qua `findSpacesForEnergyReport` để giữ lại cả phòng đã xóa mềm trong báo cáo lịch sử.
        if (spaces.isEmpty()) { // Nếu ngôi nhà chưa có phòng nào thì trả về mảng rỗng bất biến ngay lập tức (`early return`) để tiết kiệm truy vấn.
            return Collections.emptyList(); // Ngôi nhà chưa có phòng nào thì chắc chắn không có thiết bị tiêu thụ điện nên trả `Collections.emptyList()`.
        }

        // Dựng bảng tra cứu `spaceId -> spaceName` (giữ lại cả tên phòng đã xóa mềm để hiển thị ngữ cảnh cho thiết bị lịch sử; bỏ qua nếu trùng khóa):
        Map<UUID, String> spaceNameMap = spaces.stream() // Mở Stream trên danh sách phòng (bao gồm cả phòng đã xóa mềm) để xây dựng bảng tra cứu tên phòng trong O(1).
                .collect(Collectors.toMap(Space::getId, Space::getName, (existing, replacement) -> existing)); // Ánh xạ `spaceId -> spaceName`, giữ nguyên tên đầu tiên nếu vô tình trùng khóa `spaceId`.

        // Lấy danh sách `spaceIds` và truy vấn toàn bộ `ACTUATOR` (bao gồm cả thiết bị đã xóa mềm) trong các phòng đó:
        List<UUID> spaceIds = spaces.stream().map(Space::getId).toList(); // Trích xuất danh sách `UUID` của tất cả các phòng để truyền vào truy vấn thiết bị theo lô.
        List<Device> devices = findDevicesForEnergyReport(spaceIds).stream() // Tải toàn bộ thiết bị (gồm cả thiết bị đã gỡ bỏ) thuộc các phòng của ngôi nhà.
                .filter(d -> d.getEffectiveType() == DeviceType.ACTUATOR) // Chỉ thống kê các thiết bị chấp hành tiêu thụ điện (`DeviceType.ACTUATOR`), loại bỏ `SENSOR`.
                .toList(); // Thu về danh sách `ACTUATOR` bất biến (bao gồm cả thiết bị cũ đã xóa mềm để giữ lịch sử tiêu thụ).
        if (devices.isEmpty()) { // Kiểm tra rỗng sau khi lọc `ACTUATOR` để tránh gửi câu `IN ()` rỗng xuống `DailyEnergyUsageRepository`.
            return Collections.emptyList(); // Trả về danh sách rỗng bất biến nếu ngôi nhà không có bất kỳ `ACTUATOR` nào.
        }

        // Bước 5: Chạy 1 câu JPQL `GROUP BY u.deviceId` để gom tổng `runtimeSeconds`, `autoRuntimeSeconds`, `totalKwh`, `estimatedCost` cho toàn bộ thiết bị trong kỳ:
        List<UUID> deviceIds = devices.stream().map(Device::getId).toList(); // Gom tất cả `deviceId` của các `ACTUATOR` để truyền vào mệnh đề `IN :deviceIds` của câu JPQL.
        List<DailyEnergyUsageRepository.DeviceUsageAggregationProjection> aggregations = // Gọi truy vấn JPQL `GROUP BY u.deviceId` tổng hợp số liệu lịch sử toàn bộ thiết bị trong đúng 1 query.
                dailyEnergyUsageRepository.aggregateDeviceUsageByDeviceIds(deviceIds, startDate, endDate); // Truy vấn tổng hợp trên bảng `daily_energy_usage` trong `[startDate, endDate]` theo danh sách `deviceIds`.

        // Chuyển kết quả tổng hợp sang `Map<UUID, DeviceUsageAggregationProjection>` để tra cứu theo `deviceId` trong O(1):
        Map<UUID, DailyEnergyUsageRepository.DeviceUsageAggregationProjection> aggMap = aggregations.stream() // Mở Stream trên danh sách Interface Projection trả về từ câu JPQL `GROUP BY u.deviceId`.
                .collect(Collectors.toMap( // Gom thành `Map` khóa là `deviceId` để mỗi thiết bị trong vòng lặp tra cứu trong O(1).
                        DailyEnergyUsageRepository.DeviceUsageAggregationProjection::getDeviceId, p -> p)); // Ánh xạ `deviceId -> Projection` chứa tổng giây chạy, auto runtime và kWh lịch sử.

        // Bước 6: Nạp hàng loạt `DeviceTemplate` và `Controller` cho toàn bộ thiết bị (tránh N+1 query metadata khi lặp):
        Map<UUID, DeviceTemplate> templateMap = loadTemplateMap(devices); // Nạp hàng loạt `DeviceTemplate` vào Map `templateId -> DeviceTemplate` để tra cứu `ratedPowerWatts` trong O(1).
        Map<UUID, Controller> controllerMap = loadControllerMap(devices); // Nạp hàng loạt `Controller` vào Map `controllerId -> Controller` để kiểm tra trạng thái online/LWT.

        List<DeviceUsageResponse> results = new ArrayList<>(); // Khởi tạo danh sách kết quả chứa các dòng xếp hạng `DeviceUsageResponse`.
        long nowMillis = java.lang.System.currentTimeMillis(); // Chốt mốc thời gian hiện tại thống nhất cho việc tính `currentOnDurationSeconds` và số liệu live hôm nay.
        LocalDate today = LocalDate.now(); // Lấy ngày hôm nay theo giờ JVM để xác định có cần hòa giải dữ liệu live hay không.
        boolean includesToday = !startDate.isAfter(today) && !endDate.isBefore(today); // Xác định khoảng ngày chọn `[startDate, endDate]` có chứa ngày hôm nay hay không.

        // Bước 7: Duyệt qua từng `ACTUATOR` để tổng hợp số liệu lịch sử, hòa giải live hôm nay và đánh giá cảnh báo quên tắt:
        for (Device dev : devices) { // Duyệt qua từng thiết bị chấp hành (bao gồm cả thiết bị đã xóa mềm có lịch sử) để dựng từng dòng xếp hạng.
            // Đánh dấu thiết bị này đã bị xóa mềm khỏi hệ thống hay còn hoạt động để tách riêng xử lý live và gắn nhãn hiển thị:
            boolean isDeletedDevice = dev.getDeletedAt() != null; // Xác định `isDeletedDevice = true` nếu cột `deleted_at` khác `null` (thiết bị đã gỡ bỏ trước đây).
            DeviceTemplate tmpl = dev.getTemplateId() != null ? templateMap.get(dev.getTemplateId()) : null; // Tra cứu `DeviceTemplate` từ `templateMap` trong O(1) để lấy `ratedPowerWatts` mặc định.
            Controller ctrl = dev.getControllerId() != null ? controllerMap.get(dev.getControllerId()) : null; // Tra cứu `Controller` từ `controllerMap` để lấy `isOnline` và `lastActive` phục vụ kẹp LWT.
            BigDecimal ratedWatts = // Khai báo công suất định mức gốc lấy từ `DeviceTemplate` (chỉ dùng để hiển thị so sánh với `powerOverrideWatts`).
                    (tmpl != null && tmpl.getRatedPowerWatts() != null) ? tmpl.getRatedPowerWatts() : BigDecimal.ZERO; // Công suất định mức gốc từ `DeviceTemplate` (mặc định `0` nếu thiết bị không gắn template).
            BigDecimal overrideWatts = dev.getPowerOverrideWatts(); // Công suất ghi đè do người dùng tự nhập riêng cho thiết bị (có thể `null` nếu dùng mặc định).
            BigDecimal effectiveWatts = EnergyMetricSupport.resolveEffectiveWatts(dev, tmpl); // Công suất hiệu dụng thực tế dùng để quy đổi kWh theo 3 tầng ưu tiên (`override > attributes > template`).

            // Lấy số liệu lịch sử đã chốt từ `aggMap` (mặc định `0` nếu thiết bị chưa có bản ghi nào trong `daily_energy_usage`):
            DailyEnergyUsageRepository.DeviceUsageAggregationProjection agg = aggMap.get(dev.getId()); // Tra cứu Projection tổng hợp theo `deviceId` trong `aggMap` với độ phức tạp O(1).
            long runtime = (agg != null && agg.getRuntimeSeconds() != null) ? agg.getRuntimeSeconds() : 0L; // Tổng giây chạy lịch sử đã chốt trong `daily_energy_usage` thuộc khoảng `[startDate, endDate]`.
            long autoRuntime = (agg != null && agg.getAutoRuntimeSeconds() != null) ? agg.getAutoRuntimeSeconds() : 0L; // Tổng số giây chạy tự động (`AUTOMATED`/`RULE`) lịch sử trong bảng `daily_energy_usage`.
            long manualRuntime = Math.max(0L, runtime - autoRuntime); // Giây chạy thủ công được suy ra từ hiệu `runtime - autoRuntime`, luôn kẹp không âm.
            BigDecimal kwh = (agg != null && agg.getTotalKwh() != null) // Kiểm tra xem thiết bị có bản ghi tổng hợp sản lượng lịch sử trong `aggMap` hay không.
                    ? agg.getTotalKwh().setScale(4, RoundingMode.HALF_UP) // Chuẩn hóa sản lượng lịch sử về 4 chữ số thập phân theo chuẩn `HALF_UP`.
                    : BigDecimal.ZERO.setScale(4, RoundingMode.HALF_UP); // Hoặc trả về `"0.0000"` kWh nếu thiết bị chưa có bản ghi tiêu thụ lịch sử.
            BigDecimal cost = resolveDynamicEstimatedCost(kwh, unitPrice, agg != null ? agg.getEstimatedCost() : null); // Tính lại tiền điện động theo đơn giá hiện hành đang cấu hình trên `System`.

            // Nếu là thiết bị ĐÃ XÓA MỀM và trong khoảng ngày đang xem không có giây chạy lẫn kWh nào thì bỏ qua để bảng xếp hạng không bị rác:
            if (isDeletedDevice && runtime == 0L && kwh.compareTo(BigDecimal.ZERO) == 0) { // Kiểm tra thiết bị đã gỡ bỏ nhưng hoàn toàn không có tiêu thụ trong kỳ báo cáo đang xem.
                continue; // Chỉ giữ thiết bị đã xóa mềm trên UI khi nó thực sự có dữ liệu tiêu thụ lịch sử trong kỳ báo cáo.
            }

            boolean isCurrentlyOn = false; // Khởi tạo mặc định trạng thái đang bật tức thời là `false` (an toàn cho thiết bị đã xóa mềm).
            long currentOnDurationSeconds = 0L; // Khởi tạo thời lượng chuỗi bật liên tục hiện tại bằng `0L` (sẽ cập nhật lại cho thiết bị còn sống).

            // Với thiết bị còn sống (`!isDeletedDevice`): LUÔN gọi `computeTodayLiveStats` (kể cả khi khoảng chọn không chứa `today`)
            // nhằm lấy trạng thái tức thời (`isCurrentlyOn`) và chuỗi bật liên tục (`currentOnDurationSeconds`) cho cột Trạng thái & Cảnh báo quên tắt!
            // (Lưu ý: vòng lặp gọi `computeTodayLiveStats` cho từng thiết bị nên phát sinh các truy vấn `action_logs` theo số actuator đang sống).
            if (!isDeletedDevice) { // Chỉ truy vấn live `action_logs` cho các thiết bị đang hoạt động, bỏ qua thiết bị đã gỡ bỏ.
                TodayLiveStats liveStats = // Tính toán trạng thái bật tức thời và số liệu live ngày hôm nay cho thiết bị `dev`.
                        computeTodayLiveStats(dev.getId(), today, effectiveWatts, unitPrice, nowMillis, ctrl); // Truyền `ctrl` để kẹp LWT nếu Gateway đang offline nhằm tránh cộng giờ ảo.
                isCurrentlyOn = liveStats.isCurrentlyOn(); // Cập nhật trạng thái thiết bị hiện có đang bật thực sự (đã xét kẹp offline của Controller).
                currentOnDurationSeconds = liveStats.currentOnDurationSeconds(); // Cập nhật tổng số giây thiết bị đã bật liên tục tính từ lệnh ON mở chuỗi gần nhất.

                // Chỉ hòa giải (trừ DB hôm nay nếu có rồi cộng live hôm nay) vào tổng kỳ khi khoảng ngày chọn CÓ bao gồm `today`:
                if (includesToday && liveStats.hasLiveActivity()) { // Chỉ thực hiện khấu trừ DB hôm nay và cộng live khi khoảng ngày báo cáo có chứa `today` và thiết bị có log hôm nay.
                    Optional<DailyEnergyUsage> existingTodayOpt = // Tìm bản ghi `daily_energy_usage` của chính ngày `today` để khấu trừ tránh cộng đúp.
                            dailyEnergyUsageRepository.findByDeviceIdAndRecordDate(dev.getId(), today); // Kiểm tra xem hôm nay thiết bị đã có bản ghi chốt sẵn trong `daily_energy_usage` hay chưa.
                    if (existingTodayOpt.isPresent()) { // Nếu đã có bản ghi ngày `today` trong DB (do sync offline/recalc trước đó) thì trừ đi trước khi cộng live.
                        DailyEnergyUsage existingToday = existingTodayOpt.get(); // Lấy bản ghi DB của riêng ngày hôm nay để khấu trừ khỏi tổng kỳ nhằm tránh cộng đúp.
                        runtime = Math.max( // Trừ phần `runtimeSeconds` của dòng DB hôm nay khỏi tổng `runtime` tránh tính đúp.
                                0L, // Kẹp sàn không âm (`>= 0L`) cho tổng thời gian chạy của thiết bị sau khi khấu trừ dòng DB hôm nay.
                                runtime // Giá trị tổng `runtime` ban đầu lấy từ câu `GROUP BY` trên `daily_energy_usage`.
                                        - (existingToday.getRuntimeSeconds() != null // Kiểm tra null-safe trước khi trừ giây chạy của bản ghi `today` đã chốt trong DB.
                                                ? existingToday.getRuntimeSeconds() // Trừ đúng số giây chạy đã nằm sẵn trong bản ghi `today` của bảng `daily_energy_usage`.
                                                : 0L)); // Nếu cột `runtime_seconds` trong DB bị `null` thì khấu trừ `0L` cho an toàn.
                        autoRuntime = Math.max( // Trừ phần `autoRuntimeSeconds` của dòng DB hôm nay khỏi tổng `autoRuntime` tránh tính đúp.
                                0L, // Kẹp sàn không âm (`>= 0L`) cho thời gian chạy tự động sau khi khấu trừ dòng DB hôm nay.
                                autoRuntime // Giá trị `autoRuntime` ban đầu lấy từ câu `GROUP BY` trên `daily_energy_usage`.
                                        - (existingToday.getAutoRuntimeSeconds() != null // Kiểm tra null-safe trước khi trừ giây chạy tự động của bản ghi `today` trong DB.
                                                ? existingToday.getAutoRuntimeSeconds() // Trừ đúng phần giây tự động đã nằm sẵn trong bản ghi `today` của bảng `daily_energy_usage`.
                                                : 0L)); // Nếu cột `auto_runtime_seconds` trong DB bị `null` thì khấu trừ `0L` cho an toàn.
                        if (existingToday.getTotalKwh() != null) { // Nếu bản ghi `today` trong DB có sản lượng kWh thì khấu trừ trước khi cộng phần live.
                            kwh = kwh.subtract(existingToday.getTotalKwh()) // Trừ lượng kWh của dòng DB `today` ra khỏi tổng `kwh` trước khi cộng phần live hôm nay.
                                    .max(BigDecimal.ZERO) // Đảm bảo sản lượng kWh sau khấu trừ không bị âm (`>= 0`) nếu có sai số làm tròn.
                                    .setScale(4, RoundingMode.HALF_UP); // Chuẩn hóa sản lượng kWh về đúng 4 chữ số thập phân theo chuẩn `HALF_UP`.
                        }
                    }

                    runtime += liveStats.runtimeSeconds(); // Cộng số giây chạy LIVE tính từ 00:00 hôm nay vào tổng `runtime` của thiết bị.
                    autoRuntime += liveStats.autoRuntimeSeconds(); // Cộng số giây chạy tự động LIVE hôm nay vào tổng `autoRuntime` của thiết bị.
                    manualRuntime = Math.max(0L, runtime - autoRuntime); // Tính lại tổng số giây chạy thủ công `manualRuntime` sau khi đã hợp nhất phần live hôm nay.
                    kwh = kwh.add(liveStats.kwh()).setScale(4, RoundingMode.HALF_UP); // Cộng sản lượng kWh LIVE hôm nay vào tổng kWh và chuẩn hóa 4 chữ số thập phân.
                    cost = resolveDynamicEstimatedCost(kwh, unitPrice, cost); // Tính lại tiền điện động trên tổng kWh mới nhất theo đơn giá hiện hành của `System`.
                }
            }

            // Đánh giá cảnh báo bật quên (`isOverRuntimeAlert`): đúng khi thiết bị đang bật (`isCurrentlyOn`), có cấu hình ngưỡng `maxOnMinutes > 0`,
            // và chuỗi bật liên tục hiện tại đã vượt quá `maxOnMinutes * 60` giây:
            boolean isOverAlert = isCurrentlyOn // Điều kiện 1: Thiết bị phải đang thực sự bật tại thời điểm hiện tại (và Gateway còn online).
                    && dev.getMaxOnMinutes() != null // Điều kiện 2: Người dùng đã thiết lập ngưỡng cảnh báo `maxOnMinutes` cho thiết bị.
                    && dev.getMaxOnMinutes() > 0 // Điều kiện 3: Ngưỡng phút phải dương (`> 0`), giá trị 0 hoặc âm xem như tắt cảnh báo.
                    && currentOnDurationSeconds > (dev.getMaxOnMinutes() * 60L); // Điều kiện 4: Thời gian bật liên tục hiện tại đã vượt quá ngưỡng cảnh báo (quy đổi `maxOnMinutes` sang giây).

            // Gắn hậu tố `" (Đã gỡ bỏ)"` cho thiết bị đã xóa mềm để chủ nhà nhận biết đây là dữ liệu lịch sử của thiết bị cũ:
            String displayName = isDeletedDevice ? dev.getName() + " (Đã gỡ bỏ)" : dev.getName(); // Gắn hậu tố `" (Đã gỡ bỏ)"` cho thiết bị cũ để chủ nhà phân biệt trên UI.

            // Đóng gói đủ 17 trường của `DeviceUsageResponse` và thêm vào danh sách kết quả:
            results.add(DeviceUsageResponse.builder()
                    .deviceId(dev.getId()) // Gắn khóa chính `UUID` của thiết bị chấp hành để Frontend làm key danh sách và điều hướng chi tiết.
                    .deviceName(displayName) // Gắn tên hiển thị của thiết bị (đã tự động gắn hậu tố `" (Đã gỡ bỏ)"` nếu thiết bị bị xóa mềm).
                    .spaceId(dev.getSpaceId()) // Gắn `UUID` của phòng chứa thiết bị để Frontend có thể lọc hoặc nhóm theo phòng.
                    .spaceName(spaceNameMap.getOrDefault(dev.getSpaceId(), "Chưa phân loại")) // Tên phòng tra từ `spaceNameMap`, fallback `"Chưa phân loại"` nếu thiếu phòng.
                    .ratedPowerWatts(ratedWatts) // Công suất định mức gốc từ `DeviceTemplate` (đơn vị Watt) để hiển thị tham chiếu trên bảng.
                    .powerOverrideWatts(overrideWatts) // Công suất người dùng ghi đè riêng cho thiết bị (Watt, có thể `null` nếu đang dùng theo template).
                    .effectiveWatts(effectiveWatts) // Công suất hiệu dụng thực tế dùng để tính điện năng (`override > attributes > template`).
                    .runtimeSeconds(runtime) // Tổng thời gian thiết bị hoạt động trong kỳ báo cáo (tính bằng giây, đã hợp nhất live hôm nay).
                    .formattedRuntime(EnergyMetricSupport.formatRuntime(runtime)) // Chuỗi giờ chạy thân thiện (`"Xh YYm"` / `"Xh YYm ZZs"`) từ `EnergyMetricSupport`.
                    .autoRuntimeSeconds(autoRuntime) // Tổng thời gian thiết bị chạy tự động theo Rule/Schedule trong kỳ (tính bằng giây).
                    .manualRuntimeSeconds(manualRuntime) // Tổng thời gian thiết bị chạy do người dùng điều khiển thủ công (tính bằng giây).
                    .totalKwh(kwh) // Tổng điện năng tiêu thụ của thiết bị trong kỳ (đơn vị kWh, chuẩn hóa 4 chữ số thập phân `HALF_UP`).
                    .estimatedCost(cost) // Tiền điện ước tính của riêng thiết bị trong kỳ (đơn vị VND, làm tròn 2 chữ số thập phân).
                    .isCurrentlyOn(isCurrentlyOn) // Trạng thái thiết bị đang bật thực tế tại thời điểm hiện tại (bị ép `false` nếu Gateway offline).
                    .currentOnDurationSeconds(currentOnDurationSeconds) // Thời lượng đã bật liên tục của phiên hiện tại tính từ lệnh ON mở chuỗi (giây).
                    .maxOnMinutes(dev.getMaxOnMinutes()) // Ngưỡng cảnh báo bật tối đa do người dùng cấu hình cho thiết bị (tính bằng phút).
                    .isOverRuntimeAlert(isOverAlert) // Cờ bật cảnh báo đỏ trên UI khi thiết bị bị bật quên quá ngưỡng `maxOnMinutes` quy định.
                    .build()); // Hoàn tất dựng một phần tử `DeviceUsageResponse` (17 trường) và đưa vào danh sách kết quả `results`.
        }

        // Sắp xếp bảng xếp hạng giảm dần theo `totalKwh` tiêu thụ; nếu hai thiết bị bằng kWh thì ưu tiên thiết bị có `runtimeSeconds` lớn hơn đứng trước:
        results.sort((a, b) -> {
            int comp = b.getTotalKwh().compareTo(a.getTotalKwh()); // So sánh giảm dần theo sản lượng `totalKwh` để đưa thiết bị tốn điện nhất lên đầu bảng.
            if (comp != 0) return comp; // Nếu sản lượng kWh khác nhau thì trả ngay thứ tự xếp hạng theo kWh mà không cần xét tiếp thời gian chạy.
            return Long.compare(b.getRuntimeSeconds(), a.getRuntimeSeconds()); // Nếu bằng kWh (ví dụ cùng 0 kWh vì chưa khai báo Watt), xếp theo tổng giây chạy giảm dần.
        });

        return results; // Trả danh sách bảng xếp hạng thiết bị tiêu thụ điện đầy đủ về cho `EnergyController`.
    }
```

---

## 4. `getDailyUsages()` — Chuỗi thời gian theo ngày cho biểu đồ (`GET /api/v1/energy/daily`)

```java
    // =========================================================================
    // 3. THỐNG KÊ THEO NGÀY (DAILY TIME SERIES CHO BIỂU ĐỒ XU HƯỚNG NĂNG LƯỢNG THEO NGÀY)
    // Móc nối: Gom tổng theo ngày qua `aggregateDailyByDeviceIds`, tính live hôm nay và thay thế điểm `today`; phần điền các ngày trống 0 kWh do Frontend `fillDailyUsageTimeline` thực hiện.
    // =========================================================================
    @Override // Ghi đè phương thức `getDailyUsages` từ interface `EnergyService` để trình biên dịch kiểm tra chặt chẽ chữ ký hàm.
    @Transactional(readOnly = true) // Transaction chỉ đọc (`readOnly = true`) vì hàm chỉ tổng hợp chuỗi thời gian theo ngày từ `daily_energy_usage` và `action_logs`.
    public List<DailyUsagePoint> getDailyUsages(UUID systemId, LocalDate from, LocalDate to) { // Điểm vào API `GET /api/v1/energy/daily`: trả chuỗi điểm theo ngày cho biểu đồ SVG trên Frontend.
        // Bước 1: Tìm ngôi nhà theo `systemId` (không thấy -> ném `404 SYSTEM_NOT_FOUND`) và kiểm tra quyền sở hữu chống IDOR (403).
        System system = // Gọi `systemRepository.findById(systemId)` để tải ngôi nhà làm gốc xác thực và lấy đơn giá điện.
                systemRepository.findById(systemId).orElseThrow(() -> new AppException(ErrorCode.SYSTEM_NOT_FOUND)); // Nếu `systemId` không tồn tại trong DB thì ném ngoại lệ `404 SYSTEM_NOT_FOUND`.
        verifySystemOwnership(system); // Đảm bảo chỉ chủ sở hữu `System` mới được đọc biểu đồ tiêu thụ điện theo ngày.

        // Bước 2: Chuẩn hóa khoảng ngày `[startDate, endDate]`: mặc định 30 ngày gần nhất, tự đảo chiều nếu `from > to`, kẹp tối đa 366 ngày:
        LocalDate startDate = (from != null) ? from : LocalDate.now().minusDays(29); // Lấy ngày bắt đầu `from` hoặc mặc định lùi 29 ngày tính từ hôm nay (đủ 30 ngày).
        LocalDate endDate = (to != null) ? to : LocalDate.now(); // Lấy ngày kết thúc `to` hoặc mặc định lấy ngày hôm nay theo giờ máy chủ.
        if (startDate.isAfter(endDate)) { // Kiểm tra nếu người dùng truyền `from > to` thì tự động hoán đổi hai đầu mút.
            LocalDate tmp = startDate; // Lưu tạm `startDate` để hoán đổi hai đầu mút khi người dùng chọn ngày ngược.
            startDate = endDate; // Đặt ngày nhỏ hơn làm `startDate` để truy vấn SQL `BETWEEN` luôn trả về khoảng hợp lệ.
            endDate = tmp; // Đặt ngày lớn hơn làm `endDate` để hoàn tất hoán đổi hai biên khoảng thời gian.
        }
        if (java.time.temporal.ChronoUnit.DAYS.between(startDate, endDate) > MAX_QUERY_RANGE_DAYS) { // Kẹp khoảng thời gian truy vấn tối đa 366 ngày để tránh quét chuỗi ngày quá dài.
            startDate = endDate.minusDays(MAX_QUERY_RANGE_DAYS); // Kẹp khoảng truy vấn tối đa 366 ngày tính ngược từ `endDate` nhằm bảo vệ hiệu năng DB.
        }

        // Bước 3: Lấy danh sách toàn bộ `Space` thuộc `systemId` (gồm cả phòng đã xóa mềm); nếu rỗng thì trả về danh sách rỗng bất biến:
        List<Space> spaces = findSpacesForEnergyReport(systemId); // Gọi native SQL qua `findSpacesForEnergyReport` để giữ cả lịch sử các phòng đã xóa mềm.
        if (spaces.isEmpty()) { // Nếu ngôi nhà không có phòng nào thì thoát sớm với danh sách rỗng bất biến để tiết kiệm truy vấn DB.
            return Collections.emptyList(); // Ngôi nhà không có phòng nào thì không có chuỗi thời gian tiêu thụ điện.
        }

        // Trích xuất `spaceIds` và lấy toàn bộ thiết bị thuộc các phòng đó (gồm cả thiết bị đã xóa mềm):
        // Lưu ý nhỏ: ở đây chưa lọc `ACTUATOR` trước khi gọi `aggregateDailyByDeviceIds`, nhưng `SENSOR` vốn không có bản ghi trong `daily_energy_usage`; nhánh live hôm nay bên dưới sẽ lọc kỹ `ACTUATOR`.
        List<UUID> spaceIds = spaces.stream().map(Space::getId).toList(); // Trích xuất danh sách `UUID` của toàn bộ phòng thuộc ngôi nhà để truyền vào truy vấn thiết bị.
        List<Device> devices = findDevicesForEnergyReport(spaceIds); // Lấy tất cả thiết bị thuộc các phòng của `System` (gồm cả thiết bị đã xóa mềm) để gom `deviceIds`.
        if (devices.isEmpty()) { // Nếu không có thiết bị nào thì thoát sớm tránh gửi `IN ()` rỗng xuống câu JPQL.
            return Collections.emptyList(); // Nếu chưa có thiết bị nào thì trả về mảng rỗng bất biến thay vì chạy SQL `IN ()`.
        }

        // Bước 4: Lấy đơn giá điện hiện hành của `System` và chạy câu JPQL `GROUP BY u.recordDate` để gom tổng sản lượng từng ngày đã chốt trong DB:
        BigDecimal unitPrice = EnergyMetricSupport.resolveUnitPrice(system); // Lấy đơn giá điện hiện hành (VND/kWh) của ngôi nhà từ `EnergyMetricSupport` (mặc định `2500`).
        List<UUID> deviceIds = devices.stream().map(Device::getId).toList(); // Gom tất cả `deviceId` của ngôi nhà truyền vào mệnh đề `IN :deviceIds` của câu JPQL tổng hợp theo ngày.
        List<DailyEnergyUsageRepository.DailyEnergyProjection> dailyAggs = // Chạy 1 câu JPQL `GROUP BY u.recordDate` để gom tổng sản lượng từng ngày trực tiếp trên PostgreSQL.
                dailyEnergyUsageRepository.aggregateDailyByDeviceIds(deviceIds, startDate, endDate); // Trả danh sách `DailyEnergyProjection` sắp tăng dần theo `recordDate` trong khoảng `[startDate, endDate]`.

        // Chuyển kết quả `DailyEnergyProjection` sang `List<DailyUsagePoint>` có khả năng chỉnh sửa (`new ArrayList<>`) để bước sau có thể thay thế/chèn điểm `today`:
        List<DailyUsagePoint> points = new ArrayList<>(dailyAggs.stream() // Mở Stream trên các ngày đã chốt từ `daily_energy_usage` và bọc bằng `ArrayList` có thể sửa đổi.
                .map(p -> { // Biến đổi mỗi Projection theo ngày từ DB thành DTO `DailyUsagePoint`.
                    long runtime = (p.getRuntimeSeconds() != null) ? p.getRuntimeSeconds() : 0L; // Tổng giây chạy trong ngày `p.getRecordDate()` (mặc định `0L` nếu cột tổng trong DB trả về `null`).
                    long autoRuntime = (p.getAutoRuntimeSeconds() != null) ? p.getAutoRuntimeSeconds() : 0L; // Tổng số giây chạy tự động theo Rule/Schedule trong ngày đó (mặc định 0).
                    long manualRuntime = Math.max(0L, runtime - autoRuntime); // Giây chạy thủ công suy ra từ hiệu `runtime - autoRuntime`, kẹp không âm.
                    BigDecimal pointKwh = (p.getTotalKwh() != null) // Kiểm tra cột `totalKwh` tổng hợp trong ngày có khác `null` hay không trước khi chuẩn hóa scale.
                            ? p.getTotalKwh().setScale(4, RoundingMode.HALF_UP) // Chuẩn hóa tổng kWh trong ngày về 4 chữ số thập phân theo chuẩn `HALF_UP`.
                            : BigDecimal.ZERO.setScale(4, RoundingMode.HALF_UP); // Hoặc trả về `"0.0000"` kWh nếu cột tổng trong bảng `daily_energy_usage` là `null`.
                    BigDecimal pointCost = resolveDynamicEstimatedCost(pointKwh, unitPrice, p.getEstimatedCost()); // Tính động chi phí tiền điện ngày đó theo đơn giá hiện hành của `System`.
                    return DailyUsagePoint.builder() // Khởi tạo Builder tạo DTO điểm dữ liệu ngày cho biểu đồ xu hướng tiêu thụ điện trên Frontend.
                            .date(p.getRecordDate()) // Ngày ghi nhận (`yyyy-MM-dd`) dùng làm trục hoành trên biểu đồ đường/cột.
                            .runtimeSeconds(runtime) // Tổng số giây chạy của toàn bộ thiết bị trong ngày đó (lấy từ `SUM(runtimeSeconds)`).
                            .formattedRuntime(EnergyMetricSupport.formatRuntime(runtime)) // Chuỗi giờ chạy định dạng đẹp để hiển thị trong tooltip khi hover cột biểu đồ.
                            .autoRuntimeSeconds(autoRuntime) // Tổng thời lượng chạy tự động theo Rule/Schedule trong ngày đó (tính bằng giây).
                            .manualRuntimeSeconds(manualRuntime) // Tổng thời lượng chạy thủ công trong ngày đó (suy ra từ `runtime - autoRuntime`).
                            .totalKwh(pointKwh) // Tổng điện năng tiêu thụ của toàn bộ thiết bị trong ngày đó (kWh, scale 4).
                            .estimatedCost(pointCost) // Tổng tiền điện ước tính trong ngày đó (VND, nhân động theo đơn giá hiện hành).
                            .build(); // Hoàn tất tạo một điểm dữ liệu ngày `DailyUsagePoint` đưa vào danh sách `points`.
                })
                .toList()); // Thu về list tạm thời rồi sao chép vào `new ArrayList<>(...)` ở ngoài để có thể `.removeIf`/`.add`/`.sort`.

        // Bước 5: Nếu khoảng ngày `[startDate, endDate]` có chứa ngày HÔM NAY (`today`), ta tính tổng LIVE của toàn bộ `ACTUATOR` đang sống
        // rồi thay thế điểm `today` trong `points` để biểu đồ luôn cập nhật theo thời gian thực thay vì chờ đến cronjob 00:05 sáng mai:
        LocalDate today = LocalDate.now(); // Lấy ngày hiện tại theo múi giờ máy chủ (`Asia/Ho_Chi_Minh`) để đối chiếu với biên `[startDate, endDate]`.
        boolean includesToday = !startDate.isAfter(today) && !endDate.isBefore(today); // Đúng khi `today` nằm trọn trong khoảng `[startDate, endDate]` đã chọn.
        if (includesToday) { // Chỉ tính tổng live của riêng ngày hôm nay khi khoảng người dùng chọn có chứa `today`.
            // Lọc chỉ giữ các `ACTUATOR` còn hoạt động (`deletedAt == null`) vì thiết bị đã xóa mềm không phát sinh hoạt động live mới:
            List<Device> actuators = devices.stream() // Mở Stream trên toàn bộ thiết bị của ngôi nhà để lọc ra các `ACTUATOR` còn sống.
                    .filter(d -> d.getDeletedAt() == null && d.getEffectiveType() == DeviceType.ACTUATOR) // Chỉ giữ lại các `ACTUATOR` đang hoạt động (chưa bị xóa mềm khỏi nhà).
                    .toList(); // Thu về danh sách `actuators` phục vụ nạp lô template/controller và tính live hôm nay.
            Map<UUID, DeviceTemplate> templateMap = loadTemplateMap(actuators); // Nạp hàng loạt `DeviceTemplate` theo lô để tránh N+1 query metadata công suất.
            Map<UUID, Controller> controllerMap = loadControllerMap(actuators); // Nạp hàng loạt `Controller` theo lô để kiểm tra trạng thái online/LWT.

            long nowMillis = java.lang.System.currentTimeMillis(); // Chốt mốc thời gian hiện tại thống nhất cho tất cả thiết bị trong ngày hôm nay.
            long todayLiveRuntime = 0L; // Biến tích lũy tổng thời gian chạy (giây) của toàn bộ thiết bị trong ngày hôm nay.
            long todayLiveAutoRuntime = 0L; // Biến tích lũy tổng số giây chạy tự động (`AUTOMATED`/`RULE`) ngày hôm nay của cả nhà.
            BigDecimal todayLiveKwh = BigDecimal.ZERO.setScale(4, RoundingMode.HALF_UP); // Biến tích lũy tổng sản lượng điện (kWh, scale 4) ngày hôm nay của cả nhà.
            BigDecimal todayLiveCost = BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP); // Biến tích lũy tổng chi phí tiền điện (VND, scale 2) ngày hôm nay của cả nhà.
            boolean anyLiveToday = false; // Cờ đánh dấu xem có ít nhất 1 thiết bị phát sinh hoạt động live hôm nay hay không.

            // Duyệt qua từng `ACTUATOR` đang hoạt động để cộng dồn đóng góp vào điểm dữ liệu của ngày hôm nay:
            for (Device dev : actuators) {
                DeviceTemplate tmpl = dev.getTemplateId() != null ? templateMap.get(dev.getTemplateId()) : null; // Tra cứu `DeviceTemplate` từ `templateMap` trong O(1) để lấy `ratedPowerWatts` mặc định.
                Controller ctrl = dev.getControllerId() != null ? controllerMap.get(dev.getControllerId()) : null; // Tra cứu `Controller` từ `controllerMap` để lấy `isOnline` và `lastActive` phục vụ kẹp LWT.
                BigDecimal effectiveWatts = EnergyMetricSupport.resolveEffectiveWatts(dev, tmpl); // Lấy công suất hiệu dụng (W) theo 3 tầng ưu tiên (`powerOverrideWatts > attributes > template.ratedPowerWatts`) để quy đổi kWh.
                TodayLiveStats liveStats = // Gọi `computeTodayLiveStats` để tính số liệu live hôm nay cho thiết bị `dev`.
                        computeTodayLiveStats(dev.getId(), today, effectiveWatts, unitPrice, nowMillis, ctrl); // Tính toán chỉ số hoạt động live hôm nay cho thiết bị `dev` từ `action_logs`.
                if (liveStats.hasLiveActivity()) { // Nếu thiết bị có nhật ký hoạt động hôm nay (hoặc đang bật vắt qua từ trước 00:00) thì cộng số liệu live.
                    anyLiveToday = true; // Đánh dấu toàn nhà có hoạt động live hôm nay nên cần dựng/ghi đè `todayPoint`.
                    todayLiveRuntime += liveStats.runtimeSeconds(); // Cộng dồn số giây chạy live của thiết bị `dev` vào tổng hôm nay của cả nhà.
                    todayLiveAutoRuntime += liveStats.autoRuntimeSeconds(); // Cộng dồn số giây chạy tự động live của thiết bị `dev` vào tổng hôm nay.
                    todayLiveKwh = todayLiveKwh.add(liveStats.kwh()).setScale(4, RoundingMode.HALF_UP); // Cộng dồn sản lượng kWh live của `dev` và giữ chuẩn scale 4 chữ số thập phân.
                    todayLiveCost = todayLiveCost.add(liveStats.cost()).setScale(2, RoundingMode.HALF_UP); // Cộng dồn chi phí tiền điện live của `dev` và giữ scale 2 chữ số thập phân.
                } else { // Ngược lại, nếu thiết bị không có log live hôm nay, vẫn kiểm tra xem DB có bản ghi `today` sẵn (do seed/sync) hay không:
                    // Nếu thiết bị không có hoạt động live hôm nay từ `action_logs` nhưng lại có bản ghi `today` trong `daily_energy_usage`
                    // (ví dụ do test hoặc seed dữ liệu trực tiếp vào bảng tổng hợp), ta vẫn cộng góp bản ghi DB đó vào `todayLive*` để không làm mất số khi thay thế `todayPoint`:
                    Optional<DailyEnergyUsage> existingTodayOpt = // Truy vấn bản ghi `daily_energy_usage` của thiết bị `dev` cho riêng ngày `today`.
                            dailyEnergyUsageRepository.findByDeviceIdAndRecordDate(dev.getId(), today); // Tránh đánh mất số liệu `today` đã có trong DB khi thay thế điểm `todayPoint`.
                    if (existingTodayOpt.isPresent()) { // Nếu thiết bị này có bản ghi `today` sẵn trong DB thì cộng góp vào tổng hôm nay.
                        DailyEnergyUsage u = existingTodayOpt.get(); // Lấy bản ghi `daily_energy_usage` của chính thiết bị này trong ngày `today`.
                        todayLiveRuntime += (u.getRuntimeSeconds() != null ? u.getRuntimeSeconds() : 0L); // Cộng bù `runtimeSeconds` từ bản ghi DB `today` để không mất dữ liệu khi ghi đè điểm hôm nay.
                        todayLiveAutoRuntime += (u.getAutoRuntimeSeconds() != null ? u.getAutoRuntimeSeconds() : 0L); // Cộng bù `autoRuntimeSeconds` (thời gian chạy tự động do rule) từ bản ghi DB `today` vào tổng tích lũy hôm nay để không bị hụt số khi ghi đè điểm live.
                        if (u.getTotalKwh() != null) { // Kiểm tra null-safe trước khi cộng bù `totalKwh` từ bản ghi DB của ngày hôm nay.
                            todayLiveKwh = todayLiveKwh.add(u.getTotalKwh()).setScale(4, RoundingMode.HALF_UP); // Cộng bù `totalKwh` từ bản ghi DB `today` và giữ chuẩn 4 chữ số thập phân.
                        }
                        if (u.getEstimatedCost() != null) { // Kiểm tra null-safe trước khi cộng bù `estimatedCost` từ bản ghi DB của ngày hôm nay.
                            todayLiveCost = // Cộng dồn chi phí tiền điện đã lưu từ bản ghi DB ngày `today` vào tổng chi phí hôm nay.
                                    todayLiveCost.add(u.getEstimatedCost()).setScale(2, RoundingMode.HALF_UP); // Cộng bù `estimatedCost` từ bản ghi DB `today` (scale 2 chữ số thập phân).
                        }
                    }
                }
            }

            // Nếu hôm nay thực sự có hoạt động live và tổng giây chạy > 0, tạo `todayPoint` mới, xóa điểm `today` cũ (nếu có) và sắp xếp tăng dần theo ngày:
            if (anyLiveToday && todayLiveRuntime > 0L) { // Chỉ thay thế điểm `today` khi hôm nay thực sự phát sinh hoạt động live với tổng thời gian chạy dương.
                long manualRuntime = Math.max(0L, todayLiveRuntime - todayLiveAutoRuntime); // Tính tổng giây chạy thủ công hôm nay từ hiệu `total - auto` (kẹp không âm).
                DailyUsagePoint todayPoint = DailyUsagePoint.builder() // Khởi tạo Builder dựng điểm dữ liệu tổng hợp LIVE cho ngày hôm nay trên biểu đồ xu hướng.
                        .date(today) // Gắn nhãn ngày hôm nay (`today`) làm khóa thời gian cho điểm cuối của biểu đồ.
                        .runtimeSeconds(todayLiveRuntime) // Tổng giây chạy thực tế hôm nay của toàn bộ thiết bị trong nhà (đã hợp nhất live + DB).
                        .formattedRuntime(EnergyMetricSupport.formatRuntime(todayLiveRuntime)) // Chuỗi định dạng giờ chạy hôm nay (`"Xh YYm"` / `"Xh YYm ZZs"`) cho tooltip biểu đồ.
                        .autoRuntimeSeconds(todayLiveAutoRuntime) // Tổng số giây chạy tự động theo Rule/Schedule hôm nay trên toàn bộ thiết bị trong nhà.
                        .manualRuntimeSeconds(manualRuntime) // Tổng số giây chạy thủ công hôm nay (suy ra từ `todayLiveRuntime - todayLiveAutoRuntime`).
                        .totalKwh(todayLiveKwh) // Tổng điện năng tiêu thụ hôm nay của cả ngôi nhà (đơn vị kWh, chuẩn scale 4 chữ số thập phân).
                        .estimatedCost(resolveDynamicEstimatedCost(todayLiveKwh, unitPrice, todayLiveCost)) // Tính lại tiền điện hôm nay theo đơn giá hiện hành của `System` (fallback `todayLiveCost`).
                        .build(); // Hoàn tất dựng `todayPoint` để đưa vào danh sách chuỗi thời gian `points`.
                points.removeIf(p -> today.equals(p.getDate())); // Gỡ điểm `today` cũ lấy từ `dailyAggs` (nếu đã có) để tránh bị 2 điểm trùng ngày trên biểu đồ.
                points.add(todayPoint); // Chèn điểm `todayPoint` đã hợp nhất dữ liệu live mới nhất vào danh sách.
                points.sort((a, b) -> a.getDate().compareTo(b.getDate())); // Sắp xếp lại toàn bộ chuỗi theo thứ tự thời gian tăng dần để biểu đồ vẽ đúng từ trái sang phải.
            }
        }

        return points; // Trả chuỗi điểm dữ liệu theo ngày về cho `EnergyController` (Frontend sẽ tự điền các ngày trống 0 kWh qua `fillDailyUsageTimeline`).
    }
```

---

## 5. Cronjob `00:05`, Startup Catch-up 7 ngày & `calculateDailyEnergyForDeviceAndDate()`

```java
    // =========================================================================
    // 4. THUẬT TOÁN JOB GHÉP CẶP ON/OFF VÀ TÍNH NĂNG LƯỢNG HÀNG NGÀY (CRONJOB 00:05, CATCH-UP 7 NGÀY & UPSERT)
    // Móc nối: Chốt số liệu từ `action_logs` sang `daily_energy_usage` qua 4 điểm gọi: Cronjob 00:05 (`@Scheduled`), Startup Catch-up 7 ngày (`ApplicationReadyEvent`), `/recalculate`, và `EdgeSyncServiceImpl`.
    // =========================================================================

    // Cronjob chạy tự động lúc 00:05:00 sáng hằng ngày (biểu thức cron: giây=0, phút=5, giờ=0) để chốt toàn bộ số liệu của ngày hôm qua (`yesterday`).
    // Lưu ý Spring AOP: hàm này cố tình KHÔNG gắn `@Transactional`, nên khi gọi `calculateDailyEnergyForDate(yesterday)` qua `this` (self-invocation),
    // proxy transaction không chặn ngoài -> lỗi ở thiết bị A không rollback kết quả của thiết bị B.
    @Scheduled(cron = "0 5 0 * * *") // Lên lịch chạy tự động định kỳ lúc 00:05:00 sáng mỗi ngày theo múi giờ mặc định của JVM (`Asia/Ho_Chi_Minh`).
    public void scheduleDailyEnergyCalculation() { // Hàm cronjob ban đêm chịu trách nhiệm tự động chốt số liệu điện năng của ngày hôm qua sang `daily_energy_usage`.
        LocalDate yesterday = LocalDate.now().minusDays(1); // Lấy ngày hôm qua vừa kết thúc lúc 23:59:59 để chốt bảng tổng hợp lịch sử theo ngày.
        log.info("[EnergyJob] Running nightly energy calculation for date: {}", yesterday); // Ghi nhật ký mức `info` đánh dấu thời điểm bắt đầu phiên chốt số liệu ban đêm cho ngày `yesterday`.
        calculateDailyEnergyForDate(yesterday); // Ủy thác xử lý cho `calculateDailyEnergyForDate` để tính lần lượt toàn bộ thiết bị `ACTUATOR` trong hệ thống.
    }

    /**
     * MT-02: Startup Catch-up Backfill — tự động rà 7 ngày gần nhất khi ứng dụng khởi động,
     * chốt bù cho các ngày có hoạt động trong action_logs nhưng bị lỡ hẹn Cronjob 00:05.
     */
    // Lắng nghe sự kiện `ApplicationReadyEvent` (chỉ kích hoạt 1 lần sau khi toàn bộ Spring Context & DB Pool đã sẵn sàng phục vụ):
    @org.springframework.context.event.EventListener(org.springframework.boot.context.event.ApplicationReadyEvent.class)
    @Transactional // Gói quá trình rà soát và backfill 7 ngày vào transaction (các thiết bị lỗi đơn lẻ vẫn được bắt trong `try-catch` để không làm gãy quá trình khởi động app).
    public void catchUpMissedDailyCalculationsOnStartup() { // Cơ chế MT-02 tự phục hồi dữ liệu bị thiếu trong 7 ngày qua nếu server từng tắt/restart qua mốc 00:05.
        // Lấy toàn bộ thiết bị `ACTUATOR` trong hệ thống; nếu chưa có thiết bị nào thì thoát sớm để khởi động server nhanh:
        List<Device> devices = deviceRepository.findAll().stream() // Tải toàn bộ thiết bị hiện có trong DB và mở Stream để lọc riêng `ACTUATOR`.
                .filter(d -> d.getEffectiveType() == DeviceType.ACTUATOR) // Chỉ thiết bị chấp hành (`ACTUATOR`) mới phát sinh chu kỳ bật/tắt cần chốt `daily_energy_usage`.
                .toList(); // Thu về danh sách các `ACTUATOR` cần kiểm tra và tính bù dữ liệu 7 ngày gần nhất.
        if (devices.isEmpty()) { // Nếu hệ thống chưa có thiết bị chấp hành (`ACTUATOR`) nào thì kết thúc ngay tiến trình startup catch-up.
            return; // Thoát sớm ngay lúc khởi động Server để không tốn thời gian quét 7 ngày vô ích.
        }
        LocalDate today = LocalDate.now(); // Lấy mốc ngày hôm nay làm gốc để lùi về 7 ngày gần nhất (`daysAgo = 1..7`).
        // Vòng lặp ngoài duyệt ngược từ hôm qua (`daysAgo = 1`) đến 7 ngày trước (`daysAgo = 7`), không bao gồm hôm nay vì hôm nay chưa kết thúc:
        for (int daysAgo = 1; daysAgo <= 7; daysAgo++) {
            LocalDate targetDate = today.minusDays(daysAgo); // Ngày mục tiêu cần kiểm tra xem đã được chốt số liệu hay chưa trong bảng tổng hợp `daily_energy_usage`.
            Timestamp startOfDay = Timestamp.valueOf(targetDate.atStartOfDay()); // Chuyển mốc `00:00:00.000` đầu ngày `targetDate` sang `Timestamp` để truy vấn `action_logs`.
            Timestamp endOfDay = Timestamp.valueOf(targetDate.plusDays(1).atStartOfDay()); // Chuyển mốc `00:00:00.000` đầu ngày kế tiếp (`targetDate + 1`) sang `Timestamp` làm cận trên truy vấn.
            // Vòng lặp trong duyệt từng `ACTUATOR` để phát hiện lỗ hổng dữ liệu của ngày `targetDate`:
            for (Device device : devices) { // Duyệt qua từng thiết bị chấp hành để kiểm tra và chốt bù dữ liệu bị thiếu cho ngày `targetDate`.
                try { // Bọc từng cặp `(device, targetDate)` trong `try-catch` riêng để lỗi của 1 thiết bị không làm hỏng việc backfill các thiết bị khác.
                    // Kiểm tra xem cặp `(deviceId, targetDate)` đã tồn tại trong `daily_energy_usage` chưa (nếu có rồi thì không tính đè để tiết kiệm CPU):
                    boolean alreadyCalculated = dailyEnergyUsageRepository // Kiểm tra sự tồn tại của bản ghi tổng hợp trong bảng `daily_energy_usage` trước khi quét log.
                            .findByDeviceIdAndRecordDate(device.getId(), targetDate) // Truy vấn theo cặp khóa `(deviceId, recordDate)` trong `daily_energy_usage`.
                            .isPresent(); // Trả về `true` nếu ngày `targetDate` đã được cronjob hoặc đồng bộ chốt từ trước.
                    if (!alreadyCalculated) { // Chỉ tiến hành rà `action_logs` khi ngày `targetDate` thực sự đang bị thiếu bản ghi trong `daily_energy_usage`.
                        // Truy vấn toàn bộ log phát sinh trong ngày `targetDate` của thiết bị này theo thứ tự thời gian tăng dần:
                        List<ActionLog> dayLogs = // Lấy danh sách lệnh điều khiển phát sinh trong `[startOfDay, endOfDay)` của thiết bị.
                                actionLogRepository.findByDeviceIdAndCreatedAtBetweenOrderByCreatedAtAsc( // Truy vấn bảng `action_logs` theo thứ tự thời gian tăng dần để ghép cặp ON/OFF.
                                        device.getId(), startOfDay, endOfDay); // Truyền `device.getId()` cùng 2 biên đầu-cuối ngày làm điều kiện lọc `BETWEEN` trong SQL.
                        // Truy vấn thêm 1 log gần nhất TRƯỚC 00:00 ngày `targetDate` để phát hiện trường hợp thiết bị bật vắt qua nửa đêm:
                        Optional<ActionLog> priorLog = // Lấy bản ghi lệnh cuối cùng xảy ra trước 00:00 của ngày `targetDate` để nối phiên vắt qua nửa đêm.
                                actionLogRepository.findFirstByDeviceIdAndCreatedAtLessThanOrderByCreatedAtDesc( // Sắp xếp giảm dần theo `created_at` để lấy đúng lệnh sát mốc 00:00 nhất.
                                        device.getId(), startOfDay); // Cận trên nghiêm ngặt `< startOfDay` (không bao gồm mốc 00:00 của ngày `targetDate`).
                        // Kiểm tra xem thiết bị có đang ở trạng thái BẬT (`ON`/`TRUE`/`1`/`BEEP`/`OPEN`/`angle > 0`) ngay trước thời điểm 00:00 ngày `targetDate` hay không:
                        boolean hasPriorOn = priorLog.isPresent() // Phải tồn tại ít nhất 1 lệnh trước mốc `00:00:00` của ngày `targetDate` mới xét tiếp trạng thái vắt qua đêm.
                                && com.iot.platform.modules.telemetry.energy.support.EnergyCommandClassifier // Gọi bộ phân loại lệnh chuẩn hóa `EnergyCommandClassifier` cho Relay/Buzzer/Servo.
                                        .isPowerOnCommand(priorLog.get().getCommandPayload()); // Xác nhận lệnh gần nhất trước 00:00 là lệnh BẬT (vắt phiên chạy sang `targetDate`).
                        // Chỉ chạy thuật toán chốt bù nếu ngày đó thực sự có log hoạt động HOẶC có phiên bật vắt qua từ ngày hôm trước (`hasPriorOn`):
                        if (!dayLogs.isEmpty() || hasPriorOn) { // Chỉ gọi tính bù khi thực sự phát sinh lệnh trong ngày hoặc thiết bị đang bật vắt qua 00:00.
                            calculateDailyEnergyForDeviceAndDate(device.getId(), targetDate); // Gọi hàm lõi để ghép cặp `ON -> OFF`, tính kWh và upsert vào bảng `daily_energy_usage`.
                        }
                    }
                } catch (Exception e) { // Bắt mọi lỗi phát sinh cho cặp `(device, targetDate)` để vòng lặp backfill tiếp tục chạy cho phần còn lại.
                    // Nếu một thiết bị/ngày nào đó gặp lỗi bất ngờ lúc backfill, chỉ ghi `warn` và bỏ qua để không chặn toàn bộ Spring Boot startup!
                    log.warn( // Ghi cảnh báo kèm ID thiết bị, ngày mục tiêu và thông điệp lỗi để đội vận hành dễ truy vết.
                            "[EnergyStartupCatchUp] Failed to backfill device {} for date {}: {}", // Mẫu log cảnh báo chuẩn của tiến trình Startup Catch-up 7 ngày khi khởi động.
                            device.getId(), // UUID của thiết bị gặp sự cố trong quá trình tính bù dữ liệu 7 ngày khi khởi động server.
                            targetDate, // Ngày mục tiêu bị lỗi trong cửa sổ 7 ngày backfill để kỹ sư kiểm tra lại.
                            e.getMessage()); // Nội dung thông điệp ngoại lệ phục vụ chẩn đoán nguyên nhân lỗi backfill.
                }
            }
        }
    }

    // Tính và chốt bảng `daily_energy_usage` cho TẤT CẢ các `ACTUATOR` trong 1 ngày `date` cụ thể:
    // Được gọi từ `scheduleDailyEnergyCalculation()` lúc 00:05 và từ API thủ công `POST /api/v1/energy/recalculate` (khi không truyền `deviceId`).
    @Override // Ghi đè phương thức `calculateDailyEnergyForDate` từ interface `EnergyService`.
    @Transactional // Mở transaction cho luồng tính toán toàn bộ thiết bị theo ngày khi được gọi qua Spring Proxy (ví dụ từ `EnergyController`).
    public void calculateDailyEnergyForDate(LocalDate date) { // Duyệt qua mọi `ACTUATOR` để chốt bảng `daily_energy_usage` cho trọn vẹn ngày `date`.
        // Lấy toàn bộ thiết bị có kiểu hiệu dụng là `DeviceType.ACTUATOR` để tính chốt bảng tổng hợp theo ngày:
        List<Device> devices = deviceRepository.findAll().stream() // Tải toàn bộ thiết bị hiện có trong DB và lọc lấy các thiết bị chấp hành (`ACTUATOR`).
                .filter(d -> d.getEffectiveType() == DeviceType.ACTUATOR) // Bỏ qua cảm biến (`SENSOR`) vì cảm biến không tiêu thụ điện theo chu kỳ bật/tắt.
                .toList(); // Thu về danh sách `ACTUATOR` bất biến phục vụ vòng lặp chốt điện năng hằng ngày.
        log.info("[EnergyJob] Calculating energy usage for {} devices on date {}", devices.size(), date); // Ghi nhật ký mức `info` tổng số lượng thiết bị `ACTUATOR` cần chốt trong ngày `date`.
        for (Device device : devices) { // Lặp qua từng thiết bị `ACTUATOR` để tính và upsert số liệu ngày `date`.
            try { // Cô lập lỗi của từng thiết bị trong `try-catch` để đảm bảo tính bền bỉ cho cả lô cronjob.
                calculateDailyEnergyForDeviceAndDate(device.getId(), date); // Gọi hàm lõi tính toán và upsert `daily_energy_usage` cho từng thiết bị riêng biệt.
            } catch (Exception e) { // Nếu 1 thiết bị gặp lỗi (ví dụ dữ liệu bất thường), ghi log error và tiếp tục sang thiết bị kế tiếp.
                // Bắt mọi ngoại lệ ở mức từng thiết bị để một thiết bị lỗi dữ liệu không làm gián đoạn việc chốt điện năng cho các thiết bị khác:
                log.error( // Ghi nhật ký mức `error` khi cronjob chốt ngày thất bại trên một thiết bị cụ thể.
                        "[EnergyJob] Failed to calculate daily energy for device {}: {}", // Mẫu log lỗi chuẩn của job tính năng lượng hằng ngày để cảnh báo vận hành.
                        device.getId(), // UUID của thiết bị gặp sự cố khi chạy cronjob tính năng lượng hằng ngày.
                        e.getMessage()); // Thông điệp ngoại lệ chi tiết giúp kỹ sư vận hành xác định nguyên nhân lỗi.
            }
        }
    }

    // Hàm lõi thực hiện ghép cặp `ActionLog`, quy đổi kWh/tiền điện và UPSERT bảng `daily_energy_usage` cho ĐÚNG 1 thiết bị trong 1 ngày `date`.
    // Điểm hội tụ của 4 luồng: (1) Cronjob 00:05, (2) Startup Catch-up 7 ngày, (3) `POST /api/v1/energy/recalculate`, và (4) `EdgeSyncServiceImpl` khi đồng bộ log offline!
    @Override // Ghi đè phương thức `calculateDailyEnergyForDeviceAndDate` từ interface `EnergyService`.
    @Transactional // Đảm bảo quá trình đọc `ActionLog` và upsert `DailyEnergyUsage` diễn ra nguyên tử trong một transaction.
    public DailyEnergyUsage calculateDailyEnergyForDeviceAndDate(UUID deviceId, LocalDate date) { // Tính toán và lưu chốt sản lượng tiêu thụ 1 ngày cho 1 thiết bị cụ thể.
        // Bước 1: Tìm thiết bị theo `deviceId`; nếu không tồn tại hoặc đã bị xóa mềm (qua `@SQLRestriction`) -> ném `404 DEVICE_NOT_FOUND`.
        Device device = // Truy vấn Entity `Device` theo `deviceId` làm đầu vào cho công suất và vị trí `Space`.
                deviceRepository.findById(deviceId).orElseThrow(() -> new AppException(ErrorCode.DEVICE_NOT_FOUND)); // Ném ngoại lệ `404 DEVICE_NOT_FOUND` nếu thiết bị không tồn tại hoặc đã bị xóa mềm.

        // Bước 2: Xác định công suất hiệu dụng (`ratedPowerWatts`): chỉ truy vấn `DeviceTemplate` nếu thiết bị chưa cấu hình `powerOverrideWatts > 0` (tiết kiệm 1 query):
        DeviceTemplate template = null; // Khởi tạo biến `template` bằng `null` để chỉ truy vấn bảng mẫu thiết bị khi thực sự cần fallback.
        if ((device.getPowerOverrideWatts() == null // Kiểm tra xem thiết bị có bỏ trống `powerOverrideWatts` hay không trước khi fallback sang template.
                        || device.getPowerOverrideWatts().compareTo(BigDecimal.ZERO) <= 0) // Hoặc `powerOverrideWatts <= 0` nên vẫn cần fallback sang công suất chuẩn của template.
                && device.getTemplateId() != null) { // Và thiết bị có gắn `templateId` hợp lệ để truy vấn công suất định mức.
            template = deviceTemplateRepository.findById(device.getTemplateId()).orElse(null); // Truy vấn `DeviceTemplate` theo `templateId` khi cần fallback lấy `ratedPowerWatts`.
        }
        BigDecimal ratedPowerWatts = EnergyMetricSupport.resolveEffectiveWatts(device, template); // Chọn công suất hiệu dụng theo 3 tầng: `powerOverrideWatts` -> `attributes` -> `template`.

        // Bước 3: Lần ngược từ `Device -> Space -> System` để kiểm tra quyền sở hữu (nếu đang chạy trong HTTP request có JWT) và lấy đơn giá điện `unitPrice`:
        BigDecimal unitPrice = EnergyCostCalculator.DEFAULT_UNIT_PRICE; // Khởi tạo đơn giá mặc định `2500` VND/kWh phòng trường hợp thiếu liên kết `Space`/`System`.
        if (device.getSpaceId() != null) { // Chỉ tra ngược lên `Space` và `System` khi thiết bị có gắn `spaceId` hợp lệ trong DB.
            Space space = spaceRepository.findById(device.getSpaceId()).orElse(null); // Tìm bản ghi `Space` chứa thiết bị trong DB để trích xuất `systemId` chủ quản.
            if (space != null && space.getSystemId() != null) { // Kiểm tra phòng tồn tại trong DB và đã được gán vào một `System` chủ quản hợp lệ.
                System system = systemRepository.findById(space.getSystemId()).orElse(null); // Tìm `System` chứa phòng đó để lấy `ownerId` và `electricityPricePerKwh`.
                verifySystemOwnership(system); // Kiểm tra chống IDOR nếu user gọi API `/recalculate`; nếu chạy từ Cronjob/Startup không có JWT thì tự động bỏ qua an toàn.
                unitPrice = EnergyMetricSupport.resolveUnitPrice(system); // Lấy đơn giá điện hiện hành đang cấu hình trên `System` (hoặc mặc định `2500`).
            }
        }

        // Bước 4: Xác định biên thời gian `[startOfDay, endOfDay)` của ngày `date` và truy vấn 2 tập `ActionLog`:
        Timestamp startOfDay = Timestamp.valueOf(date.atStartOfDay()); // Mốc `00:00:00.000` đầu ngày `date` làm cận dưới cho truy vấn `dayLogs`.
        Timestamp endOfDay = Timestamp.valueOf(date.plusDays(1).atStartOfDay()); // Chuyển mốc `00:00:00.000` đầu ngày kế tiếp (`date + 1`) sang `Timestamp` làm cận trên truy vấn.

        Optional<ActionLog> lastPriorLog = // Tìm lệnh gần nhất TRƯỚC 00:00 của ngày `date` để phát hiện phiên chạy vắt qua nửa đêm.
                actionLogRepository.findFirstByDeviceIdAndCreatedAtLessThanOrderByCreatedAtDesc(deviceId, startOfDay); // Lấy lệnh gần nhất TRƯỚC 00:00 để biết thiết bị có bật vắt qua nửa đêm không.
        List<ActionLog> dayLogs = actionLogRepository.findByDeviceIdAndCreatedAtBetweenOrderByCreatedAtAsc( // Truy vấn danh sách toàn bộ `ActionLog` trong ngày `date` theo thứ tự thời gian tăng dần.
                deviceId, startOfDay, endOfDay); // Lấy toàn bộ các lệnh bật/tắt trong ngày `date` theo thứ tự thời gian tăng dần để ghép cặp `ON -> OFF`.

        // MT-01: Truyền đầy đủ trạng thái `controllerOnline` và `controllerLastActiveMillis` (LWT Guard Cap) vào động cơ tính thời gian chạy:
        // Nếu thiết bị bật dở rồi Gateway bị mất điện/rớt mạng (`isOnline == false`), đoạn chạy mở sẽ bị kẹp tối đa đến `lastActive` thay vì cộng oan đến 23:59:59!
        Controller ctrl = (device.getControllerId() != null && controllerRepository != null) // Nạp thông tin Gateway nếu thiết bị có `controllerId` và bean repository sẵn sàng.
                ? controllerRepository.findById(device.getControllerId()).orElse(null) // Truy vấn bản ghi `Controller` theo ID để đọc cờ `isOnline` và mốc thời gian `lastActive`.
                : null; // Trả `null` nếu thiết bị chưa gắn Gateway hoặc đang chạy unit test cũ không tiêm `controllerRepository`.
        boolean controllerOnline = ctrl == null || !Boolean.FALSE.equals(ctrl.getIsOnline()); // Mặc định coi là online nếu không gắn controller hoặc `isOnline != false`.
        Long controllerLastActiveMillis = (ctrl != null && ctrl.getLastActive() != null) // Kiểm tra xem Gateway có ghi nhận thời điểm hoạt động cuối cùng hay không.
                ? ctrl.getLastActive().getTime() // Đổi mốc `lastActive` của Gateway sang milliseconds để so sánh trực tiếp trong `pairDayLogs`.
                : null; // Nếu chưa từng có `lastActive` thì truyền `null` để `pairDayLogs` xử lý theo mặc định.

        // Bước 5: Ủy thác toàn bộ thuật toán ghép cặp `ON -> OFF`, lọc nhiễu trùng lệnh và kẹp LWT cho `ActionLogRuntimeCalculator.pairDayLogs`:
        // Lưu ý truyền `Optional.empty()` cho `fallbackLastLogOpt` vì đây là hàm tính chốt theo ngày cụ thể, không cần suy đoán trạng thái hiện tại khi ngày đó hoàn toàn vắng log.
        DayRuntimeResult runtimeResult = ActionLogRuntimeCalculator.pairDayLogs( // Gọi động cơ ghép cặp thuần để nhận về `DayRuntimeResult` của ngày `date`.
                date, // Ngày cần tính chốt số liệu (`LocalDate`) để cắt ranh giới `[00:00, 24:00)`.
                lastPriorLog, // Lệnh gần nhất trước mốc 00:00 hôm đó để xử lý phiên bật vắt qua từ ngày hôm trước.
                dayLogs, // Toàn bộ chuỗi lệnh ON/OFF phát sinh trong ngày `date` theo thứ tự thời gian tăng dần.
                Optional.empty(), // Truyền `Optional.empty()` vì hàm tính chốt theo ngày cụ thể không dùng fallback trạng thái tức thời.
                java.lang.System.currentTimeMillis(), // Mốc thời gian hiện tại (dùng để kẹp nếu user gọi recalc cho chính ngày hôm nay).
                controllerOnline, // Trạng thái kết nối hiện tại của ESP32 Gateway (phục vụ cơ chế LWT Guard Cap).
                controllerLastActiveMillis); // Mốc `lastActive` cuối cùng của Gateway (làm trần kẹp nếu `controllerOnline == false`).

        // Bước 6: Quy đổi `runtimeSeconds` + `ratedPowerWatts` sang kWh (4 chữ số thập phân) và tính tiền điện theo `unitPrice`:
        BigDecimal calculatedKwh = EnergyMetricSupport.calculateKwh(runtimeResult.runtimeSeconds(), ratedPowerWatts); // Quy đổi tổng giây chạy và công suất hiệu dụng (W) sang kWh (4 chữ số `HALF_UP`).
        BigDecimal estimatedCost = resolveCostWithUnitPrice(calculatedKwh, unitPrice); // Quy đổi sản lượng kWh sang chi phí tiền điện (VND) bằng `EnergyCostCalculator`.

        // Bước 7: Tìm bản ghi `DailyEnergyUsage` theo khóa `(deviceId, date)` để cập nhật, hoặc tạo mới qua Builder nếu chưa tồn tại (mô hình UPSERT):
        DailyEnergyUsage usage = dailyEnergyUsageRepository // Bắt đầu tìm kiếm bản ghi tổng hợp hiện có để cập nhật (tránh trùng dòng `(device_id, record_date)`).
                .findByDeviceIdAndRecordDate(deviceId, date) // Truy vấn theo khóa duy nhất `(deviceId, date)` trong bảng `daily_energy_usage`.
                .orElseGet(() -> DailyEnergyUsage.builder() // Nếu chưa có bản ghi cho ngày này thì khởi tạo Entity `DailyEnergyUsage` mới tinh.
                        .deviceId(deviceId) // Khóa ngoại `device_id` gắn bản ghi tổng hợp này với đúng thiết bị đang tính.
                        .recordDate(date) // Ngày ghi nhận `record_date` làm phần thứ hai của khóa duy nhất `(deviceId, date)`.
                        .build()); // Hoàn tất dựng Entity mới trống các chỉ số trước khi điền giá trị runtime, kWh và chi phí bên dưới.

        usage.setRuntimeSeconds(runtimeResult.runtimeSeconds()); // Ghi đè tổng số giây chạy đã tính lại cho ngày `date` vào bản ghi `DailyEnergyUsage`.
        usage.setAutoRuntimeSeconds(runtimeResult.autoRuntimeSeconds()); // Ghi đè số giây chạy tự động (`AUTOMATED`/`RULE`) vào bản ghi `DailyEnergyUsage`.
        usage.setTotalKwh(calculatedKwh); // Ghi đè sản lượng kWh mới tính được (4 chữ số thập phân) vào bản ghi `DailyEnergyUsage`.
        usage.setEstimatedCost(estimatedCost); // Ghi đè chi phí VND tương ứng với sản lượng kWh mới vào bản ghi `DailyEnergyUsage`.

        return dailyEnergyUsageRepository.save(usage); // Lưu (INSERT hoặc UPDATE) xuống bảng `daily_energy_usage` và trả về Entity đã được persist đồng bộ.
    }

    // Helper gọi `EnergyCostCalculator` với `unitPrice` cụ thể, có cơ chế fallback về `calculateCost(kwh)` (1 tham số):
    // Lý do: một số unit test cũ chỉ stub `energyCostCalculator.calculateCost(kwh)` mà không stub overload 2 tham số `calculateCost(kwh, unitPrice)` -> tránh bị trả `null`!
    private BigDecimal resolveCostWithUnitPrice(BigDecimal kwh, BigDecimal unitPrice) { // Helper gọi `EnergyCostCalculator` với đơn giá riêng của `System` và hỗ trợ fallback cho unit test cũ.
        BigDecimal cost = energyCostCalculator.calculateCost(kwh, unitPrice); // Ưu tiên gọi overload 2 tham số của `EnergyCostCalculator` dùng đơn giá riêng của `System`.
        if (cost != null) { // Nếu overload 2 tham số trả về giá trị hợp lệ (khác `null`) thì trả về ngay lập tức cho hàm gọi.
            return cost; // Trả ngay kết quả tiền điện vừa tính được mà không cần chạy xuống nhánh fallback.
        }
        BigDecimal fallback = energyCostCalculator.calculateCost(kwh); // Fallback sang overload 1 tham số (dùng `DEFAULT_UNIT_PRICE`) nếu overload 2 tham số trả `null` trong mock test.
        return fallback != null ? fallback : BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP); // Đảm bảo tuyệt đối không bao giờ trả `null` bằng cách fallback cuối về `0.00` VND.
    }
```

---

## 6. Các hàm Backward Compatibility (`getDeviceEnergy`, `getSystemEnergy`, `getEvnPricing`)

```java
    // =========================================================================
    // 5. BACKWARD COMPATIBILITY METHODS — CÁC HÀM TƯƠNG THÍCH NGƯỢC CHO ENDPOINT LEGACY THEO THÁNG
    // Móc nối: Phục vụ các endpoint API phiên bản cũ (`/devices/{id}/energy`, `/systems/{systemId}/energy`, `/energy/evn-pricing`) nhằm bảo toàn tương thích ngược với client/test cũ.
    // =========================================================================
    @Override // Ghi đè phương thức `getDeviceEnergy` từ interface `EnergyService` để trình biên dịch kiểm tra chữ ký hàm.
    @Transactional(readOnly = true) // Transaction chỉ đọc (`readOnly = true`) vì hàm chỉ truy vấn bảng tổng hợp theo tháng.
    public DeviceEnergyResponse getDeviceEnergy(UUID deviceId, Integer month, Integer year) { // Endpoint tương thích ngược: thống kê điện năng cả tháng của 1 thiết bị cụ thể.
        // Bước 1: Tìm thiết bị theo `deviceId` (không thấy -> ném `404 DEVICE_NOT_FOUND`):
        Device device = // Truy vấn Entity `Device` theo `deviceId` để kiểm tra tồn tại và lấy `spaceId` truy ngược lên `System`.
                deviceRepository.findById(deviceId).orElseThrow(() -> new AppException(ErrorCode.DEVICE_NOT_FOUND)); // Ném ngoại lệ `404 DEVICE_NOT_FOUND` nếu thiết bị không tồn tại hoặc đã bị xóa mềm.

        // Bước 2: Lần ngược chuỗi `Device -> Space -> System` để kiểm tra quyền sở hữu chống IDOR (MT-03) và lấy đơn giá điện `unitPrice`:
        BigDecimal unitPrice = EnergyCostCalculator.DEFAULT_UNIT_PRICE; // Khởi tạo đơn giá mặc định `2500` VND/kWh phòng trường hợp thiếu liên kết `Space`/`System`.
        if (device.getSpaceId() != null) { // Chỉ truy ngược lên `Space -> System` khi thiết bị có gắn `spaceId` hợp lệ trong DB.
            Space space = spaceRepository.findById(device.getSpaceId()).orElse(null); // Tìm bản ghi `Space` chứa thiết bị trong DB để trích xuất `systemId` chủ quản.
            if (space != null && space.getSystemId() != null) { // Đảm bảo phòng tồn tại trong DB và có liên kết hợp lệ tới một `System`.
                System system = systemRepository.findById(space.getSystemId()).orElse(null); // Tìm bản ghi `System` chủ quản để xác thực `ownerId` và đọc đơn giá điện.
                verifySystemOwnership(system); // Chặn bằng `403 FORBIDDEN` nếu người dùng JWT hiện tại không phải chủ sở hữu của `System`.
                unitPrice = EnergyMetricSupport.resolveUnitPrice(system); // Lấy đơn giá điện cấu hình trên `System` (hoặc mặc định `2500` VND/kWh).
            }
        }

        // Bước 3: Chuẩn hóa tháng và năm mục tiêu; nếu tham số `month`/`year` bị `null` hoặc ngoài biên hợp lệ thì tự động lấy tháng/năm hiện tại:
        LocalDate now = LocalDate.now(); // Ngày hiện tại của máy chủ dùng làm giá trị dự phòng khi client bỏ trống `month` hoặc `year`.
        int targetMonth = (month != null && month >= 1 && month <= 12) ? month : now.getMonthValue(); // Chấp nhận tham số `month` hợp lệ từ `1..12`, ngược lại tự động lấy tháng hiện tại.
        int targetYear = (year != null && year >= 2000) ? year : now.getYear(); // Chấp nhận năm hợp lệ từ 2000 trở lên, ngược lại tự động lấy năm hiện tại.

        YearMonth yearMonth = YearMonth.of(targetYear, targetMonth); // Dùng lớp `YearMonth` để tự động xử lý đúng số ngày của từng tháng (28/29/30/31 ngày).
        LocalDate startDate = yearMonth.atDay(1); // Lấy ngày mùng 1 đầu tháng (`yyyy-MM-01`) làm mốc cận dưới cho truy vấn lịch sử cả tháng.
        LocalDate endDate = yearMonth.atEndOfMonth(); // Lấy ngày cuối cùng của tháng (`28`/`29`/`30`/`31`, tự xử lý năm nhuận) làm mốc cận trên.

        // Bước 4: Lấy toàn bộ bản ghi `DailyEnergyUsage` của thiết bị trong tháng đó theo thứ tự ngày tăng dần:
        List<DailyEnergyUsage> usages = // Truy vấn danh sách bản ghi tiêu thụ điện theo ngày trong tháng `[startDate, endDate]`.
                dailyEnergyUsageRepository.findByDeviceIdAndRecordDateBetweenOrderByRecordDateAsc( // Sắp xếp kết quả tăng dần theo `recordDate` để dựng danh sách `dailyBreakdown`.
                        deviceId, startDate, endDate); // Lọc theo `deviceId` và khoảng ngày đầu-cuối tháng `[startDate, endDate]`.

        // Cộng dồn tổng sản lượng `totalKwh` trong tháng (lọc bỏ các giá trị `null` trước khi reduce):
        BigDecimal totalKwh = usages.stream() // Mở Stream trên danh sách các bản ghi tiêu thụ theo ngày trong tháng của thiết bị.
                .map(DailyEnergyUsage::getTotalKwh) // Trích xuất trường `totalKwh` từ từng bản ghi ngày trong danh sách `usages`.
                .filter(Objects::nonNull) // Loại bỏ phần tử `null` để phép cộng `BigDecimal::add` không ném `NullPointerException`.
                .reduce(BigDecimal.ZERO, BigDecimal::add); // Cộng dồn toàn bộ kWh của các ngày trong tháng bắt đầu từ `BigDecimal.ZERO`.

        // Dùng biến `final` để có thể tham chiếu an toàn bên trong lambda Stream bên dưới:
        final BigDecimal effectiveUnitPrice = unitPrice; // Gán vào biến `final` để biểu thức lambda Stream bên dưới tham chiếu được một cách hợp lệ trong Java.
        BigDecimal estimatedCost = resolveCostWithUnitPrice(totalKwh, effectiveUnitPrice); // Tính tổng tiền điện cả tháng theo đơn giá phẳng hiện hành của `System`.

        // Biến đổi từng ngày thành DTO `DailyEnergyPoint` với chi phí được tính động theo `effectiveUnitPrice`:
        List<DailyEnergyPoint> dailyBreakdown = usages.stream() // Mở Stream biến đổi từng bản ghi `DailyEnergyUsage` sang `DailyEnergyPoint`.
                .map(u -> DailyEnergyPoint.builder() // Khởi tạo Builder cho từng điểm dữ liệu ngày của biểu đồ tiêu thụ theo tháng legacy.
                        .date(u.getRecordDate()) // Gắn ngày ghi nhận trong tháng (`yyyy-MM-dd`) làm trục thời gian cho điểm dữ liệu.
                        .totalKwh(u.getTotalKwh()) // Gắn sản lượng điện năng (kWh) tiêu thụ trong ngày đó của thiết bị đang truy vấn.
                        .estimatedCost( // Gọi `resolveDynamicEstimatedCost` để tính lại tiền điện ngày đó theo đơn giá hiện hành của `System`.
                                resolveDynamicEstimatedCost(u.getTotalKwh(), effectiveUnitPrice, u.getEstimatedCost())) // Tiền điện tính động theo đơn giá mới nhất của `System` (fallback về giá đã lưu).
                        .build()) // Hoàn tất dựng một điểm dữ liệu ngày `DailyEnergyPoint` cho danh sách `dailyBreakdown`.
                .toList(); // Thu về danh sách chi tiết sản lượng và tiền điện theo từng ngày trong tháng.

        // Đóng gói và trả về DTO `DeviceEnergyResponse` theo định dạng hợp đồng legacy:
        return DeviceEnergyResponse.builder()
                .deviceId(deviceId) // Gắn khóa chính `UUID` của thiết bị đang được truy vấn thống kê theo tháng kiểu legacy.
                .month(targetMonth) // Tháng mục tiêu đã chuẩn hóa (giá trị `1..12`) dùng để hiển thị tiêu đề tháng trên báo cáo.
                .year(targetYear) // Năm mục tiêu đã chuẩn hóa (`>= 2000`) tương ứng với kỳ báo cáo tiêu thụ điện theo tháng.
                .totalKwh(totalKwh) // Tổng sản lượng điện năng tiêu thụ của thiết bị trong cả tháng (đơn vị kWh, cộng dồn từ DB).
                .estimatedCost(estimatedCost) // Tổng chi phí tiền điện ước tính cả tháng của thiết bị (đơn vị VND, scale 2 chữ số).
                .dailyBreakdown(dailyBreakdown) // Danh sách chi tiết sản lượng và tiền điện động theo từng ngày trong tháng.
                .build(); // Hoàn tất dựng đối tượng `DeviceEnergyResponse` trả về cho `EnergyController`.
    }

    @Override // Ghi đè phương thức `getSystemEnergy` từ interface `EnergyService` để trình biên dịch kiểm tra chữ ký hàm.
    @Transactional(readOnly = true) // Transaction chỉ đọc (`readOnly = true`) cho báo cáo tổng hợp cả nhà theo tháng kiểu legacy.
    public SystemEnergyResponse getSystemEnergy(UUID systemId, Integer month, Integer year) { // Endpoint tương thích ngược: thống kê điện năng cả tháng của toàn bộ ngôi nhà `systemId`.
        // Bước 1: Tìm `System` theo `systemId`, kiểm tra quyền sở hữu chống IDOR (MT-03) và lấy đơn giá điện `unitPrice`:
        System system = // Truy vấn `System` theo `systemId` để xác thực chủ sở hữu và đọc đơn giá điện.
                systemRepository.findById(systemId).orElseThrow(() -> new AppException(ErrorCode.SYSTEM_NOT_FOUND)); // Ném ngoại lệ `404 SYSTEM_NOT_FOUND` nếu không tìm thấy ngôi nhà trong DB.
        verifySystemOwnership(system); // Đảm bảo chỉ chủ sở hữu `System` mới xem được báo cáo tiêu thụ điện theo tháng của ngôi nhà.
        BigDecimal unitPrice = EnergyMetricSupport.resolveUnitPrice(system); // Lấy đơn giá điện hiện hành đang cấu hình trên `System` (mặc định 2500 VND/kWh).

        // Bước 2: Chuẩn hóa tháng/năm mục tiêu và xác định khoảng ngày `[startDate, endDate]` của tháng đó:
        LocalDate now = LocalDate.now(); // Ngày hiện tại của máy chủ dùng làm giá trị dự phòng khi tham số `month`/`year` bị bỏ trống.
        int targetMonth = (month != null && month >= 1 && month <= 12) ? month : now.getMonthValue(); // Chấp nhận tháng hợp lệ từ `1..12`, ngược lại tự động lấy tháng hiện tại.
        int targetYear = (year != null && year >= 2000) ? year : now.getYear(); // Chấp nhận năm hợp lệ từ `2000` trở lên, ngược lại tự động lấy năm hiện tại.

        YearMonth yearMonth = YearMonth.of(targetYear, targetMonth); // Khởi tạo đối tượng `YearMonth` từ năm và tháng chuẩn hóa để tự động xử lý số ngày của tháng (kể cả năm nhuận tháng 2 có 29 ngày) làm biên truy vấn.
        LocalDate startDate = yearMonth.atDay(1); // Lấy ngày mùng 1 đầu tháng (`yyyy-MM-01`) làm cận dưới (`startDate`) cho phạm vi truy vấn tổng hợp năng lượng tháng legacy.
        LocalDate endDate = yearMonth.atEndOfMonth(); // Lấy ngày cuối cùng của tháng (`28`/`29`/`30`/`31`) làm cận trên truy vấn.

        // Bước 3: Lấy danh sách `Space` (bao gồm phòng đã xóa mềm); nếu rỗng thì trả về `SystemEnergyResponse` toàn 0 và danh sách rỗng:
        List<Space> spaces = findSpacesForEnergyReport(systemId); // Dùng native SQL qua `findSpacesForEnergyReport` để giữ cả phòng đã xóa mềm.
        if (spaces.isEmpty()) { // Nếu ngôi nhà chưa có phòng nào thì trả về bản tổng hợp tháng rỗng ngay lập tức (`early return`).
            return SystemEnergyResponse.builder() // Khởi tạo Builder cho `SystemEnergyResponse` toàn 0 khi nhà chưa có phòng.
                    .systemId(system.getId()) // Gắn khóa chính `UUID` của ngôi nhà đang truy vấn vào phản hồi tổng hợp tháng legacy.
                    .systemName(system.getName()) // Gắn tên hiển thị của ngôi nhà để Frontend hiển thị trên tiêu đề báo cáo tổng hợp.
                    .month(targetMonth) // Gắn tháng báo cáo đã chuẩn hóa (`1..12`) vào phản hồi tổng hợp tháng legacy.
                    .year(targetYear) // Gắn năm báo cáo đã chuẩn hóa (`>= 2000`) vào phản hồi tổng hợp tháng legacy.
                    .totalKwh(BigDecimal.ZERO) // Gán tổng sản lượng điện tiêu thụ bằng `BigDecimal.ZERO` do ngôi nhà chưa có dữ liệu phòng.
                    .estimatedCost(BigDecimal.ZERO) // Gán tổng chi phí tiền điện ước tính bằng `BigDecimal.ZERO` do nhà chưa có phòng.
                    .deviceBreakdown(Collections.emptyList()) // Trả về danh sách phân rã theo thiết bị rỗng bất biến (`Collections.emptyList()`).
                    .dailyBreakdown(Collections.emptyList()) // Trả về danh sách phân rã theo ngày rỗng bất biến (`Collections.emptyList()`).
                    .build(); // Hoàn tất dựng DTO phản hồi rỗng trả về sớm cho client khi chưa có phòng.
        }

        // Lấy toàn bộ `Device` thuộc các phòng đó (gồm cả thiết bị đã xóa mềm để giữ lịch sử tháng cũ); nếu rỗng thì trả response rỗng:
        List<UUID> spaceIds = spaces.stream().map(Space::getId).toList(); // Trích xuất danh sách `UUID` của tất cả các phòng để làm đầu vào truy vấn thiết bị theo lô.
        List<Device> devices = findDevicesForEnergyReport(spaceIds); // Lấy tất cả thiết bị thuộc `spaceIds` (bao gồm cả thiết bị đã gỡ bỏ để không mất lịch sử tháng).
        if (devices.isEmpty()) { // Nếu chưa có thiết bị nào trong các phòng thì trả về response rỗng ngay để tránh chạy `IN ()`.
            return SystemEnergyResponse.builder() // Khởi tạo Builder cho `SystemEnergyResponse` toàn 0 khi nhà chưa có thiết bị.
                    .systemId(system.getId()) // Gắn khóa chính `UUID` của ngôi nhà đang truy vấn vào phản hồi tổng hợp tháng legacy.
                    .systemName(system.getName()) // Gắn tên hiển thị của ngôi nhà để Frontend hiển thị trên tiêu đề báo cáo tổng hợp.
                    .month(targetMonth) // Gắn tháng báo cáo đã chuẩn hóa (`1..12`) vào phản hồi tổng hợp tháng legacy.
                    .year(targetYear) // Gắn năm báo cáo đã chuẩn hóa (`>= 2000`) vào phản hồi tổng hợp tháng legacy.
                    .totalKwh(BigDecimal.ZERO) // Gán tổng sản lượng điện tiêu thụ bằng `BigDecimal.ZERO` do chưa có thiết bị chấp hành nào.
                    .estimatedCost(BigDecimal.ZERO) // Gán tổng chi phí tiền điện ước tính bằng `BigDecimal.ZERO` do nhà chưa có thiết bị.
                    .deviceBreakdown(Collections.emptyList()) // Trả về danh sách phân rã theo thiết bị rỗng bất biến (`Collections.emptyList()`).
                    .dailyBreakdown(Collections.emptyList()) // Trả về danh sách phân rã theo ngày rỗng bất biến (`Collections.emptyList()`).
                    .build(); // Hoàn tất dựng DTO phản hồi rỗng khi ngôi nhà chưa có thiết bị nào để trả về sớm.
        }

        // Bước 4: Truy vấn toàn bộ bản ghi `DailyEnergyUsage` của các thiết bị trong tháng và chuẩn bị bảng tra cứu tên thiết bị:
        List<UUID> deviceIds = devices.stream().map(Device::getId).toList(); // Trích xuất danh sách `deviceId` làm đầu vào cho truy vấn theo lô `IN`.
        List<DailyEnergyUsage> usages = // Truy vấn toàn bộ bản ghi `daily_energy_usage` trong tháng `[startDate, endDate]` của các thiết bị thuộc nhà.
                dailyEnergyUsageRepository.findByDeviceIdInAndRecordDateBetweenOrderByRecordDateAsc( // Sắp xếp kết quả tăng dần theo `recordDate` để dựng chuỗi `dailyBreakdown`.
                        deviceIds, startDate, endDate); // Truyền tập `deviceIds` và cặp biên ngày đầu-cuối tháng `[startDate, endDate]`.

        // Tạo Map `deviceId -> deviceName`, tự động gắn hậu tố `" (Đã gỡ bỏ)"` nếu thiết bị đó đã bị xóa mềm:
        Map<UUID, String> deviceNames = devices.stream() // Mở Stream trên danh sách thiết bị để dựng bảng tra cứu tên trong O(1).
                .collect(Collectors.toMap( // Gom thành `Map<UUID, String>` ánh xạ khóa `deviceId` sang tên hiển thị trên báo cáo.
                        Device::getId, // Khóa của Map là `deviceId` (`UUID`) giúp tra cứu tên thiết bị trong O(1) ở bước dựng `deviceBreakdown`.
                        d -> d.getDeletedAt() != null ? d.getName() + " (Đã gỡ bỏ)" : d.getName(), // Gắn nhãn `" (Đã gỡ bỏ)"` nếu thiết bị đã xóa mềm để giữ ngữ cảnh lịch sử.
                        (existing, replacement) -> existing)); // Giữ nguyên tên đầu tiên nếu danh sách trả về vô tình có hai bản ghi trùng `deviceId`.

        // Khởi tạo 2 `HashMap` để cộng dồn sản lượng `kWh` song song theo 2 chiều: theo từng thiết bị và theo từng ngày:
        Map<UUID, BigDecimal> kwhByDevice = new HashMap<>(); // Khởi tạo `HashMap` gom tổng kWh theo từng `deviceId` để dựng `deviceBreakdown`.
        Map<LocalDate, BigDecimal> kwhByDate = new HashMap<>(); // Khởi tạo `HashMap` gom tổng kWh theo từng `recordDate` để dựng `dailyBreakdown`.

        // Duyệt qua từng bản ghi ngày và cộng dồn vào hai Map bằng `Map.merge(..., BigDecimal::add)`:
        for (DailyEnergyUsage u : usages) { // Lặp qua từng bản ghi tiêu thụ ngày của tất cả thiết bị trong tháng để cộng dồn song song theo 2 chiều.
            BigDecimal kwh = u.getTotalKwh() != null ? u.getTotalKwh() : BigDecimal.ZERO; // Lấy `totalKwh` từ bản ghi ngày hoặc dùng `BigDecimal.ZERO` nếu cột bị `null`.
            kwhByDevice.merge(u.getDeviceId(), kwh, BigDecimal::add); // Cộng dồn kWh vào khóa `deviceId` (tạo mới nếu chưa có, cộng thêm nếu đã có).
            kwhByDate.merge(u.getRecordDate(), kwh, BigDecimal::add); // Cộng dồn kWh vào khóa `recordDate` để dựng chuỗi điểm dữ liệu theo từng ngày trong tháng.
        }

        // Tính tổng điện năng và tổng chi phí toàn hệ thống trong tháng từ `kwhByDevice`:
        BigDecimal totalSystemKwh = kwhByDevice.values().stream().reduce(BigDecimal.ZERO, BigDecimal::add); // Cộng dồn toàn bộ kWh của tất cả các thiết bị trong tháng để ra tổng sản lượng cả ngôi nhà.
        BigDecimal totalSystemCost = resolveCostWithUnitPrice(totalSystemKwh, unitPrice); // Quy đổi tổng sản lượng kWh của cả nhà trong tháng ra VND theo đơn giá phẳng.

        // Bước 5: Dựng danh sách `deviceBreakdown`, tính tỷ trọng `%` của từng thiết bị trên tổng kWh toàn nhà và sắp xếp giảm dần:
        List<DeviceEnergySummary> deviceBreakdown = kwhByDevice.entrySet().stream() // Mở Stream trên các cặp `(deviceId, totalKwh)` đã gom theo từng thiết bị.
                .map(entry -> { // Chuyển đổi mỗi cặp sang `DeviceEnergySummary` kèm chi phí và tỷ trọng phần trăm.
                    BigDecimal devKwh = entry.getValue(); // Lấy tổng sản lượng kWh tiêu thụ tích lũy trong tháng của riêng thiết bị có ID là `entry.getKey()` từ bản đồ gom nhóm `kwhByDevice`.
                    BigDecimal devCost = resolveCostWithUnitPrice(devKwh, unitPrice); // Tính tiền điện ước tính trong tháng cho riêng thiết bị này theo đơn giá phẳng VND/kWh.
                    double percentage = (totalSystemKwh.compareTo(BigDecimal.ZERO) > 0) // Chỉ thực hiện phép chia tỷ trọng `%` khi tổng sản lượng kWh toàn hệ thống lớn hơn `0` để tránh lỗi chia cho `0`.
                            ? devKwh.multiply(BigDecimal.valueOf(100)) // Nhân `100` trước khi thực hiện phép chia nhằm giữ độ chính xác số học cao trước bước làm tròn 2 chữ số thập phân.
                                    .divide(totalSystemKwh, 2, RoundingMode.HALF_UP) // Chia cho tổng sản lượng kWh cả nhà và làm tròn 2 chữ số thập phân theo chuẩn thương mại `HALF_UP`.
                                    .doubleValue() // Chuyển kết quả tỷ trọng từ `BigDecimal` về kiểu nguyên thủy `double` theo đúng hợp đồng DTO `DeviceEnergySummary`.
                            : 0.0; // Trả về `0.0%` khi tổng hệ thống bằng 0 để tránh lỗi chia cho 0 (`ArithmeticException`).
                    return DeviceEnergySummary.builder() // Khởi tạo Builder dựng từng phần tử `DeviceEnergySummary` cho bảng tỷ trọng.
                            .deviceId(entry.getKey()) // Gắn khóa chính `UUID` của thiết bị đang tổng kết vào trường `deviceId`.
                            .deviceName(deviceNames.getOrDefault(entry.getKey(), "Unknown Device")) // Tra cứu tên thiết bị (kèm nhãn đã gỡ bỏ nếu có), fallback `"Unknown Device"`.
                            .totalKwh(devKwh) // Tổng sản lượng điện tiêu thụ trong tháng của riêng thiết bị này (đơn vị kWh).
                            .estimatedCost(devCost) // Tiền điện ước tính trong tháng của riêng thiết bị (VND) theo đơn giá phẳng.
                            .percentage(percentage) // Tỷ trọng phần trăm tiêu thụ của thiết bị này so với tổng sản lượng cả ngôi nhà.
                            .build(); // Hoàn tất dựng một phần tử `DeviceEnergySummary` đưa vào `deviceBreakdown`.
                })
                .sorted((DeviceEnergySummary a, DeviceEnergySummary b) -> // Sắp xếp danh sách thiết bị theo sản lượng kWh giảm dần từ cao xuống thấp.
                        b.getTotalKwh().compareTo(a.getTotalKwh())) // Xếp thiết bị tiêu thụ nhiều điện nhất lên đầu bảng phân rã theo thiết bị.
                .toList(); // Thu về danh sách `deviceBreakdown` bất biến đã sắp xếp giảm dần theo kWh.

        // Bước 6: Dựng danh sách `dailyBreakdown` đã sắp xếp tăng dần theo khóa ngày (`Map.Entry.comparingByKey()`):
        List<DailyEnergyPoint> dailyBreakdown = kwhByDate.entrySet().stream() // Mở Stream trên các cặp `(recordDate, totalKwh)` đã gom theo từng ngày trong tháng.
                .sorted(Map.Entry.comparingByKey()) // Sắp xếp các cặp theo khóa ngày (`LocalDate`) tăng dần theo trình tự thời gian.
                .map(entry -> DailyEnergyPoint.builder() // Biến đổi mỗi ngày thành một `DailyEnergyPoint` cho biểu đồ tháng legacy.
                        .date(entry.getKey()) // Gắn ngày ghi nhận (`LocalDate`) làm nhãn thời gian của điểm dữ liệu trên biểu đồ tháng.
                        .totalKwh(entry.getValue()) // Gắn tổng sản lượng điện năng tiêu thụ (đơn vị kWh) của toàn bộ ngôi nhà phát sinh trong ngày `entry.getKey()`.
                        .estimatedCost(resolveCostWithUnitPrice(entry.getValue(), unitPrice)) // Tiền điện ước tính của cả ngôi nhà trong ngày đó (VND) theo đơn giá phẳng.
                        .build()) // Hoàn tất dựng một điểm dữ liệu ngày `DailyEnergyPoint` cho biểu đồ tháng legacy.
                .toList(); // Thu về danh sách `dailyBreakdown` đã sắp xếp theo thứ tự ngày tăng dần từ đầu đến cuối tháng.

        // Trả về đối tượng `SystemEnergyResponse` hoàn chỉnh tổng hợp sản lượng tháng, chi phí ước tính, phân rã thiết bị và biểu đồ ngày cho endpoint legacy:
        return SystemEnergyResponse.builder() // Khởi tạo Builder cho `SystemEnergyResponse` đóng gói tổng quan và phân rã theo thiết bị/ngày.
                .systemId(system.getId()) // Gắn khóa chính `UUID` của ngôi nhà đang báo cáo trong kỳ tháng/năm mục tiêu.
                .systemName(system.getName()) // Gắn tên hiển thị của ngôi nhà để Frontend trình bày trên tiêu đề báo cáo tổng hợp.
                .month(targetMonth) // Gắn tháng mục tiêu đã chuẩn hóa (`1..12`) của kỳ thống kê để client đối chiếu.
                .year(targetYear) // Gắn năm mục tiêu đã chuẩn hóa (`>= 2000`) của kỳ thống kê để client đối chiếu.
                .totalKwh(totalSystemKwh) // Tổng sản lượng điện năng tiêu thụ toàn hệ thống trong tháng (đơn vị kWh).
                .estimatedCost(totalSystemCost) // Tổng tiền điện ước tính toàn hệ thống trong tháng (đơn vị VND, làm tròn 2 chữ số thập phân).
                .deviceBreakdown(deviceBreakdown) // Bảng phân rã sản lượng điện, chi phí và tỷ trọng `%` theo từng thiết bị trong tháng.
                .dailyBreakdown(dailyBreakdown) // Bảng phân rã sản lượng điện năng và tiền điện theo từng ngày trong tháng.
                .build(); // Hoàn tất dựng đối tượng `SystemEnergyResponse` trả về cho `EnergyController`.
    }

    @Override // Ghi đè phương thức `getEvnPricing` từ interface `EnergyService` để giữ hợp đồng API biểu giá cũ.
    public EvnPricingResponse getEvnPricing() { // Endpoint tương thích ngược `GET /api/v1/energy/evn-pricing` trả thông tin cấu hình biểu giá phẳng (`Flat Rate`).
        // Ủy thác cho `EvnTariffCalculator` (`@Deprecated`) trả về thông tin biểu giá phẳng (`Flat Rate`, `vatRate = 0.0`, `tiers = []`) để giữ tương thích endpoint cũ.
        return evnTariffCalculator.getEvnPricing(); // Trả về DTO cấu hình biểu giá phẳng thống nhất từ `EvnTariffCalculator` (đánh dấu `@Deprecated`).
    }
```

---

## 7. Internal Orchestration Helpers (`loadTemplateMap`, `loadControllerMap`, `computeTodayLiveStats`, `buildEmptySummary`)

```java
    // =========================================================================
    // INTERNAL ORCHESTRATION HELPERS — CÁC HÀM ĐIỀU PHỐI NỘI BỘ DÙNG CHUNG CHO SUMMARY, DEVICE RANKING & DAILY SERIES
    // Móc nối: Bao gồm bộ nạp lô `loadTemplateMap`/`loadControllerMap` (chống N+1 metadata), `computeTodayLiveStats` (ghép cặp live hôm nay có kẹp LWT) và `buildEmptySummary` (tạo DTO KPI 0).
    // =========================================================================

    // Nạp hàng loạt `DeviceTemplate` theo `Set<UUID>` để tra cứu công suất định mức `ratedPowerWatts` trong O(1), tránh chạy N query lẻ trong vòng lặp thiết bị:
    private Map<UUID, DeviceTemplate> loadTemplateMap(List<Device> devices) { // Nạp hàng loạt `DeviceTemplate` phục vụ `EnergyMetricSupport.resolveEffectiveWatts` mà không lặp query DB.
        // Thu thập tập hợp `templateId` duy nhất khác `null` từ danh sách thiết bị:
        Set<UUID> templateIds = devices.stream() // Mở Stream trên danh sách thiết bị để rút trích toàn bộ khóa ngoại `templateId` không trùng lặp.
                .map(Device::getTemplateId) // Lấy `UUID` mẫu thiết bị của từng thiết bị (có thể là `null` nếu thiết bị tự tạo không qua template).
                .filter(Objects::nonNull) // Loại bỏ phần tử `null` trước khi gom vào `Set` để tránh `findAllById` gặp giá trị không hợp lệ.
                .collect(Collectors.toSet()); // Thu về tập `Set<UUID>` không trùng lặp để truy vấn DB đúng 1 lần duy nhất tránh bài toán N+1 query.
        // Nếu không có thiết bị nào gắn template thì trả `Collections.emptyMap()` ngay, ngược lại chạy 1 câu `findAllById` và ánh xạ `id -> DeviceTemplate`:
        return templateIds.isEmpty() // Kiểm tra tập `templateIds` có rỗng hay không để tránh round-trip DB thừa khi không có template nào.
                ? Collections.emptyMap() // Trả về Map rỗng bất biến khi không có bất kỳ `templateId` nào cần nạp từ DB.
                : deviceTemplateRepository.findAllById(templateIds).stream() // Truy vấn hàng loạt tất cả `DeviceTemplate` cần dùng trong 1 câu query `IN`.
                        .collect(Collectors.toMap(DeviceTemplate::getId, t -> t)); // Ánh xạ `templateId -> DeviceTemplate` để tra cứu công suất định mức trong O(1).
    }

    // Nạp hàng loạt `Controller` (ESP32 Gateway) theo `Set<UUID>` để lấy trạng thái `isOnline` và `lastActive` phục vụ kẹp LWT (MT-01):
    private Map<UUID, Controller> loadControllerMap(List<Device> devices) { // Nạp hàng loạt Gateway quản lý các thiết bị trong 1 query `findAllById` để kiểm tra kẹp LWT.
        // Nếu `controllerRepository` là `null` (trường hợp unit test cũ không tiêm dependency tùy chọn này), trả về Map rỗng an toàn:
        if (controllerRepository == null) { // Kiểm tra null cho dependency `@Autowired(required = false)` để giữ tương thích hoàn toàn với test cũ.
            return Collections.emptyMap(); // Trả Map rỗng an toàn (mọi Gateway sẽ được coi là online mặc định trong test chưa tiêm repo).
        }
        // Thu thập tập hợp `controllerId` duy nhất khác `null` từ danh sách thiết bị:
        Set<UUID> controllerIds = devices.stream() // Mở Stream trên danh sách thiết bị để thu thập toàn bộ `controllerId` duy nhất.
                .map(Device::getControllerId) // Lấy `UUID` của Gateway quản lý thiết bị (có thể `null` nếu thiết bị chưa gán Gateway).
                .filter(Objects::nonNull) // Loại bỏ phần tử `null` trước khi gom vào `Set` để tránh query ID rỗng khi gọi `findAllById`.
                .collect(Collectors.toSet()); // Gom thành `Set<UUID>` duy nhất để tránh truy vấn trùng lặp nhiều thiết bị chung 1 Gateway.
        if (controllerIds.isEmpty()) { // Nếu danh sách thiết bị không gắn bất kỳ Gateway nào thì thoát sớm tiết kiệm 1 query DB.
            return Collections.emptyMap(); // Không có `controllerId` nào -> trả về Map rỗng bất biến để tiết kiệm 1 round-trip xuống DB.
        }
        List<Controller> found = controllerRepository.findAllById(controllerIds); // Truy vấn 1 lần duy nhất xuống DB (`SELECT ... WHERE id IN (...)`) để lấy toàn bộ Gateway liên quan.
        // Kiểm tra thêm `found == null || found.isEmpty()` để an toàn với cả mock test trả `null` lẫn DB thực trả list rỗng:
        return (found == null || found.isEmpty()) // Kiểm tra kết quả trả về từ `findAllById` có rỗng hoặc `null` trong unit test hay không.
                ? Collections.emptyMap() // Trả Map rỗng an toàn nếu không tìm thấy bản ghi `Controller` nào trong CSDL hoặc mock test.
                : found.stream().collect(Collectors.toMap(Controller::getId, c -> c)); // Ánh xạ `controllerId -> Controller` phục vụ kiểm tra `isOnline`/`lastActive` theo O(1).
    }

    // Tính toán chỉ số LIVE cho riêng ngày HÔM NAY (`today`) của 1 thiết bị từ bảng `action_logs`:
    // Luồng dữ liệu: truy vấn `lastPriorLog` + `dayLogs` + `fallbackLastLogOpt` -> kẹp LWT qua `Controller` -> gọi `ActionLogRuntimeCalculator.pairDayLogs` -> quy đổi kWh & tiền VND.
    private TodayLiveStats computeTodayLiveStats( // Hàm helper trung tâm hợp nhất toàn bộ logic tính live ngày hôm nay cho Summary, DeviceUsages và DailyUsages.
            UUID deviceId, // Khóa chính `UUID` của thiết bị cần tính chỉ số hoạt động live hôm nay.
            LocalDate today, // Ngày hôm nay (`LocalDate.now()`) dùng để cắt biên `[00:00, ngày mai 00:00)`.
            BigDecimal effectiveWatts, // Công suất hiệu dụng (Watts) đã phân giải qua 3 tầng ưu tiên để quy đổi kWh.
            BigDecimal unitPrice, // Đơn giá điện hiện hành (VND/kWh) của ngôi nhà để quy đổi chi phí live.
            long nowMillis, // Mốc thời gian hiện tại (epoch milliseconds) dùng làm cận trên cho phiên đang bật mở.
            Controller controller) { // Thông tin Gateway quản lý thiết bị dùng để kẹp LWT khi Gateway offline.
        Timestamp startOfDay = Timestamp.valueOf(today.atStartOfDay()); // Chuyển mốc `00:00:00.000` đầu ngày hôm nay sang `Timestamp` để truy vấn bảng `action_logs`.
        Timestamp endOfDay = Timestamp.valueOf(today.plusDays(1).atStartOfDay()); // Chuyển mốc `00:00:00.000` đầu ngày mai sang `Timestamp` làm cận trên truy vấn `dayLogs`.

        // Lấy lệnh gần nhất TRƯỚC 00:00 hôm nay để biết thiết bị có đang bật vắt qua từ hôm qua (hoặc nhiều ngày trước) sang hôm nay hay không:
        Optional<ActionLog> lastPriorLog = // Truy vấn 1 bản ghi `ActionLog` sát mốc `startOfDay` nhất trong quá khứ.
                actionLogRepository.findFirstByDeviceIdAndCreatedAtLessThanOrderByCreatedAtDesc(deviceId, startOfDay); // Phục vụ phát hiện phiên bật vắt qua nửa đêm và đo `currentOnDurationSeconds`.
        // Lấy toàn bộ lệnh phát sinh trong ngày hôm nay theo thứ tự thời gian tăng dần để ghép cặp `ON -> OFF`:
        List<ActionLog> dayLogs = actionLogRepository.findByDeviceIdAndCreatedAtBetweenOrderByCreatedAtAsc( // Truy vấn chuỗi log phát sinh hôm nay theo thứ tự thời gian tăng dần.
                deviceId, startOfDay, endOfDay); // Truyền `deviceId` và cặp biên thời gian `[startOfDay, endOfDay)` của ngày hôm nay.
        // Nếu cả `dayLogs` lẫn `lastPriorLog` đều rỗng (hiếm gặp hoặc tùy ngữ cảnh mock), thử lấy lệnh gần nhất bất kể thời gian để kiểm tra fallback:
        Optional<ActionLog> fallbackLastLogOpt = (dayLogs.isEmpty() && lastPriorLog.isEmpty()) // Chỉ chạy query fallback khi cả hai truy vấn chính (`dayLogs` và `lastPriorLog`) đều không có log.
                ? actionLogRepository.findFirstByDeviceIdOrderByCreatedAtDesc(deviceId) // Lấy bản ghi log gần nhất trong toàn bộ lịch sử để hỗ trợ test/edge case.
                : Optional.empty(); // Nếu đã có `dayLogs` hoặc `lastPriorLog` thì bỏ qua query fallback để tiết kiệm DB round-trip.

        // Chuẩn bị 2 tham số kẹp LWT (MT-01): coi là online nếu `controller == null` hoặc `isOnline` không phải `Boolean.FALSE`:
        boolean controllerOnline = controller == null || !Boolean.FALSE.equals(controller.getIsOnline()); // Mặc định coi là online nếu không gắn Gateway hoặc `isOnline != Boolean.FALSE` (an toàn cho unit test).
        Long controllerLastActiveMillis = (controller != null && controller.getLastActive() != null) // Kiểm tra xem Gateway có ghi nhận mốc thời gian `lastActive` hợp lệ hay không.
                ? controller.getLastActive().getTime() // Lấy timestamp lần cuối Gateway còn giao tiếp với server để làm trần kẹp phiên bật mở khi mất mạng.
                : null; // Truyền `null` nếu Gateway chưa từng ghi nhận mốc `lastActive` trong DB.

        // Ủy thác cho động cơ thuần `ActionLogRuntimeCalculator.pairDayLogs(...)` tính thời gian chạy hôm nay và chuỗi bật liên tục hiện tại:
        DayRuntimeResult runtimeResult = ActionLogRuntimeCalculator.pairDayLogs( // Gọi hàm thuần ghép cặp `ON -> OFF` nhận đủ 7 tham số (bao gồm trạng thái LWT).
                today, // Ngày hôm nay (`LocalDate.now()`) dùng để cắt biên tính toán từ 00:00 đến `nowMillis`.
                lastPriorLog, // Lệnh gần nhất trước 00:00 hôm nay (để nối phiên bật vắt qua đêm và tính `continuousOnStartMillis`).
                dayLogs, // Toàn bộ các lệnh ON/OFF phát sinh trong ngày hôm nay theo thứ tự thời gian tăng dần.
                fallbackLastLogOpt, // Lệnh dự phòng cuối cùng trong lịch sử khi cả `lastPriorLog` và `dayLogs` cùng rỗng.
                nowMillis, // Mốc thời gian hiện tại thống nhất của toàn nhà để kết thúc phiên bật đang mở.
                controllerOnline, // Cờ xác nhận Gateway có đang online hay đã mất kết nối (kích hoạt kẹp LWT).
                controllerLastActiveMillis); // Mốc `lastActive` của Gateway dùng làm trần kẹp khi `controllerOnline == false`.

        // Nếu thiết bị không có bất kỳ hoạt động bật nào hôm nay (`!hasActivity()`), trả ngay `TodayLiveStats` toàn 0 với `hasLiveActivity = false`:
        if (!runtimeResult.hasActivity()) { // Kiểm tra cờ `hasActivity()` do `ActionLogRuntimeCalculator.pairDayLogs` trả về để tránh tính kWh/tiền điện vô ích.
            return new TodayLiveStats( // Trả về record `TodayLiveStats` rỗng với toàn bộ chỉ số tiêu thụ bằng 0 và `hasLiveActivity = false`.
                    0L, 0L, BigDecimal.ZERO.setScale(4), BigDecimal.ZERO.setScale(2), false, 0L, false); // Khởi tạo đầy đủ 7 trường với độ chính xác chuẩn (4 chữ số cho kWh, 2 chữ số cho VND).
        }

        // Quy đổi `runtimeSeconds` (giây) và `effectiveWatts` (W) sang kWh (`(seconds/3600) * watts / 1000`, scale 4):
        BigDecimal liveKwh = EnergyMetricSupport.calculateKwh(runtimeResult.runtimeSeconds(), effectiveWatts); // Quy đổi giây chạy live hôm nay và công suất hiệu dụng (W) sang kWh (4 chữ số `HALF_UP`).
        BigDecimal rawCost = energyCostCalculator.calculateCost(liveKwh, unitPrice); // Quy đổi sản lượng live hôm nay sang VND bằng `EnergyCostCalculator` theo đơn giá phẳng của ngôi nhà.
        BigDecimal liveCost = // Chuẩn hóa chi phí tiền điện live hôm nay về 2 chữ số thập phân (null-safe với mock test).
                (rawCost != null) ? rawCost.setScale(2, RoundingMode.HALF_UP) : BigDecimal.ZERO.setScale(2); // Chuẩn hóa tiền điện live hôm nay về 2 chữ số thập phân `HALF_UP` (hoặc `0.00` nếu null).

        // Trả về gói kết quả `TodayLiveStats` đầy đủ kèm `hasLiveActivity = true` để các hàm gọi quyết định hòa giải với DB:
        return new TodayLiveStats( // Đóng gói toàn bộ 7 chỉ số hoạt động live hôm nay vào record `TodayLiveStats`.
                runtimeResult.runtimeSeconds(), // Tổng số giây chạy thực tế trong ngày hôm nay (đã kẹp mốc LWT nếu Gateway offline).
                runtimeResult.autoRuntimeSeconds(), // Số giây chạy tự động theo Rule/Schedule phát sinh trong ngày hôm nay (`AUTOMATED`/`RULE`).
                liveKwh, // Sản lượng điện năng tiêu thụ ước tính trong ngày hôm nay (đơn vị kWh, chuẩn 4 chữ số thập phân).
                liveCost, // Chi phí tiền điện ước tính phát sinh trong ngày hôm nay (đơn vị VND, chuẩn 2 chữ số thập phân).
                runtimeResult.isCurrentlyOn(), // Trạng thái thiết bị hiện có đang bật hay không (luôn bị ép về `false` nếu Gateway offline).
                runtimeResult.currentOnDurationSeconds(), // Độ dài chuỗi bật liên tục hiện tại (tính từ lệnh ON mở chuỗi gần nhất để xét cảnh báo quên tắt).
                true); // Gắn `hasLiveActivity = true` để các hàm Summary/DeviceUsages/DailyUsages thực hiện hòa giải trừ DB hôm nay rồi cộng live.
    }

    // Dựng đối tượng `EnergySummaryResponse` toàn 0 cho trường hợp `early return` khi ngôi nhà chưa có `Space` hoặc chưa có `ACTUATOR` nào:
    private EnergySummaryResponse buildEmptySummary( // Helper dùng chung cho 2 nhánh `early return` của `getEnergySummary` khi nhà chưa có phòng hoặc thiết bị.
            System system, LocalDate startDate, LocalDate endDate, BigDecimal price) { // Nhận `System`, khoảng ngày `[startDate, endDate]` đã chuẩn hóa và đơn giá điện của ngôi nhà.
        return EnergySummaryResponse.builder() // Khởi tạo Builder cho `EnergySummaryResponse` với toàn bộ chỉ số tiêu thụ bằng 0.
                .systemId(system.getId()) // Giữ đúng `systemId` của ngôi nhà vừa truy vấn để Frontend đối chiếu ngữ cảnh và liên kết API khác.
                .systemName(system.getName()) // Giữ đúng tên ngôi nhà để Frontend hiển thị trên tiêu đề trang Energy Dashboard.
                .fromDate(startDate) // Trả lại ngày bắt đầu thực tế của kỳ báo cáo sau khi chuẩn hóa mặc định 30 ngày hoặc kẹp 366 ngày.
                .toDate(endDate) // Trả lại ngày kết thúc thực tế của kỳ báo cáo sau khi chuẩn hóa mặc định hoặc hoán đổi hai đầu mút.
                .totalRuntimeSeconds(0L) // Tổng giây chạy mặc định bằng `0L` vì chưa có hoạt động tiêu thụ điện nào trong ngôi nhà.
                .formattedRuntime("0h 00m") // Chuỗi hiển thị giờ chạy mặc định `"0h 00m"` đồng bộ hoàn toàn với giá trị 0 giây.
                .autoRuntimeSeconds(0L) // Giây chạy tự động mặc định bằng `0L` vì chưa có thiết bị hoạt động trong hệ thống.
                .manualRuntimeSeconds(0L) // Giây chạy thủ công mặc định bằng `0L` vì chưa có thiết bị hoạt động trong hệ thống.
                .autoRuntimePercentage(0.0) // Tỷ lệ phần trăm chạy tự động mặc định bằng `0.0%` (tránh phép chia cho 0 gây `NaN` trên UI).
                .totalKwh(BigDecimal.ZERO.setScale(4, RoundingMode.HALF_UP)) // Tổng sản lượng tiêu thụ mặc định bằng `"0.0000"` kWh (chuẩn scale 4 chữ số thập phân).
                .estimatedCost(BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP)) // Tổng chi phí tiền điện mặc định bằng `"0.00"` VND (chuẩn scale 2 chữ số thập phân).
                .electricityPricePerKwh(price) // Vẫn trả về đơn giá điện hiện hành của `System` để UI hiển thị chính xác mức giá cấu hình.
                .currency("VND") // Đơn vị tiền tệ cố định `"VND"` dùng cho giao diện hiển thị chi phí trên Energy Dashboard.
                .isEstimated(true) // Cờ xác nhận số liệu là ước tính dựa trên công suất định mức thiết bị và nhật ký lệnh (`true`).
                .build(); // Hoàn tất dựng DTO tóm tắt rỗng trả về cho `EnergyController` trong trường hợp `early return`.
    }
}
```
