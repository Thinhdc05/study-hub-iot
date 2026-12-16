# Dashboard động & Widget · B14 / F11

**B14** lưu cấu hình bố cục các widget ghim bằng `JSONB` theo từng người dùng và ngôi nhà, đồng thời tổng hợp thống kê tổng quan cùng dòng sự kiện gần đây từ `notifications` và `action_logs`. **F11** là trang `/` (`DashboardOverviewPage`) hiển thị 4 thẻ KPI, băng rôn cảnh báo `Cần chú ý`, lưới thẻ phòng `Không gian của bạn` kèm ngăn trượt `RoomDrawer`, biểu đồ `Điện năng 7 ngày · kWh`, danh sách `Điều khiển nhanh` và `Hoạt động gần đây`.

Đọc Backend từ bảng PostgreSQL và truy vấn `UNION ALL` đến REST Controller. Sau đó đọc Frontend từ `spaceMeta`, cache `localStorage`, Zustand Store chống race đến `useDashboardOverview`, `useDashboardInsights` và `utils/overview.ts` (kế thừa kiến trúc tách hook/subcomponent từ `#72` và bản thiết kế lại UI `#82`). Cuối Frontend 5 có ba luồng demo bảo vệ hoàn chỉnh.

## Backend 1 · Bảng `dashboard_configs`, chỉ mục `COALESCE` và nguồn sự kiện

Bắt đầu ở PostgreSQL để hiểu cách hệ thống vừa lưu được **bố cục riêng cho từng ngôi nhà**, vừa lưu được **bố cục toàn cục (`Tất cả hệ thống`)** trong cùng một bảng duy nhất. Ta sẽ giữ hai câu hỏi xuyên suốt bài này. Một là **vì sao một ràng buộc `UNIQUE(user_id, system_id)` thông thường lại hỏng khi `system_id IS NULL` trong PostgreSQL**. Hai là **lưu mảng `widgets` bằng `JSONB` có điểm mạnh gì và đánh đổi rủi ro gì theo thời gian**.

### 1. Đọc file migration `V20261031211500__create_user_dashboard_configs.sql`

Mở `backend/src/main/resources/db/migration/V20261031211500__create_user_dashboard_configs.sql` (23 dòng):

```sql
CREATE TABLE IF NOT EXISTS dashboard_configs (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    user_id UUID NOT NULL,
    system_id UUID,
    layout_name VARCHAR(100) NOT NULL DEFAULT 'Default Dashboard',
    widgets JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT fk_dashboard_config_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_dashboard_config_system FOREIGN KEY (system_id) REFERENCES systems (id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_dashboard_user_system
    ON dashboard_configs (user_id, COALESCE(system_id, '00000000-0000-0000-0000-000000000000'));

CREATE INDEX IF NOT EXISTS idx_dashboard_configs_user_id ON dashboard_configs (user_id);
```

| Phần SQL | Đọc thành lời |
|---|---|
| `system_id UUID` (cho phép `NULL`) | Khi xem một nhà cụ thể, `system_id` mang UUID của nhà đó. Khi người dùng chọn chế độ **Toàn cục (`ALL`)**, `system_id` là `NULL`. |
| `widgets JSONB NOT NULL DEFAULT '[]'::jsonb` | Lưu trực tiếp danh sách cấu hình các thẻ widget ghim (ID, loại widget, `deviceId`, tiêu đề, thứ tự, độ rộng) thành một mảng JSON nhị phân gọn gàng thay vì tách bảng `dashboard_widgets` rườm rà. |
| `ON DELETE CASCADE` ở cả 2 khóa ngoại | Xóa User hoặc xóa System thì cấu hình Dashboard ăn theo tự động dọn sạch theo, không để lại rác mồ côi. |
| `uq_dashboard_user_system` với `COALESCE(...)` | **Chỉ mục duy nhất dạng biểu thức (*functional unique index*)**: thay giá trị `NULL` bằng UUID toàn số `0` khi đánh chỉ mục để ép mỗi user chỉ có **tối đa 1 bản ghi toàn cục** và **1 bản ghi cho mỗi System**. |

### 2. Kiến thức mới · Vì sao `UNIQUE(user_id, system_id)` thất bại khi `system_id IS NULL`?

Trong chuẩn SQL và PostgreSQL, `NULL` có nghĩa là *“chưa biết / không xác định”*, cho nên phép so sánh **`NULL = NULL` trả về `UNKNOWN` (không bằng nhau)**. Nếu bạn viết ràng buộc bình thường `UNIQUE(user_id, system_id)`:
- Lần 1 chèn `('user-1', NULL)` → Thành công.
- Lần 2 chèn tiếp `('user-1', NULL)` → PostgreSQL coi `NULL` thứ hai **không trùng** với `NULL` thứ nhất và cho phép chèn luôn dòng thứ 2, thứ 3... Kết quả một người dùng bị trùng hàng loạt bản ghi Dashboard toàn cục, khiến `findGlobalByUserId` sau này ném lỗi `IncorrectResultSizeDataAccessException` (`500`).

Nhờ biểu thức `COALESCE(system_id, '00000000-0000-0000-0000-000000000000')`:

```text
Bản ghi toàn cục 1: (user-1, NULL) -> khóa index là ('user-1', '00000000-...')
Bản ghi toàn cục 2: (user-1, NULL) -> khóa index cũng là ('user-1', '00000000-...') -> BỊ CHẶN TRÙNG!
Bản ghi Nhà A:      (user-1, '3c1a...') -> khóa index là ('user-1', '3c1a...') -> HỢP LỆ, KHÔNG ĐỤNG!
Bản ghi của User 2: (user-2, NULL) -> khóa index là ('user-2', '00000000-...') -> HỢP LỆ, KHÁC USER!
```

| Câu hỏi kiểm tra nhanh | Giải thích |
|---|---|
| Có sợ `system_id` thật trùng với UUID `'00000000-...'` không? | `systems.id` sinh bởi `gen_random_uuid()` (UUIDv4 ngẫu nhiên 122 bit), xác suất đụng UUID toàn số 0 coi như bằng `0`. |
| Tại sao thêm riêng `idx_dashboard_configs_user_id`? | Để khi người dùng truy vấn danh sách hoặc xóa User có `ON DELETE CASCADE`, PostgreSQL tìm nhanh tất cả cấu hình thuộc `user_id` mà không phải quét toàn bảng. |

### 3. Entity `DashboardConfig` và giới hạn thiết kế của `JSONB`

Mở `backend/src/main/java/com/iot/platform/modules/system/dashboard/DashboardConfig.java` (47 dòng) để nhìn cách JPA ánh xạ cột `JSONB`:

```java
@JdbcTypeCode(SqlTypes.JSON)
@Column(name = "widgets", columnDefinition = "jsonb")
@Builder.Default
private List<DashboardWidgetDto> widgets = new ArrayList<>();
```

- Kế thừa `BaseEntity` (`@SuperBuilder`), nên `id` (`@GeneratedValue(strategy = GenerationType.UUID)`), `createdAt` (`@CreationTimestamp`) và `updatedAt` (`@UpdateTimestamp`) được thừa hưởng trực tiếp từ lớp cha thay vì viết lại `@PrePersist` / `@PreUpdate` trong `DashboardConfig`.
- Ánh xạ vào bảng `dashboard_configs` với các cột `userId`, `systemId`, `layoutName` (mặc định `"Default Dashboard"`, tối đa 100 ký tự) và `widgets`.
- Nhờ `@JdbcTypeCode(SqlTypes.JSON)` của Hibernate 6/7, tầng Java làm việc trực tiếp trên `List<DashboardWidgetDto>` có kiểu tường minh thay vì tự gọi `ObjectMapper` ép chuỗi JSON tay.

| Đặc điểm lưu `widgets` bằng `JSONB` | Tác động thực tế |
|---|---|
| Thuận lợi đọc/ghi theo bố cục | Một câu `SELECT` theo `(user_id, system_id)` tải trọn mảng tối đa 50 widget chỉ trong 1 dòng, không cần `JOIN` thêm bảng con `dashboard_widgets` hay xử lý chèn/xóa từng hàng khi đổi thứ tự. |
| **Giới hạn khóa ngoại theo thời gian** | Vì `deviceId` nằm bên trong JSONB, PostgreSQL **không thể đặt `FOREIGN KEY`** sang `devices.id`. Nếu người dùng ghim một đèn rồi sang trang Devices xóa mềm hoặc chuyển nó sang nhà khác, JSONB vẫn giữ ID cũ tới khi người dùng mở Modal lưu lại bố cục mới. |

### Câu 1. Nếu chỉ dùng cột `JSONB widgets` để giữ `deviceId`, làm sao tránh crash khi thiết bị đó bị xóa?

Ở tầng DB không thể cascade vào từng phần tử bên trong mảng `JSONB`, nên đây là giới hạn chủ đích đổi lấy sự linh hoạt cho phép người dùng lưu danh sách ghim và sắp xếp thứ tự nhanh gọn. Ở tầng hiển thị Frontend (`frontend/src/features/dashboard/utils/overview.ts`), hàm `buildOverview()` dựng bản đồ `rows` từ danh sách `devices` thực tế trong phạm vi `systemId` đang chọn rồi mới ánh xạ `widgets` qua `rows.get(widget.deviceId ?? '') ?? []` (bằng `flatMap`); do đó bất kỳ `widget.deviceId` nào không còn tồn tại (đã xóa) đều bị bỏ qua an toàn mà không gây crash, còn thiết bị có `status === 'INACTIVE'` hay Gateway offline được đánh dấu `stale = true` (`disabled = true`) ngay trên `ControlRows`.

## Backend 2 · Repository cấu hình và truy vấn `UNION ALL` lịch sử hoạt động

Bài trước giải thích cách lưu bố cục Dashboard; bài này giải đáp phần dữ liệu khó nhất trên màn hình tổng quan: **khối *Hoạt động & Sự kiện gần đây* ghép cả thông báo hệ thống lẫn lịch sử bật/tắt thiết bị theo đúng thứ tự thời gian**. Ta giữ hai câu hỏi: **(1) Vì sao cùng ở bảng điều khiển mà bảng `notifications` và `action_logs` lại có cách tính múi giờ khác nhau trong câu SQL?** **(2) Native SQL truy vấn `action_logs JOIN devices` tạo ra hệ quả gì nếu có thiết bị đã bị xóa mềm?**

### 1. Hai hàm JPQL tra cứu cấu hình trong `DashboardConfigRepository`

Mở `backend/src/main/java/com/iot/platform/modules/system/dashboard/DashboardConfigRepository.java` (63 dòng):

```java
@Query("SELECT d FROM DashboardConfig d WHERE d.userId = :userId AND d.systemId = :systemId")
Optional<DashboardConfig> findByUserIdAndSystemId(@Param("userId") UUID userId, @Param("systemId") UUID systemId);

@Query("SELECT d FROM DashboardConfig d WHERE d.userId = :userId AND d.systemId IS NULL")
Optional<DashboardConfig> findGlobalByUserId(@Param("userId") UUID userId);
```

Tại sao phải tách hai hàm JPQL riêng thay vì truyền `systemId = null` vào một hàm `findByUserIdAndSystemId`? Bởi trong SQL/JPQL, `d.systemId = :systemId` khi tham số bằng `null` sinh ra `system_id = NULL` — **luôn trả rỗng**! Phải viết tường minh `IS NULL` ở `findGlobalByUserId` mới lấy đúng dòng cấu hình Toàn cục.

### 2. Đọc từng dòng câu Native SQL `recentActivity` (`UNION ALL` post-#74)

