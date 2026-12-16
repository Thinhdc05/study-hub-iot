# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `SpaceServiceImpl.java`

`SpaceServiceImpl` là tầng triển khai nghiệp vụ (`Service`) của phân hệ **Space** (`B04`), kết nối giữa `SpaceController` với `SpaceRepository`, `SystemRepository` (để xác thực ngôi nhà cha & quyền sở hữu), `ControllerRepository` và `DeviceRepository` (đếm số lượng phần cứng theo lô, chặn xóa phòng khi còn phần cứng và gỡ liên kết `spaceId` khi xóa mềm), bộ chuyển đổi `SpaceMapper` cùng `ApplicationEventPublisher` (phát sự kiện `ControllerConfigChangedEvent` để đồng bộ tên phòng mới xuống Gateway).

## 1. Package & Imports

```java
// Khai báo package của lớp `SpaceServiceImpl`: nằm trong `modules.system.space.service.impl` nhằm tách phần cài đặt nghiệp vụ (`impl`) khỏi interface `SpaceService` và tách riêng khỏi phân hệ `system` cha.
package com.iot.platform.modules.system.space.service.impl;

// ============================================================================
// CỤM IMPORT 1: Các kiểu dữ liệu chuẩn của Java (`java.util.*`) phục vụ tập hợp dữ liệu lô, đếm gộp O(1), whitelist sắp xếp và định danh UUID
// Móc nối: `HashMap`/`Map` dùng cho `fetchControllersCountMap` và `fetchDevicesCountMap` giúp tránh N+1 query khi hiển thị danh sách phòng.
// ============================================================================
import java.util.Collections; // Nhập lớp tiện ích `Collections` để gọi `Collections.emptyMap()` trả về `Map` rỗng bất biến khi danh sách `spaceIds` rỗng, tránh tạo object thừa và tránh truy vấn SQL rỗng.
import java.util.HashMap; // Nhập `HashMap` để lưu bảng ánh xạ `spaceId (UUID) -> số lượng Controller/Device (Integer)`, phục vụ tra cứu nhanh O(1) khi ghép vào `SpaceResponse`.
import java.util.List; // Nhập `List` để chứa danh sách `Space`, `Controller`, `Device` hoặc danh sách `UUID` của các phòng trên trang hiện tại.
import java.util.Map; // Nhập interface `Map` làm kiểu trả về cho các hàm helper đếm theo lô (`fetchControllersCountMap`, `fetchDevicesCountMap`).
import java.util.Set; // Nhập `Set` để khai báo tập bất biến `ALLOWED_SPACE_SORT_FIELDS` làm danh sách trắng các thuộc tính được phép sắp xếp trong `Pageable`.
import java.util.UUID; // Nhập `UUID` (128-bit) làm kiểu định danh khóa chính cho `id`, `systemId` và `ownerId`, đồng bộ hoàn toàn với schema PostgreSQL và các Entity.

// ============================================================================
// CỤM IMPORT 2: Spring Framework & Spring Data phục vụ IoC Bean, Transaction, Phân trang và Phát sự kiện nội bộ
// Móc nối: `@Transactional` bảo vệ tính nguyên tử khi gỡ `spaceId` trên Controller rồi xóa mềm Space; `ApplicationEventPublisher` đẩy tên phòng mới xuống Gateway (#78).
// ============================================================================
import org.springframework.context.ApplicationEventPublisher; // Nhập `ApplicationEventPublisher` của Spring Context để phát sự kiện `ControllerConfigChangedEvent` khi tên phòng thay đổi nhằm đẩy cấu hình mới xuống Gateway.
import org.springframework.data.domain.Page; // Nhập `Page` đại diện cho một trang kết quả phân trang trả về từ `SpaceRepository` kèm thông tin tổng số phần tử và tổng số trang.
import org.springframework.data.domain.Pageable; // Nhập `Pageable` đóng gói thông tin phân trang và sắp xếp (`page`, `size`, `sort`) từ `SpaceController` truyền xuống tầng truy vấn.
import org.springframework.stereotype.Service; // Nhập `@Service` để đánh dấu `SpaceServiceImpl` là Bean tầng nghiệp vụ cho Spring quản lý và tiêm vào `SpaceController`.
import org.springframework.transaction.annotation.Transactional; // Nhập `@Transactional` để kiểm soát giao dịch CSDL: mặc định `readOnly = true` ở cấp class cho đọc dữ liệu và ghi đè `@Transactional` ở các hàm ghi/xóa.

// ============================================================================
// CỤM IMPORT 3: Các thành phần dùng chung của dự án (`com.iot.platform.common.*`) chuẩn hóa phân trang, ngoại lệ và kiểm tra sort
// Móc nối: `AppException` + `ErrorCode` móc nối trực tiếp tới `GlobalExceptionHandler` và UI `HardwareConflictModal` (khi nhận 409 `SPACE_HAS_CONTROLLERS` / `SPACE_HAS_DEVICES`).
// ============================================================================
import com.iot.platform.common.api.PageResponse; // Nhập lớp bọc `PageResponse` chuẩn của dự án để chuyển `Page<SpaceResponse>` thành cấu trúc JSON phân trang thống nhất cho Frontend.
import com.iot.platform.common.exception.AppException; // Nhập ngoại lệ nghiệp vụ thống nhất `AppException`; mọi lỗi nghiệp vụ ném ra sẽ được `GlobalExceptionHandler` bắt và chuyển thành HTTP status phù hợp.
import com.iot.platform.common.exception.ErrorCode; // Nhập enum `ErrorCode` chứa các mã lỗi cụ thể (`SYSTEM_NOT_FOUND`, `SPACE_NOT_FOUND`, `FORBIDDEN`, `SPACE_NAME_ALREADY_EXISTS`, `SPACE_HAS_CONTROLLERS`, `SPACE_HAS_DEVICES`).
import com.iot.platform.common.utils.PageableUtils; // Nhập tiện ích `PageableUtils` để gọi `validateSortProperties(...)` chặn sớm tham số `sort` nằm ngoài danh sách cho phép.

// ============================================================================
// CỤM IMPORT 4: Các module lân cận (`device.controller`, `device.device`, `system.space`, `system.system`)
// Móc nối: `Space` không lưu trực tiếp `ownerId` mà kế thừa quyền sở hữu gián tiếp từ `System` cha, đồng thời là nơi gắn `Controller` và `Device`.
// ============================================================================
import com.iot.platform.modules.device.controller.Controller; // Nhập Entity `Controller` đại diện cho bộ điều khiển IoT (ESP32 Gateway) được gắn vào một `Space`.
import com.iot.platform.modules.device.controller.ControllerRepository; // Nhập `ControllerRepository` để đếm Gateway theo phòng, kiểm tra ràng buộc trước khi xóa, gỡ `spaceId` khi xóa mềm và lấy danh sách Gateway khi đổi tên phòng.
import com.iot.platform.modules.device.controller.event.ControllerConfigChangedEvent; // Nhập sự kiện `ControllerConfigChangedEvent` mang `controllerId` để listener kích hoạt đẩy lại cấu hình xuống Gateway khi tên phòng đổi.
import com.iot.platform.modules.device.device.Device; // Nhập Entity `Device` đại diện cho thiết bị IoT (cảm biến/chấp hành) gắn vào một `Space`.
import com.iot.platform.modules.device.device.DeviceRepository; // Nhập `DeviceRepository` để đếm thiết bị chưa xóa mềm (`deletedAt == null`) và chặn xóa phòng khi vẫn còn thiết bị gắn vào (`existsBySpaceId`).
import com.iot.platform.modules.system.space.Space; // Nhập Entity `Space` ánh xạ bảng `spaces` trong PostgreSQL (có sử dụng cơ chế xóa mềm `@SQLDelete` và `@SQLRestriction("deleted_at IS NULL")`).
import com.iot.platform.modules.system.space.SpaceMapper; // Nhập interface MapStruct `SpaceMapper` chuyển đổi dữ liệu giữa Entity `Space` và `CreateSpaceRequest`, `UpdateSpaceRequest`, `SpaceResponse`.
import com.iot.platform.modules.system.space.SpaceRepository; // Nhập `SpaceRepository` thao tác CRUD, kiểm tra trùng tên theo `systemId` và truy vấn phân trang trên bảng `spaces`.
import com.iot.platform.modules.system.space.dto.CreateSpaceRequest; // Nhập DTO nhận dữ liệu đầu vào từ client khi tạo mới một phòng trong `System`.
import com.iot.platform.modules.system.space.dto.SpaceResponse; // Nhập DTO chuẩn hóa dữ liệu `Space` trả ra API, bổ sung `controllersCount` và `devicesCount`.
import com.iot.platform.modules.system.space.dto.UpdateSpaceRequest; // Nhập DTO nhận dữ liệu đầu vào khi cập nhật thông tin (như đổi tên) của một `Space`.
import com.iot.platform.modules.system.space.service.SpaceService; // Nhập interface `SpaceService` định nghĩa hợp đồng nghiệp vụ chuẩn mà lớp `SpaceServiceImpl` thực thi.
import com.iot.platform.modules.system.system.System; // Nhập Entity `System` đại diện cho ngôi nhà/hệ thống cha để tra cứu `ownerId` phục vụ kiểm tra quyền sở hữu.
import com.iot.platform.modules.system.system.SystemRepository; // Nhập `SystemRepository` để kiểm tra sự tồn tại của `System` cha trước khi thực hiện mọi thao tác trên `Space`.

// ============================================================================
// CỤM IMPORT 5: Lombok giảm mã mẫu cho Constructor Injection và Logger SLF4J
// ============================================================================
import lombok.RequiredArgsConstructor; // Nhập `@RequiredArgsConstructor` để Lombok tự động sinh constructor nhận đủ các trường `private final` cho cơ chế tiêm phụ thuộc của Spring.
import lombok.extern.slf4j.Slf4j; // Nhập `@Slf4j` để Lombok tự động tạo biến logger `log` gắn với `SpaceServiceImpl`.
```

