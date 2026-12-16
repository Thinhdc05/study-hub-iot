import React, { useState } from 'react';
import { 
  Cpu, 
  AlertTriangle, 
  HardDrive, 
  ShieldAlert, 
  CheckCircle2, 
  XCircle, 
  HelpCircle, 
  Edit3, 
  Check, 
  X,
  Bookmark
} from 'lucide-react';

interface Esp32HardwareViewProps {
  personalNotes: Record<string, string>;
  onSavePersonalNote: (key: string, note: string) => void;
}

export const Esp32HardwareView: React.FC<Esp32HardwareViewProps> = ({
  personalNotes,
  onSavePersonalNote,
}) => {
  const [editingNoteKey, setEditingNoteKey] = useState<string | null>(null);
  const [tempNoteText, setTempNoteText] = useState<string>('');

  const noteKeyEsp32 = 'personal_note_esp32_hw';
  const currentNote = personalNotes[noteKeyEsp32] || '';

  const handleStartEdit = () => {
    setEditingNoteKey(noteKeyEsp32);
    setTempNoteText(currentNote);
  };

  const handleSave = () => {
    onSavePersonalNote(noteKeyEsp32, tempNoteText);
    setEditingNoteKey(null);
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="pb-4 border-b border-slate-200 dark:border-slate-800">
        <h2 className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
          <Cpu className="w-6 h-6 text-amber-500" />
          <span>ESP32: Phần Cứng, Sơ Đồ Chân (Pinout) & Bộ Nhớ Flash</span>
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Nắm vững thông số vi điều khiển, phân loại các chân tử thần, kiến trúc phân vùng Flash và cơ chế chống chai bộ nhớ.
        </p>
      </div>

      {/* Personal Note Pad */}
      <div className="p-4 rounded-xl bg-blue-50/60 dark:bg-slate-800/60 border border-blue-200/80 dark:border-slate-700">
        <div className="flex items-center justify-between text-xs font-semibold text-blue-900 dark:text-blue-300 mb-1.5">
          <span className="flex items-center gap-1.5">
            <Bookmark className="w-4 h-4 text-blue-600" />
            <span>Ghi chú riêng của tôi về phần cứng ESP32:</span>
          </span>
          {editingNoteKey !== noteKeyEsp32 && (
            <button
              onClick={handleStartEdit}
              className="text-xs text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 font-medium"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>{currentNote ? 'Sửa ghi chú' : '+ Thêm ghi chú của tôi'}</span>
            </button>
          )}
        </div>

        {editingNoteKey === noteKeyEsp32 ? (
          <div className="space-y-2 mt-2">
            <textarea
              value={tempNoteText}
              onChange={(e) => setTempNoteText(e.target.value)}
              rows={3}
              className="w-full text-xs p-2.5 rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none"
              placeholder="Gõ mẹo nhớ về ESP32: ví dụ GPIO 34-39 là chân chỉ đọc, không được cắm rơ-le..."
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
                className="px-3 py-1 text-xs rounded bg-blue-600 text-white font-medium"
              >
                Lưu vào máy
              </button>
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-600 dark:text-slate-300 italic">
            {currentNote || 'Chưa có ghi chú. Bấm (+ Thêm ghi chú) để tự ghi lại mẹo nhớ của bạn theo văn phong dễ hiểu nhất!'}
          </p>
        )}
      </div>

      {/* 1. TỔNG QUAN VI ĐIỀU KHIỂN ESP32 */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
        <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
          <span>1. Bản Chất Vi Điều Khiển ESP32-WROOM-32</span>
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700/60">
            <span className="text-slate-400 block text-[11px]">Bộ Xử Lý (CPU)</span>
            <span className="font-bold text-slate-800 dark:text-slate-200 text-sm">Tensilica Xtensa LX6</span>
            <p className="text-slate-500 dark:text-slate-400 mt-1">2 nhân 32-bit (Dual-core) chạy ở xung nhịp 240 MHz. Rất khỏe để vừa chạy MQTT vừa chạy Web Server.</p>
          </div>

          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700/60">
            <span className="text-slate-400 block text-[11px]">Bộ Nhớ Tạm (RAM)</span>
            <span className="font-bold text-slate-800 dark:text-slate-200 text-sm">520 KB SRAM</span>
            <p className="text-slate-500 dark:text-slate-400 mt-1">Lưu trữ biến tạm thời, buffer mạng và buffer chứa JSON. Dữ liệu mất khi tắt nguồn.</p>
          </div>

          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700/60">
            <span className="text-slate-400 block text-[11px]">Ổ Cứng Lưu Trữ (Flash)</span>
            <span className="font-bold text-slate-800 dark:text-slate-200 text-sm">4 MB (SPI Flash)</span>
            <p className="text-slate-500 dark:text-slate-400 mt-1">Lưu code chạy (Firmware), cấu hình Wi-Fi, và file hệ thống LittleFS (luật tự động).</p>
          </div>

          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700/60">
            <span className="text-slate-400 block text-[11px]">Kết Nối Không Dây</span>
            <span className="font-bold text-slate-800 dark:text-slate-200 text-sm">Wi-Fi & Bluetooth</span>
            <p className="text-slate-500 dark:text-slate-400 mt-1">Wi-Fi 802.11 b/g/n (2.4GHz), Bluetooth v4.2 BR/EDR & BLE (Bluetooth Low Energy).</p>
          </div>
        </div>
      </div>

      {/* 2. PHÂN LOẠI CHÂN GPIO & CÁC CHÂN TỬ THẦN */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
        <div className="border-b border-slate-100 dark:border-slate-800 pb-2 flex items-center justify-between">
          <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
            <span>2. Giải Phẫu Chân GPIO: Chân Nào Cắm Gì? (Rất Hay Bị Hỏi)</span>
          </h3>
          <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
            ESP32 có ~36 chân vật lý
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {/* Nhóm 1: Chân an toàn */}
          <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/30 dark:bg-emerald-950/20 space-y-2">
            <div className="flex items-center gap-2 font-bold text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span>CHÂN AN TOÀN TUYỆT ĐỐI (Dùng cho Rơ-le, Cảm biến số)</span>
            </div>
            <p className="font-mono text-emerald-700 dark:text-emerald-400 font-semibold">
              GPIO 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33
            </p>
            <ul className="text-slate-600 dark:text-slate-300 space-y-1 list-disc list-inside">
              <li>Có đầy đủ mạch kéo lên/kéo xuống (internal pull-up/pull-down).</li>
              <li>Hỗ trợ xuất điện áp Output (HIGH/LOW) để điều khiển Rơ-le bật tắt đèn, quạt.</li>
              <li>GPIO 21 (SDA) và GPIO 22 (SCL): Mặc định cho giao tiếp I2C.</li>
            </ul>
          </div>

          {/* Nhóm 2: Chân thuần Input */}
          <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/30 dark:bg-amber-950/20 space-y-2">
            <div className="flex items-center gap-2 font-bold text-amber-800 dark:text-amber-300">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              <span>CHÂN THUẦN INPUT (CẤM CẮM RƠ-LE ĐÈN)</span>
            </div>
            <p className="font-mono text-amber-700 dark:text-amber-400 font-semibold">
              GPIO 34, 35, 36 (VP), 39 (VN)
            </p>
            <ul className="text-slate-600 dark:text-slate-300 space-y-1 list-disc list-inside">
              <li><strong>Bản chất:</strong> Bên trong chip KHÔNG có transistor xuất điện áp đầu ra!</li>
              <li>Nếu cắm Rơ-le vào đây thì không bao giờ kích đóng ngắt được.</li>
              <li><strong>Chỉ dùng cho:</strong> Cảm biến Analog (ADC) như cảm biến khí gas MQ2, quang trở LDR, cảm biến lửa.</li>
            </ul>
          </div>

          {/* Nhóm 3: Chân tử thần SPI Flash */}
          <div className="p-4 rounded-xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/30 dark:bg-rose-950/20 space-y-2">
            <div className="flex items-center gap-2 font-bold text-rose-800 dark:text-rose-300">
              <XCircle className="w-4 h-4 text-rose-600" />
              <span>CHÂN "TỬ THẦN" FLASH SPI (CẤM TUYỆT ĐỐI KHÔNG CHẠM)</span>
            </div>
            <p className="font-mono text-rose-700 dark:text-rose-400 font-semibold">
              GPIO 6, 7, 8, 9, 10, 11
            </p>
            <ul className="text-slate-600 dark:text-slate-300 space-y-1 list-disc list-inside">
              <li><strong>Bản chất:</strong> Nối thẳng vào chip nhớ Flash bên trong vỏ kim loại ESP32.</li>
              <li>Nếu gõ code gọi <code>pinMode(6, OUTPUT)</code> hoặc cắm dây điện vào, chip sẽ bị lỗi <strong>Guru Meditation Error</strong> hoặc cháy Flash, vứt chip đi!</li>
            </ul>
          </div>

          {/* Nhóm 4: Chân Strapping Pins */}
          <div className="p-4 rounded-xl border border-purple-200 dark:border-purple-900/50 bg-purple-50/30 dark:bg-purple-950/20 space-y-2">
            <div className="flex items-center gap-2 font-bold text-purple-800 dark:text-purple-300">
              <ShieldAlert className="w-4 h-4 text-purple-600" />
              <span>CHÂN KHỞI ĐỘNG (STRAPPING PINS - CẨN THẬN)</span>
            </div>
            <p className="font-mono text-purple-700 dark:text-purple-400 font-semibold">
              GPIO 0, 2, 12, 15
            </p>
            <ul className="text-slate-600 dark:text-slate-300 space-y-1 list-disc list-inside">
              <li>Quyết định chế độ nạp ROM (Flashing) hay Boot bình thường khi chip vừa cắm điện.</li>
              <li>Ví dụ: nếu chân GPIO 0 bị kéo xuống 0V lúc cắm nguồn, chip sẽ vào chế độ nạp và không chạy code!</li>
            </ul>
          </div>
        </div>
      </div>

      {/* 3. BỘ NHỚ FLASH & CƠ CHẾ CHỐNG HỎNG CHIP */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
        <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
          <HardDrive className="w-4 h-4 text-blue-500" />
          <span>3. Phân Chia Dung Lượng Flash (4 MB) & Cơ Chế Chống Chai Bộ Nhớ</span>
        </h3>

        {/* Partition Bar Visualization */}
        <div>
          <span className="text-xs text-slate-500 dark:text-slate-400 mb-1.5 block font-semibold">
            Sơ đồ phân vùng Flash trong file PlatformIO (min_spiffs / Dual OTA):
          </span>
          <div className="h-9 w-full rounded-xl overflow-hidden flex text-[11px] font-bold text-white shadow-inner">
            <div className="bg-blue-600 flex items-center justify-center w-[46%]" title="Phân vùng Firmware chạy hiện tại (~1.9MB)">
              app0 (1.9 MB)
            </div>
            <div className="bg-indigo-500 flex items-center justify-center w-[46%]" title="Phân vùng Firmware dự phòng nạp OTA (~1.9MB)">
              app1 OTA (1.9 MB)
            </div>
            <div className="bg-emerald-600 flex items-center justify-center w-[6%]" title="Ổ cứng mini LittleFS (~190KB)">
              FS
            </div>
            <div className="bg-slate-600 flex items-center justify-center w-[2%]" title="NVS lưu mật khẩu Wi-Fi (~20KB)">
              NVS
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between text-[11px] text-slate-500 mt-2 gap-2">
            <span>● <strong>app0 (1.9MB):</strong> Chứa bản firmware nhị phân đang chạy.</span>
            <span>● <strong>app1 (1.9MB):</strong> Nạp firmware mới qua Wi-Fi (Dual-partition A/B an toàn).</span>
            <span>● <strong>LittleFS (190KB):</strong> Lưu <code>config.json</code>, <code>rules_offline.json</code> và hàng đợi mất mạng.</span>
            <span>● <strong>NVS (20KB):</strong> Lưu SSID, Password Wi-Fi.</span>
          </div>
        </div>

        {/* Flash Endurance Deep Dive */}
        <div className="p-4 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/40 text-xs space-y-2">
          <div className="font-bold text-amber-900 dark:text-amber-300 flex items-center gap-2">
            <HelpCircle className="w-4 h-4 text-amber-600" />
            <span>HỘI ĐỒNG HỎI: "Bộ nhớ Flash của ESP32 ghi được bao nhiêu lần? Ghi liên tục có hỏng chip không?"</span>
          </div>
          <div className="text-amber-950 dark:text-amber-200/90 leading-relaxed space-y-1">
            <p><strong>Trả lời ăn điểm 10:</strong></p>
            <p>1. <strong>Tuổi thọ Flash:</strong> Bộ nhớ Flash NOR chỉ chịu được khoảng <strong>10.000 đến 100.000 lần ghi/xóa</strong> trên mỗi sector vật lý.</p>
            <p>2. <strong>Nguy cơ thực tế:</strong> Nếu cứ mỗi 5 giây cảm biến đo 1 lần mà ta ghi thẳng vào Flash, chỉ sau <strong>vài tuần</strong> là con chip sẽ bị cháy bộ nhớ (chết cứng phần cứng)!</p>
            <p>3. <strong>Giải pháp nhóm em thiết kế:</strong></p>
            <ul className="list-disc list-inside pl-2 space-y-0.5">
              <li>Dữ liệu thời gian thực bình thường chỉ lưu trên <strong>RAM</strong>, bắn thẳng lên MQTT Broker, tuyệt đối không chạm vào Flash.</li>
              <li>Chỉ khi <strong>mất kết nối mạng hoàn toàn</strong>, hệ thống mới kích hoạt hàng đợi ngoại tuyến <code>offline_queue.jsonl</code>.</li>
              <li>Dùng hệ thống file <strong>LittleFS</strong> (thay vì SPIFFS cũ) vì LittleFS có tích hợp sẵn thuật toán <strong>Wear Leveling</strong> (tự động dàn đều số lần ghi lên các sector khác nhau, kéo dài tuổi thọ chip lên hàng chục năm).</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};

