# Hệ thống & phòng · B04 / F03

**B04** là API CRUD và quy tắc quản lý System, Space. **F03** là trang `/systems` để chọn nhà, quản lý phòng và nhận phản hồi khi thao tác bị chặn.

Đọc Backend từ dữ liệu đến HTTP. Sau đó đọc Frontend từ types đến trang điều phối. Cuối tab Frontend có ba luồng để ghép các tầng lại và tập demo. Các ví dụ SQL, request và lỗi dưới đây dùng để ôn theo mã nguồn.

## Backend 1 · Một phòng thuộc về nhà nào?

Bắt đầu ở PostgreSQL để biết **dữ liệu được lưu ở đâu và ai giữ cho nó hợp lệ**. Sau đó mở Java để nhìn cách Hibernate ánh xạ từng cột. Ta sẽ giữ hai câu hỏi xuyên suốt bài này. Một là **vì sao Java chỉ giữ UUID mà PostgreSQL vẫn biết phòng thuộc nhà nào**. Hai là **vì sao phòng biến mất trên giao diện dù bản ghi vẫn còn**.

### Đọc quan hệ giữa các bảng trước

Mở `backend/src/main/resources/db/migration/V2__Init_IoT_Core.sql`. Nhìn vào hai khóa ngoại:

```text
users.id    ← systems.owner_id
systems.id  ← spaces.system_id
```

Một user có thể sở hữu nhiều System, ví dụ “Nhà Hà Nội” và “Nhà Đà Nẵng”. Mỗi dòng `systems` lưu người sở hữu ở cột `owner_id`. Một System có thể có nhiều Space. “Phòng khách” và “Phòng ngủ” có thể cùng mang `system_id` của “Nhà Hà Nội”. Mỗi dòng `spaces` bắt buộc tham chiếu một System.

```sql
CREATE TABLE spaces (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    system_id UUID NOT NULL,
    name VARCHAR(255) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_space_system
        FOREIGN KEY (system_id) REFERENCES systems (id) ON DELETE CASCADE
);
```

| Phần SQL | Đọc thành lời |
|---|---|
| `system_id UUID NOT NULL` | Tạo cột `spaces.system_id` kiểu UUID và yêu cầu có giá trị. |
| `CONSTRAINT fk_space_system` | Đặt tên cho ràng buộc. Tên này có thể xuất hiện trong thông báo lỗi và dùng khi migration cần thay đổi ràng buộc. |
| `FOREIGN KEY (system_id) REFERENCES systems (id)` | Gắn quy tắc vào **chính cột đã khai báo ở trên**. Giá trị trong `spaces.system_id` phải xuất hiện ở `systems.id`. |
| `ON DELETE CASCADE` | Khi một dòng System bị **xóa vật lý**, PostgreSQL xóa các dòng Space đang trỏ đến System đó. |

Vậy **cột chứa dữ liệu** là `spaces.system_id`. **Cột đích** là `systems.id`. `fk_space_system` là **tên của quy tắc** áp lên cột. Một cách tự kiểm là tưởng tượng bỏ dòng `FOREIGN KEY` và giữ `NOT NULL`. DB vẫn từ chối `NULL`, nhưng có thể nhận một UUID hợp lệ về kiểu mà chẳng có nhà nào mang UUID đó.

### Nếu UI đã bắt chọn nhà, tại sao vẫn cần kiểm tra ở Backend?

Bình thường người dùng chọn nhà rồi mới mở form tạo phòng. Tuy vậy, nhà có thể vừa bị xóa từ một tab khác trong lúc form vẫn mở. Một request gửi trực tiếp tới API cũng có thể mang ID không tồn tại.

1. **Service kiểm tra trước.** `SpaceServiceImpl.create()` gọi `findSystemById(systemId)`. Nếu nhà đã mất, API trả `404 SYSTEM_NOT_FOUND` trước khi lưu.
2. **PostgreSQL kiểm tra khi ghi.** Nếu một lệnh `INSERT` tới DB với `system_id` không có dòng tương ứng trong `systems`, `fk_space_system` chặn thao tác.

Hai bước bảo vệ khác nhau. Service cho người gọi một phản hồi nghiệp vụ rõ ràng. Khóa ngoại giữ dữ liệu toàn vẹn tại nơi lưu.

### Mở ba class Java, đọc từ lớp cha xuống lớp con

Các file dưới đây nằm trong `backend/src/main/java/com/iot/platform/`.

| File | Nhìn vào đâu? |
|---|---|
| `common/base/entity/BaseEntity.java` | `@MappedSuperclass` cho Entity con kế thừa ánh xạ `id`, `createdAt`, `updatedAt`. Các cột nằm trực tiếp trong từng bảng như `systems`, `spaces`. `@Id` chỉ khóa chính, `@GeneratedValue(strategy = GenerationType.UUID)` cấu hình Hibernate sinh UUID khi lưu Entity mới. `@CreationTimestamp` và `@UpdateTimestamp` quản lý dấu thời gian. |
| `modules/system/system/System.java` | `@Entity` và `@Table(name = "systems")` ánh xạ class vào bảng. Các trường riêng là `ownerId`, `name`, `description`, `electricityPricePerKwh` và `rescuePin`. Giá điện dùng `BigDecimal` để biểu diễn giá trị thập phân chính xác và có mặc định `2500`. `rescuePin` (6 chữ số, cấp System, thêm ở migration `V20261207154600__add_rescue_pin_to_systems.sql`) dùng mở khóa cổng điều khiển LAN ngoại tuyến. |
| `modules/system/space/Space.java` | Ánh xạ vào `spaces`. Các trường riêng là `systemId`, `name`, `deletedAt`. |

Dừng ở hai dòng này trong `Space.java`:

```java
@Column(name = "system_id", nullable = false)
private UUID systemId;
```

Java biểu diễn nhà cha bằng UUID `systemId`. Hibernate ánh xạ thuộc tính đó vào cột `system_id`. PostgreSQL đọc ràng buộc trong migration để kiểm tra nhà cha có thật. Khi Service cần thông tin của nhà, chẳng hạn `ownerId` để kiểm tra quyền, nó tra System theo UUID một cách tường minh. Mốc này sẽ xuất hiện lại trong bài Repository và Service.

### Kiến thức mới · Builder sinh ra lúc nào?

Cả `@Builder` và `@SuperBuilder` đến từ **Lombok**. Chúng sinh mã Java lúc biên dịch để bạn có thể gọi `builder()`, các phương thức đặt giá trị như `.name(...)` và `build()` ngay cả khi class nguồn không viết chúng bằng tay.

Ví dụ `CreateSpaceRequest` chỉ cần tên:

```java
CreateSpaceRequest request = CreateSpaceRequest.builder()
    .name("Phòng khách")
    .build();
```

- **Lúc biên dịch**, Lombok sinh lớp builder phụ và các phương thức cần thiết.
- **Lúc chạy**, `builder()` tạo object builder. `.name(...)` điền dữ liệu vào đó. `.build()` tạo object Java từ giá trị đã điền.

`@SuperBuilder` thêm khả năng dùng **trường kế thừa**. `Space extends BaseEntity`, nên dự án đặt `@SuperBuilder` trên cả hai lớp để builder của Space nhận được trường của cha:

```java
Space space = Space.builder()
    .id(spaceId)         // thuộc BaseEntity, có thể tự gán khi dựng dữ liệu test
    .systemId(systemId)  // thuộc Space
    .name("Phòng khách")
    .build();
```

`@Builder` đặt trên class sinh builder theo các trường class đó khai báo. `@SuperBuilder` nối builder của cha và con, nên ví dụ trên có thêm `.id(...)`. `.build()` tạo object trong bộ nhớ. Ghi DB là bước gọi Repository sau đó.

