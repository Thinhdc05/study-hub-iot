const identity='SystemController lấy ownerId từ currentUserProvider.getRequiredUserId(). Body không quyết định ai là chủ nhà.'
const owner='findSystemById(id) gọi systemRepository.findById. Không tìm thấy → SYSTEM_NOT_FOUND. Có bản ghi nhưng system.ownerId khác người đăng nhập → FORBIDDEN. Chỉ sau hai bước này mới thao tác tiếp.'
const room='SpaceController lấy ownerId từ phiên. findSpaceById(id) phải tìm được phòng, nếu thiếu → SPACE_NOT_FOUND. Dùng chính space.systemId để tìm hệ thống, thiếu → SYSTEM_NOT_FOUND. verifySystemOwnership so chủ hệ thống với ownerId của người gọi, sai → FORBIDDEN.'
const parent='systemId trên URL xác định nhà, ownerId lấy từ phiên. findSystemById phải tìm được nhà, nếu thiếu → SYSTEM_NOT_FOUND. verifySystemOwnership đối chiếu chủ nhà, sai → FORBIDDEN.'
const houseName='systemValidation.ts cắt khoảng trắng hai đầu rồi kiểm tra 3–100 ký tự. Backend chạy @Valid trước service. DTO dùng @NotBlank và @Size(max=255) trên chuỗi nhận được. Ví dụ “AB” bị form chặn nhưng riêng hai annotation này vẫn cho qua.'
const roomName='Form yêu cầu 2–50 ký tự sau trim. DTO backend yêu cầu tên không trắng, tối đa 255 ký tự. Service dùng trim() để so sánh và lưu, giữ nguyên khoảng trắng ở giữa.'
const price='Nếu có giá, DTO yêu cầu 0 < giá ≤ 1.000.000 và tối đa 2 chữ số thập phân. Giá 0 hoặc 2500,125 bị từ chối trước service.'
const pin='DTO cho phép bỏ qua, chuỗi rỗng hoặc đúng 6 chữ số. RescuePinUtils.isValidAndStrong còn loại mọi dãy gồm 6 chữ số giống nhau và 123456, 654321, 123123, 112233. PIN yếu → RESCUE_PIN_INVALID.'
const active='Điều kiện là isClaimed == true HOẶC claimStatus == ACTIVE. Không kiểm tra isOnline, nên gateway mất mạng vẫn có thể chặn xóa.'
const token='parseRefreshClaims gọi jwtProvider.parseClaims. JWT hết hạn → AUTH_TOKEN_EXPIRED. Sai định dạng, chữ ký không hợp lệ hoặc đưa access token vào đây → AUTH_TOKEN_INVALID. Chỉ token loại refresh mới đi tiếp.'
const profile='UserProfileController truyền principal.userId() vào service. findOrThrow gọi userRepository.findById, trống → USER_NOT_FOUND. Người dùng không thể thay id đích bằng cách thêm id vào body.'
const sort='PageableUtils.validateSortProperties giới hạn trường sắp xếp ở name và createdAt. q null hoặc chỉ có khoảng trắng đi vào nhánh không lọc.'
export const accounts:Record<string,string[]>={
 'System.create':[
 'Nhận tên từ form • '+houseName,
 'Xác định chủ nhà • '+identity,
 'So sánh tên trong cùng tài khoản • trimmedName = request.getName().trim(). existsByOwnerIdAndNameIgnoreCase(ownerId, trimmedName) trả true nếu cùng chủ và trùng toàn bộ tên khi bỏ qua hoa thường. Khi đó ném SYSTEM_NAME_ALREADY_EXISTS, chưa gọi save.',
 'Thử ba dữ liệu • A đã có “Nhà Xanh”. A gửi “  NHÀ XANH  ” → trùng. B gửi “Nhà Xanh” → qua kiểm tra của B nếu B chưa có tên này. A gửi “Nhà  Xanh” với hai dấu cách ở giữa → trim không gộp chúng.',
 'Gán giá điện • '+price+' Service gán tên đã trim và ownerId lên entity. Nếu giá sau khi ánh xạ là null, gán 2.500 đ/kWh.',
 'Chọn PIN cứu hộ • '+pin+' Khi không nhập, resolveRescuePinOnCreate dùng SecureRandom sinh lại đến khi tránh được danh sách PIN yếu.',
 'Trả hệ thống vừa tạo • systemRepository.save ghi entity. Mapper chuyển bản đã lưu sang SystemResponse. spacesCount = 0 vì chưa có phòng. Controller trả HTTP 201, client lấy data.data để có id dùng khi tạo phòng.'
 ],
 'System.getSystems':[
 'Giới hạn phạm vi • '+identity+' '+sort,
 'Chọn đúng truy vấn • Có q thì findByOwnerIdAndNameContainingIgnoreCase(ownerId, q.trim(), pageable), tìm chuỗi con. “xanh” khớp “Nhà Xanh”. Khi tạo nhà phải khớp toàn bộ tên mới báo trùng. Không có q thì findByOwnerId.',
 'Đếm theo trang • Lấy id của các nhà trong page.content rồi gọi fetchSpacesCountMap một lần cho nhóm id. Với mỗi DTO tra map bằng system.id, thiếu khóa thì gán 0. Tránh đếm riêng từng nhà.',
 'Vẽ danh sách • PageResponse.from giữ thông tin trang. content.length chỉ đếm hàng đang hiện, totalElements mới là tổng thỏa bộ lọc. spacesCount thuộc từng nhà.'
 ],
 'System.getById':[
 'Tách hai id • id trên URL là khóa systems.id. '+identity,
 'Kiểm tra quyền • '+owner,
 'Ghép số phòng • spaceRepository.countBySystemId(id) đếm phòng của nhà này. Mapper chuyển entity thành SystemResponse rồi gán spacesCount. Ví dụ nhà có 3 phòng thì trường đếm bằng 3 dù chưa tải danh sách phòng.'
 ],
 'System.update':[
 'Kiểm tra request • '+houseName+' '+price,
 'Nạp bản ghi gốc • '+owner,
 'Phân biệt đổi kiểu chữ và đổi tên • So trimmedName.equalsIgnoreCase(system.name). Nếu khác thì existsByOwnerIdAndNameIgnoreCaseAndIdNot(ownerId, trimmedName, id) loại chính bản ghi đang sửa. Có nhà khác trùng → SYSTEM_NAME_ALREADY_EXISTS. “Nhà A” → “NHÀ A” bỏ qua truy vấn trùng nhưng vẫn setName.',
 'Quyết định đẩy cấu hình • '+pin+' PIN bỏ trống giữ nguyên. Nếu có PIN hợp lệ và khác PIN cũ, setRescuePin và bật rescuePinChanged. Nhập lại cùng PIN không bật cờ.',
 'Lưu và phát sự kiện • Sau save, chỉ khi cờ bật mới lấy phòng của nhà và gateway theo danh sách phòng. Với gateway đã claim hoặc ACTIVE và có id, phát ControllerConfigChangedEvent. Cuối cùng đếm lại phòng và trả DTO.'
 ],
 'System.delete':[
 'Xác định nhà • '+owner,
 'Kiểm tra gateway trước • findBySystemId(id) lấy các phòng. Nếu có phòng thì gom id, lấy controller bằng findBySpaceIdIn. '+active+' Chỉ cần một gateway thỏa là dừng với SYSTEM_HAS_CONTROLLERS.',
 'Kiểm tra thiết bị sau • deviceRepository.findBySpaceIdIn(spaceIds) tìm thiết bị. anyMatch(d → d.deletedAt == null) → SPACE_HAS_DEVICES. Thiết bị đã xóa mềm không thỏa phép thử này.',
 'Thực hiện xóa • Không có phòng thì bỏ qua hai truy vấn phụ thuộc. Qua hết kiểm tra mới gọi systemRepository.delete(system). Client không nhận một SystemResponse mới.'
 ],
 'Space.create':[
 'Kiểm tra tên • '+roomName,
 'Xác định nhà đích • '+parent,
 'Chặn tên trùng • existsBySystemIdAndNameIgnoreCase(systemId, trimmedName) chỉ xét cùng nhà. “Bếp” và “ bẾp ” trong nhà A → SPACE_NAME_ALREADY_EXISTS. Nhà B vẫn có thể có phòng “Bếp”.',
 'Ghi quan hệ • setName(trimmedName), setSystemId(systemId), save. DTO khởi tạo controllersCount = 0 và devicesCount = 0. HTTP 201 trả id phòng để gắn gateway.'
 ],
 'Space.getSpacesBySystemId':[
 'Xác minh hệ thống • '+parent+' '+sort,
 'Lọc phòng • Có từ khóa thì findBySystemIdAndNameContainingIgnoreCase với q.trim(), ngược lại findBySystemId với pageable. Từ “ngủ” chỉ tìm trong nhà đã chọn.',
 'Đếm theo nhóm • Gom spaceIds của trang. fetchControllersCountMap nhóm theo spaceId khác null. fetchDevicesCountMap còn yêu cầu deletedAt == null. Trang rỗng trả map rỗng.',
 'Gắn vào từng hàng • Tra hai map theo id phòng. Thiếu khóa → 0. Một phòng có 2 gateway và 5 thiết bị trả hai số 2 và 5, không nhân chéo thành 10.'
 ],
 'Space.getById':[
 'Lần quan hệ • '+room,
 'Đếm cho một phòng • Truyền List.of(id) cho fetchControllersCountMap và fetchDevicesCountMap. Thiết bị đã xóa mềm không được cộng.',
 'Tạo DTO • Dùng getOrDefault(id, 0) trên từng map. Vì vậy phòng tồn tại nhưng trống trả hai số 0. Phòng không tồn tại đã dừng ở SPACE_NOT_FOUND.'
 ],
 'Space.update':[
 'Kiểm tra đầu vào • '+roomName+' '+room,
 'Kiểm tra trùng • Nếu tên khác khi bỏ hoa thường, existsBySystemIdAndNameIgnoreCaseAndIdNot xét các phòng khác cùng nhà. Trùng → SPACE_NAME_ALREADY_EXISTS.',
 'Tính cờ renamed • So bằng equals có phân biệt hoa thường trước khi setName. “Bếp” → “BẾP” bỏ qua truy vấn trùng nhưng renamed vẫn true. Đây là hai phép so sánh phục vụ hai mục đích.',
 'Đồng bộ tên • Sau save lấy controller theo id phòng. Nếu renamed thì phát ControllerConfigChangedEvent cho các controller của phòng. Trả số gateway theo kích thước danh sách và số thiết bị từ map.'
 ],
 'Space.delete':[
 'Xác định chủ sở hữu • '+room,
 'Chặn gateway • Lấy attachedControllers theo phòng. '+active+' Danh sách rỗng thì kiểm tra dự phòng existsBySpaceId. Còn phụ thuộc → SPACE_HAS_CONTROLLERS.',
 'Chặn thiết bị • deviceRepository.existsBySpaceId(id) trả true → SPACE_HAS_DEVICES. Chưa gỡ gateway ở bước này nên nếu lỗi, liên kết vẫn nguyên.',
 'Gỡ liên kết và xóa mềm • Với gateway chưa claim còn sót, setSpaceId(null) rồi saveAll. spaceRepository.delete dùng @SQLDelete để đánh dấu xóa mềm. Vì không có DELETE vật lý nên không dựa vào ON DELETE SET NULL.'
 ],
 'Auth.register':[
 'Ràng buộc DTO • Username 3–50 ký tự, chỉ chữ Latin không dấu, số, dấu chấm, gạch dưới và gạch ngang. Mật khẩu 8–72 ký tự. Email hợp lệ tối đa 100 ký tự. fullName tùy chọn tối đa 100.',
 'Chuẩn hóa trước truy vấn • username.trim() giữ hoa thường. email.trim().toLowerCase(Locale.ROOT) chuyển chữ thường. existsByUsername trước, trùng → USERNAME_ALREADY_EXISTS. Sau đó existsByEmail → EMAIL_ALREADY_EXISTS. Không áp quy tắc IgnoreCase của tên nhà cho username.',
 'Tạo tài khoản • roleRepository.findByName("USER") phải có kết quả. Thiếu role mặc định là lỗi cấu hình. Server gán ACTIVE, trim fullName nếu có, lưu passwordEncoder.encode(password) vào password_hash.',
 'Xử lý cạnh tranh • Hai request có thể cùng qua bước kiểm tra trùng. saveAndFlush ép ghi ngay, DataIntegrityViolationException được đổi thành CONFLICT. Thành công trả hồ sơ qua UserMapper, chưa cấp JWT.'
 ],
 'Auth.login':[
 'Đọc dữ liệu đăng nhập • AuthController nhận LoginRequest qua @Valid. username và password đều @NotBlank. Trong login, findByUsername dùng trực tiếp chuỗi nhận được, không trim hoặc tự đổi thành chữ thường.',
 'Đối chiếu mật khẩu • Nếu không tìm thấy user, Optional rỗng và bỏ qua matches. Nếu tìm thấy, passwordEncoder.matches(mật khẩu nhập, passwordHash đã lưu) phải trả true mới giữ user. Cả hai trường hợp thất bại cùng trả AUTH_INVALID_CREDENTIALS.',
 'Kiểm tra trạng thái sau mật khẩu • requireActive chỉ cho qua UserStatus.ACTIVE. Đúng mật khẩu nhưng BANNED → AUTH_ACCOUNT_LOCKED. Sai mật khẩu trên tài khoản bị khóa vẫn dừng ở lỗi thông tin đăng nhập.',
 'Tạo hai JWT • Lấy role từ user.role.name. generateAccessToken nhận id, username, role. Sinh UUID ngẫu nhiên jti rồi truyền thêm jti vào generateRefreshToken. Hai phiên của cùng user có thể có jti khác nhau.',
 'Lưu khả năng thu hồi • parseClaims(refreshToken).getExpiration() cho mốc hết hạn. Lưu refresh_tokens với id = jti, user_id = user.id, expires_at = mốc vừa đọc, revoked = false. Bản ghi này không chứa mật khẩu hoặc chuỗi JWT gốc.',
 'Trả kết quả và dùng lại • HTTP 201 có accessToken, refreshToken, expiresIn tính bằng giây của access token và user gồm id, username, role. axiosClient lấy access token từ store gửi Bearer cho request tiếp theo. expiresIn không phải hạn của refresh token.'
 ],
 'Auth.refresh':[
 'Khi nào thử lại • axiosClient xét HTTP 401, phải có request gốc chưa đánh dấu _retried và còn cùng sessionVersion. Các request trong cùng phiên có thể chờ chung pendingRefresh thay vì đồng thời xin token.',
 'Đọc JWT • '+token,
 'Đối chiếu jti • findValidOrThrow tìm refresh_tokens.id bằng jti. Thiếu → REFRESH_TOKEN_NOT_FOUND. revoked == true → AUTH_TOKEN_BLACKLISTED. expiresAt trước Instant.now() → REFRESH_TOKEN_INVALID. Đây là phép kiểm tra hạn trong DB sau khi JWT đã hợp lệ.',
 'Lấy quyền hiện tại • Tìm user theo userId trong claims. Không còn user hoặc trạng thái khác ACTIVE → AUTH_ACCOUNT_LOCKED. Access token mới lấy role từ user hiện tại.',
 'Phân biệt cấp mới và trả lại • Backend gán refreshToken bằng chính chuỗi request gửi lên. Không tạo jti mới. Kiểu RefreshTokenResponse của frontend chỉ khai báo accessToken và expiresIn. Client giữ refresh token cũ, chỉ cập nhật nếu phiên chưa đổi rồi thử lại request gốc một lần.'
 ],
 'Auth.logout':[
 'Gửi đúng token • Client gửi refreshToken trong body để xác định phiên cần thu hồi. '+token,
 'Đánh dấu theo phiên • getJti(claims) → refreshTokenRepository.findById(jti).ifPresent. Có hàng thì setRevoked(true) rồi save. Không có hàng thì không chạy khối save. Hàm này không dùng findValidOrThrow của refresh.',
 'Thử lại sau logout • Gọi refresh với cùng JWT còn hạn sẽ gặp AUTH_TOKEN_BLACKLISTED nếu hàng đã bị thu hồi. Một phiên khác có jti khác không bị đánh dấu bởi thao tác này.'
 ],
 'User.getProfile':[
 'Nhận danh tính • '+profile,
 'Ánh xạ • userMapper.toProfileResponse lấy role.name thành chuỗi role. Phản hồi không đưa passwordHash hoặc bản ghi refresh vào hồ sơ.',
 'Dùng trên giao diện • getMyProfile lấy response.data.data. Khi đổi tài khoản, URL vẫn là /users/me nhưng principal khác nên truy vấn ra user khác.'
 ],
 'User.updateProfile':[
 'Chọn tài khoản • '+profile,
 'Kiểm tra email • trim rồi chuyển email về chữ thường bằng Locale.ROOT. existsByEmailAndIdNot bỏ qua chính userId, nên giữ email cũ được phép. Email của người khác → EMAIL_ALREADY_EXISTS.',
 'Ghi tên hiển thị • fullName thiếu hoặc sau trim thành rỗng thì setFullName(null). saveAndFlush có thể gặp xung đột, cũng chuyển thành EMAIL_ALREADY_EXISTS. Thành công trả hồ sơ qua mapper.'
 ],
 'User.changePassword':[
 'Kiểm tra dữ liệu • oldPassword và newPassword không được trắng. Mật khẩu mới dài 8–72 ký tự. '+profile,
 'Kiểm chứng mật khẩu cũ • passwordEncoder.matches(oldPassword, user.passwordHash) sai → AUTH_INVALID_CREDENTIALS. Không ghi mật khẩu mới trong nhánh lỗi.',
 'Thay hash • encode(newPassword) → setPasswordHash → userRepository.save. Hàm này không gọi revokeAllByUserId. Đừng suy luận đổi mật khẩu sẽ tự đăng xuất mọi phiên.'
 ],
 'User.listUsers':[
 'Chọn trang quản trị • AdminUserController nhận Pageable chứa trang, kích thước và sắp xếp. userRepository.findAll(pageable) lấy trang tài khoản, không lọc theo ownerId như danh sách nhà.',
 'Chuyển từng bản ghi • Page.map(userMapper::toAdminResponse) lấy role.name. isLocked được tính bằng status == BANNED, không phải cột is_locked.',
 'Phân trang • PageResponse.from giữ tổng số và số trang. Frontend lấy content để dựng hàng và dùng id của hàng làm tham số PUT khi khóa.'
 ],
 'User.updateUserByAdmin':[
 'Xác định người bị sửa • id trong URL là tài khoản đích. DTO yêu cầu role thuộc SUPER_ADMIN hoặc USER, isLocked không null. findOrThrow không tìm thấy → USER_NOT_FOUND.',
 'Tra role và đổi trạng thái • roleRepository.findByName thiếu → VALIDATION_ERROR. setRole rồi đổi isLocked true thành BANNED, false thành ACTIVE.',
 'Thu hồi phiên • Chỉ khi khóa mới revokeAllByUserId(id). Mở khóa không đảo revoked về false. userRepository.save(user).getId() trả UUID trong data, khác với kiểu {id} mà client đang khai báo.'
 ]
}
