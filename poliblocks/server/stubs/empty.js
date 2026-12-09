// stand-in for Node-only packages that fengari's (unused) io / os / debug.debug code imports
const noop = () => {};
export default { setDefaultOptions: noop, prompt: () => '', question: () => '', fileSync: noop, tmpNameSync: () => '/tmp/x', setGracefulCleanup: noop };
export const setDefaultOptions = noop;
