# animus-subject-eurostat-observations

Eurostat JSON-stat observations subject backend for Animus.

## Install

```bash
animus plugin install launchapp-dev/animus-subject-eurostat-observations --require-signature
```

## Configuration

Optional environment:

- `EUROSTAT_API_URL` defaults to `https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data`.
- `EUROSTAT_DATASET` selects the dataset code. Defaults to `demo_pjan`.
- `EUROSTAT_FILTERS` supplies URL query filters for the dataset. Defaults to `freq=A&unit=NR&age=TOTAL&sex=T&geo=DE&sinceTimePeriod=2020`.
- `EUROSTAT_LANG` selects the response language. Defaults to `en`.
- `EUROSTAT_QUERY` applies a local text query over dataset, dimension, value, and status metadata.
- `EUROSTAT_STATUS` filters locally by native status, such as `reported` or status flag `b`.
- `EUROSTAT_LIMIT` caps each list page between 1 and 10000 observations. Defaults to `100`.

## Subject Kind

This plugin serves `eurostat.observation` subjects. Subject ids are shaped as:

```text
eurostat.observation:demo_pjan:demo_pjan%3Afreq%3DA%7Cunit%3DNR%7Cage%3DTOTAL%7Csex%3DT%7Cgeo%3DDE%7Ctime%3D2025:<encoded-observation-payload>
```

The plugin maps Eurostat JSON-stat dataset values to Animus subjects. Dataset
code, dataset label, observation value, status flag, time period, decoded
dimension coordinates, source URL, and raw decoded metadata are preserved in
`custom`.

## Source

The default source is the public Eurostat Statistics API:

- `https://ec.europa.eu/eurostat/web/user-guides/data-browser/api-data-access/api-getting-started/api`
- `https://ec.europa.eu/eurostat/web/user-guides/data-browser/api-data-access/api-detailed-guidelines/api-statistics`
- `https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/demo_pjan?format=JSON&lang=en&freq=A&unit=NR&age=TOTAL&sex=T&geo=DE&sinceTimePeriod=2020`
