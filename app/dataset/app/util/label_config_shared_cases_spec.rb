# frozen_string_literal: true

require "spec_helper"

# Runs the shared label-configuration cases (common/data/label_config_cases.json)
# against the Ruby implementation. The same file is read by the frontend vitest
# suites (ast-evaluator and the host module). Cases that pin a known quirk are
# reported as a warning so the list stays visible; `server_only` cases are only
# run here.
RSpec.describe "Label configuration shared cases" do
  cases = JSON.parse(File.read(File.join(COMMON_PATH, "data", "label_config_cases.json")))

  def deep_symbolize(value)
    case value
    when Hash
      value.each_with_object({}) { |(key, child), out| out[key.to_sym] = deep_symbolize(child) }
    when Array
      value.map { |child| deep_symbolize(child) }
    else
      value
    end
  end

  def note_quirk(kase)
    warn "[QUIRK] #{kase["quirk"]}: #{kase["name"]}" if kase["quirk"]
  end

  describe "visibility" do
    cases.fetch("visibility").each do |kase|
      it kase.fetch("name") do
        variables = LabelConfigVisibility.object_variables(kase.fetch("value"))
        expect(LabelConfigVisibility.evaluate(kase.fetch("expression"), variables)).to eq(kase.fetch("expected"))
        note_quirk(kase)
      end
    end
  end

  describe "required" do
    cases.fetch("required").each do |kase|
      it kase.fetch("name") do
        properties = deep_symbolize(kase.fetch("properties"))
        expect(AnnotationValidator.required_fullfilled?(kase.fetch("value"), properties)).to eq(kase.fetch("expected"))
        note_quirk(kase)
      end
    end
  end

  describe "format" do
    cases.fetch("format").each do |kase|
      it kase.fetch("name") do
        property = deep_symbolize(kase.fetch("property"))
        expect(AnnotationValidator.conform_to_format?(kase.fetch("value"), property)).to eq(kase.fetch("expected"))
        note_quirk(kase)
      end
    end
  end

  describe "server only" do
    cases.fetch("server_only").each do |kase|
      it kase.fetch("name") do
        annotation = deep_symbolize(kase.fetch("annotation"))
        codes = AnnotationValidator.call(annotation, kase.fetch("config")).map { |issue| issue[:code].to_s }.sort
        expect(codes).to eq(kase.fetch("expected_issues").sort)
        note_quirk(kase)
      end
    end
  end
end
