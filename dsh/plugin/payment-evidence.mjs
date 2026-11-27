import {createHash} from 'node:crypto';
import {ToolError} from '../runtime/v8-tools/harness.mjs';
import {pdfTextRecord,readPdfTextPages} from '../runtime/v8-tools/document-extras.mjs';

const method = 'pdf_payment_evidence';
const version = 3;
const digits = '[0-9０-９]';
const number = String.raw`[+＋−-]?(?:${digits}{1,3}(?:[,，\u00a0\u202f]${digits}{3})+|${digits}+)(?:[.．]${digits}+)?`;
const chineseNumber = '[零〇○一二三四五六七八九十百千万亿壹贰貳叁參肆伍陆陸柒捌玖拾佰仟萬億两兩]';
const units = String.raw`(?:(?:[万萬亿億]\s*)?(?:美元|人民币元|人民币|港元|港币|日元|日圆|英镑|欧元|澳元|加元|元|圆|圓)|(?:CNY|RMB|USD|GBP|EUR|HKD|JPY|AUD|CAD))`;
const currency = String.raw`(?:[￥¥$＄£€]|(?:US|HK|CA|AU)\$|CNY|RMB|USD|GBP|EUR|HKD|JPY|AUD|CAD|人民币|美元|英镑|欧元|港币|日元)`;
const amountBoundary = '(?<![0-9０-９.．+-])(?<![0-9０-９][,，])';
const monetary = new RegExp(String.raw`(?<![A-Za-z0-9０-９.．%％+-])${currency}\s*[：:]?\s*${number}(?:\s*${units})?(?![0-9０-９.．%％])|${amountBoundary}${number}\s*${units}(?![件素\p{Script=Latin}])`, 'giu');
const writtenMoney = new RegExp(String.raw`${chineseNumber}+(?:元|圆|圓)(?:${chineseNumber}角)?(?:${chineseNumber}分)?[整正]?(?![件素])`, 'gu');
const ratio = new RegExp(String.raw`${amountBoundary}${number}\s*[%％]|百分之${chineseNumber}+`, 'gu');
const labelledAmount = new RegExp(String.raw`(?:合同(?:总)?(?:金额|总价|价款)|小写(?:金额)?|(?:支付|付款|含税|未税|不含税|分包|合计|小计|单价|应付|实付|结算|保证金|价税合计)(?:金额)?)[ \t]*(?:[（(][^()（）\r\n]{1,18}[）)][ \t]*)?(?:小写[ \t]*)?[：:=＝][ \t]*(?<value>${number})(?![0-9０-９.．%％/-])`, 'dgu');
const rowAmount = new RegExp(String.raw`${number}[ \t]*[%％][ \t]+(?<value>${number})[ \t]*$`, 'dgmu');
const scheduleHeader = /(?:期数|期次|款项类别|付款阶段|支付阶段)[^。；]{0,125}(?:支付|付款)\s*(?:比例|金额)/u;
const paymentTerms = /付款|支付|预付|尾款|价款|质保金|保证金|合同(?:总?金额|总价)|价税|多少钱|付多少|分几次付/u;
const evidenceTerms = new RegExp(paymentTerms.source + '|开具发票|收到发票|验收合格|验收通过', 'gu');

export const isPaymentRequest = text => /金额|含税|未税|实付|应付/u.test(text) || paymentTerms.test(text);

function pageCandidates(text, page, schedule) {
  const entries = [];
  const add = (kind, start, end) => {
    if (entries.some(entry => start < entry.end && end > entry.start)) return;
    const quoteStart = Math.max(0, start - 78);
    const quoteEnd = Math.min(text.length, end + 88);
    entries.push({evidenceId: `p${page}:${start}`, page, kind, value:text.slice(start,end), start, end,
      quoteStart, quoteEnd, quote:text.slice(quoteStart,quoteEnd)});
  };
  for (const [kind, pattern] of [['amount', monetary], ['written_amount', writtenMoney], ['rate', ratio]]) {
    for (const match of text.matchAll(pattern)) add(kind,match.index,match.index+match[0].length);
  }
  for (const match of text.matchAll(labelledAmount)) add('amount_after_label',...match.indices.groups.value);
  if (schedule) {
    const origin = schedule.index+schedule[0].length;
    for (const match of text.slice(origin).matchAll(rowAmount)) {
      const [start,end] = match.indices.groups.value;
      add('amount_in_payment_table',origin+start,origin+end);
    }
  }
  return entries.sort((a,b) => a.start-b.start);
}

export function indexPaymentPages(pages) {
  const entries = [];
  const coverage = pages.map(({page,text}) => {
    const schedule = scheduleHeader.exec(text);
    const found = pageCandidates(text,page,schedule);
    entries.push(...found);
    return {page, textLayer:!!text.trim(), hasReplacementCharacter:text.includes('\ufffd'),
      hasPaymentTerms:!text.matchAll(evidenceTerms).next().done, hasPaymentSchedule:!!schedule, candidates:found.length};
  });
  return {entries, coverage};
}

