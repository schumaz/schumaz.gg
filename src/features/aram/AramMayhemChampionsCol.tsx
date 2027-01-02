import { memo, useCallback } from "react";
import { useTranslation } from "../../i18n";
import { useHoverBuildPrewarm } from "../../hooks/useHoverBuildPrewarm";
import { AramChampionRank, AramMode } from "../../types";
import { resolveCachedAssetUrl } from "../../utils/assets";
import { normalizeChampionSearch } from "../../utils/championSearch";
import { FavoritesFilterPill, FavoriteStarButton } from "../../components/ui/FavoriteControls";
import { ListSkeleton, LoadingDots } from "../../components/ui/LoadingIndicators";
import { SearchInput } from "../../components/ui/SearchInput";
import { getChampionTierClass, getChampionTierLabel } from "./aramHelpers";

const EMPTY_FAVORITES: ReadonlySet<number> = new Set();

interface AramMayhemChampionRowProps {
  champ: AramChampionRank;
  isSelected: boolean;
  isFavorite: boolean;
  onToggleFavoriteChampion?: (championId: number) => void;
  onSelectChampion: (key: string) => void;
  onHoverChampion?: (champ: AramChampionRank) => void;
  onLeaveChampion?: () => void;
}

export const AramMayhemChampionRow = memo(function AramMayhemChampionRow({
  champ, isSelected, isFavorite, onToggleFavoriteChampion, onSelectChampion, onHoverChampion, onLeaveChampion,
}: AramMayhemChampionRowProps) {
  const handleSelect = useCallback(() => {
    onSelectChampion(champ.key);
  }, [onSelectChampion, champ.key]);
  const handleMouseEnter = useCallback(() => {
    onHoverChampion?.(champ);
  }, [onHoverChampion, champ]);

  return (
    <div className={`aram-mayhem-champ-row ${isSelected ? "selected" : ""}`}>
      {onToggleFavoriteChampion && (
        <FavoriteStarButton
          championName={champ.name}
          championId={champ.id}
          isFavorite={isFavorite}
          onToggleFavoriteChampion={onToggleFavoriteChampion}
          testId={`mayhem-fav-${champ.key}`}
        />
      )}
      <button
        type="button"
        className={`tierlist-champ-row-main${isSelected ? " selected" : ""}`}
        onClick={handleSelect}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={onLeaveChampion}
        data-testid={`mayhem-champ-${champ.key}`}
      >
        <span className="tierlist-rank-num">#{champ.rank}</span>
        <div className="dd-icon-frame tierlist-champ-frame">
          <img
            src={resolveCachedAssetUrl(champ.icon_url)}
            alt={champ.name}
            className="tierlist-champ-avatar"
            loading="lazy"
            decoding="async"
          />
        </div>
        <span className="tierlist-champ-name">{champ.name}</span>
        <span className={`tier-pill ${getChampionTierClass(champ.tier)}`}>
          {getChampionTierLabel(champ.tier)}
        </span>
      </button>
    </div>
  );
});

interface AramMayhemChampionsListBodyProps {
  hasChampions: boolean;
  filteredMayhemChampions: AramChampionRank[];
  isLoadingList: boolean;
  listError: string | null;
  favoritesOnly: boolean;
  favoriteChampionIds: ReadonlySet<number>;
  selectedChampionKey: string | null;
  onToggleFavoriteChampion?: (championId: number) => void;
  onSelectChampion: (key: string) => void;
  onHoverChampion: (champ: AramChampionRank) => void;
  onLeaveChampion: () => void;
  onListScroll: () => void;
  onRetry: () => void;
}

const AramMayhemChampionsListBody = memo(function AramMayhemChampionsListBody({
  hasChampions, filteredMayhemChampions, isLoadingList, listError, favoritesOnly,
  favoriteChampionIds, selectedChampionKey, onToggleFavoriteChampion, onSelectChampion,
  onHoverChampion, onLeaveChampion, onListScroll, onRetry,
}: AramMayhemChampionsListBodyProps) {
  const { t } = useTranslation();

  return (
    <div className="aram-scroll-body" onScroll={onListScroll} data-testid="aram-mayhem-champions-list">
      {isLoadingList && !hasChampions ? (
        <div className="loading-skeleton-shell" data-testid="aram-mayhem-champions-loading">
          <div className="loading-banner">
            <div className="spinner" />
            <span>{t("aram.loadingChampions")}</span>
            <LoadingDots size="sm" testId="aram-mayhem-champions-loading-dots" />
          </div>
          <ListSkeleton rows={7} variant="compact" testId="aram-mayhem-champions-skeleton" />
        </div>
      ) : listError && !hasChampions ? (
        <div className="tierlist-state-box">
          <span className="tierlist-error-text">{listError}</span>
          <button type="button" className="tierlist-retry-btn" onClick={onRetry}>
            {t("common.retry")}
          </button>
        </div>
      ) : filteredMayhemChampions.length === 0 ? (
        <div className="tierlist-state-box">
          <span>
            {favoritesOnly && favoriteChampionIds.size === 0
              ? t("favorites.emptyList")
              : favoritesOnly
              ? t("favorites.emptyFiltered")
              : t("aram.noChampFound")}
          </span>
        </div>
      ) : (
        filteredMayhemChampions.map((champ) => (
          <AramMayhemChampionRow
            key={champ.id}
            champ={champ}
            isSelected={champ.key === selectedChampionKey}
            isFavorite={favoriteChampionIds.has(champ.id)}
            onToggleFavoriteChampion={onToggleFavoriteChampion}
            onSelectChampion={onSelectChampion}
            onHoverChampion={onHoverChampion}
            onLeaveChampion={onLeaveChampion}
          />
        ))
      )}
    </div>
  );
});

