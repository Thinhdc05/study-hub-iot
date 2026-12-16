import React, { useEffect, useRef } from 'react';
import mermaid from 'mermaid';

interface MermaidViewerProps {
  darkMode: boolean;
}

export const MermaidViewer: React.FC<MermaidViewerProps> = ({ darkMode }) => {
  const containerRef = useRef<HTMLDivElement>(null);

  const mermaidChart = `
erDiagram
    ROLES ||--o{ USERS : "phân vai trò (1-N)"
    USERS ||--o{ REFRESH_TOKENS : "sở hữu phiên (1-N)"
    USERS ||--o{ SYSTEMS : "chủ sở hữu (1-N)"
    USERS ||--o{ PERMISSIONS : "được cấp quyền (1-N)"
    USERS ||--o{ DASHBOARD_CONFIGS : "tùy biến giao diện (1-N)"

    SYSTEMS ||--o{ SPACES : "chia thành phòng (1-N)"
    SYSTEMS ||--o{ RULES : "cấu hình luật (1-N)"
    SYSTEMS ||--o{ SEQUENCES : "tạo kịch bản (1-N)"
    SYSTEMS ||--o{ DASHBOARD_CONFIGS : "gán màn hình (1-N)"

    SPACES ||--o{ CONTROLLERS : "đặt gateway (1-N) [SET NULL]"
    SPACES ||--o{ DEVICES : "chứa thiết bị (1-N) [CASCADE]"

    CONTROLLERS ||--o{ DEVICES : "quản lý chân GPIO (1-N) [SET NULL]"
    CONTROLLERS ||--o{ OTA_LOGS : "lịch sử nạp (1-N)"

    DEVICE_TEMPLATES ||--o{ DEVICES : "khởi tạo từ mẫu (1-N) [SET NULL]"

    DEVICES ||--o{ TELEMETRY_LOGS : "bắn số đo (1-N) [CASCADE]"
    DEVICES ||--o{ ACTION_LOGS : "nhật ký bật tắt (1-N) [CASCADE]"
    DEVICES ||--o{ DAILY_ENERGY_USAGE : "chốt số tiền điện (1-N) [CASCADE]"
    DEVICES ||--o{ GUEST_TOKENS : "mã khách (1-N) [CASCADE]"

    SEQUENCES ||--o{ SEQUENCE_EXECUTIONS : "tiến trình chạy (1-N)"
    OTA_FIRMWARES ||--o{ OTA_LOGS : "phiên bản nạp (1-N)"
  `;

  useEffect(() => {
    mermaid.initialize({
      startOnLoad: false,
      theme: darkMode ? 'dark' : 'default',
      securityLevel: 'loose',
      er: {
        useMaxWidth: false,
      },
    });

    const renderChart = async () => {
      if (containerRef.current) {
        try {
          const id = `mermaid-erd-${Date.now()}`;
          const { svg } = await mermaid.render(id, mermaidChart);
          containerRef.current.innerHTML = svg;
        } catch (error) {
          console.error('Mermaid render error:', error);
        }
      }
    };

    renderChart();
  }, [darkMode, mermaidChart]);

  return (
    <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6 shadow-sm overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-4 pb-4 border-b border-slate-100 dark:border-slate-800">
        <div>
          <h3 className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <span>🗺️ Sơ Đồ Quan Hệ Khóa Ngoại (ERD Overview)</span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Sơ đồ tham khảo từ bản cũ, còn các bảng dự phòng và chưa có nhóm thông báo.
          </p>
        </div>

        {/* Legend */}
        <div className="flex items-center gap-3 text-[11px]">
          <span className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
            <span className="w-2.5 h-2.5 rounded bg-rose-500 inline-block"></span>
            <strong>CASCADE:</strong> Xóa cha thì con xóa theo
          </span>
          <span className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
            <span className="w-2.5 h-2.5 rounded bg-amber-500 inline-block"></span>
            <strong>SET NULL:</strong> Xóa cha thì con chuyển về rỗng
          </span>
        </div>
      </div>

      <div className="overflow-x-auto p-4 flex justify-center bg-slate-50/50 dark:bg-slate-950/50 rounded-lg">
        <div ref={containerRef} className="mermaid flex justify-center min-w-[700px]" />
      </div>
    </div>
  );
};

