# CHECKLIST ĐỐI CHIẾU BACKEND ROADMAP (6 TUẦN) VỚI DỰ ÁN `UPJ_Grad_IoT`

> **Mục đích:** Dùng làm bảng theo dõi khi ôn lại lý thuyết Backend (vừa phục vụ **Bảo vệ ĐATN**, vừa phục vụ **Phỏng vấn Java Backend Junior/Fresher**).
> **Cách dùng:** Đọc từng mục lý thuyết → mở đúng file thực tế trong dự án để đối chiếu → tick `[x]` khi đã tự giải thích lại được; vướng mục nào copy thẳng tên mục hỏi lại ngay!

## TỔNG QUAN MỨC ĐỘ BAO PHỦ TRONG DỰ ÁN (~75% Roadmap)
- 🟢 **Đã áp dụng trực tiếp trong code dự án:** OOP/SOLID, Collections, Design Patterns, JUnit 5 & Mockito, Docker Multi-stage & Compose, PostgreSQL/Flyway/Indexing/JSONB, SLF4J/Logback, Spring Boot/DI/REST, JWT + Refresh Token Revocation + RBAC `@PreAuthorize` + Anti-IDOR, JPA Interface Projection + Chống N+1 Query + `@Transactional`.
- 🟡 **Áp dụng ở mức mặc định của framework / hạ tầng:** Linux trong Docker Alpine + `.env`, Blocking I/O Tomcat, HikariCP default pool.
- ❌ **Chưa có trong dự án (cần ôn lý thuyết riêng + dùng làm "Hướng phát triển" khi bảo vệ):** Rate Limiting (Bucket4j/Redis/429), Redis Cache & JWT Blacklist, `EXPLAIN ANALYZE` & Custom Isolation Level, Structured Logging JSON (ELK/Loki), Linux admin (`awk/sed`, `systemd`, `fork/exec/zombie`), Java NIO.2 / Zero-copy / Reactive WebFlux, OAuth2/OIDC, Testcontainers.

---

## TUẦN 1: JAVA CORE & LINUX FUNDAMENTALS

### 1.1. Java Core
| Đã ôn | Trạng thái | Chủ đề trong Roadmap | Áp dụng thực tế trong `UPJ_Grad_IoT` |
| :---: | :---: | :--- | :--- |
| [ ] | 🟢 | 4 tính chất OOP & 5 nguyên lý SOLID | `BaseEntity` (Kế thừa); tách `Service` interface + `Impl` (DIP/SRP); `CurrentUserProvider` (DIP); `ActionLogRuntimeCalculator`, `EnergyCommandClassifier`, `EnergyMetricSupport` (SRP). |
| [ ] | 🟢 | Interface, Abstract class, Static | Toàn bộ `Service` / `Repository` / JPA Projections (`UsageSummaryProjection`) là interface; `BaseEntity` là `@MappedSuperclass`; pure helper `final class` + `static` methods. |
| [ ] | 🟢 | Collections performance & thread-safe alternatives | `HashMap` $O(1)$ (`controllerOnlineMap`, `templateMap`, `aggMap`), `HashSet`, `ConcurrentHashMap` & `Atomic*` trong `PahoMqttSubscriber.java` / `PahoMqttPublisher.java`. |
| [ ] | 🟢 | Exception handling & best practices | `AppException` + `ErrorCode` enum + `GlobalExceptionHandler` (`@RestControllerAdvice`) trả `ErrorResponse` đồng nhất. |

