import React, { useState } from 'react';
import { 
  GitCompare, 
  Cpu, 
  Server, 
  Wifi, 
  WifiOff, 
  CheckCircle2, 
  AlertTriangle, 
  HelpCircle, 
  FileCode, 
  Layers, 
  ArrowRight, 
  Save, 
  Activity, 
  Zap, 
  Globe 
} from 'lucide-react';
import { RichNoteEditor } from './RichNoteEditor';

interface DeviceShadowViewProps {
  personalNotes: Record<string, string>;
  onSavePersonalNote: (key: string, note: string) => void;
}

export const DeviceShadowView: React.FC<DeviceShadowViewProps> = ({
  personalNotes,
  onSavePersonalNote,
}) => {
  const noteKey = 'view_note_device_shadow';
  const [note, setNote] = useState(personalNotes[noteKey] || '');
  const [isSaved, setIsSaved] = useState(false);

  const handleSave = () => {
    onSavePersonalNote(noteKey, note);
    setIsSaved(true);
    setTimeout(() => setIsSaved(false), 2000);
  };

  return (
    <div className="space-y-8 animate-in fade-in duration-300 pb-16">
      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-sky-600 via-indigo-600 to-blue-700 p-8 text-white shadow-xl">
        <div className="relative z-10">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/20 backdrop-blur-md text-xs font-semibold mb-4 border border-white/20">
            <GitCompare className="w-4 h-4 text-sky-200" />
            <span>MẪU THIẾT KẾ KIẾN TRÚC SỐNG CÒN (ARCHITECTURAL PATTERN)</span>
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">
            Mô Hình Device Shadow (Desired vs Reported)
          </h1>
          <p className="mt-3 text-base text-sky-100 max-w-3xl leading-relaxed">
            Giải pháp kiến trúc giải quyết triệt để sự bất đồng bộ giữa Cloud và Phần cứng ngoài đời thực: 
            Làm sao để hệ thống luôn trung thực, không bao giờ "nói dối người dùng" dù mạng bị trễ, chập chờn hay mất kết nối hoàn toàn.
          </p>
        </div>
        <div className="absolute -right-8 -bottom-8 w-64 h-64 rounded-full bg-white/10 blur-2xl pointer-events-none" />
      </div>

      {/* 1. VÍ VON ĐỜI THƯỜNG */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
            <Zap className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              1. Ví Von Đời Thường (Hiểu Trong 30 Giây)
            </h2>
            <p className="text-xs text-slate-500">Tin nhắn nhờ bạn cùng phòng bật bình nóng lạnh</p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
          <div className="p-4 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/60">
            <div className="flex items-center gap-2 text-blue-700 dark:text-blue-300 font-bold text-sm mb-1">
              <span className="w-6 h-6 rounded-full bg-blue-200 dark:bg-blue-800 flex items-center justify-center text-xs">1</span>
              <span>Ý Muốn (desired)</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Bạn đang ở trường nhắn tin về: <span className="font-semibold text-blue-600 dark:text-blue-400">"Bật bình nóng lạnh lên nhé"</span>. Đây là mong muốn của người dùng trên Web/App: <code className="bg-white dark:bg-slate-800 px-1 rounded">desired: "ON"</code>.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60">
            <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300 font-bold text-sm mb-1">
              <span className="w-6 h-6 rounded-full bg-amber-200 dark:bg-amber-800 flex items-center justify-center text-xs">2</span>
              <span>Thực Tế (reported)</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Bạn cùng phòng <span className="font-semibold text-amber-600 dark:text-amber-400">chưa về tới nhà</span>, công tắc bình thực tế vẫn đang tắt: <code className="bg-white dark:bg-slate-800 px-1 rounded">reported: "OFF"</code>. Hai trạng thái đang lệch nhau (Delta).
            </p>
          </div>

          <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60">
            <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-bold text-sm mb-1">
              <span className="w-6 h-6 rounded-full bg-emerald-200 dark:bg-emerald-800 flex items-center justify-center text-xs">3</span>
              <span>Đồng Nhất (Converged)</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Bạn về đến nhà, gạt công tắc "Tạch" và nhắn lại: <span className="font-semibold text-emerald-600 dark:text-emerald-400">"Đã bật rồi!"</span>. Lúc này <code className="bg-white dark:bg-slate-800 px-1 rounded">reported</code> chuyển thành <code className="bg-white dark:bg-slate-800 px-1 rounded">"ON"</code>. Hệ thống cân bằng.
            </p>
          </div>
        </div>
      </section>

      {/* 2. BẢN CHẤT KỸ THUẬT: WEB VS IOT */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400">
            <Globe className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              2. Bản Chất Kỹ Thuật: Web Thuần Túy Khác IoT Như Thế Nào?
            </h2>
            <p className="text-xs text-slate-500">Vì sao không thể lưu một cột status = 'ON' như web thông thường?</p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-slate-700 dark:text-slate-300">
                <th className="p-3 font-semibold">Đặc tính</th>
                <th className="p-3 font-semibold text-rose-600 dark:text-rose-400">Web Thuần Túy (Đổi profile, comment...)</th>
                <th className="p-3 font-semibold text-emerald-600 dark:text-emerald-400">Hệ Thống IoT (Bật đèn, bơm nước, điều hòa)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-600 dark:text-slate-300">
              <tr>
                <td className="p-3 font-semibold">Khoảng cách & Phương tiện</td>
                <td className="p-3">Client kết nối trực tiếp đến Server qua cáp mạng/HTTP tốc độ cao.</td>
                <td className="p-3">Server trên Cloud, thiết bị ở xa qua Wi-Fi, 4G, vật cản, xuyên tường, điện áp không ổn định.</td>
              </tr>
              <tr>
                <td className="p-3 font-semibold">Độ trễ thực thi (Latency)</td>
                <td className="p-3">Gần như tức thời (10ms - 50ms). Server cập nhật DB là coi như xong ngay.</td>
                <td className="p-3">Bất đồng bộ hoàn toàn (vài trăm ms đến vài giây, thậm chí hàng giờ nếu đứt mạng).</td>
              </tr>
              <tr>
                <td className="p-3 font-semibold">Hậu quả nếu lưu thẳng "status = ON"</td>
                <td className="p-3">Không có vấn đề, dữ liệu luôn nhất quán.</td>
                <td className="p-3 font-medium text-rose-500">
                  <span className="font-bold underline">Hệ thống "nói dối người dùng":</span> Web báo đèn BẬT xanh lè, nhưng thực tế ngoài đời rơ-le chưa hề nhảy vì mất mạng!
                </td>
              </tr>
              <tr>
                <td className="p-3 font-semibold">Mô hình tính nhất quán</td>
                <td className="p-3">Strong Consistency (Nhất quán mạnh tức thì).</td>
                <td className="p-3 font-medium text-emerald-600 dark:text-emerald-400">
                  Eventual Consistency (Nhất quán cuối cùng) qua mô hình <strong>Device Shadow</strong>.
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Công thức Delta */}
        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 flex flex-col md:flex-row items-center justify-between gap-4">
          <div>
            <div className="text-xs font-bold text-slate-500 uppercase tracking-wider">Khái Niệm Delta (Chênh Lệch Trạng Thái)</div>
            <div className="text-sm text-slate-700 dark:text-slate-300 mt-1">
              Hệ thống IoT hoạt động trên nguyên lý liên tục triệt tiêu <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">Delta</span>:
            </div>
          </div>
          <div className="px-6 py-3 rounded-xl bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 text-center font-mono text-sm font-bold text-indigo-600 dark:text-indigo-400 shadow-sm">
            Delta = desired - reported
          </div>
        </div>
      </section>

      {/* 3. CẤU TRÚC JSONB TRONG POSTGRESQL & TÍNH ĐA HÌNH */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-purple-500/10 text-purple-600 dark:text-purple-400">
            <Layers className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              3. Cấu Trúc JSONB Trong PostgreSQL & Tính Đa Hình (Polymorphism)
            </h2>
            <p className="text-xs text-slate-500">Device Shadow không phải server riêng, nó nằm ngay trong cột state của bảng devices</p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-3">
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Trong cơ sở dữ liệu PostgreSQL của dự án, bảng <code className="text-blue-600 font-bold">devices</code> có cột <code className="text-purple-600 font-bold">state JSONB</code>. Cấu trúc lưu trữ chuẩn như sau:
            </p>
            <div className="p-4 rounded-xl bg-slate-950 text-slate-200 font-mono text-xs overflow-x-auto shadow-inner leading-relaxed">
              <pre>{`{
  "desired": {
    "state": "ON",
    "brightness": 80
  },
  "reported": {
    "state": "OFF",
    "brightness": 0
  },
  "last_desired_at": "2026-11-08T10:15:30Z",
  "last_reported_at": "2026-11-08T09:00:00Z"
}`}</pre>
            </div>
          </div>

          <div className="space-y-3">
            <div className="text-xs font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider">
              Tại sao dùng JSONB mà không dùng cột quan hệ cứng?
            </div>
            <div className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
                <span className="font-bold text-slate-800 dark:text-slate-200">1. Tính Đa Hình Phần Cứng (Hardware Polymorphism):</span>
                <p className="mt-1">Thiết bị không chỉ có ON/OFF. Có đèn Dimmer (<code className="text-amber-500">brightness: 0-100</code>), Máy lạnh (<code className="text-sky-500">temp: 24, mode: COOL</code>), Rèm cửa (<code className="text-emerald-500">position: 45%</code>). JSONB chứa được tất cả mà không cần sửa bảng DB.</p>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
                <span className="font-bold text-slate-800 dark:text-slate-200">2. Hợp Nhất Một Phần (Partial State Merge):</span>
                <p className="mt-1">Khi người dùng chỉ muốn chỉnh độ sáng mà không muốn tắt đèn, Backend dùng <code className="text-indigo-500">currentDesired.putAll(command)</code> để cập nhật từng thuộc tính mà không làm mất các thuộc tính còn lại.</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 4. LUỒNG CHẠY THỰC TẾ: ONLINE VS OFFLINE */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              4. Hai Kịch Bản Vận Hành Thực Tế Trong Đồ Án
            </h2>
            <p className="text-xs text-slate-500">So sánh chi tiết hành vi hệ thống lúc bình thường và lúc gặp sự cố</p>
          </div>
        </div>

        {/* Kịch bản A: Bình thường */}
        <div className="p-5 rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/30 dark:bg-emerald-950/20 space-y-3">
          <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-bold text-sm">
            <Wifi className="w-4 h-4" />
            <span>Kịch Bản 1: Bình Thường (ESP32 Online & Mạng Tốt)</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-xs">
            <div className="p-3 rounded-lg bg-white dark:bg-slate-800 border border-emerald-100 dark:border-emerald-800">
              <span className="font-bold text-emerald-600 block mb-1">Bước 1: Web Gọi API</span>
              <span>User bấm bật đèn trên React UI → gọi <code className="text-[11px] bg-slate-100 dark:bg-slate-700 px-1">POST /api/v1/devices/{'{id}'}/commands</code></span>
            </div>
            <div className="p-3 rounded-lg bg-white dark:bg-slate-800 border border-emerald-100 dark:border-emerald-800">
              <span className="font-bold text-emerald-600 block mb-1">Bước 2: Backend Ghi desired</span>
              <span>Spring Boot lưu <code className="text-[11px]">state.desired = &#123;"state": "ON"&#125;</code> vào DB PostgreSQL</span>
            </div>
            <div className="p-3 rounded-lg bg-white dark:bg-slate-800 border border-emerald-100 dark:border-emerald-800">
              <span className="font-bold text-emerald-600 block mb-1">Bước 3: Bắn MQTT QoS 1</span>
              <span>Backend gửi lệnh tới topic <code className="text-[11px]">v1/controllers/{'{mac}'}/command</code></span>
            </div>
            <div className="p-3 rounded-lg bg-white dark:bg-slate-800 border border-emerald-100 dark:border-emerald-800">
              <span className="font-bold text-emerald-600 block mb-1">Bước 4: Kích Relay Thực Tế</span>
              <span>ESP32 nhận lệnh, kích chân GPIO đóng relay. Relay nhảy thành công mới publish <code className="text-[11px]">reported = ON</code></span>
            </div>
            <div className="p-3 rounded-lg bg-white dark:bg-slate-800 border border-emerald-100 dark:border-emerald-800">
              <span className="font-bold text-emerald-600 block mb-1">Bước 5: WebSocket Báo Web</span>
              <span>Backend lưu DB và bắn WebSocket <code className="text-[11px]">DEVICE_STATE_CHANGED</code> → Web chuyển nút sang màu XANH</span>
            </div>
          </div>
        </div>

        {/* Kịch bản B: ESP32 Mất nguồn / Mất mạng */}
        <div className="p-5 rounded-xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/30 dark:bg-rose-950/20 space-y-3">
          <div className="flex items-center gap-2 text-rose-700 dark:text-rose-300 font-bold text-sm">
            <WifiOff className="w-4 h-4" />
            <span>Kịch Bản 2: Sự Cố Mất Mạng / Rút Nguồn ESP32 (Điểm Ăn Tiền!)</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
            <div className="p-3 rounded-lg bg-white dark:bg-slate-800 border border-rose-100 dark:border-rose-800">
              <span className="font-bold text-rose-600 block mb-1">1. Ghi Nhận Lệnh Desired</span>
              <span>User vẫn bấm bật được trên Web. Backend vẫn cập nhật <code className="text-[11px]">desired = ON</code> vào DB an toàn.</span>
            </div>
            <div className="p-3 rounded-lg bg-white dark:bg-slate-800 border border-rose-100 dark:border-rose-800">
              <span className="font-bold text-rose-600 block mb-1">2. OFFLINE_PENDING</span>
              <span>Backend kiểm tra thấy Controller offline → đặt cờ <code className="text-[11px] text-amber-600">DELIVERY_OFFLINE_PENDING</code>, không ném lỗi 500!</span>
            </div>
            <div className="p-3 rounded-lg bg-white dark:bg-slate-800 border border-rose-100 dark:border-rose-800">
              <span className="font-bold text-rose-600 block mb-1">3. Giao Diện Trung Thực</span>
              <span>Vì <code className="text-[11px]">desired: ON != reported: OFF</code>, Web hiển thị <strong>Icon xoay vàng "Đang chờ thiết bị..."</strong>, không dối trá là đã bật.</span>
            </div>
            <div className="p-3 rounded-lg bg-white dark:bg-slate-800 border border-rose-100 dark:border-rose-800">
              <span className="font-bold text-rose-600 block mb-1">4. Tự Phục Hồi (Auto-heal)</span>
              <span>Khi ESP32 có mạng lại, nó kéo config/command về thực thi, sau đó báo reported lên. Lúc này icon mới chuyển xanh.</span>
            </div>
          </div>
        </div>
      </section>

      {/* 5. BẰNG CHỨNG THÉP TRONG CODE */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
            <FileCode className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              5. Bằng Chứng Thép Trong Mã Nguồn Dự Án
            </h2>
            <p className="text-xs text-slate-500">Vị trí chính xác trong source code để trình bày trước Hội đồng</p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl bg-slate-950 text-slate-200 font-mono text-xs space-y-2 border border-slate-800">
            <div className="flex items-center justify-between text-indigo-400 border-b border-slate-800 pb-2">
              <span className="font-bold">Backend: DeviceServiceImpl.java</span>
              <span className="text-[11px] text-slate-400">L354-L392</span>
            </div>
            <pre className="overflow-x-auto text-[11px] text-slate-300 leading-relaxed">{`// 1. Ghi đè vào desired, giữ nguyên các trường khác
currentDesired.putAll(request.getCommand());
state.put(STATE_DESIRED, currentDesired);
state.put(FIELD_LAST_DESIRED_AT, Instant.now().toString());
device.setState(state);
deviceRepository.save(device); // Lưu vào PostgreSQL

// 2. Nếu Controller Offline -> Đưa vào hàng đợi chờ sync
if (!controller.isOnline()) {
    delivery = DELIVERY_OFFLINE_PENDING;
    log.warn("Controller {} is offline, command queued in desired shadow", 
             controller.getMacAddress());
}`}</pre>
          </div>

          <div className="p-4 rounded-xl bg-slate-950 text-slate-200 font-mono text-xs space-y-2 border border-slate-800">
            <div className="flex items-center justify-between text-amber-400 border-b border-slate-800 pb-2">
              <span className="font-bold">Firmware: mqtt_handler.cpp</span>
              <span className="text-[11px] text-slate-400">L205-L215</span>
            </div>
            <pre className="overflow-x-auto text-[11px] text-slate-300 leading-relaxed">{`// 1. Kích hoạt chân GPIO vật lý của Rơ-le trước
bool ok = driver_registry.execute_command(device_id, command);

if (ok) {
    // 2. Phần cứng nhảy thành công mới gửi Reported lên Cloud
    BaseDriver* driver = driver_registry.get_driver_by_id(device_id);
    if (driver && driver->is_actuator()) {
        JsonDocument reported_doc;
        JsonObject reported = reported_doc.to<JsonObject>();
        driver->serialize_state(reported);
        publish_reported_state(device_id, reported);
    }
}`}</pre>
          </div>
        </div>
      </section>

      {/* 6. VIVA GRILL & MẸO PHẢN BIỆN */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
            <HelpCircle className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              6. Cheat Note Phản Biện Trước Hội Đồng (Grill Q&A)
            </h2>
            <p className="text-xs text-slate-500">Các câu hỏi bẫy thầy cô hay hỏi và cách trả lời đạt điểm tối đa</p>
          </div>
        </div>

        <div className="space-y-3">
          <div className="p-4 rounded-xl bg-rose-50/40 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/50 space-y-2">
            <div className="text-xs font-bold text-rose-800 dark:text-rose-300">
              ❓ Câu hỏi 1: "Device Shadow này là trò tự viết hay mua dịch vụ của AWS/Azure? Bản chất nó nằm ở đâu?"
            </div>
            <div className="text-xs text-slate-700 dark:text-slate-300 pl-4 border-l-2 border-rose-400 leading-relaxed">
              <strong>Trả lời:</strong> Dạ thưa thầy/cô, Device Shadow là một <em>Mẫu thiết kế kiến trúc chuẩn công nghiệp (Architectural Design Pattern)</em> được AWS và Azure áp dụng. Trong đồ án này, nhóm em <strong>tự tay hiện thực hóa (implement)</strong> toàn bộ kiến trúc đó bằng cách kết hợp: cột <code className="bg-white dark:bg-slate-800 px-1 rounded font-mono">state JSONB</code> trong PostgreSQL, điều phối lệnh bằng Spring Boot, truyền thông qua MQTT QoS 1 và xác nhận vật lý từ ESP32 ạ!
            </div>
          </div>

          <div className="p-4 rounded-xl bg-rose-50/40 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/50 space-y-2">
            <div className="text-xs font-bold text-rose-800 dark:text-rose-300">
              ❓ Câu hỏi 2: "Tại sao không lưu thẳng status VARCHAR(20) 'ON'/'OFF' cho nhẹ DB mà phải chia desired/reported trong JSONB?"
            </div>
            <div className="text-xs text-slate-700 dark:text-slate-300 pl-4 border-l-2 border-rose-400 leading-relaxed">
              <strong>Trả lời:</strong> Có 2 lý do sống còn ạ: <br/>
              1) <strong>Chống nói dối người dùng:</strong> Nếu lưu thẳng <code className="font-mono">status = 'ON'</code>, khi mạng chập chờn hoặc chip mất nguồn, web hiện BẬT nhưng ngoài đời đèn chưa sáng. Tách 2 nửa giúp giao diện hiện trạng thái chờ (Pending) trung thực.<br/>
              2) <strong>Tính đa hình phần cứng:</strong> Thiết bị IoT có nhiều loại: Quạt có tốc độ 1-3, Rèm cửa có % mở, Điều hòa có nhiệt độ và chế độ. JSONB cho phép mở rộng mọi loại trạng thái tùy ý mà không phải chạy lệnh ALTER TABLE làm khóa bảng CSDL.
            </div>
          </div>
        </div>
      </section>

      {/* 7. NOTION PERSONAL NOTE BOX */}
      <section className="space-y-2">
        <RichNoteEditor
          noteKey={noteKey}
          title="Ghi Chú Cá Nhân Của Tôi Về Device Shadow"
          initialValue={personalNotes[noteKey] || ''}
          placeholder="Dùng các ngòi bút bên trên để ghi chép:
# Mẹo nhớ công thức Delta:
Delta = desired - reported
- Khi Delta != 0: Hệ thống đang bất đồng bộ (icon vàng xoay)
- Khi Delta == 0: Hệ thống cân bằng (icon xanh)
> 💡 [Mẹo thi]: Mở DeviceServiceImpl.java dòng 354 để chỉ cho thầy cô xem code!"
          onSave={onSavePersonalNote}
          minHeight="min-h-[220px]"
        />
      </section>
    </div>
  );
};
