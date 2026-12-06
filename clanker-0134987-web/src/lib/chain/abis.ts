// Human-readable ABIs, transcribed from the Solidity sources in ../src (and the official Uniswap v4 / ERC-4337
// interfaces). Same fragments as the live test driver ../testnet/lib.mjs, plus the periphery used by the UI.
import { parseAbi } from 'viem';

const POOL_KEY = 'struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }';
const PACKED_OP = 'struct PackedUserOperation { address sender; uint256 nonce; bytes initCode; bytes callData; bytes32 accountGasLimits; uint256 preVerificationGas; bytes32 gasFees; bytes paymasterAndData; bytes signature; }';

export const entryPointAbi = parseAbi([
  PACKED_OP,
  'function handleOps(PackedUserOperation[] ops, address beneficiary)',
  'function getUserOpHash(PackedUserOperation userOp) view returns (bytes32)',
  'function getNonce(address sender, uint192 key) view returns (uint256)',
  'function balanceOf(address account) view returns (uint256)',
  'function depositTo(address account) payable',
  'event UserOperationEvent(bytes32 indexed userOpHash, address indexed sender, address indexed paymaster, uint256 nonce, bool success, uint256 actualGasCost, uint256 actualGasUsed)',
  'event UserOperationRevertReason(bytes32 indexed userOpHash, address indexed sender, uint256 nonce, bytes revertReason)',
  'event AccountDeployed(bytes32 indexed userOpHash, address indexed sender, address factory, address paymaster)',
  'error FailedOp(uint256 opIndex, string reason)',
  'error FailedOpWithRevert(uint256 opIndex, string reason, bytes inner)',
]);

export const factoryAbi = parseAbi([
  'function createAccount(bytes publicKey, address pkBlob) returns (address)',
  'function getAddress(bytes publicKey, address pkBlob) view returns (address)',
  'function isAccount(address) view returns (bool)',
  'function entryPoint() view returns (address)',
  'function verifier() view returns (address)',
  'function keccakHelper() view returns (address)',
  'event AccountCreated(address indexed account, bytes32 indexed publicKeyHash, address pkBlob)',
]);

export const accountAbi = parseAbi([
  'struct Call { address target; uint256 value; bytes data; }',
  'function execute(address target, uint256 value, bytes data)',
  'function executeBatch(Call[] calls)',
  'function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)',
  'function entryPoint() view returns (address)',
  'function verifier() view returns (address)',
  'function pkBlob() view returns (address)',
  'function pkBlobCodehash() view returns (bytes32)',
  'function publicKeyHash() view returns (bytes32)',
  'function userOpMessage(bytes32 userOpHash, uint48 validUntil, uint48 validAfter) pure returns (bytes)',
  'function erc1271Message(bytes32 hash) view returns (bytes)',
  'event MLDSAAccountInitialized(address indexed entryPoint, bytes32 indexed publicKeyHash, address pkBlob)',
]);

export const erc20Abi = parseAbi([
  'function name() view returns (string)', 'function symbol() view returns (string)', 'function decimals() view returns (uint8)',
  'function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)',
  'function transfer(address,uint256) returns (bool)', 'function approve(address,uint256) returns (bool)',
  'function mint(address,uint256)',
  'event Transfer(address indexed from, address indexed to, uint256 amount)',
  'event Approval(address indexed owner, address indexed spender, uint256 amount)',
]);

export const routerAbi = parseAbi([
  POOL_KEY,
  'struct SwapRequest { PoolKey key; bool zeroForOne; int256 amountSpecified; uint160 sqrtPriceLimitX96; uint256 limit; address recipient; uint256 deadline; bytes tradeAuthorization; }',
  'function swap(SwapRequest r) returns (uint256 amountIn, uint256 amountOut)',
  'function poolManager() view returns (address)',
  'event Swapped(address indexed account, bytes32 indexed poolId, bool zeroForOne, uint256 amountIn, uint256 amountOut, address recipient)',
]);

/** Common to QuantumGuardHook (original, fee only) and QuantumSwapGuardHook. */
export const feeHookAbi = parseAbi([
  'function poolId() view returns (bytes32)',
  'function poolKey() view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks))',
  'function currentFee() view returns (uint24)',
  'function nonce() view returns (uint256)',
  'function lastFeeUpdate() view returns (uint256)',
  'function minFee() view returns (uint24)', 'function maxFee() view returns (uint24)',
  'function maxFeeStep() view returns (uint24)', 'function minUpdateInterval() view returns (uint32)',
  'function publicKeyHash() view returns (bytes32)', 'function pkBlob() view returns (address)',
  'function pkBlobCodehash() view returns (bytes32)', 'function verifier() view returns (address)',
  'function poolManager() view returns (address)',
  'function updateFee(uint24 newFee, uint256 nonce_, uint256 deadline, bytes signature)',
  'function feeUpdateMessage(uint24 newFee, uint256 nonce_, uint256 deadline) view returns (bytes)',
  'event DynamicFeeUpdated(bytes32 indexed poolId, uint256 indexed nonce, uint24 oldFee, uint24 newFee)',
]);