Sau đợt merge module Notification với nhóm, Dashboard bổ sung Interface Projection `Activity` và câu truy vấn Native SQL hợp nhất hai nguồn sự kiện:

```sql
SELECT id, text, kind, CAST(EXTRACT(EPOCH FROM event_time) * 1000 AS bigint) AS "timeMillis",
    received_only AS "receivedOnly"
FROM (
    (SELECT n.id, CASE n.kind
        WHEN 'GATEWAY_OFFLINE' THEN concat('Gateway mất kết nối · ', n.subject_name)
        WHEN 'GATEWAY_ONLINE' THEN concat('Gateway đã kết nối · ', n.subject_name)
        ELSE concat('Luật được kích hoạt · ', n.subject_name) END AS text,
        n.kind, coalesce(n.occurred_at, n.received_at) AS event_time,
        n.occurred_at IS NULL AS received_only
    FROM notifications n
    WHERE n.recipient_id = :userId AND n.system_id IN (:systemIds)
    ORDER BY event_time DESC, n.id DESC LIMIT 10)
    UNION ALL
    (SELECT a.id, concat(d.name, ' · ', CASE upper(a.command_payload ->> 'power')
        WHEN 'ON' THEN 'Bật thiết bị' WHEN 'OFF' THEN 'Tắt thiết bị'
        ELSE 'Ghi nhận điều khiển' END), 'ACTION',
        a.created_at AT TIME ZONE :logZone, false
    FROM action_logs a JOIN devices d ON d.id = a.device_id
    JOIN spaces sp ON sp.id = d.space_id JOIN systems sys ON sys.id = sp.system_id
    WHERE sys.owner_id = :userId AND sys.id IN (:systemIds) AND a.created_at IS NOT NULL
    ORDER BY a.created_at DESC, a.id DESC LIMIT 10)
) activity
ORDER BY event_time DESC, id DESC LIMIT 10
```

| Mảnh SQL | Đọc thành lời |
|---|---|
| Nhánh 1 (`notifications n`) | Lấy 10 thông báo mới nhất (`GATEWAY_OFFLINE`, `GATEWAY_ONLINE`, `RULE_TRIGGERED`) thuộc các `systemIds` đang xem. Ưu tiên `occurred_at` (giờ xảy ra sự cố), nếu `NULL` mới rơi về `received_at` và đánh dấu `received_only = true` để UI hiện nhãn *"Giờ nhận · "*. |
| Nhánh 2 (`action_logs a`) | Join từ `action_logs → devices → spaces → systems` của chủ nhà. Trích `a.command_payload ->> 'power'` ngay trong Postgres (`ON` / `OFF` / mặc định `'Ghi nhận điều khiển'`), gán cố định `kind = 'ACTION'` và `received_only = false`. |
| `a.created_at AT TIME ZONE :logZone` | **Cực kỳ quan trọng:** Bảng `notifications` dùng `TIMESTAMPTZ` (có múi giờ), còn `action_logs.created_at` dùng `TIMESTAMP WITHOUT TIME ZONE` (lưu giờ local JVM `Asia/Ho_Chi_Minh`). Khi `UNION ALL` hai kiểu này với nhau, PostgreSQL dùng `AT TIME ZONE :logZone` (tức `"Asia/Ho_Chi_Minh"` từ `ZoneId.systemDefault().getId()`) để biến `TIMESTAMP` không múi giờ thành **`TIMESTAMPTZ` đồng nhất**, nhờ vậy lúc `EXTRACT(EPOCH ...)` không bị lệch 7 tiếng! |
| `CAST(EXTRACT(EPOCH FROM event_time) * 1000 AS bigint)` | Đổi thời điểm thành số mili-giây Unix Epoch (`long getTimeMillis()` trong interface `Activity`), rồi `Service` biến thành ISO-8601 chuẩn UTC truyền về React. |
| `LIMIT 10` ở cả hai nhánh con rồi `LIMIT 10` bên ngoài | Đảm bảo mỗi nhánh tối đa chỉ sắp xếp lấy top 10 trước khi gộp 20 dòng lại chọn top 10 cuối cùng — tránh quét hàng vạn bản ghi cũ. |
| Bỏ qua `@SQLRestriction` | Vì là `nativeQuery = true` JOIN trực tiếp bảng `devices` và `spaces`, câu SQL này **không tự lọc `deleted_at IS NULL`**; một lệnh điều khiển quá khứ của thiết bị đã xóa mềm vẫn hiện bình thường trong dòng lịch sử sự kiện. |

### 3. Kiến thức mới · `UNION ALL` vs `UNION` và quy tắc kiểu cột trong SQL

- **`UNION` (không có `ALL`):** Sau khi nối 2 kết quả, DB phải chạy thêm bước sắp xếp/băm để **khử dòng trùng lặp** (*deduplicate*) — vừa tốn CPU vừa vô nghĩa khi hai nhánh xuất phát từ 2 bảng khác nhau (`notifications` và `action_logs`) vốn dĩ ID (`UUID`) không bao giờ trùng.
- **`UNION ALL`:** Nối thẳng tập dòng của nhánh dưới vào nhánh trên mà không loại trùng, hiệu năng cao hơn rõ rệt. Trong SQL, **tên cột và kiểu dữ liệu của kết quả gộp được quyết định theo nhánh `SELECT` đầu tiên**, vì thế nhánh 1 đặt alias `AS text`, `AS event_time`, `AS received_only` và ép `event_time` ở nhánh 2 thành `TIMESTAMPTZ` khớp với `notifications.occurred_at`.

### Câu 2. Tại sao nhánh 2 của câu `UNION ALL` phải viết `a.created_at AT TIME ZONE :logZone` thay vì lấy thẳng `a.created_at`?

Bởi `notifications.occurred_at` có kiểu `TIMESTAMP WITH TIME ZONE`, còn `action_logs.created_at` trong `V2__Init_IoT_Core.sql` lại có kiểu `TIMESTAMP` (không kèm múi giờ, đang lưu giờ `Asia/Ho_Chi_Minh` của JVM). Nếu nối trực tiếp hoặc `EXTRACT(EPOCH)` trên `TIMESTAMP` không múi giờ, PostgreSQL có thể hiểu nhầm mốc giờ đó là UTC (nếu session DB là UTC) khiến dòng Nhật ký điều khiển bị lệch đúng **7 tiếng** so với dòng Thông báo Gateway khi xếp chung danh sách!

## Backend 3 · DTO bố cục, thống kê tổng quan và `DashboardConfigMapper`

Repository đã trả cấu hình `DashboardConfig` và projection `Activity`. Bây giờ xem dữ liệu đi ra và đi vào HTTP API của B14 được đóng gói thành những DTO nào và tại sao lớp Mapper ở đây lại viết tay thay vì dùng MapStruct. Ta giữ hai câu hỏi: **(1) Kiểm tra Bean Validation của `SaveDashboardConfigRequest` đang có lỗ hổng gì ở các phần tử bên trong mảng `widgets`?** **(2) Ngoài bố cục widget, `DashboardOverviewStatsResponse` đóng gói những cụm chỉ số nào?**

### 1. Bảng đầy đủ 4 DTO của module Dashboard

Mở các file trong `backend/src/main/java/com/iot/platform/modules/system/dashboard/dto/`:

| DTO | Hướng dữ liệu | Danh sách trường & Validation |
|---|---|---|
| `DashboardWidgetDto` | Hai chiều (nằm trong JSONB và Request/Response) | 7 trường: `id` (`String`), `widgetType` (`String`), `deviceId` (`UUID`), `title` (`String`), `orderIndex` (`Integer`), `colSpan` (`Integer`), `settings` (`Map<String, Object>`). Chú ý: **không gắn annotation Bean Validation nào trên các field con này**. |
| `SaveDashboardConfigRequest` | Input của `PUT /api/v1/dashboard/config` | `systemId` (`UUID`, null nếu lưu cho Dashboard Toàn cục), `layoutName` (`@Size(max = 100)`, mặc định `"Default Dashboard"`), `widgets` (`@Size(max = 50, message = "Tối đa 50 widget...")`). **Lưu ý thực tế:** thiếu annotation **`@Valid`** trên trường `widgets`, nên kể cả có gắn validation trong `DashboardWidgetDto` thì Spring cũng chưa tự kiểm tra từng widget con. |
| `DashboardConfigResponse` | Output của `GET`/`PUT /dashboard/config` | 6 trường: `id`, `userId`, `systemId`, `layoutName`, `widgets`, `updatedAt`. Nếu người dùng chưa từng lưu lần nào, `id` và `updatedAt` có thể `null`. |
| `DashboardOverviewStatsResponse` | Output của `GET /dashboard/stats` | 10 trường: `totalSystems`, `totalDevices`, `onlineDevices`, `offlineDevices`, `totalGateways`, `onlineGateways`, `todayEnergyKwh`, `todayCostVnd`, `activeAlertsCount`, và `recentEvents` (`List<Map<String, Object>>`). |

### 2. JSON thực tế của hai endpoint chính

```json
// GET /api/v1/dashboard/config?systemId=3c1a...
{
  "id": "9f8b...",
  "userId": "7c11...",
  "systemId": "3c1a...",
  "layoutName": "Default Dashboard",
  "widgets": [
    {
      "id": "w-a1b2...",
      "widgetType": "ACTUATOR_SWITCH",
      "deviceId": "a1b2...",
      "title": "Đèn phòng khách",
      "orderIndex": 0,
      "colSpan": 1,
      "settings": {}
    }
  ],
  "updatedAt": "2026-12-03T14:15:00"
}
```

```json
// GET /api/v1/dashboard/stats
{
  "totalSystems": 2,
  "totalDevices": 8,
  "onlineDevices": 6,
  "offlineDevices": 2,
  "totalGateways": 2,
  "onlineGateways": 1,
  "todayEnergyKwh": 1.245,
  "todayCostVnd": 3113,
  "activeAlertsCount": 1,
  "recentEvents": [
    {
      "id": "e102...",
      "text": "Đèn phòng khách · Bật thiết bị",
      "kind": "ACTION",
      "status": "ONLINE",
      "time": "2026-12-03T07:15:00Z",
      "receivedOnly": false
    }
  ]
}
```

### 3. `DashboardConfigMapper` — Vì sao viết tay `@Component` thay vì MapStruct?

Mở `modules/system/dashboard/DashboardConfigMapper.java` (23 dòng):

```java
@Component
public class DashboardConfigMapper {
    public DashboardConfigResponse toResponse(DashboardConfig entity) {
        if (entity == null) return null;
        return DashboardConfigResponse.builder()
                .id(entity.getId()).userId(entity.getUserId()).systemId(entity.getSystemId())
                .layoutName(entity.getLayoutName()).widgets(entity.getWidgets())
                .updatedAt(entity.getUpdatedAt()).build();
    }
}
```

Ở các module có nhiều Entity/DTO lồng phức tạp như System–Space (`SystemMapper`, `SpaceMapper`), MapStruct giúp sinh hàng trăm dòng code copy lúc biên dịch. Riêng `DashboardConfig` chỉ có duy nhất **1 phép chuyển đổi 6 trường phẳng** sang `DashboardConfigResponse` (vì trường `widgets` bên trong `DashboardConfig` vốn đã có sẵn kiểu `List<DashboardWidgetDto>` rồi!), nên tác giả viết thẳng 10 dòng builder trong `@Component` cho gọn và dễ đọc.

