# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `TelegramServiceImpl.java`

`TelegramServiceImpl` phụ trách toàn bộ vòng đời tích hợp Telegram Bot của hệ thống: **tạo mã liên kết một lần** (`createLink`), **kiểm tra/hủy liên kết** (`status`, `unlink`), **worker polling `getUpdates`** để ghép tài khoản web với `chat_id` riêng tư (`pollLinks`, `bindFrom`, `confirmLink`), và **worker giao tin** đọc hàng đợi `telegram_deliveries` để gọi `sendMessage` kèm cơ chế lease, exponential backoff (`Math.min(900, 15L << attempt)`) và xử lý lỗi Bot API (`deliver`, `send`, `message`, `call`).

## 1. Package, Imports, Khai báo lớp & Hai Constructor

```java
// Khai báo package `modules.notification.service.impl` chứa phần cài đặt service tích hợp Telegram Bot API, tách khỏi interface `TelegramService` để `NotificationController` và unit test làm việc qua abstraction.
package com.iot.platform.modules.notification.service.impl;

// ============================================================================
// CỤM IMPORT 1: Java HTTP Client chuẩn JDK, Thời gian & Cấu trúc dữ liệu
// Móc nối: Dùng `java.net.http.HttpClient` gọi trực tiếp REST API `api.telegram.org` qua HTTPS mà không phụ thuộc thư viện bot bên thứ ba, giúp kiểm soát timeout và ẩn token khỏi log.
// ============================================================================
import java.net.URI; // Nhập `URI` để dựng địa chỉ endpoint Bot API chuẩn dạng `https://api.telegram.org/bot<token>/<method>` cho các lời gọi `getUpdates` và `sendMessage`.
import java.net.http.HttpClient; // Nhập `HttpClient` chuẩn Java 11+ giúp tái sử dụng connection pool TLS giữa các chu kỳ polling/giao tin và hỗ trợ inject mock trong unit test.
import java.net.http.HttpRequest; // Nhập `HttpRequest` để đóng gói yêu cầu HTTP POST mang header `application/json`, thân JSON và giới hạn thời gian đọc phản hồi 6 giây.
import java.net.http.HttpResponse; // Nhập `HttpResponse` để nhận lại cả HTTP status code lẫn chuỗi JSON body trả về từ máy chủ Telegram Bot API.
import java.time.Duration; // Nhập `Duration` để cấu hình thời hạn mã liên kết (10 phút), timeout kết nối TCP/TLS (4 giây) và timeout hoàn tất HTTP request (6 giây).
import java.time.Instant; // Nhập `Instant` biểu diễn mốc thời gian UTC cho `expiresAt` (hạn link `/start`) cũng như `occurredAt` và `receivedAt` khi định dạng tin nhắn.
import java.time.ZoneId; // Nhập `ZoneId` để gắn múi giờ `Asia/Ho_Chi_Minh` (UTC+7) vào bộ định dạng `DateTimeFormatter`, hiển thị đúng giờ Việt Nam cho người dùng.
import java.time.format.DateTimeFormatter; // Nhập `DateTimeFormatter` để định dạng mốc `Instant` thành chuỗi `"HH:mm:ss dd/MM/yyyy"` thân thiện trong nội dung tin nhắn Telegram.
import java.util.List; // Nhập `List` để truyền mảng `allowed_updates: ["message"]` khi gọi `getUpdates` và nhận lô công việc `List<LeasedDelivery>` từ repository.
import java.util.Map; // Nhập `Map` để tạo payload JSON gọn nhẹ (`Map.of(...)`) cho body của các lệnh Bot API `getUpdates` và `sendMessage`.
import java.util.UUID; // Nhập `UUID` để sinh mã cầu nối `nonce` (`link_token`) dùng một lần và `binding_id` riêng cho mỗi phiên liên kết nhằm cô lập tin nhắn sau khi unlink.

// ============================================================================
// CỤM IMPORT 2: Spring Core, Exception dữ liệu, Bộ lập lịch `@Scheduled` & Transaction
// Móc nối: `@Scheduled` vận hành 2 worker nền độc lập (`pollLinks` 3s và `deliver` 2s); `DataIntegrityViolationException` bắt xung đột `UNIQUE(chat_id)` ở mức DB.
// ============================================================================
import org.springframework.beans.factory.annotation.Autowired; // Nhập `@Autowired` để chỉ định rõ Spring chọn constructor công khai (nhận `@Value`) thay vì constructor package-private dành riêng cho unit test.
import org.springframework.beans.factory.annotation.Value; // Nhập `@Value` để đọc cấu hình `notifications.telegram.token`, `notifications.telegram.bot` và `notifications.web-url` với giá trị mặc định rỗng.
import org.springframework.dao.DataIntegrityViolationException; // Nhập `DataIntegrityViolationException` để bắt lỗi vi phạm ràng buộc `UNIQUE(chat_id)` nếu một tài khoản Telegram gửi `/start` ghép vào tài khoản web thứ hai.
import org.springframework.scheduling.annotation.EnableScheduling; // Nhập `@EnableScheduling` để kích hoạt bộ lập lịch nền của Spring cho các phương thức gắn `@Scheduled` trong ứng dụng.
import org.springframework.scheduling.annotation.Scheduled; // Nhập `@Scheduled` để cấu hình chu kỳ nghỉ cố định (`fixedDelayString`) cho worker `pollLinks()` (mặc định 3000ms) và `deliver()` (mặc định 2000ms).
import org.springframework.stereotype.Service; // Nhập `@Service` để đăng ký `TelegramServiceImpl` thành Spring Bean tầng nghiệp vụ phục vụ inject vào `NotificationController`.
import org.springframework.transaction.annotation.Transactional; // Nhập `@Transactional` để kiểm soát ranh giới giao dịch CSDL cho `status` (chỉ đọc), `createLink` (upsert) và `unlink` (xóa liên kết).

