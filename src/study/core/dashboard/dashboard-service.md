# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `DashboardConfigServiceImpl.java`

`DashboardConfigServiceImpl` là tầng triển khai nghiệp vụ (`Service`) trung tâm của phân hệ **Dashboard động** (Task B14), nằm tại `backend/src/main/java/com/iot/platform/modules/system/dashboard/service/impl/DashboardConfigServiceImpl.java`. Lớp này tiếp nhận yêu cầu từ `DashboardConfigController`, xác thực quyền sở hữu `System` theo cơ chế chống IDOR, đọc/ghi bố cục widget dạng `JSONB` qua `DashboardConfigRepository`, và đóng vai trò nhạc trưởng liên module để tổng hợp trạng thái `Device` / `Controller`, sản lượng điện hôm nay từ `EnergyService` (B11) cùng dòng sự kiện `UNION ALL` từ hai bảng `notifications` và `action_logs`.

## 1. Package, Imports, Khai báo lớp & Dependencies

Phần đầu của `DashboardConfigServiceImpl.java` khai báo package, phân nhóm các import theo chức năng (Java chuẩn, Spring Framework, thành phần dùng chung, các module liên kết và Lombok), sau đó khai báo lớp Service kèm 7 dependency bắt buộc và 1 dependency tùy chọn (`EnergyService`).

