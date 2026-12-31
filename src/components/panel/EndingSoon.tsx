import { convertFileSrc } from "@tauri-apps/api/core";
import { tintOf } from "../../lib/gradient";
import { plainSpaces } from "../../lib/panel";
import { useRedeemed } from "../../lib/redeemed";
import { endingSoon } from "../../lib/soon";
import { burnsToday, shortLeft } from "../../lib/time";
import { useLang, useT } from "../../i18n";
import type { GameView, HubData } from "../../types";
import PanelSection from "./PanelSection";

interface Props {
  hub: HubData;
  games: GameView[];
  selectedContentId: string | null;
  nowSec: number;
  onSelect: (id: string) => void;
}

/**
 * Что вот-вот закончится в остальных играх (`lib/soon.ts`). Щелчок по строке
 * выбирает эту игру — её коды и баннеры встают на панель. Нечему заканчиваться —
 * раздела нет.
 */
export default function EndingSoon({ hub, games, selectedContentId, nowSec, onSelect }: Props) {
  const lang = useLang();
  const t = useT();
  const redeemed = useRedeemed();
  const items = endingSoon(hub, games, selectedContentId, redeemed, nowSec);
  if (items.length === 0) return null;

  return (
    <PanelSection part="soon" title={t.panel.soonElsewhere} count={items.length}>
      <div className="soon-list">
        {items.map(({ game, kind, label, endsAt, dayOnly }) => (
          <button key={`${game.id}:${kind}`} type="button" className="soon-row" title={plainSpaces(label)} onClick={() => onSelect(game.id)}>
            {game.iconPath ? (
              <img className="soon-icon" src={convertFileSrc(game.iconPath)} alt="" />
            ) : (
              <span className="soon-icon soon-letter" style={{ background: tintOf(game.title) }} aria-hidden="true">
                {game.title.slice(0, 1).toUpperCase()}
              </span>
            )}
            <span className="soon-text">
              <span className="soon-label">{plainSpaces(label)}</span>
              <span className="soon-game">{`${kind === "codes" ? t.panel.codes : t.panel.banners} · ${game.title}`}</span>
            </span>
            <span className={burnsToday(endsAt, nowSec) ? "soon-left is-hot" : "soon-left"}>
              {shortLeft(endsAt, dayOnly, nowSec, lang)}
            </span>
          </button>
        ))}
      </div>
    </PanelSection>
  );
}