// ============================================================================
// CỤM IMPORT 3: Jackson JSON, Ngoại lệ chuẩn & Repository/DTO nội bộ module `notification`
// Móc nối: Jackson parse JSON phản hồi của Telegram (`ok`, `result`, `error_code`, `retry_after`); hai repository đồng bộ trạng thái giữa `telegram_links` và `telegram_deliveries`.
// ============================================================================
import com.fasterxml.jackson.databind.JsonNode; // Nhập `JsonNode` để duyệt an toàn cấu trúc JSON lồng nhau của Telegram (`update_id`, `message.chat.type`, `error_code`, `parameters.retry_after`) mà không sợ NullPointerException.
import com.fasterxml.jackson.databind.ObjectMapper; // Nhập `ObjectMapper` của Jackson để serialize `Map` thành JSON body gửi đi và parse chuỗi phản hồi từ Telegram thành `JsonNode`.
import com.iot.platform.common.exception.AppException; // Nhập ngoại lệ nghiệp vụ chuẩn hóa `AppException` để `GlobalExceptionHandler` trả lỗi JSON đúng quy ước REST của hệ thống.
import com.iot.platform.common.exception.ErrorCode; // Nhập `ErrorCode` để dùng `TELEGRAM_UNAVAILABLE` (400 khi chưa cấu hình bot) và `TELEGRAM_ALREADY_LINKED` (409 khi tài khoản đã liên kết).
import com.iot.platform.modules.notification.dto.TelegramLinkResponse; // Nhập DTO `TelegramLinkResponse` chứa deep-link `https://t.me/<bot>?start=<nonce>` và thời điểm hết hạn `expiresAt` trả cho Frontend.
import com.iot.platform.modules.notification.dto.TelegramStatusResponse; // Nhập DTO `TelegramStatusResponse` mang 2 cờ độc lập: `available` (cấu hình server) và `linked` (trạng thái liên kết của người dùng).
import com.iot.platform.modules.notification.repository.TelegramDeliveryRepository; // Nhập `TelegramDeliveryRepository` để dọn job mồ côi (`cancelOrphaned`), giữ việc (`leaseNextDeliveries`) và chốt kết quả (`completeDelivery`).
import com.iot.platform.modules.notification.repository.TelegramDeliveryRepository.LeasedDelivery; // Nhập projection interface `LeasedDelivery` chứa sẵn đủ thông tin thông báo + `chatId` để dựng tin nhắn mà không cần query thêm.
import com.iot.platform.modules.notification.repository.TelegramLinkRepository; // Nhập `TelegramLinkRepository` để kiểm tra `chat_id`, upsert `link_token`, bind chat nguyên tử và xóa liên kết theo `userId`.
import com.iot.platform.modules.notification.service.TelegramService; // Nhập interface `TelegramService` định nghĩa các thao tác liên kết Telegram phục vụ cho `NotificationController`.

// ============================================================================
// CỤM IMPORT 4: Lombok Logging phục vụ ghi nhật ký chẩn đoán an toàn không lộ token bot
// ============================================================================
import lombok.extern.slf4j.Slf4j; // Nhập `@Slf4j` để sinh logger `log` cho `TelegramServiceImpl`, dùng ghi nhật ký mức `debug` (không in URL chứa token bí mật).

// ============================================================================
// KHAI BÁO LỚP `TelegramServiceImpl`, HẰNG SỐ & HAI CONSTRUCTOR
// ============================================================================
@Service // Đăng ký `TelegramServiceImpl` làm Spring Service Bean trong ApplicationContext để `NotificationController` sử dụng qua interface `TelegramService`.
@EnableScheduling // Kích hoạt Spring Scheduling để hai worker `@Scheduled` (`pollLinks` và `deliver`) tự động chạy nền ngay sau khi ứng dụng khởi động.
@Slf4j // Tự động sinh `private static final Logger log = LoggerFactory.getLogger(TelegramServiceImpl.class);` phục vụ ghi log chẩn đoán lỗi mạng/Bot API an toàn.
public class TelegramServiceImpl implements TelegramService { // Khai báo lớp `TelegramServiceImpl` thực thi hợp đồng `TelegramService` cho cả API web và 2 worker chạy nền.

    // Khai báo bộ định dạng thời gian chuẩn Việt Nam (`Asia/Ho_Chi_Minh`, UTC+7) dạng `"HH:mm:ss dd/MM/yyyy"` dùng chung khi ghép chuỗi thời gian trong `message(...)`.
    private static final DateTimeFormatter TIME =
            DateTimeFormatter.ofPattern("HH:mm:ss dd/MM/yyyy").withZone(ZoneId.of("Asia/Ho_Chi_Minh")); // Gắn cố định múi giờ `Asia/Ho_Chi_Minh` vào `DateTimeFormatter` để mọi máy chủ UTC vẫn hiển thị đúng giờ địa phương cho người dùng.

    private final TelegramLinkRepository links; // Kho dữ liệu thao tác với bảng `telegram_links` (lưu `user_id`, `chat_id`, `binding_id`, `link_token`, `link_expires_at`).
    private final TelegramDeliveryRepository deliveries; // Kho dữ liệu thao tác với hàng đợi `telegram_deliveries` (hủy job mồ côi, lease job đến hạn, cập nhật trạng thái/backoff).
    private final ObjectMapper mapper; // Bộ chuyển đổi JSON Jackson dùng để tuần tự hóa body gửi đi và phân tích phản hồi JSON từ Telegram Bot API.
    private final String token; // Mã bí mật Bot Token của BotFather (đọc từ `notifications.telegram.token`); giữ bí mật tuyệt đối, không bao giờ đưa vào message log hay exception.
    private final String bot; // Username công khai của bot (đọc từ `notifications.telegram.bot`, không gồm ký tự `@`) dùng để dựng deep-link `https://t.me/<bot>?start=<nonce>`.
    private final String webUrl; // Địa chỉ gốc của giao diện Web (`notifications.web-url`, đã cắt dấu `/` cuối) dùng để gắn liên kết mở thẳng trang chi tiết thông báo trên web.
    private final HttpClient http; // Đối tượng `HttpClient` tái sử dụng để gửi các yêu cầu POST tới `api.telegram.org` với timeout kết nối và đọc được kiểm soát chặt.
    // Biến trạng thái lưu `update_id + 1` cao nhất đã duyệt trong RAM: truyền làm `offset` cho lượt `getUpdates` kế tiếp để Telegram xác nhận đã nhận các update trước đó; nếu server restart về 0 thì DB vẫn chặn bind lại vì `link_token` đã bị xóa thành `NULL`.
    private long updateOffset;

