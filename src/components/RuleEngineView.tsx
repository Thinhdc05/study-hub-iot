import React from 'react';
import { 
  Zap, 
  Cpu, 
  Flame, 
  ShieldAlert, 
  CheckCircle2, 
  Layers, 
  HelpCircle, 
  FileCode, 
  Clock, 
  Activity, 
  TrendingUp,
  Server,
  Workflow
} from 'lucide-react';
import { RichNoteEditor } from './RichNoteEditor';

interface RuleEngineViewProps {
  personalNotes: Record<string, string>;
  onSavePersonalNote: (key: string, note: string) => void;
}

export const RuleEngineView: React.FC<RuleEngineViewProps> = ({
  personalNotes,
  onSavePersonalNote,
}) => {
  const noteKey = 'view_note_rule_engine';

  return (
    <div className="space-y-8 animate-in fade-in duration-300 pb-16">
      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-amber-600 via-orange-600 to-rose-700 p-8 text-white shadow-xl">
        <div className="relative z-10">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/20 backdrop-blur-md text-xs font-semibold mb-4 border border-white/20">
            <Workflow className="w-4 h-4 text-amber-200" />
            <span>BỘ NÃO TỰ ĐỘNG HÓA & BẢO VỆ PHẦN CỨNG CHỐNG CHÁY NỔ</span>
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">
            Động Cơ Luật (Rule Engine): Hysteresis, Cooldown & Edge Triggering
          </h1>
          <p className="mt-3 text-base text-amber-100 max-w-3xl leading-relaxed">
            Giải thuật cốt lõi giúp hệ thống tự động hóa vận hành êm ái: Ngăn chặn thảm họa rơ-le "bắn liên thanh" 
            gây nổ máy nén điều hòa, và sự đồng bộ thuật toán toán học 100% đối xứng giữa Spring Boot và ESP32.
          </p>
        </div>
        <div className="absolute -right-8 -bottom-8 w-64 h-64 rounded-full bg-white/10 blur-2xl pointer-events-none" />
      </div>

      {/* 1. VÍ VON ĐỜI THƯỜNG & THẢM HỌA BẮN LIÊN THANH */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
            <Flame className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              1. Thảm Họa "Bắn Liên Thanh" Nếu Không Có Hysteresis & Cooldown
            </h2>
            <p className="text-xs text-slate-500">Vì sao một câu lệnh IF-THEN ngây thơ có thể làm nổ tung điều hòa và cháy rơ-le?</p>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-rose-50/60 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/60 space-y-3">
          <div className="font-bold text-rose-800 dark:text-rose-300 text-xs uppercase tracking-wider">
            Kịch Bản Sự Cố Khi Nhiệt Độ Phòng Dao Động Quanh Ngưỡng 30.0°C:
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
            <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800">
              <span className="text-slate-400 block font-mono">Giây thứ 0: 30.1°C</span>
              <span className="font-bold text-emerald-600">Rơ-le BẬT quạt!</span>
            </div>
            <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800">
              <span className="text-slate-400 block font-mono">Giây thứ 2: 29.9°C</span>
              <span className="font-bold text-rose-600">Rơ-le TẮT quạt!</span>
            </div>
            <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800">
              <span className="text-slate-400 block font-mono">Giây thứ 4: 30.05°C</span>
              <span className="font-bold text-emerald-600">Rơ-le BẬT quạt!</span>
            </div>
            <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800">
              <span className="text-slate-400 block font-mono">Giây thứ 6: 29.95°C</span>
              <span className="font-bold text-rose-600">Rơ-le TẮT quạt!</span>
            </div>
          </div>
          <p className="text-xs text-rose-900 dark:text-rose-200 leading-relaxed">
            💥 <strong>Hậu quả vật lý tàn khốc:</strong> Rơ-le cơ học nhảy "Tạch - Tạch" liên thanh. Mỗi lần ngắt dòng 220V sinh ra <strong>Tia lửa hồ quang (Arcing)</strong> làm dính cháy tiếp điểm. Máy nén điều hòa bị ép khởi động khi chưa kịp xả áp gas $\rightarrow$ <strong>Cháy mô-tơ hoặc nhảy aptomat tổng sau 5 phút!</strong>
          </p>
        </div>
      </section>

      {/* 2. BỘ BA LÁ CHẮN THUẬT TOÁN */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              2. Bộ Ba "Lá Chắn" Thuật Toán Trong Dự Án Của Bạn
            </h2>
            <p className="text-xs text-slate-500">Hysteresis (Dải trễ), Cooldown (Nghỉ ép buộc) và Edge Triggering (Cạnh lên)</p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Lá chắn 1: Hysteresis */}
          <div className="p-5 rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/20 dark:bg-amber-950/20 space-y-2.5 text-xs">
            <div className="font-bold text-amber-800 dark:text-amber-300 text-sm flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4 text-amber-600" />
              <span>1. Dải Trễ (Hysteresis - h)</span>
            </div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Tạo một vùng đệm an toàn quanh ngưỡng (30.0°C, h = 1.0°C):
            </p>
            <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 font-mono text-[11px] space-y-1 text-slate-700 dark:text-slate-300 border border-amber-200 dark:border-amber-800">
              <div>• Muốn BẬT: Nhiệt độ ≥ 30 + 1 = <strong className="text-emerald-600">31.0°C</strong></div>
              <div>• Muốn TẮT: Nhiệt độ ≤ 30 - 1 = <strong className="text-rose-600">29.0°C</strong></div>
              <div className="text-[10px] text-amber-600 dark:text-amber-400">• Vùng 29°C..31°C: GIỮ NGUYÊN!</div>
            </div>
            <p className="text-slate-500 text-[11px]">
              Loại bỏ hoàn toàn dao động nhiễu của cảm biến.
            </p>
          </div>

          {/* Lá chắn 2: Cooldown */}
          <div className="p-5 rounded-xl border border-blue-200 dark:border-blue-900/50 bg-blue-50/20 dark:bg-blue-950/20 space-y-2.5 text-xs">
            <div className="font-bold text-blue-800 dark:text-blue-300 text-sm flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-blue-600" />
              <span>2. Nghỉ Ép Buộc (Cooldown)</span>
            </div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Khóa cứng trạng thái trong thời gian <code className="font-mono text-blue-600">cooldownSeconds</code> (ví dụ: 120s):
            </p>
            <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 font-mono text-[11px] space-y-1 text-slate-700 dark:text-slate-300 border border-blue-200 dark:border-blue-800">
              <div>now - last_triggered &gt;= 120s</div>
              <div className="text-[10px] text-blue-600 dark:text-blue-400">• Chưa đủ 120s: BỎ QUA lệnh mới!</div>
            </div>
            <p className="text-slate-500 text-[11px]">
              Cho động cơ xả áp suất gas và tiếp điểm rơ-le tản nhiệt an toàn.
            </p>
          </div>

          {/* Lá chắn 3: Edge Triggering */}
          <div className="p-5 rounded-xl border border-purple-200 dark:border-purple-900/50 bg-purple-50/20 dark:bg-purple-950/20 space-y-2.5 text-xs">
            <div className="font-bold text-purple-800 dark:text-purple-300 text-sm flex items-center gap-1.5">
              <Activity className="w-4 h-4 text-purple-600" />
              <span>3. Cạnh Lên (Edge Triggering)</span>
            </div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Chỉ phát lệnh khi trạng thái chuyển từ <code className="font-mono text-purple-600">false → true</code>:
            </p>
            <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 font-mono text-[11px] space-y-1 text-slate-700 dark:text-slate-300 border border-purple-200 dark:border-purple-800">
              <div>Phòng 35°C suốt 4 tiếng:</div>
              <div className="text-[10px] text-purple-600 dark:text-purple-400">• Bắn duy nhất 1 lệnh lúc vượt ngưỡng!</div>
              <div className="text-[10px] text-slate-400">• Các lần sau: UNCHANGED (Bỏ qua)</div>
            </div>
            <p className="text-slate-500 text-[11px]">
              Chống nghẽn đường truyền và spam MQTT Broker EMQX.
            </p>
          </div>
        </div>
      </section>

      {/* 3. SỰ ĐỒNG BỘ ĐỐI XỨNG: CLOUD VS EDGE */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
            <FileCode className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              3. Sự Đồng Bộ Hoàn Hảo: Cùng 1 Giải Thuật Trên Cả Java & C++
            </h2>
            <p className="text-xs text-slate-500">Cloud chạy khi online; ESP32 tự động tiếp quản chạy độc lập khi mất mạng</p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Cloud Java */}
          <div className="p-4 rounded-xl bg-slate-950 text-slate-200 font-mono text-xs space-y-2 border border-slate-800">
            <div className="flex items-center justify-between text-indigo-400 border-b border-slate-800 pb-2">
              <span className="font-bold">Backend: RuleEvaluatorServiceImpl.java</span>
              <span className="text-[11px] text-slate-400">L44-L86</span>
            </div>
            <pre className="overflow-x-auto text-[11px] text-slate-300 leading-relaxed">{`// 1. Tính toán Hysteresis:
case GT, GTE -> wasActive
    ? value >= threshold - hysteresis
    : compare(operator, value, threshold + hysteresis);

// 2. Chỉ bắn ở Cạnh Lên (Rising Edge):
if (Objects.equals(rule.getLastConditionState(), current)) {
    continue; // UNCHANGED -> Bỏ qua
}
rule.setLastConditionState(current);

// 3. Kiểm tra Cooldown:
if (current && isCooldownElapsed(rule.getLastTriggeredAt(), 
                                rule.getCooldownSeconds(), now)) {
    ruleActionExecutor.execute(rule);
    rule.setLastTriggeredAt(Timestamp.from(now));
}`}</pre>
          </div>

          {/* Edge C++ */}
          <div className="p-4 rounded-xl bg-slate-950 text-slate-200 font-mono text-xs space-y-2 border border-slate-800">
            <div className="flex items-center justify-between text-amber-400 border-b border-slate-800 pb-2">
              <span className="font-bold">Firmware ESP32: rule_logic.h</span>
              <span className="text-[11px] text-slate-400">L66-L113</span>
            </div>
            <pre className="overflow-x-auto text-[11px] text-slate-300 leading-relaxed">{`// 1. Công thức toán học đối xứng trên chip:
case Operator::GT:
case Operator::GTE:
    return was_active ? value >= threshold - hysteresis 
                      : compare(op, value, threshold + hysteresis);

// 2. Phát hiện Cạnh Lên:
if (state.has_state && state.last_state == current) {
    return Outcome::UNCHANGED;
}

// 3. Kiểm tra Cooldown:
if (!is_cooldown_elapsed(state, cooldown_seconds, now_ms)) {
    return Outcome::COOLDOWN;
}

// 4. Nếu mất mạng: Tự kích hoạt rơ-le cục bộ!
return edge_active ? Outcome::FIRED : Outcome::SHADOW_FIRED;`}</pre>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900 text-xs text-indigo-900 dark:text-indigo-200 leading-relaxed">
          🎯 <strong>Chế độ STANDBY vs ACTIVE:</strong> Khi có mạng, Cloud chạy rule và bắn MQTT. ESP32 chạy ở chế độ <code className="font-mono">STANDBY</code> (nó vẫn theo dõi trạng thái và cooldown ngầm để nếu router bị rút điện đột ngột, ESP32 chuyển sang <code className="font-mono">ACTIVE</code> mà không hề bị lệch pha hay bắn trùng lặp!).
        </div>
      </section>

      {/* 4. CẤU TRÚC BẢNG CSDL RULES */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-purple-500/10 text-purple-600 dark:text-purple-400">
            <Layers className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              4. Cấu Trúc Bảng Database: rules Trong PostgreSQL
            </h2>
            <p className="text-xs text-slate-500">Toàn bộ trường dữ liệu phục vụ tự động hóa và đồng bộ trạm biên</p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-slate-700 dark:text-slate-300">
                <th className="p-2.5 font-semibold">Tên Cột</th>
                <th className="p-2.5 font-semibold">Kiểu Dữ Liệu</th>
                <th className="p-2.5 font-semibold">Ý Nghĩa Sống Còn</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-600 dark:text-slate-300">
              <tr>
                <td className="p-2.5 font-mono font-bold text-blue-600">condition</td>
                <td className="p-2.5 font-mono">JSONB</td>
                <td className="p-2.5">Lưu điều kiện: <code className="font-mono">{"{deviceId, metric: 'temperature', operator: 'GT', threshold: 30.0}"}</code></td>
              </tr>
              <tr>
                <td className="p-2.5 font-mono font-bold text-purple-600">action</td>
                <td className="p-2.5 font-mono">JSONB</td>
                <td className="p-2.5">Lưu hành động: <code className="font-mono">{"{deviceId, command: {state: 'ON'}}"}</code></td>
              </tr>
              <tr>
                <td className="p-2.5 font-mono font-bold text-amber-600">hysteresis</td>
                <td className="p-2.5 font-mono">FLOAT</td>
                <td className="p-2.5">Độ lệch đệm quanh threshold (ví dụ: <code className="font-mono">1.0</code>). Null = không dùng.</td>
              </tr>
              <tr>
                <td className="p-2.5 font-mono font-bold text-emerald-600">cooldown_seconds</td>
                <td className="p-2.5 font-mono">INT (default 0)</td>
                <td className="p-2.5">Thời gian đóng băng nghỉ ngơi sau mỗi lần bắn lệnh (ví dụ: <code className="font-mono">120</code> giây).</td>
              </tr>
              <tr>
                <td className="p-2.5 font-mono font-bold text-indigo-600">sync_to_edge</td>
                <td className="p-2.5 font-mono">BOOLEAN</td>
                <td className="p-2.5">Bật = Đẩy cấu hình luật xuống file <code className="font-mono">rules_offline.json</code> trên ESP32 để chạy khi mất mạng.</td>
              </tr>
              <tr>
                <td className="p-2.5 font-mono font-bold text-rose-600">last_condition_state</td>
                <td className="p-2.5 font-mono">BOOLEAN</td>
                <td className="p-2.5">Lưu trạng thái lần trước để nhận diện <strong>Cạnh Lên (Rising Edge)</strong>, chỉ bắn 1 lần.</td>
              </tr>
              <tr>
                <td className="p-2.5 font-mono font-bold text-slate-600">last_triggered_at</td>
                <td className="p-2.5 font-mono">TIMESTAMP</td>
                <td className="p-2.5">Mốc thời gian kích hoạt gần nhất để tính toán điều kiện Cooldown.</td>
              </tr>
            </tbody>
          </table>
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
            <p className="text-xs text-slate-500">Cách trả lời chuẩn mực khi hội đồng xoáy sâu vào cơ chế tự động hóa</p>
          </div>
        </div>

        <div className="space-y-3">
          <div className="p-4 rounded-xl bg-rose-50/40 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/50 space-y-2">
            <div className="text-xs font-bold text-rose-800 dark:text-rose-300">
              ❓ Câu hỏi 1: "Nhiệt độ phòng dao động 29.9°C rồi 30.0°C liên tục, hệ thống có làm rơ-le bật tắt liên thanh gây nổ máy nén không?"
            </div>
            <div className="text-xs text-slate-700 dark:text-slate-300 pl-4 border-l-2 border-rose-400 leading-relaxed">
              <strong>Trả lời:</strong> Dạ thưa thầy/cô, hệ thống của nhóm em có 3 tầng phòng vệ: 1) <strong>Dải trễ Hysteresis</strong> tạo vùng Deadband (nhiệt độ phải vượt 31°C mới bật, hạ dưới 29°C mới tắt); 2) <strong>Thời gian Cooldown</strong> ép động cơ nghỉ ít nhất 120 giây sau mỗi lần kích hoạt; 3) <strong>Phát hiện Cạnh lên (Edge Triggering)</strong> chỉ bắn lệnh 1 lần duy nhất lúc chuyển từ false sang true, tuyệt đối không bị bật tắt liên thanh ạ!
            </div>
          </div>

          <div className="p-4 rounded-xl bg-rose-50/40 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/50 space-y-2">
            <div className="text-xs font-bold text-rose-800 dark:text-rose-300">
              ❓ Câu hỏi 2: "Khi nhà bị mất mạng Wi-Fi ngoài thì luật tự động có chạy được không?"
            </div>
            <div className="text-xs text-slate-700 dark:text-slate-300 pl-4 border-l-2 border-rose-400 leading-relaxed">
              <strong>Trả lời:</strong> Dạ hoàn toàn chạy bình thường ạ! Nhóm em có trường <code className="font-mono">sync_to_edge = true</code>. Các luật khẩn cấp được đồng bộ xuống file <code className="font-mono">rules_offline.json</code> trên bộ nhớ Flash LittleFS của ESP32. Khi mất mạng, ESP32 chuyển từ chế độ STANDBY sang ACTIVE và tự chạy giải thuật Rule Engine nội bộ ngay trên chip mà không cần Cloud ạ!
            </div>
          </div>
        </div>
      </section>

      {/* 6. BỘ CÔNG CỤ TỰ NOTE NÂNG CẤP VỚI "CHỌN NGÒI BÚT" */}
      <section className="space-y-2">
        <RichNoteEditor
          noteKey={noteKey}
          title="Ghi Chú Cá Nhân Của Tôi Về Rule Engine & Hysteresis"
          initialValue={personalNotes[noteKey] || ''}
          placeholder="Dùng các ngòi bút bên trên để ghi chép:
# Nhớ công thức Hysteresis:
- Đang Tắt: value >= threshold + h
- Đang Bật: value >= threshold - h
> 💡 [Mẹo thi]: Hội đồng hay hỏi về máy nén điều hòa và tia lửa hồ quang rơ-le!"
          onSave={onSavePersonalNote}
          minHeight="min-h-[220px]"
        />
      </section>
    </div>
  );
};
