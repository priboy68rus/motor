from pathlib import Path

import pytest

from motor.compiler import build_report, compile_report
from motor.errors import ReportValidationError


def write_report(tmp_path: Path, params_yaml: str, sql_body: str, components: str = "") -> Path:
    (tmp_path / "metrics.csv").write_text(
        "channel,revenue,orders\napp,1000,50\nweb,500,25\n",
        encoding="utf-8",
    )
    report = tmp_path / "report.md"
    report.write_text(
        f"""---
title: Financial Model
slug: financial-model
timezone: UTC
data:
  metrics:
    path: metrics.csv
params:
{params_yaml}
---
{sql_body}
{components}
""",
        encoding="utf-8",
    )
    return report


def test_what_if_params_compile_and_propagate_dependencies(tmp_path: Path) -> None:
    report = write_report(
        tmp_path,
        """  uplift:
    type: number
    label: Conversion uplift
    description: "A/B Q3, medium confidence"
    min: 0
    max: 0.2
    step: 0.005
    default: 0.05
    format: percent
  budget:
    type: number
    control: input
    min: 0
    default: 10000
    format: currency
    currency: rub
  include_cannibalization:
    type: boolean
    description: "Account for plan migration"
    default: false
  pricing_mode:
    type: select
    description: "Pricing tier structure"
    default: tiered
    choices:
      flat: Flat rate
      tiered: Tiered pricing
  horizon:
    type: select
    default: 12
    choices: [3, 6, 12]
""",
        """```sql name=projection kind=view
select
  m.month_idx,
  metrics.channel,
  metrics.revenue * (1 + {{ param(uplift) }}) - {{ param(budget) }} as projected_revenue,
  case when {{ param(include_cannibalization) }} then 0.9 else 1.0 end as factor,
  {{ param(pricing_mode) }} as mode
from metrics
cross join range(1, {{ param(horizon) }} + 1) as m(month_idx)
```
```sql name=summary kind=query
select month_idx, sum(projected_revenue * factor) as net_revenue
from projection
group by 1
order by 1
```
""",
        """<Filters params="uplift,budget,include_cannibalization,pricing_mode,horizon" placement="sidebar" />
<LineChart query="summary" x="month_idx" y="net_revenue" title="Forecast" />
""",
    )
    _, spec, _ = compile_report(report)

    assert spec["params"]["uplift"] == {
        "type": "number",
        "label": "Conversion uplift",
        "description": "A/B Q3, medium confidence",
        "default": 0.05,
        "control": "slider",
        "min": 0,
        "max": 0.2,
        "step": 0.005,
        "format": "percent",
    }
    assert spec["params"]["budget"] == {
        "type": "number",
        "default": 10000,
        "control": "input",
        "min": 0,
        "format": "currency",
        "currency": "RUB",
    }
    assert spec["params"]["include_cannibalization"] == {
        "type": "boolean",
        "description": "Account for plan migration",
        "default": False,
    }
    assert spec["params"]["pricing_mode"] == {
        "type": "select",
        "description": "Pricing tier structure",
        "default": "tiered",
        "empty_behavior": "none",
        "control": "auto",
        "allow_all": False,
        "choices": [
            {"value": "flat", "label": "Flat rate"},
            {"value": "tiered", "label": "Tiered pricing"},
        ],
    }
    assert spec["params"]["horizon"]["choices"] == [
        {"value": 3, "label": "3"},
        {"value": 6, "label": "6"},
        {"value": 12, "label": "12"},
    ]
    assert spec["queries"]["projection"]["depends_on"] == {
        "sources": ["metrics"],
        "params": ["budget", "horizon", "include_cannibalization", "pricing_mode", "uplift"],
        "queries": [],
    }
    assert spec["queries"]["summary"]["depends_on"] == {
        "sources": ["metrics"],
        "params": ["budget", "horizon", "include_cannibalization", "pricing_mode", "uplift"],
        "queries": ["projection"],
    }

    output_html = tmp_path / "model.html"
    build_report(report, output_html)
    html = output_html.read_text(encoding="utf-8")
    assert "motor-number-slider" in html
    assert "motor-toggle-track" in html
    assert "motor-param-description-tooltip" in html


