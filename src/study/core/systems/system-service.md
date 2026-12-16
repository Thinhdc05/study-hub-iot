# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `SystemServiceImpl.java`

`SystemServiceImpl` là tầng triển khai nghiệp vụ (`Service`) của phân hệ **System** (`B04`), kết nối giữa `SystemController` (tầng HTTP/JWT) với `SystemRepository`, `SpaceRepository`, `ControllerRepository`, `DeviceRepository`, bộ chuyển đổi `SystemMapper`, hai lớp tiện ích `RescuePinUtils` / `PageableUtils` và `ApplicationEventPublisher` (phát sự kiện `ControllerConfigChangedEvent` để đẩy cấu hình `rescuePin` mới xuống Gateway khi có thay đổi).

## 1. Package & Imports

```java
// Khai báo package của lớp `SystemServiceImpl`: đặt trong `modules.system.system.service.impl` nhằm tách biệt phần cài đặt nghiệp vụ (`impl`) khỏi interface `SystemService` và tách khỏi các module khác như `space` hay `device`.
package com.iot.platform.modules.system.system.service.impl;

// ============================================================================
// CỤM IMPORT 1: Các lớp chuẩn của Java (`java.math.*`, `java.util.*`) phục vụ tính toán tài chính chính xác, cấu trúc dữ liệu lô, định danh và so sánh an toàn
// Móc nối: BigDecimal cho đơn giá điện mặc định, HashMap/Map/List cho đếm Space theo lô tránh N+1, Set cho whitelist sort, UUID cho khóa chính đồng bộ với DB.
// ============================================================================
import java.math.BigDecimal; // Nhập kiểu số thập phân chính xác `BigDecimal` để lưu giá điện (`electricityPricePerKwh`); bắt buộc dùng thay cho `double`/`float` để loại bỏ sai số làm tròn nhị phân khi tính hóa đơn tiền điện.
import java.util.Collections; // Nhập lớp tiện ích `Collections` để gọi `Collections.emptyMap()` trả về `Map` rỗng bất biến khi danh sách `systemIds` rỗng, giúp tránh cấp phát bộ nhớ thừa và ngăn `NullPointerException`.
import java.util.HashMap; // Nhập `HashMap` để lưu ánh xạ `systemId (UUID) -> số lượng Space (Integer)` khi gom kết quả từ câu query `COUNT` theo lô, cho phép tra cứu theo khóa trong O(1).
import java.util.List; // Nhập `List` để chứa danh sách có thứ tự các `Space`, `Controller`, `Device`, danh sách `UUID` trên trang hiện tại hoặc mảng kết quả `Object[]` từ JPA query.
import java.util.Map; // Nhập interface `Map` làm kiểu trả về cho `fetchSpacesCountMap(systemIds)` nhằm giữ API nội bộ linh hoạt (có thể trả `Collections.emptyMap()` hoặc `HashMap`).
import java.util.Objects; // Nhập `Objects` để gọi `Objects.equals(trimmedPin, system.getRescuePin())` so sánh hai chuỗi an toàn ngay cả khi mã PIN cũ trong DB đang là `null` (dữ liệu legacy), tránh `NullPointerException`.
import java.util.Set; // Nhập `Set` để khai báo tập bất biến `ALLOWED_SYSTEM_SORT_FIELDS` làm danh sách trắng (`whitelist`) các trường được phép sắp xếp trong `Pageable`.
import java.util.UUID; // Nhập `UUID` (128-bit) làm kiểu định danh khóa chính cho `id`, `ownerId`, `systemId` và `spaceId`, khớp hoàn toàn với kiểu `uuid` trong PostgreSQL và Entity.

// ============================================================================
// CỤM IMPORT 2: Các lớp của Spring Framework & Spring Data phục vụ IoC Bean, Transaction, Phân trang và Hệ thống Sự kiện nội bộ
// Móc nối: @Service đăng ký bean cho `SystemController`, @Transactional bảo vệ tính toàn vẹn ghi DB, `ApplicationEventPublisher` kích hoạt luồng đẩy cấu hình xuống ESP32 Gateway.
// ============================================================================
import org.springframework.context.ApplicationEventPublisher; // Nhập `ApplicationEventPublisher` của Spring Context để phát sự kiện `ControllerConfigChangedEvent` trong nội bộ ứng dụng ngay khi `rescuePin` thay đổi.
import org.springframework.data.domain.Page; // Nhập `Page` đại diện cho một trang dữ liệu trả về từ `SystemRepository`, đi kèm metadata phân trang (tổng số phần tử, tổng số trang, số trang hiện tại).
import org.springframework.data.domain.Pageable; // Nhập `Pageable` đóng gói tham số phân trang và sắp xếp (`page`, `size`, `sort`) được truyền từ `SystemController` xuống tầng `Repository`.
import org.springframework.stereotype.Service; // Nhập `@Service` để đánh dấu `SystemServiceImpl` là Bean tầng nghiệp vụ cho Spring Component Scan khởi tạo và quản lý vòng đời.
import org.springframework.transaction.annotation.Transactional; // Nhập `@Transactional` để kiểm soát ranh giới giao dịch CSDL: mặc định `readOnly = true` ở cấp class để tối ưu đọc và bật `readOnly = false` ở các hàm ghi/xóa.

// ============================================================================
// CỤM IMPORT 3: Các thành phần dùng chung (`com.iot.platform.common.*`) chuẩn hóa phân trang, ngoại lệ, enum trạng thái và hàm tiện ích bảo mật/sort
// Móc nối: Kết nối chặt với `GlobalExceptionHandler` (qua `AppException`/`ErrorCode`), `RescuePinUtils` (tạo/kiểm tra PIN 6 số) và `PageableUtils` (chặn sort ngoài whitelist).
// ============================================================================
import com.iot.platform.common.api.PageResponse; // Nhập lớp bọc `PageResponse` chuẩn của dự án để chuyển `Page<SystemResponse>` thành cấu trúc JSON thống nhất cho Frontend (`items`, `page`, `size`, `totalElements`, `totalPages`).
import com.iot.platform.common.enums.ClaimStatus; // Nhập enum `ClaimStatus` (chứa giá trị `ACTIVE`) để kiểm tra xem `Controller` đã kích hoạt hoạt động hay chưa khi đồng bộ PIN hoặc chặn xóa `System`.
import com.iot.platform.common.exception.AppException; // Nhập lớp ngoại lệ nghiệp vụ thống nhất `AppException`; khi ném ra sẽ được `GlobalExceptionHandler` bắt và ánh xạ sang HTTP status code tương ứng.
import com.iot.platform.common.exception.ErrorCode; // Nhập enum `ErrorCode` chứa các mã lỗi cụ thể (`SYSTEM_NAME_ALREADY_EXISTS`, `RESCUE_PIN_INVALID`, `SYSTEM_NOT_FOUND`, `FORBIDDEN`, `SYSTEM_HAS_CONTROLLERS`, `SPACE_HAS_DEVICES`).
import com.iot.platform.common.utils.PageableUtils; // Nhập tiện ích `PageableUtils` để gọi `validateSortProperties(...)` chặn sớm các tham số `sort` không hợp lệ trước khi chạy SQL.
import com.iot.platform.common.utils.RescuePinUtils; // Nhập tiện ích `RescuePinUtils` để sinh mã PIN ngẫu nhiên an toàn (`generateRandomPin`) và kiểm tra định dạng 6 chữ số không thuộc danh sách PIN yếu (`isValidAndStrong`).

// ============================================================================
// CỤM IMPORT 4: Các module lân cận (`device.controller`, `device.device`, `system.space`) phục vụ kiểm tra ràng buộc phần cứng và đồng bộ cấu hình
// Móc nối: Cấu trúc phân cấp `System` -> `Space` -> `Controller` & `Device`; do đó xóa hoặc đổi PIN của `System` phải truy vấn chéo qua các repository của `space` và `device`.
// ============================================================================
import com.iot.platform.modules.device.controller.Controller; // Nhập Entity `Controller` đại diện cho bộ điều khiển trung tâm (ESP32 Gateway) gắn vào một `Space` thuộc `System`.
import com.iot.platform.modules.device.controller.ControllerRepository; // Nhập `ControllerRepository` để truy vấn hàng loạt `Controller` theo danh sách `spaceId` (`findBySpaceIdIn`).
import com.iot.platform.modules.device.controller.event.ControllerConfigChangedEvent; // Nhập lớp sự kiện `ControllerConfigChangedEvent` mang `controllerId` để listener lắng nghe và đẩy cấu hình (gồm `rescuePin` mới) qua MQTT xuống phần cứng.
import com.iot.platform.modules.device.device.Device; // Nhập Entity `Device` đại diện cho từng thiết bị IoT (cảm biến/công tắc) đặt trong `Space`.
import com.iot.platform.modules.device.device.DeviceRepository; // Nhập `DeviceRepository` để kiểm tra xem các `Space` của `System` có còn thiết bị chưa xóa mềm (`deletedAt == null`) trước khi cho phép xóa `System`.
import com.iot.platform.modules.system.space.Space; // Nhập Entity `Space` đại diện cho không gian/phòng nằm trực thuộc một `System`.
import com.iot.platform.modules.system.space.SpaceRepository; // Nhập `SpaceRepository` để lấy danh sách `Space`, đếm `Space` cho 1 `System` hoặc đếm gộp nhiều `System` theo lô.

// ============================================================================
// CỤM IMPORT 5: Các thành phần nội bộ của module `system` gồm Entity, Mapper, Repository, DTO và Service Interface
// Móc nối: Tạo thành chuỗi hoàn chỉnh `SystemController` -> `SystemService` -> `SystemServiceImpl` -> `SystemMapper` / `SystemRepository` -> `System`.
// ============================================================================
import com.iot.platform.modules.system.system.System; // Nhập Entity `System` ánh xạ tới bảng `systems` trong PostgreSQL, lưu tên nhà, chủ sở hữu, đơn giá điện và `rescuePin`.
import com.iot.platform.modules.system.system.SystemMapper; // Nhập interface MapStruct `SystemMapper` chuyển đổi dữ liệu qua lại giữa Entity `System` và các DTO (`CreateSystemRequest`, `UpdateSystemRequest`, `SystemResponse`).
import com.iot.platform.modules.system.system.SystemRepository; // Nhập `SystemRepository` thao tác CRUD và các truy vấn kiểm tra trùng tên không phân biệt hoa/thường trên bảng `systems`.
import com.iot.platform.modules.system.system.dto.CreateSystemRequest; // Nhập DTO nhận payload đầu vào khi client gọi API tạo mới một `System`.
import com.iot.platform.modules.system.system.dto.SystemResponse; // Nhập DTO chuẩn hóa dữ liệu `System` trả về cho client, bổ sung trường tổng hợp `spacesCount`.
import com.iot.platform.modules.system.system.dto.UpdateSystemRequest; // Nhập DTO nhận payload đầu vào khi client gọi API cập nhật thông tin hoặc `rescuePin` của `System`.
import com.iot.platform.modules.system.system.service.SystemService; // Nhập interface `SystemService` định nghĩa hợp đồng nghiệp vụ mà `SystemServiceImpl` cam kết thực thi.

// ============================================================================
// CỤM IMPORT 6: Lombok giảm mã mẫu (`boilerplate`) cho Constructor Injection và SLF4J Logger lúc biên dịch
// ============================================================================
import lombok.RequiredArgsConstructor; // Nhập `@RequiredArgsConstructor` để Lombok tự động sinh constructor nhận toàn bộ các trường `private final` phục vụ Constructor Injection của Spring.
import lombok.extern.slf4j.Slf4j; // Nhập `@Slf4j` để Lombok tự động tạo hằng `log` chuẩn SLF4J gắn với lớp `SystemServiceImpl`.
```

