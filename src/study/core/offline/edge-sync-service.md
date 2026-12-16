# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `EdgeSyncServiceImpl.java`

`EdgeSyncServiceImpl` là tầng triển khai nghiệp vụ cốt lõi của luồng đồng bộ dữ liệu offline (`Task B06`) ở phía Backend, chịu trách nhiệm tiếp nhận các gói **chunk nhật ký offline** do ESP32 Gateway (`BulkSyncEngine`) đẩy bù lên qua MQTT topic `v1/controllers/{mac}/sync` sau khi thiết bị kết nối lại mạng. Lớp này kết nối trực tiếp với `MqttSyncEventListener` (bên gọi), `ControllerRepository` & `DeviceRepository` (xác minh Gateway và cập nhật **Device Shadow**), `TelemetryLogRepository` & `ActionLogRepository` (kiểm tra trùng lặp theo khóa kép `(boot_session_id, seq)` và lưu hàng loạt), `EnergyService` (kích hoạt tính bù điện năng tiêu thụ cho các ngày bị gián đoạn), và `ObjectMapper` (phân tích cây JSON linh hoạt theo cả `camelCase` lẫn `snake_case`). Toàn bộ luồng ghi nằm trong một ranh giới `@Transactional` để đảm bảo chỉ khi mọi bản ghi và Shadow được lưu an toàn thì Backend mới trả `SyncResult` cho listener phát `SYNC_ACK` xuống Gateway.

---

## 1. Package, Imports, Khai báo Class, Hằng số & Dependency

Cụm này thiết lập không gian tên `telemetry.sync.service.impl`, nhập toàn bộ thư viện Java chuẩn, Spring Transaction, Jackson JSON và các module domain lân cận (`controller`, `device`, `telemetrylog`, `actionlog`, `energy`), đồng thời định nghĩa các hằng số hợp đồng giao tiếp với firmware ESP32 và 6 dependency bất biến (`private final`).