### Câu 3. Tại sao khi người dùng chưa từng bấm Tùy chỉnh & Lưu Dashboard lần nào, response `GET /api/v1/dashboard/config` lại trả về `id = null` nhưng mảng `widgets` vẫn có dữ liệu?

Bởi lúc đó bảng `dashboard_configs` chưa có bản ghi nào của user cho `systemId` tương ứng. Thay vì trả về một trang trắng trơn khiến người dùng mới vào thấy Dashboard trống rỗng, `DashboardConfigServiceImpl` tự động chạy `generateDefaultWidgets` lấy tối đa 8 thiết bị đầu tiên dựng tạm một `DashboardConfigResponse` trong bộ nhớ (`id` và `updatedAt` là `null`, `layoutName = "Default Dashboard"`). Chỉ khi người dùng bấm Ghim/Sắp xếp rồi Lưu (`PUT`), bản ghi thật mới được tạo trong PostgreSQL và có `id`.

## Backend 4 · Service tổng hợp liên module và sinh widget mặc định

Dashboard không tự sở hữu dữ liệu thiết bị, phòng hay điện năng mà đóng vai trò **nhạc trưởng liên module**: nó đọc `System`, `Space`, `Device`, `Controller`, gọi sang `EnergyService` của B11 và truy vấn `notifications` + `action_logs` qua Native SQL. Mở `backend/src/main/java/com/iot/platform/modules/system/dashboard/service/impl/DashboardConfigServiceImpl.java` (327 dòng). Ta giữ ba câu hỏi xuyên suốt bài này: **(1) Nếu người dùng chưa từng cấu hình Dashboard, hệ thống tự sinh widget mặc định theo quy tắc nào và có nhược điểm gì với Còi báo động?** **(2) Nếu một người gọi API với `systemId` của người khác, Dashboard báo lỗi `403` hay `404`?** **(3) Nếu xem Dashboard Toàn cục mà 1 trong 3 nhà gặp lỗi khi tính điện live, nhánh fallback xử lý ra sao?**

### 1. Bảng đầy đủ cả 6 hàm trong `DashboardConfigServiceImpl`

| Phạm vi | Tên hàm | Xử lý gì & Thuộc luồng nào? |
|---|---|---|
| `public` | `getDashboardConfig(userId, systemId)` | `@Transactional(readOnly = true)`: kiểm quyền `validateSystemAccess`, tìm trong DB (`findByUserIdAndSystemId` hoặc `findGlobalByUserId`). Nếu có thì map trả về; nếu chưa có thì gọi `generateDefaultWidgets(userId, systemId)` dựng tạm tối đa 8 widget. |
| `public` | `saveDashboardConfig(userId, request)` | `@Transactional`: kiểm quyền `systemId`, tìm dòng cũ để cập nhật (hoặc `builder()` tạo dòng mới). Cập nhật `layoutName` (nếu khác rỗng) và `widgets` (nếu không null), rồi `save` xuống DB. |
| `public` | `getOverviewStats(userId, systemId)` | `@Transactional(readOnly = true)`: tổng hợp số lượng System/Device/Gateway online–offline, gọi `EnergyService` tính điện hôm nay (có fallback sang `DailyEnergyUsageRepository`), đếm `activeAlertsCount` và gọi `buildRecentEvents`. |
| `private` | `validateSystemAccess(systemId, userId)` | Nếu `systemId != null`, gọi `systemRepository.findByIdAndOwnerId(systemId, userId)` — nếu không khớp chủ sở hữu hoặc không tồn tại, ném chung **`404 SYSTEM_NOT_FOUND`**. |
| `private` | `generateDefaultWidgets(userId, systemId)` | Lấy danh sách `spaceIds` (theo 1 System hoặc toàn bộ System của `ownerId`), nạp `devices`, lấy tối đa **8 thiết bị đầu tiên** gắn loại nhị phân `ACTUATOR_SWITCH` hoặc `SENSOR_CLIMATE`. |
| `private` | `buildRecentEvents(userId, systemIds)` | Nếu `systemIds` rỗng trả `List.of()`; ngược lại gọi `recentActivity(userId, systemIds, ZoneId.systemDefault().getId())`, chuyển mili-giây Epoch thành chuỗi ISO UTC (`Instant.ofEpochMilli(...).toString()`), gán `status = ERROR` nếu là `GATEWAY_OFFLINE`. |

### 2. Đọc chậm 4 bài toán cốt lõi trong `DashboardConfigServiceImpl`

#### Bài toán 1 · Sinh tối đa 8 widget mặc định (`generateDefaultWidgets`) và nhược điểm phân loại nhị phân

```java
for (Device dev : devices) {
    if (widgets.size() >= 8) break;
    String widgetType = (dev.getType() == DeviceType.ACTUATOR)
            ? "ACTUATOR_SWITCH"
            : "SENSOR_CLIMATE";
    widgets.add(DashboardWidgetDto.builder()
            .id("widget-" + dev.getId()).widgetType(widgetType)
            .deviceId(dev.getId()).title(dev.getName())
            .orderIndex(order++).colSpan(1).settings(new HashMap<>()).build());
}
```

- **Chỗ dễ nhầm khi bảo vệ:** Backend ở đây **chỉ phân loại nhị phân** dựa vào `DeviceType` (`ACTUATOR` → `ACTUATOR_SWITCH`, mọi `SENSOR` → `SENSOR_CLIMATE`) mà chưa đọc `device.getDriver()`. Vì vậy ở cấu hình mặc định chưa qua tùy chỉnh, một chiếc **Còi báo động (`BUZZER`)** sẽ mang `widgetType = "ACTUATOR_SWITCH"` và một cảm biến Khí gas (`GAS`) mang `"SENSOR_CLIMATE"`. Khi người dùng mở Modal Tùy chỉnh ở Frontend và lưu lại, `store.ts` sẽ dùng `resolveWidgetType(device)` gắn đúng `"ACTUATOR_BUZZER"` hay `"SENSOR_GAS"`; còn ở tầng hiển thị Dashboard sau redesign `#82`, `deviceRow()` trong `utils/overview.ts` và `DeviceIcon.tsx` đọc trực tiếp `device.driver` / `device.template?.driver` nên mọi cảm biến, còi (`BUZZER`) và cửa/rèm (`SERVO`) vẫn hiển thị đúng icon, thông số và nút lệnh ngay cả khi `widgetType` mặc định từ Backend chỉ là nhị phân!

#### Bài toán 2 · Tính chỉ số Thiết bị Online, Thiết bị HTTP bên thứ ba & `activeAlertsCount`

```java
long onlineDevices = devices.stream()
    .filter(d -> {
        if (d.getControllerId() == null) {
            return true; // 3rd party HTTP device
        }
        return Boolean.TRUE.equals(controllerOnlineMap.get(d.getControllerId()));
    })
    .count();
long totalGateways = controllers.size();
long onlineGateways = controllers.stream().filter(c -> Boolean.TRUE.equals(c.getIsOnline())).count();
long activeAlerts = Math.max(0, totalGateways - onlineGateways);
```

1. **Thiết bị gắn Gateway:** `Device` không có cột `isOnline` độc lập; trạng thái mạng của nó **ăn theo `controller.isOnline`** thông qua `controllerOnlineMap`.
2. **Thiết bị độc lập (`controllerId == null`):** Được hệ thống quy ước là thiết bị HTTP/3rd-party tự giao tiếp Cloud nên **luôn tính là Online** trong thống kê tổng quan.
3. **`activeAlertsCount`:** Là **tổng số Gateway đang Offline** (`totalGateways - onlineGateways`), chưa cộng các cảnh báo khác như Rule hay vượt ngưỡng điện.

#### Bài toán 3 · Tính điện hôm nay liên module (`EnergyService` + Fallback + Bẫy nhiều nhà)

```java
boolean resolvedFromLiveService = false;
if (energyService != null && !targetSystemIds.isEmpty()) {
    try {
        for (UUID sysId : targetSystemIds) {
            EnergySummaryResponse liveSummary = energyService.getEnergySummary(sysId, today, today);
            if (liveSummary != null) {
                resolvedFromLiveService = true;
                todayKwh += ...; todayCost += ...;
            }
        }
    } catch (Exception ex) { log.warn("Fallback to dailyEnergyUsageRepository...", ex.getMessage()); }
}
if (!resolvedFromLiveService) {
    DailyEnergyUsageRepository.UsageSummaryProjection energySummary =
            dailyEnergyUsageRepository.aggregateSummaryByDeviceIds(deviceIds, today, today);
    ...
}
```

- **Tại sao inject `@Autowired(required = false) private EnergyService energyService;` tách riêng?** Để các bài Unit Test của Dashboard (`DashboardConfigServiceImplTest`) có thể chạy độc lập mà không bắt buộc phải nạp cả context/mock của `EnergyService`; nếu `energyService == null`, nó rơi êm xuống đọc bảng `daily_energy_usage`.
- **Tại sao ưu tiên `energyService.getEnergySummary(sysId, today, today)`?** Vì trong ngày hôm nay trước 00:05 đêm, bảng `daily_energy_usage` thường chưa có dòng `today` (chỉ có `action_logs` đang chạy). Gọi sang `EnergyService` giúp lấy được kWh **live từ sáng tới phút hiện tại**!
- **Lưu ý tinh tế khi xem Toàn cục (`ALL`):** Nếu người dùng có 3 nhà, nhà #1 tính xong (`resolvedFromLiveService` lập tức bật `true`), nhưng đến nhà #2 thì ném lỗi vào `catch`, kết quả `todayKwh` sẽ **chỉ có điện của nhà #1** và không chạy nhánh `if (!resolvedFromLiveService)` phía dưới (hoặc ngược lại nếu nhà #1 lỗi ngay thì rơi về DB cho tất cả). Đây là chi tiết thực tế nhỏ cần biết khi đọc code dòng 198–228.

#### Bài toán 4 · `validateSystemAccess` trả `404` thay vì `403`, và `buildRecentEvents`

Trong `SystemServiceImpl` (B04), khi User B gọi API lấy thông tin System của User A, Service tìm System trước rồi kiểm chủ → trả **`403 FORBIDDEN`**. Trái lại, trong `DashboardConfigServiceImpl`, `validateSystemAccess` gọi gộp `findByIdAndOwnerId(systemId, userId)` → nếu không phải chủ nhà cũng ném **`404 SYSTEM_NOT_FOUND`**. Đây là mẫu **ẩn sự tồn tại tài nguyên (*security through obscurity*)**: không tiết lộ cho người ngoài biết `UUID` đó có tồn tại trong DB hay không.

### Câu 4. Tại sao `getOverviewStats` không truy vấn thẳng `daily_energy_usage` để lấy điện năng hôm nay cho nhanh, mà lại phải gọi sang `EnergyService`?

Bởi bảng `daily_energy_usage` được thiết kế để cronjob `00:05` sáng hôm sau chốt sổ ngày hôm trước (hoặc cập nhật khi đồng bộ offline). Trong suốt ban ngày hiện tại, mọi lần bật/tắt mới chỉ ghi vào `action_logs`. Nếu chỉ `SUM(daily_energy_usage)` cho `today`, Dashboard gần như suốt ngày chỉ hiện `0 kWh` dù quạt và bơm đang chạy ầm ầm. Gọi sang `EnergyService.getEnergySummary(sysId, today, today)` kích hoạt `computeTodayLiveStats` cộng gộp cả các phiên `ON → OFF` và phiên đang mở trong ngày vào ô KPI `Điện năng hôm nay`.

## Backend 5 · Ba endpoint Dashboard và mã lỗi HTTP

