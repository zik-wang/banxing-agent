export const assistantTools = bot => [...bot.tools.map(t=>'banxing_'+t),'banxing_list_assistants','banxing_draft_assistant'];
export function toolDenial(selected,name) {
  if(!selected)return undefined;
  if(!assistantTools(selected.bot).includes(name))return '当前伴行助理未授权此工具；请使用本轮的专业工具。';
  return undefined;
}

export function jsonToolValue(value) {
  const encoded=JSON.stringify(value,function(key,item){
    if(typeof item==='number'&&!Number.isFinite(item))throw Error('工具返回非有限数值，未伪装成空值');
    if(['bigint','function','symbol'].includes(typeof item))throw Error('工具返回了不支持的JSON类型');
    if(item===undefined&&Array.isArray(this))throw Error('工具数组含未定义值');
    return item;
  });
  if(encoded===undefined)throw Error('工具未返回结果');
  return JSON.parse(encoded);
}
