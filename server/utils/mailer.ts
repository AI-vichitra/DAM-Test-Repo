import tls from "node:tls";
import net from "node:net";
import nodemailer from "nodemailer";
import { logPipelineEvent } from "./auditLogger";

export interface ShareInvitationOptions {
  sender: {
    id: string;
    name?: string;
    email: string;
    organizationId?: string;
    departmentId?: string;
  };
  files: Array<{
    id: string;
    name: string;
    type?: string;
    contentType?: string;
    size?: number;
  }>;
  recipients: Array<{
    email: string;
    role?: string;
  }>;
  req?: any;
}

export interface SmtpConfig {
  host: string;
  port: number;
  secure?: boolean;
  user?: string;
  pass?: string;
  from?: string;
}

/**
 * Creates or gets a Nodemailer transporter configured for Google Workspace or custom SMTP.
 */
export function getMailTransporter(config: SmtpConfig) {
  const cleanPass = config.pass ? config.pass.replace(/\s+/g, "").trim() : "";
  const isGmail =
    config.host === "smtp.gmail.com" ||
    config.host.toLowerCase().includes("gmail") ||
    (config.user && config.user.endsWith("@gmail.com"));

  if (isGmail) {
    return nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: {
        user: config.user,
        pass: cleanPass,
      },
    });
  }

  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure ?? config.port === 465,
    auth:
      config.user && cleanPass
        ? {
            user: config.user,
            pass: cleanPass,
          }
        : undefined,
    tls: {
      rejectUnauthorized: false,
    },
  });
}

/**
 * Low-level SMTP client using Node's standard net/tls modules for zero-dependency email dispatch.
 */
export async function sendRawSmtpEmail(
  config: SmtpConfig,
  mailOptions: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html?: string;
  }
): Promise<boolean> {
  return new Promise((resolve) => {
    const isTls = config.secure ?? (config.port === 465);
    const host = config.host;
    const port = config.port;

    let socket: net.Socket;
    let resolved = false;

    const finish = (success: boolean) => {
      if (!resolved) {
        resolved = true;
        resolve(success);
      }
    };

    const onConnect = () => {
      let step = 0;
      let buffer = "";

      const sendCmd = (cmd: string) => {
        if (!socket.destroyed) {
          socket.write(cmd + "\r\n");
        }
      };

      socket.on("data", (chunk) => {
        buffer += chunk.toString("utf8");
        const lines = buffer.split("\r\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (!line) continue;
          const code = parseInt(line.substring(0, 3), 10);

          if (step === 0 && code === 220) {
            step = 1;
            sendCmd(`EHLO ${host}`);
          } else if (step === 1 && code === 250) {
            if (config.user && config.pass) {
              step = 2;
              sendCmd("AUTH LOGIN");
            } else {
              step = 4;
              const envelopeMatch = mailOptions.from.match(/<([^>]+)>/);
              const envelopeFrom = envelopeMatch ? envelopeMatch[1] : mailOptions.from;
              sendCmd(`MAIL FROM:<${envelopeFrom}>`);
            }
          } else if (step === 2 && code === 334) {
            step = 3;
            sendCmd(Buffer.from(config.user || "").toString("base64"));
          } else if (step === 3 && code === 334) {
            step = 4;
            sendCmd(Buffer.from(config.pass || "").toString("base64"));
          } else if (step === 4 && (code === 235 || code === 250)) {
            step = 5;
            sendCmd(`RCPT TO:<${mailOptions.to}>`);
          } else if (step === 5 && code === 250) {
            step = 6;
            sendCmd("DATA");
          } else if (step === 6 && code === 354) {
            step = 7;
            const boundary = `----=_Part_DAM_${Date.now()}`;
            const mime = [
              `From: ${mailOptions.from}`,
              mailOptions.replyTo ? `Reply-To: ${mailOptions.replyTo}` : null,
              `To: ${mailOptions.to}`,
              `Subject: ${mailOptions.subject}`,
              `MIME-Version: 1.0`,
              `Content-Type: multipart/alternative; boundary="${boundary}"`,
              ``,
              `--${boundary}`,
              `Content-Type: text/plain; charset=UTF-8`,
              `Content-Transfer-Encoding: 7bit`,
              ``,
              mailOptions.text,
              ``,
              `--${boundary}`,
              `Content-Type: text/html; charset=UTF-8`,
              `Content-Transfer-Encoding: 7bit`,
              ``,
              mailOptions.html || mailOptions.text,
              ``,
              `--${boundary}--`,
              `.`
            ].filter(Boolean).join("\r\n");
            sendCmd(mime);
          } else if (step === 7 && code === 250) {
            step = 8;
            sendCmd("QUIT");
            finish(true);
            try { socket.end(); } catch {}
          }
        }
      });
    };

    try {
      if (isTls) {
        socket = tls.connect(port, host, { rejectUnauthorized: false }, onConnect);
      } else {
        socket = net.connect(port, host, onConnect);
      }

      socket.on("error", (err) => {
        console.warn(`[SMTP Mailer Notice] ${err.message}`);
        finish(false);
      });

      socket.setTimeout(6000, () => {
        try { socket.destroy(); } catch {}
        finish(false);
      });
    } catch (e: any) {
      console.warn(`[SMTP Dispatch Notice] ${e.message}`);
      finish(false);
    }
  });
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes === 0) return "Unknown size";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

