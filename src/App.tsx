import { translate, useLocale } from "./i18n";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  Plus,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  Download,
  Play,
  Pause,
  RotateCcw,
  ArrowUpRight,
  Layers,
  ScanLine,
  ListX,
  Settings2,
  X,
  LoaderCircle,
  GitBranch,
  Square,
  ShieldCheck,
  CircleHelp,
  Focus,
  Copy,
  Moon,
  Sun,
  Trash2,
} from "lucide-react";
import {
  SEATS,
  STRAINS,
  SYMBOL,
  LABEL,
  type Board,
  type Position,
  type Card,
  type Seat,
  type Evaluation,
  type Line,
  type Tactic,
  type Constraint,
  type Move,
} from "./core/types";
import { useProject } from "./workspace/useProject";
import {
  boardFromHands,
  validate,
  next,
  side,
  play,
  suit,
  remainingTricks,
} from "./core/cards";
import { importBoards, exportPbn } from "./core/formats";
import { compute, cancelAll } from "./engine/client";
import {type AuctionDraft} from "./components/LeadConstraints";
import {twoHandPosition} from "./core/two-hand";
import type {TwoHandLineResult} from "./engine/two-hand-line";
import {validateConstraints} from "./engine/lead-constraints";
import { chooseOptimal } from "./engine/line-policy";
import { getTable, canCalculateTable } from "./engine/table-client";
import { boardMetadata, nextBoardNumber } from "./core/board-number";

import { editSession, seedSession, type Session } from "./core/project";
import { fmt } from "./components/format";
import BridgeTable from "./components/BridgeTable";
import MovesPanel from "./components/MovesPanel";
import { useTable } from "./workspace/useTable";
import { useImport } from "./workspace/useImport";
import { rankLeads } from "./engine/lead-pool";
const Editor = lazy(() => import("./components/Editor"));
const LeadConstraints = lazy(() => import("./components/LeadConstraints"));
const THEME_STORAGE = "tricktrace.theme";
type Theme = "light" | "dark";
function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_STORAGE);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    /* Theme persistence is optional. */
  }
  return "light";
}
const contractText = (p: Position) =>
  `${p.contract.level}${p.contract.strain === "NT" ? "NT" : SYMBOL[p.contract.strain]}${"X".repeat(p.contract.doubled)} · ${translate(LABEL[p.contract.declarer])}`;
