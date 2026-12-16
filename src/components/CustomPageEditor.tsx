import React, { useState, useEffect, useRef } from 'react';
import { 
  Save, 
  Trash2, 
  Calendar, 
  Sparkles, 
  Check, 
  Heading1, 
  Heading2, 
  Heading3, 
  Bold, 
  List, 
  Quote, 
  Code, 
  Eye, 
  Edit3 
} from 'lucide-react';
import { CustomPage } from '../types';

interface CustomPageEditorProps {
  page: CustomPage;
  onUpdatePage: (updatedPage: CustomPage) => void;
  onDeletePage: (pageId: string) => void;
}

export const CustomPageEditor: React.FC<CustomPageEditorProps> = ({
  page,
  onUpdatePage,
  onDeletePage,
}) => {
  const [title, setTitle] = useState(page.title);
  const [category, setCategory] = useState(page.category);
  const [content, setContent] = useState(page.content);
  const [isPreview, setIsPreview] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setTitle(page.title);
    setCategory(page.category);
    setContent(page.content);
    setIsSaved(false);
  }, [page.id]);

  const handleSave = () => {
    const updated: CustomPage = {
      ...page,
      title: title.trim() || 'Trang không tên',
      category: category.trim() || 'Chung',
      content,
      updatedAt: new Date().toLocaleString('vi-VN'),
    };
    onUpdatePage(updated);
    setIsSaved(true);
    setTimeout(() => setIsSaved(false), 2000);
  };

  // Chọn ngòi bút
  const insertPen = (prefix: string, suffix: string = '', sampleText: string = '') => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = content.substring(start, end);

    const replacement = selected.length > 0 
      ? `${prefix}${selected}${suffix}`
      : `${prefix}${sampleText}${suffix}`;

    const newContent = content.substring(0, start) + replacement + content.substring(end);
    setContent(newContent);

    setTimeout(() => {
      textarea.focus();
      const cursorPosition = start + prefix.length + (selected.length > 0 ? selected.length : sampleText.length);
      textarea.setSelectionRange(cursorPosition, cursorPosition);
    }, 10);
  };

  // Render Markdown cho chế độ Xem Định Dạng
  const renderFormattedMarkdown = (text: string) => {
    if (!text.trim()) {
      return (
        <div className="text-slate-400 italic text-xs py-12 text-center">
          Trang note đang trống. Hãy chuyển sang chế độ "Soạn Thảo" và chọn các ngòi bút bên trên để viết kiến thức!
        </div>
      );
    }

    const lines = text.split('\n');
    const elements: React.ReactNode[] = [];
    let inCodeBlock = false;
    let codeBuffer: string[] = [];

    lines.forEach((line, index) => {
      if (line.startsWith('```')) {
        if (inCodeBlock) {
          elements.push(
            <pre key={`code-${index}`} className="p-3 my-2 rounded-xl bg-slate-950 text-emerald-400 font-mono text-xs overflow-x-auto shadow-inner border border-slate-800">
              <code>{codeBuffer.join('\n')}</code>
            </pre>
          );
          codeBuffer = [];
          inCodeBlock = false;
        } else {
          inCodeBlock = true;
        }
        return;
      }

      if (inCodeBlock) {
        codeBuffer.push(line);
        return;
      }

      if (line.startsWith('# ')) {
        elements.push(
          <h1 key={index} className="text-xl font-extrabold text-blue-600 dark:text-blue-400 mt-5 mb-2 pb-1.5 border-b border-blue-200 dark:border-blue-900/60 flex items-center gap-2">
            <span className="w-2 h-6 rounded-full bg-blue-500 inline-block" />
            {line.replace('# ', '')}
          </h1>
        );
      } else if (line.startsWith('## ')) {
        elements.push(
          <h2 key={index} className="text-base font-bold text-slate-800 dark:text-slate-100 mt-4 mb-2 flex items-center gap-2">
            <span className="w-1.5 h-4 rounded-full bg-amber-500 inline-block" />
            {line.replace('## ', '')}
          </h2>
        );
      } else if (line.startsWith('### ')) {
        elements.push(
          <h3 key={index} className="text-sm font-semibold text-purple-600 dark:text-purple-400 mt-3 mb-1">
            {line.replace('### ', '')}
          </h3>
        );
      } else if (line.startsWith('> ')) {
        elements.push(
          <div key={index} className="p-3.5 my-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border-l-4 border-amber-500 text-xs text-amber-900 dark:text-amber-200 leading-relaxed shadow-sm">
            {line.replace('> ', '')}
          </div>
        );
      } else if (line.startsWith('- ') || line.startsWith('* ')) {
        elements.push(
          <div key={index} className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300 ml-2 my-1">
            <span className="w-1.5 h-1.5 rounded-full bg-blue-500 mt-1.5 shrink-0" />
            <span>{line.replace(/^[-*]\s+/, '')}</span>
          </div>
        );
      } else if (!line.trim()) {
        elements.push(<div key={index} className="h-2" />);
      } else {
        elements.push(
          <p key={index} className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed my-1">
            {line}
          </p>
        );
      }
    });

    return <div className="space-y-1">{elements}</div>;
  };

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-6 lg:p-8 space-y-6">
      {/* Top Header of the Editor */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <Calendar className="w-3.5 h-3.5" />
          <span>Cập nhật gần nhất: {page.updatedAt || 'Hôm nay'}</span>
          <span className="text-slate-300 dark:text-slate-700">•</span>
          <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 font-semibold text-[11px]">
            {category}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {/* Nút Xem Trước / Chỉnh Sửa */}
          <button
            type="button"
            onClick={() => setIsPreview(!isPreview)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              isPreview 
                ? 'bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300' 
                : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 hover:bg-slate-200'
            }`}
          >
            {isPreview ? <Edit3 className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            <span>{isPreview ? 'Soạn Thảo' : 'Xem Định Dạng'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (window.confirm(`Bạn có chắc chắn muốn xóa trang "${page.title}" không?`)) {
                onDeletePage(page.id);
              }
            }}
            className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Xóa trang</span>
          </button>

          <button
            type="button"
            onClick={handleSave}
            className={`flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-bold transition shadow-sm ${
              isSaved
                ? 'bg-emerald-600 text-white'
                : 'bg-blue-600 hover:bg-blue-700 text-white shadow-blue-500/20'
            }`}
          >
            {isSaved ? <Check className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
            <span>{isSaved ? 'Đã lưu vào máy!' : 'Lưu ghi chú'}</span>
          </button>
        </div>
      </div>

      {/* Title & Category Inputs */}
      <div className="space-y-3">
        <div>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Nhập tiêu đề trang ghi chú..."
            className="w-full text-2xl font-extrabold bg-transparent border-b border-transparent hover:border-slate-200 dark:hover:border-slate-700 focus:border-blue-500 text-slate-900 dark:text-white outline-none py-1 transition"
          />
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-400 font-medium">Danh mục:</span>
          <input
            type="text"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            placeholder="VD: Mẹo bảo vệ, Kịch bản demo..."
            className="text-xs px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 outline-none focus:border-blue-500 transition"
          />
        </div>
      </div>

      {/* Toolbar: CHỌN NGÒI BÚT */}
      {!isPreview && (
        <div className="flex flex-wrap items-center gap-1.5 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/60 text-xs">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider px-1">Ngòi bút:</span>

          <button
            type="button"
            onClick={() => insertPen('# ', '', 'Tiêu Đề Lớn Quan Trọng')}
            className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-white dark:bg-slate-700 hover:bg-blue-50 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200 font-bold hover:text-blue-600 transition"
            title="Tiêu Đề Lớn (H1)"
          >
            <Heading1 className="w-3.5 h-3.5 text-blue-500" />
            <span>Tiêu đề 1</span>
          </button>

          <button
            type="button"
            onClick={() => insertPen('## ', '', 'Tiêu Đề Vừa')}
            className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-white dark:bg-slate-700 hover:bg-amber-50 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200 font-semibold hover:text-amber-600 transition"
            title="Tiêu Đề Vừa (H2)"
          >
            <Heading2 className="w-3.5 h-3.5 text-amber-500" />
            <span>Tiêu đề 2</span>
          </button>

          <button
            type="button"
            onClick={() => insertPen('### ', '', 'Tiêu Đề Nhỏ')}
            className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-white dark:bg-slate-700 hover:bg-purple-50 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200 font-medium hover:text-purple-600 transition"
            title="Tiêu Đề Nhỏ (H3)"
          >
            <Heading3 className="w-3.5 h-3.5 text-purple-500" />
            <span>Tiêu đề 3</span>
          </button>

          <span className="w-px h-4 bg-slate-300 dark:bg-slate-700 mx-1" />

          <button
            type="button"
            onClick={() => insertPen('**', '**', 'chữ in đậm')}
            className="p-1.5 rounded-md bg-white dark:bg-slate-700 hover:bg-slate-100 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:text-blue-600 transition"
            title="In đậm chữ"
          >
            <Bold className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => insertPen('- ', '', 'Ý chính cần ghi nhớ')}
            className="flex items-center gap-1 px-2 py-1 rounded-md bg-white dark:bg-slate-700 hover:bg-slate-100 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:text-emerald-600 transition"
            title="Danh sách gạch đầu dòng"
          >
            <List className="w-3.5 h-3.5 text-emerald-500" />
            <span>Gạch đầu dòng</span>
          </button>

          <button
            type="button"
            onClick={() => insertPen('> 💡 [Mẹo thi]: ', '', 'Câu hỏi thầy cô hay hỏi xoáy, nhớ trả lời...')}
            className="flex items-center gap-1 px-2 py-1 rounded-md bg-white dark:bg-slate-700 hover:bg-amber-50 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:text-amber-600 transition"
            title="Hộp Mẹo thi nổi bật"
          >
            <Quote className="w-3.5 h-3.5 text-amber-500" />
            <span>Hộp Mẹo Thi</span>
          </button>

          <button
            type="button"
            onClick={() => insertPen('```\n', '\n```', '// Đoạn code hoặc lệnh')}
            className="flex items-center gap-1 px-2 py-1 rounded-md bg-white dark:bg-slate-700 hover:bg-slate-100 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:text-indigo-600 transition"
            title="Khối Code"
          >
            <Code className="w-3.5 h-3.5 text-indigo-500" />
            <span>Khối code</span>
          </button>
        </div>
      )}

      {/* Main Content Area */}
      <div>
        <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2 flex items-center justify-between">
          <span>{isPreview ? 'Xem định dạng ghi chú:' : 'Nội dung ghi chú (Viết dài tự động cuộn):'}</span>
          <span className="text-[11px] font-normal text-slate-400">
            {content.split(/\s+/).filter(Boolean).length} từ • {content.length} ký tự
          </span>
        </label>

        {isPreview ? (
          <div className="w-full p-5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950/40 min-h-[400px] max-h-[650px] overflow-y-auto leading-relaxed">
            {renderFormattedMarkdown(content)}
          </div>
        ) : (
          <textarea
            ref={textareaRef}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={18}
            placeholder="Gõ bất cứ điều gì bạn muốn lưu lại ở đây: kịch bản nói trước Hội đồng, các câu thầy cô dặn dò, mẹo bấm rơ-le... Dùng thanh ngòi bút bên trên để định dạng!"
            className="w-full text-xs font-mono p-5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950/50 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 leading-relaxed transition min-h-[400px] max-h-[700px] overflow-y-auto"
          />
        )}
      </div>

      <div className="text-[11px] text-slate-400 flex items-center justify-between italic pt-2 border-t border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-amber-500" />
          <span>Mẹo: Bạn có thể nhấn "Xem Định Dạng" để kiểm tra bài ghi chú đẹp mắt như Notion.</span>
        </div>
        <span>Lưu trữ an toàn trên máy tính của bạn</span>
      </div>
    </div>
  );
};
