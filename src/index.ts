import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectListParams, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-eurostat-observations";
const VERSION = "0.1.0";
const SUBJECT_KIND = "eurostat.observation";
const DEFAULT_API_URL = "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data";
const DEFAULT_DATASET = "demo_pjan";
const DEFAULT_FILTERS = "freq=A&unit=NR&age=TOTAL&sex=T&geo=DE&sinceTimePeriod=2020";
const DEFAULT_LANG = "en";
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 10_000;

interface Config {
  apiUrl: string;
  dataset: string;
  filters: string;
  lang: string;
  query?: string;
  status?: string;
  limit: number;
}

interface JsonStatCategory {
  index?: Record<string, number> | string[];
  label?: Record<string, string>;
}

interface JsonStatDimension {
  label?: string;
  category?: JsonStatCategory;
}

interface JsonStatDataset {
  class?: string;
  label?: string;
  id?: string[];
  size?: number[];
  value?: Record<string, number | string | null> | Array<number | string | null>;
  status?: Record<string, string> | string[];
  dimension?: Record<string, JsonStatDimension>;
  updated?: string;
  source?: string;
  [key: string]: unknown;
}

interface ObservationDimension {
  id: string;
  label?: string;
  code: string;
  value_label?: string;
}

interface EurostatObservation {
  dataset: string;
  datasetLabel?: string;
  key: string;
  value: number | string;
  statusFlag?: string;
  dimensions: Record<string, ObservationDimension>;
  timePeriod?: string;
  timestamp: string;
  flatIndex: number;
  sourceUrl: string;
  raw: {
    value: number | string;
    status?: string;
    dimensions: Record<string, ObservationDimension>;
  };
}

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw === "" ? undefined : raw;
}

function readPositiveInt(raw: string | undefined, fallback: number, max: number): number {
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.min(value, max);
}

function readConfig(): Config {
  return {
    apiUrl: optionalEnv("EUROSTAT_API_URL") ?? DEFAULT_API_URL,
    dataset: optionalEnv("EUROSTAT_DATASET") ?? DEFAULT_DATASET,
    filters: optionalEnv("EUROSTAT_FILTERS") ?? DEFAULT_FILTERS,
    lang: optionalEnv("EUROSTAT_LANG") ?? DEFAULT_LANG,
    query: optionalEnv("EUROSTAT_QUERY"),
    status: optionalEnv("EUROSTAT_STATUS"),
    limit: readPositiveInt(optionalEnv("EUROSTAT_LIMIT"), DEFAULT_LIMIT, MAX_LIMIT),
  };
}

function normalized(value: string | number | undefined | null, maxLength = 80): string | undefined {
  const label = String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return label ? label.slice(0, maxLength).replace(/-+$/g, "") : undefined;
}

