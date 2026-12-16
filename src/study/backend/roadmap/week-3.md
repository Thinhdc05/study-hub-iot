# Concurrency và Docker

## 3.01 Lập lịch công việc nền với Scheduled

### Làm việc theo đồng hồ của ứng dụng

Request chạy khi client gọi. Scheduled job chạy khi scheduler đến lịch, ví dụ tổng hợp kWh của ngày vừa kết thúc. Cron của Spring có sáu trường. `0 5 0 * * *` nghĩa là giây 0, phút 5, giờ 0, mọi ngày. Timezone quyết định cả lúc chạy lẫn ngày dùng để tính. Với `fixedRate`, scheduler nhắm khoảng cách giữa các lần bắt đầu. Với `fixedDelay`, nó đợi một khoảng từ lúc lần trước kết thúc.

Một scheduler trong mỗi backend replica có thể kích hoạt cùng công việc. Thiết kế job nên xác định khóa nghiệp vụ, chẳng hạn `(device_id, record_date)`, và cách chạy lại khi lỗi. Unique index giữ tối đa một bản ghi. Nếu hai worker đều đọc thấy chưa có rồi cùng insert, một worker vẫn có thể nhận lỗi unique. Có thể dùng UPSERT nguyên tử hoặc điều phối job để đạt hành vi mong muốn.

### Trong dự án

**Có khai báo job. Cần xác nhận cấu hình kích hoạt scheduler khi chạy.** Đọc `EnergyServiceImpl.scheduleDailyEnergyCalculation()` → `calculateDailyEnergyForDate()` → `calculateDailyEnergyForDeviceAndDate()`. Scheduler nhắm 00:05 theo timezone của scheduler, `LocalDate.now().minusDays(1)` chọn hôm qua theo timezone mặc định JVM. Method lấy log ON/OFF, tính thời gian chạy, đổi ra kWh và tìm/lưu bản ghi theo ngày.

