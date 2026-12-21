import { renderToStaticMarkup } from 'react-dom/server';

import { describe, expect, it, vi } from 'vitest';

import { TaskAcceptanceCriteriaSection } from './TaskAcceptanceCriteriaSection';

vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      const templates: Record<string, string> = {
        'taskDetail.acceptanceCriteria.status.not_assessed': 'Not assessed',
        'taskDetail.acceptanceCriteria.status.verified': 'Verified',
        'taskDetail.acceptanceCriteria.status.violated': 'Violated',
        'taskDetail.acceptanceCriteria.status.needs_evidence': 'Needs more evidence',
        'taskDetail.acceptanceCriteria.recordedBy': 'Recorded by {{recordedBy}}',
        'taskDetail.acceptanceCriteria.provenanceMissing': 'Recording source not recorded',
        'taskDetail.acceptanceCriteria.evidence': 'Evidence: {{evidenceReference}}',
        'taskDetail.acceptanceCriteria.evidenceMissing': 'No evidence reference recorded',
        'taskDetail.acceptanceCriteria.claimNotice': 'Recorded claim — not independently verified',
        'taskDetail.acceptanceCriteria.idConflict':
          'Duplicate criterion id — another recorded criterion uses this id',
      };
      let text = templates[key] ?? key;
      for (const [name, value] of Object.entries(options ?? {})) {
        text = text.replaceAll(`{{${name}}}`, String(value));
      }
      return text;
    },
  }),
}));

const DUPLICATE_ID_LABEL = 'Duplicate criterion id — another recorded criterion uses this id';

const render = (criteria: unknown): string =>
  renderToStaticMarkup(<TaskAcceptanceCriteriaSection criteria={criteria} />);

describe('TaskAcceptanceCriteriaSection', () => {
  it('renders every recorded criterion separately with its own text', () => {
    const markup = render([
      { id: 'c1', text: 'Alpha requirement', status: 'not_assessed' },
      { id: 'c2', text: 'Beta requirement', status: 'verified' },
      { id: 'c3', text: 'Gamma requirement', status: 'needs_evidence' },
    ]);
    expect(markup.match(/data-criterion-id=/g)).toHaveLength(3);
    expect(markup).toContain('Alpha requirement');
    expect(markup).toContain('Beta requirement');
    expect(markup).toContain('Gamma requirement');
  });

  it('renders all four states as distinguishable written labels', () => {
    const markup = render([
      { id: 'c1', text: 'a', status: 'not_assessed' },
      { id: 'c2', text: 'b', status: 'verified' },
      { id: 'c3', text: 'c', status: 'violated' },
      { id: 'c4', text: 'd', status: 'needs_evidence' },
    ]);
    expect(markup).toContain('Not assessed');
    expect(markup).toContain('Verified');
    expect(markup).toContain('Violated');
    expect(markup).toContain('Needs more evidence');
    expect(markup).toContain('data-criterion-status="needs_evidence"');
  });

  it('presents a recorded status as an attributed claim, never as independent proof', () => {
    const markup = render([
      {
        id: 'c1',
        text: 'Ship it',
        status: 'verified',
        provenance: { recordedBy: 'engineer', evidenceReference: 'docs/evidence.md' },
      },
    ]);
    expect(markup).toContain('Recorded by engineer');
    expect(markup).toContain('Evidence: docs/evidence.md');
    expect(markup).toContain('not independently verified');
    expect(markup).not.toMatch(/independently (proven|confirmed)/i);
    // Long unbroken criterion ids/provenance must wrap inside the clipped
    // section container: criterion text and the metadata block both carry
    // break-words.
    expect(markup.match(/break-words/g)).toHaveLength(2);
  });

  it('marks missing provenance and missing evidence explicitly', () => {
    const markup = render([{ id: 'c1', text: 'No provenance', status: 'verified' }]);
    expect(markup).toContain('Recording source not recorded');
    expect(markup).toContain('No evidence reference recorded');
  });

  it('renders nothing for a task without recorded criteria (legacy compatibility)', () => {
    expect(render(undefined)).toBe('');
    expect(render([])).toBe('');
    expect(render(null)).toBe('');
    expect(render([{ id: '', text: '', status: 'verified' }])).toBe('');
    expect(render(undefined)).not.toContain('all verified');
  });

  it('never shows an unknown status value as verified', () => {
    const markup = render([{ id: 'c1', text: 'Unknown state', status: 'done' }]);
    expect(markup).toContain('data-criterion-status="not_assessed"');
    expect(markup).toContain('Not assessed');
    expect(markup).not.toContain('>Verified<');
  });

  it('renders both entries when two recorded criteria share an identifier', () => {
    const markup = render([
      { id: 'ac-1', text: 'Check login validation', status: 'not_assessed' },
      { id: 'ac-1', text: 'Check error handling', status: 'needs_evidence' },
    ]);
    expect(markup.match(/data-criterion-id=/g)).toHaveLength(2);
    expect(markup).toContain('Check login validation');
    expect(markup).toContain('Check error handling');
    expect(markup.match(/data-criterion-id="ac-1"/g)).toHaveLength(2);
    expect(markup).toContain('data-criterion-status="not_assessed"');
    expect(markup).toContain('data-criterion-status="needs_evidence"');
  });

  it('marks a duplicate identifier explicitly instead of hiding the collision', () => {
    const markup = render([
      { id: 'dup', text: 'first', status: 'not_assessed' },
      { id: 'dup', text: 'second', status: 'not_assessed' },
    ]);
    expect(markup.match(/data-criterion-id-conflict="true"/g)).toHaveLength(2);
    expect(markup).toContain(DUPLICATE_ID_LABEL);
    expect(markup).not.toMatch(/all verified/i);
  });

  it('adds no identity-conflict marker for unique criterion ids', () => {
    const markup = render([
      { id: 'c1', text: 'Alpha', status: 'not_assessed' },
      { id: 'c2', text: 'Beta', status: 'verified' },
    ]);
    expect(markup).not.toContain('data-criterion-id-conflict');
    expect(markup).not.toContain(DUPLICATE_ID_LABEL);
  });
});
