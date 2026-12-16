# Xác thực & JWT · F02 / B01–B02

**B01** dựng bộ khung bảo mật Spring Security stateless, `JwtProvider` và bộ lọc Bearer token. **B02** hoàn thiện nghiệp vụ đăng ký, đăng nhập, cấp lại access token, đăng xuất và quản trị người dùng. **F02** là phía React giữ phiên đăng nhập bằng Zustand `persist`, tự động làm mới token khi gặp `401` mà không đá người dùng ra màn hình Login, kèm các trang Profile và Admin Users.

Đọc Backend từ bảng dữ liệu đến REST Controller. Sau đó đọc Frontend từ TypeScript types, Axios Interceptor đến bốn màn hình người dùng. Cuối Frontend 5 có ba luồng end-to-end để bạn tập demo lúc bảo vệ.

## Backend 1 · Tài khoản, vai trò và vòng đời phiên trong PostgreSQL

Bắt đầu ở hai file migration đầu tiên của hệ thống để biết **ai được phép đăng nhập, vai trò lưu thế nào và vì sao Access Token không nằm trong DB nhưng Refresh Token lại có bảng riêng**. Ta sẽ giữ hai câu hỏi xuyên suốt bài này. Một là **tại sao một hệ thống dùng JWT stateless vẫn phải tạo bảng `refresh_tokens` trong PostgreSQL**. Hai là **làm sao đảm bảo khi Admin khóa tài khoản `BANNED`, người dùng đang cầm Access Token còn hạn vẫn bị đá ra ngay lập tức**.

### 1. Đọc hai file migration Auth từ trên xuống

Mở `backend/src/main/resources/db/migration/V1__Init_Auth_Schema.sql` (26 dòng) và `V20260915152914__seed_super_admin_role_refresh_tokens_and_default_admin_user.sql` (30 dòng):

```sql
CREATE TABLE roles (
    id SERIAL PRIMARY KEY,
    name VARCHAR(50) NOT NULL UNIQUE,
    description VARCHAR(255)
);

CREATE TABLE users (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    username VARCHAR(50) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    email VARCHAR(100) NOT NULL UNIQUE,
    full_name VARCHAR(100),
    status VARCHAR(20) DEFAULT 'ACTIVE', -- ACTIVE, INACTIVE, BANNED
    role_id INT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_user_role FOREIGN KEY (role_id) REFERENCES roles (id)
);

INSERT INTO roles (name, description) VALUES
('ADMIN', 'Quản trị viên hệ thống'),
('USER', 'Người dùng đầu cuối (Chủ nhà)'),
('GUEST', 'Khách được chia sẻ quyền điều khiển');
```

Và phần bổ sung ở `V20260915152914`:

```sql
INSERT INTO roles (name, description)
VALUES ('SUPER_ADMIN', 'Quan tri vien he thong (toan quyen)')
ON CONFLICT (name) DO NOTHING;

CREATE TABLE refresh_tokens (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL,
    expires_at TIMESTAMP NOT NULL,
    revoked BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_refresh_token_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

-- username: admin | password: ChangeMe123!
INSERT INTO users (username, password_hash, email, full_name, status, role_id)
SELECT 'admin', '$2b$10$DGey50yctXoXExlzStrEmesPf45cNGMWNtOimlAtiptDLg30AwcWq',
       'admin@iot-platform.local', 'Default Super Admin', 'ACTIVE', r.id
FROM roles r WHERE r.name = 'SUPER_ADMIN'
ON CONFLICT (username) DO NOTHING;
```

| Phần SQL | Đọc thành lời |
|---|---|
| `roles.id SERIAL PRIMARY KEY` | Dùng số tự tăng nhỏ gọn vì chỉ có vài vai trò (`USER`, `SUPER_ADMIN`, cộng các vai trò lịch sử từ V1 `ADMIN`, `GUEST`). |
| `users.status VARCHAR(20) DEFAULT 'ACTIVE'` | Ghi chú hợp lệ `ACTIVE, INACTIVE, BANNED` nhưng **không có `CHECK` constraint ở PostgreSQL**; kiểm soát giá trị hợp lệ hoàn toàn qua enum Java `UserStatus`. |
| `refresh_tokens.id UUID PRIMARY KEY` (không có `DEFAULT gen_random_uuid()`) | Cố tình **không để DB tự sinh UUID**, vì `id` phải trùng chính xác với claim `jti` mà `JwtProvider` đã đóng dấu bên trong chuỗi JWT Refresh Token. |
| `ON DELETE CASCADE` trên `fk_refresh_token_user` | Nếu xóa vật lý một dòng trong `users`, toàn bộ Refresh Token của user đó tự động bị dọn sạch theo. |
| Tài khoản hạt giống `admin` / `ChangeMe123!` | Cho phép cả nhóm chạy app xong là có sẵn 1 `SUPER_ADMIN` (`admin@iot-platform.local`) để test mà không cần SQL thủ công; cần đổi ngay khi lên môi trường thực tế. |

Một chi tiết thực tế trên bảng `refresh_tokens`: DB hiện chưa tạo index riêng trên `user_id` hay `expires_at`, và chưa có cronjob dọn các dòng refresh token đã hết hạn lâu ngày (`expires_at < NOW()`). Ở quy mô đồ án số dòng ít nên truy vấn vẫn nhanh, nhưng bạn nên nắm rõ đây là điểm tối ưu hóa hợp lý nếu mở rộng sang môi trường nhiều người dùng.

### 2. Kiến thức mới · Kiến trúc JWT Lai (Stateless Access Token + Stateful Refresh Token)

Nhiều người hay nhầm “dùng JWT là không cần DB”. Nếu cấp một token dài hạn 7 ngày mà hoàn toàn không lưu gì ở DB, khi người dùng bấm Đăng xuất hoặc Admin khóa tài khoản do lộ mật khẩu, kẻ gian vẫn dùng được token cũ thêm 6 ngày nữa! Hệ thống của ta giải quyết bằng mô hình **lai hai lớp**:

- **Access Token (ngắn hạn `900s = 15 phút`, stateless với blacklist):** Không lưu vào DB để đỡ tốn ghi DB. Tuy nhiên, ở `JwtAuthenticationFilter`, mỗi request vẫn đọc 1 truy vấn cực nhẹ `findStatusById(userId)` xem `users.status` có còn là `ACTIVE` không — nhờ vậy Admin khóa tài khoản phát là Access Token bị chặn ngay ở request kế tiếp!
- **Refresh Token (dài hạn `7 ngày`, stateful có `jti` trong `refresh_tokens`):** Sinh `UUID jti`, kẹp vào claim `jti` của JWT và lưu một dòng tương ứng vào bảng `refresh_tokens` (`revoked = false`). Nhờ có dòng này trong DB, ta thu hồi được từng phiên qua `/auth/logout` hoặc thu hồi hàng loạt khi Admin khóa tài khoản.

### 3. Bốn Entity chính trong `modules/auth/`

| Entity & File | Bảng DB | Chi tiết ánh xạ JPA cần nhớ |
|---|---|---|
| `User` (`user/User.java`) | `users` | Dùng `@ManyToOne(fetch = FetchType.EAGER) @JoinColumn(name = "role_id")` trỏ tới `Role`; `status` dùng `@Enumerated(EnumType.STRING)`; không có trường `deletedAt` (khóa tài khoản bằng `status = BANNED`). |
| `Role` (`user/Role.java`) | `roles` | Dùng `@GeneratedValue(strategy = GenerationType.IDENTITY)` khớp `SERIAL`; trường `name` duy nhất (`USER`, `SUPER_ADMIN`...). |
| `UserStatus` (`user/UserStatus.java`) | — | Enum Java gồm 3 giá trị: `ACTIVE`, `INACTIVE`, `BANNED`. |
| `RefreshToken` (`auth/RefreshToken.java`) | `refresh_tokens` | Khóa chính `@Id private UUID id;` **không có `@GeneratedValue`** vì Service truyền trực tiếp `jti` đã tạo cho `JwtProvider`. Lưu `userId`, `expiresAt`, `revoked`, `createdAt`. |

Tại sao `User.role` lại dám dùng `FetchType.EAGER` trong khi nhiều bài khác tránh? Bởi `Role` chỉ là một bảng tra cực nhỏ vài dòng, luôn đi kèm mỗi lần đọc `User` (lấy hồ sơ, đăng nhập, cấp lại token, danh sách Admin), nên nạp thẳng một lần (`JOIN`) tiện lợi hơn hẳn so với `LAZY` dễ gây `LazyInitializationException`.

### Câu 1. Vì sao cột `refresh_tokens.id` trong migration không dùng `DEFAULT gen_random_uuid()`?

Bởi vì `AuthServiceImpl.login()` phải tạo trước một `UUID jti = UUID.randomUUID()`, đưa `jti` đó vào claim `id` (`jti`) của chuỗi JWT Refresh Token ký gửi cho Frontend, rồi lưu chính `jti` đó làm khóa chính của bảng `refresh_tokens`. Nếu để PostgreSQL tự sinh một UUID khác, lúc người dùng gọi `/refresh-token` hoặc `/logout`, Backend tách `jti` từ JWT sẽ không tìm khớp được dòng nào trong DB.

## Backend 2 · Truy vấn tài khoản, trạng thái và thu hồi phiên

Repository của Auth không nhiều hàm nhưng có **hai điểm tối ưu hiệu năng và một điểm bắt buộc của Spring Data JPA** rất dễ bị giảng viên hỏi xoáy. Ta giữ hai câu hỏi: **(1) Tại sao `JwtAuthenticationFilter` chạy trên mọi API lại không gọi `findById()` để kiểm tra khóa tài khoản?** **(2) Tại sao hàm thu hồi toàn bộ refresh token phải gắn `@Modifying`?**

### 1. Đọc đủ 3 Repository của module Auth

| Repository | Các hàm khai báo | Phục vụ luồng nào? |
|---|---|---|
| `UserRepository` | `findByUsername(String)`, `existsByUsername(String)`, `existsByEmail(String)`, `existsByEmailAndIdNot(String, UUID)`, `findStatusById(UUID)` + các hàm chuẩn `JpaRepository` (`findById`, `findAll(Pageable)`, `saveAndFlush`) | Đăng nhập, đăng ký kiểm tra trùng, đổi email ở Profile không tự đụng chính mình, phân trang trang Admin và kiểm tra trạng thái ở Filter. |
| `RoleRepository` | `findByName(String name)` | Tìm vai trò `USER` lúc tự đăng ký hoặc `SUPER_ADMIN`/`USER` khi Admin đổi vai trò. |
| `RefreshTokenRepository` | `revokeAllByUserId(UUID userId)` (`@Modifying` `@Query`) + `findById(UUID jti)`, `save` | Đăng nhập lưu `jti`, làm mới token, đăng xuất đơn phiên và thu hồi toàn bộ phiên khi khóa tài khoản. |

Dừng lại ở câu JPQL duy nhất trong `UserRepository.java`:

```java
/** Chi lay cot status (khong load ca User + Role) - JwtAuthenticationFilter goi moi request. */
@Query("SELECT u.status FROM User u WHERE u.id = :id")
Optional<UserStatus> findStatusById(@Param("id") UUID id);
```

| Phần code / chú giải | Đọc thành lời |
|---|---|
| `SELECT u.status FROM User u` | Chỉ lấy đúng một cột enum `status`, tránh `JOIN` sang bảng `roles` và tránh cấp phát toàn bộ object `User` trên từng request API. |
| `Optional<UserStatus>` | Nếu ID đã bị xóa khỏi `users`, `Optional.empty()` giúp `UserAccountStatusChecker` chặn ngay bằng `orElse(true)` thay vì ném `NullPointerException`. |
| Phục vụ hàm nào? | `JwtAuthenticationFilter` chạy hàm này ở mỗi request có Bearer token hợp lệ, đảm bảo khóa tài khoản có hiệu lực tức thì dù Access Token 15 phút chưa hết hạn. |

