import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

export async function writeLocalWorkbook(documents, output, sheets, signal) {
  const input = path.join(path.dirname(output), randomUUID()+'.xlsx-input.json');
  fs.writeFileSync(input, JSON.stringify(sheets), {flag:'wx'});
  try {
    await documents.worker({operation:'write_xlsx',input,output}, signal);
  } finally {
    fs.rmSync(input,{force:true});
  }
}
