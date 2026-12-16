import assert from "node:assert/strict";
import test from "node:test";
import {
  buildBezierPath,
  buildInspectorModel,
  computeLineageColumns,
  computeTrace,
  edgeKey,
  filterLineageByRoot,
  filterLineageParams,
  paramCategory,
} from "./lineage";
import type { LineageGraph, ReportSpec } from "./types";

const graph: LineageGraph = {
  nodes: [
    { id: "source:orders", kind: "source", name: "orders", label: "Orders", rows: 100, columns: 5, source_format: "parquet", file_name: "orders.parquet" },
    { id: "source:targets", kind: "source", name: "targets", label: "Targets", rows: 10, columns: 2, source_format: "csv", file_name: "targets.csv" },
    { id: "param:country", kind: "param", name: "country", label: "Country", param_type: "multiselect" },
    { id: "param:uplift", kind: "param", name: "uplift", label: "Conversion uplift", param_type: "number", description: "Assumed lift" },
    { id: "param:breakdown", kind: "param", name: "breakdown", label: "Group by", param_type: "dimension" },
    { id: "param:unused_flag", kind: "param", name: "unused_flag", label: "Unused flag", param_type: "boolean" },
    { id: "view:v_base", kind: "view", name: "v_base", label: "Filtered base", depends_on_params: ["country"] },
    { id: "view:v_proj", kind: "view", name: "v_proj", label: "Projected revenue", description: "Applies uplift to base", depends_on_params: ["country", "uplift"] },
    { id: "query:q_rev", kind: "query", name: "q_rev", label: "Revenue series", depends_on_params: ["breakdown", "country", "uplift"] },
    { id: "query:q_targets", kind: "query", name: "q_targets", label: "Target totals", depends_on_params: [] },
    { id: "component:chart_rev", kind: "component", name: "chart_rev", label: "Revenue trend", component_type: "LineChart", query: "q_rev", tab: "Overview", depends_on_params: ["breakdown", "country", "uplift"] },
    { id: "component:kpi_target", kind: "component", name: "kpi_target", label: "BigValue · Target totals", component_type: "BigValue", query: "q_targets", depends_on_params: [] },
  ],
  edges: [
    { from: "source:orders", to: "view:v_base" },
    { from: "param:country", to: "view:v_base" },
    { from: "view:v_base", to: "view:v_proj" },
    { from: "param:uplift", to: "view:v_proj" },
    { from: "view:v_proj", to: "query:q_rev" },
    { from: "param:breakdown", to: "query:q_rev" },
    { from: "query:q_rev", to: "component:chart_rev" },
    { from: "source:targets", to: "query:q_targets" },
    { from: "query:q_targets", to: "component:kpi_target" },
  ],
};

const spec: ReportSpec = {
  report: { title: "Lineage Test", slug: "lineage-test", timezone: "UTC" },
  theme: { accent: "blue" },
  body: "",
  data: {
    orders: { path: "./orders.parquet" },
    targets: { path: "./targets.csv" },
  },
  params: {
    country: { type: "multiselect", label: "Country", default: ["DE"] },
    uplift: {
      type: "number",
      label: "Conversion uplift",
      description: "Assumed lift",
      default: 0.05,
      min: 0,
      max: 0.5,
      step: 0.01,
      format: "percent",
    },
    breakdown: {
      type: "dimension",
      label: "Group by",
      default: "country",
      choices: { country: { field: "country", label: "Country" } },
    },
    unused_flag: { type: "boolean", label: "Unused flag", default: false },
  },
  queries: {
    v_base: {
      kind: "view",
      sql_template: 'select * from orders where {{ in_filter("country", country) }}',
      depends_on: { sources: ["orders"], params: ["country"], queries: [] },
      dimension_bindings: {},
    },
    v_proj: {
      kind: "view",
      sql_template: "select revenue * (1 + {{ param(uplift) }}) as rev from v_base",
      depends_on: { sources: ["orders"], params: ["country", "uplift"], queries: ["v_base"] },
      dimension_bindings: {},
    },
    q_rev: {
      kind: "query",
      sql_template: "select {{ dimension(breakdown) }} as grp, sum(rev) as rev from v_proj group by 1",
      depends_on: { sources: ["orders"], params: ["breakdown", "country", "uplift"], queries: ["v_proj"] },
      dimension_bindings: { grp: "breakdown" },
    },
    q_targets: {
      kind: "query",
      sql_template: "select sum(target) as target from targets",
      depends_on: { sources: ["targets"], params: [], queries: [] },
      dimension_bindings: {},
    },
  },
  components: [],
};

test("computeTrace identifies upstream ancestors, downstream descendants, and exact path edges", () => {
  const trace = computeTrace(graph, "view:v_proj");
  assert.ok(trace);
  assert.equal(trace.selectedId, "view:v_proj");
  assert.deepEqual([...trace.upstreamIds].sort(), [
    "param:country",
    "param:uplift",
    "source:orders",
    "view:v_base",
  ]);
  assert.deepEqual([...trace.downstreamIds].sort(), [
    "component:chart_rev",
    "query:q_rev",
  ]);
  assert.ok(trace.upstreamEdgeKeys.has(edgeKey("source:orders", "view:v_base")));
  assert.ok(trace.upstreamEdgeKeys.has(edgeKey("param:country", "view:v_base")));
  assert.ok(trace.upstreamEdgeKeys.has(edgeKey("view:v_base", "view:v_proj")));
  assert.ok(trace.upstreamEdgeKeys.has(edgeKey("param:uplift", "view:v_proj")));
  assert.ok(trace.downstreamEdgeKeys.has(edgeKey("view:v_proj", "query:q_rev")));
  assert.ok(trace.downstreamEdgeKeys.has(edgeKey("query:q_rev", "component:chart_rev")));
  // Unrelated edges and side inputs to downstream queries are not part of this trace.
  assert.equal(trace.upstreamEdgeKeys.has(edgeKey("source:targets", "query:q_targets")), false);
  assert.equal(trace.downstreamEdgeKeys.has(edgeKey("param:breakdown", "query:q_rev")), false);
  assert.equal(computeTrace(graph, null), null);
  assert.equal(computeTrace(graph, "missing"), null);
});

