import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { RootErrorBoundary } from "./components/ui/ErrorBoundary";
import { StatusDock } from "./components/ui/StatusDock";
import { useWindowControls } from "./hooks/useWindowControls";
import { installUiHardening } from "./utils/uiHardening";

installUiHardening({ isDev: import.meta.env.DEV });

function CrashFallbackStatusDock() {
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

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <RootErrorBoundary renderStatusDock={() => <CrashFallbackStatusDock />}>
      <App />
    </RootErrorBoundary>
  </React.StrictMode>,
);
