export function modelRoute({networkMode = 'intranet', baseURL, model, reasoningEffort = 'xhigh'} = {}) {
  if (!['cloud','intranet'].includes(networkMode)) throw Error('networkMode 必须是 intranet 或 cloud');
  if (typeof model !== 'string' || !model.trim()) throw Error('请设置 DSH 使用的 model ID');
  const url = new URL(baseURL);
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw Error('baseURL 必须是独立的 HTTP(S) 模型地址');
  }
  const cloud = networkMode === 'cloud';
  return {
    mode:networkMode, cloud, model:model.trim(),
    provider:cloud ? 'banxing-qwen-sf' : 'banxing-qwen-intranet',
    baseURL:url.href.replace(/\/+$/u, ''),
    reasoningEffort:cloud ? undefined : reasoningEffort,
  };
}