test("filterLineageParams toggles parameter nodes and incident edges", () => {
  const withoutParams = filterLineageParams(graph, false);
  assert.equal(withoutParams.nodes.some((n) => n.kind === "param"), false);
  assert.equal(
    withoutParams.edges.some((e) => e.from.startsWith("param:") || e.to.startsWith("param:")),
    false,
  );
  assert.ok(
    withoutParams.edges.some((e) => e.from === "source:orders" && e.to === "view:v_base"),
  );
  assert.equal(filterLineageParams(graph, true).nodes.length, graph.nodes.length);
});

test("filterLineageByRoot extracts upstream and downstream cone for view or query", () => {
  const sub = filterLineageByRoot(graph, "v_proj");
  assert.deepEqual(
    sub.nodes.map((n) => n.id).sort(),
    [
      "component:chart_rev",
      "param:country",
      "param:uplift",
      "query:q_rev",
      "source:orders",
      "view:v_base",
      "view:v_proj",
    ],
  );
  const targetSub = filterLineageByRoot(graph, "q_targets");
  assert.deepEqual(
    targetSub.nodes.map((n) => n.id).sort(),
    ["component:kpi_target", "query:q_targets", "source:targets"],
  );
});

test("computeLineageColumns splits chained views by topological depth", () => {
  const columns = computeLineageColumns(graph);
  assert.deepEqual(
    columns.map((col) => [col.title, col.badge, col.nodes.map((n) => n.id)]),
    [
      [
        "Sources & Params",
        "2 + 4",
        [
          "source:orders",
          "source:targets",
          "param:country",
          "param:uplift",
          "param:breakdown",
          "param:unused_flag",
        ],
      ],
      ["SQL Views · L1", "KIND=VIEW", ["view:v_base"]],
      ["SQL Views · L2", "KIND=VIEW", ["view:v_proj"]],
      ["Queries", "KIND=QUERY", ["query:q_rev", "query:q_targets"]],
      ["Components", "UI", ["component:chart_rev", "component:kpi_target"]],
    ],
  );

  const noParamsColumns = computeLineageColumns(filterLineageParams(graph, false));
  assert.equal(noParamsColumns[0]!.title, "Sources");
  assert.equal(noParamsColumns[0]!.badge, "2");
});

test("buildInspectorModel reflects reactive parameter values, applied vs not applied lists, and Template/Rendered SQL", () => {
  const initialValues = {
    country: ["DE"],
    uplift: 0.05,
    breakdown: "country",
    unused_flag: false,
  };
  const updatedValues = {
    country: ["DE", "FR"],
    uplift: 0.15,
    breakdown: "country",
    unused_flag: true,
  };

  const viewTemplate = buildInspectorModel(graph, spec, initialValues, "view:v_proj", {
    showSql: true,
    sqlMode: "template",
  });
  assert.ok(viewTemplate);
  assert.deepEqual(
    viewTemplate.appliedParams.map((p) => p.name),
    ["country", "uplift"],
  );
  assert.deepEqual(
    viewTemplate.notAppliedParams.map((p) => p.name),
    ["breakdown", "unused_flag"],
  );
  assert.equal(
    viewTemplate.sql?.code,
    "select revenue * (1 + {{ param(uplift) }}) as rev from v_base",
  );

  const viewRenderedInitial = buildInspectorModel(graph, spec, initialValues, "view:v_proj", {
    showSql: true,
    sqlMode: "rendered",
  });
  assert.equal(
    viewRenderedInitial?.sql?.code,
    "select revenue * (1 + CAST(0.05 AS DOUBLE)) as rev from v_base",
  );

  const viewRenderedUpdated = buildInspectorModel(graph, spec, updatedValues, "view:v_proj", {
    showSql: true,
    sqlMode: "rendered",
  });
  assert.equal(
    viewRenderedUpdated?.sql?.code,
    "select revenue * (1 + CAST(0.15 AS DOUBLE)) as rev from v_base",
  );
  assert.equal(
    viewRenderedUpdated?.appliedParams.find((p) => p.name === "country")?.value,
    "DE, FR",
  );

  const hiddenSql = buildInspectorModel(graph, spec, updatedValues, "view:v_proj", {
    showSql: false,
    sqlMode: "rendered",
  });
  assert.equal(hiddenSql?.sql, undefined);

  const paramModel = buildInspectorModel(graph, spec, updatedValues, "param:unused_flag", {
    showSql: true,
    sqlMode: "template",
  });
  assert.equal(paramModel?.currentValue, "On");
  assert.equal(paramModel?.paramCategory, "input");
  assert.equal(paramCategory("multiselect"), "filter");
  assert.equal(paramCategory("dimension"), "breakdown");
  assert.equal(paramCategory("number"), "input");
});

test("buildBezierPath generates a smooth cubic curve string", () => {
  const path = buildBezierPath(100, 40, 260, 120);
  assert.match(path, /^M 100\.0 40\.0 C \d+\.\d+ 40\.0, \d+\.\d+ 120\.0, 260\.0 120\.0$/);
});
