import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import type { Tokens } from 'marked';
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  Code2,
  Database,
  FileText,
  GitBranch,
  GraduationCap,
  Layers3,
  ListTree,
  Network,
  Route,
  Search,
  Server,
  ShieldCheck,
  KeyRound,
} from 'lucide-react';
import { studyFlows } from '../flows';
import { normalizeStudySearch, markdown, parseStudySections, type StudySection } from '../studyDocument';
import { StudyMarkdown } from '../StudyMarkdown';
import { downloadStudySource } from '../downloadStudySource';
import source from '../../../SPRING_BOOT_BACKEND_MASTER_HANDBOOK.md?raw';
import { backendHash, flowHashForLesson, roadmapHash } from './backendPaths';
import { backendTopics, type BackendTopic } from './backendTopics';
import { backendQuestions } from './backendQuiz';
import { backendDeepDives } from './backendDeepDive';
import './backendStudy.css';

const BackendRoadmapView = lazy(() => import('./BackendRoadmapView'));

const sourceFilename = 'SPRING_BOOT_BACKEND_MASTER_HANDBOOK.md';
const progressKey = 'UPJ_BACKEND_VIVA_V1';
const sections = parseStudySections(source);
const vivaChapter = sections.find((section) => /^VŨ TRỤ 7:/.test(section.title));
const vivaAnswerSection = sections.find((section) => section.title.startsWith('✅ ĐÁP ÁN'));
const sourceIds = new Set(sections.map((section) => section.id));
const quizIds = new Set(backendQuestions.map((question) => question.id));
const topicsById = new Map(backendTopics.map((topic) => [topic.id, topic]));
const topicSections = new Map(
  backendTopics.map((topic) => [topic.id, sections.filter((section) => topic.source.test(section.title))])
);
const codeSections = new Map(
  backendTopics.map((topic) => [
    topic.id,
    {
      id: `backend-example-${topic.id}`,
      title: topic.example.file,
      body: markdown.lexer(`\`\`\`${topic.example.language}\n${topic.example.snippet}\n\`\`\``),
    },
  ])
);
const deepSections = new Map(
  Object.entries(backendDeepDives).map(([id, entries]) => [
    id,
    entries.map((entry, index) => ({
      id: `backend-deep-${id}-${index + 1}`,
      title: entry.title,
      body: markdown.lexer(entry.markdown),
    })),
  ])
);
const lessonContents = [
  { id: 'backend-lesson-overview', label: 'Tổng quan' },
  { id: 'backend-lesson-deep', label: 'Học chuyên sâu' },
  { id: 'backend-lesson-practice', label: 'Thử tình huống' },
  { id: 'backend-lesson-example', label: 'Mã nguồn' },
  { id: 'backend-lesson-original', label: 'Nội dung cẩm nang' },
];

function originalQuestionItems(section?: StudySection) {
  const list = section?.body.find((token): token is Tokens.List => token.type === 'list' && token.ordered);
  return list?.items ?? [];
}

const originalVivaQuestions = originalQuestionItems(vivaChapter);
const originalVivaAnswers = originalQuestionItems(vivaAnswerSection);

const topicIcons = {
  transactions: GitBranch,
  security: ShieldCheck,
  tokens: KeyRound,
  persistence: Database,
  web: Network,
  core: Layers3,
  integration: Code2,
  build: Server,
};
const traces: Record<string, string[]> = {
  transactions: ['Controller', 'Transaction Proxy', 'Service', 'PostgreSQL'],
  security: ['HTTP request', 'JWT Filter', 'Authorization', 'Controller'],
  tokens: ['Bearer token', 'Chữ ký và hạn', 'Loại token', 'Tài khoản'],
  persistence: ['Service', 'Spring Data', 'Hibernate', 'PostgreSQL'],
  web: ['Security', 'DispatcherServlet', 'JSON và validation', 'Controller'],
  core: ['Đăng ký bean', 'ApplicationContext', 'Constructor injection'],
  integration: ['Ghi dữ liệu', 'Commit', 'Listener', 'MQTT publish'],
};
const tabs = [
  { id: 'learn', label: 'Chủ đề', icon: Layers3, href: backendHash },
  { id: 'roadmap', label: 'Roadmap 6 tuần', icon: Route, href: roadmapHash },
  { id: 'viva', label: 'Luyện bảo vệ', icon: GraduationCap, href: `${backendHash}/viva` },
  { id: 'source', label: 'Cẩm nang gốc', icon: BookOpen, href: `${backendHash}/source` },
] as const;

