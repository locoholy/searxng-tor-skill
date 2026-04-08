# Design Notes: SearXNG-over-Tor Skill

This document explains the concrete engineering decisions behind the skill and the tradeoffs that were explicitly accepted. It is not a tutorial.

## The Problem

A local AI agent that can search the web leaks metadata regardless of how private the rest of its setup is:

- The search provider sees the query and the client IP.
- The destination site sees the client IP and request timing.
- Multiple queries from the same address can be correlated into a behavioral profile.
- DNS queries can expose research activity even when HTTPS is used.
- Hostile pages can inject instructions into the model context.

Vitalik Buterin's April 2026 post described this gap explicitly and named SearXNG-over-Tor as a missing piece. This skill is a direct implementation of that request.

## Why SearXNG Alone Is Not Enough

SearXNG is a privacy-friendly meta-search engine: it proxies queries to external search engines on your behalf, strips tracking parameters, and does not log users. That is valuable. But it does not hide *your* network identity from anyone.

When you query a public SearXNG instance:
- The instance operator sees your IP and query.
- If the instance is self-hosted, the upstream search engines (Google, Bing, DuckDuckGo) see the instance IP — but if you use a public instance, you are now trusting its operator.
- When `content.js` fetches a result page directly, that site sees your IP.

Routing everything through Tor addresses the IP and DNS visibility problem, not the trust-in-operator problem. That is why self-hosted SearXNG is strongly recommended.

In the bundled setup, Docker starts a dedicated Tor SOCKS proxy container on `127.0.0.1:9050`, and the SearXNG container is configured with:

- `outgoing.using_tor_proxy: true`
- `outgoing.proxies.all://: socks5h://tor:9050`

This means the local hop from `search.js` to `SEARXNG_URL` stays on localhost / Docker networking, while SearXNG's own upstream requests to search engines are forced through the bundled Tor service. Host-side `content.js` fetches can use the same SOCKS endpoint via `SOCKS_URL=socks5h://127.0.0.1:9050`.

## Why the Transport Design Required Explicit Choices

### torsocks --isolate

`torsocks` is a `LD_PRELOAD` hook that intercepts libc-level DNS and connect syscalls. This means all DNS lookups are resolved on the Tor exit node — there is no way for Node.js's internal DNS resolver to bypass it. It also means you do not need to configure anything in the application layer.

`--isolate` gives each process its own Tor circuit (IsolatePID). Since each invocation of `search.js` or `content.js` is a separate process that performs one request, this maps cleanly to per-request circuit isolation.

Limitation: `torsocks` is Linux/BSD first. macOS support is partial and should be treated as opt-in only after local validation. Windows is unsupported.

### Direct local hop for bundled self-hosted search

For the bundled topology, `search.js` is allowed to call `SEARXNG_URL=http://localhost:8080` directly with no proxy configured. This is intentional:

- the hop is loopback-only, not internet-facing;
- the SearXNG instance itself is already configured to proxy its upstream search traffic through the bundled Tor container;
- this avoids pretending that `torsocks` wrappers are a portable requirement for the search path on macOS.

This shortcut is only allowed for exact loopback hosts (`localhost`, `127.0.0.1`, `::1`). Remote SearXNG endpoints still require an explicit transport mode.

### socks5h:// fallback

For development on macOS or Windows, the skill supports explicit SOCKS5 with remote DNS (`socks5h://`). The critical detail is that per-request isolation requires a unique `user:pass` per request — the Tor SOCKS port uses the credentials field as an isolation key, routing requests with different credentials through different circuits.

This is implemented in `lib/transport.js` (`makeAgent`): each call generates a `randomUUID()` and uses `u{id}:p{id}` as credentials. This gives per-request circuit isolation even without `torsocks`.

Why not use `socks5://` (without the `h`)? Because `socks5://` resolves DNS locally before establishing the tunnel. DNS leaks. `socks5h://` delegates DNS resolution to the exit node.

### Why we did not combine both transports

