import { Controller, Post, Body, UseGuards, Get, HttpCode, HttpStatus, Headers } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import {
  LoginDto,
  RefreshTokenDto,
  RegisterCandidateDto,
  RegisterPartyAdminDto,
  RegisterAgentDto,
  ActivateInvitationDto,
  ActivateAgentDto,
  ForgotPasswordDto,
  SetupAccountDto,
  ValidateResetTokenDto,
  ResetPasswordDto,
  ChangePasswordDto,
} from './dto/auth.dto';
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

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post('validate-setup-token')
  @HttpCode(HttpStatus.OK)
  validateSetupToken(@Body() dto: ValidateResetTokenDto) {
    return this.authService.validateSetupToken(dto.token);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('account-setup')
  @HttpCode(HttpStatus.OK)
  completeAccountSetup(@Body() dto: SetupAccountDto) {
    return this.authService.completeAccountSetup(dto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post('validate-reset-token')
  @HttpCode(HttpStatus.OK)
  async validateResetToken(@Body() dto: ValidateResetTokenDto) {
    return this.authService.validateResetToken(dto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  async changePassword(@CurrentUser() user: any, @Body() dto: ChangePasswordDto) {
    return this.authService.completeFirstPassword(user, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  async getMe(@CurrentUser() user: any) {
    return {
      id: user.id,
      email: user.email,
      username: user.username || null,
      fullName: user.fullName,
      role: user.role,
      status: user.status,
      mustChangePassword: Boolean(user.mustChangePassword || user.setupOnly),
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