## 2. Khai báo lớp, Whitelist sắp xếp & Các Dependency phụ thuộc

```java
// ============================================================================
// CỤM ANNOTATION CẤP CLASS & KHAI BÁO LỚP `SpaceServiceImpl`
// Quản lý toàn bộ vòng đời CRUD và bảo vệ ràng buộc phần cứng cho `Space` (phòng/khu vực).
// ============================================================================
@Slf4j // Tự động sinh `private static final Logger log = LoggerFactory.getLogger(SpaceServiceImpl.class);` lúc biên dịch để gọi `log.info(...)`, `log.debug(...)`, `log.warn(...)`.
@Service // Đăng ký `SpaceServiceImpl` làm Bean tầng Service trong Spring container để `SpaceController` inject qua interface `SpaceService`.
@RequiredArgsConstructor // Tự động sinh constructor nhận đủ 6 dependency `private final` bên dưới, giúp Spring tiêm phụ thuộc bất biến và dễ mock khi viết unit test.
@Transactional(readOnly = true) // Đặt cấu hình transaction mặc định ở cấp class là `readOnly = true` (chỉ đọc) để tối ưu hiệu năng cho `getSpacesBySystemId` và `getById`; các hàm ghi/xóa sẽ gắn `@Transactional` riêng.
public class SpaceServiceImpl implements SpaceService { // Khai báo lớp công khai `SpaceServiceImpl` triển khai đầy đủ hợp đồng nghiệp vụ từ interface `SpaceService`.

    // Tập hằng số bất biến quy định danh sách trắng (`whitelist`) các thuộc tính Entity được phép truyền vào tham số `sort` của `Pageable`.
    // Kết hợp với `PageableUtils.validateSortProperties` để chặn người dùng sort theo cột không có index hoặc thuộc tính nội bộ gây lỗi JPA.
    private static final Set<String> ALLOWED_SPACE_SORT_FIELDS = Set.of("createdAt", "name");

    // ------------------------------------------------------------------------
    // CỤM KHAI BÁO DEPENDENCY (`private final`): 6 phụ thuộc bất biến được tiêm qua constructor bởi `@RequiredArgsConstructor`.
    // ------------------------------------------------------------------------
    private final SpaceRepository spaceRepository; // Thao tác CRUD, tìm kiếm phân trang và kiểm tra trùng tên phòng theo `systemId` trên bảng `spaces`.
    private final SystemRepository systemRepository; // Tra cứu `System` cha theo `systemId` để xác thực ngôi nhà tồn tại (`404`) và kiểm tra quyền sở hữu `ownerId` (`403`).
    private final ControllerRepository controllerRepository; // Đếm Gateway gắn vào phòng, kiểm tra ràng buộc xóa, chủ động gỡ `spaceId` khi xóa mềm phòng và lấy danh sách Gateway để phát event đổi tên.
    private final DeviceRepository deviceRepository; // Đếm số thiết bị chưa xóa mềm (`deletedAt == null`) theo phòng và chặn xóa phòng nếu vẫn còn thiết bị gắn vào (`existsBySpaceId`).
    private final SpaceMapper spaceMapper; // Bộ chuyển đổi MapStruct ánh xạ dữ liệu giữa DTO (`CreateSpaceRequest`, `UpdateSpaceRequest`) và Entity `Space` -> `SpaceResponse`.
    private final ApplicationEventPublisher eventPublisher; // Thành phần phát sự kiện nội bộ Spring để bắn `ControllerConfigChangedEvent` khi đổi tên phòng nhằm đồng bộ xuống Gateway.
```

