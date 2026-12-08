import type { UserFacingSocketConfig } from '../Types';
import { makeMessagesRecvSocket } from './messages/receive';
declare const makeWASocket: (config: UserFacingSocketConfig) => ReturnType<typeof makeMessagesRecvSocket>;
export default makeWASocket;
//# sourceMappingURL=index.d.ts.map