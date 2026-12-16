import { paramValueIsDefault } from "./filterContext";
import type { ParamOptions, ParamSpec, ParamValues, PresetSpec, ReportSpec } from "./types";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const NULL_TOKEN = "~null";
const EMPTY_TOKEN = "~none";

function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function encodeScalarToken(value: unknown): string {
  if (value === null) return NULL_TOKEN;
  const text = String(value);
  return text.startsWith("~") ? `~${text}` : text;
}

function unescapeScalarToken(raw: string): string {
  return raw.startsWith("~~") ? raw.slice(1) : raw;
}

function matchAllowedOption(
  raw: string,
  allowed: readonly unknown[],
  includeNull: boolean,
): { matched: true; value: unknown } | { matched: false } {
  if (raw === NULL_TOKEN) {
    if (includeNull && allowed.some((item) => item === null)) {
      return { matched: true, value: null };
    }
    return { matched: false };
  }
  const text = unescapeScalarToken(raw);
  for (const option of allowed) {
    if (typeof option === "string" && option === text) {
      return { matched: true, value: option };
    }
  }
  for (const option of allowed) {
    if (option !== null && option !== undefined && String(option) === text) {
      return { matched: true, value: option };
    }
  }
  return { matched: false };
}

function allowedSelectValues(
  name: string,
  param: ParamSpec,
  options: ParamOptions,
): readonly unknown[] {
  if (Array.isArray(param.choices)) {
    return param.choices.map((choice) => choice.value);
  }
  return options[name] ?? [];
}

export function presetIsActive(
  spec: ReportSpec,
  preset: PresetSpec,
  values: ParamValues,
): boolean {
  const entries = Object.entries(preset.values);
  if (entries.length === 0) return false;
  return entries.every(([paramName, presetValue]) => {
    const param = spec.params[paramName];
    if (!param) return false;
    return paramValueIsDefault({ ...param, default: presetValue }, values[paramName]);
  });
}

export function encodeParamsToHash(spec: ReportSpec, values: ParamValues): string {
  const search = new URLSearchParams();
  for (const [name, param] of Object.entries(spec.params)) {
    const value = values[name];
    if (paramValueIsDefault(param, value)) continue;
    if (param.type === "number") {
      if (typeof value === "number" && Number.isFinite(value)) {
        search.set(name, String(Object.is(value, -0) ? 0 : value));
      }
    } else if (param.type === "boolean") {
      if (typeof value === "boolean") {
        search.set(name, value ? "true" : "false");
      }
    } else if (param.type === "dimension") {
      if (typeof value === "string") search.set(name, value);
    } else if (param.type === "date_range") {
      if (value === "all") {
        search.set(name, "all");
      } else if (value && typeof value === "object") {
        const range = value as { start?: unknown; end?: unknown };
        if (typeof range.start === "string" && typeof range.end === "string") {
          search.set(name, `${range.start}..${range.end}`);
        }
      }
    } else if (param.type === "select") {
      if (value === "all") {
        search.set(name, "all");
      } else if (value !== undefined) {
        search.set(name, encodeScalarToken(value));
      }
    } else if (param.type === "multiselect") {
      if (value === "all") {
        search.set(name, "all");
      } else if (Array.isArray(value)) {
        if (value.length === 0) {
          search.set(name, EMPTY_TOKEN);
        } else {
          for (const item of value) {
            search.append(name, encodeScalarToken(item));
          }
        }
      }
    }
  }
  return search.toString();
}

export function decodeParamsFromHash(
  hash: string,
  spec: ReportSpec,
  options: ParamOptions,
): ParamValues {
  const trimmed = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!trimmed) return {};
  const search = new URLSearchParams(trimmed);
  const overrides: ParamValues = {};

  for (const [name, param] of Object.entries(spec.params)) {
    const rawValues = search.getAll(name);
    if (rawValues.length === 0) continue;
    const raw = rawValues[0]!;

    if (param.type === "number") {
      if (raw.trim() === "") continue;
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) continue;
      if (typeof param.min === "number" && parsed < param.min) continue;
      if (typeof param.max === "number" && parsed > param.max) continue;
      overrides[name] = Object.is(parsed, -0) ? 0 : parsed;
    } else if (param.type === "boolean") {
      if (raw === "true") overrides[name] = true;
      else if (raw === "false") overrides[name] = false;
    } else if (param.type === "dimension") {
      if (raw === "none") {
        if (param.allow_none) overrides[name] = "none";
      } else if (param.choices && !Array.isArray(param.choices) && raw in param.choices) {
        overrides[name] = raw;
      }
    } else if (param.type === "date_range") {
      if (raw === "all") {
        overrides[name] = "all";
      } else {
        const parts = raw.split("..");
        if (
          parts.length === 2 &&
          isValidIsoDate(parts[0]!) &&
          isValidIsoDate(parts[1]!) &&
          parts[0]! <= parts[1]!
        ) {
          overrides[name] = { start: parts[0]!, end: parts[1]! };
        }
      }
    } else if (param.type === "select") {
      if (raw === "all") {
        if (param.allow_all !== false) overrides[name] = "all";
        continue;
      }
      const allowed = allowedSelectValues(name, param, options);
      const includeNull = !Array.isArray(param.choices) && param.options?.include_null !== false;
      const matched = matchAllowedOption(raw, allowed, includeNull);
      if (matched.matched) overrides[name] = matched.value;
    } else if (param.type === "multiselect") {
      if (rawValues.length === 1 && raw === "all") {
        overrides[name] = "all";
        continue;
      }
      if (rawValues.length === 1 && raw === EMPTY_TOKEN) {
        overrides[name] = [];
        continue;
      }
      const allowed = options[name] ?? [];
      const includeNull = param.options?.include_null !== false;
      const seen = new Set<string>();
      const resolved: unknown[] = [];
      for (const token of rawValues) {
        const matched = matchAllowedOption(token, allowed, includeNull);
        if (!matched.matched) continue;
        const key = JSON.stringify(matched.value);
        if (seen.has(key)) continue;
        seen.add(key);
        resolved.push(matched.value);
      }
      if (resolved.length > 0) overrides[name] = resolved;
    }
  }
  return overrides;
}

export function readWindowHash(): string {
  if (typeof window === "undefined") return "";
  return window.location.hash ?? "";
}

export function writeWindowHash(encoded: string): void {
  if (typeof window === "undefined") return;
  const current = window.location.hash.startsWith("#")
    ? window.location.hash.slice(1)
    : window.location.hash;
  if (current === encoded) return;
  const nextUrl = `${window.location.pathname}${window.location.search}${encoded ? `#${encoded}` : ""}`;
  try {
    window.history.replaceState(null, "", nextUrl);
  } catch {
    // Sandboxed or restricted origins may forbid history.replaceState.
  }
}
