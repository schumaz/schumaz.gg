# Arquitetura — schumaz.gg

App desktop **Tauri v2** (backend **Rust** + frontend **React / TypeScript / Vite**) que detecta o Champion Select via LCU, busca builds no OP.GG + DataDragon e injeta runas, feitiços e item sets automaticamente (**v0.9.0**).

## 1. Fluxo de Dados
```text
League Client (LCU: REST + WebSocket)
   ▲                              │
   │ lcu_connector / lcu_injector │ ws_listener
   ▼                              ▼
Backend Rust (casca Tauri `src-tauri/src` + `schumaz-domain` + `schumaz-models`) ◄──► OP.GG & DataDragon (`build_provider`)
   │
   │ Tauri IPC tipado (tauri-specta → src/types/bindings.ts)
   ▼
Camada IPC Frontend (src/services/ipc/)
   │
   ▼
Frontend React (src/features/<dominio>/ → src/components/ui/)
```

### Cadeia de Resolução e Resiliência de Builds (`build_provider`)
```text
Cache RAM (`TieredCache` em `BuildProviderCaches` + `Singleflight`) + reidratação DataDragon
   │ miss / expirado
   ▼
Cache em disco (`.lz4` com header fixo `SLZ4` + MessagePack, validado por `schema_version`, TTL e patch) + reidratação DataDragon
   │ miss / stale
   ▼
Rede: API REST OP.GG + OP.GG MCP (tools/call) [proteção de novo patch 48h + cooldown anti-flood 45s]
   │ erro / indisponibilidade
   ▼
Stale-While-Error em disco (envelope expirado reidratado via DataDragon)
   │ sem cache em disco
   ▼
Fallbacks (MCP completo / HTML isolado no ARAM Mayhem → build_fallback_champion_build)
   │
   ▼
Modelo canônico ChampionBuild ──► lcu_injector (runas, feitiços, item sets) & IPC tipado (UI)
```

- **Reidratação 100% DataDragon / CommunityDragon & Deserialização Tipada:** nomes localizados, ícones e catálogos (campeões, runas, feitiços, itens e augments) são reidratados localmente via `DataDragonCache` (DataDragon + CommunityDragon) antes de entregar o `ChampionBuild` ao `lcu_injector` ou à UI. Os JSONs do DataDragon/CDragon (`championFull`, `item`, `runesReforged`, `summoner`, `cherry-augments`, `arena/{locale}`) usam deserialização tipada enxuta (sem árvores `serde_json::Value`), e os mapas pesados são compartilhados via `Arc` (`Arc<MayhemAugmentMetaMap>`, `Arc<ChampionPositionsMap>`, `Arc<ItemClassificationCache>`, `Arc<PlayerProfile>`). As allowlists de imagens (`storage/assets.rs` e `src/utils/assets.ts`) aceitam exclusivamente `ddragon.leagueoflegends.com` e `raw.communitydragon.org`.
- **Caminho Crítico, Cache em RAM Carimbado & Pre-Warm Local:** `TieredCache::resolve_with_disk` move `CacheEnvelope` por ownership para `validate_disk` (zero deep-clone em hits/misses), com `known_latest` pré-resolvido assincronamente antes da validação; `fetch_opgg_mcp_depth_items` roda em paralelo com `fetch_rest_with_patch_protection` via `tokio::join!`; entradas em RAM são carimbadas com `(ddragon_version, flash_key)` / `ddragon_version` para pular reidratações em hits quentes; e o comando *fire-and-forget* `prewarm_cached_build_from_disk` (hook `useHoverBuildPrewarm` nas 4 Tier Lists) apenas promove envelopes `.lz4` frescos do disco para L1 RAM — **zero HTTP**.
- **TTLs, anti-flood, trim ocioso e ARAM Mayhem:** listas de versões expiram em `3h` no disco (`VERSIONS_DISK_TTL_SECS`), builds/tier lists em `48h` (`OPGG_CACHE_TTL_SECS`) e ARAM Mayhem em `60 min` (RAM) / `72h` (disco, invalidado por patch), com *negative-cache/cooldown* de `45s` (`analytics/cooldown.rs`) após `429`/`5xx`/erros de rede e `trim_idle_memory_caches()` liberando caches L1 pesados em `InProgress` ou ao fechar para a bandeja. No ARAM Mayhem, a lista de campeões usa REST JSON (`OPGG_ARAM_REST_URL`, com fallback HTML controlado por `ARAM_MAYHEM_HTML_FALLBACK_ENABLED`), enquanto os augments usam o HTML RSC completo via streaming com parada antecipada (`analytics/aram/next_f_stream.rs`, todos os 6 tiers S/A/B/C/D/E em 1 requisição usando o slug canônico `key_name` do DataDragon) como fonte primária quando `ARAM_MAYHEM_HTML_FALLBACK_ENABLED == true`, mantendo Stale-While-Error `.lz4` → `OP.GG MCP` (`lol_list_aram_augments`) como fallback degradado (ou MCP puro quando desabilitado).
- **Escala canônica de tiers (`0..=4`):** todos os parsers (Ranqueada, ARAM Clássico/Mayhem, Arena e builds no Champ Select) normalizam os tiers 1-based (`1..=5`) do OP.GG para a escala canônica 0-based `0 = OP`, `1 = Tier 1`, `2 = Tier 2`, `3 = Tier 3` e `4 = Tier 4`, compartilhada na UI via `src/components/ui/championTier.ts`.
- **Conformidade (*Riot Game Integrity*):** o app opera 100% localmente via LCU, sem leitura de memória nem automação em partida. Caso o projeto venha a ser registrado futuramente no *Riot Developer Portal*, revisar a conformidade com políticas específicas por modo (ex.: restrições de visibilidade de *win rates* no modo Arena).

