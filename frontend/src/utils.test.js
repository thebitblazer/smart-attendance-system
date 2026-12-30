import { formatDuration, percentageTone, buildQuery } from './utils';

test('formatDuration renders minutes and hours', () => {
  expect(formatDuration(0)).toBe('00:00');
  expect(formatDuration(65)).toBe('01:05');
  expect(formatDuration(3661)).toBe('01:01:01');
});

test('percentageTone classifies attendance percentages', () => {
  expect(percentageTone(80)).toBe('good');
  expect(percentageTone(60)).toBe('warn');
  expect(percentageTone(20)).toBe('bad');
});

test('buildQuery skips empty values', () => {
  expect(buildQuery({ a: '1', b: '', c: null, d: 'x' })).toBe('?a=1&d=x');
  expect(buildQuery({})).toBe('');
});
