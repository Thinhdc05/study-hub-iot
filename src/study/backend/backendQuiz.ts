export interface BackendQuestion {
  id: number;
  topic: string;
  prompt: string;
  answer: string;
  keywords: string[];
}

export const backendQuestions: BackendQuestion[] = [
  {
    id: 1,
    topic: 'transactions',
    prompt: 'Một Service bắt lỗi câu SQL thứ ba rồi chỉ ghi log. Hai câu trước có được commit không?',
    answer:
      'Cần xem lỗi phát sinh ở đâu và giao dịch đang ở trạng thái nào. Nếu phương thức trả về bình thường và giao dịch còn hợp lệ, Spring có thể commit. Nếu DB hoặc một phương thức tham gia đã đánh dấu rollback-only, giao dịch vẫn rollback và có thể báo UnexpectedRollbackException ở biên ngoài.',
    keywords: ['proxy', 'rollback-only', 'trạng thái giao dịch'],
  },
  {
    id: 2,
    topic: 'transactions',
    prompt:
      'Phương thức a() không có transaction gọi this.b(), còn b() có @Transactional. Spring mở giao dịch ở đâu?',
    answer:
      'Với Spring proxy-based AOP, lời gọi this.b() đi thẳng tới đối tượng đích. Annotation trên b() không mở giao dịch mới qua lời gọi đó. Nếu a() đang chạy trong một giao dịch sẵn có, b() vẫn thực thi bên trong giao dịch ấy.',
    keywords: ['self-invocation', 'AOP proxy'],
  },
  {
    id: 3,
    topic: 'security',
    prompt:
      'Token đã hết hạn trước khi request vào Controller. Vì sao GlobalExceptionHandler không trả lỗi này?',
    answer:
      'JwtAuthenticationFilter chạy ở tầng filter trước DispatcherServlet. API bảo vệ sẽ được Spring Security dẫn tới AuthenticationEntryPoint, nơi trả JSON 401. GlobalExceptionHandler thuộc tầng MVC.',
    keywords: ['Filter', 'DispatcherServlet', '401'],
  },
  {
    id: 4,
    topic: 'security',
    prompt: 'Một tài khoản role USER gọi API quản trị. Mã HTTP và handler nào tương ứng?',
    answer:
      'Khi token hợp lệ và request đã xác thực, thiếu ROLE_SUPER_ADMIN dẫn tới 403. JwtAccessDeniedHandler xử lý. Trường hợp request chưa xác thực mới đi theo nhánh 401.',
    keywords: ['403', 'ROLE_SUPER_ADMIN', 'AccessDeniedHandler'],
  },
  {
    id: 5,
    topic: 'tokens',
    prompt: 'Điều gì xảy ra nếu payload của Access Token bị sửa sau khi token đã ký?',
    answer:
      'Phần đã ký gồm header và payload đã encode. Thay payload làm chữ ký hiện tại mất hiệu lực. Backend từ chối token khi xác minh chữ ký, nên request tới API bảo vệ không xác thực được.',
    keywords: ['payload', 'chữ ký', 'xác minh'],
  },
  {
    id: 6,
    topic: 'tokens',
    prompt: 'Vì sao dự án kiểm tra claim type khi Access và Refresh Token dùng chung khóa?',
    answer:
      'Chữ ký xác minh token do bên sở hữu khóa phát hành. Kiểm tra type giới hạn token vào đúng mục đích. API nghiệp vụ yêu cầu ACCESS, còn endpoint làm mới yêu cầu REFRESH và trạng thái refresh hợp lệ.',
    keywords: ['ACCESS', 'REFRESH', 'type'],
  },
  {
    id: 7,
    topic: 'tokens',
    prompt: 'Vì sao JwtProvider dùng UTF-8 khi tạo khóa và JJWT kiểm tra độ dài theo đơn vị nào?',
    answer:
      'UTF-8 cho kết quả mã hóa byte nhất quán giữa các môi trường. Keys.hmacShaKeyFor yêu cầu tối thiểu 32 byte cho họ HMAC dùng với JWT. Chuỗi ASCII 10 ký tự chỉ tạo 10 byte và sẽ bị từ chối khi tạo bean.',
    keywords: ['UTF-8', '32 byte', 'WeakKeyException'],
  },
  {
    id: 8,
    topic: 'tokens',
    prompt: 'Backend thu hồi refresh token thế nào khi bảng chỉ lưu jti và metadata?',
    answer:
      'Backend xác minh chữ ký và loại token, đọc jti, tìm bản ghi và kiểm tra trạng thái cùng thời hạn. Đánh dấu bản ghi đã thu hồi sẽ chặn lần làm mới tiếp theo. DB chỉ cần nhận diện phiên bằng jti.',
    keywords: ['jti', 'revoked', 'expiresAt'],
  },
  {
    id: 9,
    topic: 'security',
    prompt: 'Admin vừa khóa một tài khoản có Access Token còn hạn. Request tiếp theo được xử lý thế nào?',
    answer:
      'JWT filter còn gọi AccountStatusChecker khi xác thực request có token. Tài khoản bị khóa bị từ chối ngay khi trạng thái mới đã được lưu. Hạn exp chỉ là một trong các điều kiện.',
    keywords: ['AccountStatusChecker', '401', 'trạng thái tài khoản'],
  },
  {
    id: 10,
    topic: 'web',
    prompt: 'Giới hạn max = 72 trên DTO có bảo đảm mật khẩu hợp lệ với BCrypt trong mọi trường hợp không?',
    answer:
      'BCrypt giới hạn theo byte, còn @Size trên String kiểm tra độ dài chuỗi. Một mật khẩu có ký tự nhiều byte trong UTF-8 vẫn có thể qua DTO nhưng vượt 72 byte. Khi giải thích, cần phân biệt hai phép kiểm tra.',
    keywords: ['@Size', 'UTF-8', '72 byte'],
  },
  {
    id: 11,
    topic: 'persistence',
    prompt: 'Tại sao lưu enum dạng STRING và khi nào chọn mapping quan hệ hoặc lưu UUID?',
    answer:
      'STRING giữ ý nghĩa khi sắp lại thứ tự enum, dù đổi tên vẫn có thể cần migration. Mapping quan hệ thuận tiện khi cần điều hướng tới entity liên quan. Lưu UUID cho phép service chủ động quyết định thời điểm và cách truy vấn. Chi phí còn tùy kiểu fetch và truy vấn thực tế.',
    keywords: ['EnumType.STRING', 'UUID', 'fetch strategy'],
  },
  {
    id: 12,
    topic: 'persistence',
    prompt: 'Khi khai báo JPQL UPDATE bằng @Query, @Modifying có vai trò gì?',
    answer:
      '@Modifying báo Spring Data thực thi truy vấn dưới dạng cập nhật thay vì đọc kết quả. Câu lệnh cần giao dịch phù hợp. Nếu đã load entity liên quan vào persistence context, cần lưu ý trạng thái có thể cũ sau lệnh cập nhật hàng loạt.',
    keywords: ['JPQL', '@Modifying', 'transaction'],
  },
  {
    id: 13,
    topic: 'persistence',
    prompt:
      'Hai request đăng ký cùng username đều vượt qua bước exists. Ràng buộc UNIQUE và saveAndFlush phối hợp ra sao?',
    answer:
      'UNIQUE tại DB mới phân xử được cuộc đua. saveAndFlush đưa INSERT xuống DB trong khối try để lỗi trùng có thể được bắt và chuyển thành lỗi nghiệp vụ 409. Flush xảy ra trong giao dịch, còn commit diễn ra ở ranh giới giao dịch.',
    keywords: ['UNIQUE', 'race condition', 'flush'],
  },
  {
    id: 14,
    topic: 'security',
    prompt: 'JWT trong header liên quan thế nào đến việc cấu hình CORS và CSRF?',
    answer:
      'CORS giải quyết yêu cầu khác origin từ trình duyệt, ví dụ frontend gọi API có Authorization header. CSRF liên quan thông tin xác thực trình duyệt tự gửi, thường là cookie. Chuyển cơ chế token sang cookie thì phải đánh giá lại CSRF.',
    keywords: ['preflight', 'Authorization', 'cookie'],
  },
  {
    id: 15,
    topic: 'tokens',
    prompt: 'Lưu Refresh Token trong localStorage có đánh đổi gì và cải tiến ra sao?',
    answer:
      'Mã JS chạy trong origin có thể đọc localStorage, nên XSS có thể lấy token. Một hướng là dùng cookie HttpOnly và Secure cho refresh, giữ access token trong bộ nhớ, rồi chọn SameSite và bảo vệ CSRF theo mô hình triển khai.',
    keywords: ['XSS', 'HttpOnly', 'CSRF'],
  },
  {
    id: 16,
    topic: 'persistence',
    prompt: 'Bản chất DB Migration là gì? Vì sao dự án dùng Flyway + ddl-auto: validate thay vì ddl-auto: update?',
    answer:
      'DB Migration lưu chuỗi bước thay đổi schema có phiên bản (V0 → Vn) để nâng cấp DB mà không mất dữ liệu đang có. ddl-auto: update chỉ tự sinh CREATE/ADD đơn giản — khi đổi tên field Java nó tạo cột mới bỏ rơi cột cũ thành rác, không backfill được dữ liệu cũ và không tạo được Expression Index (COALESCE). Flyway quản lý DDL chủ động qua Git PR, còn ddl-auto: validate đảm bảo Entity Java khớp 100% với bảng DB ngay lúc khởi động.',
    keywords: ['DB Migration', 'DDL', 'ddl-auto: validate', 'Immutable'],
  },
  {
    id: 17,
    topic: 'persistence',
    prompt: 'Vì sao application.yaml bật out-of-order: true? Nếu Production báo "Migration checksum mismatch" thì xử lý ra sao?',
    answer:
      'Khi nhiều thành viên dùng version theo Timestamp (YYYYMMDDHHMMSS), nhánh tạo sau có thể merge trước nhánh tạo sớm hơn; out-of-order: true cho phép Flyway chạy bổ sung file timestamp cũ mới merge. Khi Production báo Checksum mismatch, kiểm tra git diff: nếu ai đó sửa logic vào file cũ thì revert file cũ về nguyên bản và tạo file V mới; chỉ dùng flyway repair nếu đã xác nhận chỉ đổi comment/whitespace vô hại.',
    keywords: ['out-of-order', 'timestamp', 'checksum mismatch', 'flyway repair'],
  },
  {
    id: 18,
    topic: 'persistence',
    prompt: 'Một file migration có 3 câu DDL và câu thứ 3 bị lỗi. PostgreSQL và MySQL phản ứng khác nhau thế nào — và luật Idempotent giúp ích gì?',
    answer:
      'PostgreSQL hỗ trợ Transactional DDL nên tự động Rollback sạch cả câu 1 và 2, trả DB về nguyên vẹn. MySQL không hỗ trợ Transactional DDL (tự Implicit Commit sau từng câu CREATE/ALTER), nên câu 1 và 2 bị chốt cứng còn flyway_schema_history đánh dấu fail (trạng thái nửa vời). Viết SQL phòng vệ Idempotent (IF NOT EXISTS khi tạo/thêm, IF EXISTS khi xóa, ON CONFLICT DO NOTHING khi seed) giúp chạy lại file không bị nổ lỗi trùng.',
    keywords: ['Transactional DDL', 'Implicit Commit', 'Idempotent', 'IF NOT EXISTS'],
  },
];
