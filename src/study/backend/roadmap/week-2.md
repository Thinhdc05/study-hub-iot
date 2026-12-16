# Collections, Design Patterns và Testing

## 2.01 Bên trong HashMap, HashSet và ArrayList

### Từ khóa đến vị trí lưu dữ liệu

Hãy hình dung `HashMap` như một mảng ngăn. Tra một khóa trải qua ba bước. Lấy `hashCode()`, trộn một số bit để tính bucket theo kích thước bảng, rồi tìm key phù hợp trong bucket bằng so sánh khóa. **Collision** xảy ra khi nhiều key rơi vào cùng bucket. Collisions hợp lệ. Hai khóa khác nhau có thể cùng hash nhưng vẫn giữ hai giá trị riêng.

Kích thước thường là lũy thừa của 2 trong OpenJDK. Khi số entry vượt ngưỡng từ capacity × load factor, bảng mở rộng và phân phối lại entry. Load factor mặc định là 0,75. Tra cứu và chèn thường gần O(1) khi hash phân bố tốt, còn resize có chi phí. JDK hiện đại có thể chuyển bucket đủ đông thành cây đỏ-đen khi kích thước bảng cũng đủ lớn. Các ngưỡng quen thuộc của OpenJDK là 8 và 64. Chúng là chi tiết triển khai. API hứa hành vi tra theo key, hiệu năng thực còn tùy hash, khóa và phân bố dữ liệu. [Java 21 HashMap](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/HashMap.html)

`HashSet` thường dùng `HashMap` bên trong, mỗi phần tử là một key kèm giá trị đánh dấu. `ArrayList` lưu các tham chiếu trong mảng đổi kích thước. `get(i)` đọc ô trực tiếp. `add(x)` cuối list là O(1) *amortized*, nghĩa là tính bình quân trên nhiều lần thêm, vì thỉnh thoảng phải cấp mảng lớn và chép dữ liệu. Chèn ở giữa dịch các ô sau vị trí chèn. `LinkedList` có thể sửa liên kết nhanh khi đã đứng tại node. Tìm node theo index vẫn mất thời gian duyệt.

### Trong dự án

**Có trong mã nguồn.** Đọc `loadTemplateMap` của `EnergyServiceImpl` hoặc `controllerOnlineMap` trong `DashboardConfigServiceImpl`. Collector `toMap` cần quyết định khi khóa trùng. Merge function `(existing, replacement) -> existing` giữ giá trị trước đó. Khi hai nguồn cần ưu tiên mới nhất, hãy chọn theo timestamp có kiểm chứng. Việc giữ giá trị “trước” chỉ có ý nghĩa theo thứ tự đầu vào.

<details>
<summary>Tự kiểm tra · Một ArrayList có 1.000 mục. Chèn ở vị trí 0 và đọc ở vị trí 0 khác nhau thế nào?</summary>

Chèn cần dịch khoảng 1.000 tham chiếu, còn đọc lấy trực tiếp ô số 0. Nêu rõ thao tác đang phân tích khi nói Big O.

</details>

## 2.02 Hợp đồng equals và hashCode

### Vì sao cùng ID có thể tìm được dữ liệu?

`==` trên hai tham chiếu hỏi chúng có trỏ cùng object không. `equals()` hỏi chúng có được xem là cùng giá trị theo định nghĩa của class không. `equals` phải phản xạ, đối xứng, bắc cầu, nhất quán khi dữ liệu so sánh ổn định và trả false khi so với null. Nếu hai object `equals` nhau, hash phải giống nhau. Cùng hash vẫn có thể mang giá trị khác nhau.

```java
record DeviceKey(UUID systemId, UUID deviceId) {}

var first = new DeviceKey(systemId, deviceId);
var sameValue = new DeviceKey(systemId, deviceId);
var labels = Map.of(first, "Đèn hành lang");

labels.get(sameValue); // "Đèn hành lang"
```

Record sinh `equals` và `hashCode` theo thành phần. Nếu dùng một key mutable rồi sửa field dùng để băm, key vẫn nằm ở bucket cũ còn lần `get` đi tìm theo hash mới. Khi dùng entity, ID do DB sinh có thể xuất hiện sau insert. Hibernate proxy còn làm kiểm tra class và identity cần thận trọng. Dùng UUID hoặc khóa nghiệp vụ ổn định khi chỉ cần làm key tra cứu.