## 3. Tạo mới, Danh sách theo System & Chi tiết (`create`, `getSpacesBySystemId`, `getById`)

```java
    // ========================================================================
    // CỤM HÀM TẠO & TRUY VẤN KHÔNG GIAN (`create`, `getSpacesBySystemId`, `getById`)
    // Quy tắc cốt lõi: `Space` không lưu `ownerId`, nên mọi thao tác đều phải tra `System` cha rồi kiểm tra `verifySystemOwnership`.
    // ========================================================================

    @Override // Đánh dấu ghi đè phương thức `create` khai báo trong interface `SpaceService`.
    @Transactional // Ghi đè chế độ `readOnly = true` của class bằng transaction đọc-ghi để lưu `Space` mới xuống DB an toàn.
    public SpaceResponse create(UUID systemId, UUID ownerId, CreateSpaceRequest request) { // Khai báo hàm tạo mới `Space` bên trong `systemId`, xác thực quyền của `ownerId` và nhận dữ liệu từ `CreateSpaceRequest`.
        log.info("Creating space '{}' in system {}", request.getName(), systemId); // Ghi log mức `info` ghi nhận tên phòng dự kiến tạo và mã hệ thống cha `systemId`.
        System system = findSystemById(systemId); // Gọi helper `findSystemById(systemId)` để kiểm tra `System` cha có tồn tại không; ném `404 SYSTEM_NOT_FOUND` trước khi thao tác bảng `spaces`.
        verifySystemOwnership(system, ownerId); // Gọi helper `verifySystemOwnership(system, ownerId)` để xác nhận `ownerId` là chủ sở hữu `System` cha; sai thì ném `403 FORBIDDEN`.

        // Cắt khoảng trắng dư hai đầu của tên phòng nếu `request.getName()` khác `null`, phòng trường hợp tên chỉ khác nhau ở khoảng trắng thừa:
        String trimmedName = request.getName() != null ? request.getName().trim() : null;
        // Nếu có tên phòng hợp lệ sau khi kiểm tra null:
        if (trimmedName != null) {
            // Kiểm tra trùng tên trong phạm vi CÙNG `systemId` (không phân biệt hoa/thường); hai `System` khác nhau vẫn được đặt cùng tên phòng (ví dụ đều có "Phòng khách"):
            if (spaceRepository.existsBySystemIdAndNameIgnoreCase(systemId, trimmedName)) {
                throw new AppException(ErrorCode.SPACE_NAME_ALREADY_EXISTS); // Ném ngoại lệ `409 SPACE_NAME_ALREADY_EXISTS` để ngăn tạo hai phòng trùng tên trong cùng một nhà.
            }
        }

        Space space = spaceMapper.toEntity(request); // Chuyển `CreateSpaceRequest` sang Entity `Space` mới thông qua `SpaceMapper` (mapper đã chặn gán `id`, `systemId`, timestamps).
        // Nếu `trimmedName` khác `null` thì ghi đè tên đã `.trim()` vào Entity `space`:
        if (trimmedName != null) {
            space.setName(trimmedName); // Bảo đảm tên phòng lưu xuống PostgreSQL không còn khoảng trắng thừa ở đầu hoặc cuối chuỗi.
        }
        space.setSystemId(systemId); // Gán trực tiếp `systemId` lấy từ path URL đã xác thực vào Entity để liên kết chặt `Space` với `System` cha.
        Space savedSpace = spaceRepository.save(space); // Lưu Entity `space` xuống bảng `spaces` và nhận lại `savedSpace` đã sinh `id` và dấu thời gian.

        SpaceResponse response = spaceMapper.toResponse(savedSpace); // Chuyển Entity `savedSpace` vừa lưu sang DTO `SpaceResponse` để trả về cho client.
        response.setControllersCount(0); // Phòng vừa tạo mới chắc chắn chưa có `Controller` nào gắn vào nên gán thẳng `0`, tránh 1 câu truy vấn thừa.
        response.setDevicesCount(0); // Phòng vừa tạo mới chắc chắn chưa có `Device` nào gắn vào nên gán thẳng `0`, đồng bộ cấu trúc DTO trả về.
        return response; // Trả về `SpaceResponse` hoàn chỉnh cho `SpaceController` (HTTP 201 Created).
    }

    @Override // Đánh dấu ghi đè phương thức `getSpacesBySystemId` của interface `SpaceService`; kế thừa `@Transactional(readOnly = true)` từ class.
    public PageResponse<SpaceResponse> getSpacesBySystemId(UUID systemId, UUID ownerId, Pageable pageable, String q) { // Khai báo hàm lấy danh sách `Space` phân trang thuộc `systemId`, kiểm tra `ownerId` và lọc tùy chọn theo từ khóa `q`.
        log.debug("Fetching spaces for system {}, owner {}, pageable={}, q={}", systemId, ownerId, pageable, q); // Ghi nhật ký mức `debug` kèm tham số phân trang và từ khóa tìm kiếm `q`.
        System system = findSystemById(systemId); // Xác thực `System` cha tồn tại qua helper `findSystemById`; ném `404 SYSTEM_NOT_FOUND` nếu `systemId` không hợp lệ.
        verifySystemOwnership(system, ownerId); // Xác thực `ownerId` có quyền xem danh sách phòng của `system` này; ném `403 FORBIDDEN` nếu không phải chủ nhà.

        PageableUtils.validateSortProperties(pageable, ALLOWED_SPACE_SORT_FIELDS); // Kiểm tra toàn bộ thuộc tính `sort` trong `pageable` phải nằm trong `ALLOWED_SPACE_SORT_FIELDS` (`createdAt`, `name`).

        Page<Space> spacePage; // Khai báo biến `spacePage` kiểu `Page<Space>` để hứng kết quả phân trang từ nhánh tìm kiếm hoặc nhánh lấy toàn bộ.
        // Kiểm tra người dùng có truyền từ khóa tìm kiếm `q` có nội dung thực sự (khác `null` và khác chuỗi trắng) hay không:
        if (q != null && !q.trim().isEmpty()) {
            // Cắt khoảng trắng hai đầu của `q` và truy vấn các phòng thuộc `systemId` có tên chứa `q.trim()` (không phân biệt hoa/thường), theo trang `pageable`:
            spacePage = spaceRepository.findBySystemIdAndNameContainingIgnoreCase(systemId, q.trim(), pageable);
        } else {
            // Khi không truyền `q` hoặc `q` rỗng, truy vấn toàn bộ phòng (chưa xóa mềm) thuộc `systemId` theo cấu hình `pageable`:
            spacePage = spaceRepository.findBySystemId(systemId, pageable);
        }

        // Tối ưu N+1 query: trích xuất toàn bộ `UUID` của các `Space` trên trang hiện tại để đếm Gateway và Device chỉ bằng 2 truy vấn theo lô (`IN (...)`):
        List<UUID> spaceIds = spacePage.getContent().stream().map(Space::getId).toList(); // Lấy danh sách `Space` của trang hiện tại, trích xuất `Space::getId` và thu về `List<UUID>`.
        Map<UUID, Integer> controllersCountMap = fetchControllersCountMap(spaceIds); // Gọi helper `fetchControllersCountMap(spaceIds)` để gom số lượng `Controller` theo từng `spaceId` trong 1 query.
        Map<UUID, Integer> devicesCountMap = fetchDevicesCountMap(spaceIds); // Gọi helper `fetchDevicesCountMap(spaceIds)` để gom số lượng `Device` còn hiệu lực theo từng `spaceId` trong 1 query.

        // Ánh xạ từng Entity `Space` (`sp`) sang `SpaceResponse` bằng `spacePage.map(...)` để bảo toàn metadata phân trang và ghép 2 bộ đếm:
        Page<SpaceResponse> responsePage = spacePage.map(sp -> {
            SpaceResponse res = spaceMapper.toResponse(sp); // Chuyển các thuộc tính cơ bản của Entity `sp` sang DTO `SpaceResponse` qua `SpaceMapper`.
            res.setControllersCount(controllersCountMap.getOrDefault(sp.getId(), 0)); // Tra cứu số lượng `Controller` của phòng `sp.getId()` với O(1), mặc định `0` nếu phòng chưa gắn Gateway.
            res.setDevicesCount(devicesCountMap.getOrDefault(sp.getId(), 0)); // Tra cứu số lượng `Device` hiệu lực của phòng `sp.getId()` với O(1), mặc định `0` nếu phòng chưa có thiết bị.
            return res; // Trả về `SpaceResponse` đã điền đủ số đếm phần cứng cho lambda của `Page.map(...)`.
        });
        return PageResponse.from(responsePage); // Chuyển `Page<SpaceResponse>` sang cấu trúc `PageResponse<SpaceResponse>` chuẩn của dự án và trả về.
    }

    @Override // Đánh dấu ghi đè phương thức `getById` của interface `SpaceService`; kế thừa `@Transactional(readOnly = true)` từ class.
    public SpaceResponse getById(UUID id, UUID ownerId) { // Khai báo hàm lấy chi tiết một `Space` theo `id` và xác thực quyền sở hữu thông qua `ownerId` của ngôi nhà cha.
        log.debug("Fetching space {} for owner {}", id, ownerId); // Ghi log mức `debug` khi bắt đầu truy vấn chi tiết phòng `id` cho `ownerId`.
        Space space = findSpaceById(id); // Tìm phòng theo `id` (do Entity `Space` có `@SQLRestriction("deleted_at IS NULL")`, phòng đã xóa mềm cũng bị loại và ném `404 SPACE_NOT_FOUND`).
        System system = findSystemById(space.getSystemId()); // Từ khóa ngoại `space.getSystemId()` tra ngược lên `System` cha để lấy thông tin chủ sở hữu.
        verifySystemOwnership(system, ownerId); // Kiểm tra `ownerId` có khớp `system.getOwnerId()` không; nếu khác chủ sẽ ném `403 FORBIDDEN`.

        SpaceResponse response = spaceMapper.toResponse(space); // Chuyển các thuộc tính cơ bản của `space` sang DTO `SpaceResponse`.
        response.setControllersCount(fetchControllersCountMap(List.of(id)).getOrDefault(id, 0)); // Tái sử dụng `fetchControllersCountMap(List.of(id))` để đếm số Gateway của đúng phòng `id`.
        response.setDevicesCount(fetchDevicesCountMap(List.of(id)).getOrDefault(id, 0)); // Tái sử dụng `fetchDevicesCountMap(List.of(id))` để đếm số thiết bị hiệu lực của đúng phòng `id`.
        return response; // Trả về `SpaceResponse` chi tiết của phòng cho `SpaceController`.
    }
```

