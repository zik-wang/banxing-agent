import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {apply} from '../plugin/index.mjs';
import {modelRoute} from '../plugin/model-route.mjs';
import {createToolRuntime} from '../runtime/v8-tools/dsh-tool-factory.mjs';

const python = process.env.BANXING_DSH_TEST_PYTHON || 'python';
const config = {
  model:'local-test-model', baseURL:'http://127.0.0.1:8000/v1', python,
};
const sha = data => createHash('sha256').update(data).digest('hex');

function temporary(t) {
  const parent = fs.realpathSync(os.tmpdir());
  const directory = fs.mkdtempSync(path.join(parent,'banxing-dsh-'));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(directory)),parent);
    fs.rmSync(directory,{recursive:true,force:true});
  });
  return directory;
}

async function host(t, local) {
  const hooks = new Map(), tools = new Map(), contexts = new Map(), effects = [];
  const ctx = {
    plugin:(p,c)=>p.apply(ctx,c),
    on:(name,hook)=>hooks.set(name,hook),
    tools:{register:tool=>tools.set(tool.name,tool)},
    systemPrompt:{section(){},context:entry=>contexts.set(entry.name,entry.text)},
    effect:fn=>effects.push(fn()),
    fs:{resolve:async target=>target,stat:async target=>({type:'file',size:fs.statSync(target).size}),
      readBytes:async target=>fs.readFileSync(target)},
    attachments:{async *readFileStream(ref){yield fs.readFileSync(ref.path);}},
  };
  await apply(ctx,{...config,...local});
  t.after(()=>effects.forEach(cleanup=>cleanup()));
  return {
    async send(id,text,turn=1,file) {
      const agent={session:{id}}, signal=new AbortController().signal;
      const message={source:{kind:'user'},content:[{type:'text',text}]};
      if(file)message.content.push({type:'file',attachment:{name:path.basename(file),path:file}});
      const event={agent,signal,turn,messages:[message]};
      await hooks.get('agent/pre-step')(event,async()=>({kind:'enter',messages:event.messages}));
      const state=JSON.parse(contexts.get('banxing:route')({agent}).slice('宿主路由与状态：'.length));
      return {event,state,run:(name,args)=>tools.get('banxing_'+name).execute(args,event),
        request:()=>hooks.get('agent/request')(event,async()=>({}))};
    },
  };
}

function createInputs(dir) {
  const pdf=path.join(dir,'原件 光学.pdf'),xlsx=path.join(dir,'示例明细.xlsx');
  const script=`
import sys
from reportlab.pdfgen.canvas import Canvas
from openpyxl import Workbook
pdf = Canvas(sys.argv[1])
for page in range(1,71):
    pdf.drawString(50,720,f"Material item: page {page}")
    pdf.showPage()
pdf.save()
book = Workbook()
sheet = book.active
sheet.title = "明细"
sheet.append(["项目","金额","说明"])
sheet.append(["A",12.75,"=1+1"])
sheet["C2"].data_type = "s"
sheet.append(["B",20.50,"已登记"])
book.save(sys.argv[2])
`;
  const result=spawnSync(python,['-B','-c',script,pdf,xlsx],{encoding:'utf8',env:{...process.env,PYTHONUTF8:'1'}});
  assert.equal(result.status,0,result.stderr||result.error?.message);
  return {pdf,xlsx};
}

async function verifyArtifact(turn, args) {
  const exportResult=await turn.run('export_document',args);
  assert.equal(exportResult.status,'ok',JSON.stringify(exportResult.error));
  const readback=await turn.run('validate_artifact',{artifact_id:exportResult.data.artifactId});
  assert.equal(readback.status,'ok',JSON.stringify(readback.error));
  assert.equal(readback.data.exportIntegrityPassed,true,JSON.stringify(readback.data));
  return exportResult.data;
}

test('Model setup uses explicitly supplied host and model',()=>{
  const route=modelRoute(config);
  assert.equal(route.mode,'intranet');
  assert.equal(route.model,config.model);
  assert.equal(route.baseURL,config.baseURL);
  assert.throws(()=>modelRoute({...config,networkMode:'typo'}));
  assert.throws(()=>modelRoute({...config,baseURL:'ftp://localhost/v1'}));
});

