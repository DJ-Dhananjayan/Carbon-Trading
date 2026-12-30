import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import Sidebar from '../../components/Sidebar';
import ApproxTag from '../../components/ApproxTag';
import api from '../../api';

interface CarbonCredit {
    id: number;
    creator_id: number;
    owner_id: number;
    plant_container_id?: number;
    plant_species: string;
    plant_name?: string;
    plant_health?: number;
    carbon_value: number;
    carbon_points: number;
    price: string | number;
    status: string;
    creator_name?: string;
    created_at: string;
}

interface OrderSummary {
    id: number;
    order_number: string;
    credit_id: number;
    plant_species: string;
    carbon_value: number;
    carbon_points: number;
    unit_price: string | number;
    total_amount: string | number;
    status: string;
    created_at: string;
}

interface PaymentIntent {
    paymentSessionId: string;
    provider: string;
    amount: number;
    currency: string;
    status: string;
    demoNotice: string;
    allowedActions: string[];
}

export default function BrowseCredits() {
    const [activeTab, setActiveTab] = useState<'marketplace' | 'holdings' | 'orders'>('marketplace');
    const [credits, setCredits] = useState<CarbonCredit[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchQuery, setSearchQuery] = useState('');

    // Checkout modal state
    const [selectedCredit, setSelectedCredit] = useState<CarbonCredit | null>(null);
    const [activeOrder, setActiveOrder] = useState<OrderSummary | null>(null);
    const [paymentIntent, setPaymentIntent] = useState<PaymentIntent | null>(null);
    const [checkoutStep, setCheckoutStep] = useState<'review' | 'payment' | 'receipt'>('review');
    const [isProcessing, setIsProcessing] = useState(false);
    const [paymentResult, setPaymentResult] = useState<any>(null);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);

    // Industry portfolio & transaction state
    const [industryWallet, setIndustryWallet] = useState<any>(null);
    const [walletLoading, setWalletLoading] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);

    useEffect(() => {
        loadCredits();
        loadIndustryWallet();
    }, []);

    const loadCredits = () => {
        setLoading(true);
        setLoadError(null);
        api.get('/industry/credits/available')
            .then((r) => setCredits(r.data.credits || []))
            .catch((err) => setLoadError(err.response?.data?.error || 'Failed to load marketplace credits'))
            .finally(() => setLoading(false));
    };

    const loadIndustryWallet = () => {
        setWalletLoading(true);
        api.get('/industry/wallet')
            .then((r) => setIndustryWallet(r.data))
            .catch((err) => setLoadError((prev) => prev || err.response?.data?.error || 'Failed to load industry wallet'))
            .finally(() => setWalletLoading(false));
    };

    // Step 1: Open checkout modal and initiate authoritative order on backend
    const handleStartCheckout = async (credit: CarbonCredit) => {
        setSelectedCredit(credit);
        setCheckoutStep('review');
        setErrorMessage(null);
        setPaymentResult(null);
        setIsProcessing(true);

        try {
            // Authoritative server-side order creation
            const res = await api.post('/industry/orders', { credit_id: credit.id });
            setActiveOrder(res.data.order);
            setPaymentIntent(res.data.paymentIntent);
            setCheckoutStep('payment');
        } catch (err: any) {
            setErrorMessage(err.response?.data?.error || 'Failed to initialize order');
        } finally {
            setIsProcessing(false);
        }
    };

    // Step 2: Trigger mock payment gateway action (SUCCESS, FAILURE, CANCEL)
    const handleSimulatePayment = async (action: 'SUCCESS' | 'FAILURE' | 'CANCEL', reason?: string) => {
        if (!activeOrder || !paymentIntent) return;

        setIsProcessing(true);
        setErrorMessage(null);

        try {
            const res = await api.post(`/industry/orders/${activeOrder.id}/simulate-payment`, {
                payment_session_id: paymentIntent.paymentSessionId,
                action,
                failure_reason: reason,
            });

            setPaymentResult(res.data);
            setCheckoutStep('receipt');

            // Refresh available credits and portfolio
            loadCredits();
            loadIndustryWallet();
        } catch (err: any) {
            setErrorMessage(err.response?.data?.error || 'Simulated payment processing error');
            setPaymentResult({
                success: false,
                status: 'FAILED',
                failure_reason: err.response?.data?.error || 'Network or execution failure',
            });
            setCheckoutStep('receipt');
        } finally {
            setIsProcessing(false);
        }
    };

    const closeCheckoutModal = () => {
        setSelectedCredit(null);
        setActiveOrder(null);
        setPaymentIntent(null);
        setPaymentResult(null);
        setErrorMessage(null);
        setCheckoutStep('review');
    };

    const filteredCredits = credits.filter((c) =>
        (c.plant_species || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
        (c.creator_name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
        (c.plant_name || '').toLowerCase().includes(searchQuery.toLowerCase())
    );

    return (
        <div className="flex min-h-screen bg-slate-950 text-slate-100">
            <Sidebar role="INDUSTRY" />

            <div className="ml-[260px] p-8 flex-1 max-w-7xl">
                {/* Header & Notice */}
                <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6">
                    <div>
                        <h1 className="text-3xl font-extrabold tracking-tight" style={{ color: '#60a5fa' }}>
                            Industry Carbon Marketplace
                        </h1>
                        <p className="text-sm text-slate-400 mt-1">
                            Acquire verified plant carbon credits to offset industrial emissions.
                        </p>
                    </div>

                    {/* Simulation Environment Notice Badge */}
                    <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-medium">
                        <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse"></span>
                        SIMULATED PAYMENT ENVIRONMENT — NO REAL MONEY
                    </div>
                </div>

                {/* Load Error Banner */}
                {loadError && (
                    <div className="mb-6 p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-between gap-4 text-sm text-rose-300">
                        <span>⚠️ {loadError}</span>
                        <button
                            onClick={() => { loadCredits(); loadIndustryWallet(); }}
                            className="px-3 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-xs font-semibold"
                        >
                            Retry
                        </button>
                    </div>
                )}

                {/* Portfolio Summary Stats Bar */}
                {industryWallet && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
                        <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 backdrop-blur-sm">
                            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Total Credits Acquired</p>
                            <p className="text-2xl font-bold text-emerald-400 mt-1">
                                {industryWallet.total_credits_purchased || 0}
                            </p>
                        </div>
                        <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 backdrop-blur-sm">
                            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center">Total Carbon Offset<ApproxTag reason="Sum of approximated CO₂e from purchased credits." /></p>
                            <p className="text-2xl font-bold text-sky-400 mt-1">
                                ~{parseFloat(industryWallet.carbon_offset_total_kg ?? industryWallet.industry?.carbon_offset_total ?? 0).toFixed(2)} <span className="text-sm font-normal text-slate-400">kg CO₂</span>
                            </p>
                        </div>
                        <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 backdrop-blur-sm">
                            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center">Carbon Points Balance<ApproxTag reason="Approximate net points based on simulated emissions and offset credits." /></p>
                            <p className="text-2xl font-bold text-emerald-300 mt-1">
                                ~{Number(industryWallet.wallet?.carbon_points ?? 0).toFixed(2)} <span className="text-sm font-normal text-slate-400">pts</span>
                            </p>
                        </div>
                    </div>
                )}

                {/* Navigation Tabs */}
                <div className="flex gap-2 border-b border-slate-800 mb-6 pb-2">
                    <button
                        onClick={() => setActiveTab('marketplace')}
                        className={`px-4 py-2 rounded-lg font-medium text-sm transition-all ${
                            activeTab === 'marketplace'
                                ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/20'
                                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                        }`}
                    >
                        🛒 Browse Credits ({credits.length})
                    </button>
                    <button
                        onClick={() => setActiveTab('holdings')}
                        className={`px-4 py-2 rounded-lg font-medium text-sm transition-all ${
                            activeTab === 'holdings'
                                ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/20'
                                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                        }`}
                    >
                        🌱 Acquired Holdings ({industryWallet?.holdings?.length || 0})
                    </button>
                    <button
                        onClick={() => setActiveTab('orders')}
                        className={`px-4 py-2 rounded-lg font-medium text-sm transition-all ${
                            activeTab === 'orders'
                                ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/20'
                                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                        }`}
                    >
                        📜 Purchase History ({industryWallet?.transactions?.length || 0})
                    </button>
                </div>

                {/* TAB 1: MARKETPLACE */}
                {activeTab === 'marketplace' && (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                        {/* Search and Filters */}
                        <div className="mb-6 flex gap-4">
                            <input
                                type="text"
                                placeholder="Search by species, plant name, or farmer..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="w-full max-w-md px-4 py-2.5 rounded-lg bg-slate-900 border border-slate-800 text-sm focus:outline-none focus:border-blue-500 text-slate-100"
                            />
                            <button
                                onClick={loadCredits}
                                className="px-4 py-2.5 rounded-lg bg-slate-900 border border-slate-800 hover:bg-slate-800 text-sm text-slate-300"
                            >
                                🔄 Refresh
                            </button>
                        </div>

                        {loading ? (
                            <div className="text-center py-16 text-slate-400">
                                <div className="inline-block w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mb-3"></div>
                                <p>Loading authoritative marketplace credits...</p>
                            </div>
                        ) : filteredCredits.length === 0 ? (
                            <div className="p-12 rounded-2xl bg-slate-900/40 border border-slate-800/80 text-center">
                                <p className="text-4xl mb-3">🌱</p>
                                <h3 className="text-lg font-semibold text-slate-200">No Carbon Credits Available</h3>
                                <p className="text-sm text-slate-400 max-w-md mx-auto mt-1">
                                    There are currently no listed verified credits matching your search. Credits originate strictly from verified daily plant observations.
                                </p>
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                                {filteredCredits.map((c) => (
                                    <div
                                        key={c.id}
                                        className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 hover:border-slate-700 transition-all flex flex-col justify-between shadow-lg"
                                    >
                                        <div>
                                            <div className="flex justify-between items-start mb-3">
                                                <div>
                                                    <span className="text-xs uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                                                        Verified Credit #{c.id}
                                                    </span>
                                                    <h3 className="text-xl font-bold text-white mt-1.5">{c.plant_species}</h3>
                                                    {c.plant_name && (
                                                        <p className="text-xs text-slate-400 italic">"{c.plant_name}"</p>
                                                    )}
                                                </div>
                                                <div className="text-right">
                                                    <p className="text-2xl font-black text-emerald-400">₹{parseFloat(String(c.price)).toFixed(2)}</p>
                                                    <p className="text-[11px] text-slate-500">Fixed Market Rate</p>
                                                </div>
                                            </div>

                                            {/* Metrics breakdown */}
                                            <div className="grid grid-cols-2 gap-2 my-4 p-3 rounded-xl bg-slate-950/60 border border-slate-800/60 text-xs">
                                                <div>
                                                    <p className="text-slate-500 flex items-center">CO₂ Offset<ApproxTag reason="Approximated CO₂e value from ML/allometric estimate." /></p>
                                                    <p className="font-semibold text-slate-200 mt-0.5">~{c.carbon_value} kg CO₂</p>
                                                </div>
                                                <div>
                                                    <p className="text-slate-500 flex items-center">Green Points<ApproxTag reason="1 pt ≈ 1 kg approximated CO₂e." /></p>
                                                    <p className="font-semibold text-emerald-300 mt-0.5">~{c.carbon_points} pts</p>
                                                </div>
                                                <div>
                                                    <p className="text-slate-500 flex items-center">Plant Health<ApproxTag reason="Approximated health score from simulated ML model." /></p>
                                                    <p className="font-semibold text-sky-300 mt-0.5">~{c.plant_health || 85}% Score</p>
                                                </div>
                                                <div>
                                                    <p className="text-slate-500">Seller / Steward</p>
                                                    <p className="font-semibold text-slate-300 truncate mt-0.5">{c.creator_name || 'Verified User'}</p>
                                                </div>
                                            </div>
                                        </div>

                                        <button
                                            onClick={() => handleStartCheckout(c)}
                                            className="w-full mt-2 py-2.5 px-4 rounded-xl font-semibold text-sm bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white shadow-lg shadow-blue-600/25 transition-all flex items-center justify-center gap-2"
                                        >
                                            <span>💳</span> Review & Buy Credit
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </motion.div>
                )}

                {/* TAB 2: ACQUIRED HOLDINGS */}
                {activeTab === 'holdings' && (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                        <div className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800">
                            <h3 className="text-lg font-bold text-white mb-4">Industrial Credit Portfolio</h3>
                            {!industryWallet?.holdings || industryWallet.holdings.length === 0 ? (
                                <p className="text-sm text-slate-500 py-6 text-center">No credits purchased yet. Purchase credits from the marketplace to offset emissions.</p>
                            ) : (
                                <div className="overflow-x-auto">
                                    <table className="w-full text-left text-sm">
                                        <thead>
                                            <tr className="border-b border-slate-800 text-slate-400 text-xs uppercase">
                                                <th className="py-3 px-4">Credit ID</th>
                                                <th className="py-3 px-4">Species</th>
                                                <th className="py-3 px-4">Carbon Value</th>
                                                <th className="py-3 px-4">Points</th>
                                                <th className="py-3 px-4">Purchase Price</th>
                                                <th className="py-3 px-4">Status</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-800/60 text-slate-200">
                                            {industryWallet.holdings.map((h: any) => (
                                                <tr key={h.id} className="hover:bg-slate-800/30">
                                                    <td className="py-3.5 px-4 font-mono text-xs text-sky-400">#{h.id}</td>
                                                    <td className="py-3.5 px-4 font-medium">{h.plant_species}</td>
                                                    <td className="py-3.5 px-4">~{h.carbon_value} kg CO₂<ApproxTag reason="Approximated CO₂e credit value." /></td>
                                                    <td className="py-3.5 px-4 text-emerald-400">~{h.carbon_points}</td>
                                                    <td className="py-3.5 px-4 font-semibold text-slate-100">₹{parseFloat(h.price).toFixed(2)}</td>
                                                    <td className="py-3.5 px-4">
                                                        <span className="px-2 py-0.5 rounded text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                                                            OWNED
                                                        </span>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    </motion.div>
                )}

                {/* TAB 3: ORDER HISTORY */}
                {activeTab === 'orders' && (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                        <div className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800">
                            <h3 className="text-lg font-bold text-white mb-4">Marketplace Orders & Settlements</h3>
                            {!industryWallet?.transactions || industryWallet.transactions.length === 0 ? (
                                <p className="text-sm text-slate-500 py-6 text-center">No past transactions found.</p>
                            ) : (
                                <div className="overflow-x-auto">
                                    <table className="w-full text-left text-sm">
                                        <thead>
                                            <tr className="border-b border-slate-800 text-slate-400 text-xs uppercase">
                                                <th className="py-3 px-4">Date</th>
                                                <th className="py-3 px-4">Type</th>
                                                <th className="py-3 px-4">Amount</th>
                                                <th className="py-3 px-4">Status</th>
                                                <th className="py-3 px-4">Description</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-800/60 text-slate-200">
                                            {industryWallet.transactions.map((tx: any) => (
                                                <tr key={tx.id} className="hover:bg-slate-800/30">
                                                    <td className="py-3.5 px-4 text-xs text-slate-400">
                                                        {new Date(tx.created_at).toLocaleString()}
                                                    </td>
                                                    <td className="py-3.5 px-4 font-mono text-xs text-blue-400">{tx.tx_type}</td>
                                                    <td className="py-3.5 px-4 font-semibold text-emerald-400">₹{parseFloat(tx.amount).toFixed(2)}</td>
                                                    <td className="py-3.5 px-4">
                                                        <span
                                                            className={`px-2 py-0.5 rounded text-xs font-semibold ${
                                                                tx.status === 'COMPLETED'
                                                                    ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                                                                    : 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                                                            }`}
                                                        >
                                                            {tx.status || 'COMPLETED'}
                                                        </span>
                                                    </td>
                                                    <td className="py-3.5 px-4 text-xs text-slate-400 max-w-xs truncate">
                                                        {tx.description || `Credit #${tx.credit_id} transfer`}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    </motion.div>
                )}
            </div>

            {/* ========================================================================= */}
            {/* CHECKOUT & DEMO PAYMENT MODAL                                             */}
            {/* ========================================================================= */}
            <AnimatePresence>
                {selectedCredit && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
                        <motion.div
                            initial={{ scale: 0.95, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            exit={{ scale: 0.95, opacity: 0 }}
                            className="w-full max-w-lg rounded-3xl bg-slate-900 border border-slate-800 p-6 md:p-8 shadow-2xl overflow-hidden flex flex-col"
                        >
                            {/* Modal Header */}
                            <div className="flex justify-between items-start pb-4 border-b border-slate-800">
                                <div>
                                    <span className="text-xs uppercase font-bold tracking-widest text-blue-400">
                                        Checkout & Settlement
                                    </span>
                                    <h2 className="text-xl font-bold text-white mt-0.5">
                                        {checkoutStep === 'payment'
                                            ? 'Simulated Payment Gateway'
                                            : checkoutStep === 'receipt'
                                            ? 'Order Settlement Result'
                                            : 'Order Review'}
                                    </h2>
                                </div>
                                <button
                                    onClick={closeCheckoutModal}
                                    disabled={isProcessing}
                                    className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                                >
                                    ✕
                                </button>
                            </div>

                            {/* Prominent Demo Notice */}
                            <div className="my-4 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-3 text-amber-300 text-xs">
                                <span className="text-lg">🛡️</span>
                                <div>
                                    <p className="font-bold">DEMO PAYMENT — NO REAL MONEY</p>
                                    <p className="text-amber-300/80 mt-0.5">
                                        This is a simulated gateway sandbox. No real bank accounts, cards, UPI, or external fiat movement occur.
                                    </p>
                                </div>
                            </div>

                            {/* Error Alert */}
                            {errorMessage && (
                                <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs">
                                    ⚠️ {errorMessage}
                                </div>
                            )}

                            {/* STEP 1: INITIAL LOADING / REVIEW */}
                            {checkoutStep === 'review' && (
                                <div className="py-8 text-center text-slate-400">
                                    <div className="inline-block w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mb-3"></div>
                                    <p>Initializing authoritative order session...</p>
                                </div>
                            )}

                            {/* STEP 2: SIMULATED PAYMENT GATEWAY */}
                            {checkoutStep === 'payment' && activeOrder && paymentIntent && (
                                <div className="space-y-4">
                                    {/* Order Item Details */}
                                    <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2 text-xs">
                                        <div className="flex justify-between text-slate-400">
                                            <span>Order Number:</span>
                                            <span className="font-mono text-slate-200">{activeOrder.order_number}</span>
                                        </div>
                                        <div className="flex justify-between text-slate-400">
                                            <span>Credit Species:</span>
                                            <span className="font-semibold text-slate-200">{selectedCredit.plant_species}</span>
                                        </div>
                                        <div className="flex justify-between text-slate-400">
                                            <span>Carbon Value:</span>
                                            <span className="text-slate-200">~{selectedCredit.carbon_value} kg CO₂<ApproxTag reason="Approximated CO₂e estimate." /></span>
                                        </div>
                                        <div className="flex justify-between text-slate-400">
                                            <span>Green Points:</span>
                                            <span className="text-emerald-400 font-semibold">~{selectedCredit.carbon_points} pts<ApproxTag reason="1 pt ≈ 1 kg approximated CO₂e." /></span>
                                        </div>
                                        <div className="border-t border-slate-800 pt-2 flex justify-between text-sm font-bold text-white">
                                            <span>Total Authoritative Price:</span>
                                            <span className="text-emerald-400 text-base">₹{parseFloat(String(activeOrder.total_amount)).toFixed(2)}</span>
                                        </div>
                                    </div>

                                    {/* Simulation Gateway Controls */}
                                    <div className="p-4 rounded-xl bg-blue-950/20 border border-blue-800/40 space-y-3">
                                        <p className="text-xs font-semibold text-blue-300 uppercase tracking-wide">
                                            Simulate Gateway Response
                                        </p>
                                        <p className="text-xs text-slate-400">
                                            Select how you want the mock payment gateway to respond for this transaction:
                                        </p>

                                        <div className="grid grid-cols-1 gap-2.5 pt-1">
                                            <button
                                                onClick={() => handleSimulatePayment('SUCCESS')}
                                                disabled={isProcessing}
                                                className="w-full py-3 px-4 rounded-xl font-semibold text-sm bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-600/20 transition-all flex items-center justify-center gap-2"
                                            >
                                                {isProcessing ? 'Processing Transaction...' : '🟢 Pay Now (Simulate Success)'}
                                            </button>

                                            <button
                                                onClick={() => handleSimulatePayment('FAILURE', 'Simulated Card Expired / Insufficient Demo Balance')}
                                                disabled={isProcessing}
                                                className="w-full py-2.5 px-4 rounded-xl font-semibold text-xs bg-rose-900/40 hover:bg-rose-900/60 border border-rose-700/50 text-rose-300 transition-all flex items-center justify-center gap-2"
                                            >
                                                🔴 Simulate Payment Failure (Decline)
                                            </button>

                                            <button
                                                onClick={() => handleSimulatePayment('CANCEL')}
                                                disabled={isProcessing}
                                                className="w-full py-2.5 px-4 rounded-xl font-medium text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 transition-all flex items-center justify-center gap-2"
                                            >
                                                ⚪ Cancel Checkout
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            )}

                            {/* STEP 3: SETTLEMENT RECEIPT */}
                            {checkoutStep === 'receipt' && paymentResult && (
                                <div className="space-y-4">
                                    <div
                                        className={`p-6 rounded-2xl text-center border ${
                                            paymentResult.success
                                                ? 'bg-emerald-950/20 border-emerald-800/40 text-emerald-300'
                                                : paymentResult.status === 'CANCELLED'
                                                ? 'bg-slate-800/40 border-slate-700 text-slate-300'
                                                : 'bg-rose-950/20 border-rose-800/40 text-rose-300'
                                        }`}
                                    >
                                        <div className="text-4xl mb-2">
                                            {paymentResult.success ? '✅' : paymentResult.status === 'CANCELLED' ? '⚪' : '❌'}
                                        </div>
                                        <h3 className="text-xl font-bold">
                                            {paymentResult.success
                                                ? 'Purchase Completed Successfully!'
                                                : paymentResult.status === 'CANCELLED'
                                                ? 'Checkout Cancelled'
                                                : 'Payment Failed'}
                                        </h3>
                                        <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                                            {paymentResult.success
                                                ? 'Credit ownership was atomically transferred to your Industry portfolio and recorded in the ledger.'
                                                : paymentResult.failure_reason || 'The transaction was safely halted with zero balance deduction.'}
                                        </p>

                                        {paymentResult.payment_id && (
                                            <div className="mt-4 p-3 rounded-lg bg-black/40 text-left font-mono text-[11px] text-slate-300 space-y-1">
                                                <div>Order Ref: {activeOrder?.order_number}</div>
                                                <div>Payment ID: {paymentResult.payment_id}</div>
                                                <div>Status: {paymentResult.status}</div>
                                            </div>
                                        )}
                                    </div>

                                    <button
                                        onClick={closeCheckoutModal}
                                        className="w-full py-2.5 px-4 rounded-xl font-semibold text-sm bg-blue-600 hover:bg-blue-500 text-white transition-all"
                                    >
                                        Back to Marketplace
                                    </button>
                                </div>
                            )}
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>
        </div>
    );
}
