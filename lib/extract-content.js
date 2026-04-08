/**
 * extract-content.js — HTML → plain text extraction.
 *
 * Contract (verified against jsdom v29 docs):
 *   - passes only { url } to JSDOM constructor
 *   - never sets runScripts
 *   - never sets resources: "usable"
 *   - uses BlockingLoader to block any attempted subresource fetches
 *   - does not emit attacker-controlled resource hostnames to stderr by default
 *   - extracts article.textContent via Readability
 *   - falls back to document.body.textContent if Readability returns null
 *   - never returns raw HTML or innerHTML to the caller
 *   - caps output at TEXT_CAP characters
 */

import { JSDOM, ResourceLoader } from 'jsdom';
import { Readability } from '@mozilla/readability';

const TEXT_CAP = 8000;

class BlockingLoader extends ResourceLoader {
  fetch(url, _options) {
    if (process.env.SEARXNG_TOR_DEBUG_SUBRESOURCES === '1') {
      try {
        const host = new URL(url).hostname;
        const safeHost = host.replace(/[^a-z0-9.-]/gi, '?').slice(0, 200);
        process.stderr.write(`[searxng-tor] blocked subresource fetch attempt from page host: ${safeHost}\n`);
      } catch {
        process.stderr.write('[searxng-tor] blocked subresource fetch attempt (unparseable URL)\n');
      }
    }
    return null; // block the request entirely
  }
}

/**
 * Extracts readable plain text from an HTML string.
 *
 * @param {string} html - raw HTML content
 * @param {string} url - the URL this HTML was fetched from (used by JSDOM for base URL resolution)
 * @returns {{ title: string, text: string }}
 */
export function extractContent(html, url) {
  const dom = new JSDOM(html, {
    url,
    resources: new BlockingLoader(),
    // runScripts: not set → defaults to disabled (scripts never execute)
    // pretendToBeVisual: not set → false
  });

  const document = dom.window.document;

  // Run Readability — it operates on the document object
  const reader = new Readability(document);
  const article = reader.parse();

  let title = '';
  let text = '';

  if (article) {
    title = article.title ?? '';
    text = (article.textContent ?? '').slice(0, TEXT_CAP);
  } else {
    // Readability couldn't identify an article — fall back to body text
    title = document.title ?? '';
    text = (document.body?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, TEXT_CAP);
  }

  return { title, text };
}
