import { describe, expect, it } from "vitest";
import { createCipher, mask } from "../src/crypto";

// openssl rand -base64 32
const KEY_A = "dGhpcy1pcy1hLTMyLWJ5dGUta2V5LWZvci10ZXN0cyE=";
const KEY_B = "YW5vdGhlci0zMi1ieXRlLWtleS1mb3ItdGVzdHMthQ==";

describe("createCipher", () => {
  it("缺少主密钥时初始化抛错", () => {
    expect(() => createCipher(undefined)).toThrow(/MASTER_KEY/);
    expect(() => createCipher("")).toThrow(/MASTER_KEY/);
  });

  it("主密钥不是 32 字节时抛错", () => {
    expect(() => createCipher(Buffer.from("short").toString("base64"))).toThrow(/32/);
  });

  it("加解密往返，且每次加密 iv 不同", () => {
    const c = createCipher(KEY_A);
    const a = c.encrypt("sk-secret-value");
    const b = c.encrypt("sk-secret-value");
    expect(a).not.toBe(b);
    expect(a).not.toContain("sk-secret-value");
    expect(c.decrypt(a)).toBe("sk-secret-value");
    expect(c.decrypt(b)).toBe("sk-secret-value");
  });

  it("用别的密钥解密失败", () => {
    const enc = createCipher(KEY_A).encrypt("sk-secret-value");
    expect(() => createCipher(KEY_B).decrypt(enc)).toThrow();
  });

  it("密文损坏时抛错而不是返回垃圾", () => {
    const c = createCipher(KEY_A);
    const enc = c.encrypt("hello");
    expect(() => c.decrypt(enc.slice(0, -2) + "AA")).toThrow();
    expect(() => c.decrypt("not-a-ciphertext")).toThrow();
  });
});

describe("mask", () => {
  it("只露出末 4 位", () => {
    expect(mask("sk-abcdefgh1234")).toBe("****1234");
  });

  it("短值全部掩码", () => {
    expect(mask("ab")).toBe("****");
  });
});