function sourcePath(id?: string) {
  return id ? `${backendHash}/source/${id}` : `${backendHash}/source`;
}

function jumpToHeading(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  const modeBar = target.closest('.backend-study')?.querySelector('.study-mode-bar');
  if (modeBar) {
    target.style.setProperty('--backend-scroll-offset', `${modeBar.getBoundingClientRect().height + 56}px`);
  }
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'start' });
}

function readRoute() {
  const segments = window.location.hash.slice(backendHash.length).split('/').slice(1);
  const [page, rawDetail] = segments;
  let detail = rawDetail ?? '';
  try {
    detail = decodeURIComponent(detail);
  } catch {
    detail = '';
  }
  if (page === 'source') return { mode: 'source', detail: sourceIds.has(detail) ? detail : '' } as const;
  if (page === 'viva') return { mode: 'viva', detail: topicsById.has(detail) ? detail : '' } as const;
  if (page === 'roadmap') return { mode: 'roadmap', detail } as const;
  return { mode: 'learn', detail: topicsById.has(page) ? page : '' } as const;
}

function readProgress() {
  try {
    const saved = JSON.parse(localStorage.getItem(progressKey) ?? '[]');
    return new Set<number>(Array.isArray(saved) ? saved.filter((id) => quizIds.has(id)) : []);
  } catch {
    return new Set<number>();
  }
}

export default function BackendHandbookView({ darkMode }: { darkMode: boolean }) {
  const [route, setRoute] = useState(readRoute);
  const [practiced, setPracticed] = useState(readProgress);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const updateRoute = () => setRoute(readRoute());
    window.addEventListener('hashchange', updateRoute);
    return () => window.removeEventListener('hashchange', updateRoute);
  }, []);

  useLayoutEffect(() => {
    if (route.mode === 'source' && route.detail) {
      jumpToHeading(route.detail);
    } else {
      root.current?.closest('main')?.scrollTo({ top: 0 });
    }
  }, [route]);

  function togglePracticed(id: number) {
    const next = new Set(practiced);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPracticed(next);
    try {
      localStorage.setItem(progressKey, JSON.stringify([...next]));
    } catch {
      /* Progress still works in this session. */
    }
  }

  const topic = topicsById.get(route.detail);
  const inLibrary = route.mode === 'learn' && !topic;

  return (
    <div className={`study-flow backend-study${inLibrary ? '' : ' backend-study--inner'}`} ref={root}>
      <header className="study-hero backend-hero">
        <div className="study-hero-content">
          <div className="study-hero-icon">
            <GraduationCap size={27} aria-hidden="true" />
          </div>
          <div>
            <h1>Kiến thức nền Backend</h1>
            {inLibrary && (
              <p className="study-hero-description">
                Học cơ chế, đọc ví dụ trong UPJ Grad IoT và tập trả lời khi bảo vệ.
              </p>
            )}
          </div>
        </div>
        <a className="backend-progress" href={`${backendHash}/viva`}>
          <strong>
            {practiced.size}/{backendQuestions.length}
          </strong>
          <span>câu đã tự nói được</span>
        </a>
      </header>

      <nav className="study-mode-bar" aria-label="Cách học kiến thức nền">
        {tabs.map(({ id, label, icon: Icon, href }) => (
          <a
            key={id}
            href={href}
            className="study-mode"
            aria-current={route.mode === id ? 'page' : undefined}
          >
            <Icon size={17} aria-hidden="true" /> {label}
          </a>
        ))}
      </nav>

      {route.mode === 'learn' &&
        (topic ? <BackendLesson key={topic.id} topic={topic} darkMode={darkMode} /> : <BackendLibrary />)}
      {route.mode === 'roadmap' && (
        <Suspense fallback={<p className="study-message" role="status">Đang mở lộ trình Backend…</p>}>
          <BackendRoadmapView detail={route.detail} darkMode={darkMode} />
        </Suspense>
      )}
      {route.mode === 'viva' && (
        <BackendViva
          key={route.detail}
          topic={topic}
          practiced={practiced}
          onToggle={togglePracticed}
          darkMode={darkMode}
        />
      )}
      {route.mode === 'source' && <BackendSource darkMode={darkMode} selected={route.detail} />}
    </div>
  );
}