## 4. Cập nhật Không gian & Đồng bộ tên phòng xuống Gateway (`update`)

```java
    // ========================================================================
    // CỤM CẬP NHẬT KHÔNG GIAN (`update`)
    // Điểm quan trọng (#78): Khi tên phòng thay đổi (kể cả đổi chữ hoa/thường), phát `ControllerConfigChangedEvent` để đẩy tên phòng mới xuống Gateway.
    // ========================================================================

    @Override // Đánh dấu ghi đè phương thức `update` của interface `SpaceService`.
    @Transactional // Bật transaction đọc-ghi (`readOnly = false`) vì hàm thực hiện cập nhật Entity `Space` xuống DB và phát sự kiện đồng bộ cấu hình.
    public SpaceResponse update(UUID id, UUID ownerId, UpdateSpaceRequest request) { // Khai báo hàm cập nhật `Space` theo `id`, xác thực `ownerId` trên `System` cha và áp dụng `UpdateSpaceRequest`.
        log.info("Updating space {} for owner {}", id, ownerId); // Ghi log mức `info` đánh dấu bắt đầu luồng cập nhật phòng `id` cho chủ sở hữu `ownerId`.
        Space space = findSpaceById(id); // Tìm phòng theo `id` qua helper `findSpaceById`; nếu không tồn tại hoặc đã xóa mềm sẽ ném `404 SPACE_NOT_FOUND`.
        System system = findSystemById(space.getSystemId()); // Tìm `System` cha từ `space.getSystemId()` để lấy thông tin chủ sở hữu.
        verifySystemOwnership(system, ownerId); // Xác thực người gọi `ownerId` là chủ sở hữu của `System` cha; sai chủ sẽ ném `403 FORBIDDEN`.

        // Cắt khoảng trắng đầu/cuối nếu client có gửi tên mới trong `request.getName()`, ngược lại giữ `null`:
        String trimmedName = request.getName() != null ? request.getName().trim() : null;
        // Chỉ kiểm tra trùng tên trong cùng `System` khi có tên mới và tên mới khác tên cũ (so sánh không phân biệt hoa/thường):
        if (trimmedName != null && !trimmedName.equalsIgnoreCase(space.getName())) {
            // Truy vấn kiểm tra trùng tên với các phòng KHÁC trong cùng nhà (loại trừ chính `id` đang sửa nhờ `...AndIdNot(..., id)`):
            if (spaceRepository.existsBySystemIdAndNameIgnoreCaseAndIdNot(space.getSystemId(), trimmedName, id)) {
                throw new AppException(ErrorCode.SPACE_NAME_ALREADY_EXISTS); // Nếu có phòng khác trong cùng `System` trùng tên thì ném `409 SPACE_NAME_ALREADY_EXISTS`.
            }
        }

        // Lưu ý dùng `.equals(...)` phân biệt hoa/thường: ngay cả khi chỉ đổi `"phòng khách"` -> `"Phòng Khách"`, `renamed` vẫn là `true` để đẩy tên hiển thị mới xuống Gateway:
        boolean renamed = trimmedName != null && !trimmedName.equals(space.getName());
        spaceMapper.updateEntityFromDto(request, space); // Ánh xạ các trường khác `null` từ `UpdateSpaceRequest` vào Entity `space` đang có (các trường `null` được giữ nguyên).
        // Nếu client có truyền tên mới (`trimmedName != null`), ghi đè lại bằng `trimmedName` đã làm sạch khoảng trắng:
        if (trimmedName != null) {
            space.setName(trimmedName); // Bảo đảm tên cuối cùng trong Entity không chứa khoảng trắng thừa sau bước mapper.
        }
        Space updatedSpace = spaceRepository.save(space); // Lưu thay đổi của Entity `space` xuống bảng `spaces` và nhận lại `updatedSpace`.
        List<Controller> controllers = controllerRepository.findBySpaceIdIn(List.of(id)); // Lấy danh sách `Controller` đang gắn với phòng `id` (dùng cả cho việc phát event lẫn điền `controllersCount`).
        // Nếu tên phòng thực sự có thay đổi (`renamed == true`), thông báo tới các Gateway đang gắn trong phòng:
        if (renamed) {
            // Duyệt qua từng `Controller` gắn trong phòng `id` để phát sự kiện cập nhật cấu hình:
            for (Controller controller : controllers) {
                eventPublisher.publishEvent(new ControllerConfigChangedEvent(controller.getId())); // Phát `ControllerConfigChangedEvent(controllerId)` để listener đẩy lại cấu hình (kèm tên phòng mới) xuống Gateway.
            }
        }

        SpaceResponse response = spaceMapper.toResponse(updatedSpace); // Chuyển Entity `updatedSpace` vừa lưu sang DTO `SpaceResponse`.
        response.setControllersCount(controllers.size()); // Tận dụng luôn `controllers.size()` từ truy vấn ở trên để điền `controllersCount`, tránh phải chạy lại `fetchControllersCountMap`.
        response.setDevicesCount(fetchDevicesCountMap(List.of(id)).getOrDefault(id, 0)); // Gọi `fetchDevicesCountMap(List.of(id))` để điền số lượng thiết bị hiệu lực hiện có trong phòng.
        return response; // Trả về `SpaceResponse` hoàn chỉnh sau khi cập nhật cho `SpaceController`.
    }
```

