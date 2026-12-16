from __future__ import annotations

from datetime import date, datetime
import math
import re
from typing import Any, Literal
from urllib.parse import urlparse
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


def navigation_href(value: str) -> str:
    message = "must be a relative URL or an absolute http(s) URL"
    if any(ord(char) < 32 or ord(char) == 127 or char == "\\" for char in value):
        raise ValueError(message)
    value = value.strip()
    if not value or value.startswith("//"):
        raise ValueError(message)
    parsed = urlparse(value)
    if parsed.scheme and (parsed.scheme not in {"http", "https"} or not parsed.hostname):
        raise ValueError(message)
    return value


class FreshnessConfig(StrictModel):
    data_time_column: str | None = None
    processed_time_column: str | None = None
    max_lag_hours: float | None = Field(default=None, gt=0)


class DataSourceConfig(StrictModel):
    path: str = Field(min_length=1)
    freshness: FreshnessConfig | None = None
    label: str | None = Field(default=None, min_length=1)
    description: str | None = Field(default=None, min_length=1)

    @model_validator(mode="before")
    @classmethod
    def normalize_shorthand(cls, value: Any) -> Any:
        if isinstance(value, str):
            return {"path": value}
        return value

    @field_validator("path", "label", "description")
    @classmethod
    def text_fields_must_not_be_blank(cls, value: str | None) -> str | None:
        if value is not None and not value.strip():
            raise ValueError("value must not be blank")
        return value


class UpdateCheckConfig(StrictModel):
    endpoint: str = Field(min_length=1)
    distribution_url: str | None = Field(default=None, min_length=1)
    channel_url: str | None = Field(default=None, min_length=1)

    @field_validator("endpoint", "distribution_url", "channel_url")
    @classmethod
    def url_must_be_http_or_https(cls, value: str | None) -> str | None:
        if value is None:
            return value
        parsed = urlparse(value)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValueError("must be an absolute http(s) URL")
        return value

    @model_validator(mode="after")
    def normalize_distribution_url(self) -> "UpdateCheckConfig":
        if self.distribution_url is None and self.channel_url is None:
            raise ValueError("update_check must declare distribution_url")
        if self.distribution_url is not None and self.channel_url is not None:
            raise ValueError(
                "update_check must declare distribution_url or channel_url, not both"
            )
        if self.distribution_url is None:
            self.distribution_url = self.channel_url
            self.channel_url = None
        return self


ThemeAccent = Literal[
    "blue",
    "violet",
    "teal",
    "green",
    "amber",
    "coral",
    "rose",
    "graphite",
    "samokat",
    "kuper",
    "terracotta",
    "eucalyptus",
]


class ThemeConfig(StrictModel):
    accent: ThemeAccent = "blue"


class ParamOptions(StrictModel):
    source: str
    column: str
    include_null: bool = True
    null_label: str = Field(default="(Null)", min_length=1)


class DimensionChoice(StrictModel):
    label: str | None = Field(default=None, min_length=1)
    field: str = Field(pattern=r"^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$")


class SelectChoice(StrictModel):
    value: str | int | float
    label: str = Field(min_length=1)


def _is_finite_number(value: Any) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
    )


def _is_static_choice_scalar(value: Any) -> bool:
    if isinstance(value, bool) or value is None:
        return False
    if isinstance(value, str):
        return len(value) > 0
    return _is_finite_number(value)


def _choice_key(value: str | int | float) -> tuple[str, str | int | float]:
    if isinstance(value, str):
        return ("str", value)
    return ("num", float(value))


