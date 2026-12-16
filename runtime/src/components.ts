import { renderChart } from "./charts/vegaAdapter";
import type { ChartHandle } from "./charts/vegaAdapter";
import { downloadComponentCsv, downloadComponentXlsx } from "./csvDownload";
import { supportsFilterContext } from "./filterContext";
import { ChartFilterTooltip } from "./filterTooltip";
import { renderLineage } from "./lineageView";
import type { LineageHandle } from "./lineageView";
import {
  clampNumberParam,
  effectiveSliderStep,
  numberInputAdornment,
  toCanonicalNumber,
  toDisplayNumber,
} from "./numberParam";
import { ParamDescriptionTooltip } from "./paramDescriptionTooltip";
import type { RuntimeMetrics, RuntimeMetricsSnapshot } from "./runtimeMetrics";
import { trackSidebarViewportHeight } from "./sidebarViewport";
import { presetIsActive } from "./urlState";
import {
  formatSignedPercent,
  formatSignedValue,
  formatValue,
  type ValueFormat,
  type ValueFormatOptions,
  type ValueNotation,
} from "./valueFormatting";
import type {
  ComponentSpec,
  LayoutItem,
  Manifest,
  ParamOptions,
  ParamSpec,
  ParamValues,
  QueryResults,
  QueryRow,
  ReportSpec,
} from "./types";

type ParamChangeHandler = (name: string, value: unknown, sourceComponentId?: string) => void;
type ParamResetHandler = (names: readonly string[]) => void;
type PresetApplyHandler = (presetName: string) => void;
const AUTO_DROPDOWN_THRESHOLD = 8;
const NUMBER_DEBOUNCE_MS = 120;
let radioGroupSequence = 0;

function text(tag: string, value: string, className?: string): HTMLElement {
  const element = document.createElement(tag);
  element.textContent = value;
  if (className) element.className = className;
  return element;
}

function emptyValue(value: unknown): boolean {
  return value == null || (typeof value === "string" && value.trim() === "");
}

function valueFormatOptions(component: ComponentSpec): ValueFormatOptions {
  return {
    format: component.props.format as ValueFormat | undefined,
    currency:
      component.props.currency == null ? undefined : String(component.props.currency),
    notation: (component.props.notation ??
      (component.type === "BigValue" ? "compact" : undefined)) as ValueNotation | undefined,
  };
}

type DisplayTimestamp = { text: string; dateTime?: string; title?: string };

function formatDateOnlyTimestamp(value: string): DisplayTimestamp {
  const dateOnly = value.slice(0, 10);
  const [year, month, day] = dateOnly.split("-").map(Number);
  if (!year || !month || !day) return { text: dateOnly || value, dateTime: value, title: value };
  const date = new Date(Date.UTC(year, month - 1, day));
  return {
    text: new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "short",
      day: "2-digit",
      timeZone: "UTC",
    }).format(date),
    dateTime: value,
    title: value,
  };
}

function formatManifestTimestamp(
  value: string | null | undefined,
  timeZone: string,
  granularity?: "date" | "datetime" | null,
): DisplayTimestamp {
  if (!value) return { text: "Not configured" };
  if (granularity === "date") return formatDateOnlyTimestamp(value);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return { text: value };
  const options: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
    timeZoneName: "short",
  };
  try {
    return {
      text: new Intl.DateTimeFormat(undefined, options).format(date),
      dateTime: value,
      title: value,
    };
  } catch {
    return {
      text: new Intl.DateTimeFormat(undefined, { ...options, timeZone: undefined }).format(date),
      dateTime: value,
      title: value,
    };
  }
}

function dataStatusItem(label: string, value: DisplayTimestamp | string): HTMLElement {
  const item = document.createElement("span");
  item.className = "motor-data-status-item";
  item.append(text("span", label, "motor-data-status-label"));
  const display = typeof value === "string" ? { text: value } : value;
  const valueElement = display.dateTime
    ? document.createElement("time")
    : document.createElement("span");
  valueElement.className = "motor-data-status-value";
  valueElement.textContent = display.text;
  if (display.dateTime) valueElement.setAttribute("datetime", display.dateTime);
  if (display.title) valueElement.title = display.title;
  item.append(valueElement);
  return item;
}

function formatCount(value: number): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value);
}

function renderDataStatus(element: HTMLElement, manifest: Manifest): void {
  const hasWarnings = manifest.checks.status === "warning";
  const timeZone = manifest.report.timezone || "UTC";
  element.className = "motor-data-status";
  const summary = document.createElement("div");
  summary.className = "motor-data-status-summary";
  summary.append(
    text(
      "span",
      hasWarnings ? "Checks: warnings" : "Checks: passed",
      hasWarnings ? "motor-data-status-state warning" : "motor-data-status-state",
    ),
    dataStatusItem("Built", formatManifestTimestamp(manifest.build.built_at, timeZone)),
    dataStatusItem("Timezone", timeZone),
  );
  element.append(summary);

  const sources = document.createElement("div");
  sources.className = "motor-data-status-sources";
  for (const source of manifest.sources) {
    const row = document.createElement("div");
    row.className = `motor-data-source${
      source.freshness_status === "warning" ? " warning" : ""
    }`;
    row.append(
      text("span", source.name, "motor-data-source-name"),
      dataStatusItem(
        "Through",
        formatManifestTimestamp(
          source.data_max_at,
          timeZone,
          source.data_time_granularity,
        ),
      ),
      dataStatusItem(
        "Processed",
        formatManifestTimestamp(
          source.processed_at,
          timeZone,
          source.processed_time_granularity,
        ),
      ),
      dataStatusItem("Rows", formatCount(source.rows)),
    );
    sources.append(row);
  }
  element.append(sources);
}

function renderVersionBadge(element: HTMLElement, manifest: Manifest): void {
  element.className = "motor-version";
  element.textContent = `${manifest.build.tool_name} v${manifest.build.tool_version} · ${manifest.artifact.id}`;
}

function formatDuration(value: number | undefined): string {
  if (value == null) return "—";
  if (value < 1000) return `${Math.round(value)} ms`;
  return `${(value / 1000).toFixed(value < 10_000 ? 2 : 1)} s`;
}

