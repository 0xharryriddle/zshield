#!/bin/bash
set -e

echo "=== ZShield Setup ==="

# Check prerequisites
echo "Checking prerequisites..."

# Check Node.js
if ! command -v node &> /dev/null; then
    echo "Error: Node.js is required"
    exit 1
fi
echo "✓ Node.js $(node --version)"

# Check Rust
if ! command -v cargo &> /dev/null; then
    echo "Error: Rust is required"
    exit 1
fi
echo "✓ Rust $(rustc --version)"

# Check Solana CLI
if ! command -v solana &> /dev/null; then
    echo "Warning: Solana CLI not found (optional for relay)"
else
    echo "✓ Solana CLI $(solana --version)"
fi

# Check Anchor
if ! command -v anchor &> /dev/null; then
    echo "Warning: Anchor not found (optional for program)"
else
    echo "✓ Anchor $(anchor --version)"
fi

# Install dependencies
echo ""
echo "Installing dependencies..."

# SDK
echo "Installing SDK dependencies..."
cd sdk && npm install && cd ..

# Frontend
echo "Installing frontend dependencies..."
cd frontend && npm install && cd ..

# Relay
echo "Building relay..."
cd relay && cargo build --release && cd ..

echo ""
echo "=== Setup Complete ==="
echo ""
echo "To run the frontend:"
echo "  cd frontend && npm run dev"
echo ""
echo "To run the relay:"
echo "  cd relay && cargo run --release"
echo ""
echo "To build the Solana program:"
echo "  cd programs/zshield && anchor build"
echo ""
echo "To compile ZK circuits:"
echo "  cd circuits && ./compile.sh"