## 2. Regras de Modularização e Limites
- **Teto de linhas por arquivo (`npm run check:lines`):**
  - **Rust (`src-tauri/src/` e `src-tauri/crates/`):** máximo de **350 linhas** por arquivo (extraindo `*_tests.rs` ou submódulos coesos).
  - **Frontend (`src/`):** máximo de **250 linhas** por arquivo `.ts`/`.tsx` (exceto `src/types/bindings.ts`, gerado automaticamente) e **450 linhas** por arquivo `.css` (`LEGACY_BASELINE` zerado).
  - **Scripts (`scripts/`):** máximo de **350 linhas** por arquivo `.mjs` (`LEGACY_BASELINE` zerado).
- **Padrão de módulos Rust 2018+:** usar `modulo.rs` + diretório `modulo/` em vez de `mod.rs` genéricos.
- **Isolamento IPC no Frontend:** toda chamada a `invoke`, `listen`, `convertFileSrc` e consumo de `src/types/bindings.ts`, `@tauri-apps/api` ou `@tauri-apps/plugin-*` fica encapsulada em `src/services/ipc/`. Componentes `.tsx` nunca importam pacotes `@tauri-apps/*` diretamente.
- **Separação UI vs. Domínio:** `src/features/<dominio>/` concentra componentes, hooks, tipos e estilos do domínio; `src/components/ui/` contém apenas componentes visuais puros.

## 3. Estrutura Principal (Fonte Única da Verdade)

### Divisão do Cargo Workspace Rust (`src-tauri/`)
- **`schumaz-models` (`src-tauri/crates/schumaz-models/`):** contratos puros `serde` + `specta::Type` (`aram`, `arena`, `build`, `ddragon`, `diagnostics`, `injector`, `ipc_commands*`, `ipc_events`, `ipc_export`, `lcu`, `matchups`, `profile`, `ranked`, `settings`, `skills`, `updater`, `ws`) e binário `export_bindings` para gerar `src/types/bindings.ts` sem compilar nem linkar Tauri/WebView2.
- **`schumaz-domain` (`src-tauri/crates/schumaz-domain/`):** serviços puros de domínio, caches RAM/LZ4, parsers OP.GG/LCU, regras de injeção, logging e políticas de atualização (`build_provider`, `draft_session`, `lcu_injector`, `lcu_parsers`, `logging`, `profile_provider`, `storage`, `updater`) — zero dependência de `tauri`, `webview2-com`, `winreg`, `irelia`, `tungstenite` ou `sysinfo`.
- **`schumazgg` / `schumazgg_lib` (`src-tauri/src/`):** casca fina desktop Tauri v2 contendo bootstrap/tray/WebView2 (`app_bootstrap`), handlers IPC (`commands`), cliente REST LCU (`lcu_connector`), atores WebSocket/polling (`ws_listener`), adaptadores live (`lcu_injector`, `profile_provider`, `updater`), eventos tipados (`models/events.rs`) e testes de integração (`tests/integration/`).