function renderLoadingMetrics(
  element: HTMLElement,
  snapshot: RuntimeMetricsSnapshot | undefined,
): void {
  element.className = "motor-loading-metrics";
  if (!snapshot) {
    element.append(text("span", "Loading metrics are not available."));
    return;
  }
  const summary = document.createElement("div");
  summary.className = "motor-loading-metrics-summary";
  const status = snapshot.finished_at ? "Loaded" : "Loading";
  summary.append(
    text("span", status, `motor-loading-metrics-state ${snapshot.finished_at ? "done" : "running"}`),
    text("span", `Total: ${formatDuration(snapshot.total_ms)}`, "motor-loading-metrics-total"),
  );
  if (snapshot.current) {
    summary.append(text("span", `Current: ${snapshot.current}`, "motor-loading-metrics-current"));
  }
  element.append(summary);

  if (snapshot.items.length === 0) return;
  const table = document.createElement("table");
  table.className = "motor-loading-metrics-table";
  const head = document.createElement("thead");
  const headRow = document.createElement("tr");
  headRow.append(text("th", "Step"), text("th", "Duration"), text("th", "Detail"));
  head.append(headRow);
  table.append(head);
  const body = document.createElement("tbody");
  for (const item of snapshot.items) {
    const row = document.createElement("tr");
    row.className = `is-${item.status}`;
    row.append(
      text("td", item.label, "motor-loading-metrics-label"),
      text(
        "td",
        item.status === "running" ? "running…" : formatDuration(item.duration_ms),
        "motor-loading-metrics-duration",
      ),
      text("td", item.detail ?? "", "motor-loading-metrics-detail"),
    );
    body.append(row);
  }
  table.append(body);
  element.append(table);
}

function renderText(element: HTMLElement, component: ComponentSpec): void {
  element.className = "motor-card motor-text";
  element.append(text("p", String(component.props.text), "motor-text-body"));
}

function renderLink(element: HTMLElement, component: ComponentSpec): void {
  element.className = "motor-card motor-link";
  element.setAttribute("href", String(component.props.href));
  const copy = document.createElement("div");
  copy.append(text("h2", String(component.props.title)));
  if (component.props.description) {
    copy.append(text("p", String(component.props.description), "motor-text-body"));
  }
  const icon = document.createElement("span");
  icon.innerHTML =
    '<svg class="motor-navigation-icon" viewBox="0 0 16 16" aria-hidden="true">' +
    '<path d="m6 4 4 4-4 4" /></svg>';
  element.append(copy, icon);
}

const downloadMenuOutsideClickDocuments = new WeakSet<Document>();

function closeDownloadMenus(document: Document, except?: HTMLElement): void {
  for (const control of document.querySelectorAll<HTMLElement>(
    ".motor-download-control.is-open",
  )) {
    if (control === except) continue;
    control.classList.remove("is-open");
    const button = control.querySelector<HTMLButtonElement>(".motor-download-data");
    const menu = control.querySelector<HTMLElement>(".motor-download-menu");
    button?.setAttribute("aria-expanded", "false");
    if (menu) menu.hidden = true;
  }
}

function ensureDownloadMenuOutsideClickHandler(document: Document): void {
  if (downloadMenuOutsideClickDocuments.has(document)) return;
  downloadMenuOutsideClickDocuments.add(document);
  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Node)) return;
    for (const control of document.querySelectorAll<HTMLElement>(
      ".motor-download-control.is-open",
    )) {
      if (!control.contains(event.target)) closeDownloadMenus(document);
    }
  });
}

function downloadControl(
  reportSlug: string,
  component: ComponentSpec,
  rows: QueryRow[],
  pending: boolean,
): HTMLElement {
  const control = document.createElement("div");
  control.className = "motor-download-control";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "motor-download-data";
  button.disabled = pending || rows.length === 0;
  button.title = pending
    ? "Updating data…"
    : button.disabled
      ? "No rows to download"
      : "Download data";
  button.setAttribute("aria-label", `Download ${component.id} data`);
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  button.innerHTML =
    '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">' +
    '<path d="M10 2.75v9.5m0 0 3.5-3.5m-3.5 3.5-3.5-3.5M4 15.25h12" />' +
    "</svg>";

  const menu = document.createElement("div");
  menu.className = "motor-download-menu";
  menu.setAttribute("role", "menu");
  menu.hidden = true;
  const csv = document.createElement("button");
  csv.type = "button";
  csv.setAttribute("role", "menuitem");
  csv.textContent = "CSV";
  const xlsx = document.createElement("button");
  xlsx.type = "button";
  xlsx.setAttribute("role", "menuitem");
  xlsx.textContent = "Excel (.xlsx)";
  menu.append(csv, xlsx);

  const setOpen = (open: boolean): void => {
    if (open) closeDownloadMenus(control.ownerDocument, control);
    control.classList.toggle("is-open", open);
    button.setAttribute("aria-expanded", String(open));
    menu.hidden = !open;
  };

  button.addEventListener("click", () => {
    if (button.disabled) return;
    setOpen(!control.classList.contains("is-open"));
  });
  button.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" || button.disabled) return;
    event.preventDefault();
    setOpen(true);
    csv.focus();
  });
  csv.addEventListener("click", () => {
    setOpen(false);
    downloadComponentCsv(reportSlug, component, rows);
  });
  xlsx.addEventListener("click", () => {
    setOpen(false);
    downloadComponentXlsx(reportSlug, component, rows);
  });
  control.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !control.classList.contains("is-open")) return;
    event.preventDefault();
    setOpen(false);
    button.focus();
  });
  control.append(button, menu);
  ensureDownloadMenuOutsideClickHandler(control.ownerDocument);
  return control;
}

function attachDownloadControl(
  element: HTMLElement,
  reportSlug: string,
  component: ComponentSpec,
  rows: QueryRow[],
  pending: boolean,
): void {
  if (component.props.download === false) return;
  element.classList.add("motor-has-download");
  componentHeader(element).append(downloadControl(reportSlug, component, rows, pending));
}

function componentHeader(element: HTMLElement): HTMLElement {
  const existing = element.querySelector<HTMLElement>(".motor-component-actions");
  if (existing) return existing;
  const header = document.createElement("div");
  header.className = "motor-component-header";
  const heading = Array.from(element.children).find((child) => child.tagName === "H2");
  if (heading) header.append(heading);
  else header.classList.add("actions-only");
  const actions = document.createElement("div");
  actions.className = "motor-component-actions";
  header.append(actions);
  element.prepend(header);
  return actions;
}

