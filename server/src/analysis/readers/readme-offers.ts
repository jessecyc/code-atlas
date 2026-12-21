/** The README's list of things the project offers, with the author's exact words. */
import { COMMAND, isLinkRow, shortened } from './author-text.js';
import { plainInline } from './markdown.js';
import type { Block } from './markdown.js';

export interface Offer {
  title: string;
  note: string | null;
  line: number;
}

const FEATURE_HEADING =
  /\b(?:features?|highlights|capabilities|functionality)\b|\bwhat (?:it|you|this|\w+) (?:can )?(?:does|do|offers?|provides?)\b|\bwhat can (?:you|it|i) do\b|功能|特色|特性|特點|特点|亮點|亮点|(?:可以|能)(?:做|練|练|學|学|用來|用来|幫|帮).{0,6}(?:什麼|什么|甚麼)/iu;
const LATER_HEADING = /\b(?:planned|upcoming|future|todo|to-do|roadmap|not implemented|missing|known)\b|待辦|待办|計畫|计划|規劃|规划|未來|未来/iu;
const OTHER_HEADING =
  /\b(?:install(?:ation|ing)?|set ?up|getting started|quick ?start|get it running|usage|how to|run(?:ning)?|build(?:ing)?|develop(?:ment|ing)?|deploy(?:ment|ing)?|prerequisites?|requirements?|configur(?:e|ation)|contribut(?:e|ing)|licen[sc]e|tests?|testing|docker|faq|troubleshoot\w*|changelog|roadmap|todo|known|limitations?|credits|acknowledg\w*|authors?|support|security|privacy|api|tech(?:nolog(?:y|ies)|nical)?|stack|built with|architecture|structure|layout|design|environment|outline|results?|status|notes?|why|help|updat\w*|remov\w*)\b|安裝|安装|快速開始|快速开始|使用|用法|執行|执行|運行|运行|啟動|启动|部署|開發|开发|貢獻|贡献|授權|许可|需求|環境|环境|設定|设置|配置|架構|架构|結構|结构|技術|技术|常見問題|常见问题|更新|目錄|目录|致謝|致谢|測試|测试|限制|步驟|步骤|隱私|隐私/iu;
/** leads of a "tech stack" or "project structure" list, which is not what the app offers */
const TECH_LEAD = /^(?:front-?end|back-?end|database|db|languages?|frameworks?|styling|styles|ui library|orm|infrastructure|hosting|runtime|build tools?|libraries|tools|windows|mac(?:os)?|linux|前端|後端|后端|資料庫|数据库|語言|语言|框架|樣式|样式|部署)$/iu;
const PATH_LEAD = /[\\/]|\.\w{1,5}$|^(?:npm|yarn|pip|git|docker|\$|--?\w)/;

const BOLD_LEAD = /^\s*(?:[^\p{L}\p{N}*_<[]{1,6}\s*)?(?:\*\*([^*]+)\*\*|__([^_]+)__|<(?:b|strong)>([\s\S]+?)<\/(?:b|strong)>)/u;
const SEPARATOR = /^\s*(?:[:：—–,，、.。]|-(?=\s))\s*/u;

function offerOf(item: Block, allowPlain: boolean): Offer | null {
  // "- [ ] Dark mode" is a plan, "- [x] Dark mode" is there
  if (/^\[ \]/.test(item.raw)) return null;
  const raw = item.raw.replace(/^\[x\]\s*/i, '');
  const bold = BOLD_LEAD.exec(raw);
  if (bold) {
    const title = plainInline(bold[1] ?? bold[2] ?? bold[3]).replace(/[:：.。,，]+$/u, '');
    const note = plainInline(raw.slice(bold[0].length)).replace(SEPARATOR, '');
    return title ? { title, note: note ? shortened(note, 200) : null, line: item.line } : null;
  }
  if (!allowPlain) return null;
  const text = plainInline(raw);
  const split = /^(.{2,60}?)(?:\s[—–-]\s|[:：]\s*)(.+)$/u.exec(text);
  if (split) return { title: split[1], note: shortened(split[2], 200), line: item.line };
  return text ? { title: shortened(text, 120), note: null, line: item.line } : null;
}

function isOfferList(offers: Offer[]): boolean {
  const odd = offers.filter((o) => TECH_LEAD.test(o.title) || PATH_LEAD.test(o.title) || COMMAND.test(o.title));
  return offers.length >= 3 && odd.length * 2 < offers.length;
}

/** "## Features" followed by one small heading per feature */
function offersFromHeadings(section: Block[], level: number): Offer[] {
  return section.flatMap((b, i) => {
    if (b.kind !== 'heading' || b.level !== level + 1) return [];
    const next = section[i + 1];
    const note = next?.kind === 'paragraph' && !isLinkRow(next.raw) ? shortened(plainInline(next.raw), 200) : null;
    return [{ title: plainInline(b.raw), note, line: b.line }];
  });
}

/**
 * The README's feature list: the list under a heading such as "Features"; without one, the first list whose items
 * start with a bold phrase, as long as it stands before the first section about something else (installing, the
 * technology, limits).
 */
export function readmeOffers(blocks: Block[]): Offer[] {
  const sections = sectionsOf(blocks);
  for (const s of sections) {
    if (!FEATURE_HEADING.test(s.title) || LATER_HEADING.test(s.title)) continue;
    for (const list of listsIn(s.blocks)) {
      const offers = list.flatMap((b) => offerOf(b, true) ?? []);
      if (isOfferList(offers)) return offers;
    }
    const offers = offersFromHeadings(s.blocks, s.level);
    if (isOfferList(offers)) return offers;
  }
  for (const s of sections) {
    if (OTHER_HEADING.test(s.title) || LATER_HEADING.test(s.title)) return [];
    for (const list of listsIn(s.blocks)) {
      const offers = list.flatMap((b) => offerOf(b, false) ?? []);
      if (isOfferList(offers) && offers.length * 2 > list.length) return offers;
    }
  }
  return [];
}

interface Section {
  title: string;
  level: number;
  blocks: Block[];
}

/** One section per heading of level 1 or 2 (with everything below it), and the text before the first heading. */
function sectionsOf(blocks: Block[]): Section[] {
  const out: Section[] = [{ title: '', level: 1, blocks: [] }];
  for (const b of blocks) {
    if (b.kind === 'heading' && b.level <= 2) out.push({ title: b.level === 1 ? '' : plainInline(b.raw), level: b.level, blocks: [] });
    else out[out.length - 1].blocks.push(b);
  }
  return out;
}

/** The unordered lists of a section, outermost items only. "1. 2. 3." lists are steps. */
function listsIn(blocks: Block[]): Block[][] {
  const byList = new Map<number, Block[]>();
  for (const b of blocks) {
    if (b.kind !== 'item' || b.ordered || b.level > 0) continue;
    byList.set(b.list, [...(byList.get(b.list) ?? []), b]);
  }
  return [...byList.values()];
}
