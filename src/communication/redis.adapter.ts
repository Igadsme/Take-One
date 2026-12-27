import {IoAdapter} from '@nestjs/platform-socket.io';
import {INestApplicationContext} from '@nestjs/common';
import {createAdapter} from '@socket.io/redis-adapter';
import {createClient} from 'redis';
import {ServerOptions} from 'socket.io';
export class RedisIoAdapter extends IoAdapter {
 private pub?:ReturnType<typeof createClient>;private sub?:ReturnType<typeof createClient>;
 private adapter?:ReturnType<typeof createAdapter>;
 constructor(app:INestApplicationContext){super(app);}
 async connect(url:string){this.pub=createClient({url,socket:{connectTimeout:5000,reconnectStrategy:retries=>retries>5?false:Math.min(retries*250,2000)}});this.sub=this.pub.duplicate();for(const client of [this.pub,this.sub])client.on('error',()=>undefined);try{await Promise.all([this.pub.connect(),this.sub.connect()]);this.adapter=createAdapter(this.pub,this.sub);}catch(e){for(const c of [this.pub,this.sub])if(c.isOpen)c.destroy();throw e;}}
 ready(){return !!this.pub?.isReady&&!!this.sub?.isReady;}
 createIOServer(port:number,options?:ServerOptions){const server=super.createIOServer(port,options);if(this.adapter)server.adapter(this.adapter);return server;}
 async dispose(){await Promise.allSettled([this.pub?.quit(),this.sub?.quit()]);await super.dispose();}
}