### Trong dự án

**Áp dụng qua các kiểu giá trị Java.** Tìm `Map<UUID, …>`, `Set<UUID>` và `LocalDate` trong `EnergyServiceImpl`. Map ghép hai danh sách đọc riêng vì UUID cùng giá trị có equality giống nhau. Khi ôn entity, mở `BaseEntity` và quan sát cách cấp ID trước khi quyết định dùng chính entity làm key.

<details>
<summary>Tự kiểm tra · Hai key có hashCode bằng nhau, HashMap có coi là một key không?</summary>

Map tiếp tục kiểm tra equality. Nếu khác nhau, hai entry cùng nằm ở bucket hoặc cấu trúc tương ứng và vẫn tra được độc lập.

</details>

## 2.03 ConcurrentHashMap và BlockingQueue

### An toàn theo thao tác và theo quy tắc

`ConcurrentHashMap` hỗ trợ lookup và cập nhật đồng thời, không nhận null key/value. `putIfAbsent`, `compute` và `merge` cung cấp thao tác nguyên tử cho một key. Chuỗi `if (!map.containsKey(k)) map.put(k, v)` vẫn có khe giữa hai lời gọi. Dữ liệu mutable đặt trong value cần cơ chế đồng bộ riêng.

Trong OpenJDK, cập nhật có thể dùng CAS để ghi slot trống và phối hợp trên bucket trong các trường hợp khác. Đọc thường đi tiếp trong lúc có cập nhật. `Collections.synchronizedMap` dùng một khóa chung, và khi duyệt hoặc ghép nhiều bước phải giữ cùng khóa theo hợp đồng của wrapper. Hiệu năng của mỗi cách phụ thuộc mức cạnh tranh thực. [Java 21 ConcurrentHashMap](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/concurrent/ConcurrentHashMap.html)

`BlockingQueue` phù hợp khi một luồng sinh việc và một luồng xử lý. Queue có giới hạn chứa tối đa N việc. `put` có thể chờ chỗ trống, `take` chờ phần tử, `offer` có thể trả false ngay hoặc chờ có timeout. Ví dụ callback MQTT nhận nhiều bản tin hơn số consumer có thể ghi DB. Queue hữu hạn buộc hệ thống chọn chờ, chuyển việc đi nơi khác hoặc báo quá tải. Dùng `put` ngay trong callback có thể chặn luồng callback.

### Trong dự án

**Có ConcurrentHashMap, BlockingQueue là bài mở rộng.** Trong `DeviceServiceImpl`, tìm `lastCommandTimestamps.compute`. Hai request lệnh cạnh tranh cùng device ID phải đi qua cùng phép kiểm tra/cập nhật theo key. Trong `PahoMqttSubscriber`, `AtomicBoolean isRunning` dùng để điều phối lifecycle. Bản đồ và cờ nguyên tử giải hai bài toán khác nhau.

<details>
<summary>Tự kiểm tra · Đặt ArrayList vào ConcurrentHashMap thì nhiều luồng cùng gọi list.add được bảo vệ không?</summary>

Map bảo vệ thao tác trên mapping. Muốn bảo vệ nội dung list phải chọn value bất biến, một cấu trúc concurrent phù hợp hoặc khóa mọi cập nhật theo cùng quy tắc.

</details>

## 2.04 Singleton Pattern và phạm vi Spring bean

### Một instance trong phạm vi nào?

Singleton Pattern kiểm soát việc tạo một instance và cung cấp điểm truy cập dùng chung. Spring có phạm vi bean mặc định gọi là `singleton`. Với một bean definition, mỗi ApplicationContext giữ một instance. Hai app instance hoặc hai context có thể tạo hai object riêng. Một lớp cũng có thể được đăng ký làm hai bean khác nhau.

Service singleton thường giữ dependency và khai báo biến xử lý từng request trong method. Vì nhiều request dùng chung instance, field mutable có nguy cơ bị ghi đè. Ví dụ đặt `currentDeviceId` vào field khiến request A và B có thể thay nhau sửa dữ liệu. Lưu device ID trong biến cục bộ làm nó thuộc lần gọi riêng. Điều này vẫn cần xem object mà biến cục bộ trỏ tới có dùng chung hay không.

