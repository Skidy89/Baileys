// msgpackr/pack resolves to the pure JS build under node and bun: the native string extractor
// it skips only helps large text payloads, and loading it costs memory (most under bun compile)
import { Packr } from 'msgpackr/pack';
/**
 * Durable auth records use standard MessagePack maps, not msgpackr record
 * extensions. This keeps every stored value independently decodable, avoids
 * process-local structure warmup, and lets new versions read legacy record
 * extensions while migrating values through the typed SignalKeyStore API.
 */
export const packr = new Packr({ useRecords: false, mapsAsObjects: true });
//# sourceMappingURL=auth-state-serialization.js.map