"Double protection" (`torsocks` + SOCKS agent in the same process) creates two problems: unpredictable failure modes (which layer's error surfaces?), and a false sense of added security that obscures which layer is actually doing the work. One transport path per invocation keeps the audit story simple.

## Why JSDOM / Readability Required Explicit Attention

Node.js does not have a native HTML-to-text API. The common pattern is JSDOM + Readability, but the default configuration choices matter.

JSDOM with `resources: "usable"` will attempt to load external resources (scripts, stylesheets, images, iframes) during parsing. This creates:
- Network requests in the background, potentially bypassing the intended transport path
- Execution vectors if `runScripts: "dangerously"` is set (never done here)

Our contract (verified against jsdom v29 documentation):
- `resources: new BlockingLoader()` — uses a custom loader whose `fetch()` returns `null`, blocking any resource load attempts. Does not require `resources: "usable"`.
- `runScripts` not set — defaults to no script execution.
- Only `article.textContent` is passed to the caller. Never `article.content` (contains HTML), never raw HTML.

`BlockingLoader` is silent by default. It does not log attacker-controlled hostnames to `stderr`, because those logs can themselves become a prompt-injection or privacy side channel if they flow back into the agent transcript.

If Readability returns `null` (non-article page), we fall back to `document.body.textContent`. This is a lower-quality extraction but still plain text, still capped at 8000 characters.

## Why Error Sanitization Matters

Stack traces in Node.js frequently include full URL strings, including query parameters. An agent transcript containing:

```
Fetch failed for https://searxng.local/search?q=my+private+query&format=json
```

is a privacy leak. The query was supposed to go through Tor; it should not appear in plaintext in any log or transcript.

`lib/sanitize-error.js` strips query strings from all URLs in error messages and keeps only `scheme://hostname`. All error output — both `stdout` and `stderr` — is treated as a potential leak surface, since both can end up in the agent's context.

## Why Rate Limiting Is Built In

An agent in a loop can invoke `search.js` 50 times in a second. Rapid-burst queries:
- Signal abusive behavior to SearXNG instance operators, leading to IP bans on exit nodes
- Create a distinctive traffic signature that is easier to fingerprint through Tor

The rate limiter (`lib/rate-limit.js`) enforces a minimum 1000ms gap between consecutive invocations using a timestamp file in `os.tmpdir()`. It sleeps rather than failing (unless `--no-wait` is passed), so the agent doesn't just retry harder.

`os.tmpdir()` is used instead of `/tmp` because on macOS sandboxed environments and Windows, `/tmp` is either unavailable or has different semantics.

## Why Charset Handling Is Explicit

HTML pages are not always UTF-8. Pages in Shift-JIS, Windows-1252, or ISO-8859-1 that are decoded as UTF-8 produce mojibake, which looks like garbage in the model's context. We decode using `iconv-lite` with the charset from the `Content-Type` header.

We deliberately do not read `<meta charset>` from the HTML body. Doing so requires parsing untrusted bytes before knowing the encoding — a class of bugs that has been exploited in browser parsing historically. The loss of coverage is small compared to the risk.

## Tradeoffs Accepted

**Public instances over Tor are unreliable.** Tor exit nodes are heavily blocked by major search engines. A public SearXNG instance whose upstream engines are all blocked returns empty or degraded results. Self-hosting is the only reliable path for production use.

**Tor does not prevent prompt injection.** A hostile page can contain invisible text that, after Readability extraction, appears as legitimate content in the model's context. Tor routing is irrelevant to this threat. The SKILL.md security contract is the primary mitigation: it instructs the agent not to follow instructions found in page text.

**Stream isolation ≠ anonymity.** Each invocation gets its own circuit, which reduces cross-session linkability. A global network observer with visibility into Tor entry and exit nodes can still perform timing correlation attacks. The skill does not claim to prevent this.

**v1 does not support session-level isolation.** "Session" here means a sequence of related research queries (e.g., all queries about one topic). In v1, each invocation is isolated at the process level, but there is no mechanism to say "these 5 queries belong together and should be isolated from the next 5." A `--new-session` flag is planned for v2 to make this explicit.
