import { Controller, Post, Body, UseGuards, Get, HttpCode, HttpStatus, Headers, Req, Res, UnauthorizedException } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import {
  LoginDto,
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
import { ABSOLUTE_SESSION_MS, sessionDeadlines } from './session-policy';
import {
  REFRESH_COOKIE,
  assertCsrf,
  clearSessionCookies,
  newCsrfToken,
  readCookie,
  setSessionCookies,
} from './session-cookie';

@Controller('auth')
export class AuthController {
  constructor(private authService: AuthService) {}

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Req() req: Request, @Body() loginDto: LoginDto, @Res({ passthrough: true }) res: Response) {
    return this.presentSession(res, await this.authService.login(loginDto, this.requestMeta(req)));
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    assertCsrf(req);
    const refreshToken = readCookie(req.headers.cookie, REFRESH_COOKIE);
    if (!refreshToken) {
      clearSessionCookies(res);
      throw new UnauthorizedException('Invalid or expired refresh token.');
    }
    try {
      return this.presentSession(res, await this.authService.refreshToken(refreshToken));
    } catch (error) {
      const status = (error as { getStatus?: () => number })?.getStatus?.();
      if (status !== 409) clearSessionCookies(res);
      throw error;
    }
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('authorization') authorization?: string) {
    assertCsrf(req);
    const result = await this.authService.logoutRequest(authorization, readCookie(req.headers.cookie, REFRESH_COOKIE) || undefined, this.requestMeta(req));
    clearSessionCookies(res);
    return result;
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

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 40, ttl: 60000 } })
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
  @Throttle({ default: { limit: 40, ttl: 60000 } })
  @Post('activate-party-admin')
  @HttpCode(HttpStatus.OK)
  async activatePartyAdmin(@Body() dto: ActivateInvitationDto) {
    return this.authService.activatePartyAdmin(dto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 40, ttl: 60000 } })
  @Post('activate-candidate')
  @HttpCode(HttpStatus.OK)
  async activateCandidate(@Body() dto: ActivateInvitationDto) {
    return this.authService.activateCandidate(dto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 40, ttl: 60000 } })
  @Post('activate-agent')
  @HttpCode(HttpStatus.OK)
  async activateAgent(@Body() dto: ActivateAgentDto) {
    return this.authService.activateAgent(dto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Post('validate-setup-token')
  @HttpCode(HttpStatus.OK)
  validateSetupToken(@Body() dto: ValidateResetTokenDto) {
    return this.authService.validateSetupToken(dto.token);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 40, ttl: 60000 } })
  @Post('account-setup')
  @HttpCode(HttpStatus.OK)
  completeAccountSetup(@Body() dto: SetupAccountDto) {
    return this.authService.completeAccountSetup(dto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Post('validate-reset-token')
  @HttpCode(HttpStatus.OK)
  async validateResetToken(@Body() dto: ValidateResetTokenDto) {
    return this.authService.validateResetToken(dto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 40, ttl: 60000 } })
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 40, ttl: 60000 } })
  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  async changePassword(@CurrentUser() user: any, @Body() dto: ChangePasswordDto, @Res({ passthrough: true }) res: Response) {
    return this.presentSession(res, await this.authService.completeFirstPassword(user, dto));
  }

  @UseGuards(JwtAuthGuard)
  @Post('activity')
  @HttpCode(HttpStatus.OK)
  recordActivity(@CurrentUser() user: any) {
    return this.authService.recordActivity(user.id);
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
      phone: user.phone || null,
      lastLoginAt: user.lastLoginAt ? new Date(user.lastLoginAt).toISOString() : null,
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
      session: sessionDeadlines(user),
    };
  }

  private requestMeta(req: Request) {
    const agent = req.headers['user-agent'];
    return {
      ip: (req.ip || '').slice(0, 64),
      userAgent: typeof agent === 'string' ? agent.slice(0, 300) : '',
    };
  }

  private presentSession(res: Response, result: any) {
    if (!result?.refreshToken) {
      clearSessionCookies(res);
      return result;
    }
    const absoluteExpiresAt = result.session?.absoluteExpiresAt;
    const maxAgeMs = absoluteExpiresAt
      ? Math.max(0, new Date(absoluteExpiresAt).getTime() - Date.now())
      : ABSOLUTE_SESSION_MS;
    const csrfToken = newCsrfToken();
    setSessionCookies(res, result.refreshToken, csrfToken, maxAgeMs);
    const { refreshToken, ...rest } = result;
    void refreshToken;
    return { ...rest, csrfToken };
  }
}
