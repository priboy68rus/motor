import { filterValueLabel } from "./filterContext";
import { renderQueryTemplate } from "./queryTemplates";
import type {
  LineageEdge,
  LineageGraph,
  LineageNode,
  ParamSpec,
  ParamValues,
  ReportSpec,
} from "./types";

export type ParamCategory = "filter" | "input" | "breakdown";

export type LineageColumn = {
  key: string;
  title: string;
  badge: string;
  nodes: LineageNode[];
};

export type LineageTrace = {
  selectedId: string;
  upstreamIds: Set<string>;
  downstreamIds: Set<string>;
  upstreamEdgeKeys: Set<string>;
  downstreamEdgeKeys: Set<string>;
};

export type LineageParamChip = {
  name: string;
  label: string;
  value: string;
  paramType: ParamSpec["type"];
  category: ParamCategory;
  nodeId: string;
};

export type LineageInspectorModel = {
  node: LineageNode;
  kindLabel: string;
  paramCategory?: ParamCategory;
  currentValue?: string;
  appliedParams: LineageParamChip[];
  notAppliedParams: LineageParamChip[];
  sql?: {
    mode: "template" | "rendered";
    code: string;
    error?: string;
  };
};

export function edgeKey(from: string, to: string): string {
  return `${from}->${to}`;
}

export function humanizeName(name: string): string {
  const text = name.replaceAll("_", " ").trim();
  if (!text) return name;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function paramCategory(paramType: ParamSpec["type"]): ParamCategory {
  if (paramType === "dimension") return "breakdown";
  if (paramType === "number" || paramType === "boolean") return "input";
  return "filter";
}

export function paramCategoryLabel(category: ParamCategory): string {
  if (category === "breakdown") return "Breakdown";
  if (category === "input") return "Input";
  return "Filter";
}

export function filterLineageByRoot(
  graph: LineageGraph,
  rootName: string | undefined,
): LineageGraph {
  if (!rootName) return graph;
  const rootNode = graph.nodes.find(
    (node) => (node.kind === "view" || node.kind === "query") && node.name === rootName,
  );
  if (!rootNode) return { nodes: [], edges: [] };

  const incoming = new Map<string, string[]>();
  const outgoing = new Map<string, string[]>();
  for (const edge of graph.edges) {
    const out = outgoing.get(edge.from) ?? [];
    out.push(edge.to);
    outgoing.set(edge.from, out);
    const inc = incoming.get(edge.to) ?? [];
    inc.push(edge.from);
    incoming.set(edge.to, inc);
  }

  const keep = new Set<string>([rootNode.id]);
  const upQueue = [rootNode.id];
  while (upQueue.length > 0) {
    const current = upQueue.shift()!;
    for (const pred of incoming.get(current) ?? []) {
      if (!keep.has(pred)) {
        keep.add(pred);
        upQueue.push(pred);
      }
    }
  }

  const downQueue = [rootNode.id];
  while (downQueue.length > 0) {
    const current = downQueue.shift()!;
    for (const succ of outgoing.get(current) ?? []) {
      if (!keep.has(succ)) {
        keep.add(succ);
        downQueue.push(succ);
      }
    }
  }

  return {
    nodes: graph.nodes.filter((node) => keep.has(node.id)),
    edges: graph.edges.filter((edge) => keep.has(edge.from) && keep.has(edge.to)),
  };
}

export function filterLineageParams(
  graph: LineageGraph,
  includeParams: boolean,
): LineageGraph {
  if (includeParams) return graph;
  const hiddenIds = new Set(
    graph.nodes.filter((node) => node.kind === "param").map((node) => node.id),
  );
  return {
    nodes: graph.nodes.filter((node) => !hiddenIds.has(node.id)),
    edges: graph.edges.filter(
      (edge) => !hiddenIds.has(edge.from) && !hiddenIds.has(edge.to),
    ),
  };
}

function layerWithinKind(
  nodes: LineageNode[],
  edges: LineageEdge[],
): LineageNode[][] {
  if (nodes.length === 0) return [];
  const ids = new Set(nodes.map((node) => node.id));
  const incoming = new Map<string, string[]>();
  for (const edge of edges) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) continue;
    const list = incoming.get(edge.to) ?? [];
    list.push(edge.from);
    incoming.set(edge.to, list);
  }

  const memo = new Map<string, number>();
  const visiting = new Set<string>();
  const depthOf = (id: string): number => {
    const cached = memo.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let depth = 0;
    for (const pred of incoming.get(id) ?? []) {
      depth = Math.max(depth, depthOf(pred) + 1);
    }
    visiting.delete(id);
    memo.set(id, depth);
    return depth;
  };

  let maxDepth = 0;
  for (const node of nodes) {
    maxDepth = Math.max(maxDepth, depthOf(node.id));
  }
  const layers: LineageNode[][] = Array.from({ length: maxDepth + 1 }, () => []);
  for (const node of nodes) {
    layers[depthOf(node.id)]!.push(node);
  }
  return layers.filter((layer) => layer.length > 0);
}