### 1.2. Linux Fundamentals
| Đã ôn | Trạng thái | Chủ đề trong Roadmap | Áp dụng thực tế trong `UPJ_Grad_IoT` |
| :---: | :---: | :--- | :--- |
| [ ] | 🟡 | Environment variables & Container Linux | `.env`, `${JWT_SECRET:...}` trong `application.yaml`, chạy trên nền Alpine Linux trong `backend/Dockerfile` và `frontend/Dockerfile`. |
| [ ] | ❌ | File system & permissions (`chmod`, `chown`, `umask`) | Chưa thao tác trực tiếp trong repo (ôn lý thuyết `rwx`, `755`, `644`, user/group/other). |
| [ ] | ❌ | Process management (`ps`, `htop`, `kill`, `nohup`, `jobs`) | Chưa dùng trong repo (ôn lý thuyết `SIGTERM` vs `SIGKILL`, `fork`, `exec`, `wait`, zombie process). |
| [ ] | ❌ | Text processing (`grep`, `sed`, `awk`, `cut`, `sort`, `uniq`) & I/O redirection (`\|`, `stdin/stdout/stderr`) | Chưa viết bash script trong repo (ôn để phỏng vấn & debug server thật). |
| [ ] | ❌ | Network & System monitoring (`netstat`, `ss`, `curl`, `df`, `du`, `free`, `top`, `iostat`) & Logs (`/var/log`, `journalctl`) | Chưa dùng trực tiếp (chỉ dùng `curl` test API cục bộ). |

---

## TUẦN 2: COLLECTIONS, DESIGN PATTERNS & TESTING

### 2.1. Collections & Design Patterns
| Đã ôn | Trạng thái | Chủ đề trong Roadmap | Áp dụng thực tế trong `UPJ_Grad_IoT` |
| :---: | :---: | :--- | :--- |
| [ ] | 🟢 | `HashMap`, `HashSet`, `ArrayList` internals | Dùng rộng rãi trong `DashboardConfigServiceImpl`, `EnergyServiceImpl` (chú ý merge function `(existing, replacement) -> existing` trong `Collectors.toMap`). |
| [ ] | 🟡 | `hashCode()` và `equals()` contract | Nền tảng để `UUID` / `LocalDate` làm key trong `HashMap`/`Set` và tránh bug entity trong JPA/Hibernate. |
| [ ] | 🟢 | Concurrent collections (`ConcurrentHashMap`, `BlockingQueue`) | `ConcurrentHashMap` dùng trong tầng MQTT (`common/mqtt/PahoMqttSubscriber.java`). |
| [ ] | 🟢 | **Singleton Pattern** | Mặc định toàn bộ Spring Beans (`@Service`, `@Component`, `@Repository`). |
| [ ] | 🟢 | **Strategy / Factory Pattern** | `EnergyCommandClassifier` (BE `B11`), `DashboardWidgetRenderer` (FE `F11`), `DriverRegistry` (Firmware `E01`). |
| [ ] | 🟢 | **Observer / Event-Driven Pattern** | Spring Events (`Controller*Event`, `DeviceCommand*Event`) và MQTT Pub/Sub (`PahoMqttPublisher` / `PahoMqttSubscriber`). |
| [ ] | 🟢 | **Các Pattern bổ sung đã dùng:** Builder, Facade/Aggregator, Repository, Mapper | Lombok `@Builder`/`@SuperBuilder`; `DashboardConfigServiceImpl` (Facade); `*Repository`, `*Mapper`. |

### 2.2. Testing
| Đã ôn | Trạng thái | Chủ đề trong Roadmap | Áp dụng thực tế trong `UPJ_Grad_IoT` |
| :---: | :---: | :--- | :--- |
| [ ] | 🟢 | Unit Testing principles & JUnit 5 | Test pure domain & service (`ActionLogRuntimeCalculatorTest`, `EnergyServiceImplTest`, `DashboardConfigServiceImplTest`, `SystemServiceImplTest`). |
| [ ] | 🟢 | Mocking (Mockito) & Controller Slice Test | `@ExtendWith(MockitoExtension.class)` + `@Mock` / `@InjectMocks` cho Service; `@WebMvcTest` + `MockMvc` cho Controller. |
| [ ] | 🟡 | Integration testing strategies & Coverage metrics | Đã có MockMvc slice tests; chưa tích hợp Testcontainers chạy PostgreSQL thật hoặc JaCoCo coverage gate. |

---

## TUẦN 3: CONCURRENCY & DOCKER

