import React, { useState } from 'react';
import { 
  HardDrive, 
  Cpu, 
  Flame, 
  ShieldCheck, 
  AlertOctagon, 
  Layers, 
  HelpCircle, 
  FileCode, 
  Save, 
  CheckCircle2, 
  XCircle, 
  Database, 
  RefreshCw, 
  FolderTree 
} from 'lucide-react';
import { RichNoteEditor } from './RichNoteEditor';

interface OfflineStorageViewProps {
  personalNotes: Record<string, string>;
  onSavePersonalNote: (key: string, note: string) => void;
}

export const OfflineStorageView: React.FC<OfflineStorageViewProps> = ({
  personalNotes,
  onSavePersonalNote,
}) => {
  const noteKey = 'view_note_offline_storage';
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
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-emerald-600 via-teal-600 to-cyan-700 p-8 text-white shadow-xl">
        <div className="relative z-10">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/20 backdrop-blur-md text-xs font-semibold mb-4 border border-white/20">
            <HardDrive className="w-4 h-4 text-emerald-200" />
            <span>VŨ KHÍ PHÒNG VỆ NGOẠI TUYẾN & BẢO VỆ PHẦN CỨNG</span>
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">
            LittleFS, Wear Leveling & Phân Vùng Bộ Nhớ Flash
          </h1>
          <p className="mt-3 text-base text-emerald-100 max-w-3xl leading-relaxed">
            Nghệ thuật quản trị tài nguyên trên vi điều khiển: Tại sao 190KB LittleFS lại ưu việt hơn 520KB RAM, 
            cơ chế chống cháy chip sau 17 ngày và bí mật đằng sau phân vùng 3.8MB Dual-OTA.
          </p>
        </div>
        <div className="absolute -right-8 -bottom-8 w-64 h-64 rounded-full bg-white/10 blur-2xl pointer-events-none" />
      </div>

      {/* 1. ĐỐI ĐẦU: RAM 520KB VS FLASH LITTLEFS 190KB */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
            <Cpu className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              1. Bóc Tách Sự Thật: RAM (520KB) Khác Hoàn Toàn Flash (190KB)
            </h2>
            <p className="text-xs text-slate-500">Tại sao bảo RAM 520KB dễ tràn, mà LittleFS chỉ có 190KB lại lưu trữ an toàn?</p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Card RAM */}
          <div className="p-5 rounded-xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/20 dark:bg-rose-950/20 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-rose-700 dark:text-rose-300 text-sm flex items-center gap-2">
                <AlertOctagon className="w-4 h-4 text-rose-500" />
                RAM (520KB SRAM Nội Bộ)
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300 font-semibold">
                Khả biến (Volatile)
              </span>
            </div>
            <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
              <li className="flex items-start gap-2">
                <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />
                <span><strong>Mất điện = Bốc hơi 100%:</strong> Khi cúp điện hoặc chip bị giật áp reset, toàn bộ dữ liệu trong RAM mất sạch trong 0 giây!</span>
              </li>
              <li className="flex items-start gap-2">
                <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />
                <span><strong>Thực tế chỉ còn ~150KB:</strong> WiFi Stack ngốn ~120KB, FreeRTOS ngốn ~50KB, MQTT Client & JSON Document ngốn thêm ~80KB.</span>
              </li>
              <li className="flex items-start gap-2">
                <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />
                <span><strong>Phân Mảnh Bộ Nhớ (Heap Fragmentation):</strong> Cấp phát động hàng nghìn chuỗi JSON trong C++ sẽ băm nát RAM thành các lỗ vụn, dẫn đến treo chip (Crash / Guru Meditation).</span>
              </li>
            </ul>
          </div>

          {/* Card Flash LittleFS */}
          <div className="p-5 rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/20 dark:bg-emerald-950/20 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-emerald-700 dark:text-emerald-300 text-sm flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-500" />
                Flash LittleFS (190KB Phân Vùng)
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 font-semibold">
                Bất biến (Non-volatile)
              </span>
            </div>
            <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                <span><strong>Cúp điện dữ liệu vẫn còn nguyên:</strong> Giống như ổ cứng SSD, cúp nguồn cất tủ 10 năm sau cắm lại dữ liệu không mất 1 byte.</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                <span><strong>Không ăn vào RAM:</strong> Nằm hoàn toàn trên chip nhớ SPI Flash bên ngoài nhân CPU. RAM hoàn toàn thảnh thơi làm việc khác.</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                <span><strong>190KB chứa thoải mái 1000 bản ghi:</strong> 1000 dòng JSONL × 120 Bytes ≈ 117KB, nằm gọn gàng bên trong 190KB, còn dư ~73KB làm bộ đệm!</span>
              </li>
            </ul>
          </div>
        </div>
      </section>

      {/* 2. BẢNG PHÂN VÙNG FLASH 4MB (MIN_SPIFFS.CSV) */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400">
            <Layers className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              2. Bí Mật Đằng Sau Con Số 190KB: Bảng Phân Vùng Flash 4MB (min_spiffs.csv)
            </h2>
            <p className="text-xs text-slate-500">Tại sao không chia LittleFS to hơn? Đây có phải là quyết định ngu ngốc?</p>
          </div>
        </div>

        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          Chip ESP32 có tổng cộng <strong>4MB Flash (4.194.304 Bytes)</strong>. Dự án sử dụng cấu hình phân vùng chuẩn công nghiệp <code className="font-mono text-blue-600 font-bold">min_spiffs.csv</code> trong PlatformIO:
        </p>

        {/* Visual Partition Bar */}
        <div className="space-y-1.5">
          <div className="w-full h-8 rounded-xl overflow-hidden flex text-[11px] font-bold text-white shadow-inner">
            <div className="w-[47.5%] bg-blue-600 flex items-center justify-center truncate px-1" title="app0 (1.9MB)">
              app0: 1.9MB (47.5%)
            </div>
            <div className="w-[47.5%] bg-indigo-600 flex items-center justify-center truncate px-1" title="app1 OTA (1.9MB)">
              app1 (OTA): 1.9MB (47.5%)
            </div>
            <div className="w-[5%] bg-emerald-500 flex items-center justify-center text-[10px] truncate px-0.5" title="littlefs (190KB) + NVS">
              FS
            </div>
          </div>
          <div className="flex justify-between text-[11px] text-slate-400 font-mono">
            <span>0x000000 (0 MB)</span>
            <span className="text-indigo-600 dark:text-indigo-400 font-semibold">Dual-Partition OTA: 3.8 MB (95%)</span>
            <span>0x400000 (4.0 MB)</span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-slate-700 dark:text-slate-300">
                <th className="p-2.5 font-semibold">Tên Phân Vùng</th>
                <th className="p-2.5 font-semibold">Dung Lượng</th>
                <th className="p-2.5 font-semibold">Mục Đích Sống Còn</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-600 dark:text-slate-300">
              <tr>
                <td className="p-2.5 font-mono font-bold text-blue-600">app0</td>
                <td className="p-2.5 font-mono">1.9 MB (0x1F0000)</td>
                <td className="p-2.5">Chứa file Firmware nhị phân đang hoạt động chính thức của ESP32.</td>
              </tr>
              <tr>
                <td className="p-2.5 font-mono font-bold text-indigo-600">app1</td>
                <td className="p-2.5 font-mono">1.9 MB (0x1F0000)</td>
                <td className="p-2.5">
                  <strong>Phân vùng dự phòng OTA:</strong> Khi cập nhật phần mềm từ xa, firmware mới nạp vào đây. Nạp xong và kiểm tra mã băm SHA-256 thành công mới kích hoạt boot sang <code className="font-mono">app1</code>. Nếu mất điện giữa chừng, chip vẫn khởi động từ <code className="font-mono">app0</code>, <strong>chống biến chip thành cục gạch (Anti-Bricking)</strong>!
                </td>
              </tr>
              <tr>
                <td className="p-2.5 font-mono font-bold text-emerald-600">littlefs (spiffs)</td>
                <td className="p-2.5 font-mono">~190 KB (0x30000)</td>
                <td className="p-2.5">
                  Khoảng trống còn lại duy nhất của chip Flash! Dùng lưu <code className="font-mono">config.json</code>, <code className="font-mono">rules_offline.json</code> và hàng đợi <code className="font-mono">/offline_queue.jsonl</code>.
                </td>
              </tr>
              <tr>
                <td className="p-2.5 font-mono text-slate-500">nvs & otadata</td>
                <td className="p-2.5 font-mono">20 KB + 8 KB</td>
                <td className="p-2.5">Lưu thông tin mạng Wi-Fi và cờ trạng thái chuyển đổi phân vùng boot OTA.</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="p-3.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 text-xs text-blue-900 dark:text-blue-200 leading-relaxed">
          🎯 <strong>Kết Luận Kỹ Thuật:</strong> Bạn không hề ngu ngốc khi chọn 190KB! Bạn đã <strong>chủ động hy sinh dung lượng file system để đổi lấy sự an toàn tuyệt đối cho tính năng Cập nhật từ xa (Dual OTA)</strong>. Sau đó, bạn dùng thuật toán Ring Buffer 1000 dòng để thích nghi hoàn hảo với 190KB đó!
        </div>
      </section>

      {/* 3. LITTLEFS VS CÁC HỆ THỐNG FILE KHÁC */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-purple-500/10 text-purple-600 dark:text-purple-400">
            <FolderTree className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              3. Tại Sao Phải Là LittleFS? (So Sánh Với SPIFFS, FAT, SD Card)
            </h2>
            <p className="text-xs text-slate-500">Vì sao không dùng thẻ nhớ ngoài hay thư viện SPIFFS cũ?</p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-2">
            <div className="font-bold text-slate-800 dark:text-slate-200 text-sm">SPIFFS (Cũ)</div>
            <p className="text-slate-600 dark:text-slate-300">
              Hệ thống file đời đầu của ESP. Không hỗ trợ thư mục thật, khi dung lượng đạt trên 75% thì tốc độ tìm kiếm và ghi file chậm như rùa. Không có cơ chế an toàn sập nguồn mạnh mẽ.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-2">
            <div className="font-bold text-slate-800 dark:text-slate-200 text-sm">FAT / Thẻ Nhớ SD</div>
            <p className="text-slate-600 dark:text-slate-300">
              Thẻ nhớ ngoài cồng kềnh, tăng giá thành phần cứng và dễ lỏng chân tiếp xúc do rung lắc. Định dạng FAT rất dễ bị <strong>hỏng toàn bộ phân vùng (Corrupted)</strong> nếu cúp điện đột ngột đúng lúc đang ghi file.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-emerald-50/50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800 space-y-2">
            <div className="font-bold text-emerald-800 dark:text-emerald-200 text-sm">LittleFS (Lựa Chọn Vàng)</div>
            <p className="text-slate-700 dark:text-slate-300">
              Thiết kế chuyên biệt cho vi điều khiển. Có <strong>Power-loss Resilience</strong>: nếu mất điện giữa chừng, LittleFS tự quay lại trạng thái hợp lệ trước đó, không bao giờ bị lỗi filesystem. Tích hợp sẵn <strong>Wear Leveling</strong>.
            </p>
          </div>
        </div>
      </section>

      {/* 4. WEAR LEVELING: BẢO VỆ CHIP CHỐNG CHÁY SAU 17 NGÀY */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
            <Flame className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              4. Bí Mật Wear Leveling: Cứu Sống Con Chip Khỏi Cháy Sau 17 Ngày
            </h2>
            <p className="text-xs text-slate-500">Đặc tính vật lý của ô nhớ Flash và cơ chế dàn đều hao mòn</p>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-rose-50/50 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/50 space-y-3">
          <div className="font-bold text-rose-800 dark:text-rose-300 text-xs uppercase tracking-wider">
            Phép Tính "Kinh Hoàng" Nếu Không Có Wear Leveling:
          </div>
          <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
            Ô nhớ Flash có cấu trúc cổng nổi (Floating Gate). Mỗi lần ghi/xóa làm mòn lớp oxit cách điện. Giới hạn vật lý là <strong>100.000 chu kỳ ghi/xóa</strong>:
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 text-center">
              <span className="text-slate-500 block">Tần suất đo cảm biến</span>
              <span className="font-mono font-bold text-sm text-slate-800 dark:text-slate-200">15 giây / lần</span>
            </div>
            <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 text-center">
              <span className="text-slate-500 block">Số lần ghi mỗi ngày</span>
              <span className="font-mono font-bold text-sm text-rose-600 dark:text-rose-400">5.760 lần / ngày</span>
            </div>
            <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 text-center">
              <span className="text-slate-500 block">Tuổi thọ nếu ghi 1 ô cố định</span>
              <span className="font-mono font-bold text-sm text-rose-600 dark:text-rose-400">~17 NGÀY (CHẾT CHIP!)</span>
            </div>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-xs space-y-2">
          <div className="font-bold text-slate-800 dark:text-slate-200">LittleFS Giải Quyết Như Thế Nào?</div>
          <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
            LittleFS chia 190KB thành các block nhỏ 4KB. Mỗi khi ghi bản ghi mới, nó <strong>không bao giờ ghi đè lên block vừa ghi</strong>. Thay vào đó, nó quét tìm <em>block nào bị xóa ít nhất (trẻ nhất)</em> trong toàn bộ phân vùng để ghi vào đó, rồi chỉ trỏ lại bảng chỉ mục. Nhờ sự luân phiên này, 100.000 chu kỳ được chia đều cho toàn bộ hàng chục block, nâng tuổi thọ của chip từ <strong>17 ngày lên tới 5 – 10 năm</strong>!
          </p>
        </div>
      </section>

      {/* 5. VIVA GRILL CHEAT SHEET */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
            <HelpCircle className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              5. Cheat Note Phản Biện Trước Hội Đồng (Grill Q&A)
            </h2>
            <p className="text-xs text-slate-500">Cách trả lời chuẩn mực khi bị thầy cô xoáy vào dung lượng bộ nhớ</p>
          </div>
        </div>

        <div className="space-y-3">
          <div className="p-4 rounded-xl bg-rose-50/40 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/50 space-y-2">
            <div className="text-xs font-bold text-rose-800 dark:text-rose-300">
              ❓ Câu hỏi 1: "Tại sao nhóm chỉ để LittleFS có 190KB? Nhỏ vậy có đủ dùng không? Sao không để 1MB hay 2MB?"
            </div>
            <div className="text-xs text-slate-700 dark:text-slate-300 pl-4 border-l-2 border-rose-400 leading-relaxed">
              <strong>Trả lời:</strong> Dạ thưa thầy/cô, chip ESP32 có 4MB Flash. Nhóm em đã dành trọn <strong>3.8 MB (95%)</strong> cho cơ chế Dual-Partition OTA (<code className="font-mono">app0</code> và <code className="font-mono">app1</code> mỗi bên 1.9MB) để đảm bảo khi nâng cấp firmware qua mạng nếu cúp điện giữa chừng thì chip không bao giờ bị brick. Khoảng trống 190KB còn lại được tính toán vừa khít chứa trọn vẹn 1000 bản ghi offline (chỉ tốn ~117KB) kết hợp thuật toán Ring Buffer, vừa bảo vệ chip vừa lưu trữ an toàn ạ!
            </div>
          </div>

          <div className="p-4 rounded-xl bg-rose-50/40 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/50 space-y-2">
            <div className="text-xs font-bold text-rose-800 dark:text-rose-300">
              ❓ Câu hỏi 2: "Ghi log liên tục vào Flash như vậy có làm cháy ô nhớ của ESP32 không?"
            </div>
            <div className="text-xs text-slate-700 dark:text-slate-300 pl-4 border-l-2 border-rose-400 leading-relaxed">
              <strong>Trả lời:</strong> Dạ thưa thầy/cô, không hề ạ vì 2 tầng bảo vệ: 1) Khi có mạng, telemetry bắn thẳng qua MQTT lên Cloud chứ không ghi vào Flash; 2) Khi mất mạng, LittleFS kích hoạt thuật toán Wear Leveling tự động dàn đều các chu kỳ ghi ra các block khác nhau, cộng với giới hạn trần 1000 bản ghi của Ring Buffer nên tuổi thọ chip đạt từ 5 đến 10 năm vận hành liên tục ạ!
            </div>
          </div>
        </div>
      </section>

      {/* 6. NOTION PERSONAL NOTE BOX */}
      <section className="space-y-2">
        <RichNoteEditor
          noteKey={noteKey}
          title="Ghi Chú Cá Nhân Của Tôi Về LittleFS & Flash"
          initialValue={personalNotes[noteKey] || ''}
          placeholder="Dùng các ngòi bút bên trên để ghi chép:
# Công thức phân vùng 4MB Flash:
- app0: 1.9MB
- app1: 1.9MB (Dual OTA chống brick)
- littlefs: 190KB (vừa khít 1000 bản ghi ~117KB)
> 💡 [Mẹo thi]: Nhớ số 17 ngày nếu không có Wear Leveling của LittleFS!"
          onSave={onSavePersonalNote}
          minHeight="min-h-[220px]"
        />
      </section>
    </div>
  );
};
