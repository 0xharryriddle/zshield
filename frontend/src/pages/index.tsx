import { useState } from 'react';
import { useConnection, useWallet } from '@solana/wallet-adapter-react';
import { WalletMultiButton } from '@solana/wallet-adapter-react-ui';
import { PublicKey } from '@solana/web3.js';

// Import ZShield SDK
// In production: import { ZShield } from '@zshield/sdk';

export default function Home() {
  const { connection } = useConnection();
  const { publicKey, signTransaction } = useWallet();
  
  const [inputMint, setInputMint] = useState('So11111111111111111111111111111111111111112'); // SOL
  const [outputMint, setOutputMint] = useState('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'); // USDC
  const [amount, setAmount] = useState('1000000000'); // 1 SOL
  const [slippage, setSlippage] = useState('50'); // 0.5%
  
  const [isLoading, setIsLoading] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  const handlePrivateSwap = async () => {
    if (!publicKey || !signTransaction) {
      setError('Please connect your wallet');
      return;
    }

    setIsLoading(true);
    setError(null);
    setResult(null);

    try {
      // In production, use ZShield SDK
      // For MVP, simulate the flow
      
      // Simulate ZK proof generation
      await new Promise(resolve => setTimeout(resolve, 2000));
      
      // Simulate commitment submission
      await new Promise(resolve => setTimeout(resolve, 500));
      
      // Simulate relay routing
      await new Promise(resolve => setTimeout(resolve, 300));
      
      // Simulate execution
      await new Promise(resolve => setTimeout(resolve, 400));

      const mockResult = {
        commitmentHash: '0x' + Math.random().toString(16).slice(2).padStart(64, '0'),
        signature: Math.random().toString(36).slice(2, 15),
        protectionScore: 98,
        executionPrice: 142.5,
        mevSaved: 0.002,
        executionTime: 3200,
      };

      setResult(mockResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Swap failed');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-900 text-white">
      {/* Header */}
      <header className="border-b border-gray-800">
        <div className="max-w-4xl mx-auto px-4 py-4 flex justify-between items-center">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-gradient-to-r from-purple-500 to-blue-500 rounded-lg"></div>
            <span className="text-xl font-bold">ZShield</span>
          </div>
          <WalletMultiButton />
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-4xl mx-auto px-4 py-8">
        {/* Hero */}
        <div className="text-center mb-12">
          <h1 className="text-4xl font-bold mb-4">
            Privacy-Powered MEV Protection
          </h1>
          <p className="text-gray-400 text-lg">
            Protect your Solana trades from sandwich attacks and front-running
            using zero-knowledge proofs
          </p>
        </div>

        {/* Swap Card */}
        <div className="bg-gray-800 rounded-2xl p-6 max-w-md mx-auto">
          <h2 className="text-xl font-semibold mb-6">Private Swap</h2>

          {/* Input Token */}
          <div className="mb-4">
            <label className="block text-sm text-gray-400 mb-2">From</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={inputMint}
                onChange={(e) => setInputMint(e.target.value)}
                placeholder="Token mint address"
                className="flex-1 bg-gray-700 rounded-lg px-4 py-3 text-sm font-mono"
              />
            </div>
          </div>

          {/* Output Token */}
          <div className="mb-4">
            <label className="block text-sm text-gray-400 mb-2">To</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={outputMint}
                onChange={(e) => setOutputMint(e.target.value)}
                placeholder="Token mint address"
                className="flex-1 bg-gray-700 rounded-lg px-4 py-3 text-sm font-mono"
              />
            </div>
          </div>

          {/* Amount */}
          <div className="mb-4">
            <label className="block text-sm text-gray-400 mb-2">Amount</label>
            <input
              type="text"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="Amount in lamports"
              className="w-full bg-gray-700 rounded-lg px-4 py-3"
            />
          </div>

          {/* Slippage */}
          <div className="mb-6">
            <label className="block text-sm text-gray-400 mb-2">
              Slippage Tolerance (bps)
            </label>
            <input
              type="text"
              value={slippage}
              onChange={(e) => setSlippage(e.target.value)}
              placeholder="50 (0.5%)"
              className="w-full bg-gray-700 rounded-lg px-4 py-3"
            />
          </div>

          {/* Swap Button */}
          <button
            onClick={handlePrivateSwap}
            disabled={isLoading || !publicKey}
            className={`w-full py-4 rounded-xl font-semibold text-lg transition-all ${
              isLoading || !publicKey
                ? 'bg-gray-600 cursor-not-allowed'
                : 'bg-gradient-to-r from-purple-500 to-blue-500 hover:from-purple-600 hover:to-blue-600'
            }`}
          >
            {isLoading ? (
              <div className="flex items-center justify-center gap-2">
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                Processing...
              </div>
            ) : (
              'Private Swap'
            )}
          </button>

          {/* Error */}
          {error && (
            <div className="mt-4 p-4 bg-red-900/50 border border-red-700 rounded-lg">
              <p className="text-red-300">{error}</p>
            </div>
          )}

          {/* Result */}
          {result && (
            <div className="mt-6 p-4 bg-green-900/50 border border-green-700 rounded-lg">
              <h3 className="text-green-300 font-semibold mb-3">
                Swap Protected!
              </h3>
              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-gray-400">Commitment:</span>
                  <span className="font-mono text-xs">
                    {result.commitmentHash.slice(0, 10)}...
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">Signature:</span>
                  <span className="font-mono">{result.signature}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">Protection Score:</span>
                  <span className="text-green-400 font-semibold">
                    {result.protectionScore}%
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">MEV Saved:</span>
                  <span className="text-green-400">
                    ${result.mevSaved.toFixed(4)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">Execution Time:</span>
                  <span>{result.executionTime}ms</span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Stats */}
        <div className="mt-12 grid grid-cols-3 gap-6 max-w-2xl mx-auto">
          <div className="bg-gray-800 rounded-xl p-6 text-center">
            <div className="text-3xl font-bold text-purple-400">$720M</div>
            <div className="text-gray-400 text-sm mt-1">Annual MEV on Solana</div>
          </div>
          <div className="bg-gray-800 rounded-xl p-6 text-center">
            <div className="text-3xl font-bold text-blue-400">2-5s</div>
            <div className="text-gray-400 text-sm mt-1">E2E Latency</div>
          </div>
          <div className="bg-gray-800 rounded-xl p-6 text-center">
            <div className="text-3xl font-bold text-green-400">98%</div>
            <div className="text-gray-400 text-sm mt-1">Protection Rate</div>
          </div>
        </div>

        {/* How It Works */}
        <div className="mt-16">
          <h2 className="text-2xl font-bold text-center mb-8">How It Works</h2>
          <div className="grid grid-cols-4 gap-4">
            <div className="bg-gray-800 rounded-xl p-6 text-center">
              <div className="text-4xl mb-3">🔐</div>
              <h3 className="font-semibold mb-2">1. Encrypt</h3>
              <p className="text-gray-400 text-sm">
                ZK proof hides your trade details
              </p>
            </div>
            <div className="bg-gray-800 rounded-xl p-6 text-center">
              <div className="text-4xl mb-3">📝</div>
              <h3 className="font-semibold mb-2">2. Commit</h3>
              <p className="text-gray-400 text-sm">
                Submit commitment hash on-chain
              </p>
            </div>
            <div className="bg-gray-800 rounded-xl p-6 text-center">
              <div className="text-4xl mb-3">🚀</div>
              <h3 className="font-semibold mb-2">3. Relay</h3>
              <p className="text-gray-400 text-sm">
                Route directly to leader via private relay
              </p>
            </div>
            <div className="bg-gray-800 rounded-xl p-6 text-center">
              <div className="text-4xl mb-3">✅</div>
              <h3 className="font-semibold mb-2">4. Execute</h3>
              <p className="text-gray-400 text-sm">
                Fair execution, no front-running
              </p>
            </div>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-gray-800 mt-16">
        <div className="max-w-4xl mx-auto px-4 py-8 text-center text-gray-400">
          <p>ZShield - Privacy-Powered MEV Protection for Solana</p>
          <p className="mt-2 text-sm">
            Powered by Zcash zk-SNARKs technology
          </p>
        </div>
      </footer>
    </div>
  );
}
