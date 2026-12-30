import { SEATS, SUITS, type Card, type Constraint, type Seat, type Suit } from '../core/types';
import { rank, suit } from '../core/cards';

export const hcp = (hand: Card[]) => hand.reduce((n, c) => n + Math.max(0, rank(c) - 10), 0);
export function range(text: string, max: number): [number, number] {
  const t = text.trim();
  if (!t) return [0, max];
  const m = /^(\d+)(?:\s*-\s*(\d+)|(\+))?$/.exec(t);
  const upper = /^-(\d+)$/.exec(t);
  const r: [number, number] = upper ? [0, +upper[1]] : m ? [+m[1], m[3] ? max : +(m[2] ?? m[1])] : [NaN, NaN];
  if (!r.every(Number.isInteger) || r[0] < 0 || r[0] > r[1] || r[1] > max) throw Error(`范围“${text}”无效，请输入 0–${max} 内的数值、12-17 或 5+`);
  return r;
}
type Interval = [number, number];
export type SuitLengths = Record<Suit, Interval>;
type Test = (hand: Card[]) => boolean;
interface Domain {
  played: Card[];
  available: Card[]; // Own played cards and all still possible cards, without duplicates.
  lengths: SuitLengths;
  points: Interval;
}
interface Condition {
  test: Test;
  // A box containing every satisfying shape. null proves impossibility.
  infer: (domain: Domain) => SuitLengths | null;
}

const inside = (n: number, r: Interval) => n >= r[0] && n <= r[1];
const overlaps = (a: Interval, b: Interval) => a[0] <= b[1] && a[1] >= b[0];
function lengthCondition(test: Test, limits: Partial<SuitLengths>): Condition {
  return { test, infer: ({ lengths }) => {
    const result = { ...lengths };
    for (const s of SUITS) {
      const r = limits[s];
      if (!r) continue;
      const [lo, hi] = lengths[s];
      if (!overlaps(r, lengths[s])) return null;
      result[s] = [Math.max(lo, r[0]), Math.min(hi, r[1])];
    }
    if (SUITS.reduce((n, s) => n + result[s][0], 0) > 13 ||
        SUITS.reduce((n, s) => n + result[s][1], 0) < 13) return null;
    return result;
  }};
}

// All scored clauses have nonnegative contributions. The played cards give
// a lower bound, and the full possible pool is a conservative upper bound.
function scoreCondition(score: (hand: Card[]) => number, bounds: Interval): Condition {
  return {
    test: hand => inside(score(hand), bounds),
    infer: d => score(d.played) <= bounds[1] && score(d.available) >= bounds[0] &&
      (score !== hcp || overlaps(bounds, d.points)) ? d.lengths : null,
  };
}

function shapeCondition(shapes: string[]): Condition {
  const patterns = shapes.map(s => [...s].sort().join(''));
  const values = shapes.join('').split('').map(Number);
  const range: Interval = [Math.min(...values), Math.max(...values)];
  return lengthCondition(
    hand => patterns.includes(SUITS.map(s => hand.filter(c => suit(c) === s).length).sort().join('')),
    { S: range, H: range, D: range, C: range },
  );
}

