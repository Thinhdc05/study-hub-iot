import { Database } from 'lucide-react';
import { StudyMarkdown } from './StudyMarkdown';
import { parseStudySections } from './studyDocument';
import databaseDesign from './database-design.md?raw';
import normalizationLesson from './database-normalization.md?raw';
import './study.css';

const designSections = parseStudySections(databaseDesign);
const normalizationSections = parseStudySections(normalizationLesson);

export default function DatabaseDesignView({
  darkMode,
  normalization = false,
}: {
  darkMode: boolean;
  normalization?: boolean;
}) {
  const [intro, ...sections] = normalization ? normalizationSections : designSections;
  const description = normalization
    ? 'Học cách tách bảng từ 1NF đến 3NF, rồi đối chiếu với CSDL của đồ án.'
    : 'Từ mô tả nghiệp vụ UPJ Grad IoT đến lược đồ 18 bảng.';

  return (
    <div className="study-flow">
      <header className="study-hero">
        <div className="study-hero-content">
          <span className="study-hero-icon" aria-hidden="true"><Database size={23} /></span>
          <div>
            <h1>{intro.heading?.text}</h1>
            <p className="study-hero-description">{description}</p>
          </div>
        </div>
      </header>

      <nav className="database-design-nav" aria-label="Mục lục bài đọc cơ sở dữ liệu">
        {sections.filter(({ heading }) => heading?.depth === 2).map(({ id, title }) => (
          <button
            className="study-text-button"
            type="button"
            key={id}
            onClick={() => document.getElementById(id)?.focus()}
          >
            {title}
          </button>
        ))}
      </nav>

      <article className="study-article">
        {sections.map((section) => (
          <StudyMarkdown key={section.id} section={section} darkMode={darkMode} />
        ))}
      </article>
    </div>
  );
}
