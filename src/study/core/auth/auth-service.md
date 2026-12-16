# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `AuthServiceImpl.java`

`AuthServiceImpl` là lớp triển khai tầng nghiệp vụ cốt lõi của phân hệ xác thực (`modules/auth/auth`). Nó đứng ngay sau `AuthController` (nhận request đã qua Bean Validation) và điều phối qua lại giữa `UserRepository`, `RoleRepository`, `RefreshTokenRepository`, `PasswordEncoder`, `JwtProvider` và `UserMapper` để thực hiện trọn vẹn 4 luồng: đăng ký tài khoản (`register`), đăng nhập cấp cặp JWT (`login`), làm mới Access Token (`refresh`) và thu hồi phiên đăng xuất (`logout`).

---

## 1. Package, Imports & Khai báo Class

Phần đầu file khai báo package, gom các nhóm import theo tầng (Java chuẩn → Spring → `common` → `modules/auth` → `jjwt`/Lombok), và khai báo lớp `AuthServiceImpl` cùng 6 dependency bất biến (`final`) và hằng số `DEFAULT_ROLE`.

```java
// Khai báo package của lớp triển khai dịch vụ xác thực (`impl` của `AuthService`), nằm trong phân hệ `modules.auth.auth` (tách biệt với `modules.auth.user` vốn lo hồ sơ cá nhân và quản trị user).
package com.iot.platform.modules.auth.auth.service.impl;

// ============================================================================
// CỤM IMPORT 1: Các lớp chuẩn của Java (`java.sql`, `java.time`, `java.util`)
// Phục vụ chuyển đổi mốc thời gian hết hạn token, chuẩn hóa chuỗi chữ thường và sinh/đọc UUID.
// ============================================================================
import java.sql.Timestamp; // Kiểu ngày giờ của JDBC tương thích trực tiếp với cột `expires_at` (`TIMESTAMP`) trong bảng `refresh_tokens` của PostgreSQL khi lưu thực thể `RefreshToken`.
import java.time.Instant; // Mốc thời gian chuẩn UTC (epoch instant) dùng để so sánh thời điểm hết hạn Refresh Token mà không bị ảnh hưởng bởi múi giờ cục bộ của máy chủ.
import java.util.Locale; // Cung cấp hằng số `Locale.ROOT` khi gọi `.toLowerCase(Locale.ROOT)` để chuẩn hóa email an toàn, tránh lỗi quy tắc chuyển hoa/thường đặc thù ngôn ngữ (như tiếng Thổ Nhĩ Kỳ).
import java.util.UUID; // Kiểu định danh duy nhất 128-bit dùng cho khóa chính `userId` của bảng `users` và mã định danh phiên `jti` của từng bản ghi Refresh Token.

// ============================================================================
// CỤM IMPORT 2: Các lớp của Spring Framework
// Cung cấp xử lý ngoại lệ ràng buộc CSDL, mã hóa mật khẩu, đánh dấu Service Bean và Transaction.
// ============================================================================
import org.springframework.dao.DataIntegrityViolationException; // Ngoại lệ Spring Data ném ra khi PostgreSQL báo vi phạm ràng buộc UNIQUE/FK; được dùng để bắt race condition nếu hai request đăng ký trùng đến cùng một lúc.
import org.springframework.security.crypto.password.PasswordEncoder; // Interface chuẩn của Spring Security dùng để băm mật khẩu khi đăng ký và đối chiếu mật khẩu khi đăng nhập (bean thực tế là `BCryptPasswordEncoder`).
import org.springframework.stereotype.Service; // Đánh dấu `AuthServiceImpl` là một Spring Service Bean ở tầng nghiệp vụ để Spring IoC container quản lý vòng đời và tiêm vào `AuthController`.
import org.springframework.transaction.annotation.Transactional; // Bao bọc toàn bộ hàm nghiệp vụ trong một giao dịch DB: tự động commit khi thành công và rollback sạch sẽ nếu phát sinh `RuntimeException` như `AppException`.

// ============================================================================
// CỤM IMPORT 3: Các thành phần dùng chung (`com.iot.platform.common.*`)
// Gồm hệ thống ngoại lệ chuẩn hóa (`AppException`, `ErrorCode`) và bộ sinh/đọc JWT (`JwtProvider`).
// ============================================================================
import com.iot.platform.common.exception.AppException; // Ngoại lệ nghiệp vụ chuẩn của toàn dự án; khi bị ném từ Service sẽ được `GlobalExceptionHandler` bắt lại và chuyển thành `ErrorResponse` JSON thống nhất.
import com.iot.platform.common.exception.ErrorCode; // Bảng liệt kê các mã lỗi nghiệp vụ kèm HTTP status tương ứng (`401`, `409`, `404`...) giúp Frontend xử lý chính xác từng tình huống đăng nhập/đăng ký.
import com.iot.platform.common.security.JwtProvider; // Component dùng chung đảm nhiệm việc ký HMAC-SHA, giải mã `Claims` và phân biệt loại `ACCESS` / `REFRESH` token thuần túy không chạm DB.

// ============================================================================
// CỤM IMPORT 4: Các thành phần nội bộ của module `auth` và `user`
// Gồm Entity/Repository của `RefreshToken`, `User`, `Role`, Mapper và các DTO Request/Response.
// ============================================================================
import com.iot.platform.modules.auth.auth.RefreshToken; // Entity JPA ánh xạ bảng `refresh_tokens`, lưu vết từng phiên đăng nhập đang hoạt động (`jti`, `userId`, `expiresAt`, `revoked`).
import com.iot.platform.modules.auth.auth.RefreshTokenRepository; // Spring Data JPA Repository thao tác với bảng `refresh_tokens`, phục vụ lưu phiên mới khi `login` và tra cứu/thu hồi khi `refresh` hoặc `logout`.
import com.iot.platform.modules.auth.auth.dto.LoginRequest; // DTO đầu vào nhận `username` và `password` từ endpoint `POST /api/v1/auth/login` sau khi đã qua kiểm tra Bean Validation.
import com.iot.platform.modules.auth.auth.dto.LoginResponse; // DTO đầu ra trả về cho client sau khi đăng nhập thành công, gồm `accessToken`, `refreshToken`, `expiresIn` và cụm thông tin rút gọn `UserSummary`.
import com.iot.platform.modules.auth.auth.dto.RefreshTokenRequest; // DTO đầu vào chỉ chứa chuỗi `refreshToken`, được dùng chung cho cả hai luồng `/api/v1/auth/refresh-token` và `/api/v1/auth/logout`.
import com.iot.platform.modules.auth.auth.dto.RefreshTokenResponse; // DTO đầu ra của luồng làm mới token, trả về `accessToken` mới cùng `refreshToken` cũ (non-rotating) và thời hạn `expiresIn`.
import com.iot.platform.modules.auth.auth.dto.RegisterRequest; // DTO đầu vào nhận thông tin tạo tài khoản (`username`, `password`, `email`, `fullName`) từ endpoint `POST /api/v1/auth/register`.
import com.iot.platform.modules.auth.auth.service.AuthService; // Interface định nghĩa hợp đồng 4 phương thức nghiệp vụ xác thực (`register`, `login`, `refresh`, `logout`) cho `AuthController` gọi vào.
import com.iot.platform.modules.auth.user.Role; // Entity ánh xạ bảng `roles` đại diện cho vai trò phân quyền RBAC trong hệ thống (`USER`, `SUPER_ADMIN`).
import com.iot.platform.modules.auth.user.RoleRepository; // Repository dùng để tra cứu bản ghi `Role` theo tên (`findByName`), điển hình là tìm vai trò mặc định `"USER"` khi người dùng tự đăng ký.
import com.iot.platform.modules.auth.user.User; // Entity JPA ánh xạ bảng `users` chứa thông tin định danh, `passwordHash`, `email`, `fullName`, `status` và khóa ngoại `role`.
import com.iot.platform.modules.auth.user.UserMapper; // Bộ chuyển đổi MapStruct giúp ánh xạ an toàn từ `User` Entity sang `UserProfileResponse` DTO mà không cần viết code gán tay từng trường.
import com.iot.platform.modules.auth.user.UserRepository; // Repository thao tác với bảng `users` (`existsByUsername`, `existsByEmail`, `findByUsername`, `findById`, `saveAndFlush`).
import com.iot.platform.modules.auth.user.UserStatus; // Enum biểu diễn 3 trạng thái vòng đời tài khoản (`ACTIVE`, `INACTIVE`, `BANNED`), dùng để chặn tài khoản không hoạt động lúc đăng nhập và refresh.
import com.iot.platform.modules.auth.user.dto.UserProfileResponse; // DTO hồ sơ người dùng (`id`, `username`, `email`, `fullName`, `role`) trả về sau khi đăng ký tài khoản thành công.

// ============================================================================
// CỤM IMPORT 5: Thư viện `jjwt` & Lombok
// ============================================================================
import io.jsonwebtoken.Claims; // Đối tượng map chứa phần payload đã giải mã của JWT (như `sub`, `jti`, `type`, `exp`...) sau khi xác minh chữ ký qua `JwtProvider`.
import io.jsonwebtoken.ExpiredJwtException; // Ngoại lệ riêng của `jjwt` ném ra khi chữ ký JWT hợp lệ nhưng thời gian `exp` đã trôi qua, giúp trả đúng mã `AUTH_TOKEN_EXPIRED`.
import io.jsonwebtoken.JwtException; // Lớp ngoại lệ cha của các lỗi JWT khác (sai chữ ký HMAC, chuỗi token bị cắt xén hoặc chỉnh sửa trái phép, sai định dạng JWS).
import lombok.RequiredArgsConstructor; // Annotation của Lombok tự động sinh constructor cho toàn bộ các trường `private final`, phục vụ cơ chế Constructor Injection chuẩn của Spring.

// ============================================================================
// CỤM ANNOTATION & KHAI BÁO LỚP `AuthServiceImpl`
// ============================================================================
@Service // Đăng ký `AuthServiceImpl` làm Bean tầng Service trong Spring ApplicationContext để `AuthController` có thể inject thông qua interface `AuthService`.
@RequiredArgsConstructor // Tự động tạo constructor nhận đủ 6 tham số `final` bên dưới lúc biên dịch, giúp code ngắn gọn, bất biến và dễ mock khi viết unit test.
public class AuthServiceImpl implements AuthService { // Khai báo lớp cụ thể thực thi đầy đủ các nghiệp vụ xác thực được định nghĩa trong interface `AuthService`.

    // ------------------------------------------------------------------------
    // CỤM KHAI BÁO 6 DEPENDENCY PHỤ THUỘC (`private final ...`) & HẰNG SỐ
    // Toàn bộ dependency được tiêm một lần qua constructor và giữ bất biến suốt vòng đời Bean.
    // ------------------------------------------------------------------------
    private final UserRepository userRepository; // Thao tác dữ liệu người dùng trên bảng `users`: kiểm tra trùng `username`/`email`, tìm user khi login/refresh và lưu user mới bằng `saveAndFlush`.
    private final RefreshTokenRepository refreshTokenRepository; // Lưu bản ghi phiên Refresh Token mới khi đăng nhập, kiểm tra trạng thái `revoked`/`expiresAt` khi làm mới và thu hồi khi đăng xuất.
    private final PasswordEncoder passwordEncoder; // Băm mật khẩu người dùng bằng thuật toán BCrypt khi đăng ký và đối chiếu mật khẩu thô với `passwordHash` trong DB khi đăng nhập.
    private final JwtProvider jwtProvider; // Sinh chuỗi Access Token / Refresh Token đã ký HMAC-SHA và cung cấp các hàm parse/trích xuất `Claims` (`userId`, `jti`, `isRefreshToken`).
    private final RoleRepository roleRepository; // Tra cứu bản ghi `Role` mặc định `"USER"` trong bảng `roles` để gắn khóa ngoại cho tài khoản mới đăng ký.
    private final UserMapper userMapper; // Chuyển đổi Entity `User` vừa lưu thành `UserProfileResponse` gọn gàng để trả về cho client sau bước `register`.

    /** Role mac dinh cho tai khoan tu dang ky - SUPER_ADMIN chi cap qua PUT /admin/users/{id}. */
    // Hằng số quy định mọi tài khoản tự đăng ký qua endpoint công khai `/auth/register` chỉ được cấp vai trò thấp nhất `"USER"`, ngăn chặn leo thang đặc quyền ngay lúc tạo tài khoản.
    private static final String DEFAULT_ROLE = "USER";
```

