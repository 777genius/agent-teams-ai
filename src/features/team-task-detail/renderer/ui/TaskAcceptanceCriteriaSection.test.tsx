import { renderToStaticMarkup } from 'react-dom/server';

import { describe, expect, it } from 'vitest';

import { TaskAcceptanceCriteriaSection } from './TaskAcceptanceCriteriaSection';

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
});