Hãy hình dung mỗi trang web như `/energy` hay `/dashboard` gửi 3–10 request/giây lên Backend. Mọi request đều chạy qua `JwtAuthenticationFilter`. Nếu filter gọi `userRepository.findById(userId)`, Hibernate sẽ thực hiện `SELECT * FROM users JOIN roles ...` rồi dựng cả object `User` cùng `Role` trên mỗi request chỉ để đọc một chữ `ACTIVE`. Dùng `SELECT u.status` chỉ kéo đúng 1 cột enum nhẹ nhất về bộ nhớ, giảm tải rõ rệt cho DB mà vẫn khóa được tài khoản tức thì!

### 2. Kiến thức mới · Vì sao `revokeAllByUserId` bắt buộc phải có `@Modifying`?

Mở `modules/auth/auth/RefreshTokenRepository.java`:

```java
@Modifying
@Query("UPDATE RefreshToken rt SET rt.revoked = true WHERE rt.userId = :userId AND rt.revoked = false")
int revokeAllByUserId(@Param("userId") UUID userId);
```

| Thành phần của câu truy vấn | Đọc thành lời |
|---|---|
| `@Modifying` | Thông báo với Spring Data JPA rằng đây là câu lệnh **thay đổi dữ liệu** (`executeUpdate`), không phải truy vấn `SELECT`. |
| `WHERE rt.userId = :userId AND rt.revoked = false` | Chỉ cập nhật các phiên còn sống của đúng người dùng bị khóa, tránh đụng các phiên cũ vốn đã đăng xuất từ trước. |
| Kiểu trả về `int` | Trả số dòng Refresh Token vừa bị thu hồi (ví dụ user đang đăng nhập ở 2 trình duyệt thì trả về `2`). |

- Mặc định `@Query` của Spring Data JPA là câu truy vấn đọc (`SELECT`), bên dưới Hibernate gọi `getResultList()` hoặc `getSingleResult()`. Nếu viết `UPDATE` hay `DELETE` mà **quên `@Modifying`**, Hibernate ném ngay `InvalidDataAccessApiUsageException` lúc gọi vì JDBC không thể trả `ResultSet` cho câu `UPDATE`.
- Ngoài ra mọi hàm `@Modifying` bắt buộc phải chạy bên trong một transaction đọc–ghi (`@Transactional`), ở đây được mở bởi `UserServiceImpl.updateUserByAdmin()`. Nếu gọi hàm này ngoài transaction, Spring ném `TransactionRequiredException`.

### 3. `UserAccountStatusChecker` — Cầu nối tách phụ thuộc từ `common/security`

Nếu đặt `UserRepository` trực tiếp vào `common/security/JwtAuthenticationFilter`, gói dùng chung `common` sẽ phụ thuộc ngược vào `modules/auth`. Vì thế dự án tách interface `AccountStatusChecker` (`boolean isBlocked(UUID userId)`) đặt trong `common/security`, rồi implement bằng `UserAccountStatusChecker` trong `modules/auth/user/`:

```java
@Override
public boolean isBlocked(UUID userId) {
    return userRepository
            .findStatusById(userId)
            .map(status -> status != UserStatus.ACTIVE)
            .orElse(true);
}
```

| Trường hợp kết quả `findStatusById` | `isBlocked(userId)` trả gì? | Hệ quả |
|---|---|---|
| `Optional.of(UserStatus.ACTIVE)` | `false` | Cho đi tiếp, gắn `UserPrincipal` vào `SecurityContextHolder`. |
| `Optional.of(UserStatus.BANNED)` hoặc `INACTIVE` | `true` | Filter gắn attribute `AUTH_ERROR_CODE = AUTH_ACCOUNT_LOCKED` → trả `401`. |
| `Optional.empty()` (user đã bị xóa khỏi DB) | `true` | Chặn ngay dù chữ ký JWT vẫn hợp lệ. |

**Đọc chậm vòng đời một lần khóa user ở Repository:**
1. Admin bấm Khóa tài khoản `user1` → `UserServiceImpl` gọi `userRepository.save(user)` (đổi cột `users.status = 'BANNED'`).
2. Ngay trong cùng transaction, gọi tiếp `refreshTokenRepository.revokeAllByUserId(userId)` chạy `UPDATE refresh_tokens SET revoked = true WHERE user_id = :userId AND revoked = false`.
3. Ở mọi request sau đó từ trình duyệt của `user1`, `JwtAuthenticationFilter` chỉ chạy đúng một query nhẹ `findStatusById(userId)` → nhận ngay `BANNED` → chặn tức thì mà không cần đọc bảng `roles` hay `refresh_tokens`.

### Câu 2. Tại sao kiểm tra trùng email lúc sửa Profile phải dùng `existsByEmailAndIdNot`, còn lúc đăng ký chỉ dùng `existsByEmail`?

Khi người dùng vào `/profile` chỉ muốn đổi `fullName` mà giữ nguyên email cũ đang dùng, nếu dùng `existsByEmail(email)`, hệ thống sẽ thấy chính dòng của người dùng hiện tại đang mang email đó rồi báo lỗi `409 EMAIL_ALREADY_EXISTS` vô lý. Thêm điều kiện `AndIdNot(email, userId)` bỏ qua chính bản ghi đang sửa, chỉ chặn nếu **một tài khoản khác** đã đăng ký email đó trước.

**Cách trả lời khi bảo vệ.** “Tách `findStatusById` chỉ select một cột `UserStatus` để kiểm tra khóa tức thời mà không gây nặng ở Filter; tách `existsByEmailAndIdNot` để cho phép người dùng cập nhật hồ sơ mà không tự đụng email của chính mình.”

## Backend 3 · Hợp đồng DTO, Validation và UserMapper

Từ Entity đi ra API là 12 file DTO nằm rải rác trong `modules/auth/auth/dto/` và `modules/auth/user/dto/`, cộng `UserMapper.java`. Ta giữ hai câu hỏi: **(1) Tại sao mật khẩu lại có `@Size(min = 8, max = 72)` chứ không phải max `100` hay `255`?** **(2) Lệch nhỏ nào đang tồn tại giữa `UserMapper` và quy tắc chặn trạng thái tài khoản khi có trạng thái `INACTIVE`?**

### 1. Toàn bộ 10 DTO đang dùng + 2 file dead DTO cần biết

| Tên DTO | Thuộc API nào? | Ràng buộc Bean Validation & Chi tiết trường |
|---|---|---|
| `LoginRequest` | `POST /auth/login` | `username` (`@NotBlank`), `password` (`@NotBlank`). |
| `RegisterRequest` | `POST /auth/register` | `username` (`@NotBlank`, `@Size(3..50)`, `@Pattern("^[A-Za-z0-9._-]+$")`), `password` (`@NotBlank`, `@Size(8..72)`), `email` (`@NotBlank`, `@Email`, `@Size(max = 100)`), `fullName` (`@Size(max = 100)`). |
| `RefreshTokenRequest` | `POST /auth/refresh-token`, `/logout` | `refreshToken` (`@NotBlank`). |
| `LoginResponse` | Response của `/auth/login` | `accessToken`, `refreshToken`, `expiresIn` (`900L`), `user` (`UserSummary`: `id`, `username`, `role` — chú ý không có `email`). |
| `RefreshTokenResponse` | Response của `/auth/refresh-token` | `accessToken`, `refreshToken` (trả lại nguyên chuỗi cũ), `expiresIn`. |
| `UserProfileResponse` | Response của `/register`, `GET/PUT /users/me` | `id`, `username`, `email`, `fullName`, `role` (không có `createdAt`). |
| `UpdateProfileRequest` | `PUT /users/me` | `email` (`@NotBlank`, `@Email`, `@Size(max = 100)`), `fullName` (`@Size(max = 100)`). |
| `ChangePasswordRequest` | `PUT /users/me/password` | `oldPassword` (`@NotBlank`), `newPassword` (`@NotBlank`, `@Size(min = 8, max = 72)`). |
| `AdminUserResponse` | `GET /admin/users` (trong `PageResponse`) | `id`, `username`, `email`, `role`, `createdAt`, `isLocked` (không có `fullName`). |
| `AdminUpdateUserRequest` | `PUT /admin/users/{id}` | `role` (`@NotBlank`, `@Pattern(regexp = "SUPER_ADMIN|USER")`), `isLocked` (`@NotNull`). |
| `AdminCreateUserRequest` & `UserProfileUpdateRequest` | **Dead files (không còn endpoint nào gọi)** | Tồn tại từ giai đoạn đầu thiết kế nhưng B02 chốt không làm API Admin tạo user trực tiếp mà dùng `/auth/register`, còn cập nhật hồ sơ đã dùng `UpdateProfileRequest`. Hiện `AdminCreateUserRequest` đã bị comment toàn bộ, còn `UserProfileUpdateRequest` là file rỗng. |

Đọc trực tiếp một DTO đầu vào của `RegisterRequest.java` để thấy từng rule được khai báo bằng Java Bean Validation như thế nào:

```java
@NotBlank(message = "USERNAME_REQUIRED")
@Size(min = 3, max = 50, message = "USERNAME_LENGTH_INVALID")
@Pattern(regexp = "^[A-Za-z0-9._-]+$", message = "USERNAME_FORMAT_INVALID")
private String username;

@NotBlank(message = "PASSWORD_REQUIRED")
@Size(min = 8, max = 72, message = "PASSWORD_LENGTH_INVALID")
private String password;
```

| Annotation trên DTO | Kiểm tra gì trước khi vào Service? |
|---|---|
| `@NotBlank` | Không cho phép `null`, chuỗi rỗng `""` hay chuỗi chỉ gồm khoảng trắng `"   "`. |
| `@Pattern(regexp = "^[A-Za-z0-9._-]+$")` | Chỉ nhận chữ cái không dấu, số, dấu chấm, gạch dưới và gạch ngang — chặn tên đăng nhập có khoảng trắng hoặc ký tự đặc biệt dễ gây lỗi URL/log. |
| `@Size(min = 8, max = 72)` | Khớp giới hạn băm BCrypt và trả ngay mã lỗi tường minh `PASSWORD_LENGTH_INVALID` qua `GlobalExceptionHandler` khi vi phạm. |

### 2. Kiến thức mới · Giới hạn 72 byte của thuật toán băm BCrypt

Nhìn comment ngay trên `RegisterRequest.java` và `ChangePasswordRequest.java`: *“BCrypt tu choi chuoi > 72 byte (nem IllegalArgumentException -> 500 neu khong chan o day)”*.

Trong chuẩn thiết kế gốc của thuật toán **BCrypt** (và được `BCryptPasswordEncoder` trong Spring Security thực thi nghiêm ngặt), khóa đầu vào chỉ dài tối đa **72 byte** (khoảng 72 ký tự ASCII, hoặc ít hơn nếu dùng ký tự Unicode nhiều byte). Ở Spring Security bản mới, nếu đưa chuỗi dài vượt quá 72 byte vào `passwordEncoder.encode(...)`, thư viện không còn âm thầm cắt cụt nữa mà ném thẳng `IllegalArgumentException`, làm Request biến thành `500 Internal Server Error`! Đặt `@Size(min = 8, max = 72)` ở DTO giúp chặn ngay tại lớp validation với mã `400 VALIDATION_ERROR` thân thiện hơn rất nhiều.

*(Lưu ý tinh tế khi phản biện: `@Size(max = 72)` đếm theo **ký tự**, nên nếu ai đó nhập 40 chữ cái tiếng Việt có dấu UTF-8 vượt 72 byte vẫn có thể chạm ngưỡng byte, nhưng với mật khẩu ASCII thông thường thì khớp 1-1).*

### 3. `UserMapper` và một độ lệch nhỏ với `UserStatus.INACTIVE`

Mở `modules/auth/user/UserMapper.java`:

