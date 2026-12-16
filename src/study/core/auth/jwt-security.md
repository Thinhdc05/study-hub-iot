# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `JwtProvider.java` & `JwtAuthenticationFilter.java`

Hai lớp này nằm trong gói dùng chung `com.iot.platform.common.security` (B01), tạo thành xương sống của cơ chế xác thực JWT lai: `JwtProvider` phụ trách ký, giải mã và phân biệt `ACCESS` / `REFRESH` token thuần túy trên claim (không đụng DB), còn `JwtAuthenticationFilter` đứng gác đầu mỗi HTTP request để xác minh Bearer token và kiểm tra trạng thái khóa tài khoản tức thì qua `AccountStatusChecker`.

---

## 1. `JwtProvider.java` — Ký đối xứng HMAC-SHA, gắn `jti` & đọc Claims

`JwtProvider` nhận khóa bí mật và thời hạn token từ `application.yml` (`@Value`), dựng `SecretKey` một lần khi khởi tạo Bean, và cung cấp các hàm sinh/đọc token cho `AuthServiceImpl` và `JwtAuthenticationFilter`.

```java
// Nằm ở gói dùng chung `com.iot.platform.common.security` để `SecurityConfig`, `JwtAuthenticationFilter` và `AuthServiceImpl` cùng dùng mà không gây phụ thuộc vòng giữa các module.
package com.iot.platform.common.security;

// ============================================================================
// CỤM IMPORT 1: Java chuẩn & javax.crypto
// Phục vụ mã hóa chuỗi secret thành mảng byte UTF-8, xử lý thời gian `Instant`/`Date`, UUID và khóa bí mật HMAC.
// ============================================================================
import java.nio.charset.StandardCharsets; // Cung cấp chuẩn mã hóa `StandardCharsets.UTF_8` khi chuyển chuỗi `jwt.secret` sang `byte[]`, đảm bảo khóa sinh ra đồng nhất trên mọi hệ điều hành.
import java.time.Instant; // Lấy mốc thời gian hiện tại theo chuẩn UTC (`Instant.now()`) và cộng thêm mili-giây hết hạn để tính `iat` và `exp` không phụ thuộc múi giờ.
import java.util.Date; // Kiểu ngày giờ bắt buộc mà builder của thư viện `jjwt` (`issuedAt`, `expiration`) nhận vào, được chuyển đổi từ `Instant` qua `Date.from(...)`.
import java.util.UUID; // Kiểu định danh duy nhất 128-bit đại diện cho `userId` (claim `sub`) và mã phiên `jti` (claim `id` của Refresh Token).
import javax.crypto.SecretKey; // Giao diện đại diện khóa bí mật đối xứng dùng chung cho cả quá trình ký (sign) và xác thực chữ ký (verify) HMAC-SHA.

// ============================================================================
// CỤM IMPORT 2: Spring Framework
// Đọc cấu hình từ `application.yml` và đăng ký Bean trong Spring IoC Container.
// ============================================================================
import org.springframework.beans.factory.annotation.Value; // Annotation tiêm các giá trị cấu hình `jwt.secret`, `jwt.access-token-expiration-ms`, `jwt.refresh-token-expiration-ms` từ `application.yml` hoặc biến môi trường.
import org.springframework.stereotype.Component; // Đánh dấu `JwtProvider` là một Spring Bean singleton để có thể tiêm vào `JwtAuthenticationFilter` và `AuthServiceImpl`.

// ============================================================================
// CỤM IMPORT 3: Thư viện `io.jsonwebtoken` (`jjwt` 0.12.5)
// ============================================================================
import io.jsonwebtoken.Claims; // Đối tượng ánh xạ các cặp key-value trong phần payload của JWT sau khi giải mã thành công.
import io.jsonwebtoken.JwtException; // Lớp ngoại lệ gốc của `jjwt` khi token hết hạn, sai chữ ký hoặc sai định dạng (được tham chiếu trong Javadoc của `parseClaims`).
import io.jsonwebtoken.Jwts; // Lớp entry-point của `jjwt` 0.12.x cung cấp `Jwts.builder()` để tạo JWT và `Jwts.parser()` để kiểm tra chữ ký và đọc payload.
import io.jsonwebtoken.security.Keys; // Lớp tiện ích cung cấp `Keys.hmacShaKeyFor(...)` tự động chọn thuật toán HMAC-SHA (`HS256`/`HS384`/`HS512`) dựa theo độ dài mảng byte của `secret`.

/**
 * Sinh/parse/validate JWT access & refresh token — theo docs/04-contract.md muc 3.1
 * (access token expires_in = 900s). Khong query DB — chi lam viec voi claim trong token.
 * B02 (Auth Backend) dung class nay de sinh token khi login/refresh thanh cong.
 */
@Component // Đăng ký `JwtProvider` làm Spring singleton bean lúc khởi động ứng dụng để tái sử dụng `SecretKey` đã dựng sẵn.
public class JwtProvider { // Khai báo lớp tiện ích JWT thuần túy không truy vấn DB, chịu trách nhiệm tạo mới, xác minh và trích xuất claim từ token.

    // ========================================================================
    // CỤM HẰNG SỐ ĐỊNH DANH CLAIM & LOẠI TOKEN
    // Chuẩn hóa tên key trong JSON payload của JWT để tránh gõ sai chuỗi rải rác nhiều nơi.
    // ========================================================================
    private static final String CLAIM_USERNAME = "username"; // Tên custom claim lưu `username` trong payload, giúp dựng `UserPrincipal` ở Filter mà không cần truy vấn DB.
    private static final String CLAIM_ROLE = "role"; // Tên custom claim lưu vai trò (`"USER"` / `"SUPER_ADMIN"`) phục vụ phân quyền RBAC trên mỗi request.
    private static final String CLAIM_TYPE = "type"; // Tên custom claim phân biệt mục đích sử dụng của token là gọi API (`ACCESS`) hay làm mới phiên (`REFRESH`).
    private static final String TYPE_ACCESS = "ACCESS"; // Giá trị hằng số của `CLAIM_TYPE` dành riêng cho Access Token ngắn hạn.
    private static final String TYPE_REFRESH = "REFRESH"; // Giá trị hằng số của `CLAIM_TYPE` dành riêng cho Refresh Token dài hạn.

    // ========================================================================
    // CỤM THUỘC TÍNH CẤU HÌNH BẤT BIẾN (`private final`)
    // ========================================================================
    private final SecretKey key; // Khóa HMAC-SHA được tạo một lần duy nhất trong constructor từ `jwt.secret`, dùng xuyên suốt để ký và xác minh chữ ký JWT.
    private final long accessTokenExpirationMs; // Thời gian sống của Access Token tính bằng mili-giây (theo hợp đồng mặc định `900000` ms = 15 phút).
    private final long refreshTokenExpirationMs; // Thời gian sống của Refresh Token tính bằng mili-giây (mặc định 7 ngày = `604800000` ms).

    // Constructor duy nhất nhận các tham số cấu hình JWT từ `application.yml` / biến môi trường thông qua `@Value`:
    public JwtProvider(
            @Value("${jwt.secret}") String secret, // Tiêm chuỗi khóa bí mật từ key cấu hình `jwt.secret`; yêu cầu tối thiểu 32 byte để đạt chuẩn bảo mật HMAC-SHA.
            @Value("${jwt.access-token-expiration-ms}") long accessTokenExpirationMs, // Tiêm thời hạn Access Token (mili-giây) từ key `jwt.access-token-expiration-ms`.
            @Value("${jwt.refresh-token-expiration-ms}") long refreshTokenExpirationMs) { // Tiêm thời hạn Refresh Token (mili-giây) từ key `jwt.refresh-token-expiration-ms`.
        // Chuyển chuỗi `secret` sang mảng byte UTF-8 rồi tạo `SecretKey`: nếu `secret` >= 48 byte sẽ dùng `HS384`, còn < 32 byte sẽ ném `WeakKeyException` ngay lúc khởi động app.
        this.key = Keys.hmacShaKeyFor(secret.getBytes(StandardCharsets.UTF_8));
        // Lưu giữ cấu hình thời hạn Access Token (ms) vào biến `final` để dùng khi gọi `generateAccessToken` và `getAccessTokenExpirationSeconds`.
        this.accessTokenExpirationMs = accessTokenExpirationMs;
        // Lưu giữ cấu hình thời hạn Refresh Token (ms) vào biến `final` để dùng khi gọi `generateRefreshToken`.
        this.refreshTokenExpirationMs = refreshTokenExpirationMs;
    }

    // ========================================================================
    // CỤM HÀM SINH TOKEN (`generateAccessToken`, `generateRefreshToken`)
    // ========================================================================

    // Hàm công khai sinh Access Token ngắn hạn: truyền `type = TYPE_ACCESS` và `jti = null` vì Access Token không lưu bảng `refresh_tokens`.
    public String generateAccessToken(UUID userId, String username, String role) {
        // Ủy quyền cho hàm nội bộ `buildToken` tạo chuỗi JWS với thời hạn `accessTokenExpirationMs` và không gắn `jti`.
        return buildToken(userId, username, role, TYPE_ACCESS, accessTokenExpirationMs, null);
    }

    // Overload tiện ích sinh Refresh Token khi caller không cần biết trước `jti` (thường dùng trong test hoặc các kịch bản không cần truyền sẵn khóa chính):
    public String generateRefreshToken(UUID userId, String username, String role) {
        // Tự sinh ngẫu nhiên một `UUID.randomUUID()` rồi gọi sang overload 4 tham số bên dưới.
        return generateRefreshToken(userId, username, role, UUID.randomUUID());
    }

    /**
     * @param jti dinh danh rieng cua refresh token (dung lam khoa chinh bang {@code refresh_tokens}
     *     de B02 ho tro thu hoi qua /auth/logout) - goi ham nay khi can biet truoc jti de luu DB
     *     truoc khi tra token ve client.
     */
    // Overload được `AuthServiceImpl.login()` gọi trực tiếp: nhận `jti` đã tạo sẵn để gắn vào JWT đồng bộ 1-1 với khóa chính bảng `refresh_tokens`:
    public String generateRefreshToken(UUID userId, String username, String role, UUID jti) {
        // Ủy quyền cho `buildToken` với `type = TYPE_REFRESH`, thời hạn dài `refreshTokenExpirationMs` và mã định danh `jti` truyền vào.
        return buildToken(userId, username, role, TYPE_REFRESH, refreshTokenExpirationMs, jti);
    }

    // ========================================================================
    // CỤM HÀM GIẢI MÃ & TRÍCH XUẤT CLAIMS
    // ========================================================================

    /** Lay claim `jti` chuan cua JWT - chi co gia tri voi refresh token (xem {@link #generateRefreshToken}). */
    // Hàm trích xuất định danh phiên `UUID jti` từ đối tượng `Claims` đã giải mã của Refresh Token:
    public UUID getJti(Claims claims) {
        // Đọc claim chuẩn `jti` qua `claims.getId()` rồi ép từ chuỗi ký tự sang đối tượng `java.util.UUID` để truy vấn bảng `refresh_tokens`.
        return UUID.fromString(claims.getId());
    }

    // Hàm quy đổi thời hạn sống của Access Token từ mili-giây sang giây (`expiresIn = 900`) đúng chuẩn hợp đồng `LoginResponse` và `RefreshTokenResponse`:
    public long getAccessTokenExpirationSeconds() {
        // Thực hiện phép chia nguyên cho `1000` để đổi mili-giây sang giây theo đúng đơn vị OAuth2/JWT `expires_in`.
        return accessTokenExpirationMs / 1000;
    }

    /** @throws JwtException neu token het han/sai chu ky/sai dinh dang. */
    // Hàm giải mã chuỗi JWT và xác minh đồng thời chữ ký HMAC-SHA lẫn thời gian hết hạn `exp` theo API `jjwt` 0.12.x:
    public Claims parseClaims(String token) {
        // Khởi tạo parser với khóa `key`, gọi `parseSignedClaims(token)` để kiểm tra chữ ký + `exp`, rồi lấy phần payload `Claims` (ném `ExpiredJwtException` hoặc `JwtException` nếu lỗi).
        return Jwts.parser().verifyWith(key).build().parseSignedClaims(token).getPayload();
    }

    // Hàm kiểm tra token đã giải mã có phải là Access Token (`type == "ACCESS"`) hay không:
    public boolean isAccessToken(Claims claims) {
        // Đặt hằng số `TYPE_ACCESS` đứng trước `.equals(...)` để tránh `NullPointerException` nếu token giả mạo thiếu claim `"type"`.
        return TYPE_ACCESS.equals(claims.get(CLAIM_TYPE, String.class));
    }

    // Hàm kiểm tra token đã giải mã có phải là Refresh Token (`type == "REFRESH"`) hay không (chặn dùng Access Token gọi `/auth/refresh-token` hoặc `/auth/logout`):
    public boolean isRefreshToken(Claims claims) {
        // Đặt hằng số `TYPE_REFRESH` đứng trước `.equals(...)` để so sánh an toàn với giá trị String của claim `"type"`.
        return TYPE_REFRESH.equals(claims.get(CLAIM_TYPE, String.class));
    }

    // Hàm trích xuất `userId` của chủ sở hữu token từ claim chuẩn `sub` (`subject`):
    public UUID getUserId(Claims claims) {
        // Đọc chuỗi `sub` qua `claims.getSubject()` và chuyển đổi về kiểu `UUID` khớp với khóa chính của bảng `users`.
        return UUID.fromString(claims.getSubject());
    }

    // Hàm trích xuất tên đăng nhập từ custom claim `"username"` để nạp vào `UserPrincipal`:
    public String getUsername(Claims claims) {
        // Lấy giá trị claim `"username"` và ép kiểu an toàn sang `String` nhờ cú pháp `claims.get(..., String.class)` của `jjwt`.
        return claims.get(CLAIM_USERNAME, String.class);
    }

    // Hàm trích xuất vai trò người dùng từ custom claim `"role"` (`"USER"` / `"SUPER_ADMIN"`):
    public String getRole(Claims claims) {
        // Lấy giá trị claim `"role"` dạng `String` để `JwtAuthenticationFilter` gắn tiền tố `"ROLE_"` khi tạo `SimpleGrantedAuthority`.
        return claims.get(CLAIM_ROLE, String.class);
    }

    // ========================================================================
    // HÀM HELPER NỘI BỘ: `buildToken`
    // Dùng chung cho cả Access Token và Refresh Token để đồng nhất định dạng claim & chữ ký.
    // ========================================================================
    private String buildToken(UUID userId, String username, String role, String type, long expirationMs, UUID jti) { // Nhận toàn bộ thông tin định danh, phân loại, thời hạn và `jti` tùy chọn để ký thành chuỗi JWT.
        // Chụp mốc thời gian UTC hiện tại một lần duy nhất để `iat` (issuedAt) và `exp` (expiration) chênh nhau chính xác `expirationMs` mili-giây.
        Instant now = Instant.now();
        // Khởi tạo `JwtBuilder` và thiết lập lần lượt các claim chuẩn và custom claim vào phần payload của JWT:
        var builder = Jwts.builder()
                .subject(userId.toString()) // Đặt claim chuẩn `sub` bằng chuỗi UUID của người dùng để định danh chủ thể token.
                .claim(CLAIM_USERNAME, username) // Nhúng custom claim `"username"` giúp dựng `UserPrincipal` hoàn toàn từ token mà không phải query DB.
                .claim(CLAIM_ROLE, role) // Nhúng custom claim `"role"` để Spring Security kiểm tra quyền `.hasRole(...)` ở mọi request.
                .claim(CLAIM_TYPE, type) // Gắn nhãn phân loại `"ACCESS"` hoặc `"REFRESH"` nhằm ngăn hoán đổi mục đích sử dụng giữa hai loại token.
                .issuedAt(Date.from(now)) // Đặt claim chuẩn `iat` ghi nhận thời điểm phát hành token dạng `java.util.Date`.
                .expiration(Date.from(now.plusMillis(expirationMs))); // Đặt claim chuẩn `exp` bằng thời điểm phát hành cộng thêm `expirationMs` mili-giây.
        // Kiểm tra tham số `jti`: chỉ gắn claim chuẩn `id` (`jti`) khi `jti != null` (tức là trường hợp Refresh Token):
        if (jti != null) {
            // Chuyển `UUID jti` sang chuỗi và gán vào claim `jti` của builder để lưu dấu vết phiên trên bảng `refresh_tokens`.
            builder.id(jti.toString());
        }
        // Ký toàn bộ header + payload bằng khóa bí mật đối xứng `key` (HMAC-SHA) và đóng gói thành chuỗi Compact JWS (`header.payload.signature`).
        return builder.signWith(key).compact();
    }
}
```

