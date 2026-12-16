# PostgreSQL, Logging và I/O

## 4.01 PostgreSQL, cấu hình kết nối và Flyway

### Từ DB mới đến schema ứng dụng

Một DB server có địa chỉ và cổng, database lưu dữ liệu ứng dụng, role định quyền truy cập. PostgreSQL thường dùng `5432` và MySQL thường dùng `3306`. Dù chạy Docker hay cài native, luồng chung là khởi chạy server, tạo database và tài khoản, kiểm tra quyền kết nối, cấu hình ứng dụng rồi chạy migration. PostgreSQL dùng `psql` và JDBC URL `jdbc:postgresql://host:5432/db`. MySQL dùng client `mysql`, JDBC driver tương ứng và URL `jdbc:mysql://host:3306/db`. Thay URL và driver chỉ giải quyết kết nối. SQL, kiểu dữ liệu và migration còn cần tương thích giữa hai DB (ví dụ PostgreSQL hỗ trợ Transactional DDL, còn MySQL tự Implicit Commit từng câu DDL).

Flyway chạy migration có phiên bản theo thứ tự và ghi lịch sử vào bảng `flyway_schema_history`. Chẳng hạn `V1__Init_Auth_Schema.sql` tạo các bảng nền. Thay đổi mới đi vào migration mới (bất biến — Immutable) để mỗi môi trường có lịch sử nhất quán. Khi một migration đã chạy được sửa, Flyway phát hiện lệch checksum lúc validate.

Hibernate `ddl-auto: validate` kiểm tra schema khớp với ánh xạ entity. Flyway chịu trách nhiệm biến đổi schema (thay vì `ddl-auto: update`). Một cột mới cần nghĩ tới cả bản ghi đã có, ví dụ thêm cột, backfill (`DO $$ ... $$`) rồi áp ràng buộc `NOT NULL`.

> **Bài giảng Flyway đầy đủ (không tóm tắt):** Mở tab **3. Các Cơ Chế Cốt Lõi → Flyway & DB Migration (DDL, Idempotent, PL/pgSQL)** ở thanh bên trái để đọc trọn vẹn 8 phần chi tiết (Bản chất DB Migration, Ánh xạ ORM, 5 chế độ `ddl-auto`, 5 luật viết SQL, so sánh Transactional DDL PostgreSQL vs MySQL, giải mã từng dòng khối `DO $$` và 3 câu hỏi phỏng vấn kinh điển).

### Trong dự án

**Có trong cấu hình và migration.** Đọc `docker-compose.infra.yml` để thấy image PostgreSQL 15 và nơi giữ dữ liệu. Theo `spring.datasource`, `spring.flyway` (`out-of-order: true`, `baseline-on-migrate: true`) và `ddl-auto: validate` trong `backend/src/main/resources/application.yaml` đến `backend/src/main/resources/db/migration/`. Mở `V1__Init_Auth_Schema.sql` và `V20260924100000__enforce_device_constraints_and_backfill.sql` để thấy schema tiến hóa theo thời gian.

<details>
<summary>Tự kiểm tra · Entity có field mới nhưng DB chưa có cột, Hibernate validate làm gì?</summary>

Hibernate báo mapping không khớp và app khởi động thất bại. Cần migration mới đi cùng thay đổi mapping, cộng thử nghiệm trên DB mới và DB đã có dữ liệu khi thay đổi cần backfill.

</details>

## 4.02 Chuẩn hóa, index, unique constraint và JSONB

### Tách dữ liệu theo thứ phụ thuộc vào khóa

Chuẩn hóa giảm lặp và mâu thuẫn. 1NF yêu cầu giá trị cột phù hợp như một đơn vị của mô hình quan hệ. 2NF loại phụ thuộc chỉ vào một phần của khóa ghép đối với thuộc tính ngoài các khóa ứng viên. 3NF xử lý phụ thuộc bắc cầu của thuộc tính ngoài khóa. Ví dụ bảng ghi điện theo khóa `(device_id, record_date)` chỉ nên giữ số điện của hôm đó. Tên phòng thuộc bảng phòng. Nhân bản tên phòng vào từng bản ghi điện khiến đổi tên phải sửa hàng loạt và dễ sót.