function compactText(value: string | undefined, maxLength = 320): string | undefined {
  const text = value?.replace(/\s+/g, " ").trim();
  if (!text) return undefined;
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trim()}...` : text;
}

function parseDate(value: string | null | undefined, fallback = "1970-01-01T00:00:00.000Z"): string {
  const text = value?.trim();
  if (!text) return fallback;
  const millis = Date.parse(text);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : fallback;
}

function timePeriodToIso(value: string | undefined, fallback = "1970-01-01T00:00:00.000Z"): string {
  if (!value) return fallback;
  const annual = /^(\d{4})$/.exec(value);
  if (annual) return parseDate(`${annual[1]}-01-01T00:00:00.000Z`, fallback);
  const monthly = /^(\d{4})-(\d{2})$/.exec(value);
  if (monthly) return parseDate(`${monthly[1]}-${monthly[2]}-01T00:00:00.000Z`, fallback);
  const quarterly = /^(\d{4})-Q([1-4])$/.exec(value);
  if (quarterly) {
    const month = String((Number.parseInt(quarterly[2] ?? "1", 10) - 1) * 3 + 1).padStart(2, "0");
    return parseDate(`${quarterly[1]}-${month}-01T00:00:00.000Z`, fallback);
  }
  return parseDate(value, fallback);
}

function eurostatUrl(config: Config): URL {
  const base = config.apiUrl.endsWith("/") ? config.apiUrl : `${config.apiUrl}/`;
  const url = new URL(encodeURIComponent(config.dataset), base);
  url.searchParams.set("format", "JSON");
  url.searchParams.set("lang", config.lang);
  for (const [key, value] of new URLSearchParams(config.filters)) {
    url.searchParams.append(key, value);
  }
  return url;
}

function categoryKeys(dimension: JsonStatDimension | undefined): string[] {
  const index = dimension?.category?.index;
  if (Array.isArray(index)) return index.map(String);
  if (index && typeof index === "object") {
    return Object.entries(index).sort((left, right) => left[1] - right[1]).map(([key]) => key);
  }
  return Object.keys(dimension?.category?.label ?? {});
}

function categoryLabel(dimension: JsonStatDimension | undefined, code: string): string | undefined {
  return dimension?.category?.label?.[code];
}

function coordinatesFromIndex(index: number, ids: string[], sizes: number[], dataset: JsonStatDataset): Record<string, ObservationDimension> {
  let remainder = index;
  const coordinates: Record<string, ObservationDimension> = {};
  for (let i = ids.length - 1; i >= 0; i -= 1) {
    const id = ids[i];
    if (!id) continue;
    const size = sizes[i] || 1;
    const position = remainder % size;
    remainder = Math.floor(remainder / size);
    const dimension = dataset.dimension?.[id];
    const keys = categoryKeys(dimension);
    const code = keys[position] ?? String(position);
    coordinates[id] = {
      id,
      label: dimension?.label,
      code,
      value_label: categoryLabel(dimension, code),
    };
  }
  const ordered: Record<string, ObservationDimension> = {};
  for (const id of ids) {
    const coordinate = coordinates[id];
    if (coordinate) ordered[id] = coordinate;
  }
  return ordered;
}

function valueEntries(value: JsonStatDataset["value"]): Array<[number, number | string]> {
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) => (entry === null || entry === undefined ? [] : [[index, entry]]));
  }
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, entry]) => {
      const index = Number.parseInt(key, 10);
      return Number.isFinite(index) && entry !== null && entry !== undefined ? [[index, entry]] : [];
    });
  }
  return [];
}

function statusAt(dataset: JsonStatDataset, index: number): string | undefined {
  const status = dataset.status;
  if (Array.isArray(status)) return status[index] || undefined;
  if (status && typeof status === "object") return status[String(index)] || undefined;
  return undefined;
}

function observationKey(dataset: string, dimensions: Record<string, ObservationDimension>): string {
  const parts = Object.values(dimensions).map((dimension) => `${dimension.id}=${dimension.code}`);
  return `${dataset}:${parts.join("|")}`;
}

function observationsFromDataset(config: Config, dataset: JsonStatDataset, sourceUrl = eurostatUrl(config).toString()): EurostatObservation[] {
  const ids = dataset.id ?? [];
  const sizes = dataset.size ?? [];
  if (ids.length === 0 || ids.length !== sizes.length) return [];
  return valueEntries(dataset.value).map(([flatIndex, value]) => {
    const dimensions = coordinatesFromIndex(flatIndex, ids, sizes, dataset);
    const timePeriod = dimensions.time?.code ?? dimensions.TIME_PERIOD?.code;
    const statusFlag = statusAt(dataset, flatIndex);
    return {
      dataset: config.dataset,
      datasetLabel: dataset.label,
      key: observationKey(config.dataset, dimensions),
      value,
      statusFlag,
      dimensions,
      timePeriod,
      timestamp: timePeriodToIso(timePeriod),
      flatIndex,
      sourceUrl,
      raw: {
        value,
        status: statusFlag,
        dimensions,
      },
    };
  });
}

function encodePayload(observation: EurostatObservation): string {
  return Buffer.from(JSON.stringify(observation), "utf8").toString("base64url");
}

function decodePayload(payload: string): EurostatObservation {
  return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as EurostatObservation;
}

function observationSubjectId(observation: EurostatObservation): string {
  return `${SUBJECT_KIND}:${encodeURIComponent(observation.dataset)}:${encodeURIComponent(observation.key)}:${encodePayload(observation)}`;
}

function parseObservationSubjectId(id: string): EurostatObservation {
  const raw = id.startsWith(`${SUBJECT_KIND}:`) ? id.slice(`${SUBJECT_KIND}:`.length) : id;
  const parts = raw.split(":");
  if (parts.length < 3) throw new Error(`expected id '${SUBJECT_KIND}:<dataset>:<observation-key>:<payload>', got '${id}'`);
  const payload = parts.slice(2).join(":");
  if (!payload) throw new Error(`expected id '${SUBJECT_KIND}:<dataset>:<observation-key>:<payload>', got '${id}'`);
  return decodePayload(payload);
}

function dataBrowserUrl(observation: EurostatObservation, lang = DEFAULT_LANG): string {
  return `https://ec.europa.eu/eurostat/databrowser/view/${encodeURIComponent(observation.dataset)}/default/table?lang=${encodeURIComponent(lang)}`;
}

