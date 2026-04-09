import {
  Connection,
  PublicKey,
  Transaction,
  TransactionInstruction,
  SystemProgram,
} from '@solana/web3.js';
import type { Commitment, CommitmentSubmissionResult, ExecutionSigner } from './types';

/**
 * Commitment Manager
 * 
 * Manages on-chain swap commitments for ZShield.
 * Handles creating, querying, and revealing commitments.
 */
export class CommitmentManager {
  private connection: Connection;
  private programId: PublicKey;

  constructor(connection: Connection, programId: PublicKey) {
    this.connection = connection;
    this.programId = programId;
  }

  /**
   * Create a new swap commitment
   * 
   * Submits the commitment hash and ZK proof to the Solana program.
   */
  async createCommitment(
    user: PublicKey,
    commitmentHash: string,
    maxSlippageBps: number
  ): Promise<Transaction> {
    // Derive commitment PDA
    const commitmentPda = this.deriveCommitmentPda(user, commitmentHash);

    // Create instruction data
    const instructionData = this.encodeCommitInstruction(
      commitmentHash,
      maxSlippageBps
    );

    // Create instruction
    const instruction = new TransactionInstruction({
      keys: [
        { pubkey: commitmentPda, isSigner: false, isWritable: true },
        { pubkey: user, isSigner: true, isWritable: true },
        { pubkey: this.getConfigPda(), isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      programId: this.programId,
      data: instructionData,
    });

    // Create transaction
    const transaction = new Transaction().add(instruction);
    const { blockhash } = await this.connection.getLatestBlockhash();
    transaction.recentBlockhash = blockhash;
    transaction.feePayer = user;

    return transaction;
  }

  /**
   * Reveal a commitment with encrypted transaction
   */
  async revealCommitment(
    user: PublicKey,
    commitmentHash: string,
    encryptedTx: Buffer,
    nonce: Buffer
  ): Promise<Transaction> {
    const commitmentPda = this.deriveCommitmentPda(user, commitmentHash);

    const instructionData = this.encodeRevealInstruction(
      encryptedTx,
      nonce
    );

    const instruction = new TransactionInstruction({
      keys: [
        { pubkey: commitmentPda, isSigner: false, isWritable: true },
        { pubkey: user, isSigner: true, isWritable: false },
      ],
      programId: this.programId,
      data: instructionData,
    });

    const transaction = new Transaction().add(instruction);
    const { blockhash } = await this.connection.getLatestBlockhash();
    transaction.recentBlockhash = blockhash;
    transaction.feePayer = user;

    return transaction;
  }

  /**
   * Get commitment by hash
   */
  async getCommitment(commitmentHash: string): Promise<Commitment | null> {
    // In production, query the Solana program account
    // For MVP, return null
    return null;
  }

  /**
   * Get all commitments for a user
   */
  async getUserCommitments(user: PublicKey): Promise<Commitment[]> {
    // In production, query all commitment accounts for user
    // For MVP, return empty array
    return [];
  }

  /**
   * Submit a commitment transaction when the signer exposes a legacy transaction hook.
   */
  async submit(
    commitmentHash: string,
    maxSlippageBps: number,
    signer: ExecutionSigner
  ): Promise<CommitmentSubmissionResult> {
    const transaction = await this.createCommitment(
      signer.publicKey,
      commitmentHash,
      maxSlippageBps
    );

    let signature: string;
    if (signer.sendLegacyTransaction) {
      signature = await signer.sendLegacyTransaction(transaction, this.connection);
    } else if (signer.signLegacyTransaction) {
      const signed = await signer.signLegacyTransaction(transaction);
      signature = await this.connection.sendRawTransaction(signed.serialize());
    } else {
      throw new Error(
        'execution signer does not support legacy transaction commitment submission'
      );
    }

    const slot = await this.connection.getSlot('confirmed');
    return {
      signature,
      slot,
      commitment: commitmentHash,
    };
  }

  /**
   * Derive commitment PDA
   */
  private deriveCommitmentPda(
    user: PublicKey,
    commitmentHash: string
  ): PublicKey {
    const [pda] = PublicKey.findProgramAddressSync(
      [
        Buffer.from('commitment'),
        user.toBuffer(),
        Buffer.from(commitmentHash.slice(2), 'hex'),
      ],
      this.programId
    );
    return pda;
  }

  /**
   * Derive config PDA
   */
  private getConfigPda(): PublicKey {
    const [pda] = PublicKey.findProgramAddressSync(
      [Buffer.from('config')],
      this.programId
    );
    return pda;
  }

  /**
   * Encode commit instruction data
   */
  private encodeCommitInstruction(
    commitmentHash: string,
    maxSlippageBps: number
  ): Buffer {
    // Instruction discriminator (0 = commit_swap)
    const buffer = Buffer.alloc(1 + 32 + 2);
    let offset = 0;

    // Discriminator
    buffer.writeUInt8(0, offset);
    offset += 1;

    // Commitment hash (32 bytes)
    const hashBytes = Buffer.from(commitmentHash.slice(2).padStart(64, '0'), 'hex');
    hashBytes.copy(buffer, offset);
    offset += 32;

    // Max slippage (2 bytes)
    buffer.writeUInt16LE(maxSlippageBps, offset);

    return buffer;
  }

  /**
   * Encode reveal instruction data
   */
  private encodeRevealInstruction(
    encryptedTx: Buffer,
    nonce: Buffer
  ): Buffer {
    // Instruction discriminator (1 = reveal_swap)
    const buffer = Buffer.alloc(1 + 4 + encryptedTx.length + 32);
    let offset = 0;

    // Discriminator
    buffer.writeUInt8(1, offset);
    offset += 1;

    // Encrypted tx length (4 bytes)
    buffer.writeUInt32LE(encryptedTx.length, offset);
    offset += 4;

    // Encrypted tx
    encryptedTx.copy(buffer, offset);
    offset += encryptedTx.length;

    // Nonce (32 bytes)
    nonce.copy(buffer, offset);

    return buffer;
  }
}
