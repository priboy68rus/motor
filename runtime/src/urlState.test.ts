import assert from "node:assert/strict";
import test from "node:test";

import type { ParamOptions, ParamValues, ReportSpec } from "./types";
import { decodeParamsFromHash, encodeParamsToHash, presetIsActive } from "./urlState";

const spec: ReportSpec = {
  report: { title: "Model", slug: "model", timezone: "UTC" },
  theme: { accent: "blue" },
  body: "",
  data: {},
  params: {
    uplift: { type: "number", min: 0, max: 0.2, default: 0.05, format: "percent" },
    flag: { type: "boolean", default: false },
    mode: {
      type: "select",
      default: "tiered",
      allow_all: false,
      choices: [
        { value: "flat", label: "Flat" },
        { value: "tiered", label: "Tiered" },
      ],
    },
    horizon: {
      type: "select",
      default: 12,
      allow_all: false,
      choices: [
        { value: 3, label: "3" },
        { value: 6, label: "6" },
        { value: 12, label: "12" },
      ],
    },
    region: {
      type: "select",
      default: "all",
      allow_all: true,
      options: { source: "orders", column: "region", include_null: true },
    },
    country: {
      type: "multiselect",
      default: "all",
      empty_behavior: "none",
      options: { source: "orders", column: "country", include_null: true },
    },
    period: { type: "date_range", default: "all" },
    breakdown: {
      type: "dimension",
      default: "region",
      allow_none: true,
      choices: {
        region: { field: "region", label: "Region" },
        channel: { field: "channel", label: "Channel" },
      },
    },
  },
  presets: {
    base: {
      label: "Base",
      values: { uplift: 0.05, flag: false },
    },
    aggressive: {
      label: "Aggressive",
      values: { uplift: 0.15, flag: true, country: ["DE", "FR"] },
    },
  },
  queries: {},
  components: [],
};

const options: ParamOptions = {
  region: ["EU", "US", null],
  country: ["DE", "FR", "~special", null],
};

function defaultValues(): ParamValues {
  return Object.fromEntries(
    Object.entries(spec.params).map(([name, param]) => [name, param.default]),
  );
}

test("encodeParamsToHash omits defaults and roundtrips every supported parameter type", () => {
  assert.equal(encodeParamsToHash(spec, defaultValues()), "");

  const modified: ParamValues = {
    ...defaultValues(),
    uplift: 0.12,
    flag: true,
    mode: "flat",
    horizon: 6,
    region: null,
    country: ["DE", "~special", null],
    period: { start: "2026-06-01", end: "2026-06-30" },
    breakdown: "none",
  };
  const encoded = encodeParamsToHash(spec, modified);
  assert.ok(encoded.includes("uplift=0.12"));
  assert.ok(encoded.includes("flag=true"));
  assert.ok(encoded.includes("horizon=6"));
  assert.ok(encoded.includes("period=2026-06-01..2026-06-30"));

  const decoded = decodeParamsFromHash(`#${encoded}`, spec, options);
  assert.deepEqual(decoded, {
    uplift: 0.12,
    flag: true,
    mode: "flat",
    horizon: 6,
    region: null,
    country: ["DE", "~special", null],
    period: { start: "2026-06-01", end: "2026-06-30" },
    breakdown: "none",
  });
});

test("multiselect empty selection roundtrips distinctly from default all", () => {
  const modified: ParamValues = { ...defaultValues(), country: [] };
  const encoded = encodeParamsToHash(spec, modified);
  assert.equal(encoded, "country=%7Enone");
  assert.deepEqual(decodeParamsFromHash(encoded, spec, options), { country: [] });
});

test("decodeParamsFromHash ignores unknown parameters and invalid or out-of-range values", () => {
  const decoded = decodeParamsFromHash(
    "#unknown=1&uplift=0.99&flag=yes&mode=all&horizon=99&region=MARS&period=2026-02-31..2026-03-01&breakdown=bad",
    spec,
    options,
  );
  assert.deepEqual(decoded, {});

  const reversedRange = decodeParamsFromHash("#period=2026-06-30..2026-06-01", spec, options);
  assert.deepEqual(reversedRange, {});
});

test("presetIsActive checks partial preset values and ignores unrelated params", () => {
  const values: ParamValues = {
    ...defaultValues(),
    region: "EU",
  };
  assert.equal(presetIsActive(spec, spec.presets!.base!, values), true);
  assert.equal(presetIsActive(spec, spec.presets!.aggressive!, values), false);

  const aggressiveValues: ParamValues = {
    ...values,
    uplift: 0.15,
    flag: true,
    country: ["FR", "DE"],
  };
  assert.equal(presetIsActive(spec, spec.presets!.aggressive!, aggressiveValues), true);
  assert.equal(presetIsActive(spec, spec.presets!.base!, aggressiveValues), false);

  const tweaked: ParamValues = { ...aggressiveValues, uplift: 0.14 };
  assert.equal(presetIsActive(spec, spec.presets!.aggressive!, tweaked), false);
});