## 2. Khai báo lớp, Whitelist sắp xếp & Các Dependency phụ thuộc

```java
// ============================================================================
// CỤM ANNOTATION CẤP CLASS & KHAI BÁO LỚP `SystemServiceImpl`
// Đóng vai trò trung tâm điều phối nghiệp vụ quản lý Hệ thống/Ngôi nhà (`System`).
// ============================================================================
@Slf4j // Tự động sinh `private static final Logger log = LoggerFactory.getLogger(SystemServiceImpl.class);` lúc biên dịch để gọi `log.info(...)`, `log.debug(...)`, `log.warn(...)` mà không cần khai báo thủ công.
@Service // Đăng ký `SystemServiceImpl` làm một Spring Service Bean trong ApplicationContext để `SystemController` có thể inject qua interface `SystemService`.
@RequiredArgsConstructor // Tự động sinh constructor nhận đủ 6 tham số tương ứng với 6 trường `private final` bên dưới; giúp Spring tiêm dependency bất biến và thuận tiện cho unit test với Mockito.
@Transactional(readOnly = true) // Đặt chế độ transaction mặc định toàn lớp là `readOnly = true` (chỉ đọc) để Hibernate/DB tối ưu hiệu năng cho `getSystems` và `getById`; các hàm ghi (`create`, `update`, `delete`) sẽ ghi đè bằng `@Transactional`.
public class SystemServiceImpl implements SystemService { // Khai báo lớp công khai `SystemServiceImpl` triển khai đầy đủ các phương thức của hợp đồng `SystemService`.

    // Khai báo tập hằng số bất biến `ALLOWED_SYSTEM_SORT_FIELDS` làm danh sách trắng (`whitelist`) các tên thuộc tính Entity được phép dùng để sắp xếp (`createdAt`, `name`).
    // Dùng `Set.of(...)` để khóa cứng cấu trúc bất biến; kết hợp với `PageableUtils.validateSortProperties` nhằm chặn người dùng truyền tên cột nội bộ hoặc không tồn tại gây lỗi truy vấn.
    private static final Set<String> ALLOWED_SYSTEM_SORT_FIELDS = Set.of("createdAt", "name");

    // ------------------------------------------------------------------------
    // CỤM KHAI BÁO DEPENDENCY (`private final`): Được gán một lần duy nhất qua constructor do `@RequiredArgsConstructor` sinh ra, đảm bảo thread-safe và bất biến.
    // ------------------------------------------------------------------------
    private final SystemRepository systemRepository; // Kho dữ liệu thao tác với bảng `systems` (kiểm tra trùng tên, phân trang theo `ownerId`, tìm theo `id`, lưu và xóa vật lý).
    private final SpaceRepository spaceRepository; // Kho dữ liệu của module `space` dùng để đếm số lượng phòng (`countBySystemId`, `countSpacesBySystemIds`) và lấy danh sách phòng (`findBySystemId`) khi đổi PIN hoặc xóa nhà.
    private final ControllerRepository controllerRepository; // Kho dữ liệu của module `device.controller` dùng để tìm tất cả Gateway theo `spaceIds` (`findBySpaceIdIn`) nhằm kiểm tra ràng buộc xóa hoặc phát event đẩy cấu hình.
    private final DeviceRepository deviceRepository; // Kho dữ liệu của module `device.device` dùng để kiểm tra xem còn thiết bị chưa xóa mềm (`deletedAt == null`) trong các phòng thuộc nhà trước khi cho phép xóa nhà.
    private final SystemMapper systemMapper; // Bộ chuyển đổi MapStruct ánh xạ dữ liệu giữa DTO và Entity `System`, giúp tách biệt cấu trúc API với mô hình CSDL và bảo vệ các trường nhạy cảm không bị bind bừa bãi.
    private final ApplicationEventPublisher eventPublisher; // Thành phần phát sự kiện của Spring dùng để phát `ControllerConfigChangedEvent` khi mã `rescuePin` thay đổi nhằm đồng bộ cấu hình xuống các Gateway đang hoạt động.
```