### 3.1. Concurrency
| Đã ôn | Trạng thái | Chủ đề trong Roadmap | Áp dụng thực tế trong `UPJ_Grad_IoT` |
| :---: | :---: | :--- | :--- |
| [ ] | 🟢 | Scheduled Background Job | `@Scheduled(cron = "0 5 0 * * *")` trong `EnergyServiceImpl.scheduleDailyEnergyCalculation()` (chốt sổ năng lượng 00:05 sáng mỗi ngày). |
| [ ] | 🟢 | Synchronization / Atomic / Thread-safe callback | `PahoMqttPublisher.java` & `PahoMqttSubscriber.java` xử lý callback bất đồng bộ từ MQTT Broker. |
| [ ] | ❌ | Thread lifecycle, `ExecutorService` / ThreadPool custom, `Lock` | Chưa cấu hình custom `ThreadPoolTaskExecutor` trong repo (ôn lý thuyết `corePoolSize`, `maxPoolSize`, `queueCapacity`). |
| [ ] | ❌ | `CompletableFuture` & Reactive programming (`WebFlux`) | Chưa dùng trong BE (dự án dùng Spring MVC đồng bộ; phía FE có `Promise.all` tương đương `CompletableFuture.allOf`). |

### 3.2. Docker
| Đã ôn | Trạng thái | Chủ đề trong Roadmap | Áp dụng thực tế trong `UPJ_Grad_IoT` |
| :---: | :---: | :--- | :--- |
| [ ] | 🟢 | Container vs VM & Docker architecture | Toàn bộ stack chạy container nhẹ thay vì VM (đã note trong Vũ trụ 8 của `SPRING_BOOT_BACKEND_MASTER_HANDBOOK.md`). |
| [ ] | 🟢 | Dockerfile best practices & Multi-stage build | `backend/Dockerfile` (Maven builder → JRE Alpine), `frontend/Dockerfile` (Node Vite builder → Nginx Alpine). |
| [ ] | 🟢 | Image layering & Layer caching | Copy `pom.xml`/`package.json` và tải dependencies **trước** khi copy `src/` để tận dụng cache. |
| [ ] | 🟢 | Docker Compose, Networking (Bridge) & Volumes | `docker-compose.yml` điều phối PostgreSQL + Mosquitto MQTT + MinIO + Backend + Frontend qua bridge network nội bộ & named volumes lưu dữ liệu bền vững. |

---

## TUẦN 4: DATABASE, LOGGING & I/O

### 4.1. Database
| Đã ôn | Trạng thái | Chủ đề trong Roadmap | Áp dụng thực tế trong `UPJ_Grad_IoT` |
| :---: | :---: | :--- | :--- |
| [ ] | 🟢 | PostgreSQL configuration & Flyway Migrations | `application.yaml` (`ddl-auto: validate`, `flyway.enabled: true`) + toàn bộ file `V*__*.sql`. |
| [ ] | 🟢 | Database normalization & Indexing strategies | Composite Index `(device_id, record_date)`, Unique Index chống trùng Upsert (`uq_daily_energy_device_date`), **Expression Unique Index với `COALESCE`** trên `dashboard_configs`, cột `jsonb`. |
| [ ] | 🟢 | ACID properties & Transaction Management | `@Transactional` & `@Transactional(readOnly = true)` xuyên suốt các Service (`AuthServiceImpl`, `DashboardConfigServiceImpl`, `EnergyServiceImpl`). |
| [ ] | ❌ | SQL optimization với `EXPLAIN` / `EXPLAIN ANALYZE` & Custom Isolation Levels | Dùng mặc định `READ_COMMITTED` của PostgreSQL; chưa chạy `EXPLAIN ANALYZE` tuning thực tế (rất nên ôn lý thuyết 4 mức Isolation + Dirty/Non-repeatable/Phantom Read!). |