```java
// Khai báo package cho lớp cài đặt (`impl`) của `EdgeSyncService`: đặt trong `modules.telemetry.sync.service.impl` nhằm tách biệt phần triển khai nghiệp vụ đồng bộ offline khỏi interface `EdgeSyncService` và tách khỏi các phân hệ `telemetrylog`, `actionlog`, `energy`.
package com.iot.platform.modules.telemetry.sync.service.impl;

// ============================================================================
// CỤM IMPORT 1: Các lớp chuẩn của Java (`java.sql.*`, `java.time.*`, `java.util.*`, `java.util.function.*`, `java.util.stream.*`)
// Móc nối: Dùng để nội suy dấu thời gian `createdAt = bootStartedAt + offsetMs`, bắt lỗi định dạng ISO-8601, tổ chức bộ nhớ đệm `Map`/`Set` chống trùng lặp O(1) và gom cặp `(deviceId, LocalDate)` tính bù điện năng.
// ============================================================================
import java.sql.Timestamp; // Nhập kiểu `java.sql.Timestamp` ánh xạ trực tiếp tới cột `created_at` (kiểu `timestamptz`/`timestamp`) trong PostgreSQL của hai bảng `telemetry_logs` và `action_logs` khi nội suy thời gian xảy ra sự kiện offline.
import java.time.Instant; // Nhập `Instant` đại diện cho mốc thời gian chuẩn UTC (không phụ thuộc múi giờ local) để parse `bootStartedAtEstimate` từ Gateway, cộng `offsetMs` và kiểm tra ngưỡng thời gian tương lai (`+300s`).
import java.time.format.DateTimeParseException; // Nhập ngoại lệ `DateTimeParseException` để bắt riêng lỗi sai chuẩn ISO-8601 trong helper `parseInstant(...)` và trả về `null` an toàn thay vì làm sập luồng xử lý chunk.
import java.util.ArrayList; // Nhập `ArrayList` làm danh sách động thu gom các bản ghi đạt chuẩn cú pháp (`entries`), các Entity cần lưu (`telemetryToSave`, `actionsToSave`) và các thiết bị có thay đổi Shadow (`modifiedDevices`).
import java.util.HashSet; // Nhập `HashSet` để lưu tập `seq` đã tồn tại trong DB với độ phức tạp tra cứu/chèn O(1), đồng thời giữ tập `touchedIds` các `deviceId` cần cập nhật Device Shadow.
import java.util.List; // Nhập interface `List` để truyền/nhận danh sách có thứ tự các `Entry`, `TelemetryLog`, `ActionLog`, `Device` và danh sách `Long` trả về từ câu query `findExistingSeqs`.
import java.util.Map; // Nhập interface `Map` để lập bảng tra cứu `UUID -> Device`, tìm bản ghi mới nhất theo từng thiết bị (`latestTelemetryByDevice`, `latestActionByDevice`), thao tác cây JSONB `state` và lấy `Map.Entry<UUID, LocalDate>`.
import java.util.Optional; // Nhập `Optional` làm kiểu trả về của `processChunk(...)`: `Optional.empty()` báo hiệu cho `MqttSyncEventListener` im lặng (không gửi `SYNC_ACK`), còn `Optional.of(SyncResult)` kích hoạt gửi gói `SYNC_ACK` xuống Gateway.
import java.util.Set; // Nhập interface `Set` để loại bỏ trùng lặp khi gom danh sách `deviceId` truy vấn `findAllById`, tập `seq` gửi xuống `findExistingSeqs`, và tập cặp `(deviceId, LocalDate)` phục vụ backfill điện năng.
import java.util.UUID; // Nhập `UUID` (128-bit) làm kiểu định danh khóa chính cho `bootSessionId`, `deviceId` và `triggeredBy` (nếu do user hoặc edge rule kích hoạt), đồng bộ hoàn toàn với kiểu `uuid` trong PostgreSQL.
import java.util.function.Function; // Nhập `Function` để gọi `Function.identity()` trong `Collectors.toMap(Device::getId, Function.identity())`, ánh xạ thẳng mỗi `UUID` sang chính đối tượng `Device` tương ứng.
import java.util.stream.Collectors; // Nhập `Collectors` cung cấp `.toSet()` và `.toMap(...)` nhằm biến đổi dữ liệu lô gọn gàng bằng Java Stream API và tránh các vòng lặp phụ trợ rườm rà.

// ============================================================================
// CỤM IMPORT 2: Spring Framework (`@Service`, `@Transactional`)
// Móc nối: Đăng ký Bean tầng nghiệp vụ cho `MqttSyncEventListener` tiêm vào và bảo đảm ranh giới giao dịch CSDL nguyên tử cho toàn bộ chunk.
// ============================================================================
import org.springframework.stereotype.Service; // Nhập `@Service` để đánh dấu `EdgeSyncServiceImpl` là Spring Service Bean, giúp Spring Component Scan tự khởi tạo và tiêm vào `MqttSyncEventListener` qua interface `EdgeSyncService`.
import org.springframework.transaction.annotation.Transactional; // Nhập `@Transactional` để bọc toàn bộ `processChunk(...)` trong một transaction CSDL duy nhất: nếu lưu `TelemetryLog`, `ActionLog` hoặc `Device` shadow bị lỗi thì rollback hoàn toàn để ESP32 gửi lại ở lần sau.

// ============================================================================
// CỤM IMPORT 3: Jackson JSON & Các module domain nội bộ của dự án
// Móc nối: Đọc cây JSON payload từ ESP32 (`ObjectMapper`, `JsonNode`), xác minh Gateway/thiết bị (`Controller`, `Device`), lưu nhật ký (`TelemetryLog`, `ActionLog`), tính bù kWh (`EnergyService`) và dựng kết quả `SyncResult`.
// ============================================================================
import com.fasterxml.jackson.core.type.TypeReference; // Nhập `TypeReference` để giữ thông tin kiểu generic `Map<String, Object>` lúc runtime khi chuyển đổi `JsonNode` sang `Map` cho cột JSONB `payload` và `commandPayload` (vì Java xóa kiểu generic lúc biên dịch).
import com.fasterxml.jackson.databind.JsonNode; // Nhập `JsonNode` biểu diễn cây JSON động, cho phép đọc an toàn các trường có thể ở dạng `camelCase` hoặc `snake_case` mà không bị lỗi parse cứng khi firmware có thêm trường mới.
import com.fasterxml.jackson.databind.ObjectMapper; // Nhập `ObjectMapper` của Jackson để parse chuỗi JSON payload thô (`readTree`) và chuyển đổi `JsonNode` sang `Map<String, Object>` (`convertValue`).
import com.iot.platform.modules.device.controller.Controller; // Nhập Entity `Controller` đại diện cho ESP32 Gateway trong bảng `controllers`, dùng để kiểm tra Gateway đã được đăng ký chưa và lấy `controller.getId()` đối chiếu quyền sở hữu thiết bị.
import com.iot.platform.modules.device.controller.ControllerRepository; // Nhập `ControllerRepository` để tra cứu `Controller` theo địa chỉ MAC đã chuẩn hóa (`findByMacAddress(dbMac)`).
import com.iot.platform.modules.device.device.Device; // Nhập Entity `Device` đại diện cho thiết bị IoT gắn dưới Gateway, dùng để xác thực `device.getControllerId()` và cập nhật bản đồ trạng thái Device Shadow (`state`).
import com.iot.platform.modules.device.device.DeviceRepository; // Nhập `DeviceRepository` để tải hàng loạt `Device` trong một câu truy vấn (`findAllById`) và lưu lô các thiết bị đã cập nhật Shadow (`saveAll`).
import com.iot.platform.modules.telemetry.actionlog.ActionLog; // Nhập Entity `ActionLog` ánh xạ tới bảng `action_logs`, lưu các lệnh điều khiển thiết bị phát sinh lúc mất mạng (từ Edge Rule hoặc Rescue Portal LAN).
import com.iot.platform.modules.telemetry.actionlog.ActionLogRepository; // Nhập `ActionLogRepository` để kiểm tra các `seq` đã tồn tại theo phiên boot (`findExistingSeqs`) và lưu lô `ActionLog` mới (`saveAll`).
import com.iot.platform.modules.telemetry.energy.service.EnergyService; // Nhập `EnergyService` của phân hệ thống kê điện năng để gọi `calculateDailyEnergyForDeviceAndDate(...)` tính bù lại điện năng tiêu thụ cho các ngày có `ActionLog` đồng bộ từ offline.
import com.iot.platform.modules.telemetry.sync.dto.SyncResult; // Nhập DTO `SyncResult` chứa trạng thái (`ACCEPTED`/`REJECTED`), `bootSessionId`, `chunkSeq`, bộ đếm `accepted`/`duplicates`/`rejected` và `reason` để listener dựng gói tin `SYNC_ACK`.
import com.iot.platform.modules.telemetry.sync.service.EdgeSyncService; // Nhập interface `EdgeSyncService` định nghĩa hợp đồng `processChunk(dbMac, payload)` mà lớp `EdgeSyncServiceImpl` triển khai.
import com.iot.platform.modules.telemetry.telemetrylog.TelemetryLog; // Nhập Entity `TelemetryLog` ánh xạ tới bảng `telemetry_logs`, lưu dữ liệu cảm biến ghi nhận trong lúc Gateway mất kết nối Internet.
import com.iot.platform.modules.telemetry.telemetrylog.TelemetryLogRepository; // Nhập `TelemetryLogRepository` để truy vấn tập `seq` đã lưu (`findExistingSeqs`) và chèn hàng loạt `TelemetryLog` (`saveAll`).

// ============================================================================
// CỤM IMPORT 4: Lombok giảm mã mẫu (`boilerplate`) cho Constructor Injection và Logger
// ============================================================================
import lombok.RequiredArgsConstructor; // Nhập `@RequiredArgsConstructor` để Lombok tự động sinh constructor nhận toàn bộ 6 trường `private final`, phục vụ Constructor Injection của Spring và viết Unit Test bằng Mockito.
import lombok.extern.slf4j.Slf4j; // Nhập `@Slf4j` để Lombok tự sinh hằng `private static final Logger log` chuẩn SLF4J gắn với lớp `EdgeSyncServiceImpl`.

// ============================================================================
// CỤM ANNOTATION CẤP CLASS, HẰNG SỐ HỢP ĐỒNG & KHAI BÁO DEPENDENCY
// ============================================================================
@Slf4j // Tự động sinh `private static final Logger log = LoggerFactory.getLogger(EdgeSyncServiceImpl.class);` lúc biên dịch để ghi log `debug`, `info`, `warn` trong suốt quá trình xử lý chunk.
@Service // Đăng ký `EdgeSyncServiceImpl` làm Spring Service Bean trong ApplicationContext để `MqttSyncEventListener` tự động inject qua interface `EdgeSyncService`.
@RequiredArgsConstructor // Tự động tạo constructor chứa 6 tham số tương ứng với 6 trường `private final` bên dưới, đảm bảo tính bất biến và thread-safe khi chạy đa luồng MQTT.
public class EdgeSyncServiceImpl implements EdgeSyncService { // Khai báo lớp công khai `EdgeSyncServiceImpl` cài đặt đầy đủ hợp đồng `EdgeSyncService`.

    // Giới hạn cứng số bản ghi tối đa trong một chunk gửi lên (`100` dòng), khớp với cấu hình `BulkSyncEngine::Config::max_lines = 100` ở firmware ESP32 nhằm bảo vệ RAM và kích thước transaction PostgreSQL.
    static final int MAX_RECORDS_PER_CHUNK = 100;
    // Hằng chuỗi định danh loại bản ghi số đo cảm biến (`"telemetry"`), dùng để phân nhánh lưu vào bảng `telemetry_logs` và cập nhật `state.reported`.
    static final String TYPE_TELEMETRY = "telemetry";
    // Hằng chuỗi định danh loại bản ghi thao tác điều khiển (`"action"`), dùng để phân nhánh lưu vào bảng `action_logs`, cập nhật cả `reported`/`desired` và kích hoạt tính bù điện năng.
    static final String TYPE_ACTION = "action";
    // Giá trị `actionType` mặc định (`"AUTOMATED"`) khi firmware không gửi trường `actionType` tường minh nhưng trường `triggeredBy` mang tiền tố `"RULE:"`.
    static final String DEFAULT_ACTION_TYPE = "AUTOMATED";
    // Tiền tố `"RULE:"` do firmware Edge Rule Engine (E02/E03) gắn trước UUID của rule trong trường `triggeredBy`/`triggered_by` khi thiết bị tự động chạy theo kịch bản offline.
    static final String RULE_PREFIX = "RULE:";

    // Khai báo hằng `MAP_TYPE` tái sử dụng (`static final`) để giữ thông tin kiểu `Map<String, Object>` cho Jackson `convertValue`, tránh cấp phát lại đối tượng class ẩn danh `TypeReference` ở mỗi bản ghi trong vòng lặp 100 dòng.
    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {};

    // ------------------------------------------------------------------------
    // CỤM KHAI BÁO DEPENDENCY (`private final`): Được Spring tiêm một lần duy nhất qua constructor do `@RequiredArgsConstructor` sinh ra.
    // ------------------------------------------------------------------------
    private final ControllerRepository controllerRepository; // Kho dữ liệu bảng `controllers`, dùng để tra cứu Gateway hợp lệ qua địa chỉ MAC (`findByMacAddress(dbMac)`).
    private final DeviceRepository deviceRepository; // Kho dữ liệu bảng `devices`, dùng để tải hàng loạt thiết bị thuộc chunk (`findAllById`) và lưu cập nhật Device Shadow (`saveAll`).
    private final TelemetryLogRepository telemetryLogRepository; // Kho dữ liệu bảng `telemetry_logs`, dùng để tìm `seq` đã tồn tại (`findExistingSeqs`) và chèn lô bản ghi cảm biến (`saveAll`).
    private final ActionLogRepository actionLogRepository; // Kho dữ liệu bảng `action_logs`, dùng để tìm `seq` đã tồn tại (`findExistingSeqs`) và chèn lô bản ghi hành động (`saveAll`).
    private final EnergyService energyService; // Service tính toán điện năng tiêu thụ hàng ngày, được gọi để tính bù cho từng cặp `(deviceId, LocalDate)` khi có `ActionLog` đồng bộ từ offline.
    private final ObjectMapper objectMapper; // Bộ xử lý JSON của Jackson dùng để parse chuỗi payload thô thành `JsonNode` và chuyển đổi `payload`/`command` sang `Map<String, Object>`.

    /** Bản ghi đã parse + hợp lệ cú pháp, chưa kiểm tra thiết bị/trùng lặp. */
    // Java Record nội bộ đóng gói dữ liệu trung gian sau khi hàm `toEntry(...)` đã kiểm tra xong cú pháp và nội suy `createdAt`, giúp truyền gọn bộ 5 thuộc tính (`seq`, `telemetry`, `deviceId`, `createdAt`, `node`) sang các bước lọc quyền sở hữu, khử trùng và chuyển Entity.
    private record Entry(long seq, boolean telemetry, UUID deviceId, Timestamp createdAt, JsonNode node) {}
```

---

## 2. Hàm lõi `processChunk(String, String)` — Xác thực, Chống trùng, Lưu DB, Shadow & Energy Backfill

Đây là luồng xử lý trung tâm của `EdgeSyncServiceImpl`, thực thi trọn vẹn một chu kỳ đồng bộ chunk trong một `@Transactional` duy nhất: lọc bỏ bản tin không phải chunk (`SYNC_ACK` dội lại), xác thực định danh phiên/chunk và MAC Gateway, từ chối các chunk vượt kích thước hoặc sai mốc thời gian boot (`REJECTED`), sơ loại từng dòng (`toEntry`), tải hàng loạt `Device` và tập `seq` đã có trong DB để tránh bài toán N+1 query, khử trùng theo `(boot_session_id, seq)`, lưu lô vào hai bảng log, đồng bộ Device Shadow và kích hoạt tính bù điện năng cho các ngày có dữ liệu điều khiển offline.