## 5. Đếm số Gateway & Thiết bị theo lô (`fetchControllersCountMap`, `fetchDevicesCountMap`)

```java
    // ========================================================================
    // CỤM HÀM HELPER ĐẾM THEO LÔ (`private`)
    // Được tái sử dụng bởi `getSpacesBySystemId`, `getById` và `update` để gom kết quả đếm theo `spaceIds`, loại bỏ bài toán N+1 query.
    // ========================================================================

    // Hàm helper đếm tổng số `Controller` đang gắn theo từng `spaceId` trong danh sách `spaceIds`:
    private Map<UUID, Integer> fetchControllersCountMap(List<UUID> spaceIds) {
        // Nếu danh sách `spaceIds` rỗng (trang không có phòng nào), trả về ngay `Map` rỗng để tránh gửi câu query `WHERE space_id IN ()` xuống DB:
        if (spaceIds.isEmpty()) {
            return Collections.emptyMap(); // Trả về `Collections.emptyMap()` bất biến (`early return`), tiết kiệm 1 round-trip xuống PostgreSQL.
        }
        List<Controller> controllers = controllerRepository.findBySpaceIdIn(spaceIds); // Lấy toàn bộ `Controller` thuộc tập `spaceIds` chỉ trong đúng 1 câu truy vấn `IN (...)`.
        Map<UUID, Integer> map = new HashMap<>(); // Khởi tạo `HashMap` lưu ánh xạ `spaceId -> số lượng Controller` phục vụ tra cứu O(1).
        // Duyệt qua từng `Controller` trả về để cộng dồn số lượng vào từng `spaceId` tương ứng:
        for (Controller c : controllers) {
            // Phòng thủ kiểm tra `c.getSpaceId() != null` trước khi đưa vào `HashMap` để đảm bảo khóa `spaceId` hợp lệ:
            if (c.getSpaceId() != null) {
                map.merge(c.getSpaceId(), 1, Integer::sum); // Cộng dồn `1` vào bộ đếm của `c.getSpaceId()`: nếu chưa có key thì gán `1`, nếu đã có thì cộng bằng `Integer::sum`.
            }
        }
        return map; // Trả về bảng đếm `Map<UUID, Integer>` hoàn chỉnh cho hàm gọi.
    }

    // Hàm helper đếm số `Device` đang hoạt động (chưa bị xóa mềm, tức `deletedAt == null`) theo từng `spaceId`:
    private Map<UUID, Integer> fetchDevicesCountMap(List<UUID> spaceIds) {
        // Kiểm tra `spaceIds` rỗng trước khi gọi repository để tránh câu query `IN ()` không cần thiết:
        if (spaceIds.isEmpty()) {
            return Collections.emptyMap(); // Thoát hàm sớm với `Map` rỗng bất biến khi không có `spaceId` nào cần đếm.
        }
        List<Device> devices = deviceRepository.findBySpaceIdIn(spaceIds); // Truy vấn toàn bộ `Device` liên kết tới các `spaceIds` trong một lần gọi xuống DB.
        Map<UUID, Integer> map = new HashMap<>(); // Khởi tạo `HashMap` lưu ánh xạ `spaceId -> số lượng Device đang hiệu lực`.
        // Duyệt từng `Device` để lọc bỏ các bản ghi đã xóa mềm và cộng dồn số lượng thiết bị còn hiệu lực theo `spaceId`:
        for (Device d : devices) {
            // Chỉ đếm khi thiết bị có `spaceId != null` VÀ chưa bị xóa mềm (`d.getDeletedAt() == null`), đồng bộ với cách đếm thiết bị hoạt động ở `SystemServiceImpl`:
            if (d.getSpaceId() != null && d.getDeletedAt() == null) {
                map.merge(d.getSpaceId(), 1, Integer::sum); // Cộng dồn `1` vào bộ đếm của `d.getSpaceId()` thông qua `Map.merge(..., Integer::sum)`.
            }
        }
        return map; // Trả về `Map<UUID, Integer>` chứa số lượng thiết bị hiệu lực của từng phòng.
    }
```