export const swapGuardAbi = parseAbi([
  'struct Trade { address account; bool zeroForOne; bool exactInput; uint256 amountIn; uint256 amountOut; uint256 limit; address recipient; }',
  'function tradeNonce(address) view returns (uint256)',
  'function trustedRouter() view returns (address)', 'function valuer() view returns (address)',
  'function accountFactory() view returns (address)',
  'function TRADE_AUTH_THRESHOLD_USD() view returns (uint256)',
  'function tradeAuthorizationMessage(Trade t, uint256 nonce_, uint256 deadline) view returns (bytes)',
  'event TradeAuthorized(address indexed account, uint256 indexed nonce, uint256 amountIn, uint256 usdValue)',
]);

export const originalHookExtraAbi = parseAbi(['function verifierCodehash() view returns (bytes32)']);

export const allErrorsAbi = parseAbi([
  'error WrappedError(address target, bytes4 selector, bytes reason, bytes details)',
  'error TradeAuthorizationRequired(address account, uint256 amountIn, uint256 usdValue, uint8 oracleStatus)',
  'error LargeSwapRequiresTrustedRouter(address sender, uint256 amountIn, uint256 usdValue, uint8 oracleStatus)',
  'error UnknownAccount(address account)', 'error TradeAuthorizationExpired()',
  'error InvalidTradeNonce(uint256 expected, uint256 provided)', 'error InvalidTradeSignature()', 'error TradeLimitViolated()',
  'error InvalidSignature()', 'error InvalidNonce()', 'error SignatureExpired()', 'error FeeOutOfBounds()',
  'error FeeStepTooLarge()', 'error UpdateTooSoon()', 'error PkBlobTampered()',
  'error SlippageExceeded(uint256 amountIn, uint256 amountOut, uint256 limit)',
  'error DeadlineExpired()', 'error UnexpectedDelta()', 'error NotPoolManager()', 'error InvalidRecipient()', 'error ZeroAmount()',
  'error NativeCurrencyUnsupported()',
  'error InvalidPublicKeyLength()', 'error DegeneratePublicKey(uint256 largeCoefficients)', 'error InvalidKeccakHelper()',
  'error InvalidVerifier()', 'error InvalidPkBlob()', 'error PkBlobDoesNotMatchPublicKey()', 'error NonCanonicalPkBlob()',
  'error FailedOp(uint256 opIndex, string reason)', 'error FailedOpWithRevert(uint256 opIndex, string reason, bytes inner)',
  // Uniswap v4 core / periphery
  'error CurrencyNotSettled()', 'error PoolNotInitialized()', 'error PriceLimitAlreadyExceeded(uint160 sqrtPriceCurrentX96, uint160 sqrtPriceLimitX96)',
  'error DeadlinePassed(uint256 deadline)', 'error MaximumAmountExceeded(uint128 maximumAmount, uint128 amountRequested)',
  'error MinimumAmountInsufficient(uint128 minimumAmount, uint128 amountReceived)', 'error NotApproved(address caller)',
  'error AllowanceExpired(uint256 deadline)', 'error InsufficientAllowance(uint256 amount)',
  'error UnexpectedRevertBytes(bytes revertData)',
  'error Error(string)',
]);

export const valuerAbi = parseAbi([
  'function usdValue(address currency, uint256 amount) view returns (uint8 status, uint256 usd)',
  'function feed0() view returns (address)', 'function feed1() view returns (address)',
  'function currency0() view returns (address)', 'function currency1() view returns (address)',
  'function maxStaleness0() view returns (uint32)', 'function maxStaleness1() view returns (uint32)',
]);

export const aggregatorAbi = parseAbi([
  'function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)',
  'function description() view returns (string)', 'function decimals() view returns (uint8)',
]);

export const stateViewAbi = parseAbi([
  'function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)',
  'function getLiquidity(bytes32 poolId) view returns (uint128)',
]);

export const poolManagerAbi = parseAbi([
  'event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)',
  'event ModifyLiquidity(bytes32 indexed id, address indexed sender, int24 tickLower, int24 tickUpper, int256 liquidityDelta, bytes32 salt)',
]);

export const positionManagerAbi = parseAbi([
  POOL_KEY,
  'function modifyLiquidities(bytes unlockData, uint256 deadline) payable',
  'function getPoolAndPositionInfo(uint256 tokenId) view returns (PoolKey poolKey, uint256 info)',
  'function getPositionLiquidity(uint256 tokenId) view returns (uint128 liquidity)',
  'function ownerOf(uint256 tokenId) view returns (address)',
  'function nextTokenId() view returns (uint256)',
  'function poolManager() view returns (address)',
  'function permit2() view returns (address)',
  'event Transfer(address indexed from, address indexed to, uint256 indexed id)',
]);

export const permit2Abi = parseAbi([
  'function approve(address token, address spender, uint160 amount, uint48 expiration)',
  'function allowance(address user, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)',
]);

export const quoterAbi = parseAbi([
  POOL_KEY,
  'struct QuoteExactSingleParams { PoolKey poolKey; bool zeroForOne; uint128 exactAmount; bytes hookData; }',
  'function quoteExactInputSingle(QuoteExactSingleParams params) returns (uint256 amountOut, uint256 gasEstimate)',
]);