### 4.2. Logging
| Đã ôn | Trạng thái | Chủ đề trong Roadmap | Áp dụng thực tế trong `UPJ_Grad_IoT` |
| :---: | :---: | :--- | :--- |
| [ ] | 🟢 | SLF4J + Logback & Log Levels (`INFO`, `WARN`, `ERROR`) | Lombok `@Slf4j` trong `DashboardConfigServiceImpl` (`log.info`, `log.warn` khi fallback), `EnergyServiceImpl` (`log.error` khi job lỗi từng thiết bị). |
| [ ] | ❌ | Structured Logging (JSON), Rolling File/Async Appender & Log Aggregation (ELK/Loki) | Chưa cấu hình `logback-spring.xml` xuất JSON đẩy về ELK/Loki (ôn lý thuyết để phỏng vấn). |

### 4.3. I/O & Event Loop
| Đã ôn | Trạng thái | Chủ đề trong Roadmap | Áp dụng thực tế trong `UPJ_Grad_IoT` |
| :---: | :---: | :--- | :--- |
| [ ] | 🟡 | Blocking I/O (Spring MVC / Tomcat) | Dự án dùng Spring MVC Blocking I/O (thread-per-request) + MinIO InputStream cho OTA firmware. |
| [ ] | ❌ | Non-blocking I/O, Java NIO.2, Selector, Event Loop, Reactive Streams Backpressure, Zero-Copy (`sendfile`) | Chưa dùng trong Java BE (ôn lý thuyết để phân biệt Spring MVC vs Spring WebFlux/Netty khi phỏng vấn). |

---

## TUẦN 5: SPRING BOOT & MIDDLEWARE (AUTH + RATE LIMITING)

### 5.1. Spring Boot Core
| Đã ôn | Trạng thái | Chủ đề trong Roadmap | Áp dụng thực tế trong `UPJ_Grad_IoT` |
| :---: | :---: | :--- | :--- |
| [ ] | 🟢 | Kiến trúc Spring Boot & Auto-configuration | `@SpringBootApplication`, starter JPA/Security/Web/Validation. |
| [ ] | 🟢 | Dependency Injection & IoC Container | Constructor Injection (`@RequiredArgsConstructor`) + Optional Injection (`@Autowired(required = false)` cho `EnergyService` ở `B14` và `ControllerRepository` ở `B11`). |
| [ ] | 🟢 | Spring MVC pattern & Request lifecycle | `DispatcherServlet` → Filter Chain → Controller (`@RestController`, `@Valid`) → Service → Repository → `GlobalExceptionHandler`. |
| [ ] | 🟢 | RESTful API design best practices | `/api/v1/...`, `ApiResponse<T>`, `PageResponse<T>`, phân trang toàn cục (`default-page-size: 20`, `max-page-size: 100`), HTTP `GET` idempotent/read-only. |
| [ ] | 🟢 | Configuration properties & `.env` | `application.yaml` kết hợp biến môi trường `${VAR:default}` + `@Value`. |

### 5.2. Middleware — Authentication & Authorization
| Đã ôn | Trạng thái | Chủ đề trong Roadmap | Áp dụng thực tế trong `UPJ_Grad_IoT` |
| :---: | :---: | :--- | :--- |
| [ ] | 🟢 | Stateless JWT vs Stateful Session | Dùng **Stateless JWT** (`SessionCreationPolicy.STATELESS`), Access Token 15 phút (`HS256`) + Refresh Token 7 ngày lưu PostgreSQL có **Revocation (thu hồi khi logout/đổi mật khẩu)**. |
| [ ] | 🟢 | Spring Security `SecurityFilterChain` & Custom Filter | `SecurityConfig` (7 trạm) + `JwtAuthenticationFilter` (`OncePerRequestFilter`) + `AccountStatusChecker` + `UserPrincipal` + `JwtCurrentUserProvider`. |
| [ ] | 🟢 | Authorization: RBAC, `@PreAuthorize`, Anti-IDOR | `Role.USER` / `Role.ADMIN`; `@PreAuthorize` trên `AdminUserController`, `OtaFirmwareController`, `OtaDeployController`; chống IDOR qua `findByIdAndOwnerId` trả `404 SYSTEM_NOT_FOUND`. |
| [ ] | ❌ | OAuth2/OIDC, API Key, mTLS, JWT Blacklist với Redis | Chưa triển khai (nên ôn lý thuyết OAuth2 Authorization Code Flow & tại sao cần Redis Blacklist khi muốn thu hồi Access Token ngay lập tức trước hạn 15 phút). |

