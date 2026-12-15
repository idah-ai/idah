# frozen_string_literal: true

# Ruby port of the frontend AST evaluator
# (`app/frontend/src/lib/plugin/v2/utils/ast-evaluator.ts`), used by
# `AnnotationValidator` to decide whether a property is visible for a given
# annotation value. Same semantics as the frontend, quirks included:
#
#   - variables are `category` and `properties.<id>`; a missing variable reads
#     as false (the frontend's `get` returns false when the key is absent);
#   - an operator this version doesn't know fails its condition instead of
#     raising, and a failed operand of `and`/`or` is false, so only that branch
#     fails (elsewhere the failure goes up to the nearest `and`/`or`);
#   - `eq`/`neq` compare two arrays as sets; `gt`/`lt`/`gte`/`lte` are false when
#     either side is nil; `match` is wildcard matching; `in`, `has_any`,
#     `has_all` and `has_none` operate on lists.
#
# The frontend only evaluates AST nodes; a boolean `visibility` is handled by
# the caller (`getFilteredConfig`), and `visible?` mirrors that.
module LabelConfigVisibility
  module_function

  # Whether a property's `visibility` value is satisfied for the given
  # annotation value. `visibility` is `true`, `false` or an AST node; a
  # non-AST value is compared with `true`, mirroring the frontend's
  # `getFilteredConfig` (which returns a boolean as-is and evaluates anything
  # else). The caller decides what a missing `visibility` key means.
  #
  # @param visibility [Boolean, Array, nil]
  # @param value [Hash] the annotation value (`category` and `properties`)
  # @return [Boolean]
  def visible?(visibility, value)
    return visibility == true unless visibility.is_a?(Array)

    evaluate(visibility, object_variables(value)) == true
  end

  # Evaluate an AST node against a variable map. Returns the raw value (which
  # may be `false` for a failed condition); callers compare with `== true`.
  def evaluate(node, variables)
    evaluate_safely(node, variables)
  end

  # Flatten a nested object into dot-separated variable entries, like the
  # frontend's `objectVariables` (which returns pairs for `new Map(...)`; here
  # the map is a Hash).
  def object_variables(obj, root = nil)
    return {} unless obj.is_a?(Hash)

    obj.each_with_object({}) do |(key, value), acc|
      name = root ? "#{root}.#{key}" : key.to_s
      if value.is_a?(Hash)
        acc.merge!(object_variables(value, name))
      else
        acc[name] = value
      end
    end
  end

  # ── Internals ─────────────────────────────────────────────────────────────

  def evaluate_safely(value, variables)
    process_value(value, variables)
  rescue StandardError
    false
  end

  def process_value(value, variables)
    return value unless value.is_a?(Array)

    first, *rest = value
    # Single-element array — unwrap.
    return first if rest.empty?
    # Operator node.
    return process_operator(value, variables) if first.is_a?(String)
    # Nested array literal.
    return first if first.is_a?(Array)

    value
  end

  def process_operator(node, variables)
    operator, args = node
    raise ArgumentError, "Invalid operator type: #{operator.class}" unless operator.is_a?(String)

    callback = OPERATORS[operator]
    raise ArgumentError, "Operator not found: #{operator}" unless callback

    logical = %w[and or].include?(operator)
    evaluated = args.map { |arg| logical ? evaluate_safely(arg, variables) : process_value(arg, variables) }
    callback.call(evaluated, variables)
  end

  # A list operator: tests a multi-select value against the wanted values.
  def list_operator(&test)
    lambda do |props, _variables|
      raise ArgumentError, "Invalid number of arguments expected 2 received: #{props.length}" unless props.length == 2

      test.call(selection(props[0]), wanted(props[1]))
    end
  end

  # A multi-select value as a list. An unanswered one (a missing variable reads
  # as false) is empty.
  def selection(value)
    return value if value.is_a?(Array)
    return [] if value.nil? || value == false

    [value]
  end

  # The values a list operator compares with; the parser always gives a list.
  def wanted(value)
    value.is_a?(Array) ? value : [value]
  end

  def wildcard_match(pattern1, pattern2)
    match_helper(pattern1, pattern2, 0, 0)
  end

  def match_helper(pattern1, pattern2, index1, index2)
    return true if index1 == pattern1.length && index2 == pattern2.length

    if index1 == pattern1.length
      return pattern2[index2..].to_s.chars.all? { |c| c == "*" }
    end
    if index2 == pattern2.length
      return pattern1[index1..].to_s.chars.all? { |c| c == "*" }
    end

    c1 = pattern1[index1]
    c2 = pattern2[index2]

    if c1 == "*" && c2 == "*"
      match_helper(pattern1, pattern2, index1 + 1, index2) ||
        match_helper(pattern1, pattern2, index1, index2 + 1) ||
        match_helper(pattern1, pattern2, index1 + 1, index2 + 1)
    elsif c1 == "*"
      match_helper(pattern1, pattern2, index1 + 1, index2) || match_helper(pattern1, pattern2, index1, index2 + 1)
    elsif c2 == "*"
      match_helper(pattern1, pattern2, index1, index2 + 1) || match_helper(pattern1, pattern2, index1 + 1, index2)
    elsif c1 == c2
      match_helper(pattern1, pattern2, index1 + 1, index2 + 1)
    else
      false
    end
  end

  OPERATORS = {
    "match" => lambda do |props, _variables|
      raise ArgumentError, "Invalid number of arguments expected 2 received: #{props.length}" unless props.length == 2

      wildcard_match(props[0].to_s, props[1].to_s)
    end,
    "get" => lambda do |props, variables|
      key = props[0]&.to_s
      return false if key.nil? || key.empty? || !variables.key?(key)

      variables[key]
    end,
    "eq" => lambda do |props, _variables|
      raise ArgumentError, "Invalid number of arguments expected 2 received: #{props.length}" unless props.length == 2

      val1, val2 = props
      if val1.is_a?(Array) && val2.is_a?(Array)
        val1.length == val2.length && val1.all? { |v| val2.include?(v) }
      else
        val1 == val2
      end
    end,
    "neq" => lambda do |props, _variables|
      raise ArgumentError, "Invalid number of arguments expected 2 received: #{props.length}" unless props.length == 2

      val1, val2 = props
      if val1.is_a?(Array) && val2.is_a?(Array)
        val1.length != val2.length || val1.any? { |v| !val2.include?(v) }
      else
        val1 != val2
      end
    end,
    "gt" => lambda do |props, _variables|
      raise ArgumentError, "Invalid number of arguments expected 2 received: #{props.length}" unless props.length == 2

      val1, val2 = props
      !val1.nil? && !val2.nil? ? val1 > val2 : false
    end,
    "lt" => lambda do |props, _variables|
      raise ArgumentError, "Invalid number of arguments expected 2 received: #{props.length}" unless props.length == 2

      val1, val2 = props
      !val1.nil? && !val2.nil? ? val1 < val2 : false
    end,
    "lte" => lambda do |props, _variables|
      raise ArgumentError, "Invalid number of arguments expected 2 received: #{props.length}" unless props.length == 2

      val1, val2 = props
      !val1.nil? && !val2.nil? ? val1 <= val2 : false
    end,
    "gte" => lambda do |props, _variables|
      raise ArgumentError, "Invalid number of arguments expected 2 received: #{props.length}" unless props.length == 2

      val1, val2 = props
      !val1.nil? && !val2.nil? ? val1 >= val2 : false
    end,
    "and" => lambda do |props, _variables|
      raise ArgumentError, "Invalid number of arguments expected 2 received: #{props.length}" unless props.length == 2

      props[0] == true && props[1] == true
    end,
    "or" => lambda do |props, _variables|
      raise ArgumentError, "Invalid number of arguments expected 2 received: #{props.length}" unless props.length == 2

      props[0] == true || props[1] == true
    end,
    "in" => lambda do |props, _variables|
      raise ArgumentError, "Invalid number of arguments expected 2 received: #{props.length}" unless props.length == 2

      val, list = props
      list.is_a?(Array) ? list.include?(val) : false
    end,
    "has_any" => list_operator { |items, values| values.any? { |v| items.include?(v) } },
    "has_all" => list_operator { |items, values| values.all? { |v| items.include?(v) } },
    "has_none" => list_operator { |items, values| values.none? { |v| items.include?(v) } }
  }.freeze
end
