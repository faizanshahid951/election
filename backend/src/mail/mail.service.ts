import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';

export type PasswordResetMail = {
  to: string;
  fullName: string;
  resetUrl: string;
  expiresMinutes: number;
};

export type PasswordResetSendResult = {
  delivered: boolean;
  provider: 'resend' | 'smtp' | 'none';
  error?: string;
  messageId?: string;
  deliveredTo?: string;
  redirected?: boolean;
};

export type WelcomeAccountRole = 'candidate' | 'polling_agent' | 'party_admin';

export type AccountWelcomeMail = {
  to: string;
  fullName: string;
  username: string;
  setupUrl: string;
  expiresHours: number;
  role?: WelcomeAccountRole;
};

export type CandidateWelcomeMail = AccountWelcomeMail;

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private transporter: { sendMail: (opts: unknown) => Promise<unknown> } | null = null;
  private transporterReady: Promise<void>;
  private resend: Resend | null = null;

  constructor(private config: ConfigService) {
    const apiKey = this.config.get<string>('RESEND_API_KEY');
    if (apiKey) {
      this.resend = new Resend(apiKey);
    } else {
      this.logger.warn('RESEND_API_KEY is not set. Password reset emails require Resend or SMTP configuration.');
    }
    this.transporterReady = this.initSmtpTransporter();
  }

  private async initSmtpTransporter() {
    if (this.resend) return;
    const host = this.config.get<string>('SMTP_HOST');
    if (!host) return;
    try {
      const nodemailer = await import('nodemailer');
      this.transporter = nodemailer.createTransport({
        host,
        port: Number(this.config.get<string>('SMTP_PORT') || 587),
        secure: this.config.get<string>('SMTP_SECURE') === 'true',
        auth:
          this.config.get<string>('SMTP_USER') && this.config.get<string>('SMTP_PASS')
            ? {
                user: this.config.get<string>('SMTP_USER'),
                pass: this.config.get<string>('SMTP_PASS'),
              }
            : undefined,
      });
    } catch (err) {
      this.logger.error('Failed to load nodemailer for SMTP fallback.');
      void err;
    }
  }

  appPublicUrl(): string {
    const url =
      this.config.get<string>('APP_URL') ||
      this.config.get<string>('APP_PUBLIC_URL') ||
      'http://localhost:8443';
    return url.replace(/\/$/, '');
  }

  /**
   * Resend's onboarding sender can only deliver to the account owner's mailbox.
   * In non-production, RESEND_TEST_TO redirects delivery so unique candidate addresses
   * can still prove live Resend sends. Production always uses the account email.
   */
  private resolveRecipient(intended: string): { to: string; redirected: boolean } {
    const nodeEnv = this.config.get<string>('NODE_ENV') || 'development';
    const sandboxTo = this.config.get<string>('RESEND_TEST_TO')?.trim();
    if (nodeEnv !== 'production' && sandboxTo && sandboxTo.toLowerCase() !== intended.toLowerCase()) {
      this.logger.warn(
        `Development mail for ${intended} is being sent to ${sandboxTo}. RESEND_TEST_TO is set and the sender is not a verified production domain.`,
      );
      return { to: sandboxTo, redirected: true };
    }
    return { to: intended, redirected: false };
  }

  private resendFromAddress(): string | null {
    return (
      this.config.get<string>('RESEND_FROM')?.trim() ||
      this.config.get<string>('MAIL_FROM')?.trim() ||
      null
    );
  }

  async sendAccountWelcome(payload: AccountWelcomeMail): Promise<PasswordResetSendResult> {
    const { subject, text, html } = this.buildWelcomeTemplates(payload);
    return this.dispatch({ to: payload.to, subject, text, html });
  }

  async sendCandidateWelcome(payload: CandidateWelcomeMail): Promise<PasswordResetSendResult> {
    return this.sendAccountWelcome({ ...payload, role: payload.role || 'candidate' });
  }

  async sendPasswordReset(payload: PasswordResetMail): Promise<PasswordResetSendResult> {
    const { subject, text, html } = this.buildTemplates(payload);
    return this.dispatch({ to: payload.to, subject, text, html });
  }

  private async dispatch(message: { to: string; subject: string; text: string; html: string }): Promise<PasswordResetSendResult> {
    await this.transporterReady;
    const { subject, text, html } = message;
    const recipient = this.resolveRecipient(message.to);
    const to = recipient.to;

    if (this.resend) {
      const from = this.resendFromAddress();
      if (!from) {
        const msg = 'RESEND_FROM or MAIL_FROM is not set. Cannot send email via Resend.';
        this.logger.error(msg);
        return { delivered: false, provider: 'resend', error: msg, deliveredTo: to, redirected: recipient.redirected };
      }
      try {
        const { data, error } = await this.resend.emails.send({
          from,
          to,
          subject,
          text,
          html,
        });
        if (error) {
          this.logger.error(`Resend delivery failed for ${to}: ${error.name} — ${error.message}`);
          return { delivered: false, provider: 'resend', error: error.message, deliveredTo: to, redirected: recipient.redirected };
        }
        return { delivered: true, provider: 'resend', messageId: data?.id, deliveredTo: to, redirected: recipient.redirected };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Resend request failed';
        this.logger.error(`Resend delivery failed for ${to}: ${msg}`);
        return { delivered: false, provider: 'resend', error: msg, deliveredTo: to, redirected: recipient.redirected };
      }
    }

    if (this.transporter) {
      const from = this.config.get<string>('SMTP_FROM') || 'Election Command <no-reply@electioncommand.local>';
      try {
        await this.transporter.sendMail({
          from,
          to,
          subject,
          text,
          html,
        });
        return { delivered: true, provider: 'smtp' };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'SMTP send failed';
        this.logger.error(`SMTP send failed: ${msg}`);
        return { delivered: false, provider: 'smtp', error: msg };
      }
    }

    const devLog = this.config.get<string>('MAIL_DEV_LOG_RESET_URL') === 'true';
    const nodeEnv = this.config.get<string>('NODE_ENV') || 'development';
    if (devLog && nodeEnv !== 'production') {
      this.logger.warn(
        `Email NOT sent (no provider). Dev log enabled for ${to}. Configure RESEND_API_KEY and RESEND_FROM.`,
      );
      return { delivered: false, provider: 'none', error: 'No mail provider; dev log only' };
    }

    this.logger.error(
      'Email NOT sent: configure RESEND_API_KEY + RESEND_FROM, or SMTP_HOST, or MAIL_DEV_LOG_RESET_URL=true in development.',
    );
    return { delivered: false, provider: 'none', error: 'Mail provider not configured' };
  }

  private buildWelcomeTemplates(payload: AccountWelcomeMail) {
    const role = payload.role || 'candidate';
    const copy = {
      candidate: {
        subject: 'Your Election Command candidate account',
        title: 'Candidate account created',
        intro: 'A Party Admin created an Election Command candidate account for you.',
        contact: 'Party Admin',
      },
      polling_agent: {
        subject: 'Your Election Command polling agent account',
        title: 'Polling agent account created',
        intro: 'A Candidate created an Election Command polling agent account for you.',
        contact: 'Candidate',
      },
      party_admin: {
        subject: 'Your Election Command Party Admin account',
        title: 'Party Admin account created',
        intro: 'A Super Admin created an Election Command Party Admin account for you.',
        contact: 'Super Administrator',
      },
    }[role];
    const subject = copy.subject;
    const text = [
      `Hello ${payload.fullName},`,
      '',
      copy.intro,
      '',
      `Username: ${payload.username}`,
      '',
      `Set your password (expires in ${payload.expiresHours} hours, one use):`,
      payload.setupUrl,
      '',
      'This link does not include a password. It can be used once.',
      '',
      `If you did not expect this message, contact your ${copy.contact} and do not sign in.`,
      '',
      '— Election Command',
    ].join('\n');
    const html = `
      <div style="font-family:system-ui,sans-serif;line-height:1.5;color:#1c3842;max-width:560px">
        <p style="margin:0 0 8px"><strong style="color:#0b5c4a">Election Command</strong></p>
        <h1 style="font-size:20px;margin:0 0 12px">${this.escapeHtml(copy.title)}</h1>
        <p>Hello ${this.escapeHtml(payload.fullName)},</p>
        <p>${this.escapeHtml(copy.intro)}</p>
        <p><strong>Username:</strong> ${this.escapeHtml(payload.username)}</p>
        <p style="margin:24px 0">
          <a href="${this.escapeHtml(payload.setupUrl)}"
             style="display:inline-block;padding:12px 18px;background:#0b9275;color:#fff;text-decoration:none;border-radius:8px;font-weight:600">
            Set your password
          </a>
        </p>
        <p style="font-size:13px;color:#506971">This link expires in ${payload.expiresHours} hours and can be used once. It does not contain a password.</p>
      </div>`;
    return { subject, text, html };
  }

  private buildTemplates(payload: PasswordResetMail) {
    const subject = 'Reset your Election Command password';
    const text = [
      `Hello ${payload.fullName},`,
      '',
      'We received a request to reset the password for your Election Command account.',
      '',
      `Reset your password (expires in ${payload.expiresMinutes} minutes):`,
      payload.resetUrl,
      '',
      'If you did not request this, you can ignore this email. Your password will not change.',
      '',
      '— Election Command',
    ].join('\n');
    const html = `
      <div style="font-family:system-ui,sans-serif;line-height:1.5;color:#1c3842;max-width:560px">
        <p style="margin:0 0 8px"><strong style="color:#0b5c4a">Election Command</strong></p>
        <h1 style="font-size:20px;margin:0 0 12px">Password reset request</h1>
        <p>Hello ${this.escapeHtml(payload.fullName)},</p>
        <p>We received a request to reset the password for your Election Command account.</p>
        <p style="margin:24px 0">
          <a href="${this.escapeHtml(payload.resetUrl)}"
             style="display:inline-block;padding:12px 18px;background:#0b9275;color:#fff;text-decoration:none;border-radius:8px;font-weight:600">
            Reset password
          </a>
        </p>
        <p style="font-size:13px;color:#506971">This link expires in ${payload.expiresMinutes} minutes. If you did not request a reset, ignore this email.</p>
      </div>`;
    return { subject, text, html };
  }

  private escapeHtml(value: string) {
    return value
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }
}