# Phân tích năng lượng & Nhật ký · B11 / F06

**B11** là hệ thống backend tính toán thời gian chạy thực tế, sản lượng điện ước tính (kWh) và tiền điện theo ngày từ lịch sử điều khiển, đi cùng **B06** để tra cứu Nhật ký hành động và cảm biến. **F06** là trang `/energy` kết nối hai luồng này: hiển thị thẻ tổng hợp, biểu đồ đường SVG theo ngày, bảng xếp hạng thiết bị kèm bộ đếm từng giây tại chỗ và tab Nhật ký có bộ lọc ngày/nguồn/offline.

Đọc Backend từ nguồn sinh dữ liệu và PostgreSQL đến REST Controller. Sau đó đọc Frontend từ hàm chuẩn hóa đến trang điều phối `EnergyPage`. Cuối Frontend 5 có ba luồng end-to-end để bạn ghép cả tuyến lại và tập demo phản biện.

## Backend 1 · Nguồn dữ liệu hành động, bảng thống kê ngày và lưu ý CSDL

Bắt đầu ở PostgreSQL và chuỗi sự kiện gốc để biết **một con số kWh hiện trên màn hình thực chất sinh ra từ đâu**. Nếu chỉ nghe tên bảng `daily_energy_usage`, nhiều người tưởng hệ thống đọc trực tiếp từ công tơ điện hay cảm biến dòng INA219. Dự án này không làm vậy. Ta sẽ giữ hai câu hỏi xuyên suốt bài này. Một là **vì sao không có đồng hồ đo điện mà hệ thống vẫn tính được kWh và tiền điện**. Hai là **nếu xóa phòng hoặc xóa thiết bị, lịch sử điện năng có bị xóa dây chuyền mất sạch không**.

### Trước hết: hệ thống lấy gì để đo điện?

Vì phần cứng ESP32 điều khiển Relay, Quạt, Bơm, Còi, Servo không gắn cảm biến công suất thực, Backend sử dụng công thức **ước lượng theo thời gian bật thực tế**:

1. Mỗi lần thiết bị nhận lệnh bật/tắt hoặc báo trạng thái mới về, hệ thống ghi một dòng vào bảng `action_logs`.
2. Mỗi thiết bị có công suất định mức (Watt) lấy theo thứ tự ưu tiên: ghi đè riêng của thiết bị → thuộc tính JSON → công suất mẫu (`DeviceTemplate`).
3. Cuối ngày (hoặc tính trực tiếp cho ngày hôm nay), Backend ghép từng cặp `ON → OFF` trong `action_logs` để ra tổng số giây chạy (`runtime_seconds`), rồi nhân với công suất Watt và đơn giá điện của ngôi nhà (`systems.electricity_price_per_kwh`).

```text
Người dùng bấm / Rule kích hoạt / ESP32 đồng bộ bù offline
    ↓
Ghi một dòng vào action_logs (kèm action_type = MANUAL/AUTOMATED, payload, created_at)
    ↓
ActionLogRuntimeCalculator ghép cặp ON → OFF trong ngày → runtime_seconds
    ↓
EnergyMetricSupport.calculateKwh(runtime_seconds, effective_watts) → total_kwh
    ↓
Lưu vào bảng tổng hợp daily_energy_usage (kèm estimated_cost theo đơn giá hệ thống)
```

### Bốn nguồn ghi log vào `action_logs` và `telemetry_logs`

Không phải chỉ lúc bấm nút trên web mới sinh `action_logs`. Mở bốn vị trí ghi log sau để thấy đủ bức tranh:

| Nguồn ghi log | Vị trí trong code | Ghi gì và chú ý gì? |
|---|---|---|
| Lệnh từ Web/App | `DeviceServiceImpl.sendCommand()` | Tạo `ActionLog` với `actionType = "MANUAL"`, `triggeredBy = currentUserId`, `isSyncedFromOffline = false`. |
| Phần cứng tự đổi trạng thái | `DeviceServiceImpl.recordHardwareReportedActionIfChanged()` | Khi ESP32 gửi telemetry báo trạng thái công tắc thực tế khác trước (ví dụ bấm nút vật lý trên mạch), tạo `ActionLog` với `actionType = "MANUAL"`, `triggeredBy = null`. |
| Luật tự động (Cloud Rule) | `JdbcRuleActionExecutor.execute()` | Khi rule kích hoạt thiết bị, ghi `ActionLog` với `actionType = "AUTOMATED"`, `triggeredBy = ruleId`. |
| Đồng bộ bù Offline từ Flash | `EdgeSyncServiceImpl.processChunk()` | Khi Gateway có mạng lại và đẩy các chunk `BOOT_SESSION`, Backend nội suy `createdAt = bootStartedAt + offsetMs`, đánh dấu `isSyncedFromOffline = true`, tránh trùng qua `(boot_session_id, seq)`, rồi **tự gọi `energyService.calculateDailyEnergyForDeviceAndDate`** cho từng cặp `(deviceId, recordDate)` bị ảnh hưởng. |

Điểm rất hay ở nguồn thứ tư: nếu Gateway mất Wi-Fi 4 tiếng và rule trên ESP32 tự bật máy bơm chạy tại chỗ, sau khi có mạng lại Gateway gửi chunk đồng bộ bù lên Cloud; hệ thống không chỉ chèn `ActionLog` quá khứ mà còn tính lại ngay dòng `daily_energy_usage` của ngày hôm đó.

### Chuỗi 6 file migration hình thành lược đồ Energy & Nhật ký

| File migration | Thay đổi chính trên PostgreSQL | Vì sao phải bổ sung? |
|---|---|---|
| `V2__Init_IoT_Core.sql` | Tạo `device_templates` (`rated_power_watts`), `devices`, `action_logs`, `telemetry_logs`, `daily_energy_usage` (`UNIQUE(device_id, record_date)`). | Khởi tạo khung dữ liệu lõi của IoT và bảng tổng hợp theo ngày. |
| `V20260923200000__...` | Siết `rated_power_watts NOT NULL DEFAULT 0`, chuẩn hóa `devices.space_id` và `devices.deleted_at`. | Đảm bảo phép nhân công suất không vướng `NULL` và hỗ trợ xóa mềm thiết bị. |
| `V20261021123238__add_energy_indexes_and_timestamps.sql` | Thêm `created_at`, `updated_at`, `uq_daily_energy_device_date` và chỉ mục tìm kiếm trên `daily_energy_usage`. | Chuẩn hóa audit timestamp và tra cứu theo khoảng ngày. |
| `V20261022100000__...` | Thêm `boot_session_id`, `seq`, `is_synced_from_offline` cùng partial unique index và index `(device_id, created_at DESC)` cho `action_logs` và `telemetry_logs`. | Chống ghi trùng chunk khi ESP32 gửi bù và tăng tốc truy vấn trang Nhật ký. |
| `V20261022123000__...` | Thêm `systems.electricity_price_per_kwh` (`DEFAULT 2500.00`), `devices.power_override_watts`, `devices.max_on_minutes`, `daily_energy_usage.runtime_seconds`, `auto_runtime_seconds`. | Nâng cấp từ chỉ lưu `total_kwh` sang theo dõi chi tiết giây chạy Thủ công/Tự động, cảnh báo quên tắt và đơn giá theo từng nhà. |
| `V20261130093000__add_deleted_at_to_spaces.sql` | Thêm `spaces.deleted_at` để xóa mềm Space. | Giữ lại lịch sử `daily_energy_usage` của thiết bị đã xóa khi người dùng dọn dẹp phòng cũ. |

Mở `V20261022100000` và `V20261022123000` để đọc các câu SQL then chốt:

```sql
CREATE UNIQUE INDEX uq_action_logs_boot_session_seq
    ON action_logs (boot_session_id, seq)
    WHERE boot_session_id IS NOT NULL AND seq IS NOT NULL;

ALTER TABLE systems
    ADD COLUMN IF NOT EXISTS electricity_price_per_kwh NUMERIC(12, 2) NOT NULL DEFAULT 2500.00;

ALTER TABLE daily_energy_usage
    ADD COLUMN IF NOT EXISTS runtime_seconds BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS auto_runtime_seconds BIGINT NOT NULL DEFAULT 0;
```

| Phần SQL | Đọc thành lời |
|---|---|
| `WHERE boot_session_id IS NOT NULL AND seq IS NOT NULL` | **Partial unique index**: chỉ áp dụng ràng buộc duy nhất cho các bản ghi đồng bộ bù từ Flash. Hàng ngàn bản ghi online bình thường có `boot_session_id = NULL` sẽ không bị chặn hay đụng nhau. |
| `electricity_price_per_kwh NUMERIC(12, 2) DEFAULT 2500.00` | Mỗi System lưu đơn giá riêng (mặc định `2500` đồng/kWh) bằng kiểu thập phân cố định thay vì `DOUBLE`. |
| `runtime_seconds`, `auto_runtime_seconds` | Lưu trực tiếp tổng giây chạy và số giây do Rule tự động kích hoạt ngay trên bảng ngày; số giây Thủ công được suy ra bằng `runtime_seconds - auto_runtime_seconds`. |

### Hai lưu ý thực tế trong lược đồ CSDL cần nói rõ khi phản biện

1. **Chỉ mục trùng trên `daily_energy_usage`:** Trong `V20261021123238`, bảng `daily_energy_usage` vừa có ràng buộc `UNIQUE uq_daily_energy_device_date (device_id, record_date)`, vừa tạo thêm chỉ mục thường `idx_daily_energy_device_date (device_id, record_date)`. Trong PostgreSQL, mọi `UNIQUE` constraint tự động tạo sẵn một B-Tree index ngầm, nên hai index trùng cặp cột khiến DB phải cập nhật hai lần khi ghi. Khi bảo vệ có thể thẳng thắn nhận ra đây là phần thừa có thể gộp/dọn bằng migration sau.
2. **Khi chuyển thiết bị sang nhà khác:** `daily_energy_usage` lưu `device_id` và `record_date`, **không lưu `system_id`**. Khi báo cáo theo nhà chạy, Backend lấy danh sách `device_id` theo phòng hiện tại của nhà. Vì thế nếu một bóng đèn từng tiêu thụ điện ở Nhà A tháng trước rồi bạn tháo nó chuyển sang Nhà B, báo cáo tháng trước của Nhà B sẽ gộp cả phần điện quá khứ của bóng đèn đó. Cách thiết kế này hợp lý khi coi báo cáo là *“lịch sử tiêu thụ của các thiết bị đang thuộc nhà này”*, còn nếu hiểu là *“điện thực sự phát sinh tại địa điểm Nhà A trong tháng đó”* thì lược đồ thiếu cột `system_id` snapshot theo ngày.

### Kiến thức mới · `@PrePersist` tùy biến trên `ActionLog` và múi giờ JVM

Nhìn vào `ActionLog.java` và `TelemetryLog.java` trong `modules/telemetry/actionlog/` và `telemetrylog/`, ta thấy hai entity này **không kế thừa `BaseEntity`**, không dùng `@CreationTimestamp`, mà viết tay:

```java
@PrePersist
protected void onCreate() {
    if (this.createdAt == null) {
        this.createdAt = new Timestamp(System.currentTimeMillis());
    }
}
```

Tại sao không dùng `@CreationTimestamp`? Vì nếu dùng `@CreationTimestamp`, Hibernate luôn ghi đè thời gian lúc `INSERT`. Khi Gateway rớt mạng lúc `14:00` rồi `18:00` mới có Wi-Fi gửi bù log lúc `14:05`, `EdgeSyncServiceImpl` đặt sẵn `createdAt = bootStartedAt + offsetMs` trước khi gọi `save()`. Nhờ kiểm tra `if (this.createdAt == null)`, `@PrePersist` **giữ nguyên mốc thời gian quá khứ** do ESP32 ghi nhận. Ngược lại, khi bấm nút online bình thường, `createdAt` chưa gán (`null`), JPA tự điền `System.currentTimeMillis()`.

Cũng chú ý cách hệ thống khóa múi giờ: `PlatformApplication.java` gọi `TimeZone.setDefault(TimeZone.getTimeZone("Asia/Ho_Chi_Minh"))` ở cả `main()` lẫn `@PostConstruct`, để mọi phép `LocalDate.now()`, `Timestamp.valueOf(date.atStartOfDay())` đều cắt ngày đúng theo ranh giới `00:00:00` giờ Việt Nam (`UTC+7`) dù server chạy Docker mặc định UTC. Đồng thời, annotation `@EnableScheduling` hiện đang đặt trên `TelegramServiceImpl.java`, nhưng trong Spring Boot annotation này kích hoạt bộ lập lịch cho **toàn bộ ứng dụng**, nhờ đó `@Scheduled(cron = "0 5 0 * * *")` trên `EnergyServiceImpl` tự động chạy lúc 00:05 sáng mỗi ngày.

| Entity | Bảng DB | Điểm ánh xạ cần nhớ |
|---|---|---|
| `DailyEnergyUsage` | `daily_energy_usage` | Không kế thừa `BaseEntity`; `totalKwh` có `precision = 12, scale = 4`; `estimatedCost` có `precision = 15, scale = 2`; `createdAt`/`updatedAt` tự cập nhật bằng `@CreationTimestamp`/`@UpdateTimestamp` của Hibernate. |
| `ActionLog` | `action_logs` | `commandPayload` ánh xạ `Map<String, Object>` vào cột `JSONB` qua `@JdbcTypeCode(SqlTypes.JSON)`; có `triggeredBy`, `actionType`, `bootSessionId`, `seq`, `isSyncedFromOffline`. |
| `TelemetryLog` | `telemetry_logs` | Tương tự `ActionLog` với cột `payload JSONB` lưu số đo `temperature`, `humidity`, `gas_ppm`, `light_lux`, `motion`. |

### Câu 1. Vì sao `spaces` cũng phải chuyển sang xóa mềm bằng `deleted_at` để phục vụ Energy?

Nếu xóa phòng bằng `DELETE FROM spaces`, khóa ngoại `ON DELETE CASCADE` hoặc liên kết con sẽ kéo mất thiết bị đang gắn trong phòng, và khi `devices` mất thì `daily_energy_usage` tham chiếu thiết bị đó cũng mất theo (hoặc mất ngữ cảnh tên thiết bị/tên phòng trong báo cáo). Khi `spaces` dùng xóa mềm `deleted_at` kết hợp với `devices.deleted_at`, người dùng dọn một phòng trống hoặc thay thế thiết bị cũ xong vẫn xem lại được chi phí điện cả tháng mà không bị hụt số liệu lịch sử.

## Backend 2 · Repository tổng hợp, lọc log và đọc dữ liệu đã xóa mềm

