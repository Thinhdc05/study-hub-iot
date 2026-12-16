# Java Core và Linux

## 1.01 Class, object, 4 tính chất OOP và SOLID

### Trước khi học OOP

Một **class** mô tả dữ liệu và hành vi của một loại đối tượng. Một **object** là một thể hiện cụ thể được tạo lúc chương trình chạy. Nếu `Lamp` có trường `on` và phương thức `turnOn()` thì `new Lamp()` hai lần tạo ra hai đèn có trạng thái riêng. Một biến kiểu `Lamp` giữ tham chiếu đến đèn. Nếu `b = a`, hai biến cùng trỏ đến một đèn, nên bật qua `b` cũng làm `a` thấy đèn bật. **Constructor** thiết lập trạng thái ban đầu.

### Bốn câu hỏi mà OOP trả lời

**Đóng gói (encapsulation) giúp giữ dữ liệu hợp lệ.** Tưởng tượng tài khoản có `balance`. Nếu ai cũng gọi được `setBalance(-500)` thì `private` chỉ đổi đường truy cập. API `deposit()` và `withdraw()` thể hiện quy tắc nghiệp vụ, chẳng hạn mỗi lần rút phải có số tiền dương và số dư phải đủ.

```java
final class Account {
    private long balance; // Đơn vị nhỏ nhất, ví dụ đồng

    public Account(long initialBalance) {
        if (initialBalance < 0) {
            throw new IllegalArgumentException("Số dư ban đầu phải từ 0");
        }
        balance = initialBalance;
    }

    public void withdraw(long amount) {
        if (amount <= 0 || amount > balance) {
            throw new IllegalArgumentException("Số tiền rút không hợp lệ");
        }
        balance -= amount;
    }

    public long balance() {
        return balance;
    }
}
```

Tài khoản có 100 đồng, rút 30 còn 70. Gọi rút 90 ném lỗi trước phép trừ nên vẫn còn 70. Ví dụ chạy một luồng. Nếu hai luồng cùng rút, thao tác kiểm tra và trừ còn cần được phối hợp.

**Trừu tượng (abstraction) giúp người gọi dùng một khả năng mà chỉ cần biết hợp đồng.** `CurrentUserProvider` trả lời câu hỏi “ID người đang thực hiện yêu cầu là gì?”. Service chỉ cần kết quả đó. Adapter phía sau chịu trách nhiệm tìm principal trong Spring Security. Hợp đồng còn gồm điều kiện thành công và cách báo lỗi. Method công khai của một class thường cũng tạo ra trừu tượng.

**Kế thừa (inheritance) cho phép lớp con chuyên biệt hóa kiểu cha.** `DashboardConfig extends BaseEntity` dùng lại thuộc tính mapping và audit chung. Java hỗ trợ một lớp cha trực tiếp và kế thừa nhiều tầng. Class con làm việc với thành phần `private` của cha qua API mà cha cung cấp. Nếu một hành vi chỉ là thứ entity *sử dụng*, chẳng hạn một bộ định dạng, truyền nó vào như dependency là composition và cho phép thay thế độc lập.

**Đa hình (polymorphism) cho phép cùng một lời gọi chạy hành vi của đối tượng thực.** Với biến kiểu `Shape` giữ một `Rectangle`, `shape.area()` gọi phần cài đặt của `Rectangle`. Trong `List<Shape>`, mỗi phần tử tự chọn bản override theo kiểu thực. Ngược lại, compiler chọn overload `add(int, int)` hay `add(double, double)` dựa trên kiểu đối số lúc biên dịch. Dùng `@Override` để compiler kiểm tra chữ ký khi ghi đè.

> Khi đọc code, hỏi riêng hai câu. “Người gọi cần biết gì?” dẫn đến trừu tượng. “Ai được sửa trạng thái và phải qua quy tắc nào?” dẫn đến đóng gói.

### SOLID qua một luồng tính điện năng