### Trong dự án

**Có dưới dạng Spring bean scope.** Mở `DashboardConfigServiceImpl` và `EnergyServiceImpl`. Quan sát các field repository được inject và các map tính toán tạo trong method. So sánh với `DeviceServiceImpl.lastCommandTimestamps`, một bộ nhớ theo tiến trình có chủ đích và dùng concurrent map. Hai replica có hai map riêng.

<details>
<summary>Tự kiểm tra · Sau khi chạy hai container backend, hai container có dùng chung bean singleton không?</summary>

Mỗi process có Spring container riêng. Nếu trạng thái phải dùng chung giữa hai instance, đặt nó trong một hệ thống lưu trữ chia sẻ hoặc phân luồng để đúng instance sở hữu.

</details>

## 2.05 Strategy và Factory

### Tách chọn hành vi khỏi chọn cách tạo object

**Strategy** gom các thuật toán cùng mục đích vào một hợp đồng để thay đổi thuật toán. Ví dụ `PricingPolicy` tính chi phí điện. Một policy dùng một giá cố định và policy khác chia bậc. Caller gọi `calculate(kwh)` trên policy đã được chọn. **Factory** chịu trách nhiệm trả ra kiểu object phù hợp. Ví dụ `PolicyFactory.forPlan(plan)` tạo/chọn policy từ loại gói. Caller chỉ biết kiểu hợp đồng.

Nếu quy tắc chỉ có vài nhánh ổn định, switch nhỏ và rõ ràng thường đủ. Tạo Strategy riêng khi các nhánh có logic, dependency hoặc vòng đời thay đổi độc lập. “Simple factory” mô tả một điểm tập trung tạo object. Factory Method và Abstract Factory là các mẫu thiết kế với cấu trúc cụ thể hơn.

### Trong dự án

**Có các ví dụ chọn hành vi và tập trung khởi tạo.** `EnergyCommandClassifier` là helper phân loại payload theo quy tắc thuần, hữu ích làm điểm so sánh với Strategy. `DashboardWidgetRenderer.tsx` chọn renderer theo loại widget ở frontend. `firmware/src/drivers/driver_registry.cpp` tập trung khởi tạo driver theo kiểu trong `register_device` và gọi qua `BaseDriver`. Lần từ `ConfigManager` → registry → driver để thấy đầu vào cấu hình tạo ra hành vi phần cứng tương ứng.

<details>
<summary>Tự kiểm tra · Factory trả về RelayDriver. Khi gọi execute qua BaseDriver, phần nào thể hiện đa hình?</summary>

Factory chọn lúc tạo. Đa hình xuất hiện lúc caller giữ tham chiếu kiểu `BaseDriver` và gọi hành vi được cài đặt bởi `RelayDriver`.

</details>

## 2.06 Observer, Spring Events và MQTT Pub/Sub

### Publisher và subscriber trao đổi qua sự kiện

Observer tách nơi biết sự kiện xảy ra khỏi các nơi muốn xử lý. Trong process Spring, publisher phát object event và listener nhận. Listener thường chạy đồng bộ nếu dùng cơ chế mặc định, còn `@Async` hoặc executor riêng đổi cách thực thi. `@TransactionalEventListener(AFTER_COMMIT)` gắn xử lý với kết quả commit. Với `fallbackExecution = true`, handler vẫn có thể chạy khi sự kiện phát ngoài transaction.

MQTT Pub/Sub đưa broker vào giữa các process. Backend publish theo topic, broker chuyển đến subscriber có đăng ký tương ứng. QoS quy định mức đảm bảo giao nhận trên đường đi MQTT. QoS 1 có thể nhận lặp. Để biết thiết bị thật sự thực thi, nghiệp vụ cần theo dõi phản hồi trạng thái hoặc ACK tương ứng. Việc publish sau commit vẫn có khoảng trống nếu process chết trước khi gửi. Một transactional outbox có thể ghi công việc cần gửi cùng transaction và dùng worker gửi lại với xử lý trùng.

### Trong dự án