Bài trước giải thích cách dữ liệu được giữ lại bằng xóa mềm và `JSONB`. Bài này trả lời hai câu hỏi tiếp theo. Một là **làm sao báo cáo điện năng vẫn nhìn thấy thiết bị đã xóa mềm khi Hibernate tự gắn `WHERE deleted_at IS NULL` lên mọi truy vấn**. Hai là **làm sao tra cứu Nhật ký với nhiều bộ lọc tùy chọn mà PostgreSQL không báo lỗi thiếu kiểu tham số**.

### 1. Truy vấn vượt `@SQLRestriction` để giữ lịch sử đã xóa mềm

Trên `Space.java` và `Device.java`, Hibernate đều đặt `@SQLRestriction("deleted_at IS NULL")`. Khi gọi `deviceRepository.findBySpaceIdIn(...)` bình thường, Hibernate tự động chèn điều kiện lọc dòng chưa xóa, làm biến mất hoàn toàn các thiết bị cũ từng chạy tốn điện đầu tháng.

Để giải quyết, `SpaceRepository` và `DeviceRepository` cung cấp cặp hàm Native SQL:

```java
@Query(value = "SELECT * FROM spaces WHERE system_id = :systemId", nativeQuery = true)
List<Space> findAllBySystemIdIncludeDeleted(@Param("systemId") UUID systemId);

@Query(value = "SELECT * FROM devices WHERE space_id IN :spaceIds", nativeQuery = true)
List<Device> findBySpaceIdInIncludeDeleted(@Param("spaceIds") Collection<UUID> spaceIds);
```

| Điểm kỹ thuật | Đọc thành lời |
|---|---|
| `nativeQuery = true` | Bảo Spring Data gửi câu SQL thuần xuống PostgreSQL thay vì dùng trình sinh JPQL của Hibernate. Vì thế Hibernate **không tự chèn** `AND deleted_at IS NULL` nữa. |
| Dùng cho ai? | `EnergyServiceImpl` gọi qua hai helper `findSpacesForEnergyReport()` và `findDevicesForEnergyReport()` để lấy **cả thiết bị còn sống lẫn thiết bị đã gỡ** có phát sinh điện trong kỳ. Trong khi đó `DeviceLogServiceImpl` gọi `AclSecurityService.validateDeviceAccess()` đi qua ORM bình thường, nên xem Nhật ký trực tiếp của thiết bị đã xóa mềm sẽ trả `404`. |

### 2. Tổng hợp thống kê trong `DailyEnergyUsageRepository`

Thay vì kéo hàng ngàn dòng `DailyEnergyUsage` về Java rồi `for` để cộng, `DailyEnergyUsageRepository` dùng JPQL `SUM` ngay tại PostgreSQL và ánh xạ thẳng vào **3 Interface Projection**:

```java
@Query("""
    SELECT COALESCE(SUM(u.runtimeSeconds), 0) AS runtimeSeconds,
           COALESCE(SUM(u.autoRuntimeSeconds), 0) AS autoRuntimeSeconds,
           COALESCE(SUM(u.totalKwh), 0) AS totalKwh,
           COALESCE(SUM(u.estimatedCost), 0) AS estimatedCost
    FROM DailyEnergyUsage u
    WHERE u.deviceId IN :deviceIds
      AND u.recordDate BETWEEN :from AND :to
""")
UsageSummaryProjection aggregateSummaryByDeviceIds(
        @Param("deviceIds") Collection<UUID> deviceIds,
        @Param("from") LocalDate from,
        @Param("to") LocalDate to);
```

| Hàm Repository | Trả về | Nhiệm vụ chính |
|---|---|---|
| `aggregateSummaryByDeviceIds` | `UsageSummaryProjection` | Cộng gộp toàn bộ thời gian chạy, giờ tự động, kWh và chi phí của cả hệ thống trong khoảng ngày `[from, to]`. |
| `aggregateDeviceUsageByDeviceIds` | `List<DeviceUsageAggregationProjection>` | Thêm `GROUP BY u.deviceId` để cộng dồn theo từng thiết bị phục vụ bảng xếp hạng. |
| `aggregateDailyByDeviceIds` | `List<DailyEnergyProjection>` | Thêm `GROUP BY u.recordDate ORDER BY u.recordDate ASC` để tạo chuỗi thời gian theo từng ngày cho biểu đồ. |
| `findByDeviceIdAndRecordDate` | `Optional<DailyEnergyUsage>` | Lấy đúng dòng của một thiết bị trong một ngày cụ thể (dùng khi upsert trong job đêm và khi trừ số DB hôm nay để thay bằng số live). |

Ngoài ra trong `DailyEnergyUsageRepository` còn hai hàm `sumKwhByDeviceIdAndDateRange` và `sumKwhByDeviceIdsAndDateRange` từ giai đoạn đầu hiện không còn nơi nào gọi.

### Kiến thức mới · `COALESCE` và Spring Data Interface Projection

- **Interface Projection:** Khi JPQL chỉ cần 4 con số `SUM(...)`, ta khai báo một Java interface như `UsageSummaryProjection` chỉ có các getter `getRuntimeSeconds()`, `getTotalKwh()`, rồi đặt alias trong `SELECT ... AS runtimeSeconds` khớp đúng tên getter. Spring Data tự tạo proxy hứng kết quả thay vì phải dựng cả `Entity` hay viết `new SomeDto(...)` dài dòng.
- **`COALESCE(SUM(...), 0)`:** Nếu một nhà vừa tạo chưa có bản ghi nào trong `daily_energy_usage`, phép toán `SUM(...)` của SQL trả về `NULL`, không phải `0`. `COALESCE(..., 0)` ép `NULL` thành `0` ngay trong PostgreSQL để tầng Service tránh `NullPointerException` khi cộng trừ `BigDecimal`.

### 3. Lọc Nhật ký đa điều kiện trong `ActionLogRepository` & `TelemetryLogRepository`

Mở `ActionLogRepository.java` để đọc câu truy vấn chính của màn Nhật ký (đã cập nhật sau đợt merge Notification vừa qua):

```java
@Query("SELECT l FROM ActionLog l WHERE l.deviceId = :deviceId "
        + "AND l.createdAt >= :from AND l.createdAt <= :to "
        + "AND (:offlineOnly = false OR l.isSyncedFromOffline = true) "
        + "AND (:actionType = 'ALL' OR l.actionType = :actionType)")
Page<ActionLog> findByDeviceAndRange(
        @Param("deviceId") UUID deviceId,
        @Param("from") Timestamp from,
        @Param("to") Timestamp to,
        @Param("offlineOnly") boolean offlineOnly,
        @Param("actionType") String actionType,
        Pageable pageable);
```

| Chi tiết JPQL | Đọc thành lời |
|---|---|
| `l.createdAt >= :from AND l.createdAt <= :to` | Không bao giờ truyền `:from = null` hay `:to = null` vào PostgreSQL vì driver JDBC/Postgres dễ ném lỗi *could not determine data type of parameter*. Service luôn thay `null` bằng `MIN_TIME` (`1970-01-01`) và `MAX_TIME` (`9999-12-31`). |
| `(:offlineOnly = false OR l.isSyncedFromOffline = true)` | Khi `offlineOnly = false`, điều kiện vế trái luôn đúng nên trả mọi log; khi `true`, chỉ giữ log đồng bộ bù từ Flash. |
| `(:actionType = 'ALL' OR l.actionType = :actionType)` | Cho phép lọc trực tiếp `ALL`, `MANUAL` hoặc `AUTOMATED` trên server trước khi phân trang `Pageable`, nhờ vậy trang 0 luôn đủ `size` dòng khớp bộ lọc thay vì tải về rồi mới lọc rỗng trên trình duyệt. |
| Hai hàm dùng cho thuật toán tính giờ | `findFirstByDeviceIdAndCreatedAtLessThanOrderByCreatedAtDesc` tìm **trạng thái cuối cùng trước 00:00:00** (để biết đèn có đang bật vắt qua nửa đêm không); `findByDeviceIdAndCreatedAtBetweenOrderByCreatedAtAsc` lấy toàn bộ log trong ngày tăng dần theo giờ. |
| Chống trùng khi sync chunk | `findExistingSeqs(bootSessionId, seqs)` giúp `EdgeSyncServiceImpl` biết `seq` nào đã lưu trước khi chèn chunk bù mới. |

`TelemetryLogRepository` có câu `findByDeviceAndRange` tương tự (không có lọc `:actionType`). Chú ý một chi tiết tinh tế: từ khóa `BETWEEN` trong SQL **bao gồm cả hai đầu mút** (`>= startOfDay AND <= endOfDay`). Nghĩa là nếu có một log mang dấu thời gian đúng `00:00:00.000`, nó có thể xuất hiện ở cả hai truy vấn của ngày trước và ngày sau nếu ranh giới là `date.plusDays(1).atStartOfDay()`.

### Câu 2. Nếu lọc `actionType = AUTOMATED` ở Frontend sau khi gọi API phân trang 30 dòng thì hỏng ở đâu?

Nếu Backend trả trang 0 gồm 30 bản ghi gần nhất (trong đó 29 dòng là `MANUAL`, chỉ có 1 dòng `AUTOMATED`) rồi Frontend mới lọc mảng tại chỗ, người dùng sẽ chỉ thấy đúng 1 dòng trên trang 1 dù trong DB vẫn còn hàng chục dòng `AUTOMATED` nằm ở trang 2, 3. Đưa điều kiện `(:actionType = 'ALL' OR l.actionType = :actionType)` vào thẳng `WHERE` của JPQL bảo đảm **SQL lọc xong rồi mới `LIMIT/OFFSET`**, nên mỗi trang luôn đầy đủ dữ liệu khớp bộ lọc và `totalPages` trả về mới chính xác.

## Backend 3 · Hợp đồng DTO: vì sao Energy dùng `snake_case` còn Log dùng `camelCase`?

Repository trả về Entity và Projection nội bộ; trước khi ra khỏi Controller, dữ liệu đi qua DTO. Nếu mở DevTools Network khi đang đứng ở trang `/energy`, bạn sẽ thấy một hiện tượng rất đáng chú ý: **API thống kê điện trả về `total_kwh`, `runtime_seconds`, còn API Nhật ký ngay ở tab bên cạnh lại trả về `createdAt`, `actionType`**. Bài này giải thích toàn bộ hợp đồng DTO hai phía và một lỗi tiềm ẩn cần biết trên bộ DTO cũ.

### 1. Bảng đối chiếu toàn bộ DTO của B11 (Energy) và B06 (LogQuery)

| Module & File | Vai trò | Quy ước JSON | Điểm quan trọng cần nhớ |
|---|---|---|---|
| `EnergySummaryResponse` | Thẻ tổng quan cả nhà (`GET /energy/summary`) | `snake_case` qua `@JsonProperty` | Gồm 14 trường: `system_id`, `system_name`, `from_date`, `to_date`, `total_runtime_seconds`, `formatted_runtime`, `auto_runtime_seconds`, `manual_runtime_seconds`, `auto_runtime_percentage`, `total_kwh`, `estimated_cost`, `electricity_price_per_kwh`, `currency` (`"VND"`), `is_estimated` (`true`). |
| `DeviceUsageResponse` | Từng dòng thiết bị (`GET /energy/devices`) | `snake_case` qua `@JsonProperty` | Gồm **17 trường**: `device_id`, `device_name`, `space_id`, `space_name`, `rated_power_watts`, `power_override_watts`, `effective_watts`, `runtime_seconds`, `formatted_runtime`, `auto_runtime_seconds`, `manual_runtime_seconds`, `total_kwh`, `estimated_cost`, `is_currently_on`, `current_on_duration_seconds`, `max_on_minutes`, `is_over_runtime_alert`. |
| `DailyUsagePoint` | Từng điểm ngày vẽ biểu đồ (`GET /energy/daily`) | `snake_case` qua `@JsonProperty` | Gồm 7 trường: `date`, `runtime_seconds`, `formatted_runtime`, `auto_runtime_seconds`, `manual_runtime_seconds`, `total_kwh`, `estimated_cost`. |
| `DailyEnergyUsageRequest` / `Response` | DTO CRUD quản trị (`/api/v1/daily-energy-usages`) | `snake_case` qua `@JsonProperty` | Request có `@NotNull` cho `deviceId`, `recordDate`, `totalKwh` và `@DecimalMin("0.0")` cho `totalKwh` (`device_id`, `record_date`, `runtime_seconds`, `auto_runtime_seconds`, `total_kwh`, `estimated_cost`). Đi cùng `DailyEnergyUsageMapper` để map Entity ↔ DTO. |
| `DeviceEnergyResponse` / `DeviceEnergySummary` / `SystemEnergyResponse` | Bộ DTO cũ (backward compatibility) | `snake_case` qua `@JsonProperty` | Đánh dấu legacy cho `GET /api/v1/devices/{id}/energy` và `GET /api/v1/systems/{systemId}/energy`. Trong code hiện tại `DeviceEnergyResponse.deviceName` và `DeviceEnergySummary.spaceName` không được điền nên trả **`null`**. |
| `ActionLogResponse` | Nhật ký điều khiển (`GET /devices/{id}/actions`) | `camelCase` (mặc định Jackson) | `id`, `deviceId`, `triggeredBy`, `actionType`, `commandPayload`, `isSyncedFromOffline`, `createdAt`. |
| `TelemetryLogResponse` | Nhật ký cảm biến (`GET /devices/{id}/telemetry`) | `camelCase` (mặc định Jackson) | `id`, `deviceId`, `payload`, `isSyncedFromOffline`, `createdAt`. |

### 2. So sánh trực diện hai JSON trả về cho cùng trang `/energy`

```json
// GET /api/v1/energy/devices?systemId=...
[
  {
    "device_id": "a1b2...",
    "device_name": "Đèn phòng khách",
    "space_name": "Phòng khách",
    "effective_watts": 60.00,
    "runtime_seconds": 9000,
    "formatted_runtime": "2h 30m",
    "auto_runtime_seconds": 3600,
    "manual_runtime_seconds": 5400,
    "total_kwh": 0.1500,
    "estimated_cost": 375.00,
    "is_currently_on": true,
    "current_on_duration_seconds": 1842,
    "max_on_minutes": 120,
    "is_over_runtime_alert": false
  }
]
```

```json
// GET /api/v1/devices/{id}/actions?page=0&size=30
{
  "content": [
    {
      "id": "f9e8...",
      "deviceId": "a1b2...",
      "triggeredBy": "7c11...",
      "actionType": "MANUAL",
      "commandPayload": { "power": "ON" },
      "isSyncedFromOffline": false,
      "createdAt": "2026-12-03T15:20:10.123+00:00"
    }
  ],
  "page": 0,
  "size": 30,
  "totalElements": 1,
  "totalPages": 1
}
```

### Kiến thức mới · `@JsonProperty` thắng chiến lược đặt tên mặc định

