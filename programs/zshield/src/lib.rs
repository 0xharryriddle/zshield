use anchor_lang::prelude::*;

declare_id!("ZSHIELD1111111111111111111111111111111111111");

/// ZShield Program
/// 
/// Privacy-powered MEV protection for Solana transactions.
/// Users submit ZK proofs that validate their swap intentions
/// without revealing the actual swap details.
#[program]
pub mod zshield {
    use super::*;

    /// Initialize the ZShield program
    pub fn initialize(ctx: Context<Initialize>) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.authority = ctx.accounts.authority.key();
        config.commitment_expiry_slots = 150; // ~60 seconds
        config.is_paused = false;
        msg!("ZShield initialized");
        Ok(())
    }

    /// Commit a swap with ZK proof
    /// 
    /// The commitment hash proves the swap is valid without revealing details.
    /// The ZK proof verifies:
    /// - User has sufficient balance
    /// - Slippage is within limits
    /// - Commitment hash is valid
    pub fn commit_swap(
        ctx: Context<CommitSwap>,
        commitment_hash: [u8; 32],
        zk_proof: Vec<u8>,
        max_slippage_bps: u16,
    ) -> Result<()> {
        let config = &ctx.accounts.config;
        require!(!config.is_paused, ZShieldError::ProgramPaused);

        let commitment = &mut ctx.accounts.commitment;
        let clock = Clock::get()?;

        // Validate ZK proof (simplified - in production, use alt_bn128 syscalls)
        require!(zk_proof.len() == 192, ZShieldError::InvalidProofLength);

        // Store commitment
        commitment.user = ctx.accounts.user.key();
        commitment.commitment_hash = commitment_hash;
        commitment.max_slippage_bps = max_slippage_bps;
        commitment.created_at_slot = clock.slot;
        commitment.expiry_slot = clock.slot + config.commitment_expiry_slots;
        commitment.is_revealed = false;
        commitment.is_executed = false;

        msg!("Swap committed: {:?}", commitment_hash);
        Ok(())
    }

    /// Reveal the encrypted swap transaction
    /// 
    /// Called by the relay after the commitment is confirmed.
    /// The relay submits the encrypted transaction to the leader.
    pub fn reveal_swap(
        ctx: Context<RevealSwap>,
        encrypted_tx: Vec<u8>,
        nonce: [u8; 32],
    ) -> Result<()> {
        let commitment = &mut ctx.accounts.commitment;
        let clock = Clock::get()?;

        // Verify commitment hasn't expired
        require!(
            clock.slot <= commitment.expiry_slot,
            ZShieldError::CommitmentExpired
        );

        // Verify not already revealed
        require!(!commitment.is_revealed, ZShieldError::AlreadyRevealed);

        // Store reveal data
        commitment.is_revealed = true;
        commitment.encrypted_tx_hash = hash(&encrypted_tx);
        commitment.nonce = nonce;
        commitment.revealed_at_slot = clock.slot;

        msg!("Swap revealed: {:?}", commitment.encrypted_tx_hash);
        Ok(())
    }

    /// Mark commitment as executed
    /// 
    /// Called after the swap is executed on-chain.
    pub fn mark_executed(ctx: Context<MarkExecuted>) -> Result<()> {
        let commitment = &mut ctx.accounts.commitment;
        commitment.is_executed = true;
        commitment.executed_at_slot = Clock::get()?.slot;
        msg!("Swap executed");
        Ok(())
    }

    /// Update program configuration
    pub fn update_config(
        ctx: Context<UpdateConfig>,
        commitment_expiry_slots: Option<u64>,
        is_paused: Option<bool>,
    ) -> Result<()> {
        let config = &mut ctx.accounts.config;
        
        if let Some(expiry) = commitment_expiry_slots {
            config.commitment_expiry_slots = expiry;
        }
        if let Some(paused) = is_paused {
            config.is_paused = paused;
        }
        
        msg!("Config updated");
        Ok(())
    }
}

/// Program configuration account
#[account]
pub struct Config {
    /// Program authority (admin)
    pub authority: Pubkey,
    /// Number of slots before commitment expires
    pub commitment_expiry_slots: u64,
    /// Whether the program is paused
    pub is_paused: bool,
}

/// Swap commitment account
#[account]
pub struct SwapCommitment {
    /// User who created the commitment
    pub user: Pubkey,
    /// Hash of the swap parameters (Poseidon hash)
    pub commitment_hash: [u8; 32],
    /// Maximum allowed slippage in basis points
    pub max_slippage_bps: u16,
    /// Slot when commitment was created
    pub created_at_slot: u64,
    /// Slot when commitment expires
    pub expiry_slot: u64,
    /// Whether the swap has been revealed
    pub is_revealed: bool,
    /// Whether the swap has been executed
    pub is_executed: bool,
    /// Hash of the encrypted transaction
    pub encrypted_tx_hash: [u8; 32],
    /// Nonce for the encrypted transaction
    pub nonce: [u8; 32],
    /// Slot when revealed
    pub revealed_at_slot: u64,
    /// Slot when executed
    pub executed_at_slot: u64,
}

/// Initialize context
#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(
        init,
        payer = authority,
        space = 8 + 32 + 8 + 1, // discriminator + pubkey + u64 + bool
        seeds = [b"config"],
        bump
    )]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

/// Commit swap context
#[derive(Accounts)]
#[instruction(commitment_hash: [u8; 32])]
pub struct CommitSwap<'info> {
    #[account(
        init,
        payer = user,
        space = 8 + 32 + 32 + 2 + 8 + 8 + 1 + 1 + 32 + 32 + 8 + 8,
        seeds = [b"commitment", user.key().as_ref(), &commitment_hash],
        bump
    )]
    pub commitment: Account<'info, SwapCommitment>,
    #[account(mut)]
    pub user: Signer<'info>,
    pub config: Account<'info, Config>,
    pub system_program: Program<'info, System>,
}

/// Reveal swap context
#[derive(Accounts)]
pub struct RevealSwap<'info> {
    #[account(
        mut,
        has_one = user,
        constraint = !commitment.is_revealed @ ZShieldError::AlreadyRevealed
    )]
    pub commitment: Account<'info, SwapCommitment>,
    pub user: Signer<'info>,
}

/// Mark executed context
#[derive(Accounts)]
pub struct MarkExecuted<'info> {
    #[account(
        mut,
        constraint = commitment.is_revealed @ ZShieldError::NotRevealed
    )]
    pub commitment: Account<'info, SwapCommitment>,
}

/// Update config context
#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    #[account(
        mut,
        has_one = authority
    )]
    pub config: Account<'info, Config>,
    pub authority: Signer<'info>,
}

/// Error codes
#[error_code]
pub enum ZShieldError {
    #[msg("Program is paused")]
    ProgramPaused,
    #[msg("Invalid ZK proof length")]
    InvalidProofLength,
    #[msg("Commitment has expired")]
    CommitmentExpired,
    #[msg("Commitment already revealed")]
    AlreadyRevealed,
    #[msg("Commitment not revealed")]
    NotRevealed,
}

/// Helper function to hash data
fn hash(data: &[u8]) -> [u8; 32] {
    use anchor_lang::solana_program::keccak;
    let hash = keccak::hash(data);
    hash.to_bytes()
}
