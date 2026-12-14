# Changelog

All notable changes to **schumaz.gg** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.7.0] - 2026-12-14

### English

Major performance, stability, ARAM Mayhem accuracy, and quality-of-life release eliminating **mouse/click UI CPU spikes**, restoring **complete S–E ARAM Mayhem Augments** (including `"Empower!"` without ghost Tier E cards), moving **disk `.lz4` and `sysinfo` I/O off Tokio async workers**, hardening **WebView2 power transitions, LCU injection, and cache/patch rollover**, and adding **live auto-injection status pills**, **scoreboard Riot ID copy & offline match shortcuts**, **interactive read-only spell pair previews**, **shortcut/navigation polish**, and **low-height compact toolbars**.

#### Added
- **Live Auto-Injection Status Pills (`InjectionStatusPills.tsx`, `ChampHeroTop.tsx`, `useLcuEvents.ts`)**: Displays compact read-only per-champion status pills (`Runes ✓ · Spells ✓ · Items ✓`) in the Champion Select hero header consuming backend `BuildInjected` events, with discrete tooltips for disabled preferences or injection errors.
- **Scoreboard Riot ID Copy & Direct Profile Build Shortcuts (`ScoreboardSharedCells.tsx`, `ProfileLeftColumn.tsx`, `MatchRowSummary.tsx`)**: Allows one-click copying of any participant's Riot ID (`Name#Tag`) in expanded scoreboards, makes the **Highlighted Champion** card clickable to open its build, and lets clicking any match row's champion portrait open its contextual build even when the LoL client is offline.
- **Interactive Read-Only Summoner Spell Pair Previews (`SpellsBar.tsx`, `RankedChampionDetail.tsx`, `AramClassicChampionDetail.tsx`, `AramMayhemBuildPanel.tsx`)**: Decoupled spell-pair selection from LCU spell inversion so players can preview top-2 summoner spell pairs across Ranked, Classic ARAM, and ARAM Mayhem detail views.
- **Champ Select Dock Activity Indicator & Shortcut Polish (`NavigationDock.tsx`, `SearchInput.tsx`, `useDesktopShortcuts.ts`)**: Added a static amethyst activity dot on the **Runes** dock button whenever Champion Select is active while browsing another tab, added `Escape` handling in `SearchInput` (clears text first, then blurs), enabled `Ctrl+1..6` tab switching while search is focused, and mapped `Alt+←` / Mouse Back to return from **Build & Spells** to **Augments** in ARAM Mayhem.
- **Adaptive Compact Tier-List Toolbar (`TierListShared.css`, `RankedTab.css`, `ArenaTab.css`)**: Compacts toolbar headers and vertical spacing under `@media (max-height: 680px)`, recovering ~80–90px (~2 extra visible champion rows) on `840×600` and `1366×768` viewports without hiding filters.
- **Discrete Inline Error Alerts on Loaded Views (`InlineErrorAlert.tsx`, `ChampSelectTab.tsx`, `ProfileTab.tsx`, detail views)**: Surfaces non-destructive inline error banners when refreshes or filter fetches fail while a build or profile is already displayed.

#### Changed
- **Complete HTML RSC Pipeline for ARAM Mayhem Augments (`analytics/aram/augments.rs`, `meta_catalog.rs`, `parsers.rs`)**: Switched ARAM Mayhem Augments to full HTML RSC as the primary source (all 6 tiers S/A/B/C/D/E in a single request using canonical DataDragon `key_name` slugs such as `Wukong` → `monkeyking`, plus meta-catalog description backfill), keeping Stale-While-Error `.lz4` → MCP as a degraded fallback.
- **External Provider Branding Hygiene in Errors & Logs (`analytics/cooldown.rs`, `logging/sanitizer.rs`)**: Replaced external provider names with neutral labels in analytics error strings, stripped upstream request URLs via `err.without_url()`, and redacted external provider domains in the local diagnostic log sanitizer.
- **Zeroed CSS `LEGACY_BASELINE` & Shared Pipeline/Hook Extractions (`check-line-limits.mjs`, `storage/tiered_cache.rs`, `useTierBuildController.ts`, `useWindowControls.ts`, `ws_listener/filter_reinject/`)**: Split `MatchScoreboard.css`, `RuneTree.css`, `tokens-shell.css`, `cards-controls.css`, and `TierListShared.css` below 450 lines; consolidated the RAM → Singleflight → Disk pipeline in `TieredCache` across Ranked, ARAM, Arena, and build service; extracted `useTierBuildController` and `useWindowControls` (removing `window.ipc` from `StatusDock.tsx`); and modularized `filter_reinject.rs`.
- **Dynamic Patch Probe & Item Classification Cleanup (`analytics/ranked.rs`, `items/classification.rs`, `ddragon/item_parser.rs`)**: Removed `TREND_PROBE_CHAMPION_ID` by deriving the patch-trend probe champion dynamically and restricted static item-classification fallbacks strictly to empty DataDragon sets.
- **Cleaner Profile Hero Header (`ProfileHeroCard.tsx`)**: Removed the wallpaper skin badge overlay from the Profile hero card for a cleaner visual header.

#### Performance
- **Eliminated Mouse-Move & Click UI CPU Spikes (`storage/graphics.rs`, `TooltipProvider.tsx`, `FilterDropdownMenu.tsx`, `useTabTransition.ts`, `AppTabsViewport.tsx`)**: Removed aggressive WebView2 GPU caps (`--force-gpu-mem-available-mb=64`, `--gpu-program-cache-size-kb=2048`) that caused tile eviction/shader stalls, replaced per-trigger portals with a singleton `<Tooltip>` provider featuring hover-intent delay and lazy content, limited `FilterDropdown` `scrollIntoView` to keyboard navigation, isolated Profile `backdrop-filter` with CSS containment and compositor-only hovers, eliminated `useTabTransition` double renders, stabilized `TabErrorBoundary` props, and memoized heavy subtrees (`MatchRowSummary`, `RankedTierListCard`, `ArenaTierListCard`, `ItemBlocks`, `RuneTree`).
- **Async Disk `.lz4`, `sysinfo` & Diagnostics I/O (`storage/tiered_cache.rs`, `ddragon/cache.rs`, `lcu_connector/discovery.rs`, `commands/diagnostics.rs`)**: Moved synchronous `.lz4` reads/writes, `atomic_write` retries, `LcuConnection::connect_async()` credential discovery on cache miss, and diagnostics cache peeks off Tokio async workers via `spawn_blocking`.
- **Lower Latency Across Champ Select, ARAM, Profile & Assets (`ws_listener/`, `analytics/aram.rs`, `storage/assets/`, `profile_provider/`)**: Resolved cached `summoner_id` outside `inject_lock`, moved ARAM disk probing inside `Singleflight`, decoupled `schumaz-asset://` disk writes from immediate response delivery, and parallelized Profile DataDragon/LCU/skin fetches with an L1 profile cache.
- **Bounded Long-Session RAM & Lazy Locale Refetches (`storage/tiered_cache.rs`, `ddragon/disk.rs`, `ddragon/cache.rs`, `useRanked.ts`, `useArena.ts`, `useAramBuilds.ts`)**: Added LRU entry caps and expiry pruning to `TieredCache`, evicted inactive DataDragon locales and expired cooldowns during `trim_idle_memory_caches()`, deduplicated `item_classifications` in `DataDragonDiskBundle`, and deferred locale-switch build refetches on inactive tabs.

#### Fixed
- **ARAM Mayhem Missing S/A/B Tiers, `"Empower!"` (`3176`) & Ghost Tier E Cards (`ddragon/augments.rs`, `analytics/aram/{parsers,cache,augments}.rs`, `useAram.ts`)**: Restored all S/A/B tiers previously truncated by MCP, preserved `"Empower!"` (`id: 3176` with blank CDragon `nameTRA`), filtered ~32 inactive ghost cards from Tier E, and automatically revalidated legacy `.lz4`/RAM caches missing `tier < 3` without persisting degraded MCP payloads for 72h.
- **WebView2 Cross-Thread Power & Visibility Races (`app_bootstrap/webview_power.rs`, `ws_listener/gameflow.rs`)**: Guarded cross-thread visibility/suspend callbacks with `SeqCst` target checks and serialized gameflow power sync on the main thread to prevent blank or stuck-invisible windows.
- **LCU Injection, Swiftplay Slot Safety & Draft Reconciliation (`live_injection.rs`, `lcu_injector/service.rs`, `ws_listener/`, `reconcile_state.rs`, `lcu_connector/endpoints/`)**: Propagated `create_rune_page` errors when no deletable page exists, restricted Swiftplay filter reinjection to matching `champion_id` and active slots, reused active session builds and serialized manual injections under `inject_lock` with post-lock re-evaluation in finalization, invalidated draft state on queue/role swaps while skipping Practice Tool (`-1`) re-polling, and propagated LCU credential invalidation on `raw_client()` errors.
- **Cache Rollover, TTLs & DataDragon Refresh Safety (`analytics/versions.rs`, `analytics/positions.rs`, `analytics/aram/cache.rs`, `ddragon/fetch.rs`)**: Prevented synthetic fallback builds from poisoning L1 RAM, unified `locale`/`flash_key` DataDragon enrichment, enforced RAM/disk TTLs on version peeks and positions (`45s` stale-while-error cap), invalidated unversioned ARAM `.lz4` caches when `known_latest` exists, refused persisting incomplete DataDragon metadata, and serialized `refresh_ddragon_if_outdated` via mutex.
- **Frontend Hooks, StrictMode Purity & Listener Cleanup (`useAppBootstrap.ts`, `usePlayerProfile.ts`, `useAram.ts`, `usePreferences.ts`, `useLocalCache.ts`, `useArena.ts`, `lcuEventListeners.ts`, `App.tsx`)**: Fixed splash exit hang on `reducedMotion` cleanup, guarded async races across Profile/Arena/Preferences/Cache hooks, deferred ARAM Mayhem augment fetches until the tab is active, removed impure `setState` updaters under `React.StrictMode`, marked inactive tabs stale on 48h patch-protection toggles, fixed double cache-clear invalidation and stuck `loading` flags, used `Promise.allSettled` in `subscribeToLcuEvents`, reset rune/build indices on filter changes, and passed active `champion_id` + `isArenaBuildContext` on Flash key swap.
- **Portal Graphics Modes, Responsive Scaling (`840×600`→`4K`) & Keyboard Focus (`App.tsx`, `MatchScoreboard.css`, `FilterDropdownMenu.tsx`, `PatchProtectionIndicator.tsx`, `useAnchoredPopover.ts`, CSS)**: Synced graphics-mode classes on `document.documentElement` so Portal overlays and Profile wallpaper obey `.app-minimized`/`.gpu-effects-disabled`, fixed scoreboard horizontal clipping (`861–1225px`) with container queries and earlier `ProfileHeroCard` wrapping (`1080px`), portaled `FilterDropdownMenu` and `PatchProtectionIndicator`, added `ResizeObserver` popover auto-close, scaled `StatusDock`/`Tooltip`/`RuneTree`/`ProfileMasteriesModal`, and restored `:focus-visible` focus rings across 9 interactive controls.

### Português (BR)

Grande release focada em **desempenho de CPU/GPU, estabilidade, precisão total do ARAM Desordem e qualidade de vida**, eliminando **picos de CPU ao mover o mouse e clicar na UI**, restaurando **todos os tiers S–E de Aprimoramentos no ARAM Desordem** (incluindo `"Fortalece!"` e removendo cartas fantasma do Tier E), tirando **I/O síncrono de `.lz4` e `sysinfo` das threads assíncronas do Tokio**, blindando **WebView2, injeção no LCU e virada de patch/cache**, e trazendo **indicador ao vivo da auto-injeção**, **cópia de Riot ID no placar e atalhos offline no histórico**, **preview interativo de feitiços em modo leitura**, **polimento de atalhos** e **cabeçalho compacto em janelas baixas**.