B-tree index hỗ trợ điều kiện bằng, khoảng và thứ tự phù hợp. Index `(device_id, record_date)` hữu ích khi chọn một device rồi đọc một khoảng ngày. Truy vấn chỉ theo ngày có thể cần index theo ngày riêng. Mỗi index chiếm đĩa và tăng công việc ghi. Unique index còn cưỡng chế quy tắc dữ liệu khi nhiều request cạnh tranh.

`jsonb` phù hợp cho cấu trúc thay đổi như tập widget dashboard. Những field luôn dùng làm khóa, filter hoặc constraint thường phù hợp với cột rõ kiểu. Query vào JSONB có thể dùng expression hoặc GIN index tùy toán tử và cách truy vấn.

### Trong dự án

**Có trong schema.** Đọc `V20261021123238__add_energy_indexes_and_timestamps.sql` để thấy unique `uq_daily_energy_device_date` và index ngày. File còn tạo index thường cùng cặp cột. Hai index giống cột cần so điều kiện, truy vấn và kế hoạch trước khi thay đổi schema. Đọc `V20261031211500__create_user_dashboard_configs.sql` để thấy `widgets JSONB` và unique theo `(user_id, COALESCE(system_id, …))`. Phần `COALESCE` đưa dashboard mặc định có `system_id IS NULL` về cùng một khóa quy ước cho mỗi user. Từ service, đối chiếu lookup riêng cho dashboard hệ thống và dashboard mặc định.

<details>
<summary>Tự kiểm tra · Sao unique theo (user_id, system_id) có thể cho hai dashboard mặc định của cùng user?</summary>

PostgreSQL mặc định xem NULL là khác nhau trong unique index. Biểu thức `COALESCE` biến NULL thành cùng một giá trị quy ước để index so trùng. PostgreSQL 15 cũng có tùy chọn `NULLS NOT DISTINCT` cho thiết kế phù hợp.

</details>

## 4.03 ACID và ranh giới transaction

### Hình dung một thay đổi cần hoàn tất như một đơn vị

| Chữ | Ý nghĩa | Ví dụ |
| --- | --- | --- |
| Atomicity · nguyên tử | Các thay đổi trong transaction thành công cùng nhau hoặc rollback cùng nhau. | Hai cập nhật số dư chuyển khoản cần cùng kết quả. |
| Consistency · nhất quán | Sau khi commit, dữ liệu giữ các ràng buộc được bảo vệ. | Unique theo thiết bị và ngày giữ một dòng thống kê. |
| Isolation · cô lập | Quy định phiên này thấy gì khi phiên khác đang chạy. | Hai query đọc có thể thấy hai snapshot ở mức phù hợp. |
| Durability · bền vững | DB bảo đảm kết quả commit theo cấu hình lưu bền. | Kết quả còn sau khởi động lại khi cơ chế lưu bền hoạt động. |

Transaction bao quanh phạm vi ghi mà nghiệp vụ cần bảo vệ. DB chịu trách nhiệm commit hoặc rollback trên tài nguyên của nó. Một lệnh gửi broker hoặc MinIO thường có lifecycle riêng. Ví dụ publish trước commit có thể làm thiết bị nhận config mà DB sau đó rollback. `AFTER_COMMIT` sắp thứ tự có điều kiện. Đảm bảo gửi lại khi app dừng đột ngột là bài toán khác.

### Trong dự án