### Organização do Frontend (`src/`)
- **`src/features/<domínio>/`:** cada domínio co-loca componentes, hooks, helpers, armazenamento/persistência, CSS modulares e testes em `__tests__/`:
  - **`champ-select/`:** sessão LCU, pré-seleção de lobby (Swiftplay), `IdleState` (`IdleState.css`), hidratação de snapshot, igualdade estrutural (`lcuPayloadEquality`) e auto-injeção (`useLcuEvents`, `lcuBuildActions`, `lcuEventListeners`, `lcuSnapshotHydration`).
  - **`profile/`:** Perfil 2.0 em 3 sub-abas com keep-alive, warm-mount/prefetch idle (`profileSubTabs`) e cache LRU de 16 placares (`ProfileHeroCard`, `ProfileRankedPill`, `ProfileOverviewView`, `ProfileRecentFormCard`, `ProfileRecentPoolCard`, `ProfileOverviewLatestMatchesCard`, `ProfileMatchesCard`, `ProfileMatchesFilterSummary`, `MatchCardItem`, `ProfileMasteriesView`, `ProfileMasteryCatalogCard`, `ProfileWallpaperBackdrop`, `ProfileRefreshButton`, `MatchRowSummary`, `MatchItemsGrid`, `MatchScoreboardDrawer`, `ScoreboardArenaGrid`, `ScoreboardTeamTable`, `ScoreboardLoadoutCell`, `ScoreboardSharedCells`) + helpers/hooks (`profileAnalytics`, `profileHelpers`, `profileMasteryHelpers`, `useCopyRiotId`, `usePlayerProfile`, `useProfileMetaSummary`, `useMatchHistoryPagination`, `useMatchScoreboard`) e CSS fatiados (`ProfileResponsive.css`).
  - **`ranked/`:** Tier list Solo/Duo e explorador de builds (`RankedTab`, `RankedToolbarCard`, `RankedTierListCard`, `RankedChampionRow`, `RankedChampionDetail`, `useRanked`, `rankedHelpers`, `rankedStorage`).
  - **`arena/`:** Arena (`ArenaTab`, `ArenaToolbarCard`, `ArenaTierListCard`, `ArenaChampionRow`, `ArenaChampionDetail`, `useArena`, `arenaHelpers`, `arenaStorage`).
  - **`aram/`:** seletor de modo (`AramModeChooser`), ARAM Clássico (`AramClassicView`, `AramClassicList`, `AramClassicChampionDetail`, `useAramBuilds`) e ARAM Mayhem (`AramMayhemView`, `AramMayhemChampionsCol`, `AramMayhemAugmentsPanel`, `AramMayhemBuildPanel`, `AramMayhemResponsive.css`, `useAram`, `useAramTierLists`).
  - **`settings/`:** seções (`SettingsGeneralSection`, `SettingsAutomationSection`, `SettingsAppearanceSection`, `SettingsSystemSection` + subseções de Cache, Diagnóstico com pílulas somente leitura de saúde/cache, Gráficos e Updates), modais lazy (`ClearCacheModal`, `ResetFavoritesModal`, `FlashOnboardingModal`, `LanguageOnboardingModal`, `PatchProtectionModal`) e hooks/helpers (`usePreferences`, `preferencesHydration`, `preferencesStorage`, `useFavoriteChampions`, `useProfileAppearance`, `useAutostart`, `useLocalCache`, `useDiagnostics`).

