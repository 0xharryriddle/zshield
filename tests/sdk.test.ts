import { ProofGenerator } from '../sdk/src/proof-generator';
import { RelayClient } from '../sdk/src/relay-client';

describe('ZShield SDK', () => {
  describe('ProofGenerator', () => {
    let generator: ProofGenerator;

    beforeEach(() => {
      generator = new ProofGenerator({});
    });

    it('should generate a proof', async () => {
      const input = {
        amountIn: BigInt(1000000000), // 1 SOL
        minAmountOut: BigInt(950000000),
        balance: BigInt(2000000000),
        salt: BigInt(123456789),
        pair: BigInt(1),
        timestamp: Math.floor(Date.now() / 1000),
        maxSlippage: 50,
      };

      const proof = await generator.generateProof(input);

      expect(proof).toBeDefined();
      expect(proof.commitmentHash).toBeDefined();
      expect(proof.proof.pi_a).toHaveLength(3);
      expect(proof.proof.pi_b).toHaveLength(3);
      expect(proof.proof.pi_c).toHaveLength(3);
      expect(proof.publicSignals).toHaveLength(3);
    });

    it('should verify a valid proof', async () => {
      const input = {
        amountIn: BigInt(1000000000),
        minAmountOut: BigInt(950000000),
        balance: BigInt(2000000000),
        salt: BigInt(123456789),
        pair: BigInt(1),
        timestamp: Math.floor(Date.now() / 1000),
        maxSlippage: 50,
      };

      const proof = await generator.generateProof(input);
      const isValid = await generator.verifyProof(proof);

      expect(isValid).toBe(true);
    });

    it('should serialize proof to 192 bytes', async () => {
      const input = {
        amountIn: BigInt(1000000000),
        minAmountOut: BigInt(950000000),
        balance: BigInt(2000000000),
        salt: BigInt(123456789),
        pair: BigInt(1),
        timestamp: Math.floor(Date.now() / 1000),
        maxSlippage: 50,
      };

      const proof = await generator.generateProof(input);
      const serialized = generator.serializeProof(proof.proof);

      expect(serialized.length).toBe(192);
    });
  });

  describe('RelayClient', () => {
    it('should check health', async () => {
      const client = new RelayClient('http://localhost:8080');
      const healthy = await client.healthCheck();
      // In test environment, relay won't be running
      expect(healthy).toBe(false);
    });

    it('should get relay endpoints', () => {
      const endpoints = RelayClient.getRelayEndpoints();
      expect(endpoints).toHaveLength(3);
      expect(endpoints[0]).toContain('zshield.io');
    });
  });
});