```java
@Mapper(componentModel = MappingConstants.ComponentModel.SPRING, imports = UserStatus.class)
public interface UserMapper {

    @Mapping(target = "role", source = "role.name")
    UserProfileResponse toProfileResponse(User user);

    @Mapping(target = "role", source = "role.name")
    @Mapping(target = "isLocked", expression = "java(user.getStatus() == UserStatus.BANNED)")
    AdminUserResponse toAdminResponse(User user);
}
```

| Đọc ở code | Hệ quả thực tế |
|---|---|
| `source = "role.name"` | Trải phẳng object lồng `User.role.name` thành chuỗi `"USER"` hoặc `"SUPER_ADMIN"` trong JSON. |
| `user.getStatus() == UserStatus.BANNED` | Nếu trong DB có bản ghi mang trạng thái `UserStatus.INACTIVE`, `AdminUserResponse` sẽ hiển thị `isLocked: false` trên bảng Admin; **tuy nhiên** ở runtime, cả `UserAccountStatusChecker.isBlocked()` lẫn `AuthServiceImpl.requireActive()` đều viết `status != UserStatus.ACTIVE` nên tài khoản `INACTIVE` đó thực tế vẫn bị chặn không đăng nhập được! |

**Đọc chậm JSON trả về sau `Login` vs `GET /users/me`:**

```json
// POST /api/v1/auth/login (LoginResponse)
{
  "accessToken": "eyJhbGciOiJIUzM4NCJ9...",
  "refreshToken": "eyJhbGciOiJIUzM4NCJ9...",
  "expiresIn": 900,
  "user": { "id": "7c11...", "username": "admin", "role": "SUPER_ADMIN" }
}
```

```json
// GET /api/v1/users/me (UserProfileResponse)
{
  "id": "7c11...",
  "username": "admin",
  "email": "admin@iot-platform.local",
  "fullName": "Default Super Admin",
  "role": "SUPER_ADMIN"
}
```

Nhìn hai JSON cạnh nhau bạn sẽ hiểu ngay tại sao trang `/profile` phải gọi thêm `GET /api/v1/users/me` (*lazy loading*): object `user` nằm trong `LoginResponse` cố tình rút gọn chỉ giữ `{ id, username, role }`, không trả `email` hay `fullName`.

### Câu 3. Vì sao `RegisterRequest` có trường `password` giới hạn 72 ký tự, còn `LoginRequest` chỉ đặt `@NotBlank`?

Lúc đăng ký hoặc đổi mật khẩu, chuỗi mới đi qua `passwordEncoder.encode()` để băm lưu DB nên bắt buộc không vượt quá giới hạn 72 byte của BCrypt và phải đủ tối thiểu 8 ký tự. Lúc đăng nhập (`LoginRequest`), người dùng chỉ gửi mật khẩu để `passwordEncoder.matches()` so sánh với chuỗi băm sẵn; đặt ít luật trên `LoginRequest` tránh việc sau này chính sách độ dài mật khẩu thay đổi mà người dùng tài khoản cũ không đăng nhập được (dù với mật khẩu > 72 byte ở Login vẫn cần cẩn thận nếu dùng bản Spring Security kiểm tra nghiêm ngặt độ dài).

**Cách trả lời khi bảo vệ.** “Giới hạn `max = 72` trên `RegisterRequest` và `ChangePasswordRequest` bảo vệ API khỏi ngoại lệ 72-byte của `BCryptPasswordEncoder` trước khi vào Service, biến lỗi tiềm ẩn `500` thành `400 VALIDATION_ERROR` chuẩn.”

## Backend 4 · Spring Security, JWT và Service nghiệp vụ

Đây là tầng quyết định toàn bộ việc **ai vào được cửa nào, token sinh và kiểm chứng thế nào, và tại sao filter lại không ném thẳng `AppException`**. Ta giữ ba câu hỏi xuyên suốt bài này: **(1) Khi gửi một Access Token hết hạn vào `/api/v1/auth/login` hay `/refresh-token`, vì sao request công khai đó vẫn chạy bình thường?** **(2) Refresh Token của hệ thống có xoay vòng (`rotate`) hay dùng lại?** **(3) Hai thiếu sót thực tế nào nằm trong `UserServiceImpl` cần trung thực nêu rõ khi bảo vệ?**

### 1. Bốn khối bảo mật trong `common/security/`

#### a) `SecurityConfig` — Hàng rào đường dẫn và chế độ Stateless

```java
private static final String[] PUBLIC_PATHS = {
    "/api/v1/auth/login",
    "/api/v1/auth/register",
    "/api/v1/auth/refresh-token",
    "/api/v1/auth/logout",
    "/v3/api-docs/**", "/swagger-ui/**", "/swagger-ui.html",
    "/api/v1/ota/firmwares/*/download",
    "/api/v1/meta/**",
    "/api/v1/controllers/activate",
};
private static final String ADMIN_PATHS = "/api/v1/admin/**";
```

- Tắt `CSRF` (vì API không dùng cookie session), bật CORS (`allowedOriginPatterns("*")` phục vụ dev đa cổng), ép `SessionCreationPolicy.STATELESS` để Spring không bao giờ tạo `HttpSession` / `JSESSIONID`.
- Mọi URL dưới `/api/v1/admin/**` bắt buộc có role **`SUPER_ADMIN`** (`hasRole("SUPER_ADMIN")`, Spring tự ghép tiền tố `ROLE_`). Điều này ngăn người dùng `USER` tự gọi `PUT /api/v1/admin/users/{id}` tự nâng quyền lên thành Admin.
- Bật `@EnableMethodSecurity` để các Controller khác có thể dùng `@PreAuthorize` nếu cần (như `DailyEnergyUsageController`).
- Khai báo bean `PasswordEncoder` dùng `BCryptPasswordEncoder` và chèn `JwtAuthenticationFilter` **trước** `UsernamePasswordAuthenticationFilter`.

#### b) `JwtProvider` — Sinh và giải mã Access / Refresh Token

Dùng thư viện **jjwt `0.12.5`** ký đối xứng **HMAC-SHA** (`Keys.hmacShaKeyFor(...)` suy từ chuỗi cấu hình bí mật dev `>= 48` byte nên jjwt tự chọn `HS384`):
- **Access Token:** Thời hạn mặc định `900s` (15 phút), chứa `sub = userId`, `username`, `role`, `type = "ACCESS"`, **không có `jti`**.
- **Refresh Token:** Thời hạn mặc định `7 ngày`, chứa thêm `type = "REFRESH"` và `id` (`jti` = UUID khớp khóa chính bảng `refresh_tokens`).
- Kiểm tra phân loại nghiêm ngặt qua `isAccessToken(claims)` và `isRefreshToken(claims)` để kẻ gian không thể cầm Refresh Token gắn vào header `Authorization: Bearer ...` hòng giả làm Access Token.

#### c) Đọc chậm `JwtAuthenticationFilter` + `JwtAuthenticationEntryPoint`

```java
if (header != null && header.startsWith("Bearer ")) {
    String token = header.substring(7);
    try {
        Claims claims = jwtProvider.parseClaims(token);
        if (!jwtProvider.isAccessToken(claims)) {
            request.setAttribute(AUTH_ERROR_ATTRIBUTE, ErrorCode.AUTH_TOKEN_INVALID);
        } else if (accountStatusChecker.isBlocked(jwtProvider.getUserId(claims))) {
            request.setAttribute(AUTH_ERROR_ATTRIBUTE, ErrorCode.AUTH_ACCOUNT_LOCKED);
        } else {
            authenticate(claims);
        }
    } catch (ExpiredJwtException ex) {
        request.setAttribute(AUTH_ERROR_ATTRIBUTE, ErrorCode.AUTH_TOKEN_EXPIRED);
    } catch (JwtException | IllegalArgumentException ex) {
        request.setAttribute(AUTH_ERROR_ATTRIBUTE, ErrorCode.AUTH_TOKEN_INVALID);
    }
}
filterChain.doFilter(request, response);
```

1. **Tại sao Filter KHÔNG ném `AppException`?** Vì `JwtAuthenticationFilter` chạy trong chuỗi Servlet Filter **trước** khi request chạm vào `DispatcherServlet` của Spring MVC, nên `@RestControllerAdvice` (`GlobalExceptionHandler`) không thể bắt exception ném từ Filter! Nếu ném ở đây, client sẽ ăn lỗi `500` HTML của Tomcat/Spring thay vì JSON chuẩn `ErrorResponse`.
2. **Thay vào đó, Filter đánh dấu `AUTH_ERROR_CODE` vào `HttpServletRequest` rồi LUÔN gọi `filterChain.doFilter`:**
   - Nếu đường dẫn là **công khai** (`permitAll()` như `/api/v1/auth/login` hay `/refresh-token`), dù trình duyệt lỡ đính kèm một Access Token đã hết hạn trong header, Spring Security vẫn cho đi qua bình thường (không tự bắn 401 làm tắc luôn đường refresh!).
   - Nếu đường dẫn **cần đăng nhập** (`authenticated()`), Spring thấy `SecurityContextHolder` vẫn rỗng nên giao lại cho `JwtAuthenticationEntryPoint.commence()`. EntryPoint đọc lại attribute `AUTH_ERROR_CODE` (hoặc mặc định `UNAUTHENTICATED` nếu thiếu token), ép `CharacterEncoding = UTF-8` để tiếng Việt không vỡ font, rồi dùng `tools.jackson.databind.ObjectMapper` (Jackson 3 của Spring Boot 4) xuất đúng JSON `401` (`AUTH_TOKEN_EXPIRED`, `AUTH_ACCOUNT_LOCKED`, `AUTH_TOKEN_INVALID`).
3. Tương tự, nếu đã xác thực (`USER`) nhưng đi nhầm vào `/api/v1/admin/**`, `JwtAccessDeniedHandler` trả `403 FORBIDDEN`.
4. Ở lớp lấy danh tính hiện tại: `JwtCurrentUserProvider` gắn `@Primary` đọc `UserPrincipal` từ `SecurityContextHolder`, ghi đè `DevCurrentUserProvider` (dự phòng khi chạy không Security).

### 2. Đọc đủ 4 hàm public + 3 hàm private trong `AuthServiceImpl`

Mở `modules/auth/auth/service/impl/AuthServiceImpl.java` (196 dòng):

| Phạm vi | Tên hàm | Xử lý từng bước & lưu ý quan trọng |
|---|---|---|
| `public` | `register(request)` | Trim `username`, chuẩn hóa `email` về `trim().toLowerCase(Locale.ROOT)`. Kiểm tra trùng username/email (`409`). Gắn role mặc định `"USER"`, băm mật khẩu BCrypt. Gọi `userRepository.saveAndFlush(user)` để ép câu `INSERT` chạy ngay trong `try/catch DataIntegrityViolationException` → bắt race condition khi hai người đăng ký trùng cùng lúc (trả `409 CONFLICT` thay vì `500`). |
| `public` | `login(request)` | Tìm `findByUsername` rồi so khớp `passwordEncoder.matches(...)` — sai ném `401 AUTH_INVALID_CREDENTIALS`. **Đợi đúng mật khẩu xong mới gọi `requireActive(user)`** (trả `401 AUTH_ACCOUNT_LOCKED`) để kẻ dò đoán mật khẩu không biết tài khoản đó có đang bị khóa hay không. Sinh cặp Access + Refresh (cùng `jti`), đọc lại `expiration` từ chính Refresh Token vừa sinh làm `expiresAt` lưu bảng `refresh_tokens` (**1 nguồn sự thật duy nhất**). |
| `public` | `refresh(request)` | Parse JWT kiểm tra `type == REFRESH` (`parseRefreshClaims`), tra `refresh_tokens` kiểm tra chưa `revoked` và chưa hết hạn (`findValidOrThrow`). **Đọc lại `User` từ PostgreSQL** thay vì tin role cũ nằm trong claim Refresh Token, kiểm tra `requireActive(user)`, rồi chỉ phát lại **`accessToken` mới** cùng với **chính `refreshToken` cũ** (mô hình *non-rotating*, không xoay vòng refresh token). Nhờ đọc lại DB, nếu Admin vừa nâng hoặc hạ role của user, Access Token mới nhận được role mới ngay! |
| `public` | `logout(request)` | Parse refresh token lấy `jti`. Tìm trong DB, nếu thấy thì đặt `revoked = true` và `save`. Nếu `jti` không tồn tại vẫn trả `204` (**idempotent**), khớp thiết kế logout không báo `404`. |
| `private` | `requireActive` / `findValidOrThrow` / `parseRefreshClaims` | Kiểm tra `status == UserStatus.ACTIVE`; kiểm tra `revoked == true` (`AUTH_TOKEN_BLACKLISTED`) và `expiresAt < now` (`REFRESH_TOKEN_INVALID`); giải mã JWT Refresh và phân biệt hết hạn (`AUTH_TOKEN_EXPIRED`) với sai chữ ký/nhầm loại token (`AUTH_TOKEN_INVALID`). |

