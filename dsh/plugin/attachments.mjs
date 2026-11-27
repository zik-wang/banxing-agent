import path from 'node:path';

const maxBytes = 50 * 1024 * 1024;
const fileMention = /(?:^|\s)@(?:"([^"\r\n]+)"|([^\s"\x60]+))/gu;
const retry = /^(?:请)?(?:继续(?:总结|读取)?|接着总结|重试(?:这一步)?|再试一次|重新(?:读|读取|总结)(?:一下)?(?:这些|刚才的|那几份)?(?:附件|文件|材料|原件)?)[。！？!?\s]*$/u;

function localFileReference(value) {
  if (!value || /[\u0000-\u001f\u007f]/u.test(value) || /^[\\/]{2}|^[a-z][a-z0-9+.-]*:\/\//iu.test(value)) return false;
  if (/[\\/]$/u.test(value)) return false;
  if (/^[a-z]:(?![\\/])/iu.test(value) || value.replace(/^[a-z]:/iu,'').includes(':')) return false;
  return /[\\/]/u.test(value) || !!path.win32.extname(value);
}

export function attachmentSources(message) {
  if (message?.source?.kind !== 'user') return [];
  const sources = [];
  const paths = new Set();
  for (const part of message.content || []) {
    if (part.type === 'file' || part.type === 'image') {
      sources.push({type:part.type,attachment:part.attachment,name:part.attachment?.name});
    } else if (part.type === 'text' && typeof part.text === 'string') {
      // DSH's editor serializes native local file pills as unquoted or quoted @path text.
      const prose = part.text.replace(/```[\s\S]*?(?:```|$)|`[^`\r\n]*`/gu,' ');
      for (const match of prose.matchAll(fileMention)) {
        const value = match[1] ?? match[2];
        if (!localFileReference(value) || paths.has(value)) continue;
        paths.add(value);
        sources.push({type:'local_reference',path:value,name:path.win32.basename(value)});
      }
    }
  }
  return sources;
}

export function recoverAttachmentSources(session, request) {
  if (!retry.test(request)) return [];
  if (session?.header?.isSeeded === false && typeof session.deriveMessages === 'function') {
    const messages = session.deriveMessages();
    for (let i=messages.length-1;i>=0;i--) {
      const sources = attachmentSources(messages[i]).filter(source => source.type === 'local_reference');
      if (sources.length) return sources;
    }
  }
  const nodes = session?.surface?.nodes;
  if (!nodes || typeof session.eventAt !== 'function') return [];
  for (let i=nodes.length-1;i>=0;i--) {
    const seq = nodes[i];
    if (session.isOwnSeq && !session.isOwnSeq(seq)) continue;
    const event = session.eventAt(seq);
    if (event?.type !== 'user/message') continue;
    const sources = attachmentSources(event.data.message ?? event.data).filter(source => source.type === 'local_reference');
    if (sources.length) return sources;
  }
  return [];
}

export async function readAttachmentBytes(ctx, source, cwd, signal) {
  signal.throwIfAborted();
  if (source.type === 'local_reference') {
    // The path can originate only in a user message. The model sees a registered asset ID.
    const target = await ctx.fs.resolve(source.path,{cwd,signal});
    const info = await ctx.fs.stat(target,signal);
    if (!info) throw Error('原文件已移动或此位置无法读取');
    if (info.type !== 'file') throw Error('请选择一个文件');
    if (info.size > maxBytes) throw Error('文件超过50MB');
    return Buffer.from(await ctx.fs.readBytes(target,signal,maxBytes));
  }
  if (source.type !== 'file') throw Error('当前 Qwen 文字模型不接收图像');
  if (!source.attachment?.name) throw Error('附件缺少文件名或存储引用');
  const chunks = [];
  let size = 0;
  for await (const chunk of ctx.attachments.readFileStream(source.attachment,signal)) {
    size += chunk.length;
    if (size > maxBytes) throw Error('文件超过50MB');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,size);
}