interface AramMayhemChampionsColProps {
  currentChampions: AramChampionRank[];
  filteredMayhemChampions: AramChampionRank[];
  isLoadingList: boolean;
  listError: string | null;
  mayhemChampSearch: string;
  onMayhemChampSearchChange: (val: string) => void;
  favoritesOnly?: boolean;
  favoriteChampionIds?: ReadonlySet<number>;
  onToggleFavoritesOnly?: () => void;
  onToggleFavoriteChampion?: (championId: number) => void;
  selectedChampionKey: string | null;
  onSelectChampion: (key: string) => void;
  onRetryTierList: (mode: AramMode) => void;
}

export const AramMayhemChampionsCol = memo(function AramMayhemChampionsCol({
  currentChampions,
  filteredMayhemChampions,
  isLoadingList,
  listError,
  mayhemChampSearch,
  onMayhemChampSearchChange,
  favoritesOnly = false,
  favoriteChampionIds = EMPTY_FAVORITES,
  onToggleFavoritesOnly,
  onToggleFavoriteChampion,
  selectedChampionKey,
  onSelectChampion,
  onRetryTierList,
}: AramMayhemChampionsColProps) {
  const { t } = useTranslation();
  const hasChampions = currentChampions.length > 0;
  const { schedulePrewarm, cancelPrewarm, handleScroll } = useHoverBuildPrewarm();
  const handleHoverChampion = useCallback(
    (champ: AramChampionRank) => {
      schedulePrewarm({ championId: champ.id, queueId: 2400, position: null, tier: null, region: "global", patch: null });
    },
    [schedulePrewarm]
  );
  const handleRetry = useCallback(() => {
    onRetryTierList("aram_mayhem");
  }, [onRetryTierList]);
  const handleSearchSubmit = useCallback(() => {
    const query = normalizeChampionSearch(mayhemChampSearch);
    const first = query
      ? currentChampions.find((c) => {
          if (favoritesOnly && !favoriteChampionIds.has(c.id)) return false;
          return normalizeChampionSearch(c.name).includes(query);
        })
      : filteredMayhemChampions[0];
    if (first) onSelectChampion(first.key);
  }, [currentChampions, filteredMayhemChampions, mayhemChampSearch, favoritesOnly, favoriteChampionIds, onSelectChampion]);

  return (
    <section className="card aram-mayhem-col aram-mayhem-champions-col">
      <div className="aram-panel-header">
        <div className="aram-panel-title-row">
          <span className="tierlist-mode-badge is-mayhem">{t("aram.mayhemTitle")}</span>
          <h2 className="aram-mayhem-hero-title">{t("aram.augmentsColumnTitle")}</h2>
        </div>
        <div className="aram-mayhem-search-row">
          <SearchInput
            value={mayhemChampSearch}
            onChange={onMayhemChampSearchChange}
            onSubmit={handleSearchSubmit}
            placeholder={t("common.searchChampionPlaceholder")}
            ariaLabel={t("aram.searchMayhemAria")}
            clearAriaLabel={t("aram.clearSearchMayhemAria")}
            className="is-full"
          />
          {onToggleFavoritesOnly && (
            <FavoritesFilterPill
              active={favoritesOnly}
              count={favoriteChampionIds.size}
              disabled={isLoadingList && !hasChampions}
              onToggle={onToggleFavoritesOnly}
              testId="aram-mayhem-favorites-filter"
              className="is-compact"
            />
          )}
        </div>
      </div>

      <AramMayhemChampionsListBody
        hasChampions={hasChampions}
        filteredMayhemChampions={filteredMayhemChampions}
        isLoadingList={isLoadingList}
        listError={listError}
        favoritesOnly={favoritesOnly}
        favoriteChampionIds={favoriteChampionIds}
        selectedChampionKey={selectedChampionKey}
        onToggleFavoriteChampion={onToggleFavoriteChampion}
        onSelectChampion={onSelectChampion}
        onHoverChampion={handleHoverChampion}
        onLeaveChampion={cancelPrewarm}
        onListScroll={handleScroll}
        onRetry={handleRetry}
      />
    </section>
  );
});
