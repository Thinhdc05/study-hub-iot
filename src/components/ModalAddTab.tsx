import React, { useState } from 'react';
import { X, Plus, FileText, FolderPlus } from 'lucide-react';
import { DocTab } from '../types';

interface ModalAddTabProps {
  isOpen: boolean;
  parentId: string | null;
  parentTitle?: string;
  onClose: () => void;
  onAddTab: (newTab: DocTab, parentId: string | null) => void;
}

export const ModalAddTab: React.FC<ModalAddTabProps> = ({
  isOpen,
  parentId,
  parentTitle,
  onClose,
  onAddTab,
}) => {
  const [title, setTitle] = useState('');
  const [initialContent, setInitialContent] = useState('');

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;

    const newTab: DocTab = {
      id: `tab_${Date.now()}`,
      title: title.trim(),
      viewType: 'custom',
      isBuiltIn: false,
      isExpanded: true,
      parentId: parentId || null,
      children: [],
      content: initialContent || `# ${title.trim()}\n\nViết ghi chú cá nhân của bạn tại đây...`,
      updatedAt: new Date().toLocaleString('vi-VN'),
    };

    onAddTab(newTab, parentId);
    setTitle('');
    setInitialContent('');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm animate-fade-in">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300 flex items-center justify-center">
              {parentId ? <FolderPlus className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
            </div>
            <div>
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                {parentId ? 'Thêm Thẻ Con Mới' : 'Tạo Thẻ Tài Liệu Mới'}
              </h3>
              {parentTitle && (
                <p className="text-[11px] text-slate-400">
                  Nằm bên trong: <span className="font-semibold text-blue-600 dark:text-blue-400">{parentTitle}</span>
                </p>
              )}
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Tiêu Đề Thẻ:
            </label>
            <input
              type="text"
              required
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="VD: Mẹo nhớ bảng devices, Kịch bản demo..."
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Nội Dung Khởi Đầu (Tùy chọn):
            </label>
            <textarea
              rows={4}
              value={initialContent}
              onChange={(e) => setInitialContent(e.target.value)}
              placeholder="Gõ nhanh ghi chú của bạn hoặc để trống để viết sau trên giao diện Notion..."
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Hủy
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold flex items-center gap-1.5 shadow-sm shadow-blue-500/20"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{parentId ? 'Thêm Thẻ Con' : 'Tạo Thẻ Ngay'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

