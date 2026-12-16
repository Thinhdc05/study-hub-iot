# Giải thích chi tiết từng dòng, cụm dòng, hàm & cụm hàm — `UserServiceImpl.java`

`UserServiceImpl` triển khai các nghiệp vụ xoay quanh vòng đời tài khoản sau khi đã đăng nhập (`modules/auth/user`), phục vụ đồng thời hai nhóm Controller: `UserProfileController` (`/api/v1/users/me*` cho mọi người dùng đã xác thực) và `AdminUserController` (`/api/v1/admin/users*` chỉ dành cho `SUPER_ADMIN`). Điểm đáng chú ý nhất trong lớp này là cơ chế khóa tài khoản kết hợp đổi trạng thái `BANNED` và gọi `refreshTokenRepository.revokeAllByUserId(id)` trong cùng một transaction.

---

## 1. Package, Imports & Khai báo Class

Phần đầu khai báo package `modules.auth.user.service.impl`, các nhóm import Java/Spring/Auth, cùng 5 dependency bất biến (`UserRepository`, `RoleRepository`, `UserMapper`, `PasswordEncoder`, `RefreshTokenRepository`).

```java
// Khai báo package của lớp triển khai dịch vụ người dùng (`UserServiceImpl`), nằm trong phân hệ `modules.auth.user` chuyên xử lý hồ sơ cá nhân và quản trị user.
package com.iot.platform.modules.auth.user.service.impl;

// ============================================================================
// CỤM IMPORT 1: Java chuẩn (`java.util.Locale`, `java.util.UUID`)
// ============================================================================
import java.util.Locale; // Cung cấp hằng số `Locale.ROOT` khi gọi `.toLowerCase(Locale.ROOT)` để chuẩn hóa địa chỉ email về chữ thường nhất quán trong `updateProfile`.
import java.util.UUID; // Kiểu định danh duy nhất 128-bit dùng làm khóa chính cho `User` (`userId` của người đang đăng nhập hoặc `id` user được Admin chỉnh sửa).

// ============================================================================
// CỤM IMPORT 2: Spring Framework & Spring Data
// Cung cấp xử lý vi phạm UNIQUE constraint, phân trang `Page`/`Pageable`, mã hóa mật khẩu và Transaction.
// ============================================================================
import org.springframework.dao.DataIntegrityViolationException; // Ngoại lệ Spring Data ném ra khi DB vi phạm ràng buộc UNIQUE, dùng bắt race condition nếu 2 user cùng đổi sang một email giống nhau.
import org.springframework.data.domain.Page; // Đại diện cho một trang dữ liệu `AdminUserResponse` kèm tổng số phần tử và tổng số trang trả về cho `GET /api/v1/admin/users`.
import org.springframework.data.domain.Pageable; // Đóng gói thông tin phân trang và sắp xếp (`page`, `size`, `sort`) từ Spring MVC để truyền thẳng xuống `userRepository.findAll(pageable)`.
import org.springframework.security.crypto.password.PasswordEncoder; // Interface đối chiếu `oldPassword` hiện tại và băm `newPassword` bằng `BCryptPasswordEncoder` trong luồng đổi mật khẩu.
import org.springframework.stereotype.Service; // Đánh dấu `UserServiceImpl` là một Spring Bean tầng nghiệp vụ để tiêm vào `UserProfileController` và `AdminUserController`.
import org.springframework.transaction.annotation.Transactional; // Quản lý giao dịch DB; đặc biệt bắt buộc phải có khi gọi các hàm ghi và câu query `@Modifying` `revokeAllByUserId`.

// ============================================================================
// CỤM IMPORT 3: Ngoại lệ dùng chung & Thành phần của module `auth` / `user`
// ============================================================================
import com.iot.platform.common.exception.AppException; // Ngoại lệ nghiệp vụ chuẩn của hệ thống, được `GlobalExceptionHandler` chuyển thành JSON `ErrorResponse` tương ứng với từng `ErrorCode`.
import com.iot.platform.common.exception.ErrorCode; // Danh mục các mã lỗi dùng trong lớp: `EMAIL_ALREADY_EXISTS` (409), `AUTH_INVALID_CREDENTIALS` (401), `VALIDATION_ERROR` (400), `USER_NOT_FOUND` (404).
import com.iot.platform.modules.auth.auth.RefreshTokenRepository; // Repository của phân hệ `auth`, được gọi ở đây để thu hồi toàn bộ phiên Refresh Token của user ngay khi Admin khóa tài khoản.
import com.iot.platform.modules.auth.user.Role; // Entity ánh xạ bảng `roles` đại diện cho các vai trò phân quyền (`SUPER_ADMIN`, `USER`).
import com.iot.platform.modules.auth.user.RoleRepository; // Repository dùng để tìm bản ghi `Role` theo tên (`findByName`) khi Admin thay đổi vai trò của một tài khoản.
import com.iot.platform.modules.auth.user.User; // Entity JPA ánh xạ bảng `users` chứa `email`, `fullName`, `passwordHash`, `status` và quan hệ `role`.
import com.iot.platform.modules.auth.user.UserMapper; // Mapper MapStruct chuyển đổi Entity `User` sang `UserProfileResponse` (hồ sơ cá nhân) và `AdminUserResponse` (bảng quản trị Admin).
import com.iot.platform.modules.auth.user.UserRepository; // Repository thao tác trực tiếp với bảng `users` (`findById`, `existsByEmailAndIdNot`, `saveAndFlush`, `save`, `findAll`).
import com.iot.platform.modules.auth.user.UserStatus; // Enum 3 trạng thái tài khoản (`ACTIVE`, `INACTIVE`, `BANNED`), dùng khi Admin khóa (`BANNED`) hoặc mở khóa (`ACTIVE`) người dùng.
import com.iot.platform.modules.auth.user.dto.AdminUpdateUserRequest; // DTO đầu vào nhận `role` và cờ `isLocked` khi `SUPER_ADMIN` gọi `PUT /api/v1/admin/users/{id}`.
import com.iot.platform.modules.auth.user.dto.AdminUserResponse; // DTO đầu ra đại diện cho mỗi dòng người dùng (có kèm `status`, `role`, `createdAt`) trong danh sách quản trị Admin.
import com.iot.platform.modules.auth.user.dto.ChangePasswordRequest; // DTO đầu vào nhận `oldPassword` và `newPassword` từ endpoint `PUT /api/v1/users/me/password`.
import com.iot.platform.modules.auth.user.dto.UpdateProfileRequest; // DTO đầu vào nhận `email` và `fullName` từ endpoint `PUT /api/v1/users/me`.
import com.iot.platform.modules.auth.user.dto.UserProfileResponse; // DTO hồ sơ cá nhân (`id`, `username`, `email`, `fullName`, `role`) trả về cho người dùng hiện tại.
import com.iot.platform.modules.auth.user.service.UserService; // Interface định nghĩa hợp đồng 5 phương thức nghiệp vụ của người dùng cho hai Controller gọi vào.

// ============================================================================
// CỤM IMPORT 4: Thư viện Lombok hỗ trợ sinh constructor tự động lúc biên dịch (Constructor Injection)
// ============================================================================
import lombok.RequiredArgsConstructor; // Annotation Lombok tự động tạo constructor cho cả 5 trường `private final` bên dưới, giúp áp dụng Constructor Injection chuẩn và gọn nhẹ.

// ============================================================================
// CỤM ANNOTATION & KHAI BÁO LỚP `UserServiceImpl`
// ============================================================================
@Service // Đăng ký `UserServiceImpl` làm Bean tầng Service trong Spring container để phục vụ cả `UserProfileController` và `AdminUserController`.
@RequiredArgsConstructor // Sinh constructor nhận đủ 5 dependency `final` bên dưới lúc biên dịch, giúp đảm bảo tính bất biến và dễ mock khi viết unit test.
public class UserServiceImpl implements UserService { // Khai báo lớp triển khai đầy đủ 5 phương thức nghiệp vụ của interface `UserService`.

    // ------------------------------------------------------------------------
    // CỤM KHAI BÁO 5 DEPENDENCY PHỤ THUỘC (`private final ...`)
    // ------------------------------------------------------------------------
    private final UserRepository userRepository; // Truy vấn, kiểm tra trùng email ngoại trừ chính mình (`existsByEmailAndIdNot`), lưu thay đổi hồ sơ/mật khẩu và liệt kê user phân trang.
    private final RoleRepository roleRepository; // Tra cứu bản ghi `Role` trong bảng `roles` khi Admin cập nhật quyền hạn của người dùng từ `"USER"` lên `"SUPER_ADMIN"` hoặc ngược lại.
    private final UserMapper userMapper; // Ánh xạ an toàn từ `User` Entity sang `UserProfileResponse` (cho `/users/me`) hoặc `AdminUserResponse` (cho `/admin/users`).
    private final PasswordEncoder passwordEncoder; // Dùng `matches(...)` kiểm tra `oldPassword` và `encode(...)` để băm `newPassword` bằng BCrypt trong hàm `changePassword`.
    private final RefreshTokenRepository refreshTokenRepository; // Được gọi trong `updateUserByAdmin` khi khóa tài khoản (`revokeAllByUserId`) để vô hiệu hóa mọi phiên Refresh Token còn sống.
```

