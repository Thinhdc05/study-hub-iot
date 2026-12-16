import { Fragment, memo, useEffect, useMemo, useState } from 'react';
import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/core';
import cpp from 'highlight.js/lib/languages/cpp';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import { Renderer, type Token, type Tokens } from 'marked';
import mermaid from 'mermaid';
import { markdown, type StudySection } from './studyDocument';
import 'katex/dist/katex.min.css';

hljs.registerLanguage('cpp', cpp);
hljs.registerLanguage('java', java);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('yaml', yaml);
hljs.registerAliases(['c', 'h', 'hpp', 'cc'], { languageName: 'cpp' });
hljs.registerAliases(['ts', 'tsx'], { languageName: 'typescript' });
hljs.registerAliases(['js', 'jsx'], { languageName: 'javascript' });

markdown.use({
  renderer: {
    code({ text, lang }) {
      const language = lang?.trim().split(/\s+/)[0].toLowerCase();
      if (!language || !hljs.getLanguage(language)) return false;
      const highlighted = hljs.highlight(text, { language, ignoreIllegals: true }).value;
      const label = language.replace(/[^a-z0-9+-]/g, '');
      return `<div class="study-code"><div class="study-code-label">${label}</div><pre><code class="hljs">${highlighted}</code></pre></div>\n`;
    },
    table(token) {
      return `<div class="study-table">${Renderer.prototype.table.call(this, token)}</div>\n`;
    },
  },
});

let diagramSequence = 0;

function StudyDiagram({ source, darkMode }: { source: string; darkMode: boolean }) {
  const [svg, setSvg] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: darkMode ? 'dark' : 'default' });
    mermaid
      .render(`study-mermaid-${++diagramSequence}`, source)
      .then(({ svg }) => {
        if (active) setSvg(svg);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [source, darkMode]);

  return (
    <figure className="study-diagram">
      {failed ? (
        <p role="status">Sơ đồ chưa hiển thị được. Bạn có thể đọc mã Mermaid bên dưới.</p>
      ) : svg ? (
        <div
          className="study-diagram-svg"
          aria-label="Sơ đồ Mermaid"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : (
        <p role="status">Đang tải sơ đồ…</p>
      )}
      <details open={failed || undefined}>
        <summary>Mã nguồn Mermaid</summary>
        <pre>
          <code>{source}</code>
        </pre>
      </details>
    </figure>
  );
}

function renderBlocks(tokens: Token[]) {
  const blocks: ({ html: string } | { diagram: string })[] = [];
  let pending: Token[] = [];
  const flush = () => {
    if (!pending.length) return;
    blocks.push({ html: DOMPurify.sanitize(markdown.parser(pending) as string) });
    pending = [];
  };

  for (const token of tokens) {
    if (token.type === 'code' && (token as Tokens.Code).lang === 'mermaid') {
      flush();
      blocks.push({ diagram: (token as Tokens.Code).text });
    } else {
      pending.push(token);
    }
  }
  flush();
  return blocks;
}

export const StudyMarkdown = memo(function StudyMarkdown({
  section,
  darkMode,
  includeHeading = true,
  anchored = true,
}: {
  section: StudySection;
  darkMode: boolean;
  includeHeading?: boolean;
  anchored?: boolean;
}) {
  const { heading, id, body } = section;
  const blocks = useMemo(() => renderBlocks(body), [body]);
  const title = useMemo(
    () => heading && DOMPurify.sanitize(markdown.parseInline(heading.text) as string),
    [heading]
  );
  const Heading = `h${Math.min((heading?.depth ?? 1) + 1, 6)}` as 'h2' | 'h3' | 'h4' | 'h5' | 'h6';

  return (
    <section className="study-markdown" id={anchored ? id : undefined} tabIndex={anchored ? -1 : undefined}>
      {includeHeading &&
        (title ? <Heading dangerouslySetInnerHTML={{ __html: title }} /> : <h2>{section.title}</h2>)}
      {blocks.map((block, index) => (
        <Fragment key={index}>
          {'html' in block ? (
            <div dangerouslySetInnerHTML={{ __html: block.html }} />
          ) : (
            <StudyDiagram source={block.diagram} darkMode={darkMode} />
          )}
        </Fragment>
      ))}
    </section>
  );
});
