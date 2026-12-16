import React, { useState } from 'react';
import { 
  Radio, 
  Send, 
  Server, 
  Inbox, 
  HelpCircle, 
  CheckCircle2, 
  AlertCircle, 
  FileCode, 
  ArrowRight, 
  Zap, 
  Flame, 
  Bookmark,
  Edit3
} from 'lucide-react';

interface MqttProtocolViewProps {
  personalNotes: Record<string, string>;
  onSavePersonalNote: (key: string, note: string) => void;
}

export const MqttProtocolView: React.FC<MqttProtocolViewProps> = ({
  personalNotes,
  onSavePersonalNote,
}) => {
  const [editingNoteKey, setEditingNoteKey] = useState<string | null>(null);
  const [tempNoteText, setTempNoteText] = useState<string>('');

  const noteKeyMqtt = 'personal_note_mqtt_deep';
  const currentNote = personalNotes[noteKeyMqtt] || '';

  const handleStartEdit = () => {
    setEditingNoteKey(noteKeyMqtt);
    setTempNoteText(currentNote);
  };

  const handleSave = () => {
    onSavePersonalNote(noteKeyMqtt, tempNoteText);
    setEditingNoteKey(null);
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="pb-4 border-b border-slate-200 dark:border-slate-800">
        <h2 className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
          <Radio className="w-6 h-6 text-indigo-500" />
          <span>Giao Tiếp & Giao Thức MQTT (Chi Tiết Code & Kịch Bản)</span>
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Bản chất Pub/Sub, so sánh với HTTP REST, vị trí code cài đặt, phân cấp 5 Topic, mức độ tin cậy QoS 0/1/2 và lý do chọn Broker EMQX.
        </p>
      </div>

      {/* Personal Note Pad */}
      <div className="p-4 rounded-xl bg-indigo-50/60 dark:bg-slate-800/60 border border-indigo-200/80 dark:border-slate-700">
        <div className="flex items-center justify-between text-xs font-semibold text-indigo-900 dark:text-indigo-300 mb-1.5">
          <span className="flex items-center gap-1.5">
            <Bookmark className="w-4 h-4 text-indigo-600" />
            <span>Ghi chú riêng của tôi về MQTT & Broker EMQX:</span>
          </span>
          {editingNoteKey !== noteKeyMqtt && (
            <button
              onClick={handleStartEdit}
              className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 font-medium"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>{currentNote ? 'Sửa ghi chú' : '+ Thêm ghi chú của tôi'}</span>
            </button>
          )}
        </div>

        {editingNoteKey === noteKeyMqtt ? (
          <div className="space-y-2 mt-2">
            <textarea
              value={tempNoteText}
              onChange={(e) => setTempNoteText(e.target.value)}
              rows={3}
              className="w-full text-xs p-2.5 rounded-lg border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none"
              placeholder="Gõ mẹo nhớ về QoS: QoS 0 là phát tờ rơi, QoS 1 là thư bảo đảm ký nhận, tại sao không để 1 hết..."
            />
            <div className="flex items-center gap-2 justify-end">
              <button
                onClick={() => setEditingNoteKey(null)}
                className="px-2.5 py-1 text-xs rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300"
              >
                Hủy
              </button>
              <button
                onClick={handleSave}
                className="px-3 py-1 text-xs rounded bg-indigo-600 text-white font-medium"
              >
                Lưu vào máy
              </button>
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-600 dark:text-slate-300 italic">
            {currentNote || 'Chưa có ghi chú. Bấm (+ Thêm ghi chú) để tự lưu lại kịch bản trả lời của bạn!'}
          </p>
        )}
      </div>

      {/* 1. SO SÁNH HTTP REST VS MQTT */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
        <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
          <span>1. MQTT Khác Gì Dự Án Web Bình Thường (HTTP REST)?</span>
        </h3>

        <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg text-xs">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-b border-slate-200 dark:border-slate-700 font-bold">
                <th className="py-2.5 px-3">Đặc Tính Kỹ Thuật</th>
                <th className="py-2.5 px-3 text-rose-600 dark:text-rose-400">HTTP REST (Web thông thường)</th>
                <th className="py-2.5 px-3 text-emerald-600 dark:text-emerald-400">MQTT (Dự án UPJ Grad IoT)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              <tr>
                <td className="py-2.5 px-3 font-semibold">Mô hình hoạt động</td>
                <td className="py-2.5 px-3"><strong>Request / Response:</strong> Client chủ động hỏi, Server bị động trả lời.</td>
                <td className="py-2.5 px-3"><strong>Publish / Subscribe:</strong> Bên phát bắn tin vào Bưu điện, Bên nhận nhận tin tức thì.</td>
              </tr>
              <tr>
                <td className="py-2.5 px-3 font-semibold">Kích thước Header gói tin</td>
                <td className="py-2.5 px-3">Rất nặng (thường <strong>&gt; 500 đến 1000 Bytes</strong> cho cookies, user-agent).</td>
                <td className="py-2.5 px-3 font-mono font-bold text-emerald-600">Siêu nhẹ (chỉ từ 2 Bytes)!</td>
              </tr>
              <tr>
                <td className="py-2.5 px-3 font-semibold">Giao tiếp 2 chiều (Push)</td>
                <td className="py-2.5 px-3">Server KHÔNG THỂ chủ động gọi xuống ESP32 nếu ESP32 không hỏi trước (phải dùng polling tốn pin).</td>
                <td className="py-2.5 px-3">Server chủ động đẩy lệnh xuống ESP32 ngay lập tức với độ trễ dưới vài chục mili-giây.</td>
              </tr>
              <tr>
                <td className="py-2.5 px-3 font-semibold">Khả năng hoạt động mạng yếu</td>
                <td className="py-2.5 px-3">Dễ bị timeout, kết nối lại tốn 3 bước bắt tay TCP/TLS nặng nề.</td>
                <td className="py-2.5 px-3">Duy trì 1 kết nối TCP Keep-Alive duy nhất, tự động kết nối lại khi có mạng.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* 2. BA THÀNH PHẦN & VỊ TRÍ CODE TRONG DỰ ÁN */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
        <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
          <span>2. Publisher, Broker, Subscriber — Cài Trong Code Ở Đâu?</span>
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          {/* Cột 1: Broker */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 space-y-2">
            <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
              <Server className="w-4 h-4 text-purple-600" />
              <span>BROKER (Bưu Điện Trung Tâm)</span>
            </div>
            <p className="text-slate-600 dark:text-slate-300">
              Là trạm trung chuyển gói tin, không sinh dữ liệu và không xử lý nghiệp vụ, chỉ định tuyến theo Topic.
            </p>
            <div className="p-2 rounded bg-white dark:bg-slate-900 font-mono text-[11px] text-purple-600 dark:text-purple-400 border border-slate-200 dark:border-slate-700">
              EMQX v5 (Docker port 1883 TCP, 8883 MQTTS, Dashboard 18083)
            </div>
          </div>

          {/* Cột 2: Backend */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 space-y-2">
            <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
              <Send className="w-4 h-4 text-blue-600" />
              <span>BACKEND SPRING BOOT 3</span>
            </div>
            <p className="text-slate-600 dark:text-slate-300">
              Vừa là <strong>Subscriber</strong> (nghe số đo cảm biến, bắt LWT mất điện) vừa là <strong>Publisher</strong> (bắn lệnh bật đèn, đẩy cấu hình).
            </p>
            <div className="p-2 rounded bg-white dark:bg-slate-900 font-mono text-[10px] text-blue-600 dark:text-blue-400 border border-slate-200 dark:border-slate-700 space-y-1">
              <div>• Subscriber: <code>PahoMqttSubscriber.java</code></div>
              <div>• Listener: <code>MqttInboundEventListener.java</code></div>
              <div>• Publisher: <code>PahoMqttPublisher.java</code></div>
            </div>
          </div>

          {/* Cột 3: Firmware */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 space-y-2">
            <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
              <Inbox className="w-4 h-4 text-emerald-600" />
              <span>FIRMWARE ESP32 C++</span>
            </div>
            <p className="text-slate-600 dark:text-slate-300">
              Vừa là <strong>Subscriber</strong> (lắng nghe lệnh bật tắt) vừa là <strong>Publisher</strong> (bắn số đo nhiệt độ và gói tin BIRTH/LWT).
            </p>
            <div className="p-2 rounded bg-white dark:bg-slate-900 font-mono text-[10px] text-emerald-600 dark:text-emerald-400 border border-slate-200 dark:border-slate-700 space-y-1">
              <div>• Thư viện: <code>PubSubClient ^2.8</code></div>
              <div>• File chính: <code>firmware/src/mqtt/mqtt_handler.cpp</code></div>
              <div>• Hàm nghe: <code>mqtt_client.subscribe(topic, 1)</code></div>
            </div>
          </div>
        </div>
      </div>

      {/* 3. Ý NGHĨA QOS 0, 1, 2 — TẠI SAO KHÔNG ĐỂ 1 HẾT HOẶC 0 HẾT? */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
        <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
          <span>3. Mức Độ Đảm Bảo Gói Tin (QoS 0, 1, 2) & Triết Lý Thiết Kế</span>
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          {/* QoS 0 */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/20 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-900 dark:text-white">QoS 0 — "Bắn xong là quên"</span>
              <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 font-mono text-[10px]">At most once</span>
            </div>
            <p className="text-slate-600 dark:text-slate-400 italic">
              "Như phát tờ rơi ngoài ngã tư: đưa trúng tay người đi đường thì xem, rơi xuống đất thì thôi, không quay lại tìm."
            </p>
            <div className="pt-1 text-slate-700 dark:text-slate-300">
              <strong>Dùng cho:</strong> <code>telemetry</code> (Cảm biến nhiệt độ, độ ẩm mỗi 5s).
              <p className="text-slate-500 text-[11px] mt-0.5">Mất 1 gói thì 5 giây sau có gói mới, không ảnh hưởng gì đến hệ thống.</p>
            </div>
          </div>

          {/* QoS 1 */}
          <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/30 dark:bg-blue-950/20 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-blue-900 dark:text-blue-300">QoS 1 — "Ít nhất một lần"</span>
              <span className="px-1.5 py-0.5 rounded bg-blue-200 dark:bg-blue-900 font-mono text-[10px]">At least once</span>
            </div>
            <p className="text-blue-800 dark:text-blue-300 italic">
              "Như gửi thư bảo đảm: Người nhận phải ký vào biên nhận (PUBACK) trả lại. Nếu chưa thấy biên nhận, bên gửi sẽ gửi lại đến khi nào nhận được thì thôi."
            </p>
            <div className="pt-1 text-slate-700 dark:text-slate-300">
              <strong>Dùng cho:</strong> <code>command</code> (bật đèn), <code>config</code> (cấu hình), <code>status</code> (LWT).
              <p className="text-slate-500 text-[11px] mt-0.5">Phải chắc chắn lệnh tới nơi. Có thể bị trùng gói tin (duplication) nhưng thiết bị xử lý bất biến (Idempotent).</p>
            </div>
          </div>

          {/* QoS 2 */}
          <div className="p-4 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/30 dark:bg-rose-950/20 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-rose-900 dark:text-rose-300">QoS 2 — "Đúng một lần duy nhất"</span>
              <span className="px-1.5 py-0.5 rounded bg-rose-200 dark:bg-rose-900 font-mono text-[10px]">Exactly once</span>
            </div>
            <p className="text-rose-800 dark:text-rose-300 italic">
              "Như thủ tục công chứng mua nhà 4 bước: PUBLISH ➔ PUBREC ➔ PUBREL ➔ PUBCOMP. Không bao giờ mất và không bao giờ bị trùng."
            </p>
            <div className="pt-1 text-slate-700 dark:text-slate-300">
              <strong>Dùng khi nào:</strong> Giao dịch ngân hàng, trừ tiền ví điện tử.
              <p className="text-rose-600 dark:text-rose-400 text-[11px] mt-0.5 font-semibold">KHÔNG DÙNG trong đồ án này vì chi phí bắt tay 4 bước làm nghẽn vi điều khiển ESP32!</p>
            </div>
          </div>
        </div>

        {/* CÂU HỎI ĂN ĐIỂM: TẠI SAO KHÔNG ĐỂ 1 HẾT HOẶC 0 HẾT? */}
        <div className="p-4 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-xs space-y-2">
          <div className="font-bold text-amber-900 dark:text-amber-300 flex items-center gap-2">
            <HelpCircle className="w-4 h-4 text-amber-600" />
            <span>HỘI ĐỒNG HỎI XOÁY: "Tại sao các em không cấu hình QoS 1 cho tất cả các gói tin cho chắc ăn?"</span>
          </div>
          <div className="text-amber-950 dark:text-amber-200/90 leading-relaxed space-y-1">
            <p><strong>Trả lời chuẩn kỹ sư hệ thống:</strong></p>
            <p>
              *"Dạ thưa thầy cô, đây là <strong>sự cân nhắc kiến trúc (Architectural Trade-off)</strong> có chủ đích của nhóm em:*
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <strong>Nếu để QoS 0 hết:</strong> Khi mạng Wi-Fi bị chập chờn, người dùng bấm "Bật đèn" trên Web thì gói tin lệnh bị rơi mất. Kết quả là trên Web báo đã bấm nhưng bóng đèn ngoài đời không sáng!
              </li>
              <li>
                <strong>Nếu để QoS 1 hết:</strong> Cảm biến nhiệt độ gửi số đo định kỳ 5 giây/lần. Nếu nhà có 10 cảm biến, mỗi phút sinh ra hàng trăm bản tin. Nếu bắt Broker phải phản hồi gói tin biên nhận <code>PUBACK</code> cho từng số đo, Broker sẽ bị nghẽn mạng do bão hòa gói tin ACK vô nghĩa, làm chip ESP32 tốn pin và chậm xử lý.
              </li>
              <li>
                $\rightarrow$ <strong>Giải pháp tối ưu:</strong> Tách bạch rõ: Lệnh điều khiển và di chúc dùng <strong>QoS 1</strong> để không bao giờ mất; số đo cảm biến dùng <strong>QoS 0</strong> để tối ưu băng thông và giảm tải phần cứng!"*
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* 4. TẠI SAO NHÓM LẠI CHỌN EMQX THAY VÌ MOSQUITTO? */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
        <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
          <span>4. Tại Sao Chọn Broker EMQX v5 Thay Vì Mosquitto?</span>
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 space-y-2">
            <span className="font-bold text-slate-700 dark:text-slate-300">Mosquitto (Broker truyền thống)</span>
            <ul className="text-slate-600 dark:text-slate-400 space-y-1 list-disc list-inside">
              <li>Viết bằng ngôn ngữ C, chạy <strong>đơn luồng (single-threaded)</strong>.</li>
              <li>Phù hợp cho đồ án nhỏ vài ba thiết bị trong phòng lab.</li>
              <li>Khi có hàng trăm kết nối đồng thời hoặc tải nặng, CPU dễ đạt 100% và không có sẵn giao diện Web quản trị.</li>
            </ul>
          </div>

          <div className="p-4 rounded-xl border border-indigo-200 dark:border-indigo-900/50 bg-indigo-50/30 dark:bg-indigo-950/20 space-y-2">
            <span className="font-bold text-indigo-900 dark:text-indigo-300">EMQX v5 (Lựa chọn của dự án UPJ)</span>
            <ul className="text-slate-700 dark:text-slate-300 space-y-1 list-disc list-inside">
              <li>Viết bằng ngôn ngữ <strong>Erlang/OTP</strong> — nền tảng viễn thông của hãng Ericsson chuyên xử lý hàng triệu cuộc gọi đồng thời.</li>
              <li>Khả năng mở rộng (Scale): Chịu tải đến <strong>100 triệu kết nối MQTT</strong> trên 1 cụm cluster.</li>
              <li><strong>Tích hợp sẵn Web Dashboard</strong> (cổng 18083) xem biểu đồ traffic, trạng thái Client sống/chết trực quan.</li>
              <li>Có sẵn <strong>Rule Engine nội bộ</strong> và Webhook để đẩy sự kiện sang Backend siêu tốc.</li>
            </ul>
          </div>
        </div>
      </div>

      {/* 5. NĂM TOPIC CHÍNH & VÍ DỤ PAYLOAD JSON */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
        <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
          <span>5. Bảng 5 Topic & Ví Dụ Gói Tin JSON Chuẩn (docs/mqtt-topic.md)</span>
        </h3>

        <div className="space-y-4 text-xs font-mono">
          {/* Topic 1 */}
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-blue-600 dark:text-blue-400">1. v1/controllers/{'{mac}'}/command</span>
              <span className="text-[10px] px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-300">
                Backend ➔ ESP32 | QoS 1
              </span>
            </div>
            <p className="text-slate-600 dark:text-slate-400 font-sans text-xs">
              Ý nghĩa: Backend gửi lệnh yêu cầu bật/tắt rơ-le trên chân GPIO cụ thể.
            </p>
            <pre className="p-2.5 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 overflow-x-auto">
{`{
  "device_id": "e4eaaaf2-d142-11e1-b3e4-080027620cdd",
  "command": {
    "pin": 18,
    "state": "HIGH"
  },
  "timestamp": 1731057600000
}`}
            </pre>
          </div>

          {/* Topic 2 */}
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-emerald-600 dark:text-emerald-400">2. v1/controllers/{'{mac}'}/telemetry</span>
              <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900 text-emerald-800 dark:text-emerald-300">
                ESP32 ➔ Backend | QoS 0
              </span>
            </div>
            <p className="text-slate-600 dark:text-slate-400 font-sans text-xs">
              Ý nghĩa: ESP32 báo cáo số đo cảm biến (nhiệt độ, độ ẩm) và phản hồi trạng thái thực tế của rơ-le (reported state).
            </p>
            <pre className="p-2.5 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 overflow-x-auto">
{`{
  "device_id": "a1baaaf2-d142-11e1-b3e4-080027620caa",
  "telemetry": {
    "temperature": 29.5,
    "humidity": 65.0
  },
  "timestamp": 1731057605000
}`}
            </pre>
          </div>

          {/* Topic 3 */}
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-rose-600 dark:text-rose-400">3. v1/controllers/{'{mac}'}/status</span>
              <span className="text-[10px] px-2 py-0.5 rounded bg-rose-100 dark:bg-rose-900 text-rose-800 dark:text-rose-300">
                ESP32 ➔ Backend | QoS 1 | Retain True (LWT)
              </span>
            </div>
            <p className="text-slate-600 dark:text-slate-400 font-sans text-xs">
              Ý nghĩa: Bắn gói tin BIRTH khi vừa cắm điện dậy, và Broker tự bắn gói tin LWT (Di chúc) khi ESP32 mất điện đột ngột.
            </p>
            <pre className="p-2.5 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 overflow-x-auto">
{`// Gói tin Di chúc (LWT): Broker tự bắn khi cúp điện:
{
  "status": "OFFLINE",
  "mac": "382b7801a23c",
  "reason": "CONNECTION_LOST"
}`}
            </pre>
          </div>

          {/* Topic 4: Config */}
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-amber-600 dark:text-amber-400">4. v1/controllers/{'{mac}'}/config</span>
              <span className="text-[10px] px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-900 text-amber-800 dark:text-amber-300">
                Backend ➔ ESP32 | QoS 1 | Retain False
              </span>
            </div>
            <p className="text-slate-600 dark:text-slate-400 font-sans text-xs">
              Ý nghĩa: Backend đẩy toàn bộ cấu hình chân cắm (GPIO) và các Luật tự động (Edge Rules) xuống nạp vào Flash LittleFS của ESP32.
            </p>
            <pre className="p-2.5 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 overflow-x-auto">
{`{
  "configVersion": 3,
  "rulesVersion": 2,
  "devices": [
    {
      "id": "e4eaaaf2-d142-11e1-b3e4-080027620cdd",
      "name": "Đèn phòng khách",
      "driver": "RELAY_DIGITAL",
      "gpio": { "pin": 18, "mode": "OUTPUT" }
    }
  ],
  "rules": [
    {
      "id": "c1caaaf2-d142-11e1-b3e4-080027620caa",
      "condition": { "sensor_id": "...", "op": ">", "value": 30.0 },
      "action": { "target_device_id": "...", "command": "ON" }
    }
  ]
}`}
            </pre>
          </div>

          {/* Topic 5: OTA */}
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-purple-600 dark:text-purple-400">5. v1/controllers/{'{mac}'}/ota</span>
              <span className="text-[10px] px-2 py-0.5 rounded bg-purple-100 dark:bg-purple-900 text-purple-800 dark:text-purple-300">
                Backend ➔ ESP32 | QoS 1 | Retain False
              </span>
            </div>
            <p className="text-slate-600 dark:text-slate-400 font-sans text-xs">
              Ý nghĩa: Backend bắn link tải firmware (.bin) và mã băm SHA-256 để ESP32 tự động tải về nâng cấp từ xa qua Wi-Fi.
            </p>
            <pre className="p-2.5 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 overflow-x-auto">
{`{
  "ota_id": "8f8b89e2-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "target_version": "V1.2.0",
  "firmware_url": "https://storage.iot-platform.local/firmwares/esp32_v1.2.0.bin",
  "checksum_sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "file_size_bytes": 1048576
}`}
            </pre>
          </div>

          {/* Topic 6 (Bonus): Sync Bulk */}
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-cyan-600 dark:text-cyan-400">6. v1/controllers/{'{mac}'}/sync (Kênh Cứu Hộ Ngoại Tuyến)</span>
              <span className="text-[10px] px-2 py-0.5 rounded bg-cyan-100 dark:bg-cyan-900 text-cyan-800 dark:text-cyan-300">
                ESP32 ➔ Backend | QoS 1 | Retain False
              </span>
            </div>
            <p className="text-slate-600 dark:text-slate-400 font-sans text-xs">
              Ý nghĩa: Sau khi mất mạng 2 tiếng và có mạng trở lại, ESP32 đọc file <code>offline_queue.jsonl</code> đẩy bù hàng loạt bản ghi sự kiện lên Backend.
            </p>
            <pre className="p-2.5 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 overflow-x-auto">
{`{
  "batch_id": "sync-batch-001",
  "records_count": 12,
  "records": [
    {
      "device_id": "e4eaaaf2-d142-11e1-b3e4-080027620cdd",
      "action": "POWER_OFF",
      "recorded_at": 1731051200000
    }
  ]
}`}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
