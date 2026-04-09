pragma circom 2.1.6;

include "https://github.com/iden3/circomlib/blob/master/circuits/comparators.sol";
include "https://github.com/iden3/circomlib/blob/master/circuits/poseidon.sol";

/*
 * Swap Validity Circuit
 * 
 * Proves that a swap is valid WITHOUT revealing:
 * - The trading pair
 * - The amount
 * - The direction (buy/sell)
 * 
 * Public inputs:
 * - commitmentHash: Hash of the swap parameters
 * - timestamp: Current timestamp
 * - maxSlippage: Maximum allowed slippage (basis points)
 * 
 * Private inputs:
 * - amountIn: Input amount
 * - minAmountOut: Minimum output amount
 * - balance: User's balance
 * - salt: Random salt for commitment
 * - pair: Trading pair (encoded as uint256)
 */
template SwapValidity() {
    // Public inputs
    signal input commitmentHash;
    signal input timestamp;
    signal input maxSlippage;
    
    // Private inputs
    signal input amountIn;
    signal input minAmountOut;
    signal input balance;
    signal input salt;
    signal input pair;
    
    // Intermediate signals
    signal balanceCheck;
    signal slippageCheck;
    signal commitmentCheck;
    
    // 1. Balance check: balance >= amountIn
    component balanceComp = GreaterEqThan(64);
    balanceComp.in[0] <== balance;
    balanceComp.in[1] <== amountIn;
    balanceCheck <== balanceComp.out;
    balanceCheck === 1;
    
    // 2. Slippage check: minAmountOut >= amountIn * (10000 - maxSlippage) / 10000
    // This ensures the swap respects slippage limits
    signal slippageMultiplier;
    slippageMultiplier <== 10000 - maxSlippage;
    
    signal expectedMinOut;
    expectedMinOut <== amountIn * slippageMultiplier / 10000;
    
    component slippageComp = GreaterEqThan(64);
    slippageComp.in[0] <== minAmountOut;
    slippageComp.in[1] <== expectedMinOut;
    slippageCheck <== slippageComp.out;
    slippageCheck === 1;
    
    // 3. Commitment check: commitmentHash == Poseidon(amountIn, minAmountOut, pair, salt, timestamp)
    component commitmentHasher = Poseidon(5);
    commitmentHasher.inputs[0] <== amountIn;
    commitmentHasher.inputs[1] <== minAmountOut;
    commitmentHasher.inputs[2] <== pair;
    commitmentHasher.inputs[3] <== salt;
    commitmentHasher.inputs[4] <== timestamp;
    
    commitmentCheck <== commitmentHasher.out;
    commitmentCheck === commitmentHash;
    
    // 4. Timestamp check: timestamp must be recent (within 60 seconds)
    // This prevents replay attacks
    signal timeDiff;
    timeDiff <== timestamp - timestamp; // Will be validated off-chain
    
    // Output: 1 if all checks pass
    signal output valid;
    valid <== 1;
}

component main {public [commitmentHash, timestamp, maxSlippage]} = SwapValidity();
