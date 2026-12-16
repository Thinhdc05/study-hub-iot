import React from 'react';
import { Cpu, Radio, Workflow, HelpCircle, Code, CheckCircle2, ArrowRight } from 'lucide-react';

interface CurriculumViewProps {
  view: 'techStack' | 'mqtt' | 'flows' | 'viva' | 'liveFix';
}

export const CurriculumViews: React.FC<CurriculumViewProps> = ({ view }) => {
  if (view === 'techStack') {
    return (
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6 shadow-sm space-y-6">
        <div className="border-b border-slate-100 dark:border-slate-800 pb-4">
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
            <Cpu className="w-5 h-5 text-emerald-500" />
            <span>Tech Stack: Bộ Khung Công Nghệ (FE - BE - Firmware)</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Hiểu rõ ai làm việc gì và lý do tại sao lại lựa chọn công nghệ này.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 rounded-xl border border-blue-100 dark:border-blue-900/40 bg-blue-50/40 dark:bg-blue-950/20 space-y-3">
            <span className="text-xs font-bold text-blue-700 dark:text-blue-300 uppercase tracking-wider">
              1. Tầng Giao Diện (Frontend)
            </span>
            <h4 className="font-bold text-sm text-slate-900 dark:text-white">React 18 + Vite + TypeScript</h4>
            <ul className="text-xs text-slate-600 dark:text-slate-400 space-y-1.5 list-disc list-inside">
              <li><strong>SPA (Single Page App):</strong> Chuyển trang tức thì không bị nháy trắng.</li>
              <li><strong>TypeScript:</strong> Định kiểu chặt chẽ (Zero Any), tránh lỗi vặt.</li>
              <li><strong>Tailwind CSS:</strong> Dựng UI chuẩn đáp ứng (Responsive).</li>
              <li><strong>Zustand:</strong> Quản lý state toàn cục siêu nhẹ cho auth & device list.</li>
            </ul>
          </div>

          <div className="p-4 rounded-xl border border-emerald-100 dark:border-emerald-900/40 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-3">
            <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300 uppercase tracking-wider">
              2. Tầng Máy Chủ (Backend)
            </span>
            <h4 className="font-bold text-sm text-slate-900 dark:text-white">Spring Boot 3 + Java 21</h4>
            <ul className="text-xs text-slate-600 dark:text-slate-400 space-y-1.5 list-disc list-inside">
              <li><strong>Java 21 LTS:</strong> Hiệu năng cao, Virtual Threads tối ưu I/O.</li>
              <li><strong>Spring Security + JWT:</strong> Xác thực và phân quyền RBAC đa không gian.</li>
              <li><strong>Spring Data JPA:</strong> Quản lý truy vấn PostgreSQL tối ưu.</li>
              <li><strong>Flyway:</strong> Tự động hóa migration 16 bảng dữ liệu.</li>
            </ul>
          </div>

          <div className="p-4 rounded-xl border border-amber-100 dark:border-amber-900/40 bg-amber-50/40 dark:bg-amber-950/20 space-y-3">
            <span className="text-xs font-bold text-amber-700 dark:text-amber-300 uppercase tracking-wider">
              3. Tầng Thiết Bị (Firmware)
            </span>
            <h4 className="font-bold text-sm text-slate-900 dark:text-white">ESP32 + FreeRTOS + C++</h4>
            <ul className="text-xs text-slate-600 dark:text-slate-400 space-y-1.5 list-disc list-inside">
              <li><strong>Dual-core 240MHz:</strong> Chip vi điều khiển 32-bit siêu khỏe, giá rẻ.</li>
              <li><strong>FreeRTOS:</strong> Đa nhiệm preemptive tách biệt luồng mạng và sensor.</li>
              <li><strong>LittleFS Flash:</strong> Ổ cứng mini lưu cấu hình & luật ngoại tuyến.</li>
              <li><strong>Web LAN Cứu hộ:</strong> Nhúng HTML cứu hộ điều khiển trực tiếp cổng 80.</li>
            </ul>
          </div>
        </div>
      </div>
    );
  }

  if (view === 'mqtt') {
    return (
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6 shadow-sm space-y-6">
        <div className="border-b border-slate-100 dark:border-slate-800 pb-4">
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
            <Radio className="w-5 h-5 text-amber-500" />
            <span>Giao Thức MQTT & 5 Topic Xương Sống</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Mô hình Publisher / Subscriber qua Broker EMQX v5 và cấu trúc các kênh truyền tải.
          </p>
        </div>

        <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border-b border-slate-200 dark:border-slate-700 font-bold">
                <th className="py-3 px-4">Tên Topic Trong Code</th>
                <th className="py-3 px-4">Chiều Dữ Liệu</th>
                <th className="py-3 px-4">Định Dạng Payload</th>
                <th className="py-3 px-4">Ý Nghĩa Sống Còn</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              <tr className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                <td className="py-3 px-4 font-mono font-bold text-blue-600 dark:text-blue-400">v1/controllers/{'{mac}'}/command</td>
                <td className="py-3 px-4 font-bold text-amber-600 dark:text-amber-400">Backend ➔ ESP32</td>
                <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-400">{'{"pin": 18, "state": "HIGH"}'}</td>
                <td className="py-3 px-4 text-slate-700 dark:text-slate-300">Lệnh điều khiển bật/tắt rơ-le từ Web xuống thiết bị.</td>
              </tr>
              <tr className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                <td className="py-3 px-4 font-mono font-bold text-blue-600 dark:text-blue-400">v1/controllers/{'{mac}'}/config</td>
                <td className="py-3 px-4 font-bold text-amber-600 dark:text-amber-400">Backend ➔ ESP32</td>
                <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-400">{'{"devices":[...], "rules":[...]}'}</td>
                <td className="py-3 px-4 text-slate-700 dark:text-slate-300">Đồng bộ danh sách chân cắm và các Luật tự động lưu vào Flash.</td>
              </tr>
              <tr className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                <td className="py-3 px-4 font-mono font-bold text-emerald-600 dark:text-emerald-400">v1/controllers/{'{mac}'}/telemetry</td>
                <td className="py-3 px-4 font-bold text-indigo-600 dark:text-indigo-400">ESP32 ➔ Backend</td>
                <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-400">{'{"temperature": 29.5, "power": "ON"}'}</td>
                <td className="py-3 px-4 text-slate-700 dark:text-slate-300">Báo cáo số đo cảm biến và xác nhận trạng thái rơ-le thực tế.</td>
              </tr>
              <tr className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                <td className="py-3 px-4 font-mono font-bold text-rose-600 dark:text-rose-400">v1/controllers/{'{mac}'}/status</td>
                <td className="py-3 px-4 font-bold text-indigo-600 dark:text-indigo-400">ESP32 ➔ Backend</td>
                <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-400">{'{"status":"BIRTH" | "OFFLINE"}'}</td>
                <td className="py-3 px-4 text-slate-700 dark:text-slate-300">Gói tin BIRTH khi khởi động và Di chúc LWT khi mất điện đột ngột.</td>
              </tr>
              <tr className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                <td className="py-3 px-4 font-mono font-bold text-purple-600 dark:text-purple-400">v1/controllers/{'{mac}'}/ota</td>
                <td className="py-3 px-4 font-bold text-amber-600 dark:text-amber-400">Backend ➔ ESP32</td>
                <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-400">{'{"version":"V1.2.0","url":"https://..."}'}</td>
                <td className="py-3 px-4 text-slate-700 dark:text-slate-300">Gửi thông báo cập nhật firmware không dây qua mạng.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // Views for flows, viva, liveFix
  return (
    <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-8 shadow-sm text-center space-y-4">
      <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
        <Workflow className="w-6 h-6" />
      </div>
      <h3 className="font-extrabold text-lg text-slate-900 dark:text-white">
        Chương Này Đã Được Chuẩn Bị Trong Defense Vault
      </h3>
      <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
        Toàn bộ nội dung chi tiết đã được biên soạn sẵn trong các file <code>dev-notes/defense_vault/</code>. Trong các buổi học tiếp theo, Thầy sẽ giảng sâu từng phần và tích hợp trực tiếp vào Hub này!
      </p>
    </div>
  );
};

