import React, { useState } from 'react';
import { 
  RefreshCw, 
  FileText, 
  Layers, 
  CheckCircle2, 
  AlertTriangle, 
  HelpCircle, 
  FileCode, 
  Save, 
  ArrowRight, 
  Clock, 
  ShieldCheck, 
  Send, 
  Radio, 
  FileCheck2, 
  Database 
} from 'lucide-react';
import { RichNoteEditor } from './RichNoteEditor';

interface OfflineQueueSyncViewProps {
  personalNotes: Record<string, string>;
  onSavePersonalNote: (key: string, note: string) => void;
}

export const OfflineQueueSyncView: React.FC<OfflineQueueSyncViewProps> = ({
  personalNotes,
  onSavePersonalNote,
}) => {
  const noteKey = 'view_note_offline_queue_sync';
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
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-purple-600 via-indigo-600 to-violet-700 p-8 text-white shadow-xl">
        <div className="relative z-10">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/20 backdrop-blur-md text-xs font-semibold mb-4 border border-white/20">
            <RefreshCw className="w-4 h-4 text-purple-200" />
            <span>CHUẨN CÔNG NGHIỆP: LOGGING & ĐỒNG BỘ BÙ DỮ LIỆU</span>
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">
            JSON Lines (.jsonl), Cắt Tỉa File & Bulk Sync
          </h1>
          <p className="mt-3 text-base text-purple-100 max-w-3xl leading-relaxed">
            Nghệ thuật xử lý hàng đợi FIFO trên bộ nhớ hạn chế: Vì sao thế giới dùng .jsonl thay vì .json, 
            cách giải bài toán mất giờ NTP khi rớt mạng và giải thuật cắt tỉa tệp nguyên tử chống sập nguồn.
          </p>
        </div>
        <div className="absolute -right-8 -bottom-8 w-64 h-64 rounded-full bg-white/10 blur-2xl pointer-events-none" />
      </div>

      {/* 1. JSON LINES (.JSONL) VS JSON THƯỜNG (.JSON) */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-purple-500/10 text-purple-600 dark:text-purple-400">
            <FileText className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              1. Tại Sao Thế Giới Dùng JSON Lines (.jsonl) Thay Vì File .json Mảng?
            </h2>
            <p className="text-xs text-slate-500">Bí quyết giúp ESP32 ghi hàng nghìn bản ghi mà tốn đúng 0 byte RAM phụ</p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* JSON Array thường */}
          <div className="p-5 rounded-xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/20 dark:bg-rose-950/20 space-y-3">
            <div className="font-bold text-rose-700 dark:text-rose-300 text-sm flex items-center justify-between">
              <span>File .json Mảng Truyền Thống ([...])</span>
              <span className="text-[11px] px-2 py-0.5 rounded bg-rose-100 dark:bg-rose-900 text-rose-700 dark:text-rose-300 font-semibold">Tệ với IoT</span>
            </div>
            <div className="p-3 rounded-lg bg-slate-950 text-slate-300 font-mono text-[11px] leading-relaxed">
              <pre>{`[
  {"id": 1, "temp": 28.5},
  {"id": 2, "temp": 29.0}
]`}</pre>
            </div>
            <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
              <li className="flex items-start gap-1.5">
                <span className="text-rose-500 font-bold">❌</span>
                <span><strong>Không thể Append vào đuôi:</strong> Đuôi file là dấu <code className="font-mono">]</code>. Muốn thêm bản ghi thứ 3, chip phải đọc TOÀN BỘ file lên RAM để parse.</span>
              </li>
              <li className="flex items-start gap-1.5">
                <span className="text-rose-500 font-bold">❌</span>
                <span><strong>Cháy RAM (OOM):</strong> File có 500 dòng cần hàng trăm KB RAM để parse cây JSON AST. ESP32 sẽ sập ngay lập tức.</span>
              </li>
            </ul>
          </div>

          {/* JSON Lines .jsonl */}
          <div className="p-5 rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/20 dark:bg-emerald-950/20 space-y-3">
            <div className="font-bold text-emerald-700 dark:text-emerald-300 text-sm flex items-center justify-between">
              <span>File .jsonl (Mỗi Dòng 1 Object Độc Lập)</span>
              <span className="text-[11px] px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900 text-emerald-700 dark:text-emerald-300 font-semibold">Chuẩn Công Nghiệp</span>
            </div>
            <div className="p-3 rounded-lg bg-slate-950 text-slate-300 font-mono text-[11px] leading-relaxed">
              <pre>{`{"b":"uuid","s":1,"dev":"dht","p":{"t":28.5},"ms":100}\\n
{"b":"uuid","s":2,"dev":"dht","p":{"t":29.0},"ms":250}\\n`}</pre>
            </div>
            <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
              <li className="flex items-start gap-1.5">
                <span className="text-emerald-500 font-bold">✓</span>
                <span><strong>Append tốn 0 byte RAM:</strong> Chỉ cần mở file ở mode <code className="font-mono">"a"</code> và in thêm 1 dòng text xuống đít file rồi đóng lại.</span>
              </li>
              <li className="flex items-start gap-1.5">
                <span className="text-emerald-500 font-bold">✓</span>
                <span><strong>Đọc theo luồng (Streaming):</strong> Đọc từng dòng bằng <code className="font-mono">readStringUntil('\n')</code>. Xử lý xong dòng nào giải phóng RAM dòng đó ngay.</span>
              </li>
            </ul>
          </div>
        </div>
      </section>

      {/* 2. BÀI TOÁN MẤT GIỜ NTP & CẶP 3 THÔNG SỐ NỘI SUY */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
            <Clock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              2. Bài Toán Hóc Búa: Mất Mạng Thì ESP32 Lấy Đâu Ra Giờ (Timestamp)?
            </h2>
            <p className="text-xs text-slate-500">Kỹ thuật bộ ba (boot_session_id + seq + offset_ms) & Nội suy NTP</p>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/50 space-y-2 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
          <strong>Vấn đề thực tế:</strong> ESP32 không có pin nuôi đồng hồ thời gian thực (RTC) phần cứng. Khi mất Internet, nó không thể kết nối tới máy chủ NTP để hỏi <em>"Bây giờ là mấy giờ mấy phút?"</em>. Nếu ghi đại một timestamp sai lệch thì biểu đồ trên Web sẽ bị lỗi nháo nhào.
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-1">
            <span className="font-bold text-indigo-600 dark:text-indigo-400 font-mono">1. boot_session_id (UUID v4)</span>
            <p className="text-slate-600 dark:text-slate-300">
              Chuỗi định danh ngẫu nhiên sinh ra mỗi lần ESP32 khởi động. Giúp phân biệt các phiên chạy khác nhau kể cả khi chip bị reset liên tục.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-1">
            <span className="font-bold text-indigo-600 dark:text-indigo-400 font-mono">2. seq (Số Thứ Tự Tăng Dần)</span>
            <p className="text-slate-600 dark:text-slate-300">
              Bản ghi 1, 2, 3... Đảm bảo dữ liệu không bao giờ bị xáo trộn thứ tự và Backend dễ dàng phát hiện nếu bị sót gói tin.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-1">
            <span className="font-bold text-indigo-600 dark:text-indigo-400 font-mono">3. offset_ms (Thời Gian Tương Đối)</span>
            <p className="text-slate-600 dark:text-slate-300">
              Lấy bằng hàm <code className="font-mono">millis()</code> nội bộ của chip (số mili-giây từ lúc bật nguồn). Không cần Internet vẫn đếm cực kỳ chính xác!
            </p>
          </div>
        </div>

        {/* Công thức nội suy */}
        <div className="p-4 rounded-xl bg-indigo-50/40 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900 text-xs space-y-2">
          <div className="font-bold text-indigo-900 dark:text-indigo-200">
            Nội Suy Thời Gian Thực (NTP Interpolation) Khi Có Mạng Lại:
          </div>
          <p className="text-slate-600 dark:text-slate-300 leading-relaxed font-mono">
            recorded_at = now_epoch_ms - (current_millis - record_offset_ms)
          </p>
          <p className="text-slate-600 dark:text-slate-300">
            👉 Ngay khi có mạng lại, ESP32 lấy giờ NTP hiện tại (<code className="font-mono">now_epoch_ms</code>), trừ ngược lại khoảng cách mili-giây đã trôi qua. Kết quả: <strong>Thời điểm đo của từng bản ghi offline chính xác đến từng giây!</strong>
          </p>
        </div>
      </section>

      {/* 3. GIẢI THUẬT CẮT TỈA TỆP NGUYÊN TỬ (TRIM_OLDEST) */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              3. Giải Thuật Cắt Tỉa File Nguyên Tử (trim_oldest): Chống Sập Nguồn Đột Ngột
            </h2>
            <p className="text-xs text-slate-500">Quy trình 5 bước trong offline_queue.cpp đảm bảo không bao giờ mất file khi cúp điện</p>
          </div>
        </div>

        {/* Sơ đồ 5 bước */}
        <div className="space-y-2 text-xs">
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 flex items-center gap-3">
            <span className="w-6 h-6 rounded-full bg-slate-200 dark:bg-slate-700 flex items-center justify-center font-bold text-slate-700 dark:text-slate-200 shrink-0">1</span>
            <div>
              <strong className="text-slate-800 dark:text-slate-200">Kiểm tra ngưỡng kịch trần:</strong>
              <span className="text-slate-600 dark:text-slate-300 ml-1">Khi <code className="font-mono">record_count &gt;= 1000</code>, kích hoạt cắt tỉa 100 dòng cũ nhất (<code className="font-mono">TRIM_BATCH_SIZE = 100</code>).</span>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 flex items-center gap-3">
            <span className="w-6 h-6 rounded-full bg-slate-200 dark:bg-slate-700 flex items-center justify-center font-bold text-slate-700 dark:text-slate-200 shrink-0">2</span>
            <div>
              <strong className="text-slate-800 dark:text-slate-200">Mở song song 2 file:</strong>
              <span className="text-slate-600 dark:text-slate-300 ml-1">Mở file gốc <code className="font-mono">/offline_queue.jsonl</code> ở mode đọc ("r") và tạo file tạm <code className="font-mono">/offline_queue.jsonl.tmp</code> ở mode ghi ("w").</span>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 flex items-center gap-3">
            <span className="w-6 h-6 rounded-full bg-slate-200 dark:bg-slate-700 flex items-center justify-center font-bold text-slate-700 dark:text-slate-200 shrink-0">3</span>
            <div>
              <strong className="text-slate-800 dark:text-slate-200">Lọc dòng theo con trỏ:</strong>
              <span className="text-slate-600 dark:text-slate-300 ml-1">Đọc từng dòng. 100 dòng đầu tiên bị <strong>BỎ QUA</strong>. Từ dòng 101 trở đi được ghi nguyên xi sang file tạm <code className="font-mono">.tmp</code>.</span>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 flex items-center gap-3">
            <span className="w-6 h-6 rounded-full bg-slate-200 dark:bg-slate-700 flex items-center justify-center font-bold text-slate-700 dark:text-slate-200 shrink-0">4</span>
            <div>
              <strong className="text-slate-800 dark:text-slate-200">Đóng và dọn dẹp bộ đệm:</strong>
              <span className="text-slate-600 dark:text-slate-300 ml-1">Gọi <code className="font-mono">dst.flush()</code> và đóng cả hai file để đảm bảo dữ liệu ghi trọn vẹn xuống Flash.</span>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex items-center gap-3">
            <span className="w-6 h-6 rounded-full bg-emerald-200 dark:bg-emerald-800 flex items-center justify-center font-bold text-emerald-800 dark:text-emerald-200 shrink-0">5</span>
            <div>
              <strong className="text-emerald-800 dark:text-emerald-200">Tráo đổi nguyên tử (Atomic Rename):</strong>
              <span className="text-slate-600 dark:text-slate-300 ml-1">Xóa file cũ bằng <code className="font-mono">LittleFS.remove()</code>, đổi tên file <code className="font-mono">.tmp</code> thành tên file chính thức bằng <code className="font-mono">LittleFS.rename()</code>.</span>
            </div>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-300 leading-relaxed border-l-4 border-indigo-500">
          💡 <strong>Tại sao an toàn khi mất điện đột ngột?</strong> Nếu đang copy ở bước 3 (mới chép đến dòng 500) mà nhà bị cúp điện phụt một cái: File gốc vẫn còn nguyên vẹn 1000 dòng! Lần sau bật lại hệ thống vẫn đọc bình thường, file tạm bị bỏ dở sẽ tự động được ghi đè dọn dẹp.
        </div>
      </section>

      {/* 4. MÁY TRẠNG THÁI BULK SYNC CHUNKING */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
            <Send className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              4. Máy Trạng Thái Bulk Sync Chunking (Đồng Bộ Bù Theo Khối)
            </h2>
            <p className="text-xs text-slate-500">Gom tối đa 100 dòng / khối, chờ ACK từ Server mới xóa bộ nhớ</p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-2">
            <div className="font-bold text-slate-700 dark:text-slate-300 flex items-center justify-between">
              <span>Trạng Thái 1</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 font-mono">IDLE</span>
            </div>
            <p className="text-slate-600 dark:text-slate-400">
              Chờ mạng. Khi MQTT Broker online trở lại → chuyển ngay sang <code className="font-mono text-blue-600">SENDING</code>.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-blue-50/50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 space-y-2">
            <div className="font-bold text-blue-700 dark:text-blue-300 flex items-center justify-between">
              <span>Trạng Thái 2</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-200 dark:bg-blue-800 font-mono">SENDING</span>
            </div>
            <p className="text-slate-600 dark:text-slate-300">
              Đọc 1 chunk (≤ 100 dòng, kích thước &lt; 6.5KB để vừa buffer MQTT 8KB). Publish lên topic <code className="font-mono">v1/controllers/{'{mac}'}/sync</code>.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-amber-50/50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 space-y-2">
            <div className="font-bold text-amber-700 dark:text-amber-300 flex items-center justify-between">
              <span>Trạng Thái 3</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-200 dark:bg-amber-800 font-mono">WAITING_ACK</span>
            </div>
            <p className="text-slate-600 dark:text-slate-300">
              Dừng lại chờ Backend xác nhận. Timeout 10 giây. Không gửi dồn dập tránh làm nghẽn đường truyền.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-emerald-50/50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 space-y-2">
            <div className="font-bold text-emerald-700 dark:text-emerald-300 flex items-center justify-between">
              <span>Trạng Thái 4</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-200 dark:bg-emerald-800 font-mono">XÓA & LẶP</span>
            </div>
            <p className="text-slate-600 dark:text-slate-300">
              Nhận gói <code className="font-mono">SYNC_ACK: ACCEPTED</code> → ESP32 xóa 100 dòng vừa gửi khỏi Flash. Lặp lại gửi chunk tiếp theo.
            </p>
          </div>
        </div>

        {/* Idempotency Card */}
        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
          <div className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2">
            <Database className="w-4 h-4 text-purple-600" />
            <span>Tính Bất Biến (Idempotency) Tại Backend PostgreSQL: Chống Nhân Đôi Tiền Điện</span>
          </div>
          <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
            Nếu ESP32 gửi xong 100 bản ghi nhưng mạng bị rớt đúng lúc Backend trả ACK → ESP32 sẽ gửi lại 100 bản ghi đó lần 2.  
            Tại tầng Database PostgreSQL, bảng dữ liệu sử dụng ràng buộc duy nhất <code className="font-mono font-bold text-purple-600">ON CONFLICT (controller_mac, boot_session_id, seq) DO NOTHING</code>. Bản ghi trùng lặp bị bỏ qua trong tích tắc, <strong>chống hoàn toàn hiện tượng nhân đôi số điện hay sai lệch lịch sử đo!</strong>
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
            <p className="text-xs text-slate-500">Các câu hỏi xoáy sâu về giải thuật đồng bộ và cách trả lời thuyết phục</p>
          </div>
        </div>

        <div className="space-y-3">
          <div className="p-4 rounded-xl bg-rose-50/40 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/50 space-y-2">
            <div className="text-xs font-bold text-rose-800 dark:text-rose-300">
              ❓ Câu hỏi 1: "Tại sao nhóm lại dùng định dạng JSON Lines (.jsonl) mà không dùng mảng JSON thông thường?"
            </div>
            <div className="text-xs text-slate-700 dark:text-slate-300 pl-4 border-l-2 border-rose-400 leading-relaxed">
              <strong>Trả lời:</strong> Dạ thưa thầy/cô, file JSON mảng bắt đầu bằng dấu ngoặc vuông '[' và kết thúc bằng ']'. Mỗi lần ghi thêm 1 bản ghi mới, vi điều khiển buộc phải đọc toàn bộ file lên RAM để parse, khiến RAM ESP32 bị tràn (OOM) ngay sau vài chục bản ghi. Với JSON Lines (.jsonl), mỗi dòng là 1 object độc lập kết thúc bằng '\n', nhóm em chỉ cần mở file ở chế độ append ('a') và in thêm 1 dòng xuống cuối, tốn đúng 0 byte RAM phụ và đọc theo cơ chế streaming cực kỳ tối ưu ạ!
            </div>
          </div>

          <div className="p-4 rounded-xl bg-rose-50/40 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/50 space-y-2">
            <div className="text-xs font-bold text-rose-800 dark:text-rose-300">
              ❓ Câu hỏi 2: "Khi đang thực hiện cắt tỉa file mà bị mất điện đột ngột thì file hàng đợi có bị hỏng hoặc mất trắng không?"
            </div>
            <div className="text-xs text-slate-700 dark:text-slate-300 pl-4 border-l-2 border-rose-400 leading-relaxed">
              <strong>Trả lời:</strong> Dạ hoàn toàn không ạ! Giải thuật trim_oldest của nhóm áp dụng kỹ thuật Thay thế Tệp Nguyên Tử (Atomic Temporary File Replacement): dữ liệu được lọc và ghi sang một file tạm (.tmp) trước. Chỉ khi file tạm ghi xong hoàn chỉnh, nhóm mới xóa file cũ và đổi tên file tạm thành file chính thức. Nếu mất điện giữa chừng, file gốc vẫn còn nguyên vẹn 100%, không bao giờ bị mất trắng dữ liệu ạ!
            </div>
          </div>
        </div>
      </section>

      {/* 6. NOTION PERSONAL NOTE BOX */}
      <section className="space-y-2">
        <RichNoteEditor
          noteKey={noteKey}
          title="Ghi Chú Cá Nhân Của Tôi Về JSONL & Bulk Sync"
          initialValue={personalNotes[noteKey] || ''}
          placeholder="Dùng các ngòi bút bên trên để ghi chép:
# So sánh .json vs .jsonl:
- .json mảng: phải đọc cả file vào RAM, dễ cháy OOM
- .jsonl: in nối đuôi 1 dòng tốn 0 byte RAM phụ
> 💡 [Mẹo thi]: FSM gồm 4 trạng thái: IDLE -> SENDING -> WAITING_ACK -> REMOVE_LINES"
          onSave={onSavePersonalNote}
          minHeight="min-h-[220px]"
        />
      </section>
    </div>
  );
};