## 3. Tạo mới, Danh sách phân trang & Xem chi tiết (`create`, `getSystems`, `getById`)

```java
    // ========================================================================
    // CỤM HÀM TẠO MỚI & TRUY VẤN (`create`, `getSystems`, `getById`)
    // `create` dùng `@Transactional` riêng để ghi xuống DB; `getSystems` và `getById` kế thừa `@Transactional(readOnly = true)` từ cấp class.
    // ========================================================================

    @Override // Đánh dấu ghi đè phương thức `create` từ interface `SystemService` để trình biên dịch kiểm tra chặt chẽ chữ ký hàm.
    @Transactional // Ghi đè chế độ `readOnly = true` của class bằng transaction đọc-ghi để toàn bộ kiểm tra trùng tên, sinh PIN và lưu `System` diễn ra nguyên tử.
    public SystemResponse create(UUID ownerId, CreateSystemRequest request) { // Khai báo hàm tạo mới một `System`, nhận `ownerId` đã xác thực từ JWT và payload `CreateSystemRequest`, trả về `SystemResponse`.
        log.info("Creating system for owner {}", ownerId); // Ghi nhật ký mức `info` đánh dấu thời điểm bắt đầu luồng tạo `System` cho chủ sở hữu `ownerId`.
        String trimmedName = request.getName().trim(); // Lấy tên nhà từ `request` (đã qua `@NotBlank` ở tầng Controller) và gọi `.trim()` để loại bỏ khoảng trắng thừa hai đầu trước khi kiểm tra trùng và lưu DB.
        // Kiểm tra trong phạm vi cùng một chủ sở hữu (`ownerId`) đã tồn tại hệ thống nào trùng tên `trimmedName` (không phân biệt hoa/thường) hay chưa:
        if (systemRepository.existsByOwnerIdAndNameIgnoreCase(ownerId, trimmedName)) {
            // Nếu chủ sở hữu đã có một ngôi nhà trùng tên, ném ngoại lệ `AppException(ErrorCode.SYSTEM_NAME_ALREADY_EXISTS)` (HTTP 409) để ngăn tạo bản ghi trùng lặp.
            throw new AppException(ErrorCode.SYSTEM_NAME_ALREADY_EXISTS);
        }
        System system = systemMapper.toEntity(request); // Chuyển đổi `CreateSystemRequest` thành Entity `System` mới thông qua `SystemMapper` (các trường nhạy cảm như `id`, `ownerId`, `rescuePin` đã được ignore trong mapper).
        system.setName(trimmedName); // Gán lại tên đã cắt khoảng trắng `.trim()` vào `system` để đảm bảo dữ liệu lưu xuống CSDL sạch đẹp và đồng nhất với bước kiểm tra trùng.
        system.setOwnerId(ownerId); // Gán trực tiếp `ownerId` lấy từ ngữ cảnh xác thực (JWT) vào `system`, tuyệt đối không nhận `ownerId` từ payload client để chống giả mạo chủ sở hữu.
        // Kiểm tra xem người dùng có bỏ trống trường đơn giá điện (`electricityPricePerKwh`) khi tạo mới hay không:
        if (system.getElectricityPricePerKwh() == null) {
            // Nếu `electricityPricePerKwh` đang là `null`, tự động áp dụng mức giá điện mặc định `2500` VNĐ/kWh bằng `BigDecimal.valueOf(2500)` để tránh lỗi null khi tính tiền điện.
            system.setElectricityPricePerKwh(BigDecimal.valueOf(2500));
        }
        system.setRescuePin(resolveRescuePinOnCreate(request.getRescuePin())); // Gọi helper `resolveRescuePinOnCreate(...)` để tự sinh mã PIN 6 số ngẫu nhiên nếu bỏ trống, hoặc xác thực định dạng + độ mạnh nếu người dùng tự nhập.
        System savedSystem = systemRepository.save(system); // Lưu Entity `system` xuống bảng `systems` và nhận về `savedSystem` đã được PostgreSQL/JPA điền `id`, `createdAt`, `updatedAt`.

        SystemResponse response = systemMapper.toResponse(savedSystem); // Chuyển `savedSystem` sang DTO `SystemResponse` để trả cho client (bao gồm cả `rescuePin` vừa sinh/gán).
        response.setSpacesCount(0); // Vì hệ thống mới tạo chắc chắn chưa có phòng (`Space`) nào bên trong nên gán thẳng `0`, tiết kiệm 1 câu truy vấn `COUNT` xuống CSDL.
        return response; // Trả DTO `SystemResponse` hoàn chỉnh về cho `SystemController` (HTTP 201 Created).
    }

    @Override // Đánh dấu ghi đè phương thức `getSystems` từ interface `SystemService`; hàm kế thừa `@Transactional(readOnly = true)` từ class để tối ưu hiệu năng đọc.
    public PageResponse<SystemResponse> getSystems(UUID ownerId, Pageable pageable, String q) { // Khai báo hàm lấy danh sách `System` phân trang của `ownerId`, hỗ trợ sắp xếp qua `pageable` và tìm kiếm từ khóa `q`.
        PageableUtils.validateSortProperties(pageable, ALLOWED_SYSTEM_SORT_FIELDS); // Kiểm tra toàn bộ trường sắp xếp trong `pageable` có nằm trong `ALLOWED_SYSTEM_SORT_FIELDS` (`createdAt`, `name`) hay không; nếu sai sẽ ném `400 INVALID_SORT_PROPERTY`.

        log.debug("Fetching systems for owner {}, pageable={}, q={}", ownerId, pageable, q); // Ghi nhật ký mức `debug` chứa `ownerId`, `pageable` và từ khóa tìm kiếm `q` để phục vụ điều tra khi cần.

        Page<System> systemPage; // Khai báo biến `systemPage` kiểu `Page<System>` để giữ kết quả phân trang từ hai nhánh truy vấn (có lọc theo tên hoặc lấy toàn bộ).
        // Rẽ nhánh truy vấn dựa vào việc client có gửi từ khóa tìm kiếm `q` thực sự có nội dung (khác `null` và khác chuỗi trắng) hay không:
        if (q != null && !q.trim().isEmpty()) {
            // Khi có từ khóa `q`, cắt khoảng trắng hai đầu bằng `q.trim()` và truy vấn các `System` thuộc `ownerId` có tên chứa chuỗi đó (không phân biệt hoa/thường) theo trang `pageable`.
            systemPage = systemRepository.findByOwnerIdAndNameContainingIgnoreCase(ownerId, q.trim(), pageable);
        } else {
            // Khi không truyền `q` hoặc `q` chỉ gồm khoảng trắng, lấy toàn bộ `System` của `ownerId` theo cấu hình phân trang và sắp xếp trong `pageable`.
            systemPage = systemRepository.findByOwnerId(ownerId, pageable);
        }

        // Tối ưu bài toán N+1 query (Optimize N+1: batch count spaces for all systems in the current page):
        // Thay vì lặp qua từng `System` và chạy 1 câu `COUNT` riêng (gây ra 1 + N truy vấn SQL), ta trích xuất danh sách `UUID` của các `System` trên trang hiện tại bằng Stream rồi đếm gộp một lần.
        List<UUID> systemIds =
                systemPage.getContent().stream().map(System::getId).toList(); // Lấy danh sách `System` của trang hiện tại (`getContent()`), ánh xạ từng phần tử qua `System::getId` và thu về `List<UUID>` bất biến.
        Map<UUID, Integer> spacesCountMap = fetchSpacesCountMap(systemIds); // Gọi helper `fetchSpacesCountMap(systemIds)` để chạy 1 truy vấn `GROUP BY` duy nhất trên bảng `spaces` và nhận lại bảng tra cứu `systemId -> spacesCount`.

        // Biến đổi từng `System` (`sys`) trong `Page<System>` sang `Page<SystemResponse>` thông qua `systemPage.map(...)` để giữ nguyên toàn bộ metadata phân trang:
        Page<SystemResponse> responsePage = systemPage.map(sys -> {
            SystemResponse res = systemMapper.toResponse(sys); // Chuyển đổi các thuộc tính cơ bản của Entity `sys` sang DTO `SystemResponse` bằng `SystemMapper`.
            res.setSpacesCount(spacesCountMap.getOrDefault(sys.getId(), 0)); // Tra cứu số lượng `Space` theo `sys.getId()` trong `spacesCountMap` với độ phức tạp O(1); dùng `0` nếu `System` này chưa có phòng nào.
            return res; // Trả về phần tử `SystemResponse` đã được gắn đầy đủ `spacesCount` cho lambda của `Page.map(...)`.
        });

        return PageResponse.from(responsePage); // Chuyển `Page<SystemResponse>` của Spring Data thành `PageResponse<SystemResponse>` chuẩn của dự án và trả về cho `SystemController`.
    }

    @Override // Đánh dấu ghi đè phương thức `getById` từ interface `SystemService`; kế thừa `@Transactional(readOnly = true)` từ class.
    public SystemResponse getById(UUID id, UUID ownerId) { // Khai báo hàm lấy thông tin chi tiết một `System` theo `id` và kiểm tra quyền sở hữu đối với `ownerId`.
        log.debug("Fetching system {} for owner {}", id, ownerId); // Ghi nhật ký mức `debug` khi bắt đầu truy vấn chi tiết hệ thống `id` của người dùng `ownerId`.
        System system = findSystemById(id); // Gọi helper `findSystemById(id)` để tìm bản ghi `System`; nếu không tồn tại trong DB sẽ ném `404 SYSTEM_NOT_FOUND`.
        verifyOwnership(system, ownerId); // Gọi helper `verifyOwnership(system, ownerId)` để xác nhận `ownerId` chính là chủ sở hữu `system`; nếu sai người dùng sẽ ném `403 FORBIDDEN`.

        int spacesCount = spaceRepository.countBySystemId(id); // Đếm trực tiếp tổng số `Space` hiện có (chưa xóa mềm) thuộc hệ thống `id` qua `SpaceRepository`.
        SystemResponse response = systemMapper.toResponse(system); // Chuyển đổi Entity `system` sang DTO `SystemResponse` thông qua `SystemMapper`.
        response.setSpacesCount(spacesCount); // Gán số lượng phòng `spacesCount` vừa đếm vào DTO phản hồi để giao diện hiển thị tổng quan ngôi nhà.
        return response; // Trả đối tượng `SystemResponse` chi tiết về cho `SystemController`.
    }
```