function renderTable(element: HTMLElement, rows: QueryRow[], component: ComponentSpec): void {
  if (rows.length === 0) {
    element.append(text("p", "No rows", "motor-empty"));
    return;
  }
  const configured = String(component.props.columns ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const columns = configured.length > 0 ? configured : Object.keys(rows[0] ?? {});
  const table = document.createElement("table");
  const head = document.createElement("thead");
  const headerRow = document.createElement("tr");
  for (const column of columns) headerRow.append(text("th", column));
  head.append(headerRow);
  const body = document.createElement("tbody");
  for (const row of rows) {
    const tableRow = document.createElement("tr");
    for (const column of columns) {
      tableRow.append(text("td", formatValue(row[column], valueFormatOptions(component))));
    }
    body.append(tableRow);
  }
  table.append(head, body);
  element.append(table);
}

function renderBigValue(element: HTMLElement, rows: QueryRow[], component: ComponentSpec): void {
  const row = rows[0];
  const value = row?.[String(component.props.value)];
  const formatOptions = valueFormatOptions(component);
  element.append(
    text("div", emptyValue(value) ? "—" : formatValue(value, formatOptions), "motor-big-value"),
  );

  const compareColumn = component.props.compare_value;
  if (compareColumn == null || emptyValue(value)) return;
  const comparison = row?.[String(compareColumn)];
  if (emptyValue(comparison)) return;

  const currentNumber = Number(value);
  const comparisonNumber = Number(comparison);
  if (!Number.isFinite(currentNumber) || !Number.isFinite(comparisonNumber)) return;

  const absoluteDelta = currentNumber - comparisonNumber;
  const direction = String(component.props.direction ?? "neutral");
  const improves =
    direction === "higher_is_better"
      ? absoluteDelta > 0
      : direction === "lower_is_better"
        ? absoluteDelta < 0
        : false;
  const worsens =
    direction === "higher_is_better"
      ? absoluteDelta < 0
      : direction === "lower_is_better"
        ? absoluteDelta > 0
        : false;
  const comparisonElement = document.createElement("div");
  comparisonElement.className = `motor-big-value-comparison${
    improves ? " good" : worsens ? " bad" : ""
  }`;
  const delta = String(component.props.delta ?? "both");
  if (delta === "absolute" || delta === "both") {
    comparisonElement.append(
      text("span", formatSignedValue(absoluteDelta, formatOptions), "motor-big-value-delta"),
    );
  }
  if (delta === "both") {
    comparisonElement.append(text("span", "·", "motor-big-value-delta-separator"));
  }
  if (delta === "percent" || delta === "both") {
    const percent =
      comparisonNumber === 0
        ? "—"
        : formatSignedPercent(absoluteDelta / Math.abs(comparisonNumber));
    comparisonElement.append(text("span", percent, "motor-big-value-delta"));
  }
  element.append(comparisonElement);
  if (component.props.delta_label) {
    element.append(
      text("p", String(component.props.delta_label), "motor-big-value-delta-label"),
    );
  }
}

function paramLabel(name: string): string {
  return name.replaceAll("_", " ").replace(/^./, (value) => value.toUpperCase());
}

function valueKey(value: unknown): string {
  return JSON.stringify(value);
}

function filterOptionLabel(param: ParamSpec, value: unknown): string {
  return value === null ? (param.options?.null_label ?? "(Null)") : String(value);
}

function filterField(
  name: string,
  param: ParamSpec,
  descriptionTooltip?: ParamDescriptionTooltip,
): { field: HTMLElement; controls: HTMLElement } {
  const field = document.createElement("fieldset");
  field.className = "motor-filter";
  field.dataset.paramName = name;
  const legend = document.createElement("legend");
  const labelText = param.label ?? paramLabel(name);
  if (param.description && descriptionTooltip) {
    const row = document.createElement("span");
    row.className = "motor-filter-legend-row";
    row.append(text("span", labelText));
    descriptionTooltip.attach(row, labelText, param.description);
    legend.append(row);
  } else {
    legend.textContent = labelText;
  }
  const controls = document.createElement("div");
  controls.className = "motor-filter-controls";
  field.append(legend, controls);
  return { field, controls };
}

function checkbox(labelText: string): { label: HTMLLabelElement; input: HTMLInputElement } {
  const label = document.createElement("label");
  label.className = "motor-filter-option";
  const input = document.createElement("input");
  input.type = "checkbox";
  label.append(input, document.createTextNode(labelText));
  return { label, input };
}

function radio(
  labelText: string,
  groupName: string,
): { label: HTMLLabelElement; input: HTMLInputElement } {
  const label = document.createElement("label");
  label.className = "motor-filter-option";
  const input = document.createElement("input");
  input.type = "radio";
  input.name = groupName;
  label.append(input, document.createTextNode(labelText));
  return { label, input };
}

const dropdownOutsideClickDocuments = new WeakSet<Document>();

function closeFilterDropdowns(document: Document, exceptTarget?: Node): void {
  for (const dropdown of document.querySelectorAll<HTMLDetailsElement>(
    ".motor-multiselect-dropdown[open]",
  )) {
    if (exceptTarget && dropdown.contains(exceptTarget)) continue;
    dropdown.open = false;
    dropdown.classList.remove("drop-up");
  }
}

function closeOtherFilterDropdowns(active: HTMLDetailsElement): void {
  closeFilterDropdowns(active.ownerDocument, active);
}

function ensureFilterDropdownOutsideClickHandler(document: Document): void {
  if (dropdownOutsideClickDocuments.has(document)) return;
  dropdownOutsideClickDocuments.add(document);
  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Node)) return;
    closeFilterDropdowns(document, event.target);
  });
}

function filterDropdown(
  name: string,
  controls: HTMLElement,
): { details: HTMLDetailsElement; summary: HTMLElement; optionList: HTMLElement } {
  controls.classList.add("motor-multiselect-dropdown-controls");
  const details = document.createElement("details");
  details.className = "motor-multiselect-dropdown";
  const summary = document.createElement("summary");
  const panel = document.createElement("div");
  panel.className = "motor-multiselect-panel";
  const search = document.createElement("input");
  search.type = "search";
  search.className = "motor-multiselect-search";
  search.placeholder = "Search…";
  search.setAttribute("aria-label", `Search ${paramLabel(name)}`);
  const optionList = document.createElement("div");
  optionList.className = "motor-multiselect-options";
  panel.append(search, optionList);
  details.append(summary, panel);
  controls.append(details);
  ensureFilterDropdownOutsideClickHandler(details.ownerDocument);
  search.addEventListener("input", () => {
    const needle = search.value.trim().toLocaleLowerCase();
    for (const label of optionList.querySelectorAll<HTMLLabelElement>(
      ".motor-filter-option[data-filter-value]",
    )) {
      label.hidden = !String(label.dataset.filterValue).toLocaleLowerCase().includes(needle);
    }
  });
  details.addEventListener("toggle", () => {
    details.classList.remove("drop-up");
    if (!details.open) return;
    closeOtherFilterDropdowns(details);
    requestAnimationFrame(() => {
      if (!details.open || !details.isConnected) return;
      const summaryRect = summary.getBoundingClientRect();
      const panelHeight = panel.getBoundingClientRect().height;
      const clippingContainer = details.closest<HTMLElement>(".motor-sidebar-container");
      const clippingRect = clippingContainer?.getBoundingClientRect();
      const upperBoundary = Math.max(0, clippingRect?.top ?? 0);
      const lowerBoundary = Math.min(
        window.innerHeight,
        clippingRect?.bottom ?? window.innerHeight,
      );
      const spaceAbove = Math.max(0, summaryRect.top - upperBoundary - 8);
      const spaceBelow = Math.max(0, lowerBoundary - summaryRect.bottom - 8);
      if (panelHeight > spaceBelow && spaceAbove > spaceBelow) {
        details.classList.add("drop-up");
      }
    });
  });
  return { details, summary, optionList };
}

