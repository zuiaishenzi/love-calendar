import {readFileSync,lstatSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {releasePlatforms,validateRelease,releaseDefinition} from './app-release-manifest.mjs';
const [source,target]=process.argv.slice(2);
if(!source||!target)throw Error('用法: import-app-release.mjs 私有仓库目录 发布目录');
let found=false;
for(const [manifestName,platform] of releasePlatforms){
const manifest=path.join(source,manifestName);
try{lstatSync(manifest);}catch(error){if(error.code==='ENOENT')continue;throw error;}if(!lstatSync(manifest).isFile())throw Error('清单必须为普通文件');found=true;
const info=JSON.parse(readFileSync(manifest,'utf8'));
validateRelease(info,platform);
const file=path.join(source,info.filename);
const stat=lstatSync(file);if(!stat.isFile()||stat.size!==info.size||stat.size>releaseDefinition(platform).limit*1024*1024)throw Error('安装包大小或文件类型不符');
if(createHash('sha256').update(readFileSync(file)).digest('hex')!==info.sha256)throw Error('安装包哈希不符');
let current;try{current=JSON.parse(readFileSync(path.join(target,manifestName),'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
if(current&&current.versionCode>=info.versionCode){if(current.versionCode===info.versionCode&&current.sha256!==info.sha256)throw Error('同构建号对应不同安装包，拒绝发布');console.log('服务器安装包已经是当前或更高构建');continue;}
const result=spawnSync(process.execPath,[fileURLToPath(new URL('./publish-app.mjs',import.meta.url)),file,target,String(info.versionCode),info.versionName,info.notes,platform],{stdio:'inherit'});if(result.status!==0)throw Error('安装包发布失败');
}

if(!found)throw Error('没有可发布的安装包清单');