Tầng HTTP của B14 rất gọn: chỉ một Controller `DashboardConfigController` đặt tại `backend/src/main/java/com/iot/platform/modules/system/dashboard/DashboardConfigController.java` (69 dòng). Ta giữ hai câu hỏi: **(1) Khi xem Dashboard Toàn cục (`ALL`), Frontend gửi query `systemId` bằng giá trị gì lên API?** **(2) Tại sao `PUT /api/v1/dashboard/config` không cần truyền `userId` trong JSON body hay URL?**

### 1. Đọc trực diện `DashboardConfigController`

```java
@Validated
@RestController
@RequestMapping("/api/v1/dashboard")
@RequiredArgsConstructor
@Tag(name = "Dynamic Dashboard Management", description = "API quản lý cấu hình và số liệu Dashboard động (Task B14)")
public class DashboardConfigController {

    private final DashboardConfigService dashboardConfigService;
    private final CurrentUserProvider currentUserProvider;

    @GetMapping("/config")
    public ResponseEntity<ApiResponse<DashboardConfigResponse>> getConfig(
            @RequestParam(required = false) UUID systemId) {
        UUID userId = currentUserProvider.getRequiredUserId();
        return ResponseEntity.ok(ApiResponse.success(dashboardConfigService.getDashboardConfig(userId, systemId)));
    }

    @PutMapping("/config")
    public ResponseEntity<ApiResponse<DashboardConfigResponse>> saveConfig(
            @Valid @RequestBody SaveDashboardConfigRequest request) {
        UUID userId = currentUserProvider.getRequiredUserId();
        return ResponseEntity.ok(ApiResponse.success(dashboardConfigService.saveDashboardConfig(userId, request)));
    }

    @GetMapping("/stats")
    public ResponseEntity<ApiResponse<DashboardOverviewStatsResponse>> getStats(
            @RequestParam(required = false) UUID systemId) {
        UUID userId = currentUserProvider.getRequiredUserId();
        return ResponseEntity.ok(ApiResponse.success(dashboardConfigService.getOverviewStats(userId, systemId)));
    }
}
```

| Chi tiết trong Controller | Đọc thành lời |
|---|---|
| `currentUserProvider.getRequiredUserId()` | Cả 3 API đều lấy `userId` từ JWT `UserPrincipal` qua `CurrentUserProvider` — không bao giờ tin `userId` từ client gửi lên, chặn triệt để IDOR đọc/sửa bố cục của người khác. |
| `@RequestParam(required = false) UUID systemId` | Không bắt buộc truyền `systemId`. Khi xem **Toàn cục (`ALL`)**, Frontend **bỏ hẳn tham số `systemId`** khỏi query string (`params: undefined`), giúp Spring nhận `systemId == null` để tra cấu hình Global và gom toàn bộ các nhà của chủ sở hữu. |
| `PUT /api/v1/dashboard/config` | Dùng ngữ nghĩa **Idempotent Upsert**: người dùng chưa có cấu hình sẽ được tạo mới trong DB; đã có rồi thì ghi đè `layoutName` và `widgets`, cùng trả về HTTP **`200 OK`**. |

### 2. Bảng tổng hợp 3 Endpoint & Mã lỗi HTTP

| Method & URL | Input | Output thành công | Lỗi HTTP có thể gặp |
|---|---|---|---|
| `GET /api/v1/dashboard/config` | Query tùy chọn `?systemId=<uuid>` | `200 OK` (`DashboardConfigResponse`) | `400 VALIDATION_ERROR` (sai định dạng UUID), `401` (thiếu/hết hạn token), `404 SYSTEM_NOT_FOUND` (`systemId` không tồn tại hoặc của người khác). |
| `PUT /api/v1/dashboard/config` | JSON body `SaveDashboardConfigRequest` | `200 OK` (`DashboardConfigResponse`) | `400 VALIDATION_ERROR` (`layoutName > 100` ký tự hoặc `widgets.size() > 50`), `401`, `404 SYSTEM_NOT_FOUND`. |
| `GET /api/v1/dashboard/stats` | Query tùy chọn `?systemId=<uuid>` | `200 OK` (`DashboardOverviewStatsResponse`) | `400`, `401`, `404 SYSTEM_NOT_FOUND`. |

### 3. Đối chiếu hai chế độ gọi API Dashboard: Toàn cục (`ALL`) vs Một nhà cụ thể

| Tiêu chí so sánh | Chế độ Toàn cục (`ALL`) | Chế độ Một ngôi nhà cụ thể |
|---|---|---|
| Query gửi từ trình duyệt | `GET /api/v1/dashboard/config` (không có `?systemId`) | `GET /api/v1/dashboard/config?systemId=<uuid>` |
| Cách Backend tìm cấu hình | `findGlobalByUserId(userId)` (`WHERE system_id IS NULL`) | `validateSystemAccess` kiểm chủ nhà → `findByUserIdAndSystemId` |
| Phạm vi thống kê `/stats` | Gom toàn bộ nhà thuộc `ownerId = userId`, cộng điện hôm nay qua từng nhà | Giới hạn trong 1 `systemId` và các phòng/thiết bị con của nhà đó |
| Lưu cấu hình `PUT /config` | JSON gửi `systemId: undefined` (`null`) → khớp khóa index `COALESCE(..., '0000...')` | JSON gửi `systemId: "<uuid>"` → lưu tách riêng cho nhà đang chọn |

### Câu 5. Tại sao trên Frontend khi chọn `Tất cả hệ thống` (`selectedSystemId = 'ALL'`), `api.ts` phải đổi `'ALL'` thành `undefined` trước khi gọi Spring Controller?

Backend khai báo `@RequestParam(required = false) UUID systemId` (kiểu `UUID`). Nếu Frontend gửi nguyên chuỗi `?systemId=ALL`, Spring sẽ cố ép chuỗi `"ALL"` thành `java.util.UUID` và bắn ngay lỗi `400 TypeMismatch` (*Invalid UUID string: ALL*). Vì vậy ở `api.ts`, mỗi lần gọi `GET /config`, `GET /stats` hay `PUT /config`, Frontend đều kiểm tra `systemId && systemId !== 'ALL' ? systemId : undefined` để Backend nhận `null` sạch sẽ.

**Cách trả lời khi bảo vệ.** “Khóa `'ALL'` chỉ là quy ước nội bộ của Zustand Store ở Frontend; tại biên `api.ts`, `'ALL'` luôn được loại bỏ để API Backend nhận `systemId = null` đúng kiểu `UUID` và khớp vào bản ghi Toàn cục qua chỉ mục `COALESCE`.”

## Frontend 1 · Types, phân giải không gian (`spaceMeta`) và định dạng giờ sự kiện

Bắt đầu phía React (`frontend/src/features/dashboard/`) từ hợp đồng dữ liệu `types.ts` (51 dòng) và hàm phân giải ngữ cảnh phòng/nhà `spaceMeta.ts` (41 dòng). Ta giữ hai câu hỏi xuyên suốt bài này: **(1) Một widget lưu trong `JSONB` chỉ có `deviceId` chứ không hề lưu tên phòng hay tên nhà, vậy UI lấy tên Phòng ở đâu để gom nhóm?** **(2) Nếu một sự kiện trong `notifications` thiếu dấu thời gian `occurred_at`, Frontend hiển thị thời gian khác gì so với bình thường?**

### 1. Bảng các kiểu dữ liệu trong `frontend/src/features/dashboard/types.ts`

| Interface | Các trường chính | Khớp & Khác gì với Backend? |
|---|---|---|
| `DashboardWidget` | `id`, `widgetType`, `deviceId?`, `title`, `orderIndex`, `colSpan?`, `settings?` | Khớp 1-1 với `DashboardWidgetDto` (`camelCase`). |
| `DashboardVisibleSections` | `gatewayHealth: boolean`, `energyAlert: boolean`, `recentEvents: boolean` | **Thuần Frontend-only** (không nằm trong `DashboardConfig` hay DB); reset về `true` hết mỗi khi F5 hoặc logout. Trong UI `#82`, `gatewayHealth` điều khiển hiển thị các cảnh báo gateway trong khối `Cần chú ý`, `energyAlert` điều khiển cảnh báo thiết bị bật quá giờ, còn `recentEvents` ẩn/hiện khối `Hoạt động gần đây`. |
| `DashboardConfig` | `id?`, `userId?`, `systemId?`, `layoutName`, `widgets`, `updatedAt?` | Khớp `DashboardConfigResponse`. |
| `DashboardStats` | `totalSystems`, `totalDevices`, `onlineDevices`, `offlineDevices`, `totalGateways`, `onlineGateways`, `todayEnergyKwh`, `todayCostVnd`, `activeAlertsCount`, `recentEvents` | Khớp `DashboardOverviewStatsResponse`; mỗi phần tử `recentEvents` có thêm `kind?` (`'ACTION' | 'GATEWAY_OFFLINE' | 'GATEWAY_ONLINE' | 'RULE_TRIGGERED'`) và `receivedOnly?` (bổ sung sau đợt merge Notification `#74`). |
| `SpaceMeta` | `spaceId`, `spaceName`, `systemId`, `systemName` | Dùng trong `CustomizeDashboardModal` và `CustomizeDevicesTab` để lọc thiết bị theo hệ thống và gom nhóm theo phòng khi ghim. |

### 2. Đọc trực tiếp chuỗi phân giải không gian 3 tầng trong `spaceMeta.ts`

Mở `frontend/src/features/dashboard/utils/spaceMeta.ts` (41 dòng):

```ts
export function resolveDeviceSpaceMeta(
  device: Device,
  spaces: SpaceResponse[],
  systems: SystemResponse[],
  gateways: Controller[] = []
): SpaceMeta {
  const spaceId = device.spaceId || 'unassigned';
  const foundSpace = spaces.find((s) => s.id === spaceId);
  if (foundSpace) {
    const foundSys = systems.find((sys) => sys.id === foundSpace.systemId);
    return {
      spaceId: foundSpace.id,
      spaceName: foundSpace.name,
      systemId: foundSpace.systemId,
      systemName: foundSys?.name || systems[0]?.name || 'Hệ thống chính',
    };
  }

  const foundGw = gateways.find(
    (g) => g.id === device.controllerId || (g.spaceId && g.spaceId === spaceId)
  );
  if (foundGw?.spaceName) {
    return {
      spaceId,
      spaceName: foundGw.spaceName,
      systemId: systems[0]?.id || 'default',
      systemName: systems[0]?.name || 'Hệ thống chính',
    };
  }

  return {
    spaceId,
    spaceName: spaceId === 'unassigned' ? 'Chưa phân phòng' : spaceId,
    systemId: systems[0]?.id || 'default',
    systemName: systems[0]?.name || 'Hệ thống chính',
  };
}
```

1. **Tầng 1 (Ưu tiên nhất):** Tra `device.spaceId` trong mảng `spaces` đã tải từ API `/systems/{id}/spaces` → lấy chính xác `foundSpace.name` và tra ngược `foundSpace.systemId` trong `systems` để lấy `systemName`.
2. **Tầng 2 (Khi danh sách `spaces` chưa kịp về hoặc thiếu phòng):** Tra theo `device.controllerId` hoặc `spaceId` bên trong mảng `gateways` (`controllers`), tận dụng trường `foundGw.spaceName` sẵn có của Gateway (áp dụng quy tắc nghiệp vụ thiết bị gắn Gateway thuộc phòng của Gateway).
3. **Tầng 3 (Fallback cuối):** Nếu thiết bị độc lập chưa gán phòng (`!device.spaceId`), trả `"Chưa phân phòng"`; nếu có `spaceId` mà chưa có tên phòng tương ứng thì hiện tạm chính chuỗi `spaceId` thay vì để trống hoặc báo lỗi. (Còn ở màn hình tổng quan, `buildOverview()` trong `utils/overview.ts` tra trực tiếp `device.spaceId ?? gateway?.spaceId ?? ''` vào `Map` tên phòng `names` của các `spaces` thuộc phạm vi đang chọn).

