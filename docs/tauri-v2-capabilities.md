# Referência Rápida: Tauri v2 & Capabilities

## Capabilities Aprovadas (`src-tauri/capabilities/default.json`)
```json
{
  "$schema": "../gen/schemas/desktop-schema.json",
  "identifier": "default",
  "description": "Capability for the main window",
  "windows": ["main"],
  "permissions": [
    "core:default",
    "core:window:allow-start-dragging",
    "core:window:allow-minimize",
    "core:window:allow-toggle-maximize",
    "core:window:allow-close",
    "opener:default",
    "updater:default"
  ]
}
```

## Regras para Novas Permissões, CSP & Plugins
- Toda permissão nova do frontend para plugins Tauri v2 deve ser declarada explicitamente em `src-tauri/capabilities/default.json` e isolada no frontend via `src/services/ipc/`.
- **Single-Instance (`tauri-plugin-single-instance`):** Registrado como primeiro plugin desktop em `src-tauri/src/lib.rs`, restaurando (se minimizada), exibindo ou recriando a janela `"main"` via `app_bootstrap::show_or_create_main_window`. Não requer permissão extra em `capabilities/default.json`.
- **Autostart (`tauri-plugin-autostart`):** Registrado e orquestrado 100% no backend (`src-tauri/src/lib.rs` passando `["--autostart"]`, exposto via comandos tipados `get_autostart_status` / `set_autostart_enabled` em `commands/system.rs`). Não requer permissão extra em `capabilities/default.json`.
- **Content Security Policy (`app.security.csp` em `src-tauri/tauri.conf.json`):** Política explícita permitindo `'self'`, estilos inline necessários ao shell, IPC do Tauri (`ipc:`, `http://ipc.localhost`) e imagens servidas via protocolo local `schumaz-asset:` (`http://schumaz-asset.localhost`) além de `data:`/`blob:`.
- **Updater (`updater:default`):**
  - `bundle.createUpdaterArtifacts: true`, `bundle.windows.nsis.installMode: "currentUser"` e `plugins.updater.windows.installMode: "passive"` em `src-tauri/tauri.conf.json`.
  - A chave pública (`plugins.updater.pubkey`) fica no `tauri.conf.json`; a chave privada (`TAURI_SIGNING_PRIVATE_KEY` e opcional `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) **nunca** deve ser versionada no repositório.
  - Builds portáteis usam `--features portable` (ou fallback em runtime sem registro `Uninstall` do NSIS em `HKCU`) para desabilitar `download()`/`install()` e notificar via `opener:default`.
  - Checagens automáticas respeitam cooldown de `24h` com pré-checagem leve `HEAD` da release antes de baixar o manifesto completo (checagens manuais em Configurações ignoram o cooldown).
- **Cache, Logs & FS:** Manter I/O de disco no backend Rust (`src-tauri/crates/schumaz-domain/src/storage.rs` + `storage/` e `src-tauri/crates/schumaz-domain/src/logging.rs` + `logging/`, executando `.lz4`/`atomic_write` e `sysinfo` fora das worker threads assíncronas via `spawn_blocking`, prewarm `.lz4` paralelo via `std::thread::scope` e GC em background via `visit_files_recursive` sem `stat` extras) sem expor `fs` nem `opener:allow-open-path` ao webview. O encoder `.lz4` usa `Vec::with_capacity` preservando o header `SLZ4`; assets locais são servidos via protocolo `schumaz-asset://` (coalescidos via `AssetSingleflight` + `Semaphore` + `complete_with`, com persistência em disco em background); e o resumo local de diagnóstico (`commands/diagnostics.rs`) expõe `DiagnosticCacheMetrics` (`#[serde(default)]`, incluindo `hit_rate_percent`) e abre `%LOCALAPPDATA%\schumazgg\Logs\` diretamente no backend via `tauri_plugin_opener::OpenerExt::open_path`.
- **Janela, Work-Area & Energia WebView2 (`src-tauri/tauri.conf.json`, `storage/window_bounds.rs`, `app_bootstrap/window_factory.rs`, `app_bootstrap/window_events/`, `app_bootstrap/webview_power.rs`, `storage/graphics.rs`):** `label` implícito `"main"`, `1280x720`, `minWidth: 780`, `minHeight: 520`, `center: true`, `resizable: true`, `decorations: false`, `create: false` (exibida sob demanda após aplicar bounds/preferências). O clamp respeita a *work-area* real do monitor (guarda sanitária de `320x240`, propagando `min_width`/`min_height` dinâmicos em `ScaleFactorChanged`/troca de monitor e preservando tamanhos válidos acima de `320x240` em telas HD/HD+ @150%); ao fechar para a bandeja (`close_to_tray == true`), o snapshot da janela é salvo via `spawn_blocking`. `try_cached_is_portable()` evita `spawn_blocking` após inicializar o `OnceLock`. Flags WebView2 omitindo tetos agressivos de memória/shader para evitar stalls sob hover/clique, enquanto `webview_power.rs` aplica políticas de visibilidade/suspensão (`TrySuspend`) com guarda atômica `SeqCst`.
- **Blindagem Nativa do WebView2 (`app_bootstrap/webview_hardening.rs`, `window_factory.rs`):** Configura `.zoom_hotkeys_enabled(false)`, `.devtools(cfg!(debug_assertions))`, `.browser_extensions_enabled(false)`, mantém `drag_drop_enabled = true` (interceptor OLE/Win32 contra navegação por drop), aplica allowlist estruturada em `.on_navigation` (`is_allowed_app_navigation_url`: `tauri://localhost`, `http(s)://tauri.localhost`, e `http://localhost:1420` somente em `dev`), nega `.on_new_window` (`NewWindowResponse::Deny`) e `.on_download` (`false`). Via COM (`ICoreWebView2Settings*`), desabilita status bar, zoom, error page nativa, host objects, pinch zoom, swipe navigation, autofill e autosave; em release desabilita também menus de contexto nativos (mais handler `ContextMenuRequested`), DevTools e teclas aceleradoras do navegador.
- **Stack TLS & Dependências (`src-tauri/Cargo.toml`, `crates/schumaz-domain/Cargo.toml`):** TLS unificado exclusivamente em `ring` (sem `aws-lc-rs`/`aws-lc-sys`); `sysinfo` com `default-features = false, features = ["system"]` (sem `rayon`, WMI/COM); `irelia` sem `in_game`; e features mínimas do `tokio`.
- **Contratos IPC:** Comandos e eventos são definidos em `src-tauri/crates/schumaz-models/`, registrados via `tauri_specta::Builder` em `src-tauri/src/lib.rs` e exportados para `src/types/bindings.ts` pelo binário `export_bindings`.
