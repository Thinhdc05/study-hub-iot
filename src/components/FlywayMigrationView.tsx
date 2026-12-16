import React, { useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  CheckCircle2,
  Code2,
  Database,
  Edit3,
  FileCode2,
  GitBranch,
  HelpCircle,
  Layers,
  Lock,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';

interface FlywayMigrationViewProps {
  personalNotes: Record<string, string>;
  onSavePersonalNote: (key: string, note: string) => void;
}

export const FlywayMigrationView: React.FC<FlywayMigrationViewProps> = ({
  personalNotes,
  onSavePersonalNote,
}) => {
  const [editingNoteKey, setEditingNoteKey] = useState<string | null>(null);
  const [tempNoteText, setTempNoteText] = useState<string>('');

  const noteKey = 'personal_note_flyway_migration';
  const currentNote = personalNotes[noteKey] || '';

  const handleStartEdit = () => {
    setEditingNoteKey(noteKey);
    setTempNoteText(currentNote);
  };

  const handleSave = () => {
    onSavePersonalNote(noteKey, tempNoteText);
    setEditingNoteKey(null);
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="pb-4 border-b border-slate-200 dark:border-slate-800">
        <h2 className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
          <GitBranch className="w-6 h-6 text-teal-600 dark:text-teal-400" />
          <span>Flyway &amp; DB Migration: Từ Bản Chất DDL, Idempotent đến PL/pgSQL</span>
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Bài giảng trọn vẹn không cắt xén: Bản chất DB Migration, Ánh xạ ORM, DDL vs DML, 5 mức{' '}
          <code className="font-mono">ddl-auto</code>, bảng <code className="font-mono">flyway_schema_history</code>,
          5 luật viết SQL chuẩn Production, so sánh Transactional DDL (PostgreSQL vs MySQL), giải mã khối{' '}
          <code className="font-mono">DO $$ ... $$</code> và cấu hình thực tế trong <code className="font-mono">UPJ_Grad_IoT</code>.
        </p>
      </div>

      {/* Personal Note Pad */}
      <div className="p-4 rounded-xl bg-teal-50/60 dark:bg-slate-800/60 border border-teal-200/80 dark:border-slate-700">
        <div className="flex items-center justify-between text-xs font-semibold text-teal-900 dark:text-teal-300 mb-1.5">
          <span className="flex items-center gap-1.5">
            <Bookmark className="w-4 h-4 text-teal-600" />
            <span>Ghi chú riêng của tôi về Flyway &amp; DB Migration:</span>
          </span>
          {editingNoteKey !== noteKey && (
            <button
              onClick={handleStartEdit}
              className="text-xs text-teal-600 dark:text-teal-400 hover:underline flex items-center gap-1 font-medium cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>{currentNote ? 'Sửa ghi chú' : '+ Thêm ghi chú của tôi'}</span>
            </button>
          )}
        </div>

        {editingNoteKey === noteKey ? (
          <div className="space-y-2 mt-2">
            <textarea
              value={tempNoteText}
              onChange={(e) => setTempNoteText(e.target.value)}
              rows={3}
              className="w-full text-xs p-2.5 rounded-lg border border-teal-300 dark:border-teal-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none"
              placeholder="Gõ mẹo nhớ: Flyway = Git cho DB; dùng 2 dấu __; PostgreSQL có Transactional DDL còn MySQL thì Implicit Commit..."
            />
            <div className="flex items-center gap-2 justify-end">
              <button
                onClick={() => setEditingNoteKey(null)}
                className="px-2.5 py-1 text-xs rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Hủy
              </button>
              <button
                onClick={handleSave}
                className="px-3 py-1 text-xs rounded bg-teal-600 text-white font-medium cursor-pointer"
              >
                Lưu vào máy
              </button>
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-600 dark:text-slate-300 italic">
            {currentNote || 'Chưa có ghi chú. Bấm (+ Thêm ghi chú) để lưu lại mẹo nhớ của riêng bạn!'}
          </p>
        )}
      </div>

      {/* PHẦN 1: BẢN CHẤT DB MIGRATION & KHÁI NIỆM ÁNH XẠ */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-teal-100 text-teal-800 dark:bg-teal-900/60 dark:text-teal-300">
            PHẦN 1
          </span>
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            Bản Chất &quot;DB Migration&quot; &amp; Khái Niệm &quot;Ánh Xạ&quot; (Mapping)
          </h3>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
          <p>
            Dịch thẳng tiếng Anh: <strong>Migration = Di cư / Chuyển dịch trạng thái</strong>.
            <span className="font-semibold text-teal-700 dark:text-teal-400">
              {' '}
              Flyway chính là &quot;Git dành cho Database Schema&quot;.
            </span>{' '}
            Khi 4 người cùng code trên 4 máy + server test + server production, code Java đã có Git đồng bộ, nhưng nếu gửi nhau câu{' '}
            <code className="font-mono bg-slate-100 dark:bg-slate-800 px-1 rounded">ALTER TABLE</code> qua tin nhắn thì sớm muộn cũng lệch bảng và crash app.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
            <div className="p-4 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/50 dark:bg-rose-950/20 space-y-2">
              <div className="font-bold text-rose-800 dark:text-rose-300 flex items-center gap-1.5">
                <XCircle className="w-4 h-4 shrink-0" />
                <span>Cách cũ: Chỉ lưu 1 file ảnh chụp (full_schema.sql)</span>
              </div>
              <p>
                Chỉ chứa trạng thái cuối cùng của 20 bảng. Khi server Production đang chạy phiên bản 1 (15 bảng, đang có{' '}
                <strong>100.000 khách hàng thật</strong>), bạn <strong>KHÔNG THỂ</strong> xóa DB đi chạy lại file{' '}
                <code className="font-mono">full_schema.sql</code> 20 bảng được — vì làm thế là{' '}
                <strong>bay màu sạch 100.000 khách hàng</strong>!
              </p>
            </div>

            <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-2">
              <div className="font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Cách DB Migration (Chuỗi bước chuyển dịch V0 → V23)</span>
              </div>
              <p>
                Lưu <strong>từng bước thay đổi nhỏ (delta)</strong> theo thời gian:{' '}
                <code className="font-mono">V0 (trống) → V1 (Auth) → V2 (IoT Core) → … → V22 → V23 (LAN Key)</code>.
              </p>
              <ul className="list-disc pl-4 space-y-1">
                <li>
                  <strong>Máy sinh viên mới clone (DB trống V0):</strong> Flyway chạy 1 lèo từ V1 → V23 → ra đúng 20 bảng y hệt cả team!
                </li>
                <li>
                  <strong>Server Production (đang ở V22, có 100.000 user):</strong> Chỉ chạy đúng{' '}
                  <strong>1 bước cuối V22 → V23</strong> → có tính năng mới mà 100.000 user còn nguyên 100%!
                </li>
              </ul>
            </div>
          </div>
        </div>

        {/* Khái niệm Ánh xạ */}
        <div className="p-4 rounded-xl bg-indigo-50/60 dark:bg-indigo-950/25 border border-indigo-200/80 dark:border-indigo-900/60 space-y-2 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
          <h4 className="font-bold text-sm text-indigo-900 dark:text-indigo-300 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <span>&quot;Ánh xạ&quot; (Mapping) nghĩa là gì?</span>
          </h4>
          <p>
            Hiểu đời thường nhất: <strong>Ánh xạ = Quy định &quot;cái này ở Thế giới A tương ứng 1-1 với cái kia ở Thế giới B&quot;</strong>{' '}
            (như cuốn từ điển dịch qua lại giữa 2 thế giới). Trong Spring Boot hay gặp ở 2 nơi:
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-indigo-100 dark:border-slate-800">
              <div className="font-bold text-slate-900 dark:text-white mb-1">
                1. ORM (Object-Relational Mapping — Hibernate/JPA)
              </div>
              <p>
                Thế giới Java có class <code className="font-mono">DashboardConfig</code> với biến{' '}
                <code className="font-mono">layoutName</code> (camelCase). Thế giới PostgreSQL có bảng{' '}
                <code className="font-mono">dashboard_configs</code> với cột <code className="font-mono">layout_name</code>{' '}
                (snake_case). Annotation <code className="font-mono">@Table</code> và <code className="font-mono">@Column</code>{' '}
                chính là <strong>bản đồ ánh xạ</strong> chỉ cho Hibernate đổ dữ liệu qua lại 2 chiều.
              </p>
            </div>
            <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-indigo-100 dark:border-slate-800">
              <div className="font-bold text-slate-900 dark:text-white mb-1">
                2. Mapper (UserMapper, DashboardConfigMapper)
              </div>
              <p>
                Ánh xạ dữ liệu từ object <strong>Entity</strong> (đại diện cho DB) sang object <strong>DTO Response</strong>{' '}
                (trả JSON ra API), tự động bỏ đi các cột nhạy cảm như <code className="font-mono">passwordHash</code>.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* PHẦN 2: DDL vs DML & 5 CHẾ ĐỘ DDL-AUTO */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-300">
            PHẦN 2
          </span>
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            DDL vs DML &amp; 5 Chế Độ <code className="font-mono">hibernate.ddl-auto</code> (Tại Sao Cấm <code className="font-mono">update</code>?)
          </h3>
        </div>

        {/* DDL vs DML */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-2">
            <h4 className="font-bold text-sm text-blue-700 dark:text-blue-400">
              DDL — Data Definition Language (Định nghĩa cấu trúc)
            </h4>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Các lệnh thay đổi <strong>KHUNG / VỎ của bảng</strong> — giống như <em>xây nhà, đập tường, thêm phòng, lắp cửa sổ</em>.
            </p>
            <code className="block p-2 rounded-lg bg-slate-100 dark:bg-slate-800 font-mono text-[11px] text-slate-800 dark:text-slate-200">
              CREATE TABLE · ALTER TABLE · DROP TABLE · CREATE INDEX
            </code>
          </div>
          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-2">
            <h4 className="font-bold text-sm text-emerald-700 dark:text-emerald-400">
              DML — Data Manipulation Language (Thao tác dữ liệu)
            </h4>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Các lệnh thay đổi <strong>TỪNG DÒNG DỮ LIỆU bên trong bảng</strong> — giống như <em>bày bàn ghế, đổi đồ đạc bên trong phòng</em>.
            </p>
            <code className="block p-2 rounded-lg bg-slate-100 dark:bg-slate-800 font-mono text-[11px] text-slate-800 dark:text-slate-200">
              SELECT · INSERT · UPDATE · DELETE
            </code>
          </div>
        </div>

        {/* 5 chế độ ddl-auto */}
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
          <div className="p-4 border-b border-slate-100 dark:border-slate-800">
            <h4 className="font-bold text-sm text-slate-900 dark:text-white">
              <code className="font-mono">spring.jpa.hibernate.ddl-auto</code> là gì? (5 mức quyền lực giao cho Hibernate lúc boot)
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Quy định mỗi khi Spring Boot khởi động, Hibernate có được phép tự ý chạy lệnh DDL lên PostgreSQL dựa theo các class <code className="font-mono">@Entity</code> Java hay không.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-4 font-bold">Giá trị</th>
                  <th className="py-2.5 px-4 font-bold">Hibernate làm gì khi khởi động?</th>
                  <th className="py-2.5 px-4 font-bold">Khi nào dùng?</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                <tr>
                  <td className="py-2.5 px-4 font-mono font-bold">none</td>
                  <td className="py-2.5 px-4">Đứng im, không làm gì với cấu trúc bảng.</td>
                  <td className="py-2.5 px-4">Quản lý DB hoàn toàn bên ngoài.</td>
                </tr>
                <tr className="bg-emerald-50/50 dark:bg-emerald-950/20">
                  <td className="py-2.5 px-4 font-mono font-bold text-emerald-700 dark:text-emerald-400">validate ⭐</td>
                  <td className="py-2.5 px-4">
                    Chỉ <strong>SOI &amp; KIỂM TRA</strong> xem mọi <code className="font-mono">@Column</code> trong Java có khớp 100% với bảng thật trong DB không. Lệch 1 cột → <strong>chặn app, báo lỗi ngay lúc boot!</strong>
                  </td>
                  <td className="py-2.5 px-4 font-semibold text-emerald-700 dark:text-emerald-400">
                    Chuẩn Production (đi cặp với Flyway ở UPJ_Grad_IoT)
                  </td>
                </tr>
                <tr className="bg-amber-50/40 dark:bg-amber-950/15">
                  <td className="py-2.5 px-4 font-mono font-bold text-amber-700 dark:text-amber-400">update</td>
                  <td className="py-2.5 px-4">
                    Tự quét tất cả <code className="font-mono">@Entity</code> rồi <strong>tự sinh lệnh <code className="font-mono">CREATE TABLE</code> / <code className="font-mono">ALTER TABLE ADD COLUMN</code></strong> bắn thẳng xuống DB (không cần viết 1 file <code className="font-mono">.sql</code> nào).
                  </td>
                  <td className="py-2.5 px-4">Chỉ làm demo cá nhân nhanh; <strong>CẤM Production!</strong></td>
                </tr>
                <tr>
                  <td className="py-2.5 px-4 font-mono font-bold text-rose-600 dark:text-rose-400">create</td>
                  <td className="py-2.5 px-4">Mỗi lần restart app, <strong>DROP (xóa sạch) toàn bộ bảng cũ</strong> rồi tạo lại từ đầu (bay sạch dữ liệu!).</td>
                  <td className="py-2.5 px-4">Hiếm khi dùng.</td>
                </tr>
                <tr>
                  <td className="py-2.5 px-4 font-mono font-bold">create-drop</td>
                  <td className="py-2.5 px-4">Tạo lúc boot, xóa sạch lúc tắt app.</td>
                  <td className="py-2.5 px-4">Chạy Unit Test với H2 in-memory.</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Kịch bản gãy tận mắt của ddl-auto: update */}
        <div className="p-4 rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-900/60 text-xs text-slate-700 dark:text-slate-300 space-y-2 leading-relaxed">
          <div className="font-bold text-amber-900 dark:text-amber-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>Xem tận mắt kịch bản gãy khi triển khai bằng <code className="font-mono">ddl-auto: update</code>!</span>
          </div>
          <p>
            Nếu bạn tắt Flyway và đặt <code className="font-mono">ddl-auto: update</code>, lúc đầu rất nhàn vì cứ viết{' '}
            <code className="font-mono">@Entity</code> rồi bấm Run là tự có bảng. Nhưng xem chuyện gì xảy ra khi sửa code:
          </p>
          <ul className="list-disc pl-5 space-y-1">
            <li>
              Hôm nay <code className="font-mono">Device.java</code> có <code className="font-mono">private String name;</code> → bấm Run → DB có cột <code className="font-mono">name</code> chứa <strong>1.000 thiết bị thật</strong>.
            </li>
            <li>
              Ngày mai bạn đổi tên biến Java thành <code className="font-mono">private String deviceName;</code> → bấm Run → Hibernate{' '}
              <strong>KHÔNG BIẾT bạn đổi tên</strong>, nó tưởng bạn thêm cột mới! Nó chạy{' '}
              <code className="font-mono">ALTER TABLE devices ADD COLUMN device_name</code>.
            </li>
            <li>
              <strong>Hậu quả:</strong> 1.000 thiết bị cũ có <code className="font-mono">device_name = NULL</code>, còn dữ liệu thật nằm chết dí ở cột <code className="font-mono">name</code> thừa! Ngoài ra <code className="font-mono">update</code> không xóa cột an toàn, không backfill được dữ liệu cũ, không tạo được Expression Index (<code className="font-mono">COALESCE</code> ở B14) và không có PR SQL để cả team review.
            </li>
            <li>
              <strong>Với Flyway:</strong> Bạn chủ động viết <code className="font-mono">ALTER TABLE devices RENAME COLUMN name TO device_name;</code> → 1.000 dòng dữ liệu cũ được giữ nguyên vẹn 100%!
            </li>
          </ul>
        </div>
      </section>

      {/* PHẦN 3: CƠ CHẾ DƯỚI NẮP MÁY */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-300">
            PHẦN 3
          </span>
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            Cơ Chế Dưới Nắp Máy: Bảng <code className="font-mono">flyway_schema_history</code> &amp; Luồng 6 Bước Boot
          </h3>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-6 gap-2 text-center text-[11px]">
            {[
              { step: '1. Boot App', desc: 'Chạy TRƯỚC khi Hibernate khởi tạo' },
              { step: '2. Quét thư mục', desc: 'classpath:db/migration' },
              { step: '3. Đọc lịch sử', desc: 'Bảng flyway_schema_history' },
              { step: '4. So Checksum', desc: 'CRC32 phát hiện sửa file cũ' },
              { step: '5. Chạy file mới', desc: 'Tăng dần theo version trong Transaction' },
              { step: '6. Hibernate soi', desc: 'ddl-auto: validate kiểm tra @Entity' },
            ].map((item) => (
              <div
                key={item.step}
                className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700"
              >
                <div className="font-bold text-teal-700 dark:text-teal-400">{item.step}</div>
                <div className="text-slate-600 dark:text-slate-300 mt-1 leading-snug">{item.desc}</div>
              </div>
            ))}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2 px-3 font-bold">Cột trong flyway_schema_history</th>
                  <th className="py-2 px-3 font-bold">Ý nghĩa thực tế</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                <tr>
                  <td className="py-2 px-3 font-mono font-semibold">installed_rank</td>
                  <td className="py-2 px-3">Thứ tự thực tế file được chạy (1, 2, 3…).</td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-mono font-semibold">version / description / script</td>
                  <td className="py-2 px-3">Số phiên bản, mô tả và tên file SQL gốc (VD: <code className="font-mono">V20261031211500__create_user_dashboard_configs.sql</code>).</td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-mono font-semibold text-amber-700 dark:text-amber-400">checksum (CRC32) ⭐</td>
                  <td className="py-2 px-3">Mã băm nội dung file tại thời điểm chạy! Nếu ai lén sửa file cũ sau khi đã chạy → báo lỗi <code className="font-mono">Migration checksum mismatch</code> ngay.</td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-mono font-semibold">installed_on &amp; execution_time</td>
                  <td className="py-2 px-3">Thời điểm chạy và mất bao nhiêu mili-giây.</td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-mono font-semibold text-rose-600 dark:text-rose-400">success</td>
                  <td className="py-2 px-3"><code className="font-mono">true</code> hoặc <code className="font-mono">false</code>. Nếu có dòng <code className="font-mono">false</code>, Flyway khóa không cho chạy tiếp cho đến khi xử lý!</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* PHẦN 4: QUY TẮC ĐẶT TÊN & 3 LOẠI PREFIX */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-purple-100 text-purple-800 dark:bg-purple-900/60 dark:text-purple-300">
            PHẦN 4
          </span>
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            Quy Tắc Đặt Tên File, 3 Loại Prefix (<code className="font-mono">V / R / U</code>) &amp; Chiến Lược Timestamp
          </h3>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4 text-xs text-slate-700 dark:text-slate-300">
          <div className="p-3 rounded-lg bg-slate-900 text-slate-100 font-mono text-center text-sm">
            &lt;Prefix&gt;&lt;Version&gt;<span className="text-amber-400 font-extrabold">__</span>&lt;Description&gt;.sql
            <div className="text-[11px] text-amber-300 mt-1 font-sans">
              ⚠️ Sai lầm kinh điển nhất: Gõ 1 dấu gạch dưới (_) là Flyway lờ đi hoặc báo lỗi — BẮT BUỘC HAI dấu gạch dưới (__)!
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-1.5">
              <div className="font-bold text-emerald-800 dark:text-emerald-300">V — Versioned (Dùng 100% dự án)</div>
              <p>Chạy <strong>đúng 1 lần duy nhất</strong> theo thứ tự version tăng dần. Chạy xong coi như bất biến (Immutable).</p>
            </div>
            <div className="p-3.5 rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/20 space-y-1.5">
              <div className="font-bold text-blue-800 dark:text-blue-300">R — Repeatable (VD: R__views.sql)</div>
              <p><strong>Không có số version</strong>. Mỗi lần bạn sửa nội dung (đổi checksum) là Flyway tự chạy lại sau các file V. Chuyên dùng cho <code className="font-mono">CREATE OR REPLACE VIEW</code>, Function.</p>
            </div>
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 space-y-1.5">
              <div className="font-bold text-slate-800 dark:text-slate-200">U — Undo (Bản trả phí)</div>
              <p>Rollback lại file V tương ứng (chỉ có ở bản Teams/Enterprise). Bản Community miễn phí đi theo triết lý <strong>Roll-forward</strong>: viết file V mới để đảo ngược.</p>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
            <div className="font-bold text-slate-900 dark:text-white">
              2 chiến lược đánh Version (Nhìn thẳng vào 23 file thực tế của UPJ_Grad_IoT):
            </div>
            <p>
              • <strong>Giai đoạn đầu (Số tuần tự):</strong> <code className="font-mono">V1__Init_Auth_Schema.sql</code>,{' '}
              <code className="font-mono">V2__Init_IoT_Core.sql</code> → Nhược điểm khi làm team: Hoàng tạo <code className="font-mono">V3</code> nhánh F11, Sơn cũng tạo <code className="font-mono">V3</code> nhánh B07 → merge vào <code className="font-mono">develop</code> bị <strong>Version Clash</strong> nổ ngay!
            </p>
            <p>
              • <strong>Giai đoạn làm nhóm (Timestamp YYYYMMDDHHMMSS):</strong>{' '}
              <code className="font-mono">V20261031211500__create_user_dashboard_configs.sql</code> → Nhiều người code song song trên nhiều nhánh gần như <strong>0% trùng version</strong> vì khác nhau đến từng giây!
            </p>
          </div>
        </div>
      </section>

      {/* PHẦN 5: 5 LUẬT VÀNG VIẾT SQL MIGRATION CHUẨN PRODUCTION (ĐẦY ĐỦ 100%) */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-300">
            PHẦN 5
          </span>
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            5 Luật Vàng Viết File Migration SQL Chuẩn Production (Chi Tiết Từng Trường Hợp)
          </h3>
        </div>

        {/* Luật 1 */}
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-2 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
          <h4 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <span>Luật 1: Bất biến (Immutable) — Tuyệt đối KHÔNG sửa file đã merge/đã chạy</span>
          </h4>
          <p>
            Giả sử <code className="font-mono">V20261031211500__create_user_dashboard_configs.sql</code> đã chạy trên máy đồng đội. Hôm sau bạn muốn thêm cột <code className="font-mono">theme</code>:
          </p>
          <p>
            ❌ <strong>SAI:</strong> Mở file cũ thêm cột <code className="font-mono">theme</code> → Máy đồng đội báo lỗi <code className="font-mono">Checksum mismatch</code> (hoặc nếu tắt validate thì DB đồng đội <strong>không bao giờ có cột <code className="font-mono">theme</code></strong> vì Flyway tưởng file đó đã chạy rồi!).
          </p>
          <p>
            ✅ <strong>ĐÚNG:</strong> Tạo file mới <code className="font-mono">V20261128100000__add_theme_to_dashboard_configs.sql</code> chứa <code className="font-mono">ALTER TABLE dashboard_configs ADD COLUMN IF NOT EXISTS theme VARCHAR(20);</code>.
          </p>
        </div>

        {/* Luật 2: Idempotent */}
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
          <h4 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-blue-600" />
            <span>Luật 2: Viết SQL phòng vệ Idempotent (Tính lũy đẳng)</span>
          </h4>
          <p>
            <strong>Định nghĩa Idempotent:</strong> Một hành động là Idempotent nếu bạn <strong>chạy nó 1 lần hay chạy lặp lại 10 lần thì kết quả cuối cùng VẪN GIỐNG HỆT NHAU và KHÔNG GÂY LỖI</strong>.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/60">
              <strong>Ví von Idempotent ✅:</strong> Bấm nút <em>gọi thang máy</em> 1 lần hay bấm điên cuồng 5 lần → thang máy vẫn chỉ đến đúng 1 lần!
            </div>
            <div className="p-3 rounded-lg bg-rose-50/60 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/60">
              <strong>Ví von KHÔNG Idempotent ❌:</strong> Bấm nút <em>&quot;Nạp thêm 50.000đ&quot;</em> 1 lần là +50k, bấm 5 lần thành +250k!
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <div className="text-[11px] font-bold text-rose-600 dark:text-rose-400 mb-1">❌ KHÔNG phòng vệ (chạy lần 2 là NỔ LỖI!):</div>
              <pre className="p-3 rounded-lg bg-slate-900 text-rose-300 font-mono text-[11px] overflow-x-auto">{`ALTER TABLE daily_energy_usage
  ADD COLUMN updated_at TIMESTAMP;

INSERT INTO roles (name) VALUES ('ADMIN');`}</pre>
            </div>
            <div>
              <div className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 mb-1">✅ Phòng vệ Idempotent (chạy 10 lần vẫn êm ru!):</div>
              <pre className="p-3 rounded-lg bg-slate-900 text-emerald-300 font-mono text-[11px] overflow-x-auto">{`ALTER TABLE daily_energy_usage
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP;

INSERT INTO roles (name) VALUES ('ADMIN')
  ON CONFLICT (name) DO NOTHING;`}</pre>
            </div>
          </div>

          {/* Bảng phân biệt IF NOT EXISTS vs IF EXISTS */}
          <div className="overflow-x-auto pt-1">
            <table className="w-full text-left text-xs border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="py-2 px-3 font-bold">Từ khóa</th>
                  <th className="py-2 px-3 font-bold">Nghĩa tiếng Việt</th>
                  <th className="py-2 px-3 font-bold">Dùng với lệnh nào?</th>
                  <th className="py-2 px-3 font-bold">Ví dụ thực tế</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                <tr>
                  <td className="py-2 px-3 font-mono font-bold text-emerald-700 dark:text-emerald-400">IF NOT EXISTS</td>
                  <td className="py-2 px-3">&quot;Nếu <strong>CHƯA có</strong> thì mới làm&quot;</td>
                  <td className="py-2 px-3"><strong>TẠO / THÊM</strong> (<code className="font-mono">CREATE</code>, <code className="font-mono">ADD</code>)</td>
                  <td className="py-2 px-3 font-mono text-[11px]">CREATE TABLE IF NOT EXISTS ...<br />ADD COLUMN IF NOT EXISTS ...</td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-mono font-bold text-amber-700 dark:text-amber-400">IF EXISTS</td>
                  <td className="py-2 px-3">&quot;Nếu <strong>ĐANG có</strong> thì mới làm&quot;</td>
                  <td className="py-2 px-3"><strong>XÓA</strong> (<code className="font-mono">DROP</code>)</td>
                  <td className="py-2 px-3 font-mono text-[11px]">DROP TABLE IF EXISTS old_logs;<br />DROP COLUMN IF EXISTS legacy_col;</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Luật 3: Bẫy NOT NULL */}
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-2.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
          <h4 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-500" />
            <span>Luật 3: Bẫy thêm cột <code className="font-mono">NOT NULL</code> trên bảng ĐÃ CÓ DỮ LIỆU</span>
          </h4>
          <p>
            Nếu bảng <code className="font-mono">devices</code> đã có 500 dòng mà chạy{' '}
            <code className="font-mono text-rose-600 dark:text-rose-400">ALTER TABLE devices ADD COLUMN status VARCHAR(20) NOT NULL;</code>{' '}
            → <strong>NỔ LỖI NGAY</strong> vì 500 dòng cũ đang là <code className="font-mono">NULL</code>!
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <div className="font-bold text-slate-900 dark:text-white mb-1">Cách A: Có giá trị mặc định tĩnh</div>
              <pre className="p-2 rounded bg-slate-900 text-emerald-300 font-mono text-[11px] overflow-x-auto">{`ALTER TABLE devices
  ADD COLUMN IF NOT EXISTS status VARCHAR(20)
  NOT NULL DEFAULT 'ACTIVE';`}</pre>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <div className="font-bold text-slate-900 dark:text-white mb-1">Cách B: Expand → Backfill → Contract</div>
              <pre className="p-2 rounded bg-slate-900 text-sky-300 font-mono text-[11px] overflow-x-auto">{`-- 1. Expand: thêm cột cho phép NULL
ALTER TABLE devices ADD COLUMN IF NOT EXISTS type VARCHAR(30);
-- 2. Backfill: điền giá trị cho dòng cũ
UPDATE devices SET type = ... WHERE type IS NULL;
-- 3. Contract: giờ mới khóa NOT NULL
ALTER TABLE devices ALTER COLUMN type SET NOT NULL;`}</pre>
            </div>
          </div>
        </div>

        {/* Luật 4: Transactional DDL — PostgreSQL vs MySQL (NGUYÊN VẸN CHI TIẾT!) */}
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border-2 border-indigo-200 dark:border-indigo-900/70 shadow-sm space-y-4 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h4 className="font-bold text-sm text-indigo-900 dark:text-indigo-300 flex items-center gap-2">
              <Database className="w-4 h-4 text-indigo-600" />
              <span>Luật 4: Transactional DDL — So Sánh Sâu PostgreSQL vs MySQL (Nối Thẳng Từ ACID Roadmap!)</span>
            </h4>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-300">
              CỰC HAY HỎI PHỎNG VẤN
            </span>
          </div>

          <p>
            <strong>Nhắc lại gốc (Transaction &amp; Atomicity — &quot;Tất cả hoặc Không gì cả&quot;):</strong> Giống chuyển khoản ngân hàng: trừ 1 triệu tài khoản A <strong>VÀ</strong> cộng 1 triệu tài khoản B. Nếu Bước 1 xong mà Bước 2 lỗi → phải <strong>Rollback (hoàn tác)</strong> trả lại 1 triệu cho A.
          </p>

          <div>
            <div className="font-semibold text-slate-900 dark:text-white mb-1.5">
              Tình huống thực tế: Giả sử file <code className="font-mono">V10__update_devices.sql</code> có 3 câu DDL và câu số 3 GÕ SAI TÊN BẢNG:
            </div>
            <pre className="p-3.5 rounded-lg bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto">{`-- Bước 1 (ĐÚNG): Tạo bảng mới
CREATE TABLE device_logs (id UUID PRIMARY KEY);

-- Bước 2 (ĐÚNG): Thêm cột mới
ALTER TABLE devices ADD COLUMN firmware_ver VARCHAR(20);

-- Bước 3 (LỖI — gõ sai tên bảng thành devicessss!):
ALTER TABLE devicessss ADD COLUMN last_ping TIMESTAMP;   -- <-- NỔ LỖI Ở ĐÂY!`}</pre>
          </div>

          <p>
            Khi Flyway chạy file <code className="font-mono">V10</code>, nó luôn bọc cả 3 bước trong 1 Transaction (<code className="font-mono">BEGIN; ... COMMIT;</code>). Nhưng <strong>2 hệ quản trị DB phản ứng khác hẳn nhau:</strong>
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* PostgreSQL */}
            <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-2">
              <div className="font-bold text-sm text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Trên PostgreSQL (UPJ_Grad_IoT) — Có Transactional DDL</span>
              </div>
              <ul className="list-disc pl-4 space-y-1.5">
                <li>
                  PostgreSQL cho phép cả lệnh <strong>DDL (<code className="font-mono">CREATE</code>, <code className="font-mono">ALTER</code>)</strong> nằm bên trong Transaction giống như <code className="font-mono">INSERT/UPDATE</code>.
                </li>
                <li>
                  Khi Bước 3 nổ lỗi → PostgreSQL <strong>tự động Rollback xóa sạch Bước 1 và Bước 2</strong>!
                </li>
                <li>
                  <strong>Kết quả trong DB:</strong> Không có bảng <code className="font-mono">device_logs</code>, không có cột <code className="font-mono">firmware_ver</code> — DB quay về sạch bóng như chưa từng chạy <code className="font-mono">V10</code>. Bạn chỉ cần sửa <code className="font-mono">devicessss → devices</code> rồi bấm Run lại là xong gọn gàng!
                </li>
              </ul>
            </div>

            {/* MySQL */}
            <div className="p-4 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/50 dark:bg-rose-950/20 space-y-2">
              <div className="font-bold text-sm text-rose-800 dark:text-rose-300 flex items-center gap-1.5">
                <XCircle className="w-4 h-4 shrink-0" />
                <span>Trên MySQL — KHÔNG có Transactional DDL (Implicit Commit)</span>
              </div>
              <ul className="list-disc pl-4 space-y-1.5">
                <li>
                  Trong kiến trúc MySQL, hễ gặp bất kỳ lệnh DDL (<code className="font-mono">CREATE TABLE</code>, <code className="font-mono">ALTER TABLE</code>) nào là MySQL <strong>tự động ngầm bấm <code className="font-mono">COMMIT</code> chốt cứng ngay lập tức</strong> (gọi là <strong>Implicit Commit</strong>), không đợi hết file!
                </li>
                <li>
                  Nên khi chạy <code className="font-mono">V10</code> trên MySQL:
                  <br />→ Bước 1 chạy xong → <strong>Đã chốt cứng xuống ổ đĩa!</strong> (Bảng <code className="font-mono">device_logs</code> tồn tại thật).
                  <br />→ Bước 2 chạy xong → <strong>Đã chốt cứng xuống ổ đĩa!</strong> (Cột <code className="font-mono">firmware_ver</code> tồn tại thật).
                  <br />→ Bước 3 nổ lỗi → <strong>KHÔNG rollback được Bước 1 &amp; 2 nữa!</strong>
                </li>
                <li>
                  <strong>Hậu quả (Trạng thái &quot;nửa vời&quot; / Half-applied):</strong> Bảng <code className="font-mono">flyway_schema_history</code> đánh dấu <code className="font-mono">V10</code> là <code className="font-mono">success = FALSE</code>. Khi bạn sửa Bước 3, chạy <code className="font-mono">flyway repair</code> xóa dòng fail rồi chạy lại <code className="font-mono">V10</code> → <strong>lại nổ lỗi ngay ở Bước 1 vì <code className="font-mono">device_logs</code> đã tồn tại rồi!</strong>
                </li>
                <li className="text-emerald-800 dark:text-emerald-300 font-medium">
                  💡 Lúc này thấy <strong>Luật 2 Idempotent (<code className="font-mono">IF NOT EXISTS</code>)</strong> cứu nguy thế nào chưa? Có <code className="font-mono">IF NOT EXISTS</code> ở Bước 1 &amp; 2 thì chạy lại <code className="font-mono">V10</code> vẫn trôi tuột qua để hoàn tất Bước 3!
                </li>
              </ul>
            </div>
          </div>
        </div>

        {/* Luật 5 */}
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
          <h4 className="font-bold text-sm text-slate-900 dark:text-white mb-1">
            Luật 5: 1 File = 1 Mục đích rõ ràng &amp; Lưu ý khóa bảng trên Production
          </h4>
          <p>
            Không nhồi 10 tính năng không liên quan vào cùng 1 file SQL dài 500 dòng. Trên bảng Production hàng chục triệu dòng,{' '}
            <code className="font-mono">CREATE INDEX</code> thông thường sẽ khóa ghi (<code className="font-mono">LOCK TABLE</code>), nên kỹ sư Production dùng{' '}
            <code className="font-mono">CREATE INDEX CONCURRENTLY</code> (chú ý lệnh này trong PostgreSQL chạy ngoài Transaction).
          </p>
        </div>
      </section>

      {/* PHẦN 6: GIẢI MÃ KHỐI PL/PGSQL DO $$ DECLARE ... BEGIN ... END $$; */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-cyan-100 text-cyan-800 dark:bg-cyan-900/60 dark:text-cyan-300">
            PHẦN 6
          </span>
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            Giải Mã Khối PL/pgSQL <code className="font-mono">DO $$ DECLARE ... BEGIN ... END $$;</code> Trong Dự Án
          </h3>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
          <p>
            <strong>Tại sao lại có cú pháp lạ như vậy?</strong> SQL thông thường (<code className="font-mono">SELECT</code>, <code className="font-mono">UPDATE</code>, <code className="font-mono">ALTER</code>) chỉ chạy từng câu rời rạc — nó <strong>KHÔNG khai báo được biến</strong> và <strong>KHÔNG có <code className="font-mono">if / else</code></strong> để rẽ nhánh logic! Vì vậy PostgreSQL tích hợp sẵn ngôn ngữ lập trình thủ tục tên là <strong>PL/pgSQL</strong> (như viết 1 hàm Java ngắn chạy thẳng bên trong Database).
          </p>

          <p>
            <strong>File thực tế trong dự án:</strong>{' '}
            <code className="font-mono text-cyan-700 dark:text-cyan-400">
              V20260924100000__enforce_device_constraints_and_backfill.sql
            </code>
          </p>

          <pre className="p-4 rounded-xl bg-slate-900 text-slate-100 font-mono text-[11px] leading-relaxed overflow-x-auto">{`DO $$                              -- Mở 1 khối code ẩn danh (chạy 1 lần rồi bỏ, không lưu thành Stored Procedure)
DECLARE                            -- Khu vực khai báo biến cục bộ (giống đầu hàm Java)
    default_space_id UUID;         -- Tương đương Java: UUID defaultSpaceId = null;
BEGIN                              -- Mở thân hàm (như dấu '{' trong Java)

    -- Lấy id của phòng cũ nhất, gán thẳng (INTO) vào biến default_space_id
    SELECT id INTO default_space_id FROM spaces ORDER BY created_at ASC LIMIT 1;

    -- Rẽ nhánh y hệt if / else trong Java:
    IF default_space_id IS NOT NULL THEN
        -- Nếu có ít nhất 1 phòng: gom hết thiết bị mồ côi (space_id IS NULL) vào phòng đó (Backfill)
        UPDATE devices SET space_id = default_space_id WHERE space_id IS NULL;
    ELSE
        -- Nếu hệ thống chưa có phòng nào cả: xóa mềm các thiết bị mồ côi để không vi phạm NOT NULL phía dưới
        UPDATE devices SET deleted_at = CURRENT_TIMESTAMP WHERE space_id IS NULL;
    END IF;                        -- Đóng lệnh if

END $$;                            -- Đóng thân hàm ('}') và kết thúc khối DO`}</pre>

          <div className="p-3.5 rounded-xl bg-cyan-50/60 dark:bg-cyan-950/25 border border-cyan-200 dark:border-cyan-900/60">
            <strong className="text-cyan-900 dark:text-cyan-300">Cặp dấu <code className="font-mono">$$</code> (Dollar-quoting) là gì?</strong>{' '}
            Về cú pháp PostgreSQL, toàn bộ code bên trong <code className="font-mono">DO ...</code> phải bọc trong chuỗi (như dấu nháy đơn <code className="font-mono">&#39;...&#39;</code>). Nhưng nếu dùng nháy đơn thì lỡ bên trong có chữ <code className="font-mono">&#39;ACTIVE&#39;</code> lại phải escape thành <code className="font-mono">&#39;&#39;ACTIVE&#39;&#39;</code> cực rối → PostgreSQL sinh ra cặp <code className="font-mono">$$</code> mở và <code className="font-mono">$$</code> đóng để viết mọi thứ bên trong thoải mái không cần escape!
          </div>
        </div>
      </section>

      {/* PHẦN 7: GIẢI PHẪU APPLICATION.YAML TRONG UPJ_GRAD_IOT */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300">
            PHẦN 7
          </span>
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            Giải Phẫu Từng Dòng Cấu Hình Flyway Trong <code className="font-mono">application.yaml</code>
          </h3>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
          <pre className="p-4 rounded-xl bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto">{`spring:
  jpa:
    hibernate:
      ddl-auto: validate            # (1) Giao toàn quyền sửa DB cho Flyway; Hibernate chỉ đối chiếu @Entity
  flyway:
    enabled: true                   # (2) Bật Flyway tự chạy lúc Spring Boot khởi động
    baseline-on-migrate: true       # (3) Nếu DB đã có bảng sẵn nhưng chưa cài Flyway → tự đánh mốc baseline
    baseline-version: "0"           #     Đặt mốc "0" để V1, V2... vẫn chạy được nếu DB mới
    locations: classpath:db/migration  # (4) Thư mục chứa toàn bộ 23 file V*__*.sql
    out-of-order: true              # (5) CỰC QUAN TRỌNG KHI DÙNG TIMESTAMP!
    validate-on-migrate: false      # (6) Trade-off giữa môi trường Dev và Production!`}</pre>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
              <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Code2 className="w-4 h-4 text-indigo-500" />
                <span>Tại sao phải bật <code className="font-mono">out-of-order: true</code>?</span>
              </div>
              <p>
                Bạn A tạo <code className="font-mono">V20261021...</code> trên nhánh A; bạn B tạo <code className="font-mono">V20261022...</code> trên nhánh B và <strong>merge trước</strong> → DB lên mốc <code className="font-mono">20261022</code>. Hôm sau bạn A mới merge <code className="font-mono">V20261021...</code>. Mặc định <code className="font-mono">out-of-order: false</code>, Flyway sẽ từ chối chạy và crash app vì thấy <code className="font-mono">20261021 &lt; 20261022</code>. Bật <code className="font-mono">true</code> cho phép chạy bổ sung các file timestamp cũ hơn mới được merge!
              </p>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
              <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <FileCode2 className="w-4 h-4 text-amber-500" />
                <span>Đánh đổi <code className="font-mono">validate-on-migrate: false</code></span>
              </div>
              <p>
                Ở môi trường dev nhiều máy Windows/Mac, Git dễ tự đổi ký tự xuống dòng <code className="font-mono">LF ↔ CRLF</code> làm lệch <code className="font-mono">checksum</code> vô hại nên nhóm tạm tắt. <strong>Nhưng khi bảo vệ / phỏng vấn PHẢI khẳng định:</strong> Trên Production thực tế <strong>bắt buộc bật <code className="font-mono">true</code></strong> (và khóa line ending bằng <code className="font-mono">.gitattributes</code>) để đảm bảo toàn vẹn lịch sử schema!
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* PHẦN 8: 3 CÂU HỎI PHẢN BIỆN & PHỎNG VẤN KINH ĐIỂN */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-300">
            PHẦN 8
          </span>
          <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <HelpCircle className="w-4 h-4 text-rose-500" />
            <span>3 Câu Hỏi Phản Biện &amp; Phỏng Vấn Kinh Điển Về Flyway</span>
          </h3>
        </div>

        <div className="space-y-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-1.5">
            <div className="font-bold text-slate-900 dark:text-white">
              Câu 1: Trên Production báo lỗi &quot;Migration checksum mismatch for version 20261031211500&quot;, em xử lý thế nào?
            </div>
            <p>
              Kiểm tra <code className="font-mono">git diff</code> xem tại sao file cũ thay đổi: (1) Nếu có người <strong>lỡ sửa thêm logic vào file cũ</strong> → revert file cũ về nguyên bản như lúc chạy trên Prod, tách phần thay đổi đó ra <strong>1 file migration V mới</strong>. (2) Nếu chỉ do đổi comment/whitespace/CRLF-LF vô hại (đã xác minh không đổi schema) → mới cân nhắc chạy <code className="font-mono">flyway repair</code> để cập nhật lại checksum trong <code className="font-mono">flyway_schema_history</code>.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-1.5">
            <div className="font-bold text-slate-900 dark:text-white">
              Câu 2: So sánh Flyway vs Liquibase — tại sao dự án chọn Flyway?
            </div>
            <p>
              • <strong>Flyway (SQL-first):</strong> Viết thẳng SQL thuần PostgreSQL nên tận dụng tối đa sức mạnh <code className="font-mono">JSONB</code>, <code className="font-mono">gen_random_uuid()</code>, Expression Index <code className="font-mono">COALESCE</code>, khối <code className="font-mono">DO $$</code>; nhẹ, dễ đọc, ít tầng trừu tượng.<br />
              • <strong>Liquibase:</strong> Mạnh về định nghĩa trừu tượng bằng XML/YAML/JSON (viết 1 lần chạy đa hệ quản trị DB Oracle/MySQL/PostgreSQL) và hỗ trợ rollback miễn phí.<br />
              → <code className="font-mono">UPJ_Grad_IoT</code> cố định dùng <strong>PostgreSQL</strong> và khai thác sâu tính năng đặc thù PostgreSQL nên <strong>Flyway là lựa chọn gọn nhẹ và tối ưu nhất</strong>.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-1.5">
            <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-teal-600" />
              <span>Câu 3: Chạy 3 instance Backend Spring Boot song song cùng trỏ 1 PostgreSQL, lúc boot cùng lúc Flyway có chạy đè nhau không?</span>
            </div>
            <p>
              <strong>Không bị!</strong> Trước khi chạy migration, Flyway tự động dùng cơ chế <strong>Lock ở tầng Database</strong> (trên PostgreSQL là <strong>Advisory Lock / Table Lock</strong> trên <code className="font-mono">flyway_schema_history</code>). Instance 1 giữ khóa và chạy migration trước; Instance 2 &amp; 3 đứng đợi đến khi khóa được nhả, đọc lại bảng lịch sử thấy version mới nhất đã chạy rồi thì bỏ qua và boot tiếp bình thường!
            </p>
          </div>
        </div>
      </section>

      {/* Footer tip */}
      <div className="p-3.5 rounded-xl bg-slate-100/80 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-400 flex items-center gap-2">
        <Layers className="w-4 h-4 text-teal-600 shrink-0" />
        <span>
          <strong>Luyện tập ngay:</strong> Bạn có thể sang tab <em>Kiến thức nền Backend → Luyện bảo vệ</em> (Câu 16, 17, 18) để tự kiểm tra lại kiến thức Flyway bằng hình thức hỏi đáp phản biện!
        </span>
      </div>
    </div>
  );
};