### 3. Định dạng giờ sự kiện `UTC+7` và cờ `receivedOnly`

Sau `#82`, việc định dạng danh sách sự kiện gần đây được chuẩn hóa qua hàm `recentEvents()` trong `frontend/src/features/dashboard/utils/overview.ts` (dòng 209–230), rồi truyền xuống `RecentEventsSection.tsx` (dòng 39–42) để hiển thị:

```ts
// utils/overview.ts
const timeFormat = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Ho_Chi_Minh',
});

export function recentEvents(events: DashboardStats['recentEvents'] = []) {
  return events.slice(0, 5).map((event) => {
    const date = new Date(event.time);
    const tone = ...;
    return {
      ...event,
      tone,
      time: Number.isFinite(date.getTime()) ? timeFormat.format(date) : event.time,
    };
  });
}

// RecentEventsSection.tsx
{event.receivedOnly && 'Giờ nhận · '}
{event.time}
```

Backend trả tối đa 10 sự kiện với chuỗi `time` dạng ISO UTC (`"2026-12-03T07:15:00Z"`). `recentEvents()` cắt lấy **5 sự kiện mới nhất** hiển thị gọn trên Dashboard (muốn xem đủ bấm link *Xem toàn bộ nhật ký →* sang `/energy?tab=logs`) và định dạng theo `timeZone: 'Asia/Ho_Chi_Minh'` (`short`/`short`) nên trình duyệt ở bất kỳ múi giờ nào vẫn in đúng giờ Việt Nam. Nếu sự kiện thông báo từ Gateway mất dấu giờ gốc trên mạch (`occurred_at == null`), trường `receivedOnly` bằng `true` làm `RecentEventsSection` tự gắn tiền tố **`"Giờ nhận · "`**, báo trung thực cho người dùng biết đó là giờ Cloud nhận được gói tin chứ chưa chắc là giờ thiết bị phát sinh sự cố.

### Câu 6. Vì sao `resolveDeviceSpaceMeta` có thể fallback sang `gateways` để lấy tên phòng khi `spaces` chưa có?

Theo quy tắc nghiệp vụ đã chốt của hệ thống, mọi thiết bị nối dây vào một Gateway đều được quản lý trong đúng phòng (`space_id`) của Gateway đó. Vì `ControllerResponse` (`gateways`) đã mang sẵn trường `spaceName` và được nạp song song với `devices` ở `useDevicesStore`, nếu danh sách `spaces` (tải với `{ size: 100 }` mỗi nhà ở `useDashboardOverview.ts`) bị trễ hoặc thiếu thì `spaceMeta` vẫn đọc được tên phòng tạm từ chính Gateway chủ quản; tương tự trong `buildOverview()`, `device.spaceId ?? gateway?.spaceId ?? ''` cũng dùng Gateway làm cầu nối tìm `spaceId` của thiết bị.

## Frontend 2 · API Client, cache `localStorage` theo tài khoản và tách luồng điện năng

Mở `frontend/src/features/dashboard/api.ts` (86 dòng). Sau đợt tái cấu trúc `#82`, `api.ts` đã được làm gọn hoàn toàn: `getStats` chỉ gọi đúng 1 endpoint `/api/v1/dashboard/stats` (toàn bộ phần bù điện năng `getEnergySummary` cũ từng nằm trong `api.ts` đã bị loại bỏ, nhường phần biểu đồ 7 ngày và công suất thiết bị cho `useDashboardInsights.ts`), còn `getConfig` và `saveConfig` giữ nguyên **hai kỹ thuật xử lý biên (cache cô lập theo tài khoản + chống race cache)**. Ta giữ hai câu hỏi: **(1) Tại sao khóa cache `localStorage` phải ghép cả `userId` lẫn `systemId`, và biến `cachedAtStart` giải quyết lỗi gì?** **(2) Nếu thao tác `saveConfig()` thất bại khi mất mạng, hành vi nuốt lỗi trong `catch` gây hệ quả gì?**

### 1. Cô lập cache theo tài khoản & Chống race bằng `cachedAtStart` trong `getConfig()`

```ts
function getConfigCacheKey(systemId?: string): string | null {
  const userId = useAuthStore.getState().user?.id;
  return userId ? `upj_dashboard_config_${userId}:${systemId || 'ALL'}` : null;
}

async getConfig(systemId?: string): Promise<DashboardConfig> {
  const key = getConfigCacheKey(systemId);
  const cachedAtStart = key ? localStorage.getItem(key) : null;
  try {
    const res = await axiosClient.get<ApiResponse<DashboardConfig>>('/api/v1/dashboard/config', {
      params: systemId && systemId !== 'ALL' ? { systemId } : undefined,
    });
    if (res.data?.data) {
      if (key && localStorage.getItem(key) === cachedAtStart) {
        localStorage.setItem(key, JSON.stringify(res.data.data));
      }
      return res.data.data;
    }
  } catch { ... đọc lại localStorage ... }
}
```

1. **Cô lập theo `userId:systemId`:** Nếu chỉ đặt key chung `'upj_dashboard_config'`, khi User A đăng xuất (hoặc mở khi lỗi mạng) rồi User B đăng nhập trên cùng trình duyệt, User B sẽ đọc nhầm cache bố cục của User A! Ghép `userId` và `systemId || 'ALL'` tách bạch hoàn toàn cache của từng tài khoản và từng ngôi nhà.
2. **Tại sao phải kiểm tra `localStorage.getItem(key) === cachedAtStart` trước khi ghi cache?** Hình dung `GET /dashboard/config` vừa được gửi đi (mang theo `cachedAtStart = X`), nhưng ngay 0,1 giây sau người dùng bấm Ghim thêm một đèn mới làm `saveConfig()` ghi giá trị mới `Y` vào `localStorage`. Khi `GET` cũ chạy về sau, nó thấy giá trị hiện tại trong `localStorage` là `Y !== cachedAtStart (X)` nên **không ghi đè bố cục cũ `X` lên cache mới `Y`**!

### 2. Bảng tóm tắt 3 hàm trong `dashboardApi` (`frontend/src/features/dashboard/api.ts`)

| Hàm trong `dashboardApi` | Request HTTP & Cache | Đường đi & Điểm cần chú ý |
|---|---|---|
| `getStats(systemId?)` | `GET /api/v1/dashboard/stats` (tùy chọn `systemId`) | Gọi gọn 1 request, đổi `'ALL'` thành `undefined` trước khi gửi lên Spring; trả thẳng `res.data.data` (`todayEnergyKwh` lấy trực tiếp từ Backend B14 + `EnergyService` live, không còn gọi bù `getEnergySummary` 30 ngày như bản trước `#82`). |
| `getConfig(systemId?)` | `GET /api/v1/dashboard/config` + `localStorage` | Ghi cache theo `upj_dashboard_config_<userId>:<systemId || 'ALL'>` với chốt `cachedAtStart`; khi mất mạng rơi êm về đọc cache cục bộ, nếu chưa có trả `{ layoutName: 'Default Dashboard', widgets: [] }`. |
| `saveConfig(payload)` | `PUT /api/v1/dashboard/config` + `localStorage` | Ghi `localStorage` ngay lập tức; gửi `PUT` lên Backend, nhưng nếu lỗi mạng thì nuốt lỗi trả lại `payload` (tránh crash offline nhưng làm lệch server). |

### 3. Hai điểm thiết kế thực tế trong `api.ts` và tách luồng năng lượng sau `#82`

#### Điểm 1 · Vì sao `api.ts` bỏ nhánh fallback `getEnergySummary` trong `getStats()`?

Trước `#82`, `api.ts` từng có đoạn fallback: khi `stats.todayEnergyKwh === 0`, Frontend tự gọi `getEnergySummary({ systemId })` (bỏ trống `from`/`to` nên lấy nhầm tổng 30 ngày đắp vào ô *Điện hôm nay*). Bản `#82` đã **xóa bỏ hoàn toàn đoạn fallback sai ngữ nghĩa đó** khỏi `api.ts` (giảm từ 148 dòng xuống 86 dòng). Hiện tại:
- Ô KPI `Điện hôm nay` tin tưởng số liệu chuẩn xác của `GET /api/v1/dashboard/stats` (đã được Backend `DashboardConfigServiceImpl` tính live từ `EnergyService` cho đúng ngày `today`).
- Biểu đồ `Điện năng 7 ngày · kWh` và cảnh báo thiết bị bật quá giờ (`is_over_runtime_alert`) + công suất ước tính (`effective_watts`) được tách riêng sang hook `useDashboardInsights.ts` gọi `getDailyUsages` (7 ngày gần nhất theo `Asia/Ho_Chi_Minh`) và `getDeviceUsages`.

#### Điểm 2 · `saveConfig()` nuốt lỗi mạng và trả lại payload cục bộ

Ở dòng 64–83 của `api.ts`, `saveConfig()` ghi ngay cấu hình mới vào `localStorage`, rồi mới gửi `PUT /api/v1/dashboard/config`. Nếu `PUT` bị lỗi mạng hoặc `400/500`, khối `catch` **không ném lỗi ra ngoài** mà vẫn `return` đối tượng `{ systemId, layoutName, widgets }` dựng từ chính `payload` vừa truyền vào! Hệ quả là `persistConfig()` trong `store.ts` tưởng lưu server thành công (nhận vào `saved` mà không nhảy vào nhánh `catch` hoàn tác `previousConfig` hay hiện toast lỗi), dẫn tới lệch giữa `localStorage` và PostgreSQL khi mất mạng.

### Câu 7. Nếu một người vừa đăng xuất khỏi tài khoản A rồi đăng nhập tài khoản B khi mất mạng, cache `localStorage` của A có lọt sang B không?

Không. Hàm `getConfigCacheKey(systemId)` luôn đọc `userId` hiện tại từ `useAuthStore.getState().user?.id` để ghép thành khóa `upj_dashboard_config_<userId>:<systemId>`. Tài khoản A và tài khoản B có hai `userId` khác nhau nên đọc/ghi vào hai khóa hoàn toàn tách biệt trong `localStorage` (kịch bản này cũng được kiểm chứng tự động trong `store.test.ts`).

## Frontend 3 · Zustand Store, ba lớp chốt chặn race condition và tối ưu polling

Mở `frontend/src/features/dashboard/store.ts` (303 dòng). Trang Dashboard vừa có auto-polling 5 giây, vừa cho phép người dùng chuyển nhanh giữa `Tất cả hệ thống`, `Nhà 1`, `Nhà 2`, lại vừa cho ghim/bỏ ghim ngay giữa lúc request đang chạy. Bài này giải thích toàn bộ **9 state**, **3 biến khóa module** chống race và cơ chế tối ưu không tải lại `/config` mỗi 5 giây. Ta giữ hai câu hỏi: **(1) Nếu người dùng chuyển từ `ALL → Nhà A → Nhà B` trong 0,3 giây mà phản hồi `Nhà A` về trễ nhất, thứ gì chặn dữ liệu `Nhà A` ghi đè màn hình?** **(2) Nếu vừa bấm Ghim thiết bị đúng lúc polling 5 giây đang bay trên mạng, thứ gì ngăn bố cục cũ từ polling đè mất widget vừa ghim?**