### 3. Đọc đủ 5 hàm public + 1 hàm private trong `UserServiceImpl` + hai điểm cần trung thực khi bảo vệ

| Phạm vi | Tên hàm | Xử lý gì? |
|---|---|---|
| `public` | `getProfile(userId)` | Tìm user qua `findOrThrow` (`404 USER_NOT_FOUND`), map qua `UserProfileResponse`. |
| `public` | `updateProfile(userId, request)` | Chuẩn hóa `email` về chữ thường, kiểm tra `existsByEmailAndIdNot(email, userId)`. Trim `fullName` (rỗng chuyển `null`). Dùng `saveAndFlush` bắt `DataIntegrityViolationException` trả `409 EMAIL_ALREADY_EXISTS` nếu có race condition. |
| `public` | `changePassword(userId, request)` | Kiểm tra `passwordEncoder.matches(oldPassword, passwordHash)`, sai trả `401 AUTH_INVALID_CREDENTIALS`. Băm `newPassword` lưu lại DB. |
| `public` | `listUsers(pageable)` | `userRepository.findAll(pageable).map(userMapper::toAdminResponse)` trả danh sách cho trang Admin. |
| `public` | `updateUserByAdmin(id, request)` | Tìm user và `roleRepository.findByName(request.getRole())` (sai role trả `400 VALIDATION_ERROR`). Gán `status = locked ? BANNED : ACTIVE`. Nếu `locked == true`, gọi `refreshTokenRepository.revokeAllByUserId(id)` thu hồi sạch các phiên đang sống. |
| `private` | `findOrThrow(id)` | Tìm theo ID, rỗng ném `404 USER_NOT_FOUND`. |

**Hai điểm thực tế trong `UserServiceImpl` cần nắm chắc (không giấu khi phản biện):**
1. **`changePassword` không thu hồi Refresh Token cũ và không chặn trùng mật khẩu cũ:** Phía Backend chỉ kiểm tra `oldPassword` rồi lưu `newPassword`, **không gọi `revokeAllByUserId(userId)`** và **không so `newPassword.equals(oldPassword)`**. Trong khi đó giao diện Frontend lại có kiểm tra trùng mật khẩu cũ và hiện thông báo gợi ý phiên khác được làm mới — ta sẽ đối chiếu độ lệch này ngay ở Frontend 1!
2. **`updateUserByAdmin` không có bước chặn Admin tự khóa chính mình ở Backend:** Service nhận `UUID id` mà không nhận `currentUserId` để kiểm tra `id.equals(currentUserId)`. Việc vô hiệu hóa nút tự khóa/đổi quyền hiện chỉ thực hiện ở giao diện (`AdminUsersPage` / `UserTableRow`), nên nếu gọi thẳng API bằng Postman Admin vẫn tự khóa mình được (nếu lỡ tay, phải mở lại qua SQL).

### Câu 4. Tại sao `AuthServiceImpl.login()` phải kiểm tra mật khẩu xong rồi mới gọi `requireActive(user)`?

Nếu kiểm tra `requireActive(user)` trước khi so mật khẩu `BCrypt`, kẻ tấn công chỉ cần thử gửi bừa mật khẩu cho danh sách username để dò xem tài khoản nào đang bị `BANNED` hoặc `INACTIVE` (dạng rò rỉ trạng thái tài khoản — *account enumeration*). Chỉ báo `AUTH_ACCOUNT_LOCKED` sau khi `passwordEncoder.matches()` đúng vừa giữ an toàn thông tin, vừa báo lỗi chính xác cho chủ tài khoản thật.

## Backend 5 · Chín endpoint Auth/User/Admin và bảng mã lỗi

Mọi luồng đăng nhập, hồ sơ và quản trị người dùng nằm gọn trong ba Controller: `AuthController` (4 endpoint), `UserProfileController` (3 endpoint) và `AdminUserController` (2 endpoint). Ta giữ hai câu hỏi: **(1) Tại sao `/auth/login` và `/auth/refresh-token` lại trả HTTP `201 Created` thay vì `200 OK`?** **(2) Ngoài `/api/v1/admin/users`, còn chi tiết nào đáng chú ý về Swagger và kiểu trả về của `PUT /admin/users/{id}`?**

### 1. Bảng đầy đủ cả 9 endpoint

| Controller & Endpoint | HTTP Status thành công | Quyền & Đầu vào | Đầu ra `ApiResponse<T>` |
|---|---|---|---|
| `POST /api/v1/auth/register` | `201 Created` | Public (`RegisterRequest`) | `UserProfileResponse` + message tiếng Việt. |
| `POST /api/v1/auth/login` | **`201 Created`** | Public (`LoginRequest`) | `LoginResponse` (khớp hợp đồng sinh tài nguyên phiên mới theo spec B02). |
| `POST /api/v1/auth/refresh-token` | **`201 Created`** | Public (`RefreshTokenRequest`) | `RefreshTokenResponse` (sinh Access Token mới). |
| `POST /api/v1/auth/logout` | `204 No Content` | Public (`RefreshTokenRequest`) | Body rỗng. |
| `GET /api/v1/users/me` | `200 OK` | Authenticated (`@AuthenticationPrincipal UserPrincipal`) | `UserProfileResponse` |
| `PUT /api/v1/users/me` | `200 OK` | Authenticated (`UpdateProfileRequest`) | `UserProfileResponse` |
| `PUT /api/v1/users/me/password` | `204 No Content` | Authenticated (`ChangePasswordRequest`) | Body rỗng. |
| `GET /api/v1/admin/users` | `200 OK` | `SUPER_ADMIN` qua `SecurityConfig` (`Pageable`) | `PageResponse<AdminUserResponse>` |
| `PUT /api/v1/admin/users/{id}` | `200 OK` | `SUPER_ADMIN` qua `SecurityConfig` (`AdminUpdateUserRequest`) | `ApiResponse<UUID>` (`data` là chuỗi UUID, không bọc `{ id: ... }`). |

*Lưu ý về Swagger & phân quyền:* Ba Controller Auth/User/Admin hiện **chưa gắn annotation Swagger `@Tag` / `@Operation`** như các module B04, B11, nên trên Swagger UI chúng hiển thị theo tên class mặc định (`auth-controller`, `user-profile-controller`, `admin-user-controller`). Và trên `AdminUserController` có comment ghi chú cũ nhắc bổ sung `@PreAuthorize`, nhưng thực tế quyền `SUPER_ADMIN` cho toàn bộ `/api/v1/admin/**` đã được khóa chặt ở `SecurityConfig` rồi.

### 2. Đọc thẳng `AuthController` và `UserProfileController`

```java
@PostMapping("/login")
public ResponseEntity<ApiResponse<LoginResponse>> login(@Valid @RequestBody LoginRequest request) {
    return ResponseEntity.status(HttpStatus.CREATED).body(ApiResponse.success(authService.login(request)));
}

@PutMapping("/me/password")
public ResponseEntity<Void> changePassword(
        @Valid @RequestBody ChangePasswordRequest request, @AuthenticationPrincipal UserPrincipal principal) {
    userService.changePassword(principal.userId(), request);
    return ResponseEntity.noContent().build();
}
```

| Chi tiết ở Controller | Đọc thành lời |
|---|---|
| `HttpStatus.CREATED` (`201`) trên `/login` & `/refresh-token` | Tài liệu hợp đồng B02 coi mỗi lần đăng nhập hay làm mới token là **tạo ra một phiên / Access Token mới**, nên trả `201` thay vì `200`. Frontend dùng Axios chỉ kiểm tra status `2xx` nên chạy mượt mà với `201`. |
| `@AuthenticationPrincipal UserPrincipal principal` | Lấy thẳng danh tính đã được `JwtAuthenticationFilter` giải mã và nhét vào `SecurityContextHolder` (gồm `userId`, `username`, `role`) mà không cần đọc thêm DB ở Controller. |
| `PUT /api/v1/admin/users/{id}` trả `ApiResponse<UUID>` | Jackson tuần tự hóa `UUID` thành chuỗi JSON `"data": "9c2e..."`, không bọc object `{ "id": "..." }`. Frontend chỉ chờ `await updateAdminUser(...)` hoàn tất `200 OK` rồi tăng `reloadKey` nạp lại bảng nên vẫn tương thích. |
| `ResponseEntity<Void>` (`204 No Content`) | Cả `/auth/logout` lẫn `/users/me/password` thành công không trả body JSON; Axios nhận `204` coi như hoàn thành sạch sẽ. |

### 3. Bảng mã lỗi chuẩn của module Auth

| HTTP Status | `code` trong `ErrorResponse` | Khi nào phát sinh? |
|---|---|---|
| `400` | `VALIDATION_ERROR` | Thiếu field `@NotBlank`, mật khẩu `< 8` hoặc `> 72`, regex username sai, sai định dạng email, hoặc role gửi lên không có trong bảng `roles`. |
| `401` | `UNAUTHENTICATED` | Gọi endpoint bảo vệ mà không mang header `Authorization: Bearer ...`. |
| `401` | `AUTH_INVALID_CREDENTIALS` | Sai `username`/`password` khi Login, hoặc sai `oldPassword` khi đổi mật khẩu. |
| `401` | `AUTH_TOKEN_EXPIRED` | Access Token hết hạn ở `JwtAuthenticationFilter` hoặc Refresh Token hết hạn ở `AuthServiceImpl`. |
| `401` | `AUTH_TOKEN_INVALID` / `AUTH_TOKEN_BLACKLISTED` / `REFRESH_TOKEN_NOT_FOUND` / `REFRESH_TOKEN_INVALID` | Sai chữ ký JWT, dùng nhầm Refresh Token làm Access Token (hoặc ngược lại), hoặc `jti` đã bị `revoked = true` / không tồn tại / quá hạn `expiresAt` trong DB. |
| `401` | `AUTH_ACCOUNT_LOCKED` | Tài khoản có `status != ACTIVE` (bị `BANNED`/`INACTIVE`), bị chặn ngay ở Login, Refresh lẫn từng request qua Filter. |
| `403` | `FORBIDDEN` | Đã đăng nhập với role `USER` nhưng gọi `/api/v1/admin/users/**`. |
| `409` | `USERNAME_ALREADY_EXISTS` / `EMAIL_ALREADY_EXISTS` / `CONFLICT` | Trùng `username` hoặc `email` lúc đăng ký / sửa Profile (kể cả trùng do 2 request gửi song song bị `saveAndFlush` tóm). |
| `404` | `USER_NOT_FOUND` | Không tìm thấy `id` người dùng ở Profile hoặc Admin update. |

### Câu 5. Tại sao người dùng `USER` gọi `/api/v1/admin/users` lại nhận `403 FORBIDDEN` còn dùng token hết hạn gọi `/api/v1/users/me` nhận `401`?

