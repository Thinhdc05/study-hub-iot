import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Search } from 'lucide-react';
import { StudyMarkdown } from '../StudyMarkdown';
import { markdown, normalizeStudySearch, type StudySection } from '../studyDocument';
import { roadmapHash } from './backendPaths';
import week1 from './roadmap/week-1.md?raw';
import week2 from './roadmap/week-2.md?raw';
import week3 from './roadmap/week-3.md?raw';
import week4 from './roadmap/week-4.md?raw';
import week5 from './roadmap/week-5.md?raw';
import week6 from './roadmap/week-6.md?raw';
import './backendRoadmap.css';

const progressKey = 'UPJ_BACKEND_ROADMAP_V1';

interface RoadmapLesson extends StudySection {
  searchText: string;
}

function readWeek(source: string, index: number) {
  const lessons: RoadmapLesson[] = [];
  let title = '';
  for (const token of markdown.lexer(source)) {
    if (token.type === 'heading' && token.depth === 1) {
      title = token.text;
    } else if (token.type === 'heading' && token.depth === 2) {
      const [id, ...words] = token.text.split(' ');
      lessons.push({ id, title: words.join(' '), body: [], searchText: token.text });
    } else {
      const lesson = lessons[lessons.length - 1];
      if (lesson) {
        lesson.body.push(token);
        lesson.searchText += ` ${token.raw}`;
      }
    }
  }
  for (const lesson of lessons) lesson.searchText = normalizeStudySearch(lesson.searchText);
  return { number: index + 1, title, lessons };
}

const weeks = [week1, week2, week3, week4, week5, week6].map(readWeek);
const allLessons = weeks.flatMap((week) => week.lessons);
const lessonIds = new Set(allLessons.map((lesson) => lesson.id));
const lessonPath = (id: string) => `${roadmapHash}/${id}`;

function readProgress(): Set<string> {
  try {
    const saved = JSON.parse(localStorage.getItem(progressKey) ?? '[]');
    return new Set(Array.isArray(saved) ? saved.filter((id) => lessonIds.has(id)) : []);
  } catch {
    return new Set();
  }
}

export default function BackendRoadmapView({ detail, darkMode }: { detail: string; darkMode: boolean }) {
  const [completed, setCompleted] = useState(readProgress);
  const [query, setQuery] = useState('');
  const [pendingOnly, setPendingOnly] = useState(false);
  const position = allLessons.findIndex((lesson) => lesson.id === detail);
  const lesson = allLessons[position];
  const next = allLessons.find((item) => !completed.has(item.id));

  useEffect(() => {
    try {
      localStorage.setItem(progressKey, JSON.stringify([...completed]));
    } catch {
      // Keep progress available in this session when browser storage is unavailable.
    }
  }, [completed]);

  if (lesson) {
    return (
      <section className="backend-roadmap" aria-labelledby="roadmap-lesson-title">
        <div className="backend-lesson-nav">
          <a className="backend-text-link" href={roadmapHash}><ArrowLeft size={16} aria-hidden="true" /> Cả lộ trình</a>
          <select aria-label="Chuyển bài trong lộ trình" value={lesson.id} onChange={(event) => { window.location.hash = lessonPath(event.target.value); }}>
            {weeks.map((week) => (
              <optgroup label={`Tuần ${week.number} · ${week.title}`} key={week.number}>
                {week.lessons.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
              </optgroup>
            ))}
          </select>
        </div>
        <article className="backend-panel roadmap-article" key={lesson.id}>
          <header>
            <p>Tuần {lesson.id.split('.')[0]} · Bài {position + 1}/{allLessons.length}</p>
            <h2 id="roadmap-lesson-title">{lesson.title}</h2>
          </header>
          <StudyMarkdown section={lesson} darkMode={darkMode} includeHeading={false} anchored={false} />
          <label className="roadmap-complete">
            <input type="checkbox" checked={completed.has(lesson.id)} onChange={(event) => {
              const checked = event.target.checked;
              setCompleted((previous) => {
                const updated = new Set(previous);
                if (checked) updated.add(lesson.id);
                else updated.delete(lesson.id);
                return updated;
              });
            }} />
            Tôi đã tự giải thích được bài này
          </label>
          <nav className="roadmap-lesson-links" aria-label="Bài liền kề">
            {allLessons[position - 1] && <a className="backend-text-link" href={lessonPath(allLessons[position - 1].id)}><ArrowLeft size={16} aria-hidden="true" /> Bài trước</a>}
            {allLessons[position + 1] && <a className="backend-text-link" href={lessonPath(allLessons[position + 1].id)}>Bài tiếp theo <ArrowRight size={16} aria-hidden="true" /></a>}
          </nav>
        </article>
      </section>
    );
  }

  const terms = normalizeStudySearch(query).trim().split(/\s+/).filter(Boolean);
  const results = weeks.map((week) => ({
    ...week,
    visibleLessons: week.lessons.filter((item) =>
      (!pendingOnly || !completed.has(item.id)) && terms.every((term) => item.searchText.includes(term)),
    ),
  }));

  return (
    <section className="backend-roadmap" aria-labelledby="roadmap-title">
      <div className="backend-library-heading">
        <div>
          <h2 id="roadmap-title">Lộ trình học Backend</h2>
          <p>Đọc ví dụ, lần theo mã nguồn UPJ Grad IoT và tự trả lời câu hỏi cuối bài.</p>
        </div>
        {next && <a className="backend-text-link" href={lessonPath(next.id)}>
          {completed.size ? 'Tiếp tục học' : 'Bắt đầu học'} <ArrowRight size={16} aria-hidden="true" />
        </a>}
      </div>
      <div className="backend-panel roadmap-controls">
        <label className="roadmap-search">
          <Search size={17} aria-hidden="true" />
          <input type="search" aria-label="Tìm trong lộ trình" placeholder="Tìm bài, ví dụ HashMap hoặc MinIO…" value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <label><input type="checkbox" checked={pendingOnly} onChange={(event) => setPendingOnly(event.target.checked)} /> Chưa ôn</label>
        <div className="roadmap-progress">
          <span aria-live="polite">Đã ôn {completed.size}/{allLessons.length} bài</span>
          <progress aria-label="Tiến độ học Backend" value={completed.size} max={allLessons.length} />
        </div>
      </div>
      <div className="roadmap-weeks">
        {results.filter((week) => week.visibleLessons.length).map((week) => (
          <section className="backend-panel roadmap-week" key={week.number} aria-labelledby={`roadmap-week-${week.number}`}>
            <div className="roadmap-week-meta">Tuần {week.number}<span>{week.lessons.filter((item) => completed.has(item.id)).length}/{week.lessons.length} đã ôn</span></div>
            <h3 id={`roadmap-week-${week.number}`}>{week.title}</h3>
            <ul>
              {week.visibleLessons.map((item) => (
                <li key={item.id}>
                  <a href={lessonPath(item.id)}>
                    <span>{item.title}</span>
                    {completed.has(item.id) ? <Check size={16} aria-label="Đã ôn" /> : <ArrowRight size={15} aria-hidden="true" />}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {results.every((week) => week.visibleLessons.length === 0) && <p className="study-message" role="status">Không có bài nào khớp với bộ lọc.</p>}
    </section>
  );
}
