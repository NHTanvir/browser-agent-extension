export interface Sealed {
  sealed: true;
  salt: string;
  iv: string;
  data: string;
}

const b64 = (b: ArrayBuffer | Uint8Array): string =>
  btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : b)));
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(pass: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt as BufferSource, iterations: 200_000, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** PBKDF2 (200k rounds) + AES-GCM. The passphrase itself is never stored. */
export async function sealKey(plain: string, pass: string): Promise<Sealed> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await derive(pass, salt),
    new TextEncoder().encode(plain),
  );
  return { sealed: true, salt: b64(salt), iv: b64(iv), data: b64(data) };
}

export async function openKey(s: Sealed, pass: string): Promise<string> {
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: unb64(s.iv) as BufferSource },
      await derive(pass, unb64(s.salt)),
      unb64(s.data) as BufferSource,
    );
    return new TextDecoder().decode(plain);
  } catch {
    throw new Error("wrong passphrase");
  }
}

export interface Settings {
  kind: "openai" | "anthropic";
  baseUrl: string;
  model: string;
  headers: Record<string, string>;
  apiKey: string | Sealed;
  mode: "ask" | "auto";
  rules: string;
}

export const DEFAULTS: Settings = {
  kind: "openai",
  baseUrl: "https://api.openai.com/v1",
  model: "",
  headers: {},
  apiKey: "",
  mode: "ask",
  rules: "",
};
const isSealed = (v: unknown): v is Sealed =>
  typeof v === "object" && v !== null && (v as Sealed).sealed === true;
export const needsPassphrase = (s: Settings): boolean => isSealed(s.apiKey);
export const plainKey = async (s: Settings, pass?: string): Promise<string> =>
  isSealed(s.apiKey) ? openKey(s.apiKey, pass ?? "") : s.apiKey;