## 4. Cập nhật Hệ thống & Xử lý/Đồng bộ Mã PIN cứu hộ (`update`, `resolveRescuePinOnCreate`, `publishConfigPushForSystemControllers`)

```java
    // ========================================================================
    // CỤM CẬP NHẬT `System` & ĐỒNG BỘ MÃ PIN CỨU HỘ (`#76` / `E05`)
    // Khi `rescuePin` thay đổi ở cấp System, hệ thống phát `ControllerConfigChangedEvent` để listener đẩy cấu hình mới xuống toàn bộ Gateway đang hoạt động trong nhà.
    // ========================================================================

    @Override // Đánh dấu ghi đè phương thức `update` từ interface `SystemService`.
    @Transactional // Bật transaction đọc-ghi (`readOnly = false`) vì hàm cập nhật bản ghi `System` xuống DB và phát sự kiện đồng bộ cấu hình khi `rescuePin` đổi.
    public SystemResponse update(UUID id, UUID ownerId, UpdateSystemRequest request) { // Khai báo hàm cập nhật `System` theo `id`, xác thực `ownerId` và áp dụng các thay đổi từ `UpdateSystemRequest`.
        log.info("Updating system {} for owner {}", id, ownerId); // Ghi nhật ký mức `info` đánh dấu bắt đầu luồng cập nhật hệ thống `id` cho chủ sở hữu `ownerId`.
        System system = findSystemById(id); // Tra cứu `System` theo `id` thông qua helper `findSystemById`; ném `404 SYSTEM_NOT_FOUND` nếu không tồn tại.
        verifyOwnership(system, ownerId); // Xác thực quyền sở hữu giữa `system` và `ownerId` qua helper `verifyOwnership`; ném `403 FORBIDDEN` nếu không khớp chủ sở hữu.

        // Chuẩn hóa tên mới (nếu client có gửi `name` lên) bằng `.trim()`, ngược lại giữ `null` để bỏ qua bước đổi tên:
        String trimmedName = request.getName() != null ? request.getName().trim() : null;
        // Chỉ cần kiểm tra trùng tên với các hệ thống khác khi `trimmedName` khác `null` và thực sự khác tên hiện tại (so sánh không phân biệt hoa/thường):
        if (trimmedName != null && !trimmedName.equalsIgnoreCase(system.getName())) {
            // Truy vấn kiểm tra xem `ownerId` đã sở hữu `System` nào khác (loại trừ chính `id` hiện tại bằng `...IdNot(..., id)`) có cùng tên `trimmedName` chưa:
            if (systemRepository.existsByOwnerIdAndNameIgnoreCaseAndIdNot(ownerId, trimmedName, id)) {
                // Nếu đã có ngôi nhà khác của cùng chủ sở hữu trùng tên này thì ném `AppException(ErrorCode.SYSTEM_NAME_ALREADY_EXISTS)` (HTTP 409).
                throw new AppException(ErrorCode.SYSTEM_NAME_ALREADY_EXISTS);
            }
        }

        // Khởi tạo cờ `rescuePinChanged = false` để theo dõi xem mã PIN cứu hộ có thực sự thay đổi so với giá trị cũ trong DB hay không:
        boolean rescuePinChanged = false;
        String requestedPin = request.getRescuePin(); // Lấy giá trị `rescuePin` do client gửi lên trong `UpdateSystemRequest` (có thể `null` hoặc rỗng nếu giữ nguyên PIN cũ).
        // Chỉ xử lý đổi PIN khi `requestedPin` khác `null` và sau khi `.trim()` không rỗng (gửi `null` hoặc chuỗi trắng đồng nghĩa giữ nguyên PIN hiện tại):
        if (requestedPin != null && !requestedPin.trim().isEmpty()) {
            String trimmedPin = requestedPin.trim(); // Loại bỏ khoảng trắng dư ở đầu/cuối mã PIN trước khi kiểm tra hợp lệ và so sánh.
            // Xác thực mã PIN mới phải gồm đúng 6 chữ số và không nằm trong danh sách 14 mã PIN yếu của `RescuePinUtils.isValidAndStrong(...)`:
            if (!RescuePinUtils.isValidAndStrong(trimmedPin)) {
                // Nếu mã PIN mới sai định dạng hoặc quá yếu (ví dụ `"123456"`), ném `AppException(ErrorCode.RESCUE_PIN_INVALID)` (HTTP 400) để từ chối cập nhật.
                throw new AppException(ErrorCode.RESCUE_PIN_INVALID);
            }
            // Dùng `Objects.equals(...)` (chống `NullPointerException` nếu `system.getRescuePin()` từng là `null`) để kiểm tra PIN mới có khác PIN cũ không:
            if (!Objects.equals(trimmedPin, system.getRescuePin())) {
                system.setRescuePin(trimmedPin); // Ghi nhận mã PIN mới hợp lệ vào Entity `system` trước khi lưu xuống DB.
                rescuePinChanged = true; // Bật cờ `rescuePinChanged = true` để sau khi lưu thành công sẽ kích hoạt đẩy cấu hình mới xuống toàn bộ Gateway trong nhà.
            }
        }

        systemMapper.updateEntityFromDto(request, system); // Cập nhật các trường được phép từ `request` vào Entity `system`; các trường `null` được bỏ qua nhờ `IGNORE` và `rescuePin` đã bị ignore trong mapper để không bị ghi đè ngoài ý muốn.
        // Nếu người dùng có gửi tên mới (`trimmedName != null`), gán đè lại tên đã `.trim()` sau bước mapper:
        if (trimmedName != null) {
            system.setName(trimmedName); // Bảo đảm tên cuối cùng lưu xuống DB luôn là `trimmedName` không chứa khoảng trắng thừa ở hai đầu.
        }
        System updated = systemRepository.save(system); // Lưu toàn bộ thay đổi của Entity `system` xuống bảng `systems` và nhận lại bản ghi `updated`.

        // Nếu mã `rescuePin` đã thay đổi ở bước trên (`rescuePinChanged == true`), đồng bộ cấu hình mới xuống phần cứng:
        if (rescuePinChanged) {
            publishConfigPushForSystemControllers(id); // Gọi helper `publishConfigPushForSystemControllers(id)` để phát sự kiện `ControllerConfigChangedEvent` cho các Controller đang hoạt động thuộc hệ thống `id`.
        }

        int spacesCount = spaceRepository.countBySystemId(id); // Đếm số lượng `Space` hiện có của hệ thống `id` để điền đầy đủ thông tin vào DTO phản hồi.
        SystemResponse response = systemMapper.toResponse(updated); // Chuyển đổi Entity `updated` sang DTO `SystemResponse` thông qua `SystemMapper`.
        response.setSpacesCount(spacesCount); // Gán giá trị `spacesCount` vừa đếm được vào trường tổng hợp của `response`.
        return response; // Trả về DTO `SystemResponse` đã cập nhật cho `SystemController`.
    }

    // Hàm helper nội bộ được gọi trong `create(...)` để quyết định mã `rescuePin` khi tạo mới một `System`:
    private String resolveRescuePinOnCreate(String requestedPin) {
        // Nếu client bỏ trống `rescuePin` (`null` hoặc chỉ gồm khoảng trắng), tự động sinh mã PIN 6 chữ số ngẫu nhiên an toàn:
        if (requestedPin == null || requestedPin.trim().isEmpty()) {
            return RescuePinUtils.generateRandomPin(); // Gọi `RescuePinUtils.generateRandomPin()` dùng `SecureRandom` sinh mã 6 chữ số không thuộc danh sách PIN yếu.
        }
        String trimmed = requestedPin.trim(); // Nếu người dùng tự nhập mã PIN khi tạo nhà, cắt khoảng trắng thừa ở hai đầu chuỗi.
        // Kiểm tra mã PIN người dùng tự nhập có đúng 6 chữ số và không nằm trong tập PIN yếu hay không:
        if (!RescuePinUtils.isValidAndStrong(trimmed)) {
            throw new AppException(ErrorCode.RESCUE_PIN_INVALID); // Từ chối tạo nhà bằng ngoại lệ `400 RESCUE_PIN_INVALID` nếu mã PIN không đạt tiêu chuẩn an toàn.
        }
        return trimmed; // Trả về mã PIN hợp lệ đã `.trim()` để gán vào Entity `System`.
    }

    // Hàm helper nội bộ được gọi trong `update(...)` khi `rescuePinChanged == true` nhằm đẩy cấu hình mới xuống tất cả Gateway đang hoạt động trong `System`:
    private void publishConfigPushForSystemControllers(UUID systemId) {
        List<Space> spaces = spaceRepository.findBySystemId(systemId); // Lấy toàn bộ các `Space` còn hiệu lực (chưa xóa mềm) thuộc `systemId` để tìm các Controller gắn bên trong.
        // Nếu ngôi nhà này chưa có `Space` nào (`spaces == null` hoặc rỗng) thì chắc chắn không có Controller nào để đẩy cấu hình:
        if (spaces == null || spaces.isEmpty()) {
            return; // Thoát hàm sớm (`early return`) để không chạy truy vấn `findBySpaceIdIn` với danh sách rỗng.
        }
        List<UUID> spaceIds = spaces.stream().map(Space::getId).toList(); // Trích xuất danh sách `UUID` của các `Space` tìm được làm tham số lọc cho truy vấn Controller.
        List<Controller> controllers = controllerRepository.findBySpaceIdIn(spaceIds); // Truy vấn gộp toàn bộ `Controller` gắn trong các `Space` của nhà bằng một câu `WHERE space_id IN (...)`.
        // Nếu các phòng trong nhà chưa gắn bất kỳ `Controller` nào thì thoát hàm sớm:
        if (controllers == null || controllers.isEmpty()) {
            return; // Không phát sự kiện nào khi danh sách `controllers` null hoặc rỗng.
        }
        // Duyệt từng `Controller` tìm thấy để lọc đúng các bộ điều khiển đã kích hoạt và phát sự kiện đồng bộ cấu hình:
        for (Controller controller : controllers) {
            // Xác định Controller đang hoạt động thật sự nếu đã được claim (`isClaimed == true`) HOẶC có trạng thái `ClaimStatus.ACTIVE`:
            boolean isActive = Boolean.TRUE.equals(controller.getIsClaimed())
                    || ClaimStatus.ACTIVE.equals(controller.getClaimStatus()); // Kiểm tra cả hai cờ trạng thái để đồng bộ giữa dữ liệu cũ (`isClaimed`) và mô hình mới (`claimStatus`).
            // Chỉ phát sự kiện nếu Controller đang ở trạng thái hoạt động và có khóa chính `id` hợp lệ:
            if (isActive && controller.getId() != null) {
                eventPublisher.publishEvent(new ControllerConfigChangedEvent(controller.getId())); // Phát `ControllerConfigChangedEvent(controllerId)` lên Spring Event Bus để listener xử lý đẩy cấu hình (chứa `rescuePin` mới) qua MQTT xuống Gateway.
            }
        }
    }
