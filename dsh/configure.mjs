import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {modelRoute} from './plugin/model-route.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const localPath = path.resolve(process.argv[2] || path.join(root, 'config.local.json'));
const local = JSON.parse(fs.readFileSync(localPath, 'utf8').replace(/^\uFEFF/u, ''));
const route = modelRoute(local);
const apiKeyEnv = local.apiKeyEnv || 'BANXING_DSH_MODEL_KEY';
if (!/^[A-Z_][A-Z0-9_]*$/u.test(apiKeyEnv)) throw Error('apiKeyEnv 填环境变量名');
const contextWindow = local.contextWindow ?? 131072;
if (!Number.isSafeInteger(contextWindow) || contextWindow < 8192) throw Error('contextWindow 填实际服务上下文大小');
const pluginConfig = {
  networkMode:route.mode, baseURL:route.baseURL, model:route.model,
  dataDirectory:path.resolve(root, local.dataDirectory || '.local-runtime'),
};
for (const name of ['python','docxModule','artifactModule','approvedPublicSha256','localAsr','ffmpeg']) {
  if (Object.hasOwn(local, name)) pluginConfig[name] = local[name];
}
if (route.reasoningEffort) pluginConfig.reasoningEffort = route.reasoningEffort;
const effort = route.reasoningEffort;
const model = {id:route.model, name:route.model, input:['text'], contextWindow};
if (effort && effort !== 'off') model.reasoningEfforts = {off:null, [effort]:effort};
const providers = {[route.provider]:{
  displayName: route.cloud ? '伴行 · 公网模型' : '伴行 · 内网模型',
  api:'openai-completions',
  baseURL:route.baseURL,
  apiKeyEnv,
  models:[model],
  compat:{supportsDeveloperRole:false,supportsReasoningEffort:!route.cloud,supportsStore:false,thinkingFormat:'qwen'},
  reasoning:effort ?? 'off',
  timeoutMs:300000,
  streamIdleTimeoutMs:300000,
  retryPolicy:{mode:'normal',maxRetries:route.cloud ? 0 : 1},
}};
const patch = [
  {id:'llm-pi-ai', name:'@deepseek-ai/dsh-llm-pi-ai', config:{providers}},
  {id:'agent-default-model',name:'@deepseek-ai/dsh-agent-default-model',
    config:{provider:route.provider,model:route.model}},
  {insert:[
    {id:'banxing-tools',name:pathToFileURL(path.join(root,'plugin','index.mjs')).href,config:pluginConfig},
    {id:'agent-preset-banxing',name:'@deepseek-ai/dsh-agent-preset',
      config:{id:'banxing-tools',name:'伴行工具',description:'自动选择通用、财务、审核或自定义助理',order:0,plugins:[]}},
  ]},
];
const output = path.join(root,'plugin','cordis.patch.yml');
// JSON is valid YAML. Writing an entire patch replaces only this plugin's generated file.
fs.writeFileSync(output, JSON.stringify(patch,null,2)+'\n');
console.log('在 DSH 插件库添加 link:'+path.join(root,'plugin').split(path.sep).join('/'));
