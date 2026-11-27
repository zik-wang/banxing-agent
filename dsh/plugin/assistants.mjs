import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {isPaymentRequest} from './payment-evidence.mjs';

export const capabilities = ['general', 'finance', 'review'];

export function writeJSON(file, value) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), {flag:'wx'});
    fs.renameSync(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

export class Assistants {
  constructor(directory) {
    this.directory = directory;
    fs.mkdirSync(directory, {recursive:true});
    this.builtins = new Map();
  }

  register(plugin) {
    if (!capabilities.includes(plugin.id) || this.builtins.has(plugin.id)) {
      throw Error('助理插件标识无效或重复');
    }
    this.builtins.set(plugin.id, plugin);
  }

  definitions() {
    const custom = fs.readdirSync(this.directory)
      .filter(name => /^[0-9a-f-]{36}\.json$/u.test(name))
      .map(name => JSON.parse(fs.readFileSync(path.join(this.directory, name), 'utf8')))
      .filter(item => this.builtins.has(item.capability))
      .map(item => {
        const base = this.builtins.get(item.capability);
        return {...item, tools:base.tools, guidance:base.guidance, custom:true};
      });
    return [...this.builtins.values(), ...custom];
  }

  route(text, previous = 'general') {
    const all = this.definitions();
    const general = this.builtins.get('general');
    const active = text.split(/[，。；！？,;\n]/u).map(part => part.trim())
      .filter(part => !/^(?:请)?(?:不用|不要|无需|不必|别)/u.test(part)).join('，');
    if (/(?:新建|创建|新增|做一个|建一个|帮我建).{0,20}(?:助理|机器人|bot)|^确认创建助理\s/iu.test(active)) {
      return {bot:general, reason:'创建或确认助理', setup:true};
    }
    const explicit = active.match(/^(?:请\s*)?(?:用|让|交给|切换到|@)\s*/u);
    if (explicit) {
      const remaining = active.slice(explicit[0].length);
      const matches = all.filter(bot => remaining.startsWith(bot.name)).sort((a,b) => b.name.length-a.name.length);
      if (matches.length) return {bot:matches[0], reason:'用户点名'};
    }
    const custom = all.filter(bot => bot.custom && bot.keywords.some(word => active.includes(word)));
    if (custom.length === 1) return {bot:custom[0], reason:'匹配自定义助理的职责关键词'};
    const knowledge = /入库|存入.{0,12}知识库|(?:检索|搜索|查找).{0,12}知识库|知识库.{0,12}(?:检索|搜索|查找)/u.test(active);
    if (knowledge) return {bot:general, reason:'资料入库或知识库检索'};
    const review = /(?:审核|审查|审阅|审一下|审一审|审审|过一遍).{0,20}(?:合同|协议)|(?:合同|协议).{0,12}(?:审[核查询]|风险|条款|违约)|看看.{0,10}(?:合同|协议).{0,8}(?:有没|问题|坑)/u.test(active);
    const tableCombination = /(?:合成|拼成|合到|拼到)\s*(?:同一|一)[张份](?:表格|报表|台账|表)(?![述达])/u.test(active);
    const finance = tableCombination || isPaymentRequest(active) ||
      /发票|报销|对账|合并.{0,8}(?:表|台账)|(?:表格|表|台账|账单|支出).{0,12}(?:合并|去重|核对|统计|汇总)|算.{0,5}(?:总额|合计)|按.{1,8}汇总/u.test(active);
    if (review || finance) return {bot:this.builtins.get(review ? 'review' : 'finance'), reason:review ? '合同条款与风险审查' : '财务或表格任务'};
    const followup = /^(?:继续|再(?:看|改|核对|查|加|补|做|生成|导出)|还有|改成|做成|导出|下载|发我|给我|按.{1,12}(?:排序|分组)|去重|第[一二三四五六七八九十\d]+|这(?:个|份|里)|刚才|上次|把(?:刚才|上次)|将本对话材料共享到|撤回共享|允许将本对话非音频材料)/iu.test(active);
    const revision = /(?:改一下|修改|修订).{0,8}(?:Word|文档|报告|表格|Excel)|(?:Word|文档|报告|表格|Excel).{0,8}(?:改一下|修改|修订)/iu.test(active);
    const retained = (followup || revision) && all.find(bot => bot.id === previous);
    return {bot:retained || general, reason:retained ? '同一对话的后续要求' : '通用处理'};
  }

  draft(args) {
    const {name, instructions, capability, keywords = []} = args;
    if (!/^[\p{L}\p{N} _-]{2,30}$/u.test(name || '') || name !== name.trim()) throw Error('助理名称需为2至30个字');
    if (typeof instructions !== 'string' || !instructions.trim() || instructions.length > 4000) throw Error('请提供4000字以内的职责说明');
    if (!this.builtins.has(capability)) throw Error('请选用已有能力类别');
    if (!Array.isArray(keywords) || keywords.length > 8 ||
      keywords.some(word => typeof word !== 'string' || !/^[\p{L}\p{N} _-]{2,24}$/u.test(word) || word !== word.trim())) {
      throw Error('关键词最多8个，每个2至24字');
    }
    if (this.definitions().some(bot => bot.name.toLowerCase() === name.toLowerCase())) throw Error('已经有同名助理');
    return {id:randomUUID(), name, instructions:instructions.trim(), capability, keywords:[...new Set(keywords)]};
  }

  activate(draft) {
    const {id, ...data} = draft;
    const file = path.join(this.directory, id + '.json');
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
    this.draft(data);
    writeJSON(file, draft);
    return draft;
  }
}
