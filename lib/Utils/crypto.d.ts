import type { KeyPair } from '../Types/index.js';
export declare const generateSignalPubKey: (pubKey: Uint8Array | Buffer) => Uint8Array<ArrayBufferLike> | Buffer<ArrayBuffer>;
export declare const Curve: {
    generateKeyPair: () => KeyPair;
    generateKeyPairs: (count: number) => KeyPair[];
    sharedKey: (privateKey: Uint8Array, publicKey: Uint8Array) => Buffer<ArrayBufferLike>;
    sign: (privateKey: Uint8Array, buf: Uint8Array) => Buffer<ArrayBufferLike>;
    /**
     * true only for a valid signature. @skidy89/signal-protocol throws on a wrong or
     * malformed signature instead of returning false, so callers that branch on the
     * result (noise certificate chain, account signature) get a plain boolean here.
     */
    verify: (pubKey: Uint8Array, message: Uint8Array, signature: Uint8Array) => boolean;
};
export declare const signedKeyPair: (identityKeyPair: KeyPair, keyId: number) => {
    keyPair: KeyPair;
    signature: Buffer<ArrayBufferLike>;
    keyId: number;
};
/**
 * encrypt AES 256 GCM;
 * where the tag tag is suffixed to the ciphertext
 * */
export declare function aesEncryptGCM(plaintext: Uint8Array, key: Uint8Array, iv: Uint8Array, additionalData: Uint8Array): Buffer<ArrayBuffer>;
/**
 * decrypt AES 256 GCM;
 * where the auth tag is suffixed to the ciphertext
 * */
export declare function aesDecryptGCM(ciphertext: Uint8Array, key: Uint8Array, iv: Uint8Array, additionalData: Uint8Array): Buffer<ArrayBuffer>;
export declare function aesEncryptCTR(plaintext: Uint8Array, key: Uint8Array, iv: Uint8Array): Buffer<ArrayBuffer>;
export declare function aesDecryptCTR(ciphertext: Uint8Array, key: Uint8Array, iv: Uint8Array): Buffer<ArrayBuffer>;
/** decrypt AES 256 CBC; where the IV is prefixed to the buffer */
export declare function aesDecrypt(buffer: Buffer | Uint8Array, key: Buffer | Uint8Array): Buffer<ArrayBuffer>;
/** decrypt AES 256 CBC */
export declare function aesDecryptWithIV(buffer: Buffer | Uint8Array, key: Buffer | Uint8Array, IV: Buffer | Uint8Array): Buffer<ArrayBuffer>;
export declare function aesEncrypt(buffer: Buffer | Uint8Array, key: Buffer | Uint8Array): Buffer<ArrayBuffer>;
export declare function aesEncrypWithIV(buffer: Buffer, key: Buffer, IV: Buffer): Buffer<ArrayBuffer>;
export declare function hmacSign(buffer: Buffer | Uint8Array, key: Buffer | Uint8Array, variant?: 'sha256' | 'sha512'): NonSharedBuffer;
export declare function sha256(buffer: Buffer): NonSharedBuffer;
export declare function md5(buffer: Buffer): NonSharedBuffer;
export declare function hkdf(buffer: Uint8Array | Buffer, expandedLength: number, info: {
    salt?: Buffer;
    info?: string;
}): Buffer<ArrayBuffer>;
export declare function derivePairingCodeKey(pairingCode: string, salt: Buffer): NonSharedBuffer;
//# sourceMappingURL=crypto.d.ts.map