@pytest.mark.parametrize(
    ("params_yaml", "message"),
    [
        ("  x:\n    type: number\n    min: 0\n    max: 10\n", "finite numeric default"),
        ("  x:\n    type: number\n    min: 0\n    max: 10\n    default: true\n", "finite numeric default"),
        ("  x:\n    type: number\n    default: 5\n", "control: slider must declare min and max"),
        ("  x:\n    type: number\n    min: 10\n    max: 10\n    default: 10\n", "min must be less than max"),
        ("  x:\n    type: number\n    min: 0\n    max: 10\n    default: 15\n", "less than or equal to max"),
        ("  x:\n    type: number\n    min: 0\n    max: 10\n    default: -1\n", "greater than or equal to min"),
        ("  x:\n    type: number\n    min: 0\n    max: 10\n    step: 0\n    default: 5\n", "positive finite number"),
        ("  x:\n    type: number\n    min: 0\n    max: 10\n    default: 5\n    currency: USD\n", "requires format: currency"),
        ("  x:\n    type: number\n    min: 0\n    max: 10\n    default: 5\n    format: currency\n    currency: US\n", "ISO 4217"),
        ("  x:\n    type: number\n    min: 0\n    max: 10\n    default: 5\n    control: radio\n", "number control must be slider or input"),
        ("  flag:\n    type: boolean\n", "boolean default"),
        ("  flag:\n    type: boolean\n    default: 'true'\n", "boolean default"),
        ("  flag:\n    type: boolean\n    default: 1\n", "boolean default"),
        ("  flag:\n    type: boolean\n    default: true\n    control: radio\n", "only select, multiselect, and number"),
        ("  flag:\n    type: boolean\n    default: true\n    description: '   '\n", "description must not be blank"),
        (
            "  mode:\n    type: select\n    default: flat\n    options:\n      source: metrics\n      column: channel\n    choices: [flat, tiered]\n",
            "cannot declare both options and choices",
        ),
        (
            "  mode:\n    type: select\n    default: flat\n    choices: []\n",
            "select choices must not be empty",
        ),
        (
            "  mode:\n    type: select\n    default: flat\n    choices: [flat, flat]\n",
            "duplicate value",
        ),
        (
            "  mode:\n    type: select\n    default: flat\n    choices: [all, flat]\n",
            "reserved value 'all'",
        ),
        (
            "  mode:\n    type: select\n    choices: [flat, tiered]\n",
            "must declare a non-all default",
        ),
        (
            "  mode:\n    type: select\n    default: other\n    choices: [flat, tiered]\n",
            "is not a declared choice",
        ),
        (
            "  channel:\n    type: select\n    options:\n      source: metrics\n      column: channel\n    min: 0\n",
            "only number parameters can declare",
        ),
    ],
)
def test_what_if_param_validation_errors(tmp_path: Path, params_yaml: str, message: str) -> None:
    report = write_report(
        tmp_path,
        params_yaml,
        "```sql name=q kind=query\nselect * from metrics\n```",
    )
    with pytest.raises(ReportValidationError, match=message):
        compile_report(report)


def test_description_supported_on_all_param_types(tmp_path: Path) -> None:
    report = write_report(
        tmp_path,
        """  channel:
    type: select
    description: "Sales channel"
    options:
      source: metrics
      column: channel
  channels:
    type: multiselect
    description: "Included channels"
    options:
      source: metrics
      column: channel
  period:
    type: date_range
    description: "Reporting window"
  breakdown:
    type: dimension
    description: "Grouping field"
    default: channel
    choices:
      channel:
        field: channel
  uplift:
    type: number
    description: "Expected lift"
    min: 0
    max: 1
    default: 0.1
  enabled:
    type: boolean
    description: "Toggle feature"
    default: true
""",
        "```sql name=q kind=query\nselect * from metrics\n```",
    )
    _, spec, _ = compile_report(report)
    for name in ("channel", "channels", "period", "breakdown", "uplift", "enabled"):
        assert spec["params"][name]["description"]


