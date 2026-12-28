# frozen_string_literal: true

# The single source of truth for "is this annotation valid under this labeling
# configuration". `call` returns a list of issues (`{ code:, severity:, path: }`)
# for the annotation's full state, skipping system shapes. It never raises: a
# config that fails `LabelingConfigSchema` (e.g. a backfilled one) is reported
# on as far as it can be.
#
# The required and format rules keep today's plugin behaviour
# (`requiredFullfilled` / `conformToformat` in each plugin's `SelectionPanel`),
# quirks included, so the server and the client agree:
#
#   - `""` (text) and `[]` (multi-select) count as filled;
#   - `maximum: 0` means no maximum, and a null `minimum` means 0;
#   - a multi-select's `maximum` defaults to the number of options;
#   - a property with an unknown type fails every format check.
#
# `type_mismatch` exists only here (the plugins don't check types).
module AnnotationValidator
  # Fixed severity per issue code.
  SEVERITIES = {
    unknown_tool: :error,
    unknown_category: :error,
    unknown_property: :error,
    type_mismatch: :error,
    unknown_option: :error,
    out_of_range: :error,
    missing_required: :error,
    hidden_value: :warning
  }.freeze

  # Whether a value matches a property type. An unknown type never matches.
  TYPE_CHECKS = {
    "text" => ->(value) { value.is_a?(String) },
    "integer" => ->(value) { value.is_a?(Integer) },
    "boolean" => ->(value) { [true, false].include?(value) },
    "single-select" => ->(value) { value.is_a?(String) },
    "multi-select" => ->(value) { value.is_a?(Array) && value.all? { |item| item.is_a?(String) } }
  }.freeze

  module_function

  # Validate an annotation against a config.
  #
  # @param annotation [Hash] `shape_type`, `category` and `properties`
  # @param config [Hash] the labeling configuration
  # @return [Array<Hash>] issues, each `{ code:, severity:, path: }`
  def call(annotation, config)
    shape_type = annotation[:shape_type]
    return [] if system_shape?(shape_type)

    config = symbolize(config)
    tool = config[shape_type.to_s.to_sym]
    return [issue(:unknown_tool, "shape_type")] unless tool.is_a?(Hash)

    issues = []
    values = tool[:values].is_a?(Array) ? tool[:values] : []
    definitions = tool[:properties].is_a?(Array) ? tool[:properties] : []
    annotation_properties = stringify_keys(annotation[:properties])

    category = annotation[:category]
    if category && !category_known?(category, values)
      issues << issue(:unknown_category, "category")
    end

    defined_ids = definitions.filter_map { |p| p[:id].to_s if p.is_a?(Hash) && p[:id] }
    annotation_properties.each_key do |key|
      issues << issue(:unknown_property, "properties.#{key}") unless defined_ids.include?(key)
    end

    definitions.each do |property|
      next unless property.is_a?(Hash) && property[:id]

      id = property[:id].to_s
      value = annotation_properties[id]
      filled = !value.nil?
      visible = property_visible?(property, annotation, annotation_properties)

      issues << issue(:hidden_value, "properties.#{id}") if filled && !visible

      if property[:required] && visible && !filled
        issues << issue(:missing_required, "properties.#{id}")
      end

      next unless filled

      # A value of the wrong type is reported once and its format checks are
      # skipped: the format validators assume the right type (e.g. a text's
      # length, an integer's comparison) and would raise on a mismatched value.
      unless type_ok?(value, property[:type])
        issues << issue(:type_mismatch, "properties.#{id}")
        next
      end

      format_issue_codes(value, property).each do |code|
        issues << issue(code, "properties.#{id}")
      end
    end

    issues
  end

  # Whether a list of issues contains an error (feeds `label_config_has_errors`).
  def errors?(issues)
    issues.any? { |issue| issue[:severity] == :error }
  end

  # ── Required / format rules (shared with the frontend host module) ─────────

  # Port of the plugins' `requiredFullfilled`: every required property is
  # present and conforms to its format.
  def required_fullfilled?(value, properties)
    value = stringify_keys(value)
    properties.select { |p| p[:required] }.all? do |property|
      property_value = value[property[:id].to_s]
      !property_value.nil? && conform_to_format?(property_value, property)
    end
  end

  # Port of the plugins' `conformToformat`: the value conforms to every format
  # key present on the property. A value of the wrong type fails before any
  # per-key validator runs (the validators assume the right type), and an unknown
  # type fails every format check.
  def conform_to_format?(value, property)
    return false unless type_ok?(value, property[:type])

    validator = FORMAT_VALIDATORS[property[:type].to_s]
    return false unless validator

    format = property[:format].is_a?(Hash) ? property[:format] : {}
    format.all? do |key, _value|
      fn = validator[key.to_s]
      fn.nil? || fn.call(value, format)
    end
  end

  # ── Internals ─────────────────────────────────────────────────────────────

  def issue(code, path)
    { code: code, severity: SEVERITIES.fetch(code), path: path }
  end

  def system_shape?(shape_type)
    return false if shape_type.nil?

    PluginSystem::SystemShapes.for_all.include?(shape_type)
  end

  def category_known?(category, values)
    values.any? { |value| value.is_a?(Hash) && value[:id].to_s == category.to_s }
  end

  def property_visible?(property, annotation, annotation_properties)
    return true unless property.key?(:visibility)

    value = { "category" => annotation[:category], "properties" => annotation_properties }
    LabelConfigVisibility.visible?(property[:visibility], value)
  end

  def type_ok?(value, type)
    check = TYPE_CHECKS[type.to_s]
    return false unless check

    check.call(value)
  end

  # The issue codes for the format keys a value fails. `options` maps to
  # `unknown_option`, every other key to `out_of_range`.
  def format_issue_codes(value, property)
    validator = FORMAT_VALIDATORS[property[:type].to_s]
    return [] unless validator

    format = property[:format].is_a?(Hash) ? property[:format] : {}
    format.filter_map do |key, _value|
      fn = validator[key.to_s]
      next if fn.nil? || fn.call(value, format)

      key.to_s == "options" ? :unknown_option : :out_of_range
    end
  end

  # Deep-symbolize hash keys so a config read from the DB (symbolized) and one
  # built in a spec (string keys) behave the same.
  def symbolize(value)
    case value
    when Hash
      value.each_with_object({}) { |(key, child), out| out[key.to_s.to_sym] = symbolize(child) }
    when Array
      value.map { |child| symbolize(child) }
    else
      value
    end
  end

  # The annotation's `properties` keys are property ids; the JSON encoder may
  # hand them back as symbols, so normalize to strings.
  def stringify_keys(value)
    return {} unless value.is_a?(Hash)

    value.transform_keys(&:to_s)
  end

  # ── Format validators (port of the plugins' `formatValidators`) ────────────

  # JavaScript `||`: the first truthy value, else the last.
  def js_or(*values)
    values.each { |value| return value if js_truthy?(value) }
    values.last
  end

  def js_truthy?(value)
    return false if value.nil? || value == false
    return false if value.is_a?(Numeric) && value.zero?
    return false if value.is_a?(String) && value.empty?
    return false if value.is_a?(Float) && value.nan?

    true
  end

  # JavaScript `v?.length`: nil for a value without a length.
  def js_length(value)
    return nil if value.nil?

    value.respond_to?(:length) ? value.length : nil
  end

  # JavaScript numeric coercion for the integer checks.
  def js_number(value)
    case value
    when Numeric then value
    when String then Float(value)
    when true then 1
    when false then 0
    when nil then 0
    else 0
    end
  rescue ArgumentError
    0
  end

  def option_ids(format)
    options = format[:options]
    return nil unless options.is_a?(Array)

    options.map { |option| option.is_a?(Hash) ? option[:id] : nil }
  end

  FORMAT_VALIDATORS = {
    "text" => {
      "minimum" => ->(value, format) { js_length(value) >= js_or(format[:minimum], 0) },
      "maximum" => ->(value, format) { js_length(value) <= js_or(format[:maximum], js_length(value), 0) },
      "step" => ->(_value, _format) { true },
      "options" => ->(_value, _format) { true },
      "info" => ->(_value, _format) { true }
    },
    "integer" => {
      "minimum" => ->(value, format) { js_or(value, 0) >= js_or(format[:minimum], 0) },
      "maximum" => ->(value, format) { js_or(value, 0) <= js_or(format[:maximum], value) },
      "step" => lambda do |value, format|
        ((js_number(value) - js_or(format[:minimum], 0)) % js_or(format[:step], 1)).zero? || value == format[:maximum]
      end,
      "options" => ->(_value, _format) { true },
      "info" => ->(_value, _format) { true }
    },
    "boolean" => {
      "minimum" => ->(_value, _format) { true },
      "maximum" => ->(_value, _format) { true },
      "step" => ->(_value, _format) { true },
      "options" => ->(_value, _format) { true },
      "info" => ->(_value, _format) { true }
    },
    "single-select" => {
      "minimum" => ->(_value, _format) { true },
      "maximum" => ->(_value, _format) { true },
      "step" => ->(_value, _format) { true },
      "options" => lambda do |value, format|
        ids = option_ids(format)
        !ids.nil? && ids.include?(value)
      end,
      "info" => ->(_value, _format) { true }
    },
    "multi-select" => {
      "minimum" => ->(value, format) { js_length(value) >= js_or(format[:minimum], 0) },
      "maximum" => ->(value, format) { js_length(value) <= js_or(format[:maximum], js_length(format[:options]), 0) },
      "step" => ->(_value, _format) { true },
      "options" => lambda do |value, format|
        ids = option_ids(format)
        value.is_a?(Array) && !ids.nil? && value.all? { |item| ids.include?(item) }
      end,
      "info" => ->(_value, _format) { true }
    }
  }.freeze
end
