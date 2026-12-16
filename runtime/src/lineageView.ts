import { filterValueLabel } from "./filterContext";
import {
  buildBezierPath,
  buildInspectorModel,
  computeLineageColumns,
  computeTrace,
  edgeKey,
  filterLineageByRoot,
  filterLineageParams,
  paramCategory,
  paramCategoryLabel,
} from "./lineage";
import type {
  ComponentSpec,
  LineageGraph,
  LineageNode,
  Manifest,
  ParamValues,
  ReportSpec,
} from "./types";

const SVG_NS = "http://www.w3.org/2000/svg";

export type LineageHandle = {
  updateValues: (values: ParamValues) => void;
  redrawEdges: () => void;
  finalize: () => void;
};

function formatRowCount(value: number): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value);
}

function el(tag: string, className?: string, textContent?: string): HTMLElement {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (textContent !== undefined) element.textContent = textContent;
  return element;
}

export function renderLineage(
  element: HTMLElement,
  manifest: Manifest,
  spec: ReportSpec,
  component: ComponentSpec,
  initialValues: ParamValues,
): LineageHandle {
  const rootName =
    typeof component.props.root === "string" && component.props.root.trim()
      ? component.props.root.trim()
      : undefined;
  const showSql = component.props.show_sql !== false;
  let includeParams = component.props.include_params !== false;
  let selectedId: string | null = null;
  let sqlMode: "template" | "rendered" = "template";
  let currentValues: ParamValues = initialValues;

  const fullGraph: LineageGraph = manifest.lineage ?? { nodes: [], edges: [] };
  const baseGraph = filterLineageByRoot(fullGraph, rootName);
  const hasAnyParams = baseGraph.nodes.some((node) => node.kind === "param");

  element.className = "motor-card motor-component motor-lineage";

  const header = el("div", "motor-lineage-header");
  const titleText =
    typeof component.props.title === "string" && component.props.title.trim()
      ? component.props.title.trim()
      : "Lineage";
  header.append(el("h2", undefined, titleText));

  const toolbar = el("div", "motor-lineage-toolbar");
  let paramsCheckbox: HTMLInputElement | undefined;
  if (hasAnyParams) {
    const toggleLabel = document.createElement("label");
    toggleLabel.className = "motor-lineage-toggle";
    paramsCheckbox = document.createElement("input");
    paramsCheckbox.type = "checkbox";
    paramsCheckbox.checked = includeParams;
    paramsCheckbox.addEventListener("change", () => {
      includeParams = paramsCheckbox!.checked;
      if (!includeParams && selectedId?.startsWith("param:")) {
        selectedId = null;
      }
      renderGraph();
      renderInspector();
    });
    toggleLabel.append(paramsCheckbox, document.createTextNode("Show parameters"));
    toolbar.append(toggleLabel);
  }

  const clearButton = document.createElement("button");
  clearButton.type = "button";
  clearButton.className = "motor-lineage-clear";
  clearButton.textContent = "Clear selection";
  clearButton.disabled = true;
  clearButton.addEventListener("click", () => {
    if (!selectedId) return;
    selectedId = null;
    applyTrace();
    renderInspector();
  });
  toolbar.append(clearButton);
  header.append(toolbar);

  const legend = el("div", "motor-lineage-legend");
  const viewport = el("div", "motor-lineage-viewport");
  const inspector = el("div", "motor-lineage-inspector");
  inspector.setAttribute("aria-live", "polite");

  element.append(header, legend, viewport, inspector);

  let visibleGraph: LineageGraph = filterLineageParams(baseGraph, includeParams);
  let stageEl: HTMLElement | null = null;
  let svgEl: SVGSVGElement | null = null;
  const nodeButtons = new Map<string, HTMLButtonElement>();
  const paramValueEls = new Map<string, HTMLElement>();
  const edgePaths = new Map<string, SVGPathElement>();
  let rafId: number | null = null;
  let resizeObserver: ResizeObserver | null = null;

  const scheduleRedraw = (): void => {
    if (rafId !== null) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      rafId = null;
      redrawEdges();
    });
  };

  const redrawEdges = (): void => {
    if (!stageEl || !svgEl) return;
    const stageRect = stageEl.getBoundingClientRect();
    if (stageRect.width <= 0 || stageRect.height <= 0) return;

    const width = Math.max(stageEl.scrollWidth, Math.ceil(stageRect.width));
    const height = Math.max(stageEl.scrollHeight, Math.ceil(stageRect.height));
    svgEl.setAttribute("width", String(width));
    svgEl.setAttribute("height", String(height));
    svgEl.setAttribute("viewBox", `0 0 ${width} ${height}`);

    for (const edge of visibleGraph.edges) {
      const path = edgePaths.get(edgeKey(edge.from, edge.to));
      const fromEl = nodeButtons.get(edge.from);
      const toEl = nodeButtons.get(edge.to);
      if (!path || !fromEl || !toEl) continue;
      const fromRect = fromEl.getBoundingClientRect();
      const toRect = toEl.getBoundingClientRect();
      const x1 = fromRect.right - stageRect.left;
      const y1 = fromRect.top + fromRect.height / 2 - stageRect.top;
      const x2 = toRect.left - stageRect.left;
      const y2 = toRect.top + toRect.height / 2 - stageRect.top;
      path.setAttribute("d", buildBezierPath(x1, y1, x2, y2));
    }
  };

  const renderLegend = (): void => {
    legend.replaceChildren();
    const visibleParamNodes = visibleGraph.nodes.filter((node) => node.kind === "param");
    if (visibleParamNodes.length > 0) {
      const categories = new Set(
        visibleParamNodes
          .map((node) => node.param_type)
          .filter((value): value is NonNullable<LineageNode["param_type"]> => Boolean(value))
          .map((paramType) => paramCategory(paramType)),
      );
      for (const category of ["filter", "input", "breakdown"] as const) {
        if (!categories.has(category)) continue;
        const item = el("span", "motor-lineage-legend-item");
        item.append(
          el("span", `motor-lineage-dot is-${category}`),
          document.createTextNode(paramCategoryLabel(category)),
        );
        legend.append(item);
      }
    }
    if (selectedId) {
      const sep = el("span", "motor-lineage-legend-sep");
      if (legend.childElementCount > 0) legend.append(sep);
      const items: [string, string][] = [
        ["is-upstream", "Depends on"],
        ["is-selected", "Selected"],
        ["is-downstream", "Affects"],
      ];
      for (const [cls, label] of items) {
        const item = el("span", "motor-lineage-legend-item");
        item.append(
          el("span", `motor-lineage-trace-swatch ${cls}`),
          document.createTextNode(label),
        );
        legend.append(item);
      }
    }
    legend.hidden = legend.childElementCount === 0;
  };

  const applyTrace = (): void => {
    const trace = computeTrace(visibleGraph, selectedId);
    clearButton.disabled = trace === null;
    for (const [nodeId, button] of nodeButtons) {
      const isSelected = trace?.selectedId === nodeId;
      const isUpstream = trace?.upstreamIds.has(nodeId) ?? false;
      const isDownstream = trace?.downstreamIds.has(nodeId) ?? false;
      const isDimmed = trace !== null && !isSelected && !isUpstream && !isDownstream;
      button.classList.toggle("is-selected", isSelected);
      button.classList.toggle("is-upstream", isUpstream);
      button.classList.toggle("is-downstream", isDownstream);
      button.classList.toggle("is-dimmed", isDimmed);
      button.setAttribute("aria-pressed", String(isSelected));
    }

    const highlightedPaths: SVGPathElement[] = [];
    for (const [key, path] of edgePaths) {
      const isUpstream = trace?.upstreamEdgeKeys.has(key) ?? false;
      const isDownstream = trace?.downstreamEdgeKeys.has(key) ?? false;
      const isDimmed = trace !== null && !isUpstream && !isDownstream;
      path.classList.toggle("is-upstream", isUpstream);
      path.classList.toggle("is-downstream", isDownstream);
      path.classList.toggle("is-dimmed", isDimmed);
      if (isUpstream || isDownstream) highlightedPaths.push(path);
    }
    if (svgEl) {
      for (const path of highlightedPaths) {
        svgEl.append(path);
      }
    }
    renderLegend();
  };

  const selectNode = (nodeId: string, { ensureParamsVisible = false } = {}): void => {
    if (ensureParamsVisible && nodeId.startsWith("param:") && !includeParams) {
      includeParams = true;
      if (paramsCheckbox) paramsCheckbox.checked = true;
      selectedId = nodeId;
      renderGraph();
      renderInspector();
      nodeButtons.get(nodeId)?.focus({ preventScroll: true });
      return;
    }
    selectedId = selectedId === nodeId ? null : nodeId;
    applyTrace();
    renderInspector();
  };

  const renderInspector = (): void => {
    inspector.replaceChildren();
    if (!selectedId) {
      inspector.append(
        el(
          "p",
          "motor-lineage-hint",
          "Click any node to trace upstream dependencies, downstream impact, parameters, and SQL.",
        ),
      );
      return;
    }

    const model = buildInspectorModel(baseGraph, spec, currentValues, selectedId, {
      showSql,
      sqlMode,
    });
    if (!model) {
      inspector.append(
        el(
          "p",
          "motor-lineage-hint",
          "Click any node to trace upstream dependencies, downstream impact, parameters, and SQL.",
        ),
      );
      return;
    }

    const top = el("div", "motor-lineage-inspector-head");
    const identity = el("div", "motor-lineage-inspector-identity");
    identity.append(
      el("h3", "motor-lineage-inspector-title", model.node.label),
      el("code", "motor-lineage-inspector-name", model.node.name),
    );
    const badges = el("div", "motor-lineage-inspector-badges");
    const kindBadge = el(
      "span",
      `motor-lineage-badge is-${model.node.kind}${model.paramCategory ? ` is-param-${model.paramCategory}` : ""}`,
      model.kindLabel,
    );
    badges.append(kindBadge);
    if (model.node.tab) {
      badges.append(el("span", "motor-lineage-badge is-meta", `Tab: ${model.node.tab}`));
    }
    if (model.node.kind === "source" && model.node.rows != null) {
      const colInfo =
        model.node.columns != null ? ` · ${formatRowCount(model.node.columns)} cols` : "";
      badges.append(
        el(
          "span",
          "motor-lineage-badge is-meta",
          `${formatRowCount(model.node.rows)} rows${colInfo}`,
        ),
      );
    }
    if (model.node.file_name) {
      badges.append(el("span", "motor-lineage-badge is-meta", model.node.file_name));
    }
    top.append(identity, badges);
    inspector.append(top);

    if (model.node.description) {
      inspector.append(el("p", "motor-lineage-inspector-desc", model.node.description));
    }

    if (model.node.kind === "param" && model.currentValue !== undefined) {
      const currentRow = el("div", "motor-lineage-inspector-current");
      currentRow.append(
        el("span", "motor-lineage-inspector-label", "Current value"),
        el("span", "motor-lineage-inspector-value", model.currentValue),
      );
      inspector.append(currentRow);
    }

    if (
      (model.node.kind === "view" ||
        model.node.kind === "query" ||
        model.node.kind === "component") &&
      (model.appliedParams.length > 0 || model.notAppliedParams.length > 0)
    ) {
      const paramGroups = el("div", "motor-lineage-param-groups");
      const appendGroup = (
        label: string,
        chips: typeof model.appliedParams,
        muted: boolean,
      ): void => {
        const group = el("div", "motor-lineage-param-group");
        group.append(el("div", "motor-lineage-inspector-label", label));
        if (chips.length === 0) {
          group.append(el("span", "motor-lineage-empty-inline", "None"));
        } else {
          const list = el("div", "motor-lineage-chip-list");
          for (const chip of chips) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = `motor-lineage-chip${muted ? " is-muted" : ""}`;
            button.dataset.paramName = chip.name;
            button.append(
              el("span", `motor-lineage-dot is-${chip.category}`),
              el("span", "motor-lineage-chip-name", chip.label),
              el("span", "motor-lineage-chip-value", chip.value),
            );
            button.addEventListener("click", () => {
              selectNode(chip.nodeId, { ensureParamsVisible: true });
            });
            list.append(button);
          }
          group.append(list);
        }
        paramGroups.append(group);
      };

      appendGroup("Applied parameters", model.appliedParams, false);
      appendGroup("Not applied", model.notAppliedParams, true);
      inspector.append(paramGroups);
    }

    if (model.sql) {
      const sqlSection = el("div", "motor-lineage-sql-section");
      const sqlHeader = el("div", "motor-lineage-sql-header");
      sqlHeader.append(el("span", "motor-lineage-inspector-label", "SQL"));
      const modeSwitch = el("div", "motor-lineage-sql-switch");
      modeSwitch.setAttribute("role", "group");
      modeSwitch.setAttribute("aria-label", "SQL view mode");

      for (const [mode, label] of [
        ["template", "Template SQL"],
        ["rendered", "Rendered SQL"],
      ] as const) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = `motor-lineage-sql-tab${sqlMode === mode ? " is-active" : ""}`;
        button.textContent = label;
        button.setAttribute("aria-pressed", String(sqlMode === mode));
        button.addEventListener("click", () => {
          if (sqlMode === mode) return;
          sqlMode = mode;
          renderInspector();
        });
        modeSwitch.append(button);
      }
      sqlHeader.append(modeSwitch);
      sqlSection.append(sqlHeader);

      if (model.sql.error) {
        sqlSection.append(
          el("p", "motor-lineage-sql-error", `Cannot render SQL: ${model.sql.error}`),
        );
      }
      const pre = el("pre", "motor-lineage-sql-code");
      pre.append(el("code", undefined, model.sql.code));
      sqlSection.append(pre);
      inspector.append(sqlSection);
    }
  };

  const renderNodeButton = (node: LineageNode): HTMLButtonElement => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `motor-lineage-node is-${node.kind}`;
    button.dataset.nodeId = node.id;
    button.setAttribute("aria-pressed", "false");

    if (node.kind === "source") {
      const top = el("div", "motor-lineage-node-top");
      top.append(
        el("span", "motor-lineage-node-title", node.label),
        el("span", "motor-lineage-node-tag", "source"),
      );
      button.append(top);
      const parts: string[] = [];
      if (node.rows != null) parts.push(`${formatRowCount(node.rows)} rows`);
      if (node.source_format) parts.push(node.source_format);
      if (parts.length > 0) {
        button.append(el("div", "motor-lineage-node-meta", parts.join(" · ")));
      }
    } else if (node.kind === "param") {
      const paramSpec = spec.params[node.name];
      const pType = node.param_type ?? paramSpec?.type;
      const category = pType ? paramCategory(pType) : "filter";
      button.classList.add(`is-param-${category}`);
      const row = el("div", "motor-lineage-param-row");
      const left = el("span", "motor-lineage-param-left");
      left.append(
        el("span", `motor-lineage-dot is-${category}`),
        el("span", "motor-lineage-node-title", node.label),
      );
      const valueText = paramSpec ? filterValueLabel(paramSpec, currentValues[node.name]) : "—";
      const valueEl = el("span", "motor-lineage-param-value", valueText);
      paramValueEls.set(node.name, valueEl);
      row.append(left, valueEl);
      button.append(row);
    } else if (node.kind === "view" || node.kind === "query") {
      button.append(
        el("div", "motor-lineage-node-title", node.label),
        el("div", "motor-lineage-node-code", node.name),
      );
    } else {
      const top = el("div", "motor-lineage-node-top");
      top.append(
        el("span", "motor-lineage-node-title", node.label),
        el("span", "motor-lineage-node-tag", node.component_type ?? "component"),
      );
      button.append(top);
      if (node.tab) {
        button.append(el("div", "motor-lineage-node-meta", `Tab: ${node.tab}`));
      }
    }

    button.addEventListener("click", () => selectNode(node.id));
    return button;
  };

  const renderGraph = (): void => {
    resizeObserver?.disconnect();
    resizeObserver = null;
    viewport.replaceChildren();
    nodeButtons.clear();
    paramValueEls.clear();
    edgePaths.clear();
    stageEl = null;
    svgEl = null;

    visibleGraph = filterLineageParams(baseGraph, includeParams);
    const columns = computeLineageColumns(visibleGraph);
    if (columns.length === 0) {
      viewport.append(el("p", "motor-empty", "No lineage data available."));
      applyTrace();
      return;
    }

    const stage = el("div", "motor-lineage-stage");
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "motor-lineage-edges");
    svg.setAttribute("aria-hidden", "true");
    stage.append(svg);

    for (const edge of visibleGraph.edges) {
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("class", "motor-lineage-edge");
      path.dataset.from = edge.from;
      path.dataset.to = edge.to;
      svg.append(path);
      edgePaths.set(edgeKey(edge.from, edge.to), path);
    }

    const columnsRow = el("div", "motor-lineage-columns");
    for (const [index, column] of columns.entries()) {
      const colEl = el("div", "motor-lineage-column");
      colEl.dataset.columnKey = column.key;
      const colHead = el("div", "motor-lineage-column-head");
      colHead.append(
        el("span", "motor-lineage-column-title", `${index + 1}. ${column.title}`),
        el("span", "motor-lineage-column-badge", column.badge),
      );
      const listEl = el("div", "motor-lineage-column-nodes");
      for (const node of column.nodes) {
        const button = renderNodeButton(node);
        nodeButtons.set(node.id, button);
        listEl.append(button);
      }
      colEl.append(colHead, listEl);
      columnsRow.append(colEl);
    }

    stage.append(columnsRow);
    viewport.append(stage);
    stageEl = stage;
    svgEl = svg;

    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => scheduleRedraw());
      resizeObserver.observe(viewport);
      resizeObserver.observe(stage);
    }

    applyTrace();
    scheduleRedraw();
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || !selectedId) return;
    selectedId = null;
    applyTrace();
    renderInspector();
  };
  element.addEventListener("keydown", onKeyDown);

  renderGraph();
  renderInspector();

  return {
    updateValues(values: ParamValues): void {
      currentValues = values;
      for (const [paramName, valueEl] of paramValueEls) {
        const paramSpec = spec.params[paramName];
        if (!paramSpec) continue;
        valueEl.textContent = filterValueLabel(paramSpec, values[paramName]);
      }
      if (selectedId) {
        renderInspector();
      }
      scheduleRedraw();
    },
    redrawEdges(): void {
      scheduleRedraw();
    },
    finalize(): void {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      resizeObserver?.disconnect();
      resizeObserver = null;
      element.removeEventListener("keydown", onKeyDown);
    },
  };
}