```java
    // ========================================================================
    // HÀM NGHIỆP VỤ CHÍNH: `processChunk(dbMac, payload)`
    // Móc nối: Được `MqttSyncEventListener` gọi khi có thông điệp trên `v1/controllers/{mac}/sync`. Toàn bộ chạy trong `@Transactional`; chỉ khi commit xong mới trả `Optional<SyncResult>` để listener phát `SYNC_ACK`.
    // ========================================================================
    @Override // Đánh dấu ghi đè phương thức `processChunk` từ interface `EdgeSyncService` để trình biên dịch kiểm tra chặt chữ ký phương thức.
    @Transactional // Bọc toàn bộ hàm trong một giao dịch CSDL đọc-ghi nguyên tử: nếu `saveAll` log hoặc cập nhật Shadow ném RuntimeException thì rollback toàn bộ để ESP32 giữ chunk trong LittleFS và gửi lại sau.
    public Optional<SyncResult> processChunk(String dbMac, String payload) { // Khai báo hàm xử lý 1 gói chunk đồng bộ từ Gateway có địa chỉ MAC đã chuẩn hóa `dbMac` và chuỗi JSON `payload`.
        JsonNode root = parse(payload); // Gọi helper `parse(payload)` để phân tích chuỗi JSON thô thành cây `JsonNode`; nhận `null` nếu chuỗi rỗng hoặc sai cú pháp JSON.
        // Không có mảng logs = không phải chunk (VD chính SYNC_ACK của backend được broker trả lại).
        // Vì chunk từ ESP32 gửi lên và `SYNC_ACK` từ Backend gửi xuống dùng chung một MQTT topic `v1/controllers/{mac}/sync`, kiểm tra `!root.path("logs").isArray()` giúp nhận diện ngay bản tin `SYNC_ACK` dội lại (vốn không có mảng `logs`) để bỏ qua, tránh lặp vô hạn.
        if (root == null || !root.path("logs").isArray()) {
            log.debug("Ignoring non-chunk message on sync channel for MAC {}", dbMac); // Ghi log mức `debug` để theo dõi khi broker dội lại `SYNC_ACK` hoặc nhận thông điệp không có mảng `logs`.
            return Optional.empty(); // Trả về `Optional.empty()` để báo cho `MqttSyncEventListener` tuyệt đối KHÔNG phát ngược `SYNC_ACK` cho bản tin này.
        }

        // Hỗ trợ song song khóa `bootSessionId` (camelCase) và `boot_session_id` (snake_case từ firmware E04): đọc trường nào tồn tại trước rồi trích chuỗi text (mặc định `null` nếu thiếu).
        String bootSessionStr = root.has("bootSessionId")
                ? root.path("bootSessionId").asText(null) // Nhánh ưu tiên đọc khóa `bootSessionId` theo quy ước JSON camelCase.
                : root.path("boot_session_id").asText(null); // Nhánh dự phòng đọc khóa `boot_session_id` theo quy ước JSON snake_case từ firmware C++.
        UUID bootSessionId = parseUuid(bootSessionStr); // Chuyển chuỗi UUID của phiên boot sang đối tượng `UUID` bằng helper an toàn `parseUuid(...)`; trả về `null` nếu chuỗi sai định dạng UUID.
        // Tương tự, lấy node chứa số thứ tự chunk (`chunkSeq` hoặc `chunk_seq`) để đối chiếu khóa chunk khi dựng `SYNC_ACK`:
        JsonNode chunkSeqNode = root.has("chunkSeq") ? root.path("chunkSeq") : root.path("chunk_seq");
        // Kiểm tra điều kiện tối thiểu để có thể trả lời `SYNC_ACK`: bắt buộc phải có `bootSessionId` hợp lệ và `chunkSeqNode` phải ép được sang kiểu `int`:
        if (bootSessionId == null || !chunkSeqNode.canConvertToInt()) {
            log.warn("Sync chunk from MAC {} has no valid bootSessionId/chunkSeq, cannot ACK", dbMac); // Ghi cảnh báo `warn` kèm `dbMac` vì chunk thiếu khóa định danh phiên/chunk nên không thể dựng gói `SYNC_ACK` hợp lệ.
            return Optional.empty(); // Trả về `Optional.empty()` (im lặng) vì không có `bootSessionId`/`chunkSeq` để gửi `REJECTED` ACK chính xác cho Gateway.
        }
        int chunkSeq = chunkSeqNode.asInt(); // Trích giá trị số nguyên `chunkSeq` sau khi đã kiểm tra an toàn bằng `canConvertToInt()`.

        // Tra cứu Entity `Controller` trong PostgreSQL theo `dbMac` để xác thực Gateway đã được đăng ký/claim trong hệ thống hay chưa:
        Controller controller = controllerRepository.findByMacAddress(dbMac).orElse(null);
        // Nếu không tìm thấy `Controller` khớp với `dbMac` (Gateway lạ hoặc chưa claim) thì từ chối xử lý:
        if (controller == null) {
            log.warn("Sync chunk from un-registered controller MAC: {}", dbMac); // Ghi cảnh báo bảo mật khi có thiết bị MAC chưa đăng ký cố gửi gói sync vào hệ thống.
            return Optional.empty(); // Trả về `Optional.empty()` để không phản hồi ACK cho Gateway chưa đăng ký.
        }

        JsonNode logs = root.path("logs"); // Lấy nút mảng JSON `logs` chứa danh sách các bản ghi telemetry/action ghi nhận trong lúc mất mạng.
        // Kiểm tra bảo vệ kích thước chunk: nếu số phần tử vượt quá `MAX_RECORDS_PER_CHUNK` (100 dòng) thì từ chối toàn bộ chunk với lý do `"CHUNK_TOO_LARGE"` để tránh quá tải RAM/DB và giúp firmware bỏ qua chunk lỗi thay vì kẹt hàng đợi mãi mãi:
        if (logs.size() > MAX_RECORDS_PER_CHUNK) {
            return Optional.of(rejected(bootSessionId, chunkSeq, "CHUNK_TOO_LARGE")); // Trả về `SyncResult` trạng thái `REJECTED` qua helper `rejected(...)` để `MqttSyncEventListener` gửi `SYNC_ACK` báo lỗi cho Gateway.
        }
        // Đọc mốc thời gian ước lượng lúc Gateway khởi động phiên boot (`bootStartedAtEstimate` hoặc `boot_started_at_estimate`) làm gốc cộng `offsetMs` cho mọi bản ghi trong chunk:
        String bootStartedStr = root.has("bootStartedAtEstimate")
                ? root.path("bootStartedAtEstimate").asText(null) // Nhánh đọc `bootStartedAtEstimate` dạng camelCase (chuẩn ISO-8601 UTC).
                : root.path("boot_started_at_estimate").asText(null); // Nhánh đọc `boot_started_at_estimate` dạng snake_case từ firmware.
        Instant bootStartedAt = parseInstant(bootStartedStr); // Gọi helper `parseInstant(...)` để phân tích chuỗi thời gian chuẩn UTC thành `Instant`; trả về `null` nếu thiếu hoặc sai định dạng.
        // Nếu không có mốc `bootStartedAt` hợp lệ thì không thể nội suy `createdAt` cho bất kỳ bản ghi nào trong chunk:
        if (bootStartedAt == null) {
            return Optional.of(rejected(bootSessionId, chunkSeq, "BOOT_STARTED_AT_INVALID")); // Trả về `SyncResult` trạng thái `REJECTED` kèm mã lý do `"BOOT_STARTED_AT_INVALID"` để Gateway nhận biết và xử lý hàng đợi.
        }

        // --------------------------------------------------------------------
        // BƯỚC 1: Sơ loại cú pháp từng phần tử trong mảng `logs`
        // Những dòng hỏng riêng lẻ bị tính vào `invalid` (sẽ báo lại qua `rejected` trong `SYNC_ACK`) nhưng không làm hỏng các dòng hợp lệ khác trong cùng chunk.
        // --------------------------------------------------------------------
        int invalid = 0; // Khởi tạo bộ đếm các bản ghi bị từ chối (lỗi cú pháp, sai thời gian, hoặc không thuộc quyền sở hữu của Controller).
        List<Entry> entries = new ArrayList<>(); // Khởi tạo danh sách chứa các bản ghi đã vượt qua bước kiểm tra cú pháp và nội suy thời gian (`Entry`).
        // Duyệt tuần tự từng phần tử JSON trong mảng `logs` (tối đa 100 phần tử):
        for (JsonNode node : logs) {
            Entry entry = toEntry(node, bootStartedAt); // Gọi `toEntry(node, bootStartedAt)` để kiểm tra `type`, `deviceId`, `seq`, `offsetMs`, `body` và tính `createdAt = bootStartedAt + offsetMs`.
            if (entry == null) { // Nếu `toEntry(...)` trả về `null` do dòng log sai định dạng hoặc lệch thời gian tương lai quá ngưỡng (> 5 phút):
                invalid++; // Tăng biến đếm `invalid` thêm 1 để báo cáo số bản ghi lỗi qua trường `rejected` trong `SYNC_ACK`.
            } else { // Ngược lại, nếu dòng log vượt qua toàn bộ bước kiểm tra cú pháp và thời gian ban đầu:
                entries.add(entry); // Thêm `Entry` vào danh sách `entries` để đi tiếp sang bước tải thiết bị và lọc trùng.
            }
        }

        // --------------------------------------------------------------------
        // BƯỚC 2: Tải hàng loạt `Device` và danh sách `seq` đã tồn tại (Tối ưu N+1 query)
        // Thay vì truy vấn từng bản ghi trong vòng lặp, chỉ tốn 3 câu SQL theo lô cho cả chunk tối đa 100 bản ghi.
        // --------------------------------------------------------------------
        // Thu thập tập `UUID` thiết bị duy nhất từ `entries`, gọi `deviceRepository.findAllById(...)` một lần duy nhất rồi chuyển sang `Map<UUID, Device>` để tra cứu trong vòng lặp với độ phức tạp O(1):
        Map<UUID, Device> devices =
                deviceRepository
                        .findAllById(entries.stream().map(Entry::deviceId).collect(Collectors.toSet())) // Trích danh sách `deviceId` không trùng lặp từ các `Entry` hợp lệ để chạy 1 câu `SELECT ... WHERE id IN (...)`.
                        .stream() // Mở Stream trên danh sách `Device` vừa truy vấn được từ PostgreSQL.
                        .collect(Collectors.toMap(Device::getId, Function.identity())); // Gom thành `Map<UUID, Device>` với khóa là `Device::getId` và giá trị là chính đối tượng `Device`.

        Set<Long> knownTelemetry = existingSeqs(bootSessionId, entries, true); // Truy vấn 1 lần danh sách các `seq` telemetry của `bootSessionId` đã tồn tại trong bảng `telemetry_logs` để chống ghi trùng.
        Set<Long> knownActions = existingSeqs(bootSessionId, entries, false); // Truy vấn 1 lần danh sách các `seq` action của `bootSessionId` đã tồn tại trong bảng `action_logs` để chống ghi trùng.

        // --------------------------------------------------------------------
        // BƯỚC 3: Kiểm tra quyền sở hữu thiết bị, khử trùng lặp `(boot_session_id, seq)` và phân loại Entity
        // --------------------------------------------------------------------
        List<TelemetryLog> telemetryToSave = new ArrayList<>(); // Danh sách Entity `TelemetryLog` mới hợp lệ sẽ được chèn hàng loạt xuống bảng `telemetry_logs`.
        List<ActionLog> actionsToSave = new ArrayList<>(); // Danh sách Entity `ActionLog` mới hợp lệ sẽ được chèn hàng loạt xuống bảng `action_logs`.
        int duplicates = 0; // Khởi tạo bộ đếm số bản ghi trùng lặp (đã tồn tại trong DB từ lần sync trước hoặc lặp lại ngay trong chính chunk này).
        // Duyệt qua từng `Entry` đã qua sơ loại cú pháp:
        for (Entry entry : entries) {
            Device device = devices.get(entry.deviceId()); // Tra cứu nhanh đối tượng `Device` từ bản đồ `devices` đã tải sẵn ở Bước 2.
            // Controller chỉ được ghi log cho thiết bị của chính nó (giống kiểm tra ở handleTelemetry).
            // Nếu `device` không tồn tại trong DB hoặc `device.getControllerId()` khác với `controller.getId()` (Gateway gửi nhầm/giả mạo `deviceId` của Gateway khác) thì từ chối bản ghi này:
            if (device == null || !controller.getId().equals(device.getControllerId())) {
                invalid++; // Tăng bộ đếm bản ghi bị từ chối (`rejected`) vì vi phạm quyền sở hữu thiết bị hoặc thiết bị đã bị xóa.
                continue; // Bỏ qua bản ghi hiện tại và chuyển sang phần tử kế tiếp trong `entries`.
            }
            // Chọn đúng tập `seq` tương ứng với loại bản ghi (`knownTelemetry` cho `telemetry_logs`, `knownActions` cho `action_logs`) vì hai bảng đánh số `seq` độc lập hoặc kiểm tra riêng biệt:
            Set<Long> known = entry.telemetry() ? knownTelemetry : knownActions;
            // Gọi `known.add(entry.seq())`: phương thức `Set.add` trả về `false` nếu `seq` đã có trong DB hoặc đã gặp ở phần tử trước đó trong cùng chunk, đồng thời tự động ghi nhận `seq` mới vào `known` để bắt trùng nội bộ chunk:
            if (!known.add(entry.seq())) {
                duplicates++; // Ghi nhận là bản ghi trùng lặp (`duplicates`) để báo về Gateway trong `SYNC_ACK` mà không ghi đè dữ liệu cũ (đảm bảo tính idempotent).
                continue; // Bỏ qua không thêm vào danh sách lưu DB.
            }
            // Phân tách bản ghi hợp lệ và chưa trùng sang đúng danh sách Entity cần lưu (`TelemetryLog` hoặc `ActionLog`):
            if (entry.telemetry()) { // Nhánh dành cho bản ghi số đo cảm biến (`type = "telemetry"`):
                telemetryToSave.add(toTelemetry(entry, bootSessionId)); // Chuyển `Entry` sang Entity `TelemetryLog` (gắn `isSyncedFromOffline = true`) và đưa vào lô chờ lưu.
            } else { // Nhánh dành cho bản ghi hành động điều khiển (`type = "action"`):
                actionsToSave.add(toAction(entry, bootSessionId)); // Chuyển `Entry` sang Entity `ActionLog` (gắn `isSyncedFromOffline = true`) và đưa vào lô chờ lưu.
            }
        }

        telemetryLogRepository.saveAll(telemetryToSave); // Lưu hàng loạt toàn bộ bản ghi cảm biến mới xuống bảng `telemetry_logs` trong transaction hiện tại.
        actionLogRepository.saveAll(actionsToSave); // Lưu hàng loạt toàn bộ bản ghi hành động điều khiển mới xuống bảng `action_logs` trong transaction hiện tại.

        // Cập nhật trạng thái Device Shadow (`state.reported`, `state.desired`, `last_reported_at`, `last_desired_at`) trên bảng `devices` từ các bản ghi mới nhất vừa đồng bộ:
        updateDeviceShadowsFromSyncedLogs(devices, telemetryToSave, actionsToSave);

        // --------------------------------------------------------------------
        // BƯỚC 4: Tính bù mức tiêu thụ điện năng (Energy Backfill)
        // Móc nối: Khi thiết bị mất mạng qua đêm, job tính tiền điện định kỳ có thể đã chạy thiếu dữ liệu ON/OFF; ngay khi `ActionLog` được sync bù lên thì kích hoạt tính lại cho đúng ngày tương ứng.
        // --------------------------------------------------------------------
        // ISSUE-06: Tự động tính toán bù mức sử dụng năng lượng cho các ngày có log đồng bộ từ LittleFS
        // Chỉ cần chạy backfill khi chunk có ít nhất một bản ghi `ActionLog` mới vừa được lưu (`!actionsToSave.isEmpty()`):
        if (!actionsToSave.isEmpty()) {
            // Gom các cặp duy nhất `(deviceId, LocalDate)` từ danh sách `actionsToSave` để mỗi thiết bị trong một ngày chỉ phải gọi `energyService` tính lại đúng 1 lần dù có hàng chục thao tác bật/tắt trong ngày đó:
            Set<Map.Entry<UUID, java.time.LocalDate>> distinctDeviceDates = actionsToSave.stream()
                    .map(a -> Map.entry( // Ánh xạ mỗi `ActionLog` thành một cặp bất biến `(deviceId, ngày địa phương)` dùng làm khóa khử trùng trong `Set`.
                            a.getDeviceId(), a.getCreatedAt().toLocalDateTime().toLocalDate())) // Chuyển `Timestamp createdAt` sang `LocalDate` để xác định đúng ngày cần tính lại tổng điện năng tiêu thụ.
                    .collect(Collectors.toSet()); // Thu kết quả vào `Set` nhằm loại bỏ mọi cặp `(deviceId, LocalDate)` trùng nhau.
            // Lặp qua từng cặp `(deviceId, LocalDate)` duy nhất để kích hoạt tính bù điện năng tiêu thụ:
            for (Map.Entry<UUID, java.time.LocalDate> pair : distinctDeviceDates) {
                try {
                    // Gọi `EnergyService` tính lại toàn bộ chỉ số điện năng (kWh, thời lượng chạy) của thiết bị `pair.getKey()` trong ngày `pair.getValue()` dựa trên chuỗi `ActionLog` đã đầy đủ sau khi sync:
                    energyService.calculateDailyEnergyForDeviceAndDate(pair.getKey(), pair.getValue());
                } catch (Exception ex) {
                    // Bắt mọi ngoại lệ ở bước backfill điện năng và chỉ ghi cảnh báo `warn`: tuyệt đối KHÔNG để lỗi thống kê làm hỏng hoặc rollback giao dịch lưu log gốc của Gateway.
                    log.warn(
                            "Failed to backfill energy for synced device {} on date {}: {}", // Thông điệp cảnh báo ghi rõ `deviceId`, `LocalDate` và thông báo lỗi để kỹ thuật viên kiểm tra sau.
                            pair.getKey(), // Tham số `{}` thứ 1: `UUID` của thiết bị bị lỗi tính bù điện năng.
                            pair.getValue(), // Tham số `{}` thứ 2: ngày (`LocalDate`) bị lỗi tính bù điện năng.
                            ex.getMessage()); // Tham số `{}` thứ 3: chi tiết thông báo lỗi từ `EnergyService`.
                }
            }
        }
        int accepted = telemetryToSave.size() + actionsToSave.size(); // Tính tổng số bản ghi mới thực sự được chấp nhận và lưu thành công xuống CSDL.
        // Ghi nhật ký tổng hợp kết quả xử lý chunk ở mức `info` để phục vụ giám sát vận hành và đối soát số liệu giữa Backend với Gateway:
        log.info(
                "Sync chunk MAC={} session={} chunk={} accepted={} duplicates={} rejected={}", // Mẫu log chuẩn chứa đầy đủ thông số định danh chunk và 3 bộ đếm kết quả.
                dbMac, // Địa chỉ MAC chuẩn hóa của Gateway gửi chunk.
                bootSessionId, // Mã UUID phiên boot của Gateway.
                chunkSeq, // Số thứ tự của chunk trong phiên boot đó.
                accepted, // Số bản ghi mới được chèn thành công vào DB.
                duplicates, // Số bản ghi đã tồn tại (trùng `(boot_session_id, seq)`) được bỏ qua an toàn.
                invalid); // Số bản ghi bị từ chối do lỗi cú pháp, thời gian bất thường hoặc sai quyền sở hữu thiết bị.

        // Dựng đối tượng `SyncResult` trạng thái `ACCEPTED` bọc trong `Optional.of(...)` để trả về cho `MqttSyncEventListener` phát gói `SYNC_ACK` xuống Gateway:
        return Optional.of(SyncResult.builder()
                .bootSessionId(bootSessionId) // Gắn lại `bootSessionId` để Gateway đối khớp đúng phiên boot đang chờ ACK.
                .chunkSeq(chunkSeq) // Gắn lại `chunkSeq` để Gateway biết chính xác chunk nào đã được xử lý xong và xóa khỏi LittleFS.
                .status(SyncResult.ACCEPTED) // Đánh dấu trạng thái tổng thể là `"ACCEPTED"` vì cấu trúc chunk hợp lệ và transaction đã sẵn sàng commit.
                .accepted(accepted) // Gửi kèm số lượng bản ghi chèn mới thành công để Gateway ghi nhận thống kê.
                .duplicates(duplicates) // Gửi kèm số lượng bản ghi trùng để kiểm tra lại cơ chế truyền lại.
                .rejected(invalid) // Gửi kèm số lượng bản ghi lỗi/bị từ chối để Gateway biết có dòng bị loại bỏ.
                .build()); // Hoàn tất dựng DTO `SyncResult` bất biến và trả về cho caller.
    }
```