---

## 2. Hàm `register(RegisterRequest)` — Đăng ký tài khoản & chống Race Condition

Hàm `register` chuẩn hóa `username`/`email`, kiểm tra trùng lặp trước, gán vai trò mặc định `"USER"`, băm mật khẩu BCrypt và dùng `saveAndFlush` trong khối `try/catch` để tóm luôn trường hợp hai request đăng ký trùng gửi đến cùng mili-giây.

```java
    // ========================================================================
    // HÀM NGHIỆP VỤ 1: `register` — Tạo tài khoản mới công khai
    // Gắn `@Transactional` để việc đọc `roles` và ghi `users` diễn ra trọn vẹn trong một giao dịch.
    // ========================================================================
    @Override // Báo cho trình biên dịch kiểm tra chữ ký `register` khớp hoàn toàn với phương thức khai báo trong interface `AuthService`.
    @Transactional // Mở transaction ghi DB cho quá trình tạo user mới; nếu bước nào ném RuntimeException thì toàn bộ giao dịch sẽ tự động rollback.
    public UserProfileResponse register(RegisterRequest request) { // Nhận DTO `RegisterRequest` đã qua Bean Validation từ `AuthController` và trả về hồ sơ `UserProfileResponse`.
        // Cắt khoảng trắng thừa ở hai đầu chuỗi `username` nhằm đồng bộ với bước chuẩn hóa ở Frontend và tránh hai tài khoản khác nhau chỉ vì dấu cách thừa.
        String username = request.getUsername().trim();
        // Email so sanh khong phan biet hoa thuong: luu chu thuong de "A@x.com" va "a@x.com" khong thanh 2 tai khoan.
        // Kết hợp `.trim()` và `.toLowerCase(Locale.ROOT)` để đảm bảo chuẩn hóa nhất quán trên mọi máy chủ không phụ thuộc locale của hệ điều hành.
        String email = request.getEmail().trim().toLowerCase(Locale.ROOT);
        // Kiểm tra trùng `username` trước khi băm mật khẩu để tiết kiệm CPU cho BCrypt và trả đúng mã lỗi riêng cho ô Tên đăng nhập:
        if (userRepository.existsByUsername(username)) {
            // Nếu tên đăng nhập đã tồn tại trong bảng `users`, ném `AppException(ErrorCode.USERNAME_ALREADY_EXISTS)` (HTTP 409) để Frontend báo lỗi ngay tại trường `username`.
            throw new AppException(ErrorCode.USERNAME_ALREADY_EXISTS);
        }
        // Kiểm tra trùng `email` đã được chuẩn hóa chữ thường trước khi tạo tài khoản:
        if (userRepository.existsByEmail(email)) {
            // Nếu email đã được tài khoản khác sử dụng, ném `AppException(ErrorCode.EMAIL_ALREADY_EXISTS)` (HTTP 409) để Frontend highlight chính xác ô `email`.
            throw new AppException(ErrorCode.EMAIL_ALREADY_EXISTS);
        }
        // Tra cứu bản ghi `Role` mặc định `"USER"` trong bảng `roles`; đây là dữ liệu nền bắt buộc phải có từ Flyway seed migration:
        Role role = roleRepository
                .findByName(DEFAULT_ROLE) // Truy vấn bảng `roles` theo tên `"USER"`, trả về `Optional<Role>` để xử lý an toàn trường hợp thiếu dữ liệu seed.
                .orElseThrow( // Nếu không có bản ghi `Role("USER")`, gọi lambda `Supplier` bên dưới để ném lỗi hệ thống ngay lúc đăng ký:
                        () -> new IllegalStateException("Thieu role mac dinh '" + DEFAULT_ROLE + "' trong bang roles")); // Ném `IllegalStateException` báo thiếu dữ liệu seed bắt buộc trong bảng `roles` để dừng tạo user không có vai trò.

        // Khởi tạo đối tượng Entity `User` mới thông qua Lombok Builder với các giá trị đã được chuẩn hóa và bảo mật:
        User user = User.builder()
                .username(username) // Gán `username` đã được cắt khoảng trắng hai đầu ở bước trên.
                .passwordHash(passwordEncoder.encode(request.getPassword())) // Băm mật khẩu gốc bằng `BCryptPasswordEncoder` (không `.trim()` mật khẩu để tôn trọng chính xác ký tự người dùng đặt).
                .email(email) // Gán `email` đã cắt khoảng trắng và chuyển toàn bộ về chữ thường theo `Locale.ROOT`.
                .fullName( // Chuẩn hóa trường tùy chọn `fullName`: nếu client không gửi (`null`) thì giữ `null`, nếu có gửi thì cắt khoảng trắng thừa hai đầu:
                        request.getFullName() == null
                                ? null // Giữ nguyên `null` khi người dùng bỏ trống trường họ tên trong form đăng ký.
                                : request.getFullName().trim()) // Cắt khoảng trắng đầu/cuối nếu `fullName` khác `null` trước khi lưu xuống DB.
                .status(UserStatus.ACTIVE) // Tài khoản tự đăng ký được gán trạng thái `ACTIVE` ngay lập tức để người dùng có thể đăng nhập sử dụng luôn.
                .role(role) // Gắn đối tượng `Role("USER")` làm khóa ngoại phân quyền mặc định cho người dùng mới.
                .build(); // Hoàn tất xây dựng instance `User` sẵn sàng đưa vào Hibernate Persistence Context để lưu xuống PostgreSQL.
        // Bọc bước `saveAndFlush` trong `try/catch` để xử lý triệt để tình huống race condition (hai request trùng gửi đồng thời):
        try {
            // saveAndFlush: ep INSERT ngay de bat vi pham UNIQUE khi 2 request dang ky cung luc vuot qua
            // buoc exists o tren (race condition) - tra 409 thay vi 500.
            // Nếu chỉ gọi `save()`, Hibernate có thể trì hoãn câu SQL `INSERT` đến tận lúc commit cuối transaction (ngoài khối `try/catch`), khiến lỗi UNIQUE bị lọt ra ngoài thành HTTP 500.
            return userMapper.toProfileResponse(userRepository.saveAndFlush(user));
        } catch (DataIntegrityViolationException ex) { // Bắt ngoại lệ `DataIntegrityViolationException` khi PostgreSQL báo trùng khóa `UNIQUE(username)` hoặc `UNIQUE(email)` lúc hai request chạy song song:
            // Nếu hai luồng song song cùng vượt qua hai câu `existsBy...` ở trên và đụng UNIQUE constraint ở tầng PostgreSQL, chuyển đổi ngoại lệ SQL thành `AppException(ErrorCode.CONFLICT)` (HTTP 409).
            throw new AppException(ErrorCode.CONFLICT);
        }
    }
```

