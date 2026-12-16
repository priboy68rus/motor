from __future__ import annotations

from collections import defaultdict, deque
from typing import Any

from motor.models import LayoutItem, ParsedReport, SourcePassport


def humanize_name(name: str) -> str:
    text = name.replace("_", " ").strip()
    if not text:
        return name
    return text[0].upper() + text[1:]


def _component_tabs(layout: list[LayoutItem]) -> dict[str, str]:
    tabs: dict[str, str] = {}

    def visit(items: list[LayoutItem], tab_title: str | None = None) -> None:
        for item in items:
            if item.type == "tabs":
                for tab in item.tabs:
                    visit(tab.layout, tab.title)
            elif item.type == "row":
                if tab_title is not None:
                    for component_id in item.components:
                        tabs[component_id] = tab_title
            elif item.type == "component" and item.component is not None:
                if tab_title is not None:
                    tabs[item.component] = tab_title

    visit(layout)
    return tabs


def build_lineage_graph(
    parsed: ParsedReport,
    sources: list[SourcePassport],
) -> dict[str, Any]:
    passports = {source.name: source for source in sources}
    component_tabs = _component_tabs(parsed.layout)
    query_labels = {
        name: query.label or humanize_name(name)
        for name, query in parsed.queries.items()
    }
    sql_node_ids = {
        name: f"{query.kind}:{name}" for name, query in parsed.queries.items()
    }

    nodes: list[dict[str, Any]] = []
    for name, source_config in parsed.config.data.items():
        node: dict[str, Any] = {
            "id": f"source:{name}",
            "kind": "source",
            "name": name,
            "label": source_config.label or humanize_name(name),
        }
        if source_config.description:
            node["description"] = source_config.description
        passport = passports.get(name)
        if passport is not None:
            node["file_name"] = passport.file_name
            node["source_format"] = passport.source_format
            node["rows"] = passport.rows
            node["columns"] = passport.columns
        nodes.append(node)

    for name, param_config in parsed.config.params.items():
        node = {
            "id": f"param:{name}",
            "kind": "param",
            "name": name,
            "label": param_config.label or humanize_name(name),
            "param_type": param_config.type,
        }
        if param_config.description:
            node["description"] = param_config.description
        nodes.append(node)

    for name, query in parsed.queries.items():
        if not query.lineage:
            continue
        node = {
            "id": sql_node_ids[name],
            "kind": query.kind,
            "name": name,
            "label": query_labels[name],
            "depends_on_params": list(query.depends_on.params),
        }
        if query.description:
            node["description"] = query.description
        nodes.append(node)

    for component in parsed.components:
        if component.query is None:
            continue
        raw_title = component.props.get("title")
        label = (
            raw_title
            if isinstance(raw_title, str) and raw_title.strip()
            else f"{component.type} · {query_labels[component.query]}"
        )
        node = {
            "id": f"component:{component.id}",
            "kind": "component",
            "name": component.id,
            "label": label,
            "component_type": component.type,
            "query": component.query,
            "depends_on_params": list(parsed.queries[component.query].depends_on.params),
        }
        tab_title = component_tabs.get(component.id)
        if tab_title:
            node["tab"] = tab_title
        nodes.append(node)

    incoming: dict[str, set[str]] = defaultdict(set)
    outgoing: dict[str, set[str]] = defaultdict(set)

    def add_edge(source_id: str, target_id: str) -> None:
        if source_id == target_id:
            return
        outgoing[source_id].add(target_id)
        incoming[target_id].add(source_id)

    for name, query in parsed.queries.items():
        target_id = sql_node_ids[name]
        direct = query.direct_depends_on
        for source_name in direct.sources:
            add_edge(f"source:{source_name}", target_id)
        for param_name in direct.params:
            add_edge(f"param:{param_name}", target_id)
        for dep_query in direct.queries:
            add_edge(sql_node_ids[dep_query], target_id)

    for component in parsed.components:
        if component.query is None:
            continue
        add_edge(sql_node_ids[component.query], f"component:{component.id}")

    hidden_ids = [
        sql_node_ids[name]
        for name, query in parsed.queries.items()
        if not query.lineage
    ]
    for hidden_id in hidden_ids:
        preds = list(incoming.pop(hidden_id, set()))
        succs = list(outgoing.pop(hidden_id, set()))
        for pred in preds:
            outgoing[pred].discard(hidden_id)
        for succ in succs:
            incoming[succ].discard(hidden_id)
        for pred in preds:
            for succ in succs:
                add_edge(pred, succ)

    node_order = {node["id"]: index for index, node in enumerate(nodes)}
    edge_pairs: list[tuple[str, str]] = []
    for source_id, targets in outgoing.items():
        if source_id not in node_order:
            continue
        for target_id in targets:
            if target_id not in node_order:
                continue
            edge_pairs.append((source_id, target_id))
    edge_pairs.sort(key=lambda pair: (node_order[pair[0]], node_order[pair[1]]))

    return {
        "nodes": nodes,
        "edges": [{"from": source_id, "to": target_id} for source_id, target_id in edge_pairs],
    }


def filter_lineage_graph(lineage: dict[str, Any], *, root: str) -> dict[str, Any]:
    nodes = lineage.get("nodes", [])
    edges = lineage.get("edges", [])
    root_node = next(
        (
            node
            for node in nodes
            if node.get("kind") in {"view", "query"} and node.get("name") == root
        ),
        None,
    )
    if root_node is None:
        return {"nodes": [], "edges": []}

    root_id = str(root_node["id"])
    incoming: dict[str, list[str]] = defaultdict(list)
    outgoing: dict[str, list[str]] = defaultdict(list)
    for edge in edges:
        source_id = str(edge["from"])
        target_id = str(edge["to"])
        outgoing[source_id].append(target_id)
        incoming[target_id].append(source_id)

    keep: set[str] = {root_id}
    up_queue: deque[str] = deque([root_id])
    while up_queue:
        current = up_queue.popleft()
        for pred in incoming.get(current, ()):
            if pred not in keep:
                keep.add(pred)
                up_queue.append(pred)

    down_queue: deque[str] = deque([root_id])
    while down_queue:
        current = down_queue.popleft()
        for succ in outgoing.get(current, ()):
            if succ not in keep:
                keep.add(succ)
                down_queue.append(succ)

    return {
        "nodes": [node for node in nodes if node["id"] in keep],
        "edges": [
            edge
            for edge in edges
            if edge["from"] in keep and edge["to"] in keep
        ],
    }
