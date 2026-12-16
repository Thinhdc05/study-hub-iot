# JPA, Hibernate và HikariCP

## 6.01 ORM, kiến trúc Hibernate và mapping entity

### Một object Java liên hệ với một dòng SQL thế nào?

**JPA** (Jakarta Persistence) định nghĩa API và quy tắc mapping. **Hibernate** là implementation. **Spring Data JPA** xây repository phía trên JPA. Hibernate dùng JDBC để gửi SQL đến DB. Khi gọi repository, các lớp này vẫn tạo SQL và vẫn cần hiểu index, transaction và lượng dữ liệu.

`EntityManagerFactory` tương ứng vai trò tạo entity manager, thường sống suốt ứng dụng. `SessionFactory` là API Hibernate tương ứng. `EntityManager` hay `Session` quản lý persistence context của một đơn vị công việc. Nó theo dõi entity đã nạp, các thay đổi và cách đồng bộ xuống DB. Transaction xác định khi nào thay đổi được commit hoặc rollback.

- `@Entity` đánh dấu object được mapping. `@Table`, `@Id`, `@Column` chỉ ra bảng, khóa và cột.
- `@ManyToOne` thường biểu diễn nhiều đối tượng con trỏ đến một cha qua foreign key. `@OneToMany(mappedBy = "...")` khai báo mặt ngược. Với quan hệ hai chiều, giữ hai phía object nhất quán khi cập nhật.
- `cascade` mô tả thao tác JPA được lan qua relationship, chẳng hạn persist. Ràng buộc `ON DELETE CASCADE` ở DB là cơ chế riêng.
- Lưu `UUID spaceId` như trường thông thường thuận lợi khi chủ động tải theo lô. Đổi lại, code tự ghép quan hệ khi muốn thông tin đối tượng liên quan.

### Trong dự án