```java
// Khai báo package tầng cài đặt nghiệp vụ (`service.impl`) của phân hệ `dashboard` thuộc module `system`, tách biệt phần triển khai khỏi interface `DashboardConfigService`.
package com.iot.platform.modules.system.dashboard.service.impl;

// ====================================================================================================
// CỤM IMPORT 1: Các lớp chuẩn của Java (`java.time.*`, `java.util.*`, `java.util.stream.*`) phục vụ xử lý thời gian, cấu trúc dữ liệu lô và định danh UUID
// Móc nối: Chuyển `timeMillis` từ Native SQL sang chuỗi ISO-8601 UTC, lấy `LocalDate.now()` cho EnergyService B11, và gom `spaceIds`/`deviceIds` tránh N+1.
// ====================================================================================================
import java.time.Instant; // Nhập lớp `Instant` đại diện cho mốc thời gian chuẩn UTC (Unix epoch); dùng `Instant.ofEpochMilli(...).toString()` để chuẩn hóa `timeMillis` từ SQL thành chuỗi ISO-8601 gửi cho Frontend.
import java.time.LocalDate; // Nhập lớp `LocalDate` biểu diễn ngày dương lịch không kèm giờ/múi giờ; dùng truyền tham số ngày hôm nay (`today`) vào `EnergyService` và `DailyEnergyUsageRepository`.
import java.time.ZoneId; // Nhập `ZoneId` để lấy ID múi giờ hiện hành của JVM (`ZoneId.systemDefault().getId()`, thường là `Asia/Ho_Chi_Minh`) truyền xuống câu Native SQL `AT TIME ZONE :logZone`.
import java.util.ArrayList; // Nhập `ArrayList` để khởi tạo danh sách động có thể thay đổi phần tử khi tạo mảng `widgets` rỗng hoặc tích lũy tối đa 8 widget mặc định.
import java.util.Collections; // Nhập lớp tiện ích `Collections` để gọi `Collections.emptyList()` trả về danh sách bất biến rỗng khi user chưa có `Space` nào, tránh cấp phát thừa và ngăn `NullPointerException`.
import java.util.HashMap; // Nhập `HashMap` để khởi tạo `new HashMap<>()` cho trường `settings` của từng widget mặc định nhằm bảo đảm cấu trúc JSONB luôn có object rỗng `{}` thay vì `null`.
import java.util.List; // Nhập interface `List` làm kiểu tập hợp có thứ tự xuyên suốt cho `spaceIds`, `targetSystemIds`, `devices`, `controllers`, `widgets` và danh sách `recentEvents`.
import java.util.Map; // Nhập interface `Map` để dựng bảng tra cứu `controllerOnlineMap` (`UUID -> Boolean`) đạt độ phức tạp O(1) và cấu trúc JSON phẳng cho từng phần tử `recentEvent`.
import java.util.Optional; // Nhập `Optional` làm kiểu bọc kết quả có thể rỗng trả về từ `findByUserIdAndSystemId(...)` và `findGlobalByUserId(...)` nhằm xử lý an toàn trường hợp chưa lưu bố cục.
import java.util.UUID; // Nhập kiểu định danh 128-bit `UUID` khớp hoàn toàn với kiểu cột `uuid` trong PostgreSQL cho `userId`, `systemId`, `spaceId`, `deviceId` và `controllerId`.
import java.util.stream.Collectors; // Nhập `Collectors` để dùng `.toList()` và `.toMap(...)` chuyển đổi Stream của `Space`, `System`, `Device`, `Controller` sang `List` hoặc `Map`.

// ====================================================================================================
// CỤM IMPORT 2: Các lớp của Spring Framework & Spring Data phục vụ phân trang, đăng ký Bean Service và quản lý Transaction DB
// Móc nối: `Pageable.unpaged()` lấy toàn bộ System cho chế độ Toàn cục `ALL`, `@Service` cung cấp bean cho Controller, `@Transactional` phân tách luồng đọc và ghi.
// ====================================================================================================
import org.springframework.data.domain.Pageable; // Nhập `Pageable` để truyền `Pageable.unpaged()` vào `systemRepository.findByOwnerId(...)` khi xem Dashboard Toàn cục nhằm lấy trọn vẹn mọi `System` của user không bị cắt trang.
import org.springframework.stereotype.Service; // Nhập `@Service` để đánh dấu `DashboardConfigServiceImpl` là Bean tầng nghiệp vụ được Spring Component Scan khởi tạo và quản lý vòng đời trong ApplicationContext.
import org.springframework.transaction.annotation.Transactional; // Nhập `@Transactional` để kiểm soát ranh giới giao dịch CSDL: dùng `readOnly = true` cho `getDashboardConfig`/`getOverviewStats` và transaction ghi cho `saveDashboardConfig`.

// ====================================================================================================
// CỤM IMPORT 3: Các thành phần dùng chung (`com.iot.platform.common.*`) chuẩn hóa phân loại thiết bị và cơ chế báo lỗi nghiệp vụ
// Móc nối: `DeviceType` phân loại nhị phân widget mặc định; `AppException` + `ErrorCode.SYSTEM_NOT_FOUND` kích hoạt phản hồi 404 qua `GlobalExceptionHandler`.
// ====================================================================================================
import com.iot.platform.common.enums.DeviceType; // Nhập enum `DeviceType` (`ACTUATOR` vs `SENSOR`) để `generateDefaultWidgets` phân biệt thiết bị chấp hành hay cảm biến khi sinh bố cục mặc định ban đầu.
import com.iot.platform.common.exception.AppException; // Nhập lớp ngoại lệ nghiệp vụ thống nhất `AppException`; khi ném ra sẽ được `GlobalExceptionHandler` bắt và ánh xạ sang HTTP Status + JSON chuẩn.
import com.iot.platform.common.exception.ErrorCode; // Nhập enum `ErrorCode` chứa mã lỗi `SYSTEM_NOT_FOUND` (HTTP 404) dùng khi `systemId` không tồn tại hoặc không thuộc quyền sở hữu của `userId`.

// ====================================================================================================
// CỤM IMPORT 4: Các module liên kết (`device`, `system.dashboard`, `system.space`, `system.system`, `telemetry.energy`)
// Móc nối: Dashboard đóng vai trò aggregator liên module, đọc trạng thái Gateway/Device, bảng JSONB `dashboard_configs`, không gian phòng và sản lượng điện B11.
// ====================================================================================================
import com.iot.platform.modules.device.controller.Controller; // Nhập Entity `Controller` đại diện cho ESP32 Gateway gắn với `Space`, cung cấp cờ `isOnline` để suy diễn trạng thái trực tuyến của các thiết bị con.
import com.iot.platform.modules.device.controller.ControllerRepository; // Nhập `ControllerRepository` để truy vấn hàng loạt Gateway theo danh sách `spaceIds` (`findBySpaceIdIn`) trong một câu SQL duy nhất.
import com.iot.platform.modules.device.device.Device; // Nhập Entity `Device` đại diện cho thiết bị IoT (công tắc, còi, cảm biến DHT/PIR/MQ2...) thuộc một `Space` và có thể gắn với một `Controller`.
import com.iot.platform.modules.device.device.DeviceRepository; // Nhập `DeviceRepository` để truy vấn toàn bộ thiết bị thuộc tập `spaceIds` (`findBySpaceIdIn`), phục vụ cả đếm stats lẫn sinh 8 widget mặc định.
import com.iot.platform.modules.system.dashboard.DashboardConfig; // Nhập Entity `DashboardConfig` ánh xạ tới bảng `dashboard_configs`, chứa cột `widgets` kiểu `jsonb` (`@JdbcTypeCode(SqlTypes.JSON)`).
import com.iot.platform.modules.system.dashboard.DashboardConfigMapper; // Nhập mapper chuyển đổi Entity `DashboardConfig` sang DTO `DashboardConfigResponse` trả về qua REST API.
import com.iot.platform.modules.system.dashboard.DashboardConfigRepository; // Nhập repository truy vấn JPQL cấu hình theo `(userId, systemId)` / `Global` và chạy Native SQL `UNION ALL` cho `recentActivity`.
import com.iot.platform.modules.system.dashboard.dto.DashboardConfigResponse; // Nhập DTO phản hồi cấu hình bố cục Dashboard (`id`, `userId`, `systemId`, `layoutName`, `widgets`, `updatedAt`) cho Frontend.
import com.iot.platform.modules.system.dashboard.dto.DashboardOverviewStatsResponse; // Nhập DTO chứa 10 chỉ số tổng quan KPI của Dashboard (hệ thống, thiết bị, gateway, điện năng hôm nay, cảnh báo, sự kiện gần đây).
import com.iot.platform.modules.system.dashboard.dto.DashboardWidgetDto; // Nhập DTO biểu diễn một thẻ widget ghim trên Dashboard (`id`, `widgetType`, `deviceId`, `title`, `orderIndex`, `colSpan`, `settings`).
import com.iot.platform.modules.system.dashboard.dto.SaveDashboardConfigRequest; // Nhập DTO nhận payload JSON từ `PUT /api/v1/dashboard/config` để cập nhật hoặc tạo mới cấu hình bố cục của người dùng.
import com.iot.platform.modules.system.dashboard.service.DashboardConfigService; // Nhập interface `DashboardConfigService` định nghĩa 3 phương thức hợp đồng mà `DashboardConfigServiceImpl` cam kết triển khai.
import com.iot.platform.modules.system.space.Space; // Nhập Entity `Space` đại diện cho không gian/phòng nằm trong một `System`, làm cầu nối giữa `System` và `Device`/`Controller`.
import com.iot.platform.modules.system.space.SpaceRepository; // Nhập `SpaceRepository` để lấy danh sách phòng theo 1 `systemId` (`findBySystemId`) hoặc gộp theo nhiều `systemIds` (`findBySystemIdIn`).
import com.iot.platform.modules.system.system.System; // Nhập Entity `System` đại diện cho một ngôi nhà / hệ thống IoT thuộc sở hữu của người dùng (`ownerId`).
import com.iot.platform.modules.system.system.SystemRepository; // Nhập `SystemRepository` để kiểm tra quyền sở hữu (`findByIdAndOwnerId`) và lấy toàn bộ hệ thống của user (`findByOwnerId`).
import com.iot.platform.modules.telemetry.energy.DailyEnergyUsageRepository; // Nhập `DailyEnergyUsageRepository` làm nguồn đọc dự phòng (fallback) bảng `daily_energy_usage` khi `EnergyService` vắng mặt hoặc gặp ngoại lệ.
import com.iot.platform.modules.telemetry.energy.dto.EnergySummaryResponse; // Nhập DTO `EnergySummaryResponse` chứa `totalKwh` và `estimatedCost` (VNĐ) trả về từ hàm tính điện live của module Energy B11.
import com.iot.platform.modules.telemetry.energy.service.EnergyService; // Nhập `EnergyService` của module Energy B11 để lấy điện năng tiêu thụ live trong ngày (bao gồm cả phiên thiết bị đang bật chưa chốt sổ đêm).

// ====================================================================================================
// CỤM IMPORT 5: Thư viện Lombok giảm boilerplate cho Constructor Injection và Logger SLF4J tại thời điểm biên dịch
// ====================================================================================================
import lombok.RequiredArgsConstructor; // Nhập `@RequiredArgsConstructor` để Lombok tự động sinh constructor nhận toàn bộ 7 trường `private final` phục vụ Constructor Injection chuẩn Spring.
import lombok.extern.slf4j.Slf4j; // Nhập `@Slf4j` để Lombok tự động sinh hằng số `private static final Logger log = LoggerFactory.getLogger(DashboardConfigServiceImpl.class);`.

// ====================================================================================================
// KHAI BÁO LỚP SERVICE & TIÊM DEPENDENCY (CONSTRUCTOR INJECTION + OPTIONAL ENERGY SERVICE)
// ====================================================================================================
@Slf4j // Tự động tạo logger SLF4J `log` gắn với `DashboardConfigServiceImpl` để ghi nhật ký lưu cấu hình thành công (`log.info`) và cảnh báo fallback năng lượng (`log.warn`).
@Service // Đăng ký `DashboardConfigServiceImpl` là một Spring Service Bean trong ApplicationContext để `DashboardConfigController` tiêm thông qua interface `DashboardConfigService`.
@RequiredArgsConstructor // Tự động sinh constructor nhận đủ 7 tham số `private final` bên dưới; bảo đảm các dependency lõi bất biến, thread-safe và dễ dàng mock khi chạy Unit Test.
public class DashboardConfigServiceImpl implements DashboardConfigService { // Khai báo lớp công khai triển khai đầy đủ 3 phương thức nghiệp vụ của hợp đồng `DashboardConfigService`.

    // ------------------------------------------------------------------------------------------------
    // Cụm 7 dependency lõi (`private final`): Bắt buộc có mặt trong mọi ngữ cảnh chạy thật lẫn Unit Test
    // ------------------------------------------------------------------------------------------------
    private final DashboardConfigRepository dashboardConfigRepository; // Kho dữ liệu thao tác bảng `dashboard_configs` (lưu/đọc cột `JSONB` `widgets`) và chạy Native SQL `UNION ALL` lấy `recentActivity`.
    private final DashboardConfigMapper dashboardConfigMapper; // Bộ chuyển đổi ánh xạ Entity `DashboardConfig` sang DTO `DashboardConfigResponse`, tách biệt lớp lưu trữ DB khỏi contract JSON API.
    private final SystemRepository systemRepository; // Kho dữ liệu bảng `systems` dùng kiểm tra quyền sở hữu `findByIdAndOwnerId` (chống IDOR) và lấy toàn bộ nhà khi xem chế độ Toàn cục.
    private final SpaceRepository spaceRepository; // Kho dữ liệu bảng `spaces` dùng mở rộng phạm vi truy vấn từ cấp `System` xuống danh sách `spaceId` bên trong mỗi ngôi nhà.
    private final DeviceRepository deviceRepository; // Kho dữ liệu bảng `devices` dùng nạp hàng loạt thiết bị thuộc `spaceIds` để thống kê online/offline, lấy `deviceIds` tính điện và sinh widget mặc định.
    private final ControllerRepository controllerRepository; // Kho dữ liệu bảng `controllers` dùng nạp danh sách ESP32 Gateway theo `spaceIds`, kiểm tra `isOnline` và tính số Gateway mất kết nối (`activeAlertsCount`).
    private final DailyEnergyUsageRepository dailyEnergyUsageRepository; // Kho dữ liệu bảng `daily_energy_usage` đóng vai trò nguồn dự phòng khi `EnergyService` chưa được tiêm hoặc phát sinh lỗi runtime.

    // Tiêm `EnergyService` dạng tùy chọn (`required = false`) thay vì `private final` trong constructor:
    // Thiết kế này giúp các Unit Test cũ/độc lập của Dashboard hoặc ngữ cảnh Spring thiếu module Energy vẫn khởi tạo được bean bình thường mà không gặp lỗi `NoSuchBeanDefinitionException`, tự rơi êm về `dailyEnergyUsageRepository`.
    @org.springframework.beans.factory.annotation.Autowired(required = false) // Dùng `@Autowired(required = false)` kiểu field injection có chủ đích để Spring bỏ qua nếu không tìm thấy bean `EnergyService` trong context.
    private EnergyService energyService; // Tham chiếu tới `EnergyService` (có thể `null` trong test cô lập) để gọi `getEnergySummary(sysId, today, today)` lấy điện năng live bao gồm phiên đang ON trong ngày.

    // Phương thức setter công khai dành riêng cho Unit Test muốn tiêm mock `EnergyService` thủ công để kiểm thử nhánh tính điện live mà không cần Spring TestContext.
    public void setEnergyService(EnergyService energyService) {
        this.energyService = energyService; // Gán thể hiện `EnergyService` (hoặc mock Mockito) vào trường `this.energyService` của đối tượng service hiện tại.
    }
```