Mặc định Spring Boot cấu hình Jackson serializes mọi field Java (`totalKwh`) sang `camelCase` (`totalKwh`). Tuy nhiên, trên các DTO thuộc task **B11** (`EnergySummaryResponse`, `DeviceUsageResponse`, `DailyUsagePoint`), nhóm tác giả gắn `@JsonProperty("total_kwh")` trực tiếp lên từng trường để giữ đúng hợp đồng API snake_case thống nhất giữa Backend–Frontend–tài liệu đặc tả. Khi có `@JsonProperty("...")` tường minh, Jackson dùng đúng tên trong chuỗi thay vì quy tắc `camelCase`.

Trong khi đó, `ActionLogResponse` và `TelemetryLogResponse` thuộc task **B06** (LogQuery) phát triển trước, không đặt `@JsonProperty`, nên xuất ra `camelCase` (`createdAt`, `isSyncedFromOffline`). Đây là lý do ở Frontend 1 lát nữa ta sẽ gặp hai hàm `normalizeActionLogItem` và `normalizeTelemetryLogItem` đọc phòng thủ cả hai kiểu tên trường để UI không bao giờ bị `undefined`.

### Câu 3. Vì sao DTO B11 lại tính riêng `auto_runtime_seconds` và `manual_runtime_seconds`?

Con số tổng `total_kwh` chỉ trả lời “tốn bao nhiêu tiền”, chưa trả lời được giá trị của nền tảng IoT thông minh: **hệ thống tự động hóa (Rule) gánh hộ người dùng bao nhiêu phần trăm thời gian vận hành thiết bị**. Nhờ tách `auto_runtime_seconds` ngay từ `ActionLog.actionType` và `DailyEnergyUsage`, giao diện vẽ được tỷ lệ tự động (`auto_runtime_percentage`) và tách riêng đường Tự động trên biểu đồ ngày.

**Cách trả lời khi bảo vệ.** “Module Energy B11 dùng `@JsonProperty` để cố định hợp đồng `snake_case` trên 3 DTO chính (`EnergySummaryResponse`, `DeviceUsageResponse` 17 trường, `DailyUsagePoint`) lẫn các DTO legacy/CRUD, còn module LogQuery B06 dùng `camelCase` mặc định của Jackson; phía Frontend đã có lớp `normalize` đọc đồng thời cả hai định dạng.”

## Backend 4 · Thuật toán ghép ON/OFF, kWh, chi phí động, dịch vụ Nhật ký và lập lịch đêm

Đây là trái tim nghiệp vụ của toàn bộ trang `/energy`. Nếu người dùng bật một bóng đèn từ `23:00` hôm qua sang `02:30` sáng nay, hay Gateway mất điện giữa lúc đèn đang sáng, rồi giữa tháng bạn lại đổi giá điện của ngôi nhà từ `2.500đ` lên `3.000đ/kWh`, tầng Service phải xử lý trọn vẹn cả ba tình huống đó. Ta giữ ba câu hỏi xuyên suốt bài này: **(1) Một phiên bật vắt qua nửa đêm được cắt theo ngày và đếm chuỗi liên tục ra sao?** **(2) Nếu Gateway offline khi đèn đang bật, làm sao tránh tính oan 24 giờ?** **(3) Tại sao cronjob `00:05` và catch-up 7 ngày khi khởi động có hành vi transaction hoàn toàn khác nhau?**

### 1. Bộ ba lớp trợ giúp tính toán (Support & Calculator)

Trước khi đọc `EnergyServiceImpl`, hãy nắm chắc ba lớp thuần (*pure logic*, không đụng DB) nằm trong `modules/telemetry/energy/support/` và `energy/`:

#### a) `EnergyCommandClassifier` — Nhận diện ON, OFF và nguồn Tự động

```java
private static final Set<String> POWER_KEYS = Set.of("power", "state", "status", "switch", "alert");
private static final Set<String> ON_VALUES  = Set.of("ON", "TRUE", "1", "BEEP", "OPEN", "ACTIVE");
private static final Set<String> OFF_VALUES = Set.of("OFF", "FALSE", "0", "SILENT", "CLOSE", "CLOSED", "INACTIVE");
```

- Với Relay, Đèn, Quạt, Bơm, Còi: hàm `isPowerOnCommand` / `isPowerOffCommand` duyệt 5 khóa `POWER_KEYS`, chuẩn hóa chuỗi về chữ hoa rồi đối chiếu `ON_VALUES` / `OFF_VALUES`.
- Với Servo (cửa/rèm): đọc khóa `"angle"` — `Double.parseDouble(...) > 0` coi là **ON** (đang mở), `<= 0` coi là **OFF** (đóng).
- Hàm `isAutomated(actionType)` trả `true` nếu `actionType` là `"AUTOMATED"` hoặc bắt đầu bằng `"RULE"`.

#### b) `EnergyMetricSupport` — Chọn công suất 4 tầng và công thức tính kWh

```java
// Thứ tự ưu tiên xác định công suất thực tế (Watts) của một thiết bị:
// 1. Device.powerOverrideWatts (> 0)
// 2. Device.attributes với các key: "ratedPowerWatts", "rated_power_watts", "powerWatts", "power"
// 3. DeviceTemplate.ratedPowerWatts (> 0)
// 4. Mặc định 0 W
public static BigDecimal calculateKwh(long runtimeSeconds, BigDecimal effectiveWatts) {
    if (runtimeSeconds <= 0L || effectiveWatts == null || effectiveWatts.compareTo(BigDecimal.ZERO) <= 0) {
        return BigDecimal.ZERO.setScale(4, RoundingMode.HALF_UP);
    }
    double hoursOn = runtimeSeconds / 3600.0;
    return BigDecimal.valueOf((hoursOn * effectiveWatts.doubleValue()) / 1000.0)
            .setScale(4, RoundingMode.HALF_UP);
}
```

Công thức chuẩn hóa ở đây là:

$$\text{kWh} = \frac{\text{runtimeSeconds}}{3600} \times \frac{\text{effectiveWatts}}{1000}$$

Kết quả được làm tròn `4` chữ số thập phân (`HALF_UP`). Hàm `resolveUnitPrice(system)` trả `system.getElectricityPricePerKwh()` nếu `> 0`, ngược lại mặc định `2500` đồng. Hàm `formatRuntime(seconds)` format thành `"0h 00m"` hoặc `"2h 30m 15s"`.

#### c) `EnergyCostCalculator` — Tính tiền theo đơn giá phẳng (Flat-rate)

`EnergyCostCalculator.calculateCost(kwh, unitPrice)` nhân `totalKwh * unitPrice` và làm tròn `2` chữ số thập phân (`HALF_UP`). Trong module còn class `EvnTariffCalculator` trả bậc thang EVN stub (`@Deprecated`) — hệ thống thực tế **không tính bậc thang lũy tiến**, mà dùng đơn giá phẳng theo từng nhà để giải thích minh bạch cho người dùng cuối.

### 2. Đọc chậm `ActionLogRuntimeCalculator.pairDayLogs()` + hai ví dụ tính tay

Mở `modules/telemetry/energy/support/ActionLogRuntimeCalculator.java`. Đây là trái tim thuật toán ghép cặp `ON → OFF` cho một thiết bị trong một ngày `date`:

```java
boolean hasPriorOn = lastPriorLog.isPresent()
        && EnergyCommandClassifier.isPowerOnCommand(lastPriorLog.get().getCommandPayload());
if ((dayLogs != null && !dayLogs.isEmpty()) || hasPriorOn) {
    boolean currentlyOn = false;
    String currentActionType = "MANUAL";
    long currentSegmentStartMillis = startOfDay.getTime();
    long continuousOnStartMillis = startOfDay.getTime();

    if (hasPriorOn) {
        currentlyOn = true;
        currentActionType = lastPriorLog.get().getActionType();
        if (lastPriorLog.get().getCreatedAt() != null) {
            continuousOnStartMillis = lastPriorLog.get().getCreatedAt().getTime();
        }
    }
    // ... duyệt dayLogs theo thứ tự tăng dần ...
    if (currentlyOn && isTurnOff) {
        long segmentEndMillis = Math.min(logMillis, endOfDay.getTime());
        long segSeconds = Math.max(0L, (segmentEndMillis - currentSegmentStartMillis) / 1000L);
        totalRuntimeSeconds += segSeconds;
        if (EnergyCommandClassifier.isAutomated(currentActionType)) {
            totalAutoRuntimeSeconds += segSeconds;
        }
        currentlyOn = false;
    } else if (!currentlyOn && isTurnOn) {
        currentlyOn = true;
        currentSegmentStartMillis = Math.max(logMillis, startOfDay.getTime());
        continuousOnStartMillis = logMillis;
        currentActionType = logEntry.getActionType();
    }
}
```

| Biến trạng thái | Ý nghĩa khi chạy thuật toán |
|---|---|
| `currentSegmentStartMillis` | Mốc bắt đầu tính giờ **riêng trong ngày `date`** (luôn bị chặn dưới ở `startOfDay`, ví dụ `00:00:00` ngày `02/12`). |
| `continuousOnStartMillis` | Mốc bắt đầu chuỗi bật **xuyên nhiều ngày** (giữ nguyên `23:00` ngày `01/12` nếu vắt qua đêm) để tính đúng `currentOnDurationSeconds` kích hoạt cảnh báo quên tắt `maxOnMinutes`. |
| Khử nhiễu bấm đúp | Nếu `currentlyOn == true` mà lại gặp thêm lệnh `ON`, nhánh `else if (!currentlyOn && isTurnOn)` **bỏ qua**, không reset mốc bật ban đầu. Tương tự đang `OFF` gặp thêm `OFF` cũng bỏ qua. |
| Phiên còn đang mở cuối ngày | Nếu duyệt hết `dayLogs` mà `currentlyOn == true`, cộng tiếp đoạn đến `segmentEndMillis = min(effectiveOpenEndMillis, endOfDay)` và kẹp tổng giây trong ngày tối đa `MAX_SECONDS_PER_DAY = 86400L`. |

#### Ví dụ tính tay 1 · Bóng đèn 100W bật vắt qua nửa đêm (`23:00` → `02:30`)

Giả sử bóng đèn phòng khách công suất `100 W`, giá điện `2.500 đ/kWh`:
- Lúc `23:00` ngày `01/12`: người dùng bật (`MANUAL`). Không có lệnh tắt trong ngày `01/12`.
- Lúc `02:30` ngày `02/12`: giả sử bạn mở trang `/energy` kiểm tra lúc `02:30` (đèn vẫn đang sáng, hoặc vừa có lệnh tắt lúc `02:30`).

Khi thuật toán chạy cho **ngày `02/12`**:
1. `lastPriorLog` tìm thấy bản ghi `23:00` ngày `01/12` có payload `ON` → `hasPriorOn = true`.
2. `currentlyOn = true`, `currentSegmentStartMillis = 00:00` ngày `02/12`, nhưng `continuousOnStartMillis = 23:00` ngày `01/12`.
3. Từ `00:00` đến `02:30` ngày `02/12` là $2{,}5 \times 3600 = 9.000$ giây → `runtimeSeconds = 9000` (cho riêng ngày `02/12`).
4. Điện năng ngày `02/12`: $\frac{9000}{3600} \times \frac{100}{1000} = 0{,}2500$ kWh; tiền điện = $0{,}25 \times 2500 = 625{,}00$ đ.
5. Trong khi đó, chuỗi bật liên tục tính từ `continuousOnStartMillis` là $3{,}5 \times 3600 = 12.600$ giây (`3h 30m`). Nếu bạn cài `max_on_minutes = 180` (3 tiếng), hệ thống vẫn bật cờ `is_over_runtime_alert = true` đúng lúc, không bị reset về 0 lúc nửa đêm! (Còn `3.600` giây của đoạn `23:00–24:00` ngày `01/12` đã được tính riêng vào dòng `daily_energy_usage` của ngày `01/12`).

#### Ví dụ tính tay 2 · Kẹp LWT khi Gateway rớt mạng & 3 giới hạn thực tế trong code

Giả sử đèn bật `19:00`, đến `20:10` thì Gateway mất kết nối (Broker nhận LWT, cập nhật `controller.isOnline = false`, `controller.lastActive = 20:10`). Lúc `22:00` bạn mở web xem:

```java
long effectiveOpenEndMillis = (!controllerOnline && controllerLastActiveMillis != null)
        ? Math.min(nowMillis, controllerLastActiveMillis)
        : nowMillis;
// ...
if (controllerOnline) {
    currentOnDurationSeconds = Math.max(0L, (nowMillis - continuousOnStartMillis) / 1000L);
} else {
    currentlyOn = false;
}
```

Vì `controllerOnline == false`, `effectiveOpenEndMillis = min(22:00, 20:10) = 20:10` → hệ thống chỉ tính `1h 10m` thay vì chạy suốt tới `22:00`, đồng thời hạ `isCurrentlyOn = false` và `currentOnDurationSeconds = 0` để UI không chạy đồng hồ ảo khi Gateway đã mất liên lạc.

**3 lưu ý/giới hạn thực tế cần nói thẳng khi bảo vệ:**
1. **Bẫy Gateway nối mạng lại trước cron `00:05`:** Nếu Gateway rớt mạng lúc `20:10`, rồi `20:30` có mạng lại nhưng không gửi được bản ghi tắt của bóng đèn trước lúc rút phích, lúc `00:05` sáng hôm sau `controllerOnline` đã là `true`, nên nhánh kẹp LWT không kích hoạt và cron có thể tính đến `24:00`.
2. **Biên `BETWEEN` lúc `00:00:00.000`:** `findByDeviceIdAndCreatedAtBetweenOrderByCreatedAtAsc` dùng SQL `BETWEEN` (bao gồm cả đầu mút `endOfDay = date+1 00:00:00`), nên một log sinh đúng mili-giây `00:00:00.000` sẽ lọt vào danh sách của cả hai ngày kề nhau.
3. **Nhánh dự phòng `fallbackLastLogOpt`:** Khi thiết bị hoàn toàn im lặng cả trước `startOfDay` lẫn trong ngày (ví dụ vừa phát sinh 1 log ON đầu tiên hoặc dữ liệu bất thường lúc `computeTodayLiveStats`), dòng `133` tính `runtimeSec = (effectiveOpenEndMillis - logMillis) / 1000L` mà **không kẹp trần `MAX_SECONDS_PER_DAY = 86400`**.

### 3. Toàn bộ các hàm trong `EnergyServiceImpl` (Public & Private)

Mở `modules/telemetry/energy/service/impl/EnergyServiceImpl.java` (976 dòng). Dưới đây là danh sách đầy đủ toàn bộ các hàm công khai và nội bộ trong lớp này:

| Phạm vi | Tên hàm | Làm gì và chạy trong luồng nào? |
|---|---|---|
| `public` | `getEnergySummary` | Lấy thống kê tổng hợp cả nhà trong khoảng `[from, to]` (mặc định 30 ngày, tối đa `MAX_QUERY_RANGE_DAYS = 366` ngày, tự đổi chỗ nếu `from > to`). Chỉ xét `ACTUATOR`, trừ dòng `today` đã lưu DB rồi cộng bù `computeTodayLiveStats`, tính lại tiền theo đơn giá hiện tại. |
| `public` | `getDeviceUsages` | Trả danh sách tối đa 17 trường cho từng `ACTUATOR` (kể cả thiết bị đã xóa mềm nếu có `runtime > 0` hoặc `kwh > 0`, gắn thêm `" (Đã gỡ bỏ)"`). Sắp xếp giảm dần theo `totalKwh`, rồi `runtimeSeconds`. Luôn gọi `computeTodayLiveStats` cho thiết bị còn sống để lấy `isCurrentlyOn`, `currentOnDurationSeconds` và cờ cảnh báo `isOverRuntimeAlert`. |
| `public` | `getDailyUsages` | Trả chuỗi ngày từ `aggregateDailyByDeviceIds`, sau đó nếu khoảng ngày có chứa `today`, tính đè điểm `today` bằng dữ liệu live (`computeTodayLiveStats`, rơi về dòng DB nếu chưa có live mới). Không tự chèn ngày 0 kWh. |
| `public` | `scheduleDailyEnergyCalculation` | `@Scheduled(cron = "0 5 0 * * *")`: lúc `00:05` sáng mỗi ngày, tính chốt cho `yesterday = LocalDate.now().minusDays(1)` toàn hệ thống. |
| `public` | `catchUpMissedDailyCalculationsOnStartup` | `@EventListener(ApplicationReadyEvent.class)` + `@Transactional`: lúc ứng dụng khởi động, rà ngược `daysAgo = 1..7` cho mọi `ACTUATOR`; ngày nào chưa có dòng trong `daily_energy_usage` mà có `dayLogs` hoặc `hasPriorOn` thì tính bù. |
| `public` | `calculateDailyEnergyForDate` | `@Transactional`: duyệt mọi `ACTUATOR`, gọi `calculateDailyEnergyForDeviceAndDate(deviceId, date)` trong khối `try/catch` để một thiết bị lỗi không làm sập log của cả vòng lặp. |
| `public` | `calculateDailyEnergyForDeviceAndDate` | `@Transactional`: tìm device, tính công suất hiệu dụng & đơn giá nhà, chạy `ActionLogRuntimeCalculator.pairDayLogs` cho `date` rồi **upsert** (tìm bản ghi cũ cập nhật hoặc tạo mới) vào `daily_energy_usage`. Cũng được `EdgeSyncServiceImpl` gọi sau khi đồng bộ offline. |
| `public` | `getDeviceEnergy` / `getSystemEnergy` / `getEvnPricing` | 3 hàm backward-compatibility cho API cũ theo tháng/năm và bảng giá EVN deprecated. |
| `private` | `verifySystemOwnership` | So sánh `system.getOwnerId()` với `currentUserProvider.getRequiredUserId()`. Khác chủ ném `403 FORBIDDEN`. Khi chạy ở cronjob/startup không có JWT (`AppException`), bắt lỗi và cho đi qua an toàn. |
| `private` | `findSpacesForEnergyReport` / `findDevicesForEnergyReport` | Gọi native SQL `IncludeDeleted` trước, fallback về JPQL chuẩn khi mock test trả rỗng. |
| `private` | `resolveDynamicEstimatedCost` | Nếu `totalKwh > 0 && unitPrice > 0`, nhân động `totalKwh * unitPrice` (scale 2 `HALF_UP`); ngược lại dùng `storedCost`. Nhờ hàm này, **khi chủ nhà đổi giá điện ở `/systems`, báo cáo quá khứ tự đổi tiền theo đơn giá mới** mà không cần sửa lịch sử DB. |
| `private` | `loadTemplateMap` / `loadControllerMap` | Nạp hàng loạt `DeviceTemplate` và `Controller` theo `Set<UUID>` để tránh N+1 query template/gateway trong vòng lặp thiết bị. |
| `private` | `computeTodayLiveStats` | Truy vấn `lastPriorLog`, `dayLogs`, `fallbackLastLogOpt` của một thiết bị cho ngày `today`, gọi `ActionLogRuntimeCalculator.pairDayLogs` và tính `TodayLiveStats`. (Chú ý: hàm này chạy 2–3 câu query/thiết bị nên vòng lặp live vẫn phát sinh N+1 theo số lượng actuator đang hoạt động). |
| `private` | `resolveCostWithUnitPrice` / `buildEmptySummary` | Tính chi phí chuẩn theo đơn giá nhà hoặc tạo response rỗng (`0h 00m`, `0.0000 kWh`, `"VND"`). |

#### Đọc chậm `getEnergySummary()` · Vì sao phải trừ dòng DB của hôm nay trước khi cộng live?

Giả sử khoảng chọn là `01/12` → `03/12` (hôm nay là `03/12`). Trước đó lúc `08:00` sáng `03/12`, bạn hoặc `EdgeSyncServiceImpl` từng gọi `recalculate`, nên trong bảng `daily_energy_usage` đã có sẵn dòng ngày `03/12` với `totalKwh = 0.1500` (`5.400s`). Đến `10:00` sáng, đèn chạy thêm được `0.0500 kWh`, tổng thực tế tính từ sáng tới `10:00` qua `computeTodayLiveStats` là **`0.2000 kWh` (`7.200s`)**.

Nếu cứ cộng thẳng `sumDB + liveToday`, ngày `03/12` sẽ bị **tính đúp thành `0.15 + 0.20 = 0.35 kWh`**! Vì vậy đoạn code ở dòng 211–238 làm đúng 3 bước:
1. Lấy `totalKwh` từ `aggregateSummaryByDeviceIds` (đang chứa cả `0.1500` của dòng `03/12` trong DB).
2. Khi thấy `liveStats.hasLiveActivity()`, tìm `existingTodayOpt = findByDeviceIdAndRecordDate(devId, today)`. Nếu có (`0.1500`), **trừ ra khỏi `totalRuntime`, `autoRuntime` và `totalKwh`** trước (`max(0, ...)`).
3. Cộng `liveStats.kwh()` (`0.2000`) vào → ra đúng `... + 0.2000`. Cuối cùng mới gọi `resolveDynamicEstimatedCost` trên tổng vừa hợp nhất.

Một lưu ý nhỏ trên `getDailyUsages()` (dòng 450): khi đọc lịch sử từ bảng ngày, hàm truyền toàn bộ `devices` gồm cả `SENSOR` vào `aggregateDailyByDeviceIds` thay vì lọc `ACTUATOR` như `getEnergySummary` và `getDeviceUsages` (với nhánh `today` live ở dòng 485 thì có lọc `ACTUATOR`). Thường `SENSOR` không có bản ghi trong `daily_energy_usage`, nhưng đây là điểm khác biệt cần biết nếu đọc code đối chiếu.

#### Đọc chậm Cronjob `00:05` vs Startup Catch-up 7 ngày · Spring AOP Self-Invocation & Rollback-Only!

Hai hàm lập lịch nằm cạnh nhau trong `EnergyServiceImpl` (dòng 550–622), nhưng cơ chế transaction của chúng khác nhau hẳn:

1. **Ở `scheduleDailyEnergyCalculation()` (`@Scheduled(cron = "0 5 0 * * *")`):**
   - Bản thân `scheduleDailyEnergyCalculation()` **không gắn `@Transactional`**.
   - Bên trong nó gọi trực tiếp `calculateDailyEnergyForDate(yesterday)` qua `this`. Vì đây là lời gọi nội bộ (`self-invocation`) trong cùng một object Java, **nó đi xuyên qua `this` chứ không qua Spring AOP Proxy**, nên `@Transactional` đặt trên `calculateDailyEnergyForDate` bị bỏ qua!
   - Hệ quả thực tế lại **rất có lợi cho cron theo lô**: mỗi lệnh `find...` / `save(usage)` chạy trong auto-commit riêng của từng repository call. Nếu một thiết bị bị lỗi dữ liệu giữa vòng lặp, `catch (Exception e)` ghi log lỗi và các thiết bị khác vẫn lưu bình thường.
2. **Ở `catchUpMissedDailyCalculationsOnStartup()` (`@EventListener(ApplicationReadyEvent.class)`):**
   - Ngược lại, hàm này **gắn `@Transactional` ngay tại hàm ngoài**. Spring mở **một transaction lớn bao trùm cả vòng lặp 7 ngày × N thiết bị**.
   - Nếu có một lỗi JPA/DB làm Hibernate hoặc PostgreSQL đánh dấu transaction chung là `rollback-only`, dù vòng lặp `for` có `try/catch (Exception e)`, đến khi hàm kết thúc và commit thì cả 7 ngày đều có nguy cơ bị rollback hàng loạt. Khi bảo vệ bạn cứ nêu rõ cơ chế AOP proxy này để chứng tỏ mình hiểu sâu Spring transaction.

#### Đọc chậm `calculateDailyEnergyForDeviceAndDate(deviceId, date)` — Từ log thô đến upsert bảng ngày

Mở dòng 624–690 của `EnergyServiceImpl.java` để theo dõi 6 bước trọn vẹn cho **một thiết bị trong một ngày** (đây là hàm được cả cron `00:05`, startup catch-up 7 ngày, `POST /recalculate` lẫn `EdgeSyncServiceImpl` gọi chung):

1. **Tìm thiết bị:** `deviceRepository.findById(deviceId)` (thiết bị đã xóa mềm hoặc sai ID → `404 DEVICE_NOT_FOUND`).
2. **Chốt công suất hiệu dụng (`ratedPowerWatts`):** Chỉ nạp `DeviceTemplate` từ DB nếu `powerOverrideWatts` rỗng hoặc `<= 0` — một tối ưu nhỏ tránh thừa 1 query khi thiết bị đã tự ghi đè công suất; sau đó gọi `EnergyMetricSupport.resolveEffectiveWatts(device, template)`.
3. **Chốt đơn giá (`unitPrice`):** Lần theo `device.spaceId → Space.systemId → System`. Gọi `verifySystemOwnership(system)` (khi chạy từ HTTP request có JWT như `POST /recalculate` thì chặn người lạ `403`; khi chạy từ cronjob thì `verifySystemOwnership` bắt `AppException` thiếu JWT để bỏ qua an toàn).
4. **Truy vấn log & trạng thái Gateway (LWT Guard Cap):** Lấy `lastPriorLog` (trước `startOfDay`), `dayLogs` (`BETWEEN startOfDay AND endOfDay`), rồi nạp `Controller` để truyền `controllerOnline` và `controllerLastActiveMillis` vào `ActionLogRuntimeCalculator.pairDayLogs(...)`.
5. **Quy đổi điện & tiền:** Gọi `EnergyMetricSupport.calculateKwh(runtimeSeconds, ratedPowerWatts)` rồi `resolveCostWithUnitPrice(calculatedKwh, unitPrice)`.
6. **Upsert theo cặp `(deviceId, date)`:** Tìm `dailyEnergyUsageRepository.findByDeviceIdAndRecordDate(deviceId, date)` — nếu chưa có thì `builder().deviceId(deviceId).recordDate(date).build()`, ghi đè cả 4 cột `runtimeSeconds`, `autoRuntimeSeconds`, `totalKwh`, `estimatedCost` rồi `save(usage)`. Nhờ mẫu upsert này, bấm `recalculate` nhiều lần trong ngày không bao giờ sinh dòng trùng vi phạm `uq_daily_energy_device_date`.

#### Đọc chậm `getDeviceUsages()` — Xếp hạng thiết bị và nhược điểm N+1 truy vấn live

1. Gọi `findSpacesForEnergyReport(systemId)` và `findDevicesForEnergyReport(spaceIds)` (qua native SQL bỏ qua `@SQLRestriction`), lọc `DeviceType.ACTUATOR`.
2. Gọi `aggregateDeviceUsageByDeviceIds(deviceIds, startDate, endDate)` lấy tổng từ `daily_energy_usage`, đưa vào `aggMap` theo `deviceId`. Nạp hàng loạt `templateMap` và `controllerMap` để tránh N+1 trên metadata.
3. Lặp qua từng `ACTUATOR` (dòng 323–412):
   - Nếu là **thiết bị đã xóa mềm** (`deletedAt != null`): nếu lịch sử trong kỳ bằng `0` (`runtime == 0 && totalKwh == 0`), bỏ qua không hiện rác; ngược lại giữ lại và nối đuôi `" (Đã gỡ bỏ)"` vào `deviceName`.
   - Nếu là **thiết bị còn sống**: luôn chạy `computeTodayLiveStats` (ngay cả khi khoảng ngày không chứa `today`) để lấy `isCurrentlyOn` và `currentOnDurationSeconds` phục vụ đồng hồ live và cờ cảnh báo `isOverRuntimeAlert`. Nếu `includesToday && liveStats.hasLiveActivity()`, trừ phần `existingToday` trong DB ra rồi cộng phần live vào, tương tự `getEnergySummary()`.
   - Sắp xếp giảm dần theo `totalKwh`, bằng nhau thì so tiếp `runtimeSeconds`. Lưu ý rằng chính vòng lặp `computeTodayLiveStats` gọi 2–3 câu query/thiết bị nên đây là điểm phát sinh **N+1 theo số actuator đang hoạt động** của hệ thống.

### 4. `DeviceLogServiceImpl` (B06) & `DailyEnergyUsageServiceImpl` (Admin CRUD)

Mở `modules/telemetry/logquery/service/impl/DeviceLogServiceImpl.java` và `modules/telemetry/energy/service/impl/DailyEnergyUsageServiceImpl.java`:

| Service & Hàm | Cơ chế và quy tắc bảo vệ |
|---|---|
| `DeviceLogServiceImpl.getTelemetry` / `getActions` | Gọi `AclSecurityService.validateDeviceAccess(deviceId, currentUserId, AccessLevel.READ)` trước (nếu thiết bị không thuộc quyền hoặc đã xóa mềm → trả `404`). Kiểm tra `from > to` → ném `400 LOG_RANGE_INVALID`. Thay `from = null` bằng `MIN_TIME` (`EPOCH`), `to = null` bằng `MAX_TIME` (`9999-12-31`). |
| `DeviceLogServiceImpl.newestFirst` | **Cố tình bỏ qua tham số `sort` do client gửi lên**, ép buộc `Sort.by(Sort.Direction.DESC, "createdAt", "id")` để không ai truyền tên cột nội bộ gây `500` hoặc xáo trộn thứ tự khi hai log trùng mili-giây. |
| `DailyEnergyUsageServiceImpl` (`findAll`, `findById`, `create`, `delete`) | Cung cấp CRUD bảng `daily_energy_usage` cho quản trị viên cấp cao (`SUPER_ADMIN`). `create()` map `DailyEnergyUsageRequest` qua `DailyEnergyUsageMapper`, nếu `estimatedCost == null && totalKwh != null` thì tự tính bằng `energyCostCalculator.calculateCost(totalKwh)` rồi `save` trực tiếp xuống DB (ràng buộc trùng `(device_id, record_date)` do unique index dưới PostgreSQL chặn). |

