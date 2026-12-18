import { useState } from 'react'
import type {StudyFlow} from './flows'
import type {Lesson} from './lessons'

const scripts:Record<string,string[]>={
 energy:[
 'Em tính được bao nhiêu điện khi thiết bị không có công tơ?',
 'Em ước tính từ thời gian bật và công suất. Nhật ký lệnh cho biết các khoảng ON. Công suất lấy từ cấu hình thiết bị hoặc mẫu. Vì không đo dòng điện tức thời nên kết quả chỉ là ước tính.',
 'Chọn một đèn 20 W, bật từ 22 giờ đến 03 giờ. Chỉ tính 3 giờ cho hôm nay, ra 0,06 kWh. Nhãn ON vẫn tính 300 phút.',
 'Đổi thời gian cảnh báo từ 240 lên 300 phút. Cảnh báo tắt vì điều kiện là lớn hơn, không bao gồm bằng.',
 'Chọn lại nhiều ngày. Giới hạn 86.400 giây chỉ áp dụng cho một thiết bị trong một ngày.'
 ],
 auth:[
 'Khi access token hết hạn, vì sao người dùng có thể tiếp tục thao tác?',
 'Access token đi cùng yêu cầu cần xác thực. Refresh token có thời gian sống riêng. Khi đủ điều kiện, axiosClient xin access token mới rồi phát lại yêu cầu ban đầu.',
 'Từ login theo dõi user, accessToken và refreshToken. Đối chiếu /users/me để thấy server lấy id từ principal.',
 'Khi nhiều request cùng hết hạn, các request dùng chung lần làm mới. Kiểm tra phiên trước khi cập nhật để tránh ghi nhầm sau logout.',
 'Giải thích trường hợp refresh token bị thu hồi. Server tìm jti trong refresh_tokens và từ chối cấp lại.'
 ],
 systems:[
 'Hai người đặt tên nhà giống nhau có vi phạm không?',
 'Tên được kiểm tra trong phạm vi chủ nhà. Phòng nằm trong hệ thống nên kiểm tra trùng trong hệ thống tương ứng. Trước khi sửa hay xóa, backend đối chiếu quyền sở hữu.',
 'Mở một nhà và lần từ systems.id sang spaces.system_id. Chuyển nhà để thấy danh sách phòng cũng phải đổi.',
 'Đổi tên phòng và giải thích cách tên mới được đồng bộ xuống gateway. Phân biệt rescue_pin của hệ thống với thông tin đăng nhập tài khoản.',
 'Thử giải thích trường hợp xóa bị chặn dù người gọi đúng là chủ nhà. Chỉ ra nhánh còn gateway hoặc thiết bị.'
 ],
 dashboard:[
 'Vì sao hai người đăng nhập lại thấy bố cục khác nhau?',
 'Cấu hình gắn với tài khoản và phạm vi hệ thống. Khi chọn ALL, frontend bỏ systemId và backend lấy cấu hình toàn cục của người dùng.',
 'Mở config và chỉ ra widgets. Đổi thứ tự hai thẻ, so sánh orderIndex với deviceId. Một trường quyết định vị trí, một trường quyết định đối tượng.',
 'Đối chiếu stats. Danh sách thiết bị và trạng thái gateway phụ thuộc phạm vi phòng, khác với cấu hình bố cục.',
 'Giải thích khi mất mạng. Client ghi cache trước lúc gửi PUT nên phải xem kết quả trên server để xác nhận lưu bền vững.'
 ],
 notifications:[
 'Một sự kiện ở gateway đi đến người dùng qua những đường nào?',
 'Dịch vụ thông báo nhận sự kiện từ cloud hoặc edge, tạo thông báo cho người nhận. Hộp thư và việc chuyển tiếp qua Telegram có trạng thái riêng.',
 'So sánh occurredAt với receivedAt ở một sự kiện gửi bù. Nếu không biết thời điểm xảy ra thì tránh gán nhầm giờ nhận.',
 'Mở hộp thư, chỉ ra unreadCount và snapshotAt. Dùng mốc này để giải thích vì sao đọc tất cả không nuốt mất tin vừa đến.',
 'Phân biệt available, linked và trạng thái gửi của từng tin. Có link ghép không đảm bảo người dùng đã nhận thông báo.'
 ],
 offline:[
 'Nếu mất Internet, phần nào của hệ thống vẫn còn chạy?',
 'Phân biệt Internet, Wi-Fi nội bộ và kết nối MQTT. Nếu các gateway vẫn cùng LAN, chúng có thể trao đổi số đo qua UDP và phục vụ cổng cứu hộ. Nếu mất cả LAN thì không thể giả định hai phòng còn liên lạc.',
 'Gateway A gửi số đo qua bus UDP cổng 5055. Gateway B kiểm tra gói, độ mới của dữ liệu và điều kiện luật trước khi điều khiển tại chỗ.',
 'Từ trình duyệt đi qua ping, status rồi command. Token của status và của từng thiết bị khác phạm vi. Quan sát reported sau lệnh.',
 'Khi nối lại, giải thích vì sao gửi lại lô sau mất ACK không nên tạo thêm nhật ký. Theo dõi boot_session_id và seq.'
 ],
 firmware:[
 'ESP32 khởi động và duy trì hoạt động khi chưa gặp cloud như thế nào?',
 'Phân biệt lần kích hoạt đầu với khởi động lại đã có cấu hình. Khi có cấu hình cục bộ, firmware có thể khởi tạo driver và chạy luật trước khi khôi phục kết nối cloud.',
 'Từ main.cpp lần qua ConfigManager và DriverRegistry. Cấu hình quyết định loại driver và chân, driver thực thi hành vi phần cứng.',
 'Tách kênh MQTT khi online, lệnh HTTP trong LAN và bus UDP liên phòng. Mỗi kênh giải quyết một bài toán khác nhau.',
 'Giải thích vì sao millis() không phải giờ tuyệt đối. Ước lượng thời điểm boot bằng giờ chuẩn trừ uptime rồi cộng offset của từng bản ghi.'
 ]
}
export function Revision({flow,list,choose}:{flow:StudyFlow;list:Lesson[];choose:(a:Lesson)=>void}){
 const [index,set]=useState(0)
 const [question,answer,...demo]=scripts[flow.id]
 const lesson=list[index]
 return <>
 <article><small>01　 /　 Trình bày trong 30 giây</small><h2>{question}</h2><p>{answer}</p>
 <div className="at-focus"><small>02　 /　 Dẫn hội đồng qua bản demo</small>
 {demo.map((s,i)=><div key={i} className="at-step"><i>{i+1}</i><p>{s}</p></div>)}</div>
 <h3>03　 /　 Tự kể lại một luồng</h3>
 <p>Ai gọi, truyền gì, backend kiểm tra gì, kết quả xuất hiện ở đâu?</p>
 <code>{lesson.route}</code>
 <details key={index}><summary>Đối chiếu câu trả lời</summary>
 {lesson.steps.map(s=><p key={s}>{s}</p>)}</details>
 <div className="at-tags"><button onClick={()=>choose(lesson)}>Xem chi tiết</button><button onClick={()=>set((index+1)%list.length)}>Câu tiếp theo · {index+1}/{list.length}</button></div>
 </article>
 <article><small>04　 /　 Bản đồ các bước cần nắm</small>
 {(['backend','frontend'] as const).map(track=><details key={track}>
 <summary>{flow.trackLabels?.[track]||track.toUpperCase()} · {flow.tracks[track].length} bước</summary>
 {flow.tracks[track].map((s,i)=><div key={i} className="at-step"><i>{i+1}</i><div><b>{s.title}</b><p>{s.summary}</p></div></div>)}
 </details>)}</article>
 </>
}
