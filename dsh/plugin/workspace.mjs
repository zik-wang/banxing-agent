import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {writeJSON} from './assistants.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const scopes = {'个人资料库':'personal','财务资料库':'finance','审核资料库':'review'};
const within = (root, file) => { const p=path.relative(fs.realpathSync(root),fs.realpathSync(file)); return p!=='' && !p.startsWith('..'+path.sep) && !path.isAbsolute(p); };

// A single desktop user's opt-in library. This is not a multi-user ACL service.
// Publishing/revoking is driven only by a literal user command, never a tool.
export class WorkspaceLibrary {
  constructor(directory) { this.directory=directory; fs.mkdirSync(directory,{recursive:true}); }
  entries() { return fs.readdirSync(this.directory).filter(n=>/^[a-f0-9-]{36}\.json$/u.test(n)).map(n=>JSON.parse(fs.readFileSync(path.join(this.directory,n),'utf8'))); }
  allowed(entry,capability) { return !entry.revoked && (entry.scope==='personal'||entry.scope===capability); }
  command(text,session,documents) {
    const publish=text.match(/^将本对话材料共享到(个人资料库|财务资料库|审核资料库)[。！]?$/u);
    const revoke=text.match(/^撤回共享\s+([a-f0-9-]{36})$/u);
    if(revoke) {
      const entry=this.entries().find(e=>e.id===revoke[1]&&e.ownerSession===session);
      if(!entry) throw Error('只能撤回本对话发布的资料');
      entry.revoked=true; writeJSON(path.join(this.directory,entry.id+'.json'),entry);
      return {action:'revoked',resourceId:entry.id};
    }
    if(!publish)return null;
    if([...documents.assets.values()].some(a=>a.id===a.sourceId&&a.kind!=='audio'&&!a.cloudApproved))throw Error('材料尚未获准在公网模式使用，请先确认授权再共享');
    const saved=[];
    for(const a of documents.assets.values()) {
      if(a.id!==a.sourceId||a.sharedResourceId||a.kind==='audio')continue;
      documents.asset(a.id);
      const existing=this.entries().find(e=>e.ownerSession===session&&e.sha256===a.sha256&&e.scope===scopes[publish[1]]&&!e.revoked);
      if(existing){saved.push(existing.id);continue;}
      const id=randomUUID(),target=path.join(this.directory,id+'.blob');
      fs.copyFileSync(a.path,target,fs.constants.COPYFILE_EXCL);
      const entry={id,name:a.name,kind:a.kind,format:a.format,sha256:a.sha256,bytes:a.bytes,scope:scopes[publish[1]],ownerSession:session,createdAt:new Date().toISOString(),revoked:false,cloudApproved:a.cloudApproved===true};
      writeJSON(path.join(this.directory,id+'.json'),entry);saved.push(id);
    }
    return {action:'published',scope:scopes[publish[1]],resourceIds:saved,excludes:'录音不进入共享资料库'};
  }
  list(capability,query='') { return this.entries().filter(e=>this.allowed(e,capability)&&e.name.toLowerCase().includes(query.toLowerCase())).map(({ownerSession,...e})=>e); }
  checked(id,capability) {
    const e=this.entries().find(e=>e.id===id);
    if(!e||!this.allowed(e,capability))throw Error('SHARED_RESOURCE_DENIED: 资料未授权给当前助理或已撤回');
    const file=path.join(this.directory,e.id+'.blob');
    if(!within(this.directory,file)||hash(fs.readFileSync(file))!==e.sha256)throw Error('SHARED_RESOURCE_CHANGED: 共享原件校验失败');
    return {e,file};
  }
  import(id,capability,documents) {
    const {e,file}=this.checked(id,capability);
    const old=[...documents.assets.values()].find(a=>a.sharedResourceId===id);
    if(old){documents.asset(old.id);return documents.publicAsset(old);}
    const assetId=randomUUID(),target=path.join(documents.directory,'assets',assetId+path.extname(e.name));
    fs.copyFileSync(file,target,fs.constants.COPYFILE_EXCL);
    const a={id:assetId,sourceId:assetId,name:e.name,path:target,kind:e.kind,format:e.format,sha256:e.sha256,bytes:e.bytes,page:null,rootBox:null,sharedResourceId:id,cloudApproved:e.cloudApproved};
    documents.assets.set(assetId,a);documents.save();return documents.publicAsset(a);
  }
}

export function deliveryInventory(runtime) {
  return [...runtime.extras.artifacts.values()].map(a=>{
    const summary={artifactId:a.artifactId,name:path.basename(a.path),format:a.kind||path.extname(a.path).slice(1),sha256:a.sha256};
    try {
      if(!within(runtime.documents.directory,a.path))throw Error('路径不在本对话工作区');
      const bytes=fs.readFileSync(a.path);
      if(!bytes.length||hash(bytes)!==a.sha256)throw Error('文件内容与交付时不同');
      return {...summary,available:true,path:a.path,bytes:bytes.length,tableId:a.tableId||null,localAudioDelivery:!!a.localAudioDelivery};
    } catch(error){return {...summary,available:false,reason:error.code==='ENOENT'?'文件不存在':error.message};}
  });
}

export function originalInventory(runtime) {
  return [...runtime.documents.assets.values()].filter(a=>a.id===a.sourceId).map(a=>{
    const summary={assetId:a.id,name:a.name,kind:a.kind,sha256:a.sha256,role:'原始附件'};
    try {
      if(!within(runtime.documents.directory,a.path))throw Error('原件不在本对话目录');
      runtime.documents.asset(a.id);
      return {...summary,available:true,path:a.path,bytes:a.bytes};
    }catch(error){return {...summary,available:false,reason:error.message};}
  });
}
