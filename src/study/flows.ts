export interface StudyReference {
  heading: RegExp;
  own?: boolean;
}

export interface StudyStep {
  title: string;
  summary: string;
  references: (StudyReference | 'intro')[];
}

interface StudyQuestion {
  prompt: string;
  heading: RegExp;
}

export const studyTracks = ['backend', 'frontend'] as const;
export type StudyTrack = (typeof studyTracks)[number];

export interface StudyPosition {
  track: StudyTrack;
  stepIndex: number;
}

export interface StudyCoreFile {
  id: string;
  label: string;
  path: string;
  summary: string;
  source: string;
  load: () => Promise<string>;
}

export interface StudyFlow {
  id: string;
  code: string;
  title: string;
  description: string;
  source: string;
  sourceAliases?: string[];
  load: () => Promise<string>;
  trackLabels?: Record<StudyTrack, string>;
  tracks: Record<StudyTrack, StudyStep[]>;
  core?: Partial<Record<StudyTrack, StudyCoreFile[]>>;
  legacySteps: [StudyTrack, number][];
  questions?: StudyQuestion[];
}

const section = (heading: RegExp): StudyReference => ({ heading });
const headingOnly = (heading: RegExp): StudyReference => ({ heading, own: true });
const step = (title: string, summary: string, ...references: StudyStep['references']): StudyStep => ({
  title, summary, references,
});

