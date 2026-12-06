// Stub for optional payment-protocol modules (@x402/*) that @coinbase/cdp-sdk imports lazily for Solana / x402
// payment features. clanker-0134987 never uses those features; the stub makes any accidental use fail loudly.
const unavailable = () => { throw new Error('x402 payment modules are not bundled in clanker-0134987'); };
export default unavailable;
export const x402Client = unavailable;
export const registerExactEvmScheme = unavailable;
export const registerExactSvmScheme = unavailable;
export const ExactEvmScheme = unavailable;
export const ExactSvmScheme = unavailable;
export const UptoEvmScheme = unavailable;
export const registerUptoEvmScheme = unavailable;
export const toClientEvmSigner = unavailable;