    @Autowired // Chỉ định Spring Boot sử dụng constructor 6 tham số này khi khởi tạo Bean runtime, tiêm giá trị cấu hình từ `application.yml` / biến môi trường qua `@Value`.
    public TelegramServiceImpl( // Mở constructor công khai cho Spring IoC container: tự động tạo `HttpClient` mặc định rồi ủy quyền sang constructor package-private bên dưới.
            TelegramLinkRepository links, // Tiêm bean `TelegramLinkRepository` để quản lý liên kết tài khoản web ↔ Telegram chat.
            TelegramDeliveryRepository deliveries, // Tiêm bean `TelegramDeliveryRepository` để worker `deliver()` xử lý hàng đợi gửi tin nhắn.
            ObjectMapper mapper, // Tiêm bean `ObjectMapper` mặc định của Spring Boot để tái sử dụng cấu hình Jackson toàn ứng dụng.
            @Value("${notifications.telegram.token:}") String token, // Đọc `notifications.telegram.token`, mặc định là chuỗi rỗng `""` nếu chưa cấu hình để ứng dụng vẫn khởi động bình thường.
            @Value("${notifications.telegram.bot:}") String bot, // Đọc `notifications.telegram.bot` (username bot), mặc định chuỗi rỗng `""` nếu tính năng Telegram chưa bật.
            @Value("${notifications.web-url:}") String webUrl) { // Đọc `notifications.web-url` (URL trang web người dùng), mặc định `""` để bỏ qua gắn link chi tiết khi chạy local/test.
        // Ủy quyền sang constructor 7 tham số kèm `HttpClient` cấu hình `connectTimeout` 4 giây nhằm tránh treo luồng scheduler nếu mạng tới Telegram bị nghẽn ở bước bắt tay TCP/TLS.
        this(
                links, // Truyền tiếp repository liên kết Telegram xuống constructor nội bộ.
                deliveries, // Truyền tiếp repository hàng đợi giao tin xuống constructor nội bộ.
                mapper, // Truyền tiếp Jackson `ObjectMapper` xuống constructor nội bộ.
                token, // Truyền tiếp chuỗi cấu hình bot token để lưu vào trường `final`.
                bot, // Truyền tiếp chuỗi username bot để lưu vào trường `final`.
                webUrl, // Truyền tiếp chuỗi `webUrl` thô để constructor nội bộ chuẩn hóa bỏ dấu `/` ở cuối.
                HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(4)).build()); // Khởi tạo `HttpClient` chuẩn JDK với thời gian chờ thiết lập kết nối tối đa 4 giây.
    }

    // Constructor mức package-private cho phép các bài unit test trong cùng package truyền trực tiếp một `HttpClient` giả lập (mock/stub) mà không thực hiện gọi mạng thật tới Telegram.
    TelegramServiceImpl( // Khai báo constructor đầy đủ 7 tham số phục vụ cả luồng khởi tạo chính từ `@Autowired` lẫn unit test cô lập HTTP.
            TelegramLinkRepository links, // Tham số repository thao tác bảng `telegram_links`.
            TelegramDeliveryRepository deliveries, // Tham số repository thao tác bảng `telegram_deliveries`.
            ObjectMapper mapper, // Tham số Jackson `ObjectMapper` dùng đọc/ghi JSON.
            String token, // Tham số bot token giữ nguyên để hàm `available()` kiểm tra regex khi chạy.
            String bot, // Tham số username bot dùng dựng deep-link `t.me`.
            String webUrl, // Tham số URL gốc của frontend trước khi cắt dấu `/` thừa ở cuối.
            HttpClient http) { // Tham số `HttpClient` (thật khi chạy production hoặc mock khi chạy test).
        this.links = links; // Gán dependency `TelegramLinkRepository` vào trường bất biến `this.links`.
        this.deliveries = deliveries; // Gán dependency `TelegramDeliveryRepository` vào trường bất biến `this.deliveries`.
        this.mapper = mapper; // Gán dependency `ObjectMapper` vào trường bất biến `this.mapper`.
        this.token = token; // Gán bot token bí mật vào trường `this.token` để dựng URI gọi Bot API và kiểm định dạng trong `available()`.
        this.bot = bot; // Gán username bot (không gồm `@`) vào trường `this.bot` để tạo deep-link `https://t.me/<bot>?start=<nonce>`.
        // Chuẩn hóa `webUrl` bằng regex `"/+$"` để xóa sạch mọi dấu `/` thừa ở cuối (ví dụ `"https://iot.vn//"` -> `"https://iot.vn"`), tránh tạo URL hỏng `//notifications/{id}` khi nối đường dẫn.
        this.webUrl = webUrl.replaceFirst("/+$", "");
        this.http = http; // Gán `HttpClient` vào trường `this.http` để hàm `call(...)` sử dụng.
    }