### 1. Toàn bộ 9 trường state & 3 chốt chặn module trong `useDashboardStore`

| State / Chốt chặn | Giá trị ban đầu | Dùng cho việc gì? |
|---|---|---|
| `stats` | `null` | Số liệu KPI, thiết bị online/offline, điện hôm nay và 10 `recentEvents`. |
| `config` | `null` | `DashboardConfig` gồm `layoutName` và mảng `widgets` đã ghim. |
| `selectedSystemId` | `'ALL'` | Bộ lọc hệ thống đang chọn (`'ALL'` hoặc UUID của 1 System). |
| `groupBySpace` | `true` | Chế độ hiển thị widget gom theo phòng hay dàn phẳng. |
| `visibleSections` | `{ gatewayHealth: true, energyAlert: true, recentEvents: true }` | Bật/tắt 3 nhóm hiển thị trên UI (chỉ giữ ở client store, reset khi F5 hoặc logout). |
| `isLoading` | `false` | Chỉ bật skeleton khi tải lần đầu mà chưa có `stats` (**SWR**). |
| `isSaving` | `false` | Khóa cờ đang lưu bố cục `PUT /dashboard/config` (nhờ cờ này polling sẽ tạm bỏ qua tải `/config`). |
| `error` | `null` | Lỗi tải Dashboard (truyền xuống `RecentEventsSection` làm prop `error`). |
| `isCustomizeModalOpen` | `false` | Đóng/mở hộp thoại Tùy biến Dashboard (ghim thiết bị & bật/tắt khối hiển thị). |
| `dashboardRequestId` | `0` | Chốt chặn 1: tăng mỗi lần gọi `loadDashboard`, bỏ qua mọi response có `requestId !== dashboardRequestId`. |
| `pendingDashboardRequest` | `null` | Chốt chặn 2: giữ `requestId` đang bay để polling `silent: true` tự nhường nếu mạng chậm chưa xong lượt cũ. |
| `configVersion` | `0` | Chốt chặn 3: tăng mỗi khi `persistConfig`, `reorderWidgets`, `setSelectedSystem` hay `reset` chạy — ngăn GET `/config` trả về muộn ghi đè thao tác ghim/sắp xếp mới của người dùng. |

Cuối file (dòng 301–303), `registerAuthCleanup(() => useDashboardStore.getState().reset())` đảm bảo mọi state và bộ đếm đều được dọn sạch khi đăng xuất hoặc đổi user.

### 2. Đọc chậm `loadDashboard()`, `persistConfig()` và tối ưu polling bỏ qua `/config`

```ts
loadDashboard: async (systemId, options) => {
  const { selectedSystemId, stats: currentStats, config: currentConfig, isSaving } = get();
  const targetSystem = systemId ?? selectedSystemId;
  const isSilent = options?.silent ?? false;
  if (targetSystem !== selectedSystemId || (isSilent && pendingDashboardRequest !== null)) {
    return;
  }

  const requestId = ++dashboardRequestId;
  pendingDashboardRequest = requestId;
  const version = configVersion;
  const loadConfig = !isSaving && (!isSilent || currentConfig === null);

  if (!isSilent && !currentStats) set({ isLoading: true, error: null });

  const [stats, config] = await Promise.all([
    dashboardApi.getStats(targetSystem),
    loadConfig ? dashboardApi.getConfig(targetSystem) : undefined,
  ]);
  if (requestId !== dashboardRequestId) return;

  set({
    stats,
    ...(config && version === configVersion ? { config } : {}),
    isLoading: false,
    error: null,
  });
}
```

1. **Tối ưu hóa polling 5 giây (`loadConfig`):** Bố cục `config` rất ít khi thay đổi ngẫu nhiên trừ khi chính người dùng sửa; trong khi `stats` (online, kWh hôm nay, sự kiện gần đây) đổi liên tục. Vì vậy khi `isSilent === true` (polling) và đã có `currentConfig`, `loadConfig` bằng **`false`** — trình duyệt **chỉ gọi `GET /dashboard/stats`**, bỏ qua hoàn toàn `GET /dashboard/config`!
2. **Bảo vệ 3 lớp chống race condition:**
   - **Tình huống đổi nhà cực nhanh (`ALL → Nhà A → Nhà B`):** Khi chọn `Nhà B`, `setSelectedSystem('Nhà B')` đặt `selectedSystemId = 'Nhà B'`, tăng `configVersion++`, xóa sạch `stats: null, config: null` rồi gọi `loadDashboard('Nhà B')` tăng `dashboardRequestId` lên `3`. Nếu phản hồi của `Nhà A` (`requestId = 2`) về trễ sau đó, điều kiện `if (requestId !== dashboardRequestId) return;` chặn đứng ngay không cho vẽ nhầm `Nhà A`!
   - **Tình huống Ghim thiết bị trong lúc `loadDashboard` đang bay:** Khi `loadDashboard` bắt đầu ở `configVersion = 5`, giữa chừng người dùng bấm Ghim một chiếc quạt làm `persistConfig` tăng `configVersion` lên `6`. Lúc `loadDashboard` về xong dù `stats` vẫn được cập nhật (`requestId === dashboardRequestId`), biểu thức `...(config && version === configVersion ? { config } : {})` thấy `5 !== 6` nên giữ nguyên `config` mới có chiếc quạt vừa ghim!
3. **`resolveWidgetType(device)` ở Store & lưu ý về UI tùy chỉnh:** Khi ghim thiết bị mới (`pinDevice`, `pinMultipleDevices`), store đọc `device.template.type` và `driver` để gắn loại chuẩn (`SENSOR_CLIMATE`, `SENSOR_MOTION`, `SENSOR_GAS`, `SENSOR_LIGHT`, `ACTUATOR_BUZZER`, mặc định `ACTUATOR_SWITCH`). Các hàm `pinDevice`, `unpinWidget`, `pinMultipleDevices`, `unpinMultipleDevices` đều gọi `persistConfig()` để **lưu ngay** lên Backend ngay khi bấm Ghim / Bỏ ghim trong modal (`CustomizeDevicesTab`); còn `reorderWidgets` và `saveCurrentConfig` vẫn tồn tại sẵn trong store dù UI `CustomizeLayoutTab` hiện tại chỉ hiển thị 4 nút bật/tắt `groupBySpace` và `visibleSections`.

### Câu 8. Tại sao khi tự động polling mỗi 5 giây trên Dashboard, trong tab Network bạn chỉ thấy `GET /api/v1/dashboard/stats` mà không thấy `GET /api/v1/dashboard/config`?

Trong `loadDashboard()`, biến `loadConfig = !isSaving && (!isSilent || currentConfig === null)`. Ở chu kỳ polling mỗi 5 giây (`{ silent: true }`), do `currentConfig` đã được nạp từ lúc mới vào trang (khác `null`), `loadConfig` mang giá trị `false`. Nhờ vậy Dashboard tiết kiệm 50% lượng request đọc DB `dashboard_configs` mà vẫn giữ số liệu KPI và nhật ký sự kiện cập nhật liên tục.

## Frontend 4 · Hook tổng quan, logic `overview.ts`, các khối UI và điều khiển hợp nhất

Store giữ số liệu thô của Dashboard (`stats` và `config`). Để biến cấu hình ghim, thiết bị, phòng, Gateway, điện năng 7 ngày và phiên bản OTA thành giao diện tổng quan hoàn chỉnh trên trang `/`, hai hook `useDashboardOverview.ts` + `useDashboardInsights.ts` kết hợp với `utils/overview.ts` dựng sẵn toàn bộ mô hình dữ liệu (`rooms`, `pinned`, `attention`, `metrics`, `bars`, `events`) rồi phân phối xuống các component con (`#72` + `#82`). Ta giữ hai câu hỏi: **(1) Trong quá trình tự động cập nhật 5 giây, trạng thái Gateway và danh sách thiết bị được đồng bộ thế nào?** **(2) Nếu một thiết bị mới thêm chưa từng gửi số đo (`temperature`/`light_lux`/`gas_ppm`) hoặc một Actuator chưa có `reported.power`, giao diện hiển thị và khóa nút bấm ra sao?**

### 1. Hai Hook điều phối: `useDashboardOverview.ts` (197 dòng) & `useDashboardInsights.ts` (58 dòng)

```ts
// useDashboardOverview.ts: Nạp ban đầu & vòng lặp polling 5 giây (đã đồng bộ cả Gateways)
useEffect(() => {
  if (!ready) return;
  let cancelled = false;
  let busy = false;
  const timer = setInterval(async () => {
    if (document.hidden || busy) return;
    busy = true;
    const [latest] = await Promise.all([
      devicesApi.getGateways().catch(() => null),
      useDashboardStore.getState().loadDashboard(undefined, { silent: true }),
      useDevicesStore.getState().refreshDevicesOnly(),
    ]);
    if (!cancelled && latest) {
      const updates = new Map(latest.map((g) => [g.id, g]));
      useDevicesStore.setState((state) => ({
        gateways: state.gateways.map((g) => ({ ...g, ...updates.get(g.id) })),
      }));
    }
    busy = false;
  }, 5000);
  return () => { cancelled = true; clearInterval(timer); };
}, [ready, revision]);
```

| Cơ chế trong `useDashboardOverview` & `useDashboardInsights` | Xử lý chi tiết & Điểm cần nhớ |
|---|---|
| Nạp ban đầu & tự chọn nhà đầu tiên | Gọi song song `getSystems({ size: 100 })` và `loadData()`, sau đó tải `getSpacesBySystemId(sys.id, { size: 100 })` cho từng nhà và khử trùng phòng theo `id`. Lần đầu vào trang (`revision === 0`) tự chọn **`page.content[0]?.id ?? 'ALL'`** (ngôi nhà đầu tiên); khi bấm Làm mới (`revision > 0`) mới giữ nguyên `selectedSystemId` đang xem (`'ALL'` hoặc nhà hợp lệ). |
| Polling 5 giây (có chốt `busy` & `document.hidden`) | Khác với bản cũ trước `#82`, vòng lặp 5 giây giờ gọi song song **`devicesApi.getGateways()`**, `loadDashboard(undefined, { silent: true })` (tức `/dashboard/stats`) và `refreshDevicesOnly()`. Dữ liệu Gateway mới nhất được trộn vào `useDevicesStore` (`{ ...g, ...updates.get(g.id) }`) nên thẻ phòng, chỉ số `Gateway kết nối` và banner `Cần chú ý` đều cập nhật trực tiếp mỗi 5 giây! |
| `useDashboardInsights` (polling 30 giây + khóa `key`) | Tải `getDailyUsages` (7 ngày gần nhất `weekDates()`), `getDeviceUsages` và `otaApi.getFirmwares()`. Tạo `key` từ danh sách `systemId` đang lọc và chỉ trả `data?.key === key ? data : undefined` để tránh lọt biểu đồ 7 ngày của nhà cũ khi chuyển hệ thống. Gắn cờ `incomplete = !devices || !daily || !firmware` để KPI `Cần chú ý` hiển thị `'—'` nếu thiếu dữ liệu thay vì báo `0` sai sự thật. |
| `metrics` (4 thẻ KPI) & `alerts` (Cần chú ý) | Dựng 4 KPI (`Đang bật`, `Điện hôm nay`, `Gateway kết nối`, `Cần chú ý`); lọc `overview.attention` theo `visibleSections.energyAlert` (cảnh báo thiết bị bật quá giờ) và `visibleSections.gatewayHealth` (Gateway ngoại tuyến / có OTA mới). |

