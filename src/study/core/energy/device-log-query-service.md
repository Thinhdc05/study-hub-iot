# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `DeviceLogServiceImpl.java`

`DeviceLogServiceImpl` là lớp triển khai nghiệp vụ (`Service`) của phân hệ tra cứu nhật ký thiết bị **B06 (`telemetry.logquery`)**, làm cầu nối giữa `DeviceLogController` (`GET /api/v1/devices/{id}/telemetry` và `GET /api/v1/devices/{id}/actions`) với hai kho dữ liệu `TelemetryLogRepository` (bảng `telemetry_logs`) và `ActionLogRepository` (bảng `action_logs`). Lớp này chịu trách nhiệm:
1. Kiểm tra quyền đọc thiết bị (`AccessLevel.READ`) qua `AclSecurityService` để chống truy cập trái phép (IDOR) và ẩn thiết bị đã xóa mềm.
2. Bảo vệ câu truy vấn JPQL trên PostgreSQL khỏi lỗi suy luận kiểu tham số `NULL` bằng cặp mốc biên `MIN_TIME` / `MAX_TIME`, đồng thời chặn khoảng thời gian nghịch lý (`from > to`).
3. Ép thứ tự sắp xếp cố định mới nhất trước (`createdAt DESC, id DESC`), bỏ qua trường `sort` tùy tiện từ client để vừa tránh lộ tên cột nội bộ vừa đảm bảo thứ tự phân trang xác định (`deterministic`) khi các bản ghi trùng mili-giây.
4. Ánh xạ Entity sang DTO (`TelemetryLogResponse`, `ActionLogResponse`) và bọc trong `PageResponse` thống nhất của hệ thống.

---

## 1. Package, Imports, Hằng số biên thời gian & Dependencies

