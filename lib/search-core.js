/**
 * search-core.js — pure logic for search: normalize SearXNG JSON responses.
 * No network, no process.exit. Importable and testable standalone.
 */

/**
 * Normalizes a raw SearXNG JSON response into the output format.
 * @param {object} data - parsed SearXNG JSON
 * @param {number} maxN - max results to return (capped at 10)
 * @returns {Array}
 */
export function normalizeResults(data, maxN) {
  const n = Math.min(maxN, 10);
  return (data.results ?? []).slice(0, n).map((r) => ({
    title: r.title ?? '',
    url: r.url ?? '',
    snippet: r.content ?? '',
    engine: r.engine ?? '',
    category: r.category ?? '',
  }));
}

/**
 * Builds the SearXNG search URL from options and base URL.
 */
export function buildSearchUrl(searxngBase, opts) {
  const url = new URL('/search', searxngBase);
  url.searchParams.set('q', opts.query);
  url.searchParams.set('format', 'json');
  url.searchParams.set('language', opts.lang ?? 'en-US');
  url.searchParams.set('categories', opts.category ?? 'general');
  if (opts.timeRange) url.searchParams.set('time_range', opts.timeRange);
  return url;
}
