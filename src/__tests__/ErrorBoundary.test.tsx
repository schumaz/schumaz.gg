import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "../App";
import { RootErrorBoundary, ShellErrorBoundary, StatusDock, TabErrorBoundary } from "../components/ui";
import { useWindowControls } from "../hooks/useWindowControls";
import { windowIpc } from "../services/ipc/window.ipc";
import { defaultAppInvokeMock, resetMockAppSettings } from "./appTestFixtures";

let shouldThrowRankedTab = false;

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockImplementation((cmd: string, args?: Record<string, unknown>) =>
    defaultAppInvokeMock(cmd, args)
  ),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => Promise.resolve()),
}));

vi.mock("../features/ranked", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../features/ranked")>();
  return {
    ...actual,
    RankedTab: (props: Parameters<typeof actual.RankedTab>[0]) => {
      if (shouldThrowRankedTab) {
        throw new Error("Malformed ranked payload");
      }
      return <actual.RankedTab {...props} />;
    },
  };
});

describe("MED-05a ErrorBoundary (shell & per-tab)", () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    shouldThrowRankedTab = false;
    resetMockAppSettings();
    vi.clearAllMocks();
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
  });

  it("isolates a tab render exception in App without breaking other tabs or StatusDock window controls", async () => {
    const minSpy = vi.spyOn(windowIpc, "minimizeWindow").mockResolvedValue(undefined);
    const maxSpy = vi.spyOn(windowIpc, "toggleMaximizeWindow").mockResolvedValue(undefined);
    const closeSpy = vi.spyOn(windowIpc, "closeWindow").mockResolvedValue(undefined);

    shouldThrowRankedTab = true;
    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId("tab-error-boundary-ranked")).toBeInTheDocument();
    });

    // Ranked tab crashed in the background while Profile tab remains active and healthy
    const rankedBoundary = screen.getByTestId("tab-error-boundary-ranked");
    expect(rankedBoundary).toHaveClass("tab-content", "inactive-tab");
    expect(screen.getByTestId("status-disconnected")).toBeInTheDocument();

    // Window controls in StatusDock remain 100% functional
    fireEvent.click(screen.getByTestId("window-minimize-btn"));
    fireEvent.click(screen.getByTestId("window-maximize-btn"));
    fireEvent.click(screen.getByTestId("window-close-btn"));
    expect(minSpy).toHaveBeenCalledTimes(1);
    expect(maxSpy).toHaveBeenCalledTimes(1);
    expect(closeSpy).toHaveBeenCalledTimes(1);

    // Navigating to Ranked shows the isolated tab fallback with the error message
    fireEvent.click(screen.getByRole("button", { name: "Ranqueada" }));
    expect(rankedBoundary).toHaveClass("tab-content", "active-tab");
    expect(screen.getByTestId("error-boundary-message")).toHaveTextContent("Malformed ranked payload");

    // Switching away hides the crashed tab again and keeps Settings working
    fireEvent.click(screen.getByRole("button", { name: "Configurações" }));
    expect(rankedBoundary).toHaveClass("tab-content", "inactive-tab");

    // Switching back and clicking Retry recovers once the payload is valid
    fireEvent.click(screen.getByRole("button", { name: "Ranqueada" }));
    shouldThrowRankedTab = false;
    fireEvent.click(screen.getByTestId("error-boundary-retry-btn"));
    await waitFor(() => {
      expect(screen.queryByTestId("tab-error-boundary-ranked")).not.toBeInTheDocument();
    });
  });

  it("auto-resets TabErrorBoundary when resetKeys change after an error", () => {
    function Bomb({ payload }: { payload: { bad?: boolean } }) {
      if (payload.bad) {
        throw new Error("Bad tab payload");
      }
      return <div data-testid="tab-recovered">Healthy tab</div>;
    }

    const { rerender } = render(
      <TabErrorBoundary tabId="arena" isActive={true} resetKeys={[{ bad: true }]}>
        <Bomb payload={{ bad: true }} />
      </TabErrorBoundary>
    );

    expect(screen.getByTestId("tab-error-boundary-arena")).toBeInTheDocument();

    rerender(
      <TabErrorBoundary tabId="arena" isActive={true} resetKeys={[{ bad: false }]}>
        <Bomb payload={{ bad: false }} />
      </TabErrorBoundary>
    );

    expect(screen.getByTestId("tab-recovered")).toBeInTheDocument();
    expect(screen.queryByTestId("tab-error-boundary-arena")).not.toBeInTheDocument();
  });

  it("keeps live StatusDock functional when ShellErrorBoundary catches a workspace crash", () => {
    const onClose = vi.fn();
    const onReload = vi.fn();
    let failShell = true;

    function Workspace() {
      if (failShell) {
        throw new Error("Unexpected shell state");
      }
      return <div data-testid="shell-healthy">Workspace ok</div>;
    }

    render(
      <main className="container">
        <StatusDock
          summoner={{
            summonerId: 7,
            gameName: "Faker",
            tagLine: "KR1",
            displayName: "Faker",
            summonerLevel: 100,
            profileIconId: 1,
          }}
          onClose={onClose}
        />
        <ShellErrorBoundary onReload={onReload}>
          <Workspace />
        </ShellErrorBoundary>
      </main>
    );

    expect(screen.getByTestId("shell-error-boundary")).toBeInTheDocument();
    expect(screen.getByTestId("status-connected")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("window-close-btn"));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("error-boundary-reload-btn"));
    expect(onReload).toHaveBeenCalledTimes(1);

    failShell = false;
    fireEvent.click(screen.getByTestId("error-boundary-retry-btn"));
    expect(screen.getByTestId("shell-healthy")).toBeInTheDocument();
  });

  it("renders fallback StatusDock with working window controls when RootErrorBoundary catches an App crash", () => {
    const minSpy = vi.spyOn(windowIpc, "minimizeWindow").mockResolvedValue(undefined);
    const closeSpy = vi.spyOn(windowIpc, "closeWindow").mockResolvedValue(undefined);
    const onReload = vi.fn();
    let failRoot = true;

    function FallbackStatusDock() {
      const windowControls = useWindowControls();
      return (
        <StatusDock
          summoner={null}
          isMaximized={windowControls.isMaximized}
          onMinimize={windowControls.minimizeWindow}
          onToggleMaximize={windowControls.toggleMaximizeWindow}
          onClose={windowControls.closeWindow}
        />
      );
    }

    function CrashingApp() {
      if (failRoot) {
        throw new Error("Root bootstrap explosion");
      }
      return <div data-testid="app-recovered">App ok</div>;
    }

    render(
      <RootErrorBoundary onReload={onReload} renderStatusDock={() => <FallbackStatusDock />}>
        <CrashingApp />
      </RootErrorBoundary>
    );

    expect(screen.getByTestId("root-error-boundary")).toBeInTheDocument();
    expect(screen.getByTestId("error-boundary-message")).toHaveTextContent("Root bootstrap explosion");

    fireEvent.click(screen.getByTestId("window-minimize-btn"));
    fireEvent.click(screen.getByTestId("window-close-btn"));
    expect(minSpy).toHaveBeenCalledTimes(1);
    expect(closeSpy).toHaveBeenCalledTimes(1);

    failRoot = false;
    fireEvent.click(screen.getByTestId("error-boundary-retry-btn"));
    expect(screen.getByTestId("app-recovered")).toBeInTheDocument();
  });
});
