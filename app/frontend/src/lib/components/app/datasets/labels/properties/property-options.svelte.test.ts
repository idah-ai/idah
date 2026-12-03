import { fireEvent, render, screen, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";

import PropertyOptions from "./property-options.svelte";
import type { IConfigProperty } from "@/plugin/v2/types";

vi.mock("@build/parser.js", async () => {
  const { default: peggy } = await import("peggy");
  const { default: grammar } = await import("@/utils/ast_parser.pegjs?raw");
  return peggy.generate(grammar);
});

const property: IConfigProperty = {
  id: "occlusion",
  label: "Occlusion",
  description: "",
  type: "single-select",
  required: true,
  visibility: true,
  format: {
    options: [
      { id: "none", label: "None" },
      { id: "partial", label: "Partial" },
    ],
  },
};

function renderProperty(overrides: Partial<IConfigProperty> = {}) {
  let current = { ...property, ...overrides };
  const onSetValue = vi.fn();
  const view = render(PropertyOptions, { property: current, properties: [current], categories: [], onSetValue });
  return {
    get defaultOptionId() {
      return current.format.default_option_id;
    },
    async applyEdit() {
      current = { ...current, ...onSetValue.mock.lastCall?.[0] };
      await view.rerender({ property: current, properties: [current] });
    },
  };
}

async function pickDefault(label: string) {
  await fireEvent.click(screen.getByRole("combobox"));
  await fireEvent.click(await screen.findByRole("option", { name: label }));
}

describe("Single Select default configuration", () => {
  it("sets, replaces, and clears the default", async () => {
    const editor = renderProperty();
    const select = screen.getByRole("combobox");
    expect(select).toHaveTextContent("No default");

    for (const [id, label] of [
      ["none", "None"],
      ["partial", "Partial"],
    ]) {
      await pickDefault(label);
      await editor.applyEdit();
      expect(editor.defaultOptionId).toBe(id);
      expect(select).toHaveTextContent(label);
    }

    await fireEvent.click(within(select).getByRole("button"));
    await editor.applyEdit();
    expect(editor.defaultOptionId).toBeUndefined();
    expect(select).toHaveTextContent("No default");
  });

  it("follows an option ID rename and clears the default when the option is deleted", async () => {
    const editor = renderProperty();
    await pickDefault("None");
    await editor.applyEdit();

    await fireEvent.input(screen.getAllByLabelText("ID")[0], { target: { value: "clear" } });
    await editor.applyEdit();
    expect(editor.defaultOptionId).toBe("clear");
    expect(screen.getByRole("combobox")).toHaveTextContent("None");

    await fireEvent.click(screen.getByRole("button", { name: "Remove option 1" }));
    await editor.applyEdit();
    expect(editor.defaultOptionId).toBeUndefined();
    expect(screen.getByRole("combobox")).toHaveTextContent("No default");
  });

  it("only exposes the default selector for Single Select", () => {
    renderProperty({ type: "multi-select" });
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("keeps the default when another row with the same ID is removed", async () => {
    const editor = renderProperty({
      format: {
        options: [
          { id: "none", label: "None" },
          { id: "none", label: "Duplicate" },
        ],
        default_option_id: "none",
      },
    });

    await fireEvent.click(screen.getByRole("button", { name: "Remove option 2" }));
    await editor.applyEdit();
    expect(editor.defaultOptionId).toBe("none");
    expect(screen.getByRole("combobox")).toHaveTextContent("None");
  });
});
