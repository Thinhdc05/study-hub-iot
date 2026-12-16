export interface StudyChoice {
  label: string;
  outcome: string;
  explanation: string;
}

export interface BackendTopic {
  id: string;
  title: string;
  intro: string;
  scope: string;
  source: RegExp;
  concepts: { title: string; text: string }[];
  example: { file: string; text: string; snippet: string; language: string };
  scenario: { prompt: string; choices: StudyChoice[] };
  flows: string[];
}

export const backendTopics: BackendTopic[] = [
  {
    id: 'transactions',
    title: 'Transaction & AOP Proxy',
    scope: 'Spring Core',
    intro: 'Theo dấu lúc Spring mở giao dịch, lúc JPA gửi SQL và điều gì quyết định dữ liệu được giữ lại.',
    source: /^(1\.5\.|[A-D]\. )/,
    concepts: [
      {
        title: 'Ranh giới transaction',
        text: 'ACID mô tả tính nguyên tử, nhất quán, cô lập và bền vững. Với Spring AOP, lời gọi đi qua proxy mới áp dụng cấu hình giao dịch của phương thức. Lời gọi nội bộ qua this đi thẳng vào đối tượng đích.',
      },
      {
        title: 'Commit và rollback',
        text: 'Spring mặc định rollback khi RuntimeException hoặc Error thoát qua proxy. Checked exception cần cấu hình nếu muốn rollback. Nếu lỗi bị bắt, kết quả vẫn phụ thuộc việc giao dịch đã bị đánh dấu rollback-only hoặc DB đã từ chối giao dịch hay chưa.',
      },
      {
        title: 'Propagation và isolation',
        text: 'REQUIRED tham gia giao dịch hiện có hoặc tạo mới. REQUIRES_NEW mở giao dịch riêng và tạm treo giao dịch ngoài. Isolation kiểm soát dữ liệu nhìn thấy giữa các giao dịch. READ COMMITTED là mặc định PostgreSQL.',
      },
      {
        title: 'Đọc và gọi mạng',
        text: 'readOnly là tín hiệu tối ưu cho tầng truy cập dữ liệu. Tách cuộc gọi mạng kéo dài khỏi giao dịch ghi khi nghiệp vụ cho phép. Backend dùng cách này cho pha preview Gemini.',
      },
    ],
    example: {
      file: 'SystemServiceImpl.java',
      language: 'java',
      text: 'Class dùng mặc định đọc. Các phương thức ghi như create và delete có @Transactional riêng.',
      snippet:
        '@Transactional(readOnly = true)\npublic class SystemServiceImpl implements SystemService {\n    @Transactional\n    public SystemResponse create(UUID ownerId, CreateSystemRequest request) {\n        // Kiểm tra tên trùng, lưu System và trả response\n    }\n}',
    },
    scenario: {
      prompt: 'Service đang chạy giao dịch. Kết quả thay đổi thế nào theo cách xử lý lỗi?',
      choices: [
        {
          label: 'Ném RuntimeException ra ngoài',
          outcome: 'Rollback theo mặc định',
          explanation: 'Transaction interceptor nhận ngoại lệ và áp dụng quy tắc rollback.',
        },
        {
          label: 'Bắt lỗi, giao dịch vẫn hợp lệ',
          outcome: 'Có thể commit',
          explanation: 'Proxy thấy hàm trả về bình thường. Kết quả còn phụ thuộc DB và trạng thái giao dịch.',
        },
        {
          label: 'Bắt lỗi, đã rollback-only',
          outcome: 'Giao dịch sẽ rollback',
          explanation:
            'Cờ rollback-only có thể đến từ tầng bên dưới. Biên giao dịch ngoài có thể nhận UnexpectedRollbackException khi kết thúc.',
        },
      ],
    },
    flows: ['systems', 'auth'],
  },
  {
    id: 'security',
    title: 'Spring Security',
    scope: 'Xác thực & phân quyền',
    intro: 'Xác định request đang ở bộ lọc nào và vì sao backend trả 401 hoặc 403.',
    source: /^(VŨ TRỤ 2:|2\.[1-4]\.)/,
    concepts: [
      {
        title: 'Chuỗi filter',
        text: 'SecurityFilterChain cấu hình các filter áp dụng cho request. FilterChain.doFilter chuyển request sang bước tiếp theo. JwtAuthenticationFilter kiểm tra token trước khi request đi đến Controller.',
      },
      {
        title: 'Danh tính của request',
        text: 'Khi token hợp lệ và tài khoản đạt điều kiện, filter tạo Authentication trong SecurityContext. Controller lấy principal qua @AuthenticationPrincipal hoặc CurrentUserProvider.',
      },
      {
        title: 'Role và quyền tài nguyên',
        text: 'Role áp dụng cho những vùng như API quản trị. Service kiểm tra quyền trên từng System hoặc tài nguyên. Đăng nhập bằng role USER chưa đồng nghĩa có quyền với mọi tài nguyên.',
      },
      {
        title: 'CORS và CSRF',
        text: 'CORS quy định trình duyệt được truy cập response khác origin khi nào. Với API nhận Bearer token do client gắn vào header, trình duyệt không tự đính kèm token như cookie. Nếu chuyển sang xác thực bằng cookie, cần đánh giá lại CSRF.',
      },
    ],
    example: {
      file: 'SecurityConfig.java',
      language: 'java',
      text: 'Spring cấu hình API stateless và đặt bộ lọc JWT vào trước vị trí UsernamePasswordAuthenticationFilter.',
      snippet:
        '.sessionManagement(sm ->\n    sm.sessionCreationPolicy(SessionCreationPolicy.STATELESS))\n.addFilterBefore(jwtAuthenticationFilter,\n    UsernamePasswordAuthenticationFilter.class)',
    },
    scenario: {
      prompt: 'Cùng gọi vùng API quản trị. Tầng Security xử lý ra sao?',
      choices: [
        {
          label: 'Access token hết hạn',
          outcome: '401 Unauthorized',
          explanation: 'Request chưa có danh tính hợp lệ. AuthenticationEntryPoint trả JSON lỗi.',
        },
        {
          label: 'Token hợp lệ, role USER',
          outcome: '403 Forbidden',
          explanation: 'Đã xác thực nhưng thiếu ROLE_SUPER_ADMIN. AccessDeniedHandler xử lý.',
        },
        {
          label: 'Token hợp lệ, SUPER_ADMIN',
          outcome: 'Qua bước phân quyền theo URL',
          explanation: 'Request có thể vào Controller. Mọi điều kiện nghiệp vụ tiếp theo vẫn được kiểm tra.',
        },
      ],
    },
    flows: ['auth', 'systems'],
  },
  {
    id: 'tokens',
    title: 'JWT & mật mã ứng dụng',
    scope: 'Token & mật khẩu',
    intro: 'Giải thích chữ ký JWT, phân biệt Access và Refresh Token, và hiểu cách dự án thu hồi phiên.',
    source: /^(VŨ TRỤ 3:|3\.[1-3]\.)/,
    concepts: [
      {
        title: 'Encoding, hashing và mã hóa',
        text: 'Base64URL biểu diễn dữ liệu. SHA-256 và BCrypt tạo giá trị băm cho những mục đích khác nhau. HMAC xác minh toàn vẹn bằng khóa chung. Mã hóa bảo vệ nội dung bằng khóa giải mã.',
      },
      {
        title: 'Cấu trúc và thuật toán ký',
        text: 'JWT ký dạng compact gồm header, payload và chữ ký. HS256 dùng khóa chung cho ký và xác minh. RS256 dùng private key để ký và public key để xác minh. Payload của token ký vẫn đọc được.',
      },
      {
        title: 'Access và Refresh',
        text: 'Access token dùng cho API nghiệp vụ. Refresh token có jti được quản lý trong DB và dùng ở luồng refresh. Backend kiểm tra claim type theo mục đích. Đăng xuất thu hồi refresh token, còn khóa tài khoản được kiểm tra trên mỗi request có access token.',
      },
      {
        title: 'Đánh đổi thực tế',
        text: 'Các cách quản lý vòng đời gồm token ngắn hạn, danh sách thu hồi, trạng thái trong DB và refresh rotation. localStorage có rủi ro trước XSS. Cookie HttpOnly giảm khả năng JS đọc token và cần thiết kế CSRF theo cách cookie được gửi.',
      },
    ],
    example: {
      file: 'JwtProvider.java',
      language: 'java',
      text: 'Dự án dùng UTF-8 để tạo byte khóa. Trình phân tích kiểm tra token đã ký trước khi trả claims cho filter hoặc service.',
      snippet:
        'this.key = Keys.hmacShaKeyFor(secret.getBytes(StandardCharsets.UTF_8));\n\nreturn Jwts.parser().verifyWith(key).build()\n    .parseSignedClaims(token).getPayload();',
    },
    scenario: {
      prompt: 'Giả sử cả hai loại token đều được ký bằng cùng một khóa. Mỗi token dùng được ở đâu?',
      choices: [
        {
          label: 'ACCESS gửi đến API thiết bị',
          outcome: 'Có thể xác thực',
          explanation: 'Filter còn kiểm tra chữ ký, hạn token, trạng thái tài khoản và các bước phân quyền.',
        },
        {
          label: 'REFRESH gửi đến API thiết bị',
          outcome: 'Bị từ chối theo loại token',
          explanation: 'Chữ ký hợp lệ vẫn chưa đủ. JwtAuthenticationFilter yêu cầu type ACCESS.',
        },
        {
          label: 'REFRESH đã thu hồi dùng để làm mới',
          outcome: 'Không cấp Access Token mới',
          explanation: 'AuthService kiểm tra jti và cờ revoked trong PostgreSQL trước khi cấp token.',
        },
      ],
    },
    flows: ['auth'],
  },
  {
    id: 'persistence',
    title: 'JPA, Hibernate & PostgreSQL',
    scope: 'Entity & truy vấn',
    intro:
      'Nhìn từ trạng thái entity đến SQL thực tế, rồi giải thích cách gom truy vấn ở System–Space và Dashboard.',
    source: /^(VŨ TRỤ 4:|4\.[12]\.)/,
    concepts: [
      {
        title: 'Vòng đời entity',
        text: 'Transient là đối tượng mới tạo. Managed được Persistence Context theo dõi. Detached đã rời context. Removed đang chờ xóa. Dirty checking ghi các thay đổi của entity managed khi flush.',
      },
      {
        title: 'Quan hệ và projection',
        text: 'Lưu UUID giúp service chủ động truy vấn tài nguyên liên quan. Mapping quan hệ phù hợp khi cần truy cập theo mô hình entity. Projection giới hạn dữ liệu đọc, ví dụ chỉ lấy cột status để kiểm tra tài khoản.',
      },
      {
        title: 'N+1 và truy vấn theo lô',
        text: 'Một truy vấn danh sách rồi một truy vấn phụ cho từng dòng làm số lượt truy vấn tăng theo N. Gom ID để truy vấn IN hoặc GROUP BY theo lô. Số truy vấn của toàn API còn tùy các nhánh xử lý khác.',
      },
      {
        title: 'Flush, commit và migration',
        text: 'saveAndFlush đẩy các thay đổi chờ xử lý xuống DB sớm. Commit vẫn ở cuối giao dịch. Flyway quản lý phiên bản lược đồ và Hibernate validate kiểm tra mapping khi khởi động.',
      },
    ],
    example: {
      file: 'SystemServiceImpl.java',
      language: 'java',
      text: 'Danh sách System gom ID rồi gọi truy vấn tổng hợp phòng theo lô để ghép kết quả vào từng System.',
      snippet: 'List<Object[]> rows = spaceRepository.countSpacesBySystemIds(systemIds);',
    },
    scenario: {
      prompt: 'Màn hình cần đếm số phòng cho 100 System. Hai cách đọc khác nhau thế nào?',
      choices: [
        {
          label: 'Đếm riêng theo từng System',
          outcome: '101 lượt trong ví dụ',
          explanation: 'Một lượt lấy danh sách cộng 100 lượt đếm. Chi phí tăng theo số dòng.',
        },
        {
          label: 'Gom ID và GROUP BY một lần',
          outcome: '2 lượt trong ví dụ',
          explanation:
            'Một lượt lấy danh sách cộng một lượt tổng hợp. Nếu API dùng Page, DB còn có thể chạy truy vấn đếm tổng số hàng.',
        },
      ],
    },
    flows: ['systems', 'dashboard', 'energy'],
  },
  {
    id: 'web',
    title: 'Spring MVC & validation',
    scope: 'Request → response',
    intro: 'Theo dấu request từ filter đến controller và giải thích lỗi được xử lý ở tầng nào.',
    source: /^(VŨ TRỤ 5:|5\.[12]\.)/,
    concepts: [
      {
        title: 'Vòng đời của HTTP request',
        text: 'Sau bộ lọc, DispatcherServlet dùng HandlerMapping xác định handler. Jackson đọc JSON thành DTO. Bean Validation chạy khi yêu cầu có @Valid, sau đó Controller gọi Service.',
      },
      {
        title: 'Lỗi và hợp đồng API',
        text: 'GlobalExceptionHandler xử lý lỗi MVC và nghiệp vụ theo khung lỗi chung. Spring Security có các handler riêng cho lỗi xảy ra trước khi request vào MVC.',
      },
      {
        title: 'MapStruct và Lombok',
        text: 'MapStruct sinh code ánh xạ entity và DTO lúc biên dịch. @MappingTarget cập nhật đối tượng truyền vào. Lombok sinh constructor, accessor hoặc logger từ annotation.',
      },
      {
        title: 'Validation và logging',
        text: 'Kiểm tra hình dạng input ở DTO, kiểm tra quyền và ràng buộc nghiệp vụ ở service. SLF4J dùng placeholder cho log theo cấp. Kiểm tra @Size trên String đo độ dài chuỗi. Giới hạn byte như BCrypt cần kiểm tra byte riêng.',
      },
    ],
    example: {
      file: 'RegisterRequest.java',
      language: 'java',
      text: 'DTO kiểm tra độ dài mật khẩu trước Service. Với mật khẩu nhiều byte UTF-8, điều kiện này chưa đủ để chứng minh mật khẩu nằm trong giới hạn BCrypt.',
      snippet: '@Size(min = 8, max = 72, message = "PASSWORD_LENGTH_INVALID")\nprivate String password;',
    },
    scenario: {
      prompt: 'Cùng là request tạo tài nguyên. Lỗi phát sinh ở tầng nào?',
      choices: [
        {
          label: 'Access token hết hạn',
          outcome: 'Security · 401',
          explanation: 'Filter xử lý danh tính trước khi DispatcherServlet gọi handler.',
        },
        {
          label: 'DTO vi phạm @Valid',
          outcome: 'Web MVC · 400',
          explanation: 'Bean Validation từ chối DTO trước khi nghiệp vụ chính chạy.',
        },
        {
          label: 'Dữ liệu hợp lệ nhưng tên trùng',
          outcome: 'Service hoặc ràng buộc DB · 409',
          explanation: 'Kiểm tra nghiệp vụ và ràng buộc duy nhất giải quyết xung đột tài nguyên.',
        },
      ],
    },
    flows: ['systems', 'auth', 'dashboard'],
  },
  {
    id: 'core',
    title: 'Spring Core & DI',
    scope: 'Nền tảng framework',
    intro: 'Đọc import để nhận diện lớp nào do Spring cung cấp, lớp nào là hợp đồng và lớp nào thuộc dự án.',
    source: /^(VŨ TRỤ 1:|1\.[1-4]\.)/,
    concepts: [
      {
        title: 'Package và hợp đồng',
        text: 'Package tổ chức tên lớp. PasswordEncoder là interface, BCryptPasswordEncoder là triển khai, còn JwtProvider nằm trong code của dự án.',
      },
      {
        title: 'Bean và container',
        text: 'ApplicationContext đăng ký và quản lý bean. Component scan tìm @Service và các stereotype. @Bean cho phép bạn tự tạo đối tượng rồi giao cho container quản lý.',
      },
      {
        title: 'Constructor injection',
        text: 'Service nhận phụ thuộc qua constructor, rất tiện khi thay bằng mock trong unit test. Spring chọn bean theo kiểu và dùng @Primary hoặc @Qualifier để giải quyết nhiều ứng viên.',
      },
      {
        title: 'Cấu hình môi trường',
        text: 'Docker Compose có thể chuyển cấu hình từ file môi trường vào process. Spring đọc biến môi trường, cấu hình theo profile và tham số chạy. @Value lấy giá trị theo tên property.',
      },
    ],
    example: {
      file: 'AuthServiceImpl.java',
      language: 'java',
      text: 'Service khai báo theo interface PasswordEncoder. Bean triển khai có thể được thay trong test bằng mock.',
      snippet: 'private final PasswordEncoder passwordEncoder;',
    },
    scenario: {
      prompt: 'Bạn đang đọc một phụ thuộc được tiêm qua constructor. Đâu là cấu hình tương ứng?',
      choices: [
        {
          label: 'Chỉ có một bean cùng kiểu',
          outcome: 'Spring có thể chọn theo kiểu',
          explanation: 'Container truyền bean phù hợp qua constructor khi khởi tạo Service.',
        },
        {
          label: 'Có nhiều bean cùng kiểu',
          outcome: 'Cần xác định ứng viên',
          explanation: 'Dùng @Primary cho mặc định hoặc @Qualifier để yêu cầu triển khai cụ thể.',
        },
      ],
    },
    flows: ['auth', 'systems'],
  },
  {
    id: 'integration',
    title: 'Spring Events & tích hợp',
    scope: 'MQTT · MinIO · Gemini',
    intro:
      'Giải thích vì sao backend đổi cách giao tiếp khi đi từ REST sang sự kiện nội bộ, MQTT, kho file và dịch vụ ngoài.',
    source: /^VŨ TRỤ 6:/,
    concepts: [
      {
        title: 'Sự kiện sau commit',
        text: 'AFTER_COMMIT cho phép listener phản ứng sau khi giao dịch gốc thành công. Nếu phát MQTT thất bại sau thời điểm đó, dữ liệu DB đã commit. Muốn bảo đảm giao hàng cần thêm cơ chế phục hồi.',
      },
      {
        title: 'MQTT và log ngoại tuyến',
        text: 'Gateway và backend trao đổi telemetry, command, config, LWT và sync qua broker. Backend xử lý chunk sync trước khi gửi ACK. Cơ chế loại bản ghi trùng cho phép Gateway gửi lại.',
      },
      {
        title: 'MinIO và OTA',
        text: 'File firmware nằm trong object storage. PostgreSQL lưu metadata và khóa truy cập đối tượng. SHA-256 được dùng để đối chiếu tính toàn vẹn file khi cập nhật.',
      },
      {
        title: 'Gemini theo hai pha',
        text: 'Preview tạo đề xuất và chờ phản hồi mạng ngoài transaction ghi. Confirm kiểm tra dữ liệu trước khi lưu. Schema giúp định dạng kết quả và bước xác nhận giữ người dùng trong vòng quyết định.',
      },
    ],
    example: {
      file: 'ControllerConfigEventListener.java',
      language: 'java',
      text: 'Listener của EdgeRulesChangedEvent chạy sau commit và mở giao dịch riêng cho phần xử lý tiếp theo.',
      snippet:
        '@Transactional(propagation = Propagation.REQUIRES_NEW)\n@TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)\npublic void onEdgeRulesChanged(EdgeRulesChangedEvent event) {\n    // Đọc dữ liệu đã commit và chuẩn bị bản tin MQTT\n}',
    },
    scenario: {
      prompt: 'Với listener cập nhật rule xuống ESP32, điều gì xảy ra trong ba tình huống?',
      choices: [
        {
          label: 'Transaction lưu rule rollback',
          outcome: 'Listener AFTER_COMMIT không chạy',
          explanation: 'Luật bị hủy ở DB nên listener này không gửi cấu hình dựa trên thay đổi đó.',
        },
        {
          label: 'Đã commit, broker nhận publish',
          outcome: 'Cấu hình đi tiếp qua MQTT',
          explanation:
            'Publish thành công và Gateway áp dụng cấu hình là hai mốc riêng. Có thể kiểm tra ACK phía Gateway nếu luồng hỗ trợ.',
        },
        {
          label: 'Đã commit, publish thất bại',
          outcome: 'Luật vẫn đã lưu ở DB',
          explanation:
            'Có thể cần gửi bù khi kết nối trở lại. AFTER_COMMIT xác định thứ tự, không tự bảo đảm việc phát thành công.',
        },
      ],
    },
    flows: ['energy', 'dashboard'],
  },
  {
    id: 'build',
    title: 'Build, cấu hình & hạ tầng',
    scope: 'Tra cứu khi demo',
    intro: 'Biết mở file nào khi cần giải thích cách ba tầng được build, cấu hình và chạy trên máy thật.',
    source: /^(VŨ TRỤ 8:|8\.[1-4]\.)/,
    concepts: [
      {
        title: 'Frontend',
        text: 'package.json định nghĩa lệnh và thư viện. Vite cấu hình dev server, build và Vitest. tsconfig tách các đầu vào TypeScript. Bao đóng cuối cùng do bundler quyết định theo phần code được import.',
      },
      {
        title: 'Backend',
        text: 'pom.xml chứa phiên bản Java, Spring Boot, phụ thuộc và plugin kiểm thử. application.yaml chứa cấu hình phân trang, Flyway, JPA validate và tham chiếu tới biến môi trường.',
      },
      {
        title: 'Firmware',
        text: 'PlatformIO tách môi trường esp32dev và native. partitions.csv định nghĩa các vùng ứng dụng OTA và Flash lưu cấu hình, luật và log ngoại tuyến.',
      },
      {
        title: 'Docker và mạng',
        text: 'Multi-stage build tách môi trường biên dịch khỏi môi trường chạy. Compose đưa biến cấu hình vào container và kết nối dịch vụ bằng mạng nội bộ. Trong container, localhost chỉ chính container đó.',
      },
    ],
    example: {
      file: 'backend/src/main/resources/application.yaml',
      language: 'yaml',
      text: 'Flyway quản lý thay đổi lược đồ. Hibernate được cấu hình validate để kiểm tra mapping hiện tại.',
      snippet: 'spring:\n  jpa:\n    hibernate:\n      ddl-auto: validate',
    },
    scenario: {
      prompt: 'Bạn muốn kiểm tra logic hàng đợi firmware trước ngày demo. Chọn môi trường theo mục đích nào?',
      choices: [
        {
          label: 'Chạy unit test C++ trên PC',
          outcome: 'PlatformIO native',
          explanation: 'Phù hợp với test thuần C++ dùng Unity, ví dụ logic queue hoặc luật.',
        },
        {
          label: 'Kiểm tra GPIO và LittleFS trên mạch',
          outcome: 'PlatformIO esp32dev',
          explanation: 'Build và nạp firmware cho ESP32, sau đó quan sát hành vi phần cứng thật.',
        },
      ],
    },
    flows: ['energy'],
  },
];