#### Adicionado
- **Indicador ao Vivo de Auto-Injeção no Champ Select (`InjectionStatusPills.tsx`, `ChampHeroTop.tsx`, `useLcuEvents.ts`)**: Exibe pílulas compactas somente leitura por campeão (`Runas ✓ · Feitiços ✓ · Itens ✓`) no cabeçalho do Champ Select consumindo o evento `BuildInjected` do backend, com tooltips discretos para preferências desativadas ou falhas.
- **Cópia de Riot ID no Placar & Atalhos Diretos no Perfil (`ScoreboardSharedCells.tsx`, `ProfileLeftColumn.tsx`, `MatchRowSummary.tsx`)**: Permite copiar o Riot ID (`Nome#Tag`) de qualquer jogador no placar expandido com 1 clique, torna o card **Campeão em Destaque** clicável para abrir sua build e permite abrir a build contextual clicando no retrato do campeão no histórico mesmo com o cliente do LoL offline.
- **Preview Interativo dos Pares de Feitiços em Modo Leitura (`SpellsBar.tsx`, `RankedChampionDetail.tsx`, `AramClassicChampionDetail.tsx`, `AramMayhemBuildPanel.tsx`)**: Desacopla a seleção de par de feitiços da inversão no LCU para permitir alternar e inspecionar os top-2 pares nas abas Ranqueada, ARAM Clássico e ARAM Desordem.
- **Indicador de Champ Select na Dock & Polimento de Atalhos (`NavigationDock.tsx`, `SearchInput.tsx`, `useDesktopShortcuts.ts`)**: Ponto ametista estático no botão **Runas** da `NavigationDock` quando houver Champ Select ativo fora dessa aba, suporte a `Escape` no `SearchInput` (limpa texto primeiro, depois desfoca), `Ctrl+1..6` funcionando com foco na busca e `Alt+←`/botão voltar do mouse retornando de **Build & Feitiços** para **Aprimoramentos** no ARAM Desordem.
- **Cabeçalho Compacto Adaptativo em Janelas Baixas (`TierListShared.css`, `RankedTab.css`, `ArenaTab.css`)**: Compacta o toolbar das Tier Lists Ranqueada e Arena sob `@media (max-height: 680px)`, recuperando ~80–90px verticais (~2 linhas extras de campeões visíveis em `840×600` e `1366×768`) sem ocultar filtros.
- **Alertas Inline Discretos em Telas Já Carregadas (`InlineErrorAlert.tsx`, `ChampSelectTab.tsx`, `ProfileTab.tsx`, detalhes de campeão)**: Exibe banners de erro não destrutivos quando atualizações ou filtros falham com build ou perfil já carregado na tela.

#### Alterado
- **Pipeline HTML RSC Completo para Aprimoramentos do ARAM Desordem (`analytics/aram/augments.rs`, `meta_catalog.rs`, `parsers.rs`)**: Adota o HTML RSC completo como fonte primária (todos os 6 tiers S/A/B/C/D/E em 1 única requisição com resolução de slug canônico `key_name` do DataDragon, como `Wukong` → `monkeyking`, além de backfill de descrições via catálogo meta), mantendo Stale-While-Error `.lz4` → MCP como fallback degradado.
- **Higiene Estrita de Marca Externa em Erros e Logs (`analytics/cooldown.rs`, `logging/sanitizer.rs`)**: Substitui referências a fontes externas por rótulos neutros nas mensagens de erro de analytics, remove URLs externas com `err.without_url()` e aplica redação de domínios externos no sanitizador de logs de diagnóstico.
- **Zero `LEGACY_BASELINE` em CSS & Extrações Compartilhadas (`check-line-limits.mjs`, `storage/tiered_cache.rs`, `useTierBuildController.ts`, `useWindowControls.ts`, `ws_listener/filter_reinject/`)**: Fatiamento de `MatchScoreboard.css`, `RuneTree.css`, `tokens-shell.css`, `cards-controls.css` e `TierListShared.css` abaixo de 450 linhas; unificação do pipeline RAM → Singleflight → Disco em `TieredCache` para Ranqueada, ARAM, Arena e serviço de builds; extração de `useTierBuildController` e `useWindowControls` (removendo `window.ipc` de `StatusDock.tsx`); e modularização de `filter_reinject.rs`.
- **Sonda de Patch Dinâmica & Limpeza de Fallbacks de Itens (`analytics/ranked.rs`, `items/classification.rs`, `ddragon/item_parser.rs`)**: Remoção de `TREND_PROBE_CHAMPION_ID` (derivando o campeão de sonda dinamicamente) e restrição das tabelas estáticas de classificação de itens apenas quando o catálogo do DataDragon estiver vazio.
- **Cabeçalho do Perfil Mais Limpo (`ProfileHeroCard.tsx`)**: Removido o badge da skin do papel de parede no card principal do Perfil.

#### Desempenho
- **Eliminação de Picos de CPU ao Mover o Mouse e Clicar na UI (`storage/graphics.rs`, `TooltipProvider.tsx`, `FilterDropdownMenu.tsx`, `useTabTransition.ts`, `AppTabsViewport.tsx`)**: Remoção dos tetos agressivos de GPU do WebView2 (`--force-gpu-mem-available-mb=64`, `--gpu-program-cache-size-kb=2048`) que causavam eviction de tiles e recompilação de shaders, substituição de portals por trigger por um `<Tooltip>` singleton com *hover-intent* e conteúdo lazy, restrição do `scrollIntoView` do `FilterDropdown` à navegação por teclado, isolamento de `backdrop-filter` com `contain` e hovers somente no compositor, eliminação do duplo render em `useTabTransition`, estabilização do `TabErrorBoundary` e memoização de subárvores pesadas (`MatchRowSummary`, `RankedTierListCard`, `ArenaTierListCard`, `ItemBlocks`, `RuneTree`).
- **I/O Assíncrono para `.lz4`, `sysinfo` e Diagnóstico (`storage/tiered_cache.rs`, `ddragon/cache.rs`, `lcu_connector/discovery.rs`, `commands/diagnostics.rs`)**: Migração de leituras/escritas `.lz4`, retries de `atomic_write`, descoberta LCU em `LcuConnection::connect_async()` (somente em cache miss) e peeks de diagnóstico para `spawn_blocking` fora das worker threads do Tokio.
- **Menor Latência no Champ Select, ARAM, Perfil e Assets (`ws_listener/`, `analytics/aram.rs`, `storage/assets/`, `profile_provider/`)**: Resolução de `summoner_id` cacheado fora do `inject_lock`, sonda de disco do ARAM dentro do `Singleflight`, desacoplamento da persistência em disco do `schumaz-asset://` da entrega imediata dos bytes e paralelização das buscas DataDragon/LCU/skin no Perfil com cache L1.
- **Memória Limitada em Sessões Longas & Idioma Lazy (`storage/tiered_cache.rs`, `ddragon/disk.rs`, `ddragon/cache.rs`, `useRanked.ts`, `useArena.ts`, `useAramBuilds.ts`)**: Teto LRU e poda de expirados no `TieredCache`, limpeza de locales DataDragon inativos e cooldowns expirados em `trim_idle_memory_caches()`, eliminação de `item_classifications` duplicado no `DataDragonDiskBundle` e re-fetch lazy ao trocar idioma em abas inativas.

#### Corrigido
- **Tiers S/A/B Ausentes, `"Fortalece!"` (`3176`) e Cartas Fantasma no ARAM Desordem (`ddragon/augments.rs`, `analytics/aram/{parsers,cache,augments}.rs`, `useAram.ts`)**: Restauração de todos os tiers S/A/B antes cortados pelo MCP, preservação da carta `"Fortalece!"` (`id: 3176` com `nameTRA` em branco no CDragon), filtro das ~32 cartas inativas fantasma do Tier E e revalidação automática de caches `.lz4`/RAM legados sem `tier < 3` sem gravar payloads degradados do MCP por 72h.
- **Corridas Cross-Thread de Visibilidade/Suspensão do WebView2 (`app_bootstrap/webview_power.rs`, `ws_listener/gameflow.rs`)**: Validação atômica `SeqCst` nos callbacks de visibilidade/suspensão e sincronização de energia do gameflow serializada na thread principal, prevenindo janelas em branco ou presas invisíveis.
- **Resiliência de Injeção no LCU, Swiftplay e Reconciliação de Draft (`live_injection.rs`, `lcu_injector/service.rs`, `ws_listener/`, `reconcile_state.rs`, `lcu_connector/endpoints/`)**: Propagação de erro em `create_rune_page` sem página deletável, validação de `champion_id` e slot ativo na reinjeção de filtros do Swiftplay, reutilização da build ativa da sessão e serialização de injeções manuais sob `inject_lock` com reavaliação pós-lock na finalização, invalidação de estado em troca de fila/rota sem polling redundante no Modo Treino (`-1`) e invalidação de credenciais LCU em erros do `raw_client()`.
- **Virada de Patch, TTLs e Corrida no DataDragon (`analytics/versions.rs`, `analytics/positions.rs`, `analytics/aram/cache.rs`, `ddragon/fetch.rs`)**: Impedimento de envenenamento da RAM por builds sintéticas de fallback, enriquecimento unificado por `locale`/`flash_key`, aplicação de TTL em versões e posições (teto de `45s` para stale-while-error), invalidação de `.lz4` ARAM sem patch quando `known_latest` existir, recusa de persistir metadados DataDragon incompletos e serialização de `refresh_ddragon_if_outdated` via mutex.
- **Hooks React, Pureza sob `StrictMode` & Limpeza de Listeners (`useAppBootstrap.ts`, `usePlayerProfile.ts`, `useAram.ts`, `usePreferences.ts`, `useLocalCache.ts`, `useArena.ts`, `lcuEventListeners.ts`, `App.tsx`)**: Correção de trava de splash no cleanup de `reducedMotion`, proteção contra corridas assíncronas em Perfil/Arena/Preferências/Cache, adiamento do fetch de augments até o ARAM Desordem ficar ativo, remoção de updaters impuros de `setState` sob `React.StrictMode`, marcação de builds `stale` ao alternar proteção de 48h em abas inativas, correção de dupla invalidação no clear cache e flags `loading` presas, uso de `Promise.allSettled` em `subscribeToLcuEvents`, reset de índices ao mudar filtros e envio de `champion_id` + `isArenaBuildContext` ao inverter tecla do Flash.
- **Modos Gráficos em Portals, Escala `840×600`→`4K` & Foco de Teclado (`App.tsx`, `MatchScoreboard.css`, `FilterDropdownMenu.tsx`, `PatchProtectionIndicator.tsx`, `useAnchoredPopover.ts`, CSS)**: Sincronização das classes gráficas em `document.documentElement` cobrindo overlays em Portal e wallpaper do Perfil, correção do corte horizontal no placar (`861–1225px`) com container queries e quebra antecipada do `ProfileHeroCard` (`1080px`), `FilterDropdownMenu` e `PatchProtectionIndicator` em Portals, auto-close com `ResizeObserver` em popovers ancorados, escala proporcional em `StatusDock`/`Tooltip`/`RuneTree`/`ProfileMasteriesModal` e restauração dos anéis `:focus-visible` em 9 controles interativos.

## [0.6.0] - 2026-12-06

### English

Major resilience, performance, and quality-of-life release featuring **strict Anti-Vanguard process isolation**, **manual LoL item set and finalization rune preservation**, a **3-tier GPU / Zero-GPU in-game WebView2 orchestrator**, **Cargo workspace & `TieredCache`/`Singleflight` architecture**, **accurate Arena & ARAM Mayhem augment values**, **win-rate & Core gold indicators**, **desktop keyboard/mouse shortcuts**, **proportional large-window UI scaling**, and **Profile/Arena enhancements**.

