import { TASK_CRITERION_STATUS_VALUES } from '@shared/types/acceptanceCriteria';
import { describe, expect, it } from 'vitest';

import { buildAcceptanceCriteriaView } from '../taskAcceptanceCriteria';

const FOUR_STATES = [
  { id: 'c1', text: 'First criterion', status: 'not_assessed' },
  { id: 'c2', text: 'Second criterion', status: 'verified' },
  { id: 'c3', text: 'Third criterion', status: 'violated' },
  { id: 'c4', text: 'Fourth criterion', status: 'needs_evidence' },
] as const;

describe('taskAcceptanceCriteria view model', () => {
  it('keeps one row per recorded criterion, in recorded order, with its own text', () => {
    const rows = buildAcceptanceCriteriaView(FOUR_STATES);
    expect(rows).toHaveLength(4);
    expect(rows.map((row) => row.id)).toEqual(['c1', 'c2', 'c3', 'c4']);
    expect(rows.map((row) => row.text)).toEqual([
      'First criterion',
      'Second criterion',
      'Third criterion',
      'Fourth criterion',
    ]);
  });

  it('keeps the four frozen status identifiers, in order, as structured fields', () => {
    expect([...TASK_CRITERION_STATUS_VALUES]).toEqual([
      'not_assessed',
      'verified',
      'violated',
      'needs_evidence',
    ]);
    const rows = buildAcceptanceCriteriaView(FOUR_STATES);
    expect(rows.map((row) => row.status)).toEqual([
      'not_assessed',
      'verified',
      'violated',
      'needs_evidence',
    ]);
    expect(new Set(rows.map((row) => row.status)).size).toBe(4);
    // Wording is composed by the renderer from catalog keys, never here.
    expect(rows[1]).not.toHaveProperty('statusLabel');
  });

  it('never promotes unknown, missing or malformed statuses to a verified state', () => {
    const rows = buildAcceptanceCriteriaView([
      { id: 'a', text: 't1', status: 'probably_ok' },
      { id: 'b', text: 't2' },
      { id: 'c', text: 't3', status: 'VERIFIED' },
      { id: 'd', text: 't4', status: null },
      { id: 'e', text: 't5', status: 42 },
    ]);
    expect(rows).toHaveLength(5);
    expect(rows.every((row) => row.status === 'not_assessed')).toBe(true);
    expect(rows.some((row) => row.status === 'verified')).toBe(false);
  });

  it('shows provenance and evidence structurally, and marks their absence explicitly', () => {
    const [withProvenance, withoutProvenance] = buildAcceptanceCriteriaView([
      {
        id: 'p1',
        text: 'with provenance',
        status: 'violated',
        provenance: {
          recordedBy: 'qa-reviewer',
          recordedAt: '2026-12-07T10:00:00.000Z',
          evidenceReference: 'ci://run/42',
        },
      },
      { id: 'p2', text: 'without provenance', status: 'verified' },
    ]);
    expect(withProvenance.recordedBy).toBe('qa-reviewer');
    expect(withProvenance.recordedAt).toBe('2026-12-07T10:00:00.000Z');
    expect(withProvenance.evidenceReference).toBe('ci://run/42');
    expect(withProvenance.hasProvenance).toBe(true);
    expect(withProvenance).not.toHaveProperty('recordedByLabel');
    expect(withProvenance).not.toHaveProperty('evidenceLabel');

    expect(withoutProvenance.recordedBy).toBeNull();
    expect(withoutProvenance.recordedAt).toBeNull();
    expect(withoutProvenance.evidenceReference).toBeNull();
    expect(withoutProvenance.hasProvenance).toBe(false);
  });

  it('exposes claim attribution structurally without composing claim wording', () => {
    const rows = buildAcceptanceCriteriaView([
      { id: 'c1', text: 't', status: 'verified', provenance: { recordedBy: 'engineer' } },
    ]);
    expect(rows[0].status).toBe('verified');
    expect(rows[0].recordedBy).toBe('engineer');
    expect(rows[0]).not.toHaveProperty('claimNotice');
  });

  it('treats absent, empty and malformed criteria as no criteria (legacy tasks)', () => {
    expect(buildAcceptanceCriteriaView(undefined)).toEqual([]);
    expect(buildAcceptanceCriteriaView(null)).toEqual([]);
    expect(buildAcceptanceCriteriaView([])).toEqual([]);
    expect(buildAcceptanceCriteriaView('not-an-array')).toEqual([]);
    expect(
      buildAcceptanceCriteriaView([null, 7, { id: '', text: 'x' }, { id: 'y', text: ' ' }])
    ).toEqual([]);
  });

  it('keeps both rows for duplicate identifiers instead of hiding a recorded criterion', () => {
    const rows = buildAcceptanceCriteriaView([
      { id: 'dup', text: 'first', status: 'not_assessed' },
      { id: 'dup', text: 'second', status: 'needs_evidence' },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.text)).toEqual(['first', 'second']);
    // Recorded ids stay authoritative: neither is silently renamed to disambiguate.
    expect(rows.map((row) => row.id)).toEqual(['dup', 'dup']);
    expect(rows.map((row) => row.status)).toEqual(['not_assessed', 'needs_evidence']);
    expect(rows.every((row) => row.idConflict)).toBe(true);
  });

  it('gives duplicate identifiers distinct display keys that are not authoritative ids', () => {
    const rows = buildAcceptanceCriteriaView([
      { id: 'dup', text: 'first', status: 'not_assessed' },
      { id: 'dup', text: 'second', status: 'not_assessed' },
      { id: 'other', text: 'third', status: 'not_assessed' },
    ]);
    expect(new Set(rows.map((row) => row.viewKey)).size).toBe(3);
    expect(rows.every((row) => row.viewKey !== row.id)).toBe(true);
    expect(rows.map((row) => row.id)).toEqual(['dup', 'dup', 'other']);
    expect(rows.map((row) => row.idConflict)).toEqual([true, true, false]);
  });

  it('leaves unique identifiers unmarked and their order unchanged', () => {
    const rows = buildAcceptanceCriteriaView(FOUR_STATES);
    expect(rows.every((row) => row.idConflict)).toBe(false);
    expect(rows.map((row) => row.id)).toEqual(['c1', 'c2', 'c3', 'c4']);
    expect(new Set(rows.map((row) => row.viewKey)).size).toBe(4);
  });

  it('marks identity conflicts structurally without wording in the domain view', () => {
    const rows = buildAcceptanceCriteriaView([
      { id: 'dup', text: 'first', status: 'verified' },
      { id: 'dup', text: 'second', status: 'violated' },
    ]);
    expect(rows.map((row) => row.idConflict)).toEqual([true, true]);
    expect(rows.map((row) => row.status)).toEqual(['verified', 'violated']);
    expect(rows[0]).not.toHaveProperty('claimNotice');
  });

  it('keeps duplicate ids that sit next to malformed entries', () => {
    const rows = buildAcceptanceCriteriaView([
      null,
      { id: 'dup', text: 'first', status: 'not_assessed' },
      { id: '', text: 'no id' },
      { id: 'dup', text: 'second', status: 'not_assessed' },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.text)).toEqual(['first', 'second']);
  });
});
