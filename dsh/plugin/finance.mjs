import {commonTools} from './general.mjs';
import {tableStatistics} from '../runtime/v8-tools/table-statistics.mjs';
import {digest} from '../runtime/v8-tools/resource-space.mjs';
export const name = 'banxing-finance';
const pdfGuidance = 'PDF 付款核对优先读宿主 paymentEvidence 的 readback，付款表置前，后续还保留无金额的付款条件。也可用 read_payment_evidence 查候选、extract_pdf_text 回看原页。三者和 calculate_money 复用同一次逐页原文。回答合同总价、每期金额/比例、计划时间和付款前提时按物理页引用，明确的保证金或尾款一并列出。比例基数与金额不一致时保留两种原文，标为待核。用户只问原件写了什么时，引用明确金额即可。额外核算缺单位、币种或基数时，先交已核对的原文和待确认事项。覆盖仅指文字层。按用户要求直接交付。';
export function apply(_ctx, {assistants}) {
  assistants.register({
    id:'finance', name:'财务助理',
    tools:[...commonTools, 'read_workbook', 'merge_tables', 'revise_table', 'export_table', 'table_statistics', 'calculate_money',
      'group_table_amounts', 'read_payment_evidence'],
    guidance:pdfGuidance+'\n先读实际工作簿及表头。read_workbook 已将完整表存到 tableId，返回的文本只是预览；程序合并、统计和导出直接使用表ID，不需逐行抄写或另写脚本。合并去重用 merge_tables，根据真实表头选匹配键；需要找金额差异时，用业务编号等身份字段匹配，不能把金额、日期、描述等需要核对的值一起作为匹配键，否则差异会被误当成不同业务而漏报。只有用户明确指定或来源证明某字段属于联合业务编号时才加入；身份不明就保留记录并说明待核，不能猜唯一键。非空冲突会保留原值，export_table 自动标色并生成待核事项。需要查看未显示的具体行时用 read_result 翻页，resultId不能当作artifactId。按部门、项目等分组汇总时用 group_table_amounts，明确分组列和金额列，表中有币种时按币种分开。区分含税、未税和退款。合计用 table_statistics，不凭预览心算。Word统计报告先对当前成果的tableId调用table_statistics，再把返回receiptId放入export_document.statistics_ids，可同时传content或draft_ref；多张表时必须指定统计对象，不重复无参数导出。缺少来源说明不能直接判断无需处理；保留冲突记录后的合计不等于已确认的实际支出。工作簿用表ID导出并回读。',
  });
}

export async function groupTableAmounts(documents, {table_id, group_column, amount_column, currency_column}) {
  const table = documents.workbookTools?.tables.get(table_id);
  if (!table) throw Error('请使用本对话已读取的表 ID');
  const index = name => {
    const matches = table.headers.flatMap((header, i) => header === name ? [i] : []);
    if (matches.length !== 1) throw Error('列名必须精确匹配且唯一：' + name);
    return matches[0];
  };
  const group = index(group_column), amount = index(amount_column);
  const detected = table.headers.filter(header => /币种|currency/iu.test(header));
  if (!currency_column && detected.length > 1) throw Error('请指定使用哪一列币种');
  const currencyName = currency_column || detected[0];
  const currency = currencyName ? index(currencyName) : null;
  if (group === amount || currency === amount) throw Error('分组、金额和币种列不能混用');
  const source = await documents.statistics.create({table_id});
  const groups = new Map();
  let omitted = 0;
  for (const row of table.rows) {
    const key = JSON.stringify([row[group] ?? null, currency === null ? null : row[currency] ?? null]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push([row[amount]]);
    if (typeof row[amount] !== 'number' || !Number.isFinite(row[amount])) omitted++;
  }
  const totals = [...groups].map(([key, rows]) => {
    const [groupValue, currencyValue] = JSON.parse(key);
    const column = tableStatistics({headers:[amount_column],rows}).columns[0];
    return {group:groupValue,currency:currencyValue,rowCount:rows.length,numericCount:column.numericCount,sumExact:column.sumExact};
  });
  const result = {sourceReceiptId:source.receiptId,tableVersionSha256:source.tableVersionSha256,groupColumn:group_column,
    amountColumn:amount_column,currencyColumn:currencyName ?? null,omittedNonNumeric:omitted,groups:totals};
  const resultId = 'GROUP-' + digest(result);
  const answer = ['分组金额统计', '来源版本 SHA256：' + source.tableVersionSha256,
    ...totals.map(item => JSON.stringify(item)), '未计入的非数值金额：' + omitted].join('\n');
  documents.results.set(resultId,{resultId,method:'grouped_table_amounts',answer,
    sourceIds:source.source.sources.map(item => item.assetId)});
  documents.save();
  return {...result,resultId};
}