function BackendLibrary() {
  return (
    <section aria-labelledby="backend-library-title">
      <div className="backend-library-heading">
        <div>
          <h2 id="backend-library-title">Chọn chủ đề để ôn</h2>
          <p>Từng bài có cơ chế, đoạn code trong dự án và tình huống để tự thử.</p>
        </div>
        <a className="backend-text-link" href={`${backendHash}/transactions`}>
          Bắt đầu với Transaction <ArrowRight size={16} aria-hidden="true" />
        </a>
      </div>
      <div className="backend-topic-grid">
        {backendTopics.map((topic) => {
          const Icon = topicIcons[topic.id];
          return (
            <a href={`${backendHash}/${topic.id}`} className="backend-topic-card" key={topic.id}>
              <span className="backend-topic-icon">
                <Icon size={20} aria-hidden="true" />
              </span>
              <span className="backend-topic-scope">{topic.scope}</span>
              <h3>{topic.title}</h3>
              <p>{topic.intro}</p>
              <span className="backend-card-action">
                Mở bài <ArrowRight size={15} aria-hidden="true" />
              </span>
            </a>
          );
        })}
      </div>
    </section>
  );
}

function BackendLesson({ topic, darkMode }: { topic: BackendTopic; darkMode: boolean }) {
  const [selected, setSelected] = useState<number>();
  const choice = topic.scenario.choices[selected];
  const questions = backendQuestions.filter((question) => question.topic === topic.id);
  const projectFlows = studyFlows.filter((flow) => topic.flows.includes(flow.id));
  const references = topicSections.get(topic.id) ?? [];
  const detailed = deepSections.get(topic.id) ?? [];
  const Icon = topicIcons[topic.id];
  const trace = traces[topic.id];
  return (
    <section className="backend-lesson">
      <div className="backend-lesson-nav">
        <a className="backend-text-link" href={backendHash}>
          <ArrowLeft size={16} aria-hidden="true" /> Tất cả chủ đề
        </a>
        <label>
          <span className="sr-only">Đổi chủ đề</span>
          <select
            value={topic.id}
            onChange={(event) => {
              window.location.hash = `${backendHash}/${event.target.value}`;
            }}
          >
            {backendTopics.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="backend-lesson-heading">
        <span className="backend-topic-icon">
          <Icon size={22} aria-hidden="true" />
        </span>
        <div>
          <h2>{topic.title}</h2>
          <p>{topic.intro}</p>
        </div>
      </div>
      <nav className="backend-lesson-contents" aria-label="Nội dung bài học">
        {lessonContents.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            className={id === 'backend-lesson-deep' ? 'backend-depth-link' : undefined}
            onClick={() => jumpToHeading(id)}
          >
            {label}
            {id === 'backend-lesson-original' && <span>{references.length} mục</span>}
          </button>
        ))}
      </nav>
      <div className="backend-lesson-grid">
        <div className="backend-lesson-main">
          <section
            className="backend-panel backend-lesson-overview"
            id="backend-lesson-overview"
            tabIndex={-1}
          >
            <h3>Cơ chế cần nắm</h3>
            {trace && (
              <ol className="backend-trace" aria-label="Thứ tự xử lý">
                {trace.map((step, index) => (
                  <li key={step}>
                    {index > 0 && <ArrowRight size={13} aria-hidden="true" />}
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
            )}
            <dl className="backend-concepts">
              {topic.concepts.map((concept) => (
                <div key={concept.title}>
                  <dt>{concept.title}</dt>
                  <dd>{concept.text}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="backend-panel backend-lesson-deep" id="backend-lesson-deep" tabIndex={-1}>
            <h3>Học chuyên sâu</h3>
            <nav className="backend-section-index" aria-label="Mục lục học chuyên sâu">
              {detailed.map((item) => (
                <button key={item.id} type="button" onClick={() => jumpToHeading(item.id)}>
                  {item.title}
                </button>
              ))}
            </nav>
            {detailed.map((item) => (
              <section
                className="backend-deep-section"
                key={item.id}
                id={item.id}
                tabIndex={-1}
                aria-labelledby={`${item.id}-title`}
              >
                <h4 id={`${item.id}-title`}>{item.title}</h4>
                <StudyMarkdown section={item} darkMode={darkMode} includeHeading={false} anchored={false} />
              </section>
            ))}
          </section>
          <section className="backend-panel backend-lesson-example" id="backend-lesson-example" tabIndex={-1}>
            <h3>Trong mã nguồn</h3>
            <p className="backend-file">
              <Code2 size={16} aria-hidden="true" /> {topic.example.file}
            </p>
            <p>{topic.example.text}</p>
            <StudyMarkdown
              section={codeSections.get(topic.id)!}
              darkMode={darkMode}
              includeHeading={false}
              anchored={false}
            />
          </section>
        </div>
        <aside className="backend-lesson-side">
          <section className="backend-panel backend-scenario" id="backend-lesson-practice" tabIndex={-1}>
            <h3>Thử tình huống</h3>
            <p>{topic.scenario.prompt}</p>
            <div className="backend-choices" role="group" aria-label="Chọn tình huống">
              {topic.scenario.choices.map((option, index) => (
                <button
                  type="button"
                  key={option.label}
                  aria-pressed={selected === index}
                  onClick={() => setSelected(index)}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <div className="backend-outcome" aria-live="polite">
              {choice && (
                <>
                  <strong>{choice.outcome}</strong>
                  <p>{choice.explanation}</p>
                </>
              )}
            </div>
          </section>
          <section className="backend-panel backend-references">
            <h3>Đọc tiếp</h3>
            {questions.length > 0 && (
              <a className="backend-text-link" href={`${backendHash}/viva/${topic.id}`}>
                <GraduationCap size={16} aria-hidden="true" /> Luyện {questions.length} câu về chủ đề này
              </a>
            )}
            {projectFlows.map((flow) => (
              <a className="backend-text-link" key={flow.id} href={flowHashForLesson(flow.id, topic.id)}>
                <Network size={15} aria-hidden="true" /> {flow.title} · {flow.code}
              </a>
            ))}
            <button
              className="study-text-button"
              type="button"
              onClick={() => jumpToHeading('backend-lesson-original')}
            >
              <BookOpen size={16} aria-hidden="true" /> Đọc đủ {references.length} mục cẩm nang của bài
            </button>
          </section>
        </aside>
      </div>
      <section className="backend-panel backend-lesson-original" id="backend-lesson-original" tabIndex={-1}>
        <div className="backend-original-heading">
          <div>
            <h3>Nội dung cẩm nang của chủ đề</h3>
            <p>Đọc nguyên văn các mục liên quan và đối chiếu với phần bài học.</p>
          </div>
          <a className="backend-text-link" href={sourcePath()}>
            <BookOpen size={16} aria-hidden="true" /> Mở toàn bộ cẩm nang
          </a>
        </div>
        <nav className="backend-section-index" aria-label="Mục lục nguyên văn theo chủ đề">
          {references.map((item) => (
            <button key={item.id} type="button" onClick={() => jumpToHeading(item.id)}>
              {item.title}
            </button>
          ))}
        </nav>
        <div className="backend-original-body">
          {references.map((item) => (
            <StudyMarkdown key={item.id} section={item} darkMode={darkMode} />
          ))}
        </div>
      </section>
    </section>
  );
}

function BackendViva({
  topic,
  practiced,
  onToggle,
  darkMode,
}: {
  topic?: BackendTopic;
  practiced: Set<number>;
  onToggle: (id: number) => void;
  darkMode: boolean;
}) {
  const [pendingOnly, setPendingOnly] = useState(false);
  const questions = backendQuestions.filter(
    (question) => (!topic || question.topic === topic.id) && (!pendingOnly || !practiced.has(question.id))
  );
  return (
    <section className="backend-panel backend-viva">
      <div className="backend-library-heading">
        <div>
          <h2>Luyện trả lời hội đồng</h2>
          <p>Thử nói thành lời trước, sau đó đối chiếu với gợi ý và các ý cần nhắc.</p>
        </div>
        <label className="backend-viva-filter">
          <input
            type="checkbox"
            checked={pendingOnly}
            onChange={(event) => setPendingOnly(event.target.checked)}
          />{' '}
          Chỉ câu chưa luyện
        </label>
      </div>
      {topic && (
        <a className="backend-text-link backend-viva-all" href={`${backendHash}/viva`}>
          <ArrowLeft size={16} aria-hidden="true" /> Xem đủ {backendQuestions.length} câu
        </a>
      )}
      {questions.length === 0 && <p>Bạn đã đánh dấu tất cả câu hỏi trong danh sách này.</p>}
      <div className="backend-questions">
        {questions.map((question) => (
          <details className="study-question backend-question" key={question.id}>
            <summary>
              <span className="study-question-number">{question.id}</span>
              <span className="backend-question-title">
                <small>{topicsById.get(question.topic)?.title}</small>
                {question.prompt}
              </span>
              {practiced.has(question.id) && (
                <Check size={18} className="backend-practiced-check" aria-label="Đã nói được" />
              )}
              <span className="study-answer-label">Gợi ý</span>
            </summary>
            <div className="study-answer backend-answer">
              <p>{question.answer}</p>
              <ul className="backend-keywords" aria-label="Các ý cần nhắc">
                {question.keywords.map((keyword) => (
                  <li key={keyword}>{keyword}</li>
                ))}
              </ul>
              <VivaSourceExcerpt id={question.id} darkMode={darkMode} />
              <div className="backend-answer-actions">
                <button
                  type="button"
                  className="study-text-button"
                  aria-pressed={practiced.has(question.id)}
                  onClick={() => onToggle(question.id)}
                >
                  <Check size={16} aria-hidden="true" />{' '}
                  {practiced.has(question.id) ? 'Đã nói được' : 'Đánh dấu đã nói được'}
                </button>
                <a className="backend-text-link" href={`${backendHash}/${question.topic}`}>
                  Ôn lại chủ đề <ArrowRight size={16} aria-hidden="true" />
                </a>
              </div>
            </div>
          </details>
        ))}
      </div>
      <a className="backend-text-link backend-viva-source" href={sourcePath(vivaChapter?.id)}>
        <FileText size={16} aria-hidden="true" /> Xem bộ câu hỏi trong cẩm nang gốc
      </a>
    </section>
  );
}

function VivaSourceExcerpt({ id, darkMode }: { id: number; darkMode: boolean }) {
  const question = originalVivaQuestions[id - 1];
  const answer = originalVivaAnswers[id - 1];
  if (!question || !answer) return null;

  return (
    <details className="backend-viva-original">
      <summary>Đối chiếu câu và đáp án gốc</summary>
      <p>
        <strong>Câu hỏi trong cẩm nang</strong>
      </p>
      <StudyMarkdown
        section={{ id: `viva-source-${id}-q`, title: '', body: question.tokens }}
        darkMode={darkMode}
        includeHeading={false}
        anchored={false}
      />
      <p>
        <strong>Đáp án trong cẩm nang</strong>
      </p>
      <StudyMarkdown
        section={{ id: `viva-source-${id}-a`, title: '', body: answer.tokens }}
        darkMode={darkMode}
        includeHeading={false}
        anchored={false}
      />
    </details>
  );
}

function BackendSource({ darkMode, selected }: { darkMode: boolean; selected: string }) {
  const [search, setSearch] = useState('');
  const [tocOpen, setTocOpen] = useState(false);
  const tocRef = useRef<HTMLElement>(null);
  const toc = useMemo(
    () =>
      sections.map((item) => ({
        item,
        searchable: normalizeStudySearch(`${item.title}\n${item.body.map((token) => token.raw).join('')}`),
      })),
    []
  );
  const query = normalizeStudySearch(search.trim());
  const shown = toc.filter(({ searchable }) => searchable.includes(query));

  useLayoutEffect(() => {
    if (tocOpen && window.matchMedia('(max-width: 1060px)').matches) {
      if (tocRef.current) jumpToHeading(tocRef.current.id);
    }
  }, [tocOpen]);

  function routeOriginalLink(event: MouseEvent<HTMLElement>) {
    const anchor = (event.target as Element).closest('a');
    const href = anchor?.getAttribute('href');
    if (!href?.startsWith('#')) return;
    let fragment: string;
    try {
      fragment = decodeURIComponent(href);
    } catch {
      return;
    }
    const chapter = fragment.match(/^#vũ-trụ-(\d+)-/i)?.[1];
    if (!chapter) return;
    const destination = sections.find((item) => item.title.startsWith(`VŨ TRỤ ${chapter}:`));
    if (destination) {
      event.preventDefault();
      window.location.hash = sourcePath(destination.id);
    }
  }

  function sourceItem(item: StudySection) {
    return (
      <li key={item.id} data-depth={item.heading?.depth ?? 1}>
        <a
          href={sourcePath(item.id)}
          aria-current={item.id === selected ? 'location' : undefined}
          onClick={() => {
            setTocOpen(false);
            if (item.id === selected) jumpToHeading(item.id);
          }}
        >
          {item.title}
        </a>
      </li>
    );
  }

  return (
    <div className="study-reader backend-source">
      <article className="study-article backend-source-article" onClick={routeOriginalLink}>
        <div className="study-article-header">
          <div>
            <h2>Cẩm nang gốc</h2>
            <p>{sections.length} mục · đối chiếu phần giải thích đầy đủ</p>
          </div>
          <button
            type="button"
            className="study-text-button"
            onClick={() => downloadStudySource(sourceFilename, source)}
          >
            <ArrowDownToLine size={16} aria-hidden="true" /> Tải Markdown
          </button>
          <button
            type="button"
            className="study-toc-toggle"
            aria-controls="backend-source-toc"
            aria-expanded={tocOpen}
            onClick={() => setTocOpen(!tocOpen)}
          >
            <ListTree size={16} aria-hidden="true" /> Mục lục
          </button>
        </div>
        {sections.map((item) => (
          <StudyMarkdown key={item.id} section={item} darkMode={darkMode} />
        ))}
      </article>
      <aside
        id="backend-source-toc"
        ref={tocRef}
        tabIndex={-1}
        className={`study-toc backend-source-toc ${tocOpen ? 'study-toc--open' : ''}`}
        aria-label="Mục lục cẩm nang"
      >
        <div className="study-toc-heading">
          <ListTree size={17} aria-hidden="true" /> Mục lục <span>{shown.length}</span>
        </div>
        <label className="study-search">
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            aria-label="Tìm trong cẩm nang"
            placeholder="Tìm mục hoặc nội dung…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <ul>{shown.map(({ item }) => sourceItem(item))}</ul>
        {shown.length === 0 && <p className="study-toc-empty">Không tìm thấy mục phù hợp.</p>}
      </aside>
    </div>
  );
}