Code dự án import `lombok.Builder` và `lombok.experimental.SuperBuilder`. Đây là hai package của cùng thư viện. `SuperBuilder` từng được giới thiệu dưới package `experimental` và được đưa vào package chính từ Lombok `1.18.48`. [Tài liệu @Builder](https://projectlombok.org/features/Builder) · [Tài liệu @SuperBuilder](https://projectlombok.org/features/SuperBuilder)

### Kiến thức mới · Xóa mềm dùng deleted_at vào hai việc

| Giá trị `deleted_at` | Ý nghĩa |
|---|---|
| `NULL` | Phòng chưa bị xóa. |
| Có thời điểm, ví dụ `2026-12-03 09:30:00` | Phòng đã bị xóa mềm vào thời điểm đó. |

`deleted_at` vừa cho biết **đã xóa hay chưa**, vừa lưu **xóa lúc nào**. Dùng thêm cột `status` cũng hợp lý khi phòng có các trạng thái nghiệp vụ như đang sử dụng hoặc bảo trì. Với riêng câu hỏi đã xóa hay chưa, một cột thời điểm đã đủ.

```java
@SQLDelete(sql = "UPDATE spaces SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?")
@SQLRestriction("deleted_at IS NULL")
```

1. **Lúc xóa**, `@SQLDelete` bảo Hibernate chạy `UPDATE` để điền thời điểm vào `deleted_at`. Dòng phòng vẫn nằm trong bảng.
2. **Lúc đọc**, `@SQLRestriction` làm truy vấn ORM thông thường chỉ thấy dòng có `deleted_at IS NULL`. Vì vậy danh sách phòng không còn hiển thị dòng vừa xóa.
3. **Ở khóa ngoại**, một lệnh `UPDATE` giữ nguyên dòng Space nên hành vi `ON DELETE` chưa chạy. Khi xóa vật lý System, PostgreSQL cascade xóa các Space con, kể cả Space từng được đánh dấu xóa mềm.

Migration `V20261130093000__add_deleted_at_to_spaces.sql` thêm cột và chỉ mục cho các phòng còn hiệu lực. Mục đích được ghi ngay trong migration là giữ lịch sử của thiết bị đã xóa mềm khi dọn phòng.

### Câu 1. Giữ NOT NULL nhưng bỏ FOREIGN KEY thì DB chặn được gì?

DB chặn `system_id = NULL`. Muốn DB từ chối một UUID không có nhà tương ứng thì cần khóa ngoại. Khi đi qua API B04, Service cũng có bước tìm nhà trước khi gửi lệnh lưu.

## Backend 2 · Tìm, lọc và đếm dữ liệu

Ở tầng Entity, ta đã thấy `Space.systemId` ánh xạ vào `spaces.system_id`. Repository dùng thuộc tính đó để hỏi **“lấy phòng của nhà này”**, **“nhà này đã có phòng trùng tên chưa?”** và **“mỗi nhà có bao nhiêu phòng?”**.

### Kiến thức mới · Vì sao chỉ viết interface mà gọi được?

Mở `modules/system/space/SpaceRepository.java`:

```java
public interface SpaceRepository extends JpaRepository<Space, UUID>
```

`Space` là Entity cần thao tác. `UUID` là kiểu khóa chính `id` kế thừa từ `BaseEntity`. Spring Data JPA tạo một object triển khai interface lúc ứng dụng khởi động, cung cấp các thao tác có sẵn như `save`, `findById`, `delete` và các truy vấn khai báo trong interface.

**Spring bean** là object Java do Spring quản lý trong Spring container. Ở đây, `SpaceRepository` là **kiểu interface**. Repository bean là **object cụ thể** đang thực hiện các hàm đó. Mở `SpaceServiceImpl` sẽ thấy ba dòng nối hai phần:

- `@Service` để Spring quản lý Service như một bean.
- `private final SpaceRepository spaceRepository` khai báo dependency.
- `@RequiredArgsConstructor` để Lombok sinh constructor lúc biên dịch. Khi chạy, Spring gọi constructor và đưa **repository bean** vào. Đó là **constructor injection**.

Khi Service gọi `spaceRepository.findBySystemId(...)`, nó gọi object do Spring truyền vào. Có hai mốc dễ nhớ. **Lombok sinh mã builder hoặc constructor lúc biên dịch. Spring quản lý object và nối dependency lúc ứng dụng chạy.** [Spring Bean](https://docs.spring.io/spring-framework/reference/core/beans/definition.html) · [Constructor injection](https://docs.spring.io/spring-framework/reference/core/beans/dependencies/factory-collaborators.html)

### Đọc tên hàm như đọc điều kiện truy vấn

```java
Page<Space> findBySystemIdAndNameContainingIgnoreCase(
        UUID systemId, String name, Pageable pageable);
```

| Đoạn tên hàm | Điều kiện |
|---|---|
| `findBySystemId` | Lấy phòng có `systemId` bằng ID trong tham số. |
| `AndNameContaining` | Tên phòng phải chứa chuỗi tìm kiếm. |
| `IgnoreCase` | Bỏ qua khác biệt hoa/thường khi so tên. |

Truyền ID Nhà A và từ khóa `"khách"` thì `"Phòng Khách"` tại Nhà A khớp. Phòng cùng tên ở Nhà B bị loại bởi điều kiện `systemId`. Bên `SystemRepository`, mẫu tương ứng là `findByOwnerIdAndNameContainingIgnoreCase`, dùng `ownerId` làm phạm vi tìm.

| Kiểu hoặc hàm | Ý nghĩa và luồng sử dụng |
|---|---|
| `Pageable` và `Page<T>` | `Pageable` mang yêu cầu về trang, kích thước, sắp xếp. `Page<T>` mang kết quả trang đó, tổng phần tử và tổng số trang. Khi cần, Spring thực hiện truy vấn đếm tổng. B04 chỉ cho sort theo `createdAt` hoặc `name` rồi chuyển kết quả thành `PageResponse<T>`. |
| `findByOwnerId(ownerId, pageable)` | Lấy trang nhà của người gọi khi mở màn hoặc chuyển trang. |
| `findBySystemId(systemId, pageable)` và `findBySystemId(systemId)` | Bản phân trang phục vụ danh sách phòng. Bản trả `List<Space>` được dùng khi kiểm tra phòng con trước khi xóa System. |
| `Optional<T>` | Biểu diễn có kết quả hoặc rỗng. Service dùng `orElseThrow(...)` để chuyển trường hợp rỗng thành mã lỗi. |
| `existsBySystemIdAndNameIgnoreCase(...)` | Khi tạo, kiểm tra đã có phòng **bằng tên đó**, bỏ qua hoa/thường. `Containing` ở hàm tìm kiếm ở trên có nghĩa là **chứa từ khóa**. |
| `existsBySystemIdAndNameIgnoreCaseAndIdNot(...)` | Khi cập nhật, kiểm tra tên trên **các phòng khác** trong nhà. `AndIdNot` loại chính ID đang sửa. |
| `countBySystemId(id)` | Đếm phòng của một nhà để trả chi tiết hoặc response cập nhật System. |

[Tài liệu Spring Data JPA về tên hàm truy vấn](https://docs.spring.io/spring-data/jpa/reference/jpa/query-methods.html)

### Truy vấn đếm phòng theo nhóm tránh N+1 như thế nào?

Nếu lấy một trang 10 nhà rồi gọi riêng `countBySystemId(...)` cho mỗi nhà, số truy vấn đếm tăng theo số nhà. Mở `SpaceRepository.countSpacesBySystemIds(...)`:

```java
@Query("SELECT s.systemId, COUNT(s) FROM Space s WHERE s.systemId IN :systemIds GROUP BY s.systemId")
List<Object[]> countSpacesBySystemIds(@Param("systemIds") List<UUID> systemIds);
```

**JPQL** dùng tên Entity `Space` và tên thuộc tính Java `s.systemId`. `IN :systemIds` chọn các nhà cần đếm. `GROUP BY` gom các phòng theo nhà. Mỗi hàng `Object[]` có dạng `[systemId, count]`.

Ví dụ A có 3 phòng, B có 1, C có 0. Query trả `(A, 3)` và `(B, 1)`. Service chuyển kết quả vào map và đọc `getOrDefault(id, 0)`, nên C ra `0`. Cả trang chỉ cần **một truy vấn bổ sung để đếm phòng**. Truy vấn phân trang vẫn có thể cần câu đếm tổng System riêng.

Ngay bên dưới, `findAllBySystemIdIncludeDeleted(...)` dùng `nativeQuery = true`. **Native SQL** viết theo tên bảng `spaces` và cột `system_id`. Query đó chỉ lọc theo ID nhà nên có thể đọc cả phòng xóa mềm. `findLanKeyById(...)` bên System cũng dùng native SQL để đọc cột `lan_key` nằm ngoài các trường đã map vào Entity.

### Câu 2. Đổi tên mà kết quả kiểm tra trùng chỉ có chính phòng đang sửa thì sao?

Giả sử Nhà A có phòng `P1` tên `"Phòng Khách"`. Gọi hàm `existsBySystemIdAndNameIgnoreCaseAndIdNot` với ID Nhà A, tên `"phòng khách"` và ID `P1` sẽ trả `false` nếu P1 là phòng duy nhất mang tên đó. `AndIdNot` loại chính P1 ra trước khi trả kết quả.

## Backend 3 · Dữ liệu đi vào, đi ra và được ánh xạ

`Space` biểu diễn dữ liệu được lưu ở DB. **Request DTO** mô tả dữ liệu API nhận. **Response DTO** mô tả dữ liệu API trả. **Mapper** chuyển dữ liệu giữa các object này. Đọc lần lượt `dto/CreateSpaceRequest.java`, `dto/UpdateSpaceRequest.java`, `dto/SpaceResponse.java` và `SpaceMapper.java` dưới `modules/system/space`.

| File | Phần cần đọc |
|---|---|
| `CreateSystemRequest.java`, `UpdateSystemRequest.java` | Nhận `name` (`@NotBlank`, `@Size(max = 255)`), `description` (tùy chọn), `electricityPricePerKwh` (`@DecimalMin("0.0", inclusive = false)`, `@DecimalMax("1000000.00")`, `@Digits(integer = 7, fraction = 2)`) và `rescuePin` (`@Pattern(regexp = "^$\|^[0-9]{6}$", message = "RESCUE_PIN_INVALID")`). |
| `SystemResponse.java` | Trả `id`, `ownerId`, `name`, `description`, `spacesCount`, `electricityPricePerKwh`, `rescuePin` và `createdAt`. |
| `CreateSpaceRequest.java` | Body tạo phòng nhận `name`. `@NotBlank` yêu cầu tên có ký tự ngoài khoảng trắng. `@Size(max = 255)` giới hạn độ dài. |
| `UpdateSpaceRequest.java` | Hiện cũng nhận `name` với hai quy tắc trên. Hai class riêng cho phép hợp đồng tạo và sửa phát triển độc lập. |
| `SpaceResponse.java` | Trả `id`, `systemId`, `name`, `createdAt` và số đếm `controllersCount`, `devicesCount`. |
| `Space.java` | Giữ `deletedAt` để xóa mềm. Response bỏ trường nội bộ này và thêm hai số đếm phục vụ màn hình. |

Khi tạo phòng, **`systemId` đến từ URL** `/systems/{systemId}/spaces`, còn tên đến từ JSON body. Controller đặt `@Valid` trên tham số request để kích hoạt validation. Kiểm tra tên trùng cần tra dữ liệu của nhà đang chọn, nên nằm trong Service. Tương tự, ở `SystemMapper`, trường `rescuePin` được đánh dấu `ignore = true` ở cả `toEntity` và `updateEntityFromDto` để `SystemServiceImpl` tự xử lý sinh PIN ngẫu nhiên khi tạo hoặc kiểm tra PIN mạnh và phát hiện thay đổi khi sửa.

### Kiến thức mới · MapStruct sinh mapper và Spring quản lý mapper

MapStruct sinh class triển khai `SpaceMapper` **lúc biên dịch**. Cấu hình `componentModel = "spring"` giúp Spring quản lý instance mapper như một bean **lúc chạy**. Service nhận mapper qua constructor giống Repository. Mapper chuyển dữ liệu giữa các object Java, Repository thực hiện thao tác với DB.

```java
Space toEntity(CreateSpaceRequest request);

SpaceResponse toResponse(Space space);

void updateEntityFromDto(UpdateSpaceRequest request, @MappingTarget Space space);
```

1. **`toEntity` tạo một Entity mới.** MapStruct chép `name` vì hai bên có thuộc tính cùng tên và cùng kiểu. `@Mapping(target = "systemId", ignore = true)` yêu cầu bỏ qua trường `systemId`. Service sẽ gán ID của nhà cha vừa kiểm tra. `id` và các timestamp cũng được đánh dấu bỏ qua trong mapper.
2. **`toResponse` tạo Response DTO.** Mapper chép những trường khớp như `id`, `systemId`, `name`. `controllersCount` và `devicesCount` do Service điền. Phòng vừa tạo trả cả hai bằng `0`, còn đọc hoặc sửa thì Service tính từ dữ liệu đã truy vấn.
3. **`updateEntityFromDto` sửa object đã có.** `@MappingTarget` chỉ rõ tham số `space` là đích cần sửa. Hàm trả `void` vì kết quả nằm trong chính object mà bên gọi đang giữ. Cách này cũng được dùng ở `SystemMapper`. Mapper System để Service gán chủ khi tạo và bỏ qua `ownerId` khi sửa. Service điền thêm `spacesCount` khi trả response.

### IGNORE giữ giá trị cũ trong trường hợp nào?

`NullValuePropertyMappingStrategy.IGNORE` áp dụng khi cập nhật **object đích có sẵn**. Trường nguồn là `null` thì mapper giữ giá trị cũ ở đích. Đây là quy tắc ánh xạ. DTO vẫn quy định trường nào bắt buộc. Ví dụ, `description` trong `UpdateSystemRequest` có thể bỏ, còn `name` có `@NotBlank`. [Tài liệu MapStruct về cập nhật object và dependency injection](https://mapstruct.org/documentation/stable/reference/html/#using-dependency-injection) · [Quy tắc ánh xạ trường null](https://mapstruct.org/documentation/stable/reference/html/#controlling-mapping-result-for-null-properties-in-bean-mappings-update-mapping-methods-only)

### Câu 3. Sửa hệ thống với tên hợp lệ nhưng bỏ description thì sao?

Giả sử mô tả cũ là `"Nhà chính"`. Khi bỏ `description`, mapper gặp `null` và giữ `"Nhà chính"`. Nếu bỏ cả `name` thì Spring MVC chặn ở `@Valid` trước khi gọi Service. HTTP trả `400` với `code = VALIDATION_ERROR`. `SYSTEM_NAME_REQUIRED` là thông báo của trường `name` trong `errors[].message`.

## Backend 4 · Quyết định nghiệp vụ và ranh giới giao dịch

Repository trả lời **“DB đang có dữ liệu gì?”**. Service dùng câu trả lời đó để quyết định **“thao tác này có được phép không và phải làm những bước nào?”**. Mở `SystemService.java` và `SpaceService.java` để đọc hợp đồng của các hàm công khai, rồi mở hai class `service/impl/SystemServiceImpl.java` và `service/impl/SpaceServiceImpl.java` để xem nghiệp vụ. `@Service` đăng ký bean. `@RequiredArgsConstructor` sinh constructor để Spring đưa Repository và Mapper vào.

### Kiến thức mới · Vì sao ở đây cần transaction?

Khi xóa một phòng, có trường hợp Service phải thực hiện **hai thay đổi DB**:

1. Gỡ liên kết giữa phòng và Gateway đã unclaim nhưng vẫn còn `spaceId`.
2. Đánh dấu phòng đã xóa bằng cách ghi `deleted_at`.

Tưởng tượng hai thay đổi được chốt riêng. Nếu bước 1 thành công rồi bước 2 thất bại, Gateway đã bị gỡ trong khi phòng vẫn còn. Ta muốn chúng có **cùng kết quả** vì chúng thuộc cùng một thao tác nghiệp vụ. Đó là tính nguyên tử (*atomicity*) của transaction.

- **Commit** xác nhận các thay đổi của giao dịch.
- **Rollback** hoàn tác các thay đổi chưa commit trong giao dịch đó.

### Spring bọc lời gọi nào bằng @Transactional?

Nhớ lại **bean**. Controller nhận Service qua Spring. Với transaction dựa trên proxy, lời gọi từ Controller đi qua một đối tượng trung gian gọi là **Spring proxy**. Proxy đọc cấu hình trên class và method, rồi thực hiện các bước sau:

```text
SpaceController gọi spaceService.delete(id, ownerId)
    ↓
Spring proxy mở hoặc tham gia transaction
    ↓
SpaceServiceImpl.delete() chạy method thật
    ↓
Repository và các helper làm việc trong phạm vi giao dịch
    ↓
Transaction được hoàn tất bằng commit hoặc rollback ở ranh giới mở nó
```

Điểm cần thấy là `@Transactional` đặt ranh giới **quanh lời gọi Service**. Các câu ghi DB tham gia giao dịch mới có chung kết quả. `REQUIRED` là mặc định. Chưa có giao dịch thì Spring mở mới. Nếu đã có giao dịch bên ngoài, Service tham gia giao dịch đó và biên ngoài quyết định khi nào commit.

Helper `private` như `findSpaceById()` được gọi bên trong `delete()` nên vẫn chạy trong ngữ cảnh giao dịch mà hàm ngoài đã mở. Lời gọi nội bộ qua `this` đi thẳng vào method, bỏ qua proxy của method được gọi. Một annotation riêng trên method nội bộ vì thế không tự tạo một ranh giới giao dịch mới.

### Áp vào đoạn ghi thật trong SpaceServiceImpl.delete()

```java
if (!attachedControllers.isEmpty()) {
    attachedControllers.forEach(c -> c.setSpaceId(null));
    controllerRepository.saveAll(attachedControllers);
}

spaceRepository.delete(space);
```

1. Service đổi `spaceId` của các Gateway được phép tháo thành `null` và gọi `saveAll`.
2. Service yêu cầu xóa Entity `Space`. Với `@SQLDelete`, Hibernate thực hiện bằng `UPDATE deleted_at`.
3. Giả sử lệnh cập nhật phòng thất bại và giao dịch rollback. **Thay đổi gỡ Gateway cũng được hoàn tác**. Nếu cả hai bước thành công và commit, liên kết Gateway và trạng thái phòng mới được chốt cùng nhau.

**`saveAll()` chạy xong đã lưu hẳn chưa?** Một thao tác ghi có thể được Hibernate đồng bộ xuống DB tại lúc **flush**. Chỉ **commit** mới xác nhận giao dịch. Ngay cả thay đổi đã flush vẫn có thể rollback. Vì vậy lỗi ràng buộc có thể xuất hiện lúc flush hoặc khi transaction đang hoàn tất, chứ chưa chắc ngay tại dòng `saveAll`. Đây là tình huống minh họa theo mã nguồn và quy tắc transaction, chưa phải kết quả chạy thử lỗi ghi DB.

### Đọc annotation, rồi xác định điều gì xảy ra với lỗi

| Thấy trong code | Hiểu thế nào? |
|---|---|
| `@Transactional(readOnly = true)` trên class | Cấu hình mặc định cho các hàm đọc như danh sách và chi tiết. `readOnly` là tín hiệu tối ưu cho tầng truy cập dữ liệu. Quyền trên tài nguyên vẫn được Service kiểm tra. |
| `@Transactional` trên `create`, `update`, `delete` | Cấu hình ở method được ưu tiên. Các thao tác này chạy với giao dịch đọc–ghi. |
| `RuntimeException` hoặc `Error` thoát qua proxy | Với quy tắc mặc định, Spring đánh dấu rollback. `AppException` trong dự án kế thừa `RuntimeException`. Nếu Service ném `409` trước mọi bước ghi thì thường chưa có dữ liệu cần hoàn tác. |
| Checked exception như `IOException` | Có thể khai báo `rollbackFor` nếu muốn loại lỗi đó kích hoạt rollback. |
| Bắt lỗi rồi trả về bình thường | Spring có thể commit nếu giao dịch còn hợp lệ. Nếu DB hoặc tầng persistence đã đánh dấu `rollback-only`, bắt lỗi không làm giao dịch commit được. |

[Transaction & AOP Proxy trong Backend Study Hub](#study-backend/transactions) · [Backend Roadmap bài 6.04](#study-backend/roadmap/6.04) · [Spring Framework về @Transactional](https://docs.spring.io/spring-framework/reference/data-access/transaction/declarative/annotations.html)

### SystemServiceImpl · 5 hàm public và 5 hàm private

Khi tạo nhà, Service chuẩn hóa tên, kiểm tra trùng theo chủ sở hữu, đặt giá điện mặc định `2500` nếu thiếu và xử lý PIN cứu hộ qua `resolveRescuePinOnCreate`. PIN bỏ trống được sinh ngẫu nhiên. PIN nhập vào được trim và kiểm tra bằng `RescuePinUtils.isValidAndStrong`, lỗi trả `RESCUE_PIN_INVALID`.

Khi sửa nhà, PIN null hoặc toàn khoảng trắng được bỏ qua. PIN hợp lệ khác giá trị hiện tại được gán vào Entity và đánh dấu `rescuePinChanged`. Sau khi lưu, `publishConfigPushForSystemControllers` lấy phòng rồi Gateway theo lô. Chỉ Gateway có `isClaimed == true` hoặc `claimStatus == ACTIVE`, đồng thời có ID, mới được phát `ControllerConfigChangedEvent`. Phát sự kiện là bước chuyển tiếp cho listener, việc Gateway nhận cấu hình cần theo dõi tiếp listener và MQTT.

Hai helper bổ sung là `resolveRescuePinOnCreate(String)` và `publishConfigPushForSystemControllers(UUID)`. Đọc tab Core để xem giải thích từng dòng của toàn bộ Service.

Mở `modules/system/system/service/impl/SystemServiceImpl.java`. Quyền System được kiểm tra trực tiếp qua `System.ownerId`. Danh sách System lọc theo `ownerId` từ đầu, còn thao tác theo ID tìm nhà trước rồi kiểm tra chủ.

| Phạm vi | Hàm | Xử lý gì? | Phục vụ luồng nào? |
|---|---|---|---|
| public | `create` | Trim tên, kiểm tra trùng theo `ownerId` không phân biệt hoa/thường. Trùng trả `409 SYSTEM_NAME_ALREADY_EXISTS`. Map DTO, gán chủ, đặt giá điện `2500` nếu thiếu, xử lý `rescuePin` qua `resolveRescuePinOnCreate`, lưu và trả `spacesCount = 0`. | Tạo nhà. |
| public | `getSystems` | Chỉ nhận sort `createdAt`, `name` qua `PageableUtils`. Lấy trang theo chủ, lọc theo `q` nếu có, đếm phòng theo lô, map và trả `PageResponse`. | Mở màn, tìm kiếm, chuyển trang, tải lại số phòng. |
| public | `getById` | Tìm System, kiểm tra chủ, đếm phòng của nhà đó và gắn vào DTO. | API xem chi tiết nhà. |
| public | `update` | Tìm System và kiểm tra chủ. Trim tên, tra trùng khi tên đổi theo so sánh bỏ qua hoa/thường và loại ID đang sửa. Nếu có `rescuePin` mới thì kiểm tra độ mạnh qua `RescuePinUtils.isValidAndStrong` và đánh dấu `rescuePinChanged`. Map vào Entity hiện có, lưu, phát `ControllerConfigChangedEvent` nếu PIN đổi, đếm phòng và trả DTO. | Sửa tên, mô tả, giá điện hoặc PIN cứu hộ của nhà. |
| public | `delete` | Tìm System và kiểm tra chủ. Lấy các Space hiện còn thấy qua ORM. Nếu Gateway còn claim (`isClaimed` hoặc `ClaimStatus.ACTIVE`) thì báo `409 SYSTEM_HAS_CONTROLLERS`. Nếu còn Device chưa xóa mềm (`deletedAt == null`) thì báo `409 SPACE_HAS_DEVICES`. Qua kiểm tra thì xóa cứng System, DB cascade xuống Space. | Xóa cả nhà. |
| private | `resolveRescuePinOnCreate` | Nếu không truyền PIN hoặc chuỗi rỗng thì gọi `RescuePinUtils.generateRandomPin()`. Nếu có nhập thì trim và kiểm tra qua `RescuePinUtils.isValidAndStrong`, không đạt ném `400 RESCUE_PIN_INVALID`. | Tạo nhà mới ở `create`. |
| private | `publishConfigPushForSystemControllers` | Lấy các Space thuộc System rồi truy vấn Gateway theo lô. Chỉ Gateway đang active (`isClaimed == true` hoặc `ClaimStatus.ACTIVE`) và có ID mới phát `ControllerConfigChangedEvent`. | Đồng bộ cấu hình khi đổi `rescuePin` ở `update`. |
| private | `findSystemById` | Mở `Optional` từ Repository, rỗng thì ném `404 SYSTEM_NOT_FOUND`. | Xem chi tiết, sửa, xóa nhà. |
| private | `verifyOwnership` | So chủ thật của System với ID người gọi, khác thì ném `403 FORBIDDEN`. | Xem chi tiết, sửa, xóa nhà. |
| private | `fetchSpacesCountMap` | ID rỗng trả map rỗng. Có ID thì dùng JPQL nhóm để chuyển các dòng `[systemId, count]` thành map. Bên gọi điền `0` cho nhà thiếu nhóm. | Danh sách nhà trong `getSystems`. |

**Đọc chậm `getSystems()`.** Đầu tiên nhìn danh sách trường sort cho phép, rồi nhìn hai nhánh query có hoặc không có `q`. Sau khi lấy trang, Service gom UUID của các nhà trong trang, gọi `fetchSpacesCountMap(...)` một lần và dùng `getOrDefault(id, 0)` để điền số phòng vào response. Với `getById()` hoặc `update()` chỉ có một nhà, Service đếm trực tiếp bằng `countBySystemId(id)`. Bước này là chỗ nối kiến thức N+1 ở bài Repository vào Service.

**Đọc chậm `delete()`.** Service kiểm tra chủ nhà rồi xét phần cứng trong các phòng con. Nó kiểm tra Gateway trước. Nếu một Gateway có `isClaimed == true` hoặc `ClaimStatus.ACTIVE`, nó ném `SYSTEM_HAS_CONTROLLERS`. Qua được bước này mới xét Device còn hiệu lực. Khi được phép xóa, Service xóa vật lý System. PostgreSQL xử lý cascade xuống Space. Hàm này không gọi `SpaceServiceImpl.delete()` cho từng phòng.

### SpaceServiceImpl · 5 hàm public và 5 hàm private

Mở `modules/system/space/service/impl/SpaceServiceImpl.java`. Quyền của phòng đi qua System cha. Với `create()` và `getSpacesBySystemId()`, Service đã nhận `systemId` trực tiếp. Với `getById()`, `update()` và `delete()`, nó tìm phòng trước rồi lấy `space.getSystemId()` để tìm nhà cần kiểm tra.

| Phạm vi | Hàm | Xử lý gì? | Phục vụ luồng nào? |
|---|---|---|---|
| public | `create` | Tìm System cha, kiểm tra chủ, trim tên và kiểm tra trùng trong nhà. Trùng báo `409 SPACE_NAME_ALREADY_EXISTS`. Map DTO, gán `systemId`, lưu và trả hai số đếm bằng `0`. | Thêm phòng vào nhà được chọn. |
| public | `getSpacesBySystemId` | Tìm nhà và kiểm tra quyền, kiểm tra sort (`createdAt`, `name`), đọc trang và lọc `q`, gom ID phòng để lấy Gateway và Device theo lô. Map DTO, gắn số đếm rồi bọc trang. | Chọn hoặc đổi nhà, tải lại phòng. |
| public | `getById` | Tìm phòng, lấy ID nhà cha để kiểm tra chủ, map DTO và điền số đếm cho một ID phòng. | API xem chi tiết phòng. |
| public | `update` | Tìm phòng và chủ nhà. Trim tên, tra trùng trong nhà nếu tên đổi (so sánh bỏ qua hoa/thường, dùng `AndIdNot`). Đánh dấu `renamed` bằng `!trimmedName.equals(space.getName())`. Map vào Entity, lưu, lấy Gateway gắn phòng; nếu `renamed` thì phát `ControllerConfigChangedEvent` cho từng Gateway để đồng bộ tên phòng mới, rồi điền hai số đếm (`controllers.size()` và số Device). | Đổi tên phòng và đồng bộ xuống Gateway. |
| public | `delete` | Tìm phòng và kiểm tra chủ nhà. Gateway còn claim theo `isClaimed` hoặc `ClaimStatus.ACTIVE` trả `409 SPACE_HAS_CONTROLLERS`. Nếu danh sách Gateway truy vấn được rỗng, kiểm lại bằng `existsBySpaceId`. Kiểm tra còn Device bằng `deviceRepository.existsBySpaceId(id)`, có thì trả `409 SPACE_HAS_DEVICES`. Nếu chỉ còn Gateway đã unclaim mà vẫn gắn phòng, gỡ `spaceId` và lưu rồi xóa mềm Space. | Xóa một phòng, nhánh bị chặn và nhánh thành công. |
| private | `fetchControllersCountMap` | ID rỗng trả map rỗng. Lấy Gateway theo lô, cộng bằng `map.merge` theo `spaceId`. Số đếm theo liên kết, còn điều kiện claim thuộc hàm xóa. | Liệt kê và xem chi tiết phòng. |
| private | `fetchDevicesCountMap` | ID rỗng trả map rỗng. Lấy Device theo lô rồi chỉ cộng Device có `spaceId` và `deletedAt == null`. | Liệt kê, xem chi tiết và sửa phòng. |
| private | `findSystemById` | Lấy System cha, thiếu thì báo `404 SYSTEM_NOT_FOUND`. | Cả 5 luồng Space. |
| private | `findSpaceById` | Lấy phòng qua ORM, thiếu hoặc đã xóa mềm thì báo `404 SPACE_NOT_FOUND`. | Xem chi tiết, sửa, xóa phòng. |
| private | `verifySystemOwnership` | Nếu `ownerId` có giá trị, so với chủ nhà và báo `403 FORBIDDEN` khi khác. Ở API B04, Controller lấy ID bắt buộc từ `getRequiredUserId()`. | Cả 5 luồng Space. |

**Đọc chậm `create()` từ trên xuống.**

1. `findSystemById(systemId)` hỏi nhà cha có tồn tại không. Nhà không tồn tại thì `404`.
2. `verifySystemOwnership(system, ownerId)` hỏi người gọi có phải chủ nhà không. Khác chủ thì `403`.
3. `trim()` rồi `existsBySystemIdAndNameIgnoreCase(...)` hỏi trong đúng nhà này đã có phòng tương đương tên chưa. Nếu có thì `409 SPACE_NAME_ALREADY_EXISTS`.
4. `spaceMapper.toEntity(request)` tạo Entity. Service gán lại tên đã trim và `systemId` của nhà vừa kiểm tra.
5. `spaceRepository.save(space)` lưu, rồi mapper đổi kết quả thành response. Phòng mới có hai số đếm bằng `0`.

Chỗ dễ lẫn với DTO là hai kiểu lỗi tên. Tên chỉ có khoảng trắng bị `@NotBlank` chặn trước Service. Tên `"Phòng khách"` có thể hợp lệ về hình thức, nhưng Service vẫn chặn nếu nhà đó đã có phòng cùng tên. Khi sửa, Service chỉ tra trùng nếu tên thay đổi theo so sánh bỏ qua hoa/thường, rồi dùng `AndIdNot` để loại chính phòng đang sửa.

**Đọc chậm `delete()` trước khi demo.**

1. Tìm phòng rồi tìm System cha và kiểm tra quyền.
2. Tải Gateway đang gắn phòng. Nếu thấy Gateway còn claim thì dừng với `409 SPACE_HAS_CONTROLLERS`. Điều kiện dùng trạng thái claim, nên Gateway offline nhưng còn claim vẫn chặn. Nếu danh sách tải được rỗng, code kiểm tra lại bằng `existsBySpaceId(id)`.
3. Kiểm tra Device còn hiệu lực. Nếu có thì dừng với `409 SPACE_HAS_DEVICES`.
4. Nếu vẫn còn Gateway đã unclaim gắn phòng, đặt `spaceId = null` và lưu. Sau đó gọi xóa mềm phòng trong cùng transaction.

**Số Gateway trên UI và điều kiện chặn xóa trả lời hai câu hỏi.** `fetchControllersCountMap()` đếm Gateway theo liên kết `spaceId`. `delete()` xét trạng thái claim để biết có thể gỡ liên kết và xóa phòng hay không.

### Câu 4. Vì sao xóa phòng phải gỡ Gateway bằng code, và nếu bước xóa thất bại thì sao?

Xóa trực tiếp Space dùng `UPDATE deleted_at`. Vì dòng phòng vẫn còn, khóa ngoại `ON DELETE SET NULL` của Gateway không chạy. Service phải chủ động gỡ `spaceId` nếu Gateway đã unclaim và còn gắn. Nếu thao tác xóa gây rollback, bước gỡ cũng bị hoàn tác. Khi xóa cứng System thì PostgreSQL xóa vật lý Space theo cascade, lúc đó khóa ngoại của Gateway mới có thể tự đặt liên kết về `NULL`.

**Cách trả lời khi bảo vệ.** “Transaction bọc cả hai thay đổi DB khi xóa mềm phòng có Gateway đã unclaim. Nếu bước xóa làm giao dịch rollback thì liên kết Gateway cũng giữ lại như cũ. Nếu Gateway còn claim, Service trả `409` trước hai bước ghi.”

## Backend 5 · Từ HTTP request đến lời gọi Service

Ở tầng Service ta đã biết `delete(id, ownerId)` kiểm tra gì. Sang Controller, ta tìm ba câu trả lời. **Request nào vào hàm đó? ID và danh tính lấy từ đâu? Response HTTP đi ra thế nào?** Mở `SystemController.java` và `SpaceController.java` bên cạnh các Entity cùng tên.

### Kiến thức mới · Spring chọn hàm dựa trên HTTP method và URL

`GET /api/v1/systems` và `POST /api/v1/systems` có cùng đường dẫn nhưng gọi hai hàm khác nhau. Đọc class `SystemController` rồi nhìn method `delete`:

```java
@RequestMapping("/api/v1/systems")

// Trên method delete:
@DeleteMapping("/{id}")
```

`@RequestMapping` ở class cho tiền tố chung. `@DeleteMapping("/{id}")` bổ sung phần còn lại cùng HTTP method. Ghép hai phần, ta có `DELETE /api/v1/systems/{id}`. `@RestController` khai báo lớp xử lý HTTP và cho phép Spring chuyển object body thành nội dung response, thường là JSON trong B04. Cách ghép đường dẫn tương tự với `@GetMapping`, `@PostMapping` và `@PutMapping`. [Spring MVC về ánh xạ request](https://docs.spring.io/spring-framework/reference/web/webmvc/mvc-controller/ann-requestmapping.html)

### Spring lấy từng tham số ở đâu?

| Gặp trong chữ ký | Vai trò |
|---|---|
| `@PathVariable UUID systemId` | Lấy nội dung tại `{systemId}` trên đường dẫn và chuyển thành UUID. Khi tạo phòng, đây là ID nhà cha. |
| `@RequestParam(required = false) String q` | Lấy từ query string, ví dụ `?q=khách`. Người gọi có thể bỏ `q`. |
| `Pageable pageable` | Spring Data gom `page`, `size`, `sort` vào tham số phân trang. `@ParameterObject` hỗ trợ springdoc mô tả các tham số đó trên Swagger UI. |
| `@Valid @RequestBody CreateSpaceRequest request` | `@RequestBody` đọc JSON thành DTO. `@Valid` chạy các quy tắc kiểm tra trên DTO khi Spring chuẩn bị gọi method. |
| `@Tag`, `@Operation` | Đặt nhóm và phần mô tả trong tài liệu OpenAPI. Đường dẫn và HTTP method được khai báo ở các annotation mapping. |

[springdoc về Pageable](https://springdoc.org/v2/faq.html)

### Đọc phần thân của SpaceController.create()

```java
UUID ownerId = currentUserProvider.getRequiredUserId();
SpaceResponse response = spaceService.create(systemId, ownerId, request);
return ResponseEntity.status(HttpStatus.CREATED)
        .body(ApiResponse.success("Đã tạo không gian mới", response));
```

1. **Lấy danh tính người gọi.** `getRequiredUserId()` đọc ID từ principal trong `SecurityContext`.
2. **Gọi Service.** Ba giá trị có nguồn riêng. `systemId` đến từ URL, `ownerId` từ danh tính đăng nhập, `request` từ JSON body. Service kiểm tra tồn tại, quyền sở hữu và trùng tên.
3. **Đóng gói phản hồi HTTP.** `ResponseEntity` giữ status, header và body. Đoạn trên trả `201 Created`. `ApiResponse<T>` là object body thành công, mang `success`, `message` và `data`. Với xóa thành công, `ResponseEntity.noContent().build()` trả `204 No Content` và không có body.

### JWT đi từ filter đến Service ra sao?

1. `JwtAuthenticationFilter` đọc header Bearer token, kiểm tra token và tài khoản. Khi chấp nhận token, nó đặt `Authentication` chứa `UserPrincipal` vào `SecurityContext`.
2. `JwtCurrentUserProvider` đọc `UserPrincipal.userId()` từ context. Controller truyền ID đó vào Service dưới tên `ownerId`.
3. Service mới so sánh ID của người gọi với chủ sở hữu thực của System hoặc System cha của phòng.

**Xác thực** trả lời *ai đang gọi*. **Kiểm tra quyền trên tài nguyên** trả lời *người này có được thao tác với nhà hoặc phòng này không*. Đây là lý do JWT hợp lệ vẫn có thể đi đến kết quả `403`.

### Mười hàm public và luồng mà từng endpoint phục vụ

Mỗi Controller có năm hàm công khai. Hai lớp điều phối trực tiếp theo HTTP và không có helper `private`. Cột status ghi kết quả thành công.

| Controller / hàm | Endpoint | Thành công | Luồng sử dụng |
|---|---|---|---|
| System `create` | `POST /api/v1/systems` | 201 | Tạo nhà. |
| System `getSystems` | `GET /api/v1/systems` | 200 | Mở danh sách, tìm và chuyển trang, làm mới số phòng. |
| System `getById` | `GET /api/v1/systems/{id}` | 200 | API chi tiết một nhà. |
| System `update` | `PUT /api/v1/systems/{id}` | 200 | Sửa nhà. |
| System `delete` | `DELETE /api/v1/systems/{id}` | 204 | Xóa nhà. |
| Space `create` | `POST /api/v1/systems/{systemId}/spaces` | 201 | Thêm phòng vào nhà đang chọn. |
| Space `getSpacesBySystemId` | `GET /api/v1/systems/{systemId}/spaces` | 200 | Tải danh sách phòng của nhà. |
| Space `getById` | `GET /api/v1/spaces/{id}` | 200 | API chi tiết phòng. |
| Space `update` | `PUT /api/v1/spaces/{id}` | 200 | Đổi tên phòng. |
| Space `delete` | `DELETE /api/v1/spaces/{id}` | 204 | Xóa một phòng. |

**Tại sao tạo phòng cần ID nhà còn xóa phòng chỉ cần ID phòng?** Tạo và liệt kê làm việc với **tập phòng thuộc một nhà** nên đường dẫn là `/systems/{systemId}/spaces`. Đọc, sửa và xóa nhắm đến **một phòng đã có UUID** nên dùng `/spaces/{id}`. Service tìm phòng theo UUID rồi lần về System cha để kiểm tra quyền.

### Khi lỗi xảy ra, ai trả mã HTTP?

| Tình huống | Tầng xử lý | Kết quả |
|---|---|---|
| Chưa xác thực | Spring Security chặn trước Controller. | `401` với mã cụ thể tùy trạng thái token. |
| Body thiếu hoặc sai định dạng trường DTO | Spring MVC validate DTO, `GlobalExceptionHandler.handleValidation` định dạng lỗi. | `400 VALIDATION_ERROR`. Chi tiết từng trường nằm trong `errors`. |
| Trường `sort` ngoài whitelist hoặc `rescuePin` thuộc danh sách yếu | Service (`PageableUtils` hoặc `RescuePinUtils`) ném `AppException`. | `400 INVALID_SORT_PROPERTY` hoặc `400 RESCUE_PIN_INVALID`. |
| Nhà hoặc phòng thuộc người khác | Service ném `AppException`. | `403 FORBIDDEN`. |
| Nhà hoặc phòng không tồn tại | Service ném `AppException`. | `404 SYSTEM_NOT_FOUND` hoặc `SPACE_NOT_FOUND`. |
| Tên trùng hoặc còn phần cứng khi xóa | Service ném `AppException`. | `409` cùng mã nghiệp vụ như `SPACE_HAS_CONTROLLERS`. |

**Đọc đúng hai vị trí của mã lỗi.** Khi bỏ `name` ở form sửa System, mã cấp ngoài là `VALIDATION_ERROR`. `SYSTEM_NAME_REQUIRED` nằm trong `errors[].message` của trường `name`. Khi xóa phòng còn Gateway, `GlobalExceptionHandler.handleAppException` dùng `SPACE_HAS_CONTROLLERS` trực tiếp làm `code` cấp ngoài. Điểm này sẽ giúp bạn đọc đúng `error.response.data.code` ở API Client.

### Câu 5. Tại sao JWT hợp lệ vẫn có thể nhận 403?

Token hợp lệ giúp Spring Security xác định danh tính. Nếu Service tìm thấy phòng nhưng ID người gọi khác chủ System cha, kiểm tra nghiệp vụ ném `FORBIDDEN`.

## Frontend 1 · Types và Validation

Ở tầng API Client bạn đã thấy `createSystem(data)` gửi `data` cho Backend. Bây giờ ta lùi lại một bước: **`data` phải có hình dạng gì, làm sao biết người dùng nhập hợp lệ, và ai chuyển dữ liệu trong ô nhập thành payload?** Ba phần này nằm trong `types.ts`, `systemValidation.ts` và `handleSubmit` của hai form.

### 1. types.ts · Đọc hợp đồng dữ liệu như lúc đọc DTO bên Java

Nhìn `CreateSpaceRequest` trước vì nó ngắn nhất:

```ts
export interface CreateSpaceRequest {
  name: string;
}
```

Đọc thành lời: “Khi gọi API tạo phòng, object truyền làm body có trường `name` kiểu chuỗi.” Còn `systemId` được truyền **riêng** vào `createSpace(systemId, data)` để dựng URL. Đây là hợp đồng tương ứng với `CreateSpaceRequest.java` và `@PathVariable UUID systemId` mà ta đã đọc ở Backend. Đối chiếu `frontend/src/features/systems/types.ts` và `modules/system/space/SpaceController.java`.

| Type | Phục vụ luồng nào? |
|---|---|
| `SystemResponse` | Đọc thông tin nhà để dựng thẻ, hiển thị số phòng, `rescuePin` hoặc điền lại form sửa. |
| `SpaceResponse` | Đọc thông tin phòng, gồm `systemId`, `controllersCount` và `devicesCount`. |
| `CreateSystemRequest`, `UpdateSystemRequest` | Gửi tên, mô tả, đơn giá và `rescuePin` (tùy chọn) khi lưu form tạo hoặc sửa nhà. Hai type hiện có cùng cấu trúc. |
| `CreateSpaceRequest`, `UpdateSpaceRequest` | Gửi tên khi thêm phòng hoặc đổi tên phòng. ID nhà hoặc phòng đi riêng trên URL. |
| `GetSystemsParams`, `GetSpacesParams` | Truyền `page`, `size`, `q` cho API danh sách dưới dạng query string. |

#### Kiến thức mới · ?, null và number nói gì?

```ts
description?: string | null;     // trong SystemResponse
description?: string;            // trong CreateSystemRequest
electricityPricePerKwh?: number; // trong CreateSystemRequest
```

- **`?`** nghĩa là thuộc tính có thể vắng mặt. Khi đọc, bạn có thể nhận `undefined`.
- **`string | null`** nghĩa là nếu thuộc tính có mặt, nó có thể là chuỗi hoặc mang giá trị `null`. Khi mở form sửa, code dùng `editingSystem.description || ''` để đưa mô tả rỗng về dạng chuỗi cho ô nhập.
- **`number`** mô tả kiểu của giá trị trong payload. Ô nhập có thể đang giữ chuỗi `"3500"`, rồi form đổi thành số `3500` trước khi gọi `onSave`.

Đây là chỗ dễ nhầm nhất: **TypeScript kiểm tra hình dạng dữ liệu khi phát triển, còn validation kiểm tra giá trị thật khi người dùng nhập.** Ví dụ `{ name: "" }` đúng cấu trúc `CreateSpaceRequest` vì `""` là `string`. Form vẫn phải từ chối vì tên phòng trống. Tương tự, `ApiResponse<PageResponse<SpaceResponse>>` giúp TypeScript hiểu các lớp dữ liệu mà ta kỳ vọng từ API. Khai báo kiểu đó tự nó không kiểm tra JSON khi response về. Xem `frontend/src/types/api.ts`.

### 2. systemValidation.ts · Kiểm tra giá trị lúc chạy

Hai hàm trong file `frontend/src/features/systems/utils/systemValidation.ts` nhận đầu vào và trả cùng một dạng kết quả:

```ts
interface ValidationResult<T> {
  isValid: boolean;
  errors: T;
}
```

`T` là kiểu lỗi của từng form. `SystemValidationErrors` có các khóa `name`, `description`, `electricityPricePerKwh`, `rescuePin`, còn `SpaceValidationErrors` chỉ có `name`. Chẳng hạn, khi gọi `validateSpaceForm("   ")`, hàm trả `isValid: false` và `errors.name` chứa thông báo tên phòng không được để trống. Form dùng đúng khóa `name` để hiện lỗi cạnh ô nhập.

| Hàm | Kiểm tra gì? | Phục vụ luồng nào? |
|---|---|---|
| `validateSystemForm` | Tên sau `trim()` dài **3–100** ký tự. Mô tả nếu có dài tối đa **255** ký tự. Giá điện có thể để trống; nếu nhập phải chuyển được thành số, lớn hơn `0` và tối đa `500.000`. Mã `rescuePin` nếu nhập (khác rỗng sau `trim()`) phải gồm đúng **6 chữ số** (`/^[0-9]{6}$/`) và không nằm trong tập `WEAK_RESCUE_PINS` (`000000`–`999999`, `123456`, `654321`, `123123`, `112233`). | Tạo hoặc sửa nhà. |
| `validateSpaceForm` | Tên sau `trim()` dài **2–50** ký tự. Tên chỉ có khoảng trắng bị báo lỗi trống. | Tạo hoặc đổi tên phòng. |

Hai hàm này là **hàm thuần**. Chúng nhận dữ liệu, tạo object `errors`, rồi trả kết quả. Vì vậy có thể kiểm thử trực tiếp bằng đầu vào như `"  "` hoặc `"A"` mà không cần mở modal hay gọi API. **Form** mới là nơi gọi `setErrors`, quyết định dừng submit hay chuyển sang `onSave`. Xem `handleSubmit` trong `SpaceFormModal.tsx`.

### 3. Đọc handleSubmit · Từ chuỗi trong ô nhập đến payload

Lấy ví dụ **tạo nhà** với tên `"  Nhà Hà Nội  "`, mô tả để trống và giá điện `"3500"`. Mở `frontend/src/features/systems/components/SystemFormModal.tsx` và đọc `handleSubmit`:

1. **Form giữ dữ liệu đang nhập.** Giá điện trong state là chuỗi. Khi người dùng xóa sạch ô nhập, state có thể giữ `""` để biểu diễn ô trống. Ô `rescuePin` lọc bỏ ký tự không phải số (`replace(/\D/g, '').slice(0, 6)`) và mặc định để trống.
2. **Khi bấm lưu, form gọi `validateSystemForm(name, description, electricityPricePerKwh, rescuePin)`.** Nếu `isValid` là `false`, form gọi `setErrors(validation.errors)` rồi `return`. Luồng dừng ngay tại đây, trước `onSave`.
3. **Khi hợp lệ, form chuẩn hóa dữ liệu gửi đi.** Tên được `trim()`, mô tả trống thành `undefined`, giá `"3500"` được đổi thành số `3500`. Nếu `rescuePin.trim()` có giá trị mới gắn `payload.rescuePin = trimmedPin`; nếu để trống thì không đưa vào JSON (lúc tạo Backend sẽ tự sinh PIN, lúc sửa Backend giữ PIN cũ).
4. **Form gọi `onSave(payload, editingSystem?.id)`.** Khi tạo, đối số ID vắng mặt. Khi sửa, ID được truyền riêng để bước sau biết phải dùng `PUT`.

Với ví dụ này, JSON gửi đi sẽ có dạng:

```json
{
  "name": "Nhà Hà Nội",
  "electricityPricePerKwh": 3500
}
```

Một chi tiết nối thẳng với bài MapStruct: **nếu đang sửa nhà và xóa trắng ô mô tả**, form hiện chuyển chuỗi trống thành `undefined`, nên trường `description` vắng trong JSON. Backend nhận `null` cho trường đó và mapper `IGNORE` giữ mô tả cũ. Vì vậy theo luồng hiện tại, **xóa trắng ô mô tả rồi lưu vẫn giữ mô tả đã lưu**. Đối chiếu đoạn dựng payload trong `SystemFormModal.tsx` và cấu hình `IGNORE` trong `modules/system/system/SystemMapper.java`.

### 4. Vì sao đã validate ở form rồi Backend vẫn kiểm tra?

Bạn có thể phân biệt bằng **ba tình huống**:

| Tình huống | Tầng quyết định và kết quả |
|---|---|
| Nhập tên phòng `"A"` trên UI | **Frontend** chặn vì form yêu cầu ít nhất 2 ký tự. Người dùng thấy lỗi ngay ở ô nhập. |
| Gửi tên phòng chỉ có khoảng trắng đến API | **Backend DTO** chặn bằng `@NotBlank`. HTTP trả `400 VALIDATION_ERROR`. |
| Nhập `"Phòng khách"` hợp lệ nhưng nhà đã có phòng cùng tên | **Backend Service** tra DB theo `systemId` và trả `409 SPACE_NAME_ALREADY_EXISTS`. |

Các ngưỡng thực tế cũng khác nhau. Tên phòng trên UI giới hạn **2–50 ký tự sau trim**, còn DTO Backend dùng `@NotBlank` và `@Size(max = 255)`. Giá điện ở form tối đa **500.000**, còn DTO System cho tới **1.000.000** và có thêm `@Digits` giới hạn phần thập phân. Vì vậy khi đề cập một ngưỡng lúc bảo vệ, hãy nói rõ đó là **quy tắc form** hay **quy tắc của API**. Đối chiếu `systemValidation.ts` với `CreateSpaceRequest.java` và `CreateSystemRequest.java`.

### Câu 6. name là string rồi thì tại sao còn cần validate?

“`string` mô tả kiểu dữ liệu. Chuỗi rỗng hay toàn khoảng trắng vẫn là `string`. Frontend kiểm giá trị để phản hồi ngay trên form, Backend kiểm lại request, còn Service tra DB để kiểm tra những quy tắc phụ thuộc dữ liệu thật, như tên phòng trùng trong cùng một nhà.”

## Frontend 2 · Từ lời gọi JavaScript đến phản hồi HTTP

Ở bài Controller, ta đã thấy Backend ghép HTTP method với đường dẫn rồi trả phản hồi. Bây giờ đọc **phía gửi request**. Mở `frontend/src/features/systems/api.ts` để thấy System + Space gọi API nào, rồi mở `frontend/src/services/axiosClient.ts` để xem token và lỗi HTTP được xử lý ở đâu.

### Kiến thức mới · API client chuyển lời gọi JavaScript thành HTTP

Khi nhìn một hàm trong `api.ts`, hãy đọc lần lượt bốn câu hỏi. **Dùng HTTP method gì? URL nào? Dữ liệu đi ở đường dẫn, query string hay body? Hàm trả lại gì cho bên gọi?**

Lấy nguyên hàm `getSpacesBySystemId` làm ví dụ:

```ts
export async function getSpacesBySystemId(
  systemId: string,
  params?: GetSpacesParams
): Promise<PageResponse<SpaceResponse>> {
  const response = await axiosClient.get<
    ApiResponse<PageResponse<SpaceResponse>>
  >(`/api/v1/systems/${systemId}/spaces`, { params });

  return response.data.data;
}
```

1. **`axiosClient.get(...)`** gửi HTTP `GET`.
2. **`systemId`** được chèn vào đường dẫn, nên Backend đọc bằng `@PathVariable UUID systemId`. Đây là ID của **nhà cha**.
3. **`{ params }`** là cấu hình Axios cho query string. Nếu truyền `{ page: 0, size: 50 }`, URL có đuôi `?page=0&size=50`. Spring Data đưa hai giá trị đó vào `Pageable`. Nếu có `q`, Controller đọc riêng bằng `@RequestParam`.
4. **`Promise<PageResponse<SpaceResponse>>`** cho biết hàm bất đồng bộ và kết quả thành công là một **trang phòng**. Phần bọc `ApiResponse` đã được gỡ trước khi trả cho bên gọi.

Cùng một `systemId` còn xuất hiện ở `createSpace(systemId, data)`. ID đi trên URL, còn `data` mang tên phòng và được gửi trong JSON body. Khi sửa phòng, `updateSpace(id, data)` dùng ID **phòng**, vì đường dẫn lúc đó là `/api/v1/spaces/{id}`.

### Vì sao lại viết response.data.data?

Hình dung `GET` danh sách phòng trả về HTTP `200` và body rút gọn như sau:

```json
{
  "success": true,
  "message": "Success",
  "data": {
    "content": [
      { "id": "space-id", "name": "Phòng khách" }
    ],
    "page": 0,
    "size": 50,
    "totalElements": 1,
    "totalPages": 1
  }
}
```

- `response` là object Axios trả về, có metadata HTTP như `status` và body tại `data`.
- `response.data` là **toàn bộ body HTTP**, gồm `success`, `message` và `data`.
- `response.data.data` là **payload bên trong ApiResponse**, ở đây chính là trang phòng.
- Khi hook nhận kết quả rồi đọc `res.content`, nó lấy được mảng phòng từ trang đó.

Với `DELETE` thành công, Controller trả `204 No Content` và body rỗng. Vì vậy `deleteSystem` và `deleteSpace` trả `Promise<void>`. Hai hàm chờ request hoàn tất để bên gọi biết xóa thành công, còn lỗi HTTP sẽ đi qua nhánh lỗi của Axios.

### Đủ 10 hàm trong api.ts và luồng sử dụng

| Hàm | Request HTTP | Dữ liệu và luồng sử dụng |
|---|---|---|
| `getSystems(params?)` | `GET /api/v1/systems` | Query `page`, `size`, `q`. Mở màn, tìm kiếm, chuyển trang hoặc làm mới số phòng trên thẻ nhà. |
| `getSystemById(id)` | `GET /api/v1/systems/{id}` | Lấy chi tiết một System. Khi chọn nhà trên `/systems`, thông tin thẻ đã có từ API danh sách. |
| `createSystem(data)` | `POST /api/v1/systems` | Gửi JSON body khi lưu form tạo nhà. Backend gán chủ từ danh tính đăng nhập. |
| `updateSystem(id, data)` | `PUT /api/v1/systems/{id}` | Gửi ID nhà trên URL và dữ liệu cập nhật trong body khi sửa System. |
| `deleteSystem(id)` | `DELETE /api/v1/systems/{id}` | Gửi ID nhà sau khi người dùng xác nhận xóa System. |
| `getSpacesBySystemId(systemId, params?)` | `GET /api/v1/systems/{systemId}/spaces` | ID nhà trên URL, phân trang hoặc tìm kiếm trong query. Tải danh sách phòng khi chọn hoặc đổi nhà. |
| `getSpaceById(id)` | `GET /api/v1/spaces/{id}` | Lấy chi tiết một phòng. Danh sách thẻ phòng dùng `getSpacesBySystemId`. |
| `createSpace(systemId, data)` | `POST /api/v1/systems/{systemId}/spaces` | ID nhà trên URL, tên phòng trong body. Dùng khi thêm phòng vào nhà đang chọn. |
| `updateSpace(id, data)` | `PUT /api/v1/spaces/{id}` | ID phòng trên URL, tên mới trong body. Dùng khi đổi tên phòng. |
| `deleteSpace(id)` | `DELETE /api/v1/spaces/{id}` | Gửi ID phòng khi xác nhận xóa. Thành công `204`, hoặc lỗi nghiệp vụ như `409` nếu còn phần cứng. |

### Kiến thức mới · Axios interceptor chạy ở đâu?

Trong `api.ts`, các hàm dùng instance `axiosClient`. Mở `frontend/src/services/axiosClient.ts` và nhìn đoạn `axios.create({ baseURL: import.meta.env.VITE_API_BASE_URL })`. Instance ghép base URL với đường dẫn do feature đưa vào. **Interceptor** là hàm được gọi trên đường **request đi ra** hoặc **response đi về**. Đây là chỗ xử lý những việc dùng chung, như gắn token, để từng hàm API chỉ tập trung vào đường dẫn và dữ liệu của mình.

```text
api.ts gọi axiosClient
    → request interceptor kiểm tra phiên và gắn Bearer token
    → Backend nhận HTTP request
    → response interceptor nhận kết quả hoặc lỗi
    → api.ts trả payload hoặc chuyển lỗi về bên gọi
```

#### Request interceptor · Header Bearer đi từ đâu?

1. Đọc `accessToken` và `sessionVersion` từ `useAuthStore.getState()`.
2. Nếu request đã được đánh dấu ID phiên và phiên hiện tại khác, hủy request cũ bằng `CanceledError`. Nếu đây là lượt đi bình thường, ghi `_sessionVersion` hiện tại vào cấu hình request.
3. Nếu có access token, gắn `Authorization: Bearer ...`. Bên Backend, `JwtAuthenticationFilter` đọc chính header này rồi đặt danh tính đã xác thực vào `SecurityContext`.

`sessionVersion` có ý nghĩa khi người dùng đăng xuất hoặc đổi tài khoản trong lúc request cũ đang chờ. Lần retry của request cũ có thể bị hủy thay vì chạy tiếp với danh tính mới.

#### Response interceptor · Khi nào 401 được thử lại?

1. Kiểm tra lỗi có status `401`, có cấu hình request gốc và request chưa được đánh dấu `_retried`. Chỉ nhánh đủ điều kiện mới đi tiếp. Code cũng kiểm tra phiên có đổi chưa và xử lý riêng tài khoản bị khóa hoặc lỗi từ login/refresh.
2. Đánh dấu `_retried = true` để request gốc được thử lại **tối đa một lần**. Nếu một request khác vừa làm mới token trong cùng phiên, thử lại bằng token mới đang có.
3. Nếu vẫn cần refresh, `refreshAccessToken(sessionVersion)` gửi refresh token đến API refresh. Các request cùng phiên chờ chung `pendingRefresh.promise`, nên nhiều `401` phát sinh gần nhau có thể dùng cùng một lần xin token.
4. Khi refresh thành công, lưu access token mới nếu phiên vẫn là phiên cũ, rồi gửi lại request gốc qua `axiosClient`. Nếu refresh thất bại, code dọn phiên đang còn tương ứng và trả lỗi về bên gọi.

Ví dụ hai request danh sách cùng dùng access token hết hạn. Request thứ nhất có thể bắt đầu refresh, request thứ hai chờ chung promise. Nếu `401` thứ hai về sau khi token đã đổi, nó có thể dùng token mới để retry luôn. `_retried` chặn việc gửi lại vô hạn nếu server tiếp tục trả `401`.

### Phân biệt lỗi HTTP 400, 401 và 409 ở phía gọi

| Kết quả | Đọc ở đâu trong Axios? | Ý nghĩa trong B04/F03 |
|---|---|---|
| `400` do validation | `error.response.status`, `error.response.data.code` và `error.response.data.errors` | Mã cấp ngoài là `VALIDATION_ERROR`. Mã của từng trường, chẳng hạn `SYSTEM_NAME_REQUIRED`, nằm trong `errors[].message`. |
| `401` | `error.response.status` | Axios client xem đây có phải trường hợp được refresh phiên và retry hay không. |
| `409` do nghiệp vụ | `error.response.status` và `error.response.data.code` | Mã như `SPACE_HAS_CONTROLLERS` hoặc `SPACE_HAS_DEVICES` nằm ở cấp ngoài. Response interceptor trả lỗi về feature để xử lý theo tình huống cụ thể. |

Ví dụ xóa phòng còn Gateway đã claim. Backend trả `409 SPACE_HAS_CONTROLLERS`, `deleteSpace` nhận lỗi từ Axios và lỗi đến bên gọi. Đây là đầu vào để phần UI chọn cảnh báo đúng. Nếu xóa thành công, `deleteSpace` hoàn tất mà không có payload để bóc.

### Câu 7. Khi nào sao chép response.data.data, khi nào chỉ await?

Hàm đọc, tạo hoặc sửa nhận `ApiResponse<T>`, nên trả `response.data.data` để phía gọi lấy thẳng DTO hoặc trang dữ liệu. Hàm xóa trả `204`, nên chỉ `await` request và để bên gọi xử lý nhánh thành công hoặc lỗi.

## Frontend 3 · Từ nhà được chọn đến dữ liệu phòng

Hai Hook trả lời ba câu của màn `/systems`. **Nhà nào đang được chọn? Khi nào phải gọi lại API? Sau khi API trả về thì giao diện cần đổi gì?** Đọc chúng cùng nhau để thấy sản phẩm của Hook nhà trở thành đầu vào của Hook phòng.

### Mở những file nào?

| File | Vai trò |
|---|---|
| `frontend/src/features/systems/hooks/useSystems.ts` | Quản lý danh sách nhà, nhà đang chọn, tìm kiếm, phân trang và thao tác lưu/xóa nhà. |
| `frontend/src/features/systems/hooks/useSpaces.ts` | Nhận ID nhà đang chọn, tải phòng, xử lý lưu/xóa phòng và chuẩn bị dữ liệu cảnh báo `409`. |
| `frontend/src/features/systems/utils/systemValidation.ts` | Kiểm tra giá trị form. Hai form modal gọi utility này trước khi chuyển dữ liệu qua `onSave`. |
| `frontend/src/features/systems/api.ts` | Hai Hook gọi file này khi cần đọc hoặc ghi qua HTTP. |
| `frontend/src/features/systems/SystemsPage.tsx` | Gọi hai Hook, nối chúng bằng `activeSystemId` rồi dùng object trả về để render. |

**Logic và render nằm ở đâu?** Hai Hook gọi API, tính dữ liệu dẫn xuất, quản lý state và trả **object gồm giá trị và hàm xử lý**. JSX nằm trong `SystemsPage`, `SystemCard`, `SpaceCard` và các modal. Ví dụ, Hook trả `loading`. Trang nhìn thêm độ dài danh sách để quyết định hiện trạng thái tải hay tiếp tục hiển thị các thẻ đang có.

### Kiến thức mới · Khi nào đọc useState, useEffect, useCallback và useMemo?

| Hook React | Vai trò cụ thể trong F03 |
|---|---|
| `useState` | Giữ dữ liệu qua các lần render. Ví dụ `activeSystemId` giữ ID nhà người dùng đã chọn. |
| `useEffect` | Đồng bộ danh sách với điều kiện hiện tại. Effect của `useSystems` theo `[page, searchQuery]`. Effect của `useSpaces` theo `[activeSystemId]`. |
| `useCallback` | Giữ tham chiếu của hàm giữa các lần render khi các dependency chưa đổi. Ví dụ `saveSpace` phụ thuộc `activeSystemId` vì nhánh tạo phải biết đang thêm phòng vào nhà nào. |
| `useMemo` | Tính và có thể dùng lại một **giá trị**, ví dụ object `activeSystem` tìm từ danh sách nhà. |

State danh sách nhà và phòng thuộc màn hình hiện tại. Danh tính và token dùng chung nằm ở auth store, Axios đọc chúng như bài API Client đã trình bày.

### useSystems · 8 state và lý do giữ từng state

| State | Ban đầu | Vì sao cần giữ? |
|---|---|---|
| `systems` | `[]` | Chứa nhà trên trang kết quả hiện tại để dựng `SystemCard`. |
| `activeSystemId` | `null` | Ghi nhớ nhà đang chọn. ID quyết định thẻ nào sáng lên và Hook phòng phải tải nhà nào. |
| `loading` | `true` | Màn hình sẽ tải nhà ngay khi mở. Trang dùng cờ để hiện trạng thái tải và khóa thao tác phân trang khi đang chờ. |
| `error` | `null` | Giữ thông báo nếu tải danh sách thất bại để trang hiện banner lỗi. |
| `searchQuery` | `''` | Giữ nội dung ô tìm kiếm và điều kiện gửi API. |
| `page` | `0` | Giữ trang đang xem. API đếm từ `0`, giao diện hiện `page + 1`. |
| `totalPages` | `1` | Xác định có cần bộ phân trang và khi nào phải khóa nút sang trang sau. |
| `totalElements` | `0` | Tổng số nhà khớp điều kiện trên mọi trang. `systems.length` chỉ là số nhà đang có trong mảng của trang hiện tại. |

#### Vì sao activeSystem được tính từ ID và mảng?

```ts
const activeSystem = useMemo(() => {
  return systems.find((s) => s.id === activeSystemId) || null;
}, [systems, activeSystemId]);
```

`activeSystemId` là lựa chọn được lưu. `activeSystem` là object **được suy ra** để đọc tên, mô tả và điền tên nhà vào form thêm phòng. Ví dụ, sửa tên nhà cập nhật `systems`. Phép tìm chạy lại và lấy tên mới từ chính mảng đó. Nếu lưu thêm object `activeSystem` ở một state riêng, sẽ phải đồng bộ hai bản dữ liệu sau mỗi lần sửa hoặc tải lại. `useMemo` giúp React dùng lại kết quả tính khi mảng và ID chưa thay đổi.

### useSystems · Toàn bộ hàm và luồng sử dụng

| Hàm hoặc khối code | Xử lý gì? | Phục vụ luồng nào? |
|---|---|---|
| `useEffect` và `loadData()` | Gọi `getSystems` với 10 nhà/trang. Cập nhật danh sách, tổng số trang và phần tử. Giữ ID cũ nếu còn trong kết quả, nếu mất thì chọn nhà đầu tiên, mảng rỗng thì đặt `null`. Cleanup bỏ qua kết quả effect cũ. | Mở màn, tìm kiếm, chuyển trang. |
| `fetchSystems(currentPage = 0, query = '')` | Tải theo trang và từ khóa được truyền vào. Tương tự effect, cập nhật danh sách, metadata và lựa chọn. Hàm này còn gọi `setPage(res.page)`. Trả ra ngoài dưới tên `refetch`. | Làm mới hoặc tải lại sau thay đổi. |
| `selectSystem(id)` | Đặt `activeSystemId`. Effect của Hook phòng sẽ đọc ID mới. | Bấm thẻ nhà. |
| `searchSystems(q)` | Đổi từ khóa và đưa trang về `0` để bắt đầu từ trang đầu của kết quả mới. | Gõ vào ô tìm nhà. |
| `changePage(newPage)` | Đổi trang. Effect đọc lại với từ khóa hiện tại. | Bấm trang trước hoặc sau. |
| `saveSystem(data, editId?)` | Có `editId` thì gọi `PUT` và dùng `map` thay đúng thẻ. Khi tạo thì gọi `POST`, tải trang đầu theo từ khóa hiện tại rồi đặt ID vừa tạo làm lựa chọn. | Tạo hoặc sửa nhà. |
| `removeSystem(id)` | Chờ API xóa thành công rồi tải lại với `page` và `searchQuery` hiện tại. | Xóa cả nhà. |

**Hai đường tải gần giống nhau, nhưng được gọi từ hai chỗ.** `loadData()` nằm trong effect và tự chạy theo dependency. `fetchSystems()` để bên gọi chủ động tải. Cả hai dùng `loading` và `error` cho vòng đời request danh sách. Khi đọc luồng, hãy xác định **ai đã gọi hàm** trước khi kết luận request mang trang và từ khóa nào.

**Chi tiết khi làm mới.** `removeSystem()` truyền rõ `fetchSystems(page, searchQuery)`. Trong khi đó, `SystemsPage` gọi `refetchSystems()` không đối số ở nút Làm mới và sau khi thêm/xóa phòng. Lời gọi trực tiếp đó dùng trang `0`, từ khóa rỗng. Nó không gọi setter để xóa nội dung ô tìm kiếm. Khi demo với bộ lọc đang bật, hãy nhìn request và các đối số trước khi nói thao tác có giữ bộ lọc hay không.

### useSpaces · 7 state và lý do giữ từng state

`useSpaces(activeSystemId)` nhận lựa chọn từ Hook nhà. Trang vì thế có một nguồn ID chung cho cả thẻ được chọn lẫn dữ liệu phòng.

| State | Ban đầu | Vì sao cần giữ? |
|---|---|---|
| `spaces` | `[]` | Danh sách phòng để dựng `SpaceCard`. |
| `loading` | `false` | Lúc đầu chưa có ID nhà để gọi API phòng. Khi bắt đầu request, Hook bật cờ tải. |
| `error` | `null` | Giữ lỗi **tải danh sách phòng** cho banner của trang. |
| `conflictModalOpen` | `false` | Điều khiển hộp thoại phần cứng sau lỗi xóa `409`. |
| `conflictedSpaceName` | `''` | Giữ tên căn phòng vừa xóa thất bại để câu cảnh báo có ngữ cảnh. |
| `conflictReason` | `SPACE_HAS_CONTROLLERS` | Phân biệt Gateway và Device để modal chọn hướng dẫn tương ứng. |
| `conflictMessage` | `''` | Giữ phần thông báo chi tiết do Backend trả về. |

### useSpaces · Toàn bộ hàm và luồng sử dụng

| Hàm hoặc khối code | Xử lý gì? | Phục vụ luồng nào? |
|---|---|---|
| `useEffect` và `loadSpacesData(sysId)` | Khi có ID, tải trang đầu với tối đa 50 phòng. Khi ID là `null`, xóa mảng phòng. Cleanup ngăn lần tải cũ cập nhật state sau khi đổi nhà. | Mở màn, chọn hoặc đổi nhà. |
| `fetchSpaces(sysId)` và `refetch()` | Nhận ID và tải lại phòng theo yêu cầu. `refetch()` chỉ gọi `fetchSpaces` nếu có nhà đang chọn. | Nút Làm mới và đường tải chủ động. |
| `saveSpace(data, editId?)` | Kiểm tra có nhà đang chọn. Tạo thì gửi ID nhà, nhận phòng mới và thêm bằng `[...prev, created]`. Sửa thì gửi ID phòng và dùng `map` cập nhật mục tương ứng. | Thêm phòng hoặc đổi tên phòng. |
| `removeSpace(space)` | Xóa xong thì dùng `filter` bỏ mục theo ID và trả `true`. Gặp `409` thì giữ phòng, bật cảnh báo và trả `false`. Lỗi khác được ném cho trang. | Xóa phòng, gồm nhánh thành công và nhánh xung đột. |
| `closeConflictModal()` | Tắt modal và dọn tên phòng, thông báo. Lần mở tiếp theo gán lại mã xung đột. | Đóng cảnh báo sau khi xóa bị chặn. |

Các phép `map`, `filter` và `[...prev, created]` tạo một mảng mới từ state trước. Dạng `setSpaces(prev => ...)` lấy mảng hiện tại tại thời điểm React áp dụng cập nhật. Nhìn phép biến đổi bạn có thể nhận ra ngay thao tác đang **thay một mục**, **bỏ một mục** hay **thêm một mục**.

#### Đọc sâu removeSpace · true, false và lỗi ném ra dẫn tới UI nào?

1. **`true`.** Backend đã chấp nhận xóa. Hook bỏ phòng khỏi mảng. Trang báo thành công, đóng xác nhận và tải lại danh sách nhà để cập nhật số phòng.
2. **`false`.** Đây là nhánh `409` đã được Hook xử lý. Hook giữ phòng, lưu tên phòng, mã và thông báo rồi mở `HardwareConflictModal`. Trang đóng xác nhận. Code nhận riêng `SPACE_HAS_DEVICES`, còn các mã khác đi vào nhánh cảnh báo Gateway.
3. **Ném lỗi.** Ví dụ mất mạng hoặc `500`. Hook chuyển lỗi lên để `SystemsPage` bắt và hiện `toast.error(...)`.

Nhìn vào `error` của Hook sẽ thấy đó là lỗi **tải danh sách**. Lỗi khi **xóa** đi theo hợp đồng ba nhánh ở trên. Lỗi khi **lưu** có thể đi ngược lại form để form hiện `serverError`.

### Câu 8. Đổi nhanh từ Nhà A sang Nhà B, request A trả chậm hơn thì sao?

1. `selectSystem(B)` đổi `activeSystemId`. Trang render lại và đưa ID B vào `useSpaces`.
2. React chạy cleanup của lần A, đặt biến cục bộ `isMounted` của **chính lần đó** thành `false`. Effect mới tải B với biến riêng.
3. A trả muộn thì chạm `if (!isMounted) return` trước `setSpaces`. Nhánh `catch` cũng kiểm cờ, và `finally` chỉ tắt loading khi cờ còn đúng. Kết quả cũ vì thế không ghi đè dữ liệu hoặc trạng thái tải của lần mới.

Cleanup **bỏ qua kết quả cũ**, còn request HTTP A vẫn có thể hoàn tất. Chỗ kiểm cờ này nằm trong đường tải tự động của effect. `fetchSpaces` dùng cho Làm mới là một đường tải riêng. Ở `useSystems` cũng có cleanup tương tự cho effect phụ thuộc trang và từ khóa.

## Frontend 4 · Một cú bấm gọi thành thao tác gì?

Các component của bài nằm trong `frontend/src/features/systems/components/`. Ở tầng Hook ta đã biết state nằm đâu. Sang đây ta xem **dữ liệu đi vào thẻ bằng props, callback nào chạy khi bấm nút, và vì sao có hai hộp thoại xóa khác nhau**.

### Kiến thức mới · Props mang dữ liệu xuống, callback báo thao tác lên

Trong `SystemsPage.tsx`, tìm `systems.map(...)`. Trang tạo một thẻ cho mỗi nhà:

```tsx
<SystemCard
  key={system.id}
  system={system}
  isActive={system.id === activeSystemId}
  onSelect={selectSystem}
  onEdit={handleOpenEditSystem}
  onDelete={handlePromptDeleteSystem}
/>
```

- **`system` và `isActive`** là dữ liệu từ trang. Thẻ đọc tên, mô tả, số phòng, ngày tạo, giá điện và hiển thị trạng thái **Đang chọn** khi `isActive` đúng.
- **`onSelect`, `onEdit`, `onDelete`** là các hàm trang truyền vào. Bấm thân thẻ thì thẻ gọi `onSelect(system.id)`. Nhìn chỗ gắn props sẽ thấy hàm nhận thao tác là `selectSystem` trong Hook.
- **`key={system.id}`** giúp React nhận diện phần tử trong danh sách khi có thêm, bớt hoặc thay đổi. Component đọc ID từ prop `system`.

Khi cần lần theo một thao tác, mở **chỗ component gọi callback**, rồi quay về **chỗ trang gắn hàm vào callback**. Ví dụ `onDelete(system.id)` gặp `handlePromptDeleteSystem`. Vì vậy cú bấm đầu tiên chỉ mở bước xác nhận ở trang.

### Hai thẻ và từng handler

| Component | Bấm thân thẻ | Bấm nút Sửa | Bấm nút Xóa |
|---|---|---|---|
| `SystemCard.tsx` | Gọi `onSelect(system.id)` để **chọn nhà**. | Gọi `onEdit(system)`. Trang cần cả object để điền tên, mô tả và giá vào form. | Gọi `onDelete(system.id)`. Trang tìm nhà theo ID để lấy tên cho hộp thoại. |
| `SpaceCard.tsx` | Gọi `handleCardClick()`. Hàm dùng `navigate(...)` để mở `/devices?spaceId=...` và đưa người dùng sang màn thiết bị của phòng. | Gọi `onEdit(space)` để mở form đổi tên. | Gọi `onDelete(space)`. Trang giữ cả ID và tên phòng để xác nhận và báo xung đột. |

Hai thẻ có `role="button"`, `tabIndex={0}` và handler `onKeyDown` cho Enter hoặc Space. Khi đọc các nút lồng trong thẻ, cần phân biệt sự kiện bàn phím với sự kiện **click** được giải thích ngay bên dưới.

### Kiến thức mới · Vì sao cụm nút gọi stopPropagation()?

Thẻ là phần tử cha có `onClick`, nút Sửa và Xóa nằm bên trong. Khi bấm nút, sự kiện click có thể lan lên phần tử cha. Cơ chế này gọi là **event bubbling**. Nếu click tiếp tục lên thân `SpaceCard`, một lần bấm Sửa có thể vừa mở form, vừa kích hoạt chuyển trang thiết bị.

Dự án dừng nó tại `div` bao cụm nút:

```tsx
<div onClick={(e) => e.stopPropagation()}>
  <button type="button" onClick={() => onEdit(space)}>
    {/* Nút sửa */}
  </button>
</div>
```

Thứ tự là **nút gọi `onEdit(space)` → click lan tới `div` bao nút → `stopPropagation()` dừng ở đó**. Handler click của thân thẻ không chạy cho thao tác đó. Với `SystemCard`, cùng cách này giúp bấm nút Sửa, hoặc bấm biểu tượng Con mắt / Sao chép ở phần hiển thị `rescuePin` (`showPin`, `copiedPin`), mà không đồng thời đổi nhà đang chọn.

`stopPropagation()` xử lý **lan truyền sự kiện**. `preventDefault()` đã gặp ở submit của form xử lý **hành vi mặc định của trình duyệt**, chẳng hạn việc submit HTML thông thường. Hai phương thức giải quyết hai việc khác nhau.

### Hai chi tiết về Gateway để nói đúng khi demo

- **`controllersCount > 0`** là cách `SpaceCard` suy ra phòng **có Gateway gắn vào** và hiển thị số lượng. Đây không phải dữ liệu trạng thái online. Điều kiện chặn xóa thuộc Service và xét trạng thái claim.
- **`+ Gán Hub`** chỉ có khi phòng chưa có Gateway **và** component cha truyền `onClaimHub`. `SystemsPage` hiện truyền `onEdit` và `onDelete` cho `SpaceCard`. Trên màn này, nhánh nút Gán Hub vì thế không xuất hiện. Có thể đối chiếu khai báo prop tùy chọn trong `SpaceCard.tsx` và đoạn `spaces.map(...)` trong trang.

### Hai form modal dùng chung cho tạo và sửa

| Component | Khi mở form tạo | Khi mở form sửa | Khi bấm lưu |
|---|---|---|---|
| `SystemFormModal` | Tên và mô tả rỗng. Giá điện điền chuỗi `"2500"`. `rescuePin` để trống (placeholder gợi ý tự sinh ngẫu nhiên). | Effect nạp tên, mô tả, giá điện từ `editingSystem`, riêng `rescuePin` vẫn đặt `''` (placeholder `•••••• (để trống nếu giữ nguyên)`). | Kiểm tra 4 trường, dựng payload (chỉ gửi `rescuePin` nếu có nhập) và gọi `onSave(data, editingSystem?.id)`. |
| `SpaceFormModal` | Tên rỗng. Nếu nhận `systemName` thì hiện tên nhà sẽ chứa phòng. | Effect nạp tên cũ từ `editingSpace`. | Kiểm tra, trim tên và gọi `onSave(data, editingSpace?.id)`. |

**Controlled input** là ô nhập có giá trị do state điều khiển. Ví dụ ô tên phòng dùng `value={name}` và `onChange` gọi `setName(e.target.value)`. Khi mở form sửa, effect gọi `setName(editingSpace.name)`, React hiển thị tên cũ ngay trong ô. Khi người dùng sửa lại, form dọn lỗi validation đã hiện ở ô đó. Khi mở lại modal, effect khởi tạo giá trị phù hợp và xóa lỗi cũ.

Mở `handleSubmit` và để ý các state đi cùng thao tác lưu:

| State | Dùng ở đâu? |
|---|---|
| `errors` | Hiện lỗi theo từng ô. Nếu validation thất bại, handler dừng trước `onSave`. |
| `isSubmitting` | Bật trạng thái chờ trên nút Lưu trong lúc đợi `onSave` và tắt trong `finally`. |
| `serverError` | Hiện thông báo nếu lưu thất bại. Khi gọi `onSave` thành công, form gọi `onClose()`. |

Hai form hiển thị lỗi từ nhánh `catch`. `SystemFormModal` ưu tiên thông báo trong body lỗi Axios. `SpaceFormModal` hiện đọc `err.message` nếu nhận object `Error`. Vì vậy thông báo chi tiết trên hai form có thể khác nhau dù Backend cùng trả mã lỗi nghiệp vụ.

### Hai hộp thoại khi xóa xuất hiện ở hai thời điểm

| Hộp thoại | Trạng thái mở đến từ đâu? | Nút bên trong làm gì? |
|---|---|---|
| **Xác nhận xóa** trong `SystemsPage` | Người dùng bấm Xóa trên thẻ. Callback ghi `deleteTarget` với tên và loại đối tượng. Modal mở trước request để người dùng xác nhận. | `Đồng ý xoá` gọi `handleConfirmDelete`. `Huỷ bỏ` dọn `deleteTarget` khi không trong lúc xóa. |
| `HardwareConflictModal.tsx` | Sau khi Backend trả `409`, `useSpaces` đưa tên phòng, mã và thông báo vào state. Trang truyền `isOpen`, `spaceName`, `conflictCode`, `conflictMessage` và `onClose` xuống. | Nội dung hướng dẫn theo `SPACE_HAS_CONTROLLERS` hoặc `SPACE_HAS_DEVICES`. Nút `Đã hiểu` gọi `onClose`. Muốn thử xóa lại thì người dùng bắt đầu một thao tác mới. |

`HardwareConflictModal` có phần hiển thị mã `409 CONFLICT` và chỉ hiện dòng chi tiết khi `conflictMessage` có nội dung. Điều kiện để được xóa vẫn do Backend quyết định khi request chạy.

### Câu 9. Bấm xóa trên thẻ phòng thì API đã được gọi chưa?

“Thẻ báo cho trang qua `onDelete(space)`. Trang lưu phòng vào `deleteTarget` để hiện xác nhận. Khi người dùng bấm Đồng ý, trang mới gọi `removeSpace`. Nếu Backend chặn bằng `409`, Hook đưa mã lỗi về để hiện hộp thoại giải thích vì sao phòng chưa được xóa.”

## Frontend 5 · Trang điều phối và ba luồng demo

Mở `frontend/src/routes/index.tsx` để thấy route `/systems` trỏ đến `SystemsPage`. Sau đó mở `frontend/src/features/systems/SystemsPage.tsx` và đọc theo thứ tự **đầu vào từ hai Hook → state riêng của trang → các handler → JSX**. Khi đã định vị được bốn phần, dùng các kịch bản cuối bài để đi từ UI xuống Backend và quay lại UI.

### 1. Trang nối hai Hook bằng activeSystemId

Đầu `SystemsPage` gọi `useSystems()`, lấy `activeSystemId`, rồi gọi `useSpaces(activeSystemId)`. Có thể đọc đoạn khai báo rút gọn như sau:

```tsx
const {
  systems,
  activeSystemId,
  activeSystem,
  loading: systemsLoading,
  refetch: refetchSystems,
} = useSystems();

const {
  spaces,
  loading: spacesLoading,
  refetch: refetchSpaces,
} = useSpaces(activeSystemId);
```

Cú pháp `loading: systemsLoading` là **đổi tên biến khi lấy từ object**. Hook vẫn trả key `loading`, còn trang đặt hai tên khác nhau để theo dõi riêng cột nhà và cột phòng. Điều tương tự áp dụng với `error` và `refetch`.

Đây là điểm nối chính. Khi ID được chọn đổi, trang render lại với ID mới và effect của Hook phòng chạy theo ID đó. Khi cần hiển thị tên nhà, trang dùng `activeSystem`. Khi cần tải dữ liệu theo nhà, Hook dùng `activeSystemId`.

### 2. Vì sao trang giữ 6 state riêng?

| State | Ban đầu | Dùng cho việc gì? |
|---|---|---|
| `isSystemModalOpen` | `false` | Quyết định form System đang mở hay đóng. |
| `editingSystem` | `null` | Quyết định form System đang tạo mới hay sửa một nhà cụ thể. Khi sửa, object này cung cấp giá trị điền sẵn. |
| `isSpaceModalOpen` | `false` | Quyết định form Space đang mở hay đóng. |
| `editingSpace` | `null` | Giữ phòng đang sửa. Khi tạo, đặt `null` để form mở với tên rỗng. |
| `deleteTarget` | `null` | Giữ đối tượng đang chờ xác nhận. `type` phân biệt `SYSTEM` và `SPACE`, `id`/`name` xác định đối tượng, `item` giữ DTO phòng cho nhánh xóa Space. |
| `isDeleting` | `false` | Theo dõi request xóa đang chờ để nút Đồng ý hiện loading và nút Hủy bị khóa. |

Có hai câu hỏi độc lập với mỗi form: **“form có đang mở không?”** và **“nếu mở thì đang tạo hay sửa bản ghi nào?”**. Cặp `isSystemModalOpen` và `editingSystem` trả lời được cả hai. Ví dụ `editingSystem = null` dùng được khi form đóng và khi form đang mở để tạo. Với hộp thoại xác nhận, chỉ cần `deleteTarget !== null` để biết có mục đang chờ xác nhận hay không.

`conflictModalOpen` và nội dung xung đột nằm ở `useSpaces` vì chúng phát sinh từ kết quả `removeSpace`. Trang nhận và truyền xuống `HardwareConflictModal`. Lỗi trong form và `isSubmitting` nằm ở từng form vì chúng gắn với lần nhập và lưu của form đó.

### 3. Tất cả 7 handler được đặt tên trong SystemsPage

| Handler | Xử lý theo thứ tự | Phục vụ luồng nào? |
|---|---|---|
| `handleOpenCreateSystem()` | Đặt `editingSystem = null` rồi mở form System. | Bấm Thêm hệ thống hoặc nút tạo nhà đầu tiên. |
| `handleOpenEditSystem(system)` | Giữ object nhà được chọn để sửa rồi mở form System. | Bấm Sửa trên `SystemCard`. |
| `handleOpenCreateSpace()` | Đặt `editingSpace = null` rồi mở form Space. | Bấm Thêm không gian hoặc nút tạo phòng đầu tiên trong nhà được chọn. |
| `handleOpenEditSpace(space)` | Giữ object phòng đang sửa rồi mở form Space. | Bấm Sửa trên `SpaceCard`. |
| `handlePromptDeleteSystem(id)` | Tìm nhà trong mảng hiện tại để lấy tên. Tìm thấy thì đặt `deleteTarget` với loại `SYSTEM`. | Bấm Xóa trên thẻ nhà và mở xác nhận. |
| `handlePromptDeleteSpace(space)` | Đặt `deleteTarget` với loại `SPACE`, ID, tên và cả object phòng. | Bấm Xóa trên thẻ phòng và mở xác nhận. |
| `handleConfirmDelete()` | Nếu có mục xác nhận, bật `isDeleting`, chọn hàm xóa theo `type`, xử lý kết quả, rồi tắt cờ trong `finally`. | Bấm Đồng ý trong hộp thoại xác nhận. |

Ngoài các handler được đặt tên, JSX còn gắn callback trực tiếp vào các chỗ sau:

| Chỗ gắn callback | Công việc |
|---|---|
| Nút **Làm mới** | Gọi `refetchSystems()` và `refetchSpaces()`. Nút bị khóa khi một trong hai danh sách đang tải. |
| Ô tìm nhà | Dùng `value={searchQuery}` và gọi `searchSystems(e.target.value)` khi nhập. Hook đưa trang về `0` và tải theo từ khóa. |
| Nút trang trước/sau | Gọi `changePage(page - 1)` hoặc `changePage(page + 1)`. |
| `SystemFormModal.onSave` | Chờ `saveSystem(data, editId)` rồi hiện toast tương ứng tạo hoặc sửa. Form tự gọi `onClose` sau khi callback hoàn tất. |
| `SpaceFormModal.onSave` | Chờ `saveSpace(data, editId)` rồi hiện toast. Nếu **tạo mới**, gọi thêm `refetchSystems()` vì số phòng của nhà đã đổi. |
| Callback đóng form và modal | Đóng form bằng cờ của trang. Dọn `deleteTarget` khi hủy xác nhận. Đóng xung đột bằng `closeConflictModal` của Hook. |

### 4. Đọc chậm handleConfirmDelete

1. **Chuẩn bị.** Nếu `deleteTarget` rỗng thì thoát. Nếu có, bật `isDeleting`.
2. **Xóa nhà.** Với `type === 'SYSTEM'`, gọi `removeSystem(id)`. Hook xóa rồi tải lại danh sách nhà. Trang hiện toast thành công và dọn `deleteTarget`.
3. **Xóa phòng thành công.** Với `type === 'SPACE'` và có `item`, gọi `removeSpace(item)`. Nếu nhận `true`, trang báo thành công, đóng xác nhận rồi gọi `refetchSystems()` để số phòng bên trái cập nhật.
4. **Xóa phòng bị chặn.** Nếu `removeSpace()` trả `false`, Hook đã chuẩn bị hộp thoại phần cứng. Trang chỉ dọn `deleteTarget` để đóng xác nhận. Thẻ phòng vẫn còn.
5. **Lỗi khác.** Nếu lỗi được ném lên, `catch` lấy thông báo từ body nếu có và hiện `toast.error(...)`. `finally` luôn tắt `isDeleting`.

Mấu chốt khi demo là **bấm Xóa trên thẻ chỉ mở xác nhận**. `DELETE` bắt đầu từ nút Đồng ý. Luồng nhà và luồng phòng dùng chung hộp thoại, còn nhánh riêng được chọn nhờ `deleteTarget.type`.

### 5. JSX dựa vào state nào để render?

| Khu vực | Dữ liệu và điều kiện |
|---|---|
| Thanh trên cùng | Hiện nút Làm mới và Thêm hệ thống. `systemsLoading || spacesLoading` điều khiển việc khóa nút Làm mới và biểu tượng xoay. |
| Bốn ô thống kê | Tổng System lấy `totalElements` của kết quả tìm kiếm hiện tại. Tên nhà lấy `activeSystem?.name`. Số phòng lấy `spaces.length`. Số Gateway lấy `totalGatewaysInSystem`. |
| Banner lỗi | Hiện khi `systemsError || spacesError` có giá trị. Nếu cả hai có lỗi, biểu thức đang ưu tiên thông báo lỗi System. |
| Cột nhà · đang tải | Hiện spinner khi `systemsLoading && systems.length === 0`. Nếu đã có thẻ, trang có thể tiếp tục hiển thị chúng trong lúc request mới chạy. |
| Cột nhà · rỗng hoặc có dữ liệu | Mảng rỗng thì phân biệt “Không tìm thấy hệ thống nào” khi có từ khóa và “Chưa có hệ thống nào” khi chưa tìm. Có dữ liệu thì `systems.map(...)` dựng thẻ và đánh dấu `isActive` theo ID. |
| Phân trang nhà | Chỉ hiện khi `totalPages > 1`. In `page + 1` cho người dùng. Khóa nút trước tại trang `0`, khóa nút sau ở trang cuối, và khóa cả hai khi đang tải. |
| Cột phòng · chưa có nhà | Khi `activeSystem` rỗng, hiện “Chưa chọn hệ thống”. |
| Cột phòng · đã có nhà | Hiện tên, mô tả và nút Thêm không gian. Spinner chỉ hiện khi đang tải và mảng phòng rỗng. Khi rỗng thì có nút tạo phòng đầu tiên. Có dữ liệu thì `spaces.map(...)` dựng thẻ. |
| Các modal cuối trang | Hai form nhận cờ mở và object đang sửa. Xác nhận mở theo `deleteTarget`. Cảnh báo phần cứng mở theo state từ `useSpaces`. |

**`totalGatewaysInSystem` là dữ liệu dẫn xuất**, tính bằng `spaces.reduce((acc, sp) => acc + (sp.controllersCount || 0), 0)` bên trong `useMemo([spaces])`. Nó cộng số Gateway gắn với các phòng **đang được tải trong mảng**. Hook hiện chỉ lấy trang đầu tối đa 50 phòng, nên số này và `spaces.length` phản ánh dữ liệu phòng đang tải. `SystemCard.spacesCount` là số phòng do Backend đếm cho System. Hai con số đến từ hai response khác nhau.

### Luồng 1. Mở màn và chọn nhà

1. **Đi từ UI.** Vào `/systems`. `SystemsPage` gọi `useSystems` và `useSpaces(activeSystemId)`. Ban đầu ID nhà là `null`, nên phía phòng chưa có ID để gọi API.
2. **Theo request nhà.** Effect của `useSystems` gọi `getSystems`. Axios dựng `GET /api/v1/systems`, gắn token và gửi. `SystemController.getSystems` lấy danh tính, chuyển tham số cho Service. Service lọc theo chủ, đếm phòng theo lô, rồi trả `200` với trang DTO.
3. **Theo state quay lại.** Hook đặt danh sách và chọn nhà đầu tiên nếu chưa có lựa chọn hợp lệ. Trang nhận ID đó và truyền cho `useSpaces`. Effect phòng gọi `GET /api/v1/systems/{systemId}/spaces`. Backend kiểm quyền trên nhà cha, lấy trang phòng, đếm Gateway và Device rồi trả `200`.
4. **Tập demo.** Chuẩn bị hai nhà có bộ phòng khác nhau. Mở Network, chọn Nhà A rồi Nhà B, chỉ ID thay đổi trong đường dẫn GET và nhìn cột phòng đổi theo. Nếu đổi quá nhanh, nhắc lại cleanup của effect bỏ qua kết quả từ lần chọn cũ.

### Luồng 2. Tạo nhà hoặc thêm phòng

1. **Mở form.** Nút thêm chạy `handleOpenCreateSystem` hoặc `handleOpenCreateSpace`. Handler đặt object đang sửa thành `null` để form khởi tạo dữ liệu tạo mới.
2. **Theo form và Hook.** Form validate và chuẩn hóa payload, gọi `onSave`, trang chuyển tiếp sang `saveSystem` hoặc `saveSpace`. Hai lời gọi tạo dùng `POST` vì không nhận `editId`.
3. **Tạo nhà.** `POST /api/v1/systems` gửi tên, mô tả, giá điện và `rescuePin` nếu có. Backend gán chủ từ danh tính người gọi, kiểm tra trùng tên theo chủ, tự sinh `rescuePin` 6 số mạnh nếu bỏ trống, lưu rồi trả `201`. Hook tải lại danh sách và đặt ID vừa tạo làm lựa chọn; `SystemCard` hiển thị ngay mã PIN vừa nhận (ẩn mặc định dưới dạng `••••••`).
4. **Thêm phòng.** `POST /api/v1/systems/{systemId}/spaces` gửi ID nhà trên URL và tên trong body. Backend tìm nhà cha, kiểm quyền, tra trùng tên trong nhà, lưu và trả `201`. Hook thêm DTO mới vào cột phòng. Trang tải lại danh sách nhà để cập nhật `spacesCount`.
5. **Tập demo.** Thêm phòng `"Phòng khách"` và quan sát thẻ mới, số phòng tăng, status `201`. Thử tạo lại tên `"phòng khách"` trong cùng nhà để quan sát response `409 SPACE_NAME_ALREADY_EXISTS`. Một nhà khác có thể dùng cùng tên phòng vì kiểm tra trùng có phạm vi theo System.

### Luồng 3. Xóa phòng bị chặn và xóa phòng hợp lệ

1. **Theo callback.** Bấm Xóa trên thẻ gọi `onDelete(space)` → `handlePromptDeleteSpace` → `deleteTarget` → modal xác nhận. Mở Network để kiểm tra request DELETE chỉ xuất hiện sau khi bấm Đồng ý.
2. **Nhánh bị chặn.** `handleConfirmDelete` gọi `removeSpace` → `DELETE /api/v1/spaces/{id}`. Service kiểm quyền, rồi nếu còn Gateway claim hoặc Device còn hiệu lực thì trả `409` với mã tương ứng. Hook trả `false`, mở cảnh báo theo mã lỗi và giữ thẻ. Trang đóng xác nhận.
3. **Nhánh thành công.** Nếu có Gateway đã unclaim vẫn gắn phòng, Service gỡ liên kết và xóa mềm trong cùng transaction. `@SQLDelete` cập nhật `deleted_at`. Khi thành công, API trả `204`. Hook lọc thẻ khỏi cột phòng và trả `true`. Trang hiện toast và tải lại danh sách nhà để số phòng giảm.
4. **Tập demo.** Chuẩn bị một phòng có Gateway còn claim và một phòng trống. Xóa phòng có Gateway để thấy mã `409` và thẻ còn đó. Xóa phòng trống để thấy `204`, thẻ biến mất và số phòng giảm. Đối chiếu `dev-notes/tests/system/ST_02_SYSTEMS_SPACES.md`, các mục `ST-SYS-04`, `ST-SYS-07` và `ST-SYS-08`.

### Câu 10. Vì sao thêm hoặc xóa phòng thành công phải tải lại danh sách nhà?

“`useSpaces` cập nhật mảng phòng bên phải. Số phòng trên thẻ nhà bên trái là `spacesCount` trong DTO do `useSystems` giữ. Trang tải lại danh sách nhà để lấy số đếm mới từ Backend. Khi chỉ đổi tên phòng, số lượng không đổi nên `onSave` của form Space chỉ gọi tải lại nhà ở nhánh tạo mới.”
