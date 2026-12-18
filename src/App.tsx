import React, { lazy, Suspense, useState, useEffect, useMemo, useRef } from 'react';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { DatabaseExplorer } from './components/DatabaseExplorer';
import { CustomPageEditor } from './components/CustomPageEditor';
import { ModalAddTab } from './components/ModalAddTab';
import { CurriculumViews } from './components/CurriculumViews';
import { Esp32HardwareView } from './components/Esp32HardwareView';
import { MqttProtocolView } from './components/MqttProtocolView';
import { SqlVsNosqlView } from './components/SqlVsNosqlView';
import { DeviceShadowView } from './components/DeviceShadowView';
import { OfflineStorageView } from './components/OfflineStorageView';
import { OfflineQueueSyncView } from './components/OfflineQueueSyncView';
import { RuleEngineView } from './components/RuleEngineView';
import { FlywayMigrationView } from './components/FlywayMigrationView';
import { DEFAULT_CLUSTERS, DEFAULT_TABLES } from './data/defaultDatabaseSchema';
import { databaseDesignTabId, databaseNormalizationTabId, DEFAULT_DOC_TABS, firmwareFileMapTabId } from './data/defaultDocTabs';
import { DbTable, DocTab, CustomPage } from './types';
import { studyFlowFromHash, studyFlows } from './study/flows';
import { Atlas as StudyFlowView } from './study/Atlas';
import { backendTabId, isBackendStudyHash } from './study/backend/backendPaths';

const BackendHandbookView = lazy(() => import('./study/backend/BackendHandbookView'));
const DatabaseDesignView = lazy(() => import('./study/DatabaseDesignView'));
const FirmwareFileMapView = lazy(() => import('./study/FirmwareFileMapView'));
const databaseLessonTabs = new Set([databaseDesignTabId, databaseNormalizationTabId]);

// Các key lưu trữ ĐỘC LẬP: Dữ liệu bài giảng luôn từ Code, Ghi chú & Thẻ của sinh viên luôn được bảo toàn!
const STORAGE_KEY_USER_CUSTOM_TABS = 'UPJ_USER_CUSTOM_TABS_V1';
const STORAGE_KEY_TABLES_USER_EDITS = 'UPJ_TABLES_USER_EDITS_V1';
const STORAGE_KEY_NOTES = 'UPJ_STUDY_NOTES_V1';
const STORAGE_KEY_EXPANDED = 'UPJ_STUDY_EXPANDED_MAP_V1';
const STORAGE_KEY_THEME = 'UPJ_STUDY_THEME';