---

## 3. Hàm `login(LoginRequest)` — Xác thực mật khẩu, chống dò trạng thái & phát cặp Token

Luồng `login` cố ý đối chiếu mật khẩu BCrypt **trước** rồi mới kiểm tra `UserStatus.ACTIVE` để tránh lộ trạng thái khóa tài khoản cho kẻ dò mật khẩu, sau đó tạo `UUID jti` dùng chung cho JWT Refresh Token và khóa chính bảng `refresh_tokens`.

```java
    // ========================================================================
    // HÀM NGHIỆP VỤ 2: `login` — Đăng nhập & khởi tạo phiên JWT lai (Stateless Access + Stateful Refresh)
    // ========================================================================
    @Override // Đánh dấu ghi đè phương thức `login` được khai báo trong interface `AuthService`.
    @Transactional // Mở transaction ghi DB vì ngoài đọc bảng `users`, hàm này còn chèn một bản ghi phiên mới vào bảng `refresh_tokens`.
    public LoginResponse login(LoginRequest request) { // Nhận `LoginRequest` gồm `username` và `password` thô, trả về `LoginResponse` chứa cặp token và `UserSummary`.
        // Tìm `User` theo `username` và đối chiếu mật khẩu BCrypt ngay trong chuỗi `Optional`: cả sai username lẫn sai password đều gộp về một lỗi chung để chống user enumeration:
        User user = userRepository
                .findByUsername(request.getUsername()) // Truy vấn bản ghi `User` khớp chính xác `username` (đồng thời load sẵn `Role` nhờ `FetchType.EAGER`).
                .filter(u -> passwordEncoder.matches(request.getPassword(), u.getPasswordHash())) // Chỉ giữ lại `User` nếu `passwordEncoder.matches` xác nhận mật khẩu thô khớp với chuỗi băm BCrypt trong DB.
                .orElseThrow(() -> new AppException(ErrorCode.AUTH_INVALID_CREDENTIALS)); // Nếu không tìm thấy user hoặc sai mật khẩu thì đều ném chung lỗi 401 `AUTH_INVALID_CREDENTIALS`.
        // Chi bao "bi khoa" sau khi dung mat khau - khong lo trang thai tai khoan cho nguoi doan mo.
        // Gọi helper `requireActive(user)` sau bước kiểm tra mật khẩu: nếu kiểm tra trạng thái trước, kẻ xấu chỉ cần thử bừa mật khẩu cũng dò ra được tài khoản nào đang bị `BANNED`.
        requireActive(user);

        // Lấy tên vai trò hiện tại của user (ví dụ `"USER"` hoặc `"SUPER_ADMIN"`) từ Entity `Role` để nhúng vào claim `"role"` trong cả Access và Refresh Token.
        String role = user.getRole().getName();
        // Gọi `JwtProvider` sinh Access Token ngắn hạn (mặc định 900 giây = 15 phút) chứa `userId`, `username`, `role` và `type = "ACCESS"` (không lưu DB).
        String accessToken = jwtProvider.generateAccessToken(user.getId(), user.getUsername(), role);
        // Tự sinh trước `UUID jti` trong tầng Java để làm định danh cầu nối duy nhất giữa chuỗi Refresh Token và khóa chính bảng `refresh_tokens`.
        UUID jti = UUID.randomUUID();
        // Gọi `JwtProvider` sinh Refresh Token dài hạn (mặc định 7 ngày) có gắn `jti` vào claim chuẩn `id` và `type = "REFRESH"`.
        String refreshToken = jwtProvider.generateRefreshToken(user.getId(), user.getUsername(), role, jti);

        // Lay lai expires_at tu chinh token vua sinh (khong doc them config rieng) - 1 nguon su
        // that duy nhat cho thoi han giua JWT va ban ghi refresh_tokens.
        // Đọc ngược claim `exp` từ chính `refreshToken` vừa ký rồi chuyển sang `Instant` để cột `expires_at` trong PostgreSQL khớp tuyệt đối từng mili-giây với JWT đã phát hành.
        Instant refreshExpiresAt = // Gọi `parseClaims(refreshToken)` lấy claim `exp` và đổi từ `java.util.Date` sang `java.time.Instant` để lưu đồng bộ xuống DB:
                jwtProvider.parseClaims(refreshToken).getExpiration().toInstant(); // Lấy mốc thời gian hết hạn chính xác từng mili-giây từ chính JWT vừa ký, đảm bảo một nguồn sự thật duy nhất.
        // Tạo và lưu bản ghi `RefreshToken` mới xuống bảng `refresh_tokens` để backend kiểm soát trạng thái thu hồi (stateful refresh):
        refreshTokenRepository.save(RefreshToken.builder()
                .id(jti) // Đặt khóa chính của dòng trong `refresh_tokens` bằng đúng `UUID jti` vừa nhúng vào JWT Refresh Token.
                .userId(user.getId()) // Gắn `userId` của chủ phiên để hỗ trợ thu hồi hàng loạt qua `revokeAllByUserId(id)` khi Admin khóa tài khoản.
                .expiresAt(Timestamp.from(refreshExpiresAt)) // Chuyển `Instant` hết hạn sang `java.sql.Timestamp` tương thích cột `TIMESTAMP` của bảng `refresh_tokens`.
                .revoked(false) // Khởi tạo cờ thu hồi `revoked = false` vì phiên đăng nhập này mới được phát hành và đang hợp lệ.
                .build()); // Hoàn tất đối tượng Entity `RefreshToken` và truyền thẳng vào `refreshTokenRepository.save(...)`.

        // Đóng gói `LoginResponse` trả về cho `AuthController` theo đúng hợp đồng API (tách `UserSummary` tối giản gồm `id`, `username`, `role`; hồ sơ đầy đủ lấy lazy qua `/users/me`):
        return LoginResponse.builder()
                .accessToken(accessToken) // Gắn chuỗi Access Token ngắn hạn để Frontend lưu in-memory/store và đính vào header `Authorization: Bearer ...`.
                .refreshToken(refreshToken) // Gắn chuỗi Refresh Token dài hạn để Frontend dùng gia hạn phiên khi Access Token hết hạn sau 15 phút.
                .expiresIn(jwtProvider.getAccessTokenExpirationSeconds()) // Trả thời gian sống của Access Token tính theo giây (`900`) để Frontend đồng bộ thông tin phiên.
                .user(LoginResponse.UserSummary.builder() // Dựng đối tượng lồng `UserSummary` rút gọn chỉ gồm 3 trường thiết yếu cho thanh điều hướng và phân quyền UI:
                        .id(user.getId()) // Định danh UUID của người dùng hiện tại.
                        .username(user.getUsername()) // Tên đăng nhập hiển thị trên giao diện (header/sidebar).
                        .role(role) // Tên vai trò (`"USER"` hoặc `"SUPER_ADMIN"`) dùng để ẩn/hiện menu quản trị trên Frontend.
                        .build()) // Hoàn tất dựng đối tượng `UserSummary` lồng bên trong `LoginResponse`.
                .build(); // Hoàn tất `LoginResponse` và trả về cho `AuthController` phát mã HTTP 200 OK.
    }
```