### 2. Bộ não biến đổi dữ liệu `frontend/src/features/dashboard/utils/overview.ts` (230 dòng)

Thay vì để từng widget tự đọc JSON Shadow rời rạc, `#82` gom toàn bộ logic diễn giải thiết bị vào `overview.ts`:

| Hàm trong `utils/overview.ts` | Logic xử lý & Luật nghiệp vụ quan trọng |
|---|---|
| `weekDates(now)` & `weeklyBars(days, series)` | Sinh 7 ngày gần nhất theo múi giờ **`Asia/Ho_Chi_Minh`** (`Intl.DateTimeFormat('sv-SE')`). Nếu có bất kỳ hệ thống nào thiếu ngày đó (`!values.every(Number.isFinite)`), gán `value = null` (`display: '—'`) thay vì bịa `0 kWh`. |
| `readings(data)` | Đọc `state.reported` để dựng mảng chuỗi hiển thị ngắn: `temperature` (`°C`), `humidity` (`% RH`), `light_adc` (`LDR ... ADC`) hoặc fallback `light_lux` (`LDR ...%`), `gas_adc` (`MQ-2 ... ADC`) hoặc fallback `gas_ppm` (`MQ-2 ...%`), và `motion` (`Có chuyển động` / `Không chuyển động`). |
| `deviceRow(device, gateway, room)` | Xác định `kind: 'sensor' | 'buzzer' | 'servo' | 'switch'`. Riêng `servo` nếu chưa có `reported.power` thì **suy diễn từ `reported.angle > closeAngle`** (`effectiveAttributes?.closeAngle ?? attributes?.closeAngle ?? 0`). Tính `stale = !gateway?.isOnline || device.status === 'INACTIVE'`, `unknown = power !== 'ON' && power !== 'OFF' && !hasAngle`, `pending` (`desired.power !== reportedPower`), và khóa nút bấm `disabled = stale || pending || (kind !== 'buzzer' && unknown)`. |
| `buildOverview(input)` | Gom thiết bị theo phòng (`device.spaceId ?? gateway?.spaceId ?? ''`), tính trạng thái từng phòng (`Chưa kết nối` / `Ngoại tuyến` / `Kết nối một phần` / `Trực tuyến`), loại bỏ `metrics` của cảm biến đang `stale` khỏi thẻ phòng, sắp xếp `pinned` theo `orderIndex` (và theo tên phòng tiếng Việt `localeCompare(..., 'vi')` nếu `group === true`), tính `running` + `watts` (trả `null` nếu có thiết bị đang chạy thiếu `effective_watts`) và sinh mảng `attention`. |
| `recentEvents(events)` | Cắt lấy 5 sự kiện mới nhất, định dạng giờ `Asia/Ho_Chi_Minh` (`short`/`short`) và gán màu `tone` (`text-rose-600` cho `ERROR`/`GATEWAY_OFFLINE`, `text-amber-600` cho `RULE_TRIGGERED`, `text-teal-600` cho các mục còn lại). |

### 3. Bảng toàn bộ các Component con hiện hành trong `features/dashboard/components/`

> **Lưu ý kiến trúc sau `#82`:** Các file cũ `DashboardWidgetRenderer.tsx`, `GatewayHealthSection.tsx`, `StatCard.tsx` đã bị xóa khỏi thư mục `dashboard`. Bộ 6 thẻ rời (`ActuatorSwitchWidget`, `ActuatorBuzzerWidget`, `SensorClimateWidget`, `SensorGasWidget`, `SensorLightWidget`, `SensorMotionWidget`, `SensorReadingCard`) hiện nằm ở `features/devices/components/widgets/` (dùng cho trang Devices), còn Dashboard dùng chung một danh sách chuẩn hóa **`ControlRows`** (kết hợp `DeviceIcon.tsx`) cho cả khối *Điều khiển nhanh* lẫn ngăn trượt *RoomDrawer*!

| Component | Vai trò & Hành vi chi tiết |
|---|---|
| `DashboardHeader.tsx` (79 dòng) | Lời chào theo giờ (`Chào buổi sáng/chiều/tối`), tên `username`, dropdown `Hệ thống:` (`ALL` hoặc từng System), nút `Tùy biến Dashboard` và nút `Làm mới` (`RefreshCw` xoay khi `isLoading`). |
| `DashboardKpiGrid.tsx` (37 dòng) | 4 thẻ KPI dạng `<Link>` dẫn thẳng tới trang chi tiết: `Đang bật` (`/devices?power=ON...`), `Điện hôm nay` (`/energy?tab=analytics...`), `Gateway kết nối` (`/gateways`), `Cần chú ý` (`/notifications`). |
| `PinnedWidgetsSection.tsx` (99 dòng) | Xuất `ControlRows` và `PinnedWidgetsSection` (*"Điều khiển nhanh"* kèm nút *Ghim / Bớt* và hộp thoại gợi ý *"Chọn thiết bị hay dùng"* khi rỗng). Mỗi dòng dùng `DeviceIcon` theo `driver`, link sang `/devices/${row.id}`, hiện cảnh báo `"Dữ liệu cũ"` khi `row.stale`, và rẽ nhánh hiển thị: số đo (`row.reading || 'Chưa có số đo'`) cho cảm biến, `"Chờ xác nhận"` khi `pending` / đang gửi, `"Chưa rõ"` khi `unknown`, nút trượt `role="switch"` cho `switch`, hoặc nút bấm (`Kêu còi` / `Mở` / `Đóng`) cho `buzzer` / `servo`. |
| `RoomDrawer.tsx` (45 dòng) | Ngăn kéo trượt phải dùng thẻ HTML5 `<dialog>` (`showModal()` + đóng khi bấm backdrop hoặc nút `X`), hiển thị tiêu đề phòng, danh sách `<ControlRows items={room.items} controls={controls} />` và link `Quản lý thiết bị trong phòng →` tới `/devices?spaceId=${room.id}`. |
| `RecentEventsSection.tsx` (53 dòng) | Khối *"Hoạt động gần đây"* hiển thị tối đa 5 sự kiện từ `overview.ts`, gồm 4 trạng thái tường minh: lỗi kèm nút thử lại (`Chưa cập nhật được nhật ký. Thử lại`), đang tải (`Đang tải…`), rỗng (`Chưa có hoạt động.`), danh sách kèm icon theo `kind`, tiền tố `"Giờ nhận · "` khi `receivedOnly === true`, và link `Xem toàn bộ nhật ký →` tới `logsUrl`. |
| `CustomizeDashboardModal.tsx` (145 dòng) | Hộp thoại gồm 2 tab: `CustomizeDevicesTab` (tìm kiếm, lọc loại `ALL/ACTUATOR/SENSOR`, lọc phòng, ghim lẻ / ghim cả phòng / ghim tất cả đang lọc qua `resolveDeviceSpaceMeta`) và `CustomizeLayoutTab` (4 nút bật/tắt `groupBySpace`, `energyAlert`, `gatewayHealth`, `recentEvents`). |

### Câu 9. Tại sao một cảm biến vừa mới thêm chưa gửi số đo nào, hoặc một công tắc chưa từng nhận `reported.power`, không hiển thị số `0` hay cho phép bấm bừa trên Dashboard?

Trong `utils/overview.ts`: với cảm biến, `readings()` chỉ thêm giá trị khi kiểm tra đúng kiểu (`typeof data.temperature === 'number'`, v.v.), nếu chưa có gói tin nào thì `row.reading` là chuỗi rỗng và `ControlRows` in rõ **`"Chưa có số đo"`** thay vì bịa `0°C` hay `0 lux`; đồng thời nếu Gateway đang ngoại tuyến (`row.stale`), `buildOverview()` loại luôn cảm biến đó khỏi mảng `metrics` trên thẻ phòng để không hiển thị số đo cũ gây hiểu nhầm. Với thiết bị chấp hành (`switch` / `servo`), khi `reported.power` chưa có (và `servo` chưa có `reported.angle`), `unknown = true` làm `disabled = true` và UI hiện **`"Chưa rõ"`** (còn khi đang đợi mạch xác nhận `desired.power !== reportedPower` thì hiện **`"Chờ xác nhận"`**), chặn người dùng bấm lặp lệnh mù.

## Frontend 5 · Trang `DashboardOverviewPage` và ba luồng demo bảo vệ

Bây giờ nhìn bức tranh hoàn chỉnh tại `frontend/src/features/dashboard/DashboardOverviewPage.tsx` (164 dòng). Đây là trang gốc `/` mà người dùng nhìn thấy đầu tiên ngay sau khi đăng nhập thành công.

### 1. Bảng các khu vực JSX trên `DashboardOverviewPage.tsx`

Trang này đóng vai trò *Layout Coordinator* rất sạch, không chứa `useEffect` hay gọi `axios` trực tiếp, mà chỉ nhận object `view` từ `useDashboardOverview()` để dựng các khối JSX sau:

| Khu vực JSX | Điều kiện hiển thị & Dữ liệu nhận vào |
|---|---|
| Trạng thái khởi tạo (`!view.ready`) | Hiện thẻ `role="status"` thông báo `"Đang tải tổng quan…"` hoặc nút `"Không tải được hệ thống. Thử lại"` (`view.failed`) trước khi có dữ liệu lần đầu. |
| `DashboardHeader` + cảnh báo stale | Luôn hiển thị `view.header`; nếu làm mới thất bại sau khi đã `ready` (`view.failed`), hiện `role="alert"` *"Chưa làm mới được dữ liệu. Đang hiển thị lần tải gần nhất."* |
| Trạng thái Onboarding (`!view.systems.length \|\| (!view.rooms.length && !view.total)`) | Hiện khối `"Thiết lập ngôi nhà"` với 3 bước dẫn sang `/systems` và `/gateways`. |
| Băng rôn `Cần chú ý` (`!!view.alerts.length`) | Hiện danh sách tối đa `max-h-36` các cảnh báo quá giờ bật (kèm nút **`Tắt ngay`** gọi `view.controls.send(alert.device, true)`), Gateway ngoại tuyến (**`Kiểm tra →`**) và OTA mới (**`Cập nhật →`**). |
| `DashboardKpiGrid` | Luôn hiển thị 4 thẻ KPI (`Đang bật`, `Điện hôm nay`, `Gateway kết nối`, `Cần chú ý`). |
| Cột phải: `PinnedWidgetsSection` + `RecentEventsSection` | `PinnedWidgetsSection` luôn hiển thị (*Điều khiển nhanh*); `RecentEventsSection` chỉ hiển thị khi `view.visibleSections.recentEvents === true`. |
| Cột trái: `Không gian của bạn` + `Điện năng 7 ngày · kWh` | Lưới thẻ phòng `view.visibleRooms` (tối đa 6 phòng, bấm `"Xem thêm phòng"` / `"Thu gọn"` nếu `rooms.length > 6`; bấm vào phòng mở `RoomDrawer`), bên dưới là biểu đồ cột 7 ngày (`view.bars`, `view.hasBars`) kèm link sang `/energy?tab=analytics...`. |
| `RoomDrawer` & `CustomizeDashboardModal` | `RoomDrawer` mở `<dialog>` khi `view.room` có giá trị; `CustomizeDashboardModal` mở khi `view.isCustomizeModalOpen === true`. |

### Luồng 1. Mở Dashboard lần đầu (tự chọn nhà đầu tiên) → chuyển nhanh sang `ALL` hoặc nhà khác (quan sát Cache + chống Race)

