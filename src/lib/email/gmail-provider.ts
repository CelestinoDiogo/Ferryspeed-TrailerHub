import "server-only";

import { parseConfiguredEmailList } from "@/lib/email/recipient-config";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/i;
const MAX_BODY_LENGTH = 120_000;
const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const GMAIL_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GMAIL_SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

export const EMAIL_ERROR_CODES = [
  "missing_gmail_env",
  "missing_service_client",
  "invalid_sender",
  "invalid_recipient",
  "oauth_invalid_grant",
  "oauth_invalid_client",
  "oauth_scope",
  "invalid_header",
  "empty_body",
  "body_too_large",
  "attachments_too_large",
  "no_damage",
  "claim_failed",
  "configuration",
  "invalid_request",
  "provider",
] as const;

export type EmailErrorCode = (typeof EMAIL_ERROR_CODES)[number];
export type EmailProviderKind = "configuration" | "invalid_request" | "provider";

const SAFE_EMAIL_ERROR_CODES = new Set<string>(EMAIL_ERROR_CODES);

export const isSafeEmailErrorCode = (value: string): value is EmailErrorCode => SAFE_EMAIL_ERROR_CODES.has(value);

export type EmailSubmissionState = "not_submitted" | "uncertain";

export class EmailProviderError extends Error {
  status: number;
  kind: EmailProviderKind;
  code: EmailErrorCode;
  submission: EmailSubmissionState;
  httpStatus: number | null;

  constructor(
    message: string,
    status: number,
    kind: EmailProviderKind,
    code: EmailErrorCode,
    submission: EmailSubmissionState = "not_submitted",
    httpStatus: number | null = null,
  ) {
    super(message);
    this.name = "EmailProviderError";
    this.status = status;
    this.kind = kind;
    this.code = code;
    this.submission = submission;
    this.httpStatus = httpStatus;
  }
}

export const isUncertainEmailSubmission = (error: unknown) =>
  error instanceof EmailProviderError && error.submission === "uncertain";

export const toPublicEmailErrorCode = (error: unknown): EmailErrorCode => {
  if (error instanceof EmailProviderError && isSafeEmailErrorCode(error.code)) {
    return error.code;
  }

  return "provider";
};

export type EmailAttachment = {
  filename: string;
  contentType: string;
  content: Uint8Array;
};

export type SendEmailInput = {
  subject: string;
  text: string;
  html?: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  attachments?: EmailAttachment[];
  signal?: AbortSignal;
};

const sanitizeHeader = (value: string) => {
  const normalized = value.replace(/[\r\n]/g, " ").trim();
  if (!normalized) {
    return "";
  }

  if (/[\u0000-\u001F\u007F]/.test(normalized)) {
    throw new EmailProviderError("Invalid header content.", 400, "invalid_request", "invalid_header");
  }

  return normalized;
};

export const normalizeAndValidateEmails = (values: string[]) => {
  const deduped = new Set<string>();

  for (const rawValue of values) {
    const value = rawValue.trim().toLowerCase();
    if (!value) {
      continue;
    }

    if (!EMAIL_PATTERN.test(value)) {
      throw new EmailProviderError("One or more recipient email addresses are invalid.", 400, "invalid_request", "invalid_recipient");
    }

    deduped.add(value);
  }

  return [...deduped];
};

export const isGmailConfigured = () =>
  Boolean(
    process.env.GMAIL_CLIENT_ID &&
      process.env.GMAIL_CLIENT_SECRET &&
      process.env.GMAIL_REFRESH_TOKEN &&
      process.env.GMAIL_FROM_EMAIL &&
      process.env.GMAIL_FROM_NAME,
  );

export const getDamageReportRecipient = () => {
  const configured = parseConfiguredEmailList(
    process.env.DAMAGE_REPORT_TO_EMAIL,
    process.env.DAMAGE_REPORT_RECIPIENT,
  );

  return normalizeAndValidateEmails(configured);
};

const getGmailConfig = () => {
  const clientId = process.env.GMAIL_CLIENT_ID;
  const clientSecret = process.env.GMAIL_CLIENT_SECRET;
  const refreshToken = process.env.GMAIL_REFRESH_TOKEN;
  const fromEmailRaw = process.env.GMAIL_FROM_EMAIL;
  const fromNameRaw = process.env.GMAIL_FROM_NAME;

  if (!clientId || !clientSecret || !refreshToken || !fromEmailRaw || !fromNameRaw) {
    throw new EmailProviderError("Email delivery is not configured yet.", 412, "configuration", "missing_gmail_env");
  }

  const fromEmail = fromEmailRaw.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(fromEmail)) {
    throw new EmailProviderError("Email delivery is not configured yet.", 412, "configuration", "invalid_sender");
  }

  const fromName = sanitizeHeader(fromNameRaw);
  if (!fromName) {
    throw new EmailProviderError("Email delivery is not configured yet.", 412, "configuration", "invalid_sender");
  }

  return {
    clientId,
    clientSecret,
    refreshToken,
    fromEmail,
    fromName,
  };
};

