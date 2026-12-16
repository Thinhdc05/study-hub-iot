import { DocTab } from '../types';
import { studyFlows } from '../study/flows';
import { backendTabId } from '../study/backend/backendPaths';

export const databaseDesignTabId = 'csdl_design';
export const databaseNormalizationTabId = 'csdl_normalization';
export const firmwareFileMapTabId = 'esp32_firmware_file_map';

export const DEFAULT_DOC_TABS: DocTab[] = [
  {
    id: 'personal-study-flows',
    title: 'Luồng đồ án của tôi',
    isBuiltIn: true,
    isExpanded: true,
    icon: 'workflow',
    children: studyFlows.map((flow) => ({
      id: `study-${flow.id}`,
      title: flow.title,
      subtitle: flow.code,
      viewType: 'studyFlow',
      isBuiltIn: true,
    })),
  },
  {
    id: backendTabId,
    title: 'Kiến thức nền Backend',
    viewType: 'backendHandbook',
    isBuiltIn: true,
  },
  {
    id: 'csdl',
    title: '1. Cơ sở dữ liệu',
    icon: 'database',
    isExpanded: true,
    children: [
      {
        id: databaseDesignTabId,
        title: 'Thiết kế CSDL toàn hệ thống',
        viewType: 'databaseDesign',
        isBuiltIn: true,
      },
      {
        id: databaseNormalizationTabId,
        title: 'Chuẩn hóa 1NF, 2NF, 3NF',
        viewType: 'databaseDesign',
        isBuiltIn: true,
      },
      {
        id: 'csdl_erd',
        title: 'ERD tham khảo (bản cũ)',
        icon: 'diagram',
        viewType: 'erd',
        isBuiltIn: true,
      },
      {
        id: 'csdl_tables',
        title: 'Tra bảng và cột (bản cũ)',
        icon: 'table',
        viewType: 'tables',
        isBuiltIn: true,
      },
      {
        id: 'csdl_sql_vs_nosql',
        title: 'SQL vs NoSQL & Tại Sao Chọn PostgreSQL',
        icon: 'scale',
        viewType: 'sqlVsNosql',
        isBuiltIn: true,
      },
      {
        id: 'csdl_personal_tips',
        title: 'Ghi chú & Mẹo thi CSDL của tôi',
        icon: 'note',
        viewType: 'custom',
        isBuiltIn: false,
        content: `# Ghi Chú Riêng Về Cơ Sở Dữ Liệu

## 1. Những điều cần nhớ nằm lòng:
- **UUID:** Dùng thay cho số nguyên tự tăng để chống tấn công đoán ID và hỗ trợ thiết bị Offline tự sinh ID không sợ trùng.
- **JSONB:** Dùng cho attributes và state để hỗ trợ đa hình linh hoạt cho mọi loại cảm biến IoT (DHT22, PIR, Relay...).
- **Chốt chặn GPIO:** Partial unique index uq_devices_controller_active_pin chống cắm trùng chân vật lý trên cùng 1 con chip ESP32.
- **Chốt chặn tiền điện:** Unique index uq_daily_energy_device_date theo (device_id, record_date) chống nhân đôi tiền điện khi tính lại.

## 2. Kịch bản khi bị thầy cô hỏi:
- *Xóa Space thì ESP32 có mất không?* -> Trả lời: **KHÔNG, vì dùng SET NULL!**
- *Xóa Device Template thì các đèn ở nhà dân có mất không?* -> Trả lời: **KHÔNG, vì dùng SET NULL!**
`,
        updatedAt: new Date().toLocaleString('vi-VN'),
      },
    ],
  },
  {
    id: 'tab_esp32_iot',
    title: '2. ESP32 & Giao Tiếp IoT',
    icon: 'cpu',
    isExpanded: true,
    children: [
      {
        id: firmwareFileMapTabId,
        title: 'Bản đồ 69 file Firmware (Chủ sở hữu)',
        icon: 'cpu',
        viewType: 'firmwareFileMap',
        isBuiltIn: true,
      },
      {
        id: 'esp32_hardware',
        title: 'ESP32: Phần Cứng, Pinout & Flash',
        icon: 'cpu',
        viewType: 'esp32Hardware',
        isBuiltIn: true,
      },
      {
        id: 'esp32_mqtt',
        title: 'Giao Thức MQTT & 5 Topics (Chi Tiết Code)',
        icon: 'radio',
        viewType: 'esp32Mqtt',
        isBuiltIn: true,
      },
    ],
  },
  {
    id: 'tab_core_mechanisms',
    title: '3. Các Cơ Chế Cốt Lõi (Shadow, Offline, Rules, Flyway)',
    icon: 'layers',
    isExpanded: true,
    children: [
      {
        id: 'core_device_shadow',
        title: 'Mô Hình Device Shadow (Desired vs Reported)',
        icon: 'gitCompare',
        viewType: 'deviceShadow',
        isBuiltIn: true,
      },
      {
        id: 'core_offline_storage',
        title: 'Bộ Nhớ Flash, LittleFS & Wear Leveling',
        icon: 'hardDrive',
        viewType: 'offlineStorage',
        isBuiltIn: true,
      },
      {
        id: 'core_offline_sync',
        title: 'Hàng Đợi Ring Buffer, JSONL & Bulk Sync',
        icon: 'refreshCw',
        viewType: 'ringBufferSync',
        isBuiltIn: true,
      },
      {
        id: 'core_rule_engine',
        title: 'Động Cơ Luật: Hysteresis, Cooldown & Edge Triggering',
        icon: 'zap',
        viewType: 'ruleEngine',
        isBuiltIn: true,
      },
      {
        id: 'core_flyway_migration',
        title: 'Flyway & DB Migration (DDL, Idempotent, PL/pgSQL)',
        icon: 'gitBranch',
        viewType: 'flywayMigration',
        isBuiltIn: true,
      },
    ],
  },
  {
    id: 'flows',
    title: '4. Năm (05) Luồng Chạy End-to-End',
    icon: 'workflow',
    viewType: 'flows',
    isBuiltIn: true,
    isExpanded: false,
    children: [],
  },
  {
    id: 'viva',
    title: '5. 50 Câu Hỏi Phản Biện (Grill)',
    icon: 'help',
    viewType: 'viva',
    isBuiltIn: true,
    isExpanded: false,
    children: [],
  },
  {
    id: 'live_fix',
    title: '6. Phao Sửa Code Tại Chỗ',
    icon: 'code',
    viewType: 'liveFix',
    isBuiltIn: true,
    isExpanded: false,
    children: [],
  },
];
