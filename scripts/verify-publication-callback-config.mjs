import fs from 'node:fs/promises';

const mode = String(process.env.ROBO5_PUBLICATION_MODE || 'prepare').trim().toLowerCase();
const callbackUrl = String(process.env.ROBO5_PUBLICATION_CALLBACK_URL || '').trim();
const callbackSecret = String(process.env.ROBO5_PUBLICATION_CALLBACK_SECRET || '').trim();
const payloadFile = String(process.env.PUBLICATION_CALLBACK_PAYLOAD_FILE || '').trim();
const requirePayload = String(process.env.ROBO5_PUBLICATION_CALLBACK_REQUIRE_PAYLOAD || '').trim() === 'true';

if (!['disabled', 'prepare', 'complete'].includes(mode)) {
  console.error(`Unsupported ROBO5_PUBLICATION_MODE: ${mode}`);
  process.exit(1);
}

if (mode === 'complete') {
  if (!callbackUrl || !callbackSecret) {
    console.error('Complete publication mode requires callback URL and callback secret.');
    process.exit(1);
  }
  const url = new URL(callbackUrl);
  if (url.protocol !== 'https:') {
    console.error('Complete publication callback URL must use HTTPS.');
    process.exit(1);
  }
  if (requirePayload) {
    if (!payloadFile) {
      console.error('Callback payload file is required at this stage.');
      process.exit(1);
    }
    try {
      await fs.access(payloadFile);
    } catch {
      console.error('Callback payload file was not generated.');
      process.exit(1);
    }
  }
}

console.log(JSON.stringify({
  status: 'PASS',
  mode,
  callbackConfigured: Boolean(callbackUrl && callbackSecret),
  payloadFileConfigured: Boolean(payloadFile),
  completeModeBlockedWithoutCallback: mode !== 'complete' || Boolean(callbackUrl && callbackSecret),
  payloadRequired: requirePayload,
}));