function renderMultiselect(
  name: string,
  param: ParamSpec,
  options: unknown[],
  value: unknown,
  onChange: ParamChangeHandler,
  descriptionTooltip?: ParamDescriptionTooltip,
): HTMLElement {
  const { field, controls } = filterField(name, param, descriptionTooltip);
  const useDropdown =
    param.control === "dropdown" ||
    (param.control !== "checkboxes" && options.length > AUTO_DROPDOWN_THRESHOLD);
  let optionList = controls;
  let summary: HTMLElement | undefined;
  if (useDropdown) {
    const dropdown = filterDropdown(name, controls);
    summary = dropdown.summary;
    optionList = dropdown.optionList;
  }
  const all = checkbox("All");
  optionList.append(all.label);
  const selected = new Set(Array.isArray(value) ? value.map(valueKey) : []);
  const allSelected = value === "all";
  const optionInputs = options.map((option) => {
    const label = filterOptionLabel(param, option);
    const control = checkbox(label);
    control.label.dataset.filterValue = label;
    control.input.checked = allSelected || selected.has(valueKey(option));
    optionList.append(control.label);
    return { input: control.input, label: control.label, value: option, displayLabel: label };
  });
  const selectedOptions = (): typeof optionInputs =>
    optionInputs.filter((option) => option.input.checked);
  const setOptionInputs = (checked: boolean): void => {
    for (const option of optionInputs) option.input.checked = checked;
  };
  const everyOptionChecked = (): boolean =>
    optionInputs.length > 0 && optionInputs.every((option) => option.input.checked);
  all.input.checked = allSelected || everyOptionChecked();

  const updateSummary = (): void => {
    if (!summary) return;
    if (all.input.checked) {
      summary.textContent = "All";
      return;
    }
    const active = selectedOptions();
    summary.textContent =
      active.length === 0
        ? "None"
        : active.length === 1
          ? (active[0]?.displayLabel ?? "None")
          : `${active.length} selected`;
  };
  updateSummary();

  const commitOptionSelection = (): void => {
    if (everyOptionChecked()) {
      all.input.checked = true;
      onChange(name, "all");
    } else {
      all.input.checked = false;
      onChange(
        name,
        selectedOptions().map((option) => option.value),
      );
    }
    updateSummary();
  };

  all.input.addEventListener("change", () => {
    if (all.input.checked) {
      setOptionInputs(true);
      onChange(name, "all");
    } else {
      setOptionInputs(false);
      onChange(name, []);
    }
    updateSummary();
  });
  for (const option of optionInputs) {
    option.input.addEventListener("change", () => {
      commitOptionSelection();
    });
  }
  return field;
}

function renderSelect(
  name: string,
  param: ParamSpec,
  options: unknown[],
  value: unknown,
  onChange: ParamChangeHandler,
  descriptionTooltip?: ParamDescriptionTooltip,
): HTMLElement {
  const { field, controls } = filterField(name, param, descriptionTooltip);
  const selectEntries: Array<{ value: unknown; displayLabel: string }> = Array.isArray(param.choices)
    ? param.choices.map((choice) => ({ value: choice.value, displayLabel: choice.label }))
    : options.map((option) => ({ value: option, displayLabel: filterOptionLabel(param, option) }));
  const useDropdown =
    param.control == null ||
    param.control === "dropdown" ||
    (param.control === "auto" && selectEntries.length > AUTO_DROPDOWN_THRESHOLD);
  let optionList = controls;
  let details: HTMLDetailsElement | undefined;
  let summary: HTMLElement | undefined;
  if (useDropdown) {
    const dropdown = filterDropdown(name, controls);
    details = dropdown.details;
    summary = dropdown.summary;
    optionList = dropdown.optionList;
  } else {
    controls.classList.add("motor-radio-controls");
  }
  const groupName = `motor-select-${name}-${radioGroupSequence++}`;
  const all = param.allow_all === false ? undefined : radio("All", groupName);
  if (all) {
    all.input.checked = value === "all";
    optionList.append(all.label);
  }
  const optionInputs = selectEntries.map((entry) => {
    const control = radio(entry.displayLabel, groupName);
    control.label.dataset.filterValue = entry.displayLabel;
    control.input.checked = value !== "all" && valueKey(entry.value) === valueKey(value);
    optionList.append(control.label);
    return { input: control.input, value: entry.value, displayLabel: entry.displayLabel };
  });
  const selected = optionInputs.find((option) => option.input.checked);
  if (summary) {
    summary.textContent = all?.input.checked
      ? "All"
      : selected
        ? selected.displayLabel
        : "None";
  }
  if (all) {
    all.input.addEventListener("change", () => {
      if (!all.input.checked) return;
      if (summary) summary.textContent = "All";
      if (details) details.open = false;
      onChange(name, "all");
    });
  }
  for (const option of optionInputs) {
    option.input.addEventListener("change", () => {
      if (!option.input.checked) return;
      if (summary) summary.textContent = option.displayLabel;
      if (details) details.open = false;
      onChange(name, option.value);
    });
  }
  return field;
}

function renderDateRange(
  name: string,
  param: ParamSpec,
  value: unknown,
  onChange: ParamChangeHandler,
  descriptionTooltip?: ParamDescriptionTooltip,
): HTMLElement {
  const { field, controls } = filterField(name, param, descriptionTooltip);
  controls.classList.add("motor-date-range");
  const range = value && typeof value === "object" ? (value as { start?: unknown; end?: unknown }) : {};
  const start = document.createElement("input");
  start.type = "date";
  start.value = range.start == null ? "" : String(range.start);
  start.setAttribute("aria-label", `${paramLabel(name)} start`);
  const end = document.createElement("input");
  end.type = "date";
  end.value = range.end == null ? "" : String(range.end);
  end.setAttribute("aria-label", `${paramLabel(name)} end`);
  const emit = (): void => {
    if (start.value && end.value) onChange(name, { start: start.value, end: end.value });
  };
  start.addEventListener("change", emit);
  end.addEventListener("change", emit);
  controls.append(start, text("span", "to", "motor-date-separator"), end);
  return field;
}

function renderDimension(
  name: string,
  param: ParamSpec,
  value: unknown,
  onChange: ParamChangeHandler,
  descriptionTooltip?: ParamDescriptionTooltip,
): HTMLElement {
  const { field, controls } = filterField(name, param, descriptionTooltip);
  const { details, summary, optionList } = filterDropdown(name, controls);
  const groupName = `motor-dimension-${name}-${radioGroupSequence++}`;
  let none: ReturnType<typeof radio> | undefined;
  if (param.allow_none) {
    none = radio("Nothing", groupName);
    none.input.checked = value === "none";
    optionList.append(none.label);
  }
  const dimensionChoices = param.choices && !Array.isArray(param.choices) ? param.choices : {};
  const choices = Object.entries(dimensionChoices).map(([choiceName, choice]) => {
    const labelText = choice.label ?? choice.field;
    const control = radio(labelText, groupName);
    control.label.dataset.filterValue = `${labelText} ${choiceName} ${choice.field}`;
    control.input.checked = value === choiceName;
    optionList.append(control.label);
    return { input: control.input, label: labelText, value: choiceName };
  });
  const selected = choices.find((choice) => choice.input.checked);
  summary.textContent = none?.input.checked
    ? "Nothing"
    : selected
      ? selected.label
      : "None";
  if (none) {
    none.input.addEventListener("change", () => {
      if (!none?.input.checked) return;
      summary.textContent = "Nothing";
      details.open = false;
      onChange(name, "none");
    });
  }
  for (const choice of choices) {
    choice.input.addEventListener("change", () => {
      if (!choice.input.checked) return;
      summary.textContent = choice.label;
      details.open = false;
      onChange(name, choice.value);
    });
  }
  return field;
}