**Có trong mã nguồn.** Theo thay đổi cấu hình qua `DeviceServiceImpl.publishEvent` → `ControllerConfigChangedEvent` → `ControllerConfigEventListener` → `MqttPublisher` → broker. `DeviceCommandDispatchedEvent` là một sự kiện khác. Đọc nơi phát và listener của từng sự kiện để biết phần nào gửi lệnh, phần nào ghi nhận lệnh đã phát. [Spring Events và MQTT trong cẩm nang](#study-backend/integration)

<details>
<summary>Tự kiểm tra · DB rollback, listener AFTER_COMMIT của transaction đó có chạy không?</summary>

Listener gắn với lần commit thành công sẽ không nhận pha đó nếu transaction rollback. `fallbackExecution` dành cho trường hợp ban đầu không có transaction, nên cần xem cả điểm phát.

</details>

## 2.07 Builder, Facade, Repository và Mapper

### Mỗi mẫu giải quyết một đoạn của luồng

| Mẫu | Câu hỏi | Ví dụ |
| --- | --- | --- |
| Builder | Làm sao tạo object nhiều field với lời gọi dễ đọc? | `builder().deviceId(id).recordDate(date).build()` đặt tên cho từng phần của dữ liệu. |
| Facade | Làm sao cho caller gọi một đầu mối thay vì biết mọi bước? | Service dashboard điều phối tải config, thiết bị và thông tin bổ sung. |
| Repository | Ai chịu trách nhiệm tìm và lưu dữ liệu? | Service gọi một truy vấn qua interface repository. Spring Data tạo implementation thích hợp. |
| Mapper | Ai chuyển dạng mà API cần? | Từ entity sang response DTO, chỉ đưa các trường đúng hợp đồng API. |

Builder giúp đọc rõ và tập trung khởi tạo. Validation vẫn cần khai báo hoặc kiểm tra khi build/nhận input. Facade gom điều phối nhưng vẫn có thể giao truy vấn, mapping và tính toán cho từng thành phần. Mapper nên giữ chuyển đổi dự đoán được. Nếu mapping gọi DB cho từng dòng, chi phí có thể bị ẩn và tạo N+1.

### Trong dự án

**Có trong mã nguồn.** Mở `DashboardConfigServiceImpl`, `DashboardConfigMapper` và `DashboardConfigRepository`. Chọn một method của service, theo dữ liệu gốc từ repository qua mapper đến response. Mở `BaseEntity` và `DashboardConfig` để quan sát `@SuperBuilder` khi lớp con cần dựng cả field được kế thừa.

<details>
<summary>Tự kiểm tra · Vì sao API trả DTO khi đã có entity cùng nhiều trường?</summary>

DTO xác định dữ liệu công khai và hình dạng phản hồi của use case. Entity biểu diễn trạng thái lưu trữ. Hai hợp đồng có thể đổi ở nhịp khác nhau.

</details>

## 2.08 Unit test với JUnit 5

### Một test tốt xác nhận hành vi quan sát được

JUnit 5 chạy các method `@Test` và cung cấp assertions. Bắt đầu bằng **Arrange** tạo dữ liệu, **Act** gọi hành vi, **Assert** so kết quả. Tên test nên mô tả tình huống và kết quả. Với phép tính thuần, giữ thời gian cố định và kiểm tra đầu ra, chẳng hạn một máy 100 W chạy 90 phút cho 0,15 kWh.

```java
@Test
void ninetyMinutesAtOneHundredWattsUsesPointFifteenKwh() {
    BigDecimal watts = new BigDecimal("100");
    BigDecimal hours = new BigDecimal("1.5");
    BigDecimal result = watts.multiply(hours).movePointLeft(3);

    assertEquals(0, result.compareTo(new BigDecimal("0.15")));
}
```

Ví dụ minh họa assertion về giá trị số học. Khi viết test thật, thay phép tính trong thân test bằng lời gọi production. `assertThrows` kiểm tra loại exception và trả exception để kiểm tra mã nghiệp vụ. `@ParameterizedTest` giúp chạy cùng quy tắc với nhiều bộ input. Ưu tiên biên như dữ liệu rỗng, đúng ngưỡng, qua ngày và lỗi dependency.

### Trong dự án

**Có trong mã nguồn.** Đọc `EnergyServiceImplTest`, `SystemServiceImplTest` và các test B11 ở `backend/src/test/java/com/iot/platform/modules/telemetry/energy/b11/`. Chọn một test rồi gạch ba đoạn chuẩn bị → gọi → xác nhận. Khi bài kiểm tra yêu cầu timezone, xác định timezone đang tham gia vào tính ngày.

<details>
<summary>Tự kiểm tra · Một test chỉ gọi hàm và không assert gì có chứng minh công thức đúng không?</summary>

Test đó có thể xác nhận hàm chạy mà không ném lỗi. Muốn xác nhận công thức, cần đối chiếu một kết quả mong đợi tính được từ đầu vào cố định.

</details>

## 2.09 Mockito và WebMvcTest

### Đặt ranh giới cho test

Mockito tạo dependency giả. `when(...).thenReturn(...)` định trước phản hồi của dependency. `verify(...)` kiểm tra lời gọi có ý nghĩa, ví dụ input sai phải tránh ghi DB. `@ExtendWith(MockitoExtension.class)` kích hoạt hỗ trợ Mockito. `@Mock` tạo mock, `@InjectMocks` dựng đối tượng cần test với các mock phù hợp. Điều kiện cụ thể nên được mô tả bằng stub ngắn và dữ liệu có tên rõ ràng.

`@WebMvcTest` nạp lát cắt MVC. `MockMvc` mô phỏng HTTP request đi qua routing, chuyển đổi JSON, validation và cấu hình filter được nạp. Controller test có thể mock service để kiểm tra status, field JSON và việc đầu vào không hợp lệ bị chặn. Khi bật security, cấu hình test cần thể hiện rõ principal, role hoặc bean filter nào được thay thế.

### Trong dự án

**Có trong mã nguồn.** Xem `DashboardConfigServiceTest` để học stub repository và `DashboardConfigControllerTest` hoặc `DeviceControllerTest` để học MockMvc. Theo một lỗi `400` từ JSON đầu vào qua validation, rồi kiểm tra service có được gọi trong trường hợp đó hay không. Dùng test service để chứng minh quy tắc nghiệp vụ, dùng slice để chứng minh hợp đồng HTTP trong cấu hình đang test.

<details>
<summary>Tự kiểm tra · MockMvc với service mock có chứng minh migration và PostgreSQL chạy đúng không?</summary>

Nó xác nhận phần web trong lát cắt được nạp. Cần một test mở tới PostgreSQL thật để xác nhận Flyway, truy vấn và constraint theo đúng hệ quản trị.

</details>

## 2.10 Integration test, Testcontainers và coverage

### Kiểm tra khoảng trống giữa các tầng

Unit test nhanh và định vị lỗi tốt. Integration test ghép nhiều thành phần có thật, chẳng hạn JPA + Flyway + PostgreSQL. Một bài test phù hợp cho đồ án là khởi động PostgreSQL tạm, chạy migration, ghi cùng device ID/ngày qua upsert rồi đọc và xác nhận vẫn có một bản ghi. Testcontainers quản lý container dùng riêng cho test, cần một Docker runtime khả dụng. Với `@DataJpaTest` và PostgreSQL thật, cấu hình rõ datasource để test sử dụng đúng DB.

Coverage cho biết phần code đã được thực thi. Line coverage đếm dòng được chạy. Branch coverage xem các nhánh điều kiện. Một test có thể chạy mọi dòng mà bỏ sót hành vi sai nếu assertion yếu. Đọc coverage cùng tình huống lỗi, ranh giới nghiệp vụ và độ ổn định của test.

### Trong dự án

**Có kiểm thử và JaCoCo. Testcontainers là hướng mở rộng.** `backend/pom.xml` cấu hình báo cáo JaCoCo ở phase `test` và kiểm tra line coverage ở `verify`, với ngưỡng được khai báo là 0,60. Đọc rule và exclusions trong POM để biết chính xác phạm vi áp dụng. `SecurityConfigIntegrationTest` là ví dụ phối hợp nhiều thành phần web/security. Tra cấu hình test trước khi kết luận nó dùng DB thật.

<details>
<summary>Tự kiểm tra · Vì sao test bằng H2 có thể bỏ sót lỗi của JSONB hoặc ON CONFLICT?</summary>

Cú pháp và ngữ nghĩa đặc thù thuộc PostgreSQL. Test chạy đúng PostgreSQL mới kiểm chứng được migration, ràng buộc và hành vi của truy vấn đó.

</details>
