const dashboard='Chọn phạm vi • dashboardApi bỏ systemId khi chọn ALL. validateSystemAccess chỉ tra findByIdAndOwnerId khi có systemId cụ thể. Không có bản ghi khớp cả hai id → SYSTEM_NOT_FOUND, kể cả khi nhà tồn tại nhưng thuộc người khác.'
const config='Tra đúng bố cục • Có systemId → findByUserIdAndSystemId. Không có → findGlobalByUserId. Một người có thể có cấu hình ALL và cấu hình riêng từng nhà. Đổi tài khoản thì đổi cả khóa tra.'
const recipient='Giới hạn theo người nhận • NotificationController dùng currentUser.getRequiredUserId() từ phiên. id trong URL là id thông báo, không phải id người được phép đọc.'
const lan='Kiểm tra truy cập LAN • Gateway đang khóa trả 429 kèm thời gian còn lại. Nếu chưa cấu hình PIN hệ thống thì trả 403 RESCUE_PIN_NOT_CONFIGURED. Token thiếu hoặc sai bị từ chối 401, khi chạm ngưỡng khóa thì trả 429 trong 60 giây.'
export const operations:Record<string,string[]>={
 'DashboardConfig.getOverviewStats':[
 dashboard,
 'Khoanh vùng phòng • Có systemId thì totalSystems = 1 và lấy phòng của nhà đó. ALL dùng findByOwnerId(userId, unpaged), gom id các nhà rồi findBySystemIdIn. Nếu không có phòng, các số thiết bị và gateway bằng 0, số nhà vẫn giữ theo phạm vi.',
 'Đếm trạng thái • Tải devices và controllers theo spaceIds. Lập map controllerId → isOnline == true. Thiết bị không có controllerId được tính online theo nhánh thiết bị HTTP. Có controllerId thì chỉ tính online nếu map trả true. Relay OFF vẫn có thể online.',
 'Tính cảnh báo • offlineDevices = max(0, totalDevices − onlineDevices). activeAlertsCount = max(0, totalGateways − onlineGateways). Ví dụ 4 gateway có 3 online → 1 cảnh báo ở chỉ số này, không đếm theo số thông báo chưa đọc.',
 'Cộng điện năng • Nếu có thiết bị và EnergyService khả dụng, gọi getEnergySummary(sysId, today, today) từng nhà rồi cộng kWh và tiền. Khi không giải quyết được bằng dữ liệu live, dùng tổng hợp ngày của repository.',
 'Dựng dòng sự kiện • buildRecentEvents gọi recentActivity theo userId, tập hệ thống và múi giờ server. timeMillis chuyển thành Instant. GATEWAY_OFFLINE được gán ERROR. Không dùng màu sự kiện để kết luận trạng thái hiện tại của mọi thiết bị.'
 ],
 'DashboardConfig.getDashboardConfig':[
 dashboard,config,
 'Đã có bản ghi • dashboardConfigMapper.toResponse chuyển cấu hình đã lưu. Nếu chưa có mới gọi generateDefaultWidgets. Không nhầm cấu hình lưu với widgets rỗng và trường hợp chưa có bản ghi.',
 'Dựng mặc định • Lấy thiết bị trong phạm vi phòng, dừng khi đủ 8 thẻ. ACTUATOR → ACTUATOR_SWITCH, nhánh còn lại → SENSOR_CLIMATE. Gắn id dạng widget-<id>, deviceId, tên thiết bị và colSpan = 1. Không có phòng thì danh sách rỗng.',
 'Chống ghi đè cache • api.ts chụp cachedAtStart tại khóa upj_dashboard_config_<userId>:<systemId hoặc ALL>. GET về chỉ ghi cache nếu giá trị hiện tại vẫn bằng lúc bắt đầu. Nếu người dùng vừa PUT bố cục khác thì cache mới được giữ, dù hàm vẫn trả dữ liệu GET.',
 'Nếu mất mạng • catch đọc cache và JSON.parse. Thiếu cache hoặc JSON hỏng thì trả Default Dashboard với widgets = []. Nhánh này chạy trong trình duyệt, khác với server tự sinh tối đa 8 thẻ.'
 ],
 'DashboardConfig.saveDashboardConfig':[
 'Ghi ở trình duyệt trước • saveConfig tính khóa theo tài khoản và nhà. Nếu có khóa thì localStorage.setItem(payload) chạy trước PUT. Khi gửi, ALL được bỏ khỏi systemId, tên rỗng dùng Default Dashboard.',
 'Ràng buộc DTO • Tên bố cục tối đa 100 ký tự, một bố cục tối đa 50 widget. Giới hạn 8 chỉ áp dụng khi backend tự sinh mặc định.',
 dashboard,config,
 'Cập nhật hoặc tạo mới • Không tìm thấy thì dựng DashboardConfig với userId, systemId và danh sách rỗng. Với bản đang có, tên null hoặc trắng không ghi đè tên. widgets khác null mới setWidgets, vì vậy [] có nghĩa xóa hết thẻ.',
 'Kiểm chứng lưu bền vững • Repository.save rồi mapper trả bản đã lưu. Nếu PUT ném lỗi, catch ở client vẫn dựng object từ payload. Bố cục đổi trên màn hình chỉ chứng minh client có dữ liệu. Muốn xác nhận phải đối chiếu PUT thành công và GET từ server.'
 ],
 'Notification.inbox':[
 'Phân trang • getInbox mặc định page = 0. Controller dùng Math.max(0, page), nên page = −1 thành 0. Service dùng PageRequest.of(page, 20). Người nhận lấy từ phiên.',
 'Chọn tin • findByRecipientIdOrderByReceivedAtDescIdDesc lọc recipientId rồi xếp receivedAt mới nhất trước, trùng giờ thì id giảm dần. Slice.hasNext() quyết định hasMore, không cần tải toàn bộ hộp thư.',
 'Tính số chưa đọc • toItem chuyển từng hàng trong trang. countByRecipientIdAndReadAtIsNull đếm toàn bộ tin chưa đọc của người nhận. Có thể thấy 20 hàng nhưng huy hiệu hiển thị 35.',
 'Đóng dấu trang • snapshotAt lấy receivedAt của tin đầu tiên trong trang trả về. Trang rỗng dùng Instant.EPOCH. Nếu đang ở trang 2 thì mốc này có thể cũ hơn tin đầu trang 1. Truyền mốc sang thao tác đọc tất cả.'
 ],
 'Notification.get':[
 recipient,
 'Tìm theo hai khóa • findByIdAndRecipientId(id, userId) chỉ trả tin của chính người gọi. Không tồn tại hoặc thuộc người khác đều rơi vào NOT_FOUND.',
 'Phân biệt hai đồng hồ • toItem giữ occurredAt, receivedAt, origin và actionExecuted. Gateway phát hiện lúc 08:00 nhưng gửi bù lúc 08:15 thì tin xếp theo 08:15. Nếu occurredAt thiếu, không thể khẳng định giờ nhận là giờ xảy ra.',
 'Tách đọc và xem • GET chỉ ánh xạ DTO. Không có lệnh UPDATE read_at trong hàm get. Muốn đánh dấu đã đọc phải đi qua POST riêng.'
 ],
 'Notification.read':[
 recipient,
 'Cập nhật có điều kiện • notifications.markRead(id, userId) dùng COALESCE(read_at, clock_timestamp()). Nếu read_at null thì lấy giờ DB. Nếu đã có giá trị thì giữ mốc đọc đầu tiên.',
 'Xét số hàng • Cập nhật 0 hàng → NOT_FOUND. Có hàng thì trả thành công không kèm bản tin mới. Bấm lần hai lúc 10:05 không thay mốc đọc 10:00, cũng không làm giảm số chưa đọc lần nữa.'
 ],
 'Notification.readThrough':[
 'Nhận mốc • readInbox(snapshotAt) POST body chứa snapshotAt. Controller lấy người nhận từ phiên rồi gọi readThrough(userId, request.snapshotAt()).',
 'Lọc chính xác • markReadThrough chỉ cập nhật recipient_id đúng người gọi, read_at IS NULL và received_at ≤ LEAST(snapshotAt, clock_timestamp()). LEAST chặn mốc tương lai. Các hàng khớp nhận giờ DB làm read_at.',
 'Thử sát ranh giới • Hộp thư có mốc 10:00. Tin nhận đúng 10:00 được đánh dấu. Tin xảy ra 09:59 nhưng nhận 10:01 vẫn chưa đọc, kể cả khi bấm nút lúc 10:02. SQL so giờ nhận, không so giờ xảy ra.'
 ],
 'Telegram.status':[
 'Lấy tài khoản • GET notifications/telegram không cần chatId từ trình duyệt. Controller chuyển userId của phiên cho telegram.status.',
 'Kiểm tra độc lập • available() kiểm tra định dạng cấu hình token và tên bot. linked = existsByUserIdAndChatIdIsNotNull(userId). Một dòng chỉ có mã ghép nhưng thiếu chat_id vẫn là chưa ghép.',
 'Đọc kết quả • available = true, linked = false nghĩa là có thể khởi tạo liên kết. Cả hai true vẫn không đảm bảo một tin cụ thể đã giao, vì hàm không kiểm tra phản hồi gửi tin.'
 ],
 'Telegram.createLink':[
 'Kiểm tra tích hợp • available() sai → TELEGRAM_UNAVAILABLE. Nếu đạt, sinh UUID nonce và đặt expiresAt = Instant.now() + 10 phút.',
 'Ghi mã tạm • upsertLinkToken theo user_id chỉ cập nhật dòng xung đột nếu chat_id IS NULL. Ghép lần nữa khi chưa hoàn tất sẽ thay mã cũ. Nếu đã có chat_id → TELEGRAM_ALREADY_LINKED.',
 'Trả đường dẫn • url là liên kết mở bot với tham số start chứa nonce. Frontend nhận url và expiresAt. Ở thời điểm này chưa có bằng chứng người dùng đã mở Telegram.',
 'Hoàn tất bên bot • Xử lý /start trong chat riêng, đọc UUID rồi gọi bindChat. Chỉ gắn khi nonce khớp, link_expires_at còn sau giờ DB và chat_id còn null. Gán bindingId mới, cập nhật đúng một hàng mới xác nhận liên kết.'
 ],
 'Telegram.unlink':[
 'Phạm vi • DELETE notifications/telegram dùng userId hiện tại. Người dùng không truyền chatId của tài khoản khác.',
 'Xóa liên kết • TelegramServiceImpl.unlink gọi links.deleteByUserId(userId). Không có lệnh xóa notifications. GET trạng thái sau đó sẽ không tìm thấy dòng có chat_id cho tài khoản này.',
 'Phân biệt hàng đợi • Tác vụ giao tin có bước cancelOrphaned riêng. Ghép lại tạo bindingId khác. Không suy ra hủy liên kết sẽ xóa những tin đã chuyển đến Telegram.'
 ],
 'Controller.activate':[
 'Khởi động lần đầu • provision_manager.cpp gửi macAddress, token, firmwareVersion, chipType. ControllerController truyền thêm serverName của request vào overload activate(request, requestHost).',
 'Khóa bản ghi • canonicalizeMac chuẩn hóa MAC. findByMacAddressForUpdate đọc bản ghi để cập nhật. Không thấy gateway → CONTROLLER_NOT_FOUND. Khóa giúp hai yêu cầu kích hoạt cùng thiết bị không cùng dùng trạng thái cũ.',
 'Kiểm tra theo thứ tự • tokenExpiresAt null hoặc trước thời điểm hiện tại → AUTH_TOKEN_EXPIRED. Chỉ khi còn hạn mới hashToken(request.token) và so với tokenHash. Khác nhau → AUTH_TOKEN_INVALID.',
 'Chuyển trạng thái • Gán claimStatus = ACTIVE, isClaimed = true và xóa thông tin token kích hoạt. Nếu mqttCode trống thì sinh mã. Đặt isOnline = true, lastActive = hiện tại rồi saveAndFlush và đồng bộ trạng thái thiết bị.',
 'Từ HTTP sang MQTT • Phát ControllerConfigChangedEvent khi có publisher. ESP32 đọc data.mqttCode, mqttHost và mqttPort để kết nối broker. HTTP 200 ở bước này xác nhận kích hoạt, chưa chứng minh chip đã nhận mọi cấu hình MQTT.'
 ],
 'EdgeSync.processChunk':[
 'Gửi theo phiên • ESP32 giữ offsetMs kể từ lúc boot. Khi đã có giờ chuẩn, ước lượng bootStartedAtEstimate = giờ hiện tại − uptime. bootSessionId phân biệt các lần khởi động. chunkSeq đánh số lô, seq đánh số bản ghi.',
 'Phân biệt không ACK với từ chối • MqttSyncEventListener gọi processChunk. Thiếu mảng logs thì bỏ qua để tránh xử lý lại chính ACK. Thiếu bootSessionId hợp lệ hoặc chunkSeq thì không thể ACK. Có đủ định danh nhưng quá 100 dòng → CHUNK_TOO_LARGE. Giờ boot không đọc được → BOOT_STARTED_AT_INVALID.',
 'Khôi phục từng dòng • toEntry kiểm tra loại telemetry hoặc action, deviceId, seq và offsetMs. Offset âm bị loại. createdAt = bootStartedAt.plusMillis(offsetMs). Ví dụ boot 08:00, offset 90.000 → 08:01:30. Mốc vượt hiện tại hơn 300 giây bị loại.',
 'Kiểm tra nguồn và trùng • Thiết bị phải tồn tại và thuộc controller của bản tin. Nạp seq đã lưu theo phiên, tách nhóm telemetry và action. known.add(seq) trả false nếu đã có trong DB hoặc đã gặp trong lô. Khi đó tăng duplicates thay vì ghi lại.',
 'Lưu và xác nhận • saveAll riêng từng loại. accepted = số telemetry mới + action mới. ACK gửi lại trên kênh sync gồm phiên, số lô, trạng thái và các số đếm hoặc lý do từ chối. Một lô được chấp nhận vẫn có thể có dòng bị loại.',
 'Tình huống mất ACK • Server lưu 3 dòng nhưng gateway không nhận xác nhận và gửi lại cùng phiên, cùng seq. Nếu dữ liệu vẫn còn, lần sau có thể trả accepted = 0, duplicates = 3. ACK tầng MQTT không thay thế xác nhận xử lý từ ứng dụng.'
 ],
 'LanServer.handle_ping':[
 'Định tuyến cục bộ • Trong lan_server.cpp, server.on đăng ký GET /local/ping với handle_ping. Handler này trả thông tin kết nối trước bước xác thực chi tiết của /local/status.',
 'Dựng dữ liệu • success = true, status = ok, uptime_ms = millis() và connectivity_mode lấy ở gateway. uptime_ms là thời gian từ lúc boot. 90.000 ms nghĩa là chip đã chạy khoảng 90 giây.',
 'Danh sách lân cận • Nếu có peer_table_ref thì thêm peers với mac, ip, space_name rồi trả JSON 200. Thiếu bảng peer có thể khiến khóa peers không xuất hiện. Ping thành công xác nhận đường LAN tới chip, chưa kiểm tra broker.'
 ],
 'LanServer.handle_status':[
 lan,
 'Phạm vi token • Đọc X-Local-Token và gọi TokenVerifier.verify_token với phạm vi status. Token dùng riêng cho một device_id không được coi là token đọc trạng thái. Xác thực thành công mới dựng dữ liệu chi tiết.',
 'Lấy trạng thái phần cứng • device_count lấy từ driver_registry.count(). Duyệt driver để bổ sung loại thiết bị và reported. space_name thiếu thì dùng “Chưa gán phòng”. Gateway còn trả config_version và rules_version để so phiên bản đã nạp.',
 'Đọc hàng đợi • queue_pending_count là số bản ghi đang chờ, max_queue_size là sức chứa. Khi pending = 2, có hai bản ghi chờ xử lý chứ không phải hai gateway offline. peers và active_rules giúp đối chiếu liên lạc và luật cục bộ.'
 ],
 'LanServer.handle_command':[
 'Kiểm tra trước khi điều khiển • Nếu IP đang khóa thì dừng với 429. Thiếu body → 400 BAD_REQUEST. deserializeJson thất bại → INVALID_JSON. device_id phải là chuỗi và command phải là object, sai → MISSING_FIELDS.',
 lan,
 'Chọn đúng thiết bị • TokenVerifier kiểm tra token theo device_id. driver_registry.get_driver_by_id không tìm thấy → 404 DEVICE_NOT_FOUND. Tìm thấy nhưng is_actuator() sai → 422 SENSOR_CANNOT_RECEIVE_COMMAND.',
 'Thực thi và ghi nhận • execute_command(device_id, command) trả false → 500 COMMAND_EXECUTION_FAILED. Thành công mới gọi action_logger nếu đã gắn hook, sau đó đọc trạng thái driver vào reported.',
 'Trả phản hồi • HTTP 200 có device_id và reported. Đây là phản hồi trực tiếp của ESP32, không bọc data như API Spring. Việc ghi log lên cloud còn phụ thuộc đồng bộ.'
 ]
}
