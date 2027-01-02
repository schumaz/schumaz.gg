import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { I18nProvider } from "../../../i18n";
import { SettingsTab } from "../SettingsTab";
import { DEFAULT_PREFERENCES, type DiagnosticSummary } from "../../../types";
import { resolveActiveGpuMode, buildDiagnosticCopyText } from "../useDiagnostics";

vi.mock("@tauri-apps/api/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tauri-apps/api/core")>();
  return {
    ...actual,
    invoke: vi.fn(),
  };
});

const SAMPLE_SUMMARY: DiagnosticSummary = {
  appVersion: "0.4.0",
  distributionMode: "NSIS",
  osVersion: "Windows 11 (22631)",
  architecture: "x86_64",
  locale: "pt_BR",
  gpuSaved: true,
  gpuActive: true,
  closeToTray: true,
  lcuConnected: false,
  gameflowPhase: "None",
  ddragonVersion: "16.22.1",
  activePatch: "16.22",
  cacheMetrics: { ramHits: 14, diskHits: 32, misses: 3, staleFallbacks: 1, totalLookups: 50, hitRatePercent: 92 },
  recentIssues: [],
  formattedText: "schumaz.gg diagnostic summary\nApp: v0.4.0 (NSIS)",
};

describe("SettingsTab — Support & Diagnostics subsection", () => {
  const originalClipboard = navigator.clipboard;

  beforeEach(() => {
    vi.clearAllMocks();
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    document.documentElement.classList.remove("app-minimized", "app-unfocused", "gpu-effects-disabled");
  });

  afterEach(() => {
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    document.documentElement.classList.remove("app-minimized", "app-unfocused", "gpu-effects-disabled");
    Object.defineProperty(navigator, "clipboard", {
      value: originalClipboard,
      configurable: true,
    });
  });

  it("renders Support & Diagnostics subsection in pt-BR and copies formatted summary with role=status feedback", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "get_diagnostic_summary") return SAMPLE_SUMMARY;
      return null;
    });

    render(
      <I18nProvider locale="pt_BR">
        <SettingsTab
          preferences={{ ...DEFAULT_PREFERENCES, language: "pt_BR" }}
          onUpdatePreference={vi.fn()}
        />
      </I18nProvider>
    );

    const group = screen.getByTestId("settings-subgroup-diagnostics");
    expect(group).toHaveTextContent("Suporte e Diagnóstico");
    expect(group).not.toHaveTextContent(/LeagueClientUx|OP\.GG/i);

    const copyBtn = screen.getByTestId("settings-diagnostics-copy-btn");
    expect(copyBtn).toHaveTextContent("Copiar resumo de diagnóstico");
    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("get_diagnostic_summary", undefined, undefined);
      expect(writeText).toHaveBeenCalledTimes(1);
      const copied = String(writeText.mock.calls[0][0]);
      expect(copied).toContain(SAMPLE_SUMMARY.formattedText);
      expect(copied).toMatch(/UI Snapshot: gpu_mode=Full cache_hit_rate=92% local_space=unavailable snapshot_ms=\d+/);
      expect(copied).not.toMatch(/LeagueClientUx|OP\.GG/i);
      const status = screen.getByTestId("settings-diagnostics-status");
      expect(status).toHaveAttribute("role", "status");
      expect(status).toHaveTextContent("Resumo copiado!");
      expect(status).toHaveClass("is-success");
    });
    expect(screen.getByTestId("settings-health-pill-gpu")).toHaveTextContent("Full");
    expect(screen.getByTestId("settings-health-pill-cache")).toHaveTextContent("92%");
    expect(screen.getByTestId("settings-health-pill-snapshot")).toHaveTextContent(/\d+ ms/);
  });

  it("shows accessible error feedback when diagnostic summary copy fails (IPC or clipboard)", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("Clipboard blocked"));
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "get_diagnostic_summary") return SAMPLE_SUMMARY;
      return null;
    });

    render(
      <I18nProvider locale="pt_BR">
        <SettingsTab
          preferences={{ ...DEFAULT_PREFERENCES, language: "pt_BR" }}
          onUpdatePreference={vi.fn()}
        />
      </I18nProvider>
    );

    fireEvent.click(screen.getByTestId("settings-diagnostics-copy-btn"));

    await waitFor(() => {
      const status = screen.getByTestId("settings-diagnostics-status");
      expect(status).toHaveTextContent("Não foi possível copiar o resumo de diagnóstico.");
      expect(status).toHaveClass("is-error");
    });

    vi.mocked(invoke).mockRejectedValueOnce(new Error("IPC failed"));
    fireEvent.click(screen.getByTestId("settings-diagnostics-copy-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("settings-diagnostics-status")).toHaveClass("is-error");
    });
  });

  it("opens logs folder via backend IPC and reports folder errors cleanly", async () => {
    vi.mocked(invoke).mockResolvedValue(null);

    render(
      <I18nProvider locale="pt_BR">
        <SettingsTab
          preferences={{ ...DEFAULT_PREFERENCES, language: "pt_BR" }}
          onUpdatePreference={vi.fn()}
        />
      </I18nProvider>
    );

    const openBtn = screen.getByTestId("settings-diagnostics-open-logs-btn");
    expect(openBtn).toHaveTextContent("Abrir pasta de logs");
    fireEvent.click(openBtn);

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("open_logs_folder", undefined, undefined);
    });

    vi.mocked(invoke).mockRejectedValueOnce(new Error("Explorer failed"));
    fireEvent.click(openBtn);

    await waitFor(() => {
      const status = screen.getByTestId("settings-diagnostics-status");
      expect(status).toHaveTextContent("Não foi possível abrir a pasta de logs.");
      expect(status).toHaveClass("is-error");
    });
  });

  it("renders bilingual en-US labels and status feedback without exposing external providers", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "get_diagnostic_summary") return SAMPLE_SUMMARY;
      return null;
    });

    render(
      <I18nProvider locale="en_US">
        <SettingsTab
          preferences={{ ...DEFAULT_PREFERENCES, language: "en_US" }}
          onUpdatePreference={vi.fn()}
        />
      </I18nProvider>
    );

    const group = screen.getByTestId("settings-subgroup-diagnostics");
    expect(group).toHaveTextContent("Support & Diagnostics");
    expect(group).not.toHaveTextContent(/LeagueClientUx|OP\.GG/i);
    expect(screen.getByTestId("settings-diagnostics-copy-btn")).toHaveTextContent(
      "Copy diagnostic summary"
    );
    expect(screen.getByTestId("settings-diagnostics-open-logs-btn")).toHaveTextContent(
      "Open logs folder"
    );

    fireEvent.click(screen.getByTestId("settings-diagnostics-copy-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("settings-diagnostics-status")).toHaveTextContent(
        "Summary copied!"
      );
    });
  });

  it("lazily loads health pills only when active and resolves GPU modes cleanly", async () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "get_diagnostic_summary") return SAMPLE_SUMMARY;
      if (cmd === "get_local_cache_info") return { totalBytes: 5 * 1024 * 1024, assetsBytes: 4 * 1024 * 1024, dataBytes: 1024 * 1024, fileCount: 12 };
      return null;
    });

    const { rerender } = render(
      <I18nProvider locale="pt_BR">
        <SettingsTab isActive={false} preferences={DEFAULT_PREFERENCES} onUpdatePreference={vi.fn()} />
      </I18nProvider>
    );
    expect(invoke).not.toHaveBeenCalledWith("get_diagnostic_summary", undefined, undefined);

    rerender(
      <I18nProvider locale="pt_BR">
        <SettingsTab isActive={true} preferences={DEFAULT_PREFERENCES} onUpdatePreference={vi.fn()} />
      </I18nProvider>
    );
    await waitFor(() => {
      expect(screen.getByTestId("settings-health-pill-gpu")).toHaveTextContent("Full");
      expect(screen.getByTestId("settings-health-pill-cache")).toHaveTextContent("92%");
      expect(screen.getByTestId("settings-health-pill-space")).toHaveTextContent("5.0 MB");
    });

    expect(resolveActiveGpuMode(false, true)).toBe("zero-gpu");
    document.documentElement.classList.add("app-unfocused");
    expect(resolveActiveGpuMode(true, true)).toBe("low-overhead");
    document.documentElement.classList.add("app-minimized");
    expect(resolveActiveGpuMode(true, true)).toBe("zero-gpu");

    const text = buildDiagnosticCopyText({
      summary: { ...SAMPLE_SUMMARY, cacheMetrics: { ramHits: 0, diskHits: 0, misses: 0, staleFallbacks: 0, totalLookups: 0, hitRatePercent: null } },
      gpuMode: "low-overhead",
      cacheInfo: { totalBytes: 2048, assetsBytes: 1024, dataBytes: 1024, fileCount: 2 },
      snapshotMs: 7,
    });
    expect(text).toContain("UI Snapshot: gpu_mode=Low-Overhead cache_hit_rate=n/a local_space=2.0 KB (2 files) snapshot_ms=7");
  });
});
