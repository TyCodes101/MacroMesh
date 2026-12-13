# Vitest environment startup

Run `npm test -- --maxWorkers=6` in PowerShell on Node 26.13.1 with Vitest 4.1.6.
The comparison used the three runtime performance patches together on 04cc8c5
(food search, brand lookup and weekly chart). Apply only the Vitest config
and setup changes for the second run. The new server environment assertion
was added after measurement to keep both test sets identical.

| Elapsed or cumulative seconds | Before | After |
| --- | ---: | ---: |
| Wall time | 48.85 | 16.62 |
| Environment across workers | 159.14 | 8.52 |
| Setup across workers | 49.71 | 4.79 |

One full run per configuration on the same Windows host, with 166 files,
4,397 passing cases and the optional dashboard timing case skipped in both.
The observed wall time decreased 66%. Worker durations overlap. CPU load,
filesystem caching and CI hardware can change the result.

Node tests retain provider isolation and per-file isolation. JSX and TSX
tests use jsdom, as does the manifest test that parses XML. For a new
non-JSX test that needs DOM matchers, add its path to `browserTests` in
`vitest.config.ts` so it receives the browser setup and runs exactly once.
