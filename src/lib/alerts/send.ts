/**
 * Sends alert emails with Amazon SES. Off until ALERT_FROM_EMAIL is set to an address (or domain)
 * verified in SES, and the server's role is allowed ses:SendEmail. While the account is in the
 * SES sandbox, mail only reaches verified addresses.
 */
import { SendEmailCommand, SESv2Client } from "@aws-sdk/client-sesv2";

let client: SESv2Client | undefined;

export function alertSender(): string | null {
  return process.env.ALERT_FROM_EMAIL?.trim() || null;
}

/** Send one raw MIME message. Throws with SES's message on failure. */
export async function sendRawEmail(raw: string): Promise<void> {
  client ??= new SESv2Client({ region: process.env.ALERT_EMAIL_REGION || process.env.AWS_REGION || "us-east-2" });
  await client.send(new SendEmailCommand({ Content: { Raw: { Data: new TextEncoder().encode(raw) } } }));
}
