# Spring Boot, xác thực và rate limiting

## 5.01 Spring Boot, starter và auto-configuration

### Từ main đến ứng dụng nhận HTTP

`SpringApplication.run(...)` khởi động ApplicationContext, nơi quản lý bean và cấu hình. `@SpringBootApplication` kết hợp Spring Boot configuration, auto-configuration và component scan. Component scan đăng ký các thành phần ứng dụng như controller/service trong phạm vi package. Auto-configuration xét classpath, properties, web application type và bean đã có để áp các cấu hình phù hợp.

Starter là nhóm dependency đi cùng nhau. Thêm starter web MVC đem vào các thành phần web. Data JPA cung cấp hệ sinh thái persistence. Validation đưa vào cơ chế kiểm tra DTO. Spring Boot có thể dựng servlet container và kết nối DataSource theo cấu hình. Tự định nghĩa bean có thể làm một cấu hình mặc định nhường chỗ nếu điều kiện của nó yêu cầu bean còn thiếu.

### Trong dự án

**Có trong mã nguồn.** Mở `backend/src/main/java/com/iot/platform/PlatformApplication.java`, rồi `backend/pom.xml`. Theo `spring-boot-starter-webmvc`, Data JPA, Security, Validation và Flyway đến vai trò khi startup. `SecurityConfig` cho ví dụ dự án tự khai báo `SecurityFilterChain`. Nếu cần biết lý do auto-configuration bật/tắt, đọc condition report khi chạy với debug.

<details>
<summary>Tự kiểm tra · Ai tạo các bean ứng dụng và vì sao đặt PlatformApplication ở package gốc?</summary>

Container tạo và nối các bean đã đăng ký. Component scan mặc định bắt đầu từ package của lớp ứng dụng, nên package gốc giúp tìm controller, service và config nằm dưới nó.

</details>

## 5.02 IoC, Dependency Injection và chọn implementation

### Ai giữ nhiệm vụ tạo object?

Hãy so hai service tưởng tượng. Một service tự `new JwtCurrentUserProvider(...)`, nên nó phải biết mọi dependency của adapter. Service còn lại nhận `CurrentUserProvider` qua constructor. Caller hoặc container chịu trách nhiệm chọn và cấp implementation. **IoC** là chuyển quyền quản lý đối tượng cho container trong bối cảnh này. **DI** là một cách cung cấp dependency. **DIP** nói về hướng phụ thuộc của thiết kế.

Khi có một constructor, Spring dùng constructor ấy để inject. Lombok `@RequiredArgsConstructor` sinh constructor cho các field `final` chưa khởi tạo và các field bắt buộc phù hợp. Khi nhiều bean cùng kiểu, `@Primary` hoặc `@Qualifier` giúp chọn. Dependency tùy chọn cần có hành vi fallback rõ. Với dependency bắt buộc, báo lỗi startup sớm giúp tránh null đến lúc phục vụ request.

### Trong dự án

