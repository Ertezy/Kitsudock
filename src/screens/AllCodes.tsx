import { useEffect, useRef } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import EmptyState from "../components/EmptyState";
import RedeemRun from "../components/RedeemRun";
import CodeList from "../components/panel/CodeList";
import { codesByGame } from "../lib/allCodes";
import { tintOf } from "../lib/gradient";
import { settingsAction } from "../lib/keys";
import { useNow } from "../lib/now";
import { hubTooOld } from "../lib/panel";
import { codeKey, useRedeemed } from "../lib/redeemed";
import { useT } from "../i18n";
import type { GameView, HubData } from "../types";

interface Props {
  hub: HubData | null;
  games: GameView[];
  onClose: () => void;
}

/** Промокоды всех игр дока на одном экране: столбец на игру, карточки те же,
 *  что в боковой панели. Каркас экрана общий с календарём баннеров. */
export default function AllCodes({ hub, games, onClose }: Props) {
  const t = useT();
  const nowSec = useNow();
  const redeemed = useRedeemed();
  const back = useRef<HTMLButtonElement>(null);
  const list = codesByGame(hub, games, nowSec);
  const stale = hub !== null && hubTooOld(hub, nowSec);

  // Кнопка, которой открыли экран, пропала вместе с главным.
  useEffect(() => back.current?.focus({ preventScroll: true }), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (settingsAction(e, false) === null) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="calendar">
      <header className="calendar-top">
        <button type="button" className="settings-back" ref={back} onClick={onClose}>
          {t.settings.back}
        </button>
        <h1 className="calendar-title">{t.allCodes.title}</h1>
      </header>
      {hub === null || list.length === 0 ? (
        <EmptyState
          className="calendar-empty"
          title={t.allCodes.emptyTitle}
          hint={stale ? t.panel.emptyStaleHint : t.allCodes.emptyHint}
        />
      ) : (
        <div className="calendar-scroll">
          <div className="all-codes">
            {list.map(({ game, codes }) => {
              const redeemUrl = hub.games.find((g) => g.id === game.contentId)?.redeemUrl;
              return (
              <section key={game.id} aria-label={game.title}>
                <div className="all-codes-game">
                  {game.iconPath ? (
                    <img className="soon-icon" src={convertFileSrc(game.iconPath)} alt="" />
                  ) : (
                    <span className="soon-icon soon-letter" style={{ background: tintOf(game.title) }} aria-hidden="true">
                      {game.title.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="calendar-name">{game.title}</span>
                  <span className="all-codes-left">{codes.filter((c) => !redeemed.has(codeKey(c))).length}</span>
                </div>
                {redeemUrl && <RedeemRun codes={codes} redeemUrl={redeemUrl} />}
                <CodeList codes={codes} games={hub.games} nowSec={nowSec} />
              </section>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
