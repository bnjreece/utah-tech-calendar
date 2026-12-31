# Scraper doctor notes

## No code changes this run

### BioUtah (GrowthZone), `htmlCalendar` adapter: not fixed
Sources:
- `d5b43dd4-7d2d-420b-a813-4d0464fdf353`: `https://bioutah.growthzoneapp.com/communityeventscalendar`
- `a32efa7b-f670-4834-b5a4-78b05eefe781`: `https://bioutah.growthzoneapp.com/eventscalendar`

Both return `HTTP 403` on every run (100% of 56 runs in 7 days). A separate check from a different network also got `403 Forbidden` for `/eventscalendar`. So the host is refusing the request before any HTML is served. This is access blocking (a WAF/bot filter, or the calendar was made private), not a parser problem. Nothing in `src/lib/scrapers/adapters/html-calendar.ts` runs before the fetch fails, so no selector or JSON-path change can fix it.

Things I did not do:
- I did not change the shared headers in `src/lib/safe-fetch.ts` to try to get past the block. Every adapter uses those headers, the outcome can't be tested here, and getting around a site's bot blocking is not a fix we should ship.
- I did not route the fetch around `fetchHtml` / `safeFetchHtml`.

Suggested maintainer action:
- Disable both sources for now.
- Check whether BioUtah publishes its calendar somewhere else, for example an events page on bioutah.org or a GrowthZone iCal export. If it does, add that as a new source.
- Or ask BioUtah to allow the scraper.

### Drifted adapters
`drifted-adapters.json` was empty, so there was nothing to fix.