## 6. Xóa mềm Không gian & Ràng buộc Phần cứng (`delete`)

```java
    // ========================================================================
    // CỤM HÀM XÓA MỀM `Space` (`delete`)
    // Bảo vệ 3 tầng trước khi xóa mềm phòng:
    //   1) Chặn nếu còn Controller đang claim / ACTIVE (`409 SPACE_HAS_CONTROLLERS`)
    //   2) Chặn nếu còn Device gắn vào phòng (`409 SPACE_HAS_DEVICES`)
    //   3) Chủ động gỡ `spaceId = null` khỏi các Controller đã unclaim trước khi `@SQLDelete` xóa mềm Space
    // ========================================================================

    @Override // Đánh dấu ghi đè phương thức `delete` của interface `SpaceService`.
    @Transactional // Bật transaction đọc-ghi để toàn bộ việc gỡ `spaceId` trên Controller cũ và xóa mềm `Space` diễn ra nguyên tử (atomic).
    public void delete(UUID id, UUID ownerId) { // Khai báo hàm xóa mềm `Space` theo `id` sau khi xác minh quyền sở hữu `ownerId` và kiểm tra sạch ràng buộc phần cứng.
        log.info("Deleting space {} for owner {}", id, ownerId); // Ghi nhật ký mức `info` ghi nhận yêu cầu xóa phòng `id` từ chủ sở hữu `ownerId`.
        Space space = findSpaceById(id); // Tìm phòng theo `id` qua helper `findSpaceById`; nếu không thấy hoặc đã xóa mềm trước đó sẽ ném `404 SPACE_NOT_FOUND`.
        System system = findSystemById(space.getSystemId()); // Tìm `System` cha của phòng để kiểm tra chủ sở hữu hợp lệ.
        verifySystemOwnership(system, ownerId); // Xác thực `ownerId` có đúng là chủ sở hữu `System` cha hay không; sai chủ sẽ ném `403 FORBIDDEN`.

        // Chặn xoá phòng nếu đang gắn Controller đang hoạt động (đồng bộ điều kiện kiểm tra với `SystemServiceImpl.delete` để nhất quán toàn hệ thống):
        List<Controller> attachedControllers = controllerRepository.findBySpaceIdIn(List.of(id)); // Lấy toàn bộ `Controller` đang có `space_id = id` (gồm cả Controller đang hoạt động lẫn đã unclaim nếu còn trỏ tới phòng).
        // Nếu có phần tử trong `attachedControllers`: kiểm tra xem có Controller nào đang claim (`isClaimed == true`) hoặc ở trạng thái `ACTIVE` không; ngược lại phòng hờ kiểm tra lại bằng `existsBySpaceId`:
        boolean hasActiveControllers = !attachedControllers.isEmpty()
                ? attachedControllers.stream() // Mở stream trên danh sách Controller gắn vào phòng để kiểm tra điều kiện hoạt động:
                        .anyMatch(c -> Boolean.TRUE.equals(c.getIsClaimed()) // Kiểm tra cờ `isClaimed == true` bằng `Boolean.TRUE.equals(...)` để tránh `NullPointerException`.
                                || com.iot.platform.common.enums.ClaimStatus.ACTIVE.equals(c.getClaimStatus())) // Hoặc trạng thái `ClaimStatus.ACTIVE` (đồng bộ với cơ chế claim mới).
                : controllerRepository.existsBySpaceId(id); // Nhánh fallback gọi `existsBySpaceId(id)` nếu `findBySpaceIdIn` trả về rỗng (ví dụ trong một số kịch bản mock unit test).
        // Nếu vẫn còn ít nhất một `Controller` đang hoạt động gắn trong phòng:
        if (hasActiveControllers) {
            log.warn("Cannot delete space {} because active controllers are attached to it", id); // Ghi log mức `warn` ghi nhận lý do chặn xóa phòng do còn Gateway hoạt động.
            throw new AppException(ErrorCode.SPACE_HAS_CONTROLLERS); // Ném ngoại lệ `409 SPACE_HAS_CONTROLLERS` để Frontend hiển thị `HardwareConflictModal` nhắc người dùng gỡ/chuyển Gateway trước.
        }

        // Chặn xoá phòng nếu vẫn còn thiết bị gắn vào (`existsBySpaceId(id)`) để tránh làm mồ côi `space_id` trên bảng `devices`:
        if (deviceRepository.existsBySpaceId(id)) {
            log.warn("Cannot delete space {} because devices are attached to it", id); // Ghi log mức `warn` ghi nhận lý do chặn xóa phòng vì vẫn còn thiết bị liên kết tới `id`.
            throw new AppException(ErrorCode.SPACE_HAS_DEVICES); // Ném ngoại lệ `409 SPACE_HAS_DEVICES` để Frontend bật `HardwareConflictModal` nhánh thiết bị.
        }

        // MT-05: Vì `Space` dùng Soft Delete (`@SQLDelete` chỉ chạy `UPDATE deleted_at`, không xóa dòng vật lý) nên PostgreSQL không tự kích hoạt `ON DELETE SET NULL`;
        // Do đó service phải chủ động gỡ `spaceId = null` khỏi các `Controller` đã unclaim (nếu còn sót liên kết) trước khi xóa mềm `Space`:
        if (!attachedControllers.isEmpty()) {
            attachedControllers.forEach(c -> c.setSpaceId(null)); // Đặt `spaceId = null` cho từng `Controller` đã unclaim vẫn còn trỏ vào phòng sắp xóa mềm.
            controllerRepository.saveAll(attachedControllers); // Lưu toàn bộ các `Controller` đã gỡ liên kết xuống DB trong cùng transaction với lệnh xóa `Space`.
        }

        spaceRepository.delete(space); // Gọi `delete` để Hibernate thực thi `@SQLDelete` (`UPDATE spaces SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?`) xóa mềm phòng.
    }
```