### Câu 4. Vì sao `EnergyServiceImpl` phải tìm `lastPriorLog` trước `00:00:00` khi tính điện cho một ngày, và giải thích điều gì xảy ra nếu chỉ query log trong ngày?

Nếu chỉ lấy log trong ngày `[00:00, 24:00)`, một máy bơm bật từ `23:00` hôm trước và chạy đến `02:00` hôm sau sẽ có dòng log đầu tiên trong ngày hôm sau là lệnh `OFF` lúc `02:00`. Không có `lastPriorLog` kiểm tra trạng thái trước `00:00`, thuật toán sẽ thấy `currentlyOn = false` rồi bỏ qua luôn lệnh `OFF` lúc `02:00`, làm mất trắng 2 giờ chạy điện rạng sáng.

**Cách trả lời khi bảo vệ.** “`findFirstByDeviceIdAndCreatedAtLessThanOrderByCreatedAtDesc(deviceId, startOfDay)` cho biết lúc `00:00:00` thiết bị đang ON hay OFF. Nếu đang ON, `currentSegmentStartMillis` bắt đầu từ `startOfDay` để chia kWh đúng về ngày đó, còn `continuousOnStartMillis` giữ nguyên thời điểm bật gốc từ hôm trước để cảnh báo quá giờ không bị reset lúc nửa đêm.”

## Backend 5 · Các endpoint Energy, Admin CRUD và Device Logs

Service đã xử lý xong phần tính toán và bảo vệ; tầng Controller chỉ nhận HTTP request, ép kiểu tham số ngày/UUID, lấy danh tính người dùng khi cần và ủy thác xuống Service. Toàn bộ màn Energy & Nhật ký ăn dữ liệu từ **ba Controller khác nhau** với hai cơ chế phân quyền rõ rệt. Ta giữ hai câu hỏi: **(1) API nào kiểm tra chủ sở hữu thuần túy, API nào đi qua `AclSecurityService` hay `@PreAuthorize`?** **(2) Bấm gọi `POST /api/v1/energy/recalculate` không truyền tham số `date` sẽ làm gì?**

Mở ba file Controller `EnergyController.java`, `DailyEnergyUsageController.java` và `DeviceLogController.java` để đối chiếu cách đường dẫn, tham số ngày và phân quyền gắn lên từng nhóm endpoint:

```java
@GetMapping("/energy/summary")
public ResponseEntity<ApiResponse<EnergySummaryResponse>> getEnergySummary(
        @RequestParam("systemId") UUID systemId,
        @RequestParam(value = "from", required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
        @RequestParam(value = "to", required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to)

@PostMapping("/energy/recalculate")
public ResponseEntity<ApiResponse<String>> recalculateEnergy(
        @RequestParam(value = "date", required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
        @RequestParam(value = "deviceId", required = false) UUID deviceId) {
    LocalDate targetDate = (date != null) ? date : LocalDate.now();
    if (deviceId != null) {
        energyService.calculateDailyEnergyForDeviceAndDate(deviceId, targetDate);
        if (date == null) {
            energyService.calculateDailyEnergyForDeviceAndDate(deviceId, targetDate.minusDays(1));
        }
    } ...
```

| Điểm cần nhìn trong Controller | Đọc thành lời |
|---|---|
| `@Validated` trên `EnergyController` & `DeviceLogController` | Cho phép Spring kích hoạt kiểm tra `@RequestParam` và `@PathVariable` nếu gắn constraint ngay ở chữ ký hàm Controller. |
| `@DateTimeFormat(iso = DateTimeFormat.ISO.DATE)` vs `ISO.DATE_TIME` | Nhóm `/energy/*` nhận ngày thuần `LocalDate` (`yyyy-MM-dd`), còn nhóm `/devices/{id}/actions` và `/telemetry` nhận mốc thời gian đầy đủ `Instant` (`ISO-8601` kèm múi giờ `+07:00` hoặc `Z`) để lọc chính xác tới mili-giây. |
| `@ParameterObject Pageable pageable` | Tách tham số query `page`, `size`, `sort` vào `Pageable` cho Swagger lẫn Spring MVC; tuy nhiên `DeviceLogServiceImpl.newestFirst()` luôn ghi đè lại tiêu chí sắp xếp. |
| `ActionSource` enum trong `DeviceLogController` | Gồm 3 hằng `ALL`, `MANUAL`, `AUTOMATED` (`@RequestParam(defaultValue = "ALL")`). Truyền giá trị lạ như `BOT` sẽ bị Spring trả `400` trước khi chạm Service. |

### 1. Bảng đầy đủ tất cả endpoint của B11 (Energy) và B06 (Device Logs)

| Controller & Endpoint | Quyền & Danh tính | Tham số & Hành vi |
|---|---|---|
| `GET /api/v1/energy/summary` | `verifySystemOwnership` (chỉ chủ sở hữu `System`) | Query `systemId` (bắt buộc), `from`, `to` (`yyyy-MM-dd`). Trả `EnergySummaryResponse` (tổng quan cả nhà + bù live hôm nay). |
| `GET /api/v1/energy/devices` | `verifySystemOwnership` | Query `systemId`, `from`, `to`. Trả `List<DeviceUsageResponse>` xếp hạng thiết bị + cờ cảnh báo quá giờ. |
| `GET /api/v1/energy/daily` | `verifySystemOwnership` | Query `systemId`, `from`, `to`. Trả `List<DailyUsagePoint>` phục vụ biểu đồ theo ngày. |
| `POST /api/v1/energy/recalculate` | Nếu truyền `deviceId` → `verifySystemOwnership` khi đọc System của device; tính toàn hệ thống cho phép test/admin | Query tùy chọn `date`, `deviceId`. **Lưu ý đặc biệt**: khi **`date == null`**, Controller đặt `targetDate = LocalDate.now()` và chủ động chạy tính toán cho **CẢ `targetDate` (hôm nay) LẪN `targetDate.minusDays(1)` (hôm qua)** để không bỏ sót phiên chạy qua nửa đêm! |
| `GET /api/v1/devices/{id}/energy` & `/systems/{systemId}/energy` | Legacy backward compatibility | Nhận `month`, `year`. Vẫn hoạt động cho test/tích hợp cũ, trả DTO `snake_case` legacy (`DeviceEnergyResponse`, `SystemEnergyResponse`). |
| `GET /api/v1/energy/evn-pricing` | Legacy | Trả cấu hình biểu giá điện phẳng hiện tại (`EvnPricingResponse`), màn chính không dùng. |
| `GET /POST /DELETE /api/v1/daily-energy-usages` (`/{id}`) | `@PreAuthorize("hasRole('SUPER_ADMIN')")` trên cả class `DailyEnergyUsageController` | CRUD trực tiếp bảng `daily_energy_usage` (`findAll`, `findById`, `create` trả `201`, `delete` trả `204`). |
| `GET /api/v1/devices/{id}/telemetry` | `CurrentUserProvider` + `AclSecurityService(..., AccessLevel.READ)` | Query `from`, `to` (ISO-8601 `Instant`), `offlineOnly` (mặc định `false`), `Pageable`. Trả `PageResponse<TelemetryLogResponse>`. |
| `GET /api/v1/devices/{id}/actions` | `CurrentUserProvider` + `AclSecurityService(..., AccessLevel.READ)` | Thêm tham số enum `actionType` (`ALL`, `MANUAL`, `AUTOMATED` — mặc định `ALL`). Trả `PageResponse<ActionLogResponse>`. |

Điểm cần đối chiếu: `EnergyServiceImpl` tự kiểm tra `system.getOwnerId().equals(currentUserId)` (**owner-only**), trong khi `DeviceLogServiceImpl` dùng `AclSecurityService.validateDeviceAccess(READ)` (có hỗ trợ ngữ cảnh ACL phòng/thiết bị). Khi thiết bị đã bị xóa mềm (`deleted_at IS NOT NULL`), trang Energy vẫn hiện tên kèm `" (Đã gỡ bỏ)"` ở bảng điện năng vì đọc qua native SQL, nhưng bấm gọi `/api/v1/devices/{id}/actions` sẽ nhận `404` vì ORM ẩn thiết bị đã xóa mềm.

### 2. Bảng mã lỗi HTTP chuẩn của toàn tuyến

| HTTP & Mã lỗi (`ErrorCode`) | Khi nào trả về? |
|---|---|
| `400 VALIDATION_ERROR` | Tham số `systemId` thiếu, `date` sai định dạng ISO `yyyy-MM-dd`, `actionType` ngoài `ALL/MANUAL/AUTOMATED`, hoặc body tạo `DailyEnergyUsageRequest` âm kWh/runtime. |
| `400 LOG_RANGE_INVALID` | Gọi API Nhật ký mà `from > to` (ví dụ chọn ngày bắt đầu lớn hơn ngày kết thúc). |
| `401 UNAUTHORIZED` | Chưa gửi Bearer JWT hoặc token hết hạn/sai chữ ký. |
| `403 FORBIDDEN` | Người dùng gọi `/energy/summary`, `/devices`, `/daily` cho `systemId` không phải mình sở hữu, hoặc tài khoản thường gọi `/api/v1/daily-energy-usages` của `SUPER_ADMIN`. |
| `404 SYSTEM_NOT_FOUND` / `DEVICE_NOT_FOUND` | `systemId` hoặc `deviceId` không tồn tại (hoặc `deviceId` đã xóa mềm khi gọi `DeviceLogController`). |

### Câu 5. Tại sao `POST /api/v1/energy/recalculate` khi bỏ trống `date` lại tự tính lại cả hôm nay lẫn hôm qua?

Nếu đồng hồ vừa bước sang `00:02` hoặc Gateway vừa gửi bù chunk dữ liệu rạng sáng chứa các sự kiện bật/tắt của ngày hôm qua chưa kịp chốt, chỉ tính riêng `today` sẽ bỏ quên đoạn điện cuối ngày hôm qua. Vì vậy `EnergyController.recalculateEnergy()` chủ động xử lý cả `targetDate` và `targetDate.minusDays(1)` bất cứ khi nào người gọi không chỉ định ngày cụ thể.

**Cách trả lời khi bảo vệ.** “Ngoài việc tính bù theo từng thiết bị lúc `EdgeSyncServiceImpl` nhận chunk offline, Controller `recalculate` tính đúp cả hôm nay và hôm qua khi `date == null` để đảm bảo chuyển giao ngày không bị hụt số liệu.”

## Frontend 1 · Types, chuẩn hóa dữ liệu và dịch payload Nhật ký

Bây giờ chuyển sang phía React (`frontend/src/features/energy/`). Trước khi bất kỳ thẻ KPI, biểu đồ SVG hay dòng nhật ký nào kịp hiện lên, dữ liệu từ Backend đi qua ba file nền tảng: `types.ts`, `utils/energyUtils.ts` và `utils/formatAuditPayload.ts`. Ta sẽ giữ hai câu hỏi xuyên suốt bài này. Một là **làm sao giao diện không vỡ khi Backend Energy trả `snake_case` còn Backend Nhật ký trả `camelCase`**. Hai là **làm sao người dùng không rành JSON kỹ thuật vẫn đọc hiểu ngay một dòng Nhật ký nói gì**.

### 1. Hợp đồng TypeScript trong `frontend/src/features/energy/types.ts`

- **`EnergySummary` (14 trường `snake_case`):** khớp 1-1 với `EnergySummaryResponse` (`total_runtime_seconds`, `formatted_runtime`, `auto_runtime_seconds`, `manual_runtime_seconds`, `auto_runtime_percentage`, `total_kwh`, `estimated_cost`, `electricity_price_per_kwh`, `currency`, `is_estimated`).
- **`DeviceUsage` (17 trường `snake_case`):** khớp 1-1 với `DeviceUsageResponse`, trong đó có `effective_watts`, `is_currently_on`, `current_on_duration_seconds`, `max_on_minutes`, `is_over_runtime_alert`.
- **`DailyUsagePoint` (7 trường `snake_case`):** `date`, `runtime_seconds`, `formatted_runtime`, `auto_runtime_seconds`, `manual_runtime_seconds`, `total_kwh`, `estimated_cost`.
- **`ActionLogItem` & `TelemetryLogItem`:** cố tình khai báo **cả cặp field `snake_case` bắt buộc lẫn `camelCase` tùy chọn** (`action_type` và `actionType?`, `command_payload` và `commandPayload?`, `created_at` và `createdAt?`) để tiếp nhận dữ liệu sạch từ lớp chuẩn hóa.
- **`DateRangePreset`:** `'7D' | '14D' | '30D' | 'THIS_MONTH' | 'CUSTOM'`.
- **`ChartMetric`:** `'runtime' | 'kwh' | 'cost'`.
- **`ActiveTab`:** khai báo union 3 giá trị `'analytics' | 'devices' | 'logs'`, nhưng như ta sẽ thấy ở `EnergyPage.tsx`, UI thực tế chỉ render **2 nút tab** (`analytics` cho cả Biểu đồ + Bảng thiết bị, và `logs` cho Nhật ký).

### 2. Đủ 7 hàm tiện ích trong `frontend/src/features/energy/utils/energyUtils.ts`