type GmailTokenResponse = {
  access_token?: string;
  scope?: string;
  error?: string;
};

const FULL_GMAIL_SCOPE = "https://mail.google.com/";
const MAX_MIME_LINE_LENGTH = 998;

const scopeAllowsGmailSend = (scope: string) => {
  const scopes = scope.split(/\s+/).filter(Boolean);
  return scopes.includes(GMAIL_SEND_SCOPE) || scopes.includes(FULL_GMAIL_SCOPE);
};

const readSafeProviderCode = (value: unknown) => {
  if (typeof value !== "string") {
    return null;
  }

  const code = value.trim();
  return /^[a-zA-Z0-9_.-]{1,64}$/.test(code) ? code : null;
};

const logGmailDiagnostic = (event: string, meta: { status?: number; error?: string }) => {
  console.error("gmail-provider", event, {
    status: meta.status ?? null,
    error: meta.error ?? null,
  });
};

const requestGmailAccessToken = async () => {
  const { clientId, clientSecret, refreshToken } = getGmailConfig();

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });

  let response: Response;
  try {
    response = await fetch(GMAIL_TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
    });
  } catch {
    logGmailDiagnostic("oauth_refresh_network_failure", { error: "network_failure" });
    throw new EmailProviderError("The email could not be sent. Please try again.", 502, "provider", "provider");
  }

  let payload: GmailTokenResponse = {};
  try {
    payload = (await response.json()) as GmailTokenResponse;
  } catch {
    payload = {};
  }

  if (!response.ok) {
    const oauthError = payload.error?.trim() || "unknown";
    logGmailDiagnostic("oauth_refresh_rejected", { status: response.status, error: oauthError });

    if (oauthError === "invalid_grant" || oauthError === "invalid_client") {
      throw new EmailProviderError(
        "Email delivery is not configured yet.",
        412,
        "configuration",
        oauthError === "invalid_grant" ? "oauth_invalid_grant" : "oauth_invalid_client",
      );
    }

    throw new EmailProviderError("The email could not be sent. Please try again.", 502, "provider", "provider");
  }

  if (!payload.access_token) {
    logGmailDiagnostic("oauth_refresh_malformed", { status: response.status, error: "missing_access_token" });
    throw new EmailProviderError("The email could not be sent. Please try again.", 502, "provider", "provider");
  }

  if (payload.scope && !scopeAllowsGmailSend(payload.scope)) {
    logGmailDiagnostic("oauth_refresh_rejected", { status: response.status, error: "oauth_scope" });
    throw new EmailProviderError("Email delivery is not configured yet.", 412, "configuration", "oauth_scope");
  }

  return payload.access_token;
};

