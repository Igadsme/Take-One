import {ServiceUnavailableException} from '@nestjs/common';
export function pushSettings(env:NodeJS.ProcessEnv=process.env){
 const secret=env.PUSH_WEBHOOK_TOKEN;let url:URL;
 try{url=new URL(env.PUSH_WEBHOOK_URL??'');}catch{throw new ServiceUnavailableException('Push unavailable');}
 const test=env.NODE_ENV==='test'&&url.protocol==='http:'&&url.hostname==='127.0.0.1';
 if((url.protocol!=='https:'&&!test)||url.username||url.password||!secret||secret.length<16)throw new ServiceUnavailableException('Push unavailable');
 return {url:url.toString(),secret};
}