```

## 5. Xóa Hệ thống & Kiểm tra Ràng buộc Phần cứng (`delete`)

```java
    // ========================================================================
    // CỤM HÀM XÓA `System` (`delete`)
    // Bảo vệ an toàn phần cứng trước khi xóa vật lý `System` (vì CSDL có `ON DELETE CASCADE` từ `systems` xuống `spaces`).
    // ========================================================================

    @Override // Đánh dấu ghi đè phương thức `delete` từ interface `SystemService`.
    @Transactional // Bật transaction đọc-ghi (`readOnly = false`) để các bước kiểm tra ràng buộc và xóa bản ghi `System` nằm trong cùng một giao dịch.
    public void delete(UUID id, UUID ownerId) { // Khai báo hàm xóa `System` theo `id` sau khi xác thực quyền sở hữu `ownerId` và đảm bảo không còn phần cứng hoạt động.
        log.info("Deleting system {} for owner {}", id, ownerId); // Ghi nhật ký mức `info` ghi nhận yêu cầu xóa hệ thống `id` của chủ sở hữu `ownerId`.
        System system = findSystemById(id); // Tìm Entity `System` theo `id` thông qua helper `findSystemById`; ném `404 SYSTEM_NOT_FOUND` nếu không tồn tại.
        verifyOwnership(system, ownerId); // Kiểm tra `ownerId` có đúng là chủ sở hữu của `system` hay không qua helper `verifyOwnership`; ném `403 FORBIDDEN` nếu sai chủ.

        // Lấy danh sách tất cả `Space` hiện có (chưa xóa mềm) thuộc `System` để kiểm tra ràng buộc phần cứng trước khi xóa:
        List<Space> spaces = spaceRepository.findBySystemId(id);
        // Nếu ngôi nhà vẫn còn ít nhất một `Space`, phải kiểm tra kỹ xem trong các phòng đó có còn Controller hoặc Device đang hoạt động không:
        if (!spaces.isEmpty()) {
            List<UUID> spaceIds = spaces.stream().map(Space::getId).toList(); // Gom toàn bộ `UUID` của các phòng thuộc nhà thành một danh sách để truy vấn theo lô.
            List<Controller> controllers = controllerRepository.findBySpaceIdIn(spaceIds); // Truy vấn một lần toàn bộ `Controller` đang liên kết với danh sách `spaceIds` này.
            // Kiểm tra xem có ít nhất một `Controller` đang được claim (`isClaimed == true`) hoặc đang ở trạng thái `ClaimStatus.ACTIVE` hay không:
            boolean hasControllers = controllers.stream()
                    .anyMatch(c -> Boolean.TRUE.equals(c.getIsClaimed()) // Nhánh kiểm tra cờ boolean `isClaimed` an toàn chống `NullPointerException` bằng `Boolean.TRUE.equals(...)`.
                            || com.iot.platform.common.enums.ClaimStatus.ACTIVE.equals(c.getClaimStatus())); // Nhánh kiểm tra enum `claimStatus == ACTIVE` đồng bộ với điều kiện ở `SpaceServiceImpl.delete`.
            // Nếu vẫn còn Controller đang hoạt động gắn trong bất kỳ phòng nào của nhà:
            if (hasControllers) {
                log.warn("Cannot delete system {} because active controllers are attached to its spaces", id); // Ghi log mức `warn` để ghi nhận lý do từ chối xóa hệ thống do còn Gateway hoạt động.
                throw new AppException(ErrorCode.SYSTEM_HAS_CONTROLLERS); // Ném ngoại lệ `409 SYSTEM_HAS_CONTROLLERS` buộc người dùng unclaim/gỡ Gateway trước khi xóa nhà.
            }

            List<Device> devices = deviceRepository.findBySpaceIdIn(spaceIds); // Truy vấn một lần toàn bộ `Device` nằm trong các `spaceIds` của ngôi nhà này.
            // Kiểm tra xem có bất kỳ thiết bị nào chưa bị xóa mềm (`d.getDeletedAt() == null`) còn tồn tại trong các phòng hay không:
            boolean hasDevices = devices.stream().anyMatch(d -> d.getDeletedAt() == null);
            // Nếu vẫn còn thiết bị đang hiệu lực (chưa xóa mềm) trong nhà:
            if (hasDevices) {
                log.warn("Cannot delete system {} because active devices exist in its spaces", id); // Ghi log mức `warn` báo lý do từ chối xóa hệ thống vì còn thiết bị gắn trong các phòng.
                throw new AppException(ErrorCode.SPACE_HAS_DEVICES); // Ném ngoại lệ `409 SPACE_HAS_DEVICES` để ngăn xóa nhà làm mất ngữ cảnh/mồ côi các thiết bị đang hoạt động.
            }
        }

        systemRepository.delete(system); // Sau khi đã qua toàn bộ chốt kiểm tra quyền sở hữu và phần cứng, thực hiện xóa vật lý `system` khỏi bảng `systems`.
    }
