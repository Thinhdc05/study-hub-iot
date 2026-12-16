import React, { useState } from 'react';
import { 
  Database, 
  Layers, 
  HelpCircle, 
  Bookmark, 
  Edit3, 
  CheckCircle2, 
  XCircle, 
  Sparkles, 
  Scale, 
  Cpu, 
  Check, 
  ShieldCheck, 
  Zap,
  Bot
} from 'lucide-react';

interface SqlVsNosqlViewProps {
  personalNotes: Record<string, string>;
  onSavePersonalNote: (key: string, note: string) => void;
}

export const SqlVsNosqlView: React.FC<SqlVsNosqlViewProps> = ({
  personalNotes,
  onSavePersonalNote,
}) => {
  const [editingNoteKey, setEditingNoteKey] = useState<string | null>(null);
  const [tempNoteText, setTempNoteText] = useState<string>('');

  const noteKey = 'personal_note_sql_vs_nosql';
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
          <Scale className="w-6 h-6 text-blue-600 dark:text-blue-400" />
          <span>Bản Chất: SQL vs NoSQL & Tại Sao Dự Án Chọn PostgreSQL?</span>
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Hiểu sâu ranh giới giao thoa, so sánh ACID vs BASE, lý do PostgreSQL đánh bại MongoDB/MySQL/SQL Server và 2 bài toán kiến trúc sống còn trong đồ án.
        </p>
      </div>

      {/* Personal Note Pad */}
      <div className="p-4 rounded-xl bg-blue-50/60 dark:bg-slate-800/60 border border-blue-200/80 dark:border-slate-700">
        <div className="flex items-center justify-between text-xs font-semibold text-blue-900 dark:text-blue-300 mb-1.5">
          <span className="flex items-center gap-1.5">
            <Bookmark className="w-4 h-4 text-blue-600" />
            <span>Ghi chú riêng của tôi về SQL vs NoSQL:</span>
          </span>
          {editingNoteKey !== noteKey && (
            <button
              onClick={handleStartEdit}
              className="text-xs text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 font-medium"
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
              className="w-full text-xs p-2.5 rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none"
              placeholder="Gõ mẹo nhớ: PostgreSQL là tủ gỗ tốt có khay xốp co giãn JSONB, bảo vệ khóa ngoại User -> System -> Space..."
            />
            <div className="flex items-center gap-2 justify-end">
              <button
                onClick={() => setEditingNoteKey(null)}
                className="px-2.5 py-1 text-xs rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300"
              >
                Hủy
              </button>
              <button
                onClick={handleSave}
                className="px-3 py-1 text-xs rounded bg-blue-600 text-white font-medium"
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

      {/* 1. ĐỊNH NGHĨA & HÌNH TƯỢNG ĐỜI THƯỜNG */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* SQL Box */}
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
            <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
              <Database className="w-4 h-4 text-blue-600" />
              <span>1. SQL (RDBMS) là gì?</span>
            </h3>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300 font-bold">
              Quan Hệ (Relational)
            </span>
          </div>

          <div className="text-xs text-slate-600 dark:text-slate-300 space-y-2 leading-relaxed">
            <p>
              <strong>Định nghĩa:</strong> Quản trị dữ liệu theo mô hình quan hệ bảng (Tables), gồm các hàng (Rows) và cột (Columns) với cấu trúc cố định (Static Schema) và ràng buộc khóa chặt chẽ.
            </p>
            <div className="p-3 rounded-lg bg-blue-50/50 dark:bg-blue-950/30 border border-blue-100 dark:border-blue-900/40 text-blue-950 dark:text-blue-200 italic">
              <strong>Ví von đời thường:</strong> Như một cuốn sổ kế toán bìa cứng kẻ sẵn cột (Họ tên, Năm sinh, Số tiền). Mọi dòng ghi chép bắt buộc phải tuân theo đúng thứ tự và kiểu dữ liệu của các cột đã kẻ sẵn.
            </div>
            <div>
              <span className="font-semibold text-slate-700 dark:text-slate-200 block mb-1">Các đại diện phổ biến:</span>
              <ul className="list-disc list-inside space-y-0.5 text-slate-500 dark:text-slate-400">
                <li><strong>PostgreSQL:</strong> Chuẩn quan hệ mạnh nhất, mở rộng JSONB.</li>
                <li><strong>MySQL:</strong> Phổ biến web truyền thống (LAMP/MERN).</li>
                <li><strong>Microsoft SQL Server:</strong> Doanh nghiệp hệ .NET / Windows.</li>
                <li><strong>Oracle Database:</strong> Ngân hàng, viễn thông lớn, chi phí cao.</li>
                <li><strong>SQLite:</strong> Nhúng gọn nhẹ trực tiếp trong app mobile/thiết bị.</li>
              </ul>
            </div>
          </div>
        </div>

        {/* NoSQL Box */}
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
            <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
              <Layers className="w-4 h-4 text-purple-600" />
              <span>2. NoSQL là gì?</span>
            </h3>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-300 font-bold">
              Phi Quan Hệ (Not Only SQL)
            </span>
          </div>

          <div className="text-xs text-slate-600 dark:text-slate-300 space-y-2 leading-relaxed">
            <p>
              <strong>Định nghĩa:</strong> Cơ sở dữ liệu phi quan hệ, không dùng mô hình bảng cứng nhắc. Lưu trữ dữ liệu phi cấu trúc hoặc bán cấu trúc với khả năng mở rộng quy mô theo chiều ngang (Horizontal Scaling) cực nhanh.
            </p>
            <div className="p-3 rounded-lg bg-purple-50/50 dark:bg-purple-950/30 border border-purple-100 dark:border-purple-900/40 text-purple-950 dark:text-purple-200 italic">
              <strong>Ví von đời thường:</strong> Như một ngăn kéo chứa các phong bì tài liệu. Mỗi phong bì (Document) chứa số lượng giấy tờ khác nhau: phong bì có 3 tờ giấy, phong bì có 1 ảnh và 1 bài báo. Không bắt buộc phải giống nhau.
            </div>
            <div>
              <span className="font-semibold text-slate-700 dark:text-slate-200 block mb-1">Phân loại & Đại diện chính:</span>
              <ul className="list-disc list-inside space-y-0.5 text-slate-500 dark:text-slate-400">
                <li><strong>Document (Tài liệu JSON):</strong> MongoDB, CouchDB.</li>
                <li><strong>Key-Value (Khóa - Giá trị trên RAM):</strong> Redis, Memcached.</li>
                <li><strong>Wide-Column (Cột rộng ghi log lớn):</strong> Cassandra, HBase.</li>
                <li><strong>Graph (Mạng lưới quan hệ):</strong> Neo4j, Amazon Neptune.</li>
              </ul>
            </div>
          </div>
        </div>
      </div>

      {/* 2. BẢNG SO SÁNH TRỰC DIỆN 5 TIÊU CHÍ (ACID VS BASE) */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
        <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
          <span>3. Sự Khác Nhau Cốt Lõi Giữa SQL và NoSQL</span>
        </h3>

        <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg text-xs">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-b border-slate-200 dark:border-slate-700 font-bold">
                <th className="py-2.5 px-3">Tiêu Chí So Sánh</th>
                <th className="py-2.5 px-3 text-blue-600 dark:text-blue-400">SQL (RDBMS)</th>
                <th className="py-2.5 px-3 text-purple-600 dark:text-purple-400">NoSQL</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              <tr>
                <td className="py-2.5 px-3 font-semibold">Cấu trúc dữ liệu (Schema)</td>
                <td className="py-2.5 px-3"><strong>Cố định (Static Schema):</strong> Phải khai báo <code>CREATE TABLE</code> trước. Thêm cột mới phải <code>ALTER TABLE</code>.</td>
                <td className="py-2.5 px-3"><strong>Động (Dynamic / Schema-less):</strong> Mỗi bản ghi có thể có các trường dữ liệu tùy biến khác nhau.</td>
              </tr>
              <tr>
                <td className="py-2.5 px-3 font-semibold">Tính toàn vẹn & Giao dịch</td>
                <td className="py-2.5 px-3">
                  <strong>Chuẩn ACID tuyệt đối:</strong> Atomicity (Nguyên tử), Consistency (Nhất quán), Isolation (Cô lập), Durability (Bền vững). Có khóa ngoại FK bảo vệ.
                </td>
                <td className="py-2.5 px-3">
                  <strong>Chuẩn BASE (Tính sẵn sàng):</strong> Basically Available, Soft state, Eventual consistency. Chấp nhận dữ liệu đồng bộ mất vài giây.
                </td>
              </tr>
              <tr>
                <td className="py-2.5 px-3 font-semibold">Khả năng mở rộng (Scaling)</td>
                <td className="py-2.5 px-3"><strong>Mở rộng dọc (Vertical Scaling):</strong> Nâng cấp CPU, RAM, ổ cứng của máy chủ đang chạy.</td>
                <td className="py-2.5 px-3"><strong>Mở rộng ngang (Horizontal Scaling):</strong> Ghép thêm hàng loạt máy chủ giá rẻ vào cụm (Cluster / Sharding) để chia tải.</td>
              </tr>
              <tr>
                <td className="py-2.5 px-3 font-semibold">Ngôn ngữ truy vấn</td>
                <td className="py-2.5 px-3">Chuẩn hóa SQL: <code>SELECT ... FROM ... JOIN</code>.</td>
                <td className="py-2.5 px-3">Mỗi loại có API riêng (Ví dụ MongoDB dùng hàm JSON: <code>db.collection.find()</code>).</td>
              </tr>
              <tr>
                <td className="py-2.5 px-3 font-semibold">Khi nào NÊN dùng?</td>
                <td className="py-2.5 px-3">Hệ thống phân quyền, quan hệ nhiều tầng phức tạp, tài chính giao dịch cần nhất quán tuyệt đối.</td>
                <td className="py-2.5 px-3">Dữ liệu biến đổi liên tục, bộ nhớ đệm Caching (Redis), hàng triệu log click chuột/bản ghi mỗi giây.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. VỊ TRÍ CỦA POSTGRESQL & TẠI SAO LẠI ĐÁNH BẠI CÁC ĐỐI THỦ */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
        <div className="border-b border-slate-100 dark:border-slate-800 pb-2">
          <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-500" />
            <span>4. Tại Sao Dự Án "UPJ Grad IoT" Chọn PostgreSQL Thay Vì MySQL, MongoDB, SQL Server?</span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            PostgreSQL là hệ quản trị <strong>Object-Relational (Đối tượng – Quan hệ)</strong> đứng ở giao thoa hoàn hảo giữa 2 thế giới.
          </p>
        </div>

        {/* Ví von chiếc tủ */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40">
            <span className="font-bold text-slate-700 dark:text-slate-300 block mb-1">SQL Thuần (MySQL / SQL Server)</span>
            <p className="text-slate-500 dark:text-slate-400">
              Chiếc tủ có các ngăn kéo đóng đinh kích thước cố định. Đồ vật bỏ vào bắt buộc phải vừa khít ngăn kéo đã định sẵn từ trước.
            </p>
          </div>

          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40">
            <span className="font-bold text-slate-700 dark:text-slate-300 block mb-1">NoSQL Thuần (MongoDB)</span>
            <p className="text-slate-500 dark:text-slate-400">
              Chiếc thùng chứa khổng lồ. Muốn ném tài liệu gì vào cũng được, rất tự do nhưng không có then cài, dễ lộn xộn và khó kiểm soát liên kết.
            </p>
          </div>

          <div className="p-3 rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/30">
            <span className="font-bold text-blue-900 dark:text-blue-300 block mb-1">PostgreSQL (Lựa chọn của dự án)</span>
            <p className="text-blue-950 dark:text-blue-200">
              Chiếc tủ có khung sườn gỗ tốt vững chắc (các bảng quan hệ khóa ngoại), nhưng bên trong các ngăn kéo lại có các <strong>khay xốp co giãn (cột JSONB)</strong> để nhét vừa bất kỳ loại thiết bị nào!
            </p>
          </div>
        </div>

        {/* So sánh chi tiết 3 đối thủ */}
        <div className="space-y-3 text-xs">
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/30 dark:bg-slate-800/30 space-y-1.5">
            <div className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <span className="text-blue-600 font-mono">1.</span>
              <span>So với MySQL:</span>
            </div>
            <ul className="list-disc list-inside space-y-1 text-slate-600 dark:text-slate-300 pl-2">
              <li>
                <strong>Khác biệt JSONB:</strong> MySQL có kiểu <code>JSON</code>, nhưng bản chất chỉ là lưu chuỗi text có kiểm tra cú pháp. PostgreSQL có kiểu <strong><code>JSONB</code> (Binary JSON)</strong> vượt trội: hỗ trợ đánh chỉ mục <strong>GIN Index (Generalized Inverted Index)</strong>. Nhờ GIN Index, việc tìm kiếm thuộc tính nằm sâu bên trong file cấu hình hay log cảm biến diễn ra với tốc độ tức thì $O(1)$ hoặc $O(\log N)$ thay vì phải quét toàn bảng.
              </li>
              <li>
                <strong>Khả năng mở rộng TimescaleDB:</strong> PostgreSQL có sẵn extension TimescaleDB biến database thành chuỗi thời gian chuyên dụng cho cảm biến IoT mà không cần cài thêm DB phụ.
              </li>
            </ul>
          </div>

          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/30 dark:bg-slate-800/30 space-y-1.5">
            <div className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <span className="text-purple-600 font-mono">2.</span>
              <span>So với MongoDB:</span>
            </div>
            <ul className="list-disc list-inside space-y-1 text-slate-600 dark:text-slate-300 pl-2">
              <li>
                <strong>Bảo vệ cấu trúc quan hệ:</strong> Hệ thống có mô hình phân cấp rất chặt: <code>User ➔ System ➔ Space ➔ Device ➔ Rule</code>. Nếu dùng MongoDB, sẽ không có khóa ngoại (Foreign Key) và ràng buộc toàn vẹn dữ liệu. Khi xóa một phòng (Space), việc dọn dẹp các thiết bị hoặc kiểm tra quyền sở hữu rất dễ bị sót dữ liệu "rác" mồ côi (orphan records).
              </li>
              <li>
                <strong>Giao dịch an toàn:</strong> Spring Boot + Spring Data JPA kết hợp với PostgreSQL hỗ trợ transaction mạnh mẽ (<code>@Transactional</code>), đảm bảo an toàn tuyệt đối khi Claim thiết bị hay tính tiền điện.
              </li>
            </ul>
          </div>

          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/30 dark:bg-slate-800/30 space-y-1.5">
            <div className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <span className="text-emerald-600 font-mono">3.</span>
              <span>So với Microsoft SQL Server:</span>
            </div>
            <ul className="list-disc list-inside space-y-1 text-slate-600 dark:text-slate-300 pl-2">
              <li>
                <strong>Bản quyền & Chi phí:</strong> SQL Server là phần mềm thương mại đắt đỏ. Bản miễn phí (Express) bị giới hạn ngặt nghèo (tối đa 1.4GB RAM và 10GB dung lượng database). PostgreSQL hoàn toàn **miễn phí, mã nguồn mở**, không giới hạn tài nguyên.
              </li>
              <li>
                <strong>Triển khai Docker:</strong> PostgreSQL chạy cực nhẹ trên Linux và Docker Compose trong quy trình CI/CD của nhóm.
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* 4. HAI BÀI TOÁN SỐNG CÒN TRONG ĐỒ ÁN */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
        <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
          <Zap className="w-4 h-4 text-amber-500" />
          <span>5. Hai Bài Toán Thực Tế Trong Dự Án Chỉ PostgreSQL Mới Giải Quyết Được</span>
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {/* Bài toán 1 */}
          <div className="p-4 rounded-xl border border-blue-100 dark:border-blue-900/40 bg-blue-50/30 dark:bg-blue-950/20 space-y-2">
            <span className="font-bold text-blue-900 dark:text-blue-300 flex items-center gap-1.5">
              <Cpu className="w-4 h-4 text-blue-600" />
              <span>Bài toán 1: Thiết bị không cố định thuộc tính (Generic Device)</span>
            </span>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Mỗi cảm biến có thông số khác nhau: Đèn chỉ có <code>{`{ "power": "ON/OFF" }`}</code>, nhưng cảm biến nhiệt ẩm có <code>{`{ "temp": 28.5, "humidity": 65 }`}</code>, cảm biến khí gas có <code>{`{ "ppm": 120 }`}</code>.
            </p>
            <p className="text-slate-600 dark:text-slate-300">
              $\rightarrow$ Thay vì tạo hàng chục bảng riêng cho từng loại thiết bị gây rối loạn database, nhóm em chỉ cần <strong>1 bảng <code>devices</code> duy nhất</strong> kết hợp cột <code>attributes</code> kiểu <strong>JSONB</strong>!
            </p>
          </div>

          {/* Bài toán 2 */}
          <div className="p-4 rounded-xl border border-purple-100 dark:border-purple-900/40 bg-purple-50/30 dark:bg-purple-950/20 space-y-2">
            <span className="font-bold text-purple-900 dark:text-purple-300 flex items-center gap-1.5">
              <Bot className="w-4 h-4 text-purple-600" />
              <span>Bài toán 2: Sinh cấu hình bằng AI (Generative Setup)</span>
            </span>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Khi người dùng nhập câu lệnh tiếng Việt: <em>"Tạo cho tôi phòng ngủ có đèn ngủ chân 18 và quạt trần chân 19"</em>, AI sinh ra một khối cấu hình JSON cây phân cấp.
            </p>
            <p className="text-slate-600 dark:text-slate-300">
              $\rightarrow$ Backend Spring Boot chỉ cần validate JSON Schema xong là có thể lưu trực tiếp vào trường <strong>JSONB</strong> mà không cần xé nhỏ thành hàng chục câu lệnh INSERT phức tạp!
            </p>
          </div>
        </div>
      </div>

      {/* 5. CHEAT NOTE TRẢ LỜI PHẢN BIỆN HỘI ĐỒNG */}
      <div className="p-4 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-xs space-y-2">
        <div className="font-bold text-amber-900 dark:text-amber-300 flex items-center gap-2">
          <HelpCircle className="w-4 h-4 text-amber-600" />
          <span>KỊCH BẢN TRẢ LỜI PHẢN BIỆN HỘI ĐỒNG (ĂN ĐIỂM TUYỆT ĐỐI)</span>
        </div>
        <div className="text-amber-950 dark:text-amber-200/90 leading-relaxed space-y-2">
          <p className="font-semibold text-slate-800 dark:text-slate-200">
            Hội đồng hỏi xoáy: "Tại sao lưu trữ thiết bị và số đo IoT các em không dùng MongoDB cho linh hoạt mà lại dùng cơ sở dữ liệu quan hệ SQL?"
          </p>
          <div className="p-3 rounded-lg bg-white/80 dark:bg-slate-900/80 border border-amber-300 dark:border-amber-800 text-slate-800 dark:text-slate-200 space-y-1 italic">
            <p><strong>Trả lời dõng dạc 3 bước:</strong></p>
            <p>
              1. <em>"Dạ thưa thầy cô, hệ thống của nhóm em cần quản lý chặt chẽ cấu trúc phân quyền đa người dùng và phân cấp không gian (<strong>User ➔ System ➔ Space ➔ Device</strong>), nên bắt buộc phải có tính toàn vẹn dữ liệu và giao dịch ACID mạnh mẽ của SQL để tránh dữ liệu mồ côi."</em>
            </p>
            <p>
              2. <em>"Đồng thời, nhóm em chọn <strong>PostgreSQL</strong> vì nó hỗ trợ kiểu dữ liệu <strong>JSONB kết hợp chỉ mục GIN</strong>, cho phép nhóm lưu trữ động các thuộc tính thiết bị và log cảm biến linh hoạt hệt như NoSQL mà vẫn đảm bảo tính ràng buộc quan hệ vững chắc."</em>
            </p>
            <p>
              3. <em>"Nhờ đó, nhóm em tận dụng được ưu điểm của cả 2 thế giới mà không phải tốn tài nguyên vận hành song song 2 cơ sở dữ liệu riêng biệt ạ!"</em>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