```

## 2. API quản lý liên kết phía Web (`status`, `createLink`, `unlink`)

Ba phương thức này được gọi từ `NotificationController` khi người dùng mở trang Cài đặt thông báo: tách rõ trạng thái cấu hình server (`available`) với trạng thái tài khoản (`linked`), sinh mã dùng một lần hết hạn sau 10 phút, và xóa sạch liên kết theo `userId`.

```java
    // ========================================================================
    // CỤM HÀM QUẢN LÝ LIÊN KẾT PHÍA WEB (`status`, `createLink`, `unlink`)
    // Phục vụ trực tiếp `NotificationController` dựa trên `userId` lấy từ JWT của người dùng đang đăng nhập.
    // ========================================================================

    @Override // Đánh dấu ghi đè phương thức `status` từ interface `TelegramService`.
    @Transactional(readOnly = true) // Mở transaction chỉ đọc vì hàm chỉ kiểm tra sự tồn tại bản ghi đã liên kết của `userId` trong `telegram_links`.
    public TelegramStatusResponse status(UUID userId) { // Khai báo hàm trả về trạng thái tích hợp Telegram cho người dùng `userId`.
        // Truy vấn bảng `telegram_links` kiểm tra xem `userId` đã có dòng nào mà cột `chat_id IS NOT NULL` (tức đã hoàn tất ghép đôi qua `/start`) hay chưa.
        boolean linked = links.existsByUserIdAndChatIdIsNotNull(userId);
        // Trả về `TelegramStatusResponse` gồm 2 cờ độc lập: `available()` (server đã cấu hình đúng token + bot chưa) và `linked` (tài khoản hiện tại đã liên kết Telegram chưa).
        return new TelegramStatusResponse(available(), linked);
    }

    @Override // Đánh dấu ghi đè phương thức `createLink` từ interface `TelegramService`.
    @Transactional // Mở transaction đọc-ghi để sinh `nonce`, upsert dòng chờ vào `telegram_links` và kiểm tra trạng thái đã liên kết một cách nhất quán.
    public TelegramLinkResponse createLink(UUID userId) { // Khai báo hàm tạo deep-link liên kết Telegram một lần (hết hạn sau 10 phút) cho tài khoản `userId`.
        // Kiểm tra cấu hình bot phía server trước: nếu thiếu token/bot hoặc sai định dạng BotFather, từ chối ngay bằng lỗi HTTP 400 `TELEGRAM_UNAVAILABLE`.
        if (!available()) {
            // Ném `AppException(ErrorCode.TELEGRAM_UNAVAILABLE)` để Frontend hiển thị thông báo tính năng Telegram chưa được cấu hình trên máy chủ.
            throw new AppException(ErrorCode.TELEGRAM_UNAVAILABLE);
        }
        // Sinh mã ngẫu nhiên `nonce` (`UUID.randomUUID()`) làm `link_token` dùng một lần cho deep-link `/start <nonce>`, bảo đảm không thể đoán trước để chiếm liên kết.
        UUID nonce = UUID.randomUUID();
        // Thiết lập thời điểm hết hạn `expiresAt` đúng 10 phút tính từ hiện tại (`Instant.now()`); quá hạn này worker `bindChat` sẽ từ chối mã tại PostgreSQL.
        Instant expiresAt = Instant.now().plus(Duration.ofMinutes(10));
        // Gọi native `upsertLinkToken`: chèn mới `(user_id, link_token, link_expires_at)` hoặc ghi đè mã mới nếu dòng cũ CHƯA liên kết (`WHERE telegram_links.chat_id IS NULL`), giúp vô hiệu hóa link cũ mà tuyệt đối không ghi đè tài khoản đã liên kết.
        links.upsertLinkToken(userId, nonce, expiresAt);
        // Kiểm tra lại xem `userId` có đang ở trạng thái đã liên kết (`chat_id IS NOT NULL`) hay không; nếu có nghĩa là `upsertLinkToken` vừa không thể ghi đè do đã gắn chat từ trước.
        if (links.existsByUserIdAndChatIdIsNotNull(userId)) {
            // Ném `AppException(ErrorCode.TELEGRAM_ALREADY_LINKED)` (HTTP 409 Conflict) buộc người dùng phải ngắt liên kết cũ trước nếu muốn đổi sang tài khoản Telegram khác.
            throw new AppException(ErrorCode.TELEGRAM_ALREADY_LINKED);
        }
        // Dựng và trả về deep-link chính thức `https://t.me/<bot>?start=<nonce>` kèm `expiresAt`; khi người dùng bấm mở trên điện thoại/desktop, Telegram tự gửi lệnh `/start <nonce>` tới bot.
        return new TelegramLinkResponse("https://t.me/" + bot + "?start=" + nonce, expiresAt);
    }

    @Override // Đánh dấu ghi đè phương thức `unlink` từ interface `TelegramService`.
    @Transactional // Mở transaction đọc-ghi để xóa bản ghi trong `telegram_links` thuộc về `userId`.
    public void unlink(UUID userId) { // Khai báo hàm ngắt liên kết Telegram cho `userId`; chỉ dựa vào `userId` phiên web nên vẫn ngắt được kể cả khi mất quyền truy cập Telegram cũ.
        // Xóa hoàn toàn dòng `telegram_links` của `userId` (xóa luôn `chat_id`, `binding_id` và `link_token` đang chờ nếu có); khi `binding_id` mất đi, `deliver()` sẽ chuyển các tin `PENDING` cũ sang `CANCELLED`.
        links.deleteByUserId(userId);
    }
