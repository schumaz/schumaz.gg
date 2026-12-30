import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { FrozenTab } from "../components/ui/FrozenTab";

describe("FrozenTab", () => {
  it("renders normally while active, commits one deactivation render, freezes while inactive, and thaws with fresh props", () => {
    let childRenderCount = 0;

    function TabChild({ label, isActive }: { label: string; isActive: boolean }) {
      childRenderCount += 1;
      return (
        <div data-testid="frozen-child" data-active={String(isActive)}>
          {label}
        </div>
      );
    }

    const { rerender } = render(
      <FrozenTab isActive={true}>
        <TabChild label="initial" isActive={true} />
      </FrozenTab>
    );
    expect(childRenderCount).toBe(1);
    expect(screen.getByTestId("frozen-child")).toHaveTextContent("initial");
    expect(screen.getByTestId("frozen-child")).toHaveAttribute("data-active", "true");

    // Updates while active render normally
    rerender(
      <FrozenTab isActive={true}>
        <TabChild label="active-update" isActive={true} />
      </FrozenTab>
    );
    expect(childRenderCount).toBe(2);
    expect(screen.getByTestId("frozen-child")).toHaveTextContent("active-update");

    // Deactivation (true -> false) renders once so inactive class/aria state applies
    rerender(
      <FrozenTab isActive={false}>
        <TabChild label="deactivated" isActive={false} />
      </FrozenTab>
    );
    expect(childRenderCount).toBe(3);
    expect(screen.getByTestId("frozen-child")).toHaveAttribute("data-active", "false");

    // Cross-tab updates while inactive (false -> false) are completely skipped
    rerender(
      <FrozenTab isActive={false}>
        <TabChild label="hidden-update-1" isActive={false} />
      </FrozenTab>
    );
    rerender(
      <FrozenTab isActive={false}>
        <TabChild label="hidden-update-2" isActive={false} />
      </FrozenTab>
    );
    expect(childRenderCount).toBe(3);
    expect(screen.getByTestId("frozen-child")).toHaveTextContent("deactivated");

    // Re-activation (false -> true) immediately flushes the latest props
    rerender(
      <FrozenTab isActive={true}>
        <TabChild label="thawed-latest" isActive={true} />
      </FrozenTab>
    );
    expect(childRenderCount).toBe(4);
    expect(screen.getByTestId("frozen-child")).toHaveTextContent("thawed-latest");
    expect(screen.getByTestId("frozen-child")).toHaveAttribute("data-active", "true");
  });
});