```java
// ============================================================================
// CỤM PACKAGE & IMPORT 1: Khai báo package `logquery.service.impl` và các kiểu thời gian/định danh chuẩn Java
// Móc nối: Chuyển đổi `Instant` (ISO-8601 UTC từ `DeviceLogController`) sang `java.sql.Timestamp` khớp cột `created_at` trong `TelemetryLog` & `ActionLog`.
// ============================================================================
package com.iot.platform.modules.telemetry.logquery.service.impl; // Đặt lớp triển khai trong gói `service.impl` nhằm tách biệt hợp đồng `DeviceLogService` khỏi phần cài đặt cụ thể với JPA/ACL.

import java.sql.Timestamp; // Nhập `java.sql.Timestamp` vì cột `created_at` trên Entity `TelemetryLog`/`ActionLog` và tham số `:from`, `:to` trong JPQL sử dụng kiểu `Timestamp`.
import java.time.Instant; // Nhập `Instant` (mốc thời gian UTC theo ISO-8601) khớp với tham số query `@DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME)` nhận từ `DeviceLogController`.
import java.util.UUID; // Nhập `UUID` (128-bit) làm kiểu định danh cho `deviceId`, `currentUserId` và các khóa ngoại như `id`, `triggeredBy` đồng bộ với PostgreSQL.

// ============================================================================
// CỤM IMPORT 2: Spring Data phân trang, sắp xếp & quản lý Bean/Transaction
// Móc nối: Tạo `PageRequest` ép sort `DESC` truyền xuống `Repository` và bọc `Page` kết quả trong transaction chỉ đọc (`readOnly = true`).
// ============================================================================
import org.springframework.data.domain.Page; // Nhập `Page` đại diện cho một trang dữ liệu trả về từ `TelemetryLogRepository`/`ActionLogRepository` kèm tổng số phần tử và tổng số trang.
import org.springframework.data.domain.PageRequest; // Nhập `PageRequest` để khởi tạo lại `Pageable` mới giữ nguyên `pageNumber`/`pageSize` nhưng thay thế hoàn toàn tiêu chí `Sort` từ client.
import org.springframework.data.domain.Pageable; // Nhập interface `Pageable` chứa thông tin phân trang (`page`, `size`) mà Spring Web tự động bind ở `DeviceLogController`.
import org.springframework.data.domain.Sort; // Nhập `Sort` để định nghĩa thứ tự sắp xếp cố định `Sort.Direction.DESC` trên cặp trường `createdAt` và `id`.
import org.springframework.stereotype.Service; // Nhập `@Service` để đăng ký `DeviceLogServiceImpl` làm Spring Bean tầng nghiệp vụ cho `DeviceLogController` inject qua `DeviceLogService`.
import org.springframework.transaction.annotation.Transactional; // Nhập `@Transactional` để mở giao dịch CSDL chế độ `readOnly = true` giúp tối ưu hiệu năng đọc và bỏ qua dirty checking của Hibernate.

// ============================================================================
// CỤM IMPORT 3: Hạ tầng chung (`common.*`) và Bảo mật phân quyền thiết bị (`AclSecurityService`)
// Móc nối: Chuẩn hóa phản hồi phân trang qua `PageResponse`, ném `AppException(LOG_RANGE_INVALID)` khi `from > to`, và kiểm tra quyền `AccessLevel.READ` trước mọi truy vấn.
// ============================================================================
import com.iot.platform.common.api.PageResponse; // Nhập lớp bọc `PageResponse` chuẩn của toàn dự án để chuyển `Page<DTO>` thành JSON thống nhất (`items`, `page`, `size`, `totalElements`, `totalPages`).
import com.iot.platform.common.enums.AccessLevel; // Nhập enum `AccessLevel` để truyền mức quyền tối thiểu `AccessLevel.READ` khi xác thực người dùng xem lịch sử log thiết bị.
import com.iot.platform.common.exception.AppException; // Nhập ngoại lệ nghiệp vụ thống nhất `AppException`; khi ném ra sẽ được `GlobalExceptionHandler` bắt và trả mã lỗi JSON chuẩn.
import com.iot.platform.common.exception.ErrorCode; // Nhập enum `ErrorCode` để lấy hằng mã lỗi `LOG_RANGE_INVALID` (HTTP 400) khi khoảng lọc thời gian `from` nằm sau `to`.
import com.iot.platform.modules.system.acl.service.AclSecurityService; // Nhập `AclSecurityService` để xác thực `currentUserId` có quyền `READ` trên `deviceId` (đồng thời trả 404 nếu thiết bị đã xóa mềm).

// ============================================================================
// CỤM IMPORT 4: Entity, Repository, DTO & Service Interface của phân hệ `telemetry`
// Móc nối: Kết nối trực tiếp tới `TelemetryLogRepository.findByDeviceAndRange` và `ActionLogRepository.findByDeviceAndRange`, rồi ánh xạ sang Response DTO.
// ============================================================================
import com.iot.platform.modules.telemetry.actionlog.ActionLog; // Nhập Entity `ActionLog` ánh xạ bảng `action_logs` lưu lịch sử lệnh bật/tắt, người/rule kích hoạt và trạng thái đồng bộ offline.
import com.iot.platform.modules.telemetry.actionlog.ActionLogRepository; // Nhập `ActionLogRepository` cung cấp truy vấn JPQL `findByDeviceAndRange` lọc theo `deviceId`, khoảng thời gian, `offlineOnly` và `actionType`.
import com.iot.platform.modules.telemetry.logquery.dto.ActionLogResponse; // Nhập DTO `ActionLogResponse` chuẩn hóa các trường trả về cho API lịch sử hành động điều khiển.
import com.iot.platform.modules.telemetry.logquery.dto.TelemetryLogResponse; // Nhập DTO `TelemetryLogResponse` chuẩn hóa các trường trả về cho API lịch sử số đo cảm biến.
import com.iot.platform.modules.telemetry.logquery.service.DeviceLogService; // Nhập interface `DeviceLogService` định nghĩa hợp đồng nghiệp vụ mà `DeviceLogServiceImpl` triển khai.
import com.iot.platform.modules.telemetry.telemetrylog.TelemetryLog; // Nhập Entity `TelemetryLog` ánh xạ bảng `telemetry_logs` lưu payload cảm biến và cờ đồng bộ bù từ Edge.
import com.iot.platform.modules.telemetry.telemetrylog.TelemetryLogRepository; // Nhập `TelemetryLogRepository` cung cấp truy vấn JPQL `findByDeviceAndRange` lọc theo `deviceId`, khoảng thời gian và `offlineOnly`.

// ============================================================================
// CỤM IMPORT 5: Lombok giảm boilerplate cho Constructor Injection
// ============================================================================
import lombok.RequiredArgsConstructor; // Nhập `@RequiredArgsConstructor` để Lombok tự động sinh constructor nhận toàn bộ 3 trường `private final`, phục vụ Constructor Injection chuẩn của Spring.

// ============================================================================
// CỤM KHAI BÁO CLASS `DeviceLogServiceImpl`, HẰNG SỐ CHẶN BIÊN THỜI GIAN & DEPENDENCIES
// Móc nối: Giải quyết lỗi đặc thù của PostgreSQL JDBC driver với tham số `NULL` trong JPQL bằng cặp hằng `MIN_TIME` / `MAX_TIME`.
// ============================================================================
@Service // Đăng ký `DeviceLogServiceImpl` thành Spring Service Bean trong ApplicationContext để `DeviceLogController` tiêm qua interface `DeviceLogService`.
@RequiredArgsConstructor // Tự động sinh constructor 3 tham số tương ứng 3 dependency `private final`, giúp đối tượng bất biến và dễ mock khi viết unit test.
public class DeviceLogServiceImpl implements DeviceLogService { // Khai báo lớp triển khai công khai thực thi đầy đủ hai hàm tra cứu `getTelemetry` và `getActions`.

    /** Mặc định không lọc: tránh tham số NULL trong JPQL (Postgres không suy được kiểu). */
    // Khai báo mốc chặn dưới `MIN_TIME` là kỷ nguyên Unix (`1970-01-01T00:00:00Z`) dùng thay cho `from = null`, vì PostgreSQL JDBC báo lỗi không suy được kiểu dữ liệu nếu viết `:from IS NULL OR l.createdAt >= :from` trong JPQL.
    private static final Timestamp MIN_TIME = Timestamp.from(Instant.EPOCH);

    // Khai báo mốc chặn trên `MAX_TIME` là `9999-12-31T00:00:00Z` dùng thay cho `to = null`, đảm bảo điều kiện `l.createdAt <= :to` luôn nhận tham số `Timestamp` không-null và bao phủ toàn bộ log tương lai.
    private static final Timestamp MAX_TIME = Timestamp.from(Instant.parse("9999-12-31T00:00:00Z"));

    // ------------------------------------------------------------------------
    // CỤM DEPENDENCY (`private final`): Được tiêm qua constructor do `@RequiredArgsConstructor` sinh ra.
    // ------------------------------------------------------------------------
    private final TelemetryLogRepository telemetryLogRepository; // Kho dữ liệu chạy câu truy vấn phân trang trên bảng `telemetry_logs` khi người dùng xem lịch sử cảm biến.
    private final ActionLogRepository actionLogRepository; // Kho dữ liệu chạy câu truy vấn phân trang trên bảng `action_logs` khi người dùng xem lịch sử bật/tắt thiết bị.
    private final AclSecurityService securityService; // Dịch vụ kiểm tra ACL đa tầng (`validateDeviceAccess`) nhằm đảm bảo người dùng hiện tại có ít nhất quyền `READ` trên thiết bị được hỏi.
```

