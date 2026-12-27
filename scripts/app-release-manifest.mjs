export const releasePlatforms=[['latest.json','android'],['harmony.json','harmony']];
export function releaseDefinition(platform){
 const definitions={android:{manifest:'latest.json',packageId:'xyz.ourdays.mobile',extension:'apk',limit:100},harmony:{manifest:'harmony.json',packageId:'xyz.ourdays.suisuitongye',extension:'hap',limit:100}};
 if(!Object.hasOwn(definitions,platform))throw Error('平台无效');return definitions[platform];
}
export function validateRelease(info,platform){
 const definition=releaseDefinition(platform);
 const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value),size=value=>Number.isSafeInteger(value)&&value>0;
 if(!info||info.packageId!==definition.packageId||!Number.isSafeInteger(info.versionCode)||info.versionCode<1||!/^\d+\.\d+\.\d+$/.test(info.versionName)||typeof info.filename!=='string'||!new RegExp('^[A-Za-z0-9][A-Za-z0-9._-]*\\.'+definition.extension+'$').test(info.filename)||!hash(info.sha256)||!size(info.size)||info.size>definition.limit*1024*1024||typeof info.notes!=='string'||info.notes.length>4000)throw Error('安装包清单无效');
 if(info.parts!==undefined)throw Error('安装包不支持分片');
 return info;
}
