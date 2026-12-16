import { Marked, type Token, type Tokens } from 'marked';
import katex from 'katex';
import { studyFlows, type StudyFlow, type StudyTrack } from './flows';

export const markdown = new Marked({
  gfm: true,
  extensions: [
    {
      name: 'studyDisplayMath',
      level: 'block',
      tokenizer(source) {
        const match = /^\$\$([\s\S]+?)\$\$[ \t]*(?:\n|$)/.exec(source);
        if (match) return { type: 'studyDisplayMath', raw: match[0], text: match[1].trim() };
      },
      renderer(token) {
        return katex.renderToString(token.text, { displayMode: true, throwOnError: false });
      },
    },
    {
      name: 'studyInlineMath',
      level: 'inline',
      start: (source) => source.indexOf('$'),
      tokenizer(source) {
        const match = /^\$(?![\s$])((?:\\.|[^$\n])+?)\$(?!\$)/.exec(source);
        if (match && match[1].trimEnd() === match[1]) {
          return { type: 'studyInlineMath', raw: match[0], text: match[1] };
        }
      },
      renderer(token) {
        return katex.renderToString(token.text, { throwOnError: false });
      },
    },
  ],
  renderer: {
    link(token) {
      const filename = token.href.replace(/^\.\//, '');
      const flow = studyFlows.find(({ source, sourceAliases }) => source === filename || sourceAliases?.includes(filename));
      if (flow) return `<a href="#study-${flow.id}">${this.parser.parseInline(token.tokens)}</a>`;
      return false;
    },
  },
});

export interface StudySection {
  id: string;
  heading?: Tokens.Heading;
  title: string;
  body: Token[];
}

function headingText(text: string) {
  return text
    .replace(/[`*]/g, '')
    .replace(/<[^>]+>/g, '')
    .trim();
}

function sectionId(title: string, usedIds: Set<string>) {
  const base =
    title
      .normalize('NFC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-|-$/g, '') || 'muc';
  let id = `study-section-${base}`;
  for (let index = 2; usedIds.has(id); index++) id = `study-section-${base}-${index}`;
  usedIds.add(id);
  return id;
}

export function parseStudySections(source: string) {
  const sections: StudySection[] = [{ id: 'study-section-intro', title: 'Mở đầu', body: [] }];
  const usedIds = new Set(sections.map(({ id }) => id));
  const tokens = markdown.lexer(source);

  for (const token of tokens) {
    const current = sections[sections.length - 1];
    if (token.type !== 'heading') {
      current.body.push(token);
      continue;
    }

    const heading = token as Tokens.Heading;
    if (sections.length === 1 && !current.heading && heading.depth === 1) {
      current.heading = heading;
      continue;
    }

    const title = headingText(heading.text);
    sections.push({ id: sectionId(title, usedIds), heading, title, body: [] });
  }

  return sections;
}

export function parseStudyDocument(flow: StudyFlow, source: string) {
  const sections = parseStudySections(source);
  const branches = sections.map((item, index) => {
    if (index === 0 || !item.heading) return [item];
    const end = sections.findIndex(
      (next, position) => position > index && next.heading.depth <= item.heading.depth
    );
    return sections.slice(index, end === -1 ? undefined : end);
  });
  const findHeadings = (pattern: RegExp) =>
    sections.flatMap((item, index) => (pattern.test(item.title) ? [index] : []));
  const brokenReferences: { location: string; heading: string }[] = [];
  const parseSteps = (track: StudyTrack) => flow.tracks[track].map((step) => {
    const matches = new Set<StudySection>();
    for (const reference of step.references) {
      if (reference === 'intro') {
        matches.add(sections[0]);
        continue;
      }

      const indexes = findHeadings(reference.heading);
      if (indexes.length === 0)
        brokenReferences.push({ location: step.title, heading: reference.heading.source });
      for (const index of indexes) {
        for (const item of reference.own ? [sections[index]] : branches[index]) matches.add(item);
      }
    }
    return { ...step, sections: sections.filter((item) => matches.has(item)) };
  });

  const questions = sections.flatMap((item, index) => {
    const isQuestion =
      /^Câu\s+\d+[.:]/i.test(item.title) ||
      (item.heading?.depth >= 4 && /^\d+\.\s/.test(item.title) && item.title.includes('?'));
    if (!isQuestion) return [];
    return [{ prompt: item.title, sections: branches[index] }];
  });

  for (const question of flow.questions ?? []) {
    const [index] = findHeadings(question.heading);
    if (index === undefined) {
      brokenReferences.push({ location: question.prompt, heading: question.heading.source });
    } else {
      questions.push({ prompt: question.prompt, sections: branches[index] });
    }
  }

  const backend = parseSteps('backend');
  const frontend = parseSteps('frontend');
  const covered = new Set([...backend, ...frontend].flatMap((step) => step.sections));
  const unlinked = sections.filter((item) => !covered.has(item));

  const buildTrack = (steps: typeof backend, extraSections: StudySection[] = []) => {
    const items = new Set([...steps.flatMap((step) => step.sections), ...extraSections]);
    const trackQuestions = questions.filter((question) => items.has(question.sections[0]));
    return { steps, sections: [...items], questions: trackQuestions };
  };

  return {
    tracks: { backend: buildTrack(backend, unlinked), frontend: buildTrack(frontend) },
    brokenReferences,
    unlinked,
  };
}

export function normalizeStudySearch(value: string) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
}