| Hàm trong `energyUtils.ts` | Tham số → Kết quả | Cơ chế bên trong |
|---|---|---|
| `formatRuntimeSeconds(totalSeconds)` | `number → string` | Đổi `9005` thành `"2h 30m 05s"` (nếu đúng phút chẵn ra `"2h 30m"`), khớp đúng format với `EnergyMetricSupport.formatRuntime()` phía Java để bộ đếm 1 giây không bị lệch chữ so với số server vừa trả. |
| `formatSubDuration(sec)` | `number → string` | Định dạng rút gọn cho thẻ phụ: `< 60s` ra `"45s"`, `< 360s` ra `"4p"`, còn lại làm tròn 1 chữ số thập phân theo giờ (`"2.5h"`). |
| `formatOnBadgeDuration(sec)` | `number → string` | Định dạng riêng cho huy hiệu đang bật trong `DeviceUsageTable`: `< 60s` ra `"18s"`, từ `>= 60s` làm tròn theo phút (`"12p"`). |
| `formatKwhDisplay(kwh, defaultDecimals = 2, smallThreshold = 0.01)` | `number → string` | Nếu `0 < kwh < smallThreshold`, giữ `4` chữ số thập phân (`0.0042`) để thiết bị công suất nhỏ không bị làm tròn oan thành `0.00`; ngược lại dùng `defaultDecimals` (`2`). |
| `fillDailyUsageTimeline(dailyUsages, fromDate?, toDate?)` | Lấp đầy ngày trống trên biểu đồ | Tạo Map các ngày đã có số liệu từ API, rồi chạy vòng lặp từng ngày từ `fromDate` đến `toDate`. Nếu `diffDays <= 90` thì chèn điểm `0` cho những ngày thiết bị tắt cả ngày; nếu chọn khoảng `> 90` ngày thì bỏ qua bước chèn ngày 0 để tránh vẽ quá dày đặc gây lag SVG. |
| `normalizeActionLogItem(item, fallbackDeviceId = '')` | Chuẩn hóa 1 dòng Action Log | Đọc lần lượt `item.created_at ?? item.createdAt`, chuẩn hóa `AUTOMATED` / `RULE*` → `'AUTOMATED'`, đọc `command_payload ?? commandPayload ?? {}`, `Boolean(is_synced_from_offline ?? isSyncedFromOffline)`, điền lại cả khóa `snake_case` lẫn `camelCase`. |
| `normalizeTelemetryLogItem(item, fallbackDeviceId = '')` | Chuẩn hóa 1 dòng Telemetry Log | Tương tự cho `device_id`, `payload`, `is_synced_from_offline`, `created_at`. |

Còn định dạng tiền tệ Việt Nam đồng (`"1.250 đ"`) được các component (`EnergyStatsCards`, `DeviceUsageTable`, `EnergyUsageChart`) gọi trực tiếp bằng `Math.round(amount).toLocaleString('vi-VN')` ngay tại chỗ hiển thị, không đặt thành hàm riêng trong `energyUtils.ts`.

### 3. Dịch payload kỹ thuật sang tiếng Việt trong `formatAuditPayload.ts`

Mở `frontend/src/features/energy/utils/formatAuditPayload.ts` (vừa được thêm gọn gàng sau đợt chốt nhánh Notification):

```ts
const metrics: Record<string, [string, string]> = {
  temperature: ['Nhiệt độ', '°C'], humidity: ['Độ ẩm', '%'],
  gas_ppm: ['Nồng độ khí gas', 'ppm'], light_lux: ['Độ rọi', 'lux'], lux: ['Độ rọi', 'lux'],
  angle: ['Góc quay', '°'],
};

export function describeAuditPayload(payload: Record<string, unknown>): string[] {
  return Object.entries(payload).map(([key, value]) => {
    if (key === 'power' && value === 'ON') return 'Bật thiết bị';
    if (key === 'power' && value === 'OFF') return 'Tắt thiết bị';
    if (['state', 'power', 'alert', 'sound', 'mode'].includes(key) && value === 'BEEP') return 'Bật còi';
    if (['state', 'power', 'alert', 'sound', 'mode'].includes(key) && value === 'SILENT') return 'Tắt còi';
    if (key === 'motion' && (value === 'DETECTED' || value === true || value === 1)) return 'Phát hiện chuyển động';
    if (key === 'motion' && (value === 'CLEAR' || value === false || value === 0)) return 'Không có chuyển động';
    const metric = metrics[key];
    if (metric && typeof value === 'number' && Number.isFinite(value)) {
      return metric[0] + ' ' + value.toLocaleString('vi-VN') + ' ' + metric[1];
    }
    const readable = typeof value === 'object' ? (value === null ? 'chưa có giá trị' : 'xem chi tiết') : String(value);
    return (metric?.[0] ?? key) + ' · ' + readable;
  });
}
```

Nhờ hai hàm `describeAuditPayload()` và `auditRow(log)` trong `formatAuditPayload.ts`, `{ "power": "ON" }` trở thành huy hiệu **`Bật thiết bị`**, `{ "temperature": 29.5, "humidity": 72 }` trở thành **`Nhiệt độ 29,5 °C`** và **`Độ ẩm 72 %`**, đồng thời định dạng sẵn `time` theo `Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })` và nhãn `source` (`Luật tự động` / `Thủ công` / `Thủ công / thiết bị`), còn JSON thô được giấu vào thẻ `<details>` *"Chi tiết kỹ thuật"* bên dưới để khi cần debug mới mở ra.

### Câu 6. Nếu Backend B06 trả về `createdAt` (`camelCase`) mà bảng Nhật ký lại đọc `created_at` (`snake_case`), điều gì giữ cho ngày giờ vẫn hiển thị đúng?

Hàm `getDeviceActionLogs` và `getDeviceTelemetryLogs` trong `api.ts` luôn chạy từng phần tử qua `normalizeActionLogItem` / `normalizeTelemetryLogItem` trước khi trả về cho hook. Hai hàm `normalize` dùng toán tử `??` để lấy `raw.created_at ?? raw.createdAt` (cũng như `actionType`, `commandPayload`, `isSyncedFromOffline`) rồi điền chuẩn lại trước khi UI đọc. Vì vậy dù API trả `camelCase` hay `snake_case`, bảng Nhật ký vẫn nhận đủ dữ liệu đồng nhất.

## Frontend 2 · API Client cho thống kê và nhật ký có bộ lọc

Ở Frontend 1, ta đã biết dữ liệu từ Backend Energy và LogQuery mang hai quy ước đặt tên khác nhau. Bài này mở `frontend/src/features/energy/api.ts` để xem React đóng gói tham số lọc ngày/nguồn/trang thành HTTP request thế nào và gỡ vỏ `ApiResponse` ra sao. Ta giữ hai câu hỏi: **(1) Sáu hàm trong `api.ts` gửi những tham số gì lên Backend?** **(2) Tại sao hai hàm Nhật ký phải xử lý dữ liệu ngay trước khi trả về cho Hook?**

### 1. Đọc trực tiếp một hàm thống kê và một hàm Nhật ký trong `api.ts`

```ts
export async function getDeviceActionLogs(
  deviceId: string,
  page = 0,
  size = 50,
  range?: { from?: string; to?: string; offlineOnly?: boolean; actionType?: string }
): Promise<PageResponse<ActionLogItem>> {
  const response = await axiosClient.get<ApiResponse<PageResponse<ActionLogItem>>>(
    `/api/v1/devices/${deviceId}/actions`,
    {
      params: { page, size, sort: 'createdAt,desc', ...range },
    }
  );
  const pageData = response.data.data;
  if (pageData && Array.isArray(pageData.content)) {
    pageData.content = pageData.content.map((item) => normalizeActionLogItem(item, deviceId));
  }
  return pageData;
}
```

| Chi tiết | Đọc thành lời |
|---|---|
| `axiosClient` | Instance dùng chung toàn dự án: tự gắn base URL (`VITE_API_BASE_URL`), chèn `Authorization: Bearer <token>`, gắn `_sessionVersion` và tự refresh khi gặp `401 TOKEN_EXPIRED`. |
| `params: { page, size, sort: 'createdAt,desc', ...range }` | Axios chuyển object thành query string. Trường nào giá trị `undefined` (ví dụ `offlineOnly: undefined` hoặc `from: undefined`) sẽ **tự động bị Axios bỏ qua**, không xuất hiện trên URL. |
| `pageData.content.map(...)` | Chuẩn hóa từng phần tử ngay tại biên API (`camelCase` của B06 ↔ `snake_case` của F06) để Store và UI phía sau không phải bận tâm. |
| `sort: 'createdAt,desc'` | Client có gửi tham số `sort`, nhưng như ta đọc ở `DeviceLogServiceImpl.newestFirst()`, Backend chủ động ghi đè sort thành `("createdAt", "id") DESC` để bảo vệ truy vấn. |

### 2. Bảng đầy đủ cả 6 hàm trong `frontend/src/features/energy/api.ts`

| Hàm | Request HTTP | Tham số & Nhiệm vụ |
|---|---|---|
| `getEnergySummary(filters)` | `GET /api/v1/energy/summary` | Gửi `systemId`, `from`, `to` (`yyyy-MM-dd`). Trả `EnergySummary`. |
| `getDeviceUsages(filters)` | `GET /api/v1/energy/devices` | Gửi `systemId`, `from`, `to`. Trả `DeviceUsage[]` cho bảng thiết bị và làm nguồn đồng hồ live. |
| `getDailyUsages(filters)` | `GET /api/v1/energy/daily` | Gửi `systemId`, `from`, `to`. Trả `DailyUsagePoint[]` cho biểu đồ đường SVG. |
| `recalculateEnergy(date?, deviceId?)` | `POST /api/v1/energy/recalculate` | Query `date`, `deviceId`, body `null`. Trả chuỗi thông báo `string` từ server. |
| `getDeviceActionLogs(deviceId, page, size, range?)` | `GET /api/v1/devices/{deviceId}/actions` | Gửi `page`, `size`, `from`, `to` (ISO-8601 `+07:00`), `offlineOnly`, `actionType`. Chạy `normalizeActionLogItem` trước khi trả `PageResponse<ActionLogItem>`. |
| `getDeviceTelemetryLogs(deviceId, page, size, range?)` | `GET /api/v1/devices/{deviceId}/telemetry` | Tương tự trên, bỏ `actionType`, chạy `normalizeTelemetryLogItem` trước khi trả `PageResponse<TelemetryLogItem>`. |

### 3. Đường đi của một request có bộ lọc từ React tới PostgreSQL

Hình dung người dùng ở tab Nhật ký chọn ngày `2026-12-01` → `2026-12-03`, bật lọc `AUTOMATED` và bấm trang `0`. Đường đi đầy đủ của request gồm 4 chặng:

1. **Hook `useAuditLogs` tạo mốc giờ Việt Nam:** Chuyển `"2026-12-01"` thành `"2026-12-01T00:00:00+07:00"` và `"2026-12-03"` thành `"2026-12-03T23:59:59.999999+07:00"`.
2. **`api.ts` dựng URL & Axios gắn token:** `axiosClient` ghép base URL với `/api/v1/devices/{id}/actions`, mã hóa query string, chèn header `Authorization: Bearer <accessToken>` và theo dõi `sessionVersion`. Nếu token hết hạn `401 TOKEN_EXPIRED`, interceptor âm thầm refresh rồi gửi lại request này.
3. **Backend lọc ở DB rồi trả `camelCase`:** `DeviceLogController` đọc `Instant` UTC tương ứng (`2026-11-30T17:00:00Z` → `2026-12-03T16:59:59.999999Z`), `DeviceLogServiceImpl` xác thực `AccessLevel.READ`, ép sắp xếp `(createdAt DESC, id DESC)`, chạy JPQL `findByDeviceAndRange` và bọc vào `ApiResponse<PageResponse<ActionLogResponse>>`.
4. **`api.ts` gỡ vỏ và chuẩn hóa:** `getDeviceActionLogs` đọc `response.data.data`, chạy qua `normalizeActionLogItem` để đảm bảo cả `action_type` lẫn `created_at` đều có sẵn trước khi trả về cho bảng hiển thị.

### Câu 7. Tại sao khi `offlineOnly` là `false`, hook lại truyền `offlineOnly: undefined` vào `api.ts`?

Khi người dùng không bật bộ lọc "Chỉ hiển thị dữ liệu bù offline", `useAuditLogs` đặt `offlineOnly: filterOfflineOnly || undefined`. Axios sẽ **không gắn `?offlineOnly=...`** lên URL nếu giá trị là `undefined`, giữ URL gọn sạch và dựa vào `@RequestParam(defaultValue = "false")` trên `DeviceLogController`. Khi người dùng tích chọn lọc offline, giá trị mới trở thành `true` và URL có `&offlineOnly=true`.

## Frontend 3 · Zustand Store, bộ đếm 1 giây và đồng bộ 5 giây

Mở `frontend/src/features/energy/store.ts` (296 dòng). Đây là nơi giữ trạng thái chung cho toàn trang `/energy`. Ta giữ hai câu hỏi xuyên suốt bài này: **(1) Làm sao số giây, số kWh và tiền điện trên màn hình nhảy mượt từng giây mà không bắn API liên tục về server?** **(2) Nếu người dùng bấm đổi nhanh từ 7 ngày sang 30 ngày rồi đổi tiếp sang Nhà khác trong 0,2 giây, thứ gì ngăn dữ liệu cũ trả về sau đè lên màn hình mới?**

### 1. Toàn bộ 12 trường state & action chính trong `useEnergyStore`

| State / Hằng module | Giá trị ban đầu | Dùng cho việc gì? |
|---|---|---|
| `selectedSystemId` | `null` | ID ngôi nhà đang xem thống kê. |
| `datePreset` | `'30D'` | Mốc chọn nhanh: `'7D' | '14D' | '30D' | 'THIS_MONTH' | 'CUSTOM'`. |
| `fromDate` / `toDate` | `computeDates('30D')` | Ngày bắt đầu và kết thúc chuỗi `yyyy-MM-dd` (theo giờ cục bộ trình duyệt). |
| `summary` | `null` | Payload tổng quan 4 thẻ KPI trên đầu trang. |
| `deviceUsages` | `[]` | Mảng thiết bị từ `/energy/devices`, đồng thời bị sửa trực tiếp mỗi giây bởi `tickLiveRuntime`. |
| `dailyUsages` | `[]` | Mảng điểm ngày cho `EnergyUsageChart`, điểm hôm nay cũng được cộng thêm mỗi giây. |
| `activeTab` | `'analytics'` | Tab hiện tại (`'analytics' | 'devices' | 'logs'`). |
| `chartMetric` | `'runtime'` | Chỉ số hiển thị trên biểu đồ: giờ chạy (`'runtime'`), `'kwh'` hay `'cost'`. |
| `isLoading` | `false` | Chỉ bật spinner/skeleton ở lần tải đầu tiên khi `summary` chưa có gì (**SWR**). |
| `isRecalculating` | `false` | Cờ bận khi gọi `triggerRecalculate`. |
| `error` | `null` | Thông báo lỗi hiển thị ở banner đỏ nếu gọi API thất bại. |
| `energyRequestId` / `pendingEnergyRequest` | `0` / `null` | Hai biến ngoài store giúp đếm phiên request để chống race condition và tránh trùng lặp polling ngầm. |

Cuối file (dòng 294–296), `registerAuthCleanup(() => useEnergyStore.getState().reset())` đăng ký với `authStore` để khi người dùng đăng xuất hoặc bị khóa tài khoản, toàn bộ `summary`, `deviceUsages`, `dailyUsages` của người cũ bị xóa sạch ngay lập tức, không bao giờ lóe sang phiên của tài khoản mới.

### 2. Đọc chậm cơ chế SWR, chống race condition và `computeDates`

