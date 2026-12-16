# SQL reference

motor executes DuckDB SQL in the browser through DuckDB-WASM. CSV and Parquet
sources are loaded as tables, named `view` blocks build reusable relations, and named
`query` blocks return rows to components.

## Named SQL blocks

Use a fenced block with metadata on the opening line:

````md
```sql name=filtered_orders kind=view label="Filtered orders" description="Orders matching active filters" lineage=true
select *
from orders
```
````

| Option | Required | Default | Allowed values / contract |
| --- | --- | --- | --- |
| `name` | yes | — | Unique identifier. It cannot duplicate a source or another SQL block. |
| `kind` | no | `query` | `view` or `query`. |
| `label` | no | generated from `name` | Optional non-empty human-readable name shown in [`Lineage`](components.md#lineage). Underscores in `name` become spaces with the first character capitalized when omitted. Blank whitespace is rejected. |
| `description` | no | — | Optional non-empty explanation of the block shown in the [`Lineage`](components.md#lineage) inspector. Blank whitespace is rejected. |
| `lineage` | no | `true` | Boolean (`true` or `false`, case-insensitive). Setting `lineage=false` hides the block from the [`Lineage`](components.md#lineage) graph while transitively reconnecting its upstream sources, parameters, and views to every downstream block or component that depends on it. |

The shorthand ```` ```sql filtered_orders ```` is accepted and means
`name=filtered_orders kind=query lineage=true`. Metadata is shell-like: quote
values containing spaces (such as `label="Filtered orders"`), and SQL names must
still be identifiers. Unknown and duplicate options are rejected. The block must
contain non-empty SQL and close with a line containing exactly the closing
triple backticks after optional whitespace.

SQL blocks are removed from the visible body during compilation and may be
declared anywhere after frontmatter.

## `view` and `query`

### `kind=view`

- Executed as `CREATE OR REPLACE VIEW "name" AS <rendered SQL>`.
- Intended for reusable intermediate datasets and shared filtering.
- May depend on sources, earlier or later named blocks, parameters, and local
  CTEs; motor determines dependency order independently of source order.
- Cannot be referenced directly by a component.
- Is recreated when its dependency closure executes.

### `kind=query`

- Executed as ordinary SQL and returns all result rows to components.
- Is the only kind accepted by a component's `query` attribute.
- Results are cached in memory (LRU, up to 200 entries) by artifact identity,
  query name, rendered SQL, and relevant parameter values for the lifetime of
  the open page.
- Multiple components may consume the same query result.

Use a view for a reusable row-level dataset and a query for the final shape a
component needs:

````md
```sql name=filtered_orders kind=view
select *
from orders
where {{ in_filter("country", country) }}
```

```sql name=revenue_by_country kind=query
select country, sum(revenue) as revenue
from filtered_orders
group by country
order by revenue desc
```
````

## Relations and dependency graph

motor analyzes relation names following `FROM` and `JOIN`.

- A relation must be a configured data source, another named SQL block, or a
  CTE local to the current block.
- Every SQL block must reach at least one configured data source directly or
  through named dependencies.
- Unknown relations, cyclic named dependencies, and source/query name
  conflicts stop the build.
- Source and parameter dependencies propagate through named SQL blocks. A final
  query therefore reacts to parameters used by an upstream view.
- SQL block declaration order does not determine execution order.

DuckDB CTEs work normally and are scoped to one block:

```sql
with by_month as (
  select date_trunc('month', created_at) as month, sum(gmv) as gmv
  from orders
  group by 1
)
select *
from by_month
order by month
```

Use a named `kind=view` instead when more than one SQL block must reuse the
intermediate relation.

The dependency analyzer supports ordinary table references plus DuckDB's pure
table-producing generators `range(...)`, `generate_series(...)`, and
`unnest(...)` when invoked with parentheses (for example
`CROSS JOIN range(1, 13) AS m(month_idx)`). Each SQL block must still reach at
least one configured data source directly or through named dependencies. Other
table-producing functions (such as file readers), dynamic SQL, or unusual
quoting are rejected or unrecognized even if DuckDB itself accepts them.

## Template helpers

Arbitrary Jinja, variables, expressions, and user-defined helpers are rejected.
Only these expressions are supported:

```sql
{{ in_filter("column", parameter) }}
{{ between_filter("column", parameter) }}
{{ dimension(parameter) }}
{{ param(parameter) }}
```

Whitespace inside `{{ ... }}` is flexible. Helper and parameter names are
case-sensitive. Column arguments to filter helpers must be quoted simple or
dotted identifiers such as `"country"` or `"facts.country"`.

### `in_filter`

Accepts a `select` or `multiselect` parameter and renders one SQL predicate:

| Runtime value | Rendered result |
| --- | --- |
| `all` | `TRUE` |
| scalar `DE` | `"column" IN ('DE')` |
| list `[DE, FR]` | `"column" IN ('DE', 'FR')` |
| `null` with `options.include_null: true` | `"column" IS NULL` |
| list `[DE, null]` with `options.include_null: true` | `("column" IN ('DE') OR "column" IS NULL)` |
| empty list with `empty_behavior: none` | `FALSE` |
| empty list with `empty_behavior: all` | `TRUE` |
| `null` with `options.include_null: false` | Uses `empty_behavior` as an unavailable/empty selection. |

Numbers are emitted as finite numeric literals, booleans as `TRUE`/`FALSE`,
and other values as escaped SQL strings. SQL `NULL` is always represented by
`IS NULL`, never by `IN (NULL)`. Identifier segments are double-quoted.
Use the helper as a complete predicate:

```sql
where {{ in_filter("orders.country", country) }}
```

### `between_filter`

Accepts a `date_range` parameter. `all` renders `TRUE`; a selected range
renders the equivalent of:

```sql
"created_at" >= '2026-06-01'
AND "created_at" < (CAST('2026-06-30' AS DATE) + INTERVAL 1 DAY)
```

The interval includes every timestamp on the end date. A non-`all` value
without both `start` and `end` is a runtime query error.

### `dimension`

Accepts a `dimension` parameter and emits the quoted `field` belonging to the
selected allowlisted choice. With the enabled `none` value, it emits `''`.

The helper must be followed immediately by `AS alias`; the alias may be a
simple identifier or a double-quoted identifier:

```sql
select
  date_trunc('month', created_at) as month,
  {{ dimension(breakdown) }} as breakdown,
  sum(revenue) as revenue
from orders
group by month, breakdown
```

An alias may be repeated among dimension helpers in the same SQL block when
every occurrence uses the same dimension parameter. This supports matching
result columns in separate CTEs or `UNION ALL` branches:

```sql
select {{ dimension(breakdown) }} as breakdown, revenue
from actuals
union all
select {{ dimension(breakdown) }} as breakdown, revenue
from forecast
```

The same alias cannot be shared by different dimension parameters in one SQL
block because its parameter binding would be ambiguous. Components always
reference this stable alias rather than the currently selected source field.
When a chart uses it in `group` or `color`, motor can derive a dynamic legend
title from the parameter and selected choice.

### `param`

Accepts a scalar parameter and substitutes a safe DuckDB SQL literal while
registering the parameter dependency on the SQL block:

| Parameter type | Requirement | Rendered SQL |
| --- | --- | --- |
| `number` | always allowed | Integer values render parenthesized (`(12)`, `(-5)`) so unary minus cannot form `--` and integer arguments such as `range(...)` or `LIMIT` keep integer type. Non-integer values render as `CAST(0.05 AS DOUBLE)`. |
| `boolean` | always allowed | `TRUE` or `FALSE`. |
| `select` | `allow_all: false`, and `options.include_null: false` when source-backed | Escaped string literal (`'tiered'`), numeric literal (`(12)` / `CAST(0.5 AS DOUBLE)`), or `TRUE`/`FALSE`. |

`multiselect`, `date_range`, `dimension`, `select` with `allow_all: true`, and
source-backed `select` with `options.include_null: true` are rejected by
`param()` at build time.

```sql
select
  m.month_idx,
  metrics.revenue * (1 + {{ param(uplift) }}) *
    case when {{ param(include_cannibalization) }} then 0.9 else 1.0 end as projected_revenue
from metrics
cross join range(1, {{ param(horizon_months) }} + 1) as m(month_idx)
where {{ param(pricing_mode) }} = 'tiered'
```

## Explicit filter scope

motor never rewrites arbitrary SQL or automatically appends `WHERE` clauses.
To apply one filter to several visualizations, put the helper in a shared view:

```sql
-- kind=view
select *
from orders
where {{ in_filter("country", country) }}
  and {{ between_filter("created_at", order_dates) }}
```

Make every affected final query read that view. Queries that read the raw
source remain unfiltered.

## Result-shaping rules

Components do not aggregate, sort, choose periods, or calculate business
metrics. SQL must return their required columns and desired row order.

- `BigValue` uses the first row only. Aggregate to one row or use explicit
  `ORDER BY ... LIMIT 1`.
- Comparison periods for `BigValue` must be joined or calculated into the same
  row as the current value.
- Charts expect one row per plotted observation.
- Cohort retention and heatmap cell values are calculated in SQL.
- `Table` preserves query row order and uses all returned columns unless
  `columns` is configured.

## Execution and reactivity

At startup motor:

1. loads source CSV/Parquet files into DuckDB;
2. loads static select/multiselect options;
3. determines queries required by top-level content and the first tab of each
   tab set;
4. executes each required dependency closure in topological order;
5. renders components.

When a parameter changes, only active final queries whose propagated dependency
set contains that parameter are scheduled. Stale results receive a loading
state. If another change arrives during execution, obsolete results are not
rendered and the latest state is scheduled.

Opening a hidden tab executes its required closure. Returning to previously
seen state can reuse the in-memory query cache.

## Error diagnostics

Build-time structural errors are reported by `motor validate` and `motor
build`. DuckDB errors happen in the browser because SQL executes there.

An affected component displays:

- query name;
- DuckDB error message;
- rendered SQL after helper expansion.

If a dependency failed, downstream blocks are skipped and list the failed
dependency names. The affected component also shows the original DuckDB error,
together with the kind and name of the root block (for example,
`view daily_sales`), but does not repeat that block's rendered SQL. Copy the
rendered SQL shown for a directly failing query into DuckDB when debugging value
types, casts, aggregation, or dialect issues.

## Browser SQL debugging

After a report with data sources finishes loading, it exposes
`window.motorDebug` in the browser developer console. The API uses a separate
DuckDB connection to the same in-memory database as the report.

| Method | Argument | Return value | Behavior |
| --- | --- | --- | --- |
| `sql(sql)` | non-empty SQL string | `Promise<Array<Record<string, unknown>>>` | Executes SQL against the loaded report database and returns normalized result rows. The promise rejects with the DuckDB error when execution fails. |
| `querySql(name)` | declared SQL-block name | string | Returns that block's SQL body after expanding helpers with the current parameter values. An unknown name throws an error. |
| `params()` | none | parameter-name/value mapping | Returns a clone of the report's current parameter values. Changing the returned object does not change the report. |
| `queries()` | none | array of `{name, kind}` records | Lists every declared SQL block in report order; `kind` is `view` or `query`. |

Browser consoles with top-level `await` can inspect arbitrary results directly:

```js
console.table(await motorDebug.sql(`
  select breakdown, count(*) as rows
  from promo_decision_activity
  group by 1
  order by rows desc
`))

motorDebug.querySql("promo_decision_activity")
motorDebug.params()
console.table(motorDebug.queries())
```

Source tables are available immediately after initialization. A Motor view is
available after its dependency closure has executed; a view used only by a
hidden tab may therefore require opening that tab first. Views are not
materialized, so selecting from one executes its current definition.

The debug connection is separate, but it shares database objects with the
report. Statements that modify or drop tables and views can break the running
report until the page is reloaded. They never change the source files or the
HTML artifact.