function nativeStatus(observation: EurostatObservation): string {
  const flag = normalized(observation.statusFlag);
  return flag ? `flag-${flag}` : "reported";
}

function statusFromObservation(_observation: EurostatObservation): SubjectStatus {
  return "done";
}

function priorityFromObservation(observation: EurostatObservation): number {
  return observation.statusFlag ? 2 : 1;
}

function labelsFromObservation(observation: EurostatObservation): string[] {
  const labels = new Set<string>(["eurostat", "observation", `dataset:${normalized(observation.dataset) ?? observation.dataset}`, `status:${nativeStatus(observation)}`]);
  for (const dimension of Object.values(observation.dimensions)) {
    const key = normalized(dimension.id);
    const value = normalized(dimension.code);
    if (key && value) labels.add(`${key}:${value}`);
  }
  return [...labels];
}

function subjectFromObservation(observation: EurostatObservation, config: Config): Subject {
  const dimensions = Object.values(observation.dimensions);
  const dimensionText = dimensions.map((dimension) => `${dimension.label ?? dimension.id}: ${dimension.value_label ?? dimension.code}`).join(". ");
  const description = compactText([observation.datasetLabel, `value ${observation.value}`, dimensionText, observation.statusFlag ? `status flag ${observation.statusFlag}` : undefined].filter(Boolean).join(". "));
  const titleParts = [
    observation.datasetLabel ?? observation.dataset,
    observation.dimensions.geo?.value_label ?? observation.dimensions.geo?.code,
    observation.timePeriod,
    String(observation.value),
  ].filter(Boolean);
  return {
    id: observationSubjectId(observation),
    kind: SUBJECT_KIND,
    title: titleParts.join(" - "),
    description,
    status: statusFromObservation(observation),
    created_at: observation.timestamp,
    updated_at: observation.timestamp,
    labels: labelsFromObservation(observation),
    assignee: undefined,
    url: dataBrowserUrl(observation, config.lang),
    native_status: nativeStatus(observation),
    priority: priorityFromObservation(observation),
    custom: {
      dataset: observation.dataset,
      dataset_label: observation.datasetLabel,
      key: observation.key,
      value: observation.value,
      status_flag: observation.statusFlag,
      time_period: observation.timePeriod,
      dimensions: observation.dimensions,
      flat_index: observation.flatIndex,
      source_url: observation.sourceUrl,
      raw: observation.raw,
    },
  };
}

function matchesConfiguredFilters(config: Config, observation: EurostatObservation): boolean {
  if (config.status && normalized(config.status) !== nativeStatus(observation) && normalized(config.status) !== normalized(observation.statusFlag)) return false;
  if (config.query) {
    const needle = config.query.toLowerCase();
    const haystack = [
      observation.dataset,
      observation.datasetLabel,
      observation.key,
      observation.value,
      observation.statusFlag,
      observation.timePeriod,
      ...Object.values(observation.dimensions).flatMap((dimension) => [dimension.id, dimension.label, dimension.code, dimension.value_label]),
    ].join(" ").toLowerCase();
    if (!haystack.includes(needle)) return false;
  }
  return true;
}

function matchesFilters(config: Config, observation: EurostatObservation, params: SubjectListParams): boolean {
  if (!matchesConfiguredFilters(config, observation)) return false;
  const subject = subjectFromObservation(observation, config);
  if (params.status && params.status.length > 0 && !params.status.includes(subject.status)) return false;
  if (params.assignee && params.assignee.length > 0 && (!subject.assignee || !params.assignee.includes(subject.assignee))) return false;
  const labels = new Set(subject.labels ?? []);
  if (params.labels_all && !params.labels_all.every((label) => labels.has(label))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((label) => labels.has(label))) return false;
  if (params.updated_since && new Date(subject.updated_at) < new Date(params.updated_since)) return false;
  return true;
}