def _normalize_select_choices(raw: Any) -> list[SelectChoice]:
    entries: list[SelectChoice] = []
    if isinstance(raw, dict):
        if not raw:
            raise ValueError("select choices must not be empty")
        for key, label in raw.items():
            if not _is_static_choice_scalar(key):
                raise ValueError(
                    "select choice values must be non-empty strings or finite numbers"
                )
            if key == "all":
                raise ValueError("select choice value cannot use reserved value 'all'")
            if not isinstance(label, str) or not label.strip():
                raise ValueError("select choice labels must be non-empty strings")
            entries.append(SelectChoice(value=key, label=label))
    elif isinstance(raw, list):
        if not raw:
            raise ValueError("select choices must not be empty")
        for item in raw:
            if isinstance(item, SelectChoice):
                choice = item
            elif isinstance(item, dict):
                choice = SelectChoice.model_validate(item)
            elif _is_static_choice_scalar(item):
                choice = SelectChoice(value=item, label=str(item))
            else:
                raise ValueError(
                    "select choices list entries must be non-empty strings, finite numbers, "
                    "or {value, label} objects"
                )
            if not _is_static_choice_scalar(choice.value):
                raise ValueError(
                    "select choice values must be non-empty strings or finite numbers"
                )
            if choice.value == "all":
                raise ValueError("select choice value cannot use reserved value 'all'")
            if not choice.label.strip():
                raise ValueError("select choice labels must be non-empty strings")
            entries.append(choice)
    else:
        raise ValueError("select choices must be a non-empty list or value-to-label mapping")

    seen: set[tuple[str, str | int | float]] = set()
    for entry in entries:
        key = _choice_key(entry.value)
        if key in seen:
            raise ValueError(f"select choices contain duplicate value {entry.value!r}")
        seen.add(key)
    return entries