function atom(input: string): Condition {
  const t = input.toLowerCase();
  if (!t) return lengthCondition(() => true, {});
  const control = /^controls\s+(.+)$/.exec(t);
  if (control) return scoreCondition(
    hand => hand.reduce((n, c) => n + (rank(c) === 14 ? 2 : rank(c) === 13 ? 1 : 0), 0),
    range(control[1], 12),
  );
  const count = /^(?:keys\s+([shdc])|aces|cards\s+((?:[shdc][akqjt2-9]\s+)*[shdc][akqjt2-9]))\s+(\d+(?:-\d+|\+)?)$/.exec(t);
  if (count) {
    const cards = (count[2] ? count[2].toUpperCase().split(/\s+/) : ['SA','HA','DA','CA']) as Card[];
    if (count[1]) cards.push((count[1].toUpperCase() + 'K') as Card);
    if (new Set(cards).size !== cards.length) throw Error('计数牌张不能重复');
    return scoreCondition(hand => cards.filter(c => hand.includes(c)).length, range(count[3], cards.length));
  }
  if (t === 'balanced' || t === '均型') return shapeCondition(['4333','4432','5332']);
  let m = /^hcp\s+(.+)$/.exec(t);
  if (m) return scoreCondition(hcp, range(m[1], 37));
  m = /^shape\s+([\d\s]+)$/.exec(t);
  if (m) {
    const shapes = m[1].trim().split(/\s+/);
    if (shapes.some(s => !/^\d{4}$/.test(s) || [...s].reduce((a,b) => a + +b, 0) !== 13))
      throw Error('shape 需为合计 13 张的四位牌型，如 4432 5332');
    return shapeCondition(shapes);
  }
  m = /^(\d+)[=-](\d+)[=-](\d+)[=-](\d+)$/.exec(t);
  if (m) {
    const values = m.slice(1).map(Number);
    if (values.reduce((a,b) => a+b, 0) !== 13) throw Error('精确牌型须合计 13 张');
    const lengths = {} as SuitLengths;
    SUITS.forEach((s,i) => { lengths[s] = [values[i], values[i]]; });
    return lengthCondition(hand => SUITS.every((s,i) =>
      hand.filter(c => suit(c) === s).length === values[i]), lengths);
  }
  m = /^(no\s+)?(s|h|d|c|spades|hearts|diamonds|clubs)\s+(?:(hcp)\s+)?(.+)$/.exec(t);
  if (m) {
    const s = m[2][0].toUpperCase() as Suit, negative = !!m[1], value = m[4].toUpperCase();
    if (/^[AKQJT23456789]+$/.test(value) && /[AKQJT]/.test(value)) {
      if (m[3]) throw Error('花色点力需为数字范围');
      const cards = [...new Set(value)].map(r => (s + r) as Card);
      const test = (hand: Card[]) => cards.every(c => hand.includes(c) !== negative);
      return { test, infer: d => test(negative ? d.played : d.available) ? d.lengths : null };
    }
    if (negative) throw Error('no 后使用花色及牌点，如 no clubs Q');
    if (m[3]) return scoreCondition(hand => hcp(hand.filter(c => suit(c) === s)), range(value, 10));
    const r = range(value, 13);
    return lengthCondition(hand => inside(hand.filter(c => suit(c) === s).length, r), { [s]: r });
  }
  throw Error(`无法识别条件“${t}”`);
}

function parseExpression(text: string): Condition {
  // Preserve the existing grammar: split top-level conjunctions before OR.
  // The final predicate and the necessary bounds always use the same tree.
  const input = text.trim();
  if (input.length > 10000) throw Error('条件表达式过长');
  const split = (separator: RegExp) => {
    let depth = 0, start = 0;
    const parts: string[] = [];
    for (let i = 0; i < input.length; i++) {
      if (input[i] === '(' && ++depth > 20) throw Error('条件嵌套过深');
      if (input[i] === ')' && --depth < 0) throw Error('条件括号不匹配');
      if (depth) continue;
      const match = separator.exec(input.slice(i));
      if (match) {
        parts.push(input.slice(start, i));
        i += match[0].length - 1;
        start = i + 1;
      }
    }
    if (depth) throw Error('条件括号不匹配');
    parts.push(input.slice(start));
    return parts;
  };
  const conjunction = split(/^(?:[,，;；\n]+|\s+AND\s+)/i);
  if (conjunction.length > 1) {
    const clauses = conjunction.filter(s => s.trim()).map(parseExpression);
    return {
      test: hand => clauses.every(c => c.test(hand)),
      infer: d => {
        let lengths = d.lengths;
        for (const clause of clauses) {
          const next = clause.infer({ ...d, lengths });
          if (!next) return null;
          lengths = next;
        }
        return lengths;
      },
    };
  }
  const alternatives = split(/^\s+OR\s+/i);
  if (alternatives.length > 1) {
    if (alternatives.some(s => !s.trim())) throw Error('OR 两侧需要条件');
    const clauses = alternatives.map(parseExpression);
    return {
      test: hand => clauses.some(c => c.test(hand)),
      infer: d => {
        // Enclose the union. Never draw each branch separately: a hand can
        // satisfy several alternatives, and their population sizes can differ.
        let union: SuitLengths | null = null;
        for (const clause of clauses) {
          const lengths = clause.infer(d);
          if (!lengths) continue;
          if (!union) { union = { ...lengths }; continue; }
          for (const s of SUITS) union[s] = [
            Math.min(union[s][0], lengths[s][0]), Math.max(union[s][1], lengths[s][1]),
          ];
        }
        return union;
      },
    };
  }
  if (input.startsWith('(') && input.endsWith(')')) return parseExpression(input.slice(1,-1));
  return atom(input);
}