export const studyFlows: StudyFlow[] = [
  {
    id: 'systems',
    code: 'B04 / F03',
    title: 'Hệ thống & phòng',
    description: 'Học từng tầng của System và Space, sau đó lần theo ba luồng và tập demo bảo vệ.',
    source: 'system-space-study.md',
    sourceAliases: ['HOANG_CAPSTONE_STUDY_JOURNAL.md'],
    load: () => import('./system-space-study.md?raw').then((module) => module.default),
    tracks: {
      backend: [
        step('PostgreSQL & Entity', 'Khóa ngoại, BaseEntity, Builder và xóa mềm.', 'intro', section(/^Backend 1 ·/)),
        step('Repository', 'Spring bean, truy vấn theo tên hàm, phân trang và đếm theo lô.', section(/^Backend 2 ·/)),
        step('DTO & Mapper', 'Hợp đồng JSON, Bean Validation, MapStruct và cập nhật object có sẵn.', section(/^Backend 3 ·/)),
        step('Service', 'Transaction, rollback và toàn bộ hàm nghiệp vụ System–Space.', section(/^Backend 4 ·/)),
        step('REST Controller & xác thực', 'Mười endpoint, JWT, quyền sở hữu và định dạng lỗi.', section(/^Backend 5 ·/)),
      ],
      frontend: [
        step('Types & validation', 'Kiểu request, response và kiểm tra form phía React.', section(/^Frontend 1 ·/)),
        step('API client & HTTP', 'URL, Bearer token và cách đọc response thành công hoặc lỗi.', section(/^Frontend 2 ·/)),
        step('Hook & trạng thái', 'Nhà đang chọn, phân trang, tải phòng và xử lý xung đột khi xóa.', section(/^Frontend 3 ·/)),
        step('Thẻ và hộp thoại', 'Thao tác trên SystemCard, SpaceCard và các form.', section(/^Frontend 4 ·/)),
        step('Trang điều phối & demo', 'Nối từng thao tác từ UI đến DB và ôn ba luồng bảo vệ.', section(/^Frontend 5 ·/)),
      ],
    },
    core: {
      backend: [
        {
          id: 'systems-be-system-service',
          label: 'SystemServiceImpl.java',
          path: 'backend/.../modules/system/system/service/impl/SystemServiceImpl.java',
          summary: 'CRUD System, kiểm tra trùng tên, sinh/đổi rescuePin cấp System, phát event đẩy LAN và chặn xóa khi còn thiết bị.',
          source: 'system-service.md',
          load: () => import('./core/systems/system-service.md?raw').then((m) => m.default),
        },
        {
          id: 'systems-be-space-service',
          label: 'SpaceServiceImpl.java',
          path: 'backend/.../modules/system/space/service/impl/SpaceServiceImpl.java',
          summary: 'CRUD Space theo System, đếm controller tránh N+1, phát event đồng bộ tên phòng khi đổi tên và kiểm tra ràng buộc xóa.',
          source: 'space-service.md',
          load: () => import('./core/systems/space-service.md?raw').then((m) => m.default),
        },
        {
          id: 'systems-be-rescue-pin',
          label: 'RescuePinUtils.java',
          path: 'backend/.../common/utils/RescuePinUtils.java',
          summary: 'Sinh ngẫu nhiên SecureRandom và kiểm tra độ mạnh 6 chữ số của mã rescuePin dùng chung cho System và cổng cứu hộ LAN.',
          source: 'rescue-pin-utils.md',
          load: () => import('./core/systems/rescue-pin-utils.md?raw').then((m) => m.default),
        },
      ],
      frontend: [
        {
          id: 'systems-fe-use-systems',
          label: 'useSystems.ts',
          path: 'frontend/src/features/systems/hooks/useSystems.ts',
          summary: 'Hook quản lý danh sách System phân trang, tìm kiếm, chọn System đang xem và bắt xung đột phần cứng 409 khi xóa.',
          source: 'use-systems.md',
          load: () => import('./core/systems/use-systems.md?raw').then((m) => m.default),
        },
        {
          id: 'systems-fe-use-spaces',
          label: 'useSpaces.ts',
          path: 'frontend/src/features/systems/hooks/useSpaces.ts',
          summary: 'Hook tải danh sách Space theo selectedSystemId, xử lý race khi đổi nhà và bắt lỗi xung đột thiết bị khi xóa phòng.',
          source: 'use-spaces.md',
          load: () => import('./core/systems/use-spaces.md?raw').then((m) => m.default),
        },
        {
          id: 'systems-fe-validation',
          label: 'systemValidation.ts',
          path: 'frontend/src/features/systems/utils/systemValidation.ts',
          summary: 'Kiểm tra form tạo/sửa System & Space phía React: tên, giá điện, định dạng và blacklist PIN yếu đồng bộ với Backend.',
          source: 'system-validation.md',
          load: () => import('./core/systems/system-validation.md?raw').then((m) => m.default),
        },
      ],
    },
    legacySteps: [['frontend', 3], ['frontend', 1], ['backend', 4], ['backend', 3], ['backend', 0]],
  },
  {
    id: 'auth',
    code: 'F02 / B01–B02',
    title: 'Xác thực & JWT',
    description: 'Học từng tầng của đăng ký, đăng nhập, JWT, khóa tài khoản và phiên React, kèm ba luồng demo bảo vệ.',
    source: 'auth-jwt-study.md',
    sourceAliases: ['HOANG_STUDY_AUTH_JWT.md'],
    load: () => import('./auth-jwt-study.md?raw').then((module) => module.default),
    tracks: {
      backend: [
        step('PostgreSQL & Entity', 'Tài khoản, vai trò, bảng refresh_tokens và mã jti.', 'intro', section(/^Backend 1 ·/)),
        step('Repository & trạng thái', 'Truy vấn user, thu hồi phiên và AccountStatusChecker.', section(/^Backend 2 ·/)),
        step('DTO & Mapper', 'Mười DTO, giới hạn 72 byte của BCrypt và UserMapper.', section(/^Backend 3 ·/)),
        step('Security, JWT & Service', 'SecurityConfig, JwtAuthenticationFilter, AuthService và UserService.', section(/^Backend 4 ·/)),
        step('REST Controller & phân quyền', 'Chín endpoint Auth/User/Admin, RBAC và quyền sở hữu.', section(/^Backend 5 ·/)),
      ],
      frontend: [
        step('Types & validation', 'Hợp đồng kiểu dữ liệu và đối chiếu quy tắc form FE với BE.', section(/^Frontend 1 ·/)),
        step('API, authStore & Axios', 'localStorage, sessionVersion, single-flight refresh 401 và bảo mật.', section(/^Frontend 2 ·/)),
        step('ProtectedRoute & Hooks', 'Giữ phiên khi F5, redirect thông báo và năm custom hook.', section(/^Frontend 3 ·/)),
        step('Trang & quản trị tài khoản', 'Login, Register, Profile, AdminUsers và lưu ý nút Đăng xuất.', section(/^Frontend 4 ·/)),
        step('Nối toàn tuyến & demo', 'Ôn ba luồng bảo vệ và đối chiếu tài liệu kiểm thử.', section(/^Frontend 5 ·/)),
      ],
    },
    core: {
      backend: [
        {
          id: 'auth-be-auth-service',
          label: 'AuthServiceImpl.java',
          path: 'backend/.../modules/auth/auth/service/impl/AuthServiceImpl.java',
          summary: 'Đăng ký, đăng nhập, cấp cặp Access/Refresh Token, xoay vòng jti và thu hồi phiên đăng xuất.',
          source: 'auth-service.md',
          load: () => import('./core/auth/auth-service.md?raw').then((m) => m.default),
        },
        {
          id: 'auth-be-jwt-security',
          label: 'JwtProvider & Filter',
          path: 'backend/.../common/security/JwtProvider.java & JwtAuthenticationFilter.java',
          summary: 'Ký/xác thực JWT HMAC-SHA256, tách claim role/type và nạp Authentication vào SecurityContextHolder mỗi request.',
          source: 'jwt-security.md',
          load: () => import('./core/auth/jwt-security.md?raw').then((m) => m.default),
        },
        {
          id: 'auth-be-user-service',
          label: 'UserServiceImpl.java',
          path: 'backend/.../modules/auth/user/service/impl/UserServiceImpl.java',
          summary: 'Hồ sơ cá nhân, đổi mật khẩu (kèm thu hồi refresh token), và quản trị khóa/mở khóa/đổi role tài khoản.',
          source: 'user-service.md',
          load: () => import('./core/auth/user-service.md?raw').then((m) => m.default),
        },
      ],
      frontend: [
        {
          id: 'auth-fe-auth-store',
          label: 'authStore.ts',
          path: 'frontend/src/store/authStore.ts',
          summary: 'Zustand store quản lý phiên đăng nhập, persist localStorage và bộ đếm sessionVersion chống ghi đè token cũ.',
          source: 'auth-store.md',
          load: () => import('./core/auth/auth-store.md?raw').then((m) => m.default),
        },
        {
          id: 'auth-fe-axios-client',
          label: 'axiosClient.ts',
          path: 'frontend/src/services/axiosClient.ts',
          summary: 'Gắn Bearer token tự động và hàng đợi single-flight refresh khi gặp 401 để không gọi /refresh trùng lặp.',
          source: 'axios-client.md',
          load: () => import('./core/auth/axios-client.md?raw').then((m) => m.default),
        },
        {
          id: 'auth-fe-hooks-validation',
          label: 'Hooks & Validation',
          path: 'frontend/src/features/auth/hooks/useLogin.ts, useRegister.ts & utils',
          summary: 'Xử lý submit login/register, phân loại lỗi mạng/tạm thời và kiểm tra độ dài byte BCrypt + quy tắc mật khẩu.',
          source: 'auth-hooks-validation.md',
          load: () => import('./core/auth/auth-hooks-validation.md?raw').then((m) => m.default),
        },
      ],
    },
    legacySteps: [['frontend', 0], ['frontend', 1], ['backend', 3], ['backend', 3], ['backend', 0]],
  },
  {
    id: 'energy',
    code: 'B11 / F06',
    title: 'Phân tích năng lượng & Nhật ký',
    description: 'Đi từ nhật ký ON/OFF đến thuật toán tính giờ chạy, kWh, chi phí động, biểu đồ SVG và tra cứu Nhật ký.',
    source: 'energy-analytics-study.md',
    sourceAliases: ['HOANG_STUDY_ENERGY.md'],
    load: () => import('./energy-analytics-study.md?raw').then((module) => module.default),
    tracks: {
      backend: [
        step('PostgreSQL & Entity', 'Chuỗi migration, xóa mềm giữ lịch sử, nguồn ghi log và Entity.', 'intro', section(/^Backend 1 ·/)),
        step('Repository & lọc log', 'Tổng hợp JPQL, lọc server-side và truy vấn IncludeDeleted.', section(/^Backend 2 ·/)),
        step('DTO snake_case vs camelCase', 'Hợp đồng dữ liệu Energy B11 và LogQuery B06.', section(/^Backend 3 ·/)),
        step('Thuật toán & lịch đêm', 'Ghép ON/OFF, kẹp LWT, chi phí động, cron 00:05 và catch-up 7 ngày.', section(/^Backend 4 ·/)),
        step('REST Controller', 'Các endpoint Energy, Admin CRUD và Device Logs.', section(/^Backend 5 ·/)),
      ],
      frontend: [
        step('Types & tiện ích', 'Định dạng thời gian, lấp ngày trống và dịch payload Nhật ký.', section(/^Frontend 1 ·/)),
        step('API client', 'Sáu hàm tải thống kê, tính lại và truy vấn nhật ký có bộ lọc.', section(/^Frontend 2 ·/)),
        step('Zustand & đồng hồ 1s', 'SWR 5 giây, chống race và bộ đếm tickLiveRuntime từng giây.', section(/^Frontend 3 ·/)),
        step('Hooks, SVG Chart & Nhật ký', 'useAuditLogs sau nâng cấp lọc ngày/phân trang và các component UI.', section(/^Frontend 4 ·/)),
        step('Trang điều phối & demo', 'Nối EnergyPage và ôn ba luồng demo bảo vệ.', section(/^Frontend 5 ·/)),
      ],
    },
    core: {
      backend: [
        {
          id: 'energy-be-energy-service',
          label: 'EnergyServiceImpl.java',
          path: 'backend/.../modules/telemetry/energy/service/impl/EnergyServiceImpl.java',
          summary: 'Ghép cặp log ON/OFF, kẹp LWT, tính kWh & tiền điện động, cron 00:05 và catch-up 7 ngày khi khởi động.',
          source: 'energy-service.md',
          load: () => import('./core/energy/energy-service.md?raw').then((m) => m.default),
        },
        {
          id: 'energy-be-cost-tariff',
          label: 'Cost, Tariff & Support',
          path: 'backend/.../telemetry/energy/*Calculator.java & support/*',
          summary: 'Tính tiền điện đơn giá System & biểu giá bậc thang EVN 6 bậc, phân loại lệnh ON/OFF và tính runtime từ ActionLog.',
          source: 'energy-cost-tariff.md',
          load: () => import('./core/energy/energy-cost-tariff.md?raw').then((m) => m.default),
        },
        {
          id: 'energy-be-log-query',
          label: 'DeviceLogServiceImpl.java',
          path: 'backend/.../modules/telemetry/logquery/service/impl/DeviceLogServiceImpl.java',
          summary: 'Truy vấn phân trang TelemetryLog và ActionLog theo deviceId, khoảng thời gian và kiểm tra quyền sở hữu.',
          source: 'device-log-query-service.md',
          load: () => import('./core/energy/device-log-query-service.md?raw').then((m) => m.default),
        },
      ],
      frontend: [
        {
          id: 'energy-fe-store',
          label: 'energy/store.ts',
          path: 'frontend/src/features/energy/store.ts',
          summary: 'Zustand store với SWR 5s, stale guard chống race request, preset thời gian và tickLiveRuntime tăng giây real-time.',
          source: 'energy-store.md',
          load: () => import('./core/energy/energy-store.md?raw').then((m) => m.default),
        },
        {
          id: 'energy-fe-audit-logs',
          label: 'useAuditLogs & Table Hooks',
          path: 'frontend/src/features/energy/hooks/useAuditLogs.ts, useTablePage.ts & useDeviceUsageTable.ts',
          summary: 'Quản lý lọc nhật ký ở chế độ toàn hệ thống vs 1 thiết bị, AbortController và phân trang đồng bộ.',
          source: 'use-audit-logs.md',
          load: () => import('./core/energy/use-audit-logs.md?raw').then((m) => m.default),
        },
        {
          id: 'energy-fe-utils',
          label: 'energyUtils & formatAuditPayload',
          path: 'frontend/src/features/energy/utils/energyUtils.ts & formatAuditPayload.ts',
          summary: 'Lấp ngày trống biểu đồ, định dạng giờ chạy/kWh/VND và dịch payload ActionLog sang tiếng Việt múi giờ VN.',
          source: 'energy-utils.md',
          load: () => import('./core/energy/energy-utils.md?raw').then((m) => m.default),
        },
      ],
    },
    legacySteps: [['backend', 0], ['backend', 3], ['backend', 3], ['backend', 3], ['frontend', 4]],
  },
  {
    id: 'dashboard',
    code: 'B14 / F11',
    title: 'Dashboard động & Widget',
    description: 'Theo dõi bố cục JSONB, truy vấn UNION ALL lịch sử hoạt động, chống race dữ liệu và 6 widget thiết bị.',
    source: 'dashboard-dynamic-study.md',
    sourceAliases: ['HOANG_STUDY_DASHBOARD.md'],
    load: () => import('./dashboard-dynamic-study.md?raw').then((module) => module.default),
    tracks: {
      backend: [
        step('PostgreSQL & Entity', 'Bảng dashboard_configs, chỉ mục COALESCE và nguồn sự kiện.', 'intro', section(/^Backend 1 ·/)),
        step('Repository & UNION ALL', 'Tìm bố cục và truy vấn lịch sử notifications + action_logs.', section(/^Backend 2 ·/)),
        step('DTO & Mapper', 'Bố cục widget, thống kê tổng quan và DashboardConfigMapper.', section(/^Backend 3 ·/)),
        step('Service tổng hợp', 'Widget mặc định, chỉ số online/điện năng và buildRecentEvents.', section(/^Backend 4 ·/)),
        step('REST Controller', 'Ba endpoint cấu hình, thống kê và mã lỗi HTTP.', section(/^Backend 5 ·/)),
      ],
      frontend: [
        step('Types & spaceMeta', 'Kiểu dữ liệu, phân giải phòng 3 tầng và giờ sự kiện UTC+7.', section(/^Frontend 1 ·/)),
        step('API & cache localStorage', 'Cách ly cache theo userId, cachedAtStart và nhánh bù điện năng.', section(/^Frontend 2 ·/)),
        step('Zustand & chống race', 'Ba lớp bảo vệ request cũ, tối ưu polling và resolveWidgetType.', section(/^Frontend 3 ·/)),
        step('Hook, khối UI & 6 Widget', 'useDashboardOverview, RecentEventsSection và bộ SensorReadingCard.', section(/^Frontend 4 ·/)),
        step('Trang điều phối & demo', 'Nối DashboardOverviewPage và ôn ba luồng demo bảo vệ.', section(/^Frontend 5 ·/)),
      ],
    },
    core: {
      backend: [
        {
          id: 'dashboard-be-service',
          label: 'DashboardConfigServiceImpl.java',
          path: 'backend/.../modules/system/dashboard/service/impl/DashboardConfigServiceImpl.java',
          summary: 'Lưu/đọc bố cục JSONB theo user+system, tổng hợp thống kê online/kWh và gộp UNION ALL lịch sử sự kiện.',
          source: 'dashboard-service.md',
          load: () => import('./core/dashboard/dashboard-service.md?raw').then((m) => m.default),
        },
      ],
      frontend: [
        {
          id: 'dashboard-fe-store',
          label: 'dashboard/store.ts',
          path: 'frontend/src/features/dashboard/store.ts',
          summary: 'Zustand store điều phối config, devices, stats, cache localStorage cô lập userId:systemId và 3 lớp chống race.',
          source: 'dashboard-store.md',
          load: () => import('./core/dashboard/dashboard-store.md?raw').then((m) => m.default),
        },
        {
          id: 'dashboard-fe-hooks',
          label: 'useDashboardOverview & Insights',
          path: 'frontend/src/features/dashboard/hooks/useDashboardOverview.ts & useDashboardInsights.ts',
          summary: 'Polling 5s trạng thái thiết bị/gateway song song polling 30s biểu đồ điện năng 7 ngày và điều khiển phòng.',
          source: 'use-dashboard-overview.md',
          load: () => import('./core/dashboard/use-dashboard-overview.md?raw').then((m) => m.default),
        },
        {
          id: 'dashboard-fe-utils',
          label: 'spaceMeta & overview.ts',
          path: 'frontend/src/features/dashboard/utils/spaceMeta.ts & overview.ts',
          summary: 'Phân giải thông tin phòng 3 tầng, chuyển đổi chỉ số cảm biến, suy diễn góc servo và xây dữ liệu tổng quan.',
          source: 'dashboard-utils.md',
          load: () => import('./core/dashboard/dashboard-utils.md?raw').then((m) => m.default),
        },
      ],
    },
    legacySteps: [['frontend', 0], ['backend', 3], ['frontend', 4], ['backend', 2]],
  },
  {
    id: 'notifications',
    code: 'Thông báo / Telegram',
    title: 'Thông báo',
    description: 'Theo dấu sự kiện từ luật hoặc Gateway đến hộp thư web và Telegram.',
    source: 'notifications-flow.md',
    load: () => import('./notifications-flow.md?raw').then((module) => module.default),
    tracks: {
      backend: [
        step('PostgreSQL & dữ liệu', 'Bảng hộp thư, liên kết và việc gửi Telegram.', 'intro', headingOnly(/^Hộp thư/), section(/^Ba bảng/)),
        step('Repository & hàng đợi', 'Chọn người nhận, hàng đợi PostgreSQL và trạng thái giao nhận.', section(/^Người nhận lấy/), section(/^Telegram gửi tin/)),
        step('DTO & sự kiện', 'Nguồn sự kiện và giao thức báo lỗi từ ESP32.', headingOnly(/^Nguồn phát sinh/), section(/^Từ số đo/), section(/^Gateway online/), section(/^Cảnh báo từ ESP32/)),
        step('Service', 'Ghép hai danh tính, ngắt liên kết và xử lý việc gửi dở.', headingOnly(/^Liên kết Telegram/), section(/^Trước hết phải ghép/), section(/^Bước 3\./), section(/^Những trường hợp dễ nhầm/), section(/^Ngắt liên kết/)),
        step('REST API & webhook', 'Quyền đọc, mốc đọc tất cả và tạo yêu cầu liên kết.', section(/^API dùng ID/), section(/^Vì sao Đọc tất cả/), section(/^Bước 1\./), section(/^Câu (1|2|4|6|7|8)\./)),
      ],
      frontend: [
        step('Hộp thư & chuông', 'Đồng bộ chuông và điều kiện bật thông báo máy tính.', section(/^Tại sao chuông/)),
        step('Màn liên kết Telegram', 'Chuyển mã, chờ xác nhận và cập nhật giao diện.', section(/^Bước 2\./), section(/^Bước 4\./)),
        step('Demo & phản biện', 'Quan sát chuông, Telegram, thời điểm và trạng thái đã đọc.', headingOnly(/^Demo thông báo/), section(/^Kịch bản có thể/), section(/^Câu (3|4|5|8)\./)),
      ],
    },
    core: {
      backend: [
        {
          id: 'notif-be-service',
          label: 'NotificationServiceImpl.java',
          path: 'backend/.../modules/notification/service/impl/NotificationServiceImpl.java',
          summary: 'Tạo hộp thư người dùng, phân trang slice hasMore, lọc unread, đánh dấu đọc đơn/tất cả và xếp hàng gửi Telegram.',
          source: 'notification-service.md',
          load: () => import('./core/notifications/notification-service.md?raw').then((m) => m.default),
        },
        {
          id: 'notif-be-telegram',
          label: 'TelegramServiceImpl.java',
          path: 'backend/.../modules/notification/service/impl/TelegramServiceImpl.java',
          summary: 'Sinh mã liên kết Telegram, xử lý webhook /start, hàng đợi retry backoff mũ (trần 900s) và gửi Bot API.',
          source: 'telegram-service.md',
          load: () => import('./core/notifications/telegram-service.md?raw').then((m) => m.default),
        },
        {
          id: 'notif-be-edge-alert',
          label: 'EdgeAlertReceiptServiceImpl.java',
          path: 'backend/.../modules/notification/service/impl/EdgeAlertReceiptServiceImpl.java',
          summary: 'Nhận cảnh báo từ ESP32 qua MQTT, chống trùng lặp biên nhận và chuyển thành thông báo web + Telegram.',
          source: 'edge-alert-receiver.md',
          load: () => import('./core/notifications/edge-alert-receiver.md?raw').then((m) => m.default),
        },
        {
          id: 'notif-fw-alert-queue',
          label: 'AlertQueue (alert_queue.cpp)',
          path: 'firmware/src/offline/alert_queue.h & alert_queue.cpp',
          summary: 'Lưu tối đa 24 cảnh báo /alertq/<eventId>.json trên LittleFS, ký HMAC-SHA256 và retry 2,5s khi MQTT trở lại.',
          source: 'alert-queue.md',
          load: () => import('./core/firmware/alert-queue.md?raw').then((m) => m.default),
        },
      ],
      frontend: [
        {
          id: 'notif-fe-hooks',
          label: 'useNotificationInbox & Bell',
          path: 'frontend/src/features/notifications/hooks/useNotificationInbox.ts & useNotificationBell.ts',
          summary: 'Polling hộp thư, hủy request bằng AbortController, đồng bộ sự kiện đọc và tự bật banner WARN / Desktop notify.',
          source: 'notification-hooks.md',
          load: () => import('./core/notifications/notification-hooks.md?raw').then((m) => m.default),
        },
        {
          id: 'notif-fe-telegram',
          label: 'useTelegramSettings.ts',
          path: 'frontend/src/features/notifications/hooks/useTelegramSettings.ts',
          summary: 'Quản lý tạo mã deep-link liên kết Telegram, polling trạng thái kết nối và ngắt liên kết tài khoản.',
          source: 'use-telegram-settings.md',
          load: () => import('./core/notifications/use-telegram-settings.md?raw').then((m) => m.default),
        },
        {
          id: 'notif-fe-utils',
          label: 'Desktop, Events & Format Utils',
          path: 'frontend/src/features/notifications/utils/desktopNotifications.ts, inboxEvents.ts & formatNotification.ts',
          summary: 'Hiển thị thông báo hệ điều hành (giới hạn 3 mục, secure context), phát CustomEvent đồng bộ và format thời gian.',
          source: 'notification-utils.md',
          load: () => import('./core/notifications/notification-utils.md?raw').then((m) => m.default),
        },
      ],
    },
    legacySteps: [['backend', 2], ['frontend', 0], ['backend', 3], ['backend', 3], ['backend', 1], ['backend', 2], ['frontend', 2]],
  },
  {
    id: 'offline',
    code: 'B06 / B08 / E02–E05',
    title: 'Offline & giao tiếp giữa Gateway',
    description: 'Đọc phần Cloud và firmware, rồi theo dõi điều khiển cứu hộ và các ca demo trên giao diện.',
    source: 'offline-flow.md',
    load: () => import('./offline-flow.md?raw').then((module) => module.default),
    tracks: {
      backend: [
        step('Dữ liệu & lưu trữ', 'Nhận diện sự cố và dữ liệu lưu bằng LittleFS trên Gateway.', 'intro', section(/^Offline diễn ra/), section(/^Vì sao phải ghi LittleFS/), section(/^Bài toán dung lượng/)),
        step('Ghi & đồng bộ', 'Gửi bù theo chunk, ACK và thử lại qua MQTT.', headingOnly(/^Gửi bù/), section(/^Gửi chunk/)),
        step('Payload & giao thức', 'UDP trên LAN, định dạng gói và xử lý khi nhận.', section(/^Lý thuyết UDP/), section(/^Luồng UDP/)),
        step('Service & luật Edge', 'Vị trí thực thi luật, tuổi dữ liệu và phiên bản cấu hình.', section(/^Luật liên phòng/)),
        step('Điểm vào MQTT & phục hồi', 'BIRTH, phát lại lệnh chờ, LWT và hòa giải trạng thái.', section(/^Nối lại mạng/), section(/^Câu ([1-5]|7|9|10|11)\./)),
      ],
      frontend: [
        step('Web cứu hộ & portal', 'Web Cloud, giao diện gateway, IP, mDNS, SoftAP và PIN.', section(/^Điều khiển cứu hộ/)),
        step('Demo & phản biện', 'Các ca mất kết nối và điểm cần quan sát lúc demo.', headingOnly(/^Demo offline/), section(/^Câu (6|8|10)\./)),
      ],
    },
    core: {
      backend: [
        {
          id: 'offline-be-edge-sync',
          label: 'EdgeSyncServiceImpl.java',
          path: 'backend/.../modules/telemetry/sync/service/impl/EdgeSyncServiceImpl.java',
          summary: 'Tiếp nhận chunk bulk sync từ ESP32, tách telemetry/action log, khử trùng, cập nhật Shadow và tính lại điện năng.',
          source: 'edge-sync-service.md',
          load: () => import('./core/offline/edge-sync-service.md?raw').then((m) => m.default),
        },
        {
          id: 'offline-fw-queue-filter',
          label: 'OfflineQueue & TelemetryFilter',
          path: 'firmware/src/offline/offline_queue.cpp & offline_telemetry_filter.h',
          summary: 'Lọc deadband + heartbeat 5 phút, lưu LittleFS JSONL, khóa prefix khi sync và đẩy rác phân tầng (tiered eviction).',
          source: 'offline-queue-filter.md',
          load: () => import('./core/offline/offline-queue-filter.md?raw').then((m) => m.default),
        },
        {
          id: 'offline-fw-bulk-sync',
          label: 'BulkSyncEngine & Logic',
          path: 'firmware/src/sync/bulk_sync_engine.h & bulk_sync_logic.h',
          summary: 'State machine gửi bù theo lô (100 dòng / 6.5KB), chờ SYNC_ACK 10s, retry backoff và giải phóng dòng đã xác nhận.',
          source: 'bulk-sync-engine.md',
          load: () => import('./core/offline/bulk-sync-engine.md?raw').then((m) => m.default),
        },
        {
          id: 'offline-fw-time-sync',
          label: 'Tái tạo giờ Offline → Online',
          path: 'firmware/src/offline/offline_record.h, offline_queue.cpp, bulk_sync_arduino.h & bulk_sync_logic.h',
          summary: 'Tính boot_epoch_ms = now - millis(), lưu .sessions qua mất điện, trừ ngược max_offset_ms và gửi boot_started_at_estimate.',
          source: 'offline-time-sync.md',
          load: () => import('./core/firmware/offline-time-sync.md?raw').then((m) => m.default),
        },
        {
          id: 'offline-fw-lan-rule',
          label: 'LanSensorBus & RuleEngine',
          path: 'firmware/src/lan/lan_sensor_bus.cpp & firmware/src/rule_engine/rule_engine.cpp',
          summary: 'Broadcast/lắng nghe UDP có ký HMAC-SHA256 chống phát lại và chạy luật đa điều kiện + hysteresis/cooldown tại Edge.',
          source: 'lan-bus-rule-engine.md',
          load: () => import('./core/offline/lan-bus-rule-engine.md?raw').then((m) => m.default),
        },
      ],
      frontend: [
        {
          id: 'offline-fe-rescue',
          label: 'offlineRescue.ts',
          path: 'frontend/src/utils/offlineRescue.ts',
          summary: 'Cache danh sách gateway cứu hộ trên localStorage, giải địa chỉ LAN (ưu tiên IP, fallback mDNS) và gọi API cục bộ.',
          source: 'offline-rescue-fe.md',
          load: () => import('./core/offline/offline-rescue-fe.md?raw').then((m) => m.default),
        },
        {
          id: 'offline-fw-lan-portal',
          label: 'LanServer & TokenVerifier',
          path: 'firmware/src/lan_control/lan_server.cpp & token_verifier.cpp',
          summary: 'HTTP cứu hộ trên ESP32: xác thực SHA-256 từ rescue_pin cấp System, khóa rate-limit 2 tầng và điều khiển relay LAN.',
          source: 'lan-server-token.md',
          load: () => import('./core/offline/lan-server-token.md?raw').then((m) => m.default),
        },
      ],
    },
    legacySteps: [['backend', 0], ['backend', 2], ['backend', 2], ['backend', 3], ['frontend', 0], ['backend', 1], ['backend', 4]],
  },
  {
    id: 'firmware',
    code: 'E01–E05 / Hardening',
    title: 'Firmware ESP32 lõi & Ngoại tuyến',
    description: 'Đi từ main.cpp, ConfigManager transactional 188 KiB, HAL 7 driver, MqttHandler đến bộ đệm E03, Bulk Sync, AlertQueue, UDP LAN và Portal PROGMEM.',
    source: 'firmware-core-study.md',
    load: () => import('./firmware-core-study.md?raw').then((module) => module.default),
    trackLabels: {
      backend: 'Lõi Firmware (E01 / MQTT)',
      frontend: 'Ngoại tuyến, Cảnh báo & Portal',
    },
    tracks: {
      backend: [
        step('Vòng đời setup() & loop()', 'Khởi động offline-first từ LittleFS, SoftAP L2 và nhịp vòng lặp 5s.', 'intro', section(/^Core 1 ·/)),
        step('ConfigManager & Flash 188 KiB', 'Phân vùng 4 MB, giao dịch .tmp/.bak, apply_rules_only và giữ trạng thái actuator.', section(/^Core 2 ·/)),
        step('HAL BaseDriver & 7 Driver', 'Đa hình DriverRegistry, chốt ADC1 vs ADC2 và 7 thiết bị phần cứng.', section(/^Core 3 ·/)),
        step('MqttHandler & An toàn payload', 'LWT/BIRTH, fallback snake_case/camelCase, chống tràn buffer và che lanKey.', section(/^Core 4 ·/)),
        step('QA Hardening & Phản biện Lõi', 'Tổng hợp PR #73, 99f780e, 7a2d632 và 6 câu hỏi bảo vệ lõi.', section(/^Core 5 ·/)),
      ],
      frontend: [
        step('OfflineQueue & Deadband E03', 'Bộ lọc deadband + heartbeat 5 phút, ADC deadband, tỉa 4 bậc và locked_prefix.', section(/^Edge 1 ·/)),
        step('Bulk Sync E04 & AlertQueue', 'Gửi bù chunk 100 dòng theo boot_session_id và hàng đợi cảnh báo 24 tệp ký HMAC.', section(/^Edge 2 ·/)),
        step('Bus UDP LAN & Rule liên phòng', 'Giao thức UPJ1 cổng 5055, ReplayGuard, PeerGatewayTable và RuleSet đa điều kiện.', section(/^Edge 3 ·/)),
        step('LAN Portal, SoftAP & Bảo mật', 'HTML nhúng PROGMEM, Bento grid, SHA-256 thuần JS, PIN System và Rate Limit 2 tầng.', section(/^Edge 4 ·/)),
      ],
    },
    core: {
      backend: [
        {
          id: 'fw-core-main',
          label: 'main.cpp',
          path: 'firmware/src/main.cpp',
          summary: 'Điều phối setup() offline-first, SoftAP L2 192.168.4.1, vòng đọc cảm biến 5s, cạnh MQTT reconnect và đồng bộ cấu hình.',
          source: 'main-lifecycle.md',
          load: () => import('./core/firmware/main-lifecycle.md?raw').then((m) => m.default),
        },
        {
          id: 'fw-core-config',
          label: 'ConfigManager.cpp',
          path: 'firmware/src/config/config_manager.cpp',
          summary: 'Nạp/lưu /config.json transactional (.tmp/.bak/marker), bảo toàn actuator MT-14, apply_rules_only, rescue_pin, space_name và lanKey.',
          source: 'config-manager.md',
          load: () => import('./core/firmware/config-manager.md?raw').then((m) => m.default),
        },
        {
          id: 'fw-core-drivers',
          label: 'DriverRegistry & 6 Drivers',
          path: 'firmware/src/drivers/base_driver.h, driver_registry.cpp & 6 drivers E01',
          summary: 'HAL đa hình BaseDriver, chốt an toàn GPIO (cấm 6-11, 34-39 output, ép ADC1 MT-11) và chi tiết DHT22/MQ2/LDR/PIR/Relay/Buzzer.',
          source: 'driver-registry-drivers.md',
          load: () => import('./core/firmware/driver-registry-drivers.md?raw').then((m) => m.default),
        },
        {
          id: 'fw-core-mqtt',
          label: 'MqttHandler.cpp',
          path: 'firmware/src/mqtt/mqtt_handler.cpp',
          summary: 'LWT/BIRTH, buffer 16 KB, dual fallback snake_case/camelCase, vá buffer over-read MT-13, che lanKey và định tuyến config/command/sync/ota.',
          source: 'mqtt-handler.md',
          load: () => import('./core/firmware/mqtt-handler.md?raw').then((m) => m.default),
        },
      ],
      frontend: [
        {
          id: 'fw-edge-queue-filter',
          label: 'OfflineQueue & Filter',
          path: 'firmware/src/offline/offline_queue.cpp & offline_telemetry_filter.h',
          summary: 'Lọc deadband + heartbeat 5 phút, JSONL tối đa 400 dòng, cắt tỉa 4 bậc bảo vệ action và khóa tiền tố locked_prefix.',
          source: 'offline-queue-filter.md',
          load: () => import('./core/offline/offline-queue-filter.md?raw').then((m) => m.default),
        },
        {
          id: 'fw-edge-bulk-sync',
          label: 'BulkSyncEngine & Logic',
          path: 'firmware/src/sync/bulk_sync_engine.h & bulk_sync_logic.h',
          summary: 'Máy trạng thái gửi bù chunk 100 dòng / 6.5 KB theo boot_session_id, chờ SYNC_ACK 10s, retry/backoff và khóa prefix.',
          source: 'bulk-sync-engine.md',
          load: () => import('./core/offline/bulk-sync-engine.md?raw').then((m) => m.default),
        },
        {
          id: 'fw-edge-time-sync',
          label: 'Tái tạo giờ Offline → Online',
          path: 'firmware/src/offline/offline_record.h, offline_queue.cpp, bulk_sync_arduino.h & bulk_sync_logic.h',
          summary: 'Ghi offset_ms lúc offline, chốt boot_epoch_ms = now - millis() khi có NTP, lưu .sessions và trừ ngược ra giờ UTC thật.',
          source: 'offline-time-sync.md',
          load: () => import('./core/firmware/offline-time-sync.md?raw').then((m) => m.default),
        },
        {
          id: 'fw-edge-be-edge-sync',
          label: 'EdgeSyncServiceImpl.java (BE)',
          path: 'backend/.../modules/telemetry/sync/service/impl/EdgeSyncServiceImpl.java',
          summary: 'Đầu nhận phía Cloud: cộng bootStartedAt.plusMillis(offsetMs), khử trùng (boot_session_id, seq) và tính bù điện năng.',
          source: 'edge-sync-service.md',
          load: () => import('./core/offline/edge-sync-service.md?raw').then((m) => m.default),
        },
        {
          id: 'fw-edge-alert-queue',
          label: 'AlertQueue (alert_queue.cpp)',
          path: 'firmware/src/offline/alert_queue.h & alert_queue.cpp',
          summary: 'Hàng đợi cảnh báo Edge 24 tệp /alertq/<eventId>.json, ghi nguyên tử .tmp, ký HMAC UPJ:ALERT:1 và xóa khi nhận ALERT_ACK.',
          source: 'alert-queue.md',
          load: () => import('./core/firmware/alert-queue.md?raw').then((m) => m.default),
        },
        {
          id: 'fw-edge-lan-rule',
          label: 'LanSensorBus & RuleEngine',
          path: 'firmware/src/lan/lan_sensor_bus.cpp & firmware/src/rule_engine/rule_engine.cpp',
          summary: 'UDP cổng 5055 ký HMAC-SHA256 + ReplayGuard + PeerGatewayTable và đánh giá luật đa điều kiện + hysteresis/cooldown/priority.',
          source: 'lan-bus-rule-engine.md',
          load: () => import('./core/offline/lan-bus-rule-engine.md?raw').then((m) => m.default),
        },
        {
          id: 'fw-edge-lan-server',
          label: 'LanServer & TokenVerifier',
          path: 'firmware/src/lan_control/lan_server.cpp & token_verifier.cpp',
          summary: 'Embedded HTTP Server cổng 80, xác thực SHA-256 constant-time bằng rescue_pin cấp System (403 nếu chưa cài) và Rate Limit 2 tầng.',
          source: 'lan-server-token.md',
          load: () => import('./core/offline/lan-server-token.md?raw').then((m) => m.default),
        },
        {
          id: 'fw-edge-peer-logger',
          label: 'PeerTable & LanActionLogger',
          path: 'firmware/src/lan_control/peer_gateway_table.h & lan_action_logger.h',
          summary: 'Danh bạ 8 Gateway hàng xóm TTL 30s (cập nhật IP theo MAC, LRU) và cầu nối đẩy lệnh điều khiển LAN vào OfflineQueue.',
          source: 'peer-table-action-logger.md',
          load: () => import('./core/firmware/peer-table-action-logger.md?raw').then((m) => m.default),
        },
        {
          id: 'fw-edge-portal-html',
          label: 'lan_portal_html.h',
          path: 'firmware/src/lan_control/lan_portal_html.h',
          summary: 'Giao diện Rescue Web Portal nhúng Flash PROGMEM, Bento grid đa phòng, SHA-256 thuần JS trên HTTP và fetch song song peers[].',
          source: 'lan-portal-html.md',
          load: () => import('./core/firmware/lan-portal-html.md?raw').then((m) => m.default),
        },
      ],
    },
    legacySteps: [['backend', 0], ['backend', 1], ['backend', 2], ['backend', 3], ['frontend', 0], ['frontend', 1], ['frontend', 2], ['frontend', 3]],
  },
];

const studyHashPattern = /^#study-([^/]+)(?:\/(backend|frontend)(?:\/step\/([1-9]\d*))?|\/step\/([1-9]\d*))?$/;

export function studyFlowFromHash(hash: string) {
  const match = studyHashPattern.exec(hash);
  return studyFlows.find((flow) => flow.id === match?.[1]);
}

export function studyPositionFromHash(hash: string, flow: StudyFlow): StudyPosition {
  const match = studyHashPattern.exec(hash);
  if (match?.[1] !== flow.id) return { track: 'backend', stepIndex: 0 };
  const [, , track, step, legacyStep] = match;
  if (track === 'backend' || track === 'frontend') {
    const stepIndex = Number(step ?? 1) - 1;
    return { track, stepIndex: stepIndex < flow.tracks[track].length ? stepIndex : 0 };
  }
  const [legacyTrack, stepIndex] = flow.legacySteps[Number(legacyStep) - 1] ?? ['backend', 0];
  return { track: legacyTrack, stepIndex };
}

export function studyTrackHash(flowId: string, track: StudyTrack, stepIndex = 0) {
  const hash = '#study-' + flowId + '/' + track;
  return stepIndex === 0 ? hash : hash + '/step/' + (stepIndex + 1);
}
