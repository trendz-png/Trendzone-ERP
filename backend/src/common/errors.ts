import { ArgumentsHost, Catch, HttpStatus } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';

/** Turns database constraint violations into client errors without leaking SQL details. */
@Catch()
export class DatabaseErrorFilter extends BaseExceptionFilter {
  catch(exception: any, host: ArgumentsHost) {
    const mapped: Record<string, [number, string]> = {
      '23505': [HttpStatus.CONFLICT, 'A record with these details already exists'],
      '23503': [HttpStatus.BAD_REQUEST, 'A referenced record does not exist or is still in use'],
      '23514': [HttpStatus.BAD_REQUEST, 'A value breaks a data rule'],
      '22P02': [HttpStatus.BAD_REQUEST, 'Invalid identifier or value'],
      '22008': [HttpStatus.BAD_REQUEST, 'Invalid date'],
      '22003': [HttpStatus.BAD_REQUEST, 'Number is out of range'],
    };
    const match = typeof exception?.code === 'string' ? mapped[exception.code] : undefined;
    if (!match) return super.catch(exception, host);
    host.switchToHttp().getResponse().status(match[0]).json({ statusCode: match[0], message: match[1] });
  }
}
