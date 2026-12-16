import React, { useState, useRef } from 'react';
import { 
  Heading1, 
  Heading2, 
  Heading3, 
  Type, 
  List, 
  Code, 
  AlertCircle, 
  Bold, 
  Eye, 
  Edit3, 
  Save, 
  Check, 
  Maximize2, 
  Minimize2,
  Sparkles,
  Quote
} from 'lucide-react';

interface RichNoteEditorProps {
  noteKey: string;
  title?: string;
  initialValue?: string;
  placeholder?: string;
  onSave: (key: string, note: string) => void;
  minHeight?: string;
}

export const RichNoteEditor: React.FC<RichNoteEditorProps> = ({
  noteKey,
  title = 'Ghi Chú & Mẹo Học Riêng Của Tôi',
  initialValue = '',
  placeholder = 'Nhập ghi chú cá nhân của bạn ở đây...',
  onSave,
  minHeight = 'min-h-[200px]',
}) => {
  const [content, setContent] = useState(initialValue);
  const [isPreview, setIsPreview] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const handleSave = () => {
    onSave(noteKey, content);
    setIsSaved(true);
    setTimeout(() => setIsSaved(false), 2000);
  };

  // Hàm chọn ngòi bút (Formatting Pen actions)
  const insertPenStyle = (prefix: string, suffix: string = '', sampleText: string = '') => {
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

    // Đặt lại con trỏ chuột
    setTimeout(() => {
      textarea.focus();
      const cursorPosition = start + prefix.length + (selected.length > 0 ? selected.length : sampleText.length);
      textarea.setSelectionRange(cursorPosition, cursorPosition);
    }, 10);
  };

  // Render Markdown đơn giản và đẹp mắt cho chế độ Preview
  const renderFormattedMarkdown = (text: string) => {
    if (!text.trim()) {
      return (
        <div className="text-slate-400 italic text-xs py-8 text-center">
          Chưa có ghi chú nào. Hãy chuyển sang chế độ "Viết ghi chú" và dùng các ngòi bút bên trên để ghi chép!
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

      // H1: Tiêu đề lớn
      if (line.startsWith('# ')) {
        elements.push(
          <h1 key={index} className="text-lg font-extrabold text-blue-600 dark:text-blue-400 mt-4 mb-2 pb-1 border-b border-blue-200 dark:border-blue-900/60 flex items-center gap-2">
            <span className="w-1.5 h-5 rounded-full bg-blue-500 inline-block" />
            {line.replace('# ', '')}
          </h1>
        );
      }
      // H2: Tiêu đề vừa
      else if (line.startsWith('## ')) {
        elements.push(
          <h2 key={index} className="text-sm font-bold text-slate-800 dark:text-slate-100 mt-3 mb-1.5 flex items-center gap-1.5">
            <span className="w-1 h-3.5 rounded-full bg-amber-500 inline-block" />
            {line.replace('## ', '')}
          </h2>
        );
      }
      // H3: Tiêu đề nhỏ
      else if (line.startsWith('### ')) {
        elements.push(
          <h3 key={index} className="text-xs font-semibold text-purple-600 dark:text-purple-400 mt-2 mb-1">
            {line.replace('### ', '')}
          </h3>
        );
      }
      // Blockquote / Mẹo thi
      else if (line.startsWith('> ')) {
        elements.push(
          <div key={index} className="p-3 my-2 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border-l-4 border-amber-500 text-xs text-amber-900 dark:text-amber-200 leading-relaxed shadow-sm">
            {line.replace('> ', '')}
          </div>
        );
      }
      // Bullet list
      else if (line.startsWith('- ') || line.startsWith('* ')) {
        elements.push(
          <div key={index} className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300 ml-2 my-1">
            <span className="w-1.5 h-1.5 rounded-full bg-blue-500 mt-1.5 shrink-0" />
            <span>{line.replace(/^[-*]\s+/, '')}</span>
          </div>
        );
      }
      // Empty line
      else if (!line.trim()) {
        elements.push(<div key={index} className="h-2" />);
      }
      // Normal paragraph
      else {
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
    <div className={`rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm transition-all duration-300 ${
      isExpanded ? 'fixed inset-4 z-50 overflow-hidden flex flex-col p-6 shadow-2xl bg-white dark:bg-slate-900' : 'p-6 space-y-4'
    }`}>
      {/* Header bar: Title & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">{title}</h3>
            <p className="text-[11px] text-slate-400">Tùy biến ngòi bút, viết dài tự động cuộn, lưu trữ vĩnh viễn trên máy</p>
          </div>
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
            <span>{isPreview ? 'Viết Ghi Chú' : 'Xem Định Dạng'}</span>
          </button>

          {/* Nút Mở Rộng / Thu Gọn */}
          <button
            type="button"
            onClick={() => setIsExpanded(!isExpanded)}
            title={isExpanded ? 'Thu nhỏ lại' : 'Mở rộng toàn màn hình'}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
          >
            {isExpanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>

          {/* Nút Lưu Ghi Chú */}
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
            <span>{isSaved ? 'Đã Lưu!' : 'Lưu Ghi Chú'}</span>
          </button>
        </div>
      </div>

      {/* Toolbar: CHỌN NGÒI BÚT (Chỉ hiện khi đang ở mode Viết) */}
      {!isPreview && (
        <div className="flex flex-wrap items-center gap-1.5 p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/60 text-xs">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider px-1">Ngòi bút:</span>

          {/* Ngòi 1: H1 */}
          <button
            type="button"
            onClick={() => insertPenStyle('# ', '', 'Tiêu Đề Lớn Quan Trọng')}
            className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-white dark:bg-slate-700 hover:bg-blue-50 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200 font-bold hover:text-blue-600 transition"
            title="Ngòi Tiêu Đề Lớn (Heading 1)"
          >
            <Heading1 className="w-3.5 h-3.5 text-blue-500" />
            <span>Tiêu đề 1</span>
          </button>

          {/* Ngòi 2: H2 */}
          <button
            type="button"
            onClick={() => insertPenStyle('## ', '', 'Tiêu Đề Vừa')}
            className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-white dark:bg-slate-700 hover:bg-amber-50 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200 font-semibold hover:text-amber-600 transition"
            title="Ngòi Tiêu Đề Vừa (Heading 2)"
          >
            <Heading2 className="w-3.5 h-3.5 text-amber-500" />
            <span>Tiêu đề 2</span>
          </button>

          {/* Ngòi 3: H3 */}
          <button
            type="button"
            onClick={() => insertPenStyle('### ', '', 'Tiêu Đề Nhỏ')}
            className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-white dark:bg-slate-700 hover:bg-purple-50 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200 font-medium hover:text-purple-600 transition"
            title="Ngòi Tiêu Đề Nhỏ (Heading 3)"
          >
            <Heading3 className="w-3.5 h-3.5 text-purple-500" />
            <span>Tiêu đề 3</span>
          </button>

          <span className="w-px h-4 bg-slate-300 dark:bg-slate-700 mx-1" />

          {/* In đậm */}
          <button
            type="button"
            onClick={() => insertPenStyle('**', '**', 'từ khóa quan trọng')}
            className="p-1.5 rounded-md bg-white dark:bg-slate-700 hover:bg-slate-100 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:text-blue-600 transition"
            title="In đậm chữ"
          >
            <Bold className="w-3.5 h-3.5" />
          </button>

          {/* Gạch đầu dòng */}
          <button
            type="button"
            onClick={() => insertPenStyle('- ', '', 'Ý chính cần ghi nhớ')}
            className="flex items-center gap-1 px-2 py-1 rounded-md bg-white dark:bg-slate-700 hover:bg-slate-100 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:text-emerald-600 transition"
            title="Danh sách gạch đầu dòng"
          >
            <List className="w-3.5 h-3.5 text-emerald-500" />
            <span>Gạch đầu dòng</span>
          </button>

          {/* Hộp Mẹo thi / Quote */}
          <button
            type="button"
            onClick={() => insertPenStyle('> 💡 [Mẹo thi]: ', '', 'Câu này thầy cô hay hỏi xoáy, nhớ trả lời...')}
            className="flex items-center gap-1 px-2 py-1 rounded-md bg-white dark:bg-slate-700 hover:bg-amber-50 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:text-amber-600 transition"
            title="Hộp Mẹo thi nổi bật"
          >
            <Quote className="w-3.5 h-3.5 text-amber-500" />
            <span>Hộp Mẹo Thi</span>
          </button>

          {/* Khối Code */}
          <button
            type="button"
            onClick={() => insertPenStyle('```\n', '\n```', '// Đoạn code hoặc lệnh cần nhớ')}
            className="flex items-center gap-1 px-2 py-1 rounded-md bg-white dark:bg-slate-700 hover:bg-slate-100 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:text-indigo-600 transition"
            title="Khối Code C++ / Java"
          >
            <Code className="w-3.5 h-3.5 text-indigo-500" />
            <span>Khối code</span>
          </button>
        </div>
      )}

      {/* Content Area: Editor vs Preview */}
      <div className={`relative ${isExpanded ? 'flex-1 overflow-hidden' : ''}`}>
        {isPreview ? (
          <div className={`w-full p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950/40 overflow-y-auto leading-relaxed ${
            isExpanded ? 'h-full' : 'max-h-[500px] min-h-[180px]'
          }`}>
            {renderFormattedMarkdown(content)}
          </div>
        ) : (
          <textarea
            ref={textareaRef}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder={placeholder}
            className={`w-full p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 leading-relaxed transition ${
              isExpanded ? 'h-full resize-none' : `${minHeight} max-h-[550px] overflow-y-auto`
            }`}
          />
        )}
      </div>

      <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1">
        <span>💡 Nhấn <strong>"Xem Định Dạng"</strong> để chiêm ngưỡng giao diện chuẩn chỉnh như Notion.</span>
        <span>{content.split(/\s+/).filter(Boolean).length} từ • {content.length} ký tự</span>
      </div>
    </div>
  );
};

