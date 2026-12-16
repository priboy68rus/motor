import assert from "node:assert/strict";
import test from "node:test";

import { BoundedCache } from "./boundedCache";
import {
  clampNumberParam,
  effectiveSliderStep,
  numberInputAdornment,
  toCanonicalNumber,
  toDisplayNumber,
} from "./numberParam";
import type { ParamSpec } from "./types";

test("percent number params convert between canonical ratios and display percentages without float drift", () => {
  const param: ParamSpec = {
    type: "number",
    min: 0,
    max: 0.2,
    step: 0.005,
    default: 0.07,
    format: "percent",
  };
  assert.equal(toDisplayNumber(param, 0.07), 7);
  assert.equal(toDisplayNumber(param, 0.005), 0.5);
  assert.equal(toCanonicalNumber(param, 7), 0.07);
  assert.equal(toCanonicalNumber(param, 5.5), 0.055);
  assert.equal(numberInputAdornment(param), "%");
});

test("number param clamping and default slider steps behave cleanly", () => {
  const bounded: ParamSpec = { type: "number", min: -10, max: 10, default: 0 };
  assert.equal(clampNumberParam(bounded, 25), 10);
  assert.equal(clampNumberParam(bounded, -50), -10);
  assert.equal(Object.is(clampNumberParam(bounded, -0), 0), true);
  assert.equal(effectiveSliderStep(bounded), 1);

  const percentDefaultStep: ParamSpec = {
    type: "number",
    min: 0,
    max: 0.5,
    default: 0.1,
    format: "percent",
  };
  assert.equal(effectiveSliderStep(percentDefaultStep), 0.01);

  const fractionalRange: ParamSpec = {
    type: "number",
    min: 0,
    max: 1,
    default: 0.25,
  };
  assert.equal(effectiveSliderStep(fractionalRange), 0.01);
});

test("BoundedCache evicts the least recently used entry when full", () => {
  const cache = new BoundedCache<string, number>(2);
  cache.set("a", 1);
  cache.set("b", 2);
  assert.equal(cache.get("a"), 1);
  cache.set("c", 3);
  assert.equal(cache.size, 2);
  assert.equal(cache.get("b"), undefined);
  assert.equal(cache.get("a"), 1);
  assert.equal(cache.get("c"), 3);
});
