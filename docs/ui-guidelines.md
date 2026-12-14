# Diretrizes de Interface Desktop Windows (UI/UX)

> Ler este arquivo apenas ao alterar layout, CSS (`src/App.css`, `src/styles/`, `src/features/*/*.css`, `src/components/ui/*.css`) ou componentes visuais (`src/components/`).

## 1. Viewport Lock e Fit-to-Screen
- `html`, `body`, `#root`: `width: 100vw; height: 100vh; overflow: hidden; margin: 0; padding: 0;`
- `.container`: `height: 100vh; width: 100vw; display: flex; flex-direction: column; overflow: hidden;`
- Nunca exibir barra de rolagem global; usar `flex: 1; min-height: 0;` no miolo e `overflow-y: auto` apenas dentro das colunas/painéis (`5px` scrollbar com trilho `transparent`).
- Topo fixo (`StatusDock`, `data-tauri-drag-region`) e base fixa (`NavigationDock`, com indicador ametista estático de Champ Select ativo fora da aba Runas).
- `user-select: none;` na raiz; `-webkit-user-drag: none;` em imagens.

## 2. Grid, Overlays & Responsividade
- Dashboard em 2 colunas (`.dashboard-col-left` para `RuneTree` / aviso ARAM Mayhem + `SpellsBar`, ou `ArenaAugmentsCard` + `ArenaSynergiesCard` no modo Arena; `.dashboard-col-right` dedicada integralmente a `ItemBlocks`).
- Cabeçalho do Champ Select inclui pílulas somente leitura de status de auto-injeção (`InjectionStatusPills`) e alertas inline não destrutivos (`InlineErrorAlert`) quando um refresh falha com dados já exibidos.
- Prioridade de habilidades (`SkillOrderPopover`), confrontos da rota (`LaneMatchupsPopover`, apenas Summoner's Rift) e menus `FilterDropdownMenu` usam portals ancorados via `useAnchoredPopover` (viewport-clamped com `ResizeObserver` auto-close); tooltips compartilham o portal singleton `TooltipProvider` com *hover-intent* e conteúdo lazy.
- Abaixo de `860px`, colapsa para 1 coluna mantendo fit-to-screen; janelas baixas (`@media (max-height: 680px)`) ativam o cabeçalho compacto das Tier Lists Ranqueada e Arena; todos os controles interativos mantêm anel `:focus-visible` padronizado.

## 3. Paleta Dark Amethyst & Animações
- Base `#0d0e12`, cards `#13141a`, hover `#1a1b24` / `#151620`. A barra inferior `.floating-dock` usa a paleta Dark Amethyst estática e opaca centralizada em `src/styles/navigation-dock.css` (tonalidade idêntica em todas as abas, inclusive no Perfil).
- Acento `#7c3aed` (`--accent-primary`), hover `#a78bfa`, sutil `rgba(124, 58, 237, 0.16)`, borda `rgba(124, 58, 237, 0.45)`.
- `.tabs-viewport`: transições direcionais horizontais via `@keyframes` exclusivos do compositor (`opacity` e `transform: translate3d`) em `src/styles/page-transitions.css` (`240ms cubic-bezier(0.22, 1, 0.36, 1)` entrada, `170ms cubic-bezier(0.4, 0, 1, 1)` saída), sincronizadas com a pílula deslizante da `NavigationDock`, dissolve suave do wallpaper do Perfil (`240ms` / `180ms`) e transições hierárquicas de subviews internas (`210ms` / `190ms` / `175ms`). As classes `.gpu-effects-disabled`, `.app-unfocused` e `.app-minimized` são sincronizadas em `document.documentElement` para cobrir todos os overlays em Portal e o wallpaper do Perfil: em modo sem GPU, degrada para fades curtos de opacidade (`140ms`) sem blur/filtros; em modo Zero-GPU (`.app-minimized`) ou `@media (prefers-reduced-motion: reduce)`, todas as transições e animações são desativadas.

## 4. Tom de Voz & Regra de Ouro
- Copywriting curto, técnico e impessoal (`"Aguardando cliente do LoL"`, `"D"`/`"F"`). Nunca mencionar executáveis (`LeagueClientUx.exe`) ou fontes externas (`OP.GG`) na UI.
- Alterações puramente visuais modificam **apenas CSS e containers**, sem alterar hooks, contratos IPC ou lógica de estado.
