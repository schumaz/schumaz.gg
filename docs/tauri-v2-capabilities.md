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
- **Cache, Logs & FS:** Manter I/O de disco no backend Rust (`src-tauri/crates/schumaz-domain/src/storage.rs` + `storage/` e `src-tauri/crates/schumaz-domain/src/logging.rs` + `logging/`, executando `.lz4`/`atomic_write` e `sysinfo` fora das worker threads assíncronas via `spawn_blocking`) sem expor `fs` nem `opener:allow-open-path` ao webview; assets locais são servidos via protocolo `schumaz-asset://` (com persistência em disco desacoplada em background), e a abertura de `%LOCALAPPDATA%\schumazgg\Logs\` é executada diretamente no backend via `tauri_plugin_opener::OpenerExt::open_path` (`commands/diagnostics.rs`).
- **Janela & Energia WebView2 (`src-tauri/tauri.conf.json`, `app_bootstrap/webview_power.rs`, `storage/graphics.rs`):** `label` implícito `"main"`, `1280x720`, `minWidth: 840`, `minHeight: 600`, `center: true`, `resizable: true`, `decorations: false`, `create: false` (exibida sob demanda após aplicar bounds/preferências em `app_bootstrap/window_factory.rs`). Flags WebView2 omitindo tetos agressivos de memória/shader para evitar stalls sob hover/clique, enquanto `webview_power.rs` aplica políticas de visibilidade/suspensão (`TrySuspend`) com guarda atômica `SeqCst`.
- **Contratos IPC:** Comandos e eventos são definidos em `src-tauri/crates/schumaz-models/`, registrados via `tauri_specta::Builder` em `src-tauri/src/lib.rs` e exportados para `src/types/bindings.ts` pelo binário `export_bindings`.