### Árvore de Diretórios
```text
├── docs/                                # Referências curtas (ler apenas se solicitado explicitamente)
├── scripts/                             # Automação de build/release, check:lines e higiene do target Cargo
├── src/
│   ├── assets/                          # Ícones locais e bandeiras SVG (`flags/`, `spells/`, `app-icon.png`)
│   ├── components/
│   │   ├── index.ts
│   │   └── ui/                          # Componentes visuais puros (ArenaAugmentsCard, ArenaSynergiesCard, BuildPanelsResponsive.css, BuildSelector, BuildTooltips, ChampHeroTop, championTier, ErrorBoundary, ErrorFallbackCard, FallbackImage, FavoriteControls, FilterDropdown*, FiltersHeader, FrozenTab, InjectionStatusPills, InlineErrorAlert, ItemBlocks, LaneMatchups*, LanguageFlag, LoadingIndicators, LobbySlotsBar, MatchTooltips, Modal.css, NavigationDock, PatchProtectionIndicator, RegionFlag, RuneMayhemNotice, RunePagesSelector, RuneTree, SearchInput, searchInputFocus, SkillOrder*, SpellsBar, StartupLoadingScreen, StatusDock, Tooltip, TooltipProvider, useAnchoredPopover, useDockPillIndicator, winRate, helpers de UI)
│   ├── features/                        # Domínios isolados (componentes, hooks, helpers, CSS e `__tests__/`)
│   │   ├── aram/
│   │   ├── arena/
│   │   ├── champ-select/
│   │   ├── profile/
│   │   ├── ranked/
│   │   └── settings/
│   ├── hooks/                           # Hooks transversais do shell (`useAppBootstrap`, `useAppUpdater`, `useCacheClearInvalidation`, `useDesktopShortcuts`, `useHoverBuildPrewarm`, `useModalFocusTrap`, `useSubviewTransition`, `useTabTransition`, `useTierBuildController`, `useWindowControls`, `useWindowMinimized` e helpers)
│   ├── i18n/                            # Contexto de tradução, registro lazy por idioma (`localeRegistry.ts`) e dicionários fatiados (`locales/{pt,en}/{core,build,settings,tabs}.ts`, `types/`)
│   ├── services/ipc/                    # Adaptadores IPC tipados por domínio (`aram`, `arena`, `assets`, `build`, `diagnostics`, `injector`, `lcu`, `profile`, `ranked`, `settings`, `updater`, `window`)
│   ├── styles/                          # Tokens e folhas compartilhadas (`tokens-shell`, `shell-header`, `shell-viewport-power`, `cards-controls`, `filter-controls`, `navigation-dock`, `loading-skeleton`, `page-transitions`, `shared-badges`, `TierListShared`, `TierListPillsStates`)
│   ├── types/
│   │   ├── bindings.ts                  # Gerado pelo `export_bindings` (consumo restrito a `src/services/ipc/`)
│   │   └── index.ts                     # Tipos locais de UI e reexports de tipos puros
│   ├── utils/                           # Helpers puros transversais (`assets.ts`, `augmentRarity.ts`, `championRouting.ts`, `championSearch.ts`, `spells.ts`, `uiHardening.ts`)
│   ├── __tests__/                       # Testes transversais de UI, hooks, IPC e arquitetura CSS
│   ├── lazyTabs.ts                      # Lazy imports das 5 abas não iniciais + idle-prefetch de `ChampSelectTab`
│   ├── appNavigation.ts                 # Orquestração de navegação entre abas e roteamento contextual
│   ├── appTabsModels.ts                 # Modelos agrupados de props para o `AppTabsViewport`
│   ├── AppTabsViewport.tsx              # Viewport de abas conectando os domínios do shell
│   ├── StartupBootstrapOverlay.tsx      # Overlay irmão que isola `useAppBootstrap` e `StartupLoadingScreen` do shell
│   ├── App.tsx                          # Orquestrador raiz e overlays de inicialização/onboarding
│   └── main.tsx                         # Entrypoint React
└── src-tauri/                           # Cargo Workspace raiz (3 crates)
    ├── .cargo/config.toml               # Configuração do linker `rust-lld.exe` para Windows MSVC
    ├── Cargo.toml                       # Manifesto do workspace (`.`, `crates/schumaz-models`, `crates/schumaz-domain`)
    ├── tauri.conf.json                  # Configuração da janela, bundle e CSP Tauri v2
    ├── build.rs                         # Build script Tauri
    ├── capabilities/default.json        # Permissões Tauri v2 aprovadas (`opener:default`, `updater:default`, etc.)
    ├── icons/                           # Ícones multiplataforma (desktop, NSIS, Android/iOS)
    ├── nsis/installer.nsi               # Customizações do instalador Windows NSIS
    ├── crates/
    │   ├── schumaz-models/              # Crate de contratos IPC/domínio + bin `export_bindings`
    │   │   ├── Cargo.toml
    │   │   └── src/
    │   │       ├── bin/export_bindings.rs
    │   │       ├── lib.rs               # Reexports e helpers de exportação
    │   │       └── {aram,arena,build,ddragon,diagnostics,injector,ipc_commands,ipc_commands_system,ipc_events,ipc_export,lcu,matchups,profile,ranked,settings,skills,updater,ws}.rs
    │   └── schumaz-domain/              # Crate de domínio puro (sem Tauri/WebView2/irelia/sysinfo)
    │       ├── Cargo.toml
    │       └── src/
    │           ├── lib.rs
    │           ├── build_provider.rs + build_provider/   # `analytics/{aram,arena,mcp_dsl,ranked}`, `ddragon/`, `fallback/`, `items/`, `runes/`, `skills/`, `spells/`, `cache.rs`, `models.rs`, `patch.rs`, `query.rs`, `service*.rs` + `service_helpers/`
    │           ├── draft_session.rs + draft_session/     # `coordinator.rs`, `extract.rs`, `gameflow_rules.rs`, `lobby.rs`, `reconcile_state.rs`, `ws_protocol.rs`
    │           ├── lcu_injector.rs + lcu_injector/       # `injection*.rs`, `item_sets.rs`, `lobby_*.rs`, `payloads.rs`, `preferences.rs`, `selections.rs`, `spell_rules.rs`
    │           ├── lcu_parsers.rs + lcu_parsers/         # `discovery_*.rs`, `endpoints.rs`, `missions_*.rs`, `summoner.rs`
    │           ├── logging.rs + logging/                 # `diagnostics.rs`, `metrics.rs`, `sanitizer.rs` + `sanitizer/matchers.rs`, `writer.rs` + `writer/actor.rs`
    │           ├── profile_provider.rs + profile_provider/ # `cache.rs` + `cache/{ram_cache,relocalize,scoreboard_cache}.rs`, `challenges_parser.rs`, `masteries_parser.rs`, `matches_parser.rs`, `match_metadata.rs`, `meta_summary.rs`, `queue_mapper.rs`, `ranked_parser.rs`, `scoreboard_parser/`, `service.rs` + `service/{history,live_fetch}.rs`, `skins.rs`
    │           ├── storage.rs + storage/                 # `assets/` (`codec.rs`), `gc/`, `settings/`, `graphics.rs`, `lz4_cache.rs`, `paths.rs`, `singleflight.rs`, `tiered_cache.rs`, `window_bounds.rs`
    │           └── updater.rs + updater/                 # `policy.rs`, `portable.rs`, `release_probe.rs`
    ├── src/                             # Casca fina Tauri v2 (`schumazgg` / `schumazgg_lib`, sem `mod.rs`)
    │   ├── main.rs                      # Entrypoint binário Windows
    │   ├── lib.rs                       # Setup Tauri (plugins, tray, lifecycle) e paridade `tauri-specta`
    │   ├── app_bootstrap.rs + app_bootstrap/   # `prewarm.rs`, `tray.rs`, `webview_hardening.rs`, `webview_power.rs`, `win32_sizemove/`, `window_events/`, `window_factory.rs`
    │   ├── commands.rs + commands/             # Handlers IPC finos (`aram`, `arena`, `build`, `diagnostics`, `injector`, `lcu`, `ranked`, `system`)
    │   ├── lcu_connector.rs + lcu_connector/   # `client.rs`, `discovery.rs`, `endpoints/`, `missions_runner.rs`, `monitor.rs`, `riotgames.pem`
    │   ├── lcu_injector.rs + lcu_injector/     # `live_injection.rs`, `live_lobby.rs`, `service.rs`
    │   ├── models.rs + models/events.rs        # Reexport de `schumaz-models` + wrappers `tauri_specta::Event`
    │   ├── profile_provider.rs                 # Adaptador `ProfileLcuClient` sobre `LcuConnection`
    │   ├── updater.rs                          # Adaptador Tauri/winreg (Portable + probe HTTP)
    │   └── ws_listener.rs + ws_listener/       # `actor.rs`, `filter_reinject.rs` + `filter_reinject/`, `gameflow.rs`, `lobby_actions.rs`, `lobby_handler.rs`, `polling.rs`, `reconcile.rs` + `reconcile/`, `session_handler.rs`, `subscription.rs`, `ws_client.rs` + `ws_client/`
    └── tests/
        ├── fixtures/{arena,ranked}/            # Payloads reais sanitizados para regressão
        └── integration/                        # Testes de integração com `wiremock` (`main`, `analytics`, `arena_real_payloads`, `ddragon`, `ddragon_items`, `ranked_matchups_real_payloads`, `updater_probe`)
```