---

## 2. Nhóm hàm Hồ sơ cá nhân (`getProfile`, `updateProfile`, `changePassword`)

Ba hàm này được `UserProfileController` gọi với `userId` lấy trực tiếp từ `@AuthenticationPrincipal UserPrincipal`, đảm bảo người dùng chỉ có thể xem và sửa hồ sơ của chính mình.

```java
    // ========================================================================
    // HÀM 1: `getProfile` — Lấy thông tin hồ sơ của user hiện tại (`GET /api/v1/users/me`)
    // ========================================================================
    @Override // Đánh dấu ghi đè phương thức `getProfile` khai báo trong interface `UserService`.
    public UserProfileResponse getProfile(UUID userId) { // Nhận `userId` lấy từ `UserPrincipal` của phiên JWT hiện tại và trả về `UserProfileResponse`.
        // Gọi helper `findOrThrow(userId)` để lấy Entity `User` từ DB (ném 404 `USER_NOT_FOUND` nếu không tồn tại), rồi ánh xạ sang DTO `UserProfileResponse` qua `UserMapper`.
        return userMapper.toProfileResponse(findOrThrow(userId));
    }

    // ========================================================================
    // HÀM 2: `updateProfile` — Cập nhật `email` và `fullName` (`PUT /api/v1/users/me`)
    // Không cho sửa `username` (nằm trong claim JWT) hay `role`/`status` (chỉ Admin sửa).
    // ========================================================================
    @Override // Đánh dấu ghi đè phương thức `updateProfile` trong interface `UserService`.
    @Transactional // Mở transaction ghi DB vì có cập nhật bảng `users` và gọi `saveAndFlush` để ép kiểm tra ràng buộc UNIQUE ngay trong block `try`.
    public UserProfileResponse updateProfile(UUID userId, UpdateProfileRequest request) { // Nhận `userId` chính chủ và `UpdateProfileRequest` (`email`, `fullName`), trả về hồ sơ sau cập nhật.
        // Gọi helper `findOrThrow(userId)` để tải bản ghi `User` hiện tại cần cập nhật từ PostgreSQL.
        User user = findOrThrow(userId);
        // Cung quy uoc voi AuthServiceImpl.register: email luu chu thuong, fullName rong -> null.
        // Cắt khoảng trắng hai đầu và chuẩn hóa về chữ thường theo `Locale.ROOT` để đồng nhất dữ liệu email trên toàn hệ thống.
        String email = request.getEmail().trim().toLowerCase(Locale.ROOT);
        // Kiểm tra email mới đã thuộc về tài khoản KHÁC chưa (`...AndIdNot(email, userId)`): nhờ loại trừ `userId`, người dùng giữ nguyên email cũ khi chỉ sửa họ tên vẫn hợp lệ:
        if (userRepository.existsByEmailAndIdNot(email, userId)) {
            // Nếu có user khác đang sở hữu email này, ném `AppException(ErrorCode.EMAIL_ALREADY_EXISTS)` (HTTP 409) để ngăn trùng lặp.
            throw new AppException(ErrorCode.EMAIL_ALREADY_EXISTS);
        }
        // Chuẩn hóa sơ bộ `fullName`: nếu client truyền `null` thì giữ `null`, ngược lại cắt khoảng trắng dư ở đầu và cuối chuỗi:
        String fullName = // Chuẩn hóa `fullName`: cắt khoảng trắng thừa hai đầu nếu người dùng có nhập họ tên, ngược lại giữ `null`:
                request.getFullName() == null ? null : request.getFullName().trim(); // Toán tử ba ngôi kiểm tra `null` trước khi gọi `.trim()` nhằm tránh lỗi `NullPointerException` khi trường `fullName` bị bỏ trống.
        // Gán email đã chuẩn hóa vào Entity `user` để chuẩn bị cập nhật xuống DB.
        user.setEmail(email);
        // Nếu `fullName` là `null` hoặc chỉ còn chuỗi rỗng sau khi `.trim()` thì lưu là `null` cho sạch dữ liệu DB, ngược lại lưu chuỗi đã chuẩn hóa:
        user.setFullName(fullName == null || fullName.isEmpty() ? null : fullName);
        // Bọc `saveAndFlush` trong `try/catch` để bắt race condition nếu hai người dùng cùng đổi sang một email trùng nhau tại cùng thời điểm:
        try {
            // saveAndFlush: 2 user cung doi sang 1 email cung luc vuot qua buoc exists -> bat UNIQUE, tra 409.
            // Ép Hibernate phát sinh câu SQL `UPDATE` ngay lập tức trong block `try` thay vì trì hoãn tới lúc commit cuối hàm, rồi ánh xạ sang `UserProfileResponse`.
            return userMapper.toProfileResponse(userRepository.saveAndFlush(user));
        } catch (DataIntegrityViolationException ex) { // Bắt ngoại lệ `DataIntegrityViolationException` khi hai request đổi email cùng lúc chạm ràng buộc `UNIQUE(email)` ở PostgreSQL:
            // Chuyển ngoại lệ vi phạm UNIQUE constraint từ PostgreSQL thành mã lỗi nghiệp vụ `AppException(ErrorCode.EMAIL_ALREADY_EXISTS)` (HTTP 409).
            throw new AppException(ErrorCode.EMAIL_ALREADY_EXISTS);
        }
    }

    // ========================================================================
    // HÀM 3: `changePassword` — Đổi mật khẩu tài khoản (`PUT /api/v1/users/me/password`)
    // ========================================================================
    @Override // Đánh dấu ghi đè phương thức `changePassword` trong interface `UserService`.
    @Transactional // Mở transaction ghi DB để cập nhật cột `password_hash` trong bảng `users`.
    public void changePassword(UUID userId, ChangePasswordRequest request) { // Nhận `userId` của người đang đăng nhập và `ChangePasswordRequest` chứa `oldPassword` cùng `newPassword`.
        // Tìm bản ghi `User` hiện tại trong PostgreSQL qua `findOrThrow(userId)` (ném 404 `USER_NOT_FOUND` nếu không thấy).
        User user = findOrThrow(userId);
        // Đối chiếu `oldPassword` dạng thuần người dùng nhập vào với chuỗi băm BCrypt đang lưu trong DB:
        if (!passwordEncoder.matches(request.getOldPassword(), user.getPasswordHash())) {
            // Nếu mật khẩu cũ không khớp, ném ngay `AppException(ErrorCode.AUTH_INVALID_CREDENTIALS)` (HTTP 401) để từ chối đổi mật khẩu.
            throw new AppException(ErrorCode.AUTH_INVALID_CREDENTIALS);
        }
        // Băm mật khẩu mới (`newPassword` đã qua kiểm tra `@Size(min=8, max=72)` ở DTO) bằng BCrypt và gán đè vào `passwordHash` của Entity `user`.
        user.setPasswordHash(passwordEncoder.encode(request.getNewPassword()));
        // Lưu Entity `user` với mật khẩu mới đã băm xuống PostgreSQL trong transaction hiện tại.
        userRepository.save(user);
    }
```

