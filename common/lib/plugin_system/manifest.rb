# frozen_string_literal: true

module PluginSystem
  ManifestSchema = Verse::Schema.define do
    field :type, String
    field :name, String
    field :version, String

    # Oldest platform version this plugin works with, e.g. "0.1.0". Optional:
    # a plugin without it is loaded without a compatibility check.
    field? :idah_version, String, key: :idahVersion

    field :title, String
    field(:description, String).default("no description provided")

    field? :modalities, Array do
      field :id, String
      field? :label, String
      field? :description, String

      shape_type = define do
        field :label, String
        field? :icon, String

        # Open per-shape configuration. Today only `type: "array"` entries
        # with an `x-identity-key` are read (by AnnotationDiff::IdentityKeys,
        # dataset service); anything else is ignored. Kept an open Hash so it
        # can grow into fuller descriptions or validation without a format
        # change. A non-Hash value fails validation, like any other type error.
        field? :args, Hash
      end

      field? :shapes, Hash, of: shape_type
      field? :tagging, Hash, of: shape_type

      # System shapes are produced by the plugin itself (e.g. a coverage mask's
      # "done area") rather than drawn by annotators. They are not configurable
      # tools and are excluded from the core entry stats (orphan count,
      # annotation/category/shape counts). Optional: a plugin without it is
      # loaded unchanged.
      field? :system_shapes, Hash, of: shape_type, key: :systemShapes
    end

    field? :workflows, Array do
      field :name, String
      field :label, String
      field? :description, String

      field? :steps, Array do
        field :name, String
        field :label, String
        field? :description, String

        field? :actions, Array do
          field :name, String
          field :label, String
          field? :icon, String
        end
      end
    end

    field? :repository do
      field :type, String
      field :url, String
    end

    field :entry_points, key: :entryPoints do
      field? :entry_plugin, key: :entryPlugin do
        field? :script, String
        field? :style, String
      end

      field? :entry_details, key: :entryDetails do
        field? :script, String
        field? :style, String
      end

      field? :dataset_config, String, key: :datasetConfig
      field? :plugin_shortcut, String, key: :pluginShortcut
      field? :assets_directory, String, key: :assetsDirectory

      field? :backend do
        field :module, Symbol
        field :path, String
      end
    end
  end

  Manifest = ManifestSchema.dataclass do
    def self.from_file(file_path)
      data = JSON.parse(File.read(file_path))
      new(data)
    end
  end
end
