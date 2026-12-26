import {IoAdapter} from '@nestjs/platform-socket.io';
import {INestApplicationContext} from '@nestjs/common';
import {createAdapter} from '@socket.io/redis-adapter';
import {createClient} from 'redis';
import {ServerOptions} from 'socket.io';
export class RedisIoAdapter extends IoAdapter {
 private pub?:ReturnType<typeof createClient>;private sub?:ReturnType<typeof createClient>;
 private adapter?:ReturnType<typeof createAdapter>;
 constructor(app:INestApplicationContext){super(app);}
 async connect(url:string){this.pub=createClient({url});this.sub=this.pub.duplicate();for(const client of [this.pub,this.sub])client.on('error',()=>undefined);await Promise.all([this.pub.connect(),this.sub.connect()]);this.adapter=createAdapter(this.pub,this.sub);}
 createIOServer(port:number,options?:ServerOptions){const server=super.createIOServer(port,options);if(this.adapter)server.adapter(this.adapter);return server;}
 async dispose(){await Promise.allSettled([this.pub?.quit(),this.sub?.quit()]);await super.dispose();}
}