**Có trong mã nguồn.** Mở `SystemController`, tìm hai field `SystemService` và `CurrentUserProvider`. Theo `JwtCurrentUserProvider` để thấy `@Primary` và `DevCurrentUserProvider` để thấy điều kiện đăng ký. Trong `DashboardConfigServiceImpl`, `EnergyService` là injection tùy chọn phục vụ lấy số liệu live. Trong `EnergyServiceImpl`, `ControllerRepository` cũng được khai báo tùy chọn. Đọc điều kiện fallback trước khi giải thích response. [Cẩm nang Spring Core](#study-backend/core)

<details>
<summary>Tự kiểm tra · Unit test service có thể cung cấp repository giả bằng cách nào?</summary>

Truyền mock qua constructor khi tạo service hoặc dùng Mockito để inject. Không cần khởi động toàn bộ Spring context khi bài test chỉ kiểm tra nghiệp vụ của service.

</details>

## 5.03 Spring MVC và đường đi của request

### Theo một request từ HTTP đến JSON

1. Servlet container nhận HTTP và gọi servlet filters. Spring Security thực thi chuỗi filter ở đây.
2. `DispatcherServlet` nhận request đã tiếp tục qua filters, dùng handler mapping và handler adapter để chọn controller/method.
3. Spring bind path, query, header và body. `@RequestBody` dùng HTTP message converter để đọc JSON. `@Valid` kích hoạt validation theo constraint DTO.
4. Controller chuyển dữ liệu và ID người gọi sang service. Service áp quy tắc nghiệp vụ và gọi repository khi cần.
5. Spring chuyển return value sang HTTP status, headers và body. MVC exception resolver có thể gọi `@RestControllerAdvice` khi lỗi phát sinh trong giai đoạn MVC.

`401` ở security có thể kết thúc request trước `DispatcherServlet`. Lỗi validation DTO xảy ra trước khi method nghiệp vụ chạy. Đọc stack trace hoặc test theo ranh giới để khoanh đúng tầng.

### Trong dự án

**Có trong mã nguồn.** Lần `SecurityConfig` → `JwtAuthenticationFilter` → `SystemController` → `SystemServiceImpl` → `SystemRepository`. Với tạo hệ thống, mở DTO `CreateSystemRequest` để xem constraint, rồi tìm `GlobalExceptionHandler` để thấy cách sinh lỗi. [Luồng Hệ thống và Không gian](#study-systems) · [Cẩm nang Spring MVC](#study-backend/web)

<details>
<summary>Tự kiểm tra · JSON sai kiểu khiến service tạo system chưa được gọi, lỗi được phát hiện ở đâu?</summary>

HTTP message converter hoặc validation MVC phát hiện trước khi vào method. Lỗi parse JSON và lỗi vi phạm constraint có nguyên nhân riêng, dù cùng có thể trả 400.

</details>

## 5.04 REST, HTTP status và phân trang

### Thiết kế theo tài nguyên và hiệu ứng

`/api/v1/systems` là collection. `/api/v1/systems/{id}` là một tài nguyên. `GET` dùng để đọc và có tính safe lẫn idempotent theo ngữ nghĩa HTTP. Idempotent nói về **hiệu ứng dự kiến trên server** khi lặp yêu cầu giống nhau. Hai GET có thể trả dữ liệu khác nếu một người khác cập nhật. `PUT` thường thay trạng thái tài nguyên và idempotent theo ngữ nghĩa. `DELETE` có hiệu ứng lặp là tài nguyên vẫn bị xóa, dù lần sau có thể trả khác status. `POST` có thể tạo mới nhiều lần trừ khi API bổ sung idempotency. `PATCH` áp thay đổi một phần và hiệu ứng lặp tùy nội dung.

Dùng `201` khi tạo và có thể trả `Location`. `204` thành công với body rỗng. `400` báo request không hợp lệ, `401` báo cần xác thực hợp lệ, `403` báo thiếu quyền, `404` báo không tìm thấy, `409` báo xung đột và `429` báo vượt quota. Tài liệu API cần phản ánh status thật. [RFC 9110 · HTTP Semantics](https://www.rfc-editor.org/rfc/rfc9110.html)

Phân trang giảm số dòng trả mỗi lần. `page`, `size` và sort ổn định giúp client điều hướng. Query page thường có truy vấn đếm để biết tổng. Dữ liệu cập nhật nhiều có thể dịch vị trí qua các page offset. Cursor theo khóa sắp xếp là một lựa chọn khi cần duyệt ổn định hơn.

### Trong dự án

**Có trong mã nguồn.** Dùng `SystemController` để xem route, `ApiResponse<T>` và `PageResponse<T>` để xem envelope. Tìm `spring.data.web.pageable` trong `application.yaml` để đọc mặc định 20 và giới hạn 100. Đối chiếu một endpoint tạo, một endpoint tìm theo ID và một endpoint danh sách để ghi lại status/body thật.

<details>
<summary>Tự kiểm tra · Xóa lần đầu 204, lần sau 404. Có thể vẫn idempotent không?</summary>

Có. Trạng thái dự kiến sau mỗi lần vẫn là tài nguyên không tồn tại. Status truyền thông tin về từng lần gọi.

</details>

## 5.05 Configuration properties, profile và biến môi trường

### Cùng code, thay giá trị theo nơi chạy

Spring Boot xây `Environment` từ các nguồn cấu hình như YAML, environment variables và command-line arguments. `${VAR:default}` dùng giá trị biến nếu có, nếu thiếu thì dùng default. Profile, ví dụ `dev` và `test`, cho phép bật nhóm cấu hình hoặc bean theo môi trường qua `spring.profiles.active` hoặc `SPRING_PROFILES_ACTIVE`.

`@Value` phù hợp cho một vài giá trị rời. `@ConfigurationProperties(prefix = "mqtt")` bind một nhóm vào object có kiểu rõ ràng. Có thể thêm validation để lỗi cấu hình xuất hiện tại startup. Khi đọc giá trị cuối, xem nguồn nào đang có ưu tiên và app nhận biến theo cách nào. File `.env` được Compose dùng theo cấu hình, còn tiến trình Java chạy trực tiếp cần nguồn riêng.

### Trong dự án

**Có trong cấu hình.** Tìm `JwtProvider` để xem `@Value` đọc properties, và `MqttProperties` hoặc `MinioProperties` để thấy binding có prefix. Lần từ `docker-compose.yml` → biến được truyền vào tiến trình → `application.yaml` → bean sử dụng. Kiểm tra profile bằng tên môi trường, giữ bí mật thật trong môi trường cung cấp cấu hình phù hợp.

<details>
<summary>Tự kiểm tra · Hai môi trường khác hostname DB có cần biên dịch lại Java không?</summary>

Một artifact có thể dùng cho cả hai. Cung cấp giá trị datasource riêng khi chạy qua nguồn cấu hình được ứng dụng đọc.

</details>

## 5.06 Session, JWT, access token và refresh token

### Client chứng minh danh tính bằng gì?

Với **session**, browser thường gửi cookie chứa session ID. Server tra session để biết user. Đăng xuất có thể xóa session ở store. Khi có nhiều replica, cần sticky session hoặc store dùng chung nếu app phụ thuộc trạng thái session.

Với **JWT**, token ký thường có header, payload và signature. Server xác thực chữ ký, thời hạn, loại token và claim phù hợp với giao thức. Chữ ký giúp phát hiện thay đổi. Payload kiểu JWS có thể được đọc sau giải mã Base64URL nên không chứa bí mật. Với HMAC, bên ký và kiểm tra dùng cùng khóa bí mật.

`Access token` dùng gọi API và thường sống ngắn. `Refresh token` có thể dùng lấy access token mới, nên cần xử lý lưu trữ và thu hồi. Backend có thể không dùng HTTP session mà vẫn giữ dữ liệu token hoặc đọc trạng thái tài khoản trong DB. Ngắn hạn giảm khoảng thời gian access token cũ còn hiệu lực.

### Trong dự án

**Có trong mã nguồn.** `SecurityConfig` chọn `STATELESS`. `JwtProvider` dùng khóa HMAC, tạo access token và refresh token. `application.yaml` có thời hạn mặc định 15 phút và 7 ngày, cho phép override. `AuthServiceImpl.login` lưu bản ghi refresh theo `jti`. `refresh` kiểm tra bản ghi, đọc user và sinh access token mới, trả lại cùng refresh token. `logout` thu hồi bản ghi refresh. `UserServiceImpl.updateUserByAdmin` thu hồi refresh khi tài khoản bị khóa. `changePassword` hiện cập nhật password hash, nên khi nói về thu hồi qua đổi mật khẩu cần đối chiếu mã riêng. [Luồng xác thực](#study-auth) · [Cẩm nang JWT](#study-backend/tokens)

<details>
<summary>Tự kiểm tra · Logout xong thì access token vừa cấp có tự mất hiệu lực trước hạn không?</summary>

Luồng logout đang thu hồi refresh token. Access token còn hạn có thể vẫn được chấp nhận nếu các kiểm tra truy cập khác vẫn qua. Khóa tài khoản là một luồng khác và được filter kiểm tra khi xác thực.

</details>

## 5.07 SecurityFilterChain, JWT filter và SecurityContext

### Đi qua chốt nào trước controller?

`SecurityFilterChain` mô tả filter và rule cho nhóm request. Dự án đặt `JwtAuthenticationFilter` trước `UsernamePasswordAuthenticationFilter`. Filter đọc header `Authorization: Bearer …`, kiểm tra token access và trạng thái tài khoản. Nếu hợp lệ, nó dựng `UserPrincipal` và authentication trong `SecurityContext`. Authorization filter dùng context để quyết định route có quyền đi tiếp.

`AuthenticationEntryPoint` tạo phản hồi khi cần đăng nhập hợp lệ. `AccessDeniedHandler` xử lý thiếu quyền theo ngữ cảnh security. Một route `permitAll` cho người chưa đăng nhập truy cập theo rule, filter có thể vẫn được gọi. `OncePerRequestFilter` hỗ trợ xử lý theo lần dispatch/request với các quy tắc async và error dispatch tương ứng.

### Trong dự án

**Có trong mã nguồn.** Đọc `SecurityConfig.securityFilterChain`, `JwtAuthenticationFilter`, `AccountStatusChecker` và `UserAccountStatusChecker`. Theo `JwtCurrentUserProvider` để hiểu controller lấy ID từ principal chứ không tin ID user do client gửi trong payload. Đọc hai handler `JwtAuthenticationEntryPoint`, `JwtAccessDeniedHandler` để đối chiếu response. [Cẩm nang Spring Security](#study-backend/security)

<details>
<summary>Tự kiểm tra · Request mang token hợp lệ của USER vào route chỉ cho SUPER_ADMIN thì trả gì?</summary>

Danh tính xác thực được. Kiểm tra quyền route thất bại thì đường xử lý access denied thường trả 403. Nếu token thiếu hoặc không hợp lệ trên route bảo vệ, ứng dụng thường trả 401.

</details>

## 5.08 RBAC, ABAC, @PreAuthorize và quyền theo tài nguyên

### Sau danh tính là quyền trên dữ liệu cụ thể

**RBAC** quyết định dựa trên vai trò, chẳng hạn `USER` và `SUPER_ADMIN`. **ABAC** đánh giá thuộc tính của user, action, tài nguyên và bối cảnh theo policy. Kiểm tra chủ sở hữu là ví dụ quyết định dựa trên quan hệ với object. Một API có thể dùng role để mở nhóm chức năng rồi tiếp tục kiểm tra quyền trên object cụ thể.

`@PreAuthorize` chạy trước method qua hạ tầng method security. `hasRole('SUPER_ADMIN')` khớp authority có prefix `ROLE_` theo quy ước mặc định. Truy vấn theo cả object ID và user ID, hoặc dùng hàm kiểm quyền trên object đã đọc, giúp tránh IDOR. ID khó đoán như UUID hỗ trợ cách định danh. Quyền truy cập vẫn phải do server kiểm tra.

### Trong dự án

**Có trong mã nguồn.** `SecurityConfig` giới hạn `/api/v1/admin/**` theo role. `OtaDeployController` và `OtaFirmwareController` có method dùng `@PreAuthorize`. Với dữ liệu cá nhân, `DashboardConfigServiceImpl` dùng `findByIdAndOwnerId` và báo `SYSTEM_NOT_FOUND` nếu không tìm thấy trong phạm vi được phép. `SystemServiceImpl` đọc bằng ID rồi gọi `verifyOwnership`, với lỗi `FORBIDDEN` nếu sai chủ. Hai luồng cùng kiểm tra quyền theo resource nhưng hợp đồng lỗi khác nhau.

<details>
<summary>Tự kiểm tra · Hai người cùng có role USER, vì sao một người vẫn có thể bị từ chối khi xem hệ thống?</summary>

Role cho phép sử dụng nhóm API. Quyền xem hệ thống cụ thể còn phụ thuộc owner hoặc policy của hệ thống. Backend lấy ID caller từ danh tính đã xác thực rồi áp kiểm tra đó.

</details>

## 5.09 OAuth2, OIDC, API key, mTLS và thu hồi access token

### Mỗi cơ chế trả lời một phần khác nhau

**OAuth 2.0** là khung cấp quyền để client dùng tài nguyên với phạm vi được cấp. **OIDC** bổ sung lớp danh tính và ID token, cho client biết ai đăng nhập. Access token dành cho resource server. ID token dành cho client theo đối tượng nhận được quy định. [OpenID Connect Core](https://openid.net/specs/openid-connect-core-1_0.html)

Trong Authorization Code + PKCE, client đưa user tới authorization server kèm challenge. User đăng nhập và cấp quyền tại đó. Server trả authorization code qua redirect đã đăng ký. Client đổi code ngắn hạn cùng verifier để lấy token. Dùng state hoặc cơ chế ràng buộc phiên thích hợp để nối callback với yêu cầu ban đầu. OIDC còn có kiểm tra như issuer, audience và nonce khi được gửi. [RFC 9700 · OAuth 2.0 Security](https://datatracker.ietf.org/doc/html/rfc9700)

**API key** xác định ứng dụng hoặc consumer và cần quản lý scope, quota, vòng đời. **mTLS** xác minh thêm chứng chỉ client trong TLS handshake, hữu ích cho giao tiếp dịch vụ hoặc thiết bị được cấp chứng chỉ. Nó có thể kết hợp OAuth hoặc quyền nghiệp vụ phía trên.

**Denylist access token** lưu ID token cần chặn đến khi token hết hạn. Redis có thể dùng TTL để tự xóa sau lúc đó. Mỗi lần xác thực phải biết trạng thái denylist, nên cần chính sách khi Redis không truy cập được và mô hình nhiều instance. Token có thể mang `jti` riêng hoặc dùng định danh phù hợp với chính sách thu hồi.

### Trong dự án

**Mở rộng từ luồng xác thực hiện tại.** Auth backend đang tự phát JWT, giữ trạng thái refresh trong PostgreSQL và kiểm tra trạng thái tài khoản. Chưa thấy cấu hình OAuth2/OIDC login hoặc Redis denylist cho access token ở luồng này. Đối chiếu thiết lập TLS của MQTT riêng khi học mTLS, vì TLS bảo mật kênh và xác thực hai chiều là hai mức cấu hình.

<details>
<summary>Tự kiểm tra · OAuth2, OIDC và JWT có phải ba lựa chọn loại trừ nhau?</summary>

Chúng ở các lớp khác nhau. OAuth xác định quy trình cấp quyền. OIDC bổ sung xác thực danh tính. JWT là một định dạng token có thể dùng trong cả hệ thống OAuth/OIDC lẫn cơ chế nội bộ.

</details>

## 5.10 Fixed window, sliding window, token bucket và leaky bucket

### Giới hạn bao nhiêu, trên khoảng thời gian nào?

Quota “10 yêu cầu mỗi phút” cần chỉ rõ cách đếm và số request được phép tới dồn cục. Burst là một nhóm request đến trong thời gian rất ngắn.

| Thuật toán | Cách hoạt động | Đổi lại |
| --- | --- | --- |
| Fixed window | Đếm trong từng khung cố định, chẳng hạn 10:00–10:01. | Ít bộ nhớ. Có thể có 10 request ở cuối khung và 10 ở đầu khung sau gần như liên tiếp. |
| Sliding window log | Giữ timestamp, bỏ mục cũ hơn 60 giây, đếm phần còn lại. | Sát quy tắc 60 giây cuộn. Tốn bộ nhớ theo số request được lưu. |
| Sliding window counter | Ước lượng phần cuối khung trước bằng trọng số và cộng khung hiện tại. | Ít bộ nhớ hơn log. Kết quả gần đúng khi request đến không đều. |
| Token bucket | Refill theo tốc độ, giữ tối đa capacity, request tiêu token. | Cho burst tới lượng token đã tích, giới hạn tốc độ dài hạn. |
| Leaky bucket | Trong cách mô hình hóa bằng queue, nhận việc đến mức chứa rồi nhả với nhịp đều. | Làm mượt đầu ra, có thể tăng thời gian chờ hoặc từ chối khi đầy. |

Ví dụ bucket có 3 token tối đa, thêm 1 token mỗi giây. Đang đầy thì 3 request có thể qua ngay. Request tiếp theo chờ token mới. Nếu thiết bị cần khoảng cách tối thiểu giữa hai lệnh, một cooldown theo timestamp thể hiện yêu cầu trực tiếp.

### Trong dự án

**Có cooldown theo device trong backend.** Tìm `MIN_COMMAND_INTERVAL_MS` và `lastCommandTimestamps.compute` trong `DeviceServiceImpl`. Trong một instance, lần thứ hai tới trong 500 ms với cùng device ID bị báo `COMMAND_RATE_LIMIT_EXCEEDED`. Mốc thời gian nằm ở process, riêng cho từng device. Đọc `DeviceServiceImplTest.sendCommand_whenSentRapidly_shouldThrowCommandRateLimitExceeded` để thấy hành vi được kiểm tra. Các thuật toán trong bảng là phương án mở rộng theo yêu cầu khác.

<details>
<summary>Tự kiểm tra · Cần cho người dùng bấm dồn 3 lần lúc đầu, sau đó trung bình 1 lần/giây. Chọn mô hình nào?</summary>

Token bucket capacity 3 và refill 1 token/giây phù hợp khi muốn cho burst rồi giới hạn tốc độ dài hạn. Nếu phần cứng cần cách nhau đúng một khoảng, dùng cooldown hoặc hàng đợi được điều tiết theo mục tiêu đó.

</details>

## 5.11 HTTP 429, Bucket4j, Redis và API gateway

### Đặt giới hạn ở nơi nhìn thấy đúng đối tượng

Giới hạn theo **IP** có ích trước đăng nhập, nhưng nhiều người có thể chia một IP qua NAT. Chỉ dùng thông tin IP do proxy tin cậy cung cấp. Giới hạn theo **user ID hoặc API key** có nghĩa sau khi xác thực. Giới hạn theo **device ID** bảo vệ một thiết bị khi nhiều người cùng gửi lệnh. Một request có thể phải qua nhiều quota.

| Vị trí | Điểm mạnh | Điều phải quyết định |
| --- | --- | --- |
| Trong backend, ví dụ Bucket4j | Dễ dùng danh tính và dữ liệu nghiệp vụ, token bucket có thể chạy local. | Nếu chỉ giữ RAM cục bộ thì mỗi replica có trạng thái riêng. |
| Store chia sẻ, ví dụ Redis | Nhiều replica cùng tính quota. | Đọc, kiểm và cập nhật phải nguyên tử. Cần TTL và hành vi khi store lỗi. |
| Gateway, ví dụ Nginx, Spring Cloud Gateway hoặc Kong | Chặn sớm trước khi vào dịch vụ, dùng chung policy route. | Chỉ áp được policy theo dữ liệu gateway biết và có thể tin cậy. |

Khi vượt quota, `429 Too Many Requests` có thể kèm `Retry-After` để client biết lúc thử lại. Header này có dạng số giây nguyên hoặc HTTP date tùy hợp đồng. Họ tên `X-RateLimit-*` là quy ước của nhiều API. Khi dùng `RateLimit` hoặc `RateLimit-Policy`, xem đặc tả và định dạng phiên bản mà hệ thống theo. [RFC 6585 mục 4](https://www.rfc-editor.org/rfc/rfc6585#section-4) · [IETF RateLimit header fields](https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/)

### Trong dự án

**Có 429 tại luồng lệnh thiết bị, quota chia sẻ là hướng phát triển.** `ErrorCode.COMMAND_RATE_LIMIT_EXCEEDED` ánh xạ sang `TOO_MANY_REQUESTS`. Theo lỗi từ cooldown đến `GlobalExceptionHandler` để xem body hiện tại. Với nhiều backend replica, local map tách riêng, nên giới hạn toàn hệ thống cần quyết định ở gateway, Redis hoặc một nơi sở hữu lệnh. Một use case riêng là hạn chế thử đăng nhập trên `/api/v1/auth/login` bằng quota theo IP đáng tin và tài khoản, với phản hồi nhất quán.

<details>
<summary>Tự kiểm tra · Hai replica mỗi bên cho 10 request/phút, quota chung có tự thành 10 không?</summary>

Mỗi replica giữ bộ đếm riêng thì tổng có thể lên 20. Nếu cần quota chung 10, dùng cùng nguồn trạng thái hoặc chuyển mọi request cùng key tới nơi có quyền quyết định duy nhất.

</details>
