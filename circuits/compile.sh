#!/bin/bash
set -e

echo "=== ZShield Circuit Compilation ==="

# Create output directory
mkdir -p build

# Step 1: Compile circuit to R1CS + WASM
echo "Step 1: Compiling circuit..."
circom swap_validity.circom --r1cs --wasm --sym -o build/

# Step 2: Download Powers of Tau (if not exists)
if [ ! -f build/pot12_final.ptau ]; then
    echo "Step 2: Downloading Powers of Tau..."
    wget -q https://hermez.s3-eu-west-1.amazonaws.com/powersOfTau28_hez_final_12.ptau -O build/pot12_final.ptau
fi

# Step 3: Generate proving key
echo "Step 3: Generating proving key..."
snarkjs groth16 setup build/swap_validity.r1cs build/pot12_final.ptau build/circuit_final.zkey

# Step 4: Export verification key
echo "Step 4: Exporting verification key..."
snarkjs zkey export verificationkey build/circuit_final.zkey build/verification_key.json

# Step 5: Generate Solidity verifier (for reference)
echo "Step 5: Generating verifier..."
snarkjs zkey export solidityverifier build/circuit_final.zkey build/verifier.sol

echo "=== Compilation Complete ==="
echo "Output files:"
echo "  - build/swap_validity.r1cs"
echo "  - build/swap_validity.wasm"
echo "  - build/swap_validity.sym"
echo "  - build/circuit_final.zkey"
echo "  - build/verification_key.json"
echo "  - build/verifier.sol"
