# Scraper doctor notes — 2026-12-17

## Summary

No code changes this run. Both errored sources are blocked upstream, and nothing in the adapter can fix that safely.

## Errored sources (broken-sources.json)

| Source | Adapter | Error | Status |
|---|---|---|---|
| `https://bioutah.growthzoneapp.com/eventscalendar` | `htmlCalendar` (`src/lib/scrapers/adapters/html-calendar.ts`) | HTTP 403, 100% of 56 runs in 7 days | **Not fixed. Maintainer should disable it or follow up.** |
| `https://bioutah.growthzoneapp.com/communityeventscalendar` | `htmlCalendar` | HTTP 403, 100% of 56 runs in 7 days | **Not fixed. Maintainer should disable it or follow up.** |

### Diagnosis

- The fetch fails before any parsing starts. `fetchHtml` → `safeFetchHtml` gets a 403 from the server. This is not a parser or selector problem, so changing the microdata/JSON-LD extraction would do nothing.
- `safeFetchHtml` already sends browser-like headers (`src/lib/safe-fetch.ts`, `COMMON_HEADERS`: a Safari User-Agent, Accept, Accept-Language). A missing or bot-looking UA is not the cause.
- Both GrowthZone URLs on the same host fail on every run at once. That points to a host-level block: a WAF or bot protection on GrowthZone's side, or a ban on datacenter IPs (Vercel). It is not a page that moved; a moved page would give a 404 or a redirect.
- Getting past an anti-bot 403 would mean spoofing or evading their protection, which is out of scope. The fetch also has to stay on the SSRF-safe `safeFetchHtml` path.

### Suggested maintainer actions

1. Disable both BioUtah sources in `/admin` for now, so they stop counting as errors.
2. Optional: ask BioUtah or GrowthZone for an official feed or an allowlist. GrowthZone tenants can often publish an iCal/RSS feed for their calendar. If BioUtah gives you one, add it as a new source using the existing iCal/HTML adapters.
3. Optional: load the URL from a residential connection with `scripts/test-bioutah.ts`. If it works there but not on Vercel, the block is by IP range.

## Drifted adapters (drifted-adapters.json)

None reported (empty list). Nothing to do.
