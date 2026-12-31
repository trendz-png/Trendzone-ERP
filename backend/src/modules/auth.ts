import { BadRequestException, Body, Controller, Get, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { config } from '../config';
import { CurrentUser, Public, SelfService, SESSION_COOKIE, sha256, User } from '../common/access';
import { audit } from '../common/audit';
import { hashPassword, matchTotp, newTotpSecret, verifyPassword } from '../common/crypto';
import { one, pool, tx } from '../common/db';
import { sendMail } from '../common/mail';
import { decryptSecret, encryptSecret } from '../common/secrets';
import { Text } from '../common/validation';

class LoginDto {
  @Text() email: string;
  @IsString() @MaxLength(200) password: string;
  @IsOptional() @Matches(/^\d{6}$/) otp?: string;
}
class CodeDto {
  @Matches(/^\d{6}$/) otp: string;
}
class PasswordDto {
  @IsString() @MaxLength(200) currentPassword: string;
  @IsString() @MinLength(12) @MaxLength(200)
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/, { message: 'Password must include uppercase, lowercase, and a number' })
  newPassword: string;
}

class ForgotDto {
  @IsEmail() email: string;
}
class ResetDto {
  @IsString() @MinLength(20) @MaxLength(200) token: string;
  @IsString() @MinLength(12) @MaxLength(200)
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/, { message: 'Password must include uppercase, lowercase, and a number' })
  newPassword: string;
}

// Compared against when the email is unknown so response time does not reveal accounts.
const dummyHash = hashPassword(randomBytes(16).toString('hex'));