export function computeLineageColumns(graph: LineageGraph): LineageColumn[] {
  const columns: LineageColumn[] = [];
  const sources = graph.nodes.filter((node) => node.kind === "source");
  const params = graph.nodes.filter((node) => node.kind === "param");
  const inputs = [...sources, ...params];
  if (inputs.length > 0) {
    const title =
      sources.length > 0 && params.length > 0
        ? "Sources & Params"
        : sources.length > 0
          ? "Sources"
          : "Parameters";
    const badge =
      sources.length > 0 && params.length > 0
        ? `${sources.length} + ${params.length}`
        : String(inputs.length);
    columns.push({
      key: "inputs",
      title,
      badge,
      nodes: inputs,
    });
  }

  const views = graph.nodes.filter((node) => node.kind === "view");
  const viewLayers = layerWithinKind(views, graph.edges);
  for (const [index, layer] of viewLayers.entries()) {
    columns.push({
      key: `views-${index}`,
      title: viewLayers.length > 1 ? `SQL Views · L${index + 1}` : "SQL Views",
      badge: "KIND=VIEW",
      nodes: layer,
    });
  }

  const queries = graph.nodes.filter((node) => node.kind === "query");
  const queryLayers = layerWithinKind(queries, graph.edges);
  for (const [index, layer] of queryLayers.entries()) {
    columns.push({
      key: `queries-${index}`,
      title: queryLayers.length > 1 ? `Queries · L${index + 1}` : "Queries",
      badge: "KIND=QUERY",
      nodes: layer,
    });
  }

  const components = graph.nodes.filter((node) => node.kind === "component");
  if (components.length > 0) {
    columns.push({
      key: "components",
      title: "Components",
      badge: "UI",
      nodes: components,
    });
  }

  return columns;
}

export function computeTrace(
  graph: LineageGraph,
  selectedId: string | null,
): LineageTrace | null {
  if (!selectedId) return null;
  if (!graph.nodes.some((node) => node.id === selectedId)) return null;

  const incoming = new Map<string, string[]>();
  const outgoing = new Map<string, string[]>();
  for (const edge of graph.edges) {
    const out = outgoing.get(edge.from) ?? [];
    out.push(edge.to);
    outgoing.set(edge.from, out);
    const inc = incoming.get(edge.to) ?? [];
    inc.push(edge.from);
    incoming.set(edge.to, inc);
  }

  const upstreamIds = new Set<string>();
  const upQueue = [selectedId];
  while (upQueue.length > 0) {
    const current = upQueue.shift()!;
    for (const pred of incoming.get(current) ?? []) {
      if (!upstreamIds.has(pred)) {
        upstreamIds.add(pred);
        upQueue.push(pred);
      }
    }
  }

  const downstreamIds = new Set<string>();
  const downQueue = [selectedId];
  while (downQueue.length > 0) {
    const current = downQueue.shift()!;
    for (const succ of outgoing.get(current) ?? []) {
      if (!downstreamIds.has(succ)) {
        downstreamIds.add(succ);
        downQueue.push(succ);
      }
    }
  }

  const upstreamEdgeKeys = new Set<string>();
  const downstreamEdgeKeys = new Set<string>();
  for (const edge of graph.edges) {
    if (
      upstreamIds.has(edge.from) &&
      (edge.to === selectedId || upstreamIds.has(edge.to))
    ) {
      upstreamEdgeKeys.add(edgeKey(edge.from, edge.to));
    }
    if (
      (edge.from === selectedId || downstreamIds.has(edge.from)) &&
      downstreamIds.has(edge.to)
    ) {
      downstreamEdgeKeys.add(edgeKey(edge.from, edge.to));
    }
  }

  return {
    selectedId,
    upstreamIds,
    downstreamIds,
    upstreamEdgeKeys,
    downstreamEdgeKeys,
  };
}

