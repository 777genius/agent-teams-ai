import { TASK_CRITERION_STATUS_VALUES } from '@shared/types/team';
import { describe, expect, it } from 'vitest';

import {
  buildAcceptanceCriteriaView,
  CRITERION_CLAIM_NOTICE,
  CRITERION_EVIDENCE_MISSING_LABEL,
  CRITERION_ID_CONFLICT_LABEL,
  CRITERION_PROVENANCE_MISSING_LABEL,
  TASK_CRITERION_STATUS_LABELS,
} from '../taskAcceptanceCriteria';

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

  it('maps the four frozen identifiers to the four contract labels', () => {
    expect([...TASK_CRITERION_STATUS_VALUES]).toEqual([
      'not_assessed',
      'verified',
      'violated',
      'needs_evidence',
    ]);
    const rows = buildAcceptanceCriteriaView(FOUR_STATES);
    expect(rows.map((row) => row.statusLabel)).toEqual([
      'Not assessed',
      'Verified',
      'Violated',
      'Needs more evidence',
    ]);
    expect(new Set(rows.map((row) => row.statusLabel)).size).toBe(4);
    expect(TASK_CRITERION_STATUS_LABELS.verified).toBe('Verified');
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

  it('shows provenance and evidence when recorded, and marks their absence explicitly', () => {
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
    expect(withProvenance.recordedByLabel).toBe('Recorded by qa-reviewer');
    expect(withProvenance.recordedAt).toBe('2026-12-07T10:00:00.000Z');
    expect(withProvenance.evidenceReference).toBe('ci://run/42');
    expect(withProvenance.evidenceLabel).toBe('Evidence: ci://run/42');
    expect(withProvenance.hasProvenance).toBe(true);

    expect(withoutProvenance.recordedByLabel).toBe(CRITERION_PROVENANCE_MISSING_LABEL);
    expect(withoutProvenance.evidenceLabel).toBe(CRITERION_EVIDENCE_MISSING_LABEL);
    expect(withoutProvenance.evidenceReference).toBeNull();
    expect(withoutProvenance.hasProvenance).toBe(false);
  });

  it('always states that a recorded status is a claim, not independent verification', () => {
    const rows = buildAcceptanceCriteriaView([
      { id: 'c1', text: 't', status: 'verified', provenance: { recordedBy: 'engineer' } },
    ]);
    expect(rows[0].claimNotice).toBe(CRITERION_CLAIM_NOTICE);
    expect(rows[0].claimNotice).toContain('not independently verified');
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

  it('states the identity conflict in words rather than implying verification', () => {
    const rows = buildAcceptanceCriteriaView([
      { id: 'dup', text: 'first', status: 'verified' },
      { id: 'dup', text: 'second', status: 'violated' },
    ]);
    expect(CRITERION_ID_CONFLICT_LABEL).toContain('Duplicate criterion id');
    expect(CRITERION_ID_CONFLICT_LABEL).not.toMatch(/verified|proven|confirmed/i);
    expect(rows[0].claimNotice).toBe(CRITERION_CLAIM_NOTICE);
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
