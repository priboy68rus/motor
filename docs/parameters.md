# Parameters and filters

Parameters are named pieces of shared report state. Declare them under
frontmatter `params`, expose them through one or more `Filters` components, and
reference them from SQL template helpers. Parameter names must be identifiers.

## Common fields

Unknown fields are rejected.

| Field | Type | Applies to | Required | Default | Contract |
| --- | --- | --- | --- | --- | --- |
| `type` | enum | all | yes | — | `select`, `multiselect`, `date_range`, `dimension`, `number`, or `boolean`. |
| `label` | non-empty string | all | no | generated from name | Control and [`Lineage`](components.md#lineage) label. Underscores become spaces and the first character is capitalized. |
| `description` | non-empty string | all | no | none | Optional explanation shown via an info (`i`) tooltip next to the parameter label on hover, focus, or click in `Filters`, and in the [`Lineage`](components.md#lineage) inspector. Blank whitespace is rejected. |
| `default` | type-specific | all | `dimension`, `number`, `boolean`, and `select` with `allow_all: false` | `all` otherwise | Initial runtime value. |
| `options` | mapping | `select` (when `choices` is omitted), `multiselect` | yes for `multiselect`; one of `options` or `choices` for `select` | — | Source column and SQL `NULL` presentation used to load UI values. |
| `empty_behavior` | enum | `select`, `multiselect` | no | `none` | SQL behavior for an empty selection in `in_filter`: `all` or `none`. A selectable SQL `NULL` is not an empty selection. |
| `control` | enum | `select`, `multiselect`, `number` | no | type-specific | Visual control mode. |
| `choices` | mapping or list | `dimension`, `select` (when `options` is omitted) | yes for `dimension`; one of `options` or `choices` for `select` | — | Static allowlist of SQL fields (`dimension`) or concrete scalar options (`select`). |
| `allow_none` | boolean | `dimension` | no | `false` | Adds a `Nothing` choice that substitutes an empty SQL string. |
| `allow_all` | boolean | `select` | no | `true` with `options`; `false` with `choices` | Whether the single-select control offers the special `All` value. |
| `min` | finite number | `number` | yes for `control: slider` | none | Lower numeric bound (canonical units). Must be less than `max` when both are set. |
| `max` | finite number | `number` | yes for `control: slider` | none | Upper numeric bound (canonical units). Must be greater than `min` when both are set. |
| `step` | positive finite number | `number` | no | derived for `slider`; unrestricted for `input` | Increment step (canonical units). |
| `format` | enum | `number` | no | `number` | Display formatting: `number`, `percent`, or `currency`. |
| `currency` | 3-letter ISO 4217 code | `number` with `format: currency` | no | `USD` when `format: currency` | Currency adornment and filter-context formatting. Rejected unless `format: currency`. |

Fields accepted by only one group of parameter types cannot be declared on
other types. For example, `date_range` and `boolean` reject `options`,
`empty_behavior`, and `control`; non-dimension parameters reject `allow_none`;
non-select parameters reject `allow_all`; only `dimension` and `select` accept
`choices`; and only `number` accepts `min`, `max`, `step`, `format`, and
`currency`.

The compiler validates `dimension`, `number`, `boolean`, and static-`choices`
`select` defaults completely, and rejects a null source-backed
select/multiselect default when `options.include_null` is `false`. It does not
currently check other source-backed select/multiselect defaults against loaded
source options or validate the internal shape of a date-range default. Use the
documented shapes below; an invalid value can produce a `None` control summary
or a runtime SQL error.

## `select`

A single-value parameter backed either by a configured data source column
(`options`) or by a static list/mapping of scalar values (`choices`). Its
runtime value is one scalar value, SQL `NULL` (only with `options.include_null:
true`), or the special string `all` (when `allow_all: true`).

Source-backed example:

```yaml
params:
  region:
    type: select
    label: Region
    default: Europe
    empty_behavior: none
    control: dropdown
    allow_all: false
    options:
      source: orders
      column: region
      include_null: true
      null_label: "(Null)"
```

Static choices example (no source table required; usable in both `param()` and
`in_filter()`):

```yaml
params:
  pricing_mode:
    type: select
    label: Pricing mode
    description: "Pricing tier model used in revenue projection"
    default: tiered
    choices:
      flat: Flat rate
      tiered: Tiered pricing
      freemium: Freemium
  horizon_months:
    type: select
    label: Forecast horizon
    default: 12
    choices: [3, 6, 12]
```

| Field | Required | Default | Allowed values / shape |
| --- | --- | --- | --- |
| `type` | yes | — | `select` |
| `label` | no | generated | Non-empty string. |
| `description` | no | none | Non-empty string shown in an info tooltip next to the label. |
| `default` | when `allow_all: false` | `all` (when `allow_all: true`) | `all`, one scalar value, or `null` when `options.include_null` is `true`. Validated against declared `choices` when using static choices. |
| `options` | one of `options` or `choices` | — | See [Options source](#options-source). Mutually exclusive with `choices`. |
| `choices` | one of `options` or `choices` | — | Non-empty mapping of `scalar: label`, list of unique non-empty strings or finite numbers, or list of `{value, label}` objects. Booleans, nulls, duplicates, and the reserved value `all` are rejected. |
| `empty_behavior` | no | `none` | `none` or `all` |
| `control` | no | `dropdown` with `options`; `auto` with `choices` | `dropdown`, `radio`, or `auto` |
| `allow_all` | no | `true` with `options`; `false` with `choices` | Boolean. When `false`, `default` must be a concrete non-`all` value. |

Control modes:

| Value | Behavior |
| --- | --- |
| `dropdown` | Searchable overlay containing radio buttons. It closes after selection. |
| `radio` | All radio buttons are displayed inline in report content and vertically in the sidebar. |
| `auto` | Visible radio buttons for at most 8 source options (inline in content and vertical in the sidebar); dropdown for 9 or more. |

Opening any select, multiselect, or dimension dropdown closes every other open
filter dropdown in the report. Clicking outside the dropdown closes it. Long
option labels wrap within their own rows, and overflowing option lists scroll
without shrinking or overlapping those rows.

With the default `allow_all: true`, `All` is offered and sets the runtime value
to `all`, disabling an `in_filter` predicate. Set `allow_all: false` to hide
that option in both dropdown and inline-radio controls. A select without `All`
must explicitly declare a non-`all` default so its initial and reset states are
visible in the control. `select` never emits an array.

When the selected option is SQL `NULL`, `in_filter` renders `column IS NULL`.
An explicit `default: null` selects that option. It is rejected when
`options.include_null` is `false`.

## `multiselect`

A multiple source-value filter. Its runtime value is an array of scalar values
and/or SQL `NULL`, or the special string `all`.

```yaml
params:
  country:
    type: multiselect
    label: Countries
    default: [DE, FR]
    empty_behavior: none
    control: auto
    options:
      source: orders
      column: country
      include_null: true
      null_label: "(Null)"
```

| Field | Required | Default | Allowed values / shape |
| --- | --- | --- | --- |
| `type` | yes | — | `multiselect` |
| `label` | no | generated | Non-empty string. |
| `default` | no | `all` | `all` or a YAML list of source values; the list may contain `null` when enabled in `options`. |
| `options` | yes | — | See [Options source](#options-source). |
| `empty_behavior` | no | `none` | `none` or `all` |
| `control` | no | `auto` | `auto`, `checkboxes`, or `dropdown` |

Control modes:

| Value | Behavior |
| --- | --- |
| `auto` | Inline checkboxes for at most 8 source options; dropdown for 9 or more. |
| `checkboxes` | All checkboxes are displayed inline. |
| `dropdown` | Searchable checkbox overlay with `All`, `None`, one-value, or count summary. |

Opening any select, multiselect, or dimension dropdown closes every other open
filter dropdown in the report. Clicking outside the dropdown closes it.

Selection behavior:

- Selecting `All` checks every source option and stores `all`.
- Clearing `All` clears every source option and stores an empty list.
- Clearing one option while `All` is selected clears `All` and stores the
  remaining checked values, which makes "all except this value" a one-click
  action.
- Selecting every individual option checks `All` and stores `all`.
- With `empty_behavior: none`, clearing the last choice stores `[]` and
  `in_filter` renders `FALSE`.
- With `empty_behavior: all`, an empty list still makes `in_filter` render
  `TRUE`; prefer the default `empty_behavior: none` when the UI should support
  an explicit "select nothing" state.
- Selecting SQL `NULL` alone renders `column IS NULL`. Selecting it together
  with concrete values renders `(column IN (...) OR column IS NULL)`.

## Options source

`select` and `multiselect` require:

```yaml
options:
  source: orders
  column: country
  include_null: true
  null_label: "(Null)"
```

| Field | Type | Required | Default | Contract |
| --- | --- | --- | --- | --- |
| `source` | data source name | yes | — | Must name a configured data source. Named SQL views and queries cannot supply options. |
| `column` | column name | yes | — | Must exist in the source schema/header. |
| `include_null` | boolean | no | `true` | Includes one selectable SQL `NULL` option when the source column contains nulls. `false` removes nulls from the option query. |
| `null_label` | non-empty string | no | `(Null)` | UI and search label for the SQL `NULL` option. It does not alter the source data or SQL predicate. |

At runtime motor runs the equivalent of:

```sql
SELECT DISTINCT column AS value
FROM source
ORDER BY 1
```

With `include_null: false`, motor adds `WHERE column IS NOT NULL`. Options are
loaded once when the report starts. They are sorted, distinct, and are not
cascading: changing one parameter does not recalculate another parameter's
option list. Dropdown search uses `null_label` for SQL `NULL` and only hides
non-matching UI labels; it does not query DuckDB.

## `date_range`

A pair of browser date inputs used with `between_filter`.

```yaml
params:
  order_dates:
    type: date_range
    label: Order dates
    default:
      start: "2026-06-01"
      end: "2026-06-30"
```

| Field | Required | Default | Allowed values / shape |
| --- | --- | --- | --- |
| `type` | yes | — | `date_range` |
| `label` | no | generated | Non-empty string. |
| `default` | no | `all` | `all` or `{start: YYYY-MM-DD, end: YYYY-MM-DD}`. |

It does not accept `options`, `empty_behavior`, `control`, `choices`, or
`allow_none`.

`default: all` disables the predicate until both dates have been selected. The
control emits a change only when both inputs are non-empty. `between_filter`
includes the entire end date by rendering a lower-inclusive and next-day
upper-exclusive interval.

## `dimension`

A dimension parameter chooses which allowlisted SQL field is substituted into
a query. It changes grouping or coloring; it does not filter rows.

```yaml
params:
  breakdown:
    type: dimension
    label: Group by
    default: country
    allow_none: true
    choices:
      country:
        label: Country
        field: country
      product_type:
        field: product_type
      transaction_type:
        label: Purchase / return
        field: facts.transaction_type
```

| Field | Required | Default | Allowed values / shape |
| --- | --- | --- | --- |
| `type` | yes | — | `dimension` |
| `label` | no | generated | Non-empty string. |
| `default` | yes | — | A declared choice name, or `none` when enabled. |
| `choices` | yes | — | Non-empty mapping of choice names to choice objects. |
| `allow_none` | no | `false` | Boolean. |

It does not accept `options`, `empty_behavior`, or `control`. The control is
always a searchable radio-button dropdown.

Opening a dimension dropdown closes every other open select, multiselect, or
dimension dropdown in the report. Clicking outside the dropdown closes it.

Choice contract:

| Field | Required | Default | Contract |
| --- | --- | --- | --- |
| choice name | yes | — | Identifier used as the parameter value. `none` is reserved. |
| `field` | yes | — | Simple or dotted SQL identifier such as `country` or `facts.country`. Raw SQL is rejected. |
| `label` | no | exact `field` | Non-empty text displayed in the control and dynamic legend title. |

With `allow_none: true`, the UI adds `Nothing`. `default: none` is valid only
in this mode. `{{ dimension(breakdown) }}` then emits the SQL literal `''`, so
all rows share one empty-string group. Charts can consequently show a blank
legend swatch; this is expected.

When the stable alias produced by `dimension()` is used as a chart `group` or
`color`, the legend title becomes `<parameter label>: <choice label>`. Missing
labels fall back to the generated parameter label and choice `field`.

## `number`

A finite numeric parameter used with [`{{ param(name) }}`](sql.md#param) for
what-if assumptions, thresholds, and model inputs.

```yaml
params:
  uplift:
    type: number
    label: Conversion uplift
    description: "A/B Q3, medium confidence"
    min: 0
    max: 0.2
    step: 0.005
    default: 0.05
    control: slider
    format: percent
  marketing_budget:
    type: number
    label: Monthly budget
    control: input
    min: 0
    default: 10000
    format: currency
    currency: USD
```

| Field | Required | Default | Allowed values / shape |
| --- | --- | --- | --- |
| `type` | yes | — | `number` |
| `label` | no | generated | Non-empty string. |
| `description` | no | none | Non-empty string shown in an info tooltip next to the label. |
| `default` | yes | — | Finite number (booleans are rejected). Must lie within `[min, max]` when bounds are set. |
| `control` | no | `slider` | `slider` or `input`. |
| `min` | yes for `slider` | none | Finite lower bound (canonical units). Must be less than `max`. |
| `max` | yes for `slider` | none | Finite upper bound (canonical units). Must be greater than `min`. |
| `step` | no | derived for `slider`; any for `input` | Positive finite increment (canonical units). |
| `format` | no | `number` | `number`, `percent`, or `currency`. |
| `currency` | no | `USD` when `format: currency` | Three-letter ISO 4217 code (uppercased). Rejected unless `format: currency`. |

Control modes and formatting:

- `slider` renders a range slider paired with an editable numeric input. Both
  `min` and `max` are required. If `step` is omitted on a slider, motor uses
  `0.01` for `format: percent` when `max - min <= 1`, `1` when `min`, `max`, and
  `default` are integers with `max - min >= 2` (and `format` is not `percent`),
  otherwise `(max - min) / 100`.
- `input` renders an editable numeric input without a slider; `min` and `max`
  are optional.
- With `format: percent`, YAML fields (`min`, `max`, `step`, `default`),
  runtime state, and SQL values all remain canonical ratios (for example
  `0.05`). The UI displays and accepts percentage numbers (`5` with a `%`
  suffix) and converts back to canonical ratios.
- Live typing and slider dragging debounce query execution by ~120 ms while
  keeping the paired numeric input synchronized immediately. Committing via
  release (`change`), blur, or Enter executes immediately and clamps out-of-range
  values to `[min, max]`.

## `boolean`

A true/false toggle parameter used with [`{{ param(name) }}`](sql.md#param) to
enable or disable model hypotheses or calculation branches.

```yaml
params:
  include_cannibalization:
    type: boolean
    label: Cannibalization
    description: "Account for migration from the base plan"
    default: true
```

| Field | Required | Default | Allowed values / shape |
| --- | --- | --- | --- |
| `type` | yes | — | `boolean` |
| `label` | no | generated | Non-empty string. |
| `description` | no | none | Non-empty string shown in an info tooltip next to the label. |
| `default` | yes | — | Strict YAML boolean (`true` or `false`). |

`boolean` rejects `options`, `empty_behavior`, `control`, `choices`,
`allow_none`, `allow_all`, and numeric fields. The control is always a switch
toggle displaying `On` / `Off`.

## Rendering parameters with `Filters`

```md
<Filters
  params="order_dates,country,breakdown"
  title="Report controls"
  placement="sidebar"
/>
```

`params` is a comma-separated list of declared names. Controls render in list
order. See the complete [`Filters` component contract](components.md#filters).

A parameter may appear in multiple `Filters` components. All instances share
one state and are synchronized after a change.

Reset buttons restore parameters to the `default` values declared in
frontmatter. Content `Filters` blocks reset only their own `params`; the sidebar
has one shared reset button for all parameters shown by sidebar `Filters`
blocks.

## Presets

Presets let a report expose one-click scenario buttons that apply a batch of
parameter values at once. Declare them under frontmatter `presets` and render
them with [`<Presets />`](components.md#presets):

```yaml
presets:
  conservative:
    label: Conservative
    description: "Downside assumptions"
    values:
      uplift: 0.02
      include_cannibalization: true
  base:
    label: Base
    values:
      uplift: 0.05
      include_cannibalization: false
  optimistic:
    label: Optimistic
    values:
      uplift: 0.12
      include_cannibalization: false
```

| Field | Type | Required | Default | Contract |
| --- | --- | --- | --- | --- |
| preset name | identifier | yes | — | Unique key under `presets`. |
| `label` | non-empty string | no | generated from name | Button text. Underscores become spaces and the first character is capitalized. |
| `description` | non-empty string | no | none | Optional text shown in a tooltip on hover or keyboard focus. Blank whitespace is rejected. |
| `values` | non-empty mapping | yes | — | Mapping of declared parameter names to valid values for those parameters. Unknown parameters and invalid or out-of-range values fail compilation. |

Presets are partial: applying a preset updates only the parameters listed in
its `values` in one batched state transition and leaves other parameters
unchanged. Active highlighting is derived from current values, so editing any
parameter covered by an active preset automatically clears its active state.

## URL hash state

When a report declares `params`, motor automatically synchronizes non-default
parameter values into the browser URL `#hash` using `history.replaceState`:

- Default values are omitted, so a report in its default state keeps a clean
  URL without a hash fragment.
- Encoded examples: `#uplift=0.12&include_cannibalization=true`,
  `#period=2026-06-01..2026-06-30`, `#country=DE&country=FR`, and
  `#country=~none` for an empty multiselect.
- Opening a report with a `#hash` (or editing the hash in the address bar)
  restores valid parameter values after source options load and before initial
  queries run. Unknown parameter names and invalid, out-of-range, or
  unavailable values are ignored and fall back to defaults.

## Reactivity and scope

- A query depends on a parameter when it uses that parameter directly in a
  helper or depends on a named SQL block that does.
- Changing a parameter reruns affected visible `kind=query` results and their
  dependency closure.
- Unaffected queries and components are not rerun.
- Hidden tabs defer their queries until opened and use the latest parameter
  values at that time.
- Placement does not create scope. A filter inside a tab is local only by
  convention; it affects every active query whose dependency graph references
  the parameter.
- motor never inserts implicit `WHERE` clauses. Shared filtering must be
  expressed in SQL, usually in a reusable `kind=view` block.

See [SQL template helpers](sql.md#template-helpers) for exact rendered SQL.
See [Chart filter context](components.md#chart-filter-context) for the funnel
panel showing each chart or BigValue metric's dependent and unused parameters,
current values, control locations, and default-value marks.
