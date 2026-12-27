import {Injectable} from '@nestjs/common';
@Injectable()
export class RuntimeState{
 redisReady?:()=>boolean;
 ready(){return !this.redisReady||this.redisReady();}
}