## 2. Lấy và Lưu cấu hình Dashboard (`getDashboardConfig`, `saveDashboardConfig`)

Hai hàm công khai này xử lý vòng đời đọc và cập nhật cấu hình bố cục widget lưu dưới dạng cột `JSONB` (`@JdbcTypeCode(SqlTypes.JSON)` và `columnDefinition = "jsonb"` trong Entity `DashboardConfig`) theo cặp định danh `(userId, systemId)`. Vì PostgreSQL coi hai giá trị `NULL` khác nhau trong ràng buộc `UNIQUE` thông thường và JPQL `d.systemId = :systemId` sẽ luôn trả về rỗng nếu `:systemId` là `null`, code phải rẽ nhánh rõ ràng giữa `findByUserIdAndSystemId` (Dashboard một nhà) và `findGlobalByUserId` (Dashboard Toàn cục có `d.systemId IS NULL`), đồng thời DB dùng unique index với `COALESCE` (`uq_dashboard_user_system`).

```java
    // ====================================================================================================
    // HÀM NGHIỆP VỤ 1: LẤY CẤU HÌNH DASHBOARD (`GET /api/v1/dashboard/config`)
    // ====================================================================================================
    @Override // Đánh dấu ghi đè phương thức `getDashboardConfig` từ interface `DashboardConfigService` để trình biên dịch kiểm tra chữ ký hàm.
    @Transactional(readOnly = true) // Mở giao dịch chỉ đọc (`readOnly = true`) để Hibernate bỏ qua cơ chế dirty-checking và tối ưu kết nối DB khi Frontend đọc cấu hình lúc tải trang.
    public DashboardConfigResponse getDashboardConfig(UUID userId, UUID systemId) { // Nhận `userId` từ JWT đã xác thực và `systemId` tùy chọn (`null` nếu người dùng đang xem chế độ Toàn cục `ALL`).
        // Gọi helper `validateSystemAccess` kiểm tra quyền sở hữu khi `systemId != null`; nếu `systemId` không tồn tại hoặc thuộc user khác sẽ ném `404 SYSTEM_NOT_FOUND` ngay để chống IDOR.
        validateSystemAccess(systemId, userId);

        // Rẽ nhánh truy vấn JPQL giữa Dashboard 1 nhà (`systemId != null`) và Dashboard Toàn cục (`systemId == null`):
        // Bắt buộc tách hàm `findGlobalByUserId` (chứa mệnh đề `d.systemId IS NULL`) vì biểu thức SQL/JPQL `system_id = NULL` trả về UNKNOWN (không khớp bất kỳ dòng nào).
        Optional<DashboardConfig> configOpt = systemId != null
                ? dashboardConfigRepository.findByUserIdAndSystemId(userId, systemId) // Nhánh 1 nhà cụ thể: tìm bản ghi trong `dashboard_configs` khớp chính xác cả `userId` và `systemId`.
                : dashboardConfigRepository.findGlobalByUserId(userId); // Nhánh Toàn cục (`ALL`): tìm bản ghi có `userId` khớp và `systemId IS NULL`.

        // Kiểm tra xem người dùng đã từng tùy chỉnh và lưu cấu hình bố cục cho phạm vi này xuống PostgreSQL trước đó hay chưa:
        if (configOpt.isPresent()) {
            // Nếu đã có bản ghi `DashboardConfig` trong DB (cột `JSONB` `widgets` được Hibernate giải tuần tự sẵn sang `List<DashboardWidgetDto>`), ánh xạ sang DTO và trả về ngay.
            return dashboardConfigMapper.toResponse(configOpt.get());
        }

        // Tự động tạo cấu hình mặc định (Default widgets) từ các thiết bị hiện có
        // Nếu user chưa lưu cấu hình lần nào (`configOpt.isEmpty()`), sinh tạm tối đa 8 widget mặc định ngay trong RAM để giao diện mới không bị trống trơn (không ghi xuống DB).
        List<DashboardWidgetDto> defaultWidgets = generateDefaultWidgets(userId, systemId);

        // Đóng gói DTO `DashboardConfigResponse` bằng Builder (lưu ý `id` và `updatedAt` sẽ là `null` vì đây là cấu hình sinh tạm trong bộ nhớ chứ chưa lưu bảng `dashboard_configs`):
        return DashboardConfigResponse.builder()
                .userId(userId) // Gán `userId` của người dùng hiện tại vào DTO phản hồi để đồng bộ ngữ cảnh sở hữu với Frontend.
                .systemId(systemId) // Gán `systemId` đang truy vấn (`null` nếu đang ở chế độ Toàn cục `ALL`, hoặc UUID của nhà nếu đang xem 1 hệ thống).
                .layoutName("Default Dashboard") // Đặt tên bố cục mặc định `"Default Dashboard"` khớp với giá trị khởi tạo mặc định trên Entity `DashboardConfig`.
                .widgets(defaultWidgets) // Gán danh sách tối đa 8 `DashboardWidgetDto` vừa được `generateDefaultWidgets` tạo từ các thiết bị hiện có.
                .build(); // Hoàn tất dựng đối tượng `DashboardConfigResponse` bất biến và trả về cho `DashboardConfigController`.
    }

    // ====================================================================================================
    // HÀM NGHIỆP VỤ 2: LƯU / CẬP NHẬT CẤU HÌNH DASHBOARD (`PUT /api/v1/dashboard/config`)
    // Thực hiện theo ngữ nghĩa Idempotent Upsert: chưa có bản ghi cho `(userId, systemId)` thì INSERT mới, có rồi thì ghi đè UPDATE.
    // ====================================================================================================
    @Override // Đánh dấu ghi đè phương thức `saveDashboardConfig` từ interface `DashboardConfigService`.
    @Transactional // Mở transaction đọc-ghi mặc định (`readOnly = false`) để đảm bảo thao tác tìm kiếm và lưu mảng `JSONB` diễn ra nguyên tử xuống PostgreSQL.
    public DashboardConfigResponse saveDashboardConfig(UUID userId, SaveDashboardConfigRequest request) { // Nhận `userId` từ JWT và payload `SaveDashboardConfigRequest` (chứa `systemId`, `layoutName`, `widgets`).
        UUID systemId = request.getSystemId(); // Trích xuất `systemId` từ body request (`null` nếu Frontend gửi từ chế độ Toàn cục `'ALL'`, vì `api.ts` chuyển `'ALL'` thành `undefined`).
        validateSystemAccess(systemId, userId); // Xác thực quyền sở hữu `systemId` thuộc `userId` trước khi ghi DB nhằm ngăn chặn user tự ý lưu/ghi đè cấu hình cho nhà của người khác (IDOR).

        // Tìm bản ghi `DashboardConfig` hiện có theo cặp `(userId, systemId)` hoặc bản ghi Global `(userId, NULL)`; nếu chưa có thì khởi tạo Entity mới bằng `.orElse(...)`:
        DashboardConfig config = (systemId != null
                        ? dashboardConfigRepository.findByUserIdAndSystemId(userId, systemId) // Nhánh tìm cấu hình đã lưu của riêng một ngôi nhà (`systemId != null`).
                        : dashboardConfigRepository.findGlobalByUserId(userId)) // Nhánh tìm cấu hình Toàn cục đã lưu của user (`systemId IS NULL`).
                .orElse(DashboardConfig.builder() // Nếu chưa từng lưu cấu hình nào cho phạm vi này, dựng Entity `DashboardConfig` mới hoàn toàn (lúc này `id` vẫn là `null` để JPA thực hiện `INSERT`).
                        .userId(userId) // Gán `userId` lấy từ JWT (không bao giờ tin `userId` từ client) làm chủ sở hữu bản ghi bố cục.
                        .systemId(systemId) // Gán `systemId` đã qua kiểm tra quyền (`null` cho Global, hoặc UUID hệ thống cụ thể).
                        .layoutName(request.getLayoutName() != null ? request.getLayoutName() : "Default Dashboard") // Dùng `layoutName` từ request nếu có, ngược lại rơi về `"Default Dashboard"` để không vi phạm `nullable = false`.
                        .widgets(new ArrayList<>()) // Khởi tạo danh sách `widgets` rỗng ban đầu để tránh `NullPointerException` ở câu `log.info(..., config.getWidgets().size())` nếu request không gửi `widgets`.
                        .build()); // Hoàn tất khởi tạo đối tượng `DashboardConfig` mặc định khi chưa tìm thấy bản ghi trong DB.

        // Kiểm tra xem client có gửi tên bố cục hợp lệ (khác `null` và chứa ít nhất một ký tự không phải khoảng trắng) để cập nhật hay không:
        if (request.getLayoutName() != null && !request.getLayoutName().isBlank()) {
            // Ghi đè `layoutName` mới lên Entity `config`, bảo toàn tên cũ trong DB nếu client bỏ trống hoặc gửi toàn khoảng trắng.
            config.setLayoutName(request.getLayoutName());
        }
        // Kiểm tra xem client có gửi danh sách `widgets` lên hay không (đã được Bean Validation `@Size(max = 50)` ở DTO giới hạn tối đa 50 thẻ):
        if (request.getWidgets() != null) {
            // Thay thế toàn bộ danh sách `widgets` trên Entity; nhờ `@JdbcTypeCode(SqlTypes.JSON)` của Hibernate 6, danh sách `DashboardWidgetDto` này sẽ được tuần tự hóa thành mảng JSONB trong PostgreSQL.
            config.setWidgets(request.getWidgets());
        }

        // Lưu (INSERT hoặc UPDATE) Entity `config` xuống bảng `dashboard_configs` (bảng này có unique index `uq_dashboard_user_system` dùng `COALESCE` bảo vệ cả dòng `system_id IS NULL`):
        DashboardConfig saved = dashboardConfigRepository.save(config);
        // Ghi log mức `info` theo dõi số lượng widget đã lưu của `(userId, systemId)` phục vụ kiểm tra vận hành và truy vết sự cố:
        log.info(
                "Saved dashboard configuration for user {} and system {} with {} widgets", // Chuỗi mẫu log SLF4J có 3 placeholder lần lượt cho `userId`, `systemId` và tổng số widget.
                userId, // Tham số 1: UUID của người dùng thực hiện thao tác lưu cấu hình.
                systemId, // Tham số 2: UUID của ngôi nhà đang cấu hình (hoặc `null` nếu lưu cấu hình Toàn cục).
                config.getWidgets().size()); // Tham số 3: Tổng số thẻ widget hiện có trong cấu hình sau khi cập nhật.
        return dashboardConfigMapper.toResponse(saved); // Ánh xạ Entity `saved` (đã có `id` sinh tự động và `updatedAt` mới nhất) sang DTO `DashboardConfigResponse` trả về cho Controller.
    }
```