export const App: React.FC = () => {
  // 1. Dark mode
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    return localStorage.getItem(STORAGE_KEY_THEME) === 'dark';
  });

  // 2. Thẻ con do Sinh viên tự tạo (Lưu riêng, KHÔNG BAO GIỜ BỊ ĐÈ KHI THẦY THÊM CODE)
  const [userCustomTabs, setUserCustomTabs] = useState<DocTab[]>(() => {
    const saved = localStorage.getItem(STORAGE_KEY_USER_CUSTOM_TABS);
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        console.error('Lỗi đọc user custom tabs:', e);
      }
    }
    return [];
  });

  // 3. Trạng thái đóng/mở cây thư mục (Nhớ vị trí đóng mở của người dùng)
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>(() => {
    const saved = localStorage.getItem(STORAGE_KEY_EXPANDED);
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {}
    }
    return { csdl: true, tab_esp32_iot: true };
  });

  // 4. Ghi chú cá nhân của từng bảng / từng mục
  const [personalNotes, setPersonalNotes] = useState<Record<string, string>>(() => {
    const saved = localStorage.getItem(STORAGE_KEY_NOTES);
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {}
    }
    return {
      table_note_devices: 'Bảng quan trọng nhất phần cứng! Nhớ Partial Unique Index chống cắm trùng chân GPIO!',
      table_note_controllers: 'Nhớ giải thích cờ LWT Last Will and Testament khi chip bị mất nguồn.',
    };
  });

  // 5. Bảng CSDL (Gốc từ code + các ghi chú sửa của người dùng)
  const [tables, setTables] = useState<Record<string, DbTable>>(() => {
    const savedEdits = localStorage.getItem(STORAGE_KEY_TABLES_USER_EDITS);
    if (savedEdits) {
      try {
        const edits = JSON.parse(savedEdits);
        return { ...DEFAULT_TABLES, ...edits };
      } catch (e) {}
    }
    return DEFAULT_TABLES;
  });

  // 6. Active Tab ID
  const [activeTabId, setActiveTabId] = useState(() => {
    const hash = window.location.hash;
    if (databaseLessonTabs.has(hash.slice(1))) return hash.slice(1);
    if (hash.slice(1) === firmwareFileMapTabId) return firmwareFileMapTabId;
    if (isBackendStudyHash(hash)) return backendTabId;
    return `study-${studyFlowFromHash(hash)?.id ?? 'energy'}`;
  });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    function syncStudyTab(event: HashChangeEvent) {
      const hash = window.location.hash;
      if (databaseLessonTabs.has(hash.slice(1))) {
        setExpandedMap((prev) => ({ ...prev, csdl: true }));
        setActiveTabId(hash.slice(1));
        setSidebarOpen(false);
        return;
      }
      if (hash.slice(1) === firmwareFileMapTabId) {
        setExpandedMap((prev) => ({ ...prev, tab_esp32_iot: true }));
        setActiveTabId(firmwareFileMapTabId);
        setSidebarOpen(false);
        return;
      }
      if (isBackendStudyHash(hash)) {
        setActiveTabId(backendTabId);
        setSidebarOpen(false);
        return;
      }
      const flow = studyFlowFromHash(hash);
      if (flow) {
        setExpandedMap((prev) => ({ ...prev, 'personal-study-flows': true }));
        setActiveTabId(`study-${flow.id}`);
        setSidebarOpen(false);
      } else if (!hash) {
        const previousHash = new URL(event.oldURL).hash;
        if (databaseLessonTabs.has(previousHash.slice(1)) || previousHash.slice(1) === firmwareFileMapTabId || isBackendStudyHash(previousHash) || studyFlowFromHash(previousHash)) {
          setActiveTabId('study-energy');
        }
      }
    }
    window.addEventListener('hashchange', syncStudyTab);
    return () => window.removeEventListener('hashchange', syncStudyTab);
  }, []);

  useEffect(() => {
    if (activeTabId !== backendTabId) mainRef.current?.scrollTo({ top: 0 });
  }, [activeTabId]);

  useEffect(() => {
    if (!sidebarOpen) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setSidebarOpen(false);
    }
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [sidebarOpen]);

  // Modal State
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [addModalParentId, setAddModalParentId] = useState<string | null>(null);

  // TỰ ĐỘNG HỢP NHẤT THÔNG MINH (SMART MERGE):
  // Bài giảng của Thầy luôn cập nhật mới nhất từ code + Thẻ của sinh viên tự tạo luôn nối vào đúng chỗ!
  const mergedTabs = useMemo<DocTab[]>(() => {
    const attachChildren = (builtInList: DocTab[]): DocTab[] => {
      return builtInList.map((item) => {
        // Tìm các thẻ con do sinh viên tự thêm vào item này
        const customChildren = userCustomTabs.filter((ct) => ct.parentId === item.id);
        const builtInChildren = item.children ? attachChildren(item.children) : [];

        const isExpanded = expandedMap[item.id] !== undefined 
          ? expandedMap[item.id] 
          : (item.isExpanded ?? true);

        return {
          ...item,
          isExpanded,
          children: [...builtInChildren, ...customChildren],
        };
      });
    };

    // Các thẻ gốc của hệ thống + các thẻ gốc do sinh viên tự tạo
    const rootBuiltIn = attachChildren(DEFAULT_DOC_TABS);
    const rootCustom = userCustomTabs.filter((ct) => !ct.parentId);

    return [...rootBuiltIn, ...rootCustom];
  }, [userCustomTabs, expandedMap]);

  // Tìm tab đang active trong cây
  const findTabInTree = (tree: DocTab[], id: string): DocTab | null => {
    for (const item of tree) {
      if (item.id === id) return item;
      if (item.children && item.children.length > 0) {
        const found = findTabInTree(item.children, id);
        if (found) return found;
      }
    }
    return null;
  };

  const activeTab = findTabInTree(mergedTabs, activeTabId);
  const activeStudyFlow = activeTab?.viewType === 'studyFlow'
    ? studyFlows.find((flow) => activeTab.id === `study-${flow.id}`)
    : undefined;
  const isStudyReader = Boolean(activeStudyFlow) || activeTab?.viewType === 'backendHandbook' || activeTab?.viewType === 'databaseDesign' || activeTab?.viewType === 'firmwareFileMap';

  // Lưu tự động
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY_USER_CUSTOM_TABS, JSON.stringify(userCustomTabs));
  }, [userCustomTabs]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY_EXPANDED, JSON.stringify(expandedMap));
  }, [expandedMap]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY_NOTES, JSON.stringify(personalNotes));
  }, [personalNotes]);

  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
      localStorage.setItem(STORAGE_KEY_THEME, 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem(STORAGE_KEY_THEME, 'light');
    }
  }, [darkMode]);

  // Xử lý đóng / mở thẻ
  const handleToggleExpand = (tabId: string) => {
    setExpandedMap((prev) => ({
      ...prev,
      [tabId]: prev[tabId] !== undefined ? !prev[tabId] : false,
    }));
  };

  // Chọn tab
  const handleSelectTab = (tabId: string) => {
    const tab = findTabInTree(mergedTabs, tabId);
    if (!tab) return;

    if (tab.children?.length && !tab.viewType) {
      handleToggleExpand(tabId);
      tabId = tab.children[0].id;
    }

    if (databaseLessonTabs.has(tabId) || tabId === firmwareFileMapTabId || tabId === backendTabId || studyFlowFromHash(`#${tabId}`)) {
      window.location.hash = tabId;
    } else if (databaseLessonTabs.has(window.location.hash.slice(1)) || window.location.hash.slice(1) === firmwareFileMapTabId || studyFlowFromHash(window.location.hash) || isBackendStudyHash(window.location.hash)) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    }

    setActiveTabId(tabId);
    setSidebarOpen(false);
  };

  // Mở modal tạo thẻ con
  const handleOpenAddModal = (parentId: string | null) => {
    setAddModalParentId(parentId);
    setIsAddModalOpen(true);
  };

  // Tạo thẻ mới (Lưu an toàn vào userCustomTabs)
  const handleAddTab = (newTab: DocTab, parentId: string | null) => {
    setUserCustomTabs((prev) => [...prev, newTab]);
    if (parentId) {
      setExpandedMap((prev) => ({ ...prev, [parentId]: true }));
    }
    setActiveTabId(newTab.id);
  };

  // Xóa thẻ do người dùng tạo
  const handleDeleteTab = (tabId: string) => {
    setUserCustomTabs((prev) => prev.filter((t) => t.id !== tabId && t.parentId !== tabId));
    setActiveTabId('csdl_erd');
  };

  // Sửa nội dung trang Notion cá nhân
  const handleUpdateTabContent = (updatedPage: CustomPage) => {
    setUserCustomTabs((prev) =>
      prev.map((t) =>
        t.id === updatedPage.id
          ? {
              ...t,
              title: updatedPage.title,
              content: updatedPage.content,
              updatedAt: updatedPage.updatedAt,
            }
          : t
      )
    );
  };

  // Cập nhật bảng CSDL
  const handleUpdateTable = (tableName: string, updatedTable: DbTable) => {
    setTables((prev) => {
      const next = { ...prev, [tableName]: updatedTable };
      localStorage.setItem(STORAGE_KEY_TABLES_USER_EDITS, JSON.stringify(next));
      return next;
    });
  };

  // Sao lưu / Phục hồi
  const handleExportData = () => {
    const backup = {
      exportDate: new Date().toISOString(),
      userCustomTabs,
      personalNotes,
      tables,
    };
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(backup, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `upj-defense-notes-${new Date().toISOString().slice(0, 10)}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  const handleImportData = (jsonData: string) => {
    try {
      const data = JSON.parse(jsonData);
      if (data.userCustomTabs) setUserCustomTabs(data.userCustomTabs);
      if (data.personalNotes) setPersonalNotes(data.personalNotes);
      if (data.tables) setTables(data.tables);
      alert('Nhập dữ liệu thành công! Toàn bộ ghi chú riêng của bạn đã được tải lại an toàn.');
    } catch (e) {
      alert('File sao lưu không hợp lệ!');
    }
  };

  const handleResetToDefault = () => {
    if (window.confirm('Khôi phục các bảng về mặc định? Các thẻ ghi chú riêng của bạn vẫn được giữ nguyên!')) {
      setTables(DEFAULT_TABLES);
      localStorage.removeItem(STORAGE_KEY_TABLES_USER_EDITS);
      alert('Đã đồng bộ lại bài giảng gốc!');
    }
  };

  const parentForModal = addModalParentId ? findTabInTree(mergedTabs, addModalParentId) : null;

  return (
    <div className="study-app-shell flex h-screen bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100 overflow-hidden">
      {/* Sidebar - Cây tài liệu Google Docs */}
      {sidebarOpen && <button type="button" className="study-sidebar-backdrop" aria-label="Đóng danh sách tài liệu" onClick={() => setSidebarOpen(false)} />}
      <Sidebar
        tabs={mergedTabs}
        activeTabId={activeTabId}
        mobileOpen={sidebarOpen}
        onCloseMobile={() => setSidebarOpen(false)}
        onSelectTab={handleSelectTab}
        onToggleExpand={handleToggleExpand}
        onOpenAddTabModal={handleOpenAddModal}
        onDeleteTab={handleDeleteTab}
      />

      {/* Main Content View */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <Header
          darkMode={darkMode}
          setDarkMode={setDarkMode}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
          onExportData={handleExportData}
          onImportData={handleImportData}
          onResetToDefault={handleResetToDefault}
        />

        <main ref={mainRef} className={`flex-1 overflow-y-auto ${isStudyReader ? 'study-main-padding' : 'p-6 lg:p-8'}`}>
          <div className={isStudyReader ? 'study-content-width' : 'max-w-6xl mx-auto'}>
            {activeStudyFlow && <StudyFlowView key={activeStudyFlow.id} flow={activeStudyFlow} darkMode={darkMode} />}
            {activeTab?.viewType === 'databaseDesign' && (
              <Suspense fallback={<p className="study-message" role="status">Đang mở bài đọc CSDL…</p>}>
                <DatabaseDesignView
                  darkMode={darkMode}
                  normalization={activeTab.id === databaseNormalizationTabId}
                />
              </Suspense>
            )}
            {activeTab?.viewType === 'firmwareFileMap' && (
              <Suspense fallback={<p className="study-message" role="status">Đang mở bản đồ Firmware…</p>}>
                <FirmwareFileMapView darkMode={darkMode} />
              </Suspense>
            )}
            {activeTab?.viewType === 'backendHandbook' && (
              <Suspense fallback={<p className="study-message" role="status">Đang mở cẩm nang Backend…</p>}>
                <BackendHandbookView darkMode={darkMode} />
              </Suspense>
            )}
            {/* View 1: Sơ đồ ERD */}
            {activeTab?.viewType === 'erd' && (
              <DatabaseExplorer
                initialTab="erd"
                tables={tables}
                clusters={DEFAULT_CLUSTERS}
                darkMode={darkMode}
                onUpdateTable={handleUpdateTable}
                personalNotes={personalNotes}
                onSavePersonalNote={(k, n) => setPersonalNotes((prev) => ({ ...prev, [k]: n }))}
              />
            )}

            {/* View 2: Chi tiết 16 Bảng & Trường */}
            {activeTab?.viewType === 'tables' && (
              <DatabaseExplorer
                initialTab="tables"
                tables={tables}
                clusters={DEFAULT_CLUSTERS}
                darkMode={darkMode}
                onUpdateTable={handleUpdateTable}
                personalNotes={personalNotes}
                onSavePersonalNote={(k, n) => setPersonalNotes((prev) => ({ ...prev, [k]: n }))}
              />
            )}

            {/* View: SQL vs NoSQL & Why PostgreSQL */}
            {activeTab?.viewType === 'sqlVsNosql' && (
              <SqlVsNosqlView
                personalNotes={personalNotes}
                onSavePersonalNote={(k, n) => setPersonalNotes((prev) => ({ ...prev, [k]: n }))}
              />
            )}

            {/* View: ESP32 Hardware */}
            {activeTab?.viewType === 'esp32Hardware' && (
              <Esp32HardwareView
                personalNotes={personalNotes}
                onSavePersonalNote={(k, n) => setPersonalNotes((prev) => ({ ...prev, [k]: n }))}
              />
            )}

            {/* View: ESP32 MQTT Protocol */}
            {activeTab?.viewType === 'esp32Mqtt' && (
              <MqttProtocolView
                personalNotes={personalNotes}
                onSavePersonalNote={(k, n) => setPersonalNotes((prev) => ({ ...prev, [k]: n }))}
              />
            )}

            {/* View: Device Shadow (Desired vs Reported) */}
            {activeTab?.viewType === 'deviceShadow' && (
              <DeviceShadowView
                personalNotes={personalNotes}
                onSavePersonalNote={(k, n) => setPersonalNotes((prev) => ({ ...prev, [k]: n }))}
              />
            )}

            {/* View: Offline Storage & LittleFS & Wear Leveling */}
            {activeTab?.viewType === 'offlineStorage' && (
              <OfflineStorageView
                personalNotes={personalNotes}
                onSavePersonalNote={(k, n) => setPersonalNotes((prev) => ({ ...prev, [k]: n }))}
              />
            )}

            {/* View: Offline Queue (JSONL) & Bulk Sync */}
            {activeTab?.viewType === 'ringBufferSync' && (
              <OfflineQueueSyncView
                personalNotes={personalNotes}
                onSavePersonalNote={(k, n) => setPersonalNotes((prev) => ({ ...prev, [k]: n }))}
              />
            )}

            {/* View: Rule Engine (Hysteresis & Cooldown) */}
            {activeTab?.viewType === 'ruleEngine' && (
              <RuleEngineView
                personalNotes={personalNotes}
                onSavePersonalNote={(k, n) => setPersonalNotes((prev) => ({ ...prev, [k]: n }))}
              />
            )}

            {/* View: Flyway & DB Migration */}
            {activeTab?.viewType === 'flywayMigration' && (
              <FlywayMigrationView
                personalNotes={personalNotes}
                onSavePersonalNote={(k, n) => setPersonalNotes((prev) => ({ ...prev, [k]: n }))}
              />
            )}

            {/* View: Flows, Viva, LiveFix */}
            {activeTab?.viewType && ['flows', 'viva', 'liveFix'].includes(activeTab.viewType) && (
              <CurriculumViews view={activeTab.viewType as any} />
            )}

            {/* View: Custom Notion-style Page / Tab Note do Sinh Viên tự tạo */}
            {activeTab && (!activeTab.viewType || activeTab.viewType === 'custom') && (
              <CustomPageEditor
                page={{
                  id: activeTab.id,
                  title: activeTab.title,
                  category: 'Thẻ cá nhân của tôi',
                  content: activeTab.content || '',
                  updatedAt: activeTab.updatedAt || '',
                }}
                onUpdatePage={handleUpdateTabContent}
                onDeletePage={handleDeleteTab}
              />
            )}
          </div>
        </main>
      </div>

      {/* Modal Add Tab */}
      <ModalAddTab
        isOpen={isAddModalOpen}
        parentId={addModalParentId}
        parentTitle={parentForModal?.title}
        onClose={() => setIsAddModalOpen(false)}
        onAddTab={handleAddTab}
      />
    </div>
  );
};
