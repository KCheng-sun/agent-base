import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export interface Cipher {
  encrypt(plain: string): string;
  decrypt(enc: string): string;
}

export const MASTER_KEY_ENV = "MASTER_KEY";

/**
 * 主密钥来自环境变量 MASTER_KEY（32 字节的 base64，`openssl rand -base64 32`）。
 * 缺失或长度不对直接抛错，让进程拒绝启动，而不是悄悄用弱密钥。
 */
export function createCipher(masterKeyBase64: string | undefined): Cipher {
  if (!masterKeyBase64) {
    throw new Error(`${MASTER_KEY_ENV} 未设置：无法加解密供应商密钥与工具凭证，拒绝启动`);
  }
  const key = Buffer.from(masterKeyBase64, "base64");
  if (key.length !== 32) {
    throw new Error(`${MASTER_KEY_ENV} 必须是 32 字节的 base64（当前 ${key.length} 字节）`);
  }
  return {
    encrypt(plain) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final(), cipher.getAuthTag()]);
      return `v1.${iv.toString("base64url")}.${data.toString("base64url")}`;
    },
    decrypt(enc) {
      const [version, ivB64, dataB64] = enc.split(".");
      if (version !== "v1" || !ivB64 || !dataB64) throw new Error("密文格式无效");
      const data = Buffer.from(dataB64, "base64url");
      if (data.length < 16) throw new Error("密文损坏");
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64url"));
      decipher.setAuthTag(data.subarray(data.length - 16));
      return Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()]).toString("utf8");
    },
  };
}

/** 掩码：只露末 4 位。 */
export function mask(secret: string): string {
  return `****${secret.length > 4 ? secret.slice(-4) : ""}`;
}

export function cipherFromEnv(env: NodeJS.ProcessEnv = process.env): Cipher {
  return createCipher(env[MASTER_KEY_ENV]);
}