`401 Unauthorized` nghĩa là **chưa chứng minh được danh tính hợp lệ** (`AuthenticationEntryPoint` xử lý khi chưa có token, token hết hạn, token sai hoặc tài khoản bị khóa). `403 Forbidden` nghĩa là **đã xác thực danh tính hợp lệ là `USER` rồi, nhưng không đủ vai trò `SUPER_ADMIN`** để đi vào `/api/v1/admin/**`, nên `JwtAccessDeniedHandler` từ chối.

## Frontend 1 · Types và Validation (đối chiếu FE với BE)

Sang phía React (`frontend/src/features/auth/`). Nhìn qua cứ tưởng Validation Frontend và Backend giống hệt nhau, nhưng khi đọc thẳng từng dòng mã nguồn, bạn sẽ phát hiện **vài độ lệch rất thật** giữa form React và DTO Java. Ta giữ hai câu hỏi: **(1) Hợp đồng TypeScript bên Frontend đang lược bớt trường nào so với Java DTO?** **(2) Khi đổi mật khẩu, quy tắc form Frontend và DTO Backend đang vênh nhau ở những điểm nào?**

### 1. Types trong `frontend/src/features/auth/types.ts` (103 dòng)

- **`LoginRequest` / `RegisterRequest` / `LogoutRequest` / `ChangePasswordRequest` / `AdminUpdateUserRequest`:** khớp tên thuộc tính `camelCase` với Backend.
- **`LoginResponse`:** nhận `{ accessToken, refreshToken, expiresIn, user: UserSummary }` với `user` chỉ có `{ id, username, role: 'SUPER_ADMIN' | 'USER' }` (**không có `email`**).
- **`RefreshTokenResponse`:** khai báo `{ accessToken, expiresIn }` — bỏ qua `refreshToken` trả về vì Backend dùng Refresh Token tĩnh (không xoay vòng), giữ nguyên token cũ trong `authStore`.
- **`UserProfileResponse`:** khai báo `{ id, username, email, role }`. **Điểm lệch nhỏ:** DTO Backend (`UserProfileResponse.java`) thực tế có trả thêm **`fullName`** (không có `createdAt`), nhưng interface `UserProfileResponse` bên Frontend chưa khai báo `fullName?` nên màn Profile hiện tại không hiển thị họ tên đầy đủ từ server.
- **`AdminUserResponse`:** `{ id, username, email, role, createdAt, isLocked? }` (khớp DTO Backend, không có `fullName`).

### 2. Đối chiếu ba file Validation phía Frontend với Backend DTO

Đọc trích đoạn từ `utils/registerValidation.ts` và `utils/passwordValidation.ts` để thấy cách Frontend kiểm tra form bằng **hàm thuần** (tách khỏi JSX để unit test độc lập không cần render DOM):

```ts
// registerValidation.ts
const trimmedUsername = form.username ? form.username.trim() : '';
if (!trimmedUsername) {
  errors.username = 'Tên đăng nhập không được để trống.';
} else if (trimmedUsername.length < 3 || trimmedUsername.length > 50) {
  errors.username = 'Tên đăng nhập phải từ 3 đến 50 ký tự.';
} else if (!USERNAME_REGEX.test(trimmedUsername)) { ... }

if (!form.password || !form.password.trim()) {
  errors.password = 'Mật khẩu không được để trống.';
} else if (form.password.length < 8) {
  errors.password = 'Mật khẩu phải có tối thiểu 8 ký tự.';
} else if (form.password.length > 72) {
  errors.password = 'Mật khẩu không được vượt quá 72 ký tự.';
}
```

```ts
// passwordValidation.ts
if (!newPassword.trim()) {
  errors.newPassword = 'Vui lòng nhập mật khẩu mới';
} else if (newPassword.length < 8) {
  errors.newPassword = 'Mật khẩu mới phải có tối thiểu 8 ký tự';
} else if (newPassword === oldPassword) {
  errors.newPassword = 'Mật khẩu mới không được trùng với mật khẩu hiện tại';
}
```

| File Frontend & Hàm | Kiểm tra gì trên form? | Đối chiếu & Độ lệch so với Backend |
|---|---|---|
| `utils/loginValidation.ts` (`validateLoginForm`) | `username.trim()` bắt buộc; `password` bắt buộc (không trim khoảng trắng đầu/cuối của mật khẩu để tránh sửa ý định người dùng). | Khớp `LoginRequest` (`@NotBlank`). |
| `utils/registerValidation.ts` (`validateRegisterForm`) | `username` sau trim `3–50` ký tự và match `/^[A-Za-z0-9._-]+$/`; `email` sau trim `<= 100` ký tự và regex; `password` **khác rỗng sau trim, độ dài `8–72`**; `confirmPassword === password`; `fullName` sau trim `<= 100`. | Khớp chặt nhất với `RegisterRequest.java`, có đủ trần **`max 72`** cho BCrypt! Điểm lệch nhỏ: nếu người dùng nhập một mật khẩu toàn dấu cách dài 10 ký tự (`"          "`), BE `@NotBlank` cũng từ chối, còn ở FE dùng `.trim()` để check rỗng. |
| `utils/passwordValidation.ts` (`validateChangePassword`) | `oldPassword` không rỗng sau trim; `newPassword` không rỗng sau trim, `>= 8` ký tự, và **`newPassword !== oldPassword`**; `confirmPassword === newPassword`. | **3 độ lệch rõ với `ChangePasswordRequest.java` & `UserServiceImpl`:** (1) FE **thiếu trần `max 72`** (nhập 80 ký tự là BE trả `400 VALIDATION_ERROR`); (2) FE chặn `newPassword === oldPassword` nhưng BE không kiểm tra quy tắc này; (3) Hộp thoại xác nhận / notice ở màn Profile ghi thông điệp phiên làm việc được bảo vệ/làm mới, nhưng thực tế BE `changePassword` **không thu hồi Refresh Token cũ**. |
| `utils/authRequestError.ts` (`getAuthRequestErrorKind`) | Phân loại lỗi Axios khi đăng nhập/đăng ký thành `'connection'` (`ERR_NETWORK`, `ERR_CONNECTION_REFUSED`, `ECONNABORTED`, `ETIMEDOUT`), `'temporary'` (HTTP `5xx`), hoặc `'other'`. | Giúp UI hiển thị đúng nút *Thử lại* khi lỗi tạm thời/mạng và nút *Cổng cứu hộ LAN* khi mất kết nối tới máy chủ. |

### 3. Kiến thức mới · Dữ liệu được chuẩn hóa qua mấy lượt trước khi chạm PostgreSQL?

Thử theo dấu một ví dụ đăng ký với đầu vào: `username = "  Nguyen.An  "`, `email = "  AN.NGUYEN@Gmail.COM  "`, `fullName = "   "`.
1. **`registerValidation.ts`:** Kiểm tra trên `.trim()` nên không báo lỗi rỗng vì có khoảng trắng thừa hai đầu.
2. **`features/auth/api.ts` (`register()`):** Chủ động gửi `{ username: request.username.trim(), email: request.email.trim().toLowerCase(), password: request.password, fullName: request.fullName?.trim() || undefined }` → lúc này JSON gửi đi đã sạch (`"Nguyen.An"`, `"an.nguyen@gmail.com"`, bỏ `fullName`).
3. **`AuthServiceImpl.register()`:** Không tin client gửi gì từ Postman/curl, tự chạy lại `.trim()` và `.toLowerCase(Locale.ROOT)` một lần nữa ở server rồi mới tra trùng `existsByUsername` / `existsByEmail` và `saveAndFlush`. Nhờ vậy hai người không thể đăng ký hai tài khoản phân biệt bằng chữ hoa/thường email (`A@gmail.com` vs `a@gmail.com`).

### Câu 6. Vì sao khi bấm Login, code `useLogin` chỉ `.trim()` trường `username` chứ không `.trim()` trường `password`?

Người dùng hay vô tình gõ hoặc copy-paste thừa dấu cách ở đầu/cuối `username`, nên `.trim()` username giúp đăng nhập không bị lỗi oan. Còn dấu cách nằm trong mật khẩu (nếu có) lại là một phần ký tự thật tạo nên mã băm BCrypt; nếu Frontend tự ý `.trim()` mất dấu cách đầu/cuối của `password`, chuỗi gửi đi sẽ khác với mật khẩu gốc mà người dùng đã đăng ký. (Ngược lại, `useChangePassword.ts` dòng 63–64 hiện đang gọi `.trim()` trên `oldPassword` và `newPassword` trước khi gọi API — đó cũng là một chi tiết nhỏ nên đồng nhất lại nếu muốn hỗ trợ mật khẩu có dấu cách hai đầu).

## Frontend 2 · API Client, authStore và Axios 401 Interceptor

Bài này mở ba file nền tảng của toàn bộ phiên đăng nhập: `frontend/src/features/auth/api.ts`, `frontend/src/store/authStore.ts` và `frontend/src/services/axiosClient.ts`. Ta giữ hai câu hỏi xuyên suốt: **(1) Nếu tại thời điểm Access Token vừa hết hạn, Dashboard gửi cùng lúc 3 API (`/stats`, `/devices`, `/config`), chuyện gì ngăn trình duyệt gọi `/refresh-token` tận 3 lần?** **(2) Nếu vừa bấm đổi tài khoản mà một request cũ của tài khoản trước vẫn đang bay trên mạng, cơ chế nào chặn nó ghi nhầm phiên?**

### 1. Đủ 7 hàm trong `frontend/src/features/auth/api.ts`

| Hàm trong `api.ts` | Request HTTP | Đầu vào & Lưu ý thực tế |
|---|---|---|
| `register(request)` | `POST /api/v1/auth/register` | Tự `.trim()` `username`, `.trim().toLowerCase()` `email`, chuyển `fullName` rỗng thành `undefined`; trả `UserProfileResponse`. |
| `login(request)` | `POST /api/v1/auth/login` | Tự `.trim()` `username` (giữ nguyên `password`), trả `LoginResponse`. |
| `logout(request)` | `POST /api/v1/auth/logout` | Nhận `{ refreshToken }`, bọc `try/catch` nuốt lỗi mạng có chủ đích. **Điểm lệch thực tế:** Hiện tại `AppHeader.handleLogout()` không gọi hàm này mà chỉ gọi thẳng `clearAuth()`. |
| `getMyProfile()` | `GET /api/v1/users/me` | Tải lười (*lazy load*) hồ sơ chi tiết khi mở trang `/profile`. |
| `changePassword(request)` | `PUT /api/v1/users/me/password` | Gửi `{ oldPassword, newPassword }`, trả `Promise<void>`. |
| `getAdminUsers(params?)` | `GET /api/v1/admin/users` | Query `{ page, size, sort }`, trả `PageResponse<AdminUserResponse>`. |
| `updateAdminUser(id, request)` | `PUT /api/v1/admin/users/{id}` | Gửi `{ role, isLocked }` tới `/api/v1/admin/users/${id}`. **Lưu ý kiểu:** `api.ts` khai báo trả về `Promise<{ id: string }>` trong khi BE trả `ApiResponse<UUID>` (chuỗi UUID), nhưng `useAdminUsers` chỉ `await` xong rồi gọi `refreshUsers()` nên không bị lỗi runtime. |

*(Lưu ý: Hiện trên Frontend chưa tạo hàm `updateProfile` cho `PUT /api/v1/users/me`, nên trang `/profile` mới cho xem hồ sơ và đổi mật khẩu).*

### 2. Toàn bộ state và cơ chế dọn sạch phiên trong `useAuthStore`

Mở `frontend/src/store/authStore.ts` (82 dòng):