## 3. Thống kê tổng quan liên module (`getOverviewStats`)

`getOverviewStats` tổng hợp đồng thời 10 chỉ số cho endpoint `GET /api/v1/dashboard/stats` (được Frontend `store.ts` gọi polling mỗi 5 giây): số hệ thống, thiết bị online/offline, Gateway online/tổng, điện năng & chi phí hôm nay, số cảnh báo Gateway offline và danh sách 10 sự kiện gần nhất. Điểm kiến trúc quan trọng: thiết bị dùng Gateway không lưu `isOnline` riêng mà suy diễn trực tiếp từ `Controller.isOnline` (trừ thiết bị HTTP bên thứ 3 có `controllerId == null` quy ước luôn online), còn điện năng hôm nay ưu tiên gọi sang `EnergyService` B11 để cộng cả các phiên đang chạy chưa tới giờ chốt sổ đêm (`00:05`), chỉ fallback xuống `DailyEnergyUsageRepository` khi `energyService == null` hoặc ném ngoại lệ.

```java
    // ====================================================================================================
    // HÀM NGHIỆP VỤ 3: THỐNG KÊ TỔNG QUAN LIÊN MODULE (`GET /api/v1/dashboard/stats`)
    // ====================================================================================================
    @Override // Đánh dấu ghi đè phương thức `getOverviewStats` từ interface `DashboardConfigService`.
    @Transactional(readOnly = true) // Mở transaction chỉ đọc (`readOnly = true`) vì hàm chỉ truy vấn tổng hợp phục vụ auto-polling 5 giây từ Frontend, không ghi xuống DB.
    public DashboardOverviewStatsResponse getOverviewStats(UUID userId, UUID systemId) { // Nhận `userId` từ JWT và `systemId` (`null` cho chế độ Toàn cục `'ALL'`, hoặc UUID 1 nhà cụ thể).
        validateSystemAccess(systemId, userId); // Xác thực `systemId` (nếu khác `null`) thuộc quyền sở hữu của `userId`; nếu sai sẽ ném `404 SYSTEM_NOT_FOUND` trước khi chạy các truy vấn nặng.

        List<UUID> spaceIds; // Khai báo danh sách ID toàn bộ các phòng (`Space`) thuộc phạm vi thống kê hiện tại.
        List<UUID> targetSystemIds; // Khai báo danh sách ID các `System` thuộc phạm vi thống kê (gồm 1 phần tử nếu xem 1 nhà, hoặc toàn bộ nhà của user nếu xem Toàn cục).
        long totalSystemsCount; // Khai báo biến đếm tổng số `System` nằm trong phạm vi đang xem để trả về trường `totalSystems`.

        // Bước 1: Xác định `totalSystemsCount`, `targetSystemIds` và gom toàn bộ `spaceIds` theo chế độ Một nhà hay Toàn cục:
        if (systemId != null) {
            totalSystemsCount = 1; // Khi người dùng chọn xem 1 `System` cụ thể, tổng số hệ thống trong phạm vi chắc chắn là `1`.
            targetSystemIds = List.of(systemId); // Khởi tạo danh sách bất biến gồm đúng 1 `systemId` để truyền vào `buildRecentEvents` và vòng lặp `EnergyService`.
            List<Space> spaces = spaceRepository.findBySystemId(systemId); // Truy vấn danh sách tất cả các phòng (`Space`) thuộc `systemId` này.
            spaceIds = spaces.stream().map(Space::getId).collect(Collectors.toList()); // Trích xuất danh sách `UUID` của các phòng vừa tìm được để phục vụ truy vấn `Device` và `Controller` theo lô.
        } else { // Nhánh Toàn cục (`systemId == null`): truy vấn toàn bộ `System` thuộc sở hữu `userId` rồi mở rộng xuống tất cả `Space` bên trong.
            // Nhánh Toàn cục (`systemId == null`): lấy toàn bộ `System` thuộc sở hữu của `userId` không giới hạn trang (`Pageable.unpaged()`):
            List<System> userSystems =
                    systemRepository.findByOwnerId(userId, Pageable.unpaged()).getContent(); // Gọi `getContent()` lấy `List<System>` trọn vẹn của chủ sở hữu `userId`.
            totalSystemsCount = userSystems.size(); // Tổng số hệ thống chính là kích thước danh sách `userSystems` của người dùng.
            targetSystemIds = userSystems.stream().map(System::getId).collect(Collectors.toList()); // Thu thập toàn bộ `UUID` của các hệ thống thuộc user vào `targetSystemIds`.
            // Nếu người dùng mới đăng ký và chưa tạo ngôi nhà nào (`targetSystemIds` rỗng), gán ngay `spaceIds` rỗng để tránh truyền `IN ()` xuống `SpaceRepository`:
            if (targetSystemIds.isEmpty()) {
                spaceIds = Collections.emptyList(); // Dùng `Collections.emptyList()` bất biến để đi thẳng xuống nhánh Early Return bên dưới.
            } else { // Khi `targetSystemIds` có ít nhất 1 ngôi nhà, dùng `findBySystemIdIn` gom toàn bộ phòng trong 1 câu SQL thay vì lặp N+1.
                // Ngược lại, dùng truy vấn gộp `findBySystemIdIn(targetSystemIds)` để lấy toàn bộ phòng của mọi ngôi nhà trong đúng 1 câu SQL (tránh N+1 query):
                spaceIds = spaceRepository.findBySystemIdIn(targetSystemIds).stream()
                        .map(Space::getId) // Ánh xạ mỗi Entity `Space` sang khóa chính `UUID` của phòng đó.
                        .collect(Collectors.toList()); // Thu kết quả thành `List<UUID>` gán vào `spaceIds`.
            }
        }

        // Bước 2: Thoát sớm (`Early Return`) khi chưa có phòng nào (`spaceIds.isEmpty()`):
        // Tránh gửi truy vấn `WHERE space_id IN ()` rỗng sang `DeviceRepository` / `ControllerRepository`, nhưng vẫn gọi `buildRecentEvents` vì lịch sử thông báo có thể gắn trực tiếp ở cấp `systemId`.
        if (spaceIds.isEmpty()) {
            return DashboardOverviewStatsResponse.builder() // Dựng nhanh DTO thống kê với toàn bộ chỉ số phần cứng/điện năng bằng `0`:
                    .totalSystems(totalSystemsCount) // Giữ nguyên tổng số hệ thống thực tế (`0` nếu chưa có nhà, hoặc `>= 1` nếu đã tạo nhà nhưng chưa tạo phòng).
                    .totalDevices(0) // Chưa có phòng thì chắc chắn tổng số thiết bị bằng `0`.
                    .onlineDevices(0) // Số thiết bị trực tuyến bằng `0`.
                    .offlineDevices(0) // Số thiết bị ngoại tuyến bằng `0`.
                    .totalGateways(0) // Tổng số ESP32 Gateway trong phạm vi bằng `0` vì chưa có phòng nào để gắn Gateway.
                    .onlineGateways(0) // Số Gateway trực tuyến bằng `0`.
                    .todayEnergyKwh(0.0) // Điện năng tiêu thụ hôm nay bằng `0.0` kWh.
                    .todayCostVnd(0.0) // Chi phí tiền điện ước tính hôm nay bằng `0.0` VNĐ.
                    .activeAlertsCount(0) // Không có Gateway nào nên số cảnh báo mất kết nối bằng `0`.
                    .recentEvents(buildRecentEvents(userId, targetSystemIds)) // Vẫn truy vấn `recentEvents` (nếu `targetSystemIds` rỗng hàm helper sẽ tự trả `List.of()`).
                    .build(); // Trả về DTO `DashboardOverviewStatsResponse` hoàn chỉnh cho trường hợp chưa có phòng.
        }

        // Bước 3: Nạp hàng loạt toàn bộ `Device` và `Controller` thuộc các `spaceIds` đang xem chỉ bằng 2 câu truy vấn lô:
        List<Device> devices = deviceRepository.findBySpaceIdIn(spaceIds); // Lấy tất cả thiết bị còn hoạt động (chưa bị xóa mềm) nằm trong danh sách phòng `spaceIds`.
        List<Controller> controllers = controllerRepository.findBySpaceIdIn(spaceIds); // Lấy tất cả ESP32 Gateway nằm trong danh sách phòng `spaceIds`.

        // Dựng bảng băm `controllerOnlineMap` (`controllerId -> Boolean isOnline`) để tra cứu trạng thái Gateway trong O(1) khi duyệt từng thiết bị:
        Map<UUID, Boolean> controllerOnlineMap = controllers.stream()
                .filter(c -> c.getId() != null) // Lọc an toàn phòng trường hợp dữ liệu test hoặc mock có `Controller` chưa gán `id`.
                .collect(Collectors.toMap( // Thu thập các Gateway hợp lệ thành `Map<UUID, Boolean>` để tra cứu `isOnline` theo `controllerId` trong O(1).
                        Controller::getId, // Khóa của Map là `UUID` của `Controller`.
                        c -> Boolean.TRUE.equals(c.getIsOnline()), // Giá trị của Map chuẩn hóa thành `boolean` nguyên thủy an toàn (nếu `c.getIsOnline()` là `null` sẽ thành `false`).
                        (existing, replacement) -> existing)); // Hàm gộp khóa trùng giữ nguyên giá trị đầu tiên (`existing`), ngăn `IllegalStateException` nếu tập dữ liệu có phần tử lặp.

        // Tính tổng số thiết bị đang trực tuyến (`onlineDevices`):
        // Thiết bị IoT không giữ trạng thái mạng riêng mà phụ thuộc vào Gateway quản lý nó, ngoại trừ thiết bị HTTP bên thứ ba không gắn Gateway (`controllerId == null`).
        long onlineDevices = devices.stream()
                .filter(d -> { // Giữ lại những thiết bị đang trực tuyến theo quy tắc thiết bị HTTP độc lập hoặc theo trạng thái Gateway chủ quản.
                    // Kiểm tra xem thiết bị có đang chạy độc lập qua HTTP mà không gắn với bất kỳ ESP32 Gateway nào hay không:
                    if (d.getControllerId() == null) {
                        return true; // Thiết bị HTTP bên thứ ba (`3rd-party HTTP device`) không phụ thuộc Gateway nên quy ước luôn được tính là đang trực tuyến (Online).
                    }
                    // Nếu thiết bị gắn với Gateway (`controllerId != null`), tra trạng thái `isOnline` của Gateway chủ quản từ `controllerOnlineMap` (an toàn khi `get(...)` trả `null`).
                    return Boolean.TRUE.equals(controllerOnlineMap.get(d.getControllerId()));
                })
                .count(); // Đếm tổng số thiết bị thỏa mãn điều kiện trực tuyến.

        long totalDevices = devices.size(); // Tổng số thiết bị hiện có trong các phòng đang xem.
        long offlineDevices = Math.max(0, totalDevices - onlineDevices); // Số thiết bị ngoại tuyến là phần bù của `onlineDevices`; dùng `Math.max(0, ...)` để chặn số âm trong mọi trường hợp biên.

        long totalGateways = controllers.size(); // Tổng số bộ điều khiển trung tâm (ESP32 Gateway) trong các phòng đang xem.
        long onlineGateways = controllers.stream() // Duyệt qua danh sách `controllers` để đếm số Gateway đang giữ kết nối MQTT/heartbeat với hệ thống:
                .filter(c -> Boolean.TRUE.equals(c.getIsOnline())) // Chỉ giữ lại những `Controller` có cờ `isOnline` đúng bằng `Boolean.TRUE` (tránh `NullPointerException` khi field là `null`).
                .count(); // Đếm số lượng Gateway đang trực tuyến.

        // Bước 4: Tính điện năng tiêu thụ (`todayKwh`) và tiền điện ước tính (`todayCost`) trong ngày hôm nay:
        // Năng lượng tiêu thụ hôm nay (Ưu tiên lấy trực tiếp từ EnergyService để có cả phiên ON/OFF live trong ngày)
        List<UUID> deviceIds = devices.stream().map(Device::getId).collect(Collectors.toList()); // Trích xuất danh sách `UUID` của tất cả thiết bị để truyền cho nhánh fallback `DailyEnergyUsageRepository`.
        double todayKwh = 0.0; // Khởi tạo bộ tích lũy sản lượng điện hôm nay (đơn vị kWh) bằng `0.0`.
        double todayCost = 0.0; // Khởi tạo bộ tích lũy chi phí tiền điện hôm nay (đơn vị VNĐ) bằng `0.0`.
        LocalDate today = LocalDate.now(); // Lấy ngày hôm nay theo múi giờ mặc định của JVM (trên server là `Asia/Ho_Chi_Minh`) làm mốc `[from, to]` cho truy vấn năng lượng.

        // Chỉ thực hiện tính toán năng lượng khi trong phạm vi đang xem có ít nhất một thiết bị (`!deviceIds.isEmpty()`):
        if (!deviceIds.isEmpty()) {
            boolean resolvedFromLiveService = false; // Cờ đánh dấu đã lấy được ít nhất 1 kết quả thành công từ `EnergyService` live hay chưa; nếu vẫn `false` sẽ kích hoạt nhánh fallback.
            // Nhánh ưu tiên: Gọi `EnergyService` (module B11) khi bean `energyService` tồn tại và `targetSystemIds` không rỗng:
            // Lý do: bảng `daily_energy_usage` chỉ được cron chốt sổ vào 00:05 hôm sau, nên chỉ có `EnergyService.getEnergySummary` mới tính được điện năng phát sinh live trong ngày hôm nay.
            if (energyService != null && !targetSystemIds.isEmpty()) {
                try { // Bọc vòng gọi `EnergyService` trong `try/catch` để nếu service tính điện live gặp lỗi vẫn fallback an toàn xuống DB.
                    // Lặp qua từng `sysId` trong `targetSystemIds` (1 lần nếu xem 1 nhà, N lần nếu xem Toàn cục) để cộng dồn kWh và tiền điện hôm nay:
                    for (UUID sysId : targetSystemIds) {
                        EnergySummaryResponse liveSummary = energyService.getEnergySummary(sysId, today, today); // Gọi B11 tính tổng điện năng và tiền điện cho `sysId` trong ngày `[today, today]`.
                        // Nếu `EnergyService` trả về đối tượng hợp lệ (khác `null`), đánh dấu thành công và cộng dồn số liệu:
                        if (liveSummary != null) {
                            resolvedFromLiveService = true; // Bật cờ `true` để ngăn nhánh fallback chạy lại gây ghi đè hoặc cộng trùng dữ liệu.
                            // Kiểm tra an toàn null trước khi cộng dồn `totalKwh` từ `BigDecimal` sang `double`:
                            if (liveSummary.getTotalKwh() != null) {
                                todayKwh += liveSummary.getTotalKwh().doubleValue(); // Cộng dồn sản lượng điện (kWh) của ngôi nhà `sysId` vào biến tổng `todayKwh`.
                            }
                            // Kiểm tra an toàn null trước khi cộng dồn `estimatedCost` từ `BigDecimal` sang `double`:
                            if (liveSummary.getEstimatedCost() != null) {
                                todayCost += liveSummary.getEstimatedCost().doubleValue(); // Cộng dồn chi phí ước tính (VNĐ) của ngôi nhà `sysId` vào biến tổng `todayCost`.
                            }
                        }
                    }
                } catch (Exception ex) { // Bắt mọi ngoại lệ runtime từ `EnergyService` để tránh làm sập toàn bộ API thống kê Dashboard khi chỉ thiếu số liệu điện live.
                    // Nếu `EnergyService` gặp ngoại lệ bất kỳ (lỗi DB, timeout hoặc dữ liệu hỏng), ghi log `warn` và để luồng rơi êm xuống nhánh fallback bên dưới thay vì làm sập cả trang Dashboard:
                    log.warn("Fallback to dailyEnergyUsageRepository for dashboard stats: {}", ex.getMessage());
                }
            }

            // Nhánh dự phòng (Fallback): Chạy khi `energyService == null` (như trong Unit Test cô lập) hoặc khi `EnergyService` ném ngoại lệ trước khi ghi nhận được kết quả đầu tiên:
            if (!resolvedFromLiveService) {
                // Truy vấn tổng hợp trực tiếp từ bảng `daily_energy_usage` theo danh sách `deviceIds` trong khoảng ngày `[today, today]`:
                DailyEnergyUsageRepository.UsageSummaryProjection energySummary = // Khai báo biến projection nhận tổng `totalKwh` và `estimatedCost` từ câu query tổng hợp DB.
                        dailyEnergyUsageRepository.aggregateSummaryByDeviceIds(deviceIds, today, today); // Gọi repository cộng tổng điện năng trong bảng `daily_energy_usage` của `deviceIds` cho ngày `today`.
                // Kiểm tra projection khác `null` và có trường `totalKwh` hợp lệ trước khi gán giá trị vào `todayKwh` / `todayCost`:
                if (energySummary != null && energySummary.getTotalKwh() != null) {
                    todayKwh = energySummary.getTotalKwh().doubleValue(); // Gán sản lượng kWh tổng hợp từ DB vào `todayKwh`.
                    // Kiểm tra an toàn `estimatedCost` khác `null` trước khi chuyển sang `double`:
                    if (energySummary.getEstimatedCost() != null) {
                        todayCost = energySummary.getEstimatedCost().doubleValue(); // Gán chi phí VNĐ tổng hợp từ DB vào `todayCost`.
                    }
                }
            }
        }

        // Tính số cảnh báo đang hoạt động (`activeAlertsCount`) bằng tổng số Gateway đang ngoại tuyến (offline), chặn số âm bằng `Math.max(0, ...)`:
        long activeAlerts = Math.max(0, totalGateways - onlineGateways);

        // Bước 5: Lấy tối đa 10 sự kiện hợp nhất gần nhất (cảnh báo Gateway, kích hoạt Rule, nhật ký bật/tắt thiết bị) qua Native SQL `UNION ALL`:
        List<Map<String, Object>> recentEvents = buildRecentEvents(userId, targetSystemIds);

        // Đóng gói đầy đủ 10 chỉ số tổng quan vào DTO `DashboardOverviewStatsResponse` và làm tròn các giá trị số thực:
        return DashboardOverviewStatsResponse.builder()
                .totalSystems(totalSystemsCount) // Tổng số hệ thống/ngôi nhà nằm trong phạm vi đang xem.
                .totalDevices(totalDevices) // Tổng số thiết bị thuộc các phòng trong phạm vi.
                .onlineDevices(onlineDevices) // Số thiết bị đang trực tuyến (tính theo Gateway chủ quản hoặc 3rd-party HTTP).
                .offlineDevices(offlineDevices) // Số thiết bị đang mất kết nối (tính bằng hiệu `totalDevices - onlineDevices`, chặn dưới `0`).
                .totalGateways(totalGateways) // Tổng số ESP32 Gateway trong phạm vi.
                .onlineGateways(onlineGateways) // Số lượng ESP32 Gateway hiện đang trực tuyến (`isOnline == true`) qua kết nối MQTT/heartbeat.
                .todayEnergyKwh(Math.round(todayKwh * 10000.0) / 10000.0) // Làm tròn `todayKwh` tới 4 chữ số thập phân (0.0001 kWh) để tránh sai số dấu phẩy động IEEE 754 khi hiển thị UI.
                .todayCostVnd(Math.round(todayCost)) // Làm tròn tiền điện hôm nay tới hàng đơn vị VNĐ gần nhất (`long` ép sang `double` trong builder).
                .activeAlertsCount(activeAlerts) // Số lượng cảnh báo Gateway offline hiện hành.
                .recentEvents(recentEvents) // Danh sách tối đa 10 sự kiện gần nhất đã chuẩn hóa timestamp ISO-8601 UTC.
                .build(); // Hoàn tất dựng DTO phản hồi trả về cho `DashboardConfigController`.
    }
```