---

## 3. Chuyển đổi bản ghi & Truy vấn trùng lặp (`toEntry`, `toTelemetry`, `toAction`, `existingSeqs`)

Nhóm helper này chịu trách nhiệm chuyển đổi từng dòng JSON thô trong mảng `logs` sang đối tượng trung gian `Entry` (đồng thời kiểm tra chặt chẽ `type`, `deviceId`, `seq`, `offsetMs`, cấu trúc object của `payload`/`command` và chặn dấu thời gian lệch quá xa tương lai), dựng Entity `TelemetryLog` / `ActionLog` với cờ `isSyncedFromOffline = true`, và thực hiện truy vấn lô `findExistingSeqs` phục vụ khử trùng lặp.

```java
    // ========================================================================
    // NHÓM HÀM CHUYỂN ĐỔI BẢN GHI & TRUY VẤN `seq` ĐÃ TỒN TẠI
    // Móc nối: Hỗ trợ trực tiếp cho Bước 1, Bước 2 và Bước 3 bên trong `processChunk(...)`.
    // ========================================================================

    // Kiểm tra tính hợp lệ về mặt cú pháp/thời gian của một phần tử JSON trong mảng `logs` và nội suy ra `Timestamp createdAt`; trả `null` nếu dòng bị lỗi:
    private Entry toEntry(JsonNode node, Instant bootStartedAt) {
        String type = node.path("type").asText(""); // Trích trường `type` (mặc định chuỗi rỗng nếu thiếu) để phân biệt bản ghi `"telemetry"` hay `"action"`.
        boolean telemetry = TYPE_TELEMETRY.equals(type); // Kiểm tra xem bản ghi có phải loại `"telemetry"` hay không và lưu thành cờ boolean `telemetry`.
        // Nếu không phải `"telemetry"` và cũng không phải `"action"` thì đây là loại bản ghi không xác định -> loại bỏ ngay:
        if (!telemetry && !TYPE_ACTION.equals(type)) {
            return null; // Trả về `null` để vòng lặp chính tăng bộ đếm `invalid` (`rejected`).
        }
        // Hỗ trợ cả hai quy ước đặt tên khóa cho mã thiết bị: `deviceId` (camelCase) và `device_id` (snake_case từ firmware):
        String devIdStr = node.has("deviceId")
                ? node.path("deviceId").asText(null) // Nhánh đọc chuỗi UUID từ khóa `deviceId`.
                : node.path("device_id").asText(null); // Nhánh đọc chuỗi UUID từ khóa `device_id`.
        UUID deviceId = parseUuid(devIdStr); // Parse chuỗi `devIdStr` sang `UUID` một cách an toàn (trả `null` nếu rỗng hoặc sai chuẩn UUID).
        // Đọc độ lệch thời gian tính bằng mili-giây kể từ lúc Gateway khởi động (`offsetMs` hoặc `offset_ms`):
        JsonNode offsetNode = node.has("offsetMs") ? node.path("offsetMs") : node.path("offset_ms");
        // Bắt buộc `deviceId` phải là UUID hợp lệ, `seq` phải chuyển được sang `long` và `offsetNode` phải chuyển được sang `long`:
        if (deviceId == null || !node.path("seq").canConvertToLong() || !offsetNode.canConvertToLong()) {
            return null; // Thiếu một trong ba khóa định danh/thứ tự/thời gian tối thiểu -> loại bỏ bản ghi.
        }
        long offsetMs = offsetNode.asLong(); // Lấy giá trị số nguyên 64-bit `offsetMs` (độ lệch mili-giây từ lúc boot).
        // Độ lệch thời gian từ lúc boot không thể là số âm (thời gian xảy ra log phải >= thời điểm Gateway bắt đầu phiên boot):
        if (offsetMs < 0) {
            return null; // Từ chối bản ghi có `offsetMs < 0` vì bất hợp lệ về mặt vật lý.
        }
        JsonNode body = bodyOf(node, telemetry); // Gọi helper `bodyOf(node, telemetry)` để lấy object chứa số đo (`payload`) hoặc lệnh (`command`/`payload`).
        // Kiểm tra nội dung `body` bắt buộc phải là một JSON object (`{...}`), không chấp nhận `null`, mảng hay kiểu nguyên thủy:
        if (!body.isObject()) {
            return null; // Từ chối bản ghi vì không có cấu trúc JSON object để chuyển thành `Map<String, Object>` lưu cột JSONB.
        }
        Instant recordInstant = bootStartedAt.plusMillis(offsetMs); // Nội suy thời điểm thực tế xảy ra sự kiện lúc offline bằng công thức `bootStartedAt + offsetMs`.
        // Chặn dữ liệu có dấu thời gian bị lệch quá xa về tương lai (> 300 giây = 5 phút so với đồng hồ hiện tại của server, phòng trường hợp Gateway sai RTC nghiêm trọng):
        if (recordInstant.isAfter(Instant.now().plusSeconds(300))) {
            return null; // Từ chối bản ghi mang thời gian tương lai bất thường vượt quá dung sai 5 phút.
        }
        Timestamp createdAt = Timestamp.from(recordInstant); // Chuyển `Instant` UTC sang `java.sql.Timestamp` để gán cho cột `created_at` của Entity JPA.
        // Đóng gói đầy đủ 5 thông tin đã xác thực vào record `Entry` và trả về cho `processChunk(...)`:
        return new Entry(node.path("seq").asLong(), telemetry, deviceId, createdAt, node);
    }

    // Chuyển đổi một `Entry` loại telemetry sang Entity `TelemetryLog` sẵn sàng lưu xuống PostgreSQL:
    private TelemetryLog toTelemetry(Entry entry, UUID bootSessionId) {
        return TelemetryLog.builder() // Sử dụng Lombok Builder của `TelemetryLog` để khởi tạo Entity sạch sẽ, rõ từng trường.
                .deviceId(entry.deviceId()) // Gán `UUID` của thiết bị phát sinh số đo cảm biến.
                .payload(objectMapper.convertValue(entry.node().path("payload"), MAP_TYPE)) // Chuyển nút JSON `payload` (nhiệt độ, độ ẩm, công suất...) thành `Map<String, Object>` lưu vào cột JSONB `payload`.
                .isSyncedFromOffline(true) // Đánh dấu cờ `isSyncedFromOffline = true` để phân biệt dữ liệu đồng bộ bù từ LittleFS với dữ liệu realtime qua MQTT.
                .bootSessionId(bootSessionId) // Lưu khóa phiên boot phục vụ ràng buộc chống trùng lặp `(boot_session_id, seq)` ở DB và truy vấn dedupe.
                .seq(entry.seq()) // Lưu số thứ tự tuần tự trong phiên boot để đảm bảo tính idempotent khi Gateway gửi lại chunk.
                .createdAt(entry.createdAt()) // Gán thời điểm nội suy lúc sự kiện thực tế xảy ra ở Gateway, không dùng thời điểm server nhận gói sync.
                .build(); // Hoàn tất dựng Entity `TelemetryLog`.
    }

    // Chuyển đổi một `Entry` loại action sang Entity `ActionLog` sẵn sàng lưu xuống PostgreSQL:
    private ActionLog toAction(Entry entry, UUID bootSessionId) {
        JsonNode node = entry.node(); // Lấy cây JSON gốc của bản ghi để trích xuất thêm thông tin tác nhân kích hoạt và loại hành động.
        // Đọc trường `triggeredBy` (camelCase) hoặc `triggered_by` (snake_case) cho biết ai/cái gì đã kích hoạt lệnh điều khiển lúc mất mạng:
        String trigBy = node.has("triggeredBy")
                ? node.path("triggeredBy").asText(null) // Nhánh đọc chuỗi `triggeredBy` dạng camelCase.
                : node.path("triggered_by").asText(null); // Nhánh đọc chuỗi `triggered_by` dạng snake_case từ firmware.
        return ActionLog.builder() // Sử dụng Lombok Builder của `ActionLog` để khởi tạo Entity đầy đủ thông tin kiểm toán.
                .deviceId(entry.deviceId()) // Gán `UUID` của thiết bị chấp hành đã nhận lệnh điều khiển.
                .triggeredBy(parseTriggeredBy(trigBy)) // Gọi `parseTriggeredBy(trigBy)` để tách UUID nếu chuỗi có dạng `"RULE:{uuid}"` hoặc `"{uuid}"`; các chuỗi chữ như `"MANUAL"` hay `"LAN"` trả `null`.
                .actionType(actionTypeOf(node)) // Gọi `actionTypeOf(node)` để ưu tiên `actionType` từ firmware; nếu thiếu thì suy ra `"AUTOMATED"` (nếu `"RULE:*"`) hoặc `"MANUAL"`.
                .commandPayload(objectMapper.convertValue(bodyOf(node, false), MAP_TYPE)) // Trích object lệnh từ `command` (hoặc fallback `payload` của E03) rồi chuyển sang `Map<String, Object>` lưu vào cột JSONB `command_payload`.
                .isSyncedFromOffline(true) // Đánh dấu hành động này được đồng bộ từ hàng đợi offline sau khi nối lại mạng.
                .bootSessionId(bootSessionId) // Lưu `bootSessionId` làm một nửa của khóa chống trùng lặp `(boot_session_id, seq)`.
                .seq(entry.seq()) // Lưu số thứ tự `seq` làm nửa còn lại của khóa chống trùng lặp trong bảng `action_logs`.
                .createdAt(entry.createdAt()) // Lưu mốc thời gian nội suy khi lệnh thực tế được thực thi trên thiết bị lúc offline.
                .build(); // Hoàn tất dựng Entity `ActionLog`.
    }

    // Truy vấn một lần duy nhất tập các `seq` đã tồn tại trong DB cho `bootSessionId` để lọc trùng lặp trong O(1):
    private Set<Long> existingSeqs(UUID bootSessionId, List<Entry> entries, boolean telemetry) {
        // Lọc từ danh sách `entries` chỉ những phần tử khớp loại (`telemetry` hoặc `action`) và gom tập `seq` duy nhất cần kiểm tra:
        Set<Long> seqs = entries.stream()
                .filter(e -> e.telemetry() == telemetry) // Chỉ giữ lại các bản ghi cùng loại (`true` cho bảng `telemetry_logs`, `false` cho bảng `action_logs`).
                .map(Entry::seq) // Trích xuất trường `seq` (`long`) từ mỗi `Entry`.
                .collect(Collectors.toSet()); // Thu vào `Set<Long>` để làm tham số `IN (:seqs)` cho câu truy vấn DB.
        // Nếu chunk hiện tại không có bản ghi nào thuộc loại đang xét thì trả ngay `HashSet` rỗng, tiết kiệm 1 round-trip xuống PostgreSQL:
        if (seqs.isEmpty()) {
            return new HashSet<>(); // Phải trả `HashSet` có thể thay đổi (mutable) chứ không dùng `Set.of()` vì vòng lặp Bước 3 sẽ gọi `known.add(entry.seq())`.
        }
        // Tùy theo cờ `telemetry`, gọi đúng repository (`TelemetryLogRepository` hoặc `ActionLogRepository`) để lấy danh sách `seq` đã có trong DB:
        List<Long> existing = telemetry
                ? telemetryLogRepository.findExistingSeqs(bootSessionId, seqs) // Truy vấn các `seq` đã tồn tại trong bảng `telemetry_logs` của phiên `bootSessionId`.
                : actionLogRepository.findExistingSeqs(bootSessionId, seqs); // Truy vấn các `seq` đã tồn tại trong bảng `action_logs` của phiên `bootSessionId`.
        return new HashSet<>(existing); // Đưa kết quả `List<Long>` vào `HashSet` để thao tác `known.add(seq)` ở Bước 3 đạt O(1) thay vì tìm tuyến tính O(N).
    }
```