@Controller('auth')
export class AuthController {
  @Public()
  @Throttle({ default: { ttl: 60_000, limit: config.production ? 10 : 200 } })
  @Post('login')
  async login(@Body() body: LoginDto, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const meta = { ip: request.ip, userAgent: request.headers['user-agent'] };
    const user = await one(pool, `SELECT * FROM users WHERE lower(email) = lower($1)`, [body.email]);
    const valid = await verifyPassword(body.password, user?.password_hash ?? (await dummyHash));
    const fail = async (reason: string) => {
      await audit(pool, { id: user?.id ?? null, email: body.email }, 'auth.login', 'user', user?.id ?? null, 'failed', reason, undefined, meta);
      throw new UnauthorizedException('Sign-in failed. Check your email, password and code.');
    };
    if (!user || !user.is_active) return fail('unknown or inactive account');
    if (user.locked_until && user.locked_until > new Date()) return fail('account locked');

    let step: number | undefined;
    if (valid && user.mfa_enabled) {
      if (!body.otp) return { mfaRequired: true };
      step = matchTotp(await decryptSecret(user.mfa_secret, user.id), body.otp);
      if (step !== undefined && user.mfa_last_step !== null && step <= Number(user.mfa_last_step)) step = undefined;
    }
    if (!valid || (user.mfa_enabled && step === undefined)) {
      await pool.query(
        `UPDATE users SET failed_attempts = failed_attempts + 1,
           locked_until = CASE WHEN failed_attempts + 1 >= 5 THEN now() + interval '15 minutes' END WHERE id = $1`, [user.id]);
      return fail(valid ? 'invalid code' : 'invalid password');
    }

    const token = randomBytes(32).toString('base64url');
    await tx(async (db) => {
      await db.query(`UPDATE users SET failed_attempts = 0, locked_until = NULL, mfa_last_step = coalesce($2, mfa_last_step) WHERE id = $1`, [user.id, step ?? null]);
      await db.query(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2, now() + make_interval(hours => $3))`,
        [sha256(token), user.id, config.sessionHours]);
      await audit(db, user, 'auth.login', 'user', user.id, 'success', null, undefined, meta);
    });
    response.cookie(SESSION_COOKIE, token, {
      httpOnly: true, sameSite: 'strict', secure: config.production, path: '/', maxAge: config.sessionHours * 3_600_000,
    });
    return { mfaRequired: false };
  }

  /** Answers the same way whether or not the account exists. */
  @Public()
  @Throttle({ default: { ttl: 60_000, limit: config.production ? 5 : 200 } })
  @Post('forgot-password')
  async forgotPassword(@Body() body: ForgotDto, @Req() request: Request) {
    const meta = { ip: request.ip, userAgent: request.headers['user-agent'] };
    const user = await one(pool, `SELECT id, email FROM users WHERE lower(email) = lower($1) AND is_active`, [body.email]);
    if (user) {
      const recent = await one(pool,
        `SELECT count(*)::int AS count FROM password_reset_tokens WHERE user_id = $1 AND created_at > now() - interval '1 hour'`, [user.id]);
      if (recent.count < 3) {
        const token = randomBytes(32).toString('base64url');
        await tx(async (db) => {
          await db.query(`INSERT INTO password_reset_tokens (token_hash, user_id, expires_at) VALUES ($1,$2, now() + make_interval(mins => $3))`,
            [sha256(token), user.id, config.resetTokenMinutes]);
          await audit(db, user, 'auth.password_reset_requested', 'user', user.id, 'success', null, undefined, meta);
        });
        // The token travels in the URL fragment so it is not sent to servers or written to access logs.
        // Delivery is not awaited so response time does not reveal whether the account exists.
        void sendMail(user.email, 'Reset your TrendzOne password',
          `Open this link within ${config.resetTokenMinutes} minutes to set a new password:\n\n${config.webOrigin}/reset-password#${token}\n\nIf you did not ask for this, ignore the message.`)
          .catch((error) => console.error(`Password reset mail failed: ${error.message}`));
      }
    }
    return { ok: true };
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: config.production ? 5 : 200 } })
  @Post('reset-password')
  async resetPassword(@Body() body: ResetDto, @Req() request: Request) {
    const meta = { ip: request.ip, userAgent: request.headers['user-agent'] };
    const hash = await hashPassword(body.newPassword);
    await tx(async (db) => {
      const found = await one(db,
        `SELECT t.user_id, u.email FROM password_reset_tokens t JOIN users u ON u.id = t.user_id
          WHERE t.token_hash = $1 AND t.used_at IS NULL AND t.expires_at > now() AND u.is_active FOR UPDATE OF t`, [sha256(body.token)]);
      if (!found) throw new BadRequestException('This reset link is invalid or has expired. Request a new one.');
      await db.query(`UPDATE users SET password_hash = $2, must_change_password = false, failed_attempts = 0, locked_until = NULL WHERE id = $1`,
        [found.user_id, hash]);
      await db.query(`UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [found.user_id]);
      await db.query(`DELETE FROM sessions WHERE user_id = $1`, [found.user_id]);
      await audit(db, { id: found.user_id, email: found.email }, 'auth.password_reset', 'user', found.user_id, 'success', null, undefined, meta);
    });
    return { ok: true };
  }

  @SelfService()
  @Get('me')
  me(@User() user: CurrentUser) {
    const { sessionHash: _hidden, ...profile } = user;
    return profile;
  }

  @SelfService()
  @Post('logout')
  async logout(@User() user: CurrentUser, @Res({ passthrough: true }) response: Response) {
    await pool.query(`DELETE FROM sessions WHERE token_hash = $1`, [user.sessionHash]);
    await audit(pool, user, 'auth.logout', 'user', user.id);
    response.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  }

  @SelfService()
  @Post('password')
  async changePassword(@User() user: CurrentUser, @Body() body: PasswordDto) {
    const row = await one(pool, `SELECT password_hash FROM users WHERE id = $1`, [user.id]);
    if (!(await verifyPassword(body.currentPassword, row.password_hash))) throw new BadRequestException('Current password is incorrect');
    if (body.currentPassword === body.newPassword) throw new BadRequestException('Choose a different password');
    const hash = await hashPassword(body.newPassword);
    await tx(async (db) => {
      await db.query(`UPDATE users SET password_hash = $2, must_change_password = false WHERE id = $1`, [user.id, hash]);
      await db.query(`DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2`, [user.id, user.sessionHash]);
      await audit(db, user, 'auth.password_changed', 'user', user.id);
    });
    return { ok: true };
  }

  @SelfService()
  @Post('mfa/setup')
  async setupMfa(@User() user: CurrentUser) {
    if (user.mfaEnabled) throw new BadRequestException('Multi-factor authentication is already enabled');
    const secret = newTotpSecret();
    await pool.query(`UPDATE users SET mfa_secret = $2 WHERE id = $1`, [user.id, await encryptSecret(secret, user.id)]);
    return { secret, uri: `otpauth://totp/TrendzOne:${encodeURIComponent(user.email)}?secret=${secret}&issuer=TrendzOne` };
  }

  @SelfService()
  @Post('mfa/enable')
  async enableMfa(@User() user: CurrentUser, @Body() body: CodeDto) {
    const row = await one(pool, `SELECT mfa_secret FROM users WHERE id = $1`, [user.id]);
    const step = row.mfa_secret ? matchTotp(await decryptSecret(row.mfa_secret, user.id), body.otp) : undefined;
    if (step === undefined) throw new BadRequestException('The code is not valid');
    await tx(async (db) => {
      await db.query(`UPDATE users SET mfa_enabled = true, mfa_last_step = $2 WHERE id = $1`, [user.id, step]);
      await audit(db, user, 'auth.mfa_enabled', 'user', user.id);
    });
    return { ok: true };
  }
}