class ParamConfig(StrictModel):
    type: Literal["select", "multiselect", "date_range", "dimension", "number", "boolean"]
    label: str | None = Field(default=None, min_length=1)
    description: str | None = Field(default=None, min_length=1)
    default: Any = "all"
    empty_behavior: Literal["all", "none"] | None = None
    control: Literal["auto", "checkboxes", "radio", "dropdown", "slider", "input"] | None = None
    options: ParamOptions | None = None
    choices: Any = None
    allow_none: bool | None = None
    allow_all: bool | None = None
    min: Any = None
    max: Any = None
    step: Any = None
    format: Literal["number", "percent", "currency"] | None = None
    currency: str | None = Field(default=None, min_length=1)

    @field_validator("description")
    @classmethod
    def description_must_not_be_blank(cls, value: str | None) -> str | None:
        if value is not None and not value.strip():
            raise ValueError("description must not be blank")
        return value

    @model_validator(mode="after")
    def validate_options(self) -> "ParamConfig":
        if self.type not in {"select", "multiselect"} and self.options is not None:
            raise ValueError(f"{self.type} parameters cannot declare options")
        if self.type not in {"select", "multiselect"} and self.empty_behavior is not None:
            raise ValueError(f"{self.type} parameters cannot declare empty_behavior")
        if self.type not in {"select", "multiselect", "number"} and self.control is not None:
            raise ValueError("only select, multiselect, and number parameters can declare control")
        if self.type == "select" and self.control not in {None, "auto", "radio", "dropdown"}:
            raise ValueError("select control must be auto, radio, or dropdown")
        if self.type == "multiselect" and self.control not in {None, "auto", "checkboxes", "dropdown"}:
            raise ValueError("multiselect control must be auto, checkboxes, or dropdown")
        if self.type == "number" and self.control not in {None, "slider", "input"}:
            raise ValueError("number control must be slider or input")
        if self.type not in {"dimension", "select"} and self.choices is not None:
            raise ValueError("only dimension and select parameters can declare choices")
        if self.type != "dimension" and self.allow_none is not None:
            raise ValueError("only dimension parameters can declare allow_none")
        if self.type != "select" and self.allow_all is not None:
            raise ValueError("only select parameters can declare allow_all")
        if self.type != "number" and any(
            field is not None
            for field in (self.min, self.max, self.step, self.format, self.currency)
        ):
            raise ValueError(
                "only number parameters can declare min, max, step, format, or currency"
            )

        if self.type == "multiselect":
            if self.options is None:
                raise ValueError("multiselect parameters must declare options")
            if self.empty_behavior is None:
                self.empty_behavior = "none"
            if (
                not self.options.include_null
                and (
                    self.default is None
                    or (
                        isinstance(self.default, list)
                        and any(value is None for value in self.default)
                    )
                )
            ):
                raise ValueError("null defaults require options.include_null: true")
            if self.control is None:
                self.control = "auto"

        if self.type == "select":
            if self.options is not None and self.choices is not None:
                raise ValueError("select parameters cannot declare both options and choices")
            if self.options is None and self.choices is None:
                raise ValueError("select parameters must declare options or choices")
            if self.empty_behavior is None:
                self.empty_behavior = "none"
            if self.options is not None:
                if not self.options.include_null and self.default is None:
                    raise ValueError("null defaults require options.include_null: true")
                if self.control is None:
                    self.control = "dropdown"
                self.allow_all = True if self.allow_all is None else bool(self.allow_all)
                if not self.allow_all and (
                    "default" not in self.model_fields_set or self.default == "all"
                ):
                    raise ValueError("select with allow_all: false must declare a non-all default")
            else:
                normalized_choices = _normalize_select_choices(self.choices)
                self.choices = normalized_choices
                if self.control is None:
                    self.control = "auto"
                self.allow_all = False if self.allow_all is None else bool(self.allow_all)
                if not self.allow_all:
                    if "default" not in self.model_fields_set or self.default == "all":
                        raise ValueError(
                            "select with allow_all: false must declare a non-all default"
                        )
                if self.default != "all":
                    if not _is_static_choice_scalar(self.default):
                        raise ValueError(
                            f"select default {self.default!r} is not a declared choice"
                        )
                    choice_keys = {_choice_key(choice.value) for choice in normalized_choices}
                    if _choice_key(self.default) not in choice_keys:
                        raise ValueError(
                            f"select default {self.default!r} is not a declared choice"
                        )

        if self.type == "dimension":
            if not isinstance(self.choices, dict) or not self.choices:
                raise ValueError("dimension parameters must declare choices")
            validated_choices: dict[str, DimensionChoice] = {}
            for name, raw_choice in self.choices.items():
                if not isinstance(name, str) or not name.isidentifier() or name == "none":
                    raise ValueError(
                        "dimension choice names must be identifiers and cannot use reserved name 'none'"
                    )
                validated_choices[name] = (
                    raw_choice
                    if isinstance(raw_choice, DimensionChoice)
                    else DimensionChoice.model_validate(raw_choice)
                )
            self.choices = validated_choices
            self.allow_none = bool(self.allow_none)
            if "default" not in self.model_fields_set:
                raise ValueError("dimension parameters must declare default")
            if not isinstance(self.default, str):
                raise ValueError("dimension parameter default must be a choice name or 'none'")
            if self.default == "none":
                if not self.allow_none:
                    raise ValueError("dimension default 'none' requires allow_none: true")
            elif self.default not in self.choices:
                raise ValueError(f"dimension default {self.default!r} is not a declared choice")

        if self.type == "number":
            if "default" not in self.model_fields_set or not _is_finite_number(self.default):
                raise ValueError("number parameters must declare a finite numeric default")
            if self.control is None:
                self.control = "slider"
            if self.min is not None and not _is_finite_number(self.min):
                raise ValueError("number min must be a finite number")
            if self.max is not None and not _is_finite_number(self.max):
                raise ValueError("number max must be a finite number")
            if self.step is not None and (not _is_finite_number(self.step) or self.step <= 0):
                raise ValueError("number step must be a positive finite number")
            if self.control == "slider" and (self.min is None or self.max is None):
                raise ValueError("number parameters with control: slider must declare min and max")
            if self.min is not None and self.max is not None and self.min >= self.max:
                raise ValueError("number min must be less than max")
            if self.min is not None and self.default < self.min:
                raise ValueError("number default must be greater than or equal to min")
            if self.max is not None and self.default > self.max:
                raise ValueError("number default must be less than or equal to max")
            if self.format is None:
                self.format = "number"
            if self.format == "currency":
                code = (self.currency or "USD").upper()
                if not re.fullmatch(r"[A-Z]{3}", code):
                    raise ValueError("number currency must be a three-letter ISO 4217 code")
                self.currency = code
            elif self.currency is not None:
                raise ValueError("number currency requires format: currency")

        if self.type == "boolean":
            if "default" not in self.model_fields_set or not isinstance(self.default, bool):
                raise ValueError("boolean parameters must declare a boolean default")

        return self


class PresetConfig(StrictModel):
    label: str | None = Field(default=None, min_length=1)
    description: str | None = Field(default=None, min_length=1)
    values: dict[str, Any]

    @field_validator("description")
    @classmethod
    def description_must_not_be_blank(cls, value: str | None) -> str | None:
        if value is not None and not value.strip():
            raise ValueError("description must not be blank")
        return value

    @field_validator("values")
    @classmethod
    def values_must_not_be_empty(cls, value: dict[str, Any]) -> dict[str, Any]:
        if not value:
            raise ValueError("preset values must not be empty")
        return value


def _validate_iso_date(value: Any) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise ValueError("date_range bounds must be YYYY-MM-DD strings")
    try:
        date.fromisoformat(value)
    except ValueError as exc:
        raise ValueError(f"invalid ISO date {value!r}") from exc
    return value


