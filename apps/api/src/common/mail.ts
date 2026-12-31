import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createTransport } from 'nodemailer';
import { config } from '../config';

/** `outbox` writes messages to a local folder so development needs no mail provider. */
export async function sendMail(to: string, subject: string, text: string): Promise<void> {
  const message = { from: config.mailFrom, to, subject, text };
  if (config.mailTransport === 'smtp') {
    await createTransport(config.smtpUrl).sendMail(message);
    return;
  }
  await mkdir(config.outboxDir, { recursive: true });
  await writeFile(join(config.outboxDir, `${Date.now()}-${randomUUID()}.json`), JSON.stringify(message, null, 2));
}