```

## 6. Các hàm Helper dùng chung (`findSystemById`, `verifyOwnership`, `fetchSpacesCountMap`)

```java
    // ========================================================================
    // CỤM HÀM HELPER DÙNG CHUNG (`private`)
    // Tách nhỏ logic tra cứu, kiểm tra quyền sở hữu và đếm `Space` theo lô nhằm loại bỏ code trùng lặp giữa các phương thức public.
    // ========================================================================

    // Hàm helper dùng chung cho `getById`, `update` và `delete` để tìm `System` theo `id` và chuẩn hóa lỗi 404 khi không tìm thấy:
    private System findSystemById(UUID id) {
        // Gọi `systemRepository.findById(id)` trả về `Optional<System>`; nếu không có bản ghi khớp thì ném `AppException(ErrorCode.SYSTEM_NOT_FOUND)` (HTTP 404).
        return systemRepository.findById(id).orElseThrow(() -> new AppException(ErrorCode.SYSTEM_NOT_FOUND));
    }

    // Hàm helper dùng chung cho `getById`, `update` và `delete` để xác thực người gọi (`ownerId`) có phải chủ sở hữu của `system` hay không:
    private void verifyOwnership(System system, UUID ownerId) {
        // So sánh `system.getOwnerId()` với `ownerId` từ ngữ cảnh xác thực; nếu khác nhau thì chặn truy cập trái phép:
        if (!system.getOwnerId().equals(ownerId)) {
            throw new AppException(ErrorCode.FORBIDDEN); // Ném `AppException(ErrorCode.FORBIDDEN)` (HTTP 403) để ngăn người dùng xem, sửa hoặc xóa hệ thống của người khác.
        }
    }

    // Hàm helper dùng cho `getSystems` để đếm số lượng `Space` cho tất cả `System` trên trang hiện tại chỉ bằng 1 câu truy vấn `GROUP BY` (tránh N+1):
    private Map<UUID, Integer> fetchSpacesCountMap(List<UUID> systemIds) {
        // Kiểm tra đầu vào rỗng để tránh gửi câu truy vấn `WHERE system_id IN ()` vô nghĩa hoặc gây lỗi SQL xuống PostgreSQL:
        if (systemIds.isEmpty()) {
            return Collections.emptyMap(); // Trả về `Map` rỗng bất biến ngay lập tức (`early return`) nếu trang hiện tại không có `System` nào, tiết kiệm 1 round-trip xuống DB.
        }
        List<Object[]> rows = spaceRepository.countSpacesBySystemIds(systemIds); // Gọi repository chạy query JPQL `SELECT s.systemId, COUNT(s) ... GROUP BY s.systemId`, trả về danh sách mảng `[systemId, count]`.
        Map<UUID, Integer> map = new HashMap<>(); // Khởi tạo `HashMap` để ánh xạ `UUID (systemId) -> Integer (số lượng Space)` phục vụ tra cứu nhanh O(1) ở `getSystems`.
        // Duyệt qua từng dòng kết quả `[systemId, count]` trả về từ câu query gộp:
        for (Object[] row : rows) {
            UUID sysId = (UUID) row[0]; // Ép kiểu cột đầu tiên (`row[0]`) sang `UUID` đại diện cho mã hệ thống (`systemId`).
            Number count = (Number) row[1]; // Ép kiểu cột thứ hai (`row[1]`) sang `Number` (thay vì ép thẳng `Long`/`Integer`) để an toàn giữa các JPA provider khác nhau khi trả về kết quả `COUNT`.
            map.put(sysId, count != null ? count.intValue() : 0); // Đưa cặp `sysId -> count.intValue()` vào `map`, phòng thủ trả `0` nếu giá trị đếm bị `null`.
        }
        return map; // Trả về bảng tra cứu `Map<UUID, Integer>` hoàn chỉnh để `getSystems` điền `spacesCount` cho từng `SystemResponse`.
    }
}
```