function renderNumber(
  name: string,
  param: ParamSpec,
  value: unknown,
  onChange: ParamChangeHandler,
  descriptionTooltip?: ParamDescriptionTooltip,
): HTMLElement {
  const { field, controls } = filterField(name, param, descriptionTooltip);
  const isSlider = param.control !== "input";
  controls.classList.add("motor-number-controls");
  if (!isSlider) controls.classList.add("is-input-only");

  const current =
    typeof value === "number" && Number.isFinite(value)
      ? value
      : typeof param.default === "number" && Number.isFinite(param.default)
        ? param.default
        : 0;
  const labelText = param.label ?? paramLabel(name);

  let slider: HTMLInputElement | undefined;
  if (isSlider && typeof param.min === "number" && typeof param.max === "number") {
    slider = document.createElement("input");
    slider.type = "range";
    slider.className = "motor-number-slider";
    slider.min = String(toDisplayNumber(param, param.min));
    slider.max = String(toDisplayNumber(param, param.max));
    slider.step = String(toDisplayNumber(param, effectiveSliderStep(param)));
    slider.value = String(toDisplayNumber(param, current));
    slider.setAttribute("aria-label", `${labelText} slider`);
    controls.append(slider);
  }

  const inputWrap = document.createElement("div");
  inputWrap.className = "motor-number-input-wrap";
  const numberInput = document.createElement("input");
  numberInput.type = "number";
  numberInput.className = "motor-number-input";
  if (typeof param.min === "number") numberInput.min = String(toDisplayNumber(param, param.min));
  if (typeof param.max === "number") numberInput.max = String(toDisplayNumber(param, param.max));
  numberInput.step =
    typeof param.step === "number" ? String(toDisplayNumber(param, param.step)) : "any";
  numberInput.value = String(toDisplayNumber(param, current));
  numberInput.setAttribute("aria-label", labelText);
  inputWrap.append(numberInput);
  const adornment = numberInputAdornment(param);
  if (adornment) {
    inputWrap.append(text("span", adornment, "motor-number-adornment"));
  }
  controls.append(inputWrap);

  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastEmitted = current;
  const clearTimer = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  const emitNow = (canonical: number): void => {
    clearTimer();
    if (!field.isConnected) return;
    if (canonical === lastEmitted) return;
    lastEmitted = canonical;
    onChange(name, canonical);
  };
  const scheduleEmit = (canonical: number): void => {
    clearTimer();
    timer = setTimeout(() => {
      timer = undefined;
      emitNow(canonical);
    }, NUMBER_DEBOUNCE_MS);
  };

  if (slider) {
    const readSlider = (): number =>
      clampNumberParam(param, toCanonicalNumber(param, Number(slider.value)));
    slider.addEventListener("input", () => {
      const canonical = readSlider();
      numberInput.value = String(toDisplayNumber(param, canonical));
      scheduleEmit(canonical);
    });
    slider.addEventListener("change", () => {
      const canonical = readSlider();
      numberInput.value = String(toDisplayNumber(param, canonical));
      emitNow(canonical);
    });
  }

  const commitInput = (): void => {
    const raw = numberInput.value.trim();
    const parsed = raw === "" ? Number.NaN : Number(raw);
    if (!Number.isFinite(parsed)) {
      clearTimer();
      const restored = String(toDisplayNumber(param, lastEmitted));
      numberInput.value = restored;
      if (slider) slider.value = restored;
      return;
    }
    const clamped = clampNumberParam(param, toCanonicalNumber(param, parsed));
    const display = String(toDisplayNumber(param, clamped));
    numberInput.value = display;
    if (slider) slider.value = display;
    emitNow(clamped);
  };

  numberInput.addEventListener("input", () => {
    const raw = numberInput.value.trim();
    if (raw === "") return;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;
    const canonical = toCanonicalNumber(param, parsed);
    if (typeof param.min === "number" && canonical < param.min) return;
    if (typeof param.max === "number" && canonical > param.max) return;
    if (slider) slider.value = String(toDisplayNumber(param, canonical));
    scheduleEmit(canonical);
  });
  numberInput.addEventListener("change", commitInput);
  numberInput.addEventListener("blur", commitInput);
  numberInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") commitInput();
  });

  return field;
}

function renderBoolean(
  name: string,
  param: ParamSpec,
  value: unknown,
  onChange: ParamChangeHandler,
  descriptionTooltip?: ParamDescriptionTooltip,
): HTMLElement {
  const { field, controls } = filterField(name, param, descriptionTooltip);
  controls.classList.add("motor-boolean-controls");
  const toggle = document.createElement("label");
  toggle.className = "motor-toggle";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.className = "motor-toggle-input";
  input.setAttribute("role", "switch");
  input.checked = value === true;
  input.setAttribute("aria-label", param.label ?? paramLabel(name));
  const track = document.createElement("span");
  track.className = "motor-toggle-track";
  track.setAttribute("aria-hidden", "true");
  const thumb = document.createElement("span");
  thumb.className = "motor-toggle-thumb";
  track.append(thumb);
  const stateLabel = text("span", input.checked ? "On" : "Off", "motor-toggle-state");
  input.addEventListener("change", () => {
    stateLabel.textContent = input.checked ? "On" : "Off";
    onChange(name, input.checked);
  });
  toggle.append(input, track, stateLabel);
  controls.append(toggle);
  return field;
}

function sameParamValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function filterParamNames(component: ComponentSpec): string[] {
  return Array.isArray(component.props.params) ? component.props.params.map(String) : [];
}

function uniqueParamNames(names: readonly string[]): string[] {
  return Array.from(new Set(names));
}

function hasChangedParams(
  spec: ReportSpec,
  names: readonly string[],
  values: ParamValues,
): boolean {
  return names.some((name) => {
    const param = spec.params[name];
    return !!param && !sameParamValue(values[name], param.default);
  });
}

function resetButton(label: string, disabled: boolean, onClick: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "motor-filter-reset";
  button.textContent = label;
  button.disabled = disabled;
  button.title = "Reset filters to default values";
  button.addEventListener("click", onClick);
  return button;
}