**Có trong mã nguồn.** Mở `DailyEnergyUsage` và `DashboardConfig` để đọc `@Entity`, cột `deviceId` hoặc `systemId` và mapping `@JdbcTypeCode(SqlTypes.JSON)` của widgets. Mở `BaseEntity` để thấy mapping audit được kế thừa. Từ entity, đối chiếu bảng tương ứng trong migration, rồi đến repository. [Cẩm nang JPA](#study-backend/persistence)

<details>
<summary>Tự kiểm tra · Khi khai báo UUID systemId, Hibernate có tự tải object System lúc gọi getSystemId không?</summary>

Đó là trường scalar biểu diễn UUID. Nếu cần thông tin System, code chủ động truy vấn theo ID hoặc thiết kế relationship phù hợp.

</details>

## 6.02 Repository, JPQL, projection và tính toán tại DB

### Hỏi DB đúng lượng dữ liệu cần dùng

`JpaRepository` cung cấp các thao tác phổ biến và có thể tạo query từ tên method. JPQL biểu đạt theo entity và field Java, ví dụ `FROM DailyEnergyUsage u WHERE u.deviceId = :id`. Native SQL dùng bảng/cột và cú pháp DB. `@Modifying` cho Spring Data biết một `@Query` là truy vấn thay đổi dữ liệu. Bulk update có thể làm entity đã nạp trong persistence context giữ giá trị cũ, nên cần chú ý flush/clear hoặc ranh giới context.

Giả sử giao diện cần tổng kWh theo ngày. Tải 3.000 dòng vào Java để tự cộng tốn mạng và bộ nhớ. `SUM(...) GROUP BY recordDate` trả một dòng mỗi nhóm. Interface projection như `getRecordDate()` và `getTotalKwh()` cung cấp hình dạng đầu ra. Alias truy vấn cần tương ứng field projection. `COALESCE(SUM(...), 0)` xử lý trường hợp tổng null, nhưng một query có GROUP BY vẫn có thể trả tập rỗng nếu không có nhóm.

### Trong dự án

**Có trong mã nguồn.** Đọc `DailyEnergyUsageRepository`, tìm `SUM`, `GROUP BY`, `DailyEnergyProjection` và `UsageSummaryProjection`. Theo interface về nơi `EnergyServiceImpl` đọc kết quả. Mở `RefreshTokenRepository.revokeAllByUserId` để xem một ví dụ `@Modifying`. Khi tối ưu, ghi lại số round trip, số dòng về app và kế hoạch SQL.

<details>
<summary>Tự kiểm tra · Projection trả về hai field có đồng nghĩa DB chỉ đọc đúng hai ô trên đĩa không?</summary>

Projection giảm dữ liệu được chọn và gửi về Java. Việc DB phải scan, join, aggregate và đọc các trang dữ liệu nào do query plan quyết định. Xem bằng `EXPLAIN`.

</details>

## 6.03 N+1, batch IN, join fetch và phân trang

### Đếm số câu SQL trước khi tối ưu

Một query lấy 50 thiết bị. Nếu trong vòng lặp mỗi thiết bị lại gọi DB lấy template, tổng có thể là `1 + 50` query. Dạng N+1 này xuất hiện từ lazy-loading association hoặc từ chính cách gọi repository. First-level cache có thể giảm lần trùng ID, nhưng chi phí vẫn tăng khi số khóa khác nhau tăng.

| Cách | Cơ chế | Điều cần cân nhắc |
| --- | --- | --- |
| Batch IN thủ công | Gom key, query một lô rồi map theo ID. | Chia lô khi dữ liệu lớn và ghép đúng thứ tự cần. |
| Hibernate batch fetching | Nạp nhiều lazy proxy/collection trong một lượt khi cần. | Vẫn có nhiều query cho các lô. Cần kiểm tra cấu hình và call chain. |
| Fetch join hoặc entity graph | Nạp relation cần cho use case khi chạy query. | Join collection có thể nhân số dòng. Cẩn thận pagination. |
| Projection và aggregation | Chỉ lấy kết quả/field mà màn hình cần. | Chọn hình dạng có thể dùng và theo dõi kế hoạch DB. |

Nếu lấy page của cha kèm collection, có thể lấy page ID cha trước, rồi lấy dữ liệu con theo lô. Dùng counters, SQL log trong môi trường test hoặc profiling để so với 2, 20 và 200 thực thể. Quan sát cả số dòng, vì một câu join khổng lồ cũng có thể tốn hơn nhiều câu nhỏ.

### Trong dự án

**Có xử lý theo lô ở các đường đọc cụ thể.** Tìm `findBySystemIdIn` và `findBySpaceIdIn` trong `DashboardConfigServiceImpl`, rồi `controllerOnlineMap`. Tìm `loadTemplateMap` và `aggMap` trong `EnergyServiceImpl`. Mỗi map ghép dữ liệu đã tải theo lô. Theo riêng nightly job đến `calculateDailyEnergyForDeviceAndDate` để thấy vẫn còn các lookup theo từng thiết bị. Kết luận N+1 phải gắn với đúng flow. [Luồng Dashboard](#study-dashboard) · [Luồng Thống kê điện năng](#study-energy)

<details>
<summary>Tự kiểm tra · Batch IN giảm query từ 51 còn 2 thì Map có tác dụng gì thêm?</summary>

DB round trips giảm nhờ batch. Map giảm công việc ghép trong Java bằng lookup theo khóa thay vì quét toàn bộ danh sách đã tải cho từng thiết bị.

</details>

## 6.04 Transaction proxy, rollback, propagation và isolation

### Theo dõi proxy trước khi nhìn annotation

Trong mô hình proxy mặc định, caller gọi Spring bean qua proxy. Proxy mở hoặc tham gia transaction, gọi method, rồi hoàn tất commit/rollback theo kết quả. `this.method()` hay lời gọi method khác cùng instance thường không đi qua proxy. Annotation trên method bên trong không tự thiết lập một ranh giới mới. Nếu caller đã mở transaction bên ngoài, code bên trong vẫn có thể chạy trong transaction đó.

| Thuộc tính | Khi đọc code cần hỏi |
| --- | --- |
| `readOnly = true` | Đây là gợi ý tối ưu cho transaction manager/provider. Với Hibernate, có thể giảm flush hoặc theo dõi thay đổi. Mức cưỡng chế phụ thuộc stack. |
| `REQUIRED` | Tham gia transaction hiện có, nếu không có thì tạo mới. |
| `REQUIRES_NEW` | Tạm ngưng transaction ngoài và dùng transaction độc lập. Có thể cần thêm connection. |
| `NESTED` | Dùng savepoint khi transaction manager hỗ trợ. ORM context và savepoint cần được xem xét cùng nhau. |
| `isolation` | Mức nhìn dữ liệu đồng thời của transaction mới. Khi tham gia transaction đang có, đặc tính của transaction ngoài chi phối. |

Mặc định thông dụng của Spring rollback khi `RuntimeException` hoặc `Error` thoát khỏi method, còn checked exception cần rule như `rollbackFor` nếu nghiệp vụ yêu cầu. Cấu hình toàn cục có thể thay mặc định. Bắt lỗi trong method rồi return bình thường có thể dẫn đến commit, trừ khi transaction đã bị đánh dấu rollback-only. `flush` đồng bộ SQL trước hạn. `commit` mới kết thúc transaction thành công. [Spring Framework · Using @Transactional](https://docs.spring.io/spring-framework/reference/data-access/transaction/declarative/annotations.html)

### Trong dự án

**Có trong mã nguồn.** Đọc `DashboardConfigServiceImpl.saveDashboardConfig` và các method `readOnly`. Trong `EnergyServiceImpl`, `scheduleDailyEnergyCalculation` gọi `calculateDailyEnergyForDate`, rồi gọi method tính từng device trực tiếp trên cùng bean. Đây là điểm cần phân biệt đường gọi từ bean khác và đường gọi nội bộ khi phân tích transaction. Với event, mở `ControllerConfigEventListener` để thấy `AFTER_COMMIT`. [Cẩm nang Transaction và AOP](#study-backend/transactions)

<details>
<summary>Tự kiểm tra · A đã mở transaction rồi gọi this.B(), B đánh REQUIRES_NEW. B có tự mở một transaction mới không?</summary>

Qua proxy kiểu mặc định, lời gọi nội bộ bỏ qua advice của B, nên đoạn B tiếp tục trong ngữ cảnh transaction của A. Muốn ranh giới độc lập có hiệu lực, đặt B ở điểm gọi qua proxy hoặc dùng transaction API thích hợp.

</details>

## 6.05 Vòng đời entity, dirty checking và Lazy/Eager

### Entity ở trạng thái nào trong lần xử lý?

| Trạng thái | Ví dụ |
| --- | --- |
| Transient | Vừa tạo bằng `new` hoặc `builder().build()`. Chưa thuộc persistence context. |
| Persistent / managed | Entity vừa được load hoặc persist trong context. Provider theo dõi thay đổi và có thể phát SQL khi flush. |
| Detached | Từng managed, giờ context đã đóng hoặc entity bị detach. Setter thay đổi object Java, cần đưa dữ liệu vào context phù hợp nếu muốn ghi DB. |
| Removed | Đã yêu cầu remove trong context, thao tác delete được đồng bộ theo flush/commit. |

`persist` dùng cho entity mới. `merge` sao chép trạng thái vào một instance managed và trả instance đó. Object truyền vào không tự chuyển sang managed. `save` của Spring Data chọn persist hay merge theo cách xác định entity mới. Để an toàn khi biến đổi tiếp, dùng giá trị mà `save` trả về.

**Lazy** trì hoãn nạp dữ liệu khi cần nếu provider hỗ trợ mapping đó. **Eager** yêu cầu nạp dữ liệu sớm, có thể qua SQL join hoặc các query khác. Lazy proxy bị truy cập sau khi context đóng có thể gây `LazyInitializationException`. Định nghĩa fetch plan theo use case và dựng DTO khi dữ liệu cần đã sẵn sàng. Bật eager toàn bộ có thể nạp quá nhiều hoặc tạo nhiều query.

### Trong dự án

**Có tình huống minh họa.** Theo `saveDashboardConfig` từ tìm config hiện có hoặc dựng mới, đến set field, `save` rồi dựng response. `calculateDailyEnergyForDeviceAndDate` có đoạn tương tự với bản ghi điện năng. Đây là luồng **find-or-create rồi save**. Unique index bảo vệ dữ liệu khi xung đột, còn UPSERT nguyên tử là câu SQL kiểu `INSERT ... ON CONFLICT ... DO UPDATE`. Hai cơ chế cho hành vi khác nhau dưới tải đồng thời.

<details>
<summary>Tự kiểm tra · Đổi field của entity sau khi session đóng có tự cập nhật DB không?</summary>

Đoạn đổi chỉ tác động object detached. Muốn ghi cần transaction và cách đưa thay đổi vào persistence context, chẳng hạn nạp entity managed rồi áp thay đổi, hoặc merge phù hợp.

</details>

## 6.06 First-level cache, second-level cache, query cache và Redis

### Cache tồn tại trong phạm vi nào?

**First-level cache** là identity map trong persistence context. Hai lần `find` cùng entity ID trong cùng context thường cho cùng instance đã quản lý, nếu chưa clear và không yêu cầu refresh. Chạy JPQL lần hai vẫn có thể gửi câu SQL để tìm tập ID/kết quả.

**Second-level cache** có thể chia trạng thái entity giữa các session cùng SessionFactory thông qua cache provider và cấu hình. **Query cache** lưu kết quả để dùng lại theo query, tham số và quy tắc invalidation của provider. Cả hai cần đánh giá loại dữ liệu, tần suất cập nhật và chi phí invalidation. Ehcache có thể tham gia qua tích hợp phù hợp. Redis cache trong service qua Spring Cache là một tầng khác, cache DTO/kết quả method theo key và TTL riêng. Dùng Redis làm ORM provider phụ thuộc tích hợp thực tế.

Ví dụ bảng template ít thay đổi có thể phù hợp để thử cache. Trạng thái online thay đổi nhanh cần TTL và chính sách invalidation phù hợp. Nếu cache dashboard theo user, key phải bao gồm user ID và phạm vi system để giữ đúng dữ liệu mỗi người.

### Trong dự án

**Có persistence context mặc định. Cache chia sẻ là bài mở rộng.** Chưa thấy cấu hình second-level/query cache hoặc Redis cho backend ở các file đã rà. Map trong `EnergyServiceImpl` chỉ phục vụ một lần gọi, không phải cache Hibernate. Khi thử cache, đo cache hit và xem behavior khi cập nhật/xóa dữ liệu từ nhiều replica.

<details>
<summary>Tự kiểm tra · Hai request từ hai backend replica có chung first-level cache không?</summary>

Mỗi persistence context có cache riêng, thường gắn với một transaction hoặc đơn vị công việc. Hai replica thuộc hai JVM khác nhau, muốn chia cache cần cơ chế riêng.

</details>

## 6.07 Connection pool và thiết lập HikariCP

### Tại sao cần mượn lại kết nối?

Tạo JDBC connection tốn giao tiếp mạng và xác thực. Pool giữ các connection sẵn để request mượn. Khi gọi `close()` trên connection lấy từ pool, wrapper thường trả connection về pool. Backend xử lý nhiều request có thể dùng chung tập connection hữu hạn. Request HTTP chờ bên ngoài pool nếu tất cả connection đang bận.

| Thuộc tính HikariCP | Diễn giải |
| --- | --- |
| `maximumPoolSize` | Mức tối đa gồm connection đang dùng và rảnh. |
| `minimumIdle` | Mức connection rảnh mà pool cố giữ. |
| `connectionTimeout` | Thời gian caller được chờ mượn connection. Tách với timeout của câu SQL. |
| `idleTimeout` | Thời gian connection rảnh đủ điều kiện được thu hồi khi pool có thể giảm số connection rảnh. |
| `maxLifetime` | Mục tiêu vòng đời connection trong pool. Connection đang dùng chỉ được thu hồi khi trả về. |
| `leakDetectionThreshold` | Ngưỡng giữ connection đủ lâu để ghi cảnh báo nghi rò rỉ. Một transaction chậm cũng có thể gây cảnh báo. |

DB có giới hạn kết nối chung. Ví dụ 3 replica × pool 10 có thể mở đến 30 connection, ngoài migration, công cụ và service khác. Chú ý thời gian mượn, thời gian giữ, số chờ, số active và timeout. Pool tăng giúp khi có tài nguyên DB rảnh. Nếu DB đã bão hòa, tăng pool có thể kéo dài độ trễ.

### Trong dự án

**Qua mặc định framework.** `backend/pom.xml` dùng Data JPA. `application.yaml` có datasource cho PostgreSQL và chưa khai báo `spring.datasource.hikari.*`. Spring Boot ưu tiên HikariCP khi có trên classpath và không chọn datasource khác. Giá trị `maximumPoolSize` mặc định của Hikari là 10, cấu hình runtime có thể override. Kiểm tra startup log hoặc thông tin datasource đang chạy trước khi trích con số khi bảo vệ. [HikariCP · Configuration](https://github.com/brettwooldridge/HikariCP#configuration-knobs-baby)

<details>
<summary>Tự kiểm tra · Hikari báo timeout khi mượn connection, có chắc câu SQL của request bị timeout không?</summary>

Request có thể chưa chạy câu SQL vì chưa mượn được connection. Kiểm tra số connection đang dùng, thời gian giữ và câu query chậm của những request đang giữ pool.

</details>

## 6.08 Pool sizing, leak detection và pool-locking

### Hai công thức trả lời hai câu khác nhau

**Ước lượng thử tải** `(core_count × 2) + effective_spindle_count` là điểm khởi đầu kinh nghiệm cho số kết nối active, lấy số core vật lý và xét phần I/O đĩa thực tế. Nó phụ thuộc dữ liệu, cache, CPU, lưu trữ và workload. Dùng load test quanh vài kích thước, nhìn throughput và p95/p99 cùng CPU DB, query time và pool wait.

**Pool-locking** xảy ra khi nhiều tác vụ giữ connection rồi mỗi tác vụ đợi thêm một connection để đi tiếp. Với giả định tối đa `Tn` tác vụ và mỗi tác vụ giữ tối đa `Cm` kết nối cùng lúc, cận `Tn × (Cm - 1) + 1` để một tác vụ còn cơ hội lấy đủ rồi trả. Ví dụ 3 worker mỗi người cần 2 kết nối. Pool 3 có thể xảy ra cả ba giữ 1 và chờ. Pool 4 cho một worker hoàn thành theo giả định. Đây là cận cho vòng chờ tài nguyên pool trong mô hình đó. Deadlock giữa row lock SQL có cơ chế khác. [HikariCP · About Pool Sizing](https://github.com/brettwooldridge/HikariCP/wiki/About-Pool-Sizing)

Giảm `Cm` bằng cách rút bớt transaction lồng, tránh giữ connection khi chờ external I/O, hoặc rút ngắn transaction. Phân biệt connection thực sự bị giữ vĩnh viễn với connection quay về chậm sau query/transaction dài. Nếu dùng JDBC trực tiếp, `try-with-resources` giúp bảo đảm trả connection.

### Trong dự án

**Bài thực hành bổ sung.** Đo endpoint thống kê ở DB local khi nhiều request cùng truy vấn. Theo `EnergyServiceImpl` để xác định phần nào giữ transaction, bao nhiêu round trip và số request đồng thời. Sau đó so số lần wait/timeout của pool trước khi thay config. Khi đề xuất `REQUIRES_NEW` cho job hoặc listener, tính thêm khả năng một request giữ nhiều connection.

<details>
<summary>Tự kiểm tra · Khi mọi request giữ một connection duy nhất, công thức pool-locking cho 1. Có nên đặt pool bằng 1?</summary>

Giá trị 1 chỉ nói mô hình không cần thêm connection để một tác vụ giải phóng tài nguyên. Chọn kích thước đáp ứng tải vẫn cần đo và xét khả năng DB.

</details>
