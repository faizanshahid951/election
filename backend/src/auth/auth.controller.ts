import { Controller, Post, Body, UseGuards, Get, HttpCode, HttpStatus, Headers } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { LoginDto, RefreshTokenDto, RegisterCandidateDto, RegisterPartyAdminDto, RegisterAgentDto, ActivateInvitationDto, ActivateAgentDto } from './dto/auth.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { IsOptional, IsString } from 'class-validator';

class LogoutDto {
  @IsOptional()
  @IsString()
  refreshToken?: string;
}

@Controller('auth')
export class AuthController {
  constructor(private authService: AuthService) {}

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() loginDto: LoginDto) {
    return this.authService.login(loginDto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(@Body() dto: RefreshTokenDto) {
    return this.authService.refreshToken(dto);
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(@Body() dto: LogoutDto, @Headers('authorization') authorization?: string) {
    return this.authService.logoutRequest(authorization, dto?.refreshToken);
  }

  @Get('registration-elections')
  registrationElections() {
    return this.authService.registrationElections();
  }

  @Get('registration-parties')
  registrationParties() {
    return this.authService.registrationParties();
  }

  @Get('registration-contests')
  registrationContests() {
    return this.authService.registrationContests();
  }

  @Post('activate')
  @HttpCode(HttpStatus.OK)
  async activate(@Body() dto: ActivateInvitationDto) {
    return this.authService.activateAccount(dto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('register-agent')
  @HttpCode(HttpStatus.CREATED)
  async registerAgent(@Body() dto: RegisterAgentDto) {
    return this.authService.registerAgent(dto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('register-candidate')
  async registerCandidate(@Body() dto: RegisterCandidateDto) {
    return this.authService.registerCandidate(dto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('register-party-admin')
  @HttpCode(HttpStatus.CREATED)
  async registerPartyAdmin(@Body() dto: RegisterPartyAdminDto) {
    return this.authService.registerPartyAdmin(dto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('activate-party-admin')
  @HttpCode(HttpStatus.OK)
  async activatePartyAdmin(@Body() dto: ActivateInvitationDto) {
    return this.authService.activatePartyAdmin(dto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('activate-candidate')
  @HttpCode(HttpStatus.OK)
  async activateCandidate(@Body() dto: ActivateInvitationDto) {
    return this.authService.activateCandidate(dto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('activate-agent')
  @HttpCode(HttpStatus.OK)
  async activateAgent(@Body() dto: ActivateAgentDto) {
    return this.authService.activateAgent(dto);
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  async getMe(@CurrentUser() user: any) {
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      status: user.status,
      organizationId: user.organizationId,
      organization: user.organization
        ? {
            id: user.organization.id,
            name: user.organization.name,
            code: user.organization.code,
            status: user.organization.status,
          }
        : null,
      candidateProfile: user.candidateProfile
        ? {
            id: user.candidateProfile.id,
            assignedContestId: user.candidateProfile.assignedContestId,
            electoralSymbol: user.candidateProfile.electoralSymbol,
          }
        : null,
    };
  }
}