### 5.3. Middleware — Rate Limiting
| Đã ôn | Trạng thái | Chủ đề trong Roadmap | Áp dụng thực tế trong `UPJ_Grad_IoT` |
| :---: | :---: | :--- | :--- |
| [ ] | ❌ | Các thuật toán: Fixed Window, Sliding Window, Token Bucket, Leaky Bucket | Chưa triển khai trong dự án. |
| [ ] | ❌ | Bucket4j / Redis Distributed Rate Limit / API Gateway (Nginx, Spring Cloud Gateway), HTTP `429`, `X-RateLimit-*` | Chưa triển khai — **rất nên nêu làm "Hướng phát triển" khi bảo vệ ĐATN** (chống brute-force `/auth/login` và chống spam lệnh MQTT điều khiển thiết bị). |

---

## TUẦN 6: ORM (JPA/HIBERNATE & CONNECTION POOL)

### 6.1. JPA / Hibernate
| Đã ôn | Trạng thái | Chủ đề trong Roadmap | Áp dụng thực tế trong `UPJ_Grad_IoT` |
| :---: | :---: | :--- | :--- |
| [ ] | 🟢 | JPA/Hibernate fundamentals & Entity mapping | `@Entity`, `@Table`, `@Column`, `@JdbcTypeCode(SqlTypes.JSON)` (`jsonb`), lưu `UUID` khóa ngoại trực tiếp giảm Lazy loading thừa. |
| [ ] | 🟢 | Repository pattern & Query optimization | `JpaRepository`, JPQL `@Query`, `@Modifying`, **Interface Projections + SQL `SUM / GROUP BY`** đẩy tính toán xuống DB (`DailyEnergyUsageRepository`). |
| [ ] | 🟢 | **N+1 Query Problem & Solutions** | Đã xử lý triệt để bằng **Batch `IN` Query** (`findBySystemIdIn`, `findBySpaceIdIn`, `findAllById(Set<UUID>)`) trong `DashboardConfigServiceImpl` và `EnergyServiceImpl` + `HashMap` lookup $O(1)$. |
| [ ] | 🟢 | Transaction Management (`@Transactional`) | Phân tách `@Transactional(readOnly = true)` (tắt dirty-checking) và `@Transactional` (read-write); hiểu rõ bẫy self-invocation & rollback checked exception. |
| [ ] | 🟡 | Entity Lifecycle (`Transient`, `Persistent`, `Detached`, `Removed`) & Lazy vs Eager | Đã gặp khi làm Upsert `saveDashboardConfig` / `calculateDailyEnergyForDeviceAndDate` (ôn kỹ lý thuyết 4 trạng thái & `LazyInitializationException`). |
| [ ] | ❌ | Second-Level Cache & Query Cache (Redis/Ehcache) | Chưa bật (mới dùng First-Level Cache mặc định theo từng `Session`/Transaction của Hibernate). |

### 6.2. Connection Pool (HikariCP)
| Đã ôn | Trạng thái | Chủ đề trong Roadmap | Áp dụng thực tế trong `UPJ_Grad_IoT` |
| :---: | :---: | :--- | :--- |
| [ ] | 🟡 | HikariCP Integration (Default của Spring Boot) | Spring Boot Data JPA tự động chạy **HikariCP** (mặc định `maximum-pool-size = 10`), nhưng dự án chưa cấu hình tùy chỉnh trong `application.yaml`. |
| [ ] | ❌ | Pool Sizing, Leak Detection & Deadlock Formula (`pool_size = Tn × (Cm - 1) + 1`, `(core_count * 2) + spindle`) | Chưa tune thực tế — **cực hay bị hỏi khi phỏng vấn Backend**, nhớ ôn kỹ công thức và ý nghĩa từng biến! |
