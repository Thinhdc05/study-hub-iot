const scope='Xác định phạm vi • systemRepository.findById(systemId) trống → SYSTEM_NOT_FOUND. verifySystemOwnership đối chiếu người dùng hiện tại với ownerId. Khi có id người gọi và sai chủ → FORBIDDEN. Tìm phòng và thiết bị qua các truy vấn IncludeDeleted trước để giữ lịch sử, nếu không có kết quả thì dùng truy vấn thông thường.'
const dates='Chuẩn hóa ngày • Thiếu from thì lấy hôm nay trừ 29 ngày, thiếu to thì lấy hôm nay. Nếu from > to, đổi chỗ. Nếu DAYS.between hai mốc > 366, dời đầu về cuối trừ 366 ngày. Giới hạn là độ chênh, tính cả hai đầu có thể có 367 ngày.'
const watts='Chọn công suất • EnergyMetricSupport.resolveEffectiveWatts lấy power_override_watts dương trước. Nếu không có, thử lần lượt attributes.ratedPowerWatts, rated_power_watts, powerWatts, power. Sau đó mới xét rated_power_watts dương của mẫu. Hết lựa chọn → 0 W, vì vậy vẫn có thể có thời lượng nhưng 0 kWh.'
const cost='Quy đổi thành tiền • resolveUnitPrice lấy giá hệ thống nếu dương, mặc định 2.500 đ/kWh. resolveDynamicEstimatedCost lấy kWh × đơn giá khi cả hai dương, làm tròn HALF_UP đến 2 chữ số. Nếu không đủ điều kiện thì lấy tiền đã lưu hoặc 0. Đổi giá có thể thay đổi tiền hiển thị của kỳ cũ.'
const logs='Lấy hai tập log • computeTodayLiveStats tìm lệnh cuối có createdAt < 00:00 và các lệnh trong ngày tăng dần theo createdAt. Nếu cả hai đều trống mới tìm lệnh mới nhất làm dự phòng. Thiếu controller hoặc isOnline không phải false thì nhánh live coi là online.'
const pair='Ghép khoảng trong pairDayLogs • Nếu log trước ngày là ON, currentSegmentStartMillis bắt đầu tại 00:00 còn continuousOnStartMillis lấy giờ log đó. Duyệt tăng dần, bỏ log thiếu giờ. Đang OFF mà gặp ON mới mở khoảng. Đang ON mà gặp OFF mới cộng (cuối − đầu) ÷ 1.000 rồi đóng. ON lặp khi đang ON không đặt lại mốc trong vòng lặp.'
const stop='Khi chưa có OFF • Chốt phần trong ngày ở mốc sớm hơn giữa cuối ngày và hiện tại. Nếu controller offline và có lastActive thì còn chặn ở lastActive. Nhánh ghép chính giới hạn tổng một thiết bị/ngày trong 0–86.400 s. Offline đặt currentlyOn = false, chuỗi ON hiện tại bằng 0.'
const replace='Thay phần hôm nay • Chỉ khi kỳ chọn chứa hôm nay và có hoạt động live mới tìm bản ghi (deviceId, hôm nay) để trừ số cũ rồi cộng số mới. Áp dụng cho thời lượng, thời lượng tự động và kWh. Ví dụ tổng lưu 8 giờ gồm 2 giờ hôm nay. Tính live được 3 giờ → 8 − 2 + 3 = 9 giờ.'
const month='Chọn kỳ • Tháng phải từ 1 đến 12, ngoài khoảng hoặc thiếu thì dùng tháng hiện tại. Năm thiếu hoặc dưới 2000 dùng năm hiện tại. YearMonth.atDay(1) và atEndOfMonth() xử lý cả tháng 2 năm nhuận.'
const access='Quyền đọc • DeviceLogController lấy id thiết bị từ URL và currentUserProvider.getRequiredUserId() từ phiên. validateDeviceAccess(deviceId, currentUserId, READ) phải qua trước khi gọi repository.'
const range='Lọc thời gian • from và to là Instant. Thiếu from dùng mốc Unix epoch, thiếu to dùng mốc cuối năm 9999. Nếu cả hai có và from > to → LOG_RANGE_INVALID. Khác với báo cáo điện năng, hàm không tự đổi hai mốc.'
const paging='Chốt thứ tự • newestFirst giữ page và size nhưng buộc createdAt DESC rồi id DESC để tách các log cùng thời điểm. Client mặc định page = 0, size = 50. Page.map chuyển từng entity sang DTO trước khi PageResponse.from đóng gói.'
export const energy:Record<string,string[]>={
 'Energy.getDeviceUsages':[
 'Bắt đầu từ màn hình • Store gọi getDeviceUsages(filters). api.ts gửi systemId, from, to dưới dạng query. EnergyController chuyển UUID và LocalDate vào service. Một hàng kết quả ứng với một thiết bị trong cả khoảng chọn.',
 scope,dates,
 'Tạo dữ liệu nền • Lọc getEffectiveType() == ACTUATOR. Không có phòng hoặc thiết bị thì trả []. aggregateDeviceUsageByDeviceIds gom daily_energy_usage theo deviceId. Dùng map tra phòng, mẫu và gateway. Thiết bị đã gỡ và có cả runtime = 0 lẫn kWh = 0 bị bỏ qua, còn lịch sử thì thêm “(Đã gỡ bỏ)”.',
 watts,logs,
 'Phân loại lệnh • EnergyCommandClassifier xét power, state, status, switch hoặc alert. Giá trị được trim và viết hoa. ON, TRUE, 1, BEEP, OPEN, ACTIVE thuộc nhóm bật. OFF, FALSE, 0, SILENT, CLOSE, CLOSED, INACTIVE thuộc nhóm tắt. Với angle, dương là bật, còn lại ≤ 0 là tắt.',
 pair,stop,
 'Phân biệt thời gian thực và kỳ báo cáo • Với thiết bị chưa gỡ, service vẫn tính trạng thái ON hiện tại kể cả khi lọc một khoảng trong quá khứ. Chỉ phần cộng vào tổng mới phụ thuộc includesToday. Vì vậy nhãn ON hiện tại không trả lời câu hỏi thiết bị có bật cuối kỳ cũ hay không.',
 replace,cost,
 'Thử 22:00 → 03:00 • Đèn 20 W bật liên tục, gateway online. Riêng hôm nay runtime_seconds = 10.800, còn current_on_duration_seconds = 18.000. Điện năng = 20 × 10.800 ÷ 3.600.000 = 0,06 kWh, tương ứng 150 đ ở giá 2.500 đ/kWh.',
 'Điều kiện quên tắt • isCurrentlyOn phải đúng, maxOnMinutes khác null và > 0, currentOnDurationSeconds > maxOnMinutes × 60. Đặt 300 phút thì 18.000 giây chưa cảnh báo, 18.001 mới cảnh báo. Ngưỡng 0 vô hiệu hóa phép thử.',
 'Xếp hạng rồi mới lọc • results.sort so totalKwh giảm dần. Chỉ khi bằng nhau mới so runtimeSeconds giảm dần. Máy 1 kWh chạy 1 giờ xếp trên đèn 0,06 kWh chạy 3 giờ. useDeviceUsageTable gắn rank = index + 1 trước khi lọc tên và phòng, nên hàng đầu sau lọc có thể mang hạng 3.',
 'Ánh xạ từng ô • DeviceUsageTable hiển thị formatted_runtime cho tổng. formatOnBadgeDuration nhận giây liên tục, dưới 60 giây hiện giây, từ 60 làm tròn phút. Tỷ lệ Auto = round(auto_runtime_seconds ÷ max(1, runtime_seconds) × 100). Tiền làm tròn đồng rồi định dạng vi-VN. is_over_runtime_alert điều khiển màu hàng và cảnh báo.'
 ],
 'Energy.getEnergySummary':[
 scope,dates,
 'Tính tổng nền • Chọn ACTUATOR rồi truyền danh sách id cùng hai ngày cho aggregateSummaryByDeviceIds. Không có phòng hoặc thiết bị thì buildEmptySummary giữ thông tin kỳ và hệ thống, các chỉ số bằng 0. Hai thiết bị chạy cùng 15 giờ cộng thành 30 giờ thiết bị.',
 'Cập nhật trực tiếp • Nếu kỳ chứa hôm nay, duyệt thiết bị chưa gỡ, lấy công suất và trạng thái gateway để tính từng TodayLiveStats. Chỉ bản ghi có hasLiveActivity mới thay phần cũ.',replace,cost,
 'Tách nguồn bật • Một khoảng ON được tính tự động khi actionType sau chuẩn hóa bằng AUTOMATED hoặc bắt đầu bằng RULE. manual = max(0, total − auto). Tổng dương thì autoPct = auto × 100 ÷ total làm tròn 2 chữ số, còn không trả 0.',
 'Đọc thẻ thống kê • Tổng 12 giờ có 3 giờ tự động → 9 giờ thủ công, 25% tự động. EnergyStatsCards lấy formatted_runtime, formatKwhDisplay cho kWh, Math.round cho tiền và dùng electricity_price_per_kwh cho dòng đơn giá.'
 ],
 'Energy.getDailyUsages':[
 scope,dates,
 'Tạo chuỗi nền • Không có phòng hoặc thiết bị → []. aggregateDailyByDeviceIds nhóm theo record_date thay vì deviceId. Cùng ngày hai thiết bị có 0,2 và 0,3 kWh → một điểm 0,5 kWh.',
 'Tính lại riêng điểm hôm nay • Khi ngày hiện tại nằm trong kỳ, duyệt các ACTUATOR chưa gỡ. Có hoạt động live thì cộng kết quả live, nếu không thì thử dùng bản ghi ngày đã lưu của chính thiết bị đó.',
 'Thay đúng một điểm • Chỉ khi anyLiveToday và todayLiveRuntime > 0 mới removeIf(date == today), thêm todayPoint và sort theo ngày tăng dần. Không đạt điều kiện thì giữ chuỗi nền.',
 'Vẽ biểu đồ • EnergyUsageChart chọn runtime_seconds ÷ 3.600 khi xem giờ, total_kwh khi xem điện năng, estimated_cost khi xem tiền. Ví dụ 5.400 giây thành 1,5 giờ. Tooltip dùng formatted_runtime.'
 ],
 'DeviceLog.getActions':[
 access,range,
 'Kết hợp các bộ lọc • findByDeviceAndRange yêu cầu đúng deviceId, createdAt ≥ from và ≤ to. offlineOnly = true giữ isSyncedFromOffline = true, false lấy cả hai nguồn. actionType mặc định ALL bỏ lọc loại, MANUAL hoặc AUTOMATED yêu cầu bằng đúng giá trị đó.',
 paging,
 'Chuẩn hóa cho giao diện • getDeviceActionLogs duyệt content qua normalizeActionLogItem. commandPayload và command_payload đại diện cùng nội dung lệnh. triggeredBy cho biết chủ thể, actionType phân nhóm, createdAt cho biết thời điểm. Lệnh ON không chứng minh công suất đã được đo.'
 ],
 'DeviceLog.getTelemetry':[
 access,range,
 'Truy vấn phép đo • telemetryLogRepository.findByDeviceAndRange nhận deviceId, hai mốc và offlineOnly. true chỉ giữ log gửi bù, false lấy cả log online. Controller này không nhận bộ lọc nguồn lệnh actionType.',
 paging,
 'Đọc payload • normalizeTelemetryLogItem chuẩn hóa tên trường trong content. Mốc createdAt đi với dữ liệu cảm biến trong payload. Muốn biết ai đã bật relay thì tra actions cùng thiết bị và thời gian, không suy từ một phép đo.'
 ],
 'Energy.calculateDailyEnergyForDate':[
 'Rẽ nhánh trong controller • date có thì tính đúng ngày đó. Thiếu date lấy hôm nay và chạy thêm hôm qua. Có deviceId thì gọi calculateDailyEnergyForDeviceAndDate trực tiếp, không có thì calculateDailyEnergyForDate duyệt ACTUATOR. Job 00:05 hằng ngày cũng dùng hàm tính theo ngày cho hôm qua.',
 'Nạp dữ liệu • Tìm deviceId, thiếu → DEVICE_NOT_FOUND. Lần theo spaceId đến system để kiểm tra quyền khi tìm được hệ thống và lấy giá. Tìm log cuối trước đầu ngày và log trong ngày tăng dần.',
 watts,pair,stop,
 'Ghi lại theo cặp khóa • calculateKwh dùng giờ bật nhân W chia 1.000. Tìm findByDeviceIdAndRecordDate để cập nhật hàng có sẵn hoặc tạo hàng mới, gán runtime, phần tự động, kWh, chi phí rồi save. Tránh thêm một bản tổng mới mỗi lần bấm.',
 'Kết quả phía client • recalculateEnergy gửi body null và query. data là chuỗi xác nhận, không chứa các hàng xếp hạng. Phải tải lại các GET thống kê để có số mới.'
 ],
 'Energy.getDeviceEnergy':[
 'Tìm thiết bị • findById(deviceId) trống → DEVICE_NOT_FOUND. Nếu có phòng và lần được đến hệ thống, verifySystemOwnership kiểm tra chủ nhà và lấy đơn giá.',month,
 'Lấy các ngày đã ghi • findByDeviceIdAndRecordDateBetweenOrderByRecordDateAsc lọc một thiết bị trong tháng, cũ trước mới sau. Không dùng nhánh thay hôm nay của getDeviceUsages.',
 'Đọc breakdown • Cộng kWh các bản ghi, áp đơn giá để tính chi phí. daily_breakdown giải thích từng phần của tổng. Hai ngày 0,2 và 0,5 kWh cho 0,7 kWh, tương ứng 1.750 đ ở mức 2.500.'
 ],
 'Energy.getSystemEnergy':[
 scope,month,
 'Truy vấn một lần cho cả nhóm • findByDeviceIdInAndRecordDateBetweenOrderByRecordDateAsc lấy bản ghi của tập thiết bị và kỳ đã chọn. Từ cùng tập này gom theo id thiết bị và theo ngày.',
 'Không cộng hai bảng con • device_breakdown trả lời thiết bị nào dùng nhiều, daily_breakdown trả lời ngày nào dùng nhiều. Nếu tổng tháng là 5 kWh, mỗi cách chia mô tả cùng 5 kWh. Cộng hai danh sách sẽ thành 10 kWh sai.'
 ],
 'Energy.getEvnPricing':[
 'Theo tên hàm đến triển khai • EnergyController.getEvnPricing → EnergyServiceImpl.getEvnPricing → EvnTariffCalculator.getEvnPricing. Không nhận systemId, không truy vấn hóa đơn và không gọi dịch vụ EVN.',
 'Đọc giá trị thực • Lớp này được đánh dấu @Deprecated. Builder trả tên đơn giá điện phẳng cấu hình hệ thống, unit = VND/kWh, vat_rate = 0, effective_date = 2026-10-22 và tiers = []. Đây là các giá trị viết sẵn trong code.',
 'Câu hỏi dễ nhầm • DTO có kiểu Tier để mô tả bậc nhưng phản hồi hiện không có bậc. Với báo cáo thực tế, giá hệ thống dương được ưu tiên, nếu thiếu dùng 2.500 đ/kWh. Không lấy tên endpoint làm bằng chứng đã tính lũy tiến.'
 ],
 'DailyEnergyUsage.findAll':[
 'Đọc dữ liệu thô • Controller nhận Pageable rồi gọi findAll(pageable). Hàm này không nhận systemId hoặc khoảng ngày như energy/summary.',
 'Giữ từng hàng • repository.findAll trả Page entity. Page.map(mapper::toResponse) đổi từng hàng sang DTO, giữ thông tin phân trang. Mỗi hàng có id riêng, device_id và record_date.',
 'So sánh • Cùng một thiết bị vào hai ngày là hai bản ghi ngày, còn bảng xếp hạng trong kỳ có thể gom chúng thành một hàng. Không có bước cộng live ở đây.'
 ],
 'DailyEnergyUsage.findById':[
 'Chọn đúng khóa • id trên URL là daily_energy_usage.id. Một device_id có nhiều ngày nên không thể xác định một hàng chỉ bằng id thiết bị.',
 'Nhánh thiếu dữ liệu • repository.findById(id) trả Optional rỗng → AppException(NOT_FOUND). Không dựng bản ghi có kWh bằng 0 để thay thế.',
 'Nhánh có dữ liệu • mapper.toResponse chuyển entity đã lưu thành DTO. Các số giây, kWh và chi phí là ảnh chụp lần ghi gần nhất, không chạy pairDayLogs.'
 ],
 'DailyEnergyUsage.create':[
 'Kiểm tra DTO • device_id, record_date và total_kwh bắt buộc. total_kwh ≥ 0 nên 0 hợp lệ, số âm bị chặn.',
 'Quyết định chi phí • Mapper tạo entity. Nếu estimatedCost == null và totalKwh != null thì gọi energyCostCalculator.calculateCost(totalKwh). Nếu client gửi 0 thì 0 khác null nên giữ nguyên.',
 'Lưu và trả về • repository.save rồi mapper.toResponse trên bản đã lưu. Đây là nhập dữ liệu trực tiếp. Không duyệt action_logs như POST energy/recalculate.'
 ],
 'DailyEnergyUsage.delete':[
 'Xác định hàng • id là khóa bản ghi ngày. existsById(id) kiểm tra trước, trả false → NOT_FOUND.',
 'Ghi thay đổi • Có bản ghi mới gọi repository.deleteById(id). Không đi qua deviceRepository và không xóa nhật ký điều khiển.',
 'Hệ quả • GET bản ghi theo id cũ sẽ không thấy hàng đó. Nếu nguồn log còn, tính lại theo thiết bị và ngày có thể tạo lại dữ liệu tổng hợp.'
 ]
}