| Nguyên lý | Câu hỏi khi thiết kế | Ví dụ |
| --- | --- | --- |
| S · Single Responsibility | Những thay đổi nào có lý do khác nhau? | Tính thời gian relay bật thuộc `ActionLogRuntimeCalculator`. Điều phối tải dữ liệu và lưu kết quả thuộc `EnergyServiceImpl`. Đổi công thức và đổi cách truy vấn là hai lý do riêng. |
| O · Open/Closed | Chỗ nào ta dự kiến thay thuật toán thường xuyên? | Ví dụ mở rộng, nếu có nhiều cách ước lượng điện năng, định nghĩa `UsageEstimator` rồi thêm implementation theo loại thiết bị. Vòng gọi giữ nguyên khi hợp đồng giữ nguyên. |
| L · Liskov Substitution | Thay implementation có giữ lời hứa mà caller dựa vào? | Nếu `UsageEstimator` hứa trả kết quả không âm cho mọi đầu vào hợp lệ, implementation mới phải giữ lời hứa đó, kể cả dữ liệu rỗng. |
| I · Interface Segregation | Caller thực sự cần những khả năng nào? | Tách việc lấy user hiện tại khỏi việc quản trị user. Service cần ID người gọi chỉ phụ thuộc `CurrentUserProvider`. |
| D · Dependency Inversion | Quy tắc nghiệp vụ phụ thuộc vào hợp đồng nào? | `SystemController` nhận `CurrentUserProvider` và truyền ID đã xác thực vào `SystemService`. Adapter JWT cài đặt hợp đồng, nên test có thể cung cấp một implementation giả. Constructor injection là cách nối chúng. |

SRP xét **lý do thay đổi**, nên một class có nhiều method vẫn có thể đơn nhiệm. OCP có giá trị ở điểm biến động đã nhận diện. Việc tạo interface cần có một hợp đồng có ý nghĩa với caller. LSP kiểm tra cả kết quả, ngoại lệ và điều kiện đầu vào đã hứa.

### Trong dự án

