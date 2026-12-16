import { ArrowDownToLine, Cpu } from 'lucide-react';
import { StudyMarkdown } from './StudyMarkdown';
import { parseStudySections } from './studyDocument';
import { downloadStudySource } from './downloadStudySource';
import firmwareFileMap from './firmware-file-map.md?raw';
import './study.css';

const [intro, ...sections] = parseStudySections(firmwareFileMap);
const heroTitle = (intro.heading?.text ?? 'Rà soát toàn bộ mã nguồn Firmware').replace(/`/g, '');

export default function FirmwareFileMapView({ darkMode }: { darkMode: boolean }) {
  return (
    <div className="study-flow">
      <header className="study-hero">
        <div className="study-hero-content">
          <span className="study-hero-icon" aria-hidden="true">
            <Cpu size={23} />
          </span>
          <div>
            <h1>{heroTitle}</h1>
            <p className="study-hero-description">
              Đối chiếu git blame &amp; git log toàn bộ 69 tệp trong firmware/ — chủ sở hữu, vai trò và 19 tệp giao cắt.
            </p>
          </div>
        </div>
        <button
          type="button"
          className="study-download"
          onClick={() => downloadStudySource('FIRMWARE_FILE_MAP.md', firmwareFileMap)}
          title="FIRMWARE_FILE_MAP.md"
        >
          <ArrowDownToLine size={16} aria-hidden="true" /> Tải Markdown gốc
        </button>
      </header>

      <nav className="database-design-nav" aria-label="Mục lục bản đồ mã nguồn Firmware">
        {sections
          .filter(({ heading }) => heading?.depth === 2 || heading?.depth === 3)
          .map(({ id, title }) => (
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
        {intro.body.length > 0 && <StudyMarkdown section={intro} darkMode={darkMode} includeHeading={false} />}
        {sections.map((section) => (
          <StudyMarkdown key={section.id} section={section} darkMode={darkMode} />
        ))}
      </article>
    </div>
  );
}
