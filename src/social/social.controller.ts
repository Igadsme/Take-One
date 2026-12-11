import { Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { IsArray, IsBoolean, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import { SocialService } from './social.service';

class ProfileDto { @IsOptional() @IsString() @MinLength(1) @MaxLength(100) displayName?: string; @IsOptional() @IsString() @MaxLength(500) bio?: string; @IsOptional() @IsArray() @IsString({ each: true }) interests?: string[]; @IsOptional() @IsString() timezone?: string; @IsOptional() @IsInt() @Min(1) radiusKm?: number; @IsOptional() @IsBoolean() isIncognito?: boolean; @IsOptional() @IsString() visibility?: string; }
class DuoDto { @IsUUID() inviteeId!: string; @IsString() @MinLength(1) @MaxLength(80) name!: string; }

@UseGuards(AuthGuard)
@Controller('api/v1')
export class SocialController {
  constructor(private readonly social: SocialService) {}
  @Get('users/me') me(@Req() req: any) { return this.social.currentUser(req.user.userId); }
  @Patch('profiles/me') updateProfile(@Req() req: any, @Body() dto: ProfileDto) { return this.social.updateProfile(req.user.userId, dto); }
  @Get('profiles/:username') profile(@Req() req: any, @Param('username') username: string) { return this.social.profileByUsername(req.user.userId, username); }
  @Get('users/search/:query') search(@Req() req: any, @Param('query') query: string) { return this.social.searchUsers(req.user.userId, query); }
  @Post('friends/:userId') requestFriend(@Req() req: any, @Param('userId') userId: string) { return this.social.sendFriendRequest(req.user.userId, userId); }
  @Post('friends/requests/:id/accept') acceptFriend(@Req() req: any, @Param('id') id: string) { return this.social.respondFriendRequest(req.user.userId, id, true); }
  @Post('friends/requests/:id/decline') declineFriend(@Req() req: any, @Param('id') id: string) { return this.social.respondFriendRequest(req.user.userId, id, false); }
  @Get('friends') friends(@Req() req: any) { return this.social.friends(req.user.userId); }
  @Post('duos') createDuo(@Req() req: any, @Body() dto: DuoDto) { return this.social.createDuo(req.user.userId, dto.inviteeId, dto.name); }
  @Post('duos/:id/accept') acceptDuo(@Req() req: any, @Param('id') id: string) { return this.social.acceptDuo(req.user.userId, id); }
  @Post('duos/:id/dissolve') dissolveDuo(@Req() req: any, @Param('id') id: string) { return this.social.dissolveDuo(req.user.userId, id); }
}
