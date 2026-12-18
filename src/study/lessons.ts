import { accounts } from './detail/accounts'
import { energy } from './detail/energy'
import { operations } from './detail/operations'

const details:Record<string,string[]> = {...accounts,...energy,...operations}

export type Lesson = {
 flow:string; title:string; route:string; input:string; output:string; client:string; service:string; tables:string[]; steps:string[]; spots:string[]
}
export const lessons:Lesson[]=[]
function group(flow:string, prefix:string, lines:string){
 for(const row of lines.trim().split('\n')){
  const [title,path,input,output,client,service,db,spots='']=row.split('|')
  const [verb,tail='']=path.split(' ')
  lessons.push({flow,title,route:verb+' '+prefix+tail,input,output,client,service,tables:db.split(' '),steps:details[service],spots:spots?spots.split(';'):[]})
 }
}
group('energy','/api/v1/',`
Xếp hạng thiết bị|GET energy/devices|?systemId, from?, to?|DeviceUsage[]|getDeviceUsages|Energy.getDeviceUsages|daily_energy_usage devices action_logs device_templates controllers spaces systems|device_name:Thiết bị:Đèn bàn;space_name:Phòng:Phòng ngủ;effective_watts:Công suất:20 W;formatted_runtime:Thời gian:3h 00m;current_on_duration_seconds:Đang bật:ON (300p);is_over_runtime_alert:Cảnh báo:Quên tắt;total_kwh:Điện năng:0,06 kWh;estimated_cost:Chi phí:150 đ
Tổng quan điện năng|GET energy/summary|?systemId, from?, to?|EnergySummary|getEnergySummary|Energy.getEnergySummary|systems daily_energy_usage devices action_logs|formatted_runtime:Tổng thời gian:12 giờ;auto_runtime_percentage:Tự động:25%;total_kwh:Ước tính:1,20 kWh;estimated_cost:Chi phí:3.000 đ;electricity_price_per_kwh:Đơn giá:2.500 đ/kWh
Biểu đồ từng ngày|GET energy/daily|?systemId, from?, to?|DailyUsagePoint[]|getDailyUsages|Energy.getDailyUsages|daily_energy_usage action_logs devices|date:Mốc ngày:12/08;total_kwh:Điện năng:1,2 kWh;formatted_runtime:Chú thích:12 giờ
Lịch sử điều khiển|GET devices/{id}/actions|?page=0, size=50, sort=createdAt,desc, from?, to?, offlineOnly?, actionType?|ActionLogItem[] page|getDeviceActionLogs|DeviceLog.getActions|action_logs devices|created_at:Thời điểm:08 giờ 30;action_type:Nguồn:MANUAL;command_payload:Lệnh:ON;is_synced_from_offline:Đồng bộ:Offline
Nhật ký cảm biến|GET devices/{id}/telemetry|?page=0, size=50, sort=createdAt,desc, from?, to?, offlineOnly?|TelemetryLogItem[] page|getDeviceTelemetryLogs|DeviceLog.getTelemetry|telemetry_logs devices|created_at:Thời điểm:08 giờ 31;payload:Phép đo:28 °C;is_synced_from_offline:Nguồn:Offline
Tính lại dữ liệu|POST energy/recalculate|?date?, deviceId? · body rỗng|string|recalculateEnergy|Energy.calculateDailyEnergyForDate|daily_energy_usage action_logs devices
Tháng của thiết bị|GET devices/{id}/energy|?month?, year?|DeviceEnergy|—|Energy.getDeviceEnergy|daily_energy_usage devices
Tháng của hệ thống|GET systems/{systemId}/energy|?month?, year?|SystemEnergy|—|Energy.getSystemEnergy|systems daily_energy_usage devices
EVN và đơn giá phẳng|GET energy/evn-pricing||Pricing|—|Energy.getEvnPricing|
`)
group('energy','/api/v1/daily-energy-usages',`
Danh sách bản ghi ngày|GET|?page, size, sort?|RecordDay[] page|—|DailyEnergyUsage.findAll|daily_energy_usage
Chi tiết bản ghi ngày|GET /{id}||RecordDay|—|DailyEnergyUsage.findById|daily_energy_usage
Tạo bản ghi ngày|POST|RecordInput|RecordDay|—|DailyEnergyUsage.create|daily_energy_usage
Xóa bản ghi ngày|DELETE /{id}||void|—|DailyEnergyUsage.delete|daily_energy_usage
`)
group('auth','/api/v1/',`
Đăng nhập|POST auth/login|LoginRequest|LoginResponse|login|Auth.login|users roles refresh_tokens|user:Tài khoản:Hoàng
Đăng ký|POST auth/register|RegisterRequest|UserProfileResponse|register|Auth.register|users roles|username:Tên tài khoản:hoang;email:Email:h@example.com
Làm mới phiên|POST auth/refresh-token|RefreshTokenRequest|RefreshTokenResponse|axiosClient|Auth.refresh|users refresh_tokens
Đăng xuất|POST auth/logout|LogoutRequest|void|logout|Auth.logout|refresh_tokens
Hồ sơ hiện tại|GET users/me||UserProfileResponse|getMyProfile|User.getProfile|users roles|username:Tài khoản:hoang;email:Email:h@example.com;role:Vai trò:USER
Cập nhật hồ sơ|PUT users/me|email, fullName|UserProfileResponse|—|User.updateProfile|users
Đổi mật khẩu|PUT users/me/password|ChangePasswordRequest|void|changePassword|User.changePassword|users
Danh sách tài khoản|GET admin/users|?page, size, sort?|AdminUserResponse[] page|getAdminUsers|User.listUsers|users roles|username:Tài khoản:hoang;role:Vai trò:USER;isLocked:Khóa:Không
Cập nhật tài khoản|PUT admin/users/{id}|AdminUpdateUserRequest|UUID|updateAdminUser|User.updateUserByAdmin|users roles
`)
for(const space of [false,true]){
 const n=space?'phòng':'hệ thống', t=space?'Space':'System', root=space?'spaces':'systems', list=space?'systems/{systemId}/spaces':root, db=space?'spaces systems':'systems spaces'
 const spot=space?'name:Tên phòng:Bếp;devicesCount:Thiết bị:4;controllersCount:Gateway:1':'name:Tên nhà:Nhà A;spacesCount:Số phòng:3;electricityPricePerKwh:Đơn giá:2.500 đ'
 group('systems','/api/v1/',`
Danh sách ${n}|GET ${list}|Get${t}sParams|${t}Response[] page|get${t}s${space?'BySystemId':''}|${t}.get${t}s${space?'BySystemId':''}|${db}|${spot}
Chi tiết ${n}|GET ${root}/{id}||${t}Response|get${t}ById|${t}.getById|${db}|${spot}
Tạo ${n}|POST ${list}|Create${t}Request|${t}Response|create${t}|${t}.create|${db}|${spot.replace("Thiết bị:4","Thiết bị:0").replace("Gateway:1","Gateway:0").replace("Số phòng:3","Số phòng:0")}
Sửa ${n}|PUT ${root}/{id}|Update${t}Request|${t}Response|update${t}|${t}.update|${db}|${spot}
Xóa ${n}|DELETE ${root}/{id}||void|delete${t}|${t}.delete|${db} controllers devices
`)
}
group('dashboard','/api/v1/dashboard/',`
Chỉ số tổng quan|GET stats|?systemId?|DashboardStats|getStats|DashboardConfig.getOverviewStats|systems spaces controllers devices daily_energy_usage|totalDevices:Thiết bị:12;onlineGateways:Gateway online:2;todayEnergyKwh:Hôm nay:1,2 kWh;todayCostVnd:Chi phí:3.000 đ;recentEvents:Gần đây:Gateway online
Tải bố cục|GET config|?systemId?|DashboardConfig|getConfig|DashboardConfig.getDashboardConfig|dashboard_configs systems users|layoutName:Bố cục:Nhà A;widgets:Thẻ:Đèn • Quạt
Lưu bố cục|PUT config|systemId?, layoutName?, widgets[]|DashboardConfig|saveConfig|DashboardConfig.saveDashboardConfig|dashboard_configs systems users|widgets:Thứ tự mới:Quạt • Đèn
`)
group('notifications','/api/v1/notifications',`
Hộp thư|GET|?page=0|Inbox|getInbox|Notification.inbox|notifications|unreadCount:Chưa đọc:3;items:Thông báo:Gateway offline;hasMore:Cuối danh sách:Xem thêm
Chi tiết sự kiện|GET /{id}||NotificationItem|getNotification|Notification.get|notifications systems|subjectName:Nguồn sự kiện:Gateway A;systemName:Hệ thống:Nhà A;kind:Sự kiện:GATEWAY_OFFLINE;severity:Mức độ:WARN
Đọc một tin|POST /{id}/read||void|readNotification|Notification.read|notifications
Đọc tất cả|POST /read|snapshotAt|void|readInbox|Notification.readThrough|notifications
Trạng thái Telegram|GET /telegram||TelegramStatus|getTelegramStatus|Telegram.status|telegram_links|linked:Tài khoản:Đã liên kết;available:Dịch vụ:Sẵn sàng
Liên kết Telegram|POST /telegram/link||TelegramLink|createTelegramLink|Telegram.createLink|telegram_links|url:Thao tác:Mở Telegram;expiresAt:Hiệu lực:Đến 10 giờ
Hủy liên kết|DELETE /telegram||void|unlinkTelegram|Telegram.unlink|telegram_links telegram_deliveries
`)
group('firmware','/api/v1/',`
Kích hoạt gateway|POST controllers/activate|macAddress, token, firmwareVersion, chipType|Activate|provision_manager.cpp · activate|Controller.activate|controllers
`)
for(const flow of ['offline','firmware'])group(flow,'',`
Gửi bù sau mất mạng|MQTT sync|bootSessionId, chunkSeq, bootStartedAtEstimate, logs[]|SyncAck|BulkSyncEngine|EdgeSync.processChunk|telemetry_logs action_logs devices daily_energy_usage
`)
for(const flow of ['offline','firmware'])group(flow,'/local/',`
Khám phá gateway|GET ping||Ping|Portal|LanServer.handle_ping|controllers|connectivity_mode:Kết nối:LAN;peers:Gateway lân cận:2
Trạng thái cục bộ|GET status|Header X-Local-Token|Status|Portal|LanServer.handle_status|controllers devices rules systems|space_name:Phòng:Bếp;device_count:Thiết bị:4;queue_pending_count:Chờ đồng bộ:2;rules_version:Luật:v3
Điều khiển LAN|POST command|Header X-Local-Token · JSON device_id, command|Command|Portal|LanServer.handle_command|devices action_logs controllers|device_id:Thiết bị:Đèn A;reported:Trạng thái:ON
`)