def test_param_helper_validation_for_select_and_unsupported_types(tmp_path: Path) -> None:
    # Source-backed select with allow_all: false and include_null: false is allowed in param()
    valid = write_report(
        tmp_path,
        """  benchmark:
    type: select
    allow_all: false
    default: app
    options:
      source: metrics
      column: channel
      include_null: false
""",
        "```sql name=q kind=query\nselect * from metrics where channel = {{ param(benchmark) }}\n```",
    )
    _, spec, _ = compile_report(valid)
    assert spec["queries"]["q"]["depends_on"]["params"] == ["benchmark"]

    # Source-backed select with allow_all: true is rejected
    bad_all = write_report(
        tmp_path,
        """  benchmark:
    type: select
    options:
      source: metrics
      column: channel
      include_null: false
""",
        "```sql name=q kind=query\nselect * from metrics where channel = {{ param(benchmark) }}\n```",
    )
    with pytest.raises(ReportValidationError, match="allow_all: false"):
        compile_report(bad_all)

    # Source-backed select with include_null: true (default) is rejected
    bad_null = write_report(
        tmp_path,
        """  benchmark:
    type: select
    allow_all: false
    default: app
    options:
      source: metrics
      column: channel
""",
        "```sql name=q kind=query\nselect * from metrics where channel = {{ param(benchmark) }}\n```",
    )
    with pytest.raises(ReportValidationError, match="options.include_null: false"):
        compile_report(bad_null)

    # Multiselect is rejected in param()
    bad_multi = write_report(
        tmp_path,
        """  channels:
    type: multiselect
    options:
      source: metrics
      column: channel
""",
        "```sql name=q kind=query\nselect {{ param(channels) }} from metrics\n```",
    )
    with pytest.raises(ReportValidationError, match="cannot use multiselect parameter"):
        compile_report(bad_multi)


def test_table_generators_allowed_with_source_dependency_and_strict_checks(tmp_path: Path) -> None:
    valid = write_report(
        tmp_path,
        """  months:
    type: number
    min: 1
    max: 24
    default: 12
""",
        """```sql name=forecast kind=query
select m.month_idx, s.step_idx, u.tier, metrics.revenue
from metrics
cross join RANGE (1, {{ param(months) }} + 1) as m(month_idx)
cross join generate_series(1, 3) as s(step_idx)
cross join unnest(['a', 'b']) as u(tier)
```
""",
    )
    _, spec, _ = compile_report(valid)
    assert spec["queries"]["forecast"]["depends_on"] == {
        "sources": ["metrics"],
        "params": ["months"],
        "queries": [],
    }

    # Bare relation named `range` without parentheses is still an unknown relation
    bare_range = write_report(
        tmp_path,
        "  flag:\n    type: boolean\n    default: true\n",
        "```sql name=q kind=query\nselect * from metrics join range on true\n```",
    )
    with pytest.raises(ReportValidationError, match="unknown relations: range"):
        compile_report(bare_range)

    # Disallowed table function like read_csv is still rejected
    disallowed_fn = write_report(
        tmp_path,
        "  flag:\n    type: boolean\n    default: true\n",
        "```sql name=q kind=query\nselect * from metrics join read_csv('other.csv') on true\n```",
    )
    with pytest.raises(ReportValidationError, match="unknown relations: read_csv"):
        compile_report(disallowed_fn)

    # Generator alone without reaching a configured data source is still rejected
    no_source = write_report(
        tmp_path,
        "  flag:\n    type: boolean\n    default: true\n",
        "```sql name=q kind=query\nselect * from range(1, 13)\n```",
    )
    with pytest.raises(ReportValidationError, match="does not depend on a configured data source"):
        compile_report(no_source)