#### Added
- **Option Win Rates & Core Trio Gold Cost (`RunePagesSelector.tsx`, `BuildSelector.tsx`, `SpellsBar.tsx`, `ChampHeroTop.tsx`, `ItemBlocks.tsx`)**: Displays `WR%` across rune pages, build options, summoner spell pairs, and rich tooltips, shows overall `build.win_rate` outside Arena, and totals the gold cost of the 3-item **Core** trio.
- **Instant Search & Rich Tooltips on Arena Augments (`ArenaAugmentsCard.tsx`)**: Added `<SearchInput>` filtering and full `<Tooltip>` descriptions matching ARAM Mayhem.
- **Profile & Scoreboard Quality-of-Life (`ProfileHeroCard.tsx`, `ScoreboardTeamTable.tsx`, `championRouting.ts`)**: Added one-click **Riot ID (`Name#Tag`) copy** with confirmation feedback, a subtle wallpaper skin badge, **Gold Earned** and **Control Wards Bought** columns in 5v5 scoreboards, and contextual mode routing when clicking champions in Match History/Scoreboards (Arena → Arena, ARAM/Mayhem → ARAM, Summoner's Rift → Ranked).
- **Desktop Keyboard & Mouse Shortcuts (`useDesktopShortcuts.ts`)**: Added `Ctrl+1..6` tab switching, `/` or `Ctrl+K` to focus active search, and `Alt+←` / Mouse Back (`button === 3`) to return from champion details to the Tier List (automatically suppressed when inputs are focused or modals are open).
- **Proportional Scaling on Larger Windows (`tokens-shell.css`, feature/UI CSS)**: Scaled champion/item/rune/spell icons, titles, and layout pills proportionally above `1280×720` across all tabs.
- **Shell & Per-Tab `ErrorBoundary` (`ErrorBoundary.tsx`, `ErrorFallbackCard.tsx`)**: Isolated unexpected render/payload failures per tab while keeping `StatusDock` window controls functional.
- **3-Tier Graphics Orchestrator & In-Game Zero-GPU Mode (`storage/graphics.rs`, `useWindowMinimized.ts`, `webview_power.rs`)**: Separates **Focused** (full compositor), **Visible Unfocused / Side-by-Side** (keeps `backdrop-filter` and loading indicators while pausing infinite decorative animations), and **Minimized / Hidden / In-Match (`Zero-GPU`)** (disables all blur/filters/animations and calls `ICoreWebView2_3::TrySuspend` when minimized in-game), with WebView2 flags tuned (`--enable-gpu-rasterization`, `CalculateNativeWinOcclusion`, `64 MiB` GPU memory limit, `2 MiB` shader cache, removing `--enable-zero-copy`).

#### Changed
- **Cargo Workspace & Pure Domain Crates (`crates/schumaz-models`, `crates/schumaz-domain`)**: Split the Rust backend into pure contract (`schumaz-models`) and domain (`schumaz-domain`) crates alongside the thin Tauri shell (`schumazgg`) with faster incremental dev builds.
- **Unified MCP DSL Parser & 100% Dynamic DataDragon Fallbacks (`analytics/mcp_dsl.rs`, `fallback.rs`, `items/blocks.rs`)**: Consolidated 4 divergent MCP parsers into `mcp_dsl.rs` and removed all hardcoded champion/rune/item fallbacks (including obsolete rune `8135`), deriving archetypes, runes, and items exclusively from `DataDragonCache`.
- **Generic `TieredCache` + `Singleflight` & Unified `SettingsStore` (`storage/tiered_cache.rs`, `storage/singleflight.rs`, `storage/settings/store.rs`)**: Replaced scattered global `static`s with `BuildProviderCaches`, coalesced concurrent requests, unified preferences/locale state, and synchronized L1 RAM invalidation across Rust and React on cache clear.
- **Modular Feature Stylesheets & Arena INI Persistence (`styles/`, `features/*/*.css`, `arenaStorage.ts`)**: Split monolithic CSS files into domain-owned stylesheets and shared tokens (`TierListShared.css`, `Modal.css`, `SearchInput.css`), restored compositor-driven tab/subview/dock-pill transitions (`page-transitions.css`), and migrated Arena patch filter persistence from `localStorage` to `UserSettings.ini`.
- **Code & Gatekeeper Hygiene (`check-line-limits.mjs`, `utils/`, `appTabsModels.ts`)**: Unified `normalizeChampionSearch`, `augmentRarity`, Match/Scoreboard item & loadout cells, safe literal i18n interpolation, and Base64 encoders (`storage/assets.rs`); extended `npm run check:lines` to audit `.css` (450L) and `.mjs` (350L) files.

#### Performance
- **Non-Blocking I/O, Zero-Clone `Arc<DataDragonCache>` & O(1) LZ4 Header (`lz4_cache.rs`, `profile_provider/`, `prewarm.rs`)**: Moved disk I/O off UI/Tokio threads, eliminated deep `DataDragonCache` clones, added an uncompressed 64-byte `SLZ4` header for O(1) GC metadata reads, throttled `touch_mtime` (12h lazy interval), and hardened `atomic_write` Windows retries.
- **Win32 Drag/Resize CPU Elimination (`win32_sizemove/`, `window_events.rs`)**: Coalesced 1000Hz `WM_SIZE`/`WM_MOVE` messages and debounced window bounds persistence + maximize state synchronization.
- **Idle RAM Trimming & Adaptive In-Match Polling (`cache.rs`, `lcu_connector/monitor.rs`, `missions_runner.rs`)**: Added `trim_idle_memory_caches()` on tray close and `InProgress`, spaced LCU polling during matches via lightweight `summoner_id` probes without idle `sysinfo` retention, and stabilized the 65s missions sweep.
- **Shared ARAM REST Cache & React Render Isolation (`analytics/aram.rs`, `usePlayerProfile.ts`, `AppTabsViewport.tsx`)**: Shared REST tier-list caching across Classic ARAM and ARAM Mayhem, made optional HTML augment supplementation non-blocking, isolated the Profile refresh cooldown timer, added `React.memo` + `content-visibility: hidden` on inactive tabs, debounced blur slider IPC, memoized asset URL lookups, enabled `decoding="async"`, and dropped `LogLevel::Debug` logs in release builds.

#### Removed
- **Finalization Rune Re-Application (`reconcile_state.rs`, `reconcile.rs`, `injection.rs`)**: Removed automatic rune re-application during the final seconds of Champion Select (`FINALIZATION` / `GAME_STARTING`) when runes have already been injected for the active champion, preserving manual rune edits made in the LoL client while keeping late-join injection and last-second champion swap protection intact.

#### Fixed
- **Strict Anti-Vanguard Process Isolation & Unified LCU Credentials (`lcu_connector/discovery.rs`, `ws_listener/subscription.rs`)**: Removed all references to `League of Legends.exe` and `UpdateKind::Always` process-memory reads; discovery now targets `LeagueClientUx.exe` and `lockfile` exclusively (`remove_dead_processes = true`), reusing cached credentials for WebSocket connections.
- **Manual LoL Item Set Preservation (`lcu_injector/payloads.rs`, `injection.rs`, `lobby_injection.rs`)**: Fetches existing `/lol-item-sets` before `PUT`, preserving all player-created sets without `" | schumaz.gg"` and skipping unchanged `PUT` requests.
- **UTF-8 Slice Panic & 48h Patch Timezone Parsing (`mcp_augments.rs`, `patch.rs`)**: Fixed byte-index slicing panics on multibyte UTF-8 characters and preserved fractional-second + timezone offsets (`±HH:MM`) in ISO-8601 parsing for 48h patch protection.
- **FIFO LCU/WS Event Serialization & Stuck Filter Loading (`ws_listener/actor.rs`, `useLcuEvents.ts`)**: Serialized WebSocket and fallback poll events through an `mpsc` FIFO queue, cleared `CHAMPION_SELECTIONS` at draft/match end with per-queue spell validation, and fixed stuck loading states and Swiftplay slot selection races.
- **Accurate ARAM Mayhem & Arena Augment Values (`augment_calc.rs`, `augment_interpolate.rs`, `aram/parsers.rs`, `CACHE_SCHEMA_VERSION = 14`)**: Prevented Arena→ARAM Mayhem cross-contamination, prioritized OP.GG Mayhem descriptions, read real `1..=MaxLevel` rank arrays, resolved `@spell.<Name>:<Key>@` tokens and `GameCalculation` blocks, and preserved 2-decimal precision (`1.25s`).
- **Cache Scope, Localization & `840×600` Layout Polish (`profile_provider/cache.rs`, `useAram.ts`, `useAnchoredPopover.ts`, `useModalFocusTrap.ts`, `FiltersHeader.tsx`)**: Capped 48h fallback TTL to the remaining window, fixed `"OTHER"` queue-mode casing in cached profiles, scoped Ranked/ARAM RAM caches by `locale`, rendered Skill Order & Matchups popovers in viewport-clamped portals, replaced duplicate DOM IDs with `useId()`, closed inactive modals on tab switch with accessible focus trapping, and fixed rapid unmount/modal-closure races.

### Português (BR)

Grande release focada em **resiliência, desempenho, arquitetura e qualidade de vida**, trazendo **isolamento estrito Anti-Vanguard**, **preservação de conjuntos de itens manuais e edições de runas na finalização**, **orquestrador gráfico em 3 níveis com modo Zero-GPU em partida**, **workspace Cargo e `TieredCache`/`Singleflight`**, **valores e descrições exatos nos aprimoramentos de Arena e ARAM Desordem**, **taxas de vitória (`WR%`) e custo do trio Core**, **atalhos de teclado/mouse**, **escala proporcional em janelas maiores** e **melhorias no Perfil e na Arena**.

#### Adicionado
- **Taxa de Vitória (`WR%`) nas Opções & Custo em Ouro do Trio Core (`RunePagesSelector.tsx`, `BuildSelector.tsx`, `SpellsBar.tsx`, `ChampHeroTop.tsx`, `ItemBlocks.tsx`)**: Exibe `WR%` em páginas de runas, opções de build, pares de feitiços e tooltips, mostra `build.win_rate` fora da Arena e soma o custo total em ouro do trio **Core**.
- **Busca Instantânea & Tooltips Completos na Arena (`ArenaAugmentsCard.tsx`)**: Adicionados campo `<SearchInput>` e `<Tooltip>` completo nos aprimoramentos da Arena, no mesmo padrão do ARAM Desordem.
- **Qualidade de Vida no Perfil & Placar (`ProfileHeroCard.tsx`, `ScoreboardTeamTable.tsx`, `championRouting.ts`)**: Cópia do **Riot ID (`Nome#Tag`) com 1 clique** e feedback visual, badge discreto da skin do papel de parede, colunas de **Ouro Obtido** e **Sentinelas de Controle** no placar 5v5 e roteamento contextual por modo ao clicar em campeões no histórico/placar (Arena → Arena, ARAM/Desordem → ARAM, Summoner's Rift → Ranqueada).
- **Atalhos de Teclado e Mouse Desktop (`useDesktopShortcuts.ts`)**: Adicionados `Ctrl+1..6` para alternar abas, `/` ou `Ctrl+K` para focar a busca ativa e `Alt+←` / botão lateral de voltar do mouse (`button === 3`) para retornar da build à Tier List (desativados automaticamente com campos em foco ou modais abertos).
- **Escala Proporcional em Janelas Maiores (`tokens-shell.css`, CSS de features/UI)**: Escalamento proporcional (`clamp()`) de ícones de campeões/itens/runas/feitiços, títulos e pills de layout acima de `1280×720` em todas as abas.
- **`ErrorBoundary` no Shell e por Aba (`ErrorBoundary.tsx`, `ErrorFallbackCard.tsx`)**: Isola falhas inesperadas de renderização ou payload por aba mantendo os controles da janela no `StatusDock` funcionais.
- **Orquestrador Gráfico em 3 Níveis & Modo Zero-GPU em Partida (`storage/graphics.rs`, `useWindowMinimized.ts`, `webview_power.rs`)**: Separa os modos **Visível e Focada** (compositor GPU completo), **Visível sem Foco / Lado a Lado** (mantém `backdrop-filter` e indicadores de carregamento, pausando apenas animações decorativas infinitas) e **Minimizada / Oculta / Em Partida (`Zero-GPU`)** (desativa 100% de blurs/filtros/animações e suspende o WebView2 via `ICoreWebView2_3::TrySuspend` quando minimizado em partida), com flags WebView2 ajustadas (`--enable-gpu-rasterization`, `CalculateNativeWinOcclusion`, limite de `64 MiB` de GPU, `2 MiB` de shader cache e remoção de `--enable-zero-copy`).

#### Alterado
- **Cargo Workspace & Crates de Domínio Puro (`crates/schumaz-models`, `crates/schumaz-domain`)**: Fatiamento do backend Rust nos crates puros `schumaz-models` e `schumaz-domain` junto à casca fina Tauri (`schumazgg`), acelerando compilações e testes incrementais.
- **Parser Unificado da DSL MCP & Fallbacks 100% DataDragon (`analytics/mcp_dsl.rs`, `fallback.rs`, `items/blocks.rs`)**: Unificação de 4 parsers divergentes em `mcp_dsl.rs` e remoção total de campeões, runas (incluindo `8135` obsoleta) e itens hardcoded, derivando arquétipos e fallbacks dinamicamente do `DataDragonCache`.
- **`TieredCache` + `Singleflight` Genéricos & `SettingsStore` Unificado (`storage/tiered_cache.rs`, `storage/singleflight.rs`, `storage/settings/store.rs`)**: Substituição de `static`s globais espalhados por `BuildProviderCaches`, coalescência de requisições concorrentes, unificação do estado de preferências/idioma e invalidação sincronizada dos caches L1 em RAM (Rust e React) ao limpar cache.
- **CSS Modularizado por Domínio & Persistência da Arena no INI (`styles/`, `features/*/*.css`, `arenaStorage.ts`)**: Quebra de folhas CSS monolíticas em arquivos modulares e tokens compartilhados (`TierListShared.css`, `Modal.css`, `SearchInput.css`), transições via compositor GPU (`page-transitions.css`) e migração do filtro de patch da Arena do `localStorage` para o `UserSettings.ini`.
- **Higiene de Código & Gatekeeper (`check-line-limits.mjs`, `utils/`, `appTabsModels.ts`)**: Unificação de `normalizeChampionSearch`, `augmentRarity`, células compartilhadas de itens/loadout no Perfil e Placar, interpolação literal segura no i18n e encoders Base64 (`storage/assets.rs`); expansão de `npm run check:lines` para auditar `.css` (450L) e `.mjs` (350L).

#### Desempenho
- **I/O Assíncrono, `Arc<DataDragonCache>` Sem Clone & Header LZ4 O(1) (`lz4_cache.rs`, `profile_provider/`, `prewarm.rs`)**: Remoção de bloqueios síncronos na UI/Tokio e de clones profundos do `DataDragonCache`, adição de cabeçalho fixo `SLZ4` de 64 bytes para leitura O(1) de metadados no GC, *lazy `touch_mtime`* (12h) e retries no `atomic_write` para Windows.
- **Eliminação de Picos de CPU ao Arrastar/Redimensionar (`win32_sizemove/`, `window_events.rs`)**: Coalescência de mensagens Win32 `WM_SIZE`/`WM_MOVE` de 1000Hz e debounce na captura de bounds/maximização da janela.
- **Trim de RAM Ociosa & Polling Adaptativo em Partida (`cache.rs`, `lcu_connector/monitor.rs`, `missions_runner.rs`)**: Adicionado `trim_idle_memory_caches()` ao fechar para a bandeja e em `InProgress`, polling LCU espaçado via `summoner_id` sem reter `sysinfo` ocioso e estabilização do sweep de missões de 65s.
- **Cache REST Compartilhado no ARAM & Isolamento de Re-renders (`analytics/aram.rs`, `usePlayerProfile.ts`, `AppTabsViewport.tsx`)**: Cache REST compartilhado entre ARAM Clássico e Desordem, suplemento HTML não-bloqueante, isolamento do timer de cooldown do Perfil, `React.memo` + `content-visibility: hidden` em abas inativas, debounce no slider de desfoque, memoização de URLs de assets, `decoding="async"` e descarte de logs `LogLevel::Debug` em release.

#### Removido
- **Reaplicação Automática de Runas na Finalização (`reconcile_state.rs`, `reconcile.rs`, `injection.rs`)**: Removida a reaplicação automática de runas nos segundos finais da seleção de campeões (`FINALIZATION` / `GAME_STARTING`) quando as runas já foram injetadas para o campeão atual, preservando edições manuais feitas no cliente do LoL sem afetar a injeção em aberturas tardias nem a proteção contra trocas de campeão de último segundo.

#### Corrigido
- **Isolamento Estrito Anti-Vanguard & Credenciais LCU Unificadas (`lcu_connector/discovery.rs`, `ws_listener/subscription.rs`)**: Removida qualquer menção a `League of Legends.exe` e leitura de comando de processo (`UpdateKind::Always`); a descoberta agora interage exclusivamente com `LeagueClientUx.exe` e `lockfile` (`remove_dead_processes = true`), reutilizando credenciais cacheadas no WebSocket.
- **Preservação de Conjuntos de Itens Manuais no LoL (`lcu_injector/payloads.rs`, `injection.rs`, `lobby_injection.rs`)**: Consulta `/lol-item-sets` antes do `PUT`, mantendo intactos conjuntos criados manualmente sem `" | schumaz.gg"` e pulando `PUT`s redundantes.
- **Panic de Slice UTF-8 & Fuso Horário na Proteção de 48h (`mcp_augments.rs`, `patch.rs`)**: Corrigidos panics por fatiamento em caracteres UTF-8 multibyte e preservados milissegundos + offsets (`±HH:MM`) no parsing ISO-8601 da janela de 48h.
- **Fila FIFO de Eventos LCU/WS & Loading Travado no Champ Select (`ws_listener/actor.rs`, `useLcuEvents.ts`)**: Serialização de eventos WebSocket e fallback poll em fila `mpsc` FIFO, limpeza de `CHAMPION_SELECTIONS` ao fim da seleção/partida com validação de feitiços por modo e correção de loading preso e corrida de slots no Swiftplay.
- **Números e Descrições Exatos de Aprimoramentos (Arena e ARAM Desordem) (`augment_calc.rs`, `augment_interpolate.rs`, `aram/parsers.rs`, `CACHE_SCHEMA_VERSION = 14`)**: Eliminada contaminação cruzada Arena→ARAM Desordem, priorizadas descrições do OP.GG Desordem, corrigida leitura de arrays `1..=MaxLevel`, resolvidos tokens `@spell.<Nome>:<Chave>@` e blocos `GameCalculation`, e preservada precisão de até 2 casas decimais (`1.25s`).
- **Escopo de Cache, Localização & Layout `840×600` (`profile_provider/cache.rs`, `useAram.ts`, `useAnchoredPopover.ts`, `useModalFocusTrap.ts`, `FiltersHeader.tsx`)**: Limitado o TTL do fallback de 48h ao tempo restante da janela, corrigida capitalização de `"OTHER"` em perfis cacheados, caches RAM de Ranqueada/ARAM isolados por `locale`, popovers em portals com clamp de tela, IDs únicos via `useId()`, fechamento de modais inativos ao trocar de aba com *focus trap* acessível e correção de corridas de desmontagem/fechamento de modais.

## [0.5.1] - 2026-11-26

### English

Patch release fixing vertical clipping of the **Recent form** (`W`/`L`) streak badges on the **Profile** tab at `1280×720` and smaller window heights.

#### Fixed
- **Profile Recent Form Vertical Clipping (`ProfileTab.css`)**: Prevented vertical flex-shrinking on `[data-testid="winloss-chart-card"]`, `.recent-streak-block`, and `.streak-pill`, bounded `.profile-split-grid` to `grid-template-rows: minmax(0, 1fr)` on desktop (resetting to `auto` at `<= 860px`), and refined left-column vertical spacing so all 10 `W`/`L` badges remain 100% visible without clipping while keeping clean column-only scrolling when needed.

### Português (BR)

Release de correção eliminando o corte vertical dos badges `V`/`D` de **Sequência recente** (*Recent form*) na aba **Perfil** em `1280×720` e alturas menores de janela.

#### Corrigido
- **Corte Vertical da Sequência Recente no Perfil (`ProfileTab.css`)**: Impedido o encolhimento vertical em `[data-testid="winloss-chart-card"]`, `.recent-streak-block` e `.streak-pill`, limitado `.profile-split-grid` com `grid-template-rows: minmax(0, 1fr)` no desktop (resetando para `auto` em `<= 860px`) e ajustados os espaçamentos verticais da coluna esquerda para manter todos os 10 badges `V`/`D` 100% visíveis sem corte e com rolagem limpa apenas na coluna quando necessário.

## [0.5.0] - 2026-11-26

### English

Major feature release introducing **rich DataDragon tooltips**, **Skill Order priority & 1–18 leveling grid**, **lane-filtered Matchups & Counters**, **Classic ARAM build explorer & ARAM Mayhem build toggle**, **Swiftplay (`480`) lobby pre-selection & Clash (`700`) support**, and **Profile 2.0** (enriched match rows, incremental pagination, on-demand 5v5 & Arena scoreboard drawer, full mastery catalog modal, and direct Ranked build shortcuts).

#### Added
- **Rich DataDragon Tooltips (`Tooltip`, `BuildTooltips.tsx`, `MatchTooltips.tsx`, `tooltip_parser.rs`)**: Enriched local `.lz4` DataDragon caches (`pt_BR` / `en_US`) with item gold cost, parsed stat lines, and clean descriptions, sanitized rune `shortDesc`, summoner spell descriptions/cooldowns, and champion `Q`/`W`/`E`/`R` ability details, integrated across Runes, Item Blocks, Spells Bar, Skill Order, and Profile match history/scoreboards with viewport-aware positioning and `prefers-reduced-motion` support.
- **Champion Skill Order Priority & 1–18 Grid (`build_provider/skills.rs`, `SkillOrderPopover.tsx`, `SkillOrderCard.tsx`)**: Extracts champion `skill_masteries` / `skills` from REST and MCP payloads enriched with DataDragon ability names and icons, displaying skill priority badges (`Q > E > W`) and an expandable 1–18 leveling matrix in the Runes & Ranked headers.
- **Lane Matchups & Counters (`analytics/matchups.rs`, `LaneMatchupsPopover.tsx`, `LaneMatchupsCard.tsx`)**: Added lane-filtered **Hard** and **Favorable** matchups with real lane Win Rate and sample counts in Summoner's Rift Champ Select and Ranked detail views (clicking any opponent in Ranked opens their build).
- **Classic ARAM Build Explorer & ARAM Mayhem Build Toggle (`AramClassicChampionDetail.tsx`, `AramMayhemBuildPanel.tsx`)**: Made Classic ARAM tier list rows clickable to inspect full read-only builds (`RuneTree`, `SpellsBar`, `SkillOrderPopover`, `ItemBlocks`), and added an **Augments | Build & Spells** segmented toggle on ARAM Mayhem.
- **Top-2 Summoner Spell Pair Selection (`spells/pairs.rs`, `SpellsBar.tsx`)**: Added selectable top-2 summoner spell pairs (such as Flash + Ignite vs. Flash + Teleport) with automatic LCU injection sync and enlarged build selector icons with rich tooltips.
- **Swiftplay (`480`) Lobby Pre-Selection & Clash (`700`) Support (`ws_listener/lobby*.rs`, `lcu_injector/lobby_*.rs`, `LobbySlotsBar.tsx`)**: Listens to `/lol-lobby/v2/lobby` for Swiftplay/Quickplay pre-selection slots (`localMember.playerSlots`), renders selectable champion slots on the **Runes** tab, and applies compatible runes, summoner spells, and shop item sets directly in the lobby; maps Clash (`700`) to `QueueMode::SummonersRift` redirecting cleanly to Ranked (`420`) build data/cache.
- **Profile 2.0 — Enriched Match Rows (`MatchRowSummary.tsx`, `MatchItemsGrid.tsx`, `matches_parser.rs`)**: Displays Keystone + primary/secondary rune styles (or ARAM Mayhem/Arena Augments), dedicated trinket slot (`item6`), neutral **Remake** badge excluded from Win/Loss charts, and Arena placement badges (`1st`–`8th`), all wired with rich tooltips.
- **Profile 2.0 — Incremental Match History Pagination (`useMatchHistoryPagination.ts`, `get_player_match_history_page`)**: Preserves raw LCU cursor offsets (`begIndex`/`endIndex`) across Practice Tool filtering to load +10 matches on demand while dynamically updating Win/Loss and top-champion summaries.
- **Profile 2.0 — On-Demand 5v5 & Arena Scoreboard Drawer (`scoreboard_parser.rs`, `MatchScoreboardDrawer.tsx`, `useMatchScoreboard.ts`)**: Expanding any match fetches `/lol-match-history/v1/games/{gameId}` on demand to render team-grouped 5v5/ARAM scoreboards (`100` vs. `200`, team objectives, Riot ID, KDA + KP%, proportional damage bars, CS/min, vision, and 6 items + trinket) or placement-sorted Arena duos (`1st`–`8th` with augments and items), with graceful offline cache fallback.
- **Profile 2.0 — Full Champion Mastery Catalog & Direct Ranked Shortcuts (`ProfileMasteriesModal.tsx`, `rankedStorage.ts`, `useRanked.ts`)**: Persists `all_masteries` in `.lz4` cache with a searchable/sortable **View all** modal (showing total mastery level, total points, and unlocked champions) and makes champions clickable across Top 3 masteries, the catalog modal, and match scoreboards to jump straight to their Ranked build.

#### Changed
- **Runes Dashboard & Editorial Visual Hierarchy (`RuneTree.tsx`, `RunePagesSelector.tsx`, `tokens-shell.css`)**: Reorganized the Runes dashboard into cleaner sub-cards with squircle spell buttons, sequential item grids, unified `PatchProtectionIndicator`, standardized editorial headings across tabs, and fixed hero title descender clipping and gold augment frames.
- **Patch-Based DataDragon Expiration & Binary Cache Schema (`CACHE_SCHEMA_VERSION = 12`)**: Invalidates DataDragon disk caches cleanly on patch updates (`patch_state.rs`) and bumps `CACHE_SCHEMA_VERSION` to regenerate `.lz4` envelopes with tooltips, skill orders, matchups, and full Profile 2.0 metadata.

#### Fixed
- **ARAM Mayhem Asset Resilience & Augment Descriptions (`storage/assets/fetcher.rs`, `augments.rs`, `tooltip_clean.rs`)**: Hardened asset download retries/error handling and restored missing ARAM Mayhem augment descriptions.
- **Full Champion Masteries LCU Fallback (`lcu_connector/endpoints/summoner.rs`, `masteries_parser.rs`)**: Prioritized complete player mastery endpoints before falling back to `top?limit=3` and fixed localized champion name fallbacks.

### Português (BR)

Grande release de funcionalidades trazendo **tooltips ricos do DataDragon**, **prioridade de habilidades e matriz `1–18` (`Skill Order`)**, **confrontos e counters por rota**, **explorador de builds no ARAM Clássico e alternância Build/Augments no ARAM Desordem**, **pré-seleção no lobby do Jogo Rápido / Swiftplay (`480`) e suporte ao Clash (`700`)**, além do **Perfil 2.0** (linhas de partida enriquecidas, paginação incremental, placar completo 5v5 e Arena sob demanda, catálogo completo de maestrias e atalhos diretos para builds na Ranqueada).

#### Adicionado
- **Tooltips Ricos do DataDragon (`Tooltip`, `BuildTooltips.tsx`, `MatchTooltips.tsx`, `tooltip_parser.rs`)**: Enriquecimento do cache local `.lz4` (`pt_BR` / `en_US`) com custo em ouro, atributos limpos e descrição dos itens, `shortDesc` sanitizado de runas, descrição/tempo de recarga de feitiços e detalhes das habilidades (`Q`/`W`/`E`/`R`), aplicados em Runas, Blocos de Itens, Feitiços, Ordem de Habilidades e no histórico/placar do Perfil com posicionamento inteligente e suporte a `prefers-reduced-motion`.
- **Ordem de Habilidades (`Skill Order`: Prioridade `Q > E > W` e Grade `1–18`) (`build_provider/skills.rs`, `SkillOrderPopover.tsx`, `SkillOrderCard.tsx`)**: Extrai `skill_masteries` / `skills` dos payloads REST e MCP com nomes e ícones do DataDragon, exibindo badges de prioridade e matriz expansível de níveis `1–18` nos cabeçalhos das abas Runas e Ranqueada.
- **Confrontos & Counters por Rota (`analytics/matchups.rs`, `LaneMatchupsPopover.tsx`, `LaneMatchupsCard.tsx`)**: Exibe confrontos **Difíceis** e **Favoráveis** filtrados por rota com taxa de vitória real e amostragem na Ranqueada e no Champ Select de Summoner's Rift (clicável na Ranqueada para abrir a build do adversário).
- **Explorador de Builds no ARAM Clássico & Alternância no ARAM Desordem (`AramClassicChampionDetail.tsx`, `AramMayhemBuildPanel.tsx`)**: Linhas clicáveis na Tier List do ARAM Clássico para consultar a build completa em modo leitura (`RuneTree`, `SpellsBar`, `SkillOrderPopover`, `ItemBlocks`), além de controle segmentado (*Aprimoramentos* | *Build & Feitiços*) no ARAM Desordem.
- **Seleção dos Top-2 Pares de Feitiços (`spells/pairs.rs`, `SpellsBar.tsx`)**: Permite alternar entre os 2 principais pares de feitiços (ex.: Flash + Incendiar vs. Flash + Teleporte) com sincronização automática de injeção no LCU, ícones ampliados no seletor de builds com tooltips e indicador unificado de proteção de patch (`PatchProtectionIndicator`).
- **Suporte ao Swiftplay (`480`) Direto no Lobby & Clash (`700`) (`ws_listener/lobby*.rs`, `lcu_injector/lobby_*.rs`, `LobbySlotsBar.tsx`)**: Escuta `/lol-lobby/v2/lobby` para pré-seleção de campeões no Swiftplay/Quickplay (`localMember.playerSlots`), exibe slots selecionáveis na aba **Runas** e aplica runas, feitiços e conjuntos de itens compatíveis direto no lobby; mapeia Clash (`700`) para `QueueMode::SummonersRift` redirecionando para os dados/cache da Ranqueada (`420`).
- **Perfil 2.0 — Linha da Partida Completa (`MatchRowSummary.tsx`, `MatchItemsGrid.tsx`, `matches_parser.rs`)**: Exibe Keystone + árvore primária/secundária (ou Aprimoramentos em Arena/ARAM Desordem), slot dedicado para amuleto (`item6`), badge neutro de **Remake** excluído do cálculo de Vitórias/Derrotas e colocação da Arena (`1º`–`8º`), com tooltips ricos em toda a linha.
- **Perfil 2.0 — Paginação Incremental do Histórico (`useMatchHistoryPagination.ts`, `get_player_match_history_page`)**: Preserva o cursor bruto do LCU (`begIndex`/`endIndex`) ao filtrar partidas de Treino para carregar +10 jogos sob demanda, recalculando estatísticas de Vitórias/Derrotas e Campeão Destaque dinamicamente.
- **Perfil 2.0 — Placar Completo Sob Demanda 5v5 & Arena (`scoreboard_parser.rs`, `MatchScoreboardDrawer.tsx`, `useMatchScoreboard.ts`)**: Ao expandir uma partida, consulta `/lol-match-history/v1/games/{gameId}` exibindo placar 5v5/ARAM agrupado por `teamId` (`100` vs. `200`, objetivos da equipe, Riot ID, KDA + KP%, barra proporcional de dano, CS/min, visão e build `6 + amuleto`) ou ranking da Arena por duplas (`1º` ao `8º` com aprimoramentos e itens), com fallback gracioso offline via cache.
- **Perfil 2.0 — Catálogo Completo de Maestrias & Atalhos para Ranqueada (`ProfileMasteriesModal.tsx`, `rankedStorage.ts`, `useRanked.ts`)**: Persiste `all_masteries` no cache `.lz4` alimentando o modal pesquisável e ordenável **Ver todas** (com Nível Total, Pontos Totais e campeões habilitados), e torna os campeões clicáveis no Top 3, no catálogo e no placar expandido para abrir diretamente sua build na aba Ranqueada.

#### Alterado
- **Redesign do Painel de Runas & Hierarquia Tipográfica (`RuneTree.tsx`, `RunePagesSelector.tsx`, `tokens-shell.css`)**: Sub-cards organizados para páginas de runas/fragmentos, feitiços em *squircle*, grade sequencial de itens, hierarquia editorial padronizada entre abas e correção de corte em descendentes de títulos hero e molduras de aprimoramentos ouro.
- **Expiração DataDragon por Patch & Esquema de Cache (`CACHE_SCHEMA_VERSION = 12`)**: Expiração automática dos bundles DataDragon na troca de patch (`patch_state.rs`) e incremento de `CACHE_SCHEMA_VERSION` para regenerar caches `.lz4` com tooltips, ordem de habilidades, confrontos e metadados do Perfil 2.0.

#### Corrigido
- **Resiliência de Assets & Descrições no ARAM Desordem (`storage/assets/fetcher.rs`, `augments.rs`, `tooltip_clean.rs`)**: Endurecimento do download de assets e restauração das descrições faltantes de aprimoramentos no ARAM Desordem.
- **Fallback Completo de Maestrias no LCU (`lcu_connector/endpoints/summoner.rs`, `masteries_parser.rs`)**: Priorização dos endpoints completos de maestria antes de `top?limit=3` e correção de fallback localizado de nomes de campeões.

## [0.4.0] - 2026-11-21

### English

Consolidated public release since `v0.3.1`, delivering a native **System Tray** with **on-demand WebView2 unloading**, optional **Start with Windows**, a reorganized 4-section **Settings** experience, **rotating local diagnostic logs**, **100% Riot DataDragon & CommunityDragon assets** with MCP/REST-first **ARAM Mayhem** resolution, a **Champion Meta Tier badge** (`OP`, `Tier 1`–`4`) on the **Runes / Champ Select** header, and critical **LCU mid-draft detection** & **multi-monitor window** fixes.

#### Added
- **Reactive System Tray (`app_bootstrap/tray.rs`)**: Added a native Tauri v2 tray icon with localized context menu (**Open schumaz.gg**, read-only **LCU status** indicator, and **Quit**). Left-clicking the tray icon restores or recreates the main window; LCU status updates reactively via `lcu_connector::subscribe_lcu_connection()` (zero polling timers) and menu labels synchronize immediately on language changes.
- **Close to System Tray with Full WebView2 Unload (`bCloseToTray=False` default)**: Added the **Close to system tray** toggle under **General** settings (`UserSettings.ini` `[General]`). When enabled, clicking `X` saves window bounds and destroys the `"main"` WebView2 window while keeping the lightweight Rust LCU/WebSocket/auto-injection engine alive in the tray via `RunEvent::ExitRequested` (`prevent_exit()`), freeing 100% of WebView2 RAM/VRAM while playing League of Legends.
- **Start with Windows (`tauri-plugin-autostart`)**: Added backend-orchestrated Windows startup launch passing `--autostart` (`get_autostart_status` / `set_autostart_enabled`), disabled by default on NSIS installations and explicitly locked with an explanation on **Portable** builds to prevent broken entries in volatile folders (such as `Downloads`). The NSIS uninstaller removes the `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` registry entry cleanly on uninstall.
- **Silent `--autostart` Boot & Warm Tray Reopen Fast-Path**: Launching via `--autostart` skips creating the `"main"` WebView2 window and defers heavy UI prewarming until the first window open (prewarming only DataDragon from disk once LCU connects). Reopening the window from the tray skips `MIN_SPLASH_DURATION_MS` whenever disk caches are already ready.
- **Rotating Sanitized Local Logs & Diagnostic Export (`logging/`, `commands/diagnostics.rs`)**: Added zero-extra-dependency rotating local logs under `%LOCALAPPDATA%\schumazgg\Logs\` (`1 MiB` × 2 files, `logfmt`, asynchronous dedicated writer thread, panic hook, and mandatory sanitization stripping LCU tokens, ports, lockfiles, local paths, and summoner PII) plus a **Support & Diagnostics** subsection in Settings with **Copy diagnostic summary** and **Open logs folder**.
- **Champion Meta Tier Badge in Champ Select (`FiltersHeader.tsx`, `models/build.rs`)**: Added canonical meta tier (`0 = OP`, `1 = Tier 1`–`4 = Tier 4`) to `ChampionBuild` across REST (per-position in Ranked, omitting off-meta lanes and `is_rip` entries), MCP fallback, ARAM, and Arena parsers, rendering the color-coded tier pill next to the champion name on the **Runes** tab with graceful omission when unavailable.
- **Updater 24h Check Cooldown & `HEAD` Pre-Check (`updater.rs`, `useAppUpdater.ts`)**: Added a 24-hour cooldown for automatic update checks alongside a lightweight `HEAD` release pre-check before downloading the full updater manifest (manual checks in Settings bypass the cooldown).

#### Changed
- **Industry-Standard Settings Reorganization (`src/features/settings/`)**: Preserved the existing visual aesthetic (`SettingsTab.css`) while replacing the generic *Miscellaneous* group with 4 semantic sections: **General** (Language, Start with Windows, Close to System Tray), **Automation & Client** (Flash key, Auto-Inject, 48h Patch Protection, Auto-mark daily missions read), **Appearance & Performance** (Profile blur/wallpaper, GPU Hardware Acceleration), and **System & Storage** (Local Cache, Updates & Version, Support & Diagnostics).
- **100% DataDragon & CommunityDragon Assets (`storage/assets.rs`, `src/utils/assets.ts`)**: Removed `opgg-static.akamaized.net` from backend and frontend allowlists (keeping only `ddragon.leagueoflegends.com` and `raw.communitydragon.org`), enforced DataDragon champion icons/names and CommunityDragon augment metadata across ARAM Mayhem, and derived emergency patch fallback dynamically from the cached DataDragon version instead of hardcoded patch numbers.
- **ARAM Mayhem MCP/REST Primary Architecture (`analytics/aram/`)**: Switched ARAM Mayhem augments to query the official OP.GG MCP (`lol_list_aram_augments`) first and champion rankings to use REST JSON + DataDragon, isolating HTML extraction strictly for best-effort top-tier supplement (`tier < 3`) and last-resort fallback.
- **Canonical Tier Scale (`OP`, `Tier 1`–`4`) & Classic ARAM Normalization**: Normalized Classic ARAM tiers (`1..=5 → 0..=4`) to match Ranked, ARAM Mayhem, Arena, and Champ Select, and removed all nonexistent `Tier 5` references across UI filters, CSS classes, storage validators, parsers, and documentation.
- **Cache TTL Tuning & Anti-Flood Cooldown (`analytics/cooldown.rs`, `storage/lz4_cache.rs`)**: Tuned patch-versions disk TTL from `48h` to `3h` and ARAM Mayhem TTL to `60 min` RAM / `72h` disk (invalidated on patch changes), and added a `45s` negative-cache cooldown (`FailureCooldownStore`) after HTTP `429`/`5xx` or network failures.
- **Default `1280×720` Centered Window & Multi-Monitor Persistence**: Updated default first-launch dimensions to `1280×720` centered on the primary display and persisted `WindowMonitor` alongside physical virtual-desktop positioning and mixed-DPI restoration (with safe centered fallback when a saved monitor is disconnected).
- **Open-Source Legal & Developer Documentation (`README.md`, `README.pt-BR.md`, `ARCHITECTURE.md`, `docs/`)**: Clarified non-commercial open-source scope, legal disclaimers/trademarks, and high-level data flow; optimized Cargo `[profile.dev]` (`rlib`, lean debug tables) and automated `cargo-sweep` target hygiene (`npm run tauri:sweep:auto`).

#### Fixed
- **Immediate Mid-ChampSelect Recognition on Startup**: Eliminated the initial `4000ms` sleep on LCU connection (`tokio::join!` parallel session + queue probe), added the typed `get_active_champ_select_snapshot` bootstrap IPC command, registered frontend listeners before hydration to prevent dropped events or duplicate fetches, and coalesced `FINALIZATION` startup with live reconciliation.
- **ARAM Mayhem Augment Descriptions & Self-Healing Cache**: Restored augment descriptions with CDragon-first fallback and automatic `.lz4` cache backfill/auto-healing, stripped raw Riot inline markup tokens (`<OnHit>`, `<scale*>`, `@Spell.*@`, etc.), interpolated CDragon keybind/range tokens, and filtered internal/uncatalogued augment keys.
- **Ephemeral ARAM Mayhem Rarity Filter**: Removed persistence of the ARAM Mayhem rarity filter so the tab always opens on **All** instead of staying stuck on the previous session's filter.
- **Settings Section Header Truncation**: Prevented Settings section titles from truncating with ellipsis across narrower window widths.

### Português (BR)

Release pública consolidada desde a `v0.3.1`, trazendo **Bandeja do Sistema (*System Tray*)** reativa com **descarga completa do WebView2 sob demanda**, opção **Iniciar com o Windows**, aba de **Configurações** reorganizada em 4 seções semânticas, **logs locais rotativos e exportação de diagnóstico**, **100% assets DataDragon & CommunityDragon** com **ARAM Desordem** orientado a MCP/REST, **badge de Tier do Campeão** (`OP`, `Tier 1`–`4`) no cabeçalho de **Runas / Champ Select**, além das correções de **detecção imediata no meio do draft** e **restauração multi-monitor**.

#### Adicionado
- **Bandeja do Sistema Reativa (`app_bootstrap/tray.rs`)**: Ícone nativo na bandeja do Windows com menu localizado (**Abrir schumaz.gg**, indicador de status do **LCU** somente leitura e **Encerrar**). Um clique esquerdo restaura ou recria a janela principal; o status do LCU atualiza reativamente via `lcu_connector::subscribe_lcu_connection()` (zero polling extra) e os textos sincronizam imediatamente ao trocar o idioma.
- **Fechar para a Bandeja com Descarga Completa do WebView2 (`bCloseToTray=False` por padrão)**: Nova opção **Fechar para a bandeja do sistema** em **Geral** (`UserSettings.ini` `[General]`). Quando ativada, clicar no `X` salva os bounds da janela e destrói o WebView2 (`"main"`) mantendo o motor Rust de monitoramento LCU e injeção automática ativo perto do relógio via `RunEvent::ExitRequested` (`prevent_exit()`), liberando 100% da RAM/VRAM do WebView2 durante as partidas.
- **Iniciar com o Windows (`tauri-plugin-autostart`)**: Inicialização automática orquestrada 100% no backend passando `--autostart` (`get_autostart_status` / `set_autostart_enabled`), desligada por padrão em instalações NSIS e explicitamente bloqueada com explicação no modo **Portable** para evitar registros quebrados em pastas temporárias (como `Downloads`). O desinstalador NSIS limpa automaticamente a chave em `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`.
- **Boot Silencioso via `--autostart` e Reabertura Rápida da Bandeja**: Ao iniciar pelo `--autostart`, o app não cria a janela WebView2 e adia o prewarm pesado da interface até a primeira abertura (aquecendo apenas DataDragon sob demanda quando o LCU conectar). Ao reabrir a janela pela bandeja, o splash pula `MIN_SPLASH_DURATION_MS` quando o cache em disco já está pronto.
- **Logs Locais Rotativos Sanitizados & Exportação de Diagnóstico (`logging/`, `commands/diagnostics.rs`)**: Adicionado pipeline de logs locais sem dependências extras em `%LOCALAPPDATA%\schumazgg\Logs\` (`1 MiB` × 2 arquivos, formato `logfmt`, thread dedicada não-bloqueante, panic hook e sanitização obrigatória removendo tokens LCU, portas, lockfiles, caminhos locais e PII de invocador), além da subseção **Suporte e Diagnóstico** em Configurações com **Copiar resumo de diagnóstico** e **Abrir pasta de logs**.
- **Badge de Tier do Campeão no Champ Select (`FiltersHeader.tsx`, `models/build.rs`)**: Adicionado o tier canônico do meta (`0 = OP`, `1 = Tier 1`–`4 = Tier 4`) em `ChampionBuild` nos parsers REST (por rota na Ranqueada, omitindo rotas off-meta e campeões `is_rip`), fallback MCP, ARAM e Arena, exibindo o pill estilizado ao lado do nome do campeão na aba **Runas** com ocultação graciosa quando indisponível.
- **Cooldown de 24h e Pré-Checagem `HEAD` no Updater (`updater.rs`, `useAppUpdater.ts`)**: Checagens automáticas de atualização agora respeitam cooldown de `24h` com pré-checagem leve `HEAD` da release antes de baixar o manifesto completo (checagens manuais em Configurações ignoram o cooldown).

#### Alterado
- **Reorganização das Configurações em 4 Seções Semânticas (`src/features/settings/`)**: Mantendo intacta a estética visual (`SettingsTab.css`), o grupo genérico *Diversos* foi substituído por 4 seções organizadas: **Geral** (Idioma, Iniciar com o Windows, Fechar para a bandeja do sistema), **Automação e Cliente** (Tecla do Flash, Injeção Automática, Proteção de Patch 48h, Marcar missões diárias como lidas), **Aparência e Desempenho** (Perfil com desfoque/fundo e Aceleração de Hardware GPU) e **Sistema e Armazenamento** (Cache Local, Atualizações e Versão, Suporte e Diagnóstico).
- **100% Assets DataDragon & CommunityDragon (`storage/assets.rs`, `src/utils/assets.ts`)**: Removido `opgg-static.akamaized.net` das allowlists do backend e frontend (mantendo apenas `ddragon.leagueoflegends.com` e `raw.communitydragon.org`), padronizados ícones/nomes de campeões via DataDragon e metadados de augments via CommunityDragon no ARAM Desordem, e substituído o fallback de patch hardcoded pela derivação dinâmica a partir da versão do DataDragon.
- **Arquitetura MCP/REST Primária no ARAM Desordem (`analytics/aram/`)**: A busca de augments passou a consultar primeiro o OP.GG MCP oficial (`lol_list_aram_augments`) e o ranking de campeões a usar REST JSON + DataDragon, mantendo a extração HTML isolada apenas para complemento *best-effort* de tiers superiores (`tier < 3`) e último recurso.
- **Padronização Canônica de Tiers (`OP`, `Tier 1`–`4`) e Normalização do ARAM Clássico**: Normalizados os tiers do ARAM Clássico (`1..=5 → 0..=4`) para alinhar com Ranqueada, ARAM Desordem, Arena e Champ Select, removendo todas as referências ao inexistente `Tier 5` em filtros de UI, classes CSS, validadores de persistência, parsers e documentação.
- **Refinamento de TTLs de Cache & Cooldown Anti-Flood (`analytics/cooldown.rs`, `storage/lz4_cache.rs`)**: Reduzido o TTL de disco das listas de versões de `48h` para `3h`, ajustado o TTL do ARAM Desordem para `60 min` em RAM / `72h` em disco (invalidado na troca de patch) e adicionado cooldown negativo de `45s` (`FailureCooldownStore`) após HTTP `429`/`5xx` ou falhas de rede.
- **Janela Padrão `1280×720` Centralizada e Persistência Multi-Monitor**: Atualizado o tamanho padrão de primeira abertura para `1280×720` centralizado e adicionada persistência de `WindowMonitor` com restauração fiel em múltiplos monitores e DPIs distintos (com fallback centralizado seguro se o monitor salvo estiver desconectado).
- **Documentação Legal Open-Source & Higiene de Build Dev (`README.md`, `README.pt-BR.md`, `ARCHITECTURE.md`, `docs/`)**: Reforço dos avisos legais, escopo não-comercial e fluxo de dados; otimização do perfil `[profile.dev]` do Cargo (`rlib`, debug enxuto) e limpeza automática do `target` via `cargo-sweep` (`npm run tauri:sweep:auto`).

#### Corrigido
- **Reconhecimento Imediato de Champ Select Já em Andamento ao Abrir o App**: Eliminada a espera inicial de `4000ms` ao conectar ao LCU (`tokio::join!` paralelo para sessão + fila), adicionado o comando IPC tipado `get_active_champ_select_snapshot`, sincronizado o registro paralelo de listeners antes da hidratação (sem fetch duplicado) e coalescida a abertura nos segundos finais da `FINALIZATION`.
- **Descrições de Augments no ARAM Desordem & Auto-Cura de Cache**: Restauradas as descrições com fallback CDragon-first e backfill/auto-cura automática no cache `.lz4`, removidas tags/tokens Riot inline (`<OnHit>`, `<scale*>`, `@Spell.*@`, etc.), interpolados atalhos/alcances e filtradas chaves internas não catalogadas.
- **Reset do Filtro de Raridade no ARAM Desordem**: Removida a persistência do filtro de raridade para que a aba sempre abra em **Todos** ao iniciar o aplicativo.
- **Truncamento de Títulos nas Configurações**: Corrigido o truncamento com reticências nos títulos das seções de Configurações em larguras de janela menores.

## [0.3.3] - 2026-11-20

### English

Critical LCU detection bugfix ensuring **schumaz.gg** immediately recognizes an already-running Champion Select session when launched mid-draft across Summoner's Rift, ARAM, ARAM Mayhem, and Arena.

#### Fixed
- **Immediate Mid-ChampSelect Recognition on Startup**: Eliminated the initial `4000ms` sleep on LCU connection (`needs_immediate_poll` + `poll_lcu_session_once`), querying `/lol-champ-select/v1/session` and `/lol-gameflow/v1/session` in parallel (`tokio::join!`) and syncing `last_gameflow_phase` to immediately activate the `1500ms` adaptive polling cadence.
- **Consolidated LCU Bootstrap Snapshot (`get_active_champ_select_snapshot`)**: Added a typed `ActiveChampSelectSnapshot` IPC command returning `gameflow_phase`, `champ_selected`, and any compatible in-memory `build` in 0ms (or probing LCU on demand if not yet polled), eliminating lost `champ-selected` / `recommended-build` events emitted before frontend listeners mounted.
- **Race-Free Frontend Hydration & `FINALIZATION` Coalescing**: Registered all LCU event listeners in parallel before fetching the initial snapshot alongside `getSummonerStatus`, hydrating state and auto-navigating once to the **Runes** tab without duplicate build fetches, and coalescing startup during the final seconds of `FINALIZATION` so `spawn_latest` and `trigger_live_reconciliation` never run concurrent build fetches or LCU injections.

### Português (BR)

Correção crítica na detecção do LCU garantindo que o **schumaz.gg** reconheça imediatamente uma Seleção de Campeões já em andamento ao ser aberto no meio do draft em Summoner's Rift, ARAM, ARAM Desordem e Arena.

#### Corrigido
- **Reconhecimento Imediato de Champ Select Já em Andamento ao Abrir o App**: Eliminou a espera inicial de `4000ms` ao conectar ao LCU (`needs_immediate_poll` + `poll_lcu_session_once`), consultando `/lol-champ-select/v1/session` e `/lol-gameflow/v1/session` em paralelo (`tokio::join!`) e sincronizando `last_gameflow_phase` para ativar imediatamente o intervalo adaptativo de `1500ms`.
- **Snapshot IPC Consolidado de Bootstrap LCU (`get_active_champ_select_snapshot`)**: Adicionou comando tipado retornando `ActiveChampSelectSnapshot` (`gameflow_phase`, `champ_selected` e `build` compatível em 0ms quando já em memória, ou sondando o LCU sob demanda com disparo automático de injeção e timer de finalização), eliminando eventos `champ-selected` / `recommended-build` perdidos antes do mount do frontend.
- **Hidratação Sem Duplo Fetch e Coalescência na `FINALIZATION`**: Passou a aguardar o registro paralelo de todos os listeners LCU antes do snapshot inicial em paralelo a `getSummonerStatus`, hidratando fase/campeão/build e auto-navegando uma única vez para a aba **Runas** sem fetch duplicado, e coalescendo aberturas nos segundos finais da `FINALIZATION` para evitar fetch/injeção concorrentes entre `spawn_latest` e `trigger_live_reconciliation`.

## [0.3.2] - 2026-11-20

### English

UX polish release updating the default window layout to centered `1280×720`, adding accurate multi-monitor and mixed-DPI window restoration, and making the ARAM Mayhem augment rarity filter ephemeral per session.

#### Changed
- **Default `1280×720` Centered Window & Monitor Persistence**: Updated default first-launch window dimensions to `1280×720` centered on the primary display (`tauri.conf.json` and `window_bounds.rs`), and added `WindowMonitor` persistence in `UserSettings.ini` (`window.current_monitor()`) alongside physical virtual-desktop positioning and per-monitor DPI scaling. Reopening the app now restores the exact position, size, monitor, and maximized state chosen by the user across multi-monitor and mixed-DPI setups, with a safe centered `1280×720` clamped fallback whenever a saved monitor is disconnected.

#### Fixed
- **Ephemeral ARAM Mayhem Rarity Filter**: Removed `AramMayhemRarityFilter` / `aramMayhemRarityFilter` persistence from `UserSettings.ini`, IPC bindings, and the ARAM tab so the augment rarity filter always opens on **All** on startup instead of remaining stuck on the last selected rarity from a previous session.

### Português (BR)

Release de polimento de UX atualizando a janela padrão para `1280×720` centralizada, adicionando restauração fiel em setups multi-monitor com DPIs distintos e tornando o filtro de raridade do ARAM Desordem efêmero por sessão.

#### Alterado
- **Janela Padrão `1280×720` Centralizada e Persistência de Monitor**: Atualizou o tamanho padrão de primeira abertura para `1280×720` centralizado no monitor principal (`tauri.conf.json` e `window_bounds.rs`), e passou a salvar `WindowMonitor` em `UserSettings.ini` (`window.current_monitor()`) junto ao posicionamento físico no desktop virtual e escala DPI por monitor. Ao reabrir o aplicativo, a posição, o tamanho, o monitor e o estado maximizado escolhidos pelo usuário são restaurados com precisão inclusive em múltiplos monitores com DPIs diferentes, com fallback centralizado em `1280×720` e *clamping* seguro caso o monitor salvo esteja desconectado.

#### Corrigido
- **Reset do Filtro de Raridade no ARAM Desordem**: Removeu completamente a persistência de `AramMayhemRarityFilter` / `aramMayhemRarityFilter` do `UserSettings.ini`, dos contratos IPC e da aba ARAM, garantindo que o filtro de raridade das cartinhas sempre abra na opção **Todos** ao iniciar o aplicativo em vez de ficar preso na última raridade selecionada em sessões anteriores.

## [0.3.1] - 2026-11-19

### English

Consolidated public release since `v0.2.0` featuring full end-to-end **Arena (`3x6`)** support, build/spell/Tear accuracy fixes across Ranked & ARAM, and a refined `IdleIsland` loading animation.

#### Added
- **Dedicated `Arena` Tab**: Added the **Arena** tab between **Ranked** and **ARAM**, featuring a searchable **Arena (`3x6`)** Tier List (`OP`, `1`–`5`) with Top 3 / Win Rate, 1st Place Rate, and Pick/Ban metrics, plus a Champion Detail view with rarity-filterable **Augments** (*Silver*, *Gold*, *Prismatic*), **Best Synergies**, and 5-block Arena items (**Prismatic Items**, **Core 3**, **Boots**, **Final Build**, and **Situational**).
- **Live Arena (`3x6`) Support in Champion Select**: Automatically detects Arena queues (`1700`, `1710`, `1750`, `CHERRY` / `ARENA` / `TGR`, or Map `30`), injects only the **Map `30` Shop Item Set** (safely skipping disabled runes and summoner spells with a localized status notice), and displays Arena Augments, Best Synergies, Prismatic Items, and selectable Core 1/2/3 build options on the **Runes** tab.
- **Map `30` Arena Build Engine**: Separates `2750g` **Prismatic Items** without blocking `2500g` Arena legendaries or 4-digit Arena exclusives, filters anvils/consumables and low-sample troll boots, safely normalizes Arena Tear evolutions (`223121 → 223119`, `223042 → 223004`, `223040 → 223003`, `222530 → 222526`), and preserves AP/AD archetype cohesion.

#### Fixed
- **`IdleIsland` Loading Ring Animation**: Replaced the rotating rounded-square border on *Loading Profile* and *Loading Build* with a concentric SVG rounded-perimeter light trail aligned to the icon container's rounded geometry, eliminating protruding rotating corners while preserving automatic pausing in inactive tabs, minimized windows, GPU-effects-disabled mode, and `prefers-reduced-motion`.
- **Single-Game Troll Build Elimination**: Stopped inflating `play == 1` core combinations over consolidated builds (`play >= 2`), prevented empty build payloads from fabricating default items, and improved weighted AD/AP damage-type inference.
- **48h New-Patch Protection & ARAM Sample Quality**: Fixed 48h new-patch fallback priority against frozen timestamps, validated trend patch versions, and defaulted ARAM (`450`) and ARAM Mayhem (`2400`) build queries to `tier = "all"` (with automatic fallback whenever narrower tiers have fewer than `100` games).
- **Tear of the Goddess Item Ordering**: Preserved real legendary completion order in Core and Final builds so early Tear purchases no longer force *Manamune*, *Archangel's Staff*, *Whispering Circlet*, or *Winter's Approach* into slot 1.
- **Dynamic Mode-Based Summoner Spell Filtering**: Filtered recommended and injected summoner spells by DataDragon queue `modes` (`CLASSIC`, `ARAM`, `KIWI`), preventing disabled spells such as **Exhaust** in ARAM Mayhem and **Teleport** in ARAM/Mayhem.

#### Changed
- **Binary Cache Schema (`v4`)**: Automatically invalidates legacy local `.lz4` build and DataDragon caches on startup so Map `30` item classifications, localized Arena Augments, spell mode filters, and cleaned build samples regenerate seamlessly.

### Português (BR)

Release pública consolidada desde a `v0.2.0` trazendo suporte completo ao modo **Arena (`3x6`)**, correções de precisão para builds/feitiços/Lágrima em Ranqueada e ARAM, e uma animação de carregamento redesenhada na `IdleIsland`.

#### Adicionado
- **Aba dedicada `Arena`**: Nova aba **Arena** entre **Ranqueada** e **ARAM**, com Tier List pesquisável de **Arena (`3x6`)** (`OP`, `1`–`5`) exibindo Top 3 / Taxa de Vitória, Taxa de 1º Lugar e Escolha/Banimento, além da tela de detalhes do campeão com **Aprimoramentos (Augments)** filtráveis por raridade (*Prata*, *Ouro*, *Prismático*), **Melhores Sinergias** e itens em 5 blocos (**Itens Prismáticos**, **Core 3**, **Botas**, **Build Final** e **Situacionais**).
- **Suporte ao vivo para Arena (`3x6`) no Champion Select**: Detecta automaticamente filas de Arena (`1700`, `1710`, `1750`, `CHERRY` / `ARENA` / `TGR` ou Mapa `30`), injeta apenas o **Conjunto de Itens da Loja (Mapa `30`)** — pulando com segurança runas e feitiços desativados com aviso localizado — e exibe Aprimoramentos, Melhores Sinergias, Itens Prismáticos e opções selecionáveis de Core 1/2/3 na aba **Runas**.
- **Motor de Builds do Mapa `30` (Arena)**: Separa **Itens Prismáticos** (`2750g`) sem bloquear lendários compráveis de `2500g` ou exclusivos da Arena, filtra bigornas/consumíveis e botas sem amostra, normaliza evoluções da Lágrima no Mapa `30` (`223121 → 223119`, `223042 → 223004`, `223040 → 223003`, `222530 → 222526`) e preserva a coesão de arquétipo AP/AD.

#### Corrigido
- **Animação de Carregamento da `IdleIsland`**: Substituiu a borda giratória em *Carregando Perfil* e *Carregando Build* por uma trilha luminosa SVG concêntrica alinhada ao contorno arredondado do ícone, eliminando cantos giratórios salientes e mantendo pausa automática em abas inativas, janelas minimizadas, modo sem efeitos de GPU e `prefers-reduced-motion`.
- **Eliminação de Builds Troll de 1 Partida**: Removeu a inflação de combinações `play == 1` sobre builds consolidadas (`play >= 2`), impediu a criação de itens artificiais em payloads vazios e aprimorou a inferência ponderada de dano AD/AP.
- **Proteção de Novo Patch (48h) e Amostragem no ARAM**: Corrigiu a prioridade do fallback de 48h contra timestamps congelados, validou a versão nas tendências de patch e definiu `tier = "all"` por padrão no ARAM (`450`) e ARAM Desordem (`2400`), com fallback automático sempre que tiers mais restritos tiverem menos de `100` jogos.
- **Ordem de Itens da Lágrima da Deusa**: Preservou a ordem real de conclusão dos lendários nas builds Core e Final para que a compra antecipada da Lágrima não force *Manamune*, *Cajado do Arcanjo*, *Diadema Sussurrante* ou *Aproximação Invernal* no 1º slot.
- **Filtragem Dinâmica de Feitiços por Modo de Fila**: Passou a filtrar feitiços recomendados e injetados pelos `modes` do DataDragon (`CLASSIC`, `ARAM`, `KIWI`), evitando feitiços desativados como **Exaustão** no ARAM Desordem e **Teleporte** no ARAM/Desordem.

#### Alterado
- **Esquema de Cache Binário (`v4`)**: Invalida automaticamente caches `.lz4` antigos na inicialização para regenerar classificações de itens do Mapa `30`, Aprimoramentos localizados da Arena, filtros de feitiços por modo e amostras limpas de builds.

## [0.3.0] - 2026-11-19

Full end-to-end **Arena (`CHERRY` / `3x6`)** support: live Champion Select automation on the Runes tab, dedicated Arena tab between Ranked and ARAM, Map `30`-safe Arena build engine, and real-payload regression suite.

### Added
- **Dedicated `Arena` Tab (`src/features/arena/` & `NavigationDock`)**: Added the **Arena** tab between **Ranked** and **ARAM**, featuring a searchable **Arena (`3x6`)** Tier List grouped by Tier (`OP`, `1`–`5`) with Top 3 / Win Rate, 1st Place Rate, and Pick/Ban metrics, plus a Champion Detail view with rarity-filterable **Augments** (*Silver*, *Gold*, *Prismatic*), **Best Synergies**, and 5-block Arena items (**Prismatic Items**, **Core 3**, **Boots**, **Final Build**, and **Situational**).
- **Live Arena (`3x6`) Support on the `Runes` Tab (`src/features/champ-select/`)**: Automatically detects Arena queues (`1700`, `1710`, `1750`, `gameMode == "CHERRY" | "ARENA" | "TGR"`, or `map.id == 30`), injects only the **Map `30` Shop Item Set** (safely skipping disabled runes and summoner spells with a localized status notice), and renders Arena Augments, Best Synergies, Prismatic Items, and selectable Core 1/2/3 build options in Champ Select.
- **Arena Build Engine & Metadata (`build_provider/analytics/arena/` & `build_provider/ddragon/`)**: Added dedicated Arena Tier List and Champion Build endpoints (`get_arena_tier_list`, `get_arena_champion_build`) with localized `pt_BR` / `en_US` Augment metadata (`cherry-augments.json`) and Map `30` item classification:
  - Separates real `2750g` **Prismatic Items** into their own block without blocking purchasable `2500g` `44xxxx` legendaries (such as `447111` *Overlord's Bloodmail*) or 4-digit Arena exclusives (`3430`, `4010`–`4017` such as `4017` *Hellfire Hatchet*).
  - Filters Arena anvils and non-purchasable Shardholder/consumable items (`220000..=220012`), troll low-sample boots (`< 1.5%` pick rate), and invalid SR starters (`1055`/`1056`/`2003`).
  - Safely normalizes Arena Tear evolutions (`223042 → 223004`, `223040 → 223003`, `222530 → 222526`, and Riot's broken `223121 → 223119` instead of non-Map-30 `3119`), deduplicates permuted Core 3 trios, and preserves AP/AD archetype cohesion.
- **Real-Payload Arena Contract Test Suite (`src-tauri/tests/integration/arena_real_payloads.rs`)**: Added end-to-end integration tests running real Arena payloads for **Yuumi**, **Master Yi**, **Rakan**, **Volibear**, **Shaco**, and **Ezreal** alongside real DataDragon Map `30` metadata.

### Changed
- **Binary Cache Schema (`CACHE_SCHEMA_VERSION = 4`)**: Incremented `CACHE_SCHEMA_VERSION` in `src-tauri/src/storage/lz4_cache.rs` to safely regenerate cached DataDragon bundles with Map `30` item classifications (`map30_items`, `arena_prismatics`, `arena_consumables`) and localized Arena augments.

## [0.2.3] - 2026-11-19

Eliminated single-game troll builds (`play == 1`), fixed 48h new-patch protection priority, improved ARAM sample quality (`tier=all`), and hardened damage-type inference.

### Fixed
- **Single-Game Troll Build Inflation (`rest_parser.rs`)**: Stopped inflating real `play == 1` core combinations to synthetic weights (`10000 - idx`) that caused 1-game troll builds (such as AP Irelia `[6655, 3118, 4646]` in ARAM Mayhem) to overtake real consolidated builds (`[3153, 6610, 6333]`). Synthetic descending weights are now applied only when the entire array lacks explicit `"play"` statistics, while 1-game outliers are filtered out whenever consolidated combinations (`play >= 2`) exist.
- **48h New-Patch Protection & Trend Version Validation (`patch.rs`, `service_helpers.rs`, `analytics/ranked.rs`)**: Prioritized `latest_created_at_iso < 48h` (with `< 1000` games) over frozen timestamps from `prev_patch_last_created_at_iso`, matched each `data.trends.win` entry by `version`, and triggered fallback to the previous patch when a newly released patch has fewer than `MIN_MATURE_SAMPLE` (`30`) recorded games.
- **Empty Payload Validation & Damage-Type Inference (`rest_parser.rs`, `rest_extractors.rs`, `ddragon/parsers.rs`)**: Returned an error when both `core_items` and `last_items` are empty (even when `supports_runes == false`) so resilient fallback triggers instead of fabricating default items; aggregated weighted AD/AP tags across `core_items` + `last_items` (supplemented from DataDragon `stats`), mapping `FIGHTER`, `ASSASSIN`, and `MARKSMAN` to `"AD"` when no `"SpellDamage"` tags are present.
- **ARAM & ARAM Mayhem Sample Volume (`service.rs`, `service_helpers.rs`)**: Defaulted ARAM (`450`) and ARAM Mayhem (`2400`) build queries to `tier = "all"`, with automatic fallback from narrower tiers (such as `emerald_plus`) to `"all"` whenever sample volume is under `100` games.

### Changed
- **Binary Cache Schema (`CACHE_SCHEMA_VERSION = 3`)**: Incremented `CACHE_SCHEMA_VERSION` in `src-tauri/src/storage/lz4_cache.rs` to automatically purge previously cached builds affected by the `play == 1` inflation and 48h protection bugs.

## [0.2.2] - 2026-11-19

Accurate Tear of the Goddess (`3070`) item ordering across Core and Final builds.

### Fixed
- **Tear of the Goddess (`3070` / `323070` / `773070`) Core & Final Build Ordering**: Refactored `resolve_tear_item_ids`, `resolve_tear_to_completed_item`, and Tear component filtering across `classification.rs`, `blocks.rs`, `core_final_options.rs`, `options.rs`, `rest_parser.rs`, and `mcp_parser.rs` so an early Tear purchase no longer forces its legendary evolution (`Manamune`, `Archangel's Staff`, `Whispering Circlet`, `Winter's Approach`) into slot 1.
  - Drops raw Tear components when the combination already contains a completed/evolved Tear legendary, preserving real completion order (e.g. *Trinity Force → Manamune* on Ezreal, *Rod of Ages → Archangel's Staff* on Veigar, *Moonstone → Whispering Circlet* on Lulu, and Jayce's build order).
  - Drops raw Tear without inventing an upgrade or displacing the 3rd legendary when 3 completed items are already built or when no Tear evolution exists in the payload.
  - Appends a confirmed Tear evolution **after** completed legendaries only when fewer than 3 completed items are present alongside raw Tear (e.g. Seraphine / Lulu short core builds).

## [0.2.1] - 2026-11-19

Dynamic mode-based summoner spell filtering for ARAM Mayhem and Classic ARAM.

### Fixed
- **Dynamic Summoner Spell Filtering by Queue Mode**: Persisted DataDragon `summoner.json` `modes` metadata in `SpellMetadata` and dynamically filtered spell combinations, `spell_choices`, fast REST spells, and enrichment fallbacks by active queue mode (`"KIWI"` for ARAM Mayhem `2400`, `"ARAM"` for Classic ARAM `450`, and `"CLASSIC"` for Summoner's Rift), preventing disabled spells such as **Exhaust** in ARAM Mayhem and **Teleport** in ARAM/ARAM Mayhem from being recommended or injected.
- **ARAM/Mayhem Spell Fallbacks**: Replaced static `Exhaust` (`3`) and `Teleport` (`12`) fallbacks with mode-aware prioritization favoring **Mark / Snowball** (`32`), **Heal** (`7`), **Barrier** (`21`), **Ghost** (`6`), **Ignite** (`14`), and **Cleanse** (`1`).

### Changed
- **Binary Cache Schema (`CACHE_SCHEMA_VERSION = 2`)**: Incremented `CACHE_SCHEMA_VERSION` in `src-tauri/src/storage/lz4_cache.rs` to safely invalidate legacy `.lz4` caches missing spell `modes` metadata or containing disallowed ARAM Mayhem spells.

## [0.2.0] - 2026-11-18

Asset singleflight request deduplication, disk cache quota enforcement, and Settings local cache controls.

### Added
- **Local Cache Settings Control**: Added a **Local Cache** subsection in Settings (*Miscellaneous*) displaying total disk usage and an images vs. builds/data breakdown, along with a **Clear cache** modal to selectively clear **builds & data** (recommended), **images** (not recommended), or **both** via `get_local_cache_info` and `clear_local_cache` IPC commands.

### Performance
- **Singleflight `schumaz-asset://` Deduplication**: Coalesced concurrent cold-cache requests for the same asset URL in `src-tauri/src/storage/assets.rs` so simultaneous `<img>` tags share a single HTTP download and atomic disk write.
- **Asset Cache LRU Disk Quota (`1 GiB`)**: Added a `1 GiB` maximum disk quota for `Cache\assets\` in `src-tauri/src/storage/gc.rs`, evicting the least recently used files by `mtime` after the 7-day inactivity pass.

## [0.1.2] - 2026-11-18

Stability, security, localization, and accessibility hardening release.

### Fixed
- **Single-Instance Guard (`tauri-plugin-single-instance`)**: Prevented opening duplicate app windows that could contend over `WebView/`, `UserSettings.ini`, or trigger duplicate LCU injections; launching a second instance now restores (if minimized), shows, and focuses the existing `"main"` window.
- **Localized LCU Injection Reports**: `InjectionReport.message` in `src-tauri/src/lcu_injector/injection.rs` now respects the active `AppLocale` (`en_US` and `pt_BR`) instead of emitting fixed Portuguese strings.
- **Dynamic DataDragon Disk Fallback**: Replaced the hardcoded `"16.22.1"` fallback in `src-tauri/src/profile_provider/service.rs` with lookup of the latest cached DataDragon version saved on disk (`Cache/ddragon/*.lz4`).
- **Window Control Accessibility**: Added translated `aria-label` attributes (`Minimize` / `Maximize` / `Restore` / `Close`) to the custom window controls in `StatusDock.tsx`.

### Security
- **Explicit Tauri v2 Content Security Policy**: Replaced `"csp": null` in `src-tauri/tauri.conf.json` with a strict policy restricting scripts and connections to `'self'` and Tauri IPC, while permitting bundled styles and cached image assets via the `schumaz-asset:` (`http://schumaz-asset.localhost`) protocol.

### Changed
- **Typed Shop Block Kinds (`ItemBlockKind`)**: Added `ItemBlockKind` (`starter`, `core`, `boots`, `final`, `situational`, `other`) to the Rust/TypeScript IPC contract (`src-tauri/src/models/build.rs` → `src/types/bindings.ts`), migrating both backend item-set injection and `ItemBlocks.tsx` away from localized title substring matching.

## [0.1.1] - 2026-11-18

Internal architectural refactoring and codebase cleanup without user-facing feature changes.

### Changed
- **Modularization & Line Limits**: Split oversized Rust (`ws_listener/subscription.rs`, `app_bootstrap/window_events.rs`) and frontend (`AppTabsViewport.tsx`, `SettingsUpdatesSubsection.tsx`, `appBootstrapHelpers.ts`, `appUpdaterHelpers.ts`, and test suites) modules to strictly comply with the 350-line Rust and 250-line TS/TSX limits.
- **Shared UI Boundaries**: Promoted `FiltersHeader`, `filterOptions`, and `patchUiMeta` to `src/components/ui/`, removing cross-feature coupling between `ranked` and `champ-select`.
- **Architecture Documentation**: Updated `ARCHITECTURE.md` to reflect the current module layout and remove obsolete migration notes.

### Removed
- **Residual Template Command**: Removed unused `commands::greet` from `src-tauri/src/commands/lcu.rs` and `src-tauri/src/lib.rs`, regenerating `src/types/bindings.ts`.

## [0.1.0] - 2026-11-16

First public release of **schumaz.gg** for Windows 10/11 (64-bit).

### Added
- **Champion Select Automation**: automatic detection of champion hover and lock-in via the local LCU REST & WebSocket APIs, with final pre-match safety reconciliation (including late ARAM bench swaps).
- **Configurable Auto-Injection**: independent toggles for automatic **Runes**, **Summoner Spells** (with **Flash on D or F** preference), and **5-block Shop Item Sets**.
- **Ranked Tier List & Build Explorer**: champion rankings and detailed builds filtered by **Tier/Elo**, **Role**, **Region** (15 servers + Global), and **Patch**.
- **ARAM & ARAM Mayhem**: dedicated mode selector with **ARAM** champion rankings and **ARAM Mayhem** champion builds + **Augments** filtered by rarity (*Silver*, *Gold*, *Prismatic*, *Special*).
- **Summoner Profile Analytics**: summoner icon, level, client profile wallpaper backdrop (configurable blur), ranked emblems, Top 3 champion masteries, Win/Loss chart, and last 10 matches filterable by queue.
- **48h New Patch Protection**: automatically holds the previous consolidated patch during the first 48 hours of a new patch to avoid low-sample noise (can be overridden per filter or toggled in Settings).
- **Quality of Life & Performance**: bilingual UI (**English** and **Português BR**), optional automatic clearing of unread LoL client mission/objective badges, compressed local binary cache (LZ4 + MessagePack), adaptive idle polling, and GPU acceleration toggle.
- **Windows Packaging & Auto-Update**:
  - `currentUser` NSIS installer (`*-setup.exe`) with PT-BR/EN wizard, custom install path support, optional *"Delete app data"* uninstall cleanup, and silent background auto-updates (`tauri-plugin-updater`, deferred while in Champ Select or in-game).
  - Standalone Portable executable (`*-portable.exe`) with GitHub update notifications for manual download.
