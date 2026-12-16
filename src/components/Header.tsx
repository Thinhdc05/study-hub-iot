import React, { useRef } from 'react';
import { Download, Upload, RotateCcw, Moon, Sun, Menu } from 'lucide-react';

interface HeaderProps {
  darkMode: boolean;
  setDarkMode: (val: boolean) => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onExportData: () => void;
  onImportData: (jsonData: string) => void;
  onResetToDefault: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  darkMode,
  setDarkMode,
  sidebarOpen,
  onToggleSidebar,
  onExportData,
  onImportData,
  onResetToDefault,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      if (content) {
        onImportData(content);
      }
    };
    reader.readAsText(file);
    // Reset file input so user can re-import same file if needed
    e.target.value = '';
  };

  return (
    <header className="h-14 border-b border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 backdrop-blur px-3 sm:px-6 flex items-center justify-between shrink-0 sticky top-0 z-10">
      <div className="flex items-center gap-3 min-w-0">
        <button type="button" className="study-mobile-menu" aria-label="Mở danh sách tài liệu" aria-controls="study-sidebar" aria-expanded={sidebarOpen} onClick={onToggleSidebar}>
          <Menu size={20} aria-hidden="true" />
        </button>
        <span className="flex h-2 w-2 relative">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
          <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
        </span>
        <span className="truncate text-xs font-semibold text-slate-700 dark:text-slate-300">
          UPJ Study Hub
        </span>
      </div>

      <div className="flex items-center gap-2">
        {/* Hidden File Input for Import */}
        <input
          type="file"
          ref={fileInputRef}
          onChange={handleFileChange}
          accept=".json"
          className="hidden"
        />

        {/* Action: Export JSON */}
        <button
          onClick={onExportData}
          title="Tải về file JSON lưu trữ toàn bộ ghi chú của bạn"
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 transition"
        >
          <Download className="w-3.5 h-3.5 text-blue-500" />
          <span className="hidden lg:inline">Xuất Backup</span>
        </button>

        {/* Action: Import JSON */}
        <button
          onClick={() => fileInputRef.current?.click()}
          title="Nạp lại file backup JSON đã lưu trước đó"
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 transition"
        >
          <Upload className="w-3.5 h-3.5 text-indigo-500" />
          <span className="hidden lg:inline">Nhập Backup</span>
        </button>

        {/* Action: Reset to Default */}
        <button
          onClick={onResetToDefault}
          title="Khôi phục lại dữ liệu bài giảng gốc của Thầy"
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 transition"
        >
          <RotateCcw className="w-3.5 h-3.5 text-amber-500" />
          <span className="hidden lg:inline">Khôi phục gốc</span>
        </button>

        <div className="h-4 w-[1px] bg-slate-200 dark:bg-slate-700 mx-1" />

        {/* Dark / Light Mode Toggle */}
        <button
          onClick={() => setDarkMode(!darkMode)}
          title={darkMode ? 'Chuyển sang Giao diện Sáng' : 'Chuyển sang Giao diện Tối'}
          className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
        >
          {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-600" />}
        </button>
      </div>
    </header>
  );
};

