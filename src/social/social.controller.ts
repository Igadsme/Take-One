import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ArrayMaxSize, ValidateIf, IsIn, Max, IsISO8601, IsArray, IsBoolean, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import { SocialService } from './social.service';

class ProfileDto {
 @ValidateIf((_,v)=>v!==undefined) @IsString() @MinLength(1) @MaxLength(100) displayName?:string;
 @ValidateIf((_,v)=>v!==undefined) @IsString() @MaxLength(500) bio?:string;
 @ValidateIf((_,v)=>v!==undefined) @IsArray() @ArrayMaxSize(20) @IsString({each:true}) @MaxLength(60,{each:true}) interests?:string[];
 @ValidateIf((_,v)=>v!==undefined) @IsString() @MaxLength(64) timezone?:string;
 @ValidateIf((_,v)=>v!==undefined) @IsInt() @Min(1) @Max(250) radiusKm?:number;
 @ValidateIf((_,v)=>v!==undefined) @IsBoolean() isIncognito?:boolean;
 @ValidateIf((_,v)=>v!==undefined) @IsIn(['friends_and_discovery','friends','private']) visibility?:string;
}
class DuoDto { @IsUUID() inviteeId!: string; @IsString() @MinLength(1) @MaxLength(80) name!: string; }

class AvailabilityDto { @IsOptional() @IsISO8601() from?: string; @IsOptional() @IsISO8601() until?: string; @IsOptional() @IsString() @MaxLength(32) regionCode?: string; }
class DuoUpdateDto { @IsString() @MinLength(1) @MaxLength(80) name!: string; @IsOptional() @IsString() @MaxLength(500) description?: string; @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({each:true}) @MaxLength(60,{each:true}) interests?: string[];}
@UseGuards(AuthGuard)
@Controller('api/v1')
export class SocialController {
  constructor(private readonly social: SocialService) {}
  @Get('users/me') me(@Req() req: {user:{userId:string}}) { return this.social.currentUser(req.user.userId); }
  @Patch('profiles/me') updateProfile(@Req() req: {user:{userId:string}}, @Body() dto: ProfileDto) { return this.social.updateProfile(req.user.userId, dto); }
  @Get('profiles/:username') profile(@Req() req: {user:{userId:string}}, @Param('username') username: string) { return this.social.profileByUsername(req.user.userId, username); }
  @Get('users/search/:query') search(@Req() req: {user:{userId:string}}, @Param('query') query: string) { return this.social.searchUsers(req.user.userId, query); }
  @Post('friends/:userId') requestFriend(@Req() req: {user:{userId:string}}, @Param('userId',ParseUUIDPipe) userId: string) { return this.social.sendFriendRequest(req.user.userId, userId); }
  @Post('friends/requests/:id/accept') acceptFriend(@Req() req: {user:{userId:string}}, @Param('id',ParseUUIDPipe) id: string) { return this.social.respondFriendRequest(req.user.userId, id, true); }
  @Post('friends/requests/:id/decline') declineFriend(@Req() req: {user:{userId:string}}, @Param('id',ParseUUIDPipe) id: string) { return this.social.respondFriendRequest(req.user.userId, id, false); }
  @Get('friends/requests') requests(@Req() req: {user:{userId:string}}) { return this.social.listRequests(req.user.userId); }
  @Delete('friends/:id') remove(@Req() req:{user:{userId:string}},@Param('id',ParseUUIDPipe) id:string) {return this.social.removeFriend(req.user.userId,id);}
  @Get('friends') friends(@Req() req: {user:{userId:string}}) { return this.social.friends(req.user.userId); }
  @Get('duos') duos(@Req() req:{user:{userId:string}}){return this.social.listDuos(req.user.userId);}
  @Patch('duos/:id') updateDuo(@Req() req:{user:{userId:string}},@Param('id',ParseUUIDPipe) id:string,@Body() dto:DuoUpdateDto){return this.social.updateDuo(req.user.userId,id,dto.name,dto.description,dto.interests);}
  @Post('duos/:id/select') select(@Req() req:{user:{userId:string}},@Param('id',ParseUUIDPipe) id:string){return this.social.selectDuo(req.user.userId,id);}
  @Patch('duos/:id/availability') availability(@Req() req:{user:{userId:string}},@Param('id',ParseUUIDPipe) id:string,@Body() dto:AvailabilityDto){return this.social.availability(req.user.userId,id,dto.from?new Date(dto.from):null,dto.until?new Date(dto.until):null,dto.regionCode);}
  @Post('duos') createDuo(@Req() req: {user:{userId:string}}, @Body() dto: DuoDto) { return this.social.createDuo(req.user.userId, dto.inviteeId, dto.name); }
  @Post('duos/:id/accept') acceptDuo(@Req() req: {user:{userId:string}}, @Param('id',ParseUUIDPipe) id: string) { return this.social.acceptDuo(req.user.userId, id); }
  @Post('duos/:id/dissolve') dissolveDuo(@Req() req: {user:{userId:string}}, @Param('id',ParseUUIDPipe) id: string) { return this.social.dissolveDuo(req.user.userId, id); }
}