def _validate_param_value(
    preset_name: str, param_name: str, param: ParamConfig, value: Any
) -> None:
    if param.type == "number":
        if not _is_finite_number(value):
            raise ValueError(
                f"preset {preset_name!r} value for number parameter {param_name!r} "
                "must be a finite number"
            )
        if param.min is not None and value < param.min:
            raise ValueError(
                f"preset {preset_name!r} value for {param_name!r} must be >= {param.min}"
            )
        if param.max is not None and value > param.max:
            raise ValueError(
                f"preset {preset_name!r} value for {param_name!r} must be <= {param.max}"
            )
        return

    if param.type == "boolean":
        if not isinstance(value, bool):
            raise ValueError(
                f"preset {preset_name!r} value for boolean parameter {param_name!r} "
                "must be a boolean"
            )
        return

    if param.type == "dimension":
        if not isinstance(value, str):
            raise ValueError(
                f"preset {preset_name!r} value for dimension parameter {param_name!r} "
                "must be a choice name or 'none'"
            )
        if value == "none":
            if not param.allow_none:
                raise ValueError(
                    f"preset {preset_name!r} value 'none' for {param_name!r} "
                    "requires allow_none: true"
                )
        elif value not in param.choices:
            raise ValueError(
                f"preset {preset_name!r} value {value!r} for {param_name!r} "
                "is not a declared choice"
            )
        return

    if param.type == "date_range":
        if value == "all":
            return
        if not isinstance(value, dict) or set(value) != {"start", "end"}:
            raise ValueError(
                f"preset {preset_name!r} value for date_range parameter {param_name!r} "
                "must be 'all' or {start, end}"
            )
        start = _validate_iso_date(value["start"])
        end = _validate_iso_date(value["end"])
        if start > end:
            raise ValueError(
                f"preset {preset_name!r} date_range for {param_name!r} "
                "must have start <= end"
            )
        return

    if param.type == "select":
        if value == "all":
            if not param.allow_all:
                raise ValueError(
                    f"preset {preset_name!r} cannot set {param_name!r} to 'all' "
                    "when allow_all is false"
                )
            return
        if param.choices is not None:
            if not _is_static_choice_scalar(value):
                raise ValueError(
                    f"preset {preset_name!r} value {value!r} for {param_name!r} "
                    "is not a declared choice"
                )
            choice_keys = {_choice_key(choice.value) for choice in param.choices}
            if _choice_key(value) not in choice_keys:
                raise ValueError(
                    f"preset {preset_name!r} value {value!r} for {param_name!r} "
                    "is not a declared choice"
                )
            return
        if value is None:
            if param.options is not None and not param.options.include_null:
                raise ValueError(
                    f"preset {preset_name!r} null value for {param_name!r} "
                    "requires options.include_null: true"
                )
            return
        if isinstance(value, (list, dict)):
            raise ValueError(
                f"preset {preset_name!r} value for select parameter {param_name!r} "
                "must be a single scalar value"
            )
        return

    if param.type == "multiselect":
        if value == "all":
            return
        if not isinstance(value, list):
            raise ValueError(
                f"preset {preset_name!r} value for multiselect parameter {param_name!r} "
                "must be 'all' or a list of values"
            )
        for item in value:
            if item is None:
                if param.options is not None and not param.options.include_null:
                    raise ValueError(
                        f"preset {preset_name!r} null value for {param_name!r} "
                        "requires options.include_null: true"
                    )
            elif isinstance(item, (list, dict)):
                raise ValueError(
                    f"preset {preset_name!r} multiselect items for {param_name!r} "
                    "must be scalar values"
                )
        return


