export type LineageNodeKind = "source" | "param" | "view" | "query" | "component";

export type LineageNode = {
  id: string;
  kind: LineageNodeKind;
  name: string;
  label: string;
  description?: string;
  file_name?: string;
  source_format?: "csv" | "parquet";
  rows?: number;
  columns?: number;
  param_type?: ParamSpec["type"];
  component_type?: ComponentSpec["type"];
  query?: string;
  tab?: string;
  depends_on_params?: string[];
};

export type LineageEdge = {
  from: string;
  to: string;
};

export type LineageGraph = {
  nodes: LineageNode[];
  edges: LineageEdge[];
};

export type Manifest = {
  report: { slug: string; title: string; timezone: string };
  artifact: { id: string; content_sha256: string };
  build: {
    built_at: string;
    tool_name: string;
    tool_version: string;
    runtime_version: string;
    asset_mode?: "embedded" | "cdn";
  };
  freshness: { status: "passed" | "warning"; data_through: string | null; processed_at: string | null };
  sources: {
    name: string;
    label?: string;
    description?: string;
    source_format?: "csv" | "parquet";
    rows: number;
    data_max_at?: string | null;
    data_time_granularity?: "date" | "datetime" | null;
    processed_at?: string | null;
    processed_time_granularity?: "date" | "datetime" | null;
    freshness_status: "passed" | "warning";
  }[];
  checks: { status: "passed" | "warning" };
  lineage?: LineageGraph;
};

export type UpdateCheckSpec = {
  endpoint: string;
  distribution_url?: string;
  channel_url?: string;
};

export type ThemeAccent =
  | "blue"
  | "violet"
  | "teal"
  | "green"
  | "amber"
  | "coral"
  | "rose"
  | "graphite"
  | "samokat"
  | "kuper";

export type ThemeSpec = {
  accent: ThemeAccent;
};

export type SelectChoice = {
  value: string | number;
  label: string;
};

export type ParamSpec = {
  type: "select" | "multiselect" | "date_range" | "dimension" | "number" | "boolean";
  label?: string;
  description?: string;
  default: unknown;
  empty_behavior?: "all" | "none";
  control?: "auto" | "checkboxes" | "radio" | "dropdown" | "slider" | "input";
  options?: {
    source: string;
    column: string;
    include_null?: boolean;
    null_label?: string;
  };
  choices?: Record<string, { label?: string; field: string }> | SelectChoice[];
  allow_none?: boolean;
  allow_all?: boolean;
  min?: number;
  max?: number;
  step?: number;
  format?: "number" | "percent" | "currency";
  currency?: string;
};

export type PresetSpec = {
  label?: string;
  description?: string;
  values: Record<string, unknown>;
};

export type QuerySpec = {
  kind: "view" | "query";
  label?: string;
  description?: string;
  lineage?: boolean;
  sql_template: string;
  depends_on: { sources: string[]; params: string[]; queries: string[] };
  dimension_bindings: Record<string, string>;
};

export type ComponentSpec = {
  id: string;
  type:
    | "Spacer"
    | "Filters"
    | "Presets"
    | "Text"
    | "Link"
    | "DataStatus"
    | "VersionBadge"
    | "LoadingMetrics"
    | "Lineage"
    | "BigValue"
    | "Table"
    | "LineChart"
    | "BarChart"
    | "AreaChart"
    | "ScatterChart"
    | "Heatmap";
  query?: string;
  props: Record<string, unknown>;
};

export type TabLayout = { id: string; title: string; layout: LayoutItem[] };

export type LayoutItem =
  | { type: "component"; component: string }
  | { type: "row"; components: string[] }
  | { type: "tabs"; tabset_id: string; tabs: TabLayout[] };

export type ReportSpec = {
  report: { title: string; slug: string; timezone: string };
  theme: ThemeSpec;
  update_check?: UpdateCheckSpec | null;
  data: Record<string, { path: string; label?: string; description?: string }>;
  params: Record<string, ParamSpec>;
  presets?: Record<string, PresetSpec>;
  queries: Record<string, QuerySpec>;
  components: ComponentSpec[];
  layout?: LayoutItem[];
  body: string;
};

export type QueryRow = Record<string, unknown>;
export type QueryResults = Record<string, QueryRow[]>;
export type ParamValues = Record<string, unknown>;
export type ParamOptions = Record<string, unknown[]>;