## 4. Onde Cada Integração Reside
| Integração / Domínio | Arquivos Principais | Referência Curta |
| :--- | :--- | :--- |
| **LCU REST & Auth** | `src-tauri/src/lcu_connector.rs` (`lcu_connector/`) + `crates/schumaz-domain/src/lcu_parsers/` | `docs/lcu-api.md` |
| **LCU WebSocket / Draft** | `src-tauri/src/ws_listener/` (`actor.rs`, `subscription.rs`, `polling.rs`, `reconcile.rs` + `reconcile/gateway.rs`, `ws_client/` + `stop_control.rs`) + `crates/schumaz-domain/src/draft_session/` | `docs/lcu-api.md` |
| **LCU Injeção (Runas/Spells/Itens)** | `src-tauri/src/lcu_injector/` (`live_injection.rs`, `live_lobby.rs`) + `crates/schumaz-domain/src/lcu_injector/` (`payloads.rs`, `injection.rs`, `spell_rules.rs`) | `docs/lcu-api.md` |
| **OP.GG Analytics (REST & MCP)** | `crates/schumaz-domain/src/build_provider/analytics/` (`client.rs`, `cooldown.rs`, `versions.rs`, `positions.rs`, `matchups.rs`, `rest_extractors.rs`, `rest_parser.rs`, `mcp_{dsl,parser,extractors,stats}.rs`, `ranked.rs`, `arena/`, `aram.rs`, `aram/{augments,mcp_augments,meta_catalog,next_f_stream,parsers,cache,html_extract,tooltip_clean}.rs`) | `docs/opgg-api.md` |
| **DataDragon Cache & Assets** | `crates/schumaz-domain/src/build_provider/ddragon.rs` (`ddragon/{augment_calc,augment_interpolate,tooltip_parser,...}.rs`), `crates/schumaz-domain/src/storage/assets.rs` (`assets/`), `src/utils/assets.ts` | — |
| **Lógica de Itens (5 blocos / builds)** | `crates/schumaz-domain/src/build_provider/items/` (`blocks.rs`, `options.rs`, `classification.rs`, `affinity.rs`) | — |
| **System Tray, Autostart, GPU & WebView2** | `src-tauri/src/app_bootstrap/` (`tray.rs`, `window_factory.rs`, `prewarm.rs`, `window_events/` + `persistence.rs`, `webview_hardening.rs`, `webview_power.rs`, `win32_sizemove/`), `crates/schumaz-domain/src/storage/{graphics,window_bounds}.rs`, `src/utils/uiHardening.ts`, `src/hooks/useWindowMinimized.ts`, `src-tauri/src/lib.rs`, `src-tauri/src/commands/system.rs` | `docs/tauri-v2-capabilities.md` |
| **Logs Rotativos & Diagnóstico Local** | `crates/schumaz-domain/src/logging.rs` (`logging/{writer,sanitizer,metrics,diagnostics}.rs`), `commands/diagnostics.rs`, `crates/schumaz-models/src/diagnostics.rs` (`DiagnosticCacheMetrics`), `src/services/ipc/diagnostics.ipc.ts`, `src/features/settings/{useDiagnostics.ts,SettingsDiagnosticsSubsection.tsx}` | `docs/tauri-v2-capabilities.md` |
| **Cache em Camadas, Singleflight, Pre-Warm & GC** | `crates/schumaz-domain/src/storage/{tiered_cache.rs,singleflight.rs,lz4_cache.rs,gc.rs}`, `build_provider/{cache,service_entry_points}.rs`, `commands/build.rs`, `profile_provider/cache/`, `src/hooks/useHoverBuildPrewarm.ts` | — |
| **Persistência & Preferências** | `src/features/settings/` + `crates/schumaz-domain/src/storage/settings/` + `crates/schumaz-domain/src/lcu_injector/` | — |
| **Auto-Update & Portable (NSIS)** | `src-tauri/src/updater.rs`, `crates/schumaz-domain/src/updater/`, `crates/schumaz-models/src/updater.rs`, `src/services/ipc/updater.ipc.ts`, `src/hooks/useAppUpdater.ts`, `src/components/ui/StatusDock.tsx` | `docs/tauri-v2-capabilities.md` |
| **Contrato IPC (Backend -> Frontend)** | `crates/schumaz-models/src/` + `src-tauri/src/{commands,models}/` → `src/types/bindings.ts` → `src/services/ipc/` | — |
| **Capabilities, CSP & Janela Tauri v2** | `src-tauri/capabilities/default.json`, `src-tauri/tauri.conf.json` | `docs/tauri-v2-capabilities.md` |
| **Diretrizes Visuais Desktop** | `src/styles/`, `src/features/*/*.css`, `src/components/ui/` | `docs/ui-guidelines.md` |

