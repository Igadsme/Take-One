import {loadConfig} from './config';
import {emailSettings} from './auth/email-outbox';
import {pushSettings} from './operations/push-config';
export function runtimeConfig(env:NodeJS.ProcessEnv=process.env){
 const config=loadConfig(env);
 if(config.NODE_ENV!=='production')return config;
 const errors:string[]=[];
 if(/replace|test-only|changeme|example|password|secret-with/i.test(config.JWT_SECRET)||new Set(config.JWT_SECRET).size<12)errors.push('JWT_SECRET must be a unique cryptographic secret');
 try{const u=new URL(env.REDIS_URL??'');if(!['redis:','rediss:'].includes(u.protocol))throw new Error();}catch{errors.push('REDIS_URL required');}
 if(!env.S3_BUCKET||!env.S3_REGION)errors.push('Private S3 bucket and region required');
 if(env.S3_ENDPOINT)try{const u=new URL(env.S3_ENDPOINT);if(u.protocol!=='https:'||u.username||u.password)throw new Error();}catch{errors.push('S3_ENDPOINT must use HTTPS');}
 try{emailSettings(env);}catch{errors.push('Email webhook/outbox configuration required');}
 try{pushSettings(env);}catch{errors.push('Push webhook configuration required');}
 if(errors.length)throw new Error('Invalid production configuration: '+errors.join('; '));
 return config;
}