```

## 3. Worker Polling liên kết Telegram (`pollLinks`, `bindFrom`, `confirmLink`)

Worker này chạy định kỳ bằng `@Scheduled` để nhận các tin nhắn `/start <uuid>` từ Telegram Bot API (`getUpdates`) và thực hiện ghép đôi danh tính web ↔ Telegram trong DB một cách nguyên tử.

```java
    // ========================================================================
    // CỤM WORKER POLLING LIÊN KẾT TELEGRAM (`pollLinks` -> `bindFrom` -> `confirmLink`)
    // Chạy tuần tự trên scheduler thread với `fixedDelay` để không bao giờ poll chồng chéo `updateOffset`.
    // ========================================================================

    // Đánh dấu phương thức chạy định kỳ với khoảng nghỉ `fixedDelayString` mặc định `3000ms` sau khi lượt poll trước kết thúc (tránh hai lượt `getUpdates` chạy song song đè `updateOffset`).
    @Scheduled(fixedDelayString = "${notifications.telegram.poll-ms:3000}")
    void pollLinks() { // Khai báo worker package-private (cho phép unit test gọi trực tiếp) chuyên kéo các update mới từ Telegram Bot API để hoàn tất ghép đôi `/start <nonce>`.
        // Thoát sớm nếu server chưa cấu hình bot hợp lệ (`!available()`), tránh gửi request lỗi vô ích ra `api.telegram.org` mỗi 3 giây.
        if (!available()) return;
        // Bao toàn bộ vòng gọi mạng `getUpdates` trong `try-catch` để lỗi mạng tạm thời không làm chết scheduler thread của Spring.
        try {
            // Gọi Bot API `getUpdates`: truyền `offset = updateOffset` (chỉ nhận update mới và ack các update cũ hơn), `limit = 25` và `allowed_updates = ["message"]` để lọc bỏ callback/edit không liên quan.
            JsonNode updates = call(
                    "getUpdates", Map.of("offset", updateOffset, "limit", 25, "allowed_updates", List.of("message"))); // Trả về mảng JSON các update mới từ Telegram sau khi đã kiểm tra `ok == true`.
            // Duyệt tuần tự từng phần tử `update` trong mảng `updates` trả về theo đúng thứ tự `update_id` tăng dần:
            for (JsonNode update : updates) {
                // Trích xuất nhánh `update.message` và truyền vào `bindFrom(...)` để kiểm tra lệnh `/start <nonce>` và cập nhật `telegram_links`.
                bindFrom(update.path("message"));
                // Cập nhật `updateOffset = update_id + 1` ngay sau khi xử lý xong mỗi update để lượt `getUpdates` kế tiếp xác nhận với Telegram rằng update này đã được tiêu thụ.
                updateOffset = update.path("update_id").asLong() + 1;
            }
        } catch (InterruptedException e) { // Bắt `InterruptedException` khi Spring tắt ứng dụng trong lúc `HttpClient.send(...)` đang chờ phản hồi mạng.
            // Khôi phục lại cờ interrupt của luồng hiện tại theo đúng chuẩn Java concurrency để bộ quản lý executor dừng worker sạch sẽ.
            Thread.currentThread().interrupt();
        } catch (Exception e) { // Bắt mọi ngoại lệ khác (lỗi mạng, timeout 6s, `TelegramFailure`, JSON lỗi) để đảm bảo scheduler tiếp tục chạy ở chu kỳ tiếp theo.
            // Ghi nhật ký mức `debug` chỉ kèm tên lớp ngoại lệ (`e.getClass().getSimpleName()`), tuyệt đối không in URL/message chi tiết có nguy cơ làm lộ bot token.
            log.debug("Telegram link polling failed ({})", e.getClass().getSimpleName());
        }
    }

    // Hàm helper xử lý một object `message` nhận từ `getUpdates`: xác thực chat riêng tư, parse UUID `nonce` từ `/start <nonce>`, ràng buộc `chat_id` vào DB và gửi tin xác nhận.
    private void bindFrom(JsonNode message) throws InterruptedException {
        JsonNode chat = message.path("chat"); // Lấy nút JSON `message.chat` (dùng `.path(...)` của Jackson để luôn an toàn kể cả khi thiếu khóa).
        String text = message.path("text").asText(); // Lấy nội dung văn bản `message.text` (trả về chuỗi rỗng `""` nếu tin nhắn là ảnh/sticker không có text).
        // Kiểm tra 3 điều kiện bảo mật và định dạng bắt buộc:
        // 1) Phải là đoạn chat riêng (`type == "private"`), chặn liên kết vào group/channel; 2) `chat.id` phải là số nguyên; 3) Tin nhắn phải bắt đầu bằng `"/start "`.
        if (!"private".equals(chat.path("type").asText()) // Nhánh 1: Từ chối nếu tin nhắn không xuất phát từ chat 1-1 riêng tư (`"private"`).
                || !chat.path("id").isIntegralNumber() // Nhánh 2: Từ chối nếu `chat.id` thiếu hoặc không phải kiểu số nguyên hợp lệ.
                || !text.startsWith("/start ")) return; // Nhánh 3: Bỏ qua mọi tin nhắn thông thường không mang lệnh deep-link `"/start <nonce>"`.
        UUID nonce; // Khai báo biến `nonce` kiểu `UUID` để giữ mã liên kết một lần sau khi tách chuỗi khỏi lệnh `/start `.
        // Thử cắt chuỗi tham số sau tiền tố `"/start "` và chuyển đổi sang `UUID`; nếu người dùng gõ tay `/start abc` sai định dạng thì bỏ qua im lặng:
        try {
            // Cắt bỏ 7 ký tự đầu (`"/start "`), gọi `.trim()` loại khoảng trắng thừa và parse thành `UUID` chuẩn.
            nonce = UUID.fromString(text.substring(7).trim());
        } catch (IllegalArgumentException e) { // Bắt `IllegalArgumentException` nếu phần tham số theo sau `/start ` không phải là UUID hợp lệ.
            // Thoát sớm mà không ném lỗi ra ngoài để `pollLinks` tiếp tục tiến `updateOffset` qua update rác này.
            return;
        }
        long chatId = chat.path("id").asLong(); // Lấy `chat_id` dạng `long` của người dùng Telegram vừa gửi lệnh `/start <nonce>`.
        int linked; // Khai báo biến lưu số dòng được cập nhật trong bảng `telegram_links` (`1` nếu ghép thành công, `0` nếu mã hết hạn/không tồn tại/đã gắn trước đó).
        // Thực hiện ràng buộc `chat_id` vào DB trong khối `try-catch` để xử lý an toàn trường hợp một tài khoản Telegram cố ghép vào tài khoản web thứ hai:
        try {
            // Gọi `links.bindChat(chatId, UUID.randomUUID(), nonce)`: câu SQL nguyên tử gán `chat_id`, sinh `binding_id` mới, xóa `link_token = NULL`, `link_expires_at = NULL`
            // và chỉ khớp khi `link_token = :nonce AND link_expires_at > clock_timestamp() AND chat_id IS NULL`.
            linked = links.bindChat(chatId, UUID.randomUUID(), nonce);
        } catch (DataIntegrityViolationException e) { // Bắt lỗi ràng buộc duy nhất `UNIQUE(chat_id)` từ PostgreSQL khi `chatId` này đang liên kết với một `userId` khác.
            // Ghi log mức `debug` (không lộ `chatId` hay `nonce`) và thoát sớm để không làm gián đoạn việc xử lý các update còn lại trong batch.
            log.debug("Telegram chat already linked");
            return; // Ngừng xử lý update trùng `chat_id` này và để `pollLinks` tiếp tục tiến `updateOffset`.
        }
        // Chỉ khi câu `UPDATE` sửa đúng 1 dòng (`linked == 1`, tức mã hợp lệ, còn hạn và ghép đôi thành công lần đầu) mới gửi tin nhắn phản hồi xác nhận về Telegram.
        if (linked == 1) confirmLink(chatId);
    }

    // Hàm helper gửi tin nhắn chào mừng/xác nhận vào đoạn chat riêng `chatId` ngay sau khi liên kết trong PostgreSQL đã lưu thành công.
    private void confirmLink(long chatId) throws InterruptedException {
        // Bọc lời gọi `sendMessage` trong `try-catch`: nếu gửi tin xác nhận thất bại do mạng chập chờn thì liên kết DB vẫn được giữ nguyên (chỉ riêng `InterruptedException` được ném tiếp để dừng shutdown).
        try {
            // Gọi Telegram Bot API `sendMessage` tới `chat_id` vừa ghép đôi với nội dung tiếng Việt xác nhận đã liên kết thành công:
            call(
                    "sendMessage", // Tên phương thức Bot API gửi tin nhắn văn bản tới người dùng Telegram.
                    Map.of( // Đóng gói payload JSON gồm `chat_id` đích và chuỗi thông báo `text` tiếng Việt.
                            "chat_id", // Tên khóa JSON theo đặc tả Telegram Bot API xác định đoạn chat nhận tin.
                            chatId, // Giá trị `chatId` kiểu `long` của người dùng vừa hoàn tất lệnh `/start <nonce>`.
                            "text", // Tên khóa JSON theo đặc tả Telegram Bot API chứa nội dung văn bản gửi đi.
                            "Đã liên kết Telegram với hệ thống IoT. Bot sẽ gửi thông báo mới vào đoạn chat này.")); // Nội dung xác nhận thân thiện giúp người dùng biết bot đã sẵn sàng gửi cảnh báo vào chat này.
        } catch (InterruptedException e) { // Bắt `InterruptedException` nếu tiến trình bị ngắt trong lúc gửi tin xác nhận.
            // Ném tiếp `InterruptedException` lên `pollLinks()` để khôi phục cờ interrupt và dừng sạch khi ứng dụng shutdown.
            throw e;
        } catch (Exception e) { // Bắt các lỗi mạng/API không nghiêm trọng khi gửi tin xác nhận để không làm hỏng vòng lặp polling.
            // Ghi nhật ký mức `debug` với tên lớp ngoại lệ nhằm hỗ trợ chẩn đoán mà không làm lộ token bot.
            log.debug("Telegram link confirmation failed ({})", e.getClass().getSimpleName());
        }
    }