## 7. Các hàm Helper tra cứu & phân quyền (`findSystemById`, `findSpaceById`, `verifySystemOwnership`)

```java
    // ========================================================================
    // CỤM HÀM HELPER TRA CỨU & KIỂM TRA QUYỀN SỞ HỮU (`private`)
    // Dùng chung cho các phương thức nghiệp vụ nhằm chuẩn hóa thông báo lỗi `404` và `403`.
    // ========================================================================

    // Hàm helper tìm `System` cha theo `systemId`; dùng chung cho tất cả hàm của `SpaceServiceImpl` vì mọi thao tác trên phòng đều gắn với nhà cha:
    private System findSystemById(UUID systemId) {
        // Gọi `systemRepository.findById(systemId)` trả về `Optional<System>`; nếu không tìm thấy bản ghi thì ném `AppException(ErrorCode.SYSTEM_NOT_FOUND)` (HTTP 404).
        return systemRepository.findById(systemId).orElseThrow(() -> new AppException(ErrorCode.SYSTEM_NOT_FOUND));
    }

    // Hàm helper tìm `Space` theo `spaceId` (đã tự động lọc `deleted_at IS NULL` nhờ `@SQLRestriction` trên Entity `Space`):
    private Space findSpaceById(UUID spaceId) {
        // Gọi `spaceRepository.findById(spaceId)`; nếu không tồn tại hoặc đã bị xóa mềm trước đó thì ném `AppException(ErrorCode.SPACE_NOT_FOUND)` (HTTP 404).
        return spaceRepository.findById(spaceId).orElseThrow(() -> new AppException(ErrorCode.SPACE_NOT_FOUND));
    }

    // Hàm helper kiểm tra quyền sở hữu gián tiếp của `Space` thông qua `ownerId` của `System` cha:
    private void verifySystemOwnership(System system, UUID ownerId) {
        // Nếu `ownerId` khác `null` và không khớp với `system.getOwnerId()` (tức người dùng hiện tại không phải chủ ngôi nhà):
        if (ownerId != null && !ownerId.equals(system.getOwnerId())) {
            throw new AppException(ErrorCode.FORBIDDEN); // Thì ném `AppException(ErrorCode.FORBIDDEN)` (HTTP 403) để chặn thao tác trái phép trên phòng của người khác.
        }
    }
}
```
