import 'reflect-metadata';
import {NestFactory} from '@nestjs/core';
import {writeFileSync,mkdirSync} from 'node:fs';
import {AppModule} from './app.module';
import {openApi} from './openapi';
async function run(){
 const app=await NestFactory.create(AppModule,{logger:false,abortOnError:false});
 try{mkdirSync('dist',{recursive:true});writeFileSync('dist/openapi.json',JSON.stringify(openApi(app),null,2)+'\n');}
 finally{await app.close();}
}
void run().catch(()=>{process.exitCode=1;});