| Thuộc tính / Hàm | Giá trị ban đầu | Lưu `localStorage`? | Dùng cho việc gì? |
|---|---|---|---|
| `accessToken` | `null` | Có | Bearer token gắn vào mọi request qua `axiosClient`. |
| `refreshToken` | `null` | Có | Token 7 ngày dùng để gọi `/auth/refresh-token` khi Access Token hết hạn. |
| `user` | `null` | Có | Object `AuthUser` (`{ id, username, role }`) phục vụ hiển thị tên và ẩn/hiện menu Admin. |
| `sessionVersion` | `0` | **Không** | Tự `+ 1` mỗi lần gọi `setAuth` hoặc `clearAuth`. Dùng để phân biệt request thuộc phiên cũ hay phiên mới. |
| `hasHydrated` | `false` | **Không** | Chỉ chuyển thành `true` trong `onRehydrateStorage` sau khi Zustand đọc xong `localStorage['auth-storage']`. Không lưu xuống storage vì nếu lưu `true`, lần F5 sau `ProtectedRoute` sẽ đọc nhầm cờ `true` trước khi hydrate xong! |
| `registerAuthCleanup(cb)` | `Set<() => void>` | — | Sổ đăng ký callback dọn rác cho các store khác (`useEnergyStore`, `useDashboardStore`, thông báo...). Mỗi khi `clearAuth()` hoặc đổi sang user khác trong `setAuth()`, `runAuthCleanups()` chạy sạch các callback này. |

### 3. Đọc chậm Axios Interceptor xử lý `401`, Single-Flight Refresh & `AUTH_ACCOUNT_LOCKED`

Mở `frontend/src/services/axiosClient.ts` (105 dòng). Hãy đọc thẳng phần cốt lõi của cả Request Interceptor và Response Interceptor:

```ts
let pendingRefresh: { sessionVersion: number; promise: Promise<void> } | null = null;
// Request Interceptor:
const { accessToken, sessionVersion } = useAuthStore.getState();
if (config._sessionVersion !== undefined && config._sessionVersion !== sessionVersion) {
  throw new CanceledError('Authentication session changed');
}
config._sessionVersion = sessionVersion;
if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
```

Và bên Response Interceptor khi nhận `error.response?.status === 401`:

```ts
if (errorData?.code === 'AUTH_ACCOUNT_LOCKED') {
  clearAuth();
  toast.error(errorData.message || 'Tài khoản của bạn đã bị khóa bởi quản trị viên.');
  return Promise.reject(error);
}
if (originalRequest.url?.includes('/auth/refresh-token') || originalRequest.url?.includes('/auth/login')) {
  clearAuth();
  return Promise.reject(error);
}
originalRequest._retried = true;
if (accessToken && originalRequest.headers.get('Authorization') !== `Bearer ${accessToken}`) {
  return axiosClient(originalRequest);
}
if (pendingRefresh?.sessionVersion !== sessionVersion) {
  const promise = refreshAccessToken(sessionVersion).finally(() => {
    if (pendingRefresh?.promise === promise) pendingRefresh = null;
  });
  pendingRefresh = { sessionVersion, promise };
}
await pendingRefresh.promise;
return axiosClient(originalRequest);
```

Hãy theo dõi kịch bản **3 request (`A`, `B`, `C`) gửi đồng thời lúc Access Token hết hạn**:
1. Cả `A`, `B`, `C` đều gắn cùng `accessToken` cũ và cùng `_sessionVersion = 1`.
2. Server trả `401 AUTH_TOKEN_EXPIRED` cho cả 3.
3. **Request `A` về trước:** Kiểm tra không phải `AUTH_ACCOUNT_LOCKED`, gắn `_retried = true`. Thấy `pendingRefresh` đang là `null` → tạo một `Promise` gọi thẳng `axios.post(.../api/v1/auth/refresh-token)` (gọi `axios` gốc chứ **không qua `axiosClient`** để tránh vòng lặp interceptor), rồi gán vào `pendingRefresh`.
4. **Request `B` về sau vài mili-giây:** Cũng chạy xuống `if (pendingRefresh?.sessionVersion !== sessionVersion)` → thấy `pendingRefresh` đang có cùng `sessionVersion = 1` → **không gọi API mới**, đứng chờ chung `await pendingRefresh.promise` (**Single-Flight Lock**).
5. `refreshAccessToken` thành công, cập nhật `useAuthStore.setState({ accessToken: newToken })` nếu `sessionVersion` vẫn bằng `1` (lưu ý nhỏ: `refreshAccessToken` **chỉ cập nhật `accessToken`, không cập nhật `user.role`** trong `authStore`, nên nếu Admin vừa nâng/hạ quyền của bạn thì token mới đã có quyền mới, nhưng giao diện React vẫn giữ `user.role` cũ cho tới lần Login tiếp theo!).
6. Cả `A` và `B` thoát `await`, gọi `axiosClient(originalRequest)` — lúc này Request Interceptor tự động gắn `accessToken` mới cho cả hai. Nếu **Request `C`** về muộn sau khi `pendingRefresh` đã xong và bị dọn về `null`, nhánh ở dòng 83 thấy `Authorization` cũ trong `C` khác với `accessToken` mới trong store nên gửi lại `C` ngay mà **cũng không phải gọi refresh thêm lần nữa**!
7. Nếu server trả **`AUTH_ACCOUNT_LOCKED`**, interceptor **không thử refresh vô ích** mà gọi ngay `clearAuth()` và hiện `toast.error`, lập tức đá người dùng về `/login`.

### Câu 7. Vì sao `refreshAccessToken()` lại gọi `axios.post(...)` trực tiếp thay vì gọi qua `axiosClient.post(...)`, và chuyện gì xảy ra nếu refresh thất bại?

Nếu gọi `/api/v1/auth/refresh-token` qua `axiosClient` khi token có vấn đề, chính request refresh trả `401` lại có nguy cơ đi vào Response Interceptor. Gọi trực tiếp `axios.post(...)` tách hoàn toàn đường gọi refresh khỏi chuỗi interceptor, vừa kiểm soát chặt việc đối chiếu `sessionVersion` trước khi ghi đè `accessToken`. Nếu `refreshAccessToken` ném lỗi (Refresh Token hết hạn hoặc bị thu hồi), khối `catch` kiểm tra đúng phiên rồi gọi `clearAuth()` để xóa sạch token và đưa về `/login`.

## Frontend 3 · ProtectedRoute và năm Custom Hook của Auth

Có token và Interceptor rồi, bây giờ xem React Router bảo vệ trang kín thế nào khi F5 và 5 custom hook tách nghiệp vụ khỏi UI ra sao. Ta giữ hai câu hỏi: **(1) Tại sao F5 ở trang `/devices` đang đăng nhập lại có nguy cơ bị đá nhầm ra `/login` nếu thiếu `hasHydrated`?** **(2) Đường dẫn sâu nào được `useLogin` cho phép quay lại sau khi đăng nhập thành công?**

### 1. `ProtectedRoute.tsx` (`frontend/src/routes/ProtectedRoute.tsx`, 21 dòng)

```tsx
export default function ProtectedRoute({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const accessToken = useAuthStore((state) => state.accessToken);
  const hasHydrated = useAuthStore((state) => state.hasHydrated);

  if (!hasHydrated) {
    return null;
  }
  if (!accessToken) {
    return <Navigate to="/login" replace state={{ from: pathname }} />;
  }
  return children;
}
```

| Dòng code | Giải thích tại sao viết như vậy? |
|---|---|
| `if (!hasHydrated) return null;` | Zustand `persist` khởi tạo state ban đầu từ giá trị mặc định (`accessToken: null`) rồi mới hydrate từ `localStorage` ở pha sau. Chờ `hasHydrated === true` ngăn màn hình F5 nháy chuyển nhầm sang `/login`. |
| `state={{ from: pathname }}` | Ghi nhớ người dùng vừa định mở URL nào (ví dụ `/notifications/<uuid>`) trước khi bị đẩy sang Login. |
| Không kiểm tra `role` ở `ProtectedRoute` | `ProtectedRoute` hiện chỉ kiểm tra **đã đăng nhập hay chưa (`!accessToken`)**. Việc chặn `USER` thường xem giao diện `/admin/users` được thực hiện bên trong chính `AdminUsersPage` (và chặn chặt dữ liệu ở Backend `SecurityConfig`). |

### 2. Bảng đầy đủ cả 5 Custom Hook trong `frontend/src/features/auth/hooks/`

| Hook | State & Hàm trả về | Hành vi nghiệp vụ & Chi tiết cần nhớ |
|---|---|---|
| `useLogin()` | `form`, `errors`, `serverError`, `isLoading`, `updateField`, `handleSubmit` | Validate form → trim `username` → gọi `api.login` → `setAuth(...)`. Đáng chú ý nhất (sau đợt merge Notification): đọc `location.state?.from`; nếu khớp regex **`/^\/notifications\/[0-9a-f-]{36}$/i`** thì điều hướng thẳng tới chi tiết thông báo đó, còn mọi trang khác hiện đều đưa về `'/'` (`navigate(detailPath ? from : '/', { replace: true })`). Nếu gặp lỗi mạng hoặc server `5xx`, `getAuthRequestErrorKind` phân loại vào `serverError` (`AuthRequestError \| null`) để `AuthError` hiện nút *Thử lại* / *Cổng cứu hộ LAN*. |
| `useRegister()` | `form`, `errors`, `serverError`, `isLoading`, `isSuccess`, `registeredUser`, `updateField`, `handleSubmit` | Validate bằng `validateRegisterForm`, gọi `api.register` (không tự động đăng nhập luôn, lưu `registeredUser` và bật `isSuccess` để chuyển sang màn chào mừng có link qua Login). Khi sửa input qua `updateField`, tự xóa `serverError` cũ nếu có. |
| `useProfile()` | `profile`, `isLoading`, `error`, `refreshProfile` | Dùng cờ `isMounted` chống setState sau unmount; tự động gọi `getMyProfile()` 1 lần khi mở `/profile`. |
| `useChangePassword(onSuccess?)` | `oldPassword`, `newPassword`, `confirmPassword`, `fieldErrors`, `isConfirmOpen`, `isSubmitting`, `serverSuccess`, `serverError`, `handleSubmit`, `confirmChangePassword` | Submit form chỉ validate rồi mở `ConfirmDialog` (`setIsConfirmOpen(true)`). Chỉ khi xác nhận mới gọi `api.changePassword` — lưu ý `useChangePassword` gọi `.trim()` lên cả `oldPassword` lẫn `newPassword` trước khi gửi. |
| `useAdminUsers(isSuperAdmin)` | `users`, `filteredUsers`, `isLoading`, `serverError`, `successMessage`, `page`, `setPage`, `pageSize`, `totalPages`, `totalElements`, `searchQuery`, `setSearchQuery`, `refreshUsers`, `handleUpdateUser`, `setServerError`, `setSuccessMessage` | Chỉ gọi `getAdminUsers({ page, size: 10, sort: 'createdAt,desc' })` khi `isSuperAdmin === true`. Cho phép đổi vai trò (`TOGGLE_ROLE`) hoặc khóa/mở (`TOGGLE_LOCK`) qua `updateAdminUser`. **Lưu ý thực tế:** ô tìm kiếm `searchQuery` chỉ **lọc cục bộ trong 10 user của trang hiện tại** (`filteredUsers`) chứ không gửi query `q` xuống Backend. |

### 3. Đọc chậm `useLogin()` và `useAdminUsers()`

Mở `frontend/src/features/auth/hooks/useLogin.ts` (78 dòng):

```ts
const data = await login({
  username: form.username.trim(),
  password: form.password,
});
setAuth(data.accessToken, data.refreshToken, data.user);
const from = location.state?.from;
const detailPath = typeof from === 'string' && /^\/notifications\/[0-9a-f-]{36}$/i.test(from);
navigate(detailPath ? from : '/', { replace: true });
```

