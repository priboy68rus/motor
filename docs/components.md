# Components reference

Components are self-closing declarations in the Markdown body:

```md
<BigValue query="summary" value="revenue" title="Revenue" />
```

Declarations may span lines. Attribute parsing is shell-like, so quote values,
especially values containing spaces. Unknown component types and attributes are
rejected.

## Common component rules

Every component accepts the optional common attribute `id` and the compile-time
attributes `template` and `unset` in addition to the attributes listed below.

| Attribute | Required | Default | Contract |
| --- | --- | --- | --- |
| `id` | no | `component_NNN` | Unique identifier. Must be an identifier such as `monthly_revenue`; used as the HTML section ID. |
| `template` | no | — | Name of a compatible [`Template`](#component-templates) declaration whose attributes supply defaults. |
| `unset` | no | — | Comma-separated inherited attributes to remove. Requires `template`. |

Automatic IDs follow component source order starting at `component_001`.
Explicit and automatic IDs must not collide.

Components with a `query` attribute must reference an existing `kind=query`
SQL block. A `kind=view` cannot be rendered. Column attributes are validated by
DuckDB/rendering at runtime, so misspelled result columns can produce empty
values or chart errors rather than build-time validation errors.

## Component templates

`Template` is a self-closing compile-time declaration for reusable component
defaults. It does not render, occupy layout space, receive a component ID, or
create a component entry in the compiled runtime specification:

```md
<Template
  name="cohort_line"
  component="LineChart"
  query="cohorts_costs"
  x="period_number"
  color="cohort_month"
  color_scheme="blues"
  color_direction="higher_is_darker"
  details="cohort_size,company_count"
/>

<LineChart
  template="cohort_line"
  title="CP1 cumulative per user"
  y="cumulative_cp1_per_user"
/>
```

### `Template` declaration

| Attribute | Type | Required | Default | Contract |
| --- | --- | --- | --- | --- |
| `name` | identifier | yes | — | Report-wide unique template name such as `cohort_line`. |
| `component` | component type | yes | — | Target type: `Spacer`, `Filters`, `Presets`, `Text`, `Link`, `DataStatus`, `VersionBadge`, `LoadingMetrics`, `Lineage`, `BigValue`, `Table`, `LineChart`, `BarChart`, `AreaChart`, `ScatterChart`, or `Heatmap`. |
| target attributes | type-specific | no | — | Any attribute supported by the target component except `id`, `template`, and `unset`. Required target attributes may be deferred to each use. |

Template names are global and declaration order does not matter, so a
component may reference a template declared later in the file. A template may
be declared at top level or inside a layout block; it never inherits tab or row
scope. Duplicate names, unknown target types, forbidden fields, and attributes
unsupported by the target component fail compilation even when the template is
unused. Full required-field, value, interaction, and query-reference validation
runs after a template is expanded into each using component.

Templates cannot inherit other templates. `id` must be declared on an actual
component when an explicit ID is needed.

### Expansion and overrides

Compilation applies attributes in this order:

1. Copy all attributes from the named template.
2. Remove inherited fields listed in `unset`.
3. Apply attributes written directly on the component.
4. Run the ordinary target-component validation.

Therefore direct attributes always win:

```md
<LineChart
  template="cohort_line"
  y="cp1_per_user"
  color_scheme="greens"
/>
```

Use `unset` when one instance must omit an optional inherited attribute:

```md
<LineChart
  template="cohort_line"
  y="cp1_per_user"
  unset="details,color_direction"
/>
```

`unset` accepts only attributes supported by the component type. Removing an
inherited required field without supplying it directly produces the normal
missing-required-attribute build error. Using an unknown template or a template
declared for another component type also fails compilation.

## Component summary

| Component | Required attributes | Optional attributes |
| --- | --- | --- |
| [`Spacer`](#spacer) | — | `id` |
| [`Filters`](#filters) | `params` | `id`, `title`, `placement` |
| [`Presets`](#presets) | — | `id`, `presets`, `title`, `placement` |
| [`Text`](#text) | `text` | `id`, `title`, `placement` |
| [`Link`](#link) | `title`, `href` | `id`, `description` |
| [`DataStatus`](#datastatus) | — | `id` |
| [`VersionBadge`](#versionbadge) | — | `id` |
| [`LoadingMetrics`](#loadingmetrics) | — | `id`, `title`, `placement` |
| [`Lineage`](#lineage) | — | `id`, `title`, `include_params`, `show_sql`, `root`, `placement` |
| [`BigValue`](#bigvalue) | `query`, `value` | `id`, `title`, `format`, `currency`, `notation`, `compare_value`, `delta`, `delta_label`, `direction` |
| [`Table`](#table) | `query` | `id`, `title`, `columns`, `download` |
| [`LineChart`](#linechart) | `query`, `x`, `y` | `id`, `title`, `format`, `currency`, `group`, `color`, `line_style`, `details`, `marker`, `color_scheme`, `color_direction`, `download` |
| [`BarChart`](#barchart) | `query`, `x`, `y` | `id`, `title`, `format`, `currency`, `group`, `color`, `details`, `stack`, `bar_width`, `download` |
| [`AreaChart`](#areachart) | `query`, `x`, `y` | `id`, `title`, `format`, `currency`, `color`, `details`, `stack`, `interpolate`, `download` |
| [`ScatterChart`](#scatterchart) | `query`, `x`, `y` | `id`, `title`, `format`, `currency`, `group`, `color`, `details`, `color_scheme`, `color_direction`, `download` |
| [`Heatmap`](#heatmap) | `query`, `x`, `y`, `value` | `id`, `title`, `details`, `format`, `color_scheme`, `color_direction`, `show_values`, `show_percent_sign`, `row_metric`, `row_metric_title`, `row_metric_format`, `row_metric_notation`, `row_metric_currency`, `download` |

## `Spacer`

Reserves an empty column inside a `Row` without rendering a card or content:

```md
<Row>
  <LineChart query="daily" x="day" y="revenue" />
  <Spacer />
</Row>
```

It accepts only the common optional `id` and must be declared inside a `Row`.
At the single-column responsive breakpoint (600 px and below), it is hidden so
it does not create an empty row. See [Layout](layout.md#row).

## `Filters`

Renders declared parameters in the listed order.

```md
<Filters
  params="order_dates,country,breakdown"
  title="Report controls"
  placement="sidebar"
/>
```

| Attribute | Type | Required | Default | Contract |
| --- | --- | --- | --- | --- |
| `params` | comma-separated names | yes | — | Every name must exist under frontmatter `params`. Whitespace around names is ignored. |
| `title` | string | no | `Filters` | Heading. A configured non-empty value replaces the default. |
| `placement` | enum | no | `content` | `content` or `sidebar`. |

An empty comma-separated list is accepted but renders no controls. Reusing a
parameter in several `Filters` components creates synchronized controls over
one shared state.

Each content `Filters` component renders a compact reset button in its header.
The button restores only the parameters listed by that component to their
declared `default` values. Sidebar `Filters` components do not render individual
reset buttons; if the sidebar contains filters, the sidebar renders one reset
button for all sidebar filter parameters.

`placement: sidebar` is valid only at the top level. See
[Layout](layout.md#sticky-sidebar). Control types, defaults, dropdown behavior,
and SQL semantics are documented in [Parameters](parameters.md).

## `Presets`

Renders scenario preset buttons declared under frontmatter `presets`.

```md
<Presets
  presets="conservative,base,optimistic"
  title="Scenarios"
  placement="sidebar"
/>
```

| Attribute | Type | Required | Default | Contract |
| --- | --- | --- | --- | --- |
| `presets` | comma-separated names | no | all declared presets in declaration order | Every name must exist under frontmatter `presets`. Omitting `presets` requires at least one declared preset in frontmatter. |
| `title` | string | no | `Scenarios` | Heading. A configured non-empty value replaces the default. |
| `placement` | enum | no | `content` | `content` or `sidebar`. |

Clicking a preset applies all of its `values` in a single state update without
changing parameters not listed in that preset. A preset button is highlighted as
active whenever every parameter in its `values` matches the current report
state. If a preset declares `description`, hovering or focusing its button shows
that text in a tooltip. `placement: sidebar` is valid only at the top level.
See [Presets](parameters.md#presets).

## `Text`

Renders plain text in a card.

```md
<Text
  title="Definition"
  text="Revenue is net of refunds."
  placement="content"
/>
```

| Attribute | Type | Required | Default | Contract |
| --- | --- | --- | --- | --- |
| `text` | non-empty string | yes | — | Visible body text. |
| `title` | string | no | — | Optional heading. |
| `placement` | enum | no | `content` | `content` or `sidebar`. |

The value is inserted using `textContent`: Markdown and HTML are not
interpreted. Whitespace is preserved by the report stylesheet. Use separate
`Text` components for multiple paragraphs or sidebar sections.

## `Link`

Renders a clickable card with a title, optional description, and a small
gray chevron on the right. It opens the destination in the same tab and works
as a content component at the top level, inside a `Row`, or inside a `Tab`.

```md
<Link
  title="Sales"
  description="Revenue, orders, and weekly trends"
  href="./sales/index.html"
/>
```

| Attribute | Type | Required | Default | Contract |
| --- | --- | --- | --- | --- |
| `title` | non-empty string | yes | — | Card heading, displayed as plain text. |
| `href` | string | yes | — | [Navigation URL](report-file.md#navigation-urls) resolved from the generated page. Invalid URLs fail validation. |
| `description` | string | no | — | Plain text below the heading. An empty value hides the description. |

## `DataStatus`

```md
<DataStatus />
```

Accepts only the common optional `id`. It shows:

- overall check result (`Checks: passed` or warnings);
- report build timestamp;
- effective report timezone;
- one compact row per data source with source name, configured data-through
  timestamp, configured processing timestamp, and row count.

It renders as a compact status line, similar to `VersionBadge`. Timestamps are
formatted in the report timezone for display; the original ISO 8601 value is
kept in the underlying `<time datetime>` attribute and browser title. Date-only
freshness values such as `2026-07-01` are displayed as dates, without timezone
conversion or timezone warnings. Freshness warnings do not prevent the report
from rendering.

## `VersionBadge`

```md
<VersionBadge />
```

Accepts only the common optional `id`. It displays the motor tool version and
artifact ID from the embedded manifest.

## `LoadingMetrics`

```md
<LoadingMetrics />
```

Renders runtime loading timings collected in the browser while the report opens.
It is useful for diagnosing slow startup and comparing data/query changes.

| Attribute | Type | Required | Default | Contract |
| --- | --- | --- | --- | --- |
| `title` | string | no | — | Optional heading. |
| `placement` | enum | no | `content` | `content` or `sidebar`. |

The component shows:

- total startup time;
- one row per measured step;
- duration for completed steps;
- detail text such as source size, result row count, option count, cache hit, or
  error message.

Measured startup steps include manifest parsing, source decompression, DuckDB
worker/WASM initialization, source import, filter option queries, initial SQL
views/queries, and initial report rendering. The same snapshot is also exposed
for debugging as `window.__motorLoadingMetrics`.

`placement: sidebar` is valid only at the top level. See
[Layout](layout.md#sticky-sidebar).

## `Lineage`

Visualizes the report's compiled dependency graph (sources and parameters → SQL
views → SQL queries → data-bound components) with interactive click-to-trace
highlighting and a live node inspector.

```md
<Lineage
  title="Report lineage"
  include_params="true"
  show_sql="true"
  root="filtered_orders"
/>
```

| Attribute | Type | Required | Default | Contract |
| --- | --- | --- | --- | --- |
| `title` | non-empty string | no | `Lineage` | Card heading. Blank whitespace is rejected. |
| `include_params` | boolean | no | `true` | Initial state of the `Show parameters` toggle. Must be `true` or `false`. |
| `show_sql` | boolean | no | `true` | Shows a `Template SQL` / `Rendered SQL` code viewer in the inspector when a `view` or `query` node is selected. Must be `true` or `false`. |
| `root` | SQL block identifier | no | — | Restricts the rendered graph to the upstream ancestors, the named SQL block itself, and all downstream views, queries, and components reachable from it. Must name a declared SQL block whose `lineage` option is `true`. |
| `placement` | enum | no | `content` | `content` or `sidebar`. |

`Lineage` does not accept `query`. `placement: sidebar` is valid only at the top
level. See [Layout](layout.md#sticky-sidebar).

Compiled graph and label rules:

- The compiler always embeds the full report lineage graph in
  `manifest.lineage` (accessible via `motor inspect report.html --json`).
- Nodes cover configured data sources, declared parameters, visible SQL blocks
  (`lineage=true`), and data-bound components (`BigValue`, `Table`, `LineChart`,
  `BarChart`, `AreaChart`, `ScatterChart`, `Heatmap`). Non-data-bound UI
  components (`Lineage`, `Filters`, `Presets`, `Text`, `Spacer`, `Link`,
  `DataStatus`, `VersionBadge`, `LoadingMetrics`) are excluded.
- Sources, parameters, and SQL blocks display their explicit `label`, falling
  back to their `name` with underscores replaced by spaces and the first
  character capitalized.
- Data-bound components display their explicit `title`, falling back to
  `<ComponentType> · <query label>`.
- SQL blocks with `lineage=false` are omitted from the visible graph while
  transitively redirecting their incoming sources, parameters, and upstream
  views to every downstream block or component that depends on them.

Runtime interaction:

- Nodes are arranged in topological columns: Sources & Params → SQL Views (split
  into sub-layers when views depend on views) → Queries → Components, connected
  by smooth SVG Bezier curves that reflow automatically on container resize and
  tab changes.
- Parameter nodes are color-coded by parameter category (`Filter` for `select`,
  `multiselect`, and `date_range`; `Input` for `number` and `boolean`;
  `Breakdown` for `dimension`) and display live formatted current values that
  update reactively when filters, inputs, or presets change.
- Clicking any node (or focusing and pressing Enter/Space) highlights the
  selected node, all upstream dependencies, and all downstream dependents while
  dimming unrelated nodes and edges. Clicking the same node again, pressing
  `Escape`, or clicking `Clear selection` clears the trace.
- The inspector below the graph displays node metadata (`label`, `name`, type,
  `description`, current value for parameters), clickable `Applied parameters`
  and `Not applied` chips for SQL blocks and components, and—when `show_sql` is
  `true`—a `Template SQL` / `Rendered SQL` toggle whose rendered output updates
  reactively with current parameter values.

## `BigValue`

Displays one value from the first query row and optionally compares it with
another column in the same row.

The header includes the same [filter-context button](#chart-filter-context) as
charts, including cards without a title. It opens on click, tap, or Enter/Space
and shows the parameters used by the metric's query.

```md
<BigValue
  query="revenue_kpi"
  value="current_revenue"
  compare_value="previous_revenue"
  title="Revenue"
  format="currency"
  currency="RUB"
  notation="compact"
  delta="both"
  delta_label="vs previous month"
  direction="higher_is_better"
/>
```

| Attribute | Type | Required | Default | Allowed values / behavior |
| --- | --- | --- | --- | --- |
| `query` | SQL block name | yes | — | Existing `kind=query`. |
| `value` | result column | yes | — | Value from the first row. |
| `title` | string | no | — | Card heading. |
| `format` | enum | no | `number` | `number`, `currency`, or `percent`. |
| `currency` | string | no | `USD` | ISO 4217 code used when `format="currency"`. Invalid codes cause browser formatting errors. |
| `notation` | enum | no | `compact` | `compact` or `standard`. |
| `compare_value` | non-empty result column | no | — | Baseline value from the same first row. Enables comparison attributes. |
| `delta` | enum | no | `both` | With `compare_value`: `absolute`, `percent`, or `both`. |
| `delta_label` | string | no | — | Caption rendered below the comparison. Requires `compare_value`. |
| `direction` | enum | no | `neutral` | With `compare_value`: `higher_is_better`, `lower_is_better`, or `neutral`. |

### Row selection and empty values

- Only `rows[0]` is used. Shape the result with aggregation or explicit
  `ORDER BY ... LIMIT 1`.
- Missing, `NULL`, or empty current values render `—`.
- If current is empty, no comparison is rendered.
- Missing, `NULL`, or empty comparison values silently omit the comparison.
- Zero is a real value, not an empty value.
- Non-numeric current or comparison values can display as a main value, but
  comparison output is omitted unless both convert to finite numbers.

### Number formatting

Formatting uses the browser locale through `Intl.NumberFormat`:

- `number` displays a localized number.
- `currency` uses `currency`, defaulting to `USD`.
- `percent` expects a fraction: `0.425` renders approximately `42.5%`.
- `compact` uses localized abbreviations and at most one fractional digit;
  for example, a Russian locale may render `15123123` as `15,1 млн`.
- `standard` disables compact abbreviation.
- Absolute deltas inherit `format`, `currency`, and `notation`.

### Comparison calculation

Let `current = value` and `previous = compare_value`:

- absolute delta is `current - previous`;
- percentage delta is `(current - previous) / abs(previous)`;
- when `previous` is zero, percentage delta renders `—`;
- `both` displays absolute delta, a separator, and percentage delta.

`direction` changes semantic coloring only. Positive is good for
`higher_is_better`; negative is good for `lower_is_better`; `neutral` colors
neither direction as good or bad. Period selection and joins belong in SQL.

## `Table`

```md
<Table
  query="revenue_by_country"
  columns="country,revenue,orders"
  title="Country detail"
/>
```

| Attribute | Type | Required | Default | Contract |
| --- | --- | --- | --- | --- |
| `query` | SQL block name | yes | — | Existing `kind=query`. |
| `title` | string | no | — | Card heading. |
| `columns` | comma-separated result columns | no | first-row key order | Display projection and order. Whitespace is trimmed. |
| `download` | boolean | no | `true` | Shows the current-data CSV/XLSX menu. |

All query rows are rendered in query order. If there are no rows, the card
shows `No rows`. Values are formatted automatically: numeric JavaScript values
use localized number formatting, null uses `—`, and other values become text.
Missing configured columns render `—`. Table headers are exact column names;
renaming and presentation formatting should currently be done in SQL.

## Chart filter context

`LineChart`, `BarChart`, `AreaChart`, `ScatterChart`, `Heatmap`, and `BigValue` always show a
funnel button with a flat bottom in the card header, including cards without a
`title`. On charts, `download="false"` does not hide the funnel button.
This is automatic; there is no configuration attribute.
`Table` does not show this icon. `BigValue` uses the same sections, values,
source icons, default marks, and update behavior as charts; it still has no
data-download button.

The button uses the same neutral color and opacity as the data-download button.
Clicking, tapping, or activating it with Enter/Space opens a panel using the
same dark palette and typography as chart tooltips. Hovering or focusing the
button does not open it. Clicking again, clicking outside, or pressing Escape
closes it; moving the pointer away leaves it open. With the panel open and
keyboard focus on the button, Arrow Down enters the value disclosures; Escape
returns focus to the button. The panel is a non-modal dialog
so its disclosures can also be used with a keyboard or touch. It scrolls when
necessary and stays within the viewport, outside the card's scroll container.

The panel has up to three sections, in this order; empty sections are omitted:

| Section | Contents |
| --- | --- |
| `Breakdown` | Dependent `dimension` parameters. `None` still belongs here when the query uses that parameter. |
| `Filters` | Dependent `select`, `multiselect`, `date_range`, `number`, and `boolean` parameters, including filters currently set to `All`. |
| `Not applied` | All other declared parameters, including dimensions and controls in other tabs. |

Dependencies come from the query's compiled `depends_on.params`, including
parameters inherited through named SQL views or queries. They describe SQL
dependencies, not a guarantee that the parameter restricts every part of a
calculation or changes the result for every selection. Hard-coded SQL predicates
are not report parameters and are not listed. Layout placement does not define
filter scope.

If the query depends on no parameters, the panel shows only
`Filters and breakdown do not apply to this chart.` It does not list every
unused parameter. `BigValue` uses the equivalent message ending with
`this metric.` A query depending only on a dimension still shows the sections.

Each parameter appears once, with the following information:

| Item | Behavior |
| --- | --- |
| Source icons (left) | Sidebar, this tab, another tab, or report content outside tabs. Icon tooltips and accessible labels identify the location, including the tab title. Clicking/tapping an icon or activating it with the keyboard reveals the locations as text. A parameter with controls in multiple locations shows each distinct source. A parameter without a `Filters` control is identified as `Report parameter (no control)`. |
| Name | Parameter `label`, falling back to its name with underscores replaced by spaces and the first letter capitalized. |
| Current value | A scalar, formatted `number` value (`percent`/`currency`/`number`), `On`/`Off` for `boolean`, selected `select` choice label, selected dimension choice label (falling back to its field), or inclusive start/end dates. `all` displays as `All`; a disabled dimension as `None`; SQL null uses `options.null_label` or `(Null)`. An empty multiselect displays `All` with `empty_behavior: all`, otherwise `None`. |
| Long values | Multiple selected values are listed when they fit, otherwise summarized as `Multiple · N`. Every value can be clicked/tapped or expanded with the keyboard to read its full text; hovering also exposes the full value. |
| `Default` mark | Shown only when the current value equals the declared default. Multiselect comparison ignores selection order; date ranges compare both bounds. A default value can still restrict data. |

Values update when any report parameter changes, including parameters in
`Not applied`. During an affected query update, the panel displays `Updating…`
and identifies values as the current selection, rather than claiming that the
previous chart or metric already reflects them. Failed charts and metrics
retain the funnel icon and identify the component as unavailable. Switching
tabs closes a panel whose component becomes hidden.

## Data downloads

`Table`, `LineChart`, `BarChart`, `AreaChart`, `ScatterChart`, and `Heatmap` show a small data-download
button by default. Clicking it opens a format menu with `CSV` and
`Excel (.xlsx)`. Set `download="false"` on an individual component to remove
the button and both formats:

```md
<LineChart query="revenue" x="month" y="gmv" download="false" />
```

The neutral button highlights only when the pointer is directly over the
button, or when it receives keyboard focus; hovering the card or title does not
activate it.

Both formats export the last successfully rendered rows for that component. All
reactive SQL filters and dimension selections have therefore already been
applied. While an affected query is updating, the button is disabled so the
previous result cannot be downloaded under a newer visible filter state. It is
also disabled for an empty result and omitted when the query or chart fails.

The downloaded file contains visible data fields rather than every column
returned by the query:

- `Table` exports configured `columns`, or every result column when `columns`
  is absent;
- `LineChart` exports `x`, `y`, every configured `group`, `color`, and
  `line_style` field, and every `details` field;
- `BarChart` exports `x`, `y`, both configured `group` and `color` fields, and
  every `details` field;
- `AreaChart` exports `x`, `y`, the configured `color`, and every `details` field;
- `ScatterChart` exports `x`, `y`, the effective `group` or `color`, and every
  `details` field;
- `Heatmap` exports `x`, `y`, `value`, `row_metric` when configured, and every
  `details` field;
- `BigValue` does not provide a download button.

Rows retain SQL result order. A Table honors its explicit `columns` order;
otherwise selected columns retain their SQL result order. Configured fields
missing from the result are appended and produce empty cells. Hidden helper
columns are not exported. Values remain machine-readable query values: for
example, a fraction displayed as `42.5%` is written as `0.425`, and compact
notation is not applied.

For `BarChart` or `AreaChart` with `stack="normalize"`, `normalize_gross`, or `normalize_net`, the
file contains both the raw Y column and an adjacent `<y>_normalized` column
holding the value actually plotted. If that derived name already exists,
underscores are appended until it is unique.

Files are named
`<report-slug>-<component-id>-<UTC-YYYYMMDD-HHMMSS>.<format>`, where `format`
is `csv` or `xlsx`.

CSV uses UTF-8 with a byte-order mark and CRLF lines for Excel compatibility.
Null becomes an empty cell, dates remain ISO values, and arrays or structures
are JSON. Strings that start with `=`, `+`, `-`, `@`, tab, or carriage return
receive a leading apostrophe to prevent spreadsheet formula execution.

XLSX contains one worksheet named from the component `title`, falling back to
its generated or explicit `id`. Invalid worksheet-name characters are replaced
with spaces and the name is limited to 31 characters. Numbers and booleans
remain typed spreadsheet cells; null is blank; dates remain ISO strings;
arrays and structures are JSON strings. Formula-like query strings remain
inert string cells rather than executable formulas. XLSX creation happens
entirely inside the browser and does not upload report data.

The download projection is a convenience feature, not an access-control
boundary. Every asset mode still embeds complete source files; see
[CLI and runtime](cli-and-runtime.md#self-contained-html-artifact).

## Shared chart behavior

`LineChart`, `BarChart`, `AreaChart`, and `ScatterChart` share these concepts:

- `x` references the horizontal result column.
- `y` references a quantitative result column.
- `color` references a categorical result column. Line, bar, and scatter charts
  also support `group`.
- On line and bar charts they are independent and may be used together.
- On line and bar charts, result order controls the first-seen order of `group`, `color`, and
  `line_style` categories. Use a final SQL `ORDER BY` for stable drawing,
  offset, palette, pattern, legend, and tooltip order.
- On area charts, result order controls the first-seen color and tooltip order.
- `details` is a comma-separated list of additional result columns shown only
  in the tooltip.
- Charts are responsive, container-width, 360 px high, and use SVG. Heatmaps
  keep their independent content-driven height with a 300 px minimum.
- Tooltips show data under the pointer.
- `format="percent"` treats Y values as fractions and formats the Y axis as
  percentages.
- Other `format` strings and `currency` are currently accepted on line/bar/area/scatter
  charts but do not change rendering. Currency chart axes are not implemented;
  format or scale values in SQL if needed.

`ScatterChart` retains its point-specific `group`/`color` behavior: either field
colors points, and `group` takes precedence when both are configured. It uses
the same palette, formatting, details, and download conventions. Its Y field is
quantitative; X may be quantitative or an ISO date/datetime. Every query row
becomes one point. Unlike grouped line
and bar charts, it does not connect points, stack them, offset them, or combine
points with the same X in the tooltip. Tooltip values describe the point under
the pointer. The X type is inferred from the first non-null value: ISO
`YYYY-MM-DD` and ISO datetime strings use a temporal axis; other values use a
quantitative axis. Date-only labels render as `YYYY-MM-DD`. Values incompatible
with the inferred X type or with quantitative Y may be omitted by Vega-Lite.

Line, bar, and area charts always use motor's table tooltip for the hovered X value.
It lists every query row with that same X. Without a series channel, the table
shows Y and every configured `details` field. With `group`, `color`, or
`line_style`, it adds one column for each configured field. A color swatch is
shown only when `color` is configured. This makes one month show every
country/gender/scenario combination at once.
Tooltip values respect `format="percent"`; currency values use `currency` even
though currency axis formatting is not yet implemented. Query results should
contain at most one row per X and composite-series key to avoid duplicate marks
in the tooltip. The row belonging to the mark directly under the cursor is
highlighted with a background and accent while other rows are slightly muted.
This does not reorder the list: tooltip rows always retain their query-result
order. Charts without `group`, `color`, `line_style`, or `details` use the same
motor tooltip with just the Y column.

Shared line/bar/area tooltips use the same table layout with or without `details`.
When `details` is configured, detail labels are rendered once as extra column
headers, and each series row contains only the corresponding values. The fields
are read from the query result. They do not affect grouping, color, line style,
stacking, axes, or query dependencies. Labels are generated from field names, for example
`cohort_size` becomes `Cohort size`. Missing or empty values render as `—`.

X-axis type is inferred from the first non-null X value. ISO `YYYY-MM-DD` and
ISO datetime strings use a temporal axis, except bar charts with a side-by-side
offset, which use a discrete axis. Date-only temporal labels render as
`YYYY-MM-DD`. Other values use a nominal axis.

## `LineChart`

```md
<LineChart
  query="revenue_by_day"
  x="day"
  y="revenue"
  group="country"
  color="gender"
  line_style="scenario"
  marker="circle"
  title="Revenue by day"
/>
```

| Attribute | Type | Required | Default | Allowed values / behavior |
| --- | --- | --- | --- | --- |
| `query` | SQL block name | yes | — | Existing `kind=query`. |
| `x` | result column | yes | — | Horizontal field. |
| `y` | result column | yes | — | Quantitative vertical field. |
| `title` | string | no | — | Card heading. |
| `group` | result column | no | — | Splits lines without changing their color or dash pattern and creates a group legend in first-seen result order. |
| `color` | result column | no | — | Splits lines and assigns category colors in first-seen result order. Works independently from `group` and `line_style`. |
| `line_style` | result column | no | — | Splits lines and assigns dash patterns in first-seen result order. Works independently from `group` and `color`. |
| `details` | comma-separated result columns | no | — | Extra fields displayed as tooltip columns, with or without series channels. |
| `marker` | enum | no | `none` | `none`, `point`, or `circle`. |
| `color_scheme` | non-empty string | no | — | Vega sequential scheme; requires `color`. |
| `color_direction` | enum | conditional | `higher_is_darker` | Requires `color_scheme`; `higher_is_darker` or `lower_is_darker`. |
| `format` | string | no | — | Only `percent` currently changes rendering. |
| `currency` | string | no | — | Reserved; currently no chart effect. |
| `download` | boolean | no | `true` | Shows the current-data CSV/XLSX menu. |

Markers:

- `none` draws only lines.
- `point` draws hollow markers at observations.
- `circle` draws filled markers.
- Every mode includes a larger invisible point hit area, so hover tooltips do
  not require pixel-perfect pointer placement.
- On a grouped line chart, hitting any series point opens the shared tooltip
  containing all series at that X, not only the nearest series.

`line_style` assigns this fixed pattern cycle to distinct field values in
first-seen result order: solid, dashed, dash-dot, dotted, long-dash, then
dash-dot-dot. The cycle repeats after six values. These are stroke patterns;
the independent `marker` attribute still applies the same observation-marker
mode to every line. The complete line identity is the combination of all
configured `group`, `color`, and `line_style` values. Missing combinations are
not generated.

Sequential color is useful for cohorts:

```md
<LineChart
  query="retention"
  x="period_number"
  y="retention"
  color="cohort_month"
  format="percent"
  color_scheme="blues"
  color_direction="higher_is_darker"
/>
```

Color values retain their first-seen SQL result order when applying the scheme.
Reversing the direction reverses the scale without changing category or legend
order. Any Vega scheme name may be supplied, including
`blues`, `greens`, `viridis`, `magma`, `inferno`, and `cividis`; an unknown
scheme becomes an in-report chart rendering error.

## `BarChart`

```md
<BarChart
  query="revenue_by_day"
  x="day"
  y="revenue"
  group="country"
  color="gender"
  stack="zero"
  bar_width="24"
  title="Revenue by day"
/>
```

| Attribute | Type | Required | Default | Allowed values / behavior |
| --- | --- | --- | --- | --- |
| `query` | SQL block name | yes | — | Existing `kind=query`. |
| `x` | result column | yes | — | Horizontal field. |
| `y` | result column | yes | — | Quantitative vertical field. |
| `title` | string | no | — | Card heading. |
| `group` | result column | no | — | Outer side-by-side bar group without a color change. |
| `color` | result column | no | — | Colored stack segment or, with `stack="none"`, colored side-by-side bar. Works independently from `group`. |
| `details` | comma-separated result columns | no | — | Extra fields displayed as tooltip columns, with or without series channels. |
| `stack` | enum | no | `zero` | `zero`, `none`, `normalize`, `normalize_gross`, or `normalize_net`. |
| `bar_width` | positive finite number | no | axis-specific | Explicit bar width in pixels. |
| `format` | string | no | — | Only `percent` currently changes rendering. |
| `currency` | string | no | — | Reserved; currently no chart effect. |
| `download` | boolean | no | `true` | Shows the current-data CSV/XLSX menu. |

Stack modes:

| Value | Behavior |
| --- | --- |
| `zero` | Stacks `color` categories from zero. With `group`, group bars are offset side by side and each color stack is calculated inside its group. Default. |
| `none` | No stacking. Every existing `group`/`color` combination is placed side by side using a discrete X axis. |
| `normalize` | Non-negative composition of `color` categories. Each X/group stack is normalized independently to 100%. Negative Y values produce a chart error. Requires `color`. |
| `normalize_gross` | Signed gross share within each X/group: `value / sum(abs(value))`. Positive colors stack above zero and negative colors below it; the total absolute span is 100%. Requires `color`. |
| `normalize_net` | Signed contribution within each X/group: `value / abs(sum(value))`. Positive colors stack above zero and negative colors below it. Contributions can exceed 100%; a zero net sum produces a chart error. Requires `color`. |

All normalization modes automatically format the Y axis as percentages. For
`normalize_gross` and `normalize_net`, the shared tooltip keeps the original Y
column and adds `Gross share` or `Net contribution` as a separate percentage
column. Null and non-numeric Y values do not contribute to denominators and
remain empty. An all-zero gross stack renders at zero height; a net-normalized
stack whose signed sum is zero cannot be defined and reports an error suggesting
`normalize_gross` or `zero`.

When both fields are configured, bar layout is nested: `group` selects the
outer side-by-side position and `color` selects the stack segment. With
`stack="none"`, motor instead offsets every existing group/color combination
side by side while preserving the same color for a color value across all
groups. Missing combinations are not generated.

`normalize_net` answers how each series contributes to the signed net result.
For example, `+120` and `-20` become `+120%` and `-20%`. If the net is close to
zero, percentages can become very large; the axis expands rather than clipping
them to ±100%.

Without `group` or `color`, `zero` behaves as a normal single-series bar chart.
With `group` but no `color`, it renders same-colored group bars side by side.
Temporal X axes use a default width of 18 px. Nominal axes let Vega-Lite choose
band width. `bar_width` overrides either behavior and must be greater than zero.

## `AreaChart`

Renders a filled area, or multiple colored areas, on the same axes. Stack modes
use the same normalization rules as `BarChart`. The unstacked mode overlays
areas rather than offsetting them side by side.

```md
<AreaChart
  query="revenue_by_day"
  x="day"
  y="revenue"
  color="channel"
  stack="normalize"
  interpolate="monotone"
  details="orders"
  title="Revenue share by channel"
/>
```

| Attribute | Type | Required | Default | Allowed values / behavior |
| --- | --- | --- | --- | --- |
| `query` | SQL block name | yes | — | Existing `kind=query`. |
| `x` | result column | yes | — | ISO date/datetime values use a temporal axis; other values use a nominal axis. |
| `y` | result column | yes | — | Quantitative vertical field. Aggregate to one row per X/color in SQL. |
| `title` | string | no | — | Card heading. |
| `color` | result column | no | — | Splits areas into series and supplies category colors. Required by all normalization modes. |
| `details` | comma-separated result columns | no | — | Extra tooltip columns; does not affect area geometry or stacking. |
| `stack` | enum | no | `zero` | Exactly `zero`, `none`, `normalize`, `normalize_gross`, or `normalize_net`. |
| `interpolate` | enum | no | `linear` | `linear`, `linear-closed`, `step`, `step-before`, `step-after`, `basis`, `basis-open`, `basis-closed`, `cardinal`, `cardinal-open`, `cardinal-closed`, or `monotone`. Controls the area boundary in every stack mode. |
| `format` | string | no | — | `percent` formats Y as a fraction. Other strings use ordinary axes; `currency` formats tooltip values. |
| `currency` | string | no | `USD` for currency tooltips | Currency code used when `format="currency"`; axes are not formatted as currency. |
| `download` | boolean | no | `true` | Shows the current-data CSV/XLSX menu, including raw and normalized values where relevant. |

| Stack value | Behavior |
| --- | --- |
| `zero` | Stacks colored areas from zero; positive and negative values are on opposite sides. Without `color`, renders a single area. |
| `none` | Overlays unstacked areas with 55% opacity, using the same X positions for every series. |
| `normalize` | Non-negative shares at each X summing to 100%. Negative values produce a chart error. Requires `color`. |
| `normalize_gross` | Signed share `value / sum(abs(value))` at each X; positive and negative areas stack separately. An all-zero denominator produces zero shares. Requires `color`. |
| `normalize_net` | Signed contribution `value / abs(sum(value))` at each X. Contributions may exceed 100%; a zero net denominator produces a chart error. Requires `color`. |

All normalization modes use a percentage Y axis. Signed normalization retains
the raw Y tooltip column and adds `Gross share` or `Net contribution` as a
separate percentage column. CSV/XLSX downloads include `<y>_normalized` beside
the raw Y column, following the same collision rules as bar-chart downloads.

The chart uses straight segments by default. Use `interpolate="monotone"` for
smooth boundaries or `step`, `step-before`, or `step-after` for stepped areas.
Open/closed spline variants follow Vega semantics; open splines may omit end
points, and smoothing can overshoot sample values. `bundle` is not supported:
the bundled Vega renderer cannot use it with area marks.

The chart uses the shared 360 px SVG layout and warm-paper
palette, reactive queries, and the filter-context button. Hovering a filled area
shows all series at the nearest observed X, including between sample positions.
The `color` legend follows dimension selections in the same way as bar charts.
Vega-Lite may impute absent X/color combinations to zero while stacking; prepare
the intended X/color matrix in SQL when missing observations matter.

`group`, `bar_width`, `line_style`, `marker`, `color_scheme`, and
`color_direction` are not supported on `AreaChart`; unknown attributes fail
validation. Reusable `Template` declarations support `component="AreaChart"`.

## `ScatterChart`

Renders one filled point for each query row, using a quantitative or temporal X
axis and a quantitative Y axis.

```md
<ScatterChart
  query="customers"
  x="orders_count"
  y="revenue"
  color="segment"
  details="country,company_name"
  title="Orders vs revenue"
/>
```

| Attribute | Type | Required | Default | Allowed values / behavior |
| --- | --- | --- | --- | --- |
| `query` | SQL block name | yes | — | Existing `kind=query`. |
| `x` | result column | yes | — | Horizontal field. ISO `YYYY-MM-DD` and ISO datetime strings use a temporal axis; other values use a quantitative axis. |
| `y` | result column | yes | — | Quantitative vertical field. |
| `title` | string | no | — | Card heading. |
| `group` | result column | no | — | Categorical color and legend field. Takes precedence over `color`. |
| `color` | result column | no | — | Categorical color field when `group` is absent. |
| `details` | comma-separated result columns | no | — | Additional point fields shown in the tooltip. |
| `color_scheme` | non-empty string | no | — | Vega ordinal scheme; requires `group` or `color`. |
| `color_direction` | enum | conditional | `higher_is_darker` | Requires `color_scheme`; `higher_is_darker` or `lower_is_darker`. |
| `format` | string | no | — | `percent` formats the Y axis and tooltip as a fraction percentage; `currency` formats tooltip values. Other values use number formatting. |
| `currency` | string | no | `USD` with `format="currency"` | Currency code used by the motor tooltip. It does not change the Y axis. |
| `download` | boolean | no | `true` | Shows the current-data CSV/XLSX menu. |

Scatter points have a fixed visual size in the first version. The component
does not currently support a size field, shape encoding, trend lines, log
scales, zoom/brush, or cross-filtering. Query aggregation and any required
numeric coercion should be done in SQL before rendering.

Hovering a point opens motor's table tooltip rather than Vega's default
tooltip. The heading contains the point's X value. The table contains Y, the
effective `group` or `color` with its chart swatch when configured, and every
`details` field. Only the point under the pointer is shown, even when several
rows have the same X value. Y values respect `format` and `currency`.

## `Heatmap`

Renders one rectangular cell per query row.

```md
<Heatmap
  query="retention"
  x="period_number"
  y="cohort_month"
  value="retention"
  format="percent"
  color_scheme="blues"
  color_direction="higher_is_darker"
  show_values="true"
  show_percent_sign="false"
  row_metric="cohort_size"
  row_metric_title="Cohort size"
  row_metric_format="number"
  row_metric_notation="standard"
  details="retained_users,company_count"
  title="Retention heatmap"
/>
```

| Attribute | Type | Required | Default | Allowed values / behavior |
| --- | --- | --- | --- | --- |
| `query` | SQL block name | yes | — | Existing `kind=query`. |
| `x` | result column | yes | — | Discrete cell column, sorted ascending. |
| `y` | result column | yes | — | Discrete cell row, sorted ascending. |
| `value` | result column | yes | — | Quantitative color value. |
| `title` | string | no | — | Card heading. |
| `details` | comma-separated result columns | no | — | Extra fields shown as columns in the shared-X tooltip. Field-name labels replace `_` with spaces and capitalize the first character. |
| `format` | enum | no | `number` | `number` or `percent`. Percent expects a fraction. |
| `color_scheme` | non-empty string | no | `blues` | Vega sequential scheme used when all values are non-negative. |
| `color_direction` | enum | no | `higher_is_darker` | Sequential-scale direction: `higher_is_darker` or `lower_is_darker`. |
| `show_values` | boolean | no | `true` | `true` draws the formatted value inside every non-null cell; `false` leaves cells unlabelled. |
| `show_percent_sign` | boolean | no | `true` | With `format="percent"`, controls only the `%` suffix inside cells. `false` still scales fractions by 100: `0.425` renders as `42.5`. Tooltips and the legend keep `%`. Explicit use requires `format="percent"`. |
| `row_metric` | result column | no | — | Adds one neutral numeric column to the left of the colored cells, with one value per distinct `y`. |
| `row_metric_title` | non-empty string | no | exact `row_metric` | Header and tooltip label for the additional column. Requires `row_metric`. |
| `row_metric_format` | enum | no | `number` | `number`, `percent`, or `currency`. Requires `row_metric`. Percent expects a fraction. |
| `row_metric_notation` | enum | no | `standard` | `standard` shows the full localized number; `compact` abbreviates it, for example `15.2K` or the locale equivalent. Requires `row_metric`. |
| `row_metric_currency` | ISO 4217 code | no | `USD` for currency | Three-letter currency code such as `RUB` or `EUR`. Accepted only with `row_metric_format="currency"`. |
| `download` | boolean | no | `true` | Shows the current-data CSV/XLSX menu. |

The legend and tooltip use percent formatting when requested. Missing rows
produce empty cells; a zero value remains a real colored cell. Cells have white
borders. Unknown color schemes are reported as chart rendering errors inside a
non-negative report.

Heatmap uses the same custom table tooltip as line and bar charts. Hovering a
cell groups every query row with the same X value into one tooltip: the heading
shows X, and the table contains the Y group, `value`, and every configured
`details` field. The row under the cursor is highlighted while the remaining
rows are muted without being reordered; table rows retain SQL result order.
The swatch beside each Y group uses that cell's actual quantitative color.
`format="percent"` also formats tooltip values as percentages. Detail headings
are rendered once, missing or empty detail values render as `—`, and details do
not affect axes, colors, cell layout, or query dependencies.

When `row_metric` is configured, it is automatically added to the shared
tooltip under `row_metric_title`; it does not need to be repeated in `details`.
Hovering the separate row-metric column uses the same custom tooltip styling
and shows that Y row's full metric value.

When every finite value is non-negative, Heatmap uses the configured sequential
`color_scheme` and `color_direction`. As soon as the result contains a negative
value, motor automatically switches to a zero-centered diverging scale:

- negative values become darker red as they approach the shared negative limit;
- zero is neutral light gray;
- positive values become darker blue as they approach the shared positive limit;
- the scale is symmetric: motor calculates
  `limit = max(abs(minimum), abs(maximum))` and uses the domain
  `[-limit, 0, limit]`;
- equal absolute values therefore have equal color intensity on the red and
  blue sides, while the shorter observed side uses only part of its available
  gradient;
- `color_scheme` and `color_direction` are ignored in this mode to preserve the
  fixed red-negative/blue-positive meaning.

An entirely negative result still reserves the equally sized positive half of
the scale even though no positive cells use it. Null, empty, and non-finite
values are excluded when deciding the color domain.

Value labels are enabled by default and use an 11 px normal-weight font. Percent
labels use one decimal place; number labels use thousands separators and at
most two decimal places. `show_percent_sign="false"` removes only the `%`
character from percent cell labels while retaining percent scaling. The legend
and tooltips remain explicitly formatted as percentages. Label text color is
derived from the actual cell color: a darker shade of the same hue is used on
light cells and a lighter shade on dark cells. motor checks the contrast ratio
and falls back to black or white when the tinted variant would be insufficient;
labels have no outline. Set `show_values="false"` when cells are too narrow or
the heatmap is intended to show only the color pattern.

Heatmap height remains at least 300 px and grows when necessary to reserve
approximately 34 px for every distinct Y value. A large cohort matrix therefore
becomes taller instead of compressing row labels and cell values until they no
longer fit.

### Row metric

`row_metric` displays a numeric value that belongs to the entire heatmap row,
such as cohort size, sample size, or row total. It is rendered in a neutral
column between the Y-axis labels and the first colored cell and never affects
the heatmap color domain or legend. The column is approximately 82 px wide;
use compact notation when a full formatted value does not fit comfortably. Its
row order is exactly the Heatmap Y order. The same full, non-compact value is
also included in the shared cell tooltip and row-metric tooltip.

The query remains at the normal one-row-per-Y-and-X grain:

```sql
select
    cohort_month,
    period_number,
    cohort_size,
    retention
from cohort_retention
```

For each distinct Y value, the metric may be repeated on every X row or be
non-null on only one row. All non-null occurrences for the same Y must be
numeric and equal. A missing metric renders `—`; a non-numeric value or two
different values for the same Y make that Heatmap card show a chart-rendering
error identifying the field and Y value.

`row_metric_notation="compact"` changes only the visible side-column value.
The query result and tooltip retain the full value. Currency defaults to USD;
set `row_metric_currency` whenever a different currency is intended.

Retention calculation remains SQL responsibility. Return one row per cohort
and period and a fraction from 0 to 1 when using percent formatting.

## Dynamic dimension legends

For `LineChart`, `BarChart`, and `AreaChart`, motor updates a legend title when all these
conditions hold:

1. the query uses `{{ dimension(parameter) }} AS stable_alias`;
2. a `LineChart` uses `stable_alias` in `group`, `color`, or `line_style`, or a
   `BarChart` or `AreaChart` uses it in `color`;
3. the selected parameter value resolves to a declared choice or `none`.

The title is `<parameter label>: <choice label>`, for example `Group by:
Country`. For `none`, the choice label is `Nothing`. This behavior needs no
separate legend-title attribute. A line-chart `group` legend uses identical line
symbols because grouping does not change color or dash pattern. Scatter charts
retain their effective `group`/`color` legend behavior.
