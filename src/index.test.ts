import { describe, expect, it } from "vitest";
import {
  categoryKeys,
  coordinatesFromIndex,
  dataBrowserUrl,
  eurostatUrl,
  labelsFromObservation,
  listWindow,
  matchesConfiguredFilters,
  matchesFilters,
  nativeStatus,
  observationKey,
  observationSubjectId,
  observationsFromDataset,
  parseDate,
  parseObservationSubjectId,
  priorityFromObservation,
  sortObservations,
  statusFromObservation,
  subjectFromObservation,
  timePeriodToIso,
} from "./index";

const config = {
  apiUrl: "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data",
  dataset: "demo_pjan",
  filters: "freq=A&unit=NR&age=TOTAL&sex=T&geo=DE&sinceTimePeriod=2020",
  lang: "en",
  limit: 100,
};

const dataset = {
  class: "dataset",
  label: "Population on 1 January by age and sex",
  id: ["freq", "unit", "age", "sex", "geo", "time"],
  size: [1, 1, 1, 1, 1, 3],
  dimension: {
    freq: { label: "Time frequency", category: { index: { A: 0 }, label: { A: "Annual" } } },
    unit: { label: "Unit of measure", category: { index: { NR: 0 }, label: { NR: "Number" } } },
    age: { label: "Age class", category: { index: { TOTAL: 0 }, label: { TOTAL: "Total" } } },
    sex: { label: "Sex", category: { index: { T: 0 }, label: { T: "Total" } } },
    geo: { label: "Geopolitical entity (reporting)", category: { index: { DE: 0 }, label: { DE: "Germany" } } },
    time: { label: "Time", category: { index: { "2020": 0, "2021": 1, "2022": 2 }, label: { "2020": "2020", "2021": "2021", "2022": "2022" } } },
  },
  value: {
    "0": 83166711,
    "1": 83155031,
    "2": 83237124,
  },
  status: {
    "1": "b",
  },
};

const sampleObservations = observationsFromDataset(config, dataset);
const observation = sampleObservations[2]!;
const flaggedObservation = sampleObservations[1]!;

describe("Eurostat observation helpers", () => {
  it("parses dates, time periods, ids, and payloads", () => {
    expect(parseDate("2026-01-02T00:00:00.000Z")).toBe("2026-01-02T00:00:00.000Z");
    expect(parseDate("bad", "2026-01-01T00:00:00.000Z")).toBe("2026-01-01T00:00:00.000Z");
    expect(timePeriodToIso("2024")).toBe("2024-01-01T00:00:00.000Z");
    expect(timePeriodToIso("2024-05")).toBe("2024-05-01T00:00:00.000Z");
    expect(timePeriodToIso("2024-Q3")).toBe("2024-07-01T00:00:00.000Z");
    const id = observationSubjectId(observation);
    expect(id.startsWith("eurostat.observation:demo_pjan:demo_pjan%3Afreq%3DA%7Cunit%3DNR%7Cage%3DTOTAL%7Csex%3DT%7Cgeo%3DDE%7Ctime%3D2022:")).toBe(true);
    expect(parseObservationSubjectId(id)).toEqual(observation);
  });

  it("builds URLs and decodes JSON-stat observations", () => {
    expect(eurostatUrl(config).toString()).toBe(
      "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/demo_pjan?format=JSON&lang=en&freq=A&unit=NR&age=TOTAL&sex=T&geo=DE&sinceTimePeriod=2020",
    );
    expect(categoryKeys(dataset.dimension.time)).toEqual(["2020", "2021", "2022"]);
    expect(coordinatesFromIndex(2, dataset.id, dataset.size, dataset).time?.code).toBe("2022");
    expect(observationsFromDataset(config, dataset)).toHaveLength(3);
    expect(observation).toMatchObject({
      dataset: "demo_pjan",
      datasetLabel: "Population on 1 January by age and sex",
      key: "demo_pjan:freq=A|unit=NR|age=TOTAL|sex=T|geo=DE|time=2022",
      value: 83237124,
      timePeriod: "2022",
      timestamp: "2022-01-01T00:00:00.000Z",
      flatIndex: 2,
    });
    expect(flaggedObservation.statusFlag).toBe("b");
  });

  it("maps status, priority, labels, and subjects", () => {
    expect(observationKey("demo_pjan", observation.dimensions)).toBe("demo_pjan:freq=A|unit=NR|age=TOTAL|sex=T|geo=DE|time=2022");
    expect(nativeStatus(observation)).toBe("reported");
    expect(nativeStatus(flaggedObservation)).toBe("flag-b");
    expect(statusFromObservation(observation)).toBe("done");
    expect(priorityFromObservation(observation)).toBe(1);
    expect(priorityFromObservation(flaggedObservation)).toBe(2);
    expect(labelsFromObservation(observation)).toEqual(["eurostat", "observation", "dataset:demo-pjan", "status:reported", "freq:a", "unit:nr", "age:total", "sex:t", "geo:de", "time:2022"]);
    expect(dataBrowserUrl(observation, "en")).toBe("https://ec.europa.eu/eurostat/databrowser/view/demo_pjan/default/table?lang=en");
    const subject = subjectFromObservation(observation, config);
    expect(subject.id).toBe(observationSubjectId(observation));
    expect(subject.kind).toBe("eurostat.observation");
    expect(subject.title).toBe("Population on 1 January by age and sex - Germany - 2022 - 83237124");
    expect(subject.status).toBe("done");
    expect(subject.native_status).toBe("reported");
    expect(subject.custom?.value).toBe(83237124);
    expect(subject.custom?.dimensions).toEqual(observation.dimensions);
  });

  it("filters configured observations and Animus subject filters", () => {
    expect(matchesConfiguredFilters({ ...config, query: "germany" }, observation)).toBe(true);
    expect(matchesConfiguredFilters({ ...config, query: "missing" }, observation)).toBe(false);
    expect(matchesConfiguredFilters({ ...config, status: "reported" }, observation)).toBe(true);
    expect(matchesConfiguredFilters({ ...config, status: "b" }, flaggedObservation)).toBe(true);
    expect(matchesConfiguredFilters({ ...config, status: "b" }, observation)).toBe(false);
    expect(matchesFilters(config, observation, { labels_all: ["eurostat", "geo:de", "time:2022"] })).toBe(true);
    expect(matchesFilters(config, observation, { labels_any: ["status:flag-b", "time:2022"] })).toBe(true);
    expect(matchesFilters(config, observation, { updated_since: "2023-01-01T00:00:00.000Z" })).toBe(false);
  });

  it("sorts and windows observations", () => {
    const observations = observationsFromDataset(config, dataset);
    expect(sortObservations(observations)[0]?.timePeriod).toBe("2022");
    expect(listWindow([1, 2, 3, 4], { cursor: "1", limit: 2 }, 50)).toEqual({ items: [2, 3], nextCursor: "3" });
  });
});
