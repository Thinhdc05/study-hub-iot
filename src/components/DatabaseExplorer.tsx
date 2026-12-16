import React, { useState, useEffect } from 'react';
import { 
  Key, 
  Link, 
  HelpCircle, 
  Edit3, 
  Check, 
  X, 
  Table as TableIcon, 
  Sparkles,
  Layers,
  ChevronDown,
  ChevronUp,
  Bookmark
} from 'lucide-react';
import { DbTable, DbCluster } from '../types';
import { MermaidViewer } from './MermaidViewer';

interface DatabaseExplorerProps {
  initialTab?: 'erd' | 'tables';
  tables: Record<string, DbTable>;
  clusters: DbCluster[];
  darkMode: boolean;
  onUpdateTable: (tableName: string, updatedTable: DbTable) => void;
  personalNotes: Record<string, string>;
  onSavePersonalNote: (key: string, note: string) => void;
}

export const DatabaseExplorer: React.FC<DatabaseExplorerProps> = ({
  initialTab = 'erd',
  tables,
  clusters,
  darkMode,
  onUpdateTable,
  personalNotes,
  onSavePersonalNote,
}) => {
  const [activeTab, setActiveTab] = useState<'erd' | 'tables'>(initialTab);
  const [selectedClusterId, setSelectedClusterId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState<string>('');

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);
  const [editingTipTable, setEditingTipTable] = useState<string | null>(null);
  const [tempTipText, setTempTipText] = useState<string>('');

  const [editingNoteKey, setEditingNoteKey] = useState<string | null>(null);
  const [tempNoteText, setTempNoteText] = useState<string>('');

  const [collapsedTables, setCollapsedTables] = useState<Record<string, boolean>>({});

  const toggleTableCollapse = (name: string) => {
    setCollapsedTables((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  // Filter tables by cluster and search term
  const filteredTables = Object.values(tables).filter((table) => {
    const matchesCluster = selectedClusterId ? table.clusterId === selectedClusterId : true;
    const matchesSearch = searchTerm
      ? table.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        table.vietnameseName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        table.fields.some((f) => f.name.toLowerCase().includes(searchTerm.toLowerCase()))
      : true;
    return matchesCluster && matchesSearch;
  });

  const handleStartEditTip = (tableName: string, currentTip: string) => {
    setEditingTipTable(tableName);
    setTempTipText(currentTip || '');
  };

  const handleSaveTip = (tableName: string) => {
    const table = tables[tableName];
    if (table) {
      onUpdateTable(tableName, { ...table, defenseGrillTip: tempTipText });
    }
    setEditingTipTable(null);
  };

  const handleStartEditNote = (key: string, currentNote: string) => {
    setEditingNoteKey(key);
    setTempNoteText(currentNote || '');
  };

  const handleSaveNote = (key: string) => {
    onSavePersonalNote(key, tempNoteText);
    setEditingNoteKey(null);
  };

  return (
    <div className="space-y-6">
      {/* Top Banner & Tab Switcher */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
            <span>Tra cứu lược đồ CSDL bản cũ</span>
            <span className="text-xs px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-300 font-mono font-bold">
              {Object.keys(tables).length} bảng
            </span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Bản này còn các bảng dự phòng và chưa có nhóm thông báo. Lược đồ 18 bảng nằm ở mục Thiết kế CSDL toàn hệ thống.
          </p>
        </div>

        <div className="flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
          <button
            onClick={() => setActiveTab('erd')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              activeTab === 'erd'
                ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            📊 Sơ Đồ ERD
          </button>
          <button
            onClick={() => setActiveTab('tables')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              activeTab === 'tables'
                ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            📖 Bảng và cột
          </button>
        </div>
      </div>

      {/* ERD TAB */}
      {activeTab === 'erd' && (
        <div className="space-y-6">
          <MermaidViewer darkMode={darkMode} />
        </div>
      )}

      {/* TABLES TAB */}
      {activeTab === 'tables' && (
        <div className="space-y-6">
          {/* Cluster Filter Buttons & Search Input */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setSelectedClusterId(null)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                  selectedClusterId === null
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50'
                }`}
              >
                Tất cả ({Object.keys(tables).length})
              </button>
              {clusters.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setSelectedClusterId(c.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition flex items-center gap-1.5 ${
                    selectedClusterId === c.id
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <span>{c.vietnameseName.split(':')[1] || c.vietnameseName}</span>
                  <span className={`text-[10px] px-1 rounded-full ${selectedClusterId === c.id ? 'bg-blue-700' : 'bg-slate-100 dark:bg-slate-700'}`}>
                    {c.tableCount}
                  </span>
                </button>
              ))}
            </div>

            {/* Local Search Input */}
            <div className="w-full sm:w-64">
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="🔍 Tìm nhanh bảng, trường..."
                className="w-full text-xs px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 outline-none focus:border-blue-500"
              />
            </div>
          </div>

          {/* Tables List */}
          <div className="space-y-6">
            {filteredTables.map((table) => {
              const cluster = clusters.find((c) => c.id === table.clusterId);
              const isCollapsed = collapsedTables[table.name] ?? false;
              const tableNoteKey = `table_note_${table.name}`;
              const currentTableNote = personalNotes[tableNoteKey] || '';

              return (
                <div
                  key={table.name}
                  className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden transition"
                >
                  {/* Table Header Bar */}
                  <div className="p-5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-slate-50 to-white dark:from-slate-900 dark:to-slate-900/60">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold">
                        <TableIcon className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="font-bold text-base text-slate-900 dark:text-white font-mono">
                            {table.name}
                          </h3>
                          <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                            ({table.vietnameseName})
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {cluster?.vietnameseName} • {table.description}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => toggleTableCollapse(table.name)}
                        className="p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition"
                        title={isCollapsed ? 'Mở rộng bảng' : 'Thu gọn bảng'}
                      >
                        {isCollapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {!isCollapsed && (
                    <div className="p-5 space-y-5">
                      {/* Defense Grill Tip (Hội Đồng Sẽ Hỏi Gì?) */}
                      <div className="p-4 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/50">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300 font-bold text-xs">
                            <HelpCircle className="w-4 h-4 text-amber-600" />
                            <span>HỘI ĐỒNG PHẢN BIỆN THƯỜNG HỎI VẶN:</span>
                          </div>
                          {editingTipTable !== table.name && (
                            <button
                              onClick={() => handleStartEditTip(table.name, table.defenseGrillTip || '')}
                              className="text-[11px] text-amber-700 dark:text-amber-400 hover:underline flex items-center gap-1 font-medium"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>Sửa câu hỏi & mẹo</span>
                            </button>
                          )}
                        </div>

                        {editingTipTable === table.name ? (
                          <div className="mt-2 space-y-2">
                            <textarea
                              value={tempTipText}
                              onChange={(e) => setTempTipText(e.target.value)}
                              rows={3}
                              className="w-full text-xs p-2.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-amber-500"
                              placeholder="Nhập câu hỏi và câu trả lời ăn điểm..."
                            />
                            <div className="flex items-center gap-2 justify-end">
                              <button
                                onClick={() => setEditingTipTable(null)}
                                className="px-2.5 py-1 text-xs rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 flex items-center gap-1"
                              >
                                <X className="w-3 h-3" /> Hủy
                              </button>
                              <button
                                onClick={() => handleSaveTip(table.name)}
                                className="px-2.5 py-1 text-xs rounded bg-amber-600 text-white flex items-center gap-1 font-medium"
                              >
                                <Check className="w-3 h-3" /> Lưu câu trả lời
                              </button>
                            </div>
                          </div>
                        ) : (
                          <p className="text-xs text-amber-900 dark:text-amber-200/90 mt-1.5 leading-relaxed">
                            {table.defenseGrillTip || 'Chưa có câu hỏi phản biện mẫu.'}
                          </p>
                        )}
                      </div>

                      {/* Personal Notion-like Note Pad for Table */}
                      <div className="p-3.5 rounded-xl bg-blue-50/50 dark:bg-slate-800/60 border border-blue-100 dark:border-slate-700/60">
                        <div className="flex items-center justify-between text-xs font-semibold text-blue-900 dark:text-blue-300 mb-1.5">
                          <span className="flex items-center gap-1.5">
                            <Bookmark className="w-3.5 h-3.5 text-blue-600" />
                            <span>Ghi chú cá nhân của tôi về bảng này (Notion Note):</span>
                          </span>
                          {editingNoteKey !== tableNoteKey && (
                            <button
                              onClick={() => handleStartEditNote(tableNoteKey, currentTableNote)}
                              className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>{currentTableNote ? 'Sửa ghi chú' : '+ Thêm ghi chú của tôi'}</span>
                            </button>
                          )}
                        </div>

                        {editingNoteKey === tableNoteKey ? (
                          <div className="space-y-2 mt-2">
                            <textarea
                              value={tempNoteText}
                              onChange={(e) => setTempNoteText(e.target.value)}
                              rows={2}
                              className="w-full text-xs p-2.5 rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none"
                              placeholder="Viết mẹo nhớ của riêng bạn theo ngôn từ dễ hiểu nhất..."
                            />
                            <div className="flex items-center gap-2 justify-end">
                              <button
                                onClick={() => setEditingNoteKey(null)}
                                className="px-2 py-1 text-xs rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300"
                              >
                                Hủy
                              </button>
                              <button
                                onClick={() => handleSaveNote(tableNoteKey)}
                                className="px-2.5 py-1 text-xs rounded bg-blue-600 text-white font-medium"
                              >
                                Lưu vào bộ nhớ máy
                              </button>
                            </div>
                          </div>
                        ) : (
                          <p className="text-xs text-slate-600 dark:text-slate-300 italic">
                            {currentTableNote || 'Chưa có ghi chú riêng. Bấm (+ Thêm ghi chú) để lưu lại mẹo nhớ của bạn!'}
                          </p>
                        )}
                      </div>

                      {/* Fields Table */}
                      <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead>
                            <tr className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700 font-semibold">
                              <th className="py-2.5 px-3">Tên Trường (Field)</th>
                              <th className="py-2.5 px-3">Kiểu Dữ Liệu</th>
                              <th className="py-2.5 px-3">Khóa / Ràng Buộc</th>
                              <th className="py-2.5 px-3">Ý Nghĩa Thực Tế</th>
                              <th className="py-2.5 px-3">Lý Do Thiết Kế (Tại Sao?)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {table.fields.map((field) => (
                              <tr key={field.name} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition">
                                <td className="py-2.5 px-3 font-mono font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                                  {field.isPK && (
                                    <span title="Khóa chính (PK)">
                                      <Key className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                                    </span>
                                  )}
                                  {field.isFK && (
                                    <span title="Khóa ngoại (FK)">
                                      <Link className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                                    </span>
                                  )}
                                  <span>{field.name}</span>
                                </td>

                                <td className="py-2.5 px-3 font-mono text-purple-600 dark:text-purple-400 font-medium text-[11px]">
                                  {field.type}
                                </td>

                                <td className="py-2.5 px-3">
                                  {field.isPK && (
                                    <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 mr-1">
                                      PK
                                    </span>
                                  )}
                                  {field.isFK && (
                                    <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 mr-1">
                                      FK ➔ {field.fkTarget}
                                    </span>
                                  )}
                                  {field.onDelete && (
                                    <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                      field.onDelete === 'CASCADE' ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300' : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                    }`}>
                                      [{field.onDelete}]
                                    </span>
                                  )}
                                  {field.isUnique && (
                                    <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 ml-1">
                                      UNIQUE
                                    </span>
                                  )}
                                </td>

                                <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">
                                  {field.description}
                                </td>

                                <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400 italic text-[11px]">
                                  {field.whyArchitecture || '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