## 5. Otimização de Build Dev & Higiene do `src-tauri/target`
Para manter `npm run tauri dev`, `cargo clippy` e `cargo test` incrementais, evitando recompilações completas e desgaste prematuro do SSD:
- **Linker LLVM (`src-tauri/.cargo/config.toml`):** usa `linker = "rust-lld.exe"` em `x86_64-pc-windows-msvc`, acelerando a linkagem de `.exe`/`.pdb` no Windows sem alterar o ABI MSVC.
- **Cargo Workspace desacoplado (`src-tauri/Cargo.toml` + `crates/`):** `schumaz-models` gera `src/types/bindings.ts` e compila sem Tauri/WebView2, e `schumaz-domain` executa os testes unitários puros (~1–2s) sem linkar WebView2/Windows GUI. A casca `schumazgg` concentra `commands/`, `app_bootstrap/`, `ws_listener/` e `lcu_connector/`.
- **Alvo Desktop puro e sem harnesses vazios:** `[lib]` usa apenas `crate-type = ["rlib"]` e `doctest = false`, enquanto os binários `[[bin]]` (`schumazgg` na raiz e `export_bindings` em `crates/schumaz-models`) usam `test = false` para não compilar/linkar executáveis de teste sem testes.
- **Perfil `[profile.dev]` enxuto e flags unificadas:** mantém `incremental = true` com `debug = "line-tables-only"` no workspace raiz (`src-tauri/Cargo.toml`) e `debug = false` em `package."*"` e `build-override` (sem alterar `[profile.release]` nem duplicar perfis nos subcrates). A severidade de warnings usa `CARGO_BUILD_WARNINGS="deny"` (em vez de `-- -D warnings` ou alternância de `RUSTFLAGS`), permitindo que `tauri dev`, `cargo check`, `cargo clippy` e `cargo test` compartilhem o mesmo cache.
- **Poda cirúrgica de sessões órfãs em `incremental/` (`scripts/incremental-prune.mjs`, `scripts/sweep-cargo-target.mjs` e `scripts/run-tauri.mjs`):**
  - Ao rodar `npm run tauri dev` ou `npm run tauri:sweep:auto`, a manutenção inspeciona apenas os diretórios `target/*/incremental/`, mantendo as **3 sessões mais recentes** por crate (`dev`, `test`, `clippy`) e removendo apenas hashes órfãos antigos — **sem jamais apagar `deps/` ativos** (substituindo o antigo `cargo-sweep --maxsize`, que causava *cache thrashing*). Pode ser ignorado via `SCHUMAZ_SKIP_CARGO_SWEEP=1`.
  - Scripts disponíveis: `npm run tauri:prune` (poda apenas `incremental/` órfãos), `npm run tauri:sweep` (poda + `cargo sweep --toolchains --time 30`) e `npm run tauri:sweep:auto` (poda silenciosa no gatekeeper final).
- **Isolamento do `rust-analyzer` (`.vscode/settings.json`):** define `"rust-analyzer.cargo.targetDir": true` para isolar o check do IDE em `target/rust-analyzer` e evitar disputa de *file lock* e invalidação cruzada no Windows.
