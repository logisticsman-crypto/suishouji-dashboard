/**
 * Browser Web Crypto API AES-256-GCM + PBKDF2-SHA256 + Gzip helper.
 * 100% compatible with encrypt_data.py envelope format.
 */
window.VaultCrypto = (() => {
  const b64ToBytes = (b64) => {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };

  const bytesToB64 = (bytes) => {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  };

  async function deriveKey(password, saltBytes, iterations) {
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey(
      'raw',
      enc.encode(password),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: saltBytes,
        iterations: iterations || 200000,
        hash: 'SHA-256',
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function gunzip(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('当前浏览器不支持 DecompressionStream，请升级至新版 Chrome/Edge/Safari/Firefox');
    }
    const ds = new DecompressionStream('gzip');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  async function gzip(bytes) {
    if (typeof CompressionStream === 'undefined') {
      return { bytes, comp: 'none' };
    }
    const cs = new CompressionStream('gzip');
    const stream = new Blob([bytes]).stream().pipeThrough(cs);
    const buf = await new Response(stream).arrayBuffer();
    return { bytes: new Uint8Array(buf), comp: 'gzip' };
  }

  async function decryptEnvelope(envelope, password) {
    if (!envelope || !envelope.salt || !envelope.iv || !envelope.ct) {
      throw new Error('加密数据格式无效');
    }
    const salt = b64ToBytes(envelope.salt);
    const iv = b64ToBytes(envelope.iv);
    const ct = b64ToBytes(envelope.ct);
    const key = await deriveKey(password, salt, envelope.iter || 200000);
    let plainBuf;
    try {
      plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    } catch (e) {
      throw new Error('密码错误或数据已损坏，无法解密');
    }
    let plainBytes = new Uint8Array(plainBuf);
    if (envelope.comp === 'gzip') {
      plainBytes = await gunzip(plainBytes);
    }
    const text = new TextDecoder('utf-8').decode(plainBytes);
    return JSON.parse(text);
  }

  async function encryptPayload(payloadObj, password, iterations = 200000) {
    const rawBytes = new TextEncoder().encode(JSON.stringify(payloadObj));
    const { bytes: payloadBytes, comp } = await gzip(rawBytes);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(password, salt, iterations);
    const ctBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, payloadBytes);
    return {
      v: 1,
      alg: 'AES-256-GCM',
      kdf: 'PBKDF2-SHA256',
      iter: iterations,
      comp,
      salt: bytesToB64(salt),
      iv: bytesToB64(iv),
      ct: bytesToB64(new Uint8Array(ctBuf)),
    };
  }

  return { decryptEnvelope, encryptPayload };
})();
