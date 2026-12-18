# frozen_string_literal: true

# Called inside the annotation write transaction, after locking the entry.
# Each piece carries its group's assignments so range-filtered video reads
# can render a track even when its founding piece is deleted or off-screen.
class AnnotationDisplayNumbers
  DRAWABLE = %w[
    idah-image:bounding-box idah-image:polygon idah-image:line idah-image:circle
    idah-image:ellipse idah-image:mask idah-video:bounding-box idah-video:polygon
  ].freeze
  NUMBERS = "display_numbers"
  GROUPS = "display_group_numbers"
  ACTIVE = "display_group_active"

  def self.without_assignments(metadata)
    metadata.to_h.transform_keys(&:to_s).except(NUMBERS, GROUPS)
  end

  def self.drawable?(row)
    row[:category] && DRAWABLE.include?(row[:shape_type])
  end

  def self.assigned?(stored, incoming, category, id)
    return false unless stored[NUMBERS].to_h.key?(category)
    return false unless stored["group_id"] == incoming["group_id"]

    grouped = group_active?(incoming, id)
    !grouped || stored[GROUPS].to_h.key?(category)
  end

  def self.group_active?(meta, id)
    meta.fetch(ACTIVE) { meta["group_id"] && meta["group_id"] != id }
  end

  def self.verify!(entry_id, rows)
    owners = {}
    group_assignments = {}
    rows.each do |row|
      meta = row[:metadata].to_h
      if drawable?(row) && !meta[NUMBERS].to_h.key?(row[:category])
        raise "Missing display number for annotation #{row[:id]} in entry #{entry_id}"
      end

      [NUMBERS, GROUPS].each do |field|
        owner = field == GROUPS ? (meta["group_id"] || row[:id]) : row[:id]
        meta[field].to_h.each do |category, number|
          key = [field, category, number]
          owners[key] ||= owner
          unless number.is_a?(Integer) && number.positive? && owners[key] == owner
            raise "Invalid #{field} assignment #{category}-#{number} in entry #{entry_id}"
          end
          next unless field == GROUPS

          group_assignments[[owner, category]] ||= number
          if group_assignments[[owner, category]] != number
            raise "Conflicting display numbers for group #{owner} in entry #{entry_id}"
          end
        end
      end
    end
  end

  def initialize(rows)
    @rows = rows
    @highest = {}
    @groups = {}
  end

  def assign(row, incoming)
    stored = row[:metadata].to_h
    meta = self.class.without_assignments(incoming)
    category = row.fetch(:category)
    numbers = stored[NUMBERS].to_h.dup
    numbers[category] ||= next_number(NUMBERS, category)
    meta[NUMBERS] = numbers
    group_id = meta["group_id"] || row[:id]
    if row[:shape_type].start_with?("idah-video:") && self.class.group_active?(meta, row[:id])
      group = (@groups[group_id] ||= {})
      group.merge!(stored[GROUPS].to_h)
      group[category] ||= existing_group_number(group_id, category) || next_number(GROUPS, category)
      meta[GROUPS] = group.dup
    elsif stored[GROUPS]
      meta[GROUPS] = stored[GROUPS]
    end
    meta
  end

  private

  def existing_group_number(group_id, category)
    members = @rows.where(Sequel.lit("COALESCE(metadata->>'group_id', id::text) = ?", group_id))
    highest(members, GROUPS, category)
  end

  def highest(rows, key, category)
    rows.max(Sequel.lit("CAST(metadata -> ? ->> ? AS bigint)", key, category))
  end

  def next_number(key, category)
    index = [key, category]
    @highest[index] ||= highest(@rows, key, category) || 0
    @highest[index] += 1
  end
end
