import { describe, expect, it } from 'vitest';
import {
  ARR_CAPTION,
  STATUS_APPEARANCE,
  compareByStatusThenDate,
  deliveryLine,
  formatDate,
  formatTimestamp,
  formatUsdCompact,
  plural,
} from '../src/frontend/format';

describe('frontend format helpers', () => {
  it('formats compact dollars', () => {
    expect(formatUsdCompact(410_000)).toBe('$410K');
    expect(formatUsdCompact(1_250_000)).toBe('$1.25M');
    expect(formatUsdCompact(90_500)).toBe('$90.5K');
    expect(formatUsdCompact(900)).toBe('$900');
    expect(formatUsdCompact(0)).toBe('$0');
  });

  it('formats dates and timestamps in UTC', () => {
    expect(formatDate('2027-01-30')).toBe('30 Jan 2027');
    expect(formatDate(null)).toBe('');
    expect(formatTimestamp('2026-12-21T16:22:03.000Z')).toBe('21 Dec 2026, 16:22 UTC');
  });

  it('builds the delivery line', () => {
    expect(deliveryLine('2027-02-04', ['2027-03-15', '2027-01-30', '2027-02-06'])).toBe(
      'Epic due 4 Feb 2027, 5 days after the earliest promise (30 Jan 2027)',
    );
    expect(deliveryLine('2027-01-10', ['2027-01-30'])).toBe('Epic due 10 Jan 2027');
    expect(deliveryLine(null, ['2027-01-30'])).toBe('No delivery date set on the epic');
  });

  it('maps statuses to the agreed Lozenge appearances', () => {
    expect(STATUS_APPEARANCE).toEqual({
      KEPT: 'success',
      ON_TRACK: 'default',
      AT_RISK: 'moved',
      BROKEN: 'removed',
    });
  });

  it('sorts Broken, At risk, On track, Kept, then promised date', () => {
    const rows = [
      { status: 'KEPT' as const, promisedDate: '2027-01-01' },
      { status: 'ON_TRACK' as const, promisedDate: '2027-01-01' },
      { status: 'AT_RISK' as const, promisedDate: '2027-03-01' },
      { status: 'BROKEN' as const, promisedDate: '2027-02-01' },
      { status: 'AT_RISK' as const, promisedDate: '2027-02-01' },
    ];
    expect([...rows].sort(compareByStatusThenDate).map((r) => `${r.status} ${r.promisedDate}`)).toEqual([
      'BROKEN 2027-02-01',
      'AT_RISK 2027-02-01',
      'AT_RISK 2027-03-01',
      'ON_TRACK 2027-01-01',
      'KEPT 2027-01-01',
    ]);
  });

  it('uses the contract ARR label for the caption', () => {
    expect(ARR_CAPTION).toBe('revenue associated with affected commitments, not a loss forecast');
    expect(plural(1, 'affected commitment')).toBe('1 affected commitment');
    expect(plural(3, 'affected commitment')).toBe('3 affected commitments');
  });
});
