import { activeCodes } from "../../lib/panel";
import { codeKey, useRedeemed } from "../../lib/redeemed";
import { useT } from "../../i18n";
import type { Code, HubGame } from "../../types";
import CodeList from "./CodeList";
import PanelSection from "./PanelSection";

interface Props {
  codes: Code[];
  games: HubGame[];
  nowSec: number;
}

/** Раздел панели с промокодами выбранной игры; в заголовке — сколько осталось
 *  забрать. Кодов нет — нет и раздела. */
export default function PromoCodes({ codes, games, nowSec }: Props) {
  const t = useT();
  const redeemed = useRedeemed();
  const active = activeCodes(codes, nowSec);
  if (active.length === 0) return null;
  return (
    <PanelSection part="codes" title={t.panel.codes} count={active.filter((c) => !redeemed.has(codeKey(c))).length}>
      <CodeList codes={codes} games={games} nowSec={nowSec} />
    </PanelSection>
  );
}