function renderFilters(
  element: HTMLElement,
  spec: ReportSpec,
  component: ComponentSpec,
  values: ParamValues,
  options: ParamOptions,
  onChange: ParamChangeHandler,
  onReset: ParamResetHandler,
  descriptionTooltip?: ParamDescriptionTooltip,
): void {
  element.className = "motor-card motor-filters";
  const names = uniqueParamNames(filterParamNames(component));
  const localValues: ParamValues = { ...values };
  let localResetButton: HTMLButtonElement | undefined;
  const handleChange: ParamChangeHandler = (name, value, sourceComponentId) => {
    localValues[name] = value;
    if (localResetButton) {
      localResetButton.disabled = !hasChangedParams(spec, names, localValues);
    }
    onChange(name, value, sourceComponentId);
  };
  const header = document.createElement("div");
  header.className = "motor-filter-header";
  header.append(text("h2", component.props.title ? String(component.props.title) : "Filters"));
  if (component.props.placement !== "sidebar" && names.length > 0) {
    localResetButton = resetButton("Reset", !hasChangedParams(spec, names, localValues), () => {
      closeFilterDropdowns(element.ownerDocument);
      if (localResetButton) localResetButton.disabled = true;
      onReset(names);
    });
    header.append(localResetButton);
  }
  element.append(header);
  const fields = document.createElement("div");
  fields.className = "motor-filter-list";
  for (const rawName of names) {
    const name = String(rawName);
    const param = spec.params[name];
    if (!param) continue;
    if (param.type === "multiselect") {
      fields.append(
        renderMultiselect(name, param, options[name] ?? [], values[name], handleChange, descriptionTooltip),
      );
    } else if (param.type === "select") {
      fields.append(
        renderSelect(name, param, options[name] ?? [], values[name], handleChange, descriptionTooltip),
      );
    } else if (param.type === "date_range") {
      fields.append(renderDateRange(name, param, values[name], handleChange, descriptionTooltip));
    } else if (param.type === "number") {
      fields.append(renderNumber(name, param, values[name], handleChange, descriptionTooltip));
    } else if (param.type === "boolean") {
      fields.append(renderBoolean(name, param, values[name], handleChange, descriptionTooltip));
    } else {
      fields.append(renderDimension(name, param, values[name], handleChange, descriptionTooltip));
    }
  }
  element.append(fields);
}

function renderPresets(
  element: HTMLElement,
  spec: ReportSpec,
  component: ComponentSpec,
  values: ParamValues,
  onApplyPreset: PresetApplyHandler,
  descriptionTooltip?: ParamDescriptionTooltip,
): void {
  element.className = "motor-card motor-presets";
  const header = document.createElement("div");
  header.className = "motor-filter-header";
  header.append(text("h2", component.props.title ? String(component.props.title) : "Scenarios"));
  element.append(header);
  const list = document.createElement("div");
  list.className = "motor-preset-list";
  const names = Array.isArray(component.props.presets)
    ? uniqueParamNames(component.props.presets.map(String))
    : Object.keys(spec.presets ?? {});
  for (const presetName of names) {
    const preset = spec.presets?.[presetName];
    if (!preset) continue;
    const active = presetIsActive(spec, preset, values);
    const button = document.createElement("button");
    button.type = "button";
    button.className = active ? "motor-preset-button is-active" : "motor-preset-button";
    button.dataset.presetName = presetName;
    button.textContent = preset.label ?? paramLabel(presetName);
    button.setAttribute("aria-pressed", String(active));
    if (preset.description && descriptionTooltip) {
      descriptionTooltip.attachHover(button, preset.description);
    }
    button.addEventListener("click", () => {
      closeFilterDropdowns(element.ownerDocument);
      onApplyPreset(presetName);
    });
    list.append(button);
  }
  element.append(list);
}

export class ReportRenderer {
  private chartFilters: ChartFilterTooltip;
  private paramDescriptions: ParamDescriptionTooltip;
  private elements = new Map<string, HTMLElement>();
  private chartHandles = new Map<string, ChartHandle>();
  private lineageHandles = new Map<string, LineageHandle>();
  private componentTabs = new Map<string, { tabsetId: string; tabId: string }>();
  private activeTabs = new Map<string, string>();
  private latestResults: QueryResults = {};
  private latestErrors: Record<string, string> = {};
  private latestValues: ParamValues = {};
  private latestOptions: ParamOptions = {};
  private sidebarResetButton?: HTMLButtonElement;
  private sidebarResetParamNames: string[] = [];
  private stopSidebarViewportTracking?: () => void;

  constructor(
    private root: HTMLElement,
    private manifest: Manifest,
    private spec: ReportSpec,
    private onParamChange: ParamChangeHandler,
    private onParamReset: ParamResetHandler,
    private onTabChange?: (queryNames: ReadonlySet<string>) => void,
    private runtimeMetrics?: RuntimeMetrics,
    private onApplyPreset?: PresetApplyHandler,
  ) {
    this.chartFilters = new ChartFilterTooltip(root, spec);
    this.paramDescriptions = new ParamDescriptionTooltip(root);
  }