```ts
let energyRequestId = 0;
let pendingEnergyRequest: number | null = null;
// ...
fetchEnergyData: async (options?: { silent?: boolean }) => {
  const { selectedSystemId, fromDate, toDate, summary } = get();
  if (!selectedSystemId) return;

  const isSilent = options?.silent ?? false;
  if (isSilent && pendingEnergyRequest !== null) return;

  const requestId = ++energyRequestId;
  pendingEnergyRequest = requestId;
  if (!isSilent && !summary) {
    set({ isLoading: true, error: null });
  }
  try {
    const filters = { systemId: selectedSystemId, from: fromDate, to: toDate };
    const [newSummary, devices, daily] = await Promise.all([
      getEnergySummary(filters),
      getDeviceUsages(filters),
      getDailyUsages(filters),
    ]);
    if (requestId !== energyRequestId) return;
    set({ summary: newSummary, deviceUsages: devices, dailyUsages: daily, isLoading: false, error: null });
  } ...
```

1. **SWR (Stale-While-Revalidate):** Khi đã có `summary` cũ trên màn hình hoặc đang ở chế độ `silent: true` (polling mỗi 5 giây), store **không bật `isLoading = true`**, giữ nguyên số liệu hiện tại cho người dùng đọc rồi âm thầm thay thế khi cả 3 API từ `Promise.all` về đủ.
2. **Bỏ qua polling đè nếu mạng chậm (`isSilent && pendingEnergyRequest !== null`):** Nếu một lần tải trước chưa xong mà chu kỳ 5 giây tới lại gõ cửa, polling im lặng tự nhường đường. Ngược lại, nếu người dùng bấm đổi nhà/đổi ngày (`isSilent = false`), hàm tăng `energyRequestId` lên số mới; request cũ dù về sau sẽ thấy `requestId !== energyRequestId` và tự `return` bỏ kết quả cũ đi.
3. **`setSelectedSystemId` xóa ngay dữ liệu nhà cũ:** Khi chọn `id` khác với `selectedSystemId`, store lập tức xóa `summary: null, deviceUsages: [], dailyUsages: []` rồi mới gọi `fetchEnergyData()` để hiện skeleton đúng của nhà mới thay vì chớp số nhà cũ.

### 3. Đọc chậm `tickLiveRuntime()` — Toán học mỗi giây trên trình duyệt

Mỗi giây một lần (khi có ít nhất một thiết bị `is_currently_on === true`), `EnergyPage` gọi `tickLiveRuntime()`:

```ts
const nextRuntime = dev.runtime_seconds + 1;
const nextOnStreak = dev.current_on_duration_seconds + 1;
const deltaKwh = (dev.effective_watts || 0) / 3600000;
const deltaCost = deltaKwh * unitPrice;
```

- Vì $1\text{ kWh} = 1.000\text{ W} \times 3.600\text{ giây} = 3.600.000\text{ W}\cdot\text{s}$, công thức mỗi giây cộng thêm đúng `effective_watts / 3_600_000` kWh và nhân tiếp `unitPrice` để cộng tiền.
- Kiểm tra ngay ngưỡng cảnh báo: `nextOnStreak > (dev.max_on_minutes || 0) * 60` để đổi badge cảnh báo bật quên mà không phải đợi tới chu kỳ poll 5 giây tiếp theo.
- Với tỷ lệ Tự động/Thủ công giữa hai lần poll: `tickLiveRuntime` kiểm tra nếu `auto_runtime_seconds > 0 && auto_runtime_seconds >= manual_runtime_seconds` thì tạm cộng giây mới vào `auto_runtime_seconds`, sau đó cứ mỗi 5 giây server trả lại số gốc chuẩn từ `action_logs` để hòa giải sai số (*reconcile*).

### 4. Ba lưu ý thực tế trong `store.ts` cần biết rõ

1. **`dailyUsages` không cộng `auto_runtime_seconds` lúc tick 1 giây:** Ở dòng 253–264 của `store.ts`, trên từng điểm `today` trong `dailyUsages`, store cộng `runtime_seconds + activeCount` rồi lấy `manual_runtime_seconds = nextPtRuntime - pt.auto_runtime_seconds` (tức toàn bộ giây tick cục bộ trên biểu đồ ngày tạm cộng vào `manual`, chờ 5 giây sau `getDailyUsages` từ server ghi đè lại đúng số `auto_runtime_seconds`).
2. **`tickLiveRuntime()` không kiểm tra `toDate` là hôm nay:** Nếu bạn chọn khoảng tùy chỉnh trong quá khứ (`CUSTOM`, ví dụ tháng trước) nhưng trên thực tế hôm nay có thiết bị đang bật, `deviceUsages` vẫn nhận cờ `is_currently_on = true` từ server và `tickLiveRuntime` vẫn cộng thêm giây mỗi giây cho tới kỳ poll 5 giây tiếp theo.
3. **`triggerRecalculate` chưa gắn nút bấm trên UI:** Store có action `triggerRecalculate(date, deviceId)` gọi `POST /api/v1/energy/recalculate`, nhưng trên giao diện `EnergyHeader` và `EnergyPage` hiện chỉ gắn nút Làm mới (`fetchEnergyData()`), chưa có nút gọi `triggerRecalculate`.

### Câu 8. Tại sao vừa phải chạy `tickLiveRuntime()` 1 giây, vừa phải chạy `fetchEnergyData({ silent: true })` mỗi 5 giây?

Đồng hồ 1 giây trên trình duyệt chỉ là phép cộng cục bộ (`+1s`, `+W/3.600.000 kWh`) giúp người dùng thấy hệ thống phản hồi tức thì, mượt mà mà không làm quá tải API. Nhưng trình duyệt không thể tự biết nếu có người khác bấm tắt thiết bị từ điện thoại, một Rule vừa kích hoạt, hay Gateway vừa gửi bù log khi có mạng lại. Polling im lặng mỗi 5 giây từ Backend mới là **nguồn sự thật chuẩn** để hòa giải lại trạng thái bật/tắt, tách đúng Thủ công/Tự động và đồng bộ đơn giá mới nhất.

## Frontend 4 · Custom Hooks và các thành phần hiển thị (Biểu đồ SVG & Bảng Nhật ký)

Dữ liệu đã nằm gọn trong Store và API; bây giờ đi vào các Hook chuyên biệt và 6 component UI dưới `frontend/src/features/energy/`. Phần này giải đáp hai câu hỏi: **(1) Tại sao tab Nhật ký cần tới hook `useAuditLogs` phức tạp riêng với 13 state?** **(2) Biểu đồ biến động theo ngày dùng thư viện ngoài như Recharts hay tự vẽ bằng gì?**

### 1. `useEnergySystems.ts` — Ghi nhớ ngôi nhà đang chọn

Mở `frontend/src/features/energy/hooks/useEnergySystems.ts`. Hook này đọc giá trị khởi tạo từ query `?systemId=...` hoặc `localStorage['iot_selected_system_id']`, gọi `getSystems({ size: 100 })`, tự động chọn nhà hợp lệ đầu tiên nếu ID lưu cũ không còn tồn tại trong danh sách mới, lưu lại vào **`localStorage['iot_selected_system_id']`**, rồi trả về `systems`, `selectedSystemId`, `selectSystem`, `isLoading`, `error`.

### 2. `useAuditLogs.ts` & `useTablePage.ts` — State, phân trang 2 chế độ và 4 cơ chế cốt lõi

Mở `frontend/src/features/energy/hooks/useAuditLogs.ts` (331 dòng, `AUDIT_LOG_PAGE_SIZE = 20`, `AUDIT_LOG_OVERVIEW_DEVICE_LIMIT = 10`). Trước khi đọc luồng, hãy nắm bảng toàn bộ state của hook này:

| State / Ref | Giá trị ban đầu | Vai trò |
|---|---|---|
| `selectedDeviceId` | `'ALL'` | Chọn xem tổng hợp tối đa 10 thiết bị hay lọc 1 thiết bị cụ thể. |
| `activeLogType` | `'ACTION'` | Chuyển giữa `'ACTION'` (lệnh điều khiển) và `'TELEMETRY'` (số đo cảm biến). |
| `filterActionType` | `'ALL'` | Lọc nguồn điều khiển: `'ALL' | 'MANUAL' | 'AUTOMATED'`. |
| `filterOfflineOnly` | `false` | Chỉ xem các bản ghi đồng bộ bù từ Flash sau khi mất mạng. |
| `fromDate` / `toDate` | `''` / `''` | Hai ô nhập `<input type="date">` lọc theo ngày (giờ Việt Nam `UTC+7`). |
| `page` / `setPage` (qua `useTablePage(pageKey, totalPages)`) | `0` | Hook phụ `useTablePage` gắn trang hiện tại với `pageKey` và kẹp trong `[0, totalPages - 1]`, giúp đổi bộ lọc tự về trang `0`. |
| `total` / `totalPages` | `0` / `0` | Tổng số bản ghi và tổng số trang hiển thị ở `TablePagination`. |
| `inventory` | `undefined` | Danh sách **tất cả thiết bị kể cả `SENSOR`** nạp từ `getSpacesBySystemId` + `devicesApi.getDevices` để dùng cho tab Chỉ số cảm biến. |
| `actionLogs` / `telemetryLogs` | `[]` / `[]` | Mảng dòng log đã chuẩn hóa và sắp xếp mới nhất lên đầu. |
| `loadedQuery` (`current = loadedQuery === query`) | `''` | Đối chiếu truy vấn đã tải xong với `query` hiện tại để không lóe dữ liệu của bộ lọc cũ trong lúc chuyển trang/chuyển tab. |
| `isLoading` / `isRefreshing` | `false` / `false` | Phân biệt skeleton lần đầu (`!hasLoadedOnceRef.current`) với làm mới ngầm. |
| `error` | `null` | Lỗi tổng, lỗi `fromDate > toDate`, hoặc cảnh báo tải thiếu một phần thiết bị. |
| `hasLoadedOnceRef` / `fetching` / `requestVersion` | `false` / `false` / `0` | Ref chống nhấp nháy skeleton, khóa trùng polling và bộ đếm hủy kết quả từ request cũ (`cancelRequest`). |

#### Đọc chậm 4 cơ chế thông minh trong `useAuditLogs`

1. **`signature` + `stableUsageDevices` chặn gọi API thừa từ đồng hồ 1 giây:** Vì `EnergyPage` truyền `deviceUsages` vào `AuditLogsTab`, mà `tickLiveRuntime()` lại tạo mảng `deviceUsages` mới **mỗi 1 giây** để cộng `runtime_seconds`, nếu đưa thẳng `deviceUsages` vào dependency của `useEffect`, tab Nhật ký sẽ gọi lại API 1 lần mỗi giây! Hook tạo chuỗi `signature = JSON.stringify(...)` đã sắp xếp chỉ gồm `(device_id, device_name, space_name, 'ACTUATOR')`, rồi memo hóa `stableUsageDevices = useMemo(() => JSON.parse(signature), [signature])`. Nhờ đó tham chiếu chỉ đổi khi thêm/bớt/đổi tên thiết bị, đứng yên hoàn toàn khi số giây nhảy.
2. **Nạp `inventory` riêng để thấy `SENSOR`:** `deviceUsages` chỉ chứa `ACTUATOR` (thiết bị tiêu thụ điện). Khi người dùng chuyển sang tab *Chỉ số cảm biến* (`TELEMETRY`), hook dùng `inventory` đã nạp từ `getSpacesBySystemId(systemId, { size: 100 })` + `devicesApi.getDevices` để hiện các cảm biến Nhiệt độ, Khí gas, Ánh sáng, Chuyển động trong dropdown chọn thiết bị.
3. **2 chế độ phân trang (`ALL` tối đa 10 thiết bị × 20 dòng vs 1 thiết bị phân trang server), kèm `loadAvailablePages`:**
   - Khi `selectedDeviceId === 'ALL'` (`overview = true`), `serverPage` luôn giữ ở `0`. Hook cắt tối đa **`AUDIT_LOG_OVERVIEW_DEVICE_LIMIT = 10`** thiết bị phù hợp, gọi song song tối đa 10 request (`size = 20`) bằng `Promise.allSettled` qua `loadAvailablePages`, gộp mảng trả về rồi `.sort()` giảm dần theo `created_at`. Lúc này `total = combined.length` (tối đa 200 dòng), `totalPages = Math.ceil(combined.length / 20)` và bảng cắt trang trên client bằng `.slice(start, start + 20)`.
   - Nếu một trong số thiết bị vừa bị xóa mềm trả `404` hoặc lỗi mạng cục bộ (`available.length < outcomes.length`), `loadAvailablePages` vẫn cứu các thiết bị thành công và đặt cảnh báo nhẹ `partial`: `'Chưa tải được nhật ký của một số thiết bị.'` thay vì trắng cả bảng. Chỉ khi **mọi** thiết bị cùng lỗi mới ném `'Không tải được nhật ký thiết bị.'`.
   - Khi chọn 1 thiết bị cụ thể (`overview = false`), `serverPage = page` và bảng dùng phân trang thật trực tiếp từ `PageResponse` của server (`totalElements`, `totalPages`, `size = 20`).
4. **`pageKey` tự reset trang & polling 5 giây chỉ chạy ở trang 0:**
   - `pageKey = JSON.stringify([systemId, effectiveSelectedDeviceId, activeLogType, fromDate, toDate, filterActionType, filterOfflineOnly])`. Khi `pageKey` đổi, `useTablePage(pageKey, totalPages)` tự trả `page = 0` và cập nhật `selection` đồng bộ.
   - Mốc ngày gửi đi được nối tường minh múi giờ Việt Nam: `from: ${fromDate}T00:00:00+07:00`, `to: ${toDate}T23:59:59.999999+07:00`.
   - Polling 5 giây chỉ bật khi **`page === 0`** (`if (page !== 0) return;`) và tab đang hiển thị (`document.visibilityState === 'visible'`) để người dùng đang đọc trang 2, trang 3 của nhật ký cũ không bị giật hay trôi dòng bởi log mới vừa đổ vào trang 0.

### 3. Bảng 6 component giao diện của F06

| Component | Trách nhiệm chính & Điểm kỹ thuật đáng chú ý |
|---|---|
| `EnergyHeader.tsx` | Chọn System (`systems`), chọn nhanh `7D / 14D / 30D / THIS_MONTH`, hiển thị khoảng ngày `({fromDate} → {toDate})` và nút Làm mới (`onRefresh`). (Nhánh `CUSTOM` đã có sẵn trong `store.ts`, trên UI hiện chỉ hiển thị 4 nút preset nhanh). |
| `EnergyStatsCards.tsx` | 4 thẻ KPI Bento: Tổng thời gian chạy (kèm phân tách Tự động / Thủ công và `%` tự động), Điện năng ước tính (`formatKwhDisplay`), Chi phí ước tính (theo `electricity_price_per_kwh`), và Đang bật hiện tại (`activeDevicesCount / totalDevicesCount`). |
| `EnergyUsageChart.tsx` | **Tự vẽ bằng SVG thuần (`viewBox="0 0 740 220"`), KHÔNG dùng Recharts hay Chart.js** (dù docstring ở Controller cũ vẫn nhắc chữ Recharts). Dùng `fillDailyUsageTimeline` để lấp ngày 0 (`<= 90` ngày), tính toán `linePath` (đường chính), `areaPath` (vùng tô chuyển sắc dưới đường) và `autoLinePath` (đường phụ cho `auto_runtime_seconds`), kèm tooltip tự lật trái/phải/trên/dưới theo `xRatio` và `y` để không tràn khung khi hover cột đầu hoặc cuối! Cho phép đổi 3 metric: `runtime`, `kwh`, `cost`. |

