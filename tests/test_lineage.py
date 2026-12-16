from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

import pytest

from motor.compiler import build_report, compile_report
from motor.errors import ReportValidationError
from motor.inspect import inspect_artifact
from motor.lineage import filter_lineage_graph
from motor.parser import parse_report


def _write_csv(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")


def _write_basic_data(tmp_path: Path) -> None:
    _write_csv(
        tmp_path / "orders.csv",
        "order_id,country,revenue,created_at\n"
        "1,DE,100,2026-06-01\n"
        "2,FR,200,2026-06-02\n",
    )
    _write_csv(
        tmp_path / "targets.csv",
        "country,target\n"
        "DE,150\n"
        "FR,250\n",
    )


def test_source_shorthand_and_metadata_fields(tmp_path: Path) -> None:
    _write_basic_data(tmp_path)
    report = tmp_path / "report.md"
    report.write_text(
        """---
title: Lineage Metadata
slug: lineage-metadata
timezone: UTC
data:
  orders:
    path: ./orders.csv
    label: Raw Orders
    description: Daily order transactions from DWH
  targets: ./targets.csv
---

```sql name=summary kind=query
select count(*) as n from orders join targets using (country)
```

<BigValue query="summary" value="n" />
<Lineage />
""",
        encoding="utf-8",
    )

    manifest, report_spec, _sources = compile_report(
        report, built_at=datetime(2026, 6, 3, tzinfo=timezone.utc)
    )
    assert report_spec["data"]["orders"]["label"] == "Raw Orders"
    assert report_spec["data"]["orders"]["description"] == "Daily order transactions from DWH"
    assert report_spec["data"]["targets"] == {"path": "./targets.csv"}

    manifest_sources = {s["name"]: s for s in manifest["sources"]}
    assert manifest_sources["orders"]["label"] == "Raw Orders"
    assert manifest_sources["orders"]["description"] == "Daily order transactions from DWH"
    assert "label" not in manifest_sources["targets"]
    assert "description" not in manifest_sources["targets"]

    nodes = {node["id"]: node for node in manifest["lineage"]["nodes"]}
    assert nodes["source:orders"]["label"] == "Raw Orders"
    assert nodes["source:orders"]["description"] == "Daily order transactions from DWH"
    assert nodes["source:orders"]["rows"] == 2
    assert nodes["source:orders"]["columns"] == 4
    assert nodes["source:targets"]["label"] == "Targets"
    assert "description" not in nodes["source:targets"]


@pytest.mark.parametrize(
    ("data_yaml", "match"),
    [
        ("  orders: '   '\n", "value must not be blank"),
        ("  orders:\n    path: ./orders.csv\n    label: '   '\n", "value must not be blank"),
        ("  orders:\n    path: ./orders.csv\n    description: ''\n", "String should have at least 1 character"),
        ("  orders:\n    path: ./orders.csv\n    unknown: yes\n", "Extra inputs are not permitted"),
    ],
)
def test_source_metadata_validation_rejects_invalid_values(
    tmp_path: Path, data_yaml: str, match: str
) -> None:
    _write_basic_data(tmp_path)
    report = tmp_path / "report.md"
    report.write_text(
        f"""---
title: Bad Source
slug: bad-source
data:
{data_yaml}---
""",
        encoding="utf-8",
    )
    with pytest.raises(ReportValidationError, match=match):
        parse_report(report)


def test_sql_block_metadata_parsing_and_validation(tmp_path: Path) -> None:
    _write_basic_data(tmp_path)
    report = tmp_path / "report.md"
    report.write_text(
        """---
title: SQL Metadata
slug: sql-metadata
timezone: UTC
data:
  orders: ./orders.csv
---

```sql name=filtered_orders kind=view label="Filtered orders" description="Active rows" lineage=true
select * from orders
```

```sql name=helper_view kind=view lineage=false
select * from filtered_orders
```

```sql name=revenue_summary kind=query label="Revenue summary" description="Total revenue"
select sum(revenue) as revenue from helper_view
```

<BigValue query="revenue_summary" value="revenue" />
""",
        encoding="utf-8",
    )
    parsed = parse_report(report)
    assert parsed.queries["filtered_orders"].label == "Filtered orders"
    assert parsed.queries["filtered_orders"].description == "Active rows"
    assert parsed.queries["filtered_orders"].lineage is True
    assert parsed.queries["helper_view"].lineage is False
    assert parsed.queries["revenue_summary"].label == "Revenue summary"


@pytest.mark.parametrize(
    ("fence_header", "match"),
    [
        ('```sql name=q kind=query lineage=maybe', "invalid lineage"),
        ('```sql name=q kind=query label="   "', "label must not be empty"),
        ('```sql name=q kind=query description=""', "description must not be empty"),
        ('```sql name=q kind=query unknown=1', "invalid or duplicate SQL block option"),
        ('```sql name=q kind=query label="A" label="B"', "invalid or duplicate SQL block option"),
    ],
)
def test_sql_block_metadata_rejects_invalid_options(
    tmp_path: Path, fence_header: str, match: str
) -> None:
    _write_basic_data(tmp_path)
    report = tmp_path / "report.md"
    report.write_text(
        f"""---
title: Bad SQL
slug: bad-sql
data:
  orders: ./orders.csv
---

{fence_header}
select * from orders
```
""",
        encoding="utf-8",
    )
    with pytest.raises(ReportValidationError, match=match):
        parse_report(report)


def test_lineage_component_validation_and_template_support(tmp_path: Path) -> None:
    _write_basic_data(tmp_path)
    report = tmp_path / "report.md"
    report.write_text(
        """---
title: Lineage Component
slug: lineage-component
timezone: UTC
data:
  orders: ./orders.csv
---

```sql name=base_view kind=view
select * from orders
```

```sql name=summary kind=query
select sum(revenue) as revenue from base_view
```

<Template name="compact_lineage" component="Lineage" include_params="false" show_sql="false" />
<Lineage template="compact_lineage" title="Model graph" root="base_view" />
<Lineage placement="sidebar" />
<BigValue query="summary" value="revenue" />
""",
        encoding="utf-8",
    )
    parsed = parse_report(report)
    lineage_components = [c for c in parsed.components if c.type == "Lineage"]
    assert len(lineage_components) == 2
    assert lineage_components[0].props == {
        "include_params": False,
        "show_sql": False,
        "title": "Model graph",
        "root": "base_view",
        "placement": "content",
    }
    assert lineage_components[1].props == {
        "include_params": True,
        "show_sql": True,
        "placement": "sidebar",
    }


@pytest.mark.parametrize(
    ("component_tag", "match"),
    [
        ('<Lineage query="summary" />', "unsupported attributes: query"),
        ('<Lineage include_params="yes" />', "include_params must be true or false"),
        ('<Lineage show_sql="1" />', "show_sql must be true or false"),
        ('<Lineage title="   " />', "Lineage title must not be empty"),
        ('<Lineage root="missing_sql" />', "unknown root SQL block"),
        ('<Lineage root="hidden_view" />', "cannot use hidden SQL block"),
        ('<Lineage root="not-valid" />', "must be a valid SQL block identifier"),
        ('<Lineage placement="footer" />', "Lineage placement must be one of"),
    ],
)
def test_lineage_component_rejects_invalid_attributes(
    tmp_path: Path, component_tag: str, match: str
) -> None:
    _write_basic_data(tmp_path)
    report = tmp_path / "report.md"
    report.write_text(
        f"""---
title: Bad Lineage
slug: bad-lineage
data:
  orders: ./orders.csv
---

```sql name=hidden_view kind=view lineage=false
select * from orders
```

```sql name=summary kind=query
select sum(revenue) as revenue from hidden_view
```

{component_tag}
<BigValue query="summary" value="revenue" />
""",
        encoding="utf-8",
    )
    with pytest.raises(ReportValidationError, match=match):
        parse_report(report)


def test_lineage_graph_labels_direct_edges_and_excludes_non_data_components(
    tmp_path: Path,
) -> None:
    _write_basic_data(tmp_path)
    report = tmp_path / "report.md"
    report.write_text(
        """---
title: Full Lineage Graph
slug: full-lineage-graph
timezone: UTC
data:
  orders:
    path: ./orders.csv
    label: Orders Table
  targets: ./targets.csv
params:
  country:
    type: multiselect
    default: all
    options:
      source: orders
      column: country
  uplift:
    type: number
    label: Revenue uplift
    description: Assumed uplift ratio
    default: 0.1
    min: 0
    max: 0.5
  unused_flag:
    type: boolean
    default: false
presets:
  high:
    values:
      uplift: 0.25
---

<DataStatus />
<VersionBadge />
<LoadingMetrics />
<Filters params="country,uplift" />
<Presets />
<Text text="Context note" />
<Link title="Home" href="./index.html" />
<Lineage />

```sql name=filtered_orders kind=view
select * from orders where {{ in_filter("country", country) }}
```

```sql name=projected_orders kind=view label="Projected orders"
select country, revenue * (1 + {{ param(uplift) }}) as projected
from filtered_orders
```

```sql name=country_totals kind=query label="Country totals"
select p.country, sum(p.projected) as revenue, max(t.target) as target
from projected_orders p
join targets t using (country)
group by 1
```

<Tabs>
  <Tab title="Summary">
    <Row>
      <BigValue id="kpi_rev" query="country_totals" value="revenue" title="Total Revenue" />
      <Table id="tbl_rev" query="country_totals" />
      <Spacer />
    </Row>
  </Tab>
  <Tab title="Charts">
    <BarChart id="bar_rev" query="country_totals" x="country" y="revenue" />
  </Tab>
</Tabs>
""",
        encoding="utf-8",
    )

    manifest, _spec, _sources = compile_report(
        report, built_at=datetime(2026, 6, 3, tzinfo=timezone.utc)
    )
    lineage = manifest["lineage"]
    nodes = {node["id"]: node for node in lineage["nodes"]}
    edges = {(edge["from"], edge["to"]) for edge in lineage["edges"]}

    # Only data-bound components are included.
    component_nodes = [n for n in lineage["nodes"] if n["kind"] == "component"]
    assert [n["name"] for n in component_nodes] == ["kpi_rev", "tbl_rev", "bar_rev"]

    # Label fallback rules.
    assert nodes["source:orders"]["label"] == "Orders Table"
    assert nodes["source:targets"]["label"] == "Targets"
    assert nodes["param:country"]["label"] == "Country"
    assert nodes["param:uplift"]["label"] == "Revenue uplift"
    assert nodes["param:uplift"]["description"] == "Assumed uplift ratio"
    assert nodes["view:filtered_orders"]["label"] == "Filtered orders"
    assert nodes["view:projected_orders"]["label"] == "Projected orders"
    assert nodes["query:country_totals"]["label"] == "Country totals"
    assert nodes["component:kpi_rev"]["label"] == "Total Revenue"
    assert nodes["component:kpi_rev"]["tab"] == "Summary"
    assert nodes["component:tbl_rev"]["label"] == "Table · Country totals"
    assert nodes["component:tbl_rev"]["tab"] == "Summary"
    assert nodes["component:bar_rev"]["label"] == "BarChart · Country totals"
    assert nodes["component:bar_rev"]["tab"] == "Charts"

    # Direct edges only (no redundant source:orders -> view:projected_orders or param:country -> query:country_totals).
    assert ("source:orders", "view:filtered_orders") in edges
    assert ("param:country", "view:filtered_orders") in edges
    assert ("view:filtered_orders", "view:projected_orders") in edges
    assert ("param:uplift", "view:projected_orders") in edges
    assert ("view:projected_orders", "query:country_totals") in edges
    assert ("source:targets", "query:country_totals") in edges
    assert ("query:country_totals", "component:kpi_rev") in edges
    assert ("source:orders", "view:projected_orders") not in edges
    assert ("param:country", "query:country_totals") not in edges

    # Transitive depends_on_params preserved on every SQL & component node.
    assert nodes["view:filtered_orders"]["depends_on_params"] == ["country"]
    assert nodes["view:projected_orders"]["depends_on_params"] == ["country", "uplift"]
    assert nodes["query:country_totals"]["depends_on_params"] == ["country", "uplift"]
    assert nodes["component:kpi_rev"]["depends_on_params"] == ["country", "uplift"]


def test_lineage_collapses_hidden_blocks_transitively(tmp_path: Path) -> None:
    _write_basic_data(tmp_path)
    report = tmp_path / "report.md"
    report.write_text(
        """---
title: Hidden Blocks
slug: hidden-blocks
timezone: UTC
data:
  orders: ./orders.csv
  targets: ./targets.csv
params:
  country:
    type: multiselect
    default: all
    options:
      source: orders
      column: country
  uplift:
    type: number
    default: 0.1
    min: 0
    max: 1
---

```sql name=v_visible kind=view
select * from orders
```

```sql name=v_hidden_1 kind=view lineage=false
select * from v_visible where {{ in_filter("country", country) }}
```

```sql name=v_hidden_2 kind=view lineage=false
select country, revenue * (1 + {{ param(uplift) }}) as revenue
from v_hidden_1
join targets using (country)
```

```sql name=q_visible kind=query
select country, sum(revenue) as revenue from v_hidden_2 group by 1
```

```sql name=q_hidden kind=query lineage=false
select sum(revenue) as total from v_hidden_1
```

<Table id="tbl_main" query="q_visible" />
<BigValue id="kpi_hidden_q" query="q_hidden" value="total" />
""",
        encoding="utf-8",
    )

    manifest, _spec, _sources = compile_report(
        report, built_at=datetime(2026, 6, 3, tzinfo=timezone.utc)
    )
    lineage = manifest["lineage"]
    node_ids = {node["id"] for node in lineage["nodes"]}
    nodes = {node["id"]: node for node in lineage["nodes"]}
    edges = {(edge["from"], edge["to"]) for edge in lineage["edges"]}

    # Hidden blocks are omitted from visible nodes.
    assert "view:v_hidden_1" not in node_ids
    assert "view:v_hidden_2" not in node_ids
    assert "query:q_hidden" not in node_ids

    # All incoming edges of chained hidden views redirect cleanly to q_visible.
    assert ("view:v_visible", "query:q_visible") in edges
    assert ("param:country", "query:q_visible") in edges
    assert ("param:uplift", "query:q_visible") in edges
    assert ("source:targets", "query:q_visible") in edges
    assert ("query:q_visible", "component:tbl_main") in edges

    # Hidden query redirects incoming dependencies directly to its bound component.
    assert ("view:v_visible", "component:kpi_hidden_q") in edges
    assert ("param:country", "component:kpi_hidden_q") in edges

    # Transitive depends_on_params stays intact despite hidden blocks.
    assert nodes["query:q_visible"]["depends_on_params"] == ["country", "uplift"]
    assert nodes["component:tbl_main"]["depends_on_params"] == ["country", "uplift"]
    assert nodes["component:kpi_hidden_q"]["depends_on_params"] == ["country"]


def test_filter_lineage_graph_by_root_view_and_query(tmp_path: Path) -> None:
    _write_basic_data(tmp_path)
    report = tmp_path / "report.md"
    report.write_text(
        """---
title: Root Subgraph
slug: root-subgraph
timezone: UTC
data:
  orders: ./orders.csv
  targets: ./targets.csv
params:
  country:
    type: multiselect
    default: all
    options:
      source: orders
      column: country
---

```sql name=v_orders kind=view
select * from orders where {{ in_filter("country", country) }}
```

```sql name=q_orders kind=query
select sum(revenue) as revenue from v_orders
```

```sql name=q_targets kind=query
select sum(target) as target from targets
```

<BigValue id="kpi_orders" query="q_orders" value="revenue" />
<BigValue id="kpi_targets" query="q_targets" value="target" />
""",
        encoding="utf-8",
    )

    manifest, _spec, _sources = compile_report(
        report, built_at=datetime(2026, 6, 3, tzinfo=timezone.utc)
    )
    full = manifest["lineage"]

    sub_view = filter_lineage_graph(full, root="v_orders")
    assert {n["id"] for n in sub_view["nodes"]} == {
        "source:orders",
        "param:country",
        "view:v_orders",
        "query:q_orders",
        "component:kpi_orders",
    }

    sub_query = filter_lineage_graph(full, root="q_targets")
    assert {n["id"] for n in sub_query["nodes"]} == {
        "source:targets",
        "query:q_targets",
        "component:kpi_targets",
    }


def test_build_and_inspect_embed_lineage_in_manifest(tmp_path: Path) -> None:
    _write_basic_data(tmp_path)
    report = tmp_path / "report.md"
    report.write_text(
        """---
title: Build Lineage
slug: build-lineage
timezone: UTC
data:
  orders: ./orders.csv
---

```sql name=summary kind=query
select sum(revenue) as revenue from orders
```

<BigValue query="summary" value="revenue" />
<Lineage title="Data flow" />
""",
        encoding="utf-8",
    )
    out = tmp_path / "report.html"
    build_report(report, out)
    inspected = inspect_artifact(out)
    assert "lineage" in inspected
    assert any(node["id"] == "query:summary" for node in inspected["lineage"]["nodes"])
