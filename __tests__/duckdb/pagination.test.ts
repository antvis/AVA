import { expect, it } from 'vitest';

import { nextLink, parseRetryAfter } from '../../src/duckdb/util/pagination';

it.each([
  [null, undefined],
  ['<a>; type="application/json"; rel=next; title="next page"', 'a'],
  ['<a>; title="Issues, page 2"; rel=next', 'a'],
  ['<>; rel=next', ''],
  ['<?cursor=c1>; rel="prev next"', '?cursor=c1'],
  ['<a,b>; title="a \\"quoted\\", title"; rel=next', 'a,b'],
  ['<a>; title="mentions; rel=next, fake"; rel="prev"', undefined],
  ['<a>; rel=prev, <b>; rel="next"', 'b'],
])('extracts the next link from %s', (header, target) => {
  expect(nextLink(header)).toBe(target);
});

it.each([
  ['1.5', 1500],
  ['Thu, 01 Jan 1970 00:00:03 GMT', 2000],
  ['Thu, 01 Jan 1970 00:00:00 GMT', 0],
  ['invalid', undefined],
])('parses Retry-After %s in milliseconds', (value, delay) => {
  expect(parseRetryAfter(value, 1000)).toBe(delay);
});