function sortObservations(observations: EurostatObservation[]): EurostatObservation[] {
  return [...observations].sort((left, right) => right.timestamp.localeCompare(left.timestamp) || left.key.localeCompare(right.key));
}

function listWindow<T>(items: T[], params: SubjectListParams, fallbackLimit: number): { items: T[]; nextCursor: string | null } {
  const offset = params.cursor ? Math.max(0, Number.parseInt(params.cursor, 10) || 0) : 0;
  const requestedLimit = params.limit && Number.isFinite(params.limit) && params.limit > 0 ? Math.trunc(params.limit) : fallbackLimit;
  const limit = Math.min(requestedLimit, fallbackLimit);
  const page = items.slice(offset, offset + limit);
  const nextOffset = offset + page.length;
  return { items: page, nextCursor: nextOffset < items.length ? String(nextOffset) : null };
}

class EurostatObservationsClient {
  constructor(private readonly config: Config) {}

  async requestJson(url: URL): Promise<JsonStatDataset> {
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": `${NAME}/${VERSION} (https://github.com/launchapp-dev/${NAME})`,
      },
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Eurostat API ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    const parsed = JSON.parse(text) as JsonStatDataset;
    if (parsed.class !== "dataset") throw new Error("Eurostat API returned a non-dataset JSON-stat payload");
    return parsed;
  }

  async list(): Promise<EurostatObservation[]> {
    const url = eurostatUrl(this.config);
    const observations = observationsFromDataset(this.config, await this.requestJson(url), url.toString());
    return sortObservations(observations.filter((observation) => matchesConfiguredFilters(this.config, observation)));
  }

  async get(id: string): Promise<EurostatObservation> {
    return parseObservationSubjectId(id);
  }
}

function buildBackend(): SubjectBackend {
  let cached: { client: EurostatObservationsClient; config: Config } | null = null;
  const runtime = (): { client: EurostatObservationsClient; config: Config } => {
    if (!cached) {
      const config = readConfig();
      cached = { client: new EurostatObservationsClient(config), config };
    }
    return cached;
  };
  return {
    async list(params) {
      const { client, config } = runtime();
      const observations = (await client.list()).filter((observation) => matchesFilters(config, observation, params));
      const page = listWindow(observations, params, config.limit);
      return {
        subjects: page.items.map((observation) => subjectFromObservation(observation, config)),
        next_cursor: page.nextCursor,
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client, config } = runtime();
      return subjectFromObservation(await client.get(params.id), config);
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "in-progress", "blocked", "done", "cancelled"],
        supports_watch: false,
        supports_create: false,
        supports_pagination: true,
        native_status_values: ["reported", "flag-b", "flag-p", "flag-e", "flag-u", "flag-bp"],
        status_dispatch_hints: [
          { native_status: "reported", status: "done" },
          { native_status: "flag-b", status: "done" },
          { native_status: "flag-p", status: "done" },
          { native_status: "flag-e", status: "done" },
          { native_status: "flag-u", status: "done" },
          { native_status: "flag-bp", status: "done" },
        ],
        custom_fields: ["dataset", "dataset_label", "key", "value", "status_flag", "time_period", "dimensions", "flat_index", "source_url", "raw"],
      };
    },
    async health() {
      try {
        const { client } = runtime();
        await client.list();
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export {
  EurostatObservationsClient,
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
};

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "Eurostat JSON-stat observations subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "EUROSTAT_API_URL", description: `Optional Eurostat Statistics API data base URL. Defaults to ${DEFAULT_API_URL}.`, required: false },
    { name: "EUROSTAT_DATASET", description: `Eurostat dataset code. Defaults to ${DEFAULT_DATASET}.`, required: false },
    { name: "EUROSTAT_FILTERS", description: `URL query filters for the dataset. Defaults to ${DEFAULT_FILTERS}.`, required: false },
    { name: "EUROSTAT_LANG", description: `Response language. Defaults to ${DEFAULT_LANG}.`, required: false },
    { name: "EUROSTAT_QUERY", description: "Optional local text query over dataset, dimension, value, and status metadata.", required: false },
    { name: "EUROSTAT_STATUS", description: "Optional local status flag filter such as reported or b.", required: false },
    { name: "EUROSTAT_LIMIT", description: `Optional list page size from 1 to ${MAX_LIMIT}. Defaults to ${DEFAULT_LIMIT}.`, required: false },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
