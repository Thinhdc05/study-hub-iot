import {DEFAULT_TABLES} from '../data/defaultDatabaseSchema'
import catalog from './catalog.json'
import {lessons, type Lesson} from './lessons'

export const db:Record<string,Record<string,{type:string;required:boolean;pk:boolean;ref?:string;file:string}>>=catalog.db
export const tableNames:Record<string,string>={
 notifications:'Hộp thư theo người nhận',telegram_links:'Liên kết Telegram',telegram_deliveries:'Hàng đợi gửi Telegram',
 ai_drafts:'Bản nháp cấu hình AI',ai_interaction_logs:'Các lượt trao đổi với AI'
}
const daily={device_id:'UUID',record_date:'date',runtime_seconds:'long',auto_runtime_seconds:'long',total_kwh:'decimal',estimated_cost:'decimal'}
const month={month:'int',year:'int',total_kwh:'decimal',estimated_cost:'decimal',daily_breakdown:'DailyEnergyPoint[]'}
export const contracts:Record<string,Record<string,string>>={
 ...catalog.types,
 RefreshTokenRequest:{refreshToken:'string'},
 RefreshTokenResponse:{...catalog.types.RefreshTokenResponse,refreshToken:'string · backend trả lại token cũ'},
 RecordInput:daily,RecordDay:{id:'UUID',...daily,created_at:'timestamp',updated_at:'timestamp'},
 DeviceEnergy:{device_id:'UUID',device_name:'string',...month},SystemEnergy:{system_id:'UUID',system_name:'string',...month,device_breakdown:'array'},
 Pricing:{tariff_name:'string',unit:'string',vat_rate:'number',effective_date:'date',tiers:'[] · danh sách rỗng'},
 Ping:{success:'boolean',status:'string',uptime_ms:'number',connectivity_mode:'string',peers:'? array'},
 Status:{success:'boolean',uptime_ms:'number',connectivity_mode:'string',space_name:'string',peers:'array',queue_pending_count:'number',max_queue_size:'number',config_version:'number',rules_version:'number',rate_limit_locked:'boolean',rescue_pin_configured:'boolean',device_count:'number',devices:'array',active_rules:'array'},
 Command:{device_id:'string',reported:'object'},
 Activate:{controllerId:'UUID',macAddress:'string',mqttHost:'string',mqttPort:'number',mqttCode:'string',clientId:'string',topicPrefix:'string'},
 SyncAck:{event:'SYNC_ACK',bootSessionId:'UUID',boot_session_id:'UUID',chunkSeq:'int',chunk_seq:'int',status:'string',accepted:'? int',duplicates:'? int',rejected:'? int',reason:'? string'}
}
export const snake=(s:string)=>s.replace(/[A-Z]/g,c=>'_'+c.toLowerCase())
export const model=(a:Lesson)=>a.output.split('[')[0]
export const keyFields:Record<string,string>={
 energy:'daily_energy_usage.device_id record_date total_kwh estimated_cost runtime_seconds auto_runtime_seconds power_override_watts max_on_minutes rated_power_watts action_type command_payload is_synced_from_offline payload electricity_price_per_kwh is_online action_logs.created_at device_id',
 systems:'owner_id system_id space_id name description electricity_price_per_kwh rescue_pin deleted_at controller_id',
 auth:'username password_hash email full_name role_id status revoked expires_at user_id refresh_tokens.id roles.name',
 dashboard:'layout_name widgets user_id system_id is_online state space_id total_kwh estimated_cost record_date',
 notifications:'recipient_id system_name subject_name subject_id kind origin severity read_at received_at occurred_at action_executed source_controller_id link_token binding_id chat_id link_expires_at notification_id attempts next_attempt_at status notify_enabled',
 offline:'lan_key rescue_pin is_synced_from_offline boot_session_id seq is_online connectivity_mode ip_address command_payload payload config_version rules_version sync_to_edge',
 firmware:'required_pin_mode pin_count driver attributes state rescue_pin connectivity_mode mac_address current_version rules_version config_version sync_to_edge boot_session_id seq is_synced_from_offline command_payload'
}
export function important(flow:string,t:string,k:string){
 const keys=keyFields[flow].split(' ')
 return keys.includes(t+'.'+k)||keys.includes(k)&&(
 lessons.some(a=>a.flow===flow&&a.tables.includes(t))||
 (['firmware','offline'].includes(flow)&&['device_templates','telemetry_logs'].includes(t))||
 (flow==='notifications'&&t==='rules'))
}
const glossary:Record<string,string>={
 event:'Loại bản tin phản hồi.',chunk_seq:'Số lô đồng bộ trong phiên. Khác với seq của từng dòng.',accepted:'Số bản ghi được chấp nhận.',duplicates:'Số bản ghi trùng.',rejected:'Số bản ghi bị từ chối.',reason:'Lý do lô không được chấp nhận.',mqtt_host:'Máy chủ MQTT trả cho gateway.',mqtt_port:'Cổng broker.',client_id:'Định danh client MQTT.',topic_prefix:'Tiền tố topic MQTT.',
 created_by:'Tài khoản tạo bản ghi.',updated_by:'Tài khoản cập nhật gần nhất.',claim_status:'Trạng thái ghép gateway với tài khoản.',token_hash:'Giá trị băm của token gateway.',token_expires_at:'Hạn sử dụng token gateway.',chip_type:'Loại vi điều khiển trên gateway.',
 required_pin_mode:'Chế độ chân GPIO mà driver yêu cầu.',pin_count:'Số chân cần cấp cho thiết bị.',boot_session_id:'Mã phiên khởi động. Ghép với seq để nhận biết log gửi lại dù bộ đếm có thể khởi động lại.',seq:'Số thứ tự bản ghi trong phiên khởi động.',uploaded_at:'Thời điểm tải firmware lên.',storage_key:'Khóa tìm tệp firmware trong kho lưu trữ.',target_version:'Phiên bản firmware đích.',error_code:'Mã lỗi của lần cập nhật OTA.',success:'Yêu cầu có được xử lý thành công hay không.',
 runtime_seconds:'Tổng giây ON. Trong một bản ghi thiết bị/ngày, cắt ở nửa đêm và chặn ở 86.400 giây. API nhiều ngày cộng nhiều bản ghi nên có thể lớn hơn.',
 current_on_duration_seconds:'Số giây ON liên tục từ continuousOnStartMillis. Có thể lấy mốc ON trước đầu ngày. Khi controller offline, nhánh tính live không xác nhận còn ON. Frontend gọi formatOnBadgeDuration cho nhãn ON.',
 formatted_runtime:'Chuỗi thời lượng để hiển thị. Dùng runtime_seconds hoặc total_runtime_seconds khi tính toán.',
 total_runtime_seconds:'Tổng giây ON của các thiết bị trong khoảng lọc, có thể chạy đồng thời.',
 auto_runtime_seconds:'Phần thời gian ON bắt đầu bằng hành động tự động, đã nằm trong tổng.',
 manual_runtime_seconds:'Phần còn lại sau khi trừ thời gian tự động khỏi tổng.',
 auto_runtime_percentage:'Tỷ lệ thời gian tự động trên tổng thời gian bật, theo phần trăm.',
 effective_watts:'EnergyMetricSupport.resolveEffectiveWatts chọn giá trị dương theo thứ tự công suất ghi đè → attributes (ratedPowerWatts, rated_power_watts, powerWatts, power) → công suất mẫu → 0 W.',
 is_currently_on:'Trạng thái ON theo logic live. Không đồng nghĩa với gateway đang kết nối.',
 is_over_runtime_alert:'Còn bật và max_on_minutes > 0 và thời lượng ON liên tục > ngưỡng × 60. Bằng ngưỡng chưa cảnh báo.',
 total_kwh:'Điện năng ước tính. Với công suất cố định, lấy W × số giây bật ÷ 3.600.000. Không phải số công tơ.',
 estimated_cost:'Chi phí ước tính. Khi dùng giá cố định, lấy kWh nhân đơn giá. Không áp dụng bậc thang trong triển khai hiện tại.',
 max_on_minutes:'Ngưỡng quên tắt tính bằng phút. Null hoặc không dương thì không bật cảnh báo này.',
 system_name:'Tên hệ thống để hiển thị.',device_name:'Tên thiết bị.',space_name:'Tên phòng.',from_date:'Ngày đầu khoảng lọc.',to_date:'Ngày cuối khoảng lọc.',date:'Ngày của điểm biểu đồ.',currency:'Đơn vị tiền.',is_estimated:'Đánh dấu số liệu ước tính.',
 access_token:'Token dùng cho request cần xác thực.',refresh_token:'Token dùng để xin access token mới hoặc thu hồi phiên.',expires_in:'Thời hạn hiệu lực của access token.',role:'Vai trò tài khoản.',is_locked:'Cờ khóa tài khoản.',user:'Thông tin rút gọn gồm id, username và role.',
 spaces_count:'Số phòng của hệ thống.',devices_count:'Số thiết bị trong phòng.',controllers_count:'Số gateway trong phòng.',
 widgets:'Mảng cấu hình thẻ. widgetType chọn thành phần, deviceId liên kết thiết bị, orderIndex xác định thứ tự, colSpan xác định độ rộng.',
 total_systems:'Số hệ thống trong phạm vi.',total_devices:'Tổng số thiết bị.',online_devices:'Số thiết bị trực tuyến.',offline_devices:'Số thiết bị mất kết nối.',total_gateways:'Tổng số gateway.',online_gateways:'Số gateway có kết nối.',today_energy_kwh:'Điện năng hôm nay tính bằng kWh.',today_cost_vnd:'Chi phí hôm nay tính bằng đồng.',active_alerts_count:'Số gateway không online, tính bằng max(0, totalGateways − onlineGateways).',recent_events:'Các sự kiện gần nhất dùng cho dòng thời gian.',
 recipient_id:'Người nhận. Quyết định ai được xem và đánh dấu tin.',kind:'Loại sự kiện hoặc loại bản nháp tùy bảng.',severity:'Mức độ INFO hoặc WARN.',origin:'Nơi phát hiện sự kiện, CLOUD hoặc EDGE.',subject_id:'Định danh đối tượng phát sinh sự kiện.',subject_name:'Tên đối tượng tại thời điểm lập thông báo.',occurred_at:'Lúc sự kiện xảy ra, có thể thiếu.',received_at:'Lúc server nhận sự kiện. Có thể muộn do đồng bộ bù.',read_at:'Thời điểm đọc. Null nghĩa là chưa đọc.',action_executed:'Hành động có được thực thi hay không. Null khi chưa có thông tin.',source_controller_id:'Gateway nguồn của sự kiện.',snapshot_at:'receivedAt của tin đầu trang. Trang rỗng dùng Instant.EPOCH. Đây là mốc giới hạn đọc tất cả.',unread_count:'Tổng số tin chưa đọc.',has_more:'Còn trang tiếp theo.',items:'Danh sách tin của trang hiện tại.',available:'Tích hợp có sẵn.',linked:'Đã ghép Telegram.',url:'Đường dẫn mở Telegram.',expires_at:'Thời điểm hết hạn.',
 binding_id:'Định danh lần ghép Telegram.',link_token:'Mã dùng để ghép tài khoản Telegram.',link_expires_at:'Hạn dùng mã ghép.',chat_id:'Đích nhận tin Telegram.',notification_id:'Thông báo cần gửi.',attempts:'Số lần đã thử.',next_attempt_at:'Mốc thử gửi tiếp theo.',notify_enabled:'Cho phép luật phát thông báo.',
 lan_key:'Khóa dùng trong giao tiếp nội bộ hệ thống.',rescue_pin:'Mã truy cập cứu hộ qua LAN. Token phụ thuộc phạm vi yêu cầu.',ip_address:'Địa chỉ IP đã ghi nhận.',ip_updated_at:'Lần cập nhật địa chỉ IP.',claimed_by_user_id:'Người dùng đã nhận gateway.',last_condition_states:'Trạng thái trước của từng điều kiện.',priority:'Độ ưu tiên luật.',queue_pending_count:'Số bản ghi chờ gửi bù.',max_queue_size:'Sức chứa hàng đợi.',uptime_ms:'Số mili giây từ lần khởi động.',peers:'Gateway lân cận.',active_rules:'Các luật đang hoạt động.',reported:'Trạng thái thực tế do driver báo về.',device_count:'Số thiết bị trong registry.',devices:'Danh sách thiết bị cục bộ.',rate_limit_locked:'Trạng thái khóa do thử sai.',rescue_pin_configured:'Đã cấu hình PIN cứu hộ.',
 conversation_id:'Mã hội thoại.',turn:'Lượt trao đổi.',feature:'Chức năng AI.',prompt:'Đầu vào gửi mô hình.',raw_output:'Phản hồi gốc của mô hình.',outcome:'Kết quả xử lý.',error_detail:'Chi tiết lỗi.',latency_ms:'Độ trễ theo mili giây.',prompt_tokens:'Số token đầu vào.',output_tokens:'Số token đầu ra.',new_system_name:'Tên hệ thống dự kiến.',version:'Phiên bản.',summary:'Tóm tắt.',content:'Nội dung bản nháp.',messages:'Lịch sử trao đổi.',claims:'Thông tin nhận thiết bị.',last_build_error:'Lỗi tạo cấu hình gần nhất.',build_result:'Kết quả tạo cấu hình.',
 status:'Trạng thái xử lý.',created_at:'Thời điểm tạo.',updated_at:'Thời điểm cập nhật.',deleted_at:'Mốc xóa mềm.',id:'Định danh bản ghi.',user_id:'Tài khoản liên quan.',owner_id:'Chủ sở hữu.',system_id:'Hệ thống liên quan.',device_id:'Thiết bị liên quan.',name:'Tên hiển thị.',email:'Địa chỉ email.',username:'Tên đăng nhập.',month:'Tháng báo cáo.',year:'Năm báo cáo.',daily_breakdown:'Chi tiết từng ngày.',device_breakdown:'Chi tiết từng thiết bị.',tariff_name:'Tên biểu giá.',unit:'Đơn vị tính.',vat_rate:'Thuế suất.',effective_date:'Ngày áp dụng.',tiers:'EvnTariffCalculator trả danh sách rỗng. Hệ thống đang áp dụng đơn giá phẳng.'
}
export function explain(k:string,t=''){
 const field=snake(k)
 const description=(name:string)=>DEFAULT_TABLES[name]?.fields.find(f=>f.name===field)?.description
 return glossary[field]||description(t)||(!t&&Object.keys(DEFAULT_TABLES).map(description).find(Boolean))||'Xem kiểu dữ liệu và nguồn bên dưới.'
}
export const questions:Record<string,string[]>={
 energy:['Hai đèn bật cùng lúc 15 giờ thì tổng 30 giờ có sai?','Không. Giới hạn một ngày áp dụng cho từng thiết bị. Tổng cộng dồn thời gian thiết bị có thể vượt 24 giờ.','Vì sao trừ số của hôm nay trước khi cộng live?','Để thay một phần đã lưu bằng kết quả mới nhất. Cộng cả hai sẽ tính trùng.'],
 auth:['Vì sao lưu refresh token nếu JWT tự xác thực?','Bản ghi theo jti cho phép server kiểm tra thu hồi trước khi cấp lại access token.','Biết userId có đọc được hồ sơ người khác qua /me?','Controller lấy id từ principal đã xác thực. Client không truyền id đích vào /me.'],
 systems:['Vì sao cần kiểm tra chủ sở hữu khi đã có JWT?','JWT xác định danh tính. Service còn phải kiểm tra tài nguyên có thuộc người đang gọi hay không.','Tại sao không xóa được phòng?','Kiểm tra gateway và thiết bị phụ thuộc. Hai lỗi SPACE_HAS_CONTROLLERS và SPACE_HAS_DEVICES chỉ ra hai nhánh khác nhau.'],
 dashboard:['Đổi thứ tự thẻ thành công có chứng minh dữ liệu đã lên server?','Chưa. saveConfig ghi cache trước và trả lại payload khi request lỗi. Kiểm chứng bằng phản hồi PUT và tải lại từ server.','ALL là id nào?','Client bỏ systemId để yêu cầu phạm vi toàn cục của tài khoản.'],
 notifications:['Tin vừa đến có bị đọc nhầm khi bấm đọc tất cả?','readThrough giới hạn bằng snapshotAt của hộp thư. Tin nhận sau mốc này được giữ lại.','Vì sao cần hai đồng hồ?','occurredAt là thời điểm xảy ra, receivedAt là lúc nhận. Khi gateway gửi bù, hai mốc có thể cách xa nhau.'],
 offline:['Ping được gateway có chứng minh cloud hoạt động?','Chỉ xác nhận đường LAN. Kiểm tra connectivity_mode và hàng đợi để biết thêm về kết nối và đồng bộ.','Lệnh LAN thành công đã có log trên cloud chưa?','reported phản ánh trạng thái tại gateway. Gửi bù log có thể hoàn thành sau đó.'],
 firmware:['Token status có điều khiển mọi thiết bị được không?','TokenVerifier dùng phạm vi status khi đọc và device_id khi điều khiển. Hai phạm vi khác nhau.','Tại sao cần boot_session_id cùng với seq?','Sau khởi động lại, số thứ tự có thể lặp. Mã phiên giúp phân biệt các chuỗi sự kiện.']
}
