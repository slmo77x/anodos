import {describe,it,expect} from 'vitest';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {TRANSLATIONS} from './translations';

describe('translated mobile copy',()=>{
  it('resolves every literal UI key in both dictionaries',()=>{
    const missing=new Set<string>();
    for(const path of ['../../app','../']){
      const dir=fileURLToPath(new URL(path,import.meta.url));
      for(const file of readdirSync(dir,{recursive:true,encoding:'utf8'})){
        if(!/\.tsx?$/.test(file)||file.includes('.test.'))continue;
        const text=readFileSync(join(dir,file),'utf8');
        for(const [,key] of text.matchAll(/\bt\(\s*['"]([\w.]+)['"]/g)){
          for(const dict of [TRANSLATIONS.en,TRANSLATIONS.ar]){
            let entry: unknown=dict;
            for(const part of key!.split('.'))entry=(entry as Record<string,unknown>)?.[part];
            if(typeof entry!=='string'||!entry.trim())missing.add(key!);
          }
        }
      }
    }
    expect([...missing]).toEqual([]);
  });
});