1. **Validate trước khi gọi mạng:** `handleSubmit` gọi `e.preventDefault()`, xóa `serverError` cũ, chạy `validateLoginForm(form)`. Nếu còn lỗi ô nhập thì `setErrors(validationErrors)` và thoát ngay.
2. **Xử lý thành công & điều hướng sau khi login:** Lưu token + user vào `authStore` qua `setAuth(...)` (`sessionVersion` tăng lên `+1`). Kiểm tra `location.state?.from` do `ProtectedRoute` gửi sang: chỉ khi khớp UUID thông báo `/notifications/<uuid>` mới giữ đường dẫn sâu, còn lại về `'/'` với `{ replace: true }` để bấm nút Back trình duyệt không quay lại màn Login.
3. **Phân biệt mất mạng vs sai mật khẩu ở khối `catch`:** Gọi `getAuthRequestErrorKind(axiosErr)` (`utils/authRequestError.ts`). Nếu `kind === 'connection'` (`ERR_NETWORK`, `ERR_CONNECTION_REFUSED`, `ECONNABORTED`, `ETIMEDOUT`), đặt `serverError` với `connectionErrorMessage` (*"Không thể kết nối đến máy chủ..."*); ngược lại giữ `kind` (`'temporary'` với `5xx`, `'other'` với `4xx`) và đọc `axiosErr?.response?.data?.message` từ `ErrorResponse` của Backend (`AUTH_INVALID_CREDENTIALS` hoặc `AUTH_ACCOUNT_LOCKED`).

Ở `useAdminUsers(isSuperAdmin)`, để ý hai mẫu bảo vệ React Hook quen thuộc:
- **`isMounted` cleanup trong `useEffect`:** Nếu Admin bấm chuyển trang khi request `getAdminUsers` đang chạy dở, hàm cleanup đặt `isMounted = false` ngăn lỗi cập nhật state trên component đã unmount.
- **`reloadKey` counter:** Mỗi lần đổi role/khóa user thành công hoặc bấm nút Làm mới, `refreshUsers()` tăng `reloadKey + 1` để kích hoạt `useEffect` gọi lại `getAdminUsers` giữ nguyên trang `page` đang đứng.

### Câu 8. Tại sao khi nhấn từ một đường dẫn thông báo `/notifications/<uuid>` lúc chưa đăng nhập, đăng nhập xong web mở lại đúng thông báo đó, còn từ `/energy` thì lại về `/`?

Mở `useLogin.ts` dòng 48–50: có một kiểm tra regex tường minh `const detailPath = typeof from === 'string' && /^\/notifications\/[0-9a-f-]{36}$/i.test(from); navigate(detailPath ? from : '/', { replace: true });`. Khi bấm link thông báo từ Telegram hay trình duyệt lúc chưa đăng nhập, `ProtectedRoute` lưu đường dẫn đó vào `location.state.from`, và `useLogin` chỉ cho phép quay thẳng về chi tiết thông báo khớp UUID, còn các route khác mặc định đưa về trang tổng quan `/`.

## Frontend 4 · Các trang tài khoản, bảng quản trị và nút Đăng xuất

Tất cả các trang giao diện Auth đều đóng vai trò điều phối (*Layout Coordinator*), đẩy toàn bộ logic gọi API xuống Hook ở bài trước. Ta giữ hai câu hỏi: **(1) Màn Login/Register mới (sau đợt gọn hóa giao diện `#79` & minh họa `#84`) kết nối với `AuthLayout`, `AuthError` và `OfflineRescueModal` ra sao?** **(2) Nếu bấm Đăng xuất trên `AppHeader`, Refresh Token trong PostgreSQL có bị thu hồi không?**

### 1. Bốn trang Auth + các Component con + `AppHeader`

| Trang / Component | Vai trò & Lưu ý thực tế trong mã nguồn |
|---|---|
| `LoginPage.tsx` (85 dòng) + `AuthLayout.tsx` (60 dòng) + `AuthError.tsx` (41 dòng) | `AuthLayout` chia 2 cột trên desktop (`lg:grid-cols-[45fr_55fr]`): cột trái có logo `GIOSTT`, nút đổi theme Sáng/Tối và vùng form; cột phải hiển thị ảnh minh họa IoT tĩnh `/assets/auth-iot-illustration.svg` (ESP32 điều khiển qua LAN khi mất kết nối đám mây). Bên trong `LoginPage`: nếu `hasHydrated && accessToken` tự chuyển sang `/`; dùng `AuthError` hiển thị lỗi (có nút *Thử lại* khi `kind !== 'other'` và nút *Cổng cứu hộ LAN* khi `kind === 'connection'`), form `username` + `password` (`showPasswordToggle`), link `/register`, và nút mở `OfflineRescueModal` khi không ở trạng thái lỗi kết nối. *(Các phần UI mẫu cũ như `rememberMe`, Quên mật khẩu, SSO và terminal MQTT giả lập đã được dọn bỏ ở đợt `#79` / `#84`).* |
| `RegisterPage.tsx` (68 dòng) + `RegisterForm.tsx` (103 dòng) | Dùng chung `AuthLayout` (`variant="register"`), `AuthError` và `RegisterForm`. Validate bằng `useRegister()`, hiện lỗi từng ô dưới input. Khi `isSuccess === true` chuyển sang khung `register-success-view` chào theo `registeredUser?.username \|\| form.username` kèm link sang `/login`. |
| `ProfilePage.tsx` (55 dòng) | Nối `useAuthStore` + `useProfile()`, chia 2 cột: bên trái `ProfileDetailsCard` (lấy `profile`, rơi về `fallbackUsername`/`fallbackRole`/`fallbackId` từ `authStore` lúc đang tải hoặc lỗi, kèm nút sao chép User ID) + `SecurityNoticeCard`; bên phải `ChangePasswordForm` kèm `ConfirmDialog` xác nhận trước khi gửi `PUT /users/me/password`. |
| `AdminUsersPage.tsx` (174 dòng) | Nếu `!isSuperAdmin`, render màn hình *"Quyền truy cập bị từ chối"* (chặn tại UI). Nếu là `SUPER_ADMIN`, render ô tìm kiếm, bảng `UserTable` + `UserTableRow`, và `UserActionModal` xác nhận trước khi nâng/hạ quyền hoặc khóa/mở khóa tài khoản. Trong `UserTableRow`, prop **`isSelf`** khóa cả hai nút Đổi vai trò và Khóa với chính tài khoản đang đăng nhập (kèm badge `(Bạn)`). |
| `AppHeader.tsx` (`layouts/AppHeader.tsx`) | Render tên người dùng, menu dropdown và nút Đăng xuất. **Lưu ý thực tế:** `handleLogout()` (dòng 80–84) hiện chỉ gọi `setIsProfileOpen(false); clearAuth(); navigate('/login', { replace: true });` — **chưa gọi `api.logout({ refreshToken })`** dù trong `api.ts` đã viết sẵn hàm đó. *(Chuỗi email giả `<username>@giostt.internal` cũ ở dropdown đã được dọn bỏ ở `#79`, hiện dropdown chỉ hiện `{user.username}`).* |

### 2. Bảng khu vực JSX cốt lõi trên các màn Auth

| Màn hình / Khu vực JSX | State & Điều kiện điều khiển hiển thị |
|---|---|
| `LoginPage` · `AuthError` & Cứu hộ LAN | `AuthError` chỉ render khi `serverError !== null`; tắt input và hiện spinner trên nút Submit khi `isLoading`; hiện nút *Cổng cứu hộ LAN* mở `OfflineRescueModal` ở cuối form khi `serverError?.kind !== 'connection'` (hoặc ngay trong `AuthError` khi mất mạng). |
| `ProfilePage` · `ProfileDetailsCard` | Nếu đang tải `isLoading` vẫn có fallback đọc username/role từ `authStore`; nếu `error` hiện thông báo không tải được email. |
| `ProfilePage` · `ChangePasswordForm` | Hiện banner xanh `serverSuccess` hoặc đỏ `serverError`, lỗi từng ô `fieldErrors`, và chỉ mở `ConfirmDialog` khi `isConfirmOpen === true`. |
| `AdminUsersPage` · Guard + Bảng | Nhánh `!isSuperAdmin` trả sớm màn hình từ chối; ngược lại render `UserTable` (khóa thao tác trên hàng `isSelf`), phân trang `page / totalPages` và `UserActionModal`. |

Chú ý cơ chế **hiển thị dự phòng (*graceful fallback*)** trên `ProfilePage.tsx`: khi vừa bấm vào `/profile`, `GET /api/v1/users/me` có thể mất vài trăm mili-giây mới về (hoặc bị lỗi mạng). Lúc đó `ProfilePage` truyền sẵn `fallbackUsername={authUser?.username}`, `fallbackRole={authUser?.role}`, `fallbackId={authUser?.id}` từ `useAuthStore` xuống `ProfileDetailsCard`, giúp màn hình vẫn hiện được tên đăng nhập và vai trò ngay lập tức chứ không trống trơn toàn bộ khung thông tin.

### 3. Đọc thẳng hai đoạn code quan trọng ở `AppHeader.tsx` và `UserTableRow.tsx`

```tsx
// frontend/src/layouts/AppHeader.tsx (dòng 80-84)
const handleLogout = () => {
  setIsProfileOpen(false);
  clearAuth();
  navigate('/login', { replace: true });
};
```

```tsx
// frontend/src/features/auth/components/UserTableRow.tsx (dòng 74-89)
<button
  type="button"
  disabled={isSelf}
  onClick={() => onSelectUserForAction(user, 'TOGGLE_ROLE')}
  title={
    isSelf
      ? 'Không thể tự đổi vai trò của chính mình'
      : user.role === 'SUPER_ADMIN' ? 'Hạ quyền xuống USER' : 'Nâng quyền lên SUPER_ADMIN'
  } ...>
```

Hai đoạn code ngắn này giải thích dứt điểm hai câu hỏi phản biện rất hay gặp:
1. Tại sao nút Đăng xuất ở `AppHeader` lập tức xóa `auth-storage` và chạy `authCleanupCallbacks` (xóa Energy + Dashboard store) nhưng **chưa gọi `POST /api/v1/auth/logout`**? Vì tác giả chỉ mới gọi `clearAuth()` tại client mà chưa gọi hàm `logout({ refreshToken })` vốn đã viết sẵn trong `features/auth/api.ts`.
2. Trên bảng quản trị, **tại sao Admin không thể tự hạ quyền hoặc tự khóa chính mình?** Vì `AdminUsersPage` tính `isSelf = user.id === currentUser?.id` và truyền xuống `UserTableRow` để khóa nút (`disabled={isSelf}`), còn nếu người dùng bấm lên dòng khác, `handleOpenActionModal(user, type)` lưu `selectedUser` và `actionType` để mở `UserActionModal` hỏi xác nhận rồi mới gọi `handleConfirmModalAction()` thực thi `PUT /api/v1/admin/users/{id}`.

**Đọc chậm tất cả handler trong `AdminUsersPage.tsx` và `ChangePasswordForm.tsx`:**

| Component & Handler | Làm gì theo thứ tự? |
|---|---|
| `AdminUsersPage.handleOpenActionModal(user, type)` | Lưu `selectedUser` và `actionType` (`'TOGGLE_ROLE'` hoặc `'TOGGLE_LOCK'`) để mở hộp thoại xác nhận `UserActionModal`. |
| `AdminUsersPage.handleConfirmModalAction()` | Bật `isUpdating = true`, gọi `await handleUpdateUser(selectedUser, actionType)` → đóng modal (`setSelectedUser(null)`). Nếu lỗi, trích `resp.data.message` vào `setServerError(...)`; tắt `isUpdating` trong `finally`. |
| `ChangePasswordForm` (`handleSubmit` → `confirmChangePassword`) | Bấm nút Lưu trên form chỉ chạy `validateChangePassword`; hợp lệ thì bật `ConfirmDialog` (`setIsConfirmOpen(true)`). Bấm Đồng ý trên hộp thoại mới gửi `PUT /api/v1/users/me/password`, hiện banner xanh `serverSuccess`, xóa trắng 3 ô input qua `resetForm()`. |