function evidenceText(pages, coverage, entries) {
  const rangesByPage = new Map();
  for (const item of entries) {
    if (!rangesByPage.has(item.page)) rangesByPage.set(item.page,[]);
    rangesByPage.get(item.page).push({start:item.quoteStart,end:item.quoteEnd});
  }
  const prioritized = [...coverage].sort((a,b) => Number(b.hasPaymentSchedule)-Number(a.hasPaymentSchedule));
  const sections = prioritized.filter(item => item.candidates || item.hasPaymentTerms).map(({page, hasPaymentSchedule}) => {
    const {text} = pages[page-1];
    const ranges = rangesByPage.get(page) || [];
    for (const term of text.matchAll(evidenceTerms)) {
      ranges.push({start:Math.max(0,term.index-58),end:Math.min(text.length,term.index+term[0].length+85)});
    }
    const merged = [];
    for (const range of ranges.sort((a,b) => a.start-b.start)) {
      const last = merged.at(-1);
      if (last && range.start <= last.end) last.end = Math.max(last.end,range.end);
      else merged.push({...range});
    }
    const quotes = merged.map(({start,end}) => text.slice(start,end));
    return '第'+page+'页'+(hasPaymentSchedule?' · 付款表':'')+'\n'+quotes.join('\n[…]\n');
  });
  const missing = coverage.filter(item => !item.textLayer).map(item => item.page);
  return ['付款金额索引。以下为 PDF 文字层中的连续原文片段，按物理页码引用。',
    '共 '+coverage.length+' 页，其中 '+(coverage.length-missing.length)+' 页有文字层。'+
      (missing.length?'无文字层的页需查看图像：'+missing.join('、'):''),
    ...sections, ...(sections.length?[]:['未定位到金额或比例候选，请按需要回查原件。']),
  ].join('\n\n');
}

export async function paymentEvidence(documents, assetId, signal) {
  signal?.throwIfAborted();
  const source = documents.asset(assetId);
  if (source.kind !== 'pdf' || source.id !== source.sourceId) {
    throw new ToolError('PAYMENT_PDF_REQUIRED','请使用本对话已授权的 PDF 原件 ID');
  }
  const key = createHash('sha256').update(JSON.stringify([version,source.id,source.sha256])).digest('hex');
  const resultId = 'PAYMENT-' + key;
  const cached = documents.results.get(resultId);
  if (cached?.method === method) return cached;

  const pages = await readPdfTextPages(documents,source,signal);
  const record = {resultId, method, version, sourceId:source.id, sourceSha256:source.sha256,
    name:source.name, ...indexPaymentPages(pages)};
  record.answer = evidenceText(pages,record.coverage,record.entries);
  const storedPages = new Set([...documents.results.values()].filter(item =>
    item.method === 'pdf_text' && item.assetId === source.id && typeof item.answer === 'string' &&
    (!item.sourceSha256 || item.sourceSha256 === source.sha256)).map(item => item.page));
  const additions = [record,...pages.filter(({page}) => !storedPages.has(page))
    .map(({page,text}) => pdfTextRecord(source,page,text))];
  for (const item of additions) documents.results.set(item.resultId,item);
  try {
    documents.save();
  } catch (error) {
    for (const item of additions) documents.results.delete(item.resultId);
    throw error;
  }
  return record;
}

export function paymentEvidenceSummary(record) {
  const {coverage, entries} = record;
  const pagesWhere = predicate => coverage.filter(predicate).map(({page}) => page);
  return {
    resultId:record.resultId, assetId:record.sourceId, name:record.name, sourceSha256:record.sourceSha256,
    totalPages:coverage.length, textLayerPages:coverage.filter(p => p.textLayer).length,
    pagesWithoutText:pagesWhere(p => !p.textLayer),
    pagesWithReplacementCharacters:pagesWhere(p => p.hasReplacementCharacter),
    paymentSchedulePages:pagesWhere(p => p.hasPaymentSchedule),
    paymentTermPages:pagesWhere(p => p.hasPaymentTerms),
    candidatePages:pagesWhere(p => p.candidates > 0),
    candidateCount:entries.length, contentVerified:false,
    readback:{tool:'banxing_read_result',result_id:record.resultId},
  };
}

export async function readPaymentEvidence(documents, {asset_id,page,offset=0,limit=24}, signal) {
  const record = await paymentEvidence(documents,asset_id,signal);
  if (page && page > record.coverage.length) {
    throw new ToolError('PAGE_OUT_OF_RANGE','PDF 只有 ' + record.coverage.length + ' 页');
  }
  const summary = paymentEvidenceSummary(record);
  const entries = page ? record.entries.filter(e => e.page === page) : record.entries;
  const rows = entries.slice(offset,offset+limit);
  return {...summary, scope:page ? {page} : {allPages:true}, totalItems:entries.length, offset,
    entries:rows, nextOffset:offset+rows.length < entries.length ? offset+rows.length : null,
    note:'候选只记录金额或比例。付款条件的引文见 readback，查看原页用 extract_pdf_text。两者复用已核对哈希的文字层，缺文字的页面需核对图像。'};
}