- **Có trong mã nguồn.** Mở `common/base/entity/BaseEntity.java` rồi `modules/system/dashboard/DashboardConfig.java` trong backend. Tìm `@MappedSuperclass` và `extends BaseEntity` để thấy mapping dùng chung.
- Trong `modules/system/system/SystemController.java`, tìm dependency `CurrentUserProvider`. Mở tiếp interface và `JwtCurrentUserProvider` trong `common/security/` để theo đường từ controller đến principal. Service bên dưới chỉ nhận ID người gọi. Đây là ví dụ về hợp đồng, đa hình và DIP.
- Trong `modules/telemetry/energy/support/`, đọc `ActionLogRuntimeCalculator`, `EnergyCommandClassifier` và `EnergyMetricSupport`. Lần từ service sang mỗi helper và thử nói mỗi helper sẽ đổi khi yêu cầu nào đổi.
- Bài [IoC và DI](#study-backend/roadmap/5.02) giải thích cách Spring chọn implementation.

<details>
<summary>Tự kiểm tra · Hai biến cùng trỏ tới một Account, rút qua biến thứ nhất thì biến thứ hai thấy gì?</summary>

Cùng một trạng thái mới. Phép gán sao chép tham chiếu. Để bảo vệ số dư, chặn giá trị sai ngay trong các thao tác nghiệp vụ của object. Khi có nhiều luồng hoặc nhiều instance backend, cần chọn cơ chế đồng bộ ở đúng tầng.

</details>

## 1.02 Interface, abstract class và static

### Chọn công cụ theo mục đích

**Interface** đặc tả khả năng giữa caller và implementation. Một class có thể `implements` nhiều interface. Java hỗ trợ method `default` và `static` từ Java 8, method `private` hỗ trợ dùng chung logic bên trong interface từ Java 9. Field khai báo trong interface là `public static final`. Nếu hai interface không có quan hệ kế thừa cùng cung cấp một default method xung đột, class phải giải quyết bằng override.

**Abstract class** phù hợp khi các lớp con thuộc cùng họ và cần trạng thái, constructor hoặc logic dùng chung. Có thể chứa method thường và abstract method. Class cụ thể chịu trách nhiệm triển khai các abstract method còn thiếu.

**Static** thuộc về class được nạp. Method static dùng trực tiếp trạng thái static và có thể thao tác trên object nếu nhận tham chiếu qua tham số. Static method được chọn theo kiểu khai báo, khi trùng tên ở class con thì gọi là *hiding*. Tách chuyện class loading khỏi class initialization. JVM chạy initializer của class khi class được khởi tạo, thường vào lần sử dụng chủ động đầu tiên, theo lớp và class loader tương ứng.

```java
interface PowerReader {
    int readWatts();
}

abstract class NamedReader implements PowerReader {
    protected final String name;
    protected NamedReader(String name) { this.name = name; }
}

final class Watts {
    static int sum(int first, int second) { return first + second; }
}
```

`final` trên biến tham chiếu cố định việc gán lại. Tính bất biến của object phụ thuộc bản thân object. Ví dụ `static final List<Device>` vẫn có thể là list thay đổi được. Dữ liệu static dùng chung cần thiết kế an toàn đa luồng.

### Trong dự án

**Có trong mã nguồn.** Mở `CurrentUserProvider` để thấy hợp đồng có implementation. Mở `BaseEntity` để thấy abstract class giữ mapping được kế thừa và `DailyEnergyUsageRepository.UsageSummaryProjection` để thấy interface do Spring Data hiện thực theo kết quả truy vấn. Trong `EnergyCommandClassifier`, các tập `Set.of(...)` chứa hằng số và method static phân loại dựa vào input. Theo `isPowerOnCommand` để thấy cùng input có thể kiểm tra độc lập trong test.

<details>
<summary>Tự kiểm tra · Service giữ danh sách thiết bị đang thay đổi trong static final có tự an toàn đa luồng không?</summary>

Cần xét thao tác trên chính list và quan hệ giữa các thao tác. `final` khóa việc gán biến sang list khác. Có thể dùng một danh sách bất biến và công bố snapshot, hoặc phối hợp cập nhật bằng cơ chế phù hợp với quy tắc nghiệp vụ.

</details>

## 1.03 Chọn collection theo thao tác cần làm

### Bắt đầu từ dữ liệu và câu hỏi cần trả lời

List hữu ích khi muốn giữ thứ tự và cho phép trùng. Set trả lời câu hỏi phần tử có tồn tại hay chưa và chỉ giữ một phần tử theo quy tắc bằng nhau. Map gắn khóa với giá trị, ví dụ UUID thiết bị → cấu hình của thiết bị. Thứ tự tùy implementation, như thứ tự thêm của `LinkedHashSet` và thứ tự sắp xếp của `TreeSet`.

| Yêu cầu | Chọn ban đầu | Điều cần tính |
| --- | --- | --- |
| Giữ thứ tự widget và đọc theo vị trí | `ArrayList` | Đọc theo index O(1). Chèn giữa phải dịch các phần tử sau đó. |
| Gom UUID cần tải một lần | `HashSet` | Thêm và kiểm tra tồn tại trung bình O(1) khi phân bố băm tốt. |
| Tra template theo UUID | `HashMap` | Tạo chỉ mục trong RAM O(n), mỗi lần tra trung bình O(1). |
| Xử lý từ hai đầu | `ArrayDeque` | Thao tác hai đầu hiệu quả. Trong đa luồng cần chọn cấu trúc phù hợp. |
| Cập nhật lookup từ nhiều thread | `ConcurrentHashMap` | Phối hợp theo key. Quy tắc liên quan nhiều key cần thiết kế riêng. |

Ví dụ 100 thiết bị và 30 template. Nếu mỗi device quét 30 template để tìm ID, có thể tới 3.000 phép so sánh. Lập map 30 template và tra lần lượt cho 100 device đổi công việc thành khoảng 30 lần thêm và 100 lần tra. Đổi lại cần thêm bộ nhớ để giữ map. Lợi ích này độc lập với số truy vấn DB.

### Trong dự án

**Có trong mã nguồn.** Tìm `loadTemplateMap` và `aggMap` trong `EnergyServiceImpl`, rồi xem câu `get` trong vòng lặp thiết bị. Một nhóm ID được gom lại để tải theo lô, map làm nhiệm vụ ghép dữ liệu sau khi truy vấn. So sánh với `lastCommandTimestamps` trong `DeviceServiceImpl`, vốn là trạng thái dùng chung giữa request. [Cấu trúc bên trong](#study-backend/roadmap/2.01) và [collection đa luồng](#study-backend/roadmap/2.03) đi tiếp hai cơ chế này.

<details>
<summary>Tự kiểm tra · Widget cần đúng thứ tự và UUID tải DB cần bỏ trùng, dùng kiểu nào?</summary>

List cho widget, Set cho UUID. Khi trả dữ liệu theo thứ tự widget, duyệt List gốc và tra map theo UUID. Một truy vấn `IN` tự nó không hứa thứ tự đầu vào.

</details>

## 1.04 Exception, xử lý lỗi và đóng tài nguyên

### Ngoại lệ đi đâu?

Khi một method `throw`, JVM đi ngược call stack để tìm `catch` phù hợp. Các tầng trên có thể quyết định trả lỗi HTTP, retry có giới hạn hoặc dừng nghiệp vụ. Dùng kiểu cụ thể và giữ nguyên nguyên nhân khi bọc lỗi để đọc stack trace được.

`Throwable` có hai nhánh chính là `Exception` và `Error`. Checked exception như `IOException` phải được bắt hoặc khai báo `throws`. `RuntimeException` và `Error` thuộc nhóm unchecked, compiler không bắt khai báo. `Error` có thể bị bắt về mặt ngôn ngữ, nhưng thường báo trạng thái nghiêm trọng, ví dụ cạn heap.

```java
static int firstByte(Path file) throws IOException {
    try (InputStream input = Files.newInputStream(file)) {
        return input.read();
    }
}
```

Khi thoát khối, stream được đóng cả khi `read()` ném lỗi. Nếu đóng cũng lỗi, exception từ thân khối vẫn là lỗi chính và lỗi đóng được giữ dưới dạng suppressed exception. `finally` hữu ích khi phải dọn dẹp thủ công. Tránh dùng `return` trong `finally` vì có thể che lỗi hoặc kết quả trước đó.

### Trong dự án

**Có trong mã nguồn.** Mở `common/exception/AppException.java` → `ErrorCode.java` → `GlobalExceptionHandler.java`. Rà từ một `SYSTEM_NOT_FOUND` trong lookup của hệ thống đến status và body lỗi mà controller advice tạo. `AppException` biểu diễn lỗi nghiệp vụ có mã, còn lỗi validation và lỗi bất ngờ đi qua các handler tương ứng. Lỗi từ Security filter có thể cần `JwtAuthenticationEntryPoint` hoặc `JwtAccessDeniedHandler` vì phát sinh ngoài controller. Trong `MqttSslUtils`, tìm `try (InputStream is = ...)` để xem cách dự án đóng tài nguyên.

Ghi log ở nơi đủ ngữ cảnh để xử lý sự cố. Ví dụ object không tồn tại có thể là kết quả nghiệp vụ bình thường, còn lỗi truy cập DB cần được ghi với stack trace nội bộ và thông báo phù hợp ra ngoài. Với `InterruptedException`, hãy chuyển tiếp lỗi hoặc khôi phục cờ ngắt nếu xử lý tại chỗ.

<details>
<summary>Tự kiểm tra · Controller nhận AppException từ service. Ai quyết định HTTP status?</summary>

Mã lỗi mang thông tin ứng với nghiệp vụ và `GlobalExceptionHandler` chuyển nó thành phản hồi HTTP. Tách phần này giúp service dùng cùng một hợp đồng lỗi khi được gọi từ nhiều controller.

</details>

## 1.05 Biến môi trường, shell script và Alpine

### Từ cấu hình đến tiến trình

Biến môi trường là cặp tên–giá trị dạng chuỗi mà một tiến trình nhận khi khởi động. Trong shell, `DB_HOST=localhost` tạo biến shell. `export DB_HOST` đưa nó vào môi trường của tiến trình con. `DB_HOST=localhost some-command` gán riêng cho lần chạy đó. Spring đọc giá trị để chọn URL DB hay broker theo môi trường.

File `.env` thường được một công cụ nạp. Docker Compose có thể dùng nó để nội suy các biến trong YAML. Thuộc tính `env_file` khai báo các biến sẽ vào container. Khi chạy app trực tiếp, biến phải được shell, IDE hoặc cơ chế cấu hình của app cung cấp.

```sh
#!/bin/sh
set -eu

base_url="${BASE_URL:-http://localhost:8080}"
curl -sS -o /dev/null -w 'HTTP %{http_code}\n' "$base_url/"
```

`set -e` thường dừng khi lệnh đơn thất bại, có ngoại lệ trong điều kiện và pipeline. `set -u` báo khi dùng biến chưa đặt. Quote `"$base_url"` giữ đúng một đối số. Script chỉ in status. `404` ở đường dẫn gốc vẫn có thể chứng tỏ HTTP server phản hồi, nên kiểm tra đúng endpoint nếu cần health check.

### Trong dự án

**Qua hạ tầng và cấu hình ứng dụng.** Đọc `docker-compose.yml`, chú ý `env_file` và `environment`, rồi tìm `DB_HOST` và `JWT_SECRET` trong `backend/src/main/resources/application.yaml`. Trong `backend/Dockerfile`, base image Alpine cung cấp môi trường Linux tối giản. Khi học shell trong Alpine, ưu tiên cú pháp POSIX `sh`, vì Bash và các công cụ GNU đầy đủ cần được cài nếu image yêu cầu.

<details>
<summary>Tự kiểm tra · Vì sao sửa .env mà container đang chạy chưa đổi cấu hình?</summary>

Container nhận snapshot biến môi trường khi được tạo. Cần áp cấu hình mới và tạo lại container phù hợp. App chạy trực tiếp có nguồn biến riêng, ví dụ cấu hình Run của IDE.

</details>

## 1.06 File system và quyền chmod, chown, umask

### Nhìn chuỗi quyền như ba nhóm

`-rwxr-x---` có dấu đầu là loại đối tượng và ba nhóm `user / group / other`. `r = 4`, `w = 2`, `x = 1` nên đây là `750`. Với file, `x` cho phép thực thi theo cơ chế của hệ điều hành. Với thư mục, `r` liệt kê tên, `x` cho phép đi xuyên và `w` kết hợp `x` cho phép tạo/xóa mục trong thư mục. Xóa một file phụ thuộc quyền trên thư mục chứa và các điều kiện bổ sung, như sticky bit.

| Lệnh trên file thực hành | Ý nghĩa |
| --- | --- |
| `ls -l hello.sh` | Xem quyền, chủ sở hữu và nhóm. |
| `chmod 755 hello.sh` | Chủ đọc/ghi/chạy, nhóm và người khác đọc/chạy. |
| `chmod 644 report.txt` | Chủ đọc/ghi, nhóm và người khác chỉ đọc. |
| `chown user:group report.txt` | Đổi chủ và nhóm khi người chạy có quyền. |
| `umask 027` | Bỏ các bit quyền tương ứng ở file/thư mục tạo mới của tiến trình. |

Ứng dụng thường yêu cầu mode tạo file `666` và thư mục `777`. Với umask `027`, file thường là `640` và thư mục `750`. Phép tính là loại bit bằng AND với mặt nạ đảo, vì vậy lấy số ở hệ bát phân trừ trực tiếp dễ sai.

### Trong dự án

**Có ví dụ nhỏ trong build.** `backend/Dockerfile` chạy `chmod +x ./mvnw` để dùng Maven Wrapper trong Linux builder. Các thao tác đổi chủ và umask là kiến thức vận hành bổ sung. Nếu volume mount lỗi `Permission denied`, kiểm tra UID/GID của tiến trình trong container, mode thư mục và mount chỉ đọc trước khi đổi quyền.

<details>
<summary>Tự kiểm tra · File 644 có đọc được nhưng chạy trực tiếp được không?</summary>

Chủ đọc và ghi được, hai nhóm còn lại đọc được. Mode 644 thiếu bit thực thi cho cả ba nhóm. Một interpreter có thể đọc script nếu chạy dưới dạng `sh hello.sh` và có quyền đọc.

</details>

## 1.07 Tiến trình, job của shell và tín hiệu

### Từ chạy lệnh đến kết thúc

Tiến trình có PID, tài nguyên và có thể chứa nhiều thread. Mô hình Unix kinh điển gồm `fork` tạo tiến trình con, `exec` thay chương trình trong tiến trình đó, `wait` cho tiến trình cha thu exit status. **Zombie** là tiến trình con đã kết thúc mà cha chưa thu trạng thái. Zombie không còn chạy CPU như tiến trình sống.

- `ps -ef` chụp danh sách tiến trình. `top` hoặc `htop` cập nhật theo thời gian.
- `some-command &` chạy job nền trong shell. `jobs` hiện job của shell hiện tại, `fg` đưa một job về foreground.
- `nohup some-command > app.log 2>&1 &` thường giúp lệnh tiếp tục khi terminal đóng vì xử lý SIGHUP và chuyển đầu ra. Dùng service manager để có lifecycle, restart và log khi vận hành lâu dài.
- `kill -TERM PID` gửi yêu cầu kết thúc để app có thời gian dọn dẹp. `kill -KILL PID` dừng cưỡng bức và app không có cơ hội xử lý tín hiệu.

### Trong dự án

**Qua Docker.** Đọc `ENTRYPOINT` của `backend/Dockerfile` để xác định tiến trình Java mà container chạy, rồi xem `restart` trong `docker-compose.yml`. Container stop thường gửi tín hiệu dừng trước, sau thời hạn mới cưỡng bức. `docker compose ps` giúp phân biệt container đã thoát với API bên trong đang chạy. Các lệnh `jobs` và `nohup` hữu ích khi thử trên Linux shell. Docker Compose quản lý lifecycle của app trong đồ án.

<details>
<summary>Tự kiểm tra · Vì sao gửi SIGKILL tới PID zombie không giải quyết được?</summary>

Tiến trình đó đã kết thúc. Tiến trình cha phải thu exit status bằng `wait` hoặc cơ chế tương ứng.

</details>

## 1.08 Xử lý văn bản, pipe và chuyển hướng

### Hiểu ba luồng trước khi nhớ lệnh

Một tiến trình thường nhận `stdin` (0), ghi kết quả qua `stdout` (1) và lỗi qua `stderr` (2). Pipe `|` nối stdout của lệnh trước vào stdin của lệnh sau. `>` ghi đè file, `>>` nối cuối, `2>` chuyển stderr riêng. Trong `> all.log 2>&1`, shell đổi stdout trước rồi cho stderr trỏ đến cùng nơi. Đảo thứ tự có thể tạo kết quả khác.

```sh
printf '%s\n' 'INFO start' 'WARN retry' 'WARN retry' 'ERROR timeout' |
  grep -E 'WARN|ERROR' |
  awk '{print $1}' |
  sort |
  uniq -c
```

Kết quả đếm 1 ERROR và 2 WARN. `grep` chọn dòng, `awk` tách cột và tính toán, `sort` gom chuỗi giống nhau cạnh nhau để `uniq -c` đếm. `cut -d ',' -f 2` lấy cột số 2 của dữ liệu đơn giản có dấu phẩy. CSV có dấu nháy/phẩy bên trong cần parser CSV. `sed 's/old/new/g'` thay văn bản qua dòng đầu ra, mặc định đọc nguồn mà giữ file gốc.

### Trong dự án

**Kỹ năng gỡ lỗi bổ sung.** Sau khi backend chạy trên stack cục bộ, `docker compose logs --tail 100 backend` cho đầu vào để thử tìm mức lỗi hoặc tên logger. Định dạng log thật có timestamp và có thể gộp console stream, nên xem mẫu rồi chọn cột thích hợp. `GlobalExceptionHandler` và `EnergyServiceImpl` là hai điểm để đối chiếu nơi một dòng log được phát.

<details>
<summary>Tự kiểm tra · Vì sao uniq có thể đếm một giá trị thành hai nhóm?</summary>

`uniq` gộp các dòng bằng nhau đứng cạnh nhau. Nếu thứ tự đầu vào là A, B, A thì có hai nhóm A. Thêm `sort` trước nếu mục tiêu là đếm theo giá trị.

</details>

## 1.09 Network, tài nguyên máy và system logs

### Chẩn đoán theo câu hỏi

| Triệu chứng | Lệnh | Đọc gì |
| --- | --- | --- |
| API không phản hồi | `ss -ltnp`, hoặc `netstat -ltnp` nếu môi trường có | Port có tiến trình TCP lắng nghe chưa, trên địa chỉ nào. |
| Muốn kiểm tra HTTP | `curl -i http://localhost:8080/` | Phân biệt lỗi kết nối với phản hồi HTTP 401, 404 hoặc 500. |
| Muốn tải file thử | `wget -O sample.bin URL` | `-O` chọn file đích, nên chọn một tên mới trong thư mục thực hành. |
| Máy báo hết đĩa | `df -h`, `du -sh app-logs` | `df` báo dung lượng theo filesystem. `du` cộng mức sử dụng dưới đường dẫn. |
| Máy thiếu RAM/CPU | `free -h`, `top`, `htop` | Xem available, CPU theo tiến trình và dấu hiệu swap. |
| Nghi nghẽn đĩa | `iostat -xz 1` nếu có sysstat | Xem độ trễ I/O và mức bận theo thiết bị. |

Trên host có systemd, `journalctl -u ten-service -n 100` đọc journal theo unit. Syslog là cơ chế chuyển tiếp/định tuyến log, còn `/var/log` là nơi nhiều hệ thống lưu log file. Tùy distro, daemon và cách cấu hình mà dữ liệu nằm ở một hoặc nhiều nơi. Container thường xem từ `docker logs` hoặc Compose. Truy cập host và container có thể thấy các namespace mạng khác nhau.

### Trong dự án

**Kỹ năng vận hành bổ sung.** Đối chiếu port publish của backend và tên `iot-postgres` trong Compose. Nếu gọi HTTP nhận `401`, kết nối đến HTTP server đã tới. Nếu backend log lỗi DB, xem kết nối backend → DB trên mạng container và kiểm tra DSN. Trình tự đó giúp khoanh đúng mắt xích.

<details>
<summary>Tự kiểm tra · Port mở nhưng curl trả 500, nên kiểm tra port hay log nghiệp vụ trước?</summary>

Server đã trả một phản hồi HTTP. Bắt đầu từ log có cùng thời điểm/request ID và dependency như DB hoặc MinIO.

</details>