```

## 4. Worker giao tin nhắn & Retry (`deliver`, `send`, `message`)

Worker này đọc hàng đợi `telegram_deliveries` trong PostgreSQL với chu kỳ mặc định 2 giây: dọn các mục có `binding_id` đã bị hủy (`cancelOrphaned`), lease (giữ việc) theo cơ chế `FOR UPDATE SKIP LOCKED` + đẩy `next_attempt_at` thêm 60 giây (`leaseNextDeliveries`), rồi gửi tin nhắn định dạng tiếng Việt kèm múi giờ UTC+7 và tính exponential backoff `Math.min(900, 15L << attempt)` khi lỗi.

```java
    // ========================================================================
    // CỤM WORKER GIAO TIN NHẮN TỪ HÀNG ĐỢI `telegram_deliveries` (`deliver`, `send`, `message`)
    // Tách transaction giữ việc (ngắn) khỏi bước gọi HTTP `sendMessage` ra ngoài (chậm) để không giữ lock PostgreSQL lâu.
    // ========================================================================

    // Đánh dấu worker giao tin chạy lặp lại với khoảng nghỉ `fixedDelayString` mặc định `2000ms` sau khi lượt giao tin trước hoàn thành.
    @Scheduled(fixedDelayString = "${notifications.telegram.delivery-ms:2000}")
    void deliver() { // Khai báo worker package-private (cho phép unit test gọi trực tiếp) xử lý hàng đợi `telegram_deliveries`.
        // Nếu cấu hình bot không hợp lệ thì dừng ngay, tránh lease các bản ghi hàng đợi rồi đẩy vào trạng thái `FAILED` oan uổng.
        if (!available()) return;
        // Bước 1: Dọn sạch các bản ghi đang `PENDING` có `binding_id` không còn tồn tại trong `telegram_links` (do user đã bấm Ngắt liên kết) sang trạng thái `CANCELLED`.
        deliveries.cancelOrphaned();
        // Bước 2: Lấy lô công việc `PENDING` đã đến hạn (`next_attempt_at <= clock_timestamp()`) bằng `FOR UPDATE SKIP LOCKED` đồng thời gia hạn `next_attempt_at + 60s` (lease) và JOIN `telegram_links` theo đúng `user_id + binding_id`.
        List<LeasedDelivery> batch = deliveries.leaseNextDeliveries();
        // Bước 3: Duyệt từng `LeasedDelivery` trong `batch` và gọi `send(delivery)` để thực thi HTTP `sendMessage` BÊN NGOÀI transaction giữ lock DB.
        for (LeasedDelivery delivery : batch) send(delivery);
    }

    // Hàm helper gửi một thông báo `LeasedDelivery` qua Telegram Bot API, phân loại kết quả `SENT` / `PENDING` (kèm backoff) / `FAILED` và chốt vào DB.
    private void send(LeasedDelivery delivery) {
        int attempt = delivery.getAttempts() + 1; // Tăng bộ đếm số lần thử `attempt` lên 1 (lần đầu tiên sẽ là `1`, tối đa đến lần `6`).
        String status = "SENT"; // Khởi tạo lạc quan trạng thái kết quả là `"SENT"`; sẽ bị ghi đè sang `"PENDING"` hoặc `"FAILED"` nếu `call("sendMessage", ...)` ném ngoại lệ.
        long delay = 0; // Khởi tạo thời gian trì hoãn `delay` (tính bằng giây) cho lần thử lại kế tiếp; bằng `0` khi gửi thành công hoặc kết thúc hẳn.
        // Thực thi lời gọi mạng `sendMessage` và xử lý chi tiết các nhánh lỗi tạm thời vs lỗi vĩnh viễn:
        try {
            // Gọi Telegram Bot API `sendMessage` truyền `chat_id` của người nhận và nội dung tin nhắn tiếng Việt được dựng từ `message(delivery)`.
            call("sendMessage", Map.of("chat_id", delivery.getChatId(), "text", message(delivery)));
        } catch (Exception e) { // Bắt mọi lỗi trong quá trình gọi HTTP hoặc phản hồi lỗi Bot API (`TelegramFailure`) để chuyển sang cơ chế retry/backoff.
            // Nếu đã thử tới lần thứ 6 (`attempt >= 6`) thì ngừng thử lại và đánh dấu `"FAILED"`, ngược lại giữ `"PENDING"` để worker thử lại sau khoảng `delay`.
            status = attempt >= 6 ? "FAILED" : "PENDING";
            // Tính exponential backoff cơ sở theo công thức `15L << attempt` (15 * 2^attempt giây):
            // attempt 1 -> 30s, attempt 2 -> 60s, attempt 3 -> 120s, attempt 4 -> 240s, attempt 5 -> 480s, và chặn trần tối đa 900 giây (15 phút) bằng `Math.min(900, ...)`.
            delay = Math.min(900, 15L << attempt);
            // Nếu ngoại lệ là `TelegramFailure` (do Bot API trả `ok: false` kèm mã lỗi HTTP/Telegram và có thể có `retry_after`):
            if (e instanceof TelegramFailure failure) {
                // Nếu Telegram trả về `retry_after` (ví dụ lỗi 429 Too Many Requests), lấy giá trị lớn hơn giữa backoff tính được và `failure.retryAfter` để tôn trọng rate limit của Telegram.
                delay = Math.max(delay, failure.retryAfter);
                // Nếu mã lỗi là `400` (Bad Request, ví dụ `chat_id` không tồn tại) hoặc `403` (Forbidden, ví dụ người dùng đã chặn/block bot) thì retry vô ích -> ép ngay trạng thái `"FAILED"`.
                if (failure.code == 400 || failure.code == 403) status = "FAILED";
            }
            // Ghi nhật ký mức `debug` ghi nhận ID thông báo, lần thử thứ `attempt` và trạng thái kết thúc (`PENDING` hay `FAILED`).
            log.debug("Telegram delivery {} attempt {} ended with {}", delivery.getId(), attempt, status);
        }
        // Chốt trạng thái, số lần thử `attempt` và thời gian chờ `delay` xuống bảng `telegram_deliveries`:
        // SQL kiểm `WHERE notification_id = :notificationId AND binding_id = :bindingId AND status = 'PENDING'` để không ghi đè trạng thái `CANCELLED` nếu người dùng vừa kịp ngắt liên kết trong lúc chờ HTTP.
        deliveries.completeDelivery(status, attempt, delay, delivery.getId(), delivery.getBindingId());
    }

    // Hàm helper dựng nội dung văn bản tiếng Việt hoàn chỉnh cho tin nhắn Telegram từ projection `LeasedDelivery`, đồng bộ với bộ định dạng `formatNotification.ts` bên Frontend.
    private String message(LeasedDelivery delivery) {
        // Dùng biểu thức `switch` ánh xạ trường `kind` của thông báo sang tiêu đề tiếng Việt ngắn gọn, rõ nghĩa:
        String title =
                switch (delivery.getKind()) { // Rẽ nhánh theo loại thông báo `delivery.getKind()` lấy từ `LeasedDelivery` để chọn tiêu đề tiếng Việt đồng bộ với Frontend.
                    case "GATEWAY_OFFLINE" -> "Gateway mất kết nối"; // Trường hợp nhận LWT từ broker báo Gateway mất kết nối đột ngột (`GATEWAY_OFFLINE`).
                    case "GATEWAY_ONLINE" -> "Gateway đã kết nối"; // Trường hợp nhận gói BIRTH báo Gateway đã kết nối trực tuyến trở lại (`GATEWAY_ONLINE`).
                    default -> "Luật được kích hoạt"; // Trường hợp mặc định (`RULE_TRIGGERED`) áp dụng cho cả luật chạy trên Cloud lẫn luật chạy offline trên Edge.
                };
        // Quy đổi `occurredAtMillis` (epoch ms từ PostgreSQL) sang `Instant`; riêng thông báo Edge có thể là `null` nếu ESP32 chưa lấy được giờ NTP lúc mất mạng.
        Instant occurredAt =
                delivery.getOccurredAtMillis() == null ? null : Instant.ofEpochMilli(delivery.getOccurredAtMillis()); // Chuyển mili-giây UTC từ DB sang `Instant`, giữ `null` nếu Gateway chưa xác định được giờ.
        // Quy đổi `receivedAtMillis` (thời điểm máy chủ PostgreSQL nhận thông báo, luôn khác `null`) sang `Instant`.
        Instant receivedAt = Instant.ofEpochMilli(delivery.getReceivedAtMillis());
        // Định dạng thời điểm xảy ra theo múi giờ Việt Nam (`UTC+7`); nếu `occurredAt == null` thì hiển thị rõ `"Gateway chưa xác định được giờ"` thay vì bịa giờ sai.
        String time = occurredAt == null ? "Gateway chưa xác định được giờ" : TIME.format(occurredAt) + " (UTC+7)";
        // Nếu thông báo có `origin == "EDGE"` (tức đồng bộ bù sau khi Gateway mất mạng), nối thêm dòng giải thích nguồn ghi offline và thời điểm máy chủ nhận được (`receivedAt`).
        String edge = !"EDGE".equals(delivery.getOrigin())
                ? "" // Với thông báo phát sinh trực tiếp trên `CLOUD`, không cần thêm dòng chú thích đồng bộ bù từ Edge.
                : "\nGhi tại gateway khi mất kết nối. Máy chủ nhận lúc " + TIME.format(receivedAt) + " (UTC+7)."; // Với thông báo `EDGE`, ghi rõ thời điểm máy chủ nhận tin đồng bộ bù theo UTC+7.
        // Nếu `actionExecuted` mang giá trị `Boolean.FALSE` (dùng `Boolean.FALSE.equals` chống `NullPointerException`), nối thêm cảnh báo rằng thao tác điều khiển thiết bị trên ESP32 đã thất bại.
        String action =
                Boolean.FALSE.equals(delivery.getActionExecuted()) ? "\nGateway báo thao tác thiết bị thất bại." : ""; // Chỉ nối cảnh báo thao tác thất bại khi `actionExecuted` là `Boolean.FALSE` (bỏ qua nếu `true` hoặc `null`).
        // Nếu cấu hình `webUrl` không rỗng, gắn thêm deep-link `/notifications/{id}` để người dùng bấm trực tiếp từ Telegram mở trang chi tiết trên web.
        String link = webUrl.isBlank() ? "" : "\n" + webUrl + "/notifications/" + delivery.getId();
        // Ghép toàn bộ các phần `title`, `systemName · subjectName`, thời điểm xảy ra, ghi chú Edge, cảnh báo thao tác lỗi và liên kết web thành thông điệp cuối cùng.
        return title + "\n" + delivery.getSystemName() + " · " + delivery.getSubjectName() + "\nThời điểm xảy ra: "
                + time + edge + action + link; // Nối các dòng theo thứ tự ưu tiên từ quan trọng nhất (tiêu đề, tên nhà/luật) đến chi tiết phụ trợ.
    }
