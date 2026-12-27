import {readFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {INestApplication} from '@nestjs/common';
import {DocumentBuilder, OpenAPIObject, SwaggerModule} from '@nestjs/swagger';
export function openApi(app:INestApplication):OpenAPIObject{
 const schemaPath=join(__dirname,'response-schemas.json');
 const responses=existsSync(schemaPath)?JSON.parse(readFileSync(schemaPath,'utf8')) as Record<string,Record<string,unknown>>:{};
 const doc=SwaggerModule.createDocument(app,new DocumentBuilder().setTitle('TAKE ONE API').setVersion('1.0').setDescription('Authenticated, consent-driven social backend. See docs/FRONTEND_HANDOFF.md for domain and Socket.IO contracts.').addBearerAuth().build());
 doc.components??={};doc.components.schemas??={};
 doc.components.schemas.ProblemDetails={type:'object',required:['type','title','status','instance','code'],properties:{type:{type:'string'},title:{type:'string'},status:{type:'integer'},detail:{type:'string'},instance:{type:'string'},code:{type:'string'}}};
 for(const path of Object.values(doc.paths))for(const op of [path?.get,path?.post,path?.put,path?.patch,path?.delete]){
  if(!op)continue;
  const inferred=op.operationId?responses[op.operationId]:undefined;
  for(const [status,entry] of Object.entries(op.responses)){
   if(!entry||!status.startsWith('2')||'$ref' in entry)continue;
   entry.description||='Successful response';
   if(!entry.content&&inferred){entry.content=op.operationId==='ActivityController_calendar'?{'text/calendar':{schema:{type:'string'}}}:{'application/json':{schema:inferred}};}
  }
  for(const [status,description] of Object.entries({'400':'Invalid request','403':'Forbidden','404':'Unavailable resource','409':'Conflict','429':'Rate limited','503':'Service unavailable',...(op.security?.length?{'401':'Authentication required'}:{})})){
   op.responses[status]??={description,content:{'application/problem+json':{schema:{$ref:'#/components/schemas/ProblemDetails'}}}};
  }
 }
 return doc;
}
