import fs from 'node:fs';import path from 'node:path';import {moneyTool,moneyReport} from './money-calculator.mjs';
// Source text is resolved by the host from authorized, hash-checked assets, never
// accepted as a model-supplied substitute for the document.
export class MoneyTools{
 constructor(docs,texts){this.docs=docs;this.texts=texts;this.receipts=[];}
 async calculate({asset_ids,...plan},ctx={}) {
  let text='';
  const sources=[];
  for (const id of new Set(asset_ids)) {
   ctx.signal?.throwIfAborted();
   const a=this.docs.asset(id);
   let value;
   const source={assetId:id,sha256:a.sha256};
   if (['text','word'].includes(a.kind)) {
    value=(await this.texts.readableSource(id,ctx.signal)).text;
   } else if (a.kind==='pdf') {
    const records=[...this.docs.results.values()].filter(r=>r.sourceId===id && r.method==='pdf_text' &&
      typeof r.answer==='string' && (!r.sourceSha256 || r.sourceSha256===a.sha256));
    const byPage=new Map(records.map(r=>[r.page,r.answer]));
    const pages=[...byPage.keys()].sort((first,second)=>first-second);
    if (!pages.length) throw Error('PDF_TEXT_NOT_READ: extract_pdf_text before calculation');
    value=pages.map(page=>byPage.get(page)).join('\n');
    sources.push({...source,pages,scope:'only returned text-layer pages, not full-PDF verification'});
   } else {
    throw Error('MONEY_READER_UNSUPPORTED: use table_statistics for typed workbooks, OCR must be verified separately');
   }
   text+=value+'\n';
   sources.push(source);
  }
  const receipt=await moneyTool(text).execute(plan);
  receipt.sources=sources;
  receipt.resultId=receipt.receiptId;
  this.docs.results.set(receipt.resultId,{resultId:receipt.resultId,method:'money_calculation',
    answer:moneyReport(receipt),moneyReceipt:receipt,sources,plannerReadable:true});
  this.docs.save();
  this.receipts.push(receipt);
  fs.writeFileSync(path.join(this.docs.directory,'money-receipts.json'),JSON.stringify(this.receipts,null,2));
  return receipt;
 }
 tools() {
  const template=moneyTool('');
  return [{...template,inputSchema:{...template.inputSchema,
   properties:{...template.inputSchema.properties,asset_ids:{type:'array',items:{type:'string'},minItems:1,maxItems:20}},
   required:[...template.inputSchema.required,'asset_ids']},execute:(args,ctx)=>this.calculate(args,ctx)}];
 }
}