export function compileExpression(text: string): Test {
  return parseExpression(text).test;
}

export function expressionLengths(text: string, domain: Domain): SuitLengths | null {
  return parseExpression(text).infer(domain);
}
export function validateConstraints(cs: Constraint[]) {
  if(!Array.isArray(cs))throw Error('约束必须为数组');
  for(const c of cs){
    if(!c||!SEATS.includes(c.seat))throw Error('约束方位必须为 N/E/S/W');
    const lo=c.minHcp??0,hi=c.maxHcp??37;
    if(!Number.isInteger(lo)||!Number.isInteger(hi)||lo<0||hi>37||lo>hi)throw Error(`${c.seat} 大牌点范围无效`);
    let min=0,max=0;
    for(const s of SUITS){const r=c.lengths?.[s]??[0,13];if(!Array.isArray(r)||r.length!==2||!r.every(Number.isInteger)||r[0]<0||r[1]>13||r[0]>r[1])throw Error(`${c.seat} ${s} 长度范围无效`);min+=r[0];max+=r[1];}
    if(min>13||max<13)throw Error(`${c.seat} 四门长度范围无法组成 13 张牌`);
    if(c.partnershipHcp){const [a,b]=c.partnershipHcp;if(!Number.isInteger(a)||!Number.isInteger(b)||a<0||b>40||a>b)throw Error('联手点力范围无效');}
    compileExpression(c.expression??'');
  }
}

// Limited natural opening inference: never infer conventions or later calls silently.
export function normalizeAuction(auction:string):string[]{
 return auction.toUpperCase().replace(/再加倍/g,'XX').replace(/加倍/g,'X').replace(/不叫|派司|PASS/g,'P').replace(/♠/g,'S').replace(/♥/g,'H').replace(/♦/g,'D').replace(/♣/g,'C').replace(/([1-7])N\b/g,'$1NT').split(/[\s,，;；]+/).filter(Boolean);
}
export function auctionCalls(auction: string, dealer: Seat):string[] {
  const calls=normalizeAuction(auction);
  if(!calls.length)throw Error('请先输入叫牌');
  if(calls.some(c=>! /^(P|X|XX|[1-7](S|H|D|C|NT))$/.test(c)))throw Error('叫牌使用 P、X、XX、1C … 7NT，以空格分隔');
  let highest=-1,bidder=-1,doubled=0,passes=0,ended=false;
  calls.forEach((call,i)=>{
    const who=(SEATS.indexOf(dealer)+i)%4;
    if(ended)throw Error('叫牌已结束，后面不能再有叫品');
    if(call==='P'){passes++;if(passes===(highest<0?4:3))ended=true;return;}
    passes=0;
    if(call==='X'||call==='XX'){
      if(highest<0||(call==='X'?(doubled!==0||who%2===bidder%2):(doubled!==1||who%2!==bidder%2)))throw Error('加倍或再加倍不合法');
      doubled=call==='X'?1:2;return;
    }
    const level=(Number(call[0])-1)*5+['C','D','H','S','NT'].indexOf(call.slice(1));
    if(level<=highest)throw Error('定约叫品必须高于此前叫品');highest=level;bidder=who;doubled=0;
  });
  return calls;
}
export function inferOpening(auction: string, dealer: Seat): {constraints: Constraint[]; notes: string[]} {
  const calls=auctionCalls(auction,dealer);
  const index=calls.findIndex(c=>c!=='P');if(index<0)return{constraints:[],notes:['全为不叫，未推断点力。']};
  const call=calls[index],seat=SEATS[(SEATS.indexOf(dealer)+index)%4];
  const c:Constraint={seat};
  if(call==='1NT')Object.assign(c,{minHcp:15,maxHcp:17,expression:'balanced'});
  else if(call==='2NT')Object.assign(c,{minHcp:20,maxHcp:21,expression:'balanced'});
  else if(/^1[SH]$/.test(call))Object.assign(c,{minHcp:12,maxHcp:21,lengths:{[call[1]]:[5,13]}});
  else if(/^1[CD]$/.test(call))Object.assign(c,{minHcp:12,maxHcp:21,lengths:{[call[1]]:[3,13]}});
  else throw Error(`当前模板不解释 ${call}，请手动设置，避免误判约定叫`);
  return{constraints:[c],notes:[`${seat} ${call}：按自然制、五张高花、强无将模板推断。`, '仅解释首次开叫；不叫、应叫、再叫、争叫及约定叫均未自动推断，请逐家补充。']};
}