---

## 3. Nhóm hàm Quản trị người dùng & Helper (`listUsers`, `updateUserByAdmin`, `findOrThrow`)

Hai hàm quản trị được bảo vệ ở tầng `SecurityConfig` (`hasRole("SUPER_ADMIN")` cho `/api/v1/admin/**`). Riêng `updateUserByAdmin` khi khóa tài khoản sẽ đồng thời đặt `UserStatus.BANNED` và gọi `@Modifying revokeAllByUserId(id)` để vô hiệu hóa toàn bộ phiên đang sống.

```java
    // ========================================================================
    // HÀM 4: `listUsers` — Lấy danh sách người dùng phân trang (`GET /api/v1/admin/users`)
    // ========================================================================
    @Override // Đánh dấu ghi đè phương thức `listUsers` được định nghĩa trong interface `UserService`.
    public Page<AdminUserResponse> listUsers(Pageable pageable) { // Nhận tham số phân trang `Pageable` từ `AdminUserController` và trả về `Page<AdminUserResponse>` để bọc thành `PageResponse`.
        // Gọi `userRepository.findAll(pageable)` (mỗi `User` load sẵn `Role` qua `FetchType.EAGER`), sau đó `.map(userMapper::toAdminResponse)` chuyển từng phần tử sang DTO quản trị.
        return userRepository.findAll(pageable).map(userMapper::toAdminResponse);
    }

    // ========================================================================
    // HÀM 5: `updateUserByAdmin` — Đổi vai trò hoặc khóa/mở khóa tài khoản (`PUT /api/v1/admin/users/{id}`)
    // ========================================================================
    @Override // Đánh dấu ghi đè phương thức `updateUserByAdmin` trong interface `UserService`.
    @Transactional // Bắt buộc phải gắn `@Transactional` vì bên dưới gọi `refreshTokenRepository.revokeAllByUserId(id)` vốn là câu truy vấn `@Modifying` UPDATE trên JPA.
    public UUID updateUserByAdmin(UUID id, AdminUpdateUserRequest request) { // Nhận `id` của user mục tiêu và `AdminUpdateUserRequest` (`role`, `isLocked`), trả về `UUID` của tài khoản vừa cập nhật.
        // Bước 1: Tìm bản ghi `User` mục tiêu theo `id` qua helper `findOrThrow(id)`; nếu không tồn tại sẽ ném 404 `USER_NOT_FOUND`.
        User user = findOrThrow(id);
        // Bước 2: Tra bản ghi `Role` trong bảng `roles` khớp với tên vai trò Admin truyền lên (`"SUPER_ADMIN"` hoặc `"USER"`):
        Role role = roleRepository
                .findByName(request.getRole()) // Tìm `Role` theo tên; dù DTO đã gắn `@Pattern(regexp = "SUPER_ADMIN|USER")`, vẫn phòng thủ kiểm tra tồn tại ở tầng DB.
                .orElseThrow(() -> new AppException(ErrorCode.VALIDATION_ERROR)); // Nếu tên vai trò không tồn tại trong bảng `roles` thì ném `AppException(ErrorCode.VALIDATION_ERROR)` (HTTP 400).
        // Gán vai trò mới cho `user` (Access Token mới sau khi `/auth/refresh-token` hoặc `/auth/login` sẽ nhận ngay quyền mới này).
        user.setRole(role);
        // Bước 3: Đọc cờ `isLocked` từ `request` bằng `Boolean.TRUE.equals(...)` để tránh `NullPointerException` trong mọi tình huống.
        boolean locked = Boolean.TRUE.equals(request.getIsLocked());
        // Chuyển đổi cờ boolean `locked` sang enum trạng thái tương ứng trong DB: `true` → `UserStatus.BANNED` (khóa), `false` → `UserStatus.ACTIVE` (mở khóa).
        user.setStatus(locked ? UserStatus.BANNED : UserStatus.ACTIVE);
        // Nếu Admin thực hiện khóa tài khoản (`locked == true`), phải thu hồi toàn bộ phiên Refresh Token của user đó ngay trong cùng transaction:
        if (locked) {
            // Access token dang dung bi JwtAuthenticationFilter chan ngay; thu hoi them refresh token de
            // client khong lay duoc access token moi (mo khoa -> user phai dang nhap lai).
            // Chạy câu JPQL `UPDATE RefreshToken rt SET rt.revoked = true WHERE rt.userId = :userId AND rt.revoked = false`; nếu một bước lỗi cả transaction sẽ rollback đồng bộ.
            refreshTokenRepository.revokeAllByUserId(id);
        }
        // Lưu toàn bộ thay đổi (`role` và `status`) của `user` xuống PostgreSQL và trả về `UUID` định danh của tài khoản vừa cập nhật.
        return userRepository.save(user).getId();
    }

    // ========================================================================
    // HÀM HELPER NỘI BỘ: `findOrThrow`
    // Dùng chung cho `getProfile`, `updateProfile`, `changePassword` và `updateUserByAdmin`.
    // ========================================================================
    private User findOrThrow(UUID id) { // Nhận `UUID` của người dùng cần tìm và trả về Entity `User` tương ứng hoặc ném lỗi 404 chuẩn hóa.
        // Truy vấn `userRepository.findById(id)`; nếu tìm thấy thì trả về `User`, còn nếu `Optional` rỗng thì ném `AppException(ErrorCode.USER_NOT_FOUND)` (HTTP 404).
        return userRepository.findById(id).orElseThrow(() -> new AppException(ErrorCode.USER_NOT_FOUND));
    }
}
```
