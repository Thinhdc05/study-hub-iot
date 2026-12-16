export interface BackendDeepDive {
  title: string;
  markdown: string;
}

export const backendDeepDives: Record<string, BackendDeepDive[]> = {
  transactions: [
    {
      title: 'Spring đặt ranh giới giao dịch ở đâu?',
      markdown: [
        'Trong luồng B04, Controller gọi một bean Service do Spring quản lý. Nếu lời gọi đi qua proxy, interceptor đọc cấu hình giao dịch, tham gia hoặc mở transaction rồi mới gọi phương thức thực. Khi phương thức kết thúc, interceptor quyết định commit hay rollback. Tên package, kiểu trả về và tên phương thức không quyết định ranh giới này.',
        '**Thử lần theo code:** `SystemServiceImpl` có `@Transactional(readOnly = true)` ở cấp class. Các phương thức như `create` và `delete` có annotation riêng cho luồng ghi. Nếu một phương thức gọi phương thức khác qua `this`, annotation của phương thức bên trong không tạo ranh giới mới. Nó vẫn chạy trong transaction bên ngoài nếu transaction đó đã tồn tại.',
        '**Khi bảo vệ:** Nêu rõ bối cảnh *proxy-based AOP*. Unit test khởi tạo Service bằng `new` có thể kiểm nghiệp vụ nhưng cần test tích hợp với Spring để quan sát hành vi transaction qua proxy.',
      ].join('\n\n'),
    },
    {
      title: 'Khi nào commit hoặc rollback?',
      markdown: [
        '| Tình huống ở ranh giới Service | Điều cần kiểm tra |\n| --- | --- |\n| `RuntimeException` hoặc `Error` thoát qua proxy | Spring mặc định áp dụng rollback |\n| Checked exception thoát qua proxy | Kiểm tra quy tắc `rollbackFor` hoặc cấu hình dự án |\n| Đã bắt lỗi và trả về bình thường | Xem giao dịch còn hợp lệ hay đã bị đánh dấu `rollback-only` |\n| Có lỗi SQL hoặc vi phạm ràng buộc khi flush | DB hoặc tầng persistence có thể từ chối giao dịch. Biên ngoài có thể báo `UnexpectedRollbackException` nếu giao dịch đã bị đánh dấu rollback-only |',
        '**Flush và commit là hai mốc.** Flush đồng bộ thay đổi trong persistence context xuống DB. Commit kết thúc giao dịch và xác nhận thay đổi. Bởi vậy `saveAndFlush` giúp bắt lỗi `UNIQUE` sớm trong đăng ký, nhưng dữ liệu vẫn có thể rollback nếu phần nghiệp vụ sau đó thất bại.',
        '**Câu trả lời mẫu:** Em xác định exception có đi qua proxy hay không, sau đó kiểm tra trạng thái transaction. Việc `catch` lỗi chỉ cho biết phương thức tiếp tục chạy.',
      ].join('\n\n'),
    },
    {
      title: 'Propagation, isolation và lời gọi mạng',
      markdown: [
        '**REQUIRED** tham gia giao dịch hiện có khi gọi qua proxy hoặc tạo mới khi chưa có. **REQUIRES_NEW** tạm treo giao dịch ngoài và tạo giao dịch riêng. Khi một luồng bên trong tham gia giao dịch chung và đánh dấu rollback-only, luồng ngoài không thể commit giao dịch chung chỉ bằng cách bắt lỗi.',
        '**Isolation** xác định dữ liệu nhìn thấy giữa các giao dịch đồng thời. Với PostgreSQL `READ COMMITTED`, mỗi câu lệnh đọc một ảnh chụp dữ liệu đã commit tại thời điểm câu lệnh bắt đầu. Hai câu đọc trong cùng giao dịch có thể thấy kết quả khác nhau. **readOnly** là tín hiệu để tối ưu luồng đọc, còn quyền ghi cần kiểm soát ở tầng phù hợp.',
        '**Ví dụ tích hợp:** Preview Gemini chờ HTTP ngoài giao dịch ghi. Confirm lưu dữ liệu trong transaction. Với rule, listener `AFTER_COMMIT` dùng dữ liệu đã commit để chuẩn bị publish MQTT. Nếu publish thất bại, việc lưu DB đã hoàn tất và phải xử lý gửi bù riêng.',
      ].join('\n\n'),
    },
  ],
  security: [
    {
      title: 'Lần theo một request qua Security',
      markdown: [
        '1. Request vào `SecurityFilterChain` phù hợp với đường dẫn. `SecurityConfig` đặt `JwtAuthenticationFilter` vào trước vị trí của `UsernamePasswordAuthenticationFilter`.\n2. Filter lấy Bearer token khi có, kiểm tra chữ ký, thời hạn, loại access và trạng thái tài khoản.\n3. Nếu hợp lệ, filter đặt `Authentication` vào `SecurityContext`. Spring dùng danh tính và quyền này để kiểm tra URL rồi mới cho request đi vào `DispatcherServlet`.',
        '`SecurityFilterChain` là nơi mô tả các filter. Đối tượng `FilterChain` trong quá trình xử lý đại diện bước chuyển tiếp với `doFilter`. Một filter có thể làm tiếp công việc trước hoặc sau khi cho các bước bên dưới chạy. `OncePerRequestFilter` quản lý việc gọi lặp theo cơ chế dispatch của servlet.',
        '**Mở code:** Đọc `SecurityConfig` để xem cấu hình, `JwtAuthenticationFilter` để xem dữ liệu được xác thực, rồi `JwtCurrentUserProvider` hoặc `@AuthenticationPrincipal` để xem Controller lấy danh tính.',
      ].join('\n\n'),
    },
    {
      title: 'Phân biệt 401, 403 và lỗi nghiệp vụ',
      markdown: [
        '| Request | Tầng ra quyết định | Mã điển hình |\n| --- | --- | --- |\n| Token thiếu hoặc hết hạn trên API yêu cầu xác thực | AuthenticationEntryPoint | 401 |\n| Đã xác thực bằng role USER và gọi vùng quản trị | AccessDeniedHandler | 403 |\n| Đã qua Security nhưng DTO vi phạm validation | MVC và GlobalExceptionHandler | 400 |\n| Đã qua Security nhưng tài nguyên thuộc người khác | Kiểm tra quyền tài nguyên ở Service | Theo hợp đồng lỗi của module |',
        '**RBAC** xử lý role ở mức ứng dụng, như `SUPER_ADMIN` cho vùng quản trị. **Quyền tài nguyên** trả lời người dùng cụ thể có quyền với System nào. Khi giải thích B04, theo dấu `userId` từ principal đến `verifyOwnership` và truy vấn tài nguyên.',
      ].join('\n\n'),
    },
    {
      title: 'Stateless, CORS và CSRF',
      markdown: [
        'Với `SessionCreationPolicy.STATELESS`, Spring Security không dựa vào HTTP session để duy trì danh tính qua các request. Dự án vẫn tra trạng thái tài khoản trong DB khi xử lý access token, nên Admin khóa tài khoản có thể chặn request tiếp theo sau khi thay đổi đã được lưu.',
        '**CORS** là quy tắc để trình duyệt sử dụng response khác origin. Ví dụ request có `Authorization` header thường cần preflight khi FE và BE khác origin. **CSRF** liên quan việc trình duyệt tự gửi thông tin xác thực theo cơ chế như cookie. Nếu đưa refresh token vào cookie, phải thiết kế lại cách bảo vệ endpoint refresh và xem xét `SameSite` theo cách triển khai.',
        '**Luyện nói:** Chỉ ra request bị dừng ở Filter hay đã vào Controller. Sau đó giải thích role hoặc quyền tài nguyên bằng một ví dụ cụ thể.',
      ].join('\n\n'),
    },
  ],
  tokens: [
    {
      title: 'Bốn thao tác dễ nhầm trong mật mã',
      markdown: [
        '| Thao tác | Trong dự án dùng vào việc gì |\n| --- | --- |\n| Base64URL | Biểu diễn các phần token dưới dạng có thể truyền qua HTTP |\n| BCrypt | Băm mật khẩu để kiểm tra khi đăng nhập, với salt và chi phí tính toán |\n| SHA-256 | Đối chiếu toàn vẹn file firmware với checksum dự kiến |\n| HMAC và mã hóa | HMAC xác minh dữ liệu bằng khóa chung. Mã hóa giữ bí mật nội dung. TLS còn bảo vệ đường truyền |',
        'JWT ký dạng compact có `header.payload.signature`. Payload chứa claims như `sub`, `role`, `type` và `exp`. Server xác minh chữ ký trước khi tin claims. HS256 dùng khóa bí mật chung. RS256 dùng private key để ký và public key để xác minh, phù hợp khi nhiều bên cần xác minh mà chỉ một bên phát token.',
        '**Nhìn code dự án:** `JwtProvider` chuyển secret sang byte UTF-8, lấy khóa qua `Keys.hmacShaKeyFor` rồi ký bằng `signWith(key)`. Khi đọc token, code xác minh bằng khóa trước khi lấy payload. Giới hạn tối thiểu của họ HMAC dùng ở đây tính theo **byte**.',
      ].join('\n\n'),
    },
    {
      title: 'Access, refresh và thu hồi phiên',
      markdown: [
        '1. Đăng nhập thành công cấp access token cho API và refresh token cho endpoint refresh.\n2. Access qua filter, có kiểm tra `type=ACCESS` và trạng thái tài khoản. Refresh qua service, có kiểm tra `type=REFRESH`, `jti`, thời hạn và cờ thu hồi.\n3. Logout đánh dấu refresh token đã thu hồi trong DB. Access token đã cấp vẫn theo thời hạn và chính sách kiểm tra hiện hành. Khóa tài khoản là cơ chế riêng, được filter kiểm tra trên request.',
        '| Chiến lược | Đánh đổi cần nhớ |\n| --- | --- |\n| Token ngắn hạn | Giảm thời gian chịu ảnh hưởng khi token bị lộ và cần cơ chế làm mới |\n| Blacklist với TTL | Thu hồi access token sớm, đổi lại thêm tra cứu trạng thái |\n| Refresh token có bản ghi DB | Quản lý refresh theo `jti`, có thể thu hồi phiên mà không lưu nguyên JWT |\n| Refresh rotation | Cấp refresh mới và vô hiệu refresh cũ, cần xử lý reuse và nhiều tab cùng refresh |',
      ].join('\n\n'),
    },
    {
      title: 'Mật khẩu, storage và câu hỏi phản biện',
      markdown: [
        '`@Size(max = 72)` trên chuỗi và giới hạn 72 byte của BCrypt là hai phép đo. Chuỗi có dấu tiếng Việt có thể chiếm nhiều byte UTF-8 hơn số đơn vị ký tự mà Java đếm. Khi hội đồng hỏi DTO đã bảo đảm luôn qua BCrypt chưa, hãy giải thích vì sao cần validation theo byte nếu muốn bảo đảm điều đó.',
        'Refresh token trong `localStorage` có thể bị JavaScript chạy cùng origin đọc. Cookie `HttpOnly` giảm khả năng JS đọc token trực tiếp. Khi dùng cookie cần cân nhắc `Secure`, `SameSite` và cơ chế CSRF phù hợp, đồng thời hạn chế giữ access token lâu ở client.',
        '**Thử trả lời:** Tại sao kiểm tra chữ ký thôi chưa đủ để chấp nhận refresh token trên API thiết bị? Nối ba ý *token hợp lệ*, *đúng mục đích* và *đúng quyền*.',
      ].join('\n\n'),
    },
  ],
  persistence: [
    {
      title: 'Persistence Context và trạng thái entity',
      markdown: [
        'Khi `new` entity chưa được persistence context theo dõi, đối tượng ở trạng thái **transient**. Entity đọc ra trong context hoặc được persist phù hợp sẽ **managed**. Khi context kết thúc hoặc tách đối tượng, nó thành **detached**. Entity đánh dấu xóa là **removed**, lệnh xóa được đồng bộ ở lần flush thích hợp.',
        'Dirty checking theo dõi thay đổi của managed entity. `@MappingTarget` của MapStruct có thể cập nhật field trên chính entity đang được quản lý, sau đó lifecycle của JPA thực hiện phần đồng bộ. Việc sửa một entity detached không còn tự được theo dõi trong context cũ.',
        '**Nếu hội đồng hỏi:** Hãy chỉ ra ở Service đoạn lấy entity, đoạn thay field và ranh giới transaction. Phân biệt flush với commit trước khi mô tả SQL.',
      ].join('\n\n'),
    },
    {
      title: 'Quan hệ, projection và bài toán N+1',
      markdown: [
        'Ở System–Space, khóa ngoại được biểu diễn qua UUID trong Java và ràng buộc ở PostgreSQL. Service chủ động chọn lúc truy vấn. Với `User` và `Role`, mapping quan hệ hỗ trợ đọc dữ liệu liên quan. Hiệu năng còn phụ thuộc truy vấn sinh ra và cách fetch, nên cần quan sát SQL khi đánh giá.',
        '**Projection** lấy đúng phần dùng đến, ví dụ chỉ đọc `status` cho `AccountStatusChecker`. **EnumType.STRING** giữ ý nghĩa khi sắp thứ tự enum; khi đổi tên giá trị đã lưu, cần xem migration.',
        'Ví dụ 100 System: cách đếm từng System có một truy vấn danh sách và 100 truy vấn đếm. `countSpacesBySystemIds` gom IDs rồi `GROUP BY`. Dashboard cũng đọc Device và Controller theo nhóm `spaceIds`. Phân trang có thể thêm câu đếm tổng, và Dashboard có nhánh tính năng lượng riêng. Khi bảo vệ, nêu chính xác phần đã được batch rồi mới bàn số truy vấn toàn API.',
      ].join('\n\n'),
    },
    {
      title: 'Ghi dữ liệu và thay đổi lược đồ',
      markdown: [
        '`saveAndFlush` có ích khi cần nhận lỗi ràng buộc ngay trong đoạn `try`, chẳng hạn hai request cùng đăng ký một username. Kiểm tra `exists` cải thiện thông báo ở trường hợp thường. **UNIQUE của DB** mới phân xử khi hai request chạy đồng thời. Backend dùng `409` cho xung đột tương ứng.',
        'JPQL `UPDATE` qua `@Query` cần `@Modifying` và giao dịch thích hợp. Bulk update đi thẳng qua truy vấn cập nhật nên entity đang giữ trong context có thể còn giá trị cũ. Khi sử dụng lại entity, cần kiểm tra cách refresh hoặc clear context.',
        'Flyway áp dụng migration theo phiên bản. Hibernate `ddl-auto: validate` kiểm tra mapping khi khởi động. Khi thay đổi schema ở môi trường đã chạy, tạo migration mới để lịch sử áp dụng có thể theo dõi.',
      ].join('\n\n'),
    },
    {
      title: 'Flyway Migration, DDL và viết SQL an toàn trong dự án',
      markdown: [
        '**Bản chất DB Migration:** Lưu chuỗi bước tiến hóa cấu trúc DB (`V0 → V1 → ... → Vn`) thay vì ảnh chụp cuối cùng, giúp nâng cấp Production mà không mất dữ liệu đang có. **Ánh xạ (ORM Mapping)** là quy định `@Table`/`@Column` nối Java Object với bảng PostgreSQL. Dự án dùng cặp **Flyway + `ddl-auto: validate`** (cấm `ddl-auto: update` vì `update` không biết đổi tên cột, không backfill được dữ liệu cũ và không tạo được Expression Index `COALESCE`).',
        '| Quy tắc viết SQL Migration | Ý nghĩa thực tế trong `UPJ_Grad_IoT` |\n| --- | --- |\n| **Bất biến (Immutable)** | File đã merge không sửa lại (tránh `Checksum mismatch`); muốn đổi thì tạo file `V<timestamp>__*.sql` mới. |\n| **Phòng vệ Idempotent** | Dùng `IF NOT EXISTS` khi tạo/thêm (`CREATE`/`ADD`), `IF EXISTS` khi xóa (`DROP`), `ON CONFLICT DO NOTHING` khi seed. |\n| **Expand → Backfill → Contract** | Thêm cột `NOT NULL` trên bảng có sẵn dữ liệu phải backfill trước (xem khối `DO $$ DECLARE ... BEGIN ... END $$;` trong `V20260924100000`). |\n| **Transactional DDL** | PostgreSQL rollback sạch cả file DDL nếu câu cuối lỗi; MySQL tự `Implicit Commit` từng câu DDL nên dễ rơi vào trạng thái nửa vời. |',
        '**Cấu hình cần nhớ trong `application.yaml`:** Bật `out-of-order: true` để chạy được các file timestamp cũ hơn mới merge từ nhánh khác; `validate-on-migrate: false` chỉ là đánh đổi tạm lúc dev (tránh lệch `CRLF/LF`), còn Production thực tế bắt buộc bật `true`. Đọc trọn bộ bài giảng chi tiết kèm sơ đồ và 4 câu hỏi phản biện tại [Bài 4.01 · PostgreSQL và Flyway](#study-backend/roadmap/4.01).',
      ].join('\n\n'),
    },
  ],
  web: [
    {
      title: 'Từ HTTP request đến đối tượng Java',
      markdown: [
        '1. Request qua tầng filter, gồm xác thực nếu endpoint yêu cầu.\n2. `DispatcherServlet` nhận request. `HandlerMapping` tìm Controller theo method và URL. Jackson đọc JSON vào request DTO.\n3. `@Valid` kích hoạt Bean Validation. Nếu qua kiểm tra, Controller gọi Service. Kết quả được ánh xạ sang response DTO và ghi thành JSON.',
        '**Ví dụ System–Space:** DTO kiểm tra tên trống và độ dài trường. Service xác minh quyền sở hữu, kiểm tra tên trùng và quyết định khi nào cho phép xóa. Hai nhóm kiểm tra dùng những thông tin khác nhau, vì Service cần biết dữ liệu hiện tại trong DB.',
      ].join('\n\n'),
    },
    {
      title: 'Ai xử lý từng loại lỗi?',
      markdown: [
        '| Ví dụ | Tầng xử lý |\n| --- | --- |\n| Request chưa xác thực hoặc thiếu role | Security filter và handler tương ứng |\n| JSON sai cấu trúc hoặc DTO vi phạm `@Valid` | MVC và `GlobalExceptionHandler` |\n| Xóa phòng còn thiết bị hoặc Gateway | Service phát sinh lỗi nghiệp vụ, handler chuyển thành response |\n| Xung đột do hai request ghi đồng thời | Ràng buộc DB và cơ chế ánh xạ lỗi ở Service |',
        '`GlobalExceptionHandler` thuộc `@RestControllerAdvice`, phù hợp để chuẩn hóa response của MVC và những lỗi nghiệp vụ được chuyển tới đó. Khi phân tích một lỗi, xác định request đã qua Filter chưa và đã vào Service chưa.',
        '**Chi tiết dễ nhầm:** `@Size` kiểm tra độ dài chuỗi. Khi ràng buộc đến từ thư viện theo byte, như BCrypt, cần phân biệt làm rõ trong giải thích validation.',
      ].join('\n\n'),
    },
    {
      title: 'Đọc MapStruct, Lombok và log theo đúng vai trò',
      markdown: [
        'MapStruct sinh mã ánh xạ lúc biên dịch. `@MappingTarget` sửa đối tượng hiện có theo cấu hình mapper. Lombok có thể sinh constructor, getter và setter hoặc logger. Những thứ được sinh giúp rút gọn code, còn nghĩa nghiệp vụ nằm trong DTO, cấu hình mapper và Service.',
        'SLF4J là facade cho logger. Các mức `debug`, `info`, `warn` và `error` giúp phân tầng tín hiệu. Placeholder `{}` để logger định dạng theo cấu hình và mức log. Khi xem log lỗi, ưu tiên thông tin giúp nối request với nhánh xử lý, chẳng hạn requestId, mã lỗi và module.',
        '**Luyện bảo vệ:** Chọn endpoint tạo System. Trình bày thứ tự `DTO → Service → Repository → Response`, sau đó nêu ví dụ về một lỗi ở từng tầng.',
      ].join('\n\n'),
    },
  ],
  core: [
    {
      title: 'Đọc import như đọc bản đồ dự án',
      markdown: [
        '`org.springframework.*` là họ package của Spring. `org.springframework.security.crypto.password.PasswordEncoder` cho biết ta đang dùng một hợp đồng trong phần xử lý mật khẩu. `BCryptPasswordEncoder` là một triển khai. `com.iot.platform.common.security.JwtProvider` thuộc nguồn của đồ án.',
        '| Nhóm package | Vai trò thường gặp |\n| --- | --- |\n| `stereotype`, `context.annotation` | Component scanning, `@Configuration`, `@Bean`, `@Primary` |\n| `beans.factory.annotation`, `core.env` | Injection, `@Value`, cấu hình môi trường |\n| `transaction.annotation`, `data.jpa` | Quản lý giao dịch, repository và truy vấn |\n| `web`, `security`, `boot` | HTTP, xác thực và tự cấu hình ứng dụng |',
        '**Tập đọc:** Với một class như `AuthServiceImpl`, khoanh phần import thuộc Java, phần thuộc thư viện, rồi phần thuộc dự án. Sau đó nói mỗi interface được inject phục vụ tác vụ gì.',
      ].join('\n\n'),
    },
    {
      title: 'IoC, Bean và constructor injection',
      markdown: [
        '`ApplicationContext` quản trị các bean, tạo và kết nối phụ thuộc theo cấu hình. `@Service` cho phép component scan đăng ký lớp của dự án. Với một đối tượng thư viện cần tạo theo cách cụ thể, phương thức `@Bean` trả thể hiện do Spring quản lý.',
        'Constructor injection khiến phụ thuộc được biểu diễn rõ. `private final` giúp tham chiếu không đổi sau khởi tạo, còn unit test có thể đưa mock vào constructor. Khi có nhiều bean phù hợp, `@Primary` chọn mặc định và `@Qualifier` chọn ứng viên theo tên hoặc điều kiện đã khai báo.',
        'Singleton mặc định là một thể hiện bean trong container cho định nghĩa đó. Với Service dùng chung nhiều request, giữ trạng thái của từng request trong biến cục bộ hoặc thành phần đúng scope.',
      ].join('\n\n'),
    },
    {
      title: 'Từ giá trị môi trường đến Service',
      markdown: [
        'Trong Compose, `env_file` hoặc `environment` đưa cấu hình vào môi trường process. Spring resolve placeholder kiểu `${ENV_VAR:default_value}` trong `application.yaml`. `@Value` dựa trên tên property, nên đổi tên biến Java nhận giá trị không làm đổi property được đọc.',
        'Khi cần xác định vì sao máy demo dùng giá trị khác máy dev, kiểm tra tham số dòng lệnh, môi trường container và profile đang bật, sau đó đến `application.yaml`. Đọc luồng cấu hình cùng file Compose sẽ rõ hơn việc chỉ nhìn `.env`.',
        '**Câu hỏi tự kiểm tra:** Nếu có hai triển khai của `CurrentUserProvider`, xác định vì sao Spring chọn bean hiện tại và cách thay thế trong unit test.',
      ].join('\n\n'),
    },
  ],
  integration: [
    {
      title: 'Spring Events và ranh giới với MQTT',
      markdown: [
        'Khi Service lưu rule, mô-đun nghiệp vụ phát sự kiện nội bộ. Listener ở mô-đun thiết bị thực thi ở pha `AFTER_COMMIT` để đọc thay đổi đã commit và chuẩn bị cấu hình. Điều này giảm liên kết trực tiếp giữa Service lưu rule và bước phát MQTT.',
        '| Thời điểm | Việc đã được xác nhận |\n| --- | --- |\n| DB commit | Thay đổi luật hoặc cấu hình đã lưu |\n| Đã publish qua MQTT | Tin nhắn đã đi vào luồng giao tiếp với broker theo cơ chế publish của kết nối |\n| Gateway báo ACK áp dụng | Gateway xác nhận bước áp dụng tương ứng với hợp đồng của luồng |',
        'Nếu DB rollback, listener của thay đổi đó không chạy ở `AFTER_COMMIT`. Nếu publish thất bại sau commit, cần phục hồi hoặc gửi bù theo thiết kế. Cách trình bày này giúp phân biệt tính nhất quán ở DB với việc bên nhận đã áp dụng cấu hình.',
      ].join('\n\n'),
    },
    {
      title: 'Luồng dữ liệu ESP32 và đồng bộ bù',
      markdown: [
        'REST phục vụ yêu cầu từ người dùng. MQTT phục vụ hai chiều với Gateway, gồm **telemetry**, **command**, **config**, tín hiệu kết nối **LWT** và dữ liệu **sync**. Broker làm điểm định tuyến dựa trên topic.',
        'Khi Gateway ngoại tuyến, log được đưa vào LittleFS. Khi kết nối lại, firmware gửi từng chunk. Backend xử lý và lưu trước khi gửi `SYNC_ACK`. Định danh `boot_session_id` và `seq` giúp nhận biết bản ghi đã có khi chunk được gửi lại.',
        '**Câu dễ gặp khi demo:** Có Internet lại và firmware gửi lặp thì dashboard có bị tăng số liệu hai lần không? Giải thích cơ chế loại trùng ở tầng log, rồi tách riêng cách B11 tổng hợp từ dữ liệu đã lưu.',
      ].join('\n\n'),
    },
    {
      title: 'Gọi dịch vụ ngoài và quản lý tệp firmware',
      markdown: [
        'OTA lưu file nhị phân ở MinIO và metadata trong PostgreSQL. Khóa đối tượng giúp tra file. Checksum SHA-256 đối chiếu nội dung tải với checksum dự kiến. Khi giải thích OTA, nói rõ phân công giữa kho file, backend, MQTT và firmware.',
        'Gemini dùng hai pha. **Preview** chờ phản hồi HTTP ngoài transaction ghi và trả đề xuất. **Confirm** xác thực dữ liệu được người dùng duyệt rồi mới tạo bản ghi trong giao dịch. `responseSchema` giúp ràng buộc cấu trúc đầu ra. Service vẫn kiểm tra ràng buộc dự án ở pha confirm.',
        '**Luyện nói:** Vì sao chờ Gemini bên trong transaction ghi có thể làm cạn tài nguyên DB? Giải thích thời gian chờ mạng, thời gian giữ connection hoặc lock và vai trò của pha confirm.',
      ].join('\n\n'),
    },
  ],
  build: [
    {
      title: 'Bản đồ file khi trình bày kiến trúc chạy',
      markdown: [
        '| Mảng | File mở trước | Câu hỏi trả lời được |\n| --- | --- | --- |\n| Frontend | `package.json`, `vite.config.ts`, `tsconfig.json` | Lệnh dev/build/test, môi trường test, TS nào chạy trong browser |\n| Backend | `pom.xml`, `application.yaml` | Java/Spring và thư viện nào, cấu hình DB/MQTT, migration schema |\n| Firmware | `platformio.ini`, `partitions.csv` | Build cho ESP32 hay PC, vùng nào dùng cho OTA và LittleFS |\n| Triển khai | `Dockerfile`, `docker-compose.yml`, `.env.example` | Build image, cấu hình process, hostname mạng nội bộ |',
        'Để giải thích pipeline, chọn một tầng rồi lần lượt nêu đầu vào, công cụ build và đầu ra. Với frontend là source TypeScript/Vite và thư mục `dist`. Với backend là Maven và JAR. Với firmware là PlatformIO và binary cho ESP32.',
      ].join('\n\n'),
    },
    {
      title: 'Frontend và backend kiểm thử ở đâu?',
      markdown: [
        'Vite chạy dev server và đóng gói frontend. Vitest chạy unit test với môi trường thích hợp cho component, còn TypeScript kiểm tra kiểu. Phân loại `dependencies` và `devDependencies` phục vụ quản lý cài đặt. Các import thực tế và cấu hình bundler quyết định JavaScript được gửi đến trình duyệt.',
        'Maven khai báo dependency và plugin trong `pom.xml`, ví dụ cơ chế build, format và đo coverage. Trong Spring Boot, `application.yaml` nối các cấu hình datasource, JWT, MQTT, Gemini và MinIO với biến môi trường. Flyway quản lý thay đổi lược đồ. Hibernate kiểm tra mapping khi khởi động.',
        '**Khi demo:** Nếu API trả số bản ghi phân trang bất ngờ, kiểm tra cấu hình giới hạn `max-page-size` rồi đến `Pageable` của endpoint. Nếu không kết nối được DB từ container, kiểm tra biến cấu hình và mạng Compose trước.',
      ].join('\n\n'),
    },
    {
      title: 'ESP32, Docker và mạng nội bộ',
      markdown: [
        '`esp32dev` build firmware cho board thật. `native` dùng để kiểm các phần C++ thuần trên máy tính. GPIO, Wi-Fi thật và LittleFS trên partition cần xác nhận ở phần cứng. `partitions.csv` dành vùng cho NVS, thông tin OTA, hai app slot, provisioning và vùng mount LittleFS.',
        'Docker multi-stage sử dụng môi trường build có công cụ biên dịch rồi chuyển artifact cần chạy sang image runtime. Copy manifest trước mã nguồn giúp tận dụng cache cho dependency. Compose kết nối các dịch vụ theo tên trên mạng chung.',
        '`localhost` bên trong container là chính container đó. Backend tìm PostgreSQL hoặc MQTT qua hostname của dịch vụ tương ứng khi chúng ở cùng mạng. Khi đọc `.env`, phân biệt tệp mẫu, tệp riêng và biến được truyền vào container qua Compose.',
      ].join('\n\n'),
    },
  ],
};
