import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  Bell,
  BookOpen,
  ChartNoAxesCombined,
  CircleHelp,
  Code2,
  Cpu,
  FileText,
  LayoutDashboard,
  ListTree,
  Monitor,
  Network,
  Search,
  Server,
  ShieldCheck,
  WifiOff,
  Workflow,
} from 'lucide-react';
import { studyFlowFromHash, studyPositionFromHash, studyTrackHash, studyTracks, type StudyFlow } from './flows';
import { normalizeStudySearch, parseStudyDocument, parseStudySections, type StudySection } from './studyDocument';
import { StudyMarkdown } from './StudyMarkdown';
import { downloadStudySource } from './downloadStudySource';
import { backendHash, backendLinksByFlow } from './backend/backendPaths';
import './study.css';

const flowIcons: Record<string, typeof BookOpen> = {
  systems: Network,
  auth: ShieldCheck,
  energy: ChartNoAxesCombined,
  dashboard: LayoutDashboard,
  notifications: Bell,
  offline: WifiOff,
  firmware: Cpu,
};

const modes = [
  { id: 'flow', label: 'Học theo luồng', Icon: Workflow },
  { id: 'full', label: 'Toàn văn', Icon: BookOpen },
  { id: 'quiz', label: 'Tự kiểm tra', Icon: CircleHelp },
] as const;

const trackLabels = {
  backend: { label: 'Backend', Icon: Server },
  frontend: { label: 'Frontend', Icon: Monitor },
};

type StudyMode = (typeof modes)[number]['id'] | 'core';
type StudyDocument = ReturnType<typeof parseStudyDocument>;

export function StudyFlowView({ flow, darkMode }: { flow: StudyFlow; darkMode: boolean }) {
  const [loaded, setLoaded] = useState<{ source: string; document: StudyDocument }>();
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let active = true;
    flow
      .load()
      .then((source) => {
        if (active) setLoaded({ source, document: parseStudyDocument(flow, source) });
      })
      .catch(() => {
        if (active) setLoadError(true);
      });
    return () => {
      active = false;
    };
  }, [flow]);

  if (loadError)
    return (
      <p role="alert" className="study-message">
        Không tải được {flow.source}. Hãy tải lại trang để thử lại.
      </p>
    );
  if (!loaded)
    return (
      <p role="status" className="study-message">
        Đang mở {flow.title}…
      </p>
    );

  return <StudyReader flow={flow} source={loaded.source} study={loaded.document} darkMode={darkMode} />;
}

