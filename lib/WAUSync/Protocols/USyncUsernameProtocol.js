import { assertNodeErrorFree } from '../../WABinary/index.js';
import { USyncUser } from '../USyncUser.js';
export class USyncUsernameProtocol {
    constructor() {
        this.name = 'username';
    }
    getQueryElement() {
        return {
            tag: 'username',
            attrs: {}
        };
    }
    getUserElement(user) {
        void user;
        return null;
    }
    parser(node) {
        if (node.tag === 'username') {
            assertNodeErrorFree(node);
            return typeof node.content === 'string'
                ? node.content
                : node.content instanceof Uint8Array
                    ? Buffer.from(node.content).toString('utf-8')
                    : null;
        }
        return null;
    }
}
//# sourceMappingURL=USyncUsernameProtocol.js.map