---

## 4. Đồng bộ Device Shadow từ log offline (`updateDeviceShadowsFromSyncedLogs`)

Sau khi các bản ghi cảm biến và điều khiển offline được chèn vào DB, cột JSONB `state` (Device Shadow) trên bảng `devices` có thể vẫn đang giữ trạng thái cũ từ trước khi mất mạng. Hàm `updateDeviceShadowsFromSyncedLogs` tìm bản ghi mới nhất (theo `createdAt`, hòa thì so `seq`) của từng thiết bị trong lô vừa đồng bộ: `TelemetryLog` chỉ cập nhật `reported` và `last_reported_at`, còn `ActionLog` cập nhật đồng thời cả `reported` lẫn `desired` (cùng `last_reported_at`, `last_desired_at`) để phản ánh đúng thao tác cục bộ đã diễn ra qua Edge Rule hoặc Rescue Portal LAN.

```java
    // ========================================================================
    // HÀM ĐỒNG BỘ DEVICE SHADOW (`updateDeviceShadowsFromSyncedLogs`)
    // Móc nối: Gọi ngay sau `saveAll` của `telemetryToSave` và `actionsToSave` trong cùng `@Transactional` của `processChunk`, giúp UI/Cloud thấy ngay trạng thái mới nhất của thiết bị sau khi Gateway online trở lại.
    // ========================================================================
    @SuppressWarnings("unchecked") // Tắt cảnh báo unchecked cast khi ép kiểu giá trị `"reported"` và `"desired"` từ `Map<String, Object>` (cấu trúc JSONB `state` lồng nhau của `Device`).
    private void updateDeviceShadowsFromSyncedLogs( // Khai báo helper nội bộ nhận bản đồ `devices` đã tải sẵn cùng hai lô `TelemetryLog` và `ActionLog` vừa được lưu thành công.
            Map<UUID, Device> devices, List<TelemetryLog> telemetryLogs, List<ActionLog> actionLogs) { // Tham số gồm `devices` (tránh query lại DB), `telemetryLogs` (cập nhật `reported`) và `actionLogs` (cập nhật cả `reported` lẫn `desired`).
        // 1. Tìm bản ghi `TelemetryLog` mới nhất cho mỗi `deviceId` trong lô vừa lưu bằng `Map.merge(...)`:
        Map<UUID, TelemetryLog> latestTelemetryByDevice = new java.util.HashMap<>();
        // Duyệt toàn bộ danh sách `telemetryLogs` vừa được chấp nhận lưu mới:
        for (TelemetryLog t : telemetryLogs) {
            // Với mỗi thiết bị, nếu chưa có thì đặt `t`, nếu đã có `oldVal` thì gọi `isNewer(...)` để giữ lại bản ghi xảy ra sau cùng:
            latestTelemetryByDevice.merge(
                    t.getDeviceId(), // Khóa nhóm theo `UUID` của thiết bị.
                    t, // Bản ghi `TelemetryLog` ứng viên mới.
                    (oldVal, newVal) -> // Hàm hợp nhất khi gặp 2 bản ghi cùng thuộc 1 thiết bị trong cùng chunk:
                            isNewer(newVal.getCreatedAt(), newVal.getSeq(), oldVal.getCreatedAt(), oldVal.getSeq()) // So sánh ưu tiên `createdAt`, nếu bằng nhau thì so tiếp `seq`.
                                    ? newVal // Chọn `newVal` nếu nó mới hơn hoặc có `seq` lớn hơn/bằng `oldVal`.
                                    : oldVal); // Giữ nguyên `oldVal` nếu `oldVal` xảy ra sau `newVal`.
        }

        // 2. Tương tự, tìm bản ghi `ActionLog` mới nhất cho mỗi `deviceId` trong lô vừa lưu:
        Map<UUID, ActionLog> latestActionByDevice = new java.util.HashMap<>();
        // Duyệt toàn bộ danh sách `actionLogs` vừa được chấp nhận lưu mới:
        for (ActionLog a : actionLogs) {
            // Hợp nhất theo `deviceId`, chỉ giữ lại lệnh điều khiển mới nhất theo thứ tự `(createdAt, seq)`:
            latestActionByDevice.merge(
                    a.getDeviceId(), // Khóa nhóm theo `UUID` của thiết bị chấp hành.
                    a, // Bản ghi `ActionLog` ứng viên mới.
                    (oldVal, newVal) -> // Hàm hợp nhất chọn `ActionLog` mới nhất cho mỗi thiết bị:
                            isNewer(newVal.getCreatedAt(), newVal.getSeq(), oldVal.getCreatedAt(), oldVal.getSeq()) // So sánh mốc thời gian `createdAt` trước rồi mới tới `seq`.
                                    ? newVal // Chọn `newVal` nếu nó mới hơn (hoặc có `seq` lớn hơn/bằng `oldVal` khi cùng mili-giây).
                                    : oldVal); // Giữ nguyên `oldVal` nếu `oldVal` xảy ra sau `newVal` theo thứ tự `(createdAt, seq)`.
        }

        List<Device> modifiedDevices = new ArrayList<>(); // Danh sách các Entity `Device` thực sự bị thay đổi Shadow để gọi `deviceRepository.saveAll(...)` một lần ở cuối hàm.
        Set<UUID> touchedIds = new HashSet<>(); // Tập hợp các `deviceId` có ít nhất một bản ghi telemetry hoặc action mới trong chunk này.
        touchedIds.addAll(latestTelemetryByDevice.keySet()); // Đưa toàn bộ thiết bị có số đo cảm biến mới vào tập cần cập nhật Shadow.
        touchedIds.addAll(latestActionByDevice.keySet()); // Đưa toàn bộ thiết bị có thao tác điều khiển mới vào tập cần cập nhật Shadow.

        // Duyệt qua từng `deviceId` bị ảnh hưởng để hợp nhất trạng thái mới vào cây JSONB `state`:
        for (UUID devId : touchedIds) {
            Device dev = devices.get(devId); // Lấy Entity `Device` đã tải sẵn từ bản đồ `devices` (tránh truy vấn lại DB).
            // Kiểm tra phòng thủ trường hợp `dev` bị `null` (dù theo logic Bước 3 thì mọi `devId` trong `telemetryLogs`/`actionLogs` đều có trong `devices`):
            if (dev == null) {
                continue; // Bỏ qua an toàn nếu không tìm thấy Entity `Device`.
            }
            // Tạo bản sao nông (shallow copy) của `state`, `reported`, `desired` thành `HashMap` mới để Hibernate/JPA phát hiện thay đổi tham chiếu JSONB (dirty checking) và ghi xuống cột `state`:
            Map<String, Object> state =
                    dev.getState() != null ? new java.util.HashMap<>(dev.getState()) : new java.util.HashMap<>();
            // Lấy nhánh `reported` hiện có (nếu đúng kiểu `Map` thì copy sang `HashMap` mới, ngược lại tạo `HashMap` rỗng):
            Map<String, Object> reported = state.get("reported") instanceof Map
                    ? new java.util.HashMap<>((Map<String, Object>) state.get("reported")) // Sao chép các khóa trạng thái thực tế hiện tại để không làm mất thuộc tính khác của thiết bị.
                    : new java.util.HashMap<>(); // Khởi tạo nhánh `reported` rỗng nếu thiết bị chưa từng báo cáo trạng thái trước đó.
            // Lấy nhánh `desired` hiện có (nếu đúng kiểu `Map` thì copy sang `HashMap` mới, ngược lại tạo `HashMap` rỗng):
            Map<String, Object> desired = state.get("desired") instanceof Map
                    ? new java.util.HashMap<>((Map<String, Object>) state.get("desired")) // Sao chép các khóa trạng thái mong muốn hiện tại trên Cloud.
                    : new java.util.HashMap<>(); // Khởi tạo nhánh `desired` rỗng nếu chưa có.

            // Nếu thiết bị có `TelemetryLog` đồng bộ mới nhất: gộp các trường số đo vào `reported` và cập nhật dấu thời gian `last_reported_at`:
            TelemetryLog latestTele = latestTelemetryByDevice.get(devId);
            if (latestTele != null && latestTele.getPayload() != null) {
                reported.putAll(latestTele.getPayload()); // Ghi đè/bổ sung các khóa cảm biến mới nhất (VD `temperature`, `humidity`, `power_w`) vào `state.reported`.
                // Chỉ cập nhật `last_reported_at` nếu bản ghi telemetry có mốc thời gian `createdAt` hợp lệ:
                if (latestTele.getCreatedAt() != null) {
                    state.put(
                            "last_reported_at", // Tên khóa chuẩn trong cấu trúc JSONB `state` lưu thời điểm thiết bị báo cáo trạng thái gần nhất.
                            latestTele.getCreatedAt().toInstant().toString()); // Chuyển `Timestamp` sang chuỗi ISO-8601 UTC chuẩn để Frontend hiển thị đồng nhất.
                }
            }

            // Nếu thiết bị có `ActionLog` đồng bộ mới nhất (do Edge Rule hoặc Rescue Portal LAN thực hiện lúc mất mạng):
            // Cần đồng bộ cả `reported` lẫn `desired` để trạng thái mong muốn trên Cloud khớp với trạng thái thiết bị thực tế vừa đổi ở biên, tránh Cloud đẩy lại lệnh cũ khi có mạng:
            ActionLog latestAct = latestActionByDevice.get(devId);
            if (latestAct != null && latestAct.getCommandPayload() != null) {
                reported.putAll(latestAct.getCommandPayload()); // Cập nhật phần trạng thái thực tế `reported` (VD `{"power": "ON"}`).
                desired.putAll(latestAct.getCommandPayload()); // Cập nhật phần trạng thái mong muốn `desired` đồng nhất với thao tác offline gần nhất.
                // Nếu `ActionLog` có `createdAt` hợp lệ thì cập nhật cả hai mốc `last_reported_at` và `last_desired_at` theo chuẩn ISO-8601 UTC:
                if (latestAct.getCreatedAt() != null) {
                    String iso = latestAct.getCreatedAt().toInstant().toString(); // Chuỗi thời gian ISO-8601 UTC dùng chung cho cả hai mốc thời gian của Shadow.
                    state.put("last_reported_at", iso); // Ghi nhận thời điểm báo cáo trạng thái mới nhất của thiết bị.
                    state.put("last_desired_at", iso); // Ghi nhận thời điểm cập nhật trạng thái mong muốn mới nhất trên Cloud Shadow.
                }
            }

            state.put("reported", reported); // Gắn lại nhánh `reported` đã cập nhật vào map `state` gốc.
            state.put("desired", desired); // Gắn lại nhánh `desired` đã cập nhật vào map `state` gốc.
            dev.setState(state); // Gán map `state` mới (tham chiếu mới) vào Entity `Device` để Hibernate đánh dấu dirty và sinh câu `UPDATE devices SET state = ...`.
            modifiedDevices.add(dev); // Thêm thiết bị vào danh sách chờ lưu lô.
        }

        // Chỉ gọi `deviceRepository.saveAll` khi có ít nhất một thiết bị thay đổi Shadow nhằm tránh thao tác không cần thiết:
        if (!modifiedDevices.isEmpty()) {
            deviceRepository.saveAll(modifiedDevices); // Lưu hàng loạt toàn bộ thiết bị đã cập nhật Shadow xuống PostgreSQL trong cùng transaction.
        }
    }
```