### Câu 9. Tại sao trên `AdminUsersPage`, Admin A không tự khóa mình được trên web, nhưng ở Backend `UserServiceImpl` lại làm được?

Ở giao diện (`AdminUsersPage` → `UserTableRow`), biến `isSelf = user.id === currentUser?.id` gắn `disabled={isSelf}` lên hai nút Đổi quyền và Khóa, tránh việc Admin bấm nhầm tự khóa mình. Tuy nhiên `UserServiceImpl.updateUserByAdmin(UUID id, AdminUpdateUserRequest)` không nhận ID người gọi để kiểm tra `id.equals(currentUserId)`, nên nếu gọi thẳng qua Swagger hoặc curl thì Backend vẫn thực thi bình thường.

**Cách trả lời khi bảo vệ.** “Phòng vệ nút tự khóa/tự hạ quyền hiện đặt ở tầng UI (`isSelf`); nếu nâng cấp chuẩn chặt cho Production chỉ cần truyền thêm `currentUserId` từ `@AuthenticationPrincipal` xuống `UserServiceImpl` để chặn từ server.”

## Frontend 5 · Nối toàn tuyến và ba luồng demo bảo vệ

Bây giờ ghép toàn bộ kiến trúc từ màn Login qua Axios Interceptor, `JwtAuthenticationFilter` xuống tới `users` / `refresh_tokens` và tập dượt ba kịch bản bảo vệ đắt giá nhất của phần F02 / B01–B02.

```text
React Page / Hook
    → api.ts gọi axiosClient (tự gắn Bearer accessToken + _sessionVersion)
    → JwtAuthenticationFilter (chặn ngay nếu hết hạn hoặc AUTH_ACCOUNT_LOCKED)
    → SecurityConfig (PUBLIC_PATHS / SUPER_ADMIN / authenticated)
    → Controller → AuthServiceImpl / UserServiceImpl → PostgreSQL
```

### Đọc nhanh đường đi của `sessionVersion` khi đổi tài khoản đột ngột

Trước khi đi vào 3 luồng demo, nhớ kỹ cơ chế chống rò rỉ phiên chéo giữa User A và User B:
1. User A đang ở `/dashboard`, `sessionVersion = 1`. Một request chậm của A vẫn đang bay trên mạng với `config._sessionVersion = 1`.
2. User A bấm Đăng xuất (`clearAuth()` tăng `sessionVersion` lên `2`, chạy hết `registerAuthCleanup` xóa cache Energy + Dashboard), rồi đăng nhập ngay vào User B (`setAuth()` tăng `sessionVersion` lên `3`).
3. Lúc request chậm từ bước 1 trả về (hoặc bị `401` định thử retry), Request Interceptor và Response Interceptor so sánh `originalRequest._sessionVersion (1) !== sessionVersion (3)` → lập tức hủy request đó bằng `CanceledError` / `Promise.reject`, tuyệt đối không cho dữ liệu hay vòng refresh của User A chạm vào cửa sổ của User B.

### Luồng 1. Đăng nhập, giữ phiên qua F5 và quay lại link thông báo

1. **Khi chưa đăng nhập:** Mở một URL chi tiết thông báo `/notifications/<uuid>`. `ProtectedRoute` kiểm tra `hasHydrated`: lúc vừa mở app trong vài mili-giây đầu `hasHydrated` còn `false` nên render `null` chờ đọc `localStorage`; khi hydrate xong thấy `accessToken === null`, chuyển sang `/login` và lưu `state: { from: '/notifications/...' }`.
2. **Đăng nhập thành công:** Mở DevTools tab **Network** và tab **Application → Local Storage**. Nhập `admin` / `ChangeMe123!`. Quan sát `POST /api/v1/auth/login` trả HTTP **`201 Created`** cùng JSON `{ accessToken, refreshToken, expiresIn: 900, user: { id, username, role: "SUPER_ADMIN" } }`.
3. **Quan sát store & điều hướng:** `useLogin` gọi `setAuth(...)` tăng `sessionVersion`, ghi xuống `localStorage['auth-storage']` (`partialize` cố ý loại bỏ `hasHydrated` và `sessionVersion`), đối chiếu regex UUID thông báo và mở lại đúng `/notifications/<uuid>`.
4. **Kiểm chứng F5:** Nhấn F5 ngay trên trang đó. `ProtectedRoute` đợi `hasHydrated` chuyển từ `false → true` (trong `onRehydrateStorage`) rồi giữ nguyên màn hình, không bị nháy ra `/login`.

### Luồng 2. Access Token hết hạn (`401 AUTH_TOKEN_EXPIRED`) → Single-Flight Refresh âm thầm

1. **Cách test thực tế khi bảo vệ:** Mở DevTools → Application → Local Storage → khóa `auth-storage`, sửa 1 ký tự ở phần chữ ký (cuối chuỗi) của `accessToken` để mô phỏng token không hợp lệ/hết hạn, **giữ nguyên `refreshToken`**.
2. **Quan sát Network khi bắn nhiều API song song:** Bấm chuyển sang `/energy` hoặc `/systems` (nơi bắn 2–3 `GET` cùng lúc). Cả 3 request đầu nhận **`401 Unauthorized`** từ `JwtAuthenticationEntryPoint` (đọc attribute `AUTH_ERROR_CODE` do `JwtAuthenticationFilter` ghi trước đó).
3. **Single-flight Lock trong `axiosClient.ts`:** Request về đầu tiên thấy `pendingRefresh` đang rỗng nên giữ khóa và gọi **1 request duy nhất** `POST /api/v1/auth/refresh-token` (HTTP `201`) trực tiếp bằng `axios.post` (không qua interceptor). Hai request đến cùng lúc chờ chung `await pendingRefresh.promise`. Refresh Token không xoay vòng (giữ nguyên chuỗi 7 ngày trong DB), `authStore` cập nhật `accessToken` mới (lưu ý `user.role` trong store chưa tự đổi nếu admin vừa đổi role), rồi cả 3 request gốc tự động được gửi lại (`_retried = true`) và trả `200 OK` mượt mà.

### Luồng 3. Admin khóa tài khoản đang online → Buộc đăng xuất tức thì (`AUTH_ACCOUNT_LOCKED`)

1. **Chuẩn bị hai trình duyệt:** Trình duyệt A đăng nhập bằng tài khoản `USER` thường (`user1`), đang đứng ở `/dashboard` hoặc `/energy` (nơi có polling 5 giây). Trình duyệt B đăng nhập bằng `SUPER_ADMIN` (`admin`) vào `/admin/users`.
2. **Thực hiện khóa ở trình duyệt B:** Bấm nút Khóa trên hàng `user1` (chú ý nút Khóa trên chính hàng `admin` có badge `(Bạn)` bị disable bởi `isSelf`) → xác nhận trên `UserActionModal` → gửi `PUT /api/v1/admin/users/{id}` với `{ role: "USER", isLocked: true }`. Backend chạy `UserServiceImpl.updateUserByAdmin()`: đổi `users.status = 'BANNED'` và gọi `refreshTokenRepository.revokeAllByUserId(id)` (`revoked = true`).
3. **Quan sát phản ứng tức thì ở trình duyệt A:** Ngay trong vòng 5 giây (hoặc ngay khi `user1` bấm nút bất kỳ), request chạm `JwtAuthenticationFilter`. Filter gọi `UserAccountStatusChecker.isBlocked()` → chạy truy vấn cực nhẹ `SELECT u.status FROM User u WHERE u.id = :id` thấy `BANNED != ACTIVE` → gắn `AUTH_ACCOUNT_LOCKED`. EntryPoint trả JSON `401 AUTH_ACCOUNT_LOCKED`. Axios Interceptor nhận mã này **bỏ qua nhánh refresh**, gọi ngay `clearAuth()` (chạy sạch `authCleanupCallbacks` dọn `useEnergyStore` / `useDashboardStore`), bật toast thông báo bị khóa và đá về `/login`.
4. **Đối chiếu tài liệu kiểm thử (`ST_01_AUTH_RBAC.md`):** Khi xem lại bộ test case cũ trong `dev-notes/tests/system/ST_01_AUTH_RBAC.md`, cần lưu ý vài điểm tài liệu test viết trước khi chốt code cuối:

| Điểm trong `ST_01_AUTH_RBAC.md` | Thực tế trong mã nguồn hiện tại |
|---|---|
| Cổng API mẫu `8080` | Cấu hình động qua `VITE_API_BASE_URL` (tránh ghi cứng cổng). |
| Tên tài khoản / Role mẫu `superadmin` / `ADMIN` | Tài khoản seed trong migration `V20260915152914` là **`admin` / `ChangeMe123!`**, hai role chuẩn là **`SUPER_ADMIN`** và **`USER`**. |
| Đổi mật khẩu làm mất hiệu lực phiên khác | `UserServiceImpl.changePassword()` hiện chưa gọi `revokeAllByUserId`; chỉ Admin khóa user mới thu hồi toàn bộ `refresh_tokens`. |

### Đọc nhanh đường đi dữ liệu qua 3 luồng demo trong DevTools

Khi chuẩn bị mở F12 để demo trực tiếp trước hội đồng, bạn có thể kiểm tra nhanh 4 vị trí theo bảng sau:

| Vị trí quan sát khi demo | Luồng 1 (Login & F5) | Luồng 2 (401 Refresh) | Luồng 3 (Admin khóa) |
|---|---|---|---|
| **Network tab** | `POST /auth/login` → `201` | 3 request `401` → 1 `POST /refresh-token` (`201`) → 3 request retry `200` | Polling hoặc click trả `401 AUTH_ACCOUNT_LOCKED` (không gọi `/refresh-token`) |
| **Application → `auth-storage`** | Có đủ `accessToken`, `refreshToken`, `user` (không có `hasHydrated`) | `accessToken` đổi mới, `refreshToken` giữ nguyên | Toàn bộ bị xóa về `null` |
| **Bảng `refresh_tokens` (DB)** | Thêm 1 dòng `revoked = false` khớp `jti` | Dòng `refresh_tokens` giữ nguyên | Tất cả dòng của `userId` chuyển `revoked = true` |
| **Toast / URL trên UI** | Chuyển thẳng `/notifications/<uuid>` hoặc `/` | Không nhấp nháy, đứng nguyên trang đang xem | Bật `toast.error` bị khóa & văng ngay về `/login` |

### Câu 10. Nếu bấm Đăng xuất trên `AppHeader` của trình duyệt, kẻ khác cầm lại chuỗi Refresh Token cũ có còn xin được Access Token mới không?

Theo đúng mã nguồn hiện tại là **CÓ**. Hàm `handleLogout()` trong `AppHeader.tsx` hiện chỉ gọi `clearAuth()` ở trình duyệt chứ chưa gọi hàm `logout({ refreshToken })` đã viết sẵn trong `features/auth/api.ts`, nên dòng tương ứng trong bảng `refresh_tokens` vẫn có `revoked = false` cho tới khi hết hạn 7 ngày (hoặc Admin khóa tài khoản). Chỉ cần bổ sung gọi `await logout({ refreshToken })` trước `clearAuth()` trong `handleLogout()` là thu hồi triệt để được cả phía server; đây là điểm nên trả lời thẳng thắn nếu hội đồng hỏi sâu về bảo mật phiên.

**Cách trả lời khi bảo vệ.** “Kiến trúc đã thiết kế đầy đủ `POST /api/v1/auth/logout` thu hồi `jti` idempotent ở Backend và `api.logout` ở Frontend; điểm còn thiếu duy nhất là nối lời gọi `api.logout` vào `AppHeader.handleLogout()` trước `clearAuth()`, còn cơ chế thu hồi tập trung khi Admin khóa tài khoản (`revokeAllByUserId`) đã hoạt động hoàn chỉnh.”
