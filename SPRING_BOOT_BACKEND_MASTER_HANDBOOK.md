# 📘 SPRING BOOT & BACKEND ENGINEERING — CẨM NANG BÁCH KHOA TỪ GỐC ĐẾN THỰC CHIẾN

> **Dành cho:** Lê Hoàng (PTIT — Đồ án tốt nghiệp `UPJ_Grad_IoT` & Hành trang phỏng vấn Backend/Fullstack)  
> **Triết lý của tài liệu này:** Không học vẹt code lẻ tẻ — mà **mở bản đồ toàn bộ hệ sinh thái Java / Spring Boot** (những "bọc" package dấu `.`, bản chất bên trong framework, mật mã, transaction, JPA, Web MVC, bẫy thực chiến), rồi **ánh xạ trực tiếp 1-1 vào chính mã nguồn dự án `UPJ_Grad_IoT`**.

---

## MỤC LỤC TỔNG QUAN (7 VŨ TRỤ BACKEND)

1. [VŨ TRỤ 1: Bản đồ Package & Lõi Spring Framework (IoC, DI, Config, AOP Proxy & `@Transactional`)](#vũ-trụ-1-bản-đồ-package--lõi-spring-framework-ioc-di-config-aop-proxy--transactional)
2. [VŨ TRỤ 2: Bản đồ Spring Security (`org.springframework.security.*` — Từ A đến Z)](#vũ-trụ-2-bản-đồ-spring-security-orgspringframeworksecurity--từ-a-đến-z)
3. [VŨ TRỤ 3: Mật mã Ứng dụng & JWT Thực chiến (`HS256`, `RS256`, `SecretKey`, `BCrypt`, Thu hồi Token & Bảo mật Client)](#vũ-trụ-3-mật-mã-ứng-dụng--jwt-thực-chiến)
4. [VŨ TRỤ 4: Bản đồ Spring Data JPA, Hibernate & Cơ sở dữ liệu (`jakarta.persistence.*` + Flyway)](#vũ-trụ-4-bản-đồ-spring-data-jpa-hibernate--cơ-sở-dữ-liệu)
5. [VŨ TRỤ 5: Tầng Web MVC, Validation, Exception, MapStruct, Lombok & Logging (`@Slf4j`)](#vũ-trụ-5-tầng-web-mvc-validation-exception-mapstruct-lombok--logging-slf4j)
6. [VŨ TRỤ 6: Giao tiếp Nội bộ & Tích hợp Ngoài (Spring Events `AFTER_COMMIT`, MQTT, MinIO, REST Client)](#vũ-trụ-6-giao-tiếp-nội-bộ--tích-hợp-ngoài)
7. [VŨ TRỤ 7: 15 Câu Hỏi Trắc Nghiệm & Phản Biện "Cài Bẫy" (Có Đáp án Giải thích Sâu)](#vũ-trụ-7-15-câu-hỏi-trắc-nghiệm--phản-biện-cài-bẫy)

---

## VŨ TRỤ 1: BẢN ĐỒ PACKAGE & LÕI SPRING FRAMEWORK (IoC, DI, CONFIG, AOP PROXY & `@Transactional`)

### 1.1. Tại sao trong Java lại có rất nhiều dấu `.` khi `import`?
Trong Java, mỗi dấu `.` là một cấp **namespace (package)** giúp tổ chức hàng chục nghìn class của toàn thế giới không bao giờ bị trùng tên (VD: `java.util.Date` khác với `java.sql.Date`).

Ví dụ:
```java
import org.springframework.security.crypto.password.PasswordEncoder;
```
Đọc từ trái sang phải theo kiểu "bóc vỏ hành":
```text
org                        → Tổ chức phi lợi nhuận / mã nguồn mở (ngược của spring.org)
└── springframework        → Hệ sinh thái Spring
    └── security           → Phân hệ Spring Security
        └── crypto         → Nhánh Mật mã / Băm
            └── password   → Nhánh riêng xử lý Mật khẩu
                └── PasswordEncoder  → Interface / Class cuối cùng
```

**3 loại thành phần BẮT BUỘC phải phân biệt khi nhìn dòng `import`:**
1. **Interface của thư viện:** `org.springframework.security.crypto.password.PasswordEncoder` (chỉ là *bản hợp đồng*, không chứa code chạy).
2. **Class triển khai của thư viện:** `org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder` (code chạy thật cài đặt hợp đồng đó).
3. **Class của dự án mình tự viết:** `com.iot.platform.common.security.JwtProvider`.

---

### 1.2. Bản đồ Cây Package Lõi của Spring (`org.springframework.*`)

```text
org.springframework
├── stereotype          → @Component, @Service, @Repository, @Controller (đăng ký Bean)
├── context
│   └── annotation      → @Configuration, @Bean, @Primary, @ConditionalOnMissingBean
├── beans.factory
│   └── annotation      → @Autowired, @Value("${...}"), @Qualifier
├── core.env            → Environment (đọc biến môi trường / application.yaml)
├── transaction
│   └── annotation      → @Transactional (Isolation, Propagation, readOnly, rollbackFor)
├── web                 → Spring Web MVC (DispatcherServlet, @RestController, OncePerRequestFilter)
├── data.jpa            → Spring Data JPA (JpaRepository, @Query, @Modifying)
├── security            → Spring Security (SecurityFilterChain, BCrypt, SecurityContextHolder...)
└── boot                → Spring Boot Auto-Configuration (@SpringBootApplication)
```

---

### 1.3. IoC Container, Bean & Dependency Injection (DI) — Hiểu từ gốc
* **Bean là gì?** Là một đối tượng Java (Object) **do Spring tự `new` và quản lý vòng đời** bên trong "nhà kho" gọi là **ApplicationContext (IoC Container)**. Mặc định mỗi Bean là **Singleton** (cả app chỉ tạo đúng 1 thể hiện duy nhất dùng chung).
* **Cách đăng ký Bean:**
  * Gắn `@Component`, `@Service`, `@Repository`, `@RestController` lên class của mình.
  * Hoặc viết hàm gắn `@Bean` bên trong class `@Configuration` (dùng cho class của thư viện ngoài mà mình không sửa source code được, ví dụ `new BCryptPasswordEncoder()` trong `SecurityConfig.java`).
* **Dependency Injection (Tiêm phụ thuộc — tại sao dự án dùng `private final` + `@RequiredArgsConstructor`):**
  * Thay vì tự `new UserRepository()` bên trong `AuthServiceImpl` (dính chặt, không test được), ta khai báo `private final UserRepository userRepository;` và để Spring **tiêm qua Constructor**:
    1. **Bất biến (`final`) & Chống `NullPointerException`.**
    2. **Phát hiện sớm lỗi phụ thuộc vòng (Circular Dependency):** A cần B, B cần A $\rightarrow$ chết ngay lúc khởi động.
    3. **Siêu dễ viết Unit Test:** Có thể `new SystemServiceImpl(mockRepo, ...)` chạy bằng Mockito chỉ tốn 0.1 giây mà không cần khởi động cả Spring Boot.
* **`@Primary` trong dự án (`JwtCurrentUserProvider.java`):** Khi có 2 class cùng `implements CurrentUserProvider` (`JwtCurrentUserProvider` và `DevCurrentUserProvider`), gắn `@Primary` báo Spring luôn ưu tiên tiêm `JwtCurrentUserProvider`.

---

### 1.4. Cơ chế Nạp Cấu hình: `.env` $\rightarrow$ `application.yaml` $\rightarrow$ `@Value`
Đường đi chuẩn của mọi biến bí mật (`JWT_SECRET`, `DB_HOST`, `GEMINI_API_KEY`, `MQTT_BROKER_URL`) trong `UPJ_Grad_IoT`:

```text
[1] File .env / Biến môi trường Docker/OS
    JWT_SECRET=dev-only-secret-change-me-in-env-file-32-chars-min
             │
             ▼
[2] backend/src/main/resources/application.yaml
    jwt:
      secret: ${JWT_SECRET:dev-only-secret-change-me-in-env-file-32-chars-min}
      access-token-expiration-ms: ${JWT_ACCESS_EXPIRATION_MS:900000}
      refresh-token-expiration-ms: ${JWT_REFRESH_EXPIRATION_MS:604800000}
             │  (Cú pháp ${ENV_VAR:DEFAULT_VALUE}: ưu tiên ENV, thiếu thì lấy giá trị sau dấu ':')
             ▼
[3] JwtProvider.java (Constructor)
    public JwtProvider(@Value("${jwt.secret}") String secret, ...)
```
* **Lưu ý quan trọng:** Spring nhận diện giá trị nhờ chuỗi **`"${jwt.secret}"`** trong `@Value`, **KHÔNG** phụ thuộc tên biến Java `secret` (đổi tên biến thành `String abc` vẫn chạy y hệt).
* **Thứ tự ưu tiên ghi đè cấu hình của Spring Boot (từ cao xuống thấp):**
  1. Tham số dòng lệnh (`--jwt.secret=...`)
  2. Biến môi trường OS / Docker Compose (`JWT_SECRET=...`)
  3. File `application-{profile}.yaml`
  4. File `application.yaml` mặc định trong `src/main/resources/`

---

### 1.5. `@Transactional` & Spring AOP Proxy — Hiểu Sâu Tận Xương Tủy

#### A. Bản chất ACID của Transaction
Một Transaction gom nhiều câu SQL thành **1 đơn vị nguyên tử duy nhất (All-or-Nothing)**:
* **A — Atomicity (Nguyên tử):** Hoặc tất cả thành công $\rightarrow$ `COMMIT`; hoặc 1 lệnh lỗi $\rightarrow$ **TẤT CẢ `ROLLBACK`** (ví dụ 3 lệnh SQL trong 1 `@Transactional`, lệnh 3 ném `RuntimeException` $\rightarrow$ cả lệnh 1 và lệnh 2 đều bị hoàn tác sạch!).
* **C — Consistency (Nhất quán):** Dữ liệu trước và sau transaction luôn thỏa mãn mọi ràng buộc `UNIQUE`, `FK`, `CHECK`.
* **I — Isolation (Cô lập):** Kiểm soát việc 2 transaction chạy song song không đọc/ghi đè dữ liệu dở dang của nhau (PostgreSQL mặc định là `READ COMMITTED`).
* **D — Durability (Bền vững):** Đã `COMMIT` rồi thì dù server mất điện ngay sau đó dữ liệu vẫn còn nguyên trên ổ cứng.

#### B. Spring AOP Proxy hoạt động ngầm thế nào?
Khi bạn gắn `@Transactional` lên `SystemServiceImpl`, Spring **KHÔNG** đưa thẳng đối tượng `SystemServiceImpl` thật cho `SystemController` — mà bọc bên ngoài nó một **"lớp vỏ trung gian" gọi là AOP Proxy**:

```text
SystemController
   │  gọi systemService.create(...)
   ▼
[Spring Transaction Proxy]  ──► 1. Mở kết nối DB, chạy BEGIN TRANSACTION
   │  gọi hàm thật
   ▼
[SystemServiceImpl.create]  ──► 2. Chạy các câu SQL (exists, insert...)
   │
   ├── Thành công ────────────► 3. Proxy chạy COMMIT
   └── Ném RuntimeException ──► 3. Proxy chạy ROLLBACK
```

#### C. 4 thuộc tính quan trọng nhất của `@Transactional`
1. **`readOnly = true` (dùng ở đầu class `SystemServiceImpl` / `SpaceServiceImpl`):**
   * Báo cho Hibernate **tắt Dirty Checking** (không cần giữ bản chụp snapshot entity trong RAM để so sánh thay đổi lúc kết thúc transaction) $\rightarrow$ đọc nhanh hơn, tốn ít RAM hơn.
   * *Lưu ý tinh tế:* `readOnly = true` là **gợi ý tối ưu** cho JPA/Driver, không phải bức tường bảo mật cấm ghi tuyệt đối (với hàm ghi như `create/update/delete` ta gắn đè `@Transactional` tức `readOnly = false`).
2. **`rollbackFor`:**
   * Mặc định Spring chỉ tự rollback với **Unchecked Exception (`RuntimeException`, `Error`)** — ví dụ `AppException extends RuntimeException`.
   * Với **Checked Exception** (`IOException`, `SQLException`...), Spring **KHÔNG** tự rollback trừ khi ghi `@Transactional(rollbackFor = Exception.class)`.
3. **`propagation` (Lan truyền khi hàm A gọi hàm B đều có `@Transactional`):**
   * `REQUIRED` *(mặc định)*: Nếu A đã mở Transaction $\rightarrow$ B dùng chung luôn (B lỗi thì A cũng rollback; A lỗi thì B cũng rollback). Chưa có thì tự tạo mới.
   * `REQUIRES_NEW`: B luôn mở 1 Transaction độc lập mới (tạm treo Transaction của A) — hay dùng để ghi audit log lỗi mà không bị rollback theo A.
4. **`isolation`:** Mặc định `DEFAULT` (dùng mức mặc định của DB — PostgreSQL là `READ_COMMITTED`).

#### D. 3 Cái Bẫy Chết Người khi dùng `@Transactional`
1. **Bẫy 1 — Nuốt Exception (`try/catch` không `throw` lại):** Nếu bắt `Exception` rồi chỉ `log.error(...)` mà không ném lại, Proxy thấy hàm thoát êm đẹp nên vẫn **`COMMIT` dữ liệu dở dang**!
2. **Bẫy 2 — Self-Invocation (Gọi hàm trong cùng 1 class `this.saveOrder()`):** Gọi nội bộ qua `this` sẽ **đi vòng qua AOP Proxy**, nên `@Transactional` đặt trên hàm được gọi **hoàn toàn không có tác dụng**!
3. **Bẫy 3 — Giữ Transaction mở khi gọi mạng ra ngoài (HTTP, MQTT, Google Gemini AI, upload file):** Trong suốt thời gian chờ API ngoài (1–5 giây), kết nối DB (HikariCP Pool thường chỉ có 10–20 kết nối) bị chiếm giữ và lock dòng DB $\rightarrow$ nghẽn cổ chai toàn hệ thống!
   * *Áp dụng chuẩn trong `UPJ_Grad_IoT`:* Gọi **Google Gemini API** nằm **ngoài** `@Transactional`; đẩy cấu hình **MQTT** xuống ESP32 chạy **sau khi DB `COMMIT`** qua Spring Event!

---

## VŨ TRỤ 2: BẢN ĐỒ SPRING SECURITY (`org.springframework.security.*` — TỪ A ĐẾN Z)

### 2.1. Cây Package Toàn cảnh của `org.springframework.security`

```text
org.springframework.security
├── config                          [★ RẤT CAO — CÓ DÙNG]
│   ├── annotation.web.builders     → HttpSecurity
│   ├── annotation.web.configuration→ @EnableWebSecurity
│   ├── annotation.method.configuration → @EnableMethodSecurity
│   └── http                        → SessionCreationPolicy (STATELESS)
│
├── web                             [★ RẤT CAO — CÓ DÙNG]
│   ├── SecurityFilterChain         → Bean khai báo chuỗi cổng bảo mật
│   ├── authentication              → UsernamePasswordAuthenticationFilter, AuthenticationEntryPoint (401)
│   ├── access                      → AccessDeniedHandler (403)
│   └── csrf                        → CsrfFilter (tắt khi dùng Stateless JWT)
│   *(Lưu ý: OncePerRequestFilter nằm ở org.springframework.web.filter, KHÔNG phải security.web!)*
│
├── crypto                          [★ RẤT CAO — CÓ DÙNG]
│   ├── password                    → PasswordEncoder (Interface), DelegatingPasswordEncoder
│   └── bcrypt                      → BCryptPasswordEncoder (Class triển khai)
│
├── core                            [★ RẤT CAO — CÓ DÙNG]
│   ├── Authentication              → Đối tượng chứa thông tin người đã xác thực
│   ├── GrantedAuthority            → Quyền (VD: SimpleGrantedAuthority("ROLE_SUPER_ADMIN"))
│   ├── context                     → SecurityContext, SecurityContextHolder (ThreadLocal)
│   ├── annotation                  → @AuthenticationPrincipal
│   └── userdetails                 → UserDetails, UserDetailsService (dự án mình không dùng luồng này)
│
├── authentication                  [★ RẤT CAO — CÓ DÙNG 1 PHẦN]
│   ├── UsernamePasswordAuthenticationToken → Đóng gói Principal + Authorities (CÓ DÙNG)
│   └── AuthenticationManager / DaoAuthenticationProvider → (DỰ ÁN KHÔNG DÙNG — tự login ở AuthServiceImpl)
│
├── access.prepost & authorization  [★ CAO — CÓ DÙNG]
│   ├── @PreAuthorize / @PostAuthorize → Kiểm tra quyền trên method (dùng ở OTA)
│   └── AuthorizationManager        → Quyết định cho phép / từ chối
│
├── oauth2                          [TRUNG BÌNH — DỰ ÁN KHÔNG DÙNG]
│   ├── client                      → Đăng nhập Google/GitHub
│   └── server.resource / jwt       → OAuth2 Resource Server (dự án dùng JJWT tự viết thay thế)
│
└── saml2 / ldap / cas              [THẤP — SSO DOANH NGHIỆP, KHÔNG DÙNG]
```

---

### 2.2. Kiến trúc Chuỗi Bộ lọc: `SecurityFilterChain` vs. `FilterChain`
```text
HTTP Request từ Trình duyệt / ESP32
      │
      ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    SECURITY FILTER CHAIN (Spring Security)              │
│                                                                         │
│  [1] CorsFilter ──► kiểm tra Origin, trả lời Preflight OPTIONS          │
│         │ (filterChain.doFilter)                                        │
│  [2] CsrfFilter ──► (ĐÃ TẮT vì Stateless JWT Header)                    │
│         │                                                               │
│  [3] JwtAuthenticationFilter (CỦA MÌNH TỰ VIẾT — OncePerRequestFilter)  │
│         ├─ Bóc header "Authorization: Bearer <token>"                   │
│         ├─ Parse & kiểm chữ ký + hạn exp + type == ACCESS               │
│         ├─ Kiểm AccountStatusChecker (JPQL 1 cột users.status)          │
│         ├─ Hợp lệ ──► Nạp UserPrincipal vào SecurityContextHolder       │
│         └─ Lỗi    ──► Dán giấy nhớ request.setAttribute(AUTH_ERROR_CODE)│
│         │ (filterChain.doFilter)                                        │
│  [4] UsernamePasswordAuthenticationFilter (chỉ làm cột mốc vị trí)      │
│         │                                                               │
│  [5] ExceptionTranslationFilter ──► Bắt lỗi từ trạm [6]:                │
│         ├─ Chưa xác thực ──► JwtAuthenticationEntryPoint (401 JSON)     │
│         └─ Thiếu quyền   ──► JwtAccessDeniedHandler      (403 JSON)     │
│         │                                                               │
│  [6] AuthorizationFilter ──► Soi SecurityContextHolder với luật URL:    │
│         ├─ PUBLIC_PATHS (/auth/*, /swagger, /ota/download) ──► CHO QUA  │
│         ├─ /api/v1/admin/** ──► đòi ROLE_SUPER_ADMIN                    │
│         └─ Còn lại          ──► đòi đã xác thực                         │
└────────────────────────────────────┬────────────────────────────────────┘
                                     │ (Hợp lệ 100%)
                                     ▼
                       DispatcherServlet ──► Controller ──► Service
                                     │
                       (Lỗi nghiệp vụ AppException / @Valid ở đây mới
                        được GlobalExceptionHandler @RestControllerAdvice bắt!)
```

**5 Khái niệm nền tảng BẮT BUỘC hiểu tận gốc:**
1. **`SecurityFilterChain` vs `FilterChain`:** `SecurityFilterChain` là **bản danh sách cấu hình các trạm gác** lúc khởi động; `FilterChain` là **băng chuyền thực thi** (`filterChain.doFilter(req, res)` đẩy request sang trạm tiếp theo).
2. **`OncePerRequestFilter`:** Bảo đảm bộ lọc JWT chạy **đúng 1 lần duy nhất** trên mỗi HTTP request (không bị chạy lặp nếu Tomcat forward nội bộ).
3. **`Stateful (Session)` vs `Stateless (JWT)`:** Stateful lưu hồ sơ trong RAM Server (`JSESSIONID`), khó scale; Stateless (`SessionCreationPolicy.STATELESS`) không lưu RAM, mỗi request tự mang thẻ JWT.
4. **`CSRF` vs `CORS`:**
   * **CSRF (Giả mạo yêu cầu liên trang):** Nguy hiểm khi dùng Cookie tự động gửi. Gửi JWT qua header `Authorization: Bearer` thì miễn nhiễm $\rightarrow$ tắt CSRF.
   * **CORS (Chia sẻ tài nguyên khác nguồn):** Trình duyệt chặn JS ở `localhost:5173` gọi sang `localhost:8080`. Backend phải trả giấy phép qua `CorsConfigurationSource` (nhớ request thăm dò `OPTIONS` — **Preflight Request** trước mọi `POST/PUT/DELETE` có header `Authorization`).
5. **`401 Unauthorized` (Authentication — *"Bạn là ai?"*) vs `403 Forbidden` (Authorization — *"Biết bạn rồi nhưng bạn không đủ quyền!"*):**
   * Vì xảy ra ngay ở tầng Filter (trước Controller), `GlobalExceptionHandler` **không bắt được**, nên phải tự viết `JwtAuthenticationEntryPoint` (401) và `JwtAccessDeniedHandler` (403), nhớ set **`StandardCharsets.UTF_8`** để message tiếng Việt không bị vỡ font `ISO-8859-1`.

---

### 2.3. `SecurityContextHolder` & 2 Cách Lấy User Hiện Tại Trong Dự Án
* **`SecurityContextHolder`** sử dụng cơ chế **`ThreadLocal`** của Java: mỗi HTTP Request được Tomcat giao cho 1 Thread riêng, nên `UserPrincipal` cất vào `SecurityContextHolder` của Request A **tuyệt đối không bao giờ bị lẫn** sang Request B đang chạy song song! (Xử lý xong Request, Spring Security tự xóa sạch `ThreadLocal` để tránh rò rỉ dữ liệu sang request kế tiếp dùng lại Thread đó.)
* **2 cách lấy `userId` trong `UPJ_Grad_IoT` (cả 2 đọc cùng 1 `SecurityContextHolder`):**
  1. `@AuthenticationPrincipal UserPrincipal principal` (dùng ở `UserProfileController`).
  2. `currentUserProvider.getRequiredUserId()` (dùng ở `SystemController`, `SpaceController` — cài đặt bởi `JwtCurrentUserProvider` gắn `@Primary`, giúp dễ mock trong Unit Test Controller).

---

### 2.4. RBAC vs. ACL — Đừng Bao Giờ Nhầm!
* **RBAC (Role-Based Access Control — bảng `roles`):** Phân quyền theo **vai trò toàn hệ thống** (`SUPER_ADMIN` vs `USER`). Chỉ trả lời được *"Bạn thuộc nhóm nào?"*, không trả lời được *"Anh A là chủ Nhà 1 nhưng chỉ là khách ở Nhà 2"*.
* **ACL (Access Control List):** Phân quyền chi tiết theo bộ 3 **`(Ai – Tài nguyên nào – Quyền gì)`**.
  * Hiện tại dự án dùng **Ownership-based ACL** (`verifyOwnership` + `AclSecurityServiceImpl` — chống lỗ hổng **IDOR**).
  * Mở rộng chia sẻ nhà nhiều người sau này dùng bảng **`permissions`** đã dự phòng trong DB (không phải thêm Role vào bảng `roles`).

---

## VŨ TRỤ 3: MẬT MÃ ỨNG DỤNG & JWT THỰC CHIẾN

### 3.1. Phân biệt 3 Khái niệm Mật mã Hay Bị Nhầm Nhất

| Kỹ thuật | Chiều | Có khóa bí mật? | Ví dụ & Dùng ở đâu trong `UPJ_Grad_IoT` |
| :--- | :---: | :---: | :--- |
| **Encoding (Mã hóa định dạng)** | 2 chiều (ai cũng dịch ngược được!) | ❌ Không | **Base64URL** cho Header & Payload của JWT — **KHÔNG phải bảo mật!** |
| **Hashing (Hàm băm)** | 1 chiều (không dịch ngược được) | ❌ Không *(hoặc có Salt)* | **SHA-256** (kiểm toàn vẹn file OTA firmware, băm token kích hoạt); **BCrypt** (băm mật khẩu user & `claim_code` của Gateway — có **Salt ngẫu nhiên** chống bảng cầu vồng Rainbow Table, tự làm chậm chống vét cạn, **giới hạn tối đa 72 byte!**). |
| **MAC / Digital Signature (Chữ ký xác thực)** | Xác minh toàn vẹn & nguồn gốc | ✅ Có (`SecretKey` hoặc cặp Private/Public) | **HMAC-SHA256 (`HS256`)** ký JWT trong `JwtProvider.java`, và ký gói tin UDP LAN giữa các ESP32 (kèm số thứ tự chống phát lại Replay Attack). |
| **Encryption (Mã hóa bí mật)** | 2 chiều (chỉ có khóa mới giải mã được) | ✅ Có | **AES / TLS (HTTPS)** bảo mật nội dung đường truyền mạng. |

---

### 3.2. Giải phẫu 1 Chuỗi JWT & Thuật toán `HS256` (Ví dụ từng bước)
Một JWT luôn có 3 phần: **`Header.Payload.Signature` (`aaa.bbb.ccc`)**:
1. **`aaa` (Header):** `{"alg":"HS256","typ":"JWT"}` $\xrightarrow{\text{Base64URL}}$ `eyJhbGci...`
2. **`bbb` (Payload / Claims):** `{"sub":"uuid","username":"hoang","role":"USER","type":"ACCESS","iat":...,"exp":...}` $\xrightarrow{\text{Base64URL}}$ `eyJzdWIi...`
3. **`ccc` (Signature):** `HMAC_SHA256("aaa.bbb", jwt.secret)` $\rightarrow$ `xyz123`

**Tại sao hacker sửa `"role": "USER"` $\rightarrow$ `"SUPER_ADMIN"` bị bắt ngay?**
* Hacker đổi được `bbb` $\rightarrow$ `bbb_hacked`, nhưng **không có `jwt.secret`** nên không tính lại được chữ ký khớp.
* Server chạy `Jwts.parser().verifyWith(key).build().parseSignedClaims(token)`: tự tính lại `HMAC_SHA256("aaa.bbb_hacked", key)` ra `kkk999 ≠ xyz123` $\rightarrow$ ném `JwtException` $\rightarrow$ chặn `401`!

**So sánh `HS256` vs `RS256`:**
* **`HS256` (Đối xứng — 1 khóa `SecretKey`):** Nhanh, gọn, lý tưởng cho **Modular Monolith** như `UPJ_Grad_IoT`.
* **`RS256` (Bất đối xứng — Private Key ký, Public Key kiểm):** Lý tưởng cho **Microservices** (chỉ Auth Service giữ Private Key, các Service khác chỉ cần Public Key để xác thực mà không thể tự đúc token giả).

**Giải mã dòng 39 của `JwtProvider.java`:**
```java
this.key = Keys.hmacShaKeyFor(secret.getBytes(StandardCharsets.UTF_8));
```
* `secret.getBytes(StandardCharsets.UTF_8)`: Đổi chuỗi `String` sang mảng `byte[]` chuẩn UTF-8 cố định trên mọi hệ điều hành (Windows / Linux / Docker).
* `Keys.hmacShaKeyFor(...)`: Đóng gói thành `javax.crypto.SecretKey` và **kiểm tra độ dài tối thiểu 256 bit = 32 byte** (yếu hơn $\rightarrow$ ném `WeakKeyException` lúc khởi động!).

---

### 3.3. Access Token vs. Refresh Token, 4 Chiến lược Thu hồi & Các Lỗ hổng Kinh điển

* **Tại sao phải chia 2 Token (Access 15 phút + Refresh 7 ngày)?**
  * Nếu chỉ dùng 1 token hạn 7 ngày $\rightarrow$ lộ là mất quyền kiểm soát cả tuần.
  * Nếu chỉ dùng 1 token hạn 15 phút $\rightarrow$ 15 phút lại bắt user gõ mật khẩu 1 lần (UX tệ).
  * Kết hợp cả 2: Access Token ngắn hạn đi qua mọi API; Refresh Token dài hạn lưu dấu `jti` trong bảng `refresh_tokens` để thu hồi được, chỉ gửi lên đúng 1 endpoint `/refresh-token` khi cần cấp lại Access Token!
* **4 chiến lược thu hồi JWT trong thực tế:**
  1. *Pure Stateless:* Không lưu gì $\rightarrow$ không thể Logout/Ban ngay lập tức.
  2. *Redis Blacklist:* Khi Logout/Ban, nhét `jti` của Access Token vào Redis kèm **TTL = thời gian sống còn lại** (< 1ms).
  3. *Hybrid DB (Dự án `UPJ_Grad_IoT`):* Lưu `jti` + `revoked` của Refresh Token trong PostgreSQL; Access Token không lưu DB nhưng `JwtAuthenticationFilter` đọc 1 cột `users.status` để Admin khóa là chặn ngay mà **không cần dựng thêm Redis**.
  4. *Refresh Token Rotation:* Mỗi lần refresh thì hủy Refresh Token cũ và cấp cái mới (chống *Reuse*, nhưng phức tạp hơn khi nhiều tab mở song song; dự án dùng *non-rotating*).
* **4 lỗ hổng Auth kinh điển & Cách dự án đã phòng thủ:**
  1. **Token Substitution (Lấy Refresh Token gọi API):** Chặn bằng claim `"type": "ACCESS" | "REFRESH"`.
  2. **User Enumeration (Dò tài khoản tồn tại):** Sai username hay sai mật khẩu đều trả chung `401 AUTH_INVALID_CREDENTIALS`; chỉ báo `AUTH_ACCOUNT_LOCKED` sau khi đã khớp mật khẩu.
  3. **Race Condition đăng ký trùng:** Dùng `saveAndFlush(user)` trong `try/catch (DataIntegrityViolationException)` trả `409 CONFLICT` thay vì `500`.
  4. **XSS đánh cắp Refresh Token trong `localStorage`:** Trade-off đồ án (demo HTTP/LAN nội bộ + API REST đa nền tảng); hướng nâng cấp chuẩn Production là **`HttpOnly; Secure; SameSite=Strict` Cookie** cho Refresh Token + chỉ giữ Access Token trong **RAM**.

---

## VŨ TRỤ 4: BẢN ĐỒ SPRING DATA JPA, HIBERNATE & CƠ SỞ DỮ LIỆU

### 4.1. Cây Package JPA & Spring Data
```text
jakarta.persistence (Chuẩn JPA — Interface/Annotation)
├── @Entity, @Table, @Id, @GeneratedValue, @Column, @MappedSuperclass
├── @Enumerated(EnumType.STRING)   → LUÔN dùng STRING, cấm dùng ORDINAL (0,1,2)!
└── @ManyToOne, @OneToMany, @JoinColumn, FetchType (LAZY / EAGER)

org.hibernate.annotations (Cài đặt cụ thể của Hibernate)
└── @CreationTimestamp, @UpdateTimestamp, @JdbcTypeCode(SqlTypes.JSON) (cho JSONB PostgreSQL)

org.springframework.data.jpa (Lớp trừu tượng Repository của Spring)
├── repository.JpaRepository<Entity, ID>
├── repository.Query               → JPQL (tên Entity/field Java) hoặc nativeQuery = true (SQL thật)
├── repository.Modifying           → BẮT BUỘC khi @Query là UPDATE/DELETE (+ phải nằm trong @Transactional)
└── domain.Pageable / Page<T>      → Phân trang & Sắp xếp (luôn lọc Sort bằng Whitelist!)
```

### 4.2. 6 Nguyên tắc Sống Còn khi làm việc với JPA / PostgreSQL
1. **4 trạng thái vòng đời Entity:** `Transient` (mới `new`) $\rightarrow$ `Managed` (Hibernate đang theo dõi trong Persistence Context, sửa field tự động `UPDATE` khi commit — lý do MapStruct `@MappingTarget` chạy mượt!) $\rightarrow$ `Detached` (đã rời Transaction) $\rightarrow$ `Removed` (đã `delete`).
2. **ID-based (`UUID systemId`) vs `@ManyToOne(EAGER)` (`User` $\rightarrow$ `Role`):**
   * Nghiệp vụ lớn (`System`–`Space`, `Space`–`Device`) $\rightarrow$ lưu **ID thuần** để tránh `LazyInitializationException`, vòng lặp JSON vô hạn và query JOIN nặng.
   * Bảng danh mục siêu nhỏ luôn đọc kèm 100% (`User`–`Role`) $\rightarrow$ `@ManyToOne(EAGER)` rất gọn.
3. **Bệnh N+1 Query & Quy tắc Vàng:**
   * *Triệu chứng:* 1 câu lấy N dòng cha + N câu phụ bên trong vòng lặp `for`/`.map()`.
   * *Cách diệt chuẩn:* **Cấm tuyệt đối gọi Repository trong vòng lặp!** Luôn: *Gom ID $\rightarrow$ 1 câu batch `IN (...) + GROUP BY` $\rightarrow$ đổ vào `HashMap` $\rightarrow$ tra RAM $O(1)$*.
4. **Scalar Projection (`SELECT u.status FROM User u WHERE u.id = :id`):** Khi hot-path chỉ cần 1 cột, viết JPQL lấy đúng 1 cột đó — không kéo cả Entity + JOIN quan hệ `EAGER`.
5. **`save()` vs `saveAndFlush()`:** `save()` có thể hoãn chạy SQL tới cuối Transaction; `saveAndFlush()` ép đẩy SQL xuống DB ngay lập tức (dùng khi cần bắt ngay `DataIntegrityViolationException` trong khối `try/catch`).
6. **Flyway Migration (`ddl-auto: validate`):** Tắt Hibernate tự sửa bảng; mọi thay đổi cấu trúc DB đi qua file SQL đánh số phiên bản (`V1__...`, `V2__...`) — **tuyệt đối không sửa file migration cũ đã chạy**.

---

## VŨ TRỤ 5: TẦNG WEB MVC, VALIDATION, EXCEPTION, MAPSTRUCT, LOMBOK & LOGGING

### 5.1. Vòng đời 1 HTTP Request trong Spring Web MVC (`DispatcherServlet`)
```text
HTTP Request ──► [SecurityFilterChain] ──► DispatcherServlet (Cổng lễ tân trung tâm)
                                                  │
                 ┌────────────────────────────────┘
                 ▼
  1. HandlerMapping: tìm đúng Controller & hàm khớp URL + HTTP Method
  2. Jackson (ObjectMapper): chuyển JSON body → Request DTO Java
  3. Bean Validation (@Valid): kiểm tra @NotBlank, @Size, @Email, @DecimalMin...
     └─ Nếu sai → ném MethodArgumentNotValidException → GlobalExceptionHandler (400 JSON)
  4. Controller (Mỏng — 3 dòng) → gọi Service (Dày — @Transactional) → gọi Repository
  5. Jackson: chuyển ApiResponse<ResponseDTO> Java → JSON trả về Client
```

### 5.2. Bộ Công cụ Xương Sống Của Backend Hiện Đại
* **Bean Validation (`jakarta.validation.constraints.*`):** Phòng thủ đa tầng cùng Frontend — chặn dữ liệu sai (như mật khẩu > 72 byte của BCrypt) ngay tại cửa Controller trước khi chạm Service.
* **`@RestControllerAdvice` (`GlobalExceptionHandler`):** Trạm bắt lỗi tập trung cho toàn bộ Controller/Service (`AppException`, `MethodArgumentNotValidException`, `Exception`), biến mọi lỗi thành khung `ErrorResponse` thống nhất `{ code, message, path, requestId }`. *(Nhớ ranh giới: KHÔNG bắt được lỗi xảy ra ở Filter Security!)*
* **MapStruct (`@Mapper(componentModel = "spring")`):** Sinh code chuyển đổi Entity $\leftrightarrow$ DTO ngay lúc biên dịch (Compile-time) — tốc độ ngang gọi getter/setter thuần, không dùng Reflection chậm, báo lỗi ngay nếu gõ sai tên field (`@Mapping`, `@MappingTarget`).
* **Lombok (`@Getter`, `@Setter`, `@Builder`, `@SuperBuilder`, `@Builder.Default`, `@RequiredArgsConstructor`, `@Slf4j`):** Sinh code lặp lúc biên dịch, giúp class sạch sẽ.
* **SLF4J (`@Slf4j` — Simple Logging Facade for Java):** Thay thế hoàn toàn `System.out.println`:
  * Có 4 cấp độ (`debug`, `info`, `warn`, `error`) bật/tắt theo môi trường Dev/Prod.
  * Tự in timestamp mili-giây, tên Thread, tên Class và ghi ra file log.
  * Cú pháp `{}` (`log.debug("User {}", id)`) chỉ ghép chuỗi khi cấp log đó được bật $\rightarrow$ tối ưu CPU/RAM.

---

## VŨ TRỤ 6: GIAO TIẾP NỘI BỘ & TÍCH HỢP NGOÀI TRONG `UPJ_Grad_IoT`

1. **Spring Events + `@TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)`:**
   * Giải quyết bài toán **tách liên kết giữa các module** trong Modular Monolith và **tránh gửi tin nhắn ra ngoài khi DB chưa chắc đã commit**:
     * Ví dụ: `ruleengine` lưu luật mới xong $\rightarrow$ phát sự kiện nội bộ $\rightarrow$ `device` chỉ bắn bản tin MQTT xuống ESP32 **SAU KHI** PostgreSQL đã `COMMIT` thành công!
2. **MQTT (`Eclipse Paho` $\leftrightarrow$ `Mosquitto` $\leftrightarrow$ `ESP32 PubSubClient`):**
   * Mô hình Publish/Subscribe phi đồng bộ: tách biệt luồng thiết bị biên (Telemetry/LWT/Command/Config/Sync) với luồng HTTP REST của người dùng.
3. **Object Storage (`MinIO` — tương thích chuẩn S3):**
   * Không lưu file nhị phân `.bin` firmware vào PostgreSQL (làm phình DB, chậm backup), mà lưu file trong MinIO và chỉ lưu metadata + `storage_key` + `checksum_sha256` trong bảng `ota_firmwares`.
4. **External HTTP Client (`Google Gemini REST API`):**
   * Gọi ra ngoài **ngoài `@Transactional`**, ép `responseMimeType: application/json` + `responseSchema` (kèm `enum` từ DB), có giới hạn retry (1 lần tự sửa lỗi), và giữ mô hình **2 pha (Preview $\rightarrow$ Confirm)** để con người kiểm duyệt trước khi ghi DB.

---

## VŨ TRỤ 7: 15 CÂU HỎI TRẮC NGHIỆM & PHẢN BIỆN "CÀI BẪY" (TỰ KIỂM TRA)

Hãy tự chọn đáp án trong đầu trước khi mở phần giải đáp ngay bên dưới!

1. **(`@Transactional`)** Một hàm `@Transactional` chạy 3 lệnh SQL. Lệnh thứ 3 gặp `RuntimeException` và được bọc trong `try { ... } catch (Exception e) { log.error(...); }` (không ném lại). Kết quả DB ra sao?
2. **(`@Transactional`)** Trong cùng 1 class `OrderService`, hàm `public void a()` (không có `@Transactional`) gọi `this.b()` (có `@Transactional`). Transaction có được mở cho `b()` không?
3. **(Spring Security)** Request gọi `/api/v1/systems` với Access Token hết hạn. Vì sao `GlobalExceptionHandler` (`@RestControllerAdvice`) **không** bắt được lỗi hết hạn này?
4. **(Spring Security)** Phân biệt cực nhanh: User đã đăng nhập với vai trò `USER` nhưng gọi `GET /api/v1/admin/users` sẽ nhận mã HTTP **401** hay **403**, và class nào trả về JSON đó?
5. **(JWT)** Một hacker giải mã Base64 phần Payload của Access Token, đọc được `"role": "USER"` rồi sửa thành `"SUPER_ADMIN"` và mã hóa Base64 lại gửi lên Server. Chuyện gì xảy ra?
6. **(JWT)** Vì sao trong `JwtProvider.java`, cả Access Token và Refresh Token đều ký bằng `jwt.secret` nên ta **bắt buộc** phải nhúng thêm claim `"type": "ACCESS" | "REFRESH"`?
7. **(JWT & Bảo mật)** Vì sao `Keys.hmacShaKeyFor(secret.getBytes(StandardCharsets.UTF_8))` phải truyền rõ `StandardCharsets.UTF_8`, và điều gì xảy ra nếu `JWT_SECRET` chỉ dài 10 ký tự?
8. **(Auth)** Tại sao bảng `refresh_tokens` chỉ lưu `id (jti)`, `user_id`, `expires_at`, `revoked` mà **không** lưu nguyên chuỗi Refresh Token?
9. **(Auth & Admin)** Nếu Admin khóa tài khoản của User A (`BANNED`) khi Access Token của A vẫn còn hạn 10 phút nữa, User A có gọi API được trong 10 phút đó không? Nhờ cơ chế nào?
10. **(Auth Security)** Tại sao `RegisterRequest` và `ChangePasswordRequest` lại chặn mật khẩu tối đa **72 ký tự**?
11. **(JPA)** Tại sao ở `User.java` lại dùng `@Enumerated(EnumType.STRING)` thay vì mặc định `ORDINAL`, và tại sao `User` dùng `@ManyToOne(EAGER) Role` còn `Space` chỉ lưu `UUID systemId`?
12. **(JPA)** Viết `@Query("UPDATE RefreshToken rt SET rt.revoked = true WHERE rt.userId = :id")` mà quên gắn `@Modifying` thì chuyện gì xảy ra?
13. **(Concurrency)** Trong `AuthServiceImpl.register()`, tại sao đã có `if (existsByUsername(...))` rồi mà vẫn phải gọi `saveAndFlush(user)` thay vì `save(user)`?
14. **(CORS / CSRF)** Tại sao dự án tắt CSRF mà vẫn an toàn, nhưng lại bắt buộc phải cấu hình CORS (kể cả method `OPTIONS`)?
15. **(Frontend Security)** Tại sao lưu Refresh Token ở `localStorage` lại có rủi ro bảo mật? Hướng nâng cấp chuẩn Production là gì?

---

### ✅ ĐÁP ÁN & GIẢI THÍCH NHANH

1. **Lệnh 1 và 2 vẫn bị `COMMIT` (KHÔNG rollback)!** Vì bạn đã nuốt Exception trong `catch`, AOP Proxy tưởng hàm chạy thành công. Muốn rollback phải `throw` lại.
2. **KHÔNG!** Vì gọi nội bộ `this.b()` đi vòng qua Spring AOP Proxy (lỗi *Self-Invocation*).
3. Vì lỗi JWT xảy ra ngay ở tầng **Filter** (`JwtAuthenticationFilter`), chạy **trước** `DispatcherServlet` và Controller; `GlobalExceptionHandler` chỉ bắt lỗi phát sinh từ Controller trở vào.
4. **403 Forbidden**, do **`JwtAccessDeniedHandler`** trả về (vì đã xác thực danh tính rồi nhưng thiếu quyền `ROLE_SUPER_ADMIN`).
5. **Bị chặn 401 ngay tại `parseClaims`!** Hacker không có `jwt.secret` để tính lại phần `Signature` khớp với Payload mới $\rightarrow$ JJWT ném `SignatureException`.
6. Để chống **Token Substitution**: ngăn kẻ xấu lấy Refresh Token (hạn 7 ngày) gắn vào header `Bearer` giả làm Access Token đi gọi API nghiệp vụ.
7. `UTF_8` đảm bảo cùng 1 chuỗi tạo ra đúng 1 mảng `byte[]` giống nhau trên cả Windows lẫn Docker Linux. Nếu secret < 32 byte (256 bit), JJWT ném **`WeakKeyException`** ngay lúc khởi động app.
8. Nhẹ DB và an toàn hơn (lộ DB cũng không lộ nguyên chuỗi JWT đã ký); chỉ cần đối chiếu khóa chính `jti` + cờ `revoked` là đủ vô hiệu hóa Refresh Token.
9. **KHÔNG gọi được — bị chặn ngay lập tức (`401 AUTH_ACCOUNT_LOCKED`)!** Nhờ `JwtAuthenticationFilter` gọi `AccountStatusChecker` (chạy câu JPQL 1 cột `findStatusById(userId)`) ở mỗi request.
10. Vì thuật toán **BCrypt** chỉ xử lý tối đa **72 byte**; truyền dài hơn trong Spring Security sẽ ném `IllegalArgumentException` $\rightarrow$ lỗi `500`.
11. `STRING` chống lệch nghĩa dữ liệu khi thêm/đổi vị trí enum. `User` dùng `@ManyToOne(EAGER) Role` vì bảng `roles` siêu nhỏ và 100% lúc đọc User đều cần tên Role; `Space` dùng `UUID systemId` để tránh `LazyInitializationException`, vòng lặp JSON và JOIN nặng.
12. Spring Data JPA ném lỗi **`InvalidDataAccessApiUsageException`** lúc chạy vì `@Query` mặc định chỉ cho phép `SELECT` (và nhớ hàm `@Modifying` phải nằm trong `@Transactional`).
13. Chống **Race Condition** khi 2 request đăng ký trùng `username` cùng mili-giây vượt qua bước `exists`: `saveAndFlush` ép chạy `INSERT` ngay trong khối `try` để `catch (DataIntegrityViolationException)` bắt được và trả `409 CONFLICT` thay vì `500`.
14. Tắt CSRF được vì dùng JWT gắn thủ công ở header `Authorization: Bearer` (trình duyệt không tự gửi như Cookie). Phải bật CORS (có `OPTIONS` Preflight) để trình duyệt cho phép Frontend (`5173`) gọi sang Backend (`8080`) khác Origin.
15. Rủi ro **XSS** (mã độc JS đọc được `localStorage`). Chuẩn Production: chuyển Refresh Token sang **`HttpOnly; Secure; SameSite=Strict` Cookie** và chỉ giữ Access Token trong **RAM**.

---

## VŨ TRỤ 8: BẢN ĐỒ CÁC FILE CẤU HÌNH BUILD & HẠ TẦNG CỦA MONOREPO

### 8.1. Nhóm Cấu hình FRONTEND (`frontend/`)
* **`package.json`:** "Giấy khai sinh" của dự án Node/React: chứa `scripts` (`dev`, `build`, `test`, `lint`, `type-check`) và tách 2 nhóm thư viện:
  * `dependencies`: đóng gói vào bản chạy thật trên trình duyệt (`react`, `axios`, `zustand`, `react-router-dom`, `esptool-js`, `lucide-react`).
  * `devDependencies`: chỉ dùng lúc dev & test, **không** đưa lên trình duyệt user (`vite`, `typescript`, `tailwindcss`, `vitest`, `msw`, `eslint`, `prettier`).
* **`vite.config.ts` (53 dòng):** Cấu hình đồng thời **Vite** (dev server + build ra `dist/`) và **Vitest** (Unit Test):
  * `plugins: [react(), tailwindcss(), removeMswFromDistPlugin()]` — plugin tự viết `removeMswFromDistPlugin()` chạy ở `closeBundle()` tự xóa `dist/mockServiceWorker.js` để không lọt file mock API lên Production.
  * `test`: chạy trên `jsdom` (giả lập DOM trình duyệt) và **khóa sàn độ phủ test tối thiểu 60%** (`lines`, `statements`, `functions`, `branches`).
* **`tsconfig.json`:** Cấu hình trình kiểm tra kiểu TypeScript (`tsc`), tách `tsconfig.app.json` (code trình duyệt `src/`) và `tsconfig.node.json` (file config chạy trên Node như `vite.config.ts`).

### 8.2. Nhóm Cấu hình BACKEND (`backend/`)
* **`pom.xml`:** Tương đương `package.json` của **Maven (Java)**: chốt `Spring Boot 4.0.5`, `Java 21`, toàn bộ dependencies (`webmvc`, `data-jpa`, `security`, `jjwt`, `mapstruct`, `lombok`, `paho-mqtt`, `minio`, `postgresql`), plugin `spotless` (format code) và `jacoco` (đo coverage tối thiểu `60%`).
* **`application.yaml` (90 dòng):** "Bảng điều khiển trung tâm" lúc Spring Boot khởi động:
  * `spring.data.web.pageable`: `default-page-size: 20`, **`max-page-size: 100`** (chặn client gửi `?size=1000000` gây tràn RAM Server).
  * **`spring.jpa.hibernate.ddl-auto: validate`:** Cấm Hibernate tự tạo/sửa bảng DB, giao toàn quyền lược đồ cho **Flyway**; lúc khởi động Hibernate chỉ kiểm tra Entity Java có khớp bảng PostgreSQL thật không.
  * `spring.flyway`: tự chạy các file SQL đánh số phiên bản trong `classpath:db/migration`.
  * Toàn bộ kết nối ngoài (`datasource`, `mqtt`, `jwt`, `gemini`, `minio`) dùng cú pháp `${BIẾN_MÔI_TRƯỜNG:GIÁ_TRỊ_MẶC_ĐỊNH}`.

### 8.3. Nhóm Cấu hình FIRMWARE (`firmware/`)
* **`platformio.ini`:** Tương đương `pom.xml` / `package.json` của **ESP32 (C++)**, chia 2 môi trường:
  * `[env:esp32dev]`: build nạp mạch thật (`arduino`, `littlefs`, `partitions.csv`, `ArduinoJson 7`, `PubSubClient`, `DHT`, `ESP32Servo`, `post:copy_firmware.py` tự copy `.bin` sang Frontend).
  * **`[env:native]`:** Dùng `platform = native` + `test_framework = unity` để chạy **Unit Test C++ thuần (`pio test -e native`) ngay trên máy tính mà không cần cắm mạch ESP32 thật**.
* **`partitions.csv`:** Bản đồ chia 4MB bộ nhớ Flash của ESP32 thành 6 phân vùng: `nvs`, `otadata`, **`app0` & `app1`** (2 phân vùng OTA luân phiên — lỗi tự rollback), **`prov`** (4KB nhận cấu hình ban đầu qua Web Serial), và `spiffs` (mount bằng **LittleFS** lưu `config.json`, `rules.json`, `offline_queue.jsonl`).

### 8.4. Nhóm Cấu hình HẠ TẦNG & DOCKER (`Dockerfile`, `docker-compose.yml`, `.env`)
* **`backend/Dockerfile` — Kỹ thuật Multi-stage Build 2 tầng:**
  * *Stage 1 (`21-jdk-alpine AS builder`):* Dùng **JDK** (có `javac` + Maven) build ra `app.jar`. Copy `pom.xml` trước `src/` để **tận dụng Docker Layer Cache** (sửa code Java không phải tải lại thư viện Maven).
  * *Stage 2 (`21-jre-alpine`):* Chỉ dùng **JRE** siêu nhẹ, copy duy nhất `app.jar` từ Stage 1 $\rightarrow$ giảm dung lượng image hàng trăm MB và bảo mật hơn.
* **`frontend/Dockerfile`:** Copy `package.json` trước để cache `npm install`, chạy Vite kèm cờ **`--host`** (lắng nghe `0.0.0.0` để bên ngoài container truy cập được cổng `5173`).
* **`docker-compose.yml` & `.env`:**
  * Gắn các container vào chung mạng `iot-shared-network` $\rightarrow$ bên trong Docker, Backend gọi DB bằng tên container **`DB_HOST: iot-postgres`** (không dùng `localhost` vì `localhost` bên trong container là chính container Backend).
  * `.env` giữ toàn bộ bí mật (`JWT_SECRET`, `POSTGRES_PASSWORD`, `GEMINI_API_KEY`...) và nằm trong `.gitignore` để tuyệt đối không lộ lên Git.