function download(name: string, text: string, mime = "text/plain") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export default function App() {
  const [locale, setLocale] = useLocale();
  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = locale === "en" ? "TrickTrace · Bridge Analysis" : "墩迹 TrickTrace · 桥牌分析";
  }, [locale]);
  const {store, setStore, storageError, dismissStorageError} = useProject(),
    [theme, setTheme] = useState<Theme>(initialTheme),
    [editing, setEditing] = useState<Board | null>(null);
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null),
    [lineResult, setLineResult] = useState<{
      line: Line;
      tactics: { items: Tactic[]; complete: boolean; examined: number };
    } | null>(null),
    [lineOpen, setLineOpen] = useState(false);
  const [solverBusy, setBusy] = useState(""),
    [solverProgress, setProgress] = useState(0),
    [error, setError] = useState(""),
    [tab, setTab] = useState<"moves" | "table" | "experiment" | "lead">(
      "moves",
    ),
    [rot, setRot] = useState(0),
    [auto, setAuto] = useState(false),
    [autoMode, setAutoMode] = useState(false),
    [help, setHelp] = useState(false),
    [paste, setPaste] = useState(false),
    [pasteText, setPasteText] = useState(""),
    [sample, setSample] = useState<TwoHandLineResult | null>(null),
    [leadSample, setLeadSample] = useState<import('./engine/lead-pool').LeadResult | null>(null),
    [leadMode, setLeadMode] = useState<'beat'|'exact'>('beat'),
    [leadInputValid, setLeadInputValid] = useState(false),
    [leadCount, setLeadCount] = useState(1000),
    [leadConstraints, setLeadConstraints] = useState<Constraint[]>([]),
    [sampleInputValid, setSampleInputValid] = useState(false),
    [singleDummyEnabled, setSingleDummyEnabled] = useState(false),
    [sampleCount, setSampleCount] = useState(128),
    [sampleSeed, setSampleSeed] = useState(20260905),
    [objective, setObjective] = useState<"contract" | "tricks">("contract"),
    [sampleConstraints, setSampleConstraints] = useState<Constraint[]>([]),
    [observed, setObserved] = useState(""),
    [review, setReview] = useState<(Move & { seat: Seat })[] | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null),
    gen = useRef(0),
    lastCardAt = useRef(0),
    lineAnchor = useRef<HTMLDivElement>(null);
  const [auctionDrafts,setAuctionDrafts]=useState<Record<string,{source:string;draft:AuctionDraft}>>({});
  const board = store.boards[store.selected],
    session = store.sessions[board.id],
    branch = session?.branches.find((b) => b.id === session.active),
    position = branch?.positions[branch.cursor] ?? board.position,
    full = SEATS.every((s) => position.hands[s] !== null),
    errors = validate(position, full),
    totalPlayed = position.history.length * 4 + position.current.length;
  function editBoard() {
    cancelImport();
    setEditing(structuredClone(board));
  }
  const {fileInput, cancelImport, image, importing} = useImport({
    boardId:board.id, editing, setEditing, setStore, addBoards, setError,
    stop:() => {setAuto(false);setPaste(false);setHelp(false);}
  });
  const busy = importing !== null ? "正在本地识别图片" : solverBusy;
  const progress = importing ?? solverProgress;
  const auctionSource=board.auction.join(' ');
  const auctionDraft=useMemo(()=>auctionDrafts[board.id]?.source===auctionSource?auctionDrafts[board.id].draft:{calls:auctionSource,overrides:[]},[auctionDrafts,board.id,auctionSource]);
  const updateAuctionDraft=(draft:AuctionDraft)=>{
    setAuctionDrafts(old=>({...old,[board.id]:{source:auctionSource,draft}}));
    setSample(null);setLeadSample(null);
  };
  let sampleReadiness='';
  try { twoHandPosition(position); } catch(e) { sampleReadiness=(e as Error).message; }
  useEffect(()=>{setLeadSample(null);},[board.id]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", theme === "dark" ? "#0b1513" : "#f2f6f7");
    try {
      localStorage.setItem(THEME_STORAGE, theme);
    } catch {
      /* The selected theme still applies for this session. */
    }
  }, [theme]);
  useEffect(() => {
    const id = ++gen.current;
    cancelAll();
    setLineResult(null);
    setSample(null);
    setLeadSample(null);
    setReview(null);
    setEvaluation(null);
    setBusy("");
    setError("");
    if (!full || errors.length) return;
    setProgress(0);
    setBusy("正在分析当前局面");
    compute<Evaluation>("solve", [position])
      .then((e) => {
        if (id === gen.current) setEvaluation(e);
      })
      .catch((e) => {
        if (id === gen.current) setError(e.message);
      })
      .finally(() => {
        if (id === gen.current) setBusy("");
      });
    return () => {
      gen.current++;
    };
  }, [board.id, position]);
  const {table, tableError} = useTable(board);
  const leadChoice =
    position.history[0]?.cards[0]?.card ?? position.current[0]?.card ?? "";
  async function task<T>(
    label: string,
    method: string,
    args: unknown[],
    apply: (result: T) => void,
  ) {
    const id = ++gen.current;
    setBusy(label);
    setProgress(0);
    setError("");
    try {
      const r = await compute<T>(
        method,
        args,
        n => {if (gen.current === id) setProgress(n);},
        method === "openingLead" || method === "twoHandLine" ? 1800000 : method === "sample" ? 300000 : 180000,
      );
      if (id === gen.current) apply(r);
    } catch (e) {
      if (id === gen.current) setError((e as Error).message);
    } finally {
      if (id === gen.current) setBusy("");
    }
  }
  function updateSession(fn: (s: Session) => Session) {
    setStore((old) => ({
      ...old,
      sessions: {
        ...old.sessions,
        [board.id]: editSession(old.sessions[board.id] ?? seedSession(board), fn),
      },
    }));
  }
  function closeSingleDummy() {
    setSingleDummyEnabled(false);
    setTab("moves");
    setAuto(false);
    gen.current++;
    cancelAll();
    setBusy("");
    setLeadSample(null);
  }
  function playCard(card: Card, obs = false) {
    try {
      const q = play(position, card, obs);
      setAuto(false);
      updateSession((s) => {
        let b = s.branches.find((x) => x.id === s.active)!;
        if (b.cursor < b.positions.length - 1) {
          const copy = {
            id: crypto.randomUUID(),
            name: `分支 ${s.branches.length + 1} · ${fmt(card)}`,
            positions: b.positions.slice(0, b.cursor + 1),
            cursor: b.cursor,
          };
          s.branches.push(copy);
          s.active = copy.id;
          b = copy;
        }
        b.positions.push(q);
        b.cursor++;
        return s;
      });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function moveCursor(delta: number) {
    setAuto(false);
    updateSession((s) => {
      const b = s.branches.find((x) => x.id === s.active)!;
      b.cursor =
        delta === -100
          ? 0
          : Math.max(0, Math.min(b.positions.length - 1, b.cursor + delta));
      return s;
    });
  }
  useEffect(() => {
    setAuto(false);
  }, [board.id]);
  function advance() {
    lastCardAt.current = Date.now();
    updateSession((s) => {
      const b = s.branches.find((x) => x.id === s.active)!;
      if (b.cursor < b.positions.length - 1) b.cursor++;
      else {
        const card = evaluation
          ? chooseOptimal(b.positions[b.cursor], evaluation.moves)?.card
          : undefined;
        if (card) {
          b.positions.push(play(b.positions[b.cursor], card));
          b.cursor++;
        }
      }
      return s;
    });
  }
  useEffect(() => {
    if (!auto) return;
    if (!remainingTricks(position)) {
      setAuto(false);
      return;
    }
    if (error || errors.length) {
      setAuto(false);
      return;
    }
    if (
      busy ||
      (!evaluation && !(branch && branch.cursor < branch.positions.length - 1))
    )
      return;
    const hold =
      position.current.length === 0 && position.history.length > 0 ? 1000 : 120;
    const delay = Math.max(0, hold - (Date.now() - lastCardAt.current));
    const timer = setTimeout(advance, delay);
    return () => clearTimeout(timer);
  }, [auto, position, evaluation, busy, error]);
  function startPlayback() {
    if (auto) {
      setAuto(false);
      return;
    }
    if (autoMode) {
      lastCardAt.current = Date.now();
      setAuto(true);
    } else advance();
  }
  function addBoards(boards: Board[]) {
    setStore((old) => {
      const ids = new Set(old.boards.map(b => b.id));
      const additions = boards.map(b => ids.has(b.id) ? {...b,id:crypto.randomUUID()} : b);
      return {...old, boards: [...old.boards,...additions], selected: old.boards.length};
    });
    setPaste(false);
  }
  function deleteBoard(index: number) {
    if(!window.confirm(translate("删除“{0}”及其播放分支？此操作无法撤销。", [store.boards[index].name])))return;
    setAuto(false);
    setStore((old) => {
      const removed = old.boards[index],
        boards = old.boards.filter((_, i) => i !== index),
        sessions = { ...old.sessions };
      delete sessions[removed.id];
      if (!boards.length) {
        const blank = boardFromHands(["?", "?", "?", "?"]);
        Object.assign(blank, boardMetadata(1));
        blank.name = "新牌局 1";
        return { ...old, boards: [blank], selected: 0, sessions };
      }
      const selected =
        old.selected > index
          ? old.selected - 1
          : Math.min(old.selected, boards.length - 1);
      return { ...old, boards, selected, sessions };
    });
  }
  function clearBoards() {
    if(!window.confirm(translate(`清空全部 ${store.boards.length} 副牌例及其播放分支？此操作无法撤销，清空后保留一副空白牌局。`)))return;
    setAuto(false);setAutoMode(false);gen.current++;cancelAll();setBusy('');
    setSingleDummyEnabled(false);setTab('moves');setEditing(null);
    const blank=boardFromHands(['?','?','?','?']);Object.assign(blank,boardMetadata(1));blank.name='新牌局 1';
    setStore({version:1,boards:[blank],selected:0,sessions:{}});
  }
  function acceptEdit(b: Board) {
    setAuto(false);
    const e = validate(b.position, false);
    if (e.length) {
      setError(e.join("；"));
      return;
    }
    setStore((old) => {
      const i = old.boards.findIndex((x) => x.id === b.id),
        sessions = { ...old.sessions };
      delete sessions[b.id];
      return i < 0
        ? {
            ...old,
            boards: [...old.boards, b],
            selected: old.boards.length,
            sessions,
          }
        : {
            ...old,
            boards: old.boards.map((x) => (x.id === b.id ? b : x)),
            sessions,
          };
    });
    cancelImport();
    setEditing(null);
    setError("");
  }
  function generate() {
    void task<typeof lineResult>(
      "追踪完整最优牌路",
      "line",
      [position],
      (r) => {
        setLineResult(r);
        setLineOpen(true);
        setTimeout(
          () =>
            lineAnchor.current?.scrollIntoView({
              behavior: "smooth",
              block: "start",
            }),
          100,
        );
      },
    );
  }
  function applyLine() {
    setAuto(false);
    if (!lineResult) return;
    let p = structuredClone(position);
    const positions = [p];
    for (const st of lineResult.line.steps) {
      p = play(p, st.card);
      positions.push(p);
    }
    updateSession((s) => {
      const id = crypto.randomUUID();
      s.branches.push({
        id,
        name: `最优样例 · 从第 ${totalPlayed + 1} 张`,
        positions,
        cursor: 0,
      });
      s.active = id;
      return s;
    });
  }
  function changeLead(card: string) {
    setAuto(false);
    if (!card) return;
    const p = structuredClone(board.position);
    if (p.current.length || p.history.length) {
      setError("修改首攻需要完整初始牌局；残局可直接尝试当前合法牌");
      return;
    }
    try {
      const q = play(p, card as Card);
      updateSession((s) => {
        const id = crypto.randomUUID();
        s.branches.push({
          id,
          name: `首攻 ${fmt(card as Card)}`,
          positions: [p, q],
          cursor: 1,
        });
        s.active = id;
        return s;
      });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const exportsMenu = <>
    <button
              onClick={() => {
                try {
                  download("TrickTrace.pbn", exportPbn(store.boards));
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              <Download size={16} />{translate(" 导出 PBN")}</button>
            <button
              onClick={() =>
                download(
                  "TrickTrace.json",
                  JSON.stringify(store, null, 2),
                  "application/json",
                )
              }
            >
              <Layers size={16} />{translate(" 保存完整项目")}</button>
  </>;
  return (
    <div
      className="app"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const f = e.dataTransfer.files[0];
        if (f) void fileInput(f);
      }}
    >
      <header>
        <a className="brand" href="#" aria-label={translate("墩迹 TrickTrace 首页")}>
          <img
            className="brand-mark"
            src={theme === "dark" ? "/brand/tricktrace-mark-dark.png" : "/brand/tricktrace-mark.png"}
            alt=""
          />
          <span>{translate("墩迹 ")}<b>TrickTrace</b>
            <small>{translate("循牌而行，见墩之迹。")}</small>
          </span>
        </a>
        <nav>
          <span className="nav-active">{translate("分析工作台")}</span>
          <button aria-label={translate("使用指南")} onClick={() => setHelp(true)}><CircleHelp size={16}/>{translate("使用指南")}
          </button>
        </nav>
        <div className="header-preferences">
          <span className="local-badge">
            <ShieldCheck size={15}/>{translate(" 本地计算 · 图片不上传")}
          </span>
          <button
            className="language-toggle"
            type="button"
            aria-label={locale === "zh-CN" ? "Switch to English" : "切换到中文"}
            title={locale === "zh-CN" ? "Switch to English" : "切换到中文"}
            onClick={() => setLocale(locale === "zh-CN" ? "en" : "zh-CN")}
          >
            <span lang="zh-CN" className={locale === "zh-CN" ? "selected" : ""}>中</span>
            <span aria-hidden="true">/</span>
            <span lang="en" className={locale === "en" ? "selected" : ""}>EN</span>
          </button>
          <button
            className="theme-toggle"
            type="button"
            role="switch"
            aria-checked={theme === "dark"}
            aria-label={translate(theme === "dark" ? "切换到浅色模式" : "切换到深色模式")}
            title={translate(theme === "dark" ? "切换到浅色模式" : "切换到深色模式")}
            onClick={() => setTheme((value) => (value === "dark" ? "light" : "dark"))}
          >
            <span className="theme-toggle-track" aria-hidden="true">
              <span className="theme-toggle-thumb">
                {theme === "dark" ? <Moon size={12} /> : <Sun size={12} />}
              </span>
            </span>
            <span className="theme-toggle-label">
              {translate(theme === "dark" ? "深色" : "浅色")}
            </span>
          </button>
        </div>
      </header>
      <main>
        <aside className="sidebar">
          <button
            className="upload-zone"
            onClick={() => uploadRef.current?.click()}
            disabled={!!solverBusy && importing === null}
          >
            <ScanLine size={26} />
            <strong>{translate("导入你的牌局")}</strong>
            <span>{translate("截图、PBN、DLM 或 LIN")}</span>
            <small>{translate("拖放到此处，或直接粘贴截图")}</small>
          </button>
          <input
            hidden
            ref={uploadRef}
            type="file"
            accept="image/*,.pbn,.dlm,.lin,.json"
            onChange={(e) => {
              if (e.target.files?.[0]) void fileInput(e.target.files[0]);
              e.target.value = "";
            }}
          />
          <div className="input-actions">
            <button
              onClick={() => {
                cancelImport();
                const b = boardFromHands(["?", "?", "?", "?"]);
                Object.assign(b, boardMetadata(nextBoardNumber(store.boards)));
                b.name = `牌局 ${b.number}`;
                setEditing(b);
              }}
            >
              <Plus size={16} />{translate(" 手动输入")}</button>
            <button onClick={() => {cancelImport();setPaste(true);}}>
              <Copy size={15} />{translate(" 粘贴牌谱")}</button>
          </div>
          <button
            className={`sidebar-feature ${singleDummyEnabled ? "enabled" : ""}`}
            role="switch"
            aria-checked={singleDummyEnabled}
            onClick={() => {
              if(singleDummyEnabled) closeSingleDummy();
              else {setSingleDummyEnabled(true);setTab("lead");}
            }}
          >
            <span className="feature-icon">
              <Focus size={18} />
            </span>
            <span>
              <strong>{translate("单明手最佳首攻")}</strong>
              <small>
                {translate(singleDummyEnabled
                  ? "已开启 · 点击关闭"
                  : "可选分析 · 默认关闭")}
              </small>
            </span>
            <i aria-hidden="true" />
          </button>
          <div className="eyebrow">
            {translate("我的牌例")}
            <span>{String(store.boards.length).padStart(2, "0")}</span>
          </div>
          <div className="board-list">
            {store.boards.map((b, i) => (
              <div className="board-item-row" key={b.id}>
                <button
                  className={`board-item ${store.selected === i ? "selected" : ""}`}
                  onClick={() => setStore((old) => ({ ...old, selected: i }))}
                >
                  <span className="board-number">
                    {String(b.number ?? i + 1).padStart(2, "0")}
                  </span>
                  <span>
                    <strong>{b.name}</strong>
                    <small>
                      {translate(contractText(b.position))} ·{" "}
                      {translate(b.vulnerability === "None"
                        ? "双方无局"
                        : b.vulnerability + " 有局")}
                    </small>
                  </span>
                </button>
                <button
                  className="delete-board"
                  aria-label={translate("删除 {0}", [b.name])}
                  title={translate("删除 {0}", [b.name])}
                  onClick={() => deleteBoard(i)}
                >
                  <Trash2 size={14} />
                  <span>{translate("删除")}</span>
                </button>
              </div>
            ))}
          </div>
          <div className="sidebar-bottom">
            {exportsMenu}
            <div className="footnote">{translate("DDS 3 · 四家已知时精确求解")}<br />{translate("两家牌模式使用概率估计")}</div>
          </div>
        </aside>
        <section className="workspace">
          <div className="workspace-heading">
            <div>
              <h1>{board.name}</h1>
            </div>
            <div className="board-actions">
            <button className="light-button destructive" aria-label={translate("删除当前牌例")} title={translate("删除当前牌例")} onClick={()=>deleteBoard(store.selected)}><Trash2 size={16}/></button>
            <button className="light-button destructive" aria-label={translate("清空全部")} title={translate("清空全部")} onClick={clearBoards}><ListX size={18}/><span>{translate("清空全部")}</span></button>
            <button
              className="light-button edit-action"
              onClick={editBoard}
            >
              <Settings2 size={16} />{translate(" 编辑牌局")}</button>
            </div>
          </div>
          <div className="contract-bar">
            <span className="board-badge">{translate("第 {0} 副", [board.number ?? store.selected + 1])}</span>
            <button
              className="contract-chip"
              aria-label={translate("修改定约")}
              onClick={editBoard}
            >
              {translate(contractText(position))}
            </button>
            <span>{translate("发牌 ")}<b>{translate(board.dealer)}</b>
            </span>
            <span>{translate("局况")}{" "}
              <b>
                {translate(board.vulnerability === "None"
                  ? "无局"
                  : board.vulnerability === "All"
                    ? "双方"
                    : board.vulnerability)}
              </b>
            </span>
            <span className="bar-spacer" />
            <button
              onClick={() => setRot((x) => (x + 1) % 4)}
              title={translate("旋转显示，不改变座位")}
            >
              <RotateCcw size={15} />{translate(" 旋转牌桌")}</button>
          </div>
          {(error || storageError || errors.length > 0) && (
            <div className="notice error" role="alert">
              {translate(error || storageError || errors.join("；"))}
              <button onClick={() => error ? setError("") : dismissStorageError()} aria-label={translate("关闭")}>
                <X size={15} />
              </button>
            </div>
          )}
          {board.warnings.length > 0 && (
            <div className="notice">{translate(board.warnings.join("；"))}</div>
          )}
          <div className="analysis-grid">
            <div className="table-section">
              <BridgeTable position={position} rotation={rot} evaluation={evaluation}
                disabled={!!busy || !full || !!errors.length} playCard={playCard} />
              <div className="playback">
                <progress value={totalPlayed} max="52" aria-label={translate("出牌进度")} />
                <div>
                  <button
                    title={translate("返回分支起点")}
                    onClick={() => moveCursor(-100)}
                    disabled={!branch?.cursor}
                  >
                    <ChevronsLeft size={20} />
                  </button>
                  <button
                    title={translate("上一步")}
                    onClick={() => moveCursor(-1)}
                    disabled={!branch?.cursor}
                  >
                    <ChevronLeft size={20} />
                  </button>
                  <button
                    className="play-button"
                    aria-label={translate(auto ? "暂停" : "开始")}
                    onClick={startPlayback}
                    disabled={
                      !auto &&
                      (!!busy || !full || remainingTricks(position) === 0)
                    }
                  >
                    {auto ? <Pause size={17} /> : <Play size={17} />}
                  </button>
                  <button
                    title={translate("下一步")}
                    onClick={() => {
                      setAuto(false);
                      advance();
                    }}
                    disabled={
                      !!busy || !full || remainingTricks(position) === 0
                    }
                  >
                    <ChevronRight size={20} />
                  </button>
                </div>
                <span>{totalPlayed}{translate(" / 52 张")}</span>
                <button
                  className={`auto-toggle ${autoMode ? "enabled" : ""}`}
                  aria-pressed={autoMode}
                  onClick={() => {
                    setAutoMode((x) => !x);
                    setAuto(false);
                  }}
                  title={translate("墩内快速出牌，每墩结束停留1秒")}
                >{translate("自动")}</button>
                <button onClick={() => moveCursor(-100)}>
                  <RotateCcw size={14} />{translate(" 重置")}</button>
              </div>
              <div className="branch-row">
                <GitBranch size={16} />
                <select
                  aria-label={translate("分析分支")}
                  value={session?.active ?? ""}
                  onChange={(e) => {
                    setAuto(false);
                    updateSession((s) => ({ ...s, active: e.target.value }));
                  }}
                >
                  {session ? (
                    session.branches.map((b) => (
                      <option value={b.id} key={b.id}>
                        {translate(b.name)}
                      </option>
                    ))
                  ) : (
                    <option value="">{translate("原始牌路")}</option>
                  )}
                </select>
                <label>{translate("首攻")}{" "}
                  <select
                    aria-label={translate("修改首攻")}
                    value={leadChoice}
                    onChange={(e) => changeLead(e.target.value)}
                    disabled={
                      !!busy || !full || board.position.current.length > 0
                    }
                  >
                    <option value="">{translate("自由选择")}</option>
                    {(board.position.hands[board.position.leader] ?? []).map(
                      (c) => (
                        <option key={c} value={c}>
                          {fmt(c)}
                        </option>
                      ),
                    )}
                  </select>
                </label>
              </div>
              <button
                className="line-button"
                onClick={() =>
                  lineResult ? setLineOpen((x) => !x) : generate()
                }
                disabled={!full || !!busy || errors.length > 0}
              >
                <span className="line-icon">
                  <GitBranch size={20} />
                </span>
                <span>
                  <strong>{translate("查看完整最优牌路")}</strong>
                  <small>{translate("沿着每一墩，理解每一次选择")}</small>
                </span>
                <ArrowUpRight size={22} />
              </button>
              {!full && (
                <div className="observed">
                  <label>{translate("录入未知方实际出牌（如 SA、HT）")}<input
                      value={observed}
                      onChange={(e) =>
                        setObserved(e.target.value.toUpperCase())
                      }
                      maxLength={3}
                    />
                  </label>
                  <button
                    onClick={() => {
                      playCard(observed.replace("10", "T") as Card, true);
                      setObserved("");
                    }}
                  >{translate("记录出牌")}</button>
                </div>
              )}
            </div>
            <aside className="results">
              <div className="result-tabs">
                <button
                  className={tab === "moves" ? "active" : ""}
                  onClick={() => setTab("moves")}
                >{translate("逐张分析")}</button>
                <button
                  className={tab === "table" ? "active" : ""}
                  onClick={() => setTab("table")}
                >{translate("定约表")}</button>
                <button
                  className={tab === "experiment" ? "active" : ""}
                  onClick={() => setTab("experiment")}
                >{translate("两家牌")}</button>
                {singleDummyEnabled && (
                  <button
                    className={tab === "lead" ? "active" : ""}
                    onClick={() => setTab("lead")}
                  >{translate("首攻")}</button>
                )}
              </div>
              {busy && importing === null && (
                <div className="computing" role="status">
                  <LoaderCircle size={17} className="spin" />
                  <span>
                    {translate(busy)}
                    {translate(progress > 0 ? ` · ${progress}` : "")}
                  </span>
                  <button
                    onClick={() => {
                      gen.current++;
                      cancelAll();
                      setBusy("");
                    }}
                    title={translate("取消计算")}
                  >
                    <Square size={13} />
                  </button>
                </div>
              )}
              {tab === "moves" && (
                <>
                  <MovesPanel board={board} position={position} evaluation={evaluation}
                    busy={!!busy} full={full} playCard={playCard} />
                  {board.record.length > 0 && (
                    <button
                      className="light-button"
                      onClick={() =>
                        void task(
                          "复核原始出牌记录",
                          "analyse",
                          [board.position, board.record],
                          setReview,
                        )
                      }
                    >{translate("复核导入记录 · ")}{board.record.length}{translate(" 张")}</button>
                  )}
                </>
              )}
              {tab === "table" && (
                <div className="table-results">
                  <h3>{translate("可得墩数")}</h3>
                  <p>{translate("四方坐庄 × 五种定约")}</p>
                  {table ? (
                    <>
                      <table>
                        <thead>
                          <tr>
                            <th />{" "}
                            {STRAINS.map((s) => (
                              <th key={s}>{s === "NT" ? "NT" : SYMBOL[s]}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {SEATS.map((s, i) => (
                            <tr key={s}>
                              <th>{s}</th>
                              {STRAINS.map((t, j) => (
                                <td key={t}>
                                  <button
                                    title={translate(`设置 ${s} 家 ${t} 定约`)}
                                    onClick={() => {
                                      const b = structuredClone(board);
                                      b.position.contract.strain = t;
                                      b.position.contract.declarer = s;
                                      if (table.table[j][i] >= 7)
                                        b.position.contract.level =
                                          table.table[j][i] - 6;
                                      b.position.contract.doubled = 0;
                                      b.position.leader = next(s);
                                      acceptEdit(b);
                                    }}
                                  >
                                    {table.table[j][i]}
                                  </button>
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <div className="par">
                        <small>{translate("PAR · 均衡定约")}</small>
                        <strong>
                          {translate(table.par.score > 0 ? "+" : "")}
                          {table.par.score} <span>NS</span>
                        </strong>
                        <p>{translate(table.par.contracts.join(" / "))}</p>
                      </div>
                    </>
                  ) : (
                    <p role="status">
                      {translate(tableError ||
                        (!canCalculateTable(board)
                          ? "完整初始牌局录入后自动计算定约表"
                          : "正在后台计算定约表…"))}
                    </p>
                  )}
                  <button
                    className="light-button"
                    disabled={!!busy}
                    onClick={async () => {
                      const all = [];
                      for (const b of store.boards) {
                        try {
                          const r = await getTable(b);
                          all.push({ board: b.name, ...r });
                        } catch (e) {
                          all.push({
                            board: b.name,
                            error: (e as Error).message,
                          });
                        }
                      }
                      download(
                        "TrickTrace-analysis.json",
                        JSON.stringify(all, null, 2),
                      );
                    }}
                  >{translate("批量分析并导出")}</button>
                </div>
              )}
              {tab === "experiment" && (
                <div className="experiment">
                  <span className="experiment-label">EXPERIMENTAL</span>
                  <h3>{translate("看得见的牌，合理的推测")}</h3>
                  <p>{translate("按已选首攻和当前出牌记录，在后台保留庄家、明手，按约束模拟两家防守牌。临时数据仅用于计算，不新增牌例，牌桌仍显示原来的四家牌。")}</p>
                  <div className="sample-fields">
                    <label>{translate("样本数")}<input
                        type="number"
                        min="16"
                        max="2000"
                        disabled={!!busy}
                        value={sampleCount}
                        onChange={(e) => {setSampleCount(Number(e.target.value));setSample(null);}}
                      />
                    </label>
                    <label>{translate("随机种子")}<input
                        type="number"
                        disabled={!!busy}
                        value={sampleSeed}
                        onChange={(e) => {setSampleSeed(Number(e.target.value));setSample(null);setLeadSample(null);}}
                      />
                    </label>
                  </div>
                  <label>{translate("分析目标")}<select
                      disabled={!!busy}
                      value={objective}
                      onChange={(e) =>
                        {setObjective(e.target.value as typeof objective);setSample(null);}
                      }
                    >
                      <option value="contract">{translate("做成／击败定约优先")}</option>
                      <option value="tricks">{translate("期望墩数优先")}</option>
                    </select>
                  </label>
                  <details>
                    <summary>{translate("叫牌与牌型约束")}</summary>
                    <fieldset disabled={!!busy} className="lead-config">
                      <Suspense fallback={<LoaderCircle className="spin"/>}><LeadConstraints
                        key={`${board.id}-sample`}
                        declarer={position.contract.declarer}
                        dealer={board.dealer}
                        auction={board.auction}
                        draft={auctionDraft}
                        onDraftChange={updateAuctionDraft}
                        vulnerability={board.vulnerability}
                        editableSeats={[...SEATS]}
                        auctionLabel={translate("两家牌分析叫牌")}
                        onValidityChange={setSampleInputValid}
                        onChange={cs=>{setSampleConstraints(cs);setSample(null);}}
                      /></Suspense>
                    </fieldset>
                  </details>
                  <button
                    className="primary"
                    disabled={!!sampleReadiness || !!busy || !sampleInputValid || errors.length>0}
                    onClick={() => {
                      try {
                        validateConstraints(sampleConstraints);
                        void task(
                          "正在生成两家牌完整路线",
                          "twoHandLine",
                          [position, sampleCount, sampleSeed, sampleConstraints, objective],
                          setSample,
                        );
                      } catch (e) {
                        setError((e as Error).message);
                      }
                    }}
                  >{translate("生成两家牌完整路线")}</button>
                  {sampleReadiness && (
                    <p className="hint">
                      {translate(sampleReadiness)}
                    </p>
                  )}
                  {sample && (
                    <>
                      <p>{translate("完整条件路线 · {0} 个初始分布 · 种子 {1}", [sample.samples, sample.seed])}
                        <br />{translate("从第 {0} 墩到结束 · 本条模拟路线庄家共 {1} 墩", [sample.startTrick, sample.declarerTricks])}</p>
                      <ol className="two-hand-route" start={sample.startTrick}>
                        {sample.tricks.map((trick,i)=><li key={i}>
                          <details open={i===0}>
                            <summary>{translate("第 {0} 墩", [sample.startTrick+i])} · {trick.cards.map(c=>`${translate(LABEL[c.seat])} ${fmt(c.card)}`).join(' → ')} · {translate(LABEL[trick.winner])}{translate("赢墩")}</summary>
                            {trick.cards.map(c=>{
                              const d=sample.decisions.find(x=>x.seat===c.seat&&x.card===c.card);
                              return <p key={c.card}>{translate(LABEL[c.seat])} {fmt(c.card)}：{translate(d?`${d.samples} 个剩余分布下选择 · 做成估计 ${(d.success*100).toFixed(1)}% · 期望 ${d.expected.toFixed(2)} 墩`:side(c.seat)===side(position.contract.declarer)?'已出牌':'模拟防守应对（已出牌除外）')}</p>;
                            })}
                          </details>
                        </li>)}
                      </ol>
                      <p className="hint">{translate("庄家和明手按剩余采样分布选择，防守用一个模拟分布展示应对，不读取原牌例隐藏手牌。此处是完整条件路线，不是对任意防守的保证；DDS 后续全知估计仍有策略融合误差。实际出牌不同后，从新局面重新生成。")}</p>
                    </>
                  )}
                </div>
              )}
              {tab === "lead" && singleDummyEnabled && (
                <div className="experiment lead-analysis">
                  <div className="lead-panel-toolbar">
                    <span className="experiment-label">SINGLE DUMMY</span>
                    <button className="lead-back" title={translate("关闭首攻分析并返回原牌局")} onClick={closeSingleDummy}>
                      <ChevronLeft size={14} aria-hidden="true" />{translate(" 返回原牌局")}</button>
                  </div>
                  <h3>{translate("只看首攻手，比较每一张牌")}</h3>
                  <p>{translate("仅用原始发牌中{0}家 13 张手牌，其余三家按约束模拟。临时数据只用于计算，不新增牌例，也不改变牌桌或播放进度。", [translate(LABEL[board.position.leader])])}</p>
                  <div className="simulation-count">
                    <div>
                      <strong>{translate("模拟次数")}</strong>
                      <small>{translate("次数越多越稳定，耗时也更长")}</small>
                    </div>
                    <div className="count-options">
                      {[250, 1000, 2500, 5000].map((count) => (
                        <button
                          key={count}
                          disabled={!!busy}
                          aria-pressed={leadCount === count}
                          onClick={() => {setLeadCount(count);setLeadSample(null);}}
                        >
                          {count}
                        </button>
                      ))}
                      <label>
                        <span>{translate("自定义")}</span>
                        <input
                          aria-label={translate("自定义模拟次数")}
                          disabled={!!busy}
                          type="number"
                          min="16"
                          max="5000"
                          value={leadCount}
                          onChange={(e) =>
                            {setLeadCount(Number(e.target.value));setLeadSample(null);}
                          }
                        />
                      </label>
                    </div>
                  </div>
                  <fieldset disabled={!!busy} className="lead-config"><Suspense fallback={<LoaderCircle className="spin"/>}><LeadConstraints key={board.id} leader={board.position.leader} declarer={board.position.contract.declarer} dealer={board.dealer} auction={board.auction} draft={auctionDraft} onDraftChange={updateAuctionDraft} vulnerability={board.vulnerability} editableSeats={[...SEATS]} onValidityChange={setLeadInputValid} onChange={cs=>{setLeadConstraints(cs);setLeadSample(null);}} /></Suspense></fieldset>
                  <label>{translate("求解模式")}<select aria-label={translate("首攻求解模式")} disabled={!!busy} value={leadMode} onChange={e=>{setLeadMode(e.target.value as 'beat'|'exact');setLeadSample(null);}}>
                      <option value="beat">{translate("快速 · 仅击败率")}</option>
                      <option value="exact">{translate("精确 · 击败率与平均墩数")}</option>
                    </select>
                  </label>
                  <p className="hint">{translate(leadMode==='beat'?'只判断各首攻能否击败定约，不计算平均墩数。':'计算各首攻的精确墩数，耗时较长。')}{translate(" 按设备能力并行计算。")}</p>
                  <div className="lead-readiness">
                    <span>{translate("首攻方")}</span>
                    <b>{translate(LABEL[board.position.leader])}{translate("家")}</b>
                    <span>{translate("用于分析")}</span>
                    <b>{translate("仅首攻手")}</b>
                  </div>
                  {board.position.hands[board.position.leader]?.length !== 13 || board.position.current.length>0 || board.position.history.length>0 || board.position.won[0]+board.position.won[1]>0 ? (
                    <div className="lead-setup">
                      <p>{translate("请录入未出牌的原始牌局，至少补齐首攻方 13 张牌；其他三家无需修改。")}</p>
                      <button
                        className="light-button"
                        onClick={editBoard}
                      >
                        <Settings2 size={14} />{translate(" 编辑当前牌局")}</button>
                    </div>
                  ) : (
                    <>
                      <div className="sample-fields">
                        <label>{translate("随机种子")}<input
                            type="number"
                            disabled={!!busy}
                            value={sampleSeed}
                            onChange={(e) =>
                              {setSampleSeed(Number(e.target.value));setSample(null);setLeadSample(null);}
                            }
                          />
                        </label>
                      </div>
                      <label>{translate("排序目标")}<select
                          disabled={!!busy||leadMode==='beat'}
                          value={leadMode==='beat'?'contract':objective}
                          onChange={(e) =>
                            {setObjective(e.target.value as typeof objective);setSample(null);}
                          }
                        >
                          <option value="contract">{translate("击败定约概率优先")}</option>
                          <option value="tricks">{translate("庄家平均墩数最少")}</option>
                        </select>
                      </label>
                      <button
                        className="primary"
                        disabled={!!busy||!leadInputValid}
                        onClick={() => {
                          try {
                            const cs = leadConstraints;
                            validateConstraints(cs);
                            void task(
                              "正在比较所有首攻",
                              "openingLead",
                              [
                                board.position,
                                leadCount,
                                sampleSeed,
                                cs,
                                objective,
                                leadMode,
                              ],
                              setLeadSample,
                            );
                          } catch (e) {
                            setError((e as Error).message);
                          }
                        }}
                      >{translate("开始首攻分析")}</button>
                    </>
                  )}
                  {leadSample && (
                    <div className="lead-ranking">
                      <div className="lead-ranking-head">
                        <span>{leadSample.samples}{translate(" 个有效分布 / 目标 ")}{leadCount}{translate(" · 尝试 ")}{leadSample.attempts}{translate(" 次")}{translate(leadSample.samples<leadCount?' · 未达到目标，约束接受率较低':'')}</span>
                        <small>{translate("种子 ")}{leadSample.seed} · {leadSample.workers}{translate(" 个线程 · 采样 ")}{(leadSample.samplingMs/1000).toFixed(1)}{translate(" 秒 / 求解 ")}{(leadSample.solveMs/1000).toFixed(1)}{translate(" 秒")}</small>
                      </div>
                      {rankLeads(leadSample.moves, leadSample.mode, objective).map((move, index) => (
                        <div
                          className={
                            index === 0
                              ? "sample-move best-lead"
                              : "sample-move"
                          }
                          key={move.card}
                        >
                          <b
                            className={
                              ["H", "D"].includes(suit(move.card)) ? "red" : ""
                            }
                          >
                            {fmt(move.card)}
                          </b>
                          <span>
                            {translate((move.success * 100).toFixed(1))}%
                            <small>{translate("击败定约 · 95% 区间")}{" "}
                              {translate((move.interval[0] * 100).toFixed(0))}–
                              {translate((move.interval[1] * 100).toFixed(0))}%
                            </small>
                          </span>
                          <span>
                            {translate(move.expected===null?'—':move.expected.toFixed(2))}
                            <small>{translate(move.expected===null?'快速模式不计算墩数':'庄家平均墩数')}</small>
                          </span>
                          {index === 0 && <em>{translate("首选")}</em>}
                        </div>
                      ))}
                      <p className="hint">{translate("区间只表示有限采样的不确定性；DDS 在首攻后按四明手最优打法求解。")}</p>
                    </div>
                  )}
                </div>
              )}
            </aside>
          </div>
          {review && (
            <section className="line-panel">
              <h2>{translate("原始记录复核")}</h2>
              <div className="record-list">
                {review.map((m, i) => (
                  <span key={i} className={m.loss ? "mistake" : ""}>
                    {i + 1}. {translate(m.seat)} {fmt(m.card)} → {m.tricks}{translate(" 墩")}{translate(m.loss ? `（损失 ${m.loss}）` : "")}
                  </span>
                ))}
              </div>
              <button
                onClick={() => {
                  let p = structuredClone(board.position);
                  const positions = [p];
                  for (const card of board.record) {
                    p = play(p, card);
                    positions.push(p);
                  }
                  updateSession((s) => {
                    const id = crypto.randomUUID();
                    s.branches.push({
                      id,
                      name: "导入记录",
                      positions,
                      cursor: 0,
                    });
                    s.active = id;
                    return s;
                  });
                }}
              >{translate("在牌桌上回放此记录")}</button>
            </section>
          )}
          {lineOpen && lineResult && (
            <section className="line-panel" ref={lineAnchor}>
              <div className="line-panel-heading">
                <div className="eyebrow">FOLLOW THE TRACE</div>
                <button
                  onClick={() => setLineOpen(false)}
                  aria-label={translate("收起牌路")}
                >
                  <X size={18} />
                </button>
              </div>
              <h2>{translate("每一墩，都有迹可循。")}</h2>
              <p>{translate("从当前局面出发，双方最佳应对下的一条完整样例。并列最优路线可能不同。")}</p>
              <div className="line-meta">
                <span>{translate("庄家可得 ")}<b>{lineResult.line.initialTricks}</b>{translate(" 墩")}</span>
                <span>{translate("剩余 ")}<b>{lineResult.line.steps.length}</b>{translate(" 张")}</span>
                <button className="primary" onClick={applyLine}>
                  <Play size={15} />{translate(" 放到牌桌逐张回放")}</button>
                <button
                  onClick={() =>
                    download(
                      "TrickTrace-line.json",
                      JSON.stringify(
                        { start: position, ...lineResult },
                        null,
                        2,
                      ),
                    )
                  }
                >
                  <Download size={16} />
                </button>
              </div>
              <div className="line-tricks">
                {lineResult.line.final.history
                  .slice(position.history.length)
                  .map((t, i) => (
                    <div className="line-trick" key={i}>
                      <span className="trick-no">
                        {String(position.history.length + i + 1).padStart(
                          2,
                          "0",
                        )}
                      </span>
                      <div className="line-cards">
                        {t.cards.map((c, cardIndex) => (
                          <span key={c.seat}>
                            <small>
                              {translate(c.seat)} ·{" "}
                              {translate(cardIndex
                                ? "跟牌"
                                : i === 0 && position.history.length === 0
                                  ? "首攻"
                                  : "攻牌")}
                            </small>
                            <b
                              className={
                                ["H", "D"].includes(suit(c.card)) ? "red" : ""
                              }
                            >
                              {fmt(c.card)}
                            </b>
                          </span>
                        ))}
                      </div>
                      <span className="winner">{translate(LABEL[t.winner])}{translate("家赢墩")}</span>
                    </div>
                  ))}
              </div>
              <div className="tactics">
                <h3>{translate("打法与关键节点")}</h3>
                {lineResult.tactics.items.length ? (
                  lineResult.tactics.items.map((t, i) => (
                    <article key={i}>
                      <div>
                        <span className="tactic-index">{translate("第 {0} 墩", [t.trick])}</span>
                        <strong>{translate(t.title)}</strong>
                        <small
                          className={t.status === "verified" ? "verified" : ""}
                        >
                          {translate(t.status === "verified"
                            ? "已验证"
                            : t.status === "conditional"
                              ? "条件结构"
                              : "待验证")}
                        </small>
                      </div>
                      <p>{translate(t.explanation)}</p>
                      <details>
                        <summary>{translate("查看验证依据")}</summary>
                        {t.evidence.map((e, j) => (
                          <p key={j}>{translate(e)}</p>
                        ))}
                      </details>
                    </article>
                  ))
                ) : (
                  <p>{translate("这条样例未识别到有充分证据的特殊战术。每张最优选择已由 DDS 求解；不强行给普通出牌贴上战术名称。")}</p>
                )}
                {!lineResult.tactics.complete && (
                  <p>{translate("战术搜索达到时间预算，尚有分支未验证。")}</p>
                )}
              </div>
            </section>
          )}
          <div className="mobile-export">{exportsMenu}</div>
          <footer>
            <span className="footer-brand">
              <img src={theme === "dark" ? "/brand/tricktrace-mark-dark.png" : "/brand/tricktrace-mark.png"} alt="" />{translate("墩迹 TrickTrace")}</span>
            <span>{translate("循牌而行，见墩之迹。")}</span>
            <a
              href="https://github.com/dds-bridge/dds"
              target="_blank"
              rel="noreferrer"
            >
              Powered by DDS ↗
            </a>
          </footer>
        </section>
      </main>
      {importing !== null && (
        <div className="import-progress" role="status">
          <LoaderCircle className="spin" size={18}/>
          <span>{translate("本地识别中")} · {Math.round(importing)}%</span>
          <progress value={importing} max="100" />
          <button onClick={cancelImport} title={translate("取消计算")} aria-label={translate("取消计算")}><X size={16}/></button>
        </div>
      )}
      {editing && (
        <Suspense fallback={<div className="modal-backdrop"><LoaderCircle className="spin" /></div>}><Editor
          key={editing.id}
          board={editing}
          imageURL={image?.url ?? ""}
          recognition={image?.result ?? null}
          onClose={() => {
            cancelImport();
            setEditing(null);

          }}
          onSave={acceptEdit}
        /></Suspense>
      )}
      {paste && (
        <div className="modal-backdrop">
          <section className="modal compact">
            <button
              className="close"
              onClick={() => setPaste(false)}
              aria-label={translate("关闭")}
            >
              <X />
            </button>
            <h2>{translate("粘贴牌谱")}</h2>
            <p>{translate("PBN、DLM、BBO LIN 或项目 JSON")}</p>
            <textarea
              rows={12}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={'[Deal "N:AKQ.JT9.876.5432 ..."]'}
            />
            <button
              className="primary"
              onClick={() => {
                try {
                  addBoards(importBoards(pasteText));
                } catch (e) {
                  setError((e as Error).message);
                  setPaste(false);
                }
              }}
            >{translate("导入牌局")}</button>
          </section>
        </div>
      )}
      {help && (
        <div className="modal-backdrop">
          <section className="modal compact">
            <button
              className="close"
              onClick={() => setHelp(false)}
              aria-label={translate("关闭")}
            >
              <X />
            </button>
            <div className="eyebrow">QUICK GUIDE</div>
            <h2>{translate("从一张截图，到一条牌路。")}</h2>
            <ol>
              <li>{translate("上传截图或导入文件。识牌后对照原图，确认四家方位、手牌和定约。")}</li>
              <li>{translate("手输按 ♠ ♥ ♦ ♣ 顺序，用点分隔。例：AK73.Q94.KQ98.A3；缺门填 -，未知整手填 ?。")}</li>
              <li>{translate("点击牌桌中的合法牌查看变化；绿色数字表示当前一方的最优选择，数字均为庄家最终墩数。")}</li>
              <li>{translate("点击牌桌下方按钮，展开完整样例；放到牌桌后可逐张回放、回退并探索分支。")}</li>
              <li>{translate("两家牌分析先选择首攻，自动在临时副本中保留庄家和明手、模拟防守牌。牌桌保留四家显示，按实际出牌继续更新分析；残局须提供完整已出牌信息。")}</li>
              <li>{translate("保存项目 JSON 可保留分支和进度；导出 PBN 适合交换完整初始牌局。")}</li>
            </ol>
            <p>{translate("数据保存在当前浏览器。清理浏览器数据前请导出项目。战术名称仅在证据支持时显示，复杂组合可能标记为条件结构。当前识牌为测试版：扇形与叠放手牌仍可能漏牌或误认，方位、定约及当前墩必须核对；复杂挤牌尚未完成完整分类验收。")}</p>
          </section>
        </div>
      )}
    </div>
  );
}