## 4. Các hàm Helper nội bộ (`validateSystemAccess`, `generateDefaultWidgets`, `buildRecentEvents`)

Ba phương thức `private` cuối file đóng gói các trách nhiệm phụ trợ dùng chung giữa nhiều luồng:
1. `validateSystemAccess`: bảo vệ chống IDOR bằng cách gộp kiểm tra tồn tại và quyền sở hữu trong cùng một truy vấn `findByIdAndOwnerId`, trả về chung `404 SYSTEM_NOT_FOUND` nếu `systemId` thuộc về người khác để không làm rò rỉ thông tin tồn tại UUID.
2. `generateDefaultWidgets`: sinh tối đa 8 widget mặc định trong bộ nhớ khi người dùng chưa từng lưu bố cục; phân loại nhị phân theo `DeviceType` (`ACTUATOR_SWITCH` vs `SENSOR_CLIMATE`) vì Frontend (`resolveWidgetType` trong `store.ts`) sẽ phân loại chi tiết theo `template.driver` khi người dùng chủ động ghim/tùy biến.
3. `buildRecentEvents`: gọi Native SQL `UNION ALL` trong `DashboardConfigRepository.recentActivity(userId, systemIds, ZoneId.systemDefault().getId())` hợp nhất bảng `notifications` (`GATEWAY_OFFLINE`, `GATEWAY_ONLINE`, `RULE_TRIGGERED`) và bảng `action_logs` (`ACTION`, quy đổi `created_at` kiểu `TIMESTAMP` không múi giờ qua `AT TIME ZONE :logZone`), sau đó ánh xạ từng projection `Activity` sang `Map<String, Object>` với `time` chuẩn ISO-8601 UTC (`Instant.ofEpochMilli(...).toString()`).