1. **Vào `/` (`getSystems` + `loadData` → `setSelectedSystem`):** `useDashboardOverview` tải danh sách hệ thống, phòng và thiết bị, rồi tự đặt `selectedSystemId` thành ngôi nhà đầu tiên (`page.content[0]?.id`) hoặc `'ALL'` nếu chưa có nhà nào. DevTools Network hiện `GET /api/v1/dashboard/stats?systemId=...` và `GET /api/v1/dashboard/config?systemId=...` (nếu user chưa lưu lần nào, Backend tự sinh tối đa 8 widget mặc định).
2. **Tải song song `useDashboardInsights`:** Cùng lúc đó `useDashboardInsights` gọi `getDailyUsages` (7 ngày gần nhất theo `Asia/Ho_Chi_Minh`), `getDeviceUsages` và `otaApi.getFirmwares()` để dựng biểu đồ `Điện năng 7 ngày · kWh`, tính tổng công suất `watts` trên thẻ `Đang bật` và phát hiện cảnh báo quá giờ / OTA trong `Cần chú ý`.
3. **Đổi sang `ALL` rồi bấm ngay Nhà B:** `setSelectedSystem` tăng `configVersion`, xóa sạch `stats/config` cũ trên màn hình và tăng `dashboardRequestId`. Nếu Network (bị throttle Slow 3G) trả về kết quả cũ sau khi Nhà B đã được chọn, kiểm tra `requestId !== dashboardRequestId` loại bỏ hoàn toàn gói cũ; đồng thời `useDashboardInsights` kiểm tra `data?.key === key` nên không vẽ nhầm cột điện 7 ngày của nhà trước.
4. **Kiểm tra cache cô lập:** Mở DevTools → Application → Local Storage thấy các khóa `upj_dashboard_config_<userId>:ALL` và `upj_dashboard_config_<userId>:<systemId>` lưu tách biệt từng tài khoản và từng ngôi nhà.

### Luồng 2. Tùy chỉnh Dashboard (Ghim đa thiết bị, ẩn/hiện khối) → Lưu `JSONB` và kiểm chứng sau F5

1. **Mở Tùy chỉnh:** Bấm nút *Tùy biến Dashboard* (hoặc *Ghim / Bớt*) → tab `Ghim Thiết bị theo Phòng`, chọn Ghim 1 cảm biến Khí gas (`GAS`) và 1 Còi (`BUZZER`) (hoặc bấm *Ghim cả phòng*). Store gọi `resolveWidgetType` gán đúng `SENSOR_GAS` và `ACTUATOR_BUZZER`, chạy *Optimistic UI* hiện ngay trong *Điều khiển nhanh* rồi gọi `PUT /api/v1/dashboard/config` (`persistConfig`) trả HTTP **`200 OK`**, lưu nguyên mảng vào cột `widgets JSONB` trong PostgreSQL.
2. **Kiểm tra bảo vệ chống race khi đang lưu:** Nhờ `persistConfig` tăng `configVersion` và đặt `isSaving = true`, chu kỳ polling 5 giây đang chạy nền sẽ bỏ qua `GET /dashboard/config` (`loadConfig = false`), không ghi đè lại vị trí widget bạn vừa chọn.
3. **Kiểm tra sau F5:** Nhấn F5 tải lại trình duyệt — Còi và cảm biến Gas vừa ghim vẫn hiển thị đúng vì đã lưu bền vững trong `dashboard_configs`.
4. **Thử ẩn/hiện khối (`visibleSections`) và `groupBySpace`:** Sang tab `Bố cục & Khối hiển thị`, tắt *Khối Nhật ký Hoạt động & Sự kiện tự động* (`recentEvents`) hoặc *Nhóm thiết bị ghim theo Phòng* (`groupBySpace`), quan sát khối biến mất/đổi thứ tự ngay, nhưng nhấn F5 thì bật lại — chứng minh `visibleSections` và `groupBySpace` là state thuần Frontend trong Zustand memory, không lưu lên DB.

### Luồng 3. Điều khiển thiết bị từ `Điều khiển nhanh` / `RoomDrawer` & quan sát polling 5 giây (`UNION ALL`)

1. **Bấm công tắc trong `ControlRows` hoặc mở `RoomDrawer`:** Khi bấm công tắc (`role="switch"`) trên `PinnedWidgetsSection` hoặc bấm vào một thẻ phòng trong `Không gian của bạn` để mở `RoomDrawer`, `controls.send(row)` gọi `executeDeviceCommand(row.id, row.command)` (tự đổi `ON`/`OFF` cho `switch`/`servo`, hoặc `{ power: 'ON', durationMs: 1000 }` cho `buzzer`). Trong lúc `desired.power !== reportedPower`, dòng chuyển sang nhãn **`"Chờ xác nhận"`** và khóa thao tác (`disabled`).
2. **Quan sát polling 5 giây & khối `Hoạt động gần đây`:** Cứ 5 giây tab Network gọi song song `GET /api/v1/dashboard/stats` (bỏ qua `/config`), `refreshDevicesOnly()` và `devicesApi.getGateways()`. Ngay sau lệnh bật đèn, `notifications` (nếu có Rule kích hoạt hoặc Gateway đổi trạng thái) và `action_logs` (lệnh `MANUAL`) được câu SQL `UNION ALL` gộp lại theo mốc `TIMESTAMPTZ` chuẩn `UTC+7`, cắt 5 dòng mới nhất lên `RecentEventsSection`.
3. **Kiểm tra trạng thái lỗi của `RecentEventsSection` & đồng bộ Gateway:** Nếu mất mạng khi làm mới, `DashboardOverviewPage` hiện banner `role="alert"` *"Chưa làm mới được dữ liệu. Đang hiển thị lần tải gần nhất."* và `RecentEventsSection` hiện nút **`Chưa cập nhật được nhật ký. Thử lại`**. Còn khi một Gateway rớt mạng, trong vòng 5 giây cả KPI `Gateway kết nối`, thẻ phòng tương ứng (đổi sang `Ngoại tuyến` / `Dữ liệu cũ`), banner `Cần chú ý` và danh sách điều khiển đều tự động khóa nút để tránh bấm lệnh mù.

### Đối chiếu nhanh khi demo và đọc tài liệu kiểm thử (`ST` / Contract)

| Chỗ cần chú ý khi thuyết trình | Sự thật trong mã nguồn F11 / B14 |
|---|---|
| Kiến trúc hiển thị thiết bị trên Dashboard | Sau `#82`, Dashboard không dùng 6 thẻ widget rời (`DashboardWidgetRenderer` đã xóa) mà dùng `ControlRows` + `DeviceIcon` dựa trên `deviceRow()` trong `utils/overview.ts` (hỗ trợ cả `switch`, `buzzer`, `servo` qua `reported.angle`, và các loại `sensor`). |
| Thứ tự dữ liệu `recentEvents` | Backend trả top 10 sự kiện gộp từ 10 `notifications` + 10 `action_logs` qua `UNION ALL` (`AT TIME ZONE 'Asia/Ho_Chi_Minh'`); Frontend `recentEvents()` cắt gọn 5 dòng mới nhất để hiển thị trên Dashboard và dẫn link sang `/energy?tab=logs` để xem toàn bộ. |
| Cách lưu cấu hình | Chỉ `layoutName` và mảng `widgets` (tối đa 50 phần tử) lưu xuống `JSONB` PostgreSQL; còn `groupBySpace` và `visibleSections` chỉ sống trong Zustand memory. |

### Đọc nhanh mọi tương tác từ Dashboard ra sang các trang khác

| Người dùng bấm vào đâu trên `/`? | Handler ở `useDashboardOverview` / Component | Đích đến / Hành động tiếp theo |
|---|---|---|
| Dropdown chọn System | `select(sysId)` | Đưa `roomId` về `''`, `expanded` về `false`, gọi `setSelectedSystem(sysId)` → tải `/stats` + `/config` + `useDashboardInsights` cho nhà đó. |
| Nút **Làm mới** trên Header | `refresh()` | Tăng `revision` → chạy lại luồng nạp `systems`, `spaces`, `devices`, `gateways`, `/stats`, `/config` và `insights`. |
| Nút **Tùy biến Dashboard** / **Ghim / Bớt** | `openCustomize()` | Mở `CustomizeDashboardModal` gồm 2 tab Thiết bị & Bố cục. |
| Bấm vào một thẻ phòng (`Không gian của bạn`) | `setRoomId(room.id)` | Mở `RoomDrawer` (`<dialog>`) chứa toàn bộ thiết bị trong phòng đó và link sang `/devices?spaceId=${room.id}`. |
| Công tắc / nút `Kêu còi` / `Mở` / `Đóng` / `Tắt ngay` | `controls.send(row, off)` | Gọi `executeDeviceCommand` từ `useDevicesStore`, khóa tạm trong `sending` và hiện `"Chờ xác nhận"` tới khi Shadow đồng bộ. |
| Tên thiết bị trong `ControlRows` | `<Link to="/devices/${row.id}">` | Điều hướng sang trang chi tiết Shadow & Cấu hình thiết bị. |
| Thẻ KPI / Banner `Cần chú ý` / Link chân khối | `<Link>` trực tiếp | Dẫn sang `/devices?power=ON...`, `/energy?tab=analytics...`, `/gateways`, `/gateways/${id}`, `/gateways/${id}?tab=ota`, `/notifications`, `/energy?tab=logs...`. |

### Câu 10. Nếu trên Dashboard đang ghim Còi báo động (`BUZZER`) và Cảm biến Ánh sáng (`LDR`), lúc người dùng chưa bấm Tùy chỉnh bao giờ và lúc đã bấm Tùy chỉnh & Lưu xong có gì khác nhau ở `widgetType` trong DB, và UI xử lý thế nào?

Khi chưa từng lưu bố cục lần nào, Backend chạy `generateDefaultWidgets` chỉ phân loại thô theo `DeviceType` (`ACTUATOR` → `ACTUATOR_SWITCH`, `SENSOR` → `SENSOR_CLIMATE`). Khi người dùng mở Modal Tùy chỉnh và Ghim/Lưu từ Frontend, `resolveWidgetType` trong `store.ts` mới ghi chuẩn `widgetType = "ACTUATOR_BUZZER"` và `"SENSOR_LIGHT"` vào cột `JSONB widgets` trong PostgreSQL. Tuy nhiên ở tầng hiển thị Dashboard hiện hành, `buildOverview()` trong `utils/overview.ts` chỉ dùng `widget.deviceId` để tra sang `DeviceRow` (vốn đọc `device.driver` / `device.template?.driver` thật của thiết bị), nên dù chưa lưu tùy chỉnh hay đã lưu, Còi vẫn hiện nút **`Kêu còi`** (`durationMs: 1000`) và Cảm biến Ánh sáng vẫn hiện đúng chỉ số `LDR` cùng icon mặt trời `DeviceIcon`.

**Cách trả lời khi bảo vệ.** “Ở lần đầu tiên chưa từng tùy chỉnh, Backend sinh mặc định tối đa 8 widget phân loại nhị phân (`ACTUATOR_SWITCH` / `SENSOR_CLIMATE`); từ lần người dùng ghim/lưu bố cục đầu tiên qua `resolveWidgetType()`, DB sẽ giữ chính xác từng `widgetType` chuyên biệt. Còn ở giao diện React sau bản redesign `#82`, `buildOverview()` và `DeviceIcon` đối chiếu thẳng theo `deviceId` và `driver` thực tế của thiết bị nên UI luôn hiển thị đúng loại nút bấm và icon ngay cả với cấu hình mặc định.”
