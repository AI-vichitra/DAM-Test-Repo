import logging
import smtplib
from email.message import EmailMessage

from backend.config import settings

logger = logging.getLogger("dam_v2.mailer")

# In-memory outbox for dev inspection and automated tests
DEV_OUTBOX: list[dict[str, str]] = []


def send_email(to_email: str, subject: str, body: str) -> tuple[bool, str | None]:
    """Send email via SMTP when configured (supports SSL port 465 and STARTTLS port 587).
    Always records into DEV_OUTBOX for tests. Returns (sent_via_smtp, error_message).
    """
    DEV_OUTBOX.append({"to": to_email, "subject": subject, "body": body})
    if not settings.SMTP_HOST:
        logger.info("[DEV EMAIL] To=%s Subject=%s\n%s", to_email, subject, body)
        return False, "SMTP_HOST is not configured (dev mode)"

    msg = EmailMessage()
    msg["From"] = settings.SMTP_FROM or settings.SMTP_USER
    msg["To"] = to_email
    msg["Subject"] = subject
    msg.set_content(body)

    try:
        use_ssl = settings.SMTP_SECURE or settings.SMTP_PORT == 465
        if use_ssl:
            with smtplib.SMTP_SSL(settings.SMTP_HOST, settings.SMTP_PORT, timeout=15) as server:
                if settings.SMTP_USER and settings.SMTP_PASS:
                    server.login(settings.SMTP_USER, settings.SMTP_PASS)
                server.send_message(msg)
        else:
            with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=15) as server:
                server.ehlo()
                server.starttls()
                server.ehlo()
                if settings.SMTP_USER and settings.SMTP_PASS:
                    server.login(settings.SMTP_USER, settings.SMTP_PASS)
                server.send_message(msg)
        logger.info("[SMTP EMAIL SENT] To=%s Subject=%s", to_email, subject)
        return True, None
    except Exception as exc:
        logger.exception("[SMTP EMAIL FAILED] To=%s Subject=%s", to_email, subject)
        return False, str(exc)
