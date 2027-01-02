# Referência Rápida: LCU API (`LeagueClientUx.exe`)

## Endpoints REST usados
- `GET /lol-summoner/v1/current-summoner` → `{ summonerId, gameName, tagLine, displayName, summonerLevel, profileIconId }` *(deserialização tipada zero-DOM em `get_current_summoner_with_puuid`; `(summoner_id, puuid)` cacheado no monitor LCU para evitar chamadas repetidas em paginação/placar)*
- `GET /lol-match-history/v1/products/lol/current-summoner/matches?begIndex={beg}&endIndex={end}` → página incremental do histórico de partidas (janelas inclusivas de 10 em 10, ex.: `0..=9`, `10..=19`)
- `GET /lol-match-history/v1/games/{gameId}` → detalhes completos da partida (participantes, equipes `100`/`200`, objetivos e duplas da Arena) sob demanda
- `GET /lol-gameflow/v1/session` → `{ gameData: { isCustomGame, gameMode, queue: { id, gameMode }, teamOne, teamTwo, playerChampionSelections } }`
- `GET /lol-lobby/v2/lobby` → `{ gameConfig: { queueId, gameMode }, localMember: { playerSlots: [{ championId, positionPreference, spell1, spell2, perks, skinId }] } }`
- `GET / PUT /lol-lobby/v1/lobby/members/localMember/player-slots` → lê/atualiza os slots de pré-seleção no lobby do **Swiftplay (`480`)** / **Quickplay (`490`)** (`perks` JSON string + `spell1`/`spell2`, preservando `skinId`/`positionPreference`)
- `GET /lol-champ-select/v1/session` → sessão do draft/lobby
- `PATCH /lol-champ-select/v1/session/my-selection` → `{ spell1Id, spell2Id }` (retentar em `404` durante transição)
- `GET/POST /lol-perks/v1/pages`, `PUT/DELETE /lol-perks/v1/pages/{id}` → página `"%Champ% | schumaz.gg"`
- `GET / PUT /lol-item-sets/v1/item-sets/{summonerId}/sets` → lê e atualiza conjuntos de itens na loja mantendo intactos conjuntos manuais sem `" | schumaz.gg"` e fazendo short-circuit antes de clonar/enviar `PUT` quando idêntico (`merge_item_sets_payload`)
- `GET /lol-objectives/v1/ready` → prontidão do módulo de objetivos (`boolean`)
- `GET /lol-objectives/v1/objectives/{lol,tft,jade}` → categorias e grupos de objetivos com `missions[]` (`id`, `isNew`, `viewed`, `status`, `startTime`, `endTime` — atenção: TFT usa epoch em segundos, LoL em milissegundos)
- `GET /lol-missions/v1/missions` e `GET /lol-missions/v1/series` → listas planas de `PlayerMissionDTO` e séries (filtrar por campos estruturais `status`, `isNew`, `viewed`, `displayType`, `display.locations`, sem depender de nomes)
- `PUT /lol-missions/v1/player` → `{ missionIds: string[], seriesIds: string[] }` (marca missões e séries como vistas/lidas, limpando `isNew` e zerando o contador de notificação; retorna `204`)

## WebSocket & Recortes Reais
Tópico: `OnJsonApiEvent_lol-champ-select_v1_session` (`eventType`: `"Update"` | `"Delete"`).
Tópico de pré-seleção em lobby: `OnJsonApiEvent_lol-lobby_v2_lobby` (`eventType`: `"Create"` | `"Update"` | `"Delete"`).
Tópicos de objetivos/missões: `/lol-objectives/v1/ready`, `/lol-objectives/v1/objectives/{lol,tft,jade}`, `/lol-missions/v1/missions`, `/lol-missions/v1/series` *(interceptados por `peek_wamp_event_topic` zero-alloc em `ws_protocol.rs`: ignoram parse JSON e respeitam `auto_mark_daily_missions_read`; demais tópicos usam deserialização tipada em tupla entregando `LcuWsEvent` owned)*.
Timeout de leitura: `WS_READ_TIMEOUT = 30s` com despertar imediato via `WsStopControl` (`CancelIoEx` + shutdown do socket em `ws_client/stop_control.rs`) no abort ou desconexão do LCU, evitando loop de wakeup de 4 Hz em partida/bandeja.

```json
{
  "localPlayerCellId": 2,
  "isCustomGame": false,
  "actions": [[
    { "type": "ban", "actorCellId": 2, "championId": 157, "completed": true },
    { "type": "pick", "actorCellId": 2, "championId": 238, "completed": true }
  ]],
  "myTeam": [
    { "cellId": 2, "championId": 238, "championPickIntent": 0, "assignedPosition": "middle" }
  ]
}
```
> Ignorar `type == "ban"`. `assignedPosition`: `"top" | "jungle" | "middle" | "bottom" | "utility"`.
> Filas: Solo/Duo `420`, Flex `440`, Normal `400`, Swiftplay `480` (pré-seleção em `/lol-lobby/v2/lobby` com partição de cache própria `480`), Quickplay `490`, Clash `700` (redireciona para builds Ranqueada `420` sem base própria), ARAM `450`, ARAM Mayhem `2400` (`gameMode` contém `"MAYHEM"`), Arena `1700`/`1710`/`1740`/`1750` (`CHERRY`/`ARENA`/`TGR` ou Mapa `30`), Practice Tool `-1` (`isCustomGame` ou `PRACTICETOOL`).

## Payload de Runas (`POST/PUT /lol-perks/v1/pages`)
```json
{
  "name": "Zed | schumaz.gg",
  "primaryStyleId": 8100,
  "subStyleId": 8200,
  "selectedPerkIds": [8112, 8143, 8138, 8106, 8210, 8236, 5008, 5008, 5001],
  "current": true
}
```
> Sempre reutilizar página com `isDeletable == true` cujo `name` contenha `" | schumaz.gg"`. `PUT /lol-perks/v1/pages/{id}` trata `204 No Content`. Se `POST /lol-perks/v1/pages` falhar e não houver página deletável, propagar o erro (mantendo retries na reconciliação). A reconciliação final (`FINALIZATION_SAFETY_WINDOW_MS`) preserva edições manuais de **runas e feitiços** já aplicados (`skip_runes` e `skip_spells`, incluindo **ARAM Mayhem `2400`** e demais filas com feitiços) e serializa todas as injeções sob `inject_lock`.
> Conexão/descoberta: usar `LcuConnection::connect_async()` (acionando `spawn_blocking`/`sysinfo` apenas em cache miss de credenciais) e propagar `discovery::maybe_invalidate_on_error(&err)` nos endpoints que usam `raw_client()`.