---

## 2. Hai hàm truy vấn chính: `getTelemetry` & `getActions`

```java
    // ========================================================================
    // CỤM HÀM NGHIỆP VỤ CHÍNH (`getTelemetry` & `getActions`)
    // Cả hai đều chạy trong `@Transactional(readOnly = true)` và tuân theo đúng 3 bước: Kiểm tra ACL -> Truy vấn phân trang an toàn -> Ánh xạ DTO.
    // ========================================================================

    @Override // Đánh dấu ghi đè phương thức `getTelemetry` từ interface `DeviceLogService` để trình biên dịch kiểm tra khớp chữ ký hàm.
    @Transactional(readOnly = true) // Mở giao dịch chỉ đọc (`readOnly = true`) để tối ưu kết nối DB và vô hiệu hóa cơ chế theo dõi thay đổi Entity (dirty checking) của Hibernate.
    public PageResponse<TelemetryLogResponse> getTelemetry( // Khai báo hàm tra cứu phân trang lịch sử cảm biến cho `deviceId` trong khoảng `[from, to]`, hỗ trợ lọc `offlineOnly`.
            UUID deviceId, Instant from, Instant to, boolean offlineOnly, UUID currentUserId, Pageable pageable) { // Nhận `currentUserId` từ JWT và `pageable` từ query params của `DeviceLogController`.
        // Bước 1 (Bảo mật & Tồn tại): Xác thực `currentUserId` có tối thiểu quyền `AccessLevel.READ` trên `deviceId`; do Entity `Device` có `@SQLRestriction("deleted_at IS NULL")`, thiết bị đã xóa mềm hoặc sai quyền sẽ ném 404/403 ngay tại đây.
        securityService.validateDeviceAccess(deviceId, currentUserId, AccessLevel.READ);
        // Bước 2 (Truy vấn DB): Gọi `findByDeviceAndRange` trên `TelemetryLogRepository`, chuẩn hóa hai đầu `[from, to]` qua `lower`/`upper` và ép sắp xếp mới nhất trước qua `newestFirst(pageable)`:
        Page<TelemetryLog> page = telemetryLogRepository.findByDeviceAndRange(
                deviceId, lower(from, to), upper(to), offlineOnly, newestFirst(pageable)); // Truyền `lower(from, to)` trước để bắt sớm lỗi `from > to` (400 `LOG_RANGE_INVALID`) và đảm bảo không truyền `null` xuống PostgreSQL.
        // Bước 3 (Chuyển đổi & Bọc chuẩn): Ánh xạ từng `TelemetryLog` trong `page` sang `TelemetryLogResponse` bằng method reference `this::toResponse`, rồi bọc qua `PageResponse.from(...)` giữ nguyên metadata phân trang.
        return PageResponse.from(page.map(this::toResponse));
    }

    @Override // Đánh dấu ghi đè phương thức `getActions` từ interface `DeviceLogService`.
    @Transactional(readOnly = true) // Mở giao dịch chỉ đọc (`readOnly = true`) cho luồng tra cứu lịch sử hành động điều khiển.
    public PageResponse<ActionLogResponse> getActions( // Khai báo hàm tra cứu phân trang nhật ký hành động (`action_logs`), bổ sung bộ lọc nguồn `actionType` (`ALL`, `MANUAL`, `AUTOMATED`).
            UUID deviceId, // Định danh thiết bị chấp hành cần xem lịch sử bật/tắt.
            Instant from, // Mốc thời gian bắt đầu lọc (UTC, có thể `null` nếu không giới hạn đầu dưới).
            Instant to, // Mốc thời gian kết thúc lọc (UTC, có thể `null` nếu không giới hạn đầu trên).
            boolean offlineOnly, // Nếu `true`, chỉ trả về các bản ghi hành động được đồng bộ bù sau khi Gateway mất mạng (`isSyncedFromOffline = true`).
            String actionType, // Chuỗi phân loại nguồn lệnh (`"ALL"`, `"MANUAL"`, `"AUTOMATED"`) nhận từ enum `ActionSource.name()` ở Controller.
            UUID currentUserId, // ID người dùng đã xác thực từ JWT để kiểm tra quyền truy cập thiết bị.
            Pageable pageable) { // Tham số phân trang (`page`, `size`) do Spring Data bind từ request HTTP.
        // Bước 1 (Bảo mật ACL): Kiểm tra quyền `AccessLevel.READ` của `currentUserId` trên `deviceId` trước khi chạm tới bảng `action_logs`, chặn triệt để lỗ hổng IDOR.
        securityService.validateDeviceAccess(deviceId, currentUserId, AccessLevel.READ);
        // Bước 2 (Truy vấn DB): Đẩy toàn bộ điều kiện lọc (`deviceId`, `[lower, upper]`, `offlineOnly`, `actionType`) xuống câu JPQL `findByDeviceAndRange` để PostgreSQL lọc trước khi `LIMIT/OFFSET` (tránh sai lệch số phần tử mỗi trang):
        Page<ActionLog> page = actionLogRepository.findByDeviceAndRange(
                deviceId, lower(from, to), upper(to), offlineOnly, actionType, newestFirst(pageable)); // Ép `newestFirst(pageable)` để bản ghi mới nhất luôn xuất hiện đầu tiên và bỏ qua `sort` không an toàn từ client.
        // Bước 3 (Chuyển đổi & Bọc chuẩn): Chuyển từng Entity `ActionLog` sang `ActionLogResponse` qua `this::toResponse` và đóng gói thành `PageResponse` trả cho `DeviceLogController`.
        return PageResponse.from(page.map(this::toResponse));
    }
```