export function buildInspectorModel(
  graph: LineageGraph,
  spec: ReportSpec,
  values: ParamValues,
  selectedId: string,
  options: { showSql: boolean; sqlMode: "template" | "rendered" },
): LineageInspectorModel | null {
  const node = graph.nodes.find((candidate) => candidate.id === selectedId);
  if (!node) return null;

  let kindLabel = "Node";
  let category: ParamCategory | undefined;
  let currentValue: string | undefined;

  if (node.kind === "source") {
    kindLabel = node.source_format
      ? `Source · ${node.source_format.toUpperCase()}`
      : "Source";
  } else if (node.kind === "param") {
    const paramSpec = spec.params[node.name];
    const pType = node.param_type ?? paramSpec?.type;
    if (pType) {
      category = paramCategory(pType);
      kindLabel = `${paramCategoryLabel(category)} · ${pType}`;
    } else {
      kindLabel = "Parameter";
    }
    if (paramSpec) {
      currentValue = filterValueLabel(paramSpec, values[node.name]);
    }
  } else if (node.kind === "view") {
    kindLabel = "SQL View";
  } else if (node.kind === "query") {
    kindLabel = "SQL Query";
  } else if (node.kind === "component") {
    kindLabel = node.component_type ? `Component · ${node.component_type}` : "Component";
  }

  const appliedParams: LineageParamChip[] = [];
  const notAppliedParams: LineageParamChip[] = [];
  if (node.kind === "view" || node.kind === "query" || node.kind === "component") {
    const appliedSet = new Set(node.depends_on_params ?? []);
    for (const [paramName, paramSpec] of Object.entries(spec.params)) {
      const chip: LineageParamChip = {
        name: paramName,
        label: paramSpec.label ?? humanizeName(paramName),
        value: filterValueLabel(paramSpec, values[paramName]),
        paramType: paramSpec.type,
        category: paramCategory(paramSpec.type),
        nodeId: `param:${paramName}`,
      };
      if (appliedSet.has(paramName)) appliedParams.push(chip);
      else notAppliedParams.push(chip);
    }
  }

  let sql: LineageInspectorModel["sql"];
  if (
    options.showSql &&
    (node.kind === "view" || node.kind === "query") &&
    spec.queries[node.name]
  ) {
    const querySpec = spec.queries[node.name]!;
    if (options.sqlMode === "template") {
      sql = { mode: "template", code: querySpec.sql_template };
    } else {
      try {
        sql = {
          mode: "rendered",
          code: renderQueryTemplate(querySpec, spec.params, values),
        };
      } catch (error) {
        sql = {
          mode: "rendered",
          code: querySpec.sql_template,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }
  }

  return {
    node,
    kindLabel,
    paramCategory: category,
    currentValue,
    appliedParams,
    notAppliedParams,
    sql,
  };
}

export function buildBezierPath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): string {
  const dx = Math.max(24, Math.abs(x2 - x1) * 0.45);
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}