#### Đọc chậm cách `EnergyUsageChart.tsx` tính tọa độ SVG từ mảng ngày

```ts
const usableW = 740 - 48 - 24; // 668px chiều ngang vẽ điểm
const usableH = 220 - 32 - 24; // 164px chiều cao vẽ giá trị
const stepX = count > 1 ? usableW / (count - 1) : 0;
const getX = (idx: number) => (count > 1 ? 48 + idx * stepX : 48 + usableW / 2);
const getY = (val: number) => 24 + usableH - Math.min(1, Math.max(0, val / currentMax)) * usableH;
```

1. **Chống bẹp biểu đồ khi mọi ngày đều bằng 0:** Nếu `rawMax === 0`, code gán `currentMax` mặc định (`1h`, `0.1 kWh`, hoặc `100 đ`); nếu có số dương thì nhân `rawMax * 1.15` để chừa 15% khoảng trống phía trên đỉnh đường.
2. **Xử lý trường hợp chỉ có 1 ngày dữ liệu (`count === 1`):** `getX(0)` đặt điểm nằm chính giữa trục ngang (`48 + usableW / 2`) thay vì chia cho `count - 1 = 0`.
3. **Chống tràn tooltip ở hai mép:** Dựa vào `xRatio = hoveredCoords.x / 740`, nếu điểm hover nằm ở 20% bên trái (`< 0.2`) thì dịch tooltip sang phải (`translate-x-2`); ở 20% bên phải (`> 0.8`) thì lật sang trái (`-translate-x-[calc(100%+8px)]`); còn nếu điểm ở nửa trên (`y < 120`) thì thả tooltip xuống dưới điểm thay vì nổi lên trên.
| `DeviceUsageTable.tsx` | Banner cảnh báo đỏ rung chuông nếu có `alertCount > 0`. Ô tìm tên/phòng, dropdown lọc phòng, phân trang `10` thiết bị/trang qua `useDeviceUsageTable` + `TablePagination`, bảng xếp hạng có cột Công suất hiệu dụng (W), Giờ chạy, kWh (`formatKwhDisplay(..., 3, 0.001)`), Tiền, huy hiệu `ON (...)` (`formatOnBadgeDuration`), và badge vượt ngưỡng `max_on_minutes`. Thiết bị đã xóa mềm vẫn hiện tên kèm `" (Đã gỡ bỏ)"`. |
| `AuditLogsTab.tsx` | Thanh chuyển `Lệnh điều khiển` / `Chỉ số cảm biến`, nút Refresh, 2 ô ngày `UTC+7`, dropdown chọn thiết bị, bộ lọc `ALL/MANUAL/AUTOMATED`, checkbox `Chỉ xem bản ghi đồng bộ bù`, thông báo tóm tắt khi ở chế độ `ALL`, banner `error`, `AuditLogsTable`, và `TablePagination` (`Trang X / Y`). |
| `AuditLogsTable.tsx` | Gọi `auditRow(log)` từ `formatAuditPayload.ts` (đã định dạng sẵn giờ `Asia/Ho_Chi_Minh`, nhãn nguồn và dịch payload thành tiếng Việt dễ hiểu, kèm thẻ `<details><summary>Chi tiết kỹ thuật</summary><pre>JSON</pre></details>` để khi cần mới bung JSON thô). |

### Câu 9. Tại sao `useAuditLogs` chỉ bật polling 5 giây khi `page === 0`, và tại sao phải tách `signature` + `stableUsageDevices`?

Khi người dùng lùi về trang 2 hoặc trang 3 để tra lại sự cố chiều hôm qua, nếu trang vẫn âm thầm gọi lại API mỗi 5 giây trong khi có log mới đẩy vào đầu trang 0, toàn bộ các dòng trên trang 2 sẽ bị xô lệch xuống trang 3 ngay trước mắt người đọc; nên dừng polling khi `page !== 0` là rất cần thiết. Còn `signature` + `stableUsageDevices` chặn việc mảng `deviceUsages` bị `tickLiveRuntime()` tạo mới mỗi 1 giây làm kích hoạt `loadRealLogs` bắn request dồn dập 60 lần/phút.

## Frontend 5 · Trang EnergyPage và ba luồng demo bảo vệ

Bây giờ ghép mọi tầng từ PostgreSQL, Algorithm/Service, Controller đến Store, Hook và UI trên một đường thẳng duy nhất qua `frontend/src/features/energy/EnergyPage.tsx` (220 dòng).

### 1. Trang `EnergyPage` điều phối Store, Timer và JSX thế nào?

1. **Đầu vào:** Gọi `useEnergySystems()` lấy danh sách nhà và `hookSystemId`; nối vào `useEnergyStore()`. Đồng bộ query `?tab=logs` / `?tab=analytics` qua `useSearchParams()`. Khi `hookSystemId` đổi, `useEffect` gọi `setSelectedSystemId` → tự xóa dữ liệu cũ và gọi `fetchEnergyData()`. Gắn `key={selectedSystemId}` vào `<DeviceUsageTable>` để reset ô tìm kiếm/phòng/trang khi đổi nhà.
2. **Hai bộ đếm chạy song song:** Mở `EnergyPage.tsx` dòng 58–99 để nhìn trực tiếp cách hai timer phối hợp với nhau:

```tsx
// 1) Bộ đếm Stopwatch 1 giây tại chỗ khi có thiết bị đang bật
useEffect(() => {
  if (!hasActiveDevice) return;
  const timer = setInterval(() => {
    tickLiveRuntime();
  }, 1000);
  return () => clearInterval(timer);
}, [hasActiveDevice, tickLiveRuntime]);

// 2) Đồng bộ ngầm với Backend (Silent Stale-While-Revalidate mỗi 5 giây)
useEffect(() => {
  if (!selectedSystemId && !hookSystemId) return;
  const interval = setInterval(() => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      fetchEnergyData({ silent: true });
    }
  }, 5000);
  // ... gắn thêm window focus và document visibilitychange ...
```

   - Bộ đếm 1 giây **chỉ bật khi `hasActiveDevice === true`** (`deviceUsages.some(d => d.is_currently_on)`) — nếu mọi thiết bị đều tắt, không tốn bất kỳ chu kỳ render nào mỗi giây.
   - Bộ đếm 5 giây kèm listener **`window.focus`** và **`document.visibilitychange`**: chỉ gọi `fetchEnergyData({ silent: true })` khi tab trình duyệt đang hiển thị (`visibilityState === 'visible'`), tránh gọi ngầm vô ích khi người dùng thu nhỏ hoặc chuyển sang tab khác; khi vừa quay lại tab từ Dashboard, dữ liệu lập tức được làm mới ngay.
3. **2 nút tab thực tế trên giao diện:** Tuy type `ActiveTab` khai báo 3 giá trị, giao diện chỉ vẽ 2 nút: **`Tổng quan & Thiết bị`** (`analytics`, có chấm đỏ `animate-ping` cảnh báo nếu có thiết bị bật quên) và **`Nhật ký điều khiển & Cảm biến`** (`logs`).

| Khu vực JSX trong `EnergyPage.tsx` | Dữ liệu và điều kiện hiển thị |
|---|---|
| Loading / Empty hệ thống | Spinner khi `isSystemsLoading`; banner lỗi nếu `systemsError`; `Notice` hướng dẫn sang Systems & Spaces nếu `systems.length === 0`. |
| `EnergyHeader` + Banner `error` | Luôn hiện khi có ít nhất 1 System; banner đỏ chỉ hiện nếu `error` từ `useEnergyStore` khác `null`. |
| `EnergyStatsCards` | Nhận `summary`, `isLoading`, `activeDevicesCount` (đếm tại chỗ từ `deviceUsages.filter(d => d.is_currently_on)`), `totalDevicesCount`. |
| Tab `analytics` (`activeTab !== 'logs'`) | Render `EnergyUsageChart` (SVG đường & vùng) + `DeviceUsageTable` (bảng xếp hạng & cảnh báo). |
| Tab `logs` (`activeTab === 'logs'`) | Render `AuditLogsTab` nhận `selectedSystemId || hookSystemId` và `deviceUsages`. |

### Luồng 1. Bật một thiết bị và quan sát đồng hồ + kWh nhảy live trên `/energy`

1. **Tạo dữ liệu thật:** Sang `/dashboard` hoặc `/devices`, bật một đèn/quạt có công suất (ví dụ `100 W`, cài `max_on_minutes = 1` nếu muốn test cảnh báo). Backend ghi `ActionLog (MANUAL, power: ON)` với `createdAt` hiện tại.
2. **Mở `/energy` và kiểm tra Network:** Trình duyệt gửi 3 request song song `GET /api/v1/energy/summary`, `/devices`, `/daily`. `EnergyServiceImpl` gọi `computeTodayLiveStats` → `ActionLogRuntimeCalculator.pairDayLogs` thấy phiên đang mở tới `nowMillis`, trả `is_currently_on: true` và `current_on_duration_seconds`.
3. **Quan sát UI mỗi giây và mỗi 5 giây:** Trên `DeviceUsageTable`, chấm xanh hiện lên, thời lượng bật và kWh tăng dần từng giây nhờ `tickLiveRuntime()`. Mở DevTools Network lọc `energy` sẽ thấy đúng mỗi 5 giây mới có một cụm 3 request ngầm (*silent SWR*) hòa giải lại với Backend; sau 60 giây đồng hồ tại chỗ tự bật cảnh báo bật quên (`is_over_runtime_alert = true`) và chấm đỏ trên tab `Tổng quan & Thiết bị` nhấp nháy ngay.

### Luồng 2. Đổi khoảng thời gian, đổi đơn giá điện ở `/systems` và xem tiền điện tính động

1. **Đổi giá điện:** Sang `/systems`, sửa ngôi nhà từ `2.500` đ/kWh lên `4.000` đ/kWh (`PUT /api/v1/systems/{id}`). Quay lại `/energy`, bạn sẽ thấy thẻ `Chi phí ước tính`, đường `cost` trên biểu đồ SVG và cột chi phí của **tất cả các ngày trong kỳ** tăng lên theo tỷ lệ mới ngay lập tức mà không cần chạy job tính lại bảng `daily_energy_usage`. Lý do là `EnergyServiceImpl.resolveDynamicEstimatedCost()` luôn nhân động `totalKwh * currentSystemUnitPrice` khi đọc.
2. **Kiểm tra lấp ngày trống SVG & chống race:** Đổi nhanh preset từ `7D` → `14D` → `30D` → `THIS_MONTH` (trong vòng `<= 90` ngày): `fillDailyUsageTimeline` tự điền các ngày chưa phát sinh hoạt động với giá trị `0` để đường SVG liên tục, còn `energyRequestId` đảm bảo nếu gói `7D` về trễ sau gói `30D` thì kết quả `7D` bị hủy bỏ.

### Luồng 3. Tra cứu Nhật ký có bộ lọc ngày, nguồn Thủ công/Tự động và đối chiếu tài liệu kiểm thử

1. **Mở tab `Nhật ký điều khiển & Cảm biến`:** Khi chuyển sang `Chỉ số cảm biến`, dropdown thiết bị tự hiện thêm các `SENSOR` nhờ `inventory` nạp riêng từ Spaces & Devices.
2. **Lọc server-side & xem JSON gốc:** Chọn 1 thiết bị cụ thể, chọn `Tự động` (`AUTOMATED`) hoặc nhập khoảng `Từ ngày` / `Đến ngày`. Mở Network kiểm tra URL gọi `GET /api/v1/devices/{id}/actions?...&from=...T00:00:00+07:00&to=...T23:59:59.999999+07:00&actionType=AUTOMATED`. Thử bấm lùi sang trang 2 (`page = 1`) và quan sát Network không còn tự polling 5 giây nữa.
3. **Xem payload tiếng Việt và JSON kỹ thuật:** Quan sát cột Hoạt động dịch `power: ON` → `Bật thiết bị`, `temperature: 29.5` → `Nhiệt độ 29,5 °C`; bấm *"Chi tiết kỹ thuật"* (`<details>`) để đối chiếu JSON thô trả về từ B06.
4. **Đối chiếu tài liệu kiểm thử (`ST-ENG-08/09/10`):** Lưu ý rằng bộ testcase `ST` viết ở thời điểm cũ có thể còn mô tả một vài điểm đã được cải tiến trong code hiện tại (ví dụ lọc ngày và `actionType` hiện đã lọc trực tiếp ở SQL phía Backend cho cả trang phân tích, không còn lọc mảng thủ công ở client, và `DailyUsagePoint` của biểu đồ được vẽ bằng SVG thuần chứ không phải Recharts). Khi demo hãy chỉ đúng hành vi code đang chạy và giải thích rành mạch nâng cấp này.

### Câu 10. Khi người dùng xóa mềm một bóng đèn đã bật tốn điện tuần trước rồi quay lại `/energy`, chuyện gì xảy ra ở tab Tổng quan và tab Nhật ký?

Ở tab **Tổng quan (`B11`)**, nhờ hai câu native SQL `findAllBySystemIdIncludeDeleted` và `findBySpaceIdInIncludeDeleted` bỏ qua `@SQLRestriction`, bóng đèn đó vẫn giữ tên kèm đuôi **`" (Đã gỡ bỏ)"`** trong `DeviceUsageTable` và phần kWh/tiền điện tuần trước vẫn nằm nguyên trong tổng chi phí của nhà (nếu có hoạt động > 0). Ngược lại, ở tab **Nhật ký (`B06`)**, danh sách thiết bị đang sống không còn bóng đèn đã xóa, và nếu gọi trực tiếp `/api/v1/devices/{id}/actions`, `AclSecurityService` chạy qua ORM chuẩn có `@SQLRestriction` sẽ trả `404 DEVICE_NOT_FOUND`.

**Cách trả lời khi bảo vệ.** “Thiết kế tách bạch rõ hai nhu cầu: báo cáo tài chính/điện năng của ngôi nhà dùng native SQL giữ lại thiết bị đã xóa mềm để không hụt số liệu lịch sử, còn tra cứu nhật ký chi tiết của một thiết bị chỉ phục vụ thiết bị còn hiệu lực qua `AclSecurityService`.”