Trong checkout đã rà, có `@Scheduled` nhưng chưa thấy `@EnableScheduling` hoặc đăng ký scheduler tương đương. `@Scheduled` cần hạ tầng scheduling được kích hoạt. Khi demo, kiểm tra bằng log `[EnergyJob]` hoặc test tích hợp có lịch riêng. Lời gọi giữa các method trong cùng bean cũng cần xem [bài transaction proxy](#study-backend/roadmap/6.04).

<details>
<summary>Tự kiểm tra · Hai replica cùng nhìn thấy chưa có bản ghi hôm qua thì unique index bảo vệ gì?</summary>

Nó bảo vệ điều kiện tối đa một dòng theo khóa. Muốn cả hai lần chạy cho một kết quả hợp lệ mà không báo xung đột, cần xác định chiến lược xung đột ở DB hoặc chỉ định một nơi chạy.

</details>

## 3.02 synchronized, volatile, Lock và Atomic trong callback

### Thấy giá trị mới và cập nhật nguyên tử là hai vấn đề

Hai thread cùng chạy `count++` đều có thể đọc 0 rồi ghi 1. Phép tăng gồm đọc, tính, ghi. `volatile` giúp thread đọc thấy lần ghi đã công bố theo quy tắc Java Memory Model, còn `AtomicInteger.incrementAndGet()` làm phép tăng thành một thao tác nguyên tử. `compareAndSet(expected, newValue)` chỉ cập nhật khi giá trị hiện tại bằng kỳ vọng.

`synchronized` giữ monitor chung trong một vùng. Nó vừa loại trừ luồng khác dùng cùng khóa, vừa thiết lập khả năng nhìn thấy dữ liệu giữa lúc nhả và lấy khóa. `ReentrantLock` có thêm `tryLock()` và `lockInterruptibly()`. Đặt `unlock()` trong `finally`.

```java
lock.lock();
try {
    pendingCommands.add(command);
    acceptedCount++;
} finally {
    lock.unlock();
}
```

Ví dụ cần hai biến thay đổi cùng nhau nên dùng cùng khóa cho vùng ghi và các đoạn đọc phụ thuộc invariant. Giữ khóa trong lúc gọi mạng có thể kéo dài thời gian chờ của toàn bộ caller.

### Trong dự án

**Có trong mã nguồn.** `PahoMqttSubscriber` dùng `AtomicBoolean isRunning`, tham chiếu `volatile MqttClient` và `synchronized` trong `subscribeTopics`. `PahoMqttPublisher.publish` dùng `synchronized` và `volatile client`. Theo call stack đến `MqttClient.publish` để thấy có thể giữ khóa trong lúc gọi broker. Phân biệt callback từ MQTT với cam kết toàn bộ luồng web chạy bất đồng bộ.

<details>
<summary>Tự kiểm tra · Cờ boolean dùng để đảm bảo chỉ một luồng chạy start nên cập nhật thế nào?</summary>

Bước kiểm tra và chuyển trạng thái cần gộp, ví dụ `compareAndSet(false, true)`. Nếu cả khởi tạo client là một trạng thái dài gồm nhiều bước, xem thêm cách biểu diễn trạng thái chưa kết nối, đang kết nối và đang chạy.

</details>

## 3.03 Vòng đời thread và ExecutorService

### Từ thread riêng lẻ đến hàng đợi công việc

Java mô tả thread theo trạng thái `NEW`, `RUNNABLE`, `BLOCKED`, `WAITING`, `TIMED_WAITING` và `TERMINATED`. `BLOCKED` chỉ trạng thái chờ monitor Java. `RUNNABLE` bao gồm sẵn sàng được lập lịch hoặc đang chạy. Một thread đang đợi I/O có thể hiện trạng thái khác tùy cơ chế và runtime. `interrupt()` là cơ chế yêu cầu hợp tác. Một số phương thức chờ ném `InterruptedException` và việc dừng cần được thiết kế.

`ExecutorService` nhận task và quản lý worker. Với `ThreadPoolExecutor`, khi tất cả core worker đã có việc, task mới thường được đưa vào queue. Khi queue đầy, pool thử tạo worker tới `maximumPoolSize` rồi từ chối nếu vẫn quá tải. Với queue không giới hạn, max thường hiếm khi có tác dụng vì queue vẫn nhận. Spring `ThreadPoolTaskExecutor` biểu diễn các tham số bằng `corePoolSize`, `maxPoolSize` và `queueCapacity`.

Ví dụ core 2, max 4, queue 3. Với các task dài đến liên tiếp, 2 task chạy, 3 task chờ, 2 task đến sau nữa có thể làm pool tăng lên 4 rồi task tiếp theo phải chịu rejection policy. `CallerRunsPolicy` bắt caller tự làm khi phù hợp, gây áp lực ngược lên nơi gửi việc. Điều này có thể giữ request thread bận lâu.

### Trong dự án

**Kiến thức mở rộng.** Các worker do web container và MQTT client quản lý được dùng trong stack hiện tại. Chưa thấy cấu hình riêng `ThreadPoolTaskExecutor` cho backend. Bài tập thiết kế là xử lý một hàng telemetry riêng, đặt queue hữu hạn và chọn rõ timeout hoặc phản hồi quá tải. Nếu task giữ DB connection, đọc [HikariCP](#study-backend/roadmap/6.07) trước khi tăng số worker.

<details>
<summary>Tự kiểm tra · Vì sao tạo một thread mới cho mỗi bản tin có thể làm hệ thống chậm dần?</summary>

Thread cần bộ nhớ và chi phí scheduling. Nếu bản tin đến nhanh hơn khả năng ghi DB, số thread chờ tăng nhanh. Một pool có giới hạn buộc hệ thống bộc lộ quá tải và bảo vệ tài nguyên.

</details>

## 3.04 CompletableFuture và nền tảng reactive

### Ghép công việc và giữ rõ ranh giới chờ

`CompletableFuture<T>` biểu diễn một kết quả sẽ có hoặc một lỗi. `thenApply` biến đổi kết quả có sẵn. `thenCompose` nối một thao tác trả về future khác và tránh future lồng. `thenCombine` ghép hai kết quả độc lập. `allOf` báo khi cả nhóm xong, còn kết quả từng future cần lấy riêng. `exceptionally` có thể thay lỗi bằng giá trị dự phòng, còn `whenComplete` hữu ích để quan sát cả kết quả và lỗi.

Hai truy vấn độc lập mất 100 ms và 150 ms có thể hoàn thành khoảng 150 ms cộng chi phí nếu tài nguyên cho phép chạy song song. Nếu cả hai giành cùng một DB connection, thời gian có thể vẫn cộng dồn. Dùng executor phù hợp khi task là I/O chặn. `join()` vẫn chờ nếu kết quả chưa sẵn sàng.

Reactive Streams mô hình hóa luồng 0..N phần tử và có backpressure. Subscriber có thể yêu cầu số phần tử còn xử lý được. Trong WebFlux, `Mono` đại diện tối đa 1, `Flux` đại diện 0..N. Chạy JDBC blocking trong event loop có thể chặn nhiều kết nối khác. Cần kiểm soát cả call chain. [Bài I/O](#study-backend/roadmap/4.08)

### Trong dự án

**Kiến thức mở rộng cho backend.** `backend/pom.xml` dùng Spring Web MVC và Data JPA. Khi cần đối chiếu trực giác trên frontend, tìm `Promise.all` trong `frontend/src`. Cả hai gom kết quả từ nhiều công việc, còn cơ chế thực thi, luồng và chính sách lỗi khác nhau.

<details>
<summary>Tự kiểm tra · Bọc một lần gọi JDBC vào CompletableFuture thì JDBC thành non-blocking chưa?</summary>

Caller có thể làm việc khác trong lúc chờ future, nhưng worker thực hiện JDBC vẫn chờ tài nguyên. Nó chuyển chỗ chờ sang worker.

</details>

## 3.05 Image, container, VM và Docker Engine

### Image là mẫu, container là một lần chạy

Image chứa filesystem theo lớp và metadata chạy. Container dùng image cộng lớp ghi riêng và cấu hình runtime. Hai container cùng image có thể chạy khác port, biến môi trường và dữ liệu. Khi xóa container, lớp ghi biến mất. Dữ liệu cần giữ phải đi tới volume hoặc storage ngoài.

VM chạy hệ điều hành khách với kernel riêng trên hypervisor. Linux container cô lập tiến trình bằng namespaces và giới hạn tài nguyên bằng cgroups, chia sẻ kernel của môi trường host. Docker Desktop chạy Linux containers trên môi trường Linux ảo hóa khi host là Windows. Mô hình cô lập và chi phí tài nguyên khác nhau.

Docker CLI gửi yêu cầu đến Docker daemon. Daemon quản lý image, container, network và volume. Registry phân phối image. Vòng đời đơn giản là `pull/build` → `create` → `start` → `stop` → `rm`. `docker run` kết hợp tạo và khởi chạy, có thể tải image nếu thiếu. `docker start` dùng lại container đã tạo.

### Trong dự án

**Có trong hạ tầng.** `backend/Dockerfile` dựng image Java, `docker-compose.infra.yml` dùng image PostgreSQL, Mosquitto và MinIO. Khi backend container chạy, JRE khởi động file JAR như một tiến trình. ESP32 chạy firmware riêng, trao đổi với backend qua broker.

<details>
<summary>Tự kiểm tra · Stop rồi start một container khác với xóa rồi tạo lại ở đâu?</summary>

Stop/start dùng lại cấu hình và lớp ghi của container đó. Xóa rồi tạo có lớp ghi mới và dùng cấu hình được áp tại lần tạo mới. Volume có thể được gắn lại nếu giữ volume.

</details>

## 3.06 Dockerfile và multi-stage build

### Tách đồ nghề build khỏi đồ nghề chạy

Maven cần JDK để biên dịch dự án. Khi chạy JAR, JRE thường đủ. Một Dockerfile nhiều stage dùng `FROM ... AS builder` để đóng gói và `COPY --from=builder` để lấy artifact sang stage runtime. Cách này giảm kích thước và số công cụ trong image chạy.

```dockerfile
FROM eclipse-temurin:21-jdk-alpine AS builder
# Build bằng Maven Wrapper

FROM eclipse-temurin:21-jre-alpine
WORKDIR /app
COPY --from=builder /app/target/*.jar app.jar
ENTRYPOINT ["java", "-jar", "app.jar"]
```

Đây là phần rút gọn của Dockerfile backend. Exec form của `ENTRYPOINT` khởi chạy Java trực tiếp và thuận lợi cho xử lý tín hiệu. `EXPOSE` mô tả port dự kiến. Publish port ở cấu hình Compose hoặc lúc chạy. `.dockerignore` có thể giới hạn file gửi vào build context. Build chạy `-DskipTests` cần dựa vào một bước test khác nếu quy trình release đòi kiểm tra.

### Trong dự án

**Backend có multi-stage.** Mở `backend/Dockerfile`, tìm hai `FROM` và dòng copy JAR. `frontend/Dockerfile` hiện dùng một stage Node Alpine và chạy Vite dev server, nên dùng nó làm ví dụ single-stage. Phương án production thường build bundle frontend riêng và dùng server tĩnh cho output.

<details>
<summary>Tự kiểm tra · Stage chạy có cần thư mục src, Maven và JDK không?</summary>

Stage chạy cần JAR, JRE và các phần mềm/tài nguyên mà app thực sự dùng lúc chạy. Mã nguồn và tool biên dịch đã thực hiện công việc ở builder.

</details>

## 3.07 Image layer và cache của Docker build

### Thay đổi file nào làm build lại bước nào?

Layer filesystem của image đóng gói thay đổi do các bước như `COPY` và `RUN` tạo ra. Container nhìn các lớp như một filesystem thống nhất và ghi vào một lớp riêng. Build cache tái sử dụng kết quả bước trước khi lệnh, dữ liệu vào và trạng thái nền khớp theo quy tắc của builder. Khi bước sớm mất cache, các bước phụ thuộc sau nó thường phải chạy lại.

Nếu copy toàn bộ backend trước khi tải Maven dependencies, một lần sửa controller có thể làm build tải lại dependencies. Copy `pom.xml` và wrapper trước, chạy bước tải Dependency, sau đó copy `src`. Như vậy thay đổi nghiệp vụ chỉ làm vô hiệu cache từ bước copy mã trở đi. Dependency thay đổi vẫn khiến bước tải chạy lại.

### Trong dự án

**Có trong mã nguồn.** `backend/Dockerfile` chạy `dependency:go-offline` sau bước copy POM và trước bước copy `src`. Lệnh có `|| true` nên bước prefetch có thể thất bại mà vẫn đi tiếp tới Maven build thật. `frontend/Dockerfile` copy `package.json` và lockfile trước `npm install`, rồi mới copy toàn bộ code. Đọc log build lần hai để tìm các bước `CACHED`.

<details>
<summary>Tự kiểm tra · Sửa nội dung Java và sửa pom.xml ảnh hưởng cache khác nhau ra sao?</summary>

Sửa Java thay đổi input của bước copy `src`. Sửa POM làm thay đổi input của bước copy sớm, kéo theo tải dependencies và build lại phía sau.

</details>

## 3.08 Docker Compose, bridge network và volume

### Nối các tiến trình và giữ dữ liệu qua lần khởi động

Compose mô tả nhiều service và tài nguyên đi kèm. Trên bridge network do Docker quản lý, các container cùng network có thể gọi nhau theo DNS name của service hoặc alias. Từ container backend, `localhost` là backend container. Từ host, `localhost:8080` truy cập API khi port đã publish. `host` network chia sẻ namespace mạng của host trong các môi trường hỗ trợ. `overlay` nối workload giữa nhiều Docker host trong ngữ cảnh phù hợp như Swarm.

| Lưu trữ | Đặc điểm | Ví dụ |
| --- | --- | --- |
| Named volume | Docker quản lý và gắn lại qua lần tạo container | Dữ liệu PostgreSQL, MinIO. |
| Bind mount | Gắn một đường dẫn host, phụ thuộc đường dẫn và quyền | File cấu hình Mosquitto. |
| tmpfs | Lưu tạm trong bộ nhớ ở môi trường hỗ trợ | File tạm cần mất khi container dừng. |

### Trong dự án

**Có trong hạ tầng.** `docker-compose.yml` khai báo backend và tham gia network ngoài `iot-shared-network`. `docker-compose.infra.yml` khai báo PostgreSQL, Mosquitto và MinIO, cùng volumes và network. `docker-compose.local.yml` là cấu hình hạ tầng cục bộ khác, gồm PostgreSQL và Mosquitto. Đọc từng file trước khi chọn cách chạy. Backend hỏi `iot-postgres:5432` trên network dùng chung, còn máy host truy cập qua port publish phù hợp.

<details>
<summary>Tự kiểm tra · Backend gọi localhost:5432 từ container riêng thì đang tìm DB ở đâu?</summary>

Nó tìm cổng 5432 trong chính container backend. Với hạ tầng tách container, dùng hostname được khai báo trên network dùng chung và cổng bên trong container DB.

</details>
