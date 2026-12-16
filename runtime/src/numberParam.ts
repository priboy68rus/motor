import type { ParamSpec } from "./types";
import { formatValue } from "./valueFormatting";

function decimalPlaces(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const text = value.toString().toLowerCase();
  if (text.includes("e-")) {
    const [mantissa = "", exp = "0"] = text.split("e-");
    const frac = mantissa.split(".")[1]?.length ?? 0;
    return frac + Number(exp);
  }
  return text.split(".")[1]?.length ?? 0;
}

export function roundToDecimals(value: number, decimals: number): number {
  const factor = 10 ** Math.max(0, Math.min(12, decimals));
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function numberDisplayScale(param: ParamSpec): number {
  return param.format === "percent" ? 100 : 1;
}

export function effectiveSliderStep(param: ParamSpec): number {
  if (typeof param.step === "number" && Number.isFinite(param.step) && param.step > 0) {
    return param.step;
  }
  const min = param.min;
  const max = param.max;
  if (typeof min !== "number" || typeof max !== "number" || max <= min) {
    return param.format === "percent" ? 0.01 : 1;
  }
  if (param.format === "percent") {
    return max - min <= 1 ? 0.01 : roundToDecimals((max - min) / 100, 4);
  }
  const defaultNumber = typeof param.default === "number" ? param.default : min;
  if (
    Number.isInteger(min) &&
    Number.isInteger(max) &&
    Number.isInteger(defaultNumber) &&
    max - min >= 2
  ) {
    return 1;
  }
  return roundToDecimals((max - min) / 100, 6) || 0.01;
}

export function numberPrecision(param: ParamSpec): {
  canonicalDecimals: number;
  displayDecimals: number;
} {
  const scale = numberDisplayScale(param);
  const step =
    typeof param.step === "number" && Number.isFinite(param.step) && param.step > 0
      ? param.step
      : param.control !== "input"
        ? effectiveSliderStep(param)
        : undefined;
  if (step !== undefined) {
    const canonicalDecimals = decimalPlaces(step);
    const displayStep = roundToDecimals(step * scale, Math.max(0, canonicalDecimals + 2));
    const displayDecimals = decimalPlaces(displayStep);
    return {
      canonicalDecimals: Math.max(canonicalDecimals, scale === 100 ? displayDecimals + 2 : displayDecimals),
      displayDecimals,
    };
  }
  return scale === 100
    ? { canonicalDecimals: 6, displayDecimals: 4 }
    : { canonicalDecimals: 6, displayDecimals: 6 };
}

export function toDisplayNumber(param: ParamSpec, canonical: number): number {
  const scale = numberDisplayScale(param);
  const { displayDecimals } = numberPrecision(param);
  return roundToDecimals(canonical * scale, Math.max(displayDecimals, decimalPlaces(canonical) + 2));
}

export function toCanonicalNumber(param: ParamSpec, display: number): number {
  const scale = numberDisplayScale(param);
  const { canonicalDecimals } = numberPrecision(param);
  const raw = display / scale;
  const displayPlaces = decimalPlaces(display);
  const decimals = Math.max(canonicalDecimals, scale === 100 ? displayPlaces + 2 : displayPlaces);
  return roundToDecimals(raw, decimals);
}

export function clampNumberParam(param: ParamSpec, canonical: number): number {
  let clamped = canonical;
  if (typeof param.min === "number" && clamped < param.min) clamped = param.min;
  if (typeof param.max === "number" && clamped > param.max) clamped = param.max;
  return Object.is(clamped, -0) ? 0 : clamped;
}

export function numberInputAdornment(param: ParamSpec): string | undefined {
  if (param.format === "percent") return "%";
  if (param.format === "currency") {
    const currency = param.currency ?? "USD";
    try {
      const symbol = new Intl.NumberFormat(undefined, {
        style: "currency",
        currency,
      })
        .formatToParts(0)
        .find((part) => part.type === "currency")?.value;
      return symbol || currency;
    } catch {
      return currency;
    }
  }
  return undefined;
}

export function formatNumberParamValue(param: ParamSpec, value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  if (param.format === "percent") {
    const display = toDisplayNumber(param, value);
    const decimals = Math.max(1, Math.min(4, decimalPlaces(display)));
    return new Intl.NumberFormat(undefined, {
      style: "percent",
      maximumFractionDigits: decimals,
    }).format(value);
  }
  return formatValue(value, {
    format: param.format,
    currency: param.currency,
  });
}