test('DSH quoted attachment, persisted source, PDF/PPTX/Word output and saved-file readback',async t=>{
  const dir=temporary(t), {pdf}=createInputs(dir);
  const dsh=await host(t,{dataDirectory:path.join(dir,'data')});
  const first=await dsh.send('office','@"'+pdf+'" 把这份材料做成 PPT 和 PDF');
  assert.equal(first.state.materials.length,1);
  const id=first.state.materials[0].id;
  assert.equal(first.state.materials[0].sha256,sha(fs.readFileSync(pdf)));
  const read=await first.run('read_text_range',{asset_id:id,length:15000});
  assert.equal(read.status,'ok',JSON.stringify(read.error));
  assert.match(JSON.stringify(read.data),/Material item: page 70/u);
  assert.equal((await first.request()).model,config.model);
  const continued=await dsh.send('office','继续，把它做成 PPT 和 PDF',2);
  assert.equal(continued.state.materials[0].id,id);
  const pptx=await verifyArtifact(continued,{title:'展板',format:'pptx',content:'# 第一页\n- 项目核对\n\n# 第二页\n- 保留已读范围。',source_ids:[id]});
  assert.equal(pptx.nativeDocument.pageCount,2);
  const pdfOutput=await verifyArtifact(continued,{title:'展板',format:'pdf',draft_ref:pptx.draft_ref});
  assert.equal(fs.readFileSync(pdfOutput.path).subarray(0,5).toString(),'%PDF-');
  const word=await dsh.send('office','把整理后的总结做成 Word',3);
  const docx=await verifyArtifact(word,{title:'摘要',format:'docx',draft_ref:pptx.draft_ref});
  assert.equal(path.extname(docx.path),'.docx');
  const inventory=await word.run('list_deliveries',{});
  assert.match(JSON.stringify(inventory),/展板\.pptx/u);
  assert.match(JSON.stringify(inventory),/展板\.pdf/u);
});

test('XLSX preserves numeric amounts and formula-looking literals with public dependencies',async t=>{
  const dir=temporary(t), {xlsx}=createInputs(dir);
  const dsh=await host(t,{dataDirectory:path.join(dir,'data')});
  const turn=await dsh.send('table','请财务助理读金额明细，交付一个 Excel',1,xlsx);
  assert.equal(turn.state.assistant,'财务助理');
  const loaded=await turn.run('read_workbook',{asset_id:turn.state.materials[0].id,sheet:'明细'});
  assert.equal(loaded.status,'ok',JSON.stringify(loaded.error));
  const saved=await turn.run('export_table',{table_id:loaded.data.tableId,title:'合并明细'});
  assert.equal(saved.status,'ok',JSON.stringify(saved.error));
  const verified=await turn.run('validate_artifact',{artifact_id:saved.data.artifactId});
  assert.equal(verified.data.exportIntegrityPassed,true,JSON.stringify(verified.data));
  const sheet=JSON.parse(verified.data.text).sheets[0];
  assert.deepEqual(sheet.rows[1],['A',12.75,'=1+1']);
  assert.deepEqual(sheet.formulas,[]);
});

test('Cloud model receives no unapproved document content',async t=>{
  const dir=temporary(t), file=path.join(dir,'合成记录.txt');
  fs.writeFileSync(file,'只有本机可读的合成测试记录');
  const dsh=await host(t,{dataDirectory:path.join(dir,'data'),networkMode:'cloud',
    baseURL:'https://example.invalid/v1',approvedPublicSha256:[]});
  const turn=await dsh.send('cloud','读这份记录',1,file);
  await assert.rejects(turn.request(),/尚未获准/);
  await assert.rejects(turn.run('read_text_range',{asset_id:turn.state.materials[0].id}),/未获/);
});

test('Source text exported to Excel remains literal and keeps title and source rows',async t=>{
  const dir=temporary(t), input=path.join(dir,'原词.txt');
  fs.writeFileSync(input,'原词为 =2+2');
  const runtime=await createToolRuntime({directory:path.join(dir,'work'),inputs:[input],
    request:'导出来源清单',python,chat:{provider:'intranet',baseUrl:config.baseURL,model:config.model}});
  t.after(()=>runtime.close());
  const source=runtime.context.materials[0];
  const xlsx=await runtime.harness.execute('export_xlsx',{title:'来源清单',
    sheets:[{name:'提取记录',headers:['字段','原值'],rows:[['文本','=2+2']]}],
    source_refs:[{asset_id:source.id,page:1}]});
  assert.equal(xlsx.status,'ok',JSON.stringify(xlsx.error));
  const result=await runtime.harness.execute('validate_artifact',{artifact_id:xlsx.data.artifactId});
  assert.equal(result.status,'ok',JSON.stringify(result.error));
  assert.equal(result.data.exportIntegrityPassed,true,JSON.stringify(result.data));
  const sheet=JSON.parse(result.data.text).sheets[0];
  assert.equal(sheet.rows[0][0],'来源清单');
  assert.match(sheet.rows[1][0],/原词.txt/u);
  assert.deepEqual(sheet.rows[3],['文本','=2+2']);
  assert.deepEqual(sheet.formulas,[]);
});