class ReportConfig(StrictModel):
    title: str = Field(min_length=1)
    slug: str = Field(pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
    back_href: str | None = None
    spec_version: str = "0.1.0"
    timezone: str | None = None
    theme: ThemeConfig = Field(default_factory=ThemeConfig)
    update_check: UpdateCheckConfig | None = None
    data: dict[str, DataSourceConfig] = Field(default_factory=dict)
    params: dict[str, ParamConfig] = Field(default_factory=dict)
    presets: dict[str, PresetConfig] = Field(default_factory=dict)

    @field_validator("back_href")
    @classmethod
    def validate_back_href(cls, value: str | None) -> str | None:
        return navigation_href(value) if value is not None else None

    @field_validator("data", "params", "presets")
    @classmethod
    def names_must_be_sql_identifiers(cls, value: dict[str, Any]) -> dict[str, Any]:
        for name in value:
            if not name.isidentifier():
                raise ValueError(f"{name!r} is not a valid identifier")
        return value

    @model_validator(mode="after")
    def validate_presets(self) -> "ReportConfig":
        for preset_name, preset in self.presets.items():
            for param_name, value in preset.values.items():
                if param_name not in self.params:
                    raise ValueError(
                        f"preset {preset_name!r} references undeclared parameter {param_name!r}"
                    )
                _validate_param_value(preset_name, param_name, self.params[param_name], value)
        return self

    @field_validator("timezone")
    @classmethod
    def timezone_must_be_iana_name(cls, value: str | None) -> str | None:
        if value is None:
            return value
        try:
            ZoneInfo(value)
        except ZoneInfoNotFoundError as exc:
            raise ValueError(f"unknown IANA timezone: {value}") from exc
        return value


class CheckResult(StrictModel):
    name: str
    status: Literal["passed", "warning"]
    message: str | None = None
    source: str | None = None


class SourcePassport(StrictModel):
    name: str
    label: str | None = None
    description: str | None = None
    source_format: Literal["csv", "parquet"]
    file_name: str
    file_size_bytes: int
    rows: int
    columns: int
    column_names: list[str]
    inferred_column_types: dict[str, str]
    sha256: str
    loaded_into_report_at: datetime
    data_min_at: datetime | None = None
    data_max_at: datetime | None = None
    data_time_granularity: Literal["date", "datetime"] | None = None
    processed_at: datetime | None = None
    processed_time_granularity: Literal["date", "datetime"] | None = None
    freshness_status: Literal["passed", "warning"] = "passed"


class ParsedReport(StrictModel):
    config: ReportConfig
    body: str
    source_sha256: str
    queries: dict[str, "QuerySpec"] = Field(default_factory=dict)
    components: list["ComponentSpec"] = Field(default_factory=list)
    layout: list["LayoutItem"] = Field(default_factory=list)


class QueryDependencies(StrictModel):
    sources: list[str] = Field(default_factory=list)
    params: list[str] = Field(default_factory=list)
    queries: list[str] = Field(default_factory=list)


class QuerySpec(StrictModel):
    name: str
    kind: Literal["view", "query"]
    label: str | None = None
    description: str | None = None
    lineage: bool = True
    sql_template: str
    depends_on: QueryDependencies = Field(default_factory=QueryDependencies)
    direct_depends_on: QueryDependencies = Field(default_factory=QueryDependencies)
    dimension_bindings: dict[str, str] = Field(default_factory=dict)


class ComponentSpec(StrictModel):
    id: str
    type: Literal[
        "Spacer",
        "Filters",
        "Presets",
        "Text",
        "Link",
        "DataStatus",
        "VersionBadge",
        "LoadingMetrics",
        "Lineage",
        "BigValue",
        "Table",
        "LineChart",
        "BarChart",
        "AreaChart",
        "ScatterChart",
        "Heatmap",
    ]
    query: str | None = None
    props: dict[str, Any] = Field(default_factory=dict)


class TabLayout(StrictModel):
    id: str
    title: str
    layout: list["LayoutItem"] = Field(default_factory=list)


class LayoutItem(StrictModel):
    type: Literal["component", "row", "tabs"]
    component: str | None = None
    components: list[str] = Field(default_factory=list)
    tabset_id: str | None = None
    tabs: list[TabLayout] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_shape(self) -> "LayoutItem":
        if self.type == "component":
            if (
                self.component is None
                or self.components
                or self.tabset_id is not None
                or self.tabs
            ):
                raise ValueError("component layout items require exactly one component")
        elif self.type == "row":
            if (
                self.component is not None
                or not self.components
                or self.tabset_id is not None
                or self.tabs
            ):
                raise ValueError("row layout items require one or more components")
        elif (
            self.component is not None
            or self.components
            or self.tabset_id is None
            or not self.tabs
        ):
            raise ValueError("tabs layout items require a tabset id and one or more tabs")
        return self


class CompiledSource(StrictModel):
    passport: SourcePassport
    encoded_data: str


class BuildResult(StrictModel):
    output_path: str
    artifact_id: str
    output_sha256: str
    warnings: list[str]