---

## 3. Các hàm Helper chuẩn hóa thời gian, sắp xếp & ánh xạ DTO

```java
    // ========================================================================
    // CỤM HELPER 1: CHUẨN HÓA KHOẢNG THỜI GIAN & ÉP THỨ TỰ SẮP XẾP AN TOÀN (`lower`, `upper`, `newestFirst`)
    // Móc nối: Bảo vệ tầng Repository khỏi tham số `NULL`, chặn `from > to`, và chống tấn công/lỗi `PropertyReferenceException` qua tham số `sort`.
    // ========================================================================

    // Kiểm tra hợp lệ khoảng `[from, to]` và trả về `Timestamp` chặn dưới không bao giờ `null`:
    private Timestamp lower(Instant from, Instant to) {
        // Nếu người dùng truyền đủ cả hai mốc `from` và `to`, kiểm tra xem `from` có nằm sau `to` hay không (`from.isAfter(to)`):
        if (from != null && to != null && from.isAfter(to)) {
            // Ném ngoại lệ nghiệp vụ `AppException(ErrorCode.LOG_RANGE_INVALID)` (HTTP 400) ngay lập tức thay vì chạy một câu SQL vô nghĩa luôn trả rỗng.
            throw new AppException(ErrorCode.LOG_RANGE_INVALID);
        }
        // Nếu không truyền `from` (`from == null`), trả về hằng `MIN_TIME` (Epoch 1970) để giữ kiểu `Timestamp` khác `null` cho PostgreSQL; ngược lại chuyển `Instant` sang `Timestamp`.
        return from == null ? MIN_TIME : Timestamp.from(from);
    }

    // Chuẩn hóa mốc thời gian chặn trên `to` thành `Timestamp` không bao giờ `null`:
    private Timestamp upper(Instant to) {
        // Nếu `to == null` (người dùng muốn lấy tới hiện tại/không chặn trên), trả về `MAX_TIME` (năm 9999); ngược lại chuyển `Instant` sang `Timestamp`.
        return to == null ? MAX_TIME : Timestamp.from(to);
    }

    /** Log luôn mới nhất trước; bỏ qua sort từ client để không lộ thuộc tính nội bộ. */
    // Tạo lại đối tượng `PageRequest` chỉ giữ `pageNumber` và `pageSize` từ client, đồng thời ghi đè hoàn toàn tiêu chí `Sort`:
    private Pageable newestFirst(Pageable pageable) {
        // Ép sắp xếp giảm dần (`DESC`) theo cặp thuộc tính `("createdAt", "id")`: bỏ qua mọi `sort` lạ do client gửi (tránh HTTP 500 `PropertyReferenceException`) và dùng `"id"` làm khóa phụ để thứ tự phân trang luôn xác định khi 2 log trùng đúng mili-giây.
        return PageRequest.of(
                pageable.getPageNumber(), pageable.getPageSize(), Sort.by(Sort.Direction.DESC, "createdAt", "id")); // Giữ nguyên số trang và kích thước trang từ client, nhưng ghi đè cứng tiêu chí sắp xếp thành `createdAt DESC, id DESC`.
    }

    // ========================================================================
    // CỤM HELPER 2: ÁNH XẠ ENTITY -> RESPONSE DTO (`toResponse`)
    // Móc nối: Tách biệt Entity JPA khỏi cấu trúc JSON trả ra cho Frontend qua Builder pattern của Lombok.
    // ========================================================================

    // Chuyển đổi Entity `TelemetryLog` sang DTO `TelemetryLogResponse` (giữ các trường `camelCase` theo quy ước API):
    private TelemetryLogResponse toResponse(TelemetryLog log) {
        // Dùng Builder của `TelemetryLogResponse` để sao chép đầy đủ 5 thuộc tính cần thiết ra DTO phản hồi:
        return TelemetryLogResponse.builder()
                .id(log.getId()) // Gán UUID khóa chính của bản ghi nhật ký cảm biến để Frontend làm React `key` và định danh duy nhất.
                .deviceId(log.getDeviceId()) // Gán UUID thiết bị đã phát sinh bản ghi đo lường này.
                .payload(log.getPayload()) // Gán map JSONB `payload` chứa các chỉ số đo đạc thực tế (ví dụ `temperature`, `humidity`, `gas_ppm`, `light_lux`, `motion`).
                .isSyncedFromOffline(log.getIsSyncedFromOffline()) // Gán cờ boolean cho biết bản ghi này được gửi trực tiếp hay đồng bộ bù từ bộ nhớ đệm offline trên Gateway sau khi có mạng lại.
                .createdAt(log.getCreatedAt()) // Gán thời điểm đo thực tế của mẫu dữ liệu (đã chuẩn hóa mốc thời gian khi sync từ offline).
                .build(); // Hoàn tất khởi tạo đối tượng `TelemetryLogResponse` bất biến và trả về cho `page.map(...)`.
    }

    // Chuyển đổi Entity `ActionLog` sang DTO `ActionLogResponse` phục vụ hiển thị lịch sử điều khiển thiết bị:
    private ActionLogResponse toResponse(ActionLog log) {
        // Dùng Builder của `ActionLogResponse` để sao chép đầy đủ 7 thuộc tính lịch sử hành động:
        return ActionLogResponse.builder()
                .id(log.getId()) // Gán UUID khóa chính của bản ghi hành động điều khiển.
                .deviceId(log.getDeviceId()) // Gán UUID thiết bị chấp hành (`ACTUATOR`) nhận lệnh bật/tắt.
                .triggeredBy(log.getTriggeredBy()) // Gán UUID tác nhân gây ra lệnh (ID người dùng nếu `MANUAL` qua Web/App, ID Rule nếu `AUTOMATED`, hoặc `null` nếu bấm nút vật lý tại chỗ).
                .actionType(log.getActionType()) // Gán chuỗi phân loại nguồn thực thi (`"MANUAL"` hoặc `"AUTOMATED"`) để giao diện gắn nhãn phân biệt.
                .commandPayload(log.getCommandPayload()) // Gán map JSONB chứa nội dung lệnh điều khiển đã thực thi (ví dụ `{"power": "ON"}` hoặc `{"angle": 90}`).
                .isSyncedFromOffline(log.getIsSyncedFromOffline()) // Gán cờ boolean đánh dấu bản ghi hành động được đồng bộ bù từ Edge khi ngoại tuyến.
                .createdAt(log.getCreatedAt()) // Gán thời điểm thực thi lệnh điều khiển để sắp xếp dòng thời gian trên giao diện.
                .build(); // Hoàn tất khởi tạo đối tượng `ActionLogResponse` và trả về cho `page.map(...)`.
    }
}
```