```java
    // ====================================================================================================
    // HELPER 1: KIỂM TRA QUYỀN SỞ HỮU HỆ THỐNG CHỐNG IDOR (`validateSystemAccess`)
    // ====================================================================================================
    private void validateSystemAccess(UUID systemId, UUID userId) {
        // Chỉ cần kiểm tra quyền sở hữu khi client truyền `systemId` cụ thể; nếu `systemId == null` (chế độ Toàn cục `ALL`), mọi dữ liệu sau đó đều lọc theo `ownerId = userId`.
        if (systemId != null) {
            // Dùng `findByIdAndOwnerId(systemId, userId)` gộp cả kiểm tra tồn tại bản ghi lẫn quyền sở hữu:
            // nếu `systemId` không tồn tại hoặc thuộc chủ sở hữu khác đều trả chung `404 SYSTEM_NOT_FOUND`, ngăn kẻ tấn công dò xem UUID có tồn tại hay không.
            systemRepository
                    .findByIdAndOwnerId(systemId, userId) // Truy vấn bảng `systems` với điều kiện kép `id = :systemId AND owner_id = :userId`.
                    .orElseThrow(() -> new AppException(ErrorCode.SYSTEM_NOT_FOUND)); // Ném `AppException(ErrorCode.SYSTEM_NOT_FOUND)` (HTTP 404) ngay nếu `Optional` rỗng.
        }
    }

    // ====================================================================================================
    // HELPER 2: SINH TỐI ĐA 8 WIDGET MẶC ĐỊNH TRONG BỘ NHỚ (`generateDefaultWidgets`)
    // ====================================================================================================
    private List<DashboardWidgetDto> generateDefaultWidgets(UUID userId, UUID systemId) {
        List<UUID> spaceIds; // Khai báo danh sách ID các phòng cần lấy thiết bị để tạo widget mặc định.
        // Xác định danh sách `spaceIds` theo chế độ Một nhà (`systemId != null`) hay Toàn cục (`systemId == null`):
        if (systemId != null) {
            // Chế độ 1 nhà: lấy trực tiếp toàn bộ phòng của `systemId` rồi ánh xạ sang `List<UUID>`.
            spaceIds = spaceRepository.findBySystemId(systemId).stream()
                    .map(Space::getId) // Trích xuất `UUID` của từng phòng thuộc hệ thống đang xem.
                    .collect(Collectors.toList()); // Gom thành danh sách `spaceIds`.
        } else { // Nhánh Toàn cục khi chưa lưu cấu hình: lấy tất cả `System` của `userId` rồi truy vấn gộp danh sách `spaceIds` tương ứng.
            // Chế độ Toàn cục: lấy tất cả `System` thuộc sở hữu `userId` không phân trang (`Pageable.unpaged()`):
            List<System> userSystems =
                    systemRepository.findByOwnerId(userId, Pageable.unpaged()).getContent(); // Lấy danh sách đầy đủ các `System` của `userId`.
            List<UUID> sysIds = userSystems.stream().map(System::getId).collect(Collectors.toList()); // Trích xuất danh sách `UUID` của tất cả hệ thống thuộc user.
            // Nếu user chưa có hệ thống nào (`sysIds.isEmpty()`), trả `Collections.emptyList()` để tránh truy vấn `IN ()`; ngược lại gom phòng bằng `findBySystemIdIn`:
            spaceIds = sysIds.isEmpty()
                    ? Collections.emptyList() // Không chạy câu query `spaces` khi danh sách `sysIds` đang rỗng.
                    : spaceRepository.findBySystemIdIn(sysIds).stream() // Lấy toàn bộ phòng của mọi ngôi nhà thuộc user trong 1 truy vấn lô.
                            .map(Space::getId) // Trích xuất `UUID` của từng phòng.
                            .collect(Collectors.toList()); // Gom toàn bộ `UUID` của các phòng thuộc mọi ngôi nhà vào danh sách `spaceIds`.
        }

        // Nếu chưa có phòng nào thì chắc chắn không có thiết bị nào để sinh widget mặc định; thoát sớm bằng danh sách rỗng bất biến:
        if (spaceIds.isEmpty()) {
            return Collections.emptyList(); // Trả về `Collections.emptyList()` ngay, tiết kiệm 1 câu truy vấn xuống `DeviceRepository`.
        }

        List<Device> devices = deviceRepository.findBySpaceIdIn(spaceIds); // Lấy toàn bộ thiết bị thuộc tập phòng `spaceIds` để chọn lọc widget mặc định.
        List<DashboardWidgetDto> widgets = new ArrayList<>(); // Khởi tạo danh sách kết quả chứa tối đa 8 `DashboardWidgetDto`.
        int order = 0; // Bộ đếm vị trí sắp xếp (`orderIndex`) tăng dần từ `0` cho từng thẻ widget được thêm vào.

        // Duyệt tuần tự danh sách thiết bị và dừng ngay khi đã gom đủ 8 widget mặc định để giữ lưới Dashboard gọn gàng:
        for (Device dev : devices) {
            // Giới hạn cứng tối đa 8 thẻ widget mặc định ban đầu (`0..7`), tránh làm quá tải màn hình nếu nhà có hàng chục thiết bị:
            if (widgets.size() >= 8) {
                break; // Thoát khỏi vòng lặp ngay khi đã tạo đủ 8 widget mặc định.
            }

            String widgetType; // Khai báo loại widget hiển thị trên Frontend cho thiết bị `dev` hiện tại.
            // Backend phân loại nhị phân đơn giản theo `DeviceType` (`ACTUATOR` -> `ACTUATOR_SWITCH`, `SENSOR` -> `SENSOR_CLIMATE`);
            // khi user ghim hoặc lưu cấu hình từ Frontend, `resolveWidgetType` trong `store.ts` sẽ đọc `template.driver` để gán loại chi tiết hơn (`ACTUATOR_BUZZER`, `SENSOR_GAS`...).
            if (dev.getType() == DeviceType.ACTUATOR) {
                widgetType = "ACTUATOR_SWITCH"; // Toàn bộ thiết bị chấp hành mặc định ban đầu dùng giao diện công tắc bật/tắt (`ACTUATOR_SWITCH`).
            } else { // Toàn bộ thiết bị cảm biến (`DeviceType.SENSOR`) mặc định ban đầu sử dụng loại thẻ khí hậu `SENSOR_CLIMATE`.
                widgetType = "SENSOR_CLIMATE"; // Toàn bộ thiết bị cảm biến mặc định ban đầu dùng giao diện thẻ khí hậu (`SENSOR_CLIMATE`).
            }

            // Dựng `DashboardWidgetDto` mới và thêm vào danh sách `widgets`:
            widgets.add(DashboardWidgetDto.builder()
                    .id("widget-" + dev.getId()) // Sinh ID tiền tố `"widget-"` (khác với `"w-"` khi ghim chủ động ở Frontend `store.ts`) để nhận diện widget sinh tự động.
                    .widgetType(widgetType) // Gán loại widget đã phân loại ở bước trên (`ACTUATOR_SWITCH` hoặc `SENSOR_CLIMATE`).
                    .deviceId(dev.getId()) // Liên kết chặt widget với `UUID` của thiết bị `dev` để Frontend lấy dữ liệu telemetry và gửi lệnh điều khiển.
                    .title(dev.getName()) // Dùng tên hiển thị hiện tại của thiết bị làm tiêu đề mặc định cho thẻ widget trên Dashboard.
                    .orderIndex(order++) // Gán thứ tự hiển thị hiện tại (`0, 1, 2...`) rồi tăng biến `order` lên 1 cho widget kế tiếp.
                    .colSpan(1) // Mặc định mỗi thẻ widget chiếm 1 cột trên lưới Dashboard.
                    .settings(new HashMap<>()) // Khởi tạo `Map` rỗng `{}` cho thuộc tính `settings` để tương thích với cấu trúc JSONB trên Frontend.
                    .build()); // Hoàn tất dựng `DashboardWidgetDto` và thêm vào danh sách `widgets`.
        }

        return widgets; // Trả về danh sách từ 0 đến 8 widget mặc định cho `getDashboardConfig`.
    }

    // ====================================================================================================
    // HELPER 3: ÁNH XẠ KẾT QUẢ NATIVE SQL `UNION ALL` SANG DANH SÁCH SỰ KIỆN GẦN ĐÂY (`buildRecentEvents`)
    // ====================================================================================================
    private List<Map<String, Object>> buildRecentEvents(UUID userId, List<UUID> systemIds) {
        // Nếu người dùng chưa sở hữu bất kỳ hệ thống nào (`systemIds` rỗng), trả `List.of()` ngay lập tức để tránh lỗi cú pháp PostgreSQL `IN ()` trong Native SQL:
        if (systemIds.isEmpty()) return List.of();
        // Gọi truy vấn Native SQL `recentActivity` trong `DashboardConfigRepository`:
        // Câu SQL này dùng `UNION ALL` gộp tối đa 10 dòng mới nhất từ `notifications` (`GATEWAY_OFFLINE`, `GATEWAY_ONLINE`, `RULE_TRIGGERED`)
        // với tối đa 10 dòng mới nhất từ `action_logs` (`ACTION`, nối `devices -> spaces -> systems` để kiểm tra `sys.owner_id = :userId`),
        // sau đó sắp xếp giảm dần theo `event_time DESC, id DESC LIMIT 10` và quy đổi thành `timeMillis` (epoch milliseconds).
        return dashboardConfigRepository
                .recentActivity(userId, systemIds, ZoneId.systemDefault().getId()) // Truyền ID múi giờ JVM (`AT TIME ZONE :logZone`) để Postgres chuyển `action_logs.created_at` (kiểu `TIMESTAMP` không múi giờ) về cùng chuẩn `TIMESTAMPTZ` với `notifications`.
                .stream() // Mở Stream trên `List<DashboardConfigRepository.Activity>` (Spring Data interface-based projection) trả về từ Native SQL.
                .map(event -> Map.<String, Object>of( // Ánh xạ mỗi dòng projection `Activity` sang một `Map<String, Object>` bất biến khớp contract JSON `recentEvents` của Frontend:
                        "id", // Khóa 1: định danh duy nhất `UUID` của thông báo (`notifications.id`) hoặc bản ghi điều khiển (`action_logs.id`).
                        event.getId(), // Giá trị `UUID` lấy từ cột `id` trong kết quả `UNION ALL`.
                        "text", // Khóa 2: chuỗi mô tả sự kiện tiếng Việt đã được ghép sẵn bằng `concat(...)` và `CASE` ngay trong câu Native SQL.
                        event.getText(), // Nội dung hiển thị ví dụ `'Gateway mất kết nối · ...'`, `'Luật được kích hoạt · ...'`, hoặc `'<Tên thiết bị> · Bật thiết bị'`.
                        "kind", // Khóa 3: phân loại ngữ nghĩa sự kiện (`'GATEWAY_OFFLINE' | 'GATEWAY_ONLINE' | 'RULE_TRIGGERED' | 'ACTION'`).
                        event.getKind(), // Chuỗi `kind` để Frontend `RecentEventsPanel` chọn biểu tượng và nhãn phù hợp.
                        "status", // Khóa 4: mức độ hiển thị màu sắc trên UI (`"ERROR"` cho mất kết nối, `"ONLINE"` cho các sự kiện còn lại).
                        "GATEWAY_OFFLINE".equals(event.getKind()) ? "ERROR" : "ONLINE", // So sánh chuỗi an toàn với hằng số `"GATEWAY_OFFLINE"` đứng trước để tránh `NullPointerException` nếu `kind` bị null.
                        "time", // Khóa 5: chuỗi thời gian chuẩn ISO-8601 UTC (`yyyy-MM-ddTHH:mm:ss.SSSZ`) để Frontend format tương đối/tuyệt đối theo trình duyệt.
                        Instant.ofEpochMilli(event.getTimeMillis()).toString(), // Khôi phục `Instant` UTC từ `timeMillis` (kiểu `bigint` epoch ms) rồi gọi `.toString()` xuất chuẩn ISO-8601 UTC.
                        "receivedOnly", // Khóa 6: cờ boolean báo hiệu sự kiện `notifications` thiếu `occurred_at` nên phải fallback sang thời điểm server nhận `received_at`.
                        event.getReceivedOnly())) // Giá trị `boolean` từ biểu thức `n.occurred_at IS NULL AS received_only` (với `action_logs` luôn là `false`).
                .toList(); // Thu toàn bộ Stream các `Map<String, Object>` thành `List<Map<String, Object>>` bất biến và trả về cho `getOverviewStats`.
    }
}