---

## 4. Hàm `refresh(RefreshTokenRequest)` & `logout(RefreshTokenRequest)` — Làm mới Access Token & Đăng xuất Idempotent

Cặp hàm này vận hành mô hình **Refresh Token không xoay vòng (*non-rotating*)**: `refresh` xác minh chữ ký JWT + kiểm tra dòng trong `refresh_tokens` + đọc lại `User` mới nhất từ DB rồi giữ nguyên `refreshToken` cũ và chỉ cấp `accessToken` mới; còn `logout` thu hồi theo `jti` một cách idempotent.

```java
    // ========================================================================
    // HÀM NGHIỆP VỤ 3: `refresh` — Cấp Access Token mới từ Refresh Token hợp lệ
    // ========================================================================
    @Override // Đánh dấu ghi đè phương thức `refresh` được định nghĩa trong interface `AuthService`.
    @Transactional // Gắn `@Transactional` để các bước đọc `refresh_tokens` và `users` chạy nhất quán trong cùng một phiên giao dịch DB.
    public RefreshTokenResponse refresh(RefreshTokenRequest request) { // Nhận `RefreshTokenRequest` chứa chuỗi Refresh Token và trả về `RefreshTokenResponse` chứa Access Token mới.
        // Bước 1: Gọi helper `parseRefreshClaims` để xác thực chữ ký HMAC-SHA, kiểm tra hạn `exp` trong JWT và chắc chắn đây là token có `type == "REFRESH"`.
        Claims claims = parseRefreshClaims(request.getRefreshToken());
        // Bước 2: Gọi helper `findValidOrThrow(claims)` để đối chiếu `jti` với bảng `refresh_tokens` trong DB, đảm bảo phiên tồn tại, chưa bị thu hồi (`revoked == false`) và chưa quá hạn.
        findValidOrThrow(claims);

        // Doc lai user tu DB (khong tin claim cua refresh token): user bi khoa khong lay duoc access token
        // moi, va role doi boi admin co hieu luc ngay o access token ke tiep.
        User user = userRepository
                .findById(jwtProvider.getUserId(claims)) // Trích `userId` từ claim `sub` và truy vấn bản ghi `User` mới nhất từ PostgreSQL.
                .orElseThrow(() -> new AppException(ErrorCode.AUTH_ACCOUNT_LOCKED)); // Nếu bản ghi user đã bị xóa khỏi hệ thống giữa chừng thì chặn luôn bằng mã 401 `AUTH_ACCOUNT_LOCKED`.
        // Kiểm tra lại trạng thái hiện tại của `user` qua `requireActive(user)` để chặn ngay các tài khoản đã chuyển sang `BANNED` hoặc `INACTIVE`.
        requireActive(user);

        // Sinh Access Token mới mang `username` và `role` mới nhất vừa đọc từ PostgreSQL (nhờ vậy nếu Admin vừa nâng/hạ quyền, token mới nhận ngay quyền mới):
        String newAccessToken = jwtProvider.generateAccessToken(
                user.getId(), user.getUsername(), user.getRole().getName());

        // Trả về `RefreshTokenResponse` với Access Token mới nhưng giữ nguyên chuỗi `refreshToken` cũ (kiến trúc non-rotating đồng bộ với `axiosClient` ở Frontend):
        return RefreshTokenResponse.builder()
                .accessToken(newAccessToken) // Chuỗi Access Token mới có thời hạn 15 phút vừa được ký lại.
                .refreshToken(request.getRefreshToken()) // Trả lại nguyên vẹn Refresh Token cũ để client tiếp tục giữ dùng cho các lần làm mới tiếp theo cho đến khi hết hạn 7 ngày hoặc logout.
                .expiresIn(jwtProvider.getAccessTokenExpirationSeconds()) // Thời hạn sống của `newAccessToken` tính bằng giây (`900`).
                .build(); // Hoàn tất DTO `RefreshTokenResponse` trả về cho `AuthController`.
    }

    // ========================================================================
    // HÀM NGHIỆP VỤ 4: `logout` — Thu hồi một phiên đăng nhập theo `jti`
    // ========================================================================
    @Override // Đánh dấu ghi đè phương thức `logout` được khai báo trong interface `AuthService`.
    @Transactional // Mở transaction ghi DB để cập nhật cờ `revoked = true` trên bản ghi `RefreshToken` tương ứng.
    public void logout(RefreshTokenRequest request) { // Nhận `RefreshTokenRequest` từ endpoint `POST /api/v1/auth/logout` và không trả nội dung (`204 No Content`).
        // Giải mã Refresh Token đầu vào qua `parseRefreshClaims` để xác minh chữ ký hợp lệ và ngăn kẻ xấu truyền nhầm Access Token vào endpoint đăng xuất.
        Claims claims = parseRefreshClaims(request.getRefreshToken());
        // Trích xuất mã phiên `UUID jti` từ claim chuẩn `id` của Refresh Token để tìm đúng dòng trong bảng `refresh_tokens`.
        UUID jti = jwtProvider.getJti(claims);
        // Idempotent: token da bi xoa/khong ton tai van tra ve thanh cong (204), khop dung
        // docs/api-reference/api-temp.json#B02 (logout khong khai bao response 404).
        // Tìm bản ghi theo `jti`; nếu tồn tại thì đánh dấu `revoked = true` và lưu lại, còn nếu không tồn tại thì im lặng kết thúc (đảm bảo gọi logout nhiều lần đều trả 204):
        refreshTokenRepository.findById(jti).ifPresent(rt -> {
            rt.setRevoked(true); // Đánh dấu phiên Refresh Token này đã bị thu hồi để mọi lần gọi `/auth/refresh-token` về sau với `jti` này đều bị chặn bởi `AUTH_TOKEN_BLACKLISTED`.
            refreshTokenRepository.save(rt); // Lưu trạng thái `revoked = true` của đối tượng `RefreshToken` xuống PostgreSQL trong transaction hiện tại.
        });
    }
```

