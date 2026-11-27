import {WorkspaceExecution} from './workspace-execution.mjs';
import {ExecutionSupport,executionScope} from './execution-support.mjs';
import {MoneyTools} from './money-tools.mjs';
import {statisticsPreflight} from './statistics-preflight.mjs';
import {localAudioPreflight} from './local-audio-preflight.mjs';
import {reportPreflight} from './report-preflight.mjs';
import {officePreflight} from './office-preflight.mjs';
import {codePatchPreflight} from './code-patch-preflight.mjs';
import {enforceContentContract,exportTextProduct} from './content-contract.mjs';
import {businessStatistics} from './statistics-report.mjs';
import {MaterialDiagnostics} from './material-diagnostics.mjs';
import {UserDecision} from './user-decision.mjs';
import {isAdaptive} from './execution-policy.mjs';
import {prepareHandoffReview} from './handoff-review.mjs';
import {AssistantHandoffTools} from './assistant-handoff.mjs';
import {ConnectedFolderTools} from './connected-folder-tools.mjs';
import {isCloudProvider,apiKeyFor} from './provider-config.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {inlineMaterial} from './inline-material.mjs';
import {ScheduleTools} from './scheduled-tasks.mjs';
import {ServiceHealthTools} from './service-health-tools.mjs';
import {PdfTools} from './pdf-tools.mjs';
import {DocumentTools} from './document-tools.mjs';
import {ToolHarness, runToolAgent, chatApi, FOCUSED_DOCUMENT_GUIDANCE,TOOL_SOURCE_GUIDANCE} from './harness.mjs';
import {DocumentExtras} from './document-extras.mjs';
import {WorkbookTools} from './workbook-tools.mjs';
import {TextTools} from './text-tools.mjs';
import {KnowledgeTools} from './knowledge-tools.mjs';
import {DeliveryTools} from './delivery-tools.mjs';
import {AudioTools} from './audio-tools.mjs';
import {SourceRecordTools} from './source-record-tools.mjs';
import {settleDelivery} from './delivery-settlement.mjs';
import {Continuity} from './continuity.mjs';
import {ResultTools} from './result-tools.mjs';
import {requestedFormats} from './delivery-format.mjs';
import {WorkspaceTools} from './workspace-tools.mjs';
import {saveDraft} from './draft-delivery.mjs';
import {turnIntent,outputTools} from './turn-intent.mjs';