```

## 5. Tiện ích cấu hình & Gọi HTTP Bot API (`available`, `call`, `TelegramFailure`)

```java
    // ========================================================================
    // CỤM TIỆN ÍCH NỘI BỘ: KIỂM TRA CẤU HÌNH, GỌI BOT API & ĐÓNG GÓI LỖI TELEGRAM
    // ========================================================================

    // Hàm kiểm tra tính hợp lệ về mặt cú pháp của cặp cấu hình `token` và `bot` trước khi cho phép tạo link hoặc chạy các worker polling/giao tin.
    private boolean available() {
        // Kiểm tra `token` khớp định dạng BotFather `<số_id>:<chuỗi_chữ_số_gạch_nối>` và `bot` khớp username hợp lệ (chỉ chữ, số, `_`, không chứa `@` hay khoảng trắng); không gọi mạng kiểm tra token sống để khởi động nhanh.
        return token.matches("[0-9]+:[A-Za-z0-9_-]+") && bot.matches("[A-Za-z0-9_]+");
    }

    // Hàm helper dùng chung gửi HTTP POST JSON tới Telegram Bot API (`https://api.telegram.org/bot<token>/<method>`), kiểm tra cờ `ok` và trích xuất nhánh `result`.
    private JsonNode call(String method, Map<String, ?> body) throws Exception {
        // Dựng đối tượng `HttpRequest` với URI đích gắn `token` + `method`, giới hạn timeout toàn request là 6 giây, header `Content-Type: application/json` và thân JSON do Jackson tuần tự hóa từ `body`:
        HttpRequest request = HttpRequest.newBuilder(URI.create("https://api.telegram.org/bot" + token + "/" + method))
                .timeout(Duration.ofSeconds(6)) // Đặt thời gian chờ tối đa 6 giây cho toàn bộ vòng gửi nhận HTTP để không làm tắc nghẽn worker `@Scheduled`.
                .header("Content-Type", "application/json") // Khai báo kiểu dữ liệu JSON theo đúng yêu cầu của các endpoint REST Telegram Bot API.
                .POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(body))) // Chuyển `Map` tham số `body` thành chuỗi JSON và đặt làm thân phương thức POST.
                .build(); // Hoàn tất dựng đối tượng `HttpRequest` bất biến.
        // Gửi đồng bộ `request` qua `http` (`HttpClient`) và đọc toàn bộ phản hồi về dưới dạng chuỗi UTF-8 (`BodyHandlers.ofString()`).
        HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString());
        // Phân tích chuỗi JSON phản hồi từ Telegram Bot API (`{"ok": ..., "result": ..., "error_code": ..., "parameters": {"retry_after": ...}}`) thành cây `JsonNode`.
        JsonNode json = mapper.readTree(response.body());
        // Kiểm tra trường `ok` trong JSON phản hồi: nếu thiếu hoặc bằng `false` thì Telegram đã từ chối yêu cầu (lỗi 400, 401, 403, 429, v.v.).
        if (!json.path("ok").asBoolean()) {
            // Ném ngoại lệ nội bộ `TelegramFailure` mang theo `error_code` (fallback về `response.statusCode()` nếu JSON thiếu `error_code`) và `parameters.retry_after` (mặc định `0`).
            throw new TelegramFailure(
                    json.path("error_code").asInt(response.statusCode()), // Đọc mã lỗi Bot API (`error_code`), nếu không có trong JSON thì lấy HTTP status code từ `response`.
                    json.path("parameters").path("retry_after").asInt(0)); // Đọc số giây `retry_after` do Telegram yêu cầu chờ khi bị rate-limit 429 (mặc định `0` nếu không có).
        }
        // Khi `ok == true`, trả về nhánh `result` (là mảng JSON các update đối với `getUpdates`, hoặc object Message đối với `sendMessage`).
        return json.path("result");
    }

    // Lớp ngoại lệ nội bộ tĩnh `TelegramFailure` đóng gói mã lỗi Bot API (`code`) và thời gian chờ rate-limit (`retryAfter`) để hàm `send(...)` xử lý backoff chính xác.
    private static class TelegramFailure extends Exception {
        private final int code; // Mã lỗi số nguyên từ Bot API hoặc HTTP status code (ví dụ `400` chat không hợp lệ, `403` user block bot, `429` vượt giới hạn tốc độ).
        private final int retryAfter; // Số giây tối thiểu phải chờ theo chỉ thị `parameters.retry_after` của Telegram (bằng `0` nếu phản hồi lỗi không kèm trường này).

        // Constructor khởi tạo `TelegramFailure` với cặp giá trị `(code, retryAfter)` được trích xuất từ JSON phản hồi lỗi của Telegram Bot API.
        TelegramFailure(int code, int retryAfter) {
            this.code = code; // Lưu mã lỗi Bot API/HTTP vào trường `this.code` để hàm `send(...)` kiểm tra các lỗi không thể retry (`400`, `403`).
            this.retryAfter = retryAfter; // Lưu thời gian chờ `retryAfter` (giây) vào trường `this.retryAfter` để `send(...)` áp dụng `Math.max(delay, failure.retryAfter)`.
        }
    }
}
```
