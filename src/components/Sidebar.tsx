import React, { useState } from 'react';
import { 
  Plus, 
  MoreVertical, 
  ChevronRight, 
  ChevronDown, 
  FileText, 
  Layers, 
  Trash2, 
  Edit2, 
  FolderPlus,
  Table,
  Cpu,
  Radio,
  Workflow,
  HelpCircle,
  Code,
  Database,
  Scale,
  HardDrive,
  RefreshCw,
  GitCompare,
  GitBranch,
  Zap,
  BookOpen,
  X,
  GraduationCap
} from 'lucide-react';
import { DocTab } from '../types';

interface SidebarProps {
  tabs: DocTab[];
  activeTabId: string;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelectTab: (tabId: string) => void;
  onToggleExpand: (tabId: string) => void;
  onOpenAddTabModal: (parentId: string | null) => void;
  onDeleteTab: (tabId: string) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  tabs,
  activeTabId,
  mobileOpen,
  onCloseMobile,
  onSelectTab,
  onToggleExpand,
  onOpenAddTabModal,
  onDeleteTab,
}) => {
  const [menuOpenTabId, setMenuOpenTabId] = useState<string | null>(null);

  const getTabIcon = (tab: DocTab) => {
    switch (tab.viewType) {
      case 'databaseDesign': return <BookOpen className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />;
      case 'erd': return <Layers className="w-4 h-4 text-blue-500 shrink-0" />;
      case 'tables': return <Table className="w-4 h-4 text-emerald-500 shrink-0" />;
      case 'sqlVsNosql': return <Scale className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />;
      case 'esp32Hardware': return <Cpu className="w-4 h-4 text-amber-500 shrink-0" />;
      case 'esp32Mqtt': return <Radio className="w-4 h-4 text-indigo-500 shrink-0" />;
      case 'firmwareFileMap': return <FileText className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />;
      case 'deviceShadow': return <GitCompare className="w-4 h-4 text-sky-500 shrink-0" />;
      case 'offlineStorage': return <HardDrive className="w-4 h-4 text-emerald-500 shrink-0" />;
      case 'ringBufferSync': return <RefreshCw className="w-4 h-4 text-purple-500 shrink-0" />;
      case 'ruleEngine': return <Zap className="w-4 h-4 text-amber-500 shrink-0" />;
      case 'flywayMigration': return <GitBranch className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />;
      case 'techStack': return <Cpu className="w-4 h-4 text-purple-500 shrink-0" />;
      case 'mqtt': return <Radio className="w-4 h-4 text-amber-500 shrink-0" />;
      case 'flows': return <Workflow className="w-4 h-4 text-indigo-500 shrink-0" />;
      case 'viva': return <HelpCircle className="w-4 h-4 text-rose-500 shrink-0" />;
      case 'liveFix': return <Code className="w-4 h-4 text-cyan-500 shrink-0" />;
      case 'studyFlow': return <BookOpen className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />;
      case 'backendHandbook': return <GraduationCap className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />;
      default:
        if (tab.icon === 'workflow') return <Workflow className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />;
        if (tab.children && tab.children.length > 0) {
          return <Database className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />;
        }
        return <FileText className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />;
    }
  };

  const renderTabItem = (tab: DocTab, isChild = false) => {
    const hasChildren = tab.children && tab.children.length > 0;
    const isExpanded = tab.isExpanded ?? true;
    const isActive = activeTabId === tab.id;

    return (
      <div key={tab.id} className="space-y-0.5">
        <div
          className={`group relative flex items-center justify-between rounded-xl px-2.5 py-2 text-xs transition select-none ${
            isChild ? 'ml-4 pl-3 border-l-2 border-slate-200 dark:border-slate-800' : ''
          } ${
            isActive
              ? 'bg-blue-100 text-blue-900 font-semibold dark:bg-blue-950/80 dark:text-blue-200'
              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/60'
          }`}
        >
          {/* Main Clickable Area */}
          <div className="flex-1 min-w-0 flex items-center gap-2 mr-1">
            {/* Expand / Collapse Toggle for parent tabs */}
            {hasChildren ? (
              <button
                type="button"
                onClick={() => onToggleExpand(tab.id)}
                aria-label={isExpanded ? `Thu gọn ${tab.title}` : `Mở rộng ${tab.title}`}
                aria-expanded={isExpanded}
                className="p-0.5 -ml-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded transition"
              >
                {isExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
              </button>
            ) : isChild ? (
              <span className="w-1.5 h-1.5 rounded-full bg-slate-300 dark:bg-slate-600 shrink-0" />
            ) : null}

            <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-current={isActive ? 'page' : undefined} onClick={() => onSelectTab(tab.id)}>
              {getTabIcon(tab)}
              <span className="min-w-0">
                <span className="block truncate">{tab.title}</span>
                {tab.subtitle && <span className="mt-0.5 block text-[10px] text-slate-500 dark:text-slate-400">{tab.subtitle}</span>}
              </span>
            </button>
          </div>

          {/* Action Buttons: Add child tab [+] & Options [...] */}
          <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition shrink-0">
            {/* Nút thêm thẻ con trực tiếp vào thẻ này */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenAddTabModal(tab.id);
              }}
              title={`Thêm thẻ con vào "${tab.title}"`}
              className="p-1 rounded-md text-slate-500 hover:bg-blue-200/60 dark:hover:bg-blue-900/60 hover:text-blue-700 dark:hover:text-blue-300 transition"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>

            {/* Menu 3 chấm options cho thẻ tự tạo */}
            {!tab.isBuiltIn && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuOpenTabId(menuOpenTabId === tab.id ? null : tab.id);
                }}
                className="p-1 rounded-md text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition"
              >
                <MoreVertical className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Dropdown Menu for custom tabs */}
          {menuOpenTabId === tab.id && (
            <div className="absolute right-2 top-9 z-20 w-36 bg-white dark:bg-slate-800 rounded-xl shadow-lg border border-slate-200 dark:border-slate-700 py-1 text-xs animate-in fade-in">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenAddTabModal(tab.id);
                  setMenuOpenTabId(null);
                }}
                className="w-full px-3 py-1.5 flex items-center gap-2 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 text-left"
              >
                <FolderPlus className="w-3.5 h-3.5 text-blue-500" />
                <span>Thêm thẻ con</span>
              </button>

              <button
                onClick={(e) => {
                  e.stopPropagation();
                  if (window.confirm(`Bạn muốn xóa thẻ "${tab.title}"?`)) {
                    onDeleteTab(tab.id);
                  }
                  setMenuOpenTabId(null);
                }}
                className="w-full px-3 py-1.5 flex items-center gap-2 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-left"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa thẻ này</span>
              </button>
            </div>
          )}
        </div>

        {/* Render Nested Children if expanded */}
        {hasChildren && isExpanded && (
          <div className="space-y-0.5">
            {tab.children!.map((child) => renderTabItem(child, true))}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside id="study-sidebar" className={`study-sidebar ${mobileOpen ? 'study-sidebar--open' : ''} w-72 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col h-screen shrink-0 select-none`}>
      {/* Top Header matching Google Docs (Image 2) */}
      <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
        <h2 className="font-bold text-sm text-slate-800 dark:text-slate-100">
          Các thẻ trong tài liệu
        </h2>
        <div className="flex items-center gap-2">
          <button
            onClick={() => onOpenAddTabModal(null)}
            title="Tạo thêm thẻ cha mới"
            className="p-1 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition"
          >
            <Plus className="w-5 h-5" />
          </button>
          <button type="button" className="study-mobile-menu" aria-label="Đóng danh sách tài liệu" onClick={onCloseMobile}>
            <X size={19} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Tabs Tree List */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
        {tabs.map((tab) => renderTabItem(tab, false))}
      </div>

      {/* Footer Helper Text */}
      <div className="p-3 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-400 italic">
        Các tiêu đề mà bạn thêm vào tài liệu sẽ xuất hiện ở đây.
      </div>
    </aside>
  );
};