export async function createToolRuntime(config) {
const isCloud=isCloudProvider(config.chat?.provider);
if(isCloud&&!['public','synthetic','private_metadata_only',...(config.externalWorkspace?['external_authorized']:[])].includes(config.inputClassification))throw Error('CLOUD_SCOPE_DENIED: host must classify authorized cloud inputs');
if(isCloud&&config.inputClassification==='private_metadata_only'){if(config.asr?.provider!=='local')throw Error('Private audio requires local ASR');config.asr.exposeTranscriptToPlanner=false;}
const deliveryOnly=config.continuity?.mode==='rebuild_delivery';
if (!config.request || (!deliveryOnly&&(!config.chat?.baseUrl || !config.chat?.model))) throw new Error('Configure request and chat connection');
const continuity=config.continuity?new Continuity(config):null;
if(continuity&&['resume','retry','rebuild_delivery'].includes(continuity.mode)&&config.inputs?.length)throw Error('RESUME_REQUIRES_ORIGINAL_SNAPSHOT_NOT_NEW_INPUTS');
const rawRequest=(deliveryOnly?config.request:continuity?.originalRequest)||config.request,pastedMessage=inlineMaterial(rawRequest),taskRequest=config.inlineMaterial?.task||pastedMessage?.task||rawRequest;
const directory = path.resolve(config.restoreDirectory || config.directory);
fs.mkdirSync(path.dirname(directory), {recursive:true});
const bootstrap=config.restoreDirectory?path.join(path.dirname(directory),'rehydrate-'+randomUUID()):directory;
const documents = new DocumentTools({...config,directory:bootstrap,inputs:config.restoreDirectory?[]:config.inputs||[]});
if(config.restoreDirectory){const state=JSON.parse(fs.readFileSync(path.join(directory,'state.json'),'utf8'));documents.directory=directory;documents.assets=new Map(state.assets.map(a=>[a.id,a]));documents.results=new Map(state.results.map(r=>[r.resultId,r]));documents.visionCalls=state.visionCalls||0;for(const a of documents.assets.values())documents.asset(a.id);}
config.directory=directory;
documents.executionRepair=config.executionRepair===true;documents.factProfile=documents.executionRepair&&(config.factProfile==='expiry'||config.expiryFactRepair&&/到期[\s\S]{0,30}(?:清单|列表)|(?:提取|列出)[\s\S]{0,30}到期|expir(?:y|ation).{0,30}list/iu.test(taskRequest))?'expiry':null;
documents.request=taskRequest;documents.requestedFormats=requestedFormats(taskRequest);
documents.turnIntent=turnIntent(taskRequest);
documents.requestedFormats=documents.turnIntent.formats;
fs.writeFileSync(path.join(directory,'execution-intent.json'),JSON.stringify({...documents.turnIntent,request:taskRequest,sourceScope:config.taskSourceScope||null,selectedRefs:continuity?.snapshot.selected||[],sourceResolution:config.clarificationResolution||null},null,2));
documents.privateAudioMetadataOnly=isCloud&&config.inputClassification==='private_metadata_only';
if(isCloud&&config.asr?.provider==='local'&&[...documents.assets.values()].some(a=>a.kind==='audio')){documents.privateAudioMetadataOnly=true;config.asr.exposeTranscriptToPlanner=false;}
if(isCloud&&config.inputClassification==='private_metadata_only'&&[...documents.assets.values()].some(a=>a.kind!=='audio'))throw Error('CLOUD_SCOPE_DENIED: metadata-only scope supports audio inputs only');
const texts=new TextTools(documents);
const controller = new AbortController();

const extras = new DocumentExtras(documents,{...config,sourceConstraints:config.sourceConstraints!==false});
if(config.restoreDirectory&&fs.existsSync(path.join(directory,'artifacts.json')))extras.artifacts=new Map(JSON.parse(fs.readFileSync(path.join(directory,'artifacts.json'),'utf8')).map(a=>[a.artifactId,a]));
const workbooks = config.workbookTools ? new WorkbookTools(documents,extras,config) : null;
const knowledge=new KnowledgeTools(documents,texts,config),delivery=new DeliveryTools(documents,extras,texts),audio=new AudioTools(documents,delivery,config);
const records=new SourceRecordTools(documents,extras,texts);
if(config.restoreDirectory){if(workbooks&&fs.existsSync(path.join(directory,'tables.json')))workbooks.tables=new Map(JSON.parse(fs.readFileSync(path.join(directory,'tables.json'),'utf8')).map(t=>[t.id,t]));if(fs.existsSync(path.join(directory,'source-records.json'))){const s=JSON.parse(fs.readFileSync(path.join(directory,'source-records.json'),'utf8'));records.sources=new Map(s.sources.map(s=>[s.sourceId,s]));records.records=new Map(s.records.map(r=>[r.id,r]));}}
continuity?.bind({docs:documents,workbooks,extras,records});
if(documents.executionRepair&&!documents.factProfile&&documents.turnIntent.operation==='convert'){const ledgers=[...documents.results.values()].filter(r=>r.method==='task_fact_ledger'&&r.bundle?.facts?.length&&r.bundle.facts.every(f=>f.expiry&&Array.isArray(f.expiry.precision)&&f.sourceSha256));if(ledgers.length===1)documents.factProfile='expiry';}
if(pastedMessage&&!config.inlineMaterial&&!deliveryOnly){
 const name='粘贴正文.txt',bytes=Buffer.from(pastedMessage.text,'utf8');let ref;
 if(continuity){
  if(continuity.workspace)ref=continuity.workspace.importOriginal({name,bytes,conversationId:config.continuity.conversationId,workItemId:continuity.workItemId});
  else {const id=randomUUID();ref=continuity.saveRef('original',bytes,{name,localId:id,asset:{id,sourceId:id,name,kind:'text',format:'txt',suggestedTools:['read_text_range'],bytes:bytes.length}});}
  continuity.include(ref,'Immutable pasted text from the original user request, retained during retry');
 }else{const id=randomUUID(),file=path.join(directory,'assets',id+'.txt');fs.writeFileSync(file,bytes,{flag:'wx'});documents.assets.set(id,{id,sourceId:id,name,path:file,kind:'text',format:'txt',bytes:bytes.length,sha256:(await import('node:crypto')).createHash('sha256').update(bytes).digest('hex'),suggestedTools:['read_text_range']});documents.save();}
 config.inlineMaterial={chars:pastedMessage.chars,task:taskRequest,...(ref?{ref}:{})};
}

extras.initialArtifactIds=new Set(extras.artifacts.keys());
const diagnostics=new MaterialDiagnostics(documents,config);
const workspaceTools=new WorkspaceTools(continuity,documents,workbooks);
const connectedFolders=new ConnectedFolderTools(config,continuity,documents,extras);
const decisions=new UserDecision({docs:documents,extras,books:workbooks,texts,continuity,config});
const resultReader=new ResultTools(documents,extras,workbooks);
if(documents.executionRepair){const originalRead=texts.read.bind(texts);texts.read=async(a,c)=>{const artifact=extras.artifacts.get(a.asset_id);if(!artifact)return originalRead(a,c);const ref=artifact.resourceRef||continuity?.mapping?.get('artifact:'+a.asset_id);if(ref&&continuity){continuity.allowed(ref);continuity.space.read(continuity.projectId,ref);}return {...await resultReader.read({artifact_id:a.asset_id,offset:a.offset||0},c),ref:{kind:'artifact',id:a.asset_id,sha256:artifact.sha256},routedFrom:'read_text_range'};};}
const workspaceExecution=config.workspaceExecution?.enabled===true&&!documents.privateAudioMetadataOnly?new WorkspaceExecution(documents,extras,delivery,config):null;
const executionSupport=documents.executionRepair&&config.executionSupport!==false?new ExecutionSupport({directory,scopeKey:executionScope({request:taskRequest,sources:[...documents.assets.values()].filter(a=>a.id===a.sourceId),scope:config.taskSourceScope}),canRecover:()=>!documents.privateAudioMetadataOnly,authorize:()=>{for(const a of documents.assets.values())if(a.id===a.sourceId)documents.asset(a.id);},snapshot:()=>({metrics:harness.metrics(),recentCalls:harness.history.slice(-6),drafts:[...documents.results.values()].filter(r=>r.method==='submitted_draft').map(r=>({draft_ref:r.resultId,title:r.title,sha256:r.sha256})),artifacts:[...extras.artifacts.values()].map(a=>({artifactId:a.artifactId,title:a.title,kind:a.kind,sha256:a.sha256}))})}):null;
const allTools=diagnostics.wrap(workspaceTools.adapt([...decisions.tools(),...new AssistantHandoffTools(config,continuity,()=>harness.history.every(x=>['discover_tools','list_materials','inspect_material','read_text_range','read_word_document','search_document','extract_pdf_text','read_workbook','read_artifact','processing_status'].includes(x.tool))).tools(),...connectedFolders.tools().filter(t=>!config.meetingPolicy||t.name!=='save_to_connected_folder'),...documents.tools(),...texts.tools(),...extras.tools(),...(workbooks?.tools()||[]),...knowledge.tools().filter(t=>!config.meetingPolicy||t.name!=='store_knowledge'),...delivery.tools(),...(workspaceExecution?.tools()||[]),...(executionSupport?.tools()||[]),...documents.statistics.tools(),...new MoneyTools(documents,texts).tools(),...audio.tools().filter(t=>!config.externalWorkspace||config.asr?.provider==='local'||t.name!=='transcribe_audio'),...records.tools(),...(config.externalWorkspace?[]:new ServiceHealthTools(documents,config).tools()),...new PdfTools(documents,extras,config).tools(),...(config.meetingPolicy?[]:new ScheduleTools({...config,request:taskRequest},continuity).tools()),...new ResultTools(documents,extras,workbooks).tools()]));
if(config.assistantRouting?.phase==='verify')documents.turnIntent={...documents.turnIntent,kind:'answer_only',noNewFiles:true,formats:[]};
if(config.assistantRouting?.phase==='verify'){const allowed=new Set(['inspect_material','read_workbook','read_artifact','table_statistics','calculate_money','read_text_range','read_word_document','search_document','extract_pdf_text','validate_artifact']);for(let i=allTools.length-1;i>=0;i--)if(!allowed.has(allTools[i].name))allTools.splice(i,1);}
if(documents.turnIntent.noNewFiles)for(const t of allTools)if(outputTools.has(t.name))t.execute=async()=>{throw Object.assign(Error('本轮要求只回答，禁止生成或修改文件'),{code:'ANSWER_ONLY_TURN'});};
const harness = new ToolHarness({directory, tools: continuity?continuity.wrap(allTools):allTools, maxCalls: isAdaptive(config)?null:config.maxCalls??24, maxVisibleTools:config.maxVisibleTools||12,preferredTools:[...(workspaceExecution&&workspaceExecution.commandsAllowed?['workspace_files','workspace_run','workspace_publish']:[]),...(executionSupport?['update_plan','get_execution_state','read_tool_receipt']:[]),...(documents.executionRepair?['read_json_range','save_draft','export_document','read_text_range','read_source_records','export_source_records','apply_patch_copy','read_artifact','validate_artifact']:[]),...(['offer','work'].includes(config.assistantRouting?.phase)?['request_assistant_handoff']:[]),...(config.botPolicy?.preferredTools||[])], maxNoProgress:isAdaptive(config)?null:config.maxNoProgress??5,maxDiscoveryCalls:isAdaptive(config)?null:config.maxDiscoveryCalls??8,maxDiscoveryStreak:isAdaptive(config)?null:config.maxDiscoveryStreak??6,signal:controller.signal});
if(executionSupport)harness.executionSupport=executionSupport;
if(documents.executionRepair){harness.executionRepair=true;harness.executionRevision=()=>[...documents.assets.values()].map(a=>a.sha256).join('|')+[...documents.results.values()].filter(r=>r.method==='submitted_draft').map(r=>r.version).join('|');harness.preserveDraft=content=>saveDraft(documents,{content,title:'已提交文稿'});harness.preserveSubmission=(name,a)=>{if(!documents.turnIntent.noNewFiles&&['export_document','save_draft'].includes(name)&&typeof a?.content==='string'&&a.content.trim())return saveDraft(documents,{content:a.content,title:a.title,source_ids:Array.isArray(a.source_ids)?a.source_ids:[]});};}

decisions.harness=harness;
if(continuity){const discovery=harness.tools.get('discover_tools'),original=discovery.execute;discovery.execute=(...args)=>{continuity.spend('tool');return original(...args);};}

return {harness,documents,extras,allTools,controller,config,
context:{materials:[...documents.assets.values()].map(a=>documents.publicAsset(a)),request:taskRequest},
close:()=>controller.abort()};
}
