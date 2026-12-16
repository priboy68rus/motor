import assert from "node:assert/strict";
import test from "node:test";

import { renderQueryTemplate } from "./queryTemplates";
import type { ParamSpec, QuerySpec } from "./types";

const query: QuerySpec = {
  kind: "query",
  sql_template: 'select * from events where {{ in_filter("country", country) }}',
  depends_on: { sources: ["events"], params: ["country"], queries: [] },
  dimension_bindings: {},
};

function render(value: unknown, overrides: Partial<ParamSpec> = {}): string {
  const param: ParamSpec = {
    type: "multiselect",
    default: "all",
    empty_behavior: "none",
    options: {
      source: "events",
      column: "country",
      include_null: true,
      null_label: "(Null)",
    },
    ...overrides,
  };
  return renderQueryTemplate(query, { country: param }, { country: value });
}

test("in_filter renders a selected NULL as IS NULL", () => {
  assert.equal(render(null), 'select * from events where "country" IS NULL');
});

test("in_filter combines concrete and NULL multiselect values", () => {
  assert.equal(
    render(["DE", null, "FR"]),
    'select * from events where ("country" IN (\'DE\', \'FR\') OR "country" IS NULL)',
  );
});

test("in_filter retains All and empty-selection behavior", () => {
  assert.equal(render("all"), "select * from events where TRUE");
  assert.equal(render([]), "select * from events where FALSE");
  assert.equal(
    render([], { empty_behavior: "all" }),
    "select * from events where TRUE",
  );
});

test("include_null false treats null as an empty selection", () => {
  assert.equal(
    render(null, {
      options: { source: "events", column: "country", include_null: false },
    }),
    "select * from events where FALSE",
  );
  assert.equal(
    render(["DE", null], {
      options: { source: "events", column: "country", include_null: false },
    }),
    'select * from events where "country" IN (\'DE\')',
  );
});

test("dimension renders repeated aliases in union branches", () => {
  const dimensionQuery: QuerySpec = {
    kind: "query",
    sql_template:
      "select {{ dimension(breakdown) }} as breakdown from first_source " +
      "union all " +
      "select {{ dimension(breakdown) }} as breakdown from second_source",
    depends_on: {
      sources: ["first_source", "second_source"],
      params: ["breakdown"],
      queries: [],
    },
    dimension_bindings: { breakdown: "breakdown" },
  };
  const dimensionParam: ParamSpec = {
    type: "dimension",
    default: "country",
    choices: { country: { field: "country" } },
  };

  assert.equal(
    renderQueryTemplate(
      dimensionQuery,
      { breakdown: dimensionParam },
      { breakdown: "country" },
    ),
    'select "country" as breakdown from first_source ' +
      'union all select "country" as breakdown from second_source',
  );
});

test("param renders integers, floats, negatives, booleans, and static select values safely", () => {
  const modelQuery: QuerySpec = {
    kind: "query",
    sql_template:
      "select -{{ param(offset) }} as neg, {{ param(uplift) }} as lift, " +
      "{{ param(flag) }} as flag, {{ param(mode) }} as mode, {{ param(months) }} as m " +
      "from metrics",
    depends_on: {
      sources: ["metrics"],
      params: ["offset", "uplift", "flag", "mode", "months"],
      queries: [],
    },
    dimension_bindings: {},
  };
  const params: Record<string, ParamSpec> = {
    offset: { type: "number", default: -5, min: -10, max: 10 },
    uplift: { type: "number", default: 0.05, min: 0, max: 0.2, format: "percent" },
    flag: { type: "boolean", default: true },
    mode: {
      type: "select",
      default: "o'clock",
      allow_all: false,
      choices: [{ value: "o'clock", label: "O'Clock" }],
    },
    months: {
      type: "select",
      default: 12,
      allow_all: false,
      choices: [{ value: 12, label: "12" }],
    },
  };

  assert.equal(
    renderQueryTemplate(modelQuery, params, {
      offset: -5,
      uplift: 0.05,
      flag: false,
      mode: "o'clock",
      months: 12,
    }),
    "select -(-5) as neg, CAST(0.05 AS DOUBLE) as lift, " +
      "FALSE as flag, 'o''clock' as mode, (12) as m from metrics",
  );
  assert.equal(
    renderQueryTemplate(
      { ...modelQuery, sql_template: "select {{ param(offset) }} from metrics" },
      params,
      { offset: -0 },
    ),
    "select (0) from metrics",
  );
});

test("param rejects invalid runtime values and select with allow_all enabled", () => {
  const paramQuery: QuerySpec = {
    kind: "query",
    sql_template: "select {{ param(x) }} from metrics",
    depends_on: { sources: ["metrics"], params: ["x"], queries: [] },
    dimension_bindings: {},
  };

  assert.throws(
    () =>
      renderQueryTemplate(
        paramQuery,
        { x: { type: "number", default: 1 } },
        { x: Number.NaN },
      ),
    /finite number/,
  );
  assert.throws(
    () =>
      renderQueryTemplate(
        paramQuery,
        { x: { type: "boolean", default: true } },
        { x: "true" },
      ),
    /boolean/,
  );
  assert.throws(
    () =>
      renderQueryTemplate(
        paramQuery,
        { x: { type: "select", default: "all", allow_all: true } },
        { x: "a" },
      ),
    /allow_all: false/,
  );
  assert.throws(
    () =>
      renderQueryTemplate(
        paramQuery,
        { x: { type: "select", default: "a", allow_all: false } },
        { x: null },
      ),
    /concrete scalar/,
  );
});