---

## 5. Các hàm Helper thuần (`isNewer`, `bodyOf`, `actionTypeOf`, `parseTriggeredBy`, `rejected`, `parse*`)

Các hàm `private`/`static` ở phần cuối file đảm nhiệm các tác vụ thuần túy và phòng thủ lỗi: so sánh thứ tự hai bản ghi (`createdAt` rồi đến `seq`), trích xuất phần thân `payload`/`command` tương thích ngược giữa firmware E03 và E04, suy luận `actionType` và tách `UUID` tác nhân từ `triggeredBy`, dựng DTO `REJECTED`, và phân tích an toàn JSON / `UUID` / `Instant` mà không ném ngoại lệ ra ngoài.

```java
    // ========================================================================
    // CỤM HÀM HELPER NỘI BỘ (SO SÁNH THỨ TỰ, CHUẨN HÓA PAYLOAD & PARSE AN TOÀN)
    // ========================================================================

    // So sánh hai bản ghi xem `new` có mới hơn `old` hay không: ưu tiên mốc thời gian `createdAt`, nếu bằng nhau (trùng mili-giây) thì dùng số thứ tự đơn điệu `seq` làm tie-breaker:
    private static boolean isNewer(Timestamp newTs, Long newSeq, Timestamp oldTs, Long oldSeq) {
        // Chỉ so sánh hai mốc thời gian khi cả `newTs` và `oldTs` đều khác `null`:
        if (newTs != null && oldTs != null) {
            int cmp = newTs.compareTo(oldTs); // So sánh thời gian chuẩn `Timestamp`: `> 0` nghĩa là `newTs` muộn hơn `oldTs`, `< 0` là sớm hơn.
            // Nếu hai mốc thời gian khác nhau thì kết luận ngay mà không cần xét tới `seq`:
            if (cmp != 0) {
                return cmp > 0; // Trả về `true` nếu `newTs` mới hơn `oldTs`, ngược lại `false`.
            }
        }
        long nSeq = newSeq != null ? newSeq : 0L; // Quy ước `0L` nếu `newSeq` bị `null` để tránh `NullPointerException` khi unboxing `Long`.
        long oSeq = oldSeq != null ? oldSeq : 0L; // Quy ước `0L` nếu `oldSeq` bị `null` khi so sánh thứ tự tie-breaker.
        return nSeq >= oSeq; // Khi cùng thời điểm (hoặc thiếu timestamp), bản ghi có `seq >= oSeq` được coi là mới hơn.
    }

    /** Telemetry: {@code payload}. Action: {@code command}, nhận thêm {@code payload} (dòng thô của queue E03). */
    // Helper lấy phần thân dữ liệu JSON của bản ghi, hỗ trợ tương thích ngược cho `action` dùng khóa `command` (E04) lẫn khóa `payload` (hàng đợi E03 cũ):
    private static JsonNode bodyOf(JsonNode node, boolean telemetry) {
        // Nếu bản ghi là `telemetry` thì luôn đọc nút `payload` chứa các thông số cảm biến:
        if (telemetry) {
            return node.path("payload"); // Trả về nút `payload` (hoặc `MissingNode` nếu không tồn tại, giúp kiểm tra `.isObject()` an toàn).
        }
        // Nếu bản ghi là `action`: ưu tiên đọc nút `command` nếu nó là JSON object, ngược lại fallback sang nút `payload`:
        return node.path("command").isObject() ? node.path("command") : node.path("payload");
    }

    /** Ưu tiên {@code actionType}/{@code action_type} Controller gửi; thiếu thì RULE:* = AUTOMATED, còn lại MANUAL. */
    // Suy luận giá trị `actionType` lưu xuống bảng `action_logs` dựa trên dữ liệu firmware gửi lên:
    private static String actionTypeOf(JsonNode node) {
        // Thử đọc trường `actionType` (camelCase) hoặc `action_type` (snake_case) do Gateway gửi tường minh:
        String explicit = node.has("actionType")
                ? node.path("actionType").asText(null) // Nhánh đọc `actionType` kiểu camelCase.
                : node.path("action_type").asText(null); // Nhánh đọc `action_type` kiểu snake_case.
        // Nếu firmware đã gửi chuỗi `actionType` có nội dung thực sự (khác `null` và không toàn khoảng trắng) thì dùng luôn giá trị đó:
        if (explicit != null && !explicit.isBlank()) {
            return explicit; // Giữ nguyên loại hành động tường minh do Gateway cung cấp (VD `"MANUAL"`, `"AUTOMATED"`, `"RESCUE"`).
        }
        // Khi thiếu `actionType`, đọc tiếp trường `triggeredBy` / `triggered_by` để tự suy luận nguồn kích hoạt:
        String triggeredBy = node.has("triggeredBy")
                ? node.path("triggeredBy").asText("") // Nhánh đọc `triggeredBy` kiểu camelCase (mặc định `""` nếu thiếu).
                : node.path("triggered_by").asText(""); // Nhánh đọc `triggered_by` kiểu snake_case (mặc định `""` nếu thiếu).
        // Nếu `triggeredBy` bắt đầu bằng `"RULE:"` thì đây là lệnh tự động từ Edge Rule (`"AUTOMATED"`), còn lại mặc định là `"MANUAL"`:
        return triggeredBy.startsWith(RULE_PREFIX) ? DEFAULT_ACTION_TYPE : "MANUAL";
    }

    /** "RULE:{uuid}" hoặc "{uuid}" (user) → UUID; các giá trị khác (LAN, MANUAL...) → null. */
    // Helper mức package-private (để Unit Test gọi trực tiếp) tách `UUID` của Rule hoặc User từ chuỗi `triggeredBy`:
    static UUID parseTriggeredBy(String raw) {
        // Nếu chuỗi đầu vào `null` hoặc chỉ chứa khoảng trắng thì không có UUID tác nhân -> trả về `null`:
        if (raw == null || raw.isBlank()) {
            return null; // Cột `triggered_by` trong DB cho phép `null` đối với các thao tác hệ thống/nội bộ không gắn user/rule.
        }
        // Nếu chuỗi có tiền tố `"RULE:"` thì cắt bỏ 5 ký tự `"RULE:"` để lấy phần `{uuid}` phía sau; ngược lại giữ nguyên `raw` (trường hợp `{uuid}` của user):
        String value = raw.startsWith(RULE_PREFIX) ? raw.substring(RULE_PREFIX.length()) : raw;
        return parseUuid(value); // Thử parse phần chuỗi còn lại thành `UUID`; các giá trị chữ như `"LAN"` hay `"MANUAL"` sẽ trả về `null` an toàn.
    }

    // Hàm tạo nhanh đối tượng `SyncResult` cho trường hợp từ chối toàn bộ chunk (`REJECTED`) kèm lý do cụ thể:
    private SyncResult rejected(UUID bootSessionId, int chunkSeq, String reason) {
        return SyncResult.builder() // Khởi tạo Builder của `SyncResult` cho phản hồi lỗi cấp chunk.
                .bootSessionId(bootSessionId) // Giữ nguyên `bootSessionId` của chunk bị từ chối để Gateway đối khớp.
                .chunkSeq(chunkSeq) // Giữ nguyên `chunkSeq` của chunk bị từ chối để Gateway xác định đúng gói bị từ chối.
                .status(SyncResult.REJECTED) // Đặt trạng thái là `"REJECTED"` thay vì `"ACCEPTED"`.
                .reason(reason) // Gắn mã lý do chuẩn hóa (VD `"CHUNK_TOO_LARGE"`, `"BOOT_STARTED_AT_INVALID"`) cho Gateway ghi log và xử lý hàng đợi.
                .build(); // Trả về DTO `SyncResult` hoàn chỉnh.
    }

    // Parse chuỗi JSON payload thô thành `JsonNode` một cách an toàn: trả về `null` nếu rỗng hoặc lỗi cú pháp thay vì để ngoại lệ Jackson làm gián đoạn luồng MQTT:
    private JsonNode parse(String payload) {
        // Bỏ qua ngay nếu chuỗi payload là `null` hoặc rỗng/chỉ gồm khoảng trắng:
        if (payload == null || payload.isBlank()) {
            return null; // Trả `null` để `processChunk` bỏ qua thông điệp rỗng và không phát ACK.
        }
        try { // Mở khối `try` để bắt ngoại lệ parse JSON từ Jackson nhằm bảo vệ luồng lắng nghe MQTT không bị văng lỗi ra ngoài.
            return objectMapper.readTree(payload); // Dùng Jackson `ObjectMapper` dựng cây JSON từ chuỗi `payload`.
        } catch (Exception e) { // Bắt mọi `JsonProcessingException` / `Exception` phát sinh khi ESP32 hoặc broker gửi payload JSON không hợp lệ.
            log.warn("Invalid JSON on sync channel: {}", e.getMessage()); // Ghi cảnh báo kèm chi tiết lỗi parse JSON để phát hiện gói tin hỏng từ broker/thiết bị.
            return null; // Trả về `null` để `processChunk` coi như thông điệp không hợp lệ và kết thúc êm đẹp.
        }
    }

    // Parse chuỗi sang `UUID` một cách an toàn (tự động cắt khoảng trắng thừa hai đầu và nuốt `IllegalArgumentException`):
    private static UUID parseUuid(String value) {
        // Trả về `null` ngay nếu chuỗi đầu vào bị `null` để tránh `NullPointerException` khi gọi `.trim()`:
        if (value == null) {
            return null; // Không có giá trị để chuyển sang `UUID`.
        }
        try { // Mở khối `try` để parse chuỗi sau khi `.trim()` sang chuẩn `UUID` 128-bit của Java.
            return UUID.fromString(value.trim()); // Cắt khoảng trắng hai đầu bằng `.trim()` rồi chuyển thành `UUID` chuẩn 128-bit.
        } catch (IllegalArgumentException e) { // Bắt lỗi `IllegalArgumentException` khi chuỗi không đúng định dạng 36 ký tự UUID (VD `"LAN"`, `"MANUAL"`).
            return null; // Nếu chuỗi không đúng định dạng UUID (VD `"LAN"`, `"MANUAL"`, hoặc chuỗi hỏng) thì trả `null` an toàn.
        }
    }

    // Parse chuỗi thời gian chuẩn ISO-8601 UTC sang `Instant` một cách an toàn:
    private static Instant parseInstant(String value) {
        // Kiểm tra `null` trước khi truyền vào `Instant.parse(...)` vì `Instant.parse(null)` sẽ ném `NullPointerException`:
        if (value == null) {
            return null; // Thiếu chuỗi thời gian -> trả `null` để caller trả `BOOT_STARTED_AT_INVALID`.
        }
        try { // Mở khối `try` để phân tích chuỗi ngày giờ ISO-8601 UTC bằng `Instant.parse(...)`.
            return Instant.parse(value); // Phân tích chuỗi thời gian chuẩn ISO-8601 UTC (VD `"2026-12-08T10:15:30.000Z"`) thành `Instant`.
        } catch (DateTimeParseException e) { // Bắt riêng `DateTimeParseException` khi Gateway gửi mốc `bootStartedAtEstimate` sai chuẩn ISO-8601.
            return null; // Nếu chuỗi sai định dạng ISO-8601 thì trả `null` để `processChunk` trả về `REJECTED` thay vì văng lỗi 500/rollback.
        }
    }
}
```
