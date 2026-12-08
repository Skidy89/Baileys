import type NodeCache from '@cacheable/node-cache';
import type { AuthenticationState, PossiblyExtendedCacheStore } from '../../Types';
import type { SignalRepositoryWithLIDStore } from '../../Types/Signal';
import type { ILogger } from '../../Utils/logger';
import type { Mutex } from '../../Utils/make-mutex';
import { type JidWithDevice } from '../../WABinary';
import { USyncQuery } from '../../WAUSync';
import type { USyncQueryResult } from '../../WAUSync/USyncQuery';
export type DeviceWithJid = JidWithDevice & {
    jid: string;
};
type DeviceCache = NodeCache<JidWithDevice[]> | PossiblyExtendedCacheStore;
type Dependencies = {
    authState: AuthenticationState;
    userDevicesCache: DeviceCache;
    devicesMutex: Mutex;
    signalRepository: SignalRepositoryWithLIDStore;
    assertSessions: (jids: string[], force?: boolean) => Promise<boolean>;
    executeUSyncQuery: (query: USyncQuery) => Promise<USyncQueryResult | undefined>;
    logger?: ILogger;
};
export declare const makeDeviceResolver: (dependencies: Dependencies) => {
    getUSyncDevices: (jids: string[], useCache: boolean, ignoreZeroDevices: boolean) => Promise<DeviceWithJid[]>;
};
export {};
//# sourceMappingURL=devices.d.ts.map