import {commonTools} from './general.mjs';
import {parseDocument, makeEvidence} from '../../v8/contract-review/harness.mjs';
import {bindEvidence, evidenceIndex} from '../../v8/contract-review/evidence.mjs';
import {CHECKS, CROSS_CHECKS, rulesCheck} from '../../v8/contract-review/rules.mjs';
export const name = 'banxing-review';
export function apply(_ctx, {assistants}) {
  assistants.register({
    id:'review', name:'审核助理',
    tools:[...commonTools, 'read_source_records', 'export_source_records', 'contract_check', 'read_contract_comments'],
    guidance:'合同风险审查先读取正文、批注及涉及附件。DOCX原批注可用 read_contract_comments 查找锚点。大陆设备采购可用专项规则工具获取候选风险，再逐项核对正反证据。区分程序提示、确认事实、待确认事项。时间仅按已知起止事实计算，签订日、付款日、交付日分别处理。付款金额、付款先后、质保是否届满均需原文支持。描述批注应按工具回执，零条不推断批注文件存在或为空。法条未核验时不得作确定法律判断。只提取到期信息时保留原词、日期精度与未明确的对应关系。',
  });
}

async function parseContract(documents, assetId, signal) {
  const asset = documents.asset(assetId);
  if (!['pdf','word'].includes(asset.kind)) throw Error('专项规则工具支持有文字层的PDF和DOCX');
  const parsed = await parseDocument(documents.python, asset.path, {signal});
  if (parsed.sha256 !== asset.sha256) throw Error('合同来源版本不一致');
  return {asset,parsed};
}

export async function readContractComments(documents, {asset_id, offset=0, limit=20}, signal) {
  const {asset,parsed} = await parseContract(documents,asset_id,signal);
  const comments = parsed.comments.slice(offset,offset+limit);
  return {assetId:asset.id, sourceSha256:asset.sha256, parseStatus:parsed.parse_status, warnings:parsed.warnings,
    commentAudit:parsed.comment_audit, totalComments:parsed.comments.length, offset, comments,
    nextOffset:offset+comments.length < parsed.comments.length ? offset+comments.length : null};
}

export async function contractCheck(documents, args, signal) {
  const {asset,parsed} = await parseContract(documents,args.asset_id,signal);
  parsed.role = 'contract';
  const evidence = makeEvidence([parsed]);
  const rules = rulesCheck(evidence, {perspective:args.perspective});
  const index = evidenceIndex(evidence);
  const findings = rules.findings.map(item => ({
    ...item, evidence:bindEvidence(index,item.evidence_refs),
    counter_evidence:bindEvidence(index,item.counter_evidence_refs || []),
  }));
  return {
    assetId:asset.id, sha256:asset.sha256, type:'大陆设备采购', perspective:args.perspective,
    parser:{status:parsed.parse_status, warnings:parsed.warnings, units:parsed.units.length, comments:parsed.comments.length},
    ruleVersion:rules.version, checks:CHECKS.map(c => c.id), crossChecks:CROSS_CHECKS,
    facts:rules.facts.map(f => ({...f,evidence:bindEvidence(index,f.evidence_refs)})),
    findings, attachmentChecks:rules.attachmentChecks, legalRetrieval:rules.legal_retrieval,
    note:'只检查了选定的这一份合同。未逐条执行语义审核，引用附件和反例仍需核对。',
  };
}
