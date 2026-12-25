# frozen_string_literal: true

# Structural validation for a dataset's labeling configuration.
#
# The real shape is keyed by tool (`"<modality>:<shape>"`, plus the entry-level
# `"entry:root"`), each value holding the tool's `values` (categories) and
# `properties`:
#
#   { "idah-video:bounding-box": {
#       "order": 0,
#       "values": [ { "id": "vehicles/car", "label": "Car", "color": "#F6402B" } ],
#       "properties": [ { "id": "occlusion", "type": "boolean", "required": true,
#                         "format": {}, "visibility": ["eq", [["get", ["category"]], "vehicles/car"]] } ] } }
#
# This replaces the previous `LabelingConfigSchema`, which described a
# different shape (top-level `categories`/`properties`) and was never called.
# `errors` returns a list of human-readable messages for an invalid config;
# `valid?` is the boolean form. Extra keys are ignored, so a config that only
# carries the fields the check reads still passes.
module LabelingConfigSchema
  # A category entry inside a tool's `values`.
  Value = Verse::Schema.define do
    field :id, String
    field? :label, String
    field? :color, [String, NilClass]
    field? :text_color, [String, NilClass]
    field? :description, String
    field? :parent, [String, NilClass]
    field? :children, Array
    field? :expanded, [TrueClass, FalseClass]
  end

  # A property definition inside a tool's `properties`.
  Property = Verse::Schema.define do
    field :id, String
    field :type, String
    field? :label, String
    field? :description, String
    field? :required, [TrueClass, FalseClass]
    field? :format, Hash
    field? :visibility, [TrueClass, FalseClass, Array]
  end

  # One tool's configuration.
  ShapeConfig = Verse::Schema.define do
    field :values, Array, of: Value
    field :properties, Array, of: Property
    field? :order, Integer
  end

  # The whole configuration: a dictionary of tool key → tool configuration.
  Config = Verse::Schema.dictionary(ShapeConfig)

  module_function

  # Validate a config and return a list of human-readable error messages
  # (empty when the config is valid). Never raises.
  #
  # @param config [Object]
  # @return [Array<String>]
  def errors(config)
    result = Config.validate(config)
    return [] if result.success?

    result.errors.flat_map do |key, messages|
      messages.map { |message| key ? "#{key}: #{message}" : message }
    end
  end

  # Whether a config passes the schema.
  def valid?(config)
    Config.validate(config).success?
  end
end