/**
 * Utility to send email notifications over SMTP when DAM resources are shared with team members.
 */
export async function sendShareInvitationEmails(options: ShareInvitationOptions) {
  const { sender, files, recipients } = options;
  if (!recipients || !recipients.length || !files || !files.length) {
    return { sent: 0 };
  }

  const senderName = sender.name || sender.email;
  const fileNames = files.map((f) => f.name).join(", ");
  const fileCount = files.length;
  const itemLabel = fileCount === 1 ? `"${files[0].name}"` : `${fileCount} assets (${fileNames})`;

  const appBaseUrl = process.env.APP_BASE_URL
    || (options.req ? `${options.req.headers["x-forwarded-proto"] || "http"}://${options.req.headers.host}` : "http://localhost:3000");

  const smtpConfig: SmtpConfig = {
    host: process.env.SMTP_HOST || "mail.cogculture.agency",
    port: parseInt(process.env.SMTP_PORT || "465", 10),
    secure: process.env.SMTP_SECURE !== "false",
    user: process.env.SMTP_USER || process.env.SMTP_EMAIL || "notifications@cogculture.agency",
    pass: process.env.SMTP_PASS || process.env.SMTP_PASSWORD || "",
    from: process.env.SMTP_FROM || `DAM Resource Share <notifications@cogculture.agency>`,
  };

  const results = [];

  for (const recipient of recipients) {
    const recipientEmail = recipient.email.trim().toLowerCase();
    const isCogCultureAgency = recipientEmail.includes("cogculture.agency");
    const accessRole = recipient.role || "viewer";
    const accessUrl = `${appBaseUrl}/org/shared`;

    const emailSubject = `[DAM Resource Share] ${senderName} shared ${fileCount === 1 ? files[0].name : `${fileCount} resources`} with you`;
    
    // Build detailed file information breakdown
    const fileListDetailsText = files
      .map((f, idx) => `${idx + 1}. ${f.name} (${formatFileSize(f.size)}${f.contentType ? ` - ${f.contentType}` : ""})`)
      .join("\n");

    const fileListDetailsHtml = files
      .map(
        (f) => `
        <li style="margin-bottom: 8px; color: #e2e8f0; font-size: 14px;">
          <strong style="color: #818cf8;">${f.name}</strong> 
          <span style="color: #94a3b8; font-size: 12px;">(${formatFileSize(f.size)}${f.contentType ? ` &bull; ${f.contentType}` : ""})</span>
        </li>`
      )
      .join("");

    const emailTextBody = `Hello,

${senderName} (${sender.email}) has shared DAM resource(s) with you (${recipientEmail}):

Access Granted: ${accessRole.toUpperCase()}

Shared Resource Details:
${fileListDetailsText}

Access Shared Resource(s):
${accessUrl}

Best regards,
CogCulture Agency DAM Workspace`;

    const emailHtmlBody = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 620px; margin: 0 auto; padding: 24px; background-color: #0f172a; color: #f8fafc; border-radius: 16px; border: 1px solid #1e293b;">
        <div style="margin-bottom: 20px; text-align: center;">
          <h2 style="color: #6366f1; margin: 0 0 6px 0; font-size: 22px;">CogCulture Agency DAM</h2>
          <p style="color: #94a3b8; font-size: 13px; margin: 0;">Resource Sharing Notification</p>
        </div>
        <div style="background-color: #1e293b; padding: 20px; border-radius: 12px; margin-bottom: 24px; border: 1px solid #334155;">
          <p style="margin: 0 0 14px 0; font-size: 15px; line-height: 1.5;">
            <strong style="color: #f1f5f9;">${senderName}</strong> (<span style="color: #cbd5e1;">${sender.email}</span>) shared ${fileCount === 1 ? 'a resource' : `${fileCount} resources`} with you:
          </p>
          <ul style="margin: 0 0 16px 0; padding-left: 20px; background-color: #0f172a; padding: 14px 20px; border-radius: 8px; border-left: 4px solid #6366f1; list-style-type: square;">
            ${fileListDetailsHtml}
          </ul>
          <p style="margin: 10px 0 0 0; font-size: 13px; color: #94a3b8;">
            Access Role: <span style="color: #34d399; font-weight: 700; text-transform: uppercase;">${accessRole}</span>
          </p>
        </div>
        <div style="text-align: center; margin-bottom: 24px;">
          <a href="${accessUrl}" style="display: inline-block; background-color: #6366f1; color: #ffffff; text-decoration: none; padding: 13px 32px; border-radius: 10px; font-weight: 700; font-size: 14px; box-shadow: 0 4px 14px rgba(99, 102, 241, 0.4);">
            Access Shared Resource(s)
          </a>
        </div>
        <hr style="border: 0; border-top: 1px solid #334155; margin: 20px 0;" />
        <p style="font-size: 12px; color: #64748b; text-align: center; margin: 0;">
          Direct Link: <a href="${accessUrl}" style="color: #818cf8; word-break: break-all;">${accessUrl}</a>
        </p>
      </div>
    `;

    console.log(`[Share Mailer] Preparing SMTP dispatch for recipient: ${recipientEmail} from ${sender.email}`);

    let sentViaSmtp = false;
    const fromAddress = process.env.SMTP_FROM || `"${senderName} via DAM" <${smtpConfig.user}>`;
    const replyToAddress = `"${senderName}" <${sender.email}>`;

    try {
      if (smtpConfig.user && smtpConfig.pass) {
        const transporter = getMailTransporter(smtpConfig);
        await transporter.sendMail({
          from: fromAddress,
          replyTo: replyToAddress,
          to: recipientEmail,
          subject: emailSubject,
          text: emailTextBody,
          html: emailHtmlBody,
        });
        sentViaSmtp = true;
        console.log(`[Share Mailer] Sent resource sharing email to ${recipientEmail} via Nodemailer.`);
      } else {
        sentViaSmtp = await sendRawSmtpEmail(smtpConfig, {
          from: fromAddress,
          replyTo: replyToAddress,
          to: recipientEmail,
          subject: emailSubject,
          text: emailTextBody,
          html: emailHtmlBody,
        });
      }
    } catch (err: any) {
      console.warn(`[Share Mailer Error] Nodemailer failed: ${err.message}. Trying raw SMTP fallback...`);
      try {
        sentViaSmtp = await sendRawSmtpEmail(smtpConfig, {
          from: fromAddress,
          replyTo: replyToAddress,
          to: recipientEmail,
          subject: emailSubject,
          text: emailTextBody,
          html: emailHtmlBody,
        });
      } catch (e: any) {
        console.warn(`[Share Mailer Raw Fallback Error] ${e.message}`);
      }
    }

    // Log pipeline audit event
    if (sender.organizationId) {
      await logPipelineEvent({
        organizationId: sender.organizationId,
        departmentId: sender.departmentId || null,
        fileId: files[0].id,
        eventType: "resource_shared",
        stage: "stage_0",
        status: "info",
        details: {
          recipientEmail,
          isCogCultureAgency,
          senderEmail: sender.email,
          fileCount,
          fileNames,
          accessRole,
          sentViaSmtp,
        },
      }).catch(() => undefined);
    }

    results.push({ email: recipientEmail, sent: true, sentViaSmtp });
  }

  return { sent: results.length, results };
}

export interface OrgInviteEmailOptions {
  sender: { name?: string; email: string };
  organizationName: string;
  recipientEmail: string;
  inviteUrl: string;
  expiresAt?: Date;
  role?: string;
  departmentName?: string;
}

export interface OrgInviteEmailResult {
  sent: boolean;
  configured: boolean;
  error?: string;
}

function escapeMailHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatInviteRoleLabel(role?: string): string {
  const labels: Record<string, string> = {
    admin: "Organization Administrator",
    dept_head: "Department Head",
    team_lead: "Team Lead",
    team_member: "Team Member",
    guest: "Guest Collaborator",
    intern: "Guest Collaborator",
  };
  return role ? labels[role] || role : "Workspace Member";
}

export async function sendOrgInviteEmailDetailed(options: OrgInviteEmailOptions): Promise<OrgInviteEmailResult> {
  const { sender, organizationName, recipientEmail, inviteUrl, expiresAt, role, departmentName } = options;
  const senderName = (sender.name || sender.email.split("@")[0] || "Workspace Admin").trim();
  const safeSenderName = escapeMailHtml(senderName);
  const safeSenderEmail = escapeMailHtml(sender.email);
  const safeOrgName = escapeMailHtml(organizationName);
  const safeRecipientEmail = escapeMailHtml(recipientEmail);
  const safeInviteUrl = escapeMailHtml(inviteUrl);
  const roleLabel = formatInviteRoleLabel(role);
  const safeRoleLabel = escapeMailHtml(roleLabel);
  const cleanDept = departmentName && departmentName !== "global" ? departmentName.trim() : "";
  const safeDept = cleanDept ? escapeMailHtml(cleanDept) : "";

  const smtpHost = (process.env.SMTP_HOST || "smtp.gmail.com").trim();
  const smtpPort = Number(process.env.SMTP_PORT || 465);
  const smtpSecure = process.env.SMTP_SECURE !== "false";
  const smtpUser = (process.env.SMTP_USER || process.env.SMTP_EMAIL || "").trim();
  const smtpPass = (process.env.SMTP_PASS || process.env.SMTP_PASSWORD || "").replace(/\s+/g, "").trim();

  if (!smtpUser || !smtpPass) {
    console.warn(`[Org Invite Mailer] SMTP credentials not configured (SMTP_USER/SMTP_PASS in .env).`);
    return {
      sent: false,
      configured: false,
      error: "SMTP credentials (SMTP_USER and SMTP_PASS) are not configured in .env.",
    };
  }

  const smtpConfig: SmtpConfig = {
    host: smtpHost,
    port: smtpPort,
    secure: smtpSecure,
    user: smtpUser,
    pass: smtpPass,
  };

  // Use onboarded user's identity dynamically
  const fromAddress = process.env.SMTP_FROM || `"DAM Portal — ${organizationName}" <${smtpUser}>`;
  const replyToAddress = `"${senderName}" <${sender.email}>`;
  const formattedExpiry = expiresAt
    ? expiresAt.toLocaleString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "UTC",
        timeZoneName: "short",
      })
    : "7 days from issue";
  const safeExpiry = escapeMailHtml(formattedExpiry);

  const emailSubject = `Invitation to join ${organizationName} on DAM Portal`;
  const emailTextBody = `DAM PORTAL — WORKSPACE INVITATION

Dear Colleague,

${senderName} (${sender.email}) has invited you to join the ${organizationName} workspace on DAM Portal, our centralized Digital Asset Management platform.

INVITATION SUMMARY
------------------
Organization : ${organizationName}
Assigned Role: ${roleLabel}${cleanDept ? `\nDepartment   : ${cleanDept}` : ""}
Account Email: ${recipientEmail}
Valid Until  : ${formattedExpiry}

ACCEPTING YOUR INVITATION
-------------------------
1. Open the personal invitation link below:
   ${inviteUrl}
2. Sign in with Google using ${recipientEmail} to verify your identity and activate workspace access.

SECURITY NOTICE
---------------
This invitation is strictly bound to ${recipientEmail} and will expire automatically after the date listed above. If you did not expect this message or believe it was sent in error, you may safely disregard it.

Best regards,
DAM Portal Workspace Operations
On behalf of ${organizationName}
Reply-To: ${senderName} <${sender.email}>`;

  const departmentRowHtml = safeDept
    ? `<tr>
         <td style="padding: 10px 14px; font-size: 13px; color: #64748b; border-bottom: 1px solid #e2e8f0; width: 36%;">Department</td>
         <td style="padding: 10px 14px; font-size: 13px; font-weight: 600; color: #0f172a; border-bottom: 1px solid #e2e8f0;">${safeDept}</td>
       </tr>`
    : "";

  const emailHtmlBody = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Workspace Invitation — DAM Portal</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color: #f1f5f9; padding: 36px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width: 600px; background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden; box-shadow: 0 8px 24px rgba(15, 23, 42, 0.06);">
          <!-- Header -->
          <tr>
            <td style="background: linear-gradient(135deg, #0f172a 0%, #1e1b4b 100%); padding: 28px 32px; border-bottom: 1px solid #1e293b;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td>
                    <span style="display: inline-block; font-size: 11px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; color: #a5b4fc; margin-bottom: 6px;">
                      DIGITAL ASSET MANAGEMENT
                    </span>
                    <div style="font-size: 20px; font-weight: 800; letter-spacing: -0.02em; color: #ffffff;">
                      DAM Portal
                    </div>
                  </td>
                  <td align="right" valign="middle">
                    <span style="display: inline-block; padding: 5px 12px; border-radius: 999px; background-color: rgba(99, 102, 241, 0.18); border: 1px solid rgba(165, 180, 252, 0.35); color: #e0e7ff; font-size: 11px; font-weight: 600;">
                      Workspace Invitation
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Main Body -->
          <tr>
            <td style="padding: 32px 32px 24px;">
              <h1 style="margin: 0 0 12px; font-size: 22px; font-weight: 700; line-height: 1.3; color: #0f172a;">
                You have been invited to join ${safeOrgName}
              </h1>
              <p style="margin: 0 0 22px; font-size: 14px; line-height: 1.65; color: #475569;">
                Hello,
                <br /><br />
                <strong style="color: #0f172a;">${safeSenderName}</strong>
                (<a href="mailto:${safeSenderEmail}" style="color: #4f46e5; text-decoration: none;">${safeSenderEmail}</a>)
                has invited you to collaborate inside the <strong style="color: #0f172a;">${safeOrgName}</strong> workspace on
                <strong>DAM Portal</strong>. Once activated, you will be able to browse approved assets, collaborate across teams, and manage workspace files according to your assigned permissions.
              </p>

              <!-- Invitation Summary Box -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; margin-bottom: 26px;">
                <tr>
                  <td colspan="2" style="padding: 10px 14px; background-color: #eef2ff; border-bottom: 1px solid #e2e8f0; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #4338ca;">
                    Invitation Details
                  </td>
                </tr>
                <tr>
                  <td style="padding: 10px 14px; font-size: 13px; color: #64748b; border-bottom: 1px solid #e2e8f0; width: 36%;">Organization</td>
                  <td style="padding: 10px 14px; font-size: 13px; font-weight: 600; color: #0f172a; border-bottom: 1px solid #e2e8f0;">${safeOrgName}</td>
                </tr>
                <tr>
                  <td style="padding: 10px 14px; font-size: 13px; color: #64748b; border-bottom: 1px solid #e2e8f0;">Assigned Role</td>
                  <td style="padding: 10px 14px; font-size: 13px; font-weight: 600; color: #0f172a; border-bottom: 1px solid #e2e8f0;">${safeRoleLabel}</td>
                </tr>
                ${departmentRowHtml}
                <tr>
                  <td style="padding: 10px 14px; font-size: 13px; color: #64748b; border-bottom: 1px solid #e2e8f0;">Invited Account</td>
                  <td style="padding: 10px 14px; font-size: 13px; font-weight: 600; color: #0f172a; border-bottom: 1px solid #e2e8f0;">${safeRecipientEmail}</td>
                </tr>
                <tr>
                  <td style="padding: 10px 14px; font-size: 13px; color: #64748b;">Link Expiration</td>
                  <td style="padding: 10px 14px; font-size: 13px; font-weight: 500; color: #334155;">${safeExpiry}</td>
                </tr>
              </table>

              <!-- Primary Action Button -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin: 0 0 24px;">
                <tr>
                  <td align="center">
                    <a href="${safeInviteUrl}" target="_blank" style="display: inline-block; padding: 14px 30px; background-color: #4f46e5; color: #ffffff; text-decoration: none; font-size: 14px; font-weight: 700; border-radius: 10px;">
                      Accept Workspace Invitation
                    </a>
                  </td>
                </tr>
              </table>

              <!-- Account Verification & Fallback URL -->
              <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px 16px; margin-bottom: 8px;">
                <p style="margin: 0 0 8px; font-size: 12px; line-height: 1.55; color: #475569;">
                  <strong style="color: #0f172a;">How to join:</strong> Click the button above and sign in with Google using
                  <strong style="color: #0f172a;">${safeRecipientEmail}</strong>. For workspace security, this invitation can only be redeemed by the invited email address.
                </p>
                <p style="margin: 0; font-size: 11px; line-height: 1.5; color: #64748b;">
                  If the button does not work, copy and paste this URL into your browser:<br />
                  <a href="${safeInviteUrl}" style="color: #4f46e5; word-break: break-all;">${safeInviteUrl}</a>
                </p>
              </div>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding: 18px 32px; background-color: #f8fafc; border-top: 1px solid #e2e8f0;">
              <p style="margin: 0 0 6px; font-size: 12px; line-height: 1.5; color: #64748b;">
                Sent via <strong>DAM Portal</strong> on behalf of <strong>${safeOrgName}</strong>. Need help? Reply directly to
                <a href="mailto:${safeSenderEmail}" style="color: #4f46e5; text-decoration: none;">${safeSenderEmail}</a>.
              </p>
              <p style="margin: 0; font-size: 11px; line-height: 1.5; color: #94a3b8;">
                If you were not expecting this invitation, you can safely disregard this email. No workspace access will be granted unless the link is accepted.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  console.log(`[Org Invite Mailer] Dispatching invite email for ${recipientEmail} from ${sender.email} (${senderName}) to join ${organizationName}`);

  try {
    const transporter = getMailTransporter(smtpConfig);
    const info = await transporter.sendMail({
      from: fromAddress,
      replyTo: replyToAddress,
      to: recipientEmail,
      subject: emailSubject,
      text: emailTextBody,
      html: emailHtmlBody,
    });
    console.log(`[Org Invite Mailer] Email sent successfully to ${recipientEmail}:`, info.messageId);
    return { sent: true, configured: true };
  } catch (err: any) {
    console.warn(`[Org Invite Mailer Error] Nodemailer failed: ${err.message}. Trying raw SMTP fallback...`);
    try {
      const rawSent = await sendRawSmtpEmail(smtpConfig, {
        from: fromAddress,
        replyTo: replyToAddress,
        to: recipientEmail,
        subject: emailSubject,
        text: emailTextBody,
        html: emailHtmlBody,
      });
      return rawSent
        ? { sent: true, configured: true }
        : { sent: false, configured: true, error: err?.message || "SMTP delivery failed." };
    } catch (e: any) {
      console.warn(`[Org Invite Mailer Raw Fallback Error] ${e.message}`);
      return { sent: false, configured: true, error: e?.message || err?.message || "SMTP delivery failed." };
    }
  }
}

export async function sendOrgInviteEmail(options: OrgInviteEmailOptions): Promise<boolean> {
  const res = await sendOrgInviteEmailDetailed(options);
  return res.sent;
}

export type SystemEmailResult = { sent: boolean; configured: boolean; error?: string };

/**
 * Sends a plain system email (security codes, confirmations) with the same
 * SMTP settings as invitations. Returns configured:false when SMTP is not set.
 */
export async function sendSystemEmail(options: { to: string; subject: string; text: string; html?: string; organizationName?: string }): Promise<SystemEmailResult> {
  const smtpHost = (process.env.SMTP_HOST || "smtp.gmail.com").trim();
  const smtpPort = Number(process.env.SMTP_PORT || 465);
  const smtpSecure = process.env.SMTP_SECURE !== "false";
  const smtpUser = (process.env.SMTP_USER || process.env.SMTP_EMAIL || "").trim();
  const smtpPass = (process.env.SMTP_PASS || process.env.SMTP_PASSWORD || "").replace(/\s+/g, "").trim();
  if (!smtpUser || !smtpPass) return { sent: false, configured: false, error: "SMTP is not configured." };
  const smtpConfig: SmtpConfig = { host: smtpHost, port: smtpPort, secure: smtpSecure, user: smtpUser, pass: smtpPass };
  const from = process.env.SMTP_FROM || `"DAM Portal${options.organizationName ? ` — ${options.organizationName}` : ""}" <${smtpUser}>`;
  const mail = { from, to: options.to, subject: options.subject, text: options.text, html: options.html };
  try {
    await getMailTransporter(smtpConfig).sendMail(mail);
    return { sent: true, configured: true };
  } catch (err: any) {
    try {
      const rawSent = await sendRawSmtpEmail(smtpConfig, mail as any);
      return rawSent ? { sent: true, configured: true } : { sent: false, configured: true, error: err?.message || "SMTP delivery failed." };
    } catch (e: any) {
      return { sent: false, configured: true, error: e?.message || err?.message || "SMTP delivery failed." };
    }
  }
}

export function escapeEmailText(value: string) {
  return escapeMailHtml(value);
}