**Có trong mã nguồn.** Đọc `AuthServiceImpl` và `DashboardConfigServiceImpl` để tìm ranh giới `@Transactional`, xem method nào đọc và method nào ghi. Đối chiếu `ControllerConfigEventListener` để thấy callback sau commit. Kiểm tra các lời gọi cùng class qua [bài `@Transactional`](#study-backend/roadmap/6.04).

<details>
<summary>Tự kiểm tra · Rollback DB có tự đảo một lệnh đã được ESP32 thực thi không?</summary>

DB chỉ rollback thay đổi trong transaction. Tác động đã đi tới broker và thiết bị cần cơ chế riêng, ví dụ trạng thái mong muốn mới, lệnh bù phù hợp hoặc luồng giao nhận được theo dõi.

</details>

## 4.04 Đọc EXPLAIN và hiểu bốn mức isolation

### Đọc kế hoạch SQL qua vài dòng

`EXPLAIN` cho thấy kế hoạch ước lượng. `EXPLAIN (ANALYZE, BUFFERS)` thực sự chạy query và đo kết quả. Quan sát loại scan/join, rows dự kiến so với thực, số vòng `loops` và mức dùng buffer. `cost` đo đơn vị chi phí của planner. `actual time` đo thời gian. `Seq Scan` có thể đúng khi bảng nhỏ hoặc query lấy nhiều dòng. Ước lượng lệch lớn thường gợi ý xem thống kê, điều kiện và phân bố dữ liệu.

```sql
EXPLAIN (ANALYZE, BUFFERS)
SELECT record_date, SUM(total_kwh)
FROM daily_energy_usage
WHERE record_date >= DATE '2026-11-01'
  AND record_date < DATE '2026-12-01'
GROUP BY record_date;
```

Đây là truy vấn đọc minh họa. Với câu ghi, `ANALYZE` thực thi thay đổi thật. Dùng cơ sở dữ liệu thử nghiệm và kiểm tra side effect khi đo câu ghi. [PostgreSQL 15 · Using EXPLAIN](https://www.postgresql.org/docs/15/using-explain.html)

### Isolation qua hai người cùng đọc và ghi

- **Dirty read** thấy dữ liệu phiên khác ghi nhưng chưa commit.
- **Non-repeatable read** đọc lại cùng một dòng và thấy giá trị phiên khác vừa commit.
- **Phantom read** chạy lại cùng điều kiện và tập dòng thay đổi do transaction khác, ví dụ xuất hiện thêm một thiết bị phù hợp.

| Mức | PostgreSQL 15 xử lý thế nào |
| --- | --- |
| Read Uncommitted | PostgreSQL xử lý như Read Committed. |
| Read Committed | Mặc định, mỗi câu lệnh đọc có snapshot phù hợp lúc bắt đầu. Hai SELECT có thể thấy hai lần commit khác nhau. |
| Repeatable Read | Snapshot ổn định từ câu lệnh dữ liệu đầu tiên. PostgreSQL cũng ngăn phantom trong mức này, nhưng có thể có bất thường serialization. |
| Serializable | Kết quả cùng tính chất như các transaction chạy lần lượt. DB có thể hủy một transaction và ứng dụng cần retry cả transaction. |

Tưởng tượng T1 đọc kWh = 5, T2 ghi 7 và commit rồi T1 đọc lại. Read Committed có thể cho 5 rồi 7. Repeatable Read giữ góc nhìn ổn định của T1 cho lần đọc đó. SQL chuẩn đặt mức bảo đảm tối thiểu, từng DB có thể mạnh hơn. [PostgreSQL 15 · Transaction Isolation](https://www.postgresql.org/docs/15/transaction-iso.html)

### Trong dự án

**Bài thực hành bổ sung.** Dùng DB local và query báo cáo từ `DailyEnergyUsageRepository` để đo thử. Với isolation, kiểm tra DB thật bằng `SHOW default_transaction_isolation`. Spring dùng isolation mặc định của nguồn kết nối khi annotation để `DEFAULT`. Kết quả trên máy local phụ thuộc cấu hình DB thực tế.

<details>
<summary>Tự kiểm tra · Vì sao báo cáo đọc hai truy vấn có thể lệch ở Read Committed?</summary>

Giữa hai câu lệnh có thể có transaction khác commit. Nếu báo cáo cần cùng góc nhìn, xem cách gom về một truy vấn hoặc dùng snapshot phù hợp với yêu cầu nhất quán.

</details>

## 4.05 SLF4J, Logback, Log4j2 và log level

### Từ dòng ghi log đến nơi nhìn thấy

SLF4J là API mà code gọi. Logback hoặc Log4j2 có thể là engine phía dưới qua binding phù hợp. `@Slf4j` sinh logger cho class. Logger gửi event có level, tên logger và message. Appender chuyển tới console, file hoặc nơi khác qua format được chọn. Pattern text thường có timestamp, thread, level, class và message.

| Mức | Dùng khi |
| --- | --- |
| TRACE | Chi tiết từng bước sâu khi điều tra. |
| DEBUG | Dữ liệu chẩn đoán dùng trong phát triển hoặc điều tra ngắn hạn. |
| INFO | Mốc hoạt động có ích, ví dụ job đã bắt đầu. |
| WARN | Điều bất thường nhưng luồng có thể tiếp tục, ví dụ dùng fallback. |
| ERROR | Tác vụ thất bại hoặc có vấn đề cần điều tra. |

`log.debug("Device id={}", id)` trì hoãn format thông thường khi level tắt. Đối số được Java tính trước khi gọi, nên `expensiveSerialize(data)` vẫn tốn chi phí nếu truyền trực tiếp. Ghi lỗi kỹ thuật kèm exception để có stack trace. Payload, token và mật khẩu cần được lọc trước khi ghi.

### Trong dự án

**Có trong mã nguồn.** Tìm `@Slf4j` trong `DashboardConfigServiceImpl` và `EnergyServiceImpl`. Đọc log fallback của dashboard và log lỗi từng thiết bị trong job. Một đoạn job ghi `e.getMessage()`, hữu ích để nhìn tóm tắt nhưng thiếu stack trace. Khi cần điều tra, vị trí bắt lỗi có thể giữ throwable và bổ sung device ID/date có liên quan.

<details>
<summary>Tự kiểm tra · Cấu hình INFO có nhìn thấy DEBUG và ERROR không?</summary>

Mặc định INFO cho phép INFO, WARN và ERROR. TRACE và DEBUG bị lọc, còn logger/appender cụ thể có thể có bộ lọc riêng.

</details>

## 4.06 JSON logging, appender và tập trung log

### Khi cần tìm một request giữa nhiều máy

Log text phục vụ đọc nhanh. Structured logging cho máy lọc bằng field, ví dụ `{"level":"WARN","deviceId":"demo-42","event":"mqtt_retry"}`. Dùng tên field ổn định, correlation ID xuyên request/worker và hạn chế trường nhạy cảm. Nếu dùng MDC theo thread, context cần được truyền có chủ đích khi chuyển worker.

`ConsoleAppender` ghi ra stdout/stderr để môi trường container thu thập. `FileAppender` ghi file, `RollingFileAppender` luân chuyển theo thời gian hoặc kích thước và có chính sách giữ. `AsyncAppender` xếp hàng log để thread khác xử lý. Khi queue đầy, cấu hình quyết định block hoặc bỏ một số event. Logging quá lớn tốn CPU format, I/O và dung lượng.

Với ELK hoặc Loki, agent có thể thu console/file, gửi về nơi tập trung và hỗ trợ truy vấn. Chọn field hoặc label theo công cụ. Device ID có số lượng giá trị rất lớn, thường phù hợp làm field để lọc hơn làm label Loki. Đặt thời gian lưu và ngữ cảnh cần thiết để mỗi log có ích.

### Trong dự án

**Kiến thức mở rộng.** Repo dùng SLF4J và có log console từ ứng dụng. Chưa thấy pipeline JSON → ELK/Loki trong các file Compose đã rà. Dùng log `[EnergyJob]` để hình dung bốn field `event`, `deviceId`, `recordDate`, `outcome`. Nếu frontend báo sai biểu đồ, các field này giúp nối lỗi với đúng lượt tính.

<details>
<summary>Tự kiểm tra · Async logging có làm chi phí ghi log biến mất không?</summary>

Nó chuyển chi phí khỏi thread gọi trong các trường hợp có chỗ trong queue. Message vẫn phải được tạo, chuyển, lưu và giữ theo chính sách. Khi nghẽn, queue cần một cách xử lý.

</details>

## 4.07 Blocking I/O trong Spring MVC và luồng tải firmware

### Thread làm gì trong lúc chờ?

Một lời gọi blocking như `InputStream.read()` có thể đợi dữ liệu. CPU có thời gian chạy việc khác, nhưng thread đang chờ chưa tiếp tục xử lý request đó. 100 request cùng gọi một storage chậm có thể làm cạn request worker. Nếu task còn giữ DB connection trong lúc chờ, pool DB cũng bị ảnh hưởng.

Servlet MVC truyền thống xử lý request đồng bộ trên worker. Có cơ chế Servlet async để tách thời gian chờ của request khỏi worker gốc, nhưng lời đọc blocking cần chạy ở nơi phù hợp. Với stream, buffer hữu hạn giới hạn RAM so với đọc nguyên file. Kích thước buffer, timeout và đóng stream vẫn quan trọng.

### Trong dự án

**Có trong đường I/O hiện tại.** Mở `OtaFirmwareController`, `OtaFirmwareService.getFirmwareStream` và `MinioStorageService.getFileStream`. Xem controller nhận stream từ storage và cách body được trả về. Upload và download có đường xử lý riêng. Trong `OtaFirmwareService`, quan sát nơi upload dựng `ByteArrayInputStream` từ mảng byte. Từ `backend/pom.xml`, đối chiếu starter MVC và JPA.

<details>
<summary>Tự kiểm tra · Streaming 100 MB có đồng nghĩa luồng tải dùng 100 MB RAM không?</summary>

Stream có thể chuyển từng phần bằng buffer. RAM tăng theo buffer và các bản sao có trong pipeline. Nếu code đã đọc toàn bộ vào byte array trước khi tạo stream, mảng 100 MB vẫn nằm trong bộ nhớ.

</details>

## 4.08 Non-blocking I/O, NIO.2, event loop và zero-copy

### Phân biệt sẵn sàng với đã hoàn tất

`SocketChannel` ở non-blocking mode có thể đọc lượng dữ liệu đang có rồi trả về. `Selector` theo dõi nhiều channel và báo channel nào sẵn sàng cho thao tác quan tâm. Event loop lấy sự kiện và chạy handler ngắn. Một event-loop thread có thể phục vụ nhiều kết nối, và một server có thể có nhiều event loop. Chặn một loop làm chậm các kết nối mà loop đó quản lý.

NIO.2 có `AsynchronousFileChannel` và `AsynchronousSocketChannel`. Caller nộp yêu cầu và nhận kết quả qua `Future` hoặc callback completion. Với file, provider/hệ điều hành có thể dùng worker để hoàn thành I/O. Callback báo hoàn tất, còn selector thường báo sẵn sàng. Để theo dõi file mới, `WatchService` báo thay đổi thư mục. Handler cần tính đến event gộp, tràn sự kiện và thời điểm file mới còn đang ghi.

`CompletableFuture` giúp xâu chuỗi callback. Reactive Streams cho bên xử lý yêu cầu số phần tử theo khả năng, từ đó tạo backpressure. Nếu nguồn không thể dừng, cần hàng đợi hữu hạn và chính sách rõ ràng.

`FileChannel.map` ánh xạ vùng file vào bộ nhớ ảo. OS nạp trang khi cần. `FileChannel.transferTo` có thể tận dụng tối ưu như `sendfile` để giảm sao chép qua user space khi nền tảng/hướng truyền hỗ trợ. TLS hay chuyển đổi nội dung có thể cần thêm thao tác copy. Đo CPU, throughput và thời gian khi quyết định dùng.

### Trong dự án

**Kiến thức mở rộng.** Theo luồng stream MinIO trong [bài trước](#study-backend/roadmap/4.07). Làm rõ dữ liệu đi từ object storage qua ứng dụng tới client. Đường này khác truyền file local trực tiếp bằng kernel. Nếu chuyển một phần ứng dụng sang WebFlux, đi hết call stack để xem JDBC, storage client, logging và cách truyền context còn chặn không.

<details>
<summary>Tự kiểm tra · Vì sao một handler gọi Thread.sleep trên event loop có thể làm nhiều client lag?</summary>

Trong lúc thread sleep, nó không xử lý các event đã sẵn sàng trên loop của mình. Cần dùng cơ chế chờ bất đồng bộ hoặc chuyển công việc chặn sang tài nguyên chuyên trách phù hợp.

</details>