def test_presets_compile_with_default_and_subset_components(tmp_path: Path) -> None:
    (tmp_path / "metrics.csv").write_text(
        "channel,revenue\napp,1000\nweb,500\n",
        encoding="utf-8",
    )
    report = tmp_path / "report.md"
    report.write_text(
        """---
title: Presets Model
slug: presets-model
timezone: UTC
data:
  metrics:
    path: metrics.csv
params:
  uplift:
    type: number
    min: 0
    max: 0.2
    default: 0.05
    format: percent
  include_cannibalization:
    type: boolean
    default: false
  pricing_mode:
    type: select
    default: tiered
    choices:
      flat: Flat rate
      tiered: Tiered pricing
  channel:
    type: multiselect
    options:
      source: metrics
      column: channel
  period:
    type: date_range
presets:
  conservative:
    label: Conservative
    description: "Downside assumptions"
    values:
      uplift: 0.02
      include_cannibalization: true
      pricing_mode: flat
  base:
    label: Base
    values:
      uplift: 0.05
      include_cannibalization: false
  optimistic:
    values:
      uplift: 0.15
      channel: [app]
      period:
        start: "2026-06-01"
        end: "2026-06-30"
---
```sql name=summary kind=query
select sum(revenue * (1 + {{ param(uplift) }})) as total
from metrics
where {{ in_filter("channel", channel) }}
```
<Presets placement="sidebar" title="Scenarios" />
<Presets presets="optimistic,base" title="Quick compare" />
<Filters params="uplift,include_cannibalization,pricing_mode,channel,period" placement="sidebar" />
<BigValue query="summary" value="total" title="Revenue" />
""",
        encoding="utf-8",
    )
    _, spec, _ = compile_report(report)
    assert spec["presets"] == {
        "conservative": {
            "label": "Conservative",
            "description": "Downside assumptions",
            "values": {
                "uplift": 0.02,
                "include_cannibalization": True,
                "pricing_mode": "flat",
            },
        },
        "base": {
            "label": "Base",
            "values": {
                "uplift": 0.05,
                "include_cannibalization": False,
            },
        },
        "optimistic": {
            "values": {
                "uplift": 0.15,
                "channel": ["app"],
                "period": {"start": "2026-06-01", "end": "2026-06-30"},
            },
        },
    }
    preset_components = [c for c in spec["components"] if c["type"] == "Presets"]
    assert preset_components[0]["props"] == {
        "placement": "sidebar",
        "title": "Scenarios",
        "presets": ["conservative", "base", "optimistic"],
    }
    assert preset_components[1]["props"] == {
        "placement": "content",
        "title": "Quick compare",
        "presets": ["optimistic", "base"],
    }

    output_html = tmp_path / "presets.html"
    build_report(report, output_html)
    html = output_html.read_text(encoding="utf-8")
    assert "motor-preset-button" in html


@pytest.mark.parametrize(
    ("presets_yaml", "component", "message"),
    [
        ("presets:\n  empty:\n    values: {}\n", '<Presets />', "preset values must not be empty"),
        (
            "presets:\n  bad:\n    description: '  '\n    values:\n      uplift: 0.05\n",
            "<Presets />",
            "description must not be blank",
        ),
        (
            "presets:\n  bad:\n    values:\n      missing_param: 1\n",
            "<Presets />",
            "references undeclared parameter 'missing_param'",
        ),
        (
            "presets:\n  bad:\n    values:\n      uplift: 0.5\n",
            "<Presets />",
            "must be <= 0.2",
        ),
        (
            "presets:\n  bad:\n    values:\n      include_cannibalization: 'yes'\n",
            "<Presets />",
            "must be a boolean",
        ),
        (
            "presets:\n  bad:\n    values:\n      pricing_mode: unknown\n",
            "<Presets />",
            "is not a declared choice",
        ),
        (
            "presets:\n  bad:\n    values:\n      pricing_mode: all\n",
            "<Presets />",
            "when allow_all is false",
        ),
        (
            "presets:\n  bad:\n    values:\n      period:\n        start: '2026-06-30'\n        end: '2026-06-01'\n",
            "<Presets />",
            "must have start <= end",
        ),
        (
            "presets:\n  bad:\n    values:\n      period:\n        start: '2026-02-31'\n        end: '2026-03-01'\n",
            "<Presets />",
            "invalid ISO date",
        ),
        (
            "",
            "<Presets />",
            "requires at least one declared preset",
        ),
        (
            "presets:\n  base:\n    values:\n      uplift: 0.05\n",
            '<Presets presets="missing" />',
            "references undeclared presets: missing",
        ),
        (
            "presets:\n  base:\n    values:\n      uplift: 0.05\n",
            '<Presets placement="top" />',
            "Presets placement must be one of: content, sidebar",
        ),
    ],
)
def test_presets_validation_errors(
    tmp_path: Path, presets_yaml: str, component: str, message: str
) -> None:
    (tmp_path / "metrics.csv").write_text("channel,revenue\napp,1000\n", encoding="utf-8")
    report = tmp_path / "report.md"
    report.write_text(
        f"""---
title: Presets Errors
slug: presets-errors
timezone: UTC
data:
  metrics:
    path: metrics.csv
params:
  uplift:
    type: number
    min: 0
    max: 0.2
    default: 0.05
  include_cannibalization:
    type: boolean
    default: false
  pricing_mode:
    type: select
    default: tiered
    choices: [flat, tiered]
  period:
    type: date_range
{presets_yaml}
---
```sql name=q kind=query
select * from metrics
```
{component}
""",
        encoding="utf-8",
    )
    with pytest.raises(ReportValidationError, match=message):
        compile_report(report)

