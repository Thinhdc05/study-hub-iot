import React, { useState } from 'react';
import { X, Plus, FileText } from 'lucide-react';
import { CustomPage } from '../types';

interface ModalAddPageProps {
  isOpen: boolean;
  onClose: () => void;
  onAddPage: (newPage: CustomPage) => void;
}

export const ModalAddPage: React.FC<ModalAddPageProps> = ({
  isOpen,
  onClose,
  onAddPage,
}) => {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Mẹo bảo vệ');
  const [initialContent, setInitialContent] = useState('');

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;

    const newPage: CustomPage = {
      id: `page_${Date.now()}`,
      title: title.trim(),
      category: category.trim() || 'Chung',
      content: initialContent || '# ' + title.trim() + '\n\nViết ghi chú của bạn tại đây...',
      updatedAt: new Date().toLocaleString('vi-VN'),
    };

    onAddPage(newPage);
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
              <FileText className="w-4 h-4" />
            </div>
            <h3 className="font-bold text-sm text-slate-900 dark:text-white">
              Tạo Thẻ Ghi Chú Cá Nhân Mới
            </h3>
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
              Tiêu Đề Trang:
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="VD: Kịch bản nói khi bấm bật đèn trên demo"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Phân Loại Danh Mục:
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none focus:border-blue-500"
            >
              <option value="Mẹo bảo vệ">Mẹo bảo vệ ĐATN</option>
              <option value="Kịch bản demo">Kịch bản demo thực tế</option>
              <option value="Lời dặn của Thầy">Lời dặn của Giảng viên</option>
              <option value="Thuật ngữ hay quên">Thuật ngữ hay quên</option>
              <option value="Khác">Khác...</option>
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Nội Dung Mở Đầu (Tùy chọn):
            </label>
            <textarea
              rows={3}
              value={initialContent}
              onChange={(e) => setInitialContent(e.target.value)}
              placeholder="Gõ nhanh ý tưởng của bạn..."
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
              <span>Tạo Trang Ngay</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