  async mount(
    results: QueryResults,
    errors: Record<string, string>,
    values: ParamValues,
    options: ParamOptions,
  ): Promise<void> {
    this.chartFilters.reset(values);
    this.paramDescriptions.reset();
    this.latestResults = results;
    this.latestErrors = errors;
    this.latestValues = values;
    this.latestOptions = options;
    this.stopSidebarViewportTracking?.();
    this.stopSidebarViewportTracking = undefined;
    for (const handle of this.lineageHandles.values()) handle.finalize();
    this.lineageHandles.clear();
    this.elements.clear();
    this.componentTabs.clear();
    this.activeTabs.clear();
    this.sidebarResetButton = undefined;
    this.sidebarResetParamNames = [];
    const header = this.root.querySelector(":scope > .motor-report-header");
    if (header) {
      for (const child of Array.from(this.root.children)) {
        if (child !== header) child.remove();
      }
    } else {
      this.root.replaceChildren(text("h1", this.manifest.report.title));
    }
    const components = new Map(this.spec.components.map((component) => [component.id, component]));
    const sidebarComponents = this.spec.components.filter(
      (component) => component.props.placement === "sidebar",
    );
    this.sidebarResetParamNames = uniqueParamNames(
      sidebarComponents
        .filter((component) => component.type === "Filters")
        .flatMap((component) => filterParamNames(component)),
    );
    let contentRoot = this.root;
    let sidebarRoot: HTMLElement | undefined;
    if (sidebarComponents.length > 0) {
      const shell = document.createElement("div");
      shell.className = "motor-report-shell";
      const sidebarContainer = document.createElement("details");
      sidebarContainer.className = "motor-sidebar-container";
      sidebarContainer.open = true;
      sidebarContainer.append(text("summary", "Report controls"));
      sidebarRoot = document.createElement("aside");
      sidebarRoot.className = "motor-sidebar";
      if (this.sidebarResetParamNames.length > 0) {
        const sidebarActions = document.createElement("div");
        sidebarActions.className = "motor-sidebar-actions";
        this.sidebarResetButton = resetButton(
          "Reset filters",
          !hasChangedParams(this.spec, this.sidebarResetParamNames, values),
          () => {
            closeFilterDropdowns(this.root.ownerDocument);
            this.onParamReset(this.sidebarResetParamNames);
          },
        );
        sidebarActions.append(this.sidebarResetButton);
        sidebarRoot.append(sidebarActions);
      }
      sidebarContainer.append(sidebarRoot);
      contentRoot = document.createElement("div");
      contentRoot.className = "motor-report-content";
      shell.append(sidebarContainer, contentRoot);
      this.root.append(shell);
      this.stopSidebarViewportTracking = trackSidebarViewportHeight(sidebarContainer);
    }
    const createComponent = (
      parent: HTMLElement,
      component: ComponentSpec,
      tabContext?: { tabsetId: string; tabId: string },
    ): void => {
      const element = document.createElement(component.type === "Link" ? "a" : "section");
      element.id = component.id;
      parent.append(element);
      this.elements.set(component.id, element);
      if (tabContext) this.componentTabs.set(component.id, tabContext);
    };
    const layout =
      this.spec.layout ??
      this.spec.components.map((component) => ({
        type: "component" as const,
        component: component.id,
      }));
    const renderLayout = (
      items: LayoutItem[],
      parent: HTMLElement,
      tabContext?: { tabsetId: string; tabId: string },
    ): void => {
      for (const item of items) {
        if (item.type === "component") {
          const component = components.get(item.component);
          if (!component) continue;
          const target = component.props.placement === "sidebar" ? sidebarRoot : parent;
          if (target) createComponent(target, component, tabContext);
          continue;
        }
        if (item.type === "row") {
          const row = document.createElement("div");
          row.className = "motor-row";
          row.dataset.count = String(item.components.length);
          row.style.setProperty("--motor-columns", String(item.components.length));
          parent.append(row);
          for (const componentId of item.components) {
            const component = components.get(componentId);
            if (component) createComponent(row, component, tabContext);
          }
          continue;
        }
        const tabsElement = document.createElement("div");
        tabsElement.className = "motor-tabs";
        const tabList = document.createElement("div");
        tabList.className = "motor-tab-list";
        tabList.setAttribute("role", "tablist");
        const panels = new Map<string, HTMLElement>();
        const buttons = new Map<string, HTMLButtonElement>();
        const initialTab = item.tabs[0];
        if (initialTab) this.activeTabs.set(item.tabset_id, initialTab.id);
        for (const tab of item.tabs) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "motor-tab-button";
          button.id = `${item.tabset_id}-${tab.id}-button`;
          button.textContent = tab.title;
          button.setAttribute("role", "tab");
          button.setAttribute("aria-controls", `${item.tabset_id}-${tab.id}-panel`);
          const selected = tab.id === initialTab?.id;
          button.setAttribute("aria-selected", String(selected));
          button.tabIndex = selected ? 0 : -1;
          tabList.append(button);
          buttons.set(tab.id, button);

          const panel = document.createElement("div");
          panel.className = "motor-tab-panel";
          panel.id = `${item.tabset_id}-${tab.id}-panel`;
          panel.setAttribute("role", "tabpanel");
          panel.setAttribute("aria-labelledby", button.id);
          panel.hidden = !selected;
          panels.set(tab.id, panel);
          renderLayout(tab.layout, panel, { tabsetId: item.tabset_id, tabId: tab.id });
          tabsElement.append(panel);

          button.addEventListener("click", () => {
            void this.activateTab(item.tabset_id, tab.id, buttons, panels);
          });
        }
        tabsElement.prepend(tabList);
        parent.append(tabsElement);
      }
    };
    renderLayout(layout, contentRoot);
    for (const component of this.spec.components) {
      if (this.isComponentVisible(component.id)) {
        await this.renderComponent(component, results, errors, values, options);
      }
    }
  }

  private updateSidebarResetButton(values: ParamValues): void {
    if (!this.sidebarResetButton) return;
    this.sidebarResetButton.disabled = !hasChangedParams(
      this.spec,
      this.sidebarResetParamNames,
      values,
    );
  }

  activeQueryNames(): Set<string> {
    return new Set(
      this.spec.components
        .filter(
          (component) =>
            component.query &&
            this.spec.queries[component.query]?.kind === "query" &&
            this.isComponentVisible(component.id),
        )
        .map((component) => String(component.query)),
    );
  }

  private isComponentVisible(componentId: string): boolean {
    const tab = this.componentTabs.get(componentId);
    return !tab || this.activeTabs.get(tab.tabsetId) === tab.tabId;
  }

  private async activateTab(
    tabsetId: string,
    tabId: string,
    buttons: ReadonlyMap<string, HTMLButtonElement>,
    panels: ReadonlyMap<string, HTMLElement>,
  ): Promise<void> {
    if (this.activeTabs.get(tabsetId) === tabId) return;
    this.activeTabs.set(tabsetId, tabId);
    for (const [candidateId, button] of buttons) {
      const selected = candidateId === tabId;
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
      const panel = panels.get(candidateId);
      if (panel) panel.hidden = !selected;
    }
    this.chartFilters.refresh();
    const queryNames = new Set<string>();
    for (const component of this.spec.components) {
      const tab = this.componentTabs.get(component.id);
      if (tab?.tabsetId !== tabsetId || tab.tabId !== tabId) continue;
      await this.renderComponent(
        component,
        this.latestResults,
        this.latestErrors,
        this.latestValues,
        this.latestOptions,
        true,
      );
      if (component.query && this.spec.queries[component.query]?.kind === "query") {
        queryNames.add(component.query);
      }
    }
    this.onTabChange?.(queryNames);
  }

  setLoading(queryNames: ReadonlySet<string>): void {
    for (const component of this.spec.components) {
      if (
        !component.query ||
        !queryNames.has(component.query) ||
        !this.isComponentVisible(component.id)
      ) {
        continue;
      }
      const element = this.elements.get(component.id);
      element?.classList.add("motor-loading", "motor-stale");
      element?.setAttribute("aria-busy", "true");
      const download = element?.querySelector<HTMLButtonElement>(".motor-download-data");
      if (download) {
        download.disabled = true;
        download.title = "Updating data…";
        closeDownloadMenus(download.ownerDocument);
      }
    }
    this.chartFilters.refresh();
  }

  async updateFilters(
    values: ParamValues,
    options: ParamOptions,
    sourceComponentId?: string,
  ): Promise<void> {
    this.latestValues = values;
    this.latestOptions = options;
    this.updateSidebarResetButton(values);
    this.updatePresetButtons(values);
    this.updateLineage(values);
    this.chartFilters.update(values);
    for (const component of this.spec.components) {
      if (
        component.type !== "Filters" ||
        component.id === sourceComponentId ||
        !this.isComponentVisible(component.id)
      ) {
        continue;
      }
      await this.renderComponent(component, {}, {}, values, options);
    }
  }

  private updateLineage(values: ParamValues): void {
    for (const handle of this.lineageHandles.values()) {
      handle.updateValues(values);
    }
  }

  private updatePresetButtons(values: ParamValues): void {
    for (const component of this.spec.components) {
      if (component.type !== "Presets") continue;
      const element = this.elements.get(component.id);
      if (!element) continue;
      for (const button of element.querySelectorAll<HTMLButtonElement>(".motor-preset-button")) {
        const presetName = button.dataset.presetName;
        const preset = presetName ? this.spec.presets?.[presetName] : undefined;
        if (!preset) continue;
        const active = presetIsActive(this.spec, preset, values);
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", String(active));
      }
    }
  }

  async updateQueries(
    results: QueryResults,
    errors: Record<string, string>,
    queryNames: ReadonlySet<string>,
    values: ParamValues,
    options: ParamOptions,
    shouldRender?: (queryName: string) => boolean,
  ): Promise<void> {
    this.latestResults = results;
    this.latestErrors = errors;
    this.latestValues = values;
    this.latestOptions = options;
    this.updateSidebarResetButton(values);
    this.updatePresetButtons(values);
    this.updateLineage(values);
    this.chartFilters.update(values);
    for (const component of this.spec.components) {
      if (
        component.query &&
        queryNames.has(component.query) &&
        this.isComponentVisible(component.id)
      ) {
        if (shouldRender && !shouldRender(component.query)) continue;
        await this.renderComponent(component, results, errors, values, options);
        if (shouldRender && !shouldRender(component.query)) {
          this.setLoading(new Set([component.query]));
        }
      }
    }
  }

  async updateRuntimeMetrics(): Promise<void> {
    for (const component of this.spec.components) {
      if (component.type === "LoadingMetrics" && this.isComponentVisible(component.id)) {
        await this.renderComponent(
          component,
          this.latestResults,
          this.latestErrors,
          this.latestValues,
          this.latestOptions,
        );
      }
    }
  }

  private dimensionLegendTitles(
    component: ComponentSpec,
    values: ParamValues,
  ): Record<string, string> {
    if (!component.query) return {};
    const resultFields =
      component.type === "LineChart"
        ? [component.props.group, component.props.color, component.props.line_style]
        : component.type === "BarChart" || component.type === "AreaChart"
          ? [component.props.color]
          : [component.props.group ?? component.props.color];
    const titles: Record<string, string> = {};
    for (const resultField of resultFields) {
      if (!resultField) continue;
      const field = String(resultField);
      const paramName = this.spec.queries[component.query]?.dimension_bindings[field];
      if (!paramName) continue;
      const param = this.spec.params[paramName];
      if (!param || param.type !== "dimension") continue;
      const value = values[paramName];
      const dimensionChoices = param.choices && !Array.isArray(param.choices) ? param.choices : undefined;
      const choiceLabel =
        value === "none"
          ? "Nothing"
          : typeof value === "string"
            ? (dimensionChoices?.[value]?.label ?? dimensionChoices?.[value]?.field)
            : undefined;
      if (!choiceLabel) continue;
      titles[field] = `${param.label ?? paramLabel(paramName)}: ${choiceLabel}`;
    }
    return titles;
  }

  private async renderComponent(
    component: ComponentSpec,
    results: QueryResults,
    errors: Record<string, string>,
    values: ParamValues,
    options: ParamOptions,
    downloadPending = false,
  ): Promise<void> {
    const element = this.elements.get(component.id);
    if (!element) return;
    this.chartFilters.beforeRender(component);
    this.chartHandles.get(component.id)?.finalize();
    this.chartHandles.delete(component.id);
    this.lineageHandles.get(component.id)?.finalize();
    this.lineageHandles.delete(component.id);
    element.replaceChildren();
    element.removeAttribute("aria-busy");
    element.removeAttribute("aria-hidden");
    if (
      component.props.title &&
      component.type !== "Filters" &&
      component.type !== "Presets" &&
      component.type !== "Link" &&
      component.type !== "Lineage"
    ) {
      element.append(text("h2", String(component.props.title)));
    }
    if (component.type === "Spacer") {
      element.className = "motor-spacer";
      element.setAttribute("aria-hidden", "true");
    } else if (component.type === "DataStatus") renderDataStatus(element, this.manifest);
    else if (component.type === "VersionBadge") renderVersionBadge(element, this.manifest);
    else if (component.type === "LoadingMetrics") {
      renderLoadingMetrics(element, this.runtimeMetrics?.snapshot());
    } else if (component.type === "Lineage") {
      this.lineageHandles.set(
        component.id,
        renderLineage(element, this.manifest, this.spec, component, values),
      );
    } else if (component.type === "Text") renderText(element, component);
    else if (component.type === "Link") renderLink(element, component);
    else if (component.type === "Filters") {
      renderFilters(
        element,
        this.spec,
        component,
        values,
        options,
        (name, value) => this.onParamChange(name, value, component.id),
        (names) => this.onParamReset(names),
        this.paramDescriptions,
      );
    } else if (component.type === "Presets") {
      renderPresets(
        element,
        this.spec,
        component,
        values,
        (presetName) => this.onApplyPreset?.(presetName),
        this.paramDescriptions,
      );
    } else if (component.query && errors[component.query]) {
      element.className = "motor-card motor-component-error";
      if (supportsFilterContext(component)) this.chartFilters.attach(componentHeader(element), component);
      element.append(
        text("strong", `Query failed: ${component.query}`),
        text("pre", errors[component.query] ?? ""),
      );
    } else {
      element.className = "motor-card motor-component";
      const rows = component.query ? results[component.query] ?? [] : [];
      if (
        component.type === "Table" ||
        component.type === "LineChart" ||
        component.type === "BarChart" ||
        component.type === "AreaChart" ||
        component.type === "ScatterChart" ||
        component.type === "Heatmap"
      ) {
        attachDownloadControl(
          element,
          this.manifest.report.slug,
          component,
          rows,
          downloadPending,
        );
      }
      if (supportsFilterContext(component)) this.chartFilters.attach(componentHeader(element), component);
      if (component.type === "Table") renderTable(element, rows, component);
      else if (component.type === "BigValue") renderBigValue(element, rows, component);
      else if (
        component.type === "LineChart" ||
        component.type === "BarChart" ||
        component.type === "AreaChart" ||
        component.type === "ScatterChart" ||
        component.type === "Heatmap"
      ) {
        const chart = document.createElement("div");
        chart.className = "motor-chart";
        element.append(chart);
        try {
          const legendTitles = this.dimensionLegendTitles(component, values);
          this.chartHandles.set(
            component.id,
            await renderChart(chart, component, rows, legendTitles),
          );
        } catch (error) {
          element.className = "motor-card motor-component-error";
          element.querySelector(".motor-download-control")?.remove();
          chart.replaceChildren(
            text("strong", "Chart render failed"),
            text("pre", error instanceof Error ? error.message : String(error)),
          );
          this.chartFilters.refresh();
        }
      }
    }
  }
}
