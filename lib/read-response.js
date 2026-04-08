/**
 * read-response.js — read a WHATWG Response body with a hard byte cap.
 *
 * Used for native fetch paths (torsocks mode), where Response.arrayBuffer()
 * would otherwise buffer the full body without enforcing the advertised limits.
 */

export async function readResponseBuffer(response, maxBytes) {
  if (!response.body) {
    return Buffer.alloc(0);
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    const chunk = Buffer.from(value);
    total += chunk.length;

    if (maxBytes && total > maxBytes) {
      void reader.cancel('response body too large').catch(() => {});
      throw new Error('response body too large');
    }

    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
}
