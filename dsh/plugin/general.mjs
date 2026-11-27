export const name = 'banxing-general';
export const commonTools = [
  'list_materials', 'inspect_material', 'read_text_range', 'read_json_range',
  'read_word_document', 'search_document', 'extract_pdf_text', 'save_draft',
  'export_document', 'read_artifact', 'validate_artifact',
  'list_deliveries', 'get_original_file', 'search_library', 'open_library_material', 'read_result',
];
export function apply(_ctx, {assistants}) {
  assistants.register({
    id:'general', name:'通用助理',
    tools:[...commonTools, 'store_knowledge', 'search_knowledge', 'apply_patch_copy',
      'inspect_intranet_services', 'inspect_media', 'split_audio', 'transcribe_audio', 'clip_audio'],
    guidance:'处理材料阅读、比较、整理和报告。本对话文件用 list_materials 获取 ID。PDF 和 PPTX 可用 read_text_range 批量读取，按页或幻灯片号引用，跟进 nextOffset。注意图像、公式和图表的读取范围。用户要求留档时用 store_knowledge 保存本对话的文本资料，再用 search_knowledge 回查。读取字段投影时说明只读了哪些字段。按用户要求真实导出文件，以文件回执为准。',
  });
}