---

## 5. Cụm hàm Helper nội bộ (`requireActive`, `findValidOrThrow`, `parseRefreshClaims`)

Ba hàm `private` cuối file tách riêng các bước kiểm tra trạng thái tài khoản, trạng thái thu hồi trong DB và giải mã chữ ký JWT để tránh lặp logic giữa `login`, `refresh` và `logout`.

```java
    // ========================================================================
    // CỤM HÀM HELPER NỘI BỘ (`private`)
    // Tách nhỏ các bước kiểm tra bảo mật dùng chung giữa `login`, `refresh` và `logout`.
    // ========================================================================

    // Hàm `static` kiểm tra tài khoản có đang ở trạng thái `UserStatus.ACTIVE` hay không; dùng chung cho cả `login` và `refresh`.
    private static void requireActive(User user) {
        // Nếu trạng thái tài khoản khác `ACTIVE` (tức là `BANNED` hoặc `INACTIVE`):
        if (user.getStatus() != UserStatus.ACTIVE) {
            // Thì ném ngay `AppException(ErrorCode.AUTH_ACCOUNT_LOCKED)` (HTTP 401) để từ chối cấp token cho tài khoản đang bị khóa hoặc vô hiệu hóa.
            throw new AppException(ErrorCode.AUTH_ACCOUNT_LOCKED);
        }
    }

    // Hàm helper tra cứu và xác minh tính hợp lệ của bản ghi `RefreshToken` trong PostgreSQL khớp với `jti` của JWT:
    private RefreshToken findValidOrThrow(Claims claims) {
        UUID jti = jwtProvider.getJti(claims); // Trích xuất mã định danh phiên `UUID jti` từ claim `id` của Refresh Token đã giải mã.
        // Tìm bản ghi `RefreshToken` theo khóa chính `jti`; nếu không thấy trong bảng `refresh_tokens` (ví dụ bị xóa sạch hoặc token giả mạo không qua `login`):
        RefreshToken stored = refreshTokenRepository
                .findById(jti) // Truy vấn khóa chính trên bảng `refresh_tokens` (độ phức tạp O(log N) qua B-tree index).
                .orElseThrow(() -> new AppException(ErrorCode.REFRESH_TOKEN_NOT_FOUND)); // Ném 401 `REFRESH_TOKEN_NOT_FOUND` nếu không tồn tại bản ghi phiên tương ứng trong DB.
        // Kiểm tra cờ thu hồi `revoked` bằng `Boolean.TRUE.equals(...)` (an toàn null) xem phiên này đã bị đăng xuất hoặc bị Admin khóa chưa:
        if (Boolean.TRUE.equals(stored.getRevoked())) {
            // Nếu `revoked == true`, ném ngay `AppException(ErrorCode.AUTH_TOKEN_BLACKLISTED)` (HTTP 401) để từ chối cấp Access Token mới.
            throw new AppException(ErrorCode.AUTH_TOKEN_BLACKLISTED);
        }
        // Kiểm tra lớp thứ hai theo cột `expires_at` lưu trong DB xem thời hạn có nhỏ hơn thời điểm UTC hiện tại hay không:
        if (stored.getExpiresAt().toInstant().isBefore(Instant.now())) {
            // Nếu bản ghi DB đã quá hạn dù vì bất kỳ lý do lệch thời gian nào, ném `AppException(ErrorCode.REFRESH_TOKEN_INVALID)` (HTTP 401).
            throw new AppException(ErrorCode.REFRESH_TOKEN_INVALID);
        }
        // Khi đã vượt qua đủ 3 chốt kiểm tra (tồn tại, chưa thu hồi, chưa quá hạn DB), trả về thực thể `RefreshToken` hợp lệ cho hàm gọi.
        return stored;
    }

    // Hàm helper giải mã chuỗi JWT và xác minh bắt buộc token phải thuộc loại `REFRESH` (`type == "REFRESH"`):
    private Claims parseRefreshClaims(String token) {
        Claims claims; // Khai báo biến `claims` để nhận payload sau khi khối `try` xác thực thành công chữ ký HMAC-SHA của token.
        // Bọc lệnh gọi `jwtProvider.parseClaims(token)` trong `try/catch` để ánh xạ chính xác các ngoại lệ kỹ thuật của `jjwt` sang `ErrorCode` chuẩn của dự án:
        try {
            // Xác thực chữ ký bằng `SecretKey` và kiểm tra claim `exp`; nếu hợp lệ trả về `Claims` chứa `sub`, `jti`, `type`...
            claims = jwtProvider.parseClaims(token);
        } catch (ExpiredJwtException ex) { // Bắt nhánh ngoại lệ `ExpiredJwtException` khi chữ ký HMAC hợp lệ nhưng thời gian sống `exp` của Refresh Token đã trôi qua:
            // Nếu `jjwt` báo chữ ký đúng nhưng claim `exp` đã quá hạn, ném `AppException(ErrorCode.AUTH_TOKEN_EXPIRED)` (HTTP 401) để Frontend đá về trang đăng nhập.
            throw new AppException(ErrorCode.AUTH_TOKEN_EXPIRED);
        } catch (JwtException | IllegalArgumentException ex) { // Bắt các lỗi JWT còn lại (sai chữ ký, token bị sửa đổi, sai định dạng JWS hoặc chuỗi null/rỗng):
            // Nếu token sai chữ ký, bị sửa payload, sai định dạng JWS hoặc null/rỗng, gom chung về `AppException(ErrorCode.AUTH_TOKEN_INVALID)` (HTTP 401).
            throw new AppException(ErrorCode.AUTH_TOKEN_INVALID);
        }
        // Xác minh claim `"type"` phải đúng bằng `"REFRESH"`, chặn triệt để trường hợp lấy Access Token gửi vào `/auth/refresh-token` hay `/auth/logout`:
        if (!jwtProvider.isRefreshToken(claims)) {
            // Nếu `type` không phải `"REFRESH"` (ví dụ gửi nhầm Access Token), ném `AppException(ErrorCode.AUTH_TOKEN_INVALID)` (HTTP 401) để từ chối xử lý.
            throw new AppException(ErrorCode.AUTH_TOKEN_INVALID);
        }
        // Trả về đối tượng `Claims` đã qua đầy đủ bước xác thực chữ ký, hạn dùng và phân loại token cho `refresh` hoặc `logout`.
        return claims;
    }
}
```