const toBase64Url = (value: string) =>
  Buffer.from(value, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");

const encodeRfc2047 = (value: string) => {
  if (/^[\x20-\x7E]*$/.test(value)) {
    return value;
  }

  return `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
};

const toBase64Lines = (bytes: Uint8Array) => {
  const encoded = Buffer.from(bytes).toString("base64");
  return encoded.match(/.{1,76}/g)?.join("\r\n") ?? encoded;
};

const sanitizeFilename = (value: string) =>
  value.replace(/[\r\n"]/g, "").replace(/[^\w.\-]+/g, "-").slice(0, 120) || "attachment";

const buildMimeMessage = (input: SendEmailInput) => {
  const { fromEmail, fromName } = getGmailConfig();
  const to = normalizeAndValidateEmails(input.to);
  const cc = normalizeAndValidateEmails(input.cc ?? []);
  const bcc = normalizeAndValidateEmails(input.bcc ?? []);

  if (to.length === 0) {
    throw new EmailProviderError("Add at least one valid recipient before sending.", 400, "invalid_request", "invalid_recipient");
  }

  const subject = sanitizeHeader(input.subject);
  if (!subject) {
    throw new EmailProviderError("Subject cannot be empty.", 400, "invalid_request", "invalid_header");
  }

  const plainBody = input.text.replace(/\r/g, "").trim();
  if (!plainBody) {
    throw new EmailProviderError("Email body cannot be empty.", 400, "invalid_request", "empty_body");
  }

  if (plainBody.length > MAX_BODY_LENGTH) {
    logGmailDiagnostic("gmail_request_rejected", { error: "body_too_large" });
    throw new EmailProviderError("Email content is too large to send.", 413, "invalid_request", "body_too_large");
  }

  const attachments = input.attachments ?? [];
  const totalAttachmentBytes = attachments.reduce((sum, item) => sum + item.content.byteLength, 0);
  if (totalAttachmentBytes > MAX_ATTACHMENT_BYTES) {
    logGmailDiagnostic("gmail_request_rejected", { error: "attachments_too_large" });
    throw new EmailProviderError("Damage photos are too large to send by email.", 413, "invalid_request", "attachments_too_large");
  }

  const mixedBoundary = `ferryspeed_mixed_${Date.now().toString(36)}`;
  const altBoundary = `ferryspeed_alt_${Date.now().toString(36)}`;
  const htmlBody = input.html?.trim() || `<pre style="font-family:Arial,Helvetica,sans-serif;white-space:pre-wrap;">${plainBody.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[char] ?? char))}</pre>`;

  const headers = [
    `From: ${encodeRfc2047(fromName)} <${fromEmail}>`,
    `To: ${to.join(", ")}`,
    cc.length > 0 ? `Cc: ${cc.join(", ")}` : null,
    bcc.length > 0 ? `Bcc: ${bcc.join(", ")}` : null,
    `Subject: ${encodeRfc2047(subject)}`,
    "MIME-Version: 1.0",
    attachments.length > 0
      ? `Content-Type: multipart/mixed; boundary="${mixedBoundary}"`
      : `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
  ].filter(Boolean);

  const encodedBodyPart = (contentType: string, body: string) => [
    `Content-Type: ${contentType}`,
    "Content-Transfer-Encoding: base64",
    "",
    toBase64Lines(Buffer.from(body, "utf8")),
  ];

  const alternativePart = [
    `--${altBoundary}`,
    ...encodedBodyPart("text/plain; charset=UTF-8", plainBody),
    "",
    `--${altBoundary}`,
    ...encodedBodyPart("text/html; charset=UTF-8", htmlBody),
    "",
    `--${altBoundary}--`,
  ];

  const parts = [...headers, ""];

  if (attachments.length === 0) {
    parts.push(...alternativePart, "");
  } else {
    parts.push(`--${mixedBoundary}`, `Content-Type: multipart/alternative; boundary="${altBoundary}"`, "", ...alternativePart, "");
    for (const attachment of attachments) {
      parts.push(
        `--${mixedBoundary}`,
        `Content-Type: ${sanitizeHeader(attachment.contentType) || "application/octet-stream"}; name="${sanitizeFilename(attachment.filename)}"`,
        "Content-Transfer-Encoding: base64",
        `Content-Disposition: attachment; filename="${sanitizeFilename(attachment.filename)}"`,
        "",
        toBase64Lines(attachment.content),
        "",
      );
    }
    parts.push(`--${mixedBoundary}--`, "");
  }

  const mime = parts.join("\r\n");
  if (mime.split("\r\n").some((line) => line.length > MAX_MIME_LINE_LENGTH)) {
    logGmailDiagnostic("gmail_mime_line_too_long", { error: "mime_line_too_long" });
    throw new EmailProviderError("The email could not be sent. Please try again.", 502, "provider", "provider");
  }

  return {
    raw: toBase64Url(mime),
    recipients: to,
    cc,
    bcc,
    subject,
    body: plainBody,
  };
};

type GmailSendResponse = {
  id?: string;
};

const gmailSendFailureMessage = (status: number) => {
  if (status === 400) {
    return "Gmail rejected the message. The email was not sent.";
  }

  if (status === 401 || status === 403) {
    return "Gmail refused the send request. The email was not sent.";
  }

  return "The email could not be sent. Please try again.";
};

const readGmailSendFailureCode = async (response: Response) => {
  try {
    const payload = (await response.json()) as {
      error?: string | { status?: string; errors?: Array<{ reason?: string }> };
    };
    if (typeof payload.error === "string") {
      return readSafeProviderCode(payload.error) ?? "send_failed";
    }

    return readSafeProviderCode(payload.error?.errors?.[0]?.reason) ?? readSafeProviderCode(payload.error?.status) ?? "send_failed";
  } catch {
    return "send_failed";
  }
};

export async function sendEmail(input: SendEmailInput) {
  const built = buildMimeMessage(input);
  const accessToken = await requestGmailAccessToken();

  let response: Response;
  try {
    response = await fetch(GMAIL_SEND_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ raw: built.raw }),
      ...(input.signal ? { signal: input.signal } : {}),
    });
  } catch {
    logGmailDiagnostic("gmail_send_network_failure", { error: "network_failure" });
    throw new EmailProviderError(
      "The email outcome could not be confirmed. Please check before trying again.",
      502,
      "provider",
      "provider",
      "uncertain",
    );
  }

  if (!response.ok) {
    const providerCode = await readGmailSendFailureCode(response);
    logGmailDiagnostic("gmail_send_rejected", { status: response.status, error: providerCode });
    throw new EmailProviderError(
      gmailSendFailureMessage(response.status),
      502,
      "provider",
      "provider",
      "not_submitted",
      response.status,
    );
  }

  let payload: GmailSendResponse = {};
  try {
    payload = (await response.json()) as GmailSendResponse;
  } catch {
    payload = {};
  }

  return {
    providerMessageId: payload.id ?? null,
    recipients: built.recipients,
    cc: built.cc,
    bcc: built.bcc,
    subject: built.subject,
    body: built.body,
  };
}
