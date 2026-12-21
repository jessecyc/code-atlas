export const CONSOLE_URL = 'https://platform.claude.com/';
const KEY_PREFIX = 'sk-ant-';
const MAX_KEY_LENGTH = 500;

export interface KeyCheck {
  /** cannot be a key: do not send it */
  error?: string;
  /** unusual, but worth a try */
  warning?: string;
}

/** First look at a pasted key, before it is sent to the local server, which checks it again. */
export function checkApiKey(raw: string): KeyCheck {
  const key = raw.trim();
  if (!key) return {};
  if (/[^\x21-\x7e]/.test(key)) return { error: 'This has spaces or characters that a key never has. Copy it again.' };
  if (key.length > MAX_KEY_LENGTH) return { error: 'This is too long to be a key.' };
  if (key.startsWith(`${KEY_PREFIX}admin`)) return { warning: 'This is an admin key. CodeAtlas needs a normal key.' };
  if (!key.startsWith(KEY_PREFIX)) return { warning: `Keys normally start with ${KEY_PREFIX}. You can still try it.` };
  return {};
}
