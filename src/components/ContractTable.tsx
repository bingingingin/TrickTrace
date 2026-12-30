import {Download, Grid3X3} from 'lucide-react';
import {LABEL, SEATS, STRAINS, SYMBOL, type Board} from '../core/types';
import {next} from '../core/cards';
import {canCalculateTable, type TableResult} from '../engine/table-client';
import {translate as t} from '../i18n';

interface Props {
  board: Board;
  table: TableResult | null;
  error: string;
  busy: boolean;
  preservePlay: boolean;
  select: (board: Board) => void;
  exportAll: () => void;
}

export default function ContractTable({board, table, error, busy, preservePlay, select, exportAll}: Props) {
  const contract = board.position.contract;
  const selected = table?.table[STRAINS.indexOf(contract.strain)][SEATS.indexOf(contract.declarer)];
  const goal = 6 + contract.level;
  const strain = contract.strain === 'NT' ? 'NT' : SYMBOL[contract.strain];
  return <section className="analysis-panel table-results">
    <h3><Grid3X3 size={17}/>{t("双明手定约表")}</h3>
    {table && selected !== undefined ? <>
      <div className="contract-summary">
        <div><small>{t("当前定约")}</small>
          <strong>{t(LABEL[contract.declarer])} {contract.level}{strain}{'X'.repeat(contract.doubled)}</strong>
        </div>
        <div><small>{t("可得墩数")}</small><strong>{selected}<small> / 13</small></strong></div>
        <b>{selected === goal ? t("刚好做成") : selected > goal
          ? t("超 {0} 墩",[selected-goal]) : t("宕 {0} 墩",[goal-selected])}</b>
      </div>
      <table aria-label={t("四方坐庄 × 五种定约")}>
        <thead><tr><th>{t("庄家")}</th>{STRAINS.map(s =>
          <th scope="col" key={s} className={s === 'H' || s === 'D' ? 'red' : ''}>{s === 'NT' ? 'NT' : SYMBOL[s]}</th>)}
        </tr></thead>
        <tbody>{SEATS.map((seat,i) => <tr key={seat}>
          <th scope="row">{t(LABEL[seat])}</th>
          {STRAINS.map((s,j) => {
            const tricks = table.table[j][i];
            const chosen = seat === contract.declarer && s === contract.strain;
            return <td key={s}><button aria-pressed={chosen}
              data-depth={tricks < 7 ? 0 : tricks < 10 ? 1 : tricks < 12 ? 2 : 3}
              title={t(`设置 ${seat} 家 ${s} 定约`)}
              onClick={() => {
                const level = Math.max(1,tricks-6);
                if (chosen && contract.level === level && !contract.doubled && board.position.leader === next(seat)) return;
                const b = structuredClone(board);
                if (preservePlay) {
                  b.id = crypto.randomUUID();
                  b.name = board.name + ' · ' + seat + ' ' + level + s;
                  b.record = [];
                }
                Object.assign(b.position.contract, {strain:s, declarer:seat, level, doubled:0});
                b.position.leader = next(seat);
                select(b);
              }}>{tricks}</button></td>;
          })}
        </tr>)}</tbody>
      </table>
      <p className="caption">{t("数字为可得总墩数。点击格子切换庄家和定约，低于 7 墩时设为一阶。")}</p>
      {preservePlay && <p className="caption">{t("已有出牌记录，切换定约会打开副本并保留原牌路。")}</p>}
      <div className="par">
        <div><small>{t("均衡得分 · 南北")}</small>
          <strong>{table.par.score > 0 ? '+' : ''}{table.par.score}</strong></div>
        <div><small>{t("均衡定约")}</small>
          <div className="par-contracts">{table.par.contracts.map((c,i) => <b key={i}>{t(c)}</b>)}</div>
        </div>
      </div>
    </> : <p role="status">{t(error || (!canCalculateTable(board)
      ? "完整初始牌局录入后自动计算定约表" : "正在后台计算定约表…"))}</p>}
    <button className="light-button" disabled={busy} onClick={exportAll}>
      <Download size={15}/>{t("批量分析并导出")}
    </button>
  </section>;
}
