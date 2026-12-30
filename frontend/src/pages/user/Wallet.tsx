import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import Sidebar from '../../components/Sidebar';
import api from '../../api';

interface WalletData {
    wallet: {
        id: number;
        user_id: number;
        balance: string | number;
        carbon_points: number;
    };
    earnings: any[];
    withdrawals?: any[];
    total_withdrawn?: number;
}

export default function Wallet() {
    const [data, setData] = useState<WalletData | null>(null);
    const [loading, setLoading] = useState(true);
    const [activeTab, setActiveTab] = useState<'earnings' | 'withdrawals' | 'transactions'>('earnings');

    // Withdrawal modal state
    const [showWithdrawModal, setShowWithdrawModal] = useState(false);
    const [withdrawAmount, setWithdrawAmount] = useState<string>('');
    const [destinationAccount, setDestinationAccount] = useState<string>('HDFC-0091823');
    const [simulateFailure, setSimulateFailure] = useState(false);
    const [isSubmittingWithdrawal, setIsSubmittingWithdrawal] = useState(false);
    const [withdrawalResult, setWithdrawalResult] = useState<any>(null);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);

    // Full transactions history state
    const [transactions, setTransactions] = useState<any[]>([]);
    const [withdrawals, setWithdrawals] = useState<any[]>([]);
    const [loadError, setLoadError] = useState<string | null>(null);

    useEffect(() => {
        loadWallet();
        loadWithdrawals();
        loadTransactions();
    }, []);

    const loadWallet = () => {
        setLoading(true);
        setLoadError(null);
        api.get('/user/wallet')
            .then((r) => setData(r.data))
            .catch((err) => setLoadError(err.response?.data?.error || 'Failed to load wallet data'))
            .finally(() => setLoading(false));
    };

    const loadWithdrawals = () => {
        api.get('/user/wallet/withdrawals')
            .then((r) => setWithdrawals(r.data.withdrawals || []))
            .catch((err) => setLoadError((prev) => prev || err.response?.data?.error || 'Failed to load withdrawals'));
    };

    const loadTransactions = () => {
        api.get('/user/wallet/transactions')
            .then((r) => setTransactions(r.data.transactions || []))
            .catch((err) => setLoadError((prev) => prev || err.response?.data?.error || 'Failed to load transactions'));
    };

    const currentBalance = parseFloat(String(data?.wallet?.balance || 0));

    const handleQuickAmount = (amount: number) => {
        if (amount > currentBalance) {
            setWithdrawAmount(String(currentBalance));
        } else {
            setWithdrawAmount(String(amount));
        }
    };

    const handleWithdrawSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const amt = parseFloat(withdrawAmount);
        if (isNaN(amt) || amt <= 0) {
            setErrorMessage('Please enter a valid positive withdrawal amount.');
            return;
        }
        if (amt > currentBalance) {
            setErrorMessage(`Insufficient balance. Your available balance is ₹${currentBalance.toFixed(2)}.`);
            return;
        }

        setIsSubmittingWithdrawal(true);
        setErrorMessage(null);
        setWithdrawalResult(null);

        try {
            const res = await api.post('/user/wallet/withdraw', {
                amount: amt,
                destination_account: destinationAccount || 'DEMO-BANK-ACC-1',
                payout_method: 'SIMULATED_BANK_TRANSFER',
                simulate_failure: simulateFailure,
                idempotency_key: `wth_ui_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
            });

            setWithdrawalResult(res.data);
            loadWallet();
            loadWithdrawals();
            loadTransactions();
        } catch (err: any) {
            setErrorMessage(err.response?.data?.error || 'Simulated withdrawal request failed');
            if (err.response?.data?.status === 'FAILED') {
                setWithdrawalResult({
                    status: 'FAILED',
                    error: err.response.data.error,
                    failure_reason: err.response.data.failure_reason,
                });
            }
        } finally {
            setIsSubmittingWithdrawal(false);
        }
    };

    const closeWithdrawModal = () => {
        setShowWithdrawModal(false);
        setWithdrawAmount('');
        setSimulateFailure(false);
        setWithdrawalResult(null);
        setErrorMessage(null);
    };

    return (
        <div className="flex min-h-screen bg-slate-950 text-slate-100">
            <Sidebar role="USER" />

            <div className="ml-[260px] p-8 flex-1 max-w-7xl">
                {/* Header & Simulated Disclaimer */}
                <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6">
                    <div>
                        <h1 className="text-3xl font-extrabold tracking-tight gradient-text">User Wallet & Treasury</h1>
                        <p className="text-sm text-slate-400 mt-1">
                            Manage earnings from plant carbon credit sales and request simulated payouts.
                        </p>
                    </div>

                    <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-medium">
                        <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse"></span>
                        SIMULATED FIAT ENVIRONMENT — NO REAL MONEY
                    </div>
                </div>

                {/* Load Error Banner */}
                {loadError && (
                    <div className="mb-6 p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-between gap-4 text-sm text-rose-300">
                        <span>⚠️ {loadError}</span>
                        <button
                            onClick={() => { loadWallet(); loadWithdrawals(); loadTransactions(); }}
                            className="px-3 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-xs font-semibold"
                        >
                            Retry
                        </button>
                    </div>
                )}

                {/* Balances & Stats Grid */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
                    {/* Withdrawable Balance */}
                    <div className="p-6 rounded-2xl bg-slate-900/80 border border-slate-800 backdrop-blur-sm relative overflow-hidden flex flex-col justify-between shadow-xl">
                        <div>
                            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                                Available Withdrawable Balance
                            </span>
                            <p className="text-4xl font-extrabold text-emerald-400 mt-2">
                                ₹{currentBalance.toFixed(2)}
                            </p>
                            <p className="text-xs text-slate-500 mt-1">Earned via verified carbon credit sales</p>
                        </div>

                        <div className="mt-6">
                            <button
                                onClick={() => setShowWithdrawModal(true)}
                                className="w-full py-2.5 px-4 rounded-xl font-semibold text-sm bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white shadow-lg shadow-emerald-600/25 transition-all flex items-center justify-center gap-2"
                            >
                                <span>💸</span> Request Simulated Payout
                            </button>
                        </div>
                    </div>

                    {/* Carbon Points */}
                    <div className="p-6 rounded-2xl bg-slate-900/80 border border-slate-800 backdrop-blur-sm flex flex-col justify-between shadow-xl">
                        <div>
                            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                                Total Carbon Points
                            </span>
                            <p className="text-4xl font-extrabold text-emerald-300 mt-2">
                                {data?.wallet?.carbon_points || 0}{' '}
                                <span className="text-sm font-normal text-slate-400">Green Coins</span>
                            </p>
                            <p className="text-xs text-slate-500 mt-1">Minted from verified daily observations</p>
                        </div>
                        <div className="mt-6 p-2 rounded-lg bg-emerald-950/30 border border-emerald-800/40 text-[11px] text-emerald-300">
                            🌿 1 Carbon Point ≈ 1.0 kg CO₂ sequestered
                        </div>
                    </div>

                    {/* Total Lifetime Withdrawn */}
                    <div className="p-6 rounded-2xl bg-slate-900/80 border border-slate-800 backdrop-blur-sm flex flex-col justify-between shadow-xl">
                        <div>
                            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                                Simulated Lifetime Payouts
                            </span>
                            <p className="text-4xl font-extrabold text-sky-400 mt-2">
                                ₹
                                {(
                                    typeof data?.total_withdrawn === 'number'
                                        ? data.total_withdrawn
                                        : withdrawals
                                              .filter((w) => w.status === 'COMPLETED')
                                              .reduce((acc, curr) => acc + parseFloat(curr.amount), 0)
                                ).toFixed(2)}
                            </p>
                            <p className="text-xs text-slate-500 mt-1">Processed across {withdrawals.length} withdrawal requests</p>
                        </div>
                        <div className="mt-6 p-2 rounded-lg bg-sky-950/30 border border-sky-800/40 text-[11px] text-sky-300">
                            🏦 Simulated instant settlement engine
                        </div>
                    </div>
                </div>

                {/* Sub-Navigation Tabs */}
                <div className="flex gap-2 border-b border-slate-800 mb-6 pb-2">
                    <button
                        onClick={() => setActiveTab('earnings')}
                        className={`px-4 py-2 rounded-lg font-medium text-sm transition-all ${
                            activeTab === 'earnings'
                                ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-500/20'
                                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                        }`}
                    >
                        💰 Credit Sales Earnings ({data?.earnings?.length || 0})
                    </button>
                    <button
                        onClick={() => setActiveTab('withdrawals')}
                        className={`px-4 py-2 rounded-lg font-medium text-sm transition-all ${
                            activeTab === 'withdrawals'
                                ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-500/20'
                                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                        }`}
                    >
                        📤 Simulated Withdrawals ({withdrawals.length})
                    </button>
                    <button
                        onClick={() => setActiveTab('transactions')}
                        className={`px-4 py-2 rounded-lg font-medium text-sm transition-all ${
                            activeTab === 'transactions'
                                ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-500/20'
                                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                        }`}
                    >
                        📜 Ledger Transactions ({transactions.length})
                    </button>
                </div>

                {/* TAB 1: EARNINGS */}
                {activeTab === 'earnings' && (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800">
                        <h3 className="text-lg font-bold text-white mb-4">Earnings from Verified Carbon Credit Sales</h3>
                        {loading ? (
                            <p className="text-sm text-slate-400 py-6 text-center">Loading earnings data...</p>
                        ) : !data?.earnings || data.earnings.length === 0 ? (
                            <div className="text-center py-12 text-slate-500 text-sm">
                                <p className="text-3xl mb-2">🌱</p>
                                <p>No earnings yet. When industrial buyers purchase your listed credits, proceeds appear here.</p>
                            </div>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-sm">
                                    <thead>
                                        <tr className="border-b border-slate-800 text-slate-400 text-xs uppercase">
                                            <th className="py-3 px-4">Plant Species</th>
                                            <th className="py-3 px-4">Net Proceeds</th>
                                            <th className="py-3 px-4">Ledger / Blockchain Ref</th>
                                            <th className="py-3 px-4">Sale Date</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-800/60 text-slate-200">
                                        {data.earnings.map((e: any) => (
                                            <tr key={e.id} className="hover:bg-slate-800/30">
                                                <td className="py-3.5 px-4 font-semibold text-emerald-300">{e.plant_species || 'Verified Plant'}</td>
                                                <td className="py-3.5 px-4 font-bold text-emerald-400">₹{parseFloat(e.amount).toFixed(2)}</td>
                                                <td className="py-3.5 px-4 font-mono text-xs text-slate-500 max-w-xs truncate">
                                                    {e.blockchain_tx_id || 'sim_ledger_tx'}
                                                </td>
                                                <td className="py-3.5 px-4 text-xs text-slate-400">
                                                    {new Date(e.created_at).toLocaleDateString()}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </motion.div>
                )}

                {/* TAB 2: WITHDRAWAL REQUESTS */}
                {activeTab === 'withdrawals' && (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-lg font-bold text-white">Simulated Payout Requests</h3>
                            <button
                                onClick={() => setShowWithdrawModal(true)}
                                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white"
                            >
                                + New Withdrawal
                            </button>
                        </div>

                        {withdrawals.length === 0 ? (
                            <p className="text-sm text-slate-500 py-6 text-center">No simulated withdrawals requested yet.</p>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-sm">
                                    <thead>
                                        <tr className="border-b border-slate-800 text-slate-400 text-xs uppercase">
                                            <th className="py-3 px-4">Withdrawal #</th>
                                            <th className="py-3 px-4">Amount</th>
                                            <th className="py-3 px-4">Destination</th>
                                            <th className="py-3 px-4">Status</th>
                                            <th className="py-3 px-4">Payout Ref</th>
                                            <th className="py-3 px-4">Requested At</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-800/60 text-slate-200">
                                        {withdrawals.map((w: any) => (
                                            <tr key={w.id} className="hover:bg-slate-800/30">
                                                <td className="py-3.5 px-4 font-mono text-xs text-sky-400">{w.withdrawal_number}</td>
                                                <td className="py-3.5 px-4 font-bold text-slate-100">₹{parseFloat(w.amount).toFixed(2)}</td>
                                                <td className="py-3.5 px-4 font-mono text-xs text-slate-400">{w.destination_account}</td>
                                                <td className="py-3.5 px-4">
                                                    <span
                                                        className={`px-2 py-0.5 rounded text-xs font-semibold ${
                                                            w.status === 'COMPLETED'
                                                                ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                                                                : 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                                                        }`}
                                                    >
                                                        {w.status}
                                                    </span>
                                                </td>
                                                <td className="py-3.5 px-4 font-mono text-[11px] text-slate-500 max-w-xs truncate">
                                                    {w.payout_reference || 'N/A'}
                                                </td>
                                                <td className="py-3.5 px-4 text-xs text-slate-400">
                                                    {new Date(w.created_at).toLocaleString()}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </motion.div>
                )}

                {/* TAB 3: LEDGER TRANSACTIONS */}
                {activeTab === 'transactions' && (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800">
                        <h3 className="text-lg font-bold text-white mb-4">Complete Account Ledger & Audit Trail</h3>
                        {transactions.length === 0 ? (
                            <p className="text-sm text-slate-500 py-6 text-center">No transaction records found.</p>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-sm">
                                    <thead>
                                        <tr className="border-b border-slate-800 text-slate-400 text-xs uppercase">
                                            <th className="py-3 px-4">Date</th>
                                            <th className="py-3 px-4">Tx ID</th>
                                            <th className="py-3 px-4">Type</th>
                                            <th className="py-3 px-4">Amount</th>
                                            <th className="py-3 px-4">Status</th>
                                            <th className="py-3 px-4">Description</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-800/60 text-slate-200">
                                        {transactions.map((tx: any) => (
                                            <tr key={tx.id} className="hover:bg-slate-800/30">
                                                <td className="py-3.5 px-4 text-xs text-slate-400">
                                                    {new Date(tx.created_at).toLocaleString()}
                                                </td>
                                                <td className="py-3.5 px-4 font-mono text-xs text-slate-500">#{tx.id}</td>
                                                <td className="py-3.5 px-4">
                                                    <span className="font-mono text-xs text-blue-400 font-semibold">{tx.tx_type}</span>
                                                </td>
                                                <td
                                                    className={`py-3.5 px-4 font-bold ${
                                                        tx.tx_type === 'PAYOUT' || tx.tx_type === 'WITHDRAWAL'
                                                            ? 'text-rose-400'
                                                            : 'text-emerald-400'
                                                    }`}
                                                >
                                                    {tx.tx_type === 'PAYOUT' || tx.tx_type === 'WITHDRAWAL' ? '-' : '+'}₹
                                                    {parseFloat(tx.amount).toFixed(2)}
                                                </td>
                                                <td className="py-3.5 px-4">
                                                    <span className="px-2 py-0.5 rounded text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                                                        {tx.status || 'COMPLETED'}
                                                    </span>
                                                </td>
                                                <td className="py-3.5 px-4 text-xs text-slate-400 max-w-xs truncate">
                                                    {tx.description || (tx.credit_id ? `Credit #${tx.credit_id} transaction` : 'Internal balance change')}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </motion.div>
                )}
            </div>

            {/* ========================================================================= */}
            {/* PREMIUM SIMULATED CHECKOUT MODAL                                          */}
            {/* ========================================================================= */}
            <AnimatePresence>
                {showWithdrawModal && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 z-50 flex items-center justify-center p-4"
                        style={{ background: 'rgba(0,0,0,0.88)', backdropFilter: 'blur(16px)' }}
                    >
                        <motion.div
                            initial={{ scale: 0.94, y: 30, opacity: 0 }}
                            animate={{ scale: 1, y: 0, opacity: 1 }}
                            exit={{ scale: 0.94, y: 30, opacity: 0 }}
                            transition={{ type: 'spring', stiffness: 300, damping: 28 }}
                            className="w-full max-w-md overflow-hidden shadow-2xl"
                            style={{ borderRadius: '24px' }}
                        >
                            {/* Checkout header bar */}
                            <div className="px-6 py-4 flex items-center justify-between"
                                style={{ background: 'linear-gradient(135deg, #065f46, #047857)' }}>
                                <div className="flex items-center gap-3">
                                    <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center text-xl">💸</div>
                                    <div>
                                        <p className="text-white font-bold text-sm">GREEN COINS Treasury</p>
                                        <p className="text-emerald-200 text-xs">Simulated Payout Gateway</p>
                                    </div>
                                </div>
                                <button onClick={closeWithdrawModal} disabled={isSubmittingWithdrawal}
                                    className="w-7 h-7 rounded-full flex items-center justify-center text-white/70 hover:text-white hover:bg-white/10 transition-all text-sm">
                                    ✕
                                </button>
                            </div>

                            {/* DEMO badge */}
                            <div className="px-6 py-2.5 flex items-center gap-2 text-xs font-bold text-amber-300 justify-center"
                                style={{ background: 'rgba(245,158,11,0.12)', borderBottom: '1px solid rgba(245,158,11,0.2)' }}>
                                <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                                DEMO PAYMENT — NO REAL MONEY INVOLVED
                            </div>

                            {/* Body */}
                            <div className="p-6" style={{ background: '#0f172a' }}>

                                {/* SUCCESS */}
                                {withdrawalResult?.status === 'COMPLETED' && (
                                    <motion.div
                                        initial={{ scale: 0.8, opacity: 0 }}
                                        animate={{ scale: 1, opacity: 1 }}
                                        className="text-center py-6"
                                    >
                                        <motion.div
                                            initial={{ scale: 0 }}
                                            animate={{ scale: [0, 1.2, 1] }}
                                            transition={{ duration: 0.5 }}
                                            className="text-6xl mb-4"
                                        >
                                            ✅
                                        </motion.div>
                                        <h3 className="text-xl font-black text-white mb-1">Payout Simulated!</h3>
                                        <p className="text-slate-400 text-sm mb-5">
                                            ₹{parseFloat(withdrawalResult.withdrawal?.amount || 0).toFixed(2)} processed to {withdrawalResult.withdrawal?.destination_account}
                                        </p>
                                        <div className="rounded-xl p-4 mb-5 text-left text-xs font-mono space-y-1.5"
                                            style={{ background: 'rgba(16,185,129,0.05)', border: '1px solid rgba(16,185,129,0.15)' }}>
                                            <div className="flex justify-between">
                                                <span className="text-slate-500">Withdrawal #</span>
                                                <span className="text-emerald-300">{withdrawalResult.withdrawal?.withdrawal_number}</span>
                                            </div>
                                            <div className="flex justify-between">
                                                <span className="text-slate-500">Reference</span>
                                                <span className="text-emerald-300">{withdrawalResult.withdrawal?.payout_reference}</span>
                                            </div>
                                            <div className="flex justify-between">
                                                <span className="text-slate-500">New Balance</span>
                                                <span className="text-white font-bold">₹{parseFloat(withdrawalResult.remaining_balance || 0).toFixed(2)}</span>
                                            </div>
                                        </div>
                                        <button onClick={closeWithdrawModal}
                                            className="w-full py-3 rounded-xl font-bold text-white text-sm"
                                            style={{ background: 'linear-gradient(135deg,#059669,#10b981)', border: 'none', cursor: 'pointer' }}>
                                            Done
                                        </button>
                                    </motion.div>
                                )}

                                {/* FAILURE */}
                                {withdrawalResult?.status === 'FAILED' && (
                                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-center py-6">
                                        <div className="text-5xl mb-4">❌</div>
                                        <h3 className="text-lg font-black text-white mb-2">Simulated Network Failure</h3>
                                        <p className="text-slate-400 text-sm mb-4">{withdrawalResult.error || 'Balance was safely preserved (no deduction).'}</p>
                                        <div className="flex gap-3">
                                            <button type="button" onClick={() => setWithdrawalResult(null)}
                                                className="flex-1 py-2.5 rounded-xl text-sm font-bold text-white"
                                                style={{ background: 'rgba(16,185,129,0.2)', border: '1px solid rgba(16,185,129,0.3)', cursor: 'pointer' }}>
                                                Try Again
                                            </button>
                                            <button type="button" onClick={closeWithdrawModal}
                                                className="flex-1 py-2.5 rounded-xl text-sm font-bold text-slate-300"
                                                style={{ background: 'rgba(100,116,139,0.2)', border: '1px solid rgba(100,116,139,0.3)', cursor: 'pointer' }}>
                                                Cancel
                                            </button>
                                        </div>
                                    </motion.div>
                                )}

                                {/* PROCESSING */}
                                {isSubmittingWithdrawal && !withdrawalResult && (
                                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-center py-10">
                                        <motion.div
                                            animate={{ rotate: 360 }}
                                            transition={{ repeat: Infinity, duration: 1, ease: 'linear' }}
                                            className="w-16 h-16 rounded-full border-4 border-emerald-900 border-t-emerald-400 mx-auto mb-5"
                                        />
                                        <p className="text-white font-bold mb-1">Processing Simulated Payout</p>
                                        <motion.p
                                            animate={{ opacity: [0.5, 1, 0.5] }}
                                            transition={{ repeat: Infinity, duration: 1.5 }}
                                            className="text-slate-500 text-sm"
                                        >
                                            Validating balance • Deducting wallet • Writing ledger...
                                        </motion.p>
                                    </motion.div>
                                )}

                                {/* FORM */}
                                {!isSubmittingWithdrawal && !withdrawalResult && (
                                    <form onSubmit={handleWithdrawSubmit} className="space-y-5">
                                        {errorMessage && (
                                            <div className="p-3 rounded-xl text-xs text-red-300"
                                                style={{ background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.2)' }}>
                                                ⚠️ {errorMessage}
                                            </div>
                                        )}

                                        {/* Amount */}
                                        <div>
                                            <div className="flex justify-between items-center mb-2">
                                                <label className="text-xs font-bold text-slate-300 uppercase tracking-wider">Amount (₹)</label>
                                                <span className="text-xs text-slate-500">Available: <span className="text-emerald-400 font-bold">₹{currentBalance.toFixed(2)}</span></span>
                                            </div>
                                            <div className="relative">
                                                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-emerald-400 font-bold text-lg">₹</span>
                                                <input
                                                    type="number" step="0.01" min="1" max={currentBalance}
                                                    value={withdrawAmount}
                                                    onChange={(e) => setWithdrawAmount(e.target.value)}
                                                    placeholder="0.00" required
                                                    className="w-full pl-10 pr-4 py-3 rounded-xl text-xl font-bold"
                                                    style={{ background: 'rgba(16,185,129,0.05)', border: '1px solid rgba(16,185,129,0.2)', color: '#fff', outline: 'none' }}
                                                />
                                            </div>
                                            <div className="flex gap-2 mt-2">
                                                {[100, 500, 1000, currentBalance].map((amt, i) => (
                                                    <button key={i} type="button"
                                                        onClick={() => handleQuickAmount(amt)}
                                                        className="flex-1 py-1.5 rounded-lg text-xs font-semibold transition-all"
                                                        style={{ background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.2)', color: '#6ee7b7', cursor: 'pointer' }}>
                                                        {i < 3 ? `₹${amt}` : 'Max'}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        {/* Payment method */}
                                        <div>
                                            <label className="text-xs font-bold text-slate-300 uppercase tracking-wider block mb-2">
                                                Simulated Method
                                            </label>
                                            <div className="grid grid-cols-3 gap-2">
                                                {[
                                                    { icon: '📲', label: 'UPI', val: 'SIM_UPI' },
                                                    { icon: '🏦', label: 'Bank', val: 'SIMULATED_BANK_TRANSFER' },
                                                    { icon: '💳', label: 'Card', val: 'SIM_CARD' },
                                                ].map((m) => (
                                                    <button key={m.val} type="button"
                                                        className="py-3 rounded-xl flex flex-col items-center gap-1 text-xs font-semibold transition-all"
                                                        style={{
                                                            background: 'rgba(16,185,129,0.1)',
                                                            border: '1.5px solid rgba(16,185,129,0.3)',
                                                            color: '#34d399',
                                                            cursor: 'pointer',
                                                        }}>
                                                        <span className="text-xl">{m.icon}</span>
                                                        {m.label}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        {/* Destination */}
                                        <div>
                                            <label className="text-xs font-bold text-slate-300 uppercase tracking-wider block mb-2">
                                                Destination (Simulated)
                                            </label>
                                            <input
                                                type="text"
                                                value={destinationAccount}
                                                onChange={(e) => setDestinationAccount(e.target.value)}
                                                placeholder="user@okhdfcbank or HDFC-0091823"
                                                required
                                            />
                                        </div>

                                        {/* Simulate failure */}
                                        <label className="flex items-center gap-3 cursor-pointer p-3 rounded-xl"
                                            style={{ background: 'rgba(239,68,68,0.05)', border: '1px solid rgba(239,68,68,0.15)' }}>
                                            <input type="checkbox" checked={simulateFailure}
                                                onChange={(e) => setSimulateFailure(e.target.checked)}
                                                style={{ width: 'auto', marginRight: 0 }} />
                                            <span className="text-xs text-slate-400">
                                                🧪 Simulate gateway failure (tests atomic rollback — balance preserved)
                                            </span>
                                        </label>

                                        <div className="flex gap-3 pt-1">
                                            <button type="button" onClick={closeWithdrawModal}
                                                className="flex-1 py-3 rounded-xl text-sm font-semibold text-slate-400"
                                                style={{ background: 'rgba(100,116,139,0.1)', border: '1px solid rgba(100,116,139,0.2)', cursor: 'pointer' }}>
                                                Cancel
                                            </button>
                                            <button type="submit"
                                                disabled={!withdrawAmount || parseFloat(withdrawAmount) <= 0 || parseFloat(withdrawAmount) > currentBalance}
                                                className="flex-1 py-3 rounded-xl text-sm font-black text-white transition-all"
                                                style={{ background: 'linear-gradient(135deg,#059669,#10b981)', border: 'none', cursor: 'pointer', opacity: (!withdrawAmount || parseFloat(withdrawAmount) <= 0) ? 0.5 : 1 }}>
                                                Pay ₹{withdrawAmount ? parseFloat(withdrawAmount).toFixed(2) : '0.00'}
                                            </button>
                                        </div>
                                    </form>
                                )}
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}

