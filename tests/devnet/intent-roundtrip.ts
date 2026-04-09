import { describe, expect, it } from 'bun:test';

const RUN_DEVNET = process.env.RUN_DEVNET_TESTS === '1';
const maybeIt = RUN_DEVNET ? it : it.skip;

const RELAY_URL = process.env.RELAY_URL ?? 'http://127.0.0.1:8080';
const RPC_URL = process.env.SOLANA_RPC_URL ?? 'https://api.devnet.solana.com';
const PROGRAM_ID = process.env.ZSHIELD_PROGRAM_ID ?? 'Fg6PaFpoGXkYsidMpWTK6W2BeZ7FEfcYkgPjVwyb8i8N';

describe('devnet relay roundtrip', () => {
  maybeIt('accepts a signed private swap intent and returns a receipt', async () => {
    const [{ Keypair, PublicKey }, { ZShield }] = await Promise.all([
      import('@solana/web3.js'),
      import('../../sdk/src'),
    ]);

    const WSOL_MINT = new PublicKey('So11111111111111111111111111111111111111112');
    const USDC_MINT = new PublicKey('4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU');

    const zshield = new ZShield({
      rpcUrl: RPC_URL,
      relayUrl: RELAY_URL,
      programId: new PublicKey(PROGRAM_ID),
      relayAuthToken: process.env.RELAY_AUTH_TOKEN,
    });
    const keypair = Keypair.generate();

    const signer = {
      publicKey: keypair.publicKey,
      async signMessage(message: Uint8Array): Promise<Uint8Array> {
        return keypair.sign(message).signature;
      },
    };

    const result = await zshield.privateSwap(
      {
        inputMint: WSOL_MINT,
        outputMint: USDC_MINT,
        amount: 10_000,
        slippageBps: 100,
        venue: 'jupiter',
        expirySlots: 20,
      },
      signer,
    );

    expect(['accepted', 'submitted', 'confirmed', 'finalized']).toContain(result.status);
    expect(result.requestId).toBeTruthy();

    const receipt = await zshield.getReceipt(result.requestId);
    expect(receipt?.requestId).toBe(result.requestId);
  });
});