---

## 2. `JwtAuthenticationFilter.java` — Bộ lọc Request, `AccountStatusChecker` & Cơ chế ghi `AUTH_ERROR_CODE`

`JwtAuthenticationFilter` kế thừa `OncePerRequestFilter` để đảm bảo mỗi HTTP request chỉ chạy qua bộ lọc này đúng 1 lần. Điểm thiết kế then chốt của lớp này là **không bao giờ tự ném `AppException` hay ghi HTTP 401 trực tiếp** — nó ghi mã lỗi vào attribute của `HttpServletRequest` rồi luôn cho đi tiếp qua `filterChain.doFilter`, nhờ đó các endpoint công khai (như `/auth/refresh-token`, `/auth/login`) vẫn hoạt động ngay cả khi trình duyệt lỡ gửi kèm Access Token cũ đã hết hạn, còn các endpoint bảo vệ sẽ do `JwtAuthenticationEntryPoint` đọc attribute đó trả JSON 401 chuẩn UTF-8.

```java
// Thuộc gói bảo mật dùng chung `com.iot.platform.common.security`, kết nối tới module `auth/user` gián tiếp qua interface `AccountStatusChecker` để tránh phụ thuộc vòng.
package com.iot.platform.common.security;

// ============================================================================
// CỤM IMPORT 1: Java & Jakarta Servlet API
// ============================================================================
import java.io.IOException; // Ngoại lệ vào/ra bắt buộc khai báo trong chữ ký phương thức `doFilterInternal` của Jakarta Servlet Filter.
import java.util.List; // Dùng `List.of(...)` tạo danh sách bất biến chứa quyền hạn (`SimpleGrantedAuthority`) truyền vào `UsernamePasswordAuthenticationToken`.

import jakarta.servlet.FilterChain; // Đại diện cho chuỗi các Servlet Filter kế tiếp nhau mà request cần đi qua trước khi tới `DispatcherServlet`.
import jakarta.servlet.ServletException; // Ngoại lệ chuẩn của tầng Servlet bắt buộc khai báo trong chữ ký `doFilterInternal`.
import jakarta.servlet.http.HttpServletRequest; // Đối tượng request HTTP dùng để đọc header `Authorization` và lưu attribute lỗi `AUTH_ERROR_CODE` cho `JwtAuthenticationEntryPoint`.
import jakarta.servlet.http.HttpServletResponse; // Đối tượng response HTTP được truyền tiếp xuống các filter phía sau trong `filterChain.doFilter`.

// ============================================================================
// CỤM IMPORT 2: Spring Framework & Spring Security
// ============================================================================
import org.springframework.http.HttpHeaders; // Cung cấp hằng số chuẩn `HttpHeaders.AUTHORIZATION` (`"Authorization"`) tránh gõ cứng chuỗi tên header HTTP.
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken; // Đối tượng `Authentication` chuẩn của Spring Security chứa `UserPrincipal` và danh sách quyền `authorities`.
import org.springframework.security.core.authority.SimpleGrantedAuthority; // Lớp triển khai `GrantedAuthority` dạng chuỗi, ví dụ `"ROLE_SUPER_ADMIN"` hoặc `"ROLE_USER"`.
import org.springframework.security.core.context.SecurityContextHolder; // Kho lưu trữ ngữ cảnh bảo mật gắn với từng thread xử lý request hiện tại (`ThreadLocal`).
import org.springframework.stereotype.Component; // Đăng ký `JwtAuthenticationFilter` làm Spring Bean để `SecurityConfig` tiêm và gắn vào `SecurityFilterChain`.
import org.springframework.web.filter.OncePerRequestFilter; // Lớp nền của Spring Web đảm bảo filter này chỉ thực thi đúng một lần cho mỗi request (kể cả khi có forward nội bộ).

// ============================================================================
// CỤM IMPORT 3: Mã lỗi dự án, `jjwt` và Lombok
// ============================================================================
import com.iot.platform.common.exception.ErrorCode; // Cung cấp các mã lỗi chuẩn `AUTH_TOKEN_INVALID`, `AUTH_ACCOUNT_LOCKED`, `AUTH_TOKEN_EXPIRED` để gắn vào request attribute.

import io.jsonwebtoken.Claims; // Đối tượng chứa các claim giải mã được từ phần payload của Access Token.
import io.jsonwebtoken.ExpiredJwtException; // Ngoại lệ riêng của `jjwt` ném khi Access Token hết hạn (15 phút), giúp trả đúng mã `AUTH_TOKEN_EXPIRED` để Frontend gọi `/auth/refresh-token`.
import io.jsonwebtoken.JwtException; // Ngoại lệ cha bắt các lỗi token sai chữ ký HMAC, bị sửa nội dung hoặc sai định dạng JWS.
import lombok.RequiredArgsConstructor; // Tự động sinh constructor cho `jwtProvider` và `accountStatusChecker` phục vụ Constructor Injection.

/**
 * Doc header {@code Authorization: Bearer <token>}, validate qua {@link JwtProvider}, dat
 * {@link UserPrincipal} vao SecurityContext tu claim. Chi query DB 1 lan qua {@link AccountStatusChecker}
 * de user bi khoa bi chan ngay (401 AUTH_ACCOUNT_LOCKED) du access token con han. Neu token loi, KHONG nem
 * exception truc tiep (filter chay truoc DispatcherServlet, @RestControllerAdvice khong bat duoc)
 * — thay vao do ghi ErrorCode vao request attribute de {@link JwtAuthenticationEntryPoint} doc
 * lai va tra dung ErrorResponse JSON khi Spring Security tu choi request o buoc sau.
 */
@Component // Đăng ký Bean filter để `SecurityConfig` chèn trước `UsernamePasswordAuthenticationFilter` trong chuỗi bảo mật.
@RequiredArgsConstructor // Sinh constructor nhận 2 dependency `final` là `JwtProvider` và `AccountStatusChecker` (bean thực tế là `UserAccountStatusChecker`).
public class JwtAuthenticationFilter extends OncePerRequestFilter { // Kế thừa `OncePerRequestFilter` để đảm bảo mỗi HTTP request chỉ được xác thực JWT đúng 1 lần.

    // Tên key attribute lưu trên `HttpServletRequest` dùng làm cầu nối truyền nguyên nhân lỗi xác thực sang `JwtAuthenticationEntryPoint` khi request bị từ chối ở bước authorization.
    public static final String AUTH_ERROR_ATTRIBUTE = "AUTH_ERROR_CODE";

    // Hai dependency bất biến của Filter:
    private final JwtProvider jwtProvider; // Đảm nhiệm giải mã JWT, kiểm tra chữ ký, xác minh `isAccessToken` và trích xuất `userId`, `username`, `role`.
    private final AccountStatusChecker accountStatusChecker; // Interface tách phụ thuộc ngược (`common` không import `UserRepository`), chỉ chạy 1 query nhẹ đọc cột `users.status`.

    // ========================================================================
    // HÀM CHÍNH CỦA FILTER: `doFilterInternal`
    // Chạy trên mọi HTTP request trước khi chạm vào `AuthorizationFilter` và `DispatcherServlet`.
    // ========================================================================
    @Override // Ghi đè phương thức lõi của `OncePerRequestFilter` để tự định nghĩa logic đọc và xác thực Bearer token trên từng request.
    // Hàm `doFilterInternal` là điểm vào chính chạy một lần cho mỗi HTTP request trước khi tới `AuthorizationFilter` và `DispatcherServlet`:
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException { // Khai báo ném `ServletException` và `IOException` theo đúng chữ ký chuẩn của `OncePerRequestFilter`.
        // Đọc giá trị header `Authorization` từ HTTP request gửi đến để kiểm tra xem client có đính kèm JWT hay không.
        String header = request.getHeader(HttpHeaders.AUTHORIZATION);

        // Chỉ thực hiện giải mã JWT nếu header `Authorization` khác `null` và bắt đầu đúng bằng tiền tố `"Bearer "` (có dấu cách phía sau):
        if (header != null && header.startsWith("Bearer ")) {
            // Cắt bỏ 7 ký tự đầu (`"Bearer "`) để thu được nguyên chuỗi JWT thuần túy phía sau.
            String token = header.substring(7);
            // Bọc quá trình giải mã và kiểm tra token trong `try/catch` để chuyển mọi lỗi JWT thành attribute thay vì làm sập FilterChain:
            try {
                // Gọi `jwtProvider.parseClaims(token)` để xác minh chữ ký HMAC-SHA và hạn `exp`; nếu lỗi sẽ nhảy ngay vào các nhánh `catch` bên dưới.
                Claims claims = jwtProvider.parseClaims(token);
                // Chốt kiểm tra 1: xác nhận token gửi lên bắt buộc phải là Access Token (`type == "ACCESS"`), chặn trường hợp dùng nhầm Refresh Token gọi API:
                if (!jwtProvider.isAccessToken(claims)) {
                    // Ghi `ErrorCode.AUTH_TOKEN_INVALID` vào request attribute để `JwtAuthenticationEntryPoint` trả JSON 401 nếu endpoint yêu cầu đăng nhập.
                    request.setAttribute(AUTH_ERROR_ATTRIBUTE, ErrorCode.AUTH_TOKEN_INVALID);
                // Chốt kiểm tra 2: gọi `accountStatusChecker.isBlocked(userId)` (`SELECT u.status FROM User u WHERE u.id = :id`) kiểm tra trạng thái tài khoản tức thì trong DB:
                } else if (accountStatusChecker.isBlocked(jwtProvider.getUserId(claims))) {
                    // Nếu tài khoản đã bị Admin khóa (`BANNED`), vô hiệu hóa (`INACTIVE`) hoặc xóa, ghi ngay `AUTH_ACCOUNT_LOCKED` để chặn dù Access Token 15 phút vẫn còn hạn.
                    request.setAttribute(AUTH_ERROR_ATTRIBUTE, ErrorCode.AUTH_ACCOUNT_LOCKED);
                } else { // Nhánh hợp lệ hoàn toàn: token đúng loại `ACCESS`, chữ ký hợp lệ, chưa hết hạn và tài khoản đang có trạng thái `UserStatus.ACTIVE`:
                    // Khi token đúng là `ACCESS` hợp lệ và tài khoản đang `ACTIVE`, gọi helper `authenticate(claims)` để nạp danh tính vào `SecurityContextHolder`.
                    authenticate(claims);
                }
            } catch (ExpiredJwtException ex) { // Bắt riêng ngoại lệ `ExpiredJwtException` khi Access Token quá hạn 15 phút để trả đúng mã `AUTH_TOKEN_EXPIRED`:
                // Access Token đã quá hạn 15 phút: ghi `AUTH_TOKEN_EXPIRED` vào attribute để `JwtAuthenticationEntryPoint` trả đúng mã cho Frontend kích hoạt luồng refresh token.
                request.setAttribute(AUTH_ERROR_ATTRIBUTE, ErrorCode.AUTH_TOKEN_EXPIRED);
            } catch (JwtException | IllegalArgumentException ex) { // Bắt các lỗi token hỏng định dạng, sai chữ ký hoặc chuỗi rỗng để ghi nhận mã `AUTH_TOKEN_INVALID`:
                // Token sai chữ ký, bị chỉnh sửa payload, hỏng định dạng hoặc chuỗi rỗng: ghi `AUTH_TOKEN_INVALID` vào attribute để trả 401 chuẩn xác.
                request.setAttribute(AUTH_ERROR_ATTRIBUTE, ErrorCode.AUTH_TOKEN_INVALID);
            }
        }

        // LUÔN cho request đi tiếp qua chuỗi Filter dù xác thực thành công hay ghi nhận lỗi token: nhờ vậy các route công khai (như `/auth/refresh-token`, `/auth/login`) vẫn chạy bình thường,
        // còn các route cần đăng nhập nếu chưa có `Authentication` sẽ bị Spring Security đẩy sang `JwtAuthenticationEntryPoint` đọc `AUTH_ERROR_ATTRIBUTE` và trả JSON 401.
        filterChain.doFilter(request, response);
    }

    // ========================================================================
    // HÀM HELPER NỘI BỘ: `authenticate`
    // Dựng `UserPrincipal` và đặt vào `SecurityContextHolder` để các tầng sau sử dụng (`@AuthenticationPrincipal`, `JwtCurrentUserProvider`, `hasRole`).
    // ========================================================================
    private void authenticate(Claims claims) { // Nhận `Claims` đã qua xác minh hợp lệ và thiết lập thông tin xác thực vào `SecurityContext` của request hiện tại.
        // Khởi tạo Java record `UserPrincipal(userId, username, role)` hoàn toàn từ các claim nằm sẵn trong Access Token mà không cần query thêm bảng `users` hay `roles`:
        UserPrincipal principal = new UserPrincipal( // Khởi tạo record `UserPrincipal` bất biến gồm 3 thông tin định danh lấy từ payload JWT:
                jwtProvider.getUserId(claims), jwtProvider.getUsername(claims), jwtProvider.getRole(claims)); // Trích xuất lần lượt `userId` (`sub`), `username` và `role` từ `Claims` đã giải mã qua `JwtProvider`.
        // Tạo danh sách quyền hạn có tiền tố `"ROLE_"` theo đúng quy ước của Spring Security để biểu thức `.hasRole("SUPER_ADMIN")` trong `SecurityConfig` khớp chính xác:
        var authorities = List.of(new SimpleGrantedAuthority("ROLE_" + principal.role()));
        // Tạo đối tượng `UsernamePasswordAuthenticationToken` với 3 tham số (`principal`, `credentials = null` vì không lưu mật khẩu, `authorities`) tự động đánh dấu `authenticated = true`:
        var authentication = new UsernamePasswordAuthenticationToken(principal, null, authorities);
        // Gắn đối tượng `authentication` vừa dựng vào `SecurityContextHolder` của luồng hiện tại để Controller truy xuất qua `@AuthenticationPrincipal UserPrincipal`.
        SecurityContextHolder.getContext().setAuthentication(authentication);
    }
}
```
