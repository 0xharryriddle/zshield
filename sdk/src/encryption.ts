import { createCipheriv, createHash, randomBytes } from 'crypto';

export interface EncryptedEnvelope {
  encryptionScheme: 'aes-256-gcm-v1';
  ciphertext: string;
  encryptionIv: string;
  encryptionTag: string;
}

function deriveRelayKey(sharedSecret: string): Buffer {
  return createHash('sha256').update(sharedSecret, 'utf8').digest();
}

export function encryptManagedPayload(
  payload: string,
  sharedSecret: string
): EncryptedEnvelope {
  const key = deriveRelayKey(sharedSecret);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(payload, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return {
    encryptionScheme: 'aes-256-gcm-v1',
    ciphertext: ciphertext.toString('base64'),
    encryptionIv: iv.toString('base64'),
    encryptionTag: tag.toString('base64'),
  };
}