function StudyReader({
  flow,
  source,
  study,
  darkMode,
}: {
  flow: StudyFlow;
  source: string;
  study: StudyDocument;
  darkMode: boolean;
}) {
  const [mode, setMode] = useState<StudyMode>('flow');
  const [position, setPosition] = useState(() => studyPositionFromHash(window.location.hash, flow));
  const [activeCoreIndex, setActiveCoreIndex] = useState(0);
  const [loadedCore, setLoadedCore] = useState<Record<string, { source: string; sections: StudySection[] }>>({});
  const [coreLoadError, setCoreLoadError] = useState(false);
  const [search, setSearch] = useState('');
  const [tocOpen, setTocOpen] = useState(false);
  const [activeSection, setActiveSection] = useState<string>();
  const [scrollTarget, setScrollTarget] = useState<{ id: string }>();
  const readerRef = useRef<HTMLDivElement>(null);
  const tocRef = useRef<HTMLElement>(null);
  const { track, stepIndex } = position;
  const { steps, sections, questions } = study.tracks[track];
  const { unlinked, brokenReferences } = study;
  const step = steps[stepIndex];
  const backendLesson = mode === 'flow' && track === 'backend' ? backendLinksByFlow[flow.id]?.[stepIndex] : undefined;
  const coreFiles = flow.core?.[track] ?? [];
  const activeCoreFile = coreFiles[activeCoreIndex] ?? coreFiles[0];
  const activeCoreData = activeCoreFile ? loadedCore[activeCoreFile.id] : undefined;
  const coreSections = activeCoreData?.sections ?? [];
  const shownSections = mode === 'core' ? coreSections : mode === 'flow' ? step.sections : sections;
  const Icon = flowIcons[flow.id] ?? BookOpen;

  useEffect(() => {
    setActiveCoreIndex(0);
    setCoreLoadError(false);
    if (mode === 'core' && coreFiles.length === 0) {
      setMode('flow');
    }
  }, [flow.id, track, coreFiles.length, mode]);

  useEffect(() => {
    if (mode !== 'core' || !activeCoreFile || loadedCore[activeCoreFile.id]) {
      setCoreLoadError(false);
      return;
    }
    let active = true;
    setCoreLoadError(false);
    activeCoreFile
      .load()
      .then((raw) => {
        if (!active) return;
        setLoadedCore((prev) => ({
          ...prev,
          [activeCoreFile.id]: {
            source: raw,
            sections: parseStudySections(raw),
          },
        }));
      })
      .catch(() => {
        if (active) setCoreLoadError(true);
      });
    return () => {
      active = false;
    };
  }, [mode, activeCoreFile, loadedCore]);

  const searchIndex = useMemo(
    () =>
      new Map(
        [...sections, ...coreSections].map((section) => [
          section.id,
          normalizeStudySearch(`${section.title}\n${section.body.map((token) => token.raw).join('')}`),
        ])
      ),
    [sections, coreSections]
  );
  const query = normalizeStudySearch(search.trim());
  const visibleToc = shownSections.filter((item) => !query || searchIndex.get(item.id)?.includes(query));

  useEffect(() => {
    function openLinkedStep() {
      const hash = window.location.hash;
      if (studyFlowFromHash(hash)?.id !== flow.id) return;
      setPosition(studyPositionFromHash(hash, flow));
      setMode('flow');
      setSearch('');
      setActiveSection(undefined);
      setTocOpen(false);
      readerRef.current?.closest('main')?.scrollTo({ top: 0 });
    }
    window.addEventListener('hashchange', openLinkedStep);
    return () => window.removeEventListener('hashchange', openLinkedStep);
  }, [flow]);

  useLayoutEffect(() => {
    if (!scrollTarget) return;
    const section = document.getElementById(scrollTarget.id);
    if (section) {
      section.focus({ preventScroll: true });
      section.scrollIntoView({ block: 'start' });
    }
  }, [scrollTarget]);

  useLayoutEffect(() => {
    if (tocOpen && window.matchMedia('(max-width: 1060px)').matches) {
      tocRef.current?.scrollIntoView({ block: 'start' });
      tocRef.current?.focus({ preventScroll: true });
    }
  }, [tocOpen]);

  function changeMode(next: StudyMode) {
    setMode(next);
    setSearch('');
    setActiveSection(undefined);
    setTocOpen(false);
  }

  function selectStep(index: number, moveToReader = false) {
    if (index !== stepIndex) window.history.pushState(null, '', studyTrackHash(flow.id, track, index));
    setPosition({ track, stepIndex: index });
    setSearch('');
    setActiveSection(undefined);
    if (moveToReader || window.matchMedia('(max-width: 700px)').matches) {
      readerRef.current?.scrollIntoView({ block: 'start' });
    }
  }

  function goToSection(section: StudySection, full = false) {
    if (full && !sections.includes(section)) {
      window.history.pushState(null, '', studyTrackHash(flow.id, 'backend'));
      setPosition({ track: 'backend', stepIndex: 0 });
    }
    if (full) changeMode('full');
    setActiveSection(section.id);
    setTocOpen(false);
    setScrollTarget({ id: section.id });
  }

  return (
    <div className={`study-flow study-flow--${flow.id}`}>
      <header className="study-hero">
        <div className="study-hero-content">
          <div className="study-hero-icon">
            <Icon size={26} aria-hidden="true" />
          </div>
          <div>
            <p className="study-course-code">{flow.code}</p>
            <h1>{flow.title}</h1>
            <p className="study-hero-description">{flow.description}</p>
          </div>
        </div>
        <button
          type="button"
          className="study-download"
          onClick={() => downloadStudySource(flow.source, source)}
          title={flow.source}
        >
          <ArrowDownToLine size={16} aria-hidden="true" /> Tải Markdown gốc
        </button>
      </header>

      <nav className="study-track-bar" aria-label="Các phần của luồng">
        {studyTracks.map((id) => {
          const { label: defaultLabel, Icon: TrackIcon } = trackLabels[id];
          const label = flow.trackLabels?.[id] ?? defaultLabel;
          return (
            <a
              key={id}
              href={studyTrackHash(flow.id, id)}
              aria-current={track === id ? 'page' : undefined}
            >
              <TrackIcon size={17} aria-hidden="true" /> {label}
            </a>
          );
        })}
      </nav>

      <nav className="study-mode-bar" aria-label="Cách học">
        {coreFiles.length > 0 && (
          <button type="button" className="study-mode" aria-pressed={mode === 'core'} onClick={() => changeMode('core')}>
            <Code2 size={17} aria-hidden="true" /> Core
            <span className="study-mode-count">{coreFiles.length}</span>
          </button>
        )}
        {modes.map(({ id, label, Icon: ModeIcon }) => (
          <button
            type="button"
            className="study-mode"
            key={id}
            aria-pressed={mode === id}
            onClick={() => changeMode(id)}
            disabled={id === 'quiz' && questions.length === 0}
          >
            <ModeIcon size={17} aria-hidden="true" /> {label}
            {id === 'quiz' && <span className="study-mode-count">{questions.length}</span>}
          </button>
        ))}
      </nav>

      {mode === 'core' && coreFiles.length > 0 && (
        <div className="study-core-bar" role="tablist" aria-label="Các file Core">
          {coreFiles.map((file, idx) => (
            <button
              key={file.id}
              type="button"
              className="study-core-tab"
              aria-pressed={activeCoreIndex === idx}
              onClick={() => {
                setActiveCoreIndex(idx);
                setSearch('');
                setActiveSection(undefined);
              }}
            >
              <FileText size={14} aria-hidden="true" />
              {file.label}
            </button>
          ))}
        </div>
      )}

      {mode === 'flow' && (
        <div
          className="study-map"
          aria-label="Sơ đồ các bước"
          style={{ '--study-steps': steps.length } as CSSProperties}
        >
          {steps.map((item, index) => (
            <button
              type="button"
              key={item.title}
              className="study-step"
              aria-pressed={stepIndex === index}
              onClick={() => selectStep(index)}
            >
              <span className="study-step-number">{index + 1}</span>
              {index < steps.length - 1 && (
                <ArrowRight className="study-step-arrow" size={15} aria-hidden="true" />
              )}
              <span className="study-step-title">{item.title}</span>
              <span className="study-step-summary">{item.summary}</span>
            </button>
          ))}
        </div>
      )}

      {(unlinked.length > 0 || brokenReferences.length > 0) && (
        <details className="study-coverage-warning">
          <summary>
            {unlinked.length} mục chưa gắn · {brokenReferences.length} liên kết cần cập nhật
          </summary>
          {unlinked.map((item) => (
            <button type="button" key={item.id} onClick={() => goToSection(item, true)}>
              {item.title}
            </button>
          ))}
          {brokenReferences.map((item) => (
            <p key={`${item.location}:${item.heading}`}>
              {item.location} · <code>{item.heading}</code>
            </p>
          ))}
        </details>
      )}

      {mode === 'quiz' ? (
        <div className="study-quiz">
          <h2>Câu hỏi tự kiểm tra</h2>
          <p>Tự trả lời trước khi mở đáp án. Mỗi câu có đường dẫn về mục tương ứng trong sổ tay.</p>
          {questions.map((question, index) => (
            <details className="study-question" key={question.sections[0].id}>
              <summary>
                <span className="study-question-number">{index + 1}</span>
                <span>{question.prompt.replace(/^Câu\s+\d+[.:]\s*|^\d+\.\s*/i, '')}</span>
                <span className="study-answer-label">
                  Đáp án <ArrowDown size={14} aria-hidden="true" />
                </span>
              </summary>
              <div className="study-answer">
                {question.sections.map((item, position) => (
                  <StudyMarkdown
                    key={item.id}
                    section={item}
                    darkMode={darkMode}
                    includeHeading={position !== 0}
                    anchored={false}
                  />
                ))}
                <button
                  type="button"
                  className="study-text-button"
                  onClick={() => goToSection(question.sections[0], true)}
                >
                  Đọc trong toàn văn <ArrowRight size={15} aria-hidden="true" />
                </button>
              </div>
            </details>
          ))}
        </div>
      ) : (
        <div className="study-reader" ref={readerRef}>
          <article className="study-article">
            <div className="study-article-header">
              <div>
                <p>
                  {mode === 'core'
                    ? activeCoreFile?.path ?? 'Core'
                    : mode === 'flow'
                      ? `Bước ${stepIndex + 1} / ${steps.length}`
                      : flow.trackLabels?.[track] ?? trackLabels[track].label}
                </p>
                <h2>
                  {mode === 'core'
                    ? activeCoreFile?.label ?? 'Core'
                    : mode === 'flow'
                      ? step.title
                      : 'Toàn văn'}
                </h2>
              </div>
              <button
                type="button"
                className="study-toc-toggle"
                aria-controls="study-toc"
                aria-expanded={tocOpen}
                onClick={() => setTocOpen(!tocOpen)}
              >
                <ListTree size={16} aria-hidden="true" /> Mục lục
              </button>
            </div>
            {mode === 'core' && activeCoreFile && (
              <div className="study-core-meta">
                <p>{activeCoreFile.summary}</p>
                {activeCoreData && (
                  <button
                    type="button"
                    className="study-text-button"
                    onClick={() => downloadStudySource(activeCoreFile.source, activeCoreData.source)}
                  >
                    <ArrowDownToLine size={14} aria-hidden="true" /> Tải {activeCoreFile.source}
                  </button>
                )}
              </div>
            )}
            {backendLesson && (
              <a className="study-related-lesson" href={`${backendHash}/${backendLesson.id}`}>
                <BookOpen size={15} aria-hidden="true" /> Kiến thức nền · {backendLesson.title}
                <ArrowRight size={15} aria-hidden="true" />
              </a>
            )}
            {mode === 'core' && coreLoadError && (
              <p role="alert" className="study-message">
                Không tải được {activeCoreFile?.source}. Hãy thử chọn lại file hoặc tải lại trang.
              </p>
            )}
            {mode === 'core' && !coreLoadError && !activeCoreData && (
              <p role="status" className="study-message">
                Đang mở {activeCoreFile?.label}…
              </p>
            )}
            {mode !== 'core' && shownSections.length === 0 && (
              <p className="study-empty">
                Bước này chưa có mục nguồn. Bạn có thể mở chế độ Toàn văn để tiếp tục đọc.
              </p>
            )}
            {shownSections.map((item) => (
              <StudyMarkdown key={item.id} section={item} darkMode={darkMode} />
            ))}
            {mode === 'flow' && (
              <footer className="study-step-nav">
                {stepIndex > 0 && (
                  <button
                    type="button"
                    className="study-text-button"
                    onClick={() => selectStep(stepIndex - 1, true)}
                  >
                    <ArrowLeft size={16} aria-hidden="true" /> {steps[stepIndex - 1].title}
                  </button>
                )}
                {(stepIndex + 1 < steps.length || questions.length > 0) && (
                  <button
                    type="button"
                    className="study-text-button"
                    onClick={() => {
                      if (stepIndex + 1 < steps.length) selectStep(stepIndex + 1, true);
                      else {
                        changeMode('quiz');
                        readerRef.current?.closest('main')?.scrollTo({ top: 0 });
                      }
                    }}
                  >
                    {steps[stepIndex + 1]?.title ?? 'Tự kiểm tra'} <ArrowRight size={16} aria-hidden="true" />
                  </button>
                )}
                {track === 'backend' && stepIndex === steps.length - 1 && (
                  <a className="study-text-button" href={studyTrackHash(flow.id, 'frontend')}>
                    Học {flow.trackLabels?.frontend ?? trackLabels.frontend.label} <ArrowRight size={16} aria-hidden="true" />
                  </a>
                )}
              </footer>
            )}
          </article>
          <aside
            id="study-toc"
            ref={tocRef}
            tabIndex={-1}
            className={`study-toc ${tocOpen ? 'study-toc--open' : ''}`}
            aria-label="Mục lục tài liệu"
          >
            <div className="study-toc-heading">
              <ListTree size={17} aria-hidden="true" /> Mục lục <span>{shownSections.length}</span>
            </div>
            <label className="study-search">
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                aria-label="Tìm trong tài liệu"
                placeholder="Tìm mục hoặc nội dung…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            <ul>
              {visibleToc.map((item) => (
                <li
                  key={item.id}
                  style={{ '--study-depth': Math.min(item.heading?.depth ?? 1, 4) } as CSSProperties}
                >
                  <button
                    type="button"
                    aria-current={activeSection === item.id ? 'location' : undefined}
                    onClick={() => goToSection(item)}
                  >
                    {item.title}
                  </button>
                </li>
              ))}
            </ul>
            {visibleToc.length === 0 && <p className="study-toc-empty">Không tìm thấy mục phù hợp.</p>}
            {mode === 'flow' && (
              <button type="button" className="study-toc-full" onClick={() => changeMode('full')}>
                <FileText size={15} aria-hidden="true" /> Xem đủ {sections.length} mục
              </button